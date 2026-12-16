<?php

namespace Kirbycode\MediaHub\Optimization;

use Kirby\Cms\App;
use Kirby\Cms\File;

class MediaOptimizer
{
    // Prevents re-entrant optimization if replace/rename fires file hooks
    private static bool $converting = false;

    // ── Public entry points ────────────────────────────────────────────────────

    /**
     * Called from file.create:after hook.
     */
    public static function optimizeOnUpload(File $file): array
    {
        return self::run($file);
    }

    /**
     * Called from POST media-hub/files/(:any)/optimize API route.
     */
    public static function optimize(File $file): array
    {
        return self::run($file);
    }

    // ── Core logic ─────────────────────────────────────────────────────────────

    private static function run(File $file): array
    {
        if (self::$converting) return self::noop();
        if ($file->type() !== 'image') return self::noop();
        if (in_array($file->extension(), ['svg', 'gif'], true)) return self::noop();

        $opt = App::instance()->option('kirbycode.media-hub.optimization', []);
        if (($opt['enabled'] ?? true) === false) return self::noop();

        $ext = strtolower($file->extension());

        if (in_array($ext, ['jpg', 'jpeg', 'png'], true)) {
            return self::convertToWebP($file, $opt);
        }

        if ($ext === 'webp') {
            $compressed = self::compressInPlace($file, $opt);
            return [
                'converted'   => false,
                'compressed'  => $compressed,
                'newFilename' => $file->filename(),
                'newId'       => $file->id(),
                'uuid'        => $file->uuid()->id(),
            ];
        }

        return self::noop();
    }

    // ── WebP conversion ────────────────────────────────────────────────────────

    /**
     * Convert JPEG/PNG to WebP on the same Kirby File so UUID, parent, and
     * file:// references stay intact. Never creates a second file.
     */
    private static function convertToWebP(File $file, array $opt): array
    {
        if (!extension_loaded('gd')) {
            return array_merge(self::noop(), ['error' => 'GD extension not available']);
        }

        $guard = self::guardSize($file);
        if ($guard !== null) return $guard;

        $root = $file->root();
        if (!is_readable($root)) return self::noop();

        // Write WebP to Kirby cache dir — same local filesystem (fast), definitely
        // writable, never scanned as media. Direct copy() bypasses Kirby's replace()
        // which blocks mime-type changes (image/png → image/webp).
        $tmpPath = self::encodeWebp($root, $file->extension(), $opt);
        if ($tmpPath === null) return self::noop();

        $origSize    = (int) filesize($root);
        $newSize     = (int) filesize($tmpPath);
        $newFilename = (string) preg_replace('/\.(jpe?g|png)$/i', '.webp', $file->filename());
        $oldUuid     = $file->uuid()->id();
        $parent      = $file->parent();

        // If a .webp already exists from a previous upload of the same file,
        // delete it so changeName() can proceed without throwing a duplicate error.
        $existingWebp = $parent->file($newFilename);
        if ($existingWebp) {
            try {
                $kirby = App::instance();
                $kirby->impersonate('kirby', fn() => $existingWebp->delete());
            } catch (\Throwable $e) {
                @unlink($tmpPath);
                error_log('[MediaHub] convertToWebP: could not delete existing ' . $newFilename . ': ' . $e->getMessage());
                return self::noop();
            }
        }

        // Overwrite original bytes on disk directly, bypassing Kirby's replace()
        if (!copy($tmpPath, $root)) {
            @unlink($tmpPath);
            error_log('[MediaHub] convertToWebP: copy failed for ' . basename($root));
            return self::noop();
        }
        @unlink($tmpPath);
        clearstatcache(true, $root);

        $newFile = null;
        self::$converting = true;
        try {
            $kirby   = App::instance();
            $newFile = $kirby->impersonate('kirby', function () use ($file, $kirby) {
                $parentId = $file->parent()->id();
                $parent   = $kirby->page($parentId);
                $fresh    = $parent ? $parent->file($file->filename()) : $file;
                return ($fresh ?? $file)->changeName(($fresh ?? $file)->name(), false, 'webp');
            });
        } catch (\Throwable $e) {
            error_log('[MediaHub] convertToWebP changeName failed: ' . $e->getMessage());
            return self::noop();
        } finally {
            self::$converting = false;
        }

        if (!$newFile) {
            return self::noop();
        }

        return [
            'converted'   => true,
            'compressed'  => [
                'originalSize' => $origSize,
                'newSize'      => $newSize,
                'saved'        => $origSize - $newSize,
                'percent'      => $origSize > 0
                    ? round(100 - ($newSize / $origSize * 100), 1)
                    : 0,
            ],
            'newFilename' => $newFile->filename(),
            'newId'       => $newFile->id(),
            'uuid'        => $oldUuid,
        ];
    }

    /**
     * Encodes a JPEG/PNG at $source to a WebP temp file in the OS temp directory.
     * Returns the temp path (caller must delete it) or null on failure.
     */
    public static function encodeWebp(string $source, string $ext, array $opt = []): ?string
    {
        if (!extension_loaded('gd') || !is_readable($source)) return null;
        if (self::tooLargeForGd($source)) return null;

        $image = null;
        switch (strtolower($ext)) {
            case 'jpg':
            case 'jpeg':
                $image = @imagecreatefromjpeg($source);
                break;
            case 'png':
                $image = @imagecreatefrompng($source);
                if ($image) {
                    imagepalettetotruecolor($image);
                    imagealphablending($image, false);
                    imagesavealpha($image, true);
                }
                break;
            default:
                return null;
        }

        if (!$image) return null;

        $quality = ($opt['quality'] ?? [])['webp'] ?? 82;
        // Write to Kirby's cache dir — same local filesystem as content (fast),
        // definitely writable by PHP, and never scanned for media files.
        $tmpDir  = App::instance()->root('cache');
        $tmpPath = $tmpDir . DIRECTORY_SEPARATOR . uniqid('mh_webp_', true) . '.webp';

        $ok = imagewebp($image, $tmpPath, $quality);
        unset($image); // imagedestroy() deprecated PHP 8.5; no-op since PHP 8.0

        if (!$ok || !file_exists($tmpPath)) {
            @unlink($tmpPath);
            return null;
        }

        return $tmpPath;
    }

    // ── In-place WebP compression ──────────────────────────────────────────────

    /**
     * Re-encode an existing WebP at the configured quality. Replaces file content
     * only if the result is smaller; metadata and UUID sidecar are untouched.
     */
    private static function compressInPlace(File $file, array $opt): ?array
    {
        if (!extension_loaded('gd')) return null;

        $root = $file->root();
        if (!is_readable($root) || !is_writable($root)) return null;

        $maxBytes = 25 * 1024 * 1024;
        if (filesize($root) > $maxBytes) return null;
        $dims = @getimagesize($root);
        if ($dims && ($dims[0] > 8000 || $dims[1] > 8000)) return null;

        $quality  = ($opt['quality'] ?? [])['webp'] ?? 82;
        $image    = imagecreatefromwebp($root);
        if (!$image) return null;

        $origSize = (int) filesize($root);

        // Encode into memory to avoid temp files (Windows rename over locked files fails)
        ob_start();
        $ok = imagewebp($image, null, $quality);
        $webpData = ob_get_clean();
        unset($image); // imagedestroy() deprecated PHP 8.5; no-op since PHP 8.0

        if (!$ok || $webpData === false || $webpData === '') return null;

        $newSize = strlen($webpData);

        if ($newSize >= $origSize) {
            return [
                'originalSize' => $origSize,
                'newSize'      => $origSize,
                'saved'        => 0,
                'percent'      => 0,
            ];
        }

        if (file_put_contents($root, $webpData) === false) {
            error_log('[MediaHub] compressInPlace: write failed for ' . basename($root));
            return null;
        }

        clearstatcache(true, $root);

        return [
            'originalSize' => $origSize,
            'newSize'      => $newSize,
            'saved'        => $origSize - $newSize,
            'percent'      => $origSize > 0
                ? round(100 - ($newSize / $origSize * 100), 1)
                : 0,
        ];
    }

    // ── Helpers ────────────────────────────────────────────────────────────────

    /**
     * Returns a skipped-noop array if the file exceeds safe GD processing limits,
     * or null if the file is within limits and safe to process.
     */
    private static function guardSize(File $file): ?array
    {
        $maxBytes = 25 * 1024 * 1024;
        if (filesize($file->root()) > $maxBytes) {
            return array_merge(self::noop(), ['skipped' => true, 'reason' => 'File too large for optimization']);
        }
        $dims = @getimagesize($file->root());
        if ($dims && ($dims[0] > 8000 || $dims[1] > 8000)) {
            return array_merge(self::noop(), ['skipped' => true, 'reason' => 'Image dimensions too large']);
        }
        return null;
    }

    /**
     * Path-based version of guardSize() — same 25 MB / 8000 px GD limits.
     */
    private static function tooLargeForGd(string $path): bool
    {
        if ((int) @filesize($path) > 25 * 1024 * 1024) return true;
        $dims = @getimagesize($path);
        return $dims && ($dims[0] > 8000 || $dims[1] > 8000);
    }

    private static function noop(): array
    {
        return [
            'converted'   => false,
            'compressed'  => null,
            'newFilename' => null,
            'newId'       => null,
            'uuid'        => null,
        ];
    }
}
