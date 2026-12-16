<?php

use Kirby\Cms\App;

if (!class_exists(\Kirbycode\MediaHub\Licensing\LicenseManager::class)) {
    require_once __DIR__ . '/src/Setup/MediaHubSetup.php';
    require_once __DIR__ . '/src/Optimization/MediaOptimizer.php';
    require_once __DIR__ . '/src/Files/FileReplacer.php';
    require_once __DIR__ . '/src/Focus/FocusPoint.php';
    require_once __DIR__ . '/src/Licensing/LicenseManager.php';
    require_once __DIR__ . '/src/Licensing/UpdateChecker.php';
    require_once __DIR__ . '/src/Api/Helpers.php';
    if (!class_exists('Kirby\\Form\\FieldClass')) {
        require_once __DIR__ . '/src/Fields/MediaHubPickerField.php';        // Kirby 6+
    }
    // Kirby 4/5: uses array-based mediahubpicker.php — no class to require
}

App::plugin(
    'kirbycode/media-hub',
    [

    // ── License + update-check cache ────────────────────────────────────────
    // Kirby enables plugin caches through options: this makes
    // $kirby->cache('kirbycode.media-hub.license') a real file cache.
    'options' => [
        'cache.license' => true,
    ],

    // ── Panel area ──────────────────────────────────────────────────────────
    'areas' => [
        'media-hub' => function () {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');

            return [
                'label'  => 'Media Hub',
                'icon'   => 'image',
                'menu'   => true,
                'link'   => 'media-hub',

                'views'  => [

                    // Main library view
                    [
                        'pattern' => 'media-hub',
                        'action'  => function () use ($slug) {
                            $kirby  = App::instance();
                            $root   = $kirby->page($slug);
                            $apiUrl = $kirby->url('api') . '/media-hub';

                            return [
                                'component' => 'k-media-hub-view',
                                'title'     => 'Media Hub',
                                'props'     => [
                                    'labels'        => \Kirbycode\MediaHub\Api\Helpers::labels(),
                                    'folders'       => \Kirbycode\MediaHub\Api\Helpers::folderTree($root),
                                    'currentFolder' => null,
                                    'apiUrl'        => $apiUrl,
                                    'uploadApiBase' => 'pages/' . $slug,
                                    'isPro'           => \Kirbycode\MediaHub\Licensing\LicenseManager::isPro(),
                                    'isAdmin'         => $kirby->user() ? $kirby->user()->isAdmin() : false,
                                    'canDelete'       => \Kirbycode\MediaHub\Api\Helpers::canDeleteFiles(),
                                    'canRenameFolders' => \Kirbycode\MediaHub\Api\Helpers::canRenameFolders(),
                                    'canMoveFolders'   => \Kirbycode\MediaHub\Api\Helpers::canMoveFolders(),
                                    'updateAvailable' => ($updateLatest = \Kirbycode\MediaHub\Licensing\UpdateChecker::latestVersion()) !== null,
                                    'latestVersion'   => $updateLatest ?? '',
                                ],
                            ];
                        },
                    ],

                    // License status view
                    [
                        'pattern' => 'media-hub/license',
                        'action'  => function () use ($slug) {
                            $kirby  = App::instance();
                            $apiUrl = $kirby->url('api') . '/media-hub';
                            return [
                                'component' => 'k-media-hub-license-view',
                                'title'     => 'Media Hub — ' . \Kirbycode\MediaHub\Api\Helpers::t('license'),
                                'props'     => [
                                    'labels'          => \Kirbycode\MediaHub\Api\Helpers::labels(),
                                    'apiUrl'          => $apiUrl,
                                    'status'          => \Kirbycode\MediaHub\Licensing\LicenseManager::getStatus(),
                                    'updateAvailable' => ($updateLatest = \Kirbycode\MediaHub\Licensing\UpdateChecker::latestVersion()) !== null,
                                    'latestVersion'   => $updateLatest ?? '',
                                ],
                            ];
                        },
                    ],

                    // Folder view — /media-hub/photos or /media-hub/photos/2024
                    // (registered after 'media-hub/license', which wins for that exact path)
                    [
                        'pattern' => 'media-hub/(:all)',
                        'action'  => function (string $folderPath) use ($slug) {
                            $kirby  = App::instance();
                            $root   = $kirby->page($slug);
                            $folder = $root && \Kirbycode\MediaHub\Api\Helpers::validatePath($folderPath, $slug)
                                ? $kirby->page($slug . '/' . $folderPath)
                                : null;
                            // Unknown/invalid path → behave like the main view
                            $folderPath = $folder ? $folderPath : null;
                            $apiUrl = $kirby->url('api') . '/media-hub';

                            return [
                                'component' => 'k-media-hub-view',
                                'title'     => $folder ? \Kirbycode\MediaHub\Api\Helpers::folderTitle($folder) : 'Media Hub',
                                'props'     => [
                                    'labels'        => \Kirbycode\MediaHub\Api\Helpers::labels(),
                                    'folders'       => \Kirbycode\MediaHub\Api\Helpers::folderTree($root),
                                    'currentFolder' => $folderPath,
                                    'apiUrl'        => $apiUrl,
                                    // Always the root: the view appends the active folder itself
                                    'uploadApiBase' => 'pages/' . $slug,
                                    'isPro'           => \Kirbycode\MediaHub\Licensing\LicenseManager::isPro(),
                                    'isAdmin'         => $kirby->user() ? $kirby->user()->isAdmin() : false,
                                    'canDelete'       => \Kirbycode\MediaHub\Api\Helpers::canDeleteFiles(),
                                    'canRenameFolders' => \Kirbycode\MediaHub\Api\Helpers::canRenameFolders(),
                                    'canMoveFolders'   => \Kirbycode\MediaHub\Api\Helpers::canMoveFolders(),
                                    'updateAvailable' => ($updateLatest = \Kirbycode\MediaHub\Licensing\UpdateChecker::latestVersion()) !== null,
                                    'latestVersion'   => $updateLatest ?? '',
                                ],
                            ];
                        },
                    ],

                ],
            ];
        },
    ],

    // ── Custom API routes ───────────────────────────────────────────────────
    'api' => [
        'routes' => require __DIR__ . '/src/Api/routes.php',
    ],

    // ── Custom field type ───────────────────────────────────────────────────
    'fields' => [
        'mediahubpicker' => class_exists('Kirby\\Form\\FieldClass')
            ? require __DIR__ . '/src/Fields/mediahubpicker.php'    // Kirby 4/5: array-based
            : \Kirbycode\MediaHub\Fields\MediaHubPickerField::class, // Kirby 6+: class-based
    ],

    // ── Focus point helpers for templates ───────────────────────────────────
    // Read Kirby's native `focus` field, so they work for any image file —
    // set in the Media Hub or in Kirby's own file view.
    'fileMethods' => [
        // "62.5% 30.1%" or null when no (valid) focus point is set
        'focusPosition' => function (): ?string {
            return \Kirbycode\MediaHub\Focus\FocusPoint::position($this);
        },
        // "object-position: 62.5% 30.1%" for object-fit: cover images, or ''
        'focusStyle' => function (): string {
            return \Kirbycode\MediaHub\Focus\FocusPoint::style($this);
        },
    ],

    // ── Translations ────────────────────────────────────────────────────────
    // The view and the picker field show them in the language of the Panel's
    // language dropdown, see Helpers::labels().
    'translations' => [
        'de'     => require __DIR__ . '/translations/de.php',
        'en'     => require __DIR__ . '/translations/en.php',
        'es'     => $spanish = require __DIR__ . '/translations/es.php',
        'es_ES'  => $spanish, // Kirby's own codes for a Spanish Panel
        'es_419' => $spanish,
        'fr'     => require __DIR__ . '/translations/fr.php',
        'it'     => require __DIR__ . '/translations/it.php',
    ],

    // ── Snippets ────────────────────────────────────────────────────────────
    'snippets' => [
        'media-hub/image' => __DIR__ . '/snippets/image.php',
    ],

    // ── Blueprint registration ──────────────────────────────────────────────
    'blueprints' => [
        'pages/media-hub'        => __DIR__ . '/blueprints/pages/media-hub.yml',
        'pages/media-hub-folder' => __DIR__ . '/blueprints/pages/media-hub-folder.yml',
        // Callable so sites can replace the upload whitelist:
        // 'kirbycode.media-hub.accept' => ['extension' => ['jpg', 'png'], 'maxsize' => 10485760]
        'files/media-hub-asset'  => function () {
            $blueprint = \Kirby\Data\Yaml::read(__DIR__ . '/blueprints/files/media-hub-asset.yml');
            $accept    = App::instance()->option('kirbycode.media-hub.accept');
            if (is_array($accept) || is_string($accept)) {
                $blueprint['accept'] = $accept;
            }
            return $blueprint;
        },
    ],

    // ── Hooks ───────────────────────────────────────────────────────────────
    'hooks' => [
        'system.loadPlugins:after' => function () {
            \Kirbycode\MediaHub\Setup\MediaHubSetup::ensureStructure();
        },

        // Focus points on the frontend: adds object-position to every <img>
        // of an image with a focus point, whichever template wrote it.
        // Free and Pro; 'kirbycode.media-hub.focus-frontend' => false turns it off.
        'page.render:after' => function (string $contentType, string $html) {
            if ($contentType !== 'html' || !\Kirbycode\MediaHub\Focus\FocusPoint::frontendEnabled()) {
                return $html;
            }
            return \Kirbycode\MediaHub\Focus\FocusPoint::apply($html);
        },

        // Capture the uploading user whenever a file is created inside media-hub
        'file.create:after' => function ($file) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            // Exact boundary check — a plain prefix match would also catch pages
            // like 'media-hub-docs' and convert their uploads
            $parent = $file->parent();
            if (!$parent instanceof \Kirby\Cms\Page
                || !\Kirbycode\MediaHub\Api\Helpers::isInsideRoot($parent->id(), $slug)) {
                return;
            }
            $user = $kirby->user();
            if (!$user) return;

            $working = $file;
            try {
                $display = $user->name()->isNotEmpty()
                    ? (string) $user->name()
                    : $user->email();
                $working = $kirby->impersonate('kirby', function () use ($file, $display) {
                    // Kirby 5: update() freezes $file — always use the returned instance
                    return $file->update(['uploadedby' => $display]);
                });
            } catch (\Throwable $e) {
                // non-critical — don't break the upload if this fails
            }

            // Convert to WebP and compress — Pro feature
            if (\Kirbycode\MediaHub\Licensing\LicenseManager::isPro()) {
                try {
                    $result = \Kirbycode\MediaHub\Optimization\MediaOptimizer::optimizeOnUpload($working);
                    if (!empty($result['converted']) && !empty($result['newId'])) {
                        $working = $kirby->file($result['newId']) ?? $working;
                    }
                } catch (\Throwable $e) {
                    // non-critical — never break the upload
                }
            }

            // Kirby uses an after-hook's return value as the result of createFile().
            // Returning the final (renamed) file keeps the upload API response on
            // the real .webp. Otherwise Kirby serialises the stale .jpg object, which
            // writes an orphan "<name>.jpg.txt" (Uuid + Template only) next to the
            // .webp — and that orphan made folder deletes need a second attempt.
            return $working;
        },
    ],

],
    version: \Kirbycode\MediaHub\Licensing\UpdateChecker::CURRENT_VERSION
);
