<?php

use Kirby\Cms\App;
use Kirby\Cms\File;
use Kirby\Toolkit\Str;
use Kirbycode\MediaHub\Api\Helpers;

if (!class_exists(Helpers::class)) {
    require_once __DIR__ . '/Helpers.php';
}

/**
 * All custom API routes for the Media Hub.
 * Patterns are relative to /api/ — e.g. 'media-hub/files' → GET /api/media-hub/files
 *
 * Every route requires access to the Media Hub Panel area (see the
 * guardAreaAccess() call at the end), except the ones the page picker
 * field needs — those stay open and rely on Kirby's file permissions.
 */
$routes = [

    // ── Where the libraries for document previews are ───────────────────────
    // Loaded by the browser only when a document comes into view
    [
        'pattern' => 'media-hub/previews',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $plugin = App::plugin('kirbycode/media-hub');
            return array_map(fn (string $file) => $plugin->asset('preview/' . $file)?->url(), [
                'pdf'       => 'pdf.min.js',
                'pdfWorker' => 'pdf.worker.min.js',
                'zip'       => 'jszip.min.js',
                'docx'      => 'docx-preview.min.js',
            ]);
        },
    ],

    // ── License status ──────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/license/status',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $status = \Kirbycode\MediaHub\Licensing\LicenseManager::getStatus();
            $user   = \Kirby\Cms\App::instance()->user();
            if (!$user || $user->role()->id() !== 'admin') {
                return ['isPro' => $status['isPro'], 'hasKey' => $status['hasKey']];
            }
            return $status;
        },
    ],

    // ── License re-check (bust cache + re-validate) ─────────────────────────
    [
        'pattern' => 'media-hub/license/recheck',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requireAdmin()) return $guard;
            \Kirbycode\MediaHub\Licensing\LicenseManager::bustCache();
            return \Kirbycode\MediaHub\Licensing\LicenseManager::getStatus();
        },
    ],

    // ── 1. List files ───────────────────────────────────────────────────────
    // If ?folder=slug is set, returns only that folder's files.
    // Otherwise returns ALL files across root + every subfolder.
    [
        'pattern' => 'media-hub/files',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $kirby   = App::instance();
            $request = $kirby->request();
            $slug    = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $folder  = $request->get('folder');
            $query   = trim((string) $request->get('q', ''));
            $type    = (string) $request->get('type', '');
            // "Load more" asks by offset; `page` is still supported
            $limit   = min(1000, max(1, (int) $request->get('limit', 40)));
            $page    = max(1, (int) $request->get('page', 1));
            $offset  = max(0, (int) $request->get('offset', ($page - 1) * $limit));

            $tag        = trim((string) $request->get('tag', ''));
            $dateFrom   = trim((string) $request->get('dateFrom', ''));
            $dateTo     = trim((string) $request->get('dateTo', ''));
            $uploadedBy = trim((string) $request->get('uploadedBy', ''));
            $minSize    = (int) $request->get('minSize', 0);
            $maxSize    = (int) $request->get('maxSize', 0);
            $check      = (string) $request->get('check', ''); // 'unused' | 'missing-alt'
            $sort       = (string) $request->get('sort', '');  // see Helpers::sortFiles()
            $desc       = $request->get('dir') === 'desc';
            $details    = (bool) $request->get('details', false); // dimensions and usage
            // Counting reads every page, so only if something needs it
            $usage      = $details || $sort === 'usage' || $check === 'unused' ? Helpers::usageCounts($slug) : [];

            $root = $kirby->page($slug);
            if (!$root) {
                return ['data' => [], 'pagination' => ['total' => 0, 'page' => 1, 'limit' => $limit]];
            }

            // Build flat PHP array — needed for cross-folder collection
            $allFiles = [];

            if ($folder) {
                // Specific folder only
                if (!Helpers::validatePath($folder, $slug)) {
                    return ['data' => [], 'pagination' => ['total' => 0, 'page' => 1, 'limit' => $limit]];
                }
                $folderPage = $kirby->page($slug . '/' . $folder);
                if ($folderPage) {
                    foreach ($folderPage->files() as $f) {
                        $allFiles[] = $f;
                    }
                }
            } else {
                // All files: root-level + every subfolder
                $allFiles = Helpers::hubFiles($root);
            }

            // Checks — same helpers as the counts in media-hub/stats/unused
            if ($check === 'unused') {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => !isset($usage[$f->uuid()->id()])));
            } elseif ($check === 'missing-alt') {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => Helpers::isAltMissing($f)));
            }

            // Type filter
            if ($type) {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => $f->type() === $type));
            }

            // Tag filter
            if ($tag !== '') {
                $tagLower = mb_strtolower($tag);
                $allFiles = array_values(array_filter($allFiles, function ($f) use ($tagLower) {
                    $raw = (string) $f->content()->get('tags')->value();
                    if ($raw === '') return false;
                    $fileTags = array_map('mb_strtolower', array_map('trim', explode(',', $raw)));
                    return in_array($tagLower, $fileTags, true);
                }));
            }

            // Date range filter (uses uploaddate field, falls back to file modified date)
            if ($dateFrom !== '' || $dateTo !== '') {
                $allFiles = array_values(array_filter($allFiles, function ($f) use ($dateFrom, $dateTo) {
                    $d = (string) $f->content()->get('uploaddate')->value() ?: $f->modified('Y-m-d');
                    if ($dateFrom !== '' && $d < $dateFrom) return false;
                    if ($dateTo   !== '' && $d > $dateTo)   return false;
                    return true;
                }));
            }

            // Uploaded-by filter
            if ($uploadedBy !== '') {
                $allFiles = array_values(array_filter($allFiles, function ($f) use ($uploadedBy) {
                    return (string) $f->content()->get('uploadedby')->value() === $uploadedBy;
                }));
            }

            // File size filter (minSize / maxSize in KB)
            if ($minSize > 0 || $maxSize > 0) {
                $allFiles = array_values(array_filter($allFiles, function ($f) use ($minSize, $maxSize) {
                    $kb = $f->size() / 1024;
                    if ($minSize > 0 && $kb < $minSize) return false;
                    if ($maxSize > 0 && $kb > $maxSize) return false;
                    return true;
                }));
            }

            // Search filter (filename, title, alt, description, copyright, photographer)
            if ($query !== '') {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => Helpers::matchesSearch($f, $query)));
            }

            $allFiles = Helpers::sortFiles($allFiles, $sort, $desc, $usage);

            $total = count($allFiles);
            $slice = array_slice($allFiles, $offset, $limit);

            $data = [];
            foreach ($slice as $file) {
                $item = Helpers::serializeFile($file);
                if ($details) {
                    $item['usageCount'] = $usage[$file->uuid()->id()] ?? 0;
                    $item += Helpers::dimensions($file);
                }
                $data[] = $item;
            }

            return [
                'data'       => $data,
                'pagination' => [
                    'total' => $total,
                    'page'  => $page,
                    'limit' => $limit,
                ],
            ];
        },
    ],

    // ── 2. Single file detail ───────────────────────────────────────────────
    [
        'pattern' => 'media-hub/files/(:any)',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            return Helpers::serializeFile($file, true);
        },
    ],

    // ── 3. Update file metadata ─────────────────────────────────────────────
    [
        'pattern' => 'media-hub/files/(:any)/update',
        'method'  => 'PATCH',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            // Anyone whose Kirby role may update files can edit metadata
            // (lets editors fix alt/captions from the page picker)
            if ($file->permissions()->can('update') !== true) {
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.file.edit')], 403);
            }

            $body    = $kirby->request()->body()->toArray();
            $allowed = ['title', 'alt', 'description', 'copyright', 'photographer', 'tags'];
            $content = [];

            foreach ($allowed as $field) {
                if (array_key_exists($field, $body) && is_scalar($body[$field])) {
                    $content[$field] = (string) $body[$field];
                }
            }

            // Same "X% Y%" format as Kirby's own focus field, so crop() uses it
            if (array_key_exists('focus', $body)) {
                $focus = $body['focus'];
                if ($focus === null || (is_string($focus) && trim($focus) === '')) {
                    $content['focus'] = null;
                } elseif (is_string($focus) && preg_match('/^(\d{1,3}(?:\.\d+)?)% (\d{1,3}(?:\.\d+)?)%$/', trim($focus), $m)) {
                    $x = round(min(100, max(0, (float) $m[1])), 1);
                    $y = round(min(100, max(0, (float) $m[2])), 1);
                    $content['focus'] = $x . '% ' . $y . '%';
                } else {
                    return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.focus')], 400);
                }
            }

            $code   = Helpers::languageCode();
            $hadAlt = array_key_exists('alt', $file->version('latest')->read($code) ?? []);

            try {
                // Runs as the current user so Kirby's own file rules apply
                if (array_key_exists('aigenerated', $body)) {
                    $file = Helpers::setAiGenerated($file, filter_var($body['aigenerated'], FILTER_VALIDATE_BOOLEAN));
                }
                // Nothing else to save: don't create a translation for it
                if ($content !== []) {
                    $file = $file->update($content);
                }

                // Kirby writes the merged content when it creates a translation, which
                // stores the default language's alt text as if it were translated.
                // Take it out again, so it stays a fallback and counts as missing.
                if (!$hadAlt && !array_key_exists('alt', $content)) {
                    $latest = $file->version('latest');
                    $fields = $latest->read($code) ?? [];
                    if (array_key_exists('alt', $fields)) {
                        unset($fields['alt']);
                        $latest->replace($fields, $code);
                    }
                }
            } catch (\Kirby\Exception\PermissionException $e) {
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.file.edit')], 403);
            } catch (\Throwable $e) {
                error_log('[MediaHub] file update failed: ' . $e->getMessage());
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.failed')], 400);
            }

            if (isset($content['alt'])) {
                Helpers::syncAltDraft($file, $content['alt']);
            }

            return ['status' => 'ok'];
        },
    ],

    // ── 3b. AI suggestion for the alt text (returns text, saves nothing) ────
    [
        'pattern' => 'media-hub/files/(:any)/suggest-alt',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            if (!Helpers::can($file, 'update')) {
                return Helpers::forbidden(Helpers::t('msg.file.edit'));
            }

            $error = fn (string $key, int $code) => \Kirby\Http\Response::json(
                ['status' => 'error', 'message' => Helpers::t('suggest.' . $key)],
                $code
            );

            if (!Helpers::canSuggestAlt($file)) {
                return $error('unavailable', 400);
            }

            try {
                // Provider, model, prompt and length come from the alter plugin's options
                $config   = \Medienbaecker\Alter\Generator::apiConfig();
                $provider = \Medienbaecker\Alter\Provider::create($config);

                if ($provider->requiresKey() && !$provider->hasKey()) {
                    return $error('nokey', 400);
                }

                $generator = new \Medienbaecker\Alter\Generator($config + [
                    'prompt'    => $kirby->option('medienbaecker.alter.prompt'),
                    'maxLength' => $kirby->option('medienbaecker.alter.maxLength', false),
                ]);
                $language = $kirby->language()?->name() ?? $kirby->option('medienbaecker.alter.language');
                $alt      = $generator->generateAltTextBatch(['alt' => $file], $language, 1)['alt'];

                if ($alt instanceof \Throwable) {
                    throw $alt;
                }
            } catch (\Throwable $e) {
                // Provider messages can contain parts of the API key — log only
                error_log('[MediaHub] alt suggestion failed: ' . $e->getMessage());
                return $error('failed', 502);
            }

            return ['status' => 'ok', 'alt' => trim($alt)];
        },
    ],

    // ── 4. Delete a file ────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/files/(:any)/delete',
        'method'  => 'DELETE',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            // Honour the user's real permissions (role + file blueprint), plus
            // any role restriction from `kirbycode.media-hub.delete-roles`.
            if (!Helpers::canDeleteFile($file)) {
                return Helpers::forbidden(Helpers::t('msg.file.delete'));
            }

            try {
                $file->delete();
            } catch (\Throwable $e) {
                error_log('[MediaHub] file delete failed: ' . $e->getMessage());
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.failed')], 500);
            }

            return ['status' => 'ok'];
        },
    ],

    // ── 4b. Replace a file (new bytes, same UUID → updated everywhere) ──────
    // Multipart upload with a single 'file' field. Available in Free and Pro.
    [
        'pattern' => 'media-hub/files/(:any)/replace',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            // Checked before the upload is processed — Kirby 5.1's Api::upload()
            // has no preflight hook. Kirby re-checks inside File::replace().
            if (!Helpers::can($file, 'replace')) {
                return Helpers::forbidden(Helpers::t('msg.file.replace'));
            }

            // Kirby's own upload handling (error codes, tmp files, chunking).
            // Errors come back as status:error with Kirby's message.
            return $this->upload(function (string $source, string $filename) use ($file) {
                $replaced = \Kirbycode\MediaHub\Files\FileReplacer::replace($file, $source, $filename);
                return Helpers::serializeFile($replaced, true);
            }, true);
        },
    ],

    // ── 4c. Rename a file (same UUID → references stay intact) ──────────────
    [
        'pattern' => 'media-hub/files/(:any)/rename',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            if ($guard = Helpers::requirePro()) return $guard;

            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            if (!Helpers::canRenameFile($file)) {
                return Helpers::forbidden(Helpers::t('msg.file.rename'));
            }

            // Same sanitising as bulk rename, so both produce identical names.
            // The extension is never part of $name — Kirby keeps the old one.
            $name = Str::slug(trim((string) $kirby->request()->get('name', '')));

            if ($name === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.file.name')];
            }

            // Nothing to do — return the file unchanged rather than writing
            if ($name === $file->name()) {
                return Helpers::serializeFile($file, true);
            }

            try {
                $renamed = $kirby->impersonate('kirby', function () use ($file, $name) {
                    return $file->changeName($name);
                });
            } catch (\Kirby\Exception\DuplicateException | \Kirby\Exception\LogicException $e) {
                // FileRules refuses a name already taken in this folder; LogicException
                // is the deeper guard in FileActions against overwriting on disk
                return ['status' => 'error', 'message' => Helpers::t('msg.file.exists', ['name' => $name . '.' . $file->extension()])];
            } catch (\Throwable $e) {
                error_log('[MediaHub] rename failed for ' . $file->filename() . ': ' . $e->getMessage());
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.failed')], 500);
            }

            return Helpers::serializeFile($renamed, true);
        },
    ],

    // ── 5. Optimize a file (convert JPEG/PNG→WebP or compress existing WebP) ──
    [
        'pattern' => 'media-hub/files/(:any)/optimize',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function (string $encodedId) {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;
            require_once dirname(__DIR__) . '/Optimization/MediaOptimizer.php';

            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $id    = str_replace('+', '/', rawurldecode($encodedId));
            $file  = Helpers::loadScopedFile($id, $slug);
            if ($file instanceof \Kirby\Http\Response) return $file;

            $result = \Kirbycode\MediaHub\Optimization\MediaOptimizer::optimize($file);

            return ['status' => 'ok', 'data' => $result];
        },
    ],

    // ── 6. List folders ─────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/folders',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            return ['data' => Helpers::folderTree($root)];
        },
    ],

    // ── 7. Create a folder ──────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/folders',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            $kirby      = App::instance();
            $slug       = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root       = $kirby->page($slug);
            $title      = trim((string) $kirby->request()->get('title', ''));
            $parentPath = trim((string) $kirby->request()->get('parent', ''));

            if (!$root) {
                return ['status' => 'error', 'message' => Helpers::t('msg.root')];
            }

            if ($title === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.name')];
            }

            if ($parentPath !== '') {
                if ($guard = Helpers::requirePro()) return $guard;
                if (!Helpers::validatePath($parentPath, $slug)) {
                    return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
                }
                if (substr_count($parentPath, '/') >= 1) {
                    return ['status' => 'error', 'message' => Helpers::t('msg.folder.levels')];
                }
            }

            $parent = $parentPath !== ''
                ? $kirby->page($slug . '/' . $parentPath)
                : $root;

            if (!$parent) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $folderSlug = Str::slug($title);

            if ($folderSlug === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.invalid')];
            }

            if ($parent->findPageOrDraft($folderSlug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.exists', ['name' => $title])];
            }

            // Real user must be allowed to create pages here (role + blueprint).
            // Checked before impersonating: the kirby user bypasses all permissions,
            // which is still needed to list the folder (its blueprint locks changeStatus).
            if (!Helpers::canCreatePage($parent, $folderSlug, 'media-hub-folder')) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.create')];
            }

            try {
                $folder = $kirby->impersonate('kirby', function () use ($kirby, $parent, $folderSlug, $title, $slug, $parentPath) {
                    $f = $parent->createChild([
                        'template' => 'media-hub-folder',
                        'slug'     => $folderSlug,
                        'content'  => ['title' => $title],
                    ]);
                    $f->changeStatus('listed');
                    $fullPath = $parentPath !== '' ? $parentPath . '/' . $folderSlug : $folderSlug;
                    return $kirby->page($slug . '/' . $fullPath);
                });
            } catch (\Throwable $e) {
                error_log('[MediaHub] folder create failed: ' . $e->getMessage());
                return ['status' => 'error', 'message' => Helpers::t('msg.failed')];
            }

            if (!$folder) {
                return ['status' => 'error', 'message' => Helpers::t('error.folder.create')];
            }

            return [
                'status' => 'ok',
                'data'   => Helpers::serializeFolder($folder, $parentPath),
            ];
        },
    ],

    // ── 8. Delete a folder ──────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/folders/(:any)',
        'method'  => 'DELETE',
        'auth'    => true,
        'action'  => function (string $encodedPath) {
            if ($guard = Helpers::requireAdmin()) return $guard;
            $kirby  = App::instance();
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $path   = str_replace('+', '/', rawurldecode($encodedPath));

            if (!Helpers::validatePath($path, $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $folder = $kirby->page($slug . '/' . $path);

            if (!$folder) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            if (!Helpers::can($folder, 'delete')) {
                return Helpers::forbidden(Helpers::t('msg.folder.delete'));
            }

            $root = $folder->root();

            try {
                $kirby->impersonate('kirby', function () use ($folder) {
                    $folder->delete(true);
                });
            } catch (\Throwable $e) {
                error_log('[MediaHub] folder delete failed: ' . $e->getMessage());
                return ['status' => 'error', 'message' => Helpers::t('msg.failed')];
            }

            // Kirby only removes the directory when it ends up empty. Orphaned
            // sidecars ("photo.jpg.txt" without "photo.jpg", left by older
            // versions' WebP conversion) kept it alive, so the folder stayed
            // listed until a second delete. Clean those up, then verify.
            if (is_dir($root)) {
                $left = Helpers::removeOrphanSidecars($root);
                if (is_dir($root)) {
                    error_log('[MediaHub] folder delete incomplete, remaining: ' . implode(', ', $left));
                    return ['status' => 'error', 'message' => Helpers::t('msg.folder.partial', ['names' => implode(', ', array_slice($left, 0, 5))])];
                }
            }

            return ['status' => 'ok'];
        },
    ],

    // ── 8b. Rename a folder (title + slug; file UUIDs stay intact) ──────────
    // In a translation only the title of that language changes: the folder has
    // one directory, so its slug belongs to the default language.
    [
        'pattern' => 'media-hub/folders/(:any)',
        'method'  => 'PATCH',
        'auth'    => true,
        'action'  => function (string $encodedPath) {
            if ($guard = Helpers::requirePro()) return $guard;

            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $path  = str_replace('+', '/', rawurldecode($encodedPath));
            $title = trim((string) $kirby->request()->get('title', ''));

            if ($path === '' || !Helpers::validatePath($path, $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $folder = $kirby->page($slug . '/' . $path);

            // An orphaned sidecar ("photo.jpg.txt" without "photo.jpg") makes
            // Kirby pick it as the content file, so the folder reports the wrong
            // template and changeTitle() would write into it. Clean those up
            // and look the folder up again from disk.
            if (
                $folder &&
                $folder->intendedTemplate()->name() !== 'media-hub-folder' &&
                is_file($folder->root() . '/media-hub-folder.txt') &&
                Helpers::removeOrphanSidecarsIn($folder->root()) > 0
            ) {
                $folder->parent()?->purge();
                $folder = $kirby->page($slug . '/' . $path);
            }

            if (!$folder || $folder->intendedTemplate()->name() !== 'media-hub-folder') {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            if ($title === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.name')];
            }

            $changeSlug = $kirby->language()?->isDefault() ?? true;

            // Same slug rules as creating a folder
            $newSlug = Str::slug($title);

            if ($changeSlug && $newSlug === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.invalid')];
            }

            if (!Helpers::canRenameFolder($folder)) {
                return Helpers::forbidden(Helpers::t('msg.folder.rename'));
            }

            $parent  = $folder->parent();
            $sibling = $changeSlug ? $parent->findPageOrDraft($newSlug) : null;
            if ($sibling && !$sibling->is($folder)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.exists', ['name' => $title])];
            }

            try {
                // Runs as the current user, so Kirby re-checks its own rules.
                // changeSlug() moves the directory and rebuilds the UUID cache
                // for every file inside, so file:// references keep resolving.
                $renamed = $folder;
                if ($renamed->title()->value() !== $title) {
                    $renamed = $renamed->changeTitle($title);
                }
                if ($changeSlug && $renamed->uid() !== $newSlug) {
                    $renamed = $renamed->changeSlug($newSlug);
                }
            } catch (\Kirby\Exception\DuplicateException $e) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.exists', ['name' => $title])];
            } catch (\Kirby\Exception\PermissionException $e) {
                return Helpers::forbidden(Helpers::t('msg.folder.rename'));
            } catch (\Throwable $e) {
                error_log('[MediaHub] folder rename failed for ' . $path . ': ' . $e->getMessage());
                return ['status' => 'error', 'message' => Helpers::t('msg.failed')];
            }

            $parentPath = $parent->id() === $slug ? '' : substr($parent->id(), strlen($slug) + 1);
            $newPath    = ($parentPath !== '' ? $parentPath . '/' : '') . $renamed->uid();

            return [
                'status' => 'ok',
                'data'   => [
                    'oldPath' => $path,
                    'path'    => $newPath,
                    'slug'    => $renamed->uid(),
                    'title'   => Helpers::folderTitle($renamed),
                ],
            ];
        },
    ],

    // ── 8c. Move a folder (changeParent → slug/UUIDs stay intact) ───────────
    [
        'pattern' => 'media-hub/folders/(:any)/move',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function (string $encodedPath) {
            if ($guard = Helpers::requirePro()) return $guard;
            if (!Helpers::canMoveFolders()) return Helpers::forbidden(Helpers::t('msg.folder.move'));

            $kirby      = App::instance();
            $slug       = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $path       = str_replace('+', '/', rawurldecode($encodedPath));
            $targetPath = trim((string) $kirby->request()->get('target', ''));

            if (!Helpers::validatePath($path, $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $folder = $kirby->page($slug . '/' . $path);
            if (!$folder || !Helpers::isInsideRoot($folder->id(), $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            if ($targetPath !== '' && !Helpers::validatePath($targetPath, $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            // Target must be top-level (no slashes) — moving into a subfolder would create level 3
            if ($targetPath !== '' && str_contains($targetPath, '/')) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.levels')];
            }

            // Cannot move into itself or a descendant
            if ($targetPath !== '' && ($targetPath === $path || str_starts_with($targetPath, $path . '/'))) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.itself')];
            }

            // Moving a folder that has children into another folder would create level 3
            if ($targetPath !== '' && $folder->children()->count() > 0) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.hassub')];
            }

            $root   = $kirby->page($slug);
            $target = $targetPath !== ''
                ? $root->find($targetPath)
                : $root;

            if (!$target) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            // Already in the right place — no-op
            if ($folder->parent()->id() === $target->id()) {
                $currentPath = substr($folder->id(), strlen($slug) + 1);
                return ['status' => 'ok', 'data' => ['oldPath' => $currentPath, 'path' => $currentPath, 'slug' => $folder->uid(), 'title' => Helpers::folderTitle($folder)]];
            }

            $folderSlug = $folder->uid();

            if ($target->findPageOrDraft($folderSlug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.exists', ['name' => Helpers::folderTitle($folder)])];
            }

            try {
                // Replicate move() internals directly to bypass commit()'s blueprint
                // acceptance check, which rejects the media-hub root as a valid parent
                // even though it already holds media-hub-folder children.
                $moved = $kirby->impersonate('kirby', function () use ($folder, $target) {
                    $newRoot = $target->root() . '/' . $folder->dirname();

                    // Clear UUID entries so stale paths are not served while moving.
                    $folder->uuid()?->clear(true);

                    // Atomic directory move (rename under the hood on the same volume).
                    if (\Kirby\Filesystem\Dir::move($folder->root(), $newRoot) !== true) {
                        throw new \RuntimeException('Directory move failed');
                    }

                    // Thumbnails are keyed by page ID; they're now stale.
                    \Kirby\Filesystem\Dir::remove($folder->mediaRoot());

                    // Flush parent's in-memory collection so the new child is visible.
                    $target->purge();

                    $newPage = $target->childrenAndDrafts()->find($folder->uid());
                    if (!$newPage) {
                        throw new \RuntimeException('Moved page not found after move');
                    }

                    // Re-populate UUID cache for all files at the new location.
                    $newPage->uuid()?->populate(recursive: true);

                    return $newPage;
                });
            } catch (\Throwable $e) {
                error_log('[MediaHub] folder move failed for ' . $path . ': ' . $e->getMessage());
                return ['status' => 'error', 'message' => Helpers::t('msg.failed')];
            }

            // Flush UUID cache so file:// references immediately resolve to new paths.
            try { $kirby->cache('uuid')->flush(); } catch (\Throwable $e) {}

            $newPath = $targetPath !== ''
                ? $targetPath . '/' . $moved->uid()
                : $moved->uid();

            return [
                'status' => 'ok',
                'data'   => [
                    'oldPath' => $path,
                    'path'    => $newPath,
                    'slug'    => $moved->uid(),
                    'title'   => Helpers::folderTitle($moved),
                ],
            ];
        },
    ],

    // ── 8d. Reorder top-level folders (adjust num prefixes) ─────────────────
    [
        'pattern' => 'media-hub/folders-reorder',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;

            $kirby        = App::instance();
            $mediaHubSlug = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $order        = $kirby->request()->get('order', []);

            if (!is_array($order) || count($order) < 2) {
                return ['status' => 'ok'];
            }

            foreach ($order as $folderSlug) {
                if (!is_string($folderSlug) || trim($folderSlug) === '' || str_contains($folderSlug, '/')) {
                    return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
                }
            }

            $root = $kirby->page($mediaHubSlug);
            if (!$root) {
                return ['status' => 'error', 'message' => Helpers::t('msg.root')];
            }

            try {
                $kirby->impersonate('kirby', function () use ($root, $order) {
                    // Phase 1: move all to high temp nums to avoid rename conflicts
                    foreach ($order as $i => $folderSlug) {
                        $root->purge();
                        $page = $root->find($folderSlug);
                        if ($page) {
                            $page->changeNum(1000 + $i);
                        }
                    }
                    // Phase 2: assign final 1-based positions
                    foreach ($order as $i => $folderSlug) {
                        $root->purge();
                        $page = $root->find($folderSlug);
                        if ($page) {
                            $page->changeNum($i + 1);
                        }
                    }
                });
            } catch (\Throwable $e) {
                error_log('[MediaHub] folder reorder failed: ' . $e->getMessage());
                return ['status' => 'error', 'message' => Helpers::t('msg.failed')];
            }

            return ['status' => 'ok'];
        },
    ],

    // ── 9. Usage tracking — all pages referencing a file UUID ──────────────
    [
        'pattern' => 'media-hub/usage/(:any)',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function (string $uuid) {
            $kirby  = App::instance();
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $uuid  = rawurldecode($uuid);
            // Same scope as Helpers::usageCounts(), so this list and the
            // "unused" filter never disagree
            $usage = Helpers::usages($slug)[$uuid] ?? ['count' => 0, 'usages' => []];

            return [
                'uuid'   => $uuid,
                'count'  => $usage['count'],
                'usages' => $usage['usages'],
            ];
        },
    ],

    // ── 9b. Which files would be missed? Asked before deleting several files ─
    // Body: { ids: [...] } or { folder: 'path' } (incl. subfolders). Read-only.
    [
        'pattern' => 'media-hub/delete-check',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            $kirby  = App::instance();
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $folder = trim((string) $kirby->request()->get('folder', ''));
            $files  = [];

            if ($folder !== '') {
                if (!Helpers::validatePath($folder, $slug)) {
                    return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')], 404);
                }
                $files = Helpers::hubFiles($kirby->page($slug . '/' . $folder));
            } else {
                foreach ((array) $kirby->request()->get('ids', []) as $encodedId) {
                    $file = Helpers::loadScopedFile(str_replace('+', '/', rawurldecode((string) $encodedId)), $slug);
                    // Files that can't be loaded can't be deleted either
                    if ($file instanceof \Kirby\Cms\File) {
                        $files[] = $file;
                    }
                }
            }

            $uuids = $files ? Helpers::usageCounts($slug) : [];
            $used  = array_filter($files, fn ($file) => isset($uuids[$file->uuid()->id()]));

            return [
                'total' => count($files),
                'used'  => array_values(array_map(fn ($file) => $file->filename(), $used)),
            ];
        },
    ],

    // ── 10. Dashboard stats ─────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/stats',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            if (!$root) {
                return ['total' => 0, 'unused' => null, 'folders' => 0, 'byType' => [], 'recent' => [], 'largest' => []];
            }

            // Gather all files from the media hub tree
            $allFiles = [];
            foreach ($root->files() as $f) {
                $allFiles[] = $f;
            }
            foreach ($root->index() as $child) {
                foreach ($child->files() as $f) {
                    $allFiles[] = $f;
                }
            }

            $total   = count($allFiles);
            $folders = $root->index()->filterBy('intendedTemplate', 'media-hub-folder')->count();
            $byType  = [];
            $sizes   = [];

            foreach ($allFiles as $file) {
                $t          = $file->type();
                $byType[$t] = ($byType[$t] ?? 0) + 1;
                $sizes[]    = [
                    'filename' => $file->filename(),
                    'size'     => $file->size(),
                    'niceSize' => $file->niceSize(),
                    'id'       => $file->id(),
                    'type'     => $file->type(),
                ];
            }

            usort($sizes, fn ($a, $b) => $b['size'] <=> $a['size']);
            $largest = array_slice($sizes, 0, 5);

            // 5 most recently modified
            usort($allFiles, fn ($a, $b) => $b->modified() <=> $a->modified());
            $recent = [];
            foreach (array_slice($allFiles, 0, 5) as $f) {
                $recent[] = [
                    'filename' => $f->filename(),
                    'modified' => $f->modified('Y-m-d'),
                    'id'       => $f->id(),
                    'type'     => $f->type(),
                ];
            }

            return [
                'total'   => $total,
                'unused'  => null, // use GET media-hub/stats/unused for on-demand count
                'folders' => $folders,
                'byType'  => $byType,
                'recent'  => $recent,
                'largest' => $largest,
            ];
        },
    ],

    // ── 11. Check counts: unused files, images without alt text ─────────────
    [
        'pattern' => 'media-hub/stats/unused',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            if (!$root) {
                return ['total' => 0, 'unused' => 0, 'missingAlt' => 0, 'duplicates' => 0, 'hasAudio' => false];
            }

            $used       = Helpers::usageCounts($slug);
            $unused     = 0;
            $missingAlt = 0;
            $hasAudio   = false;
            $files      = Helpers::hubFiles($root);
            foreach ($files as $file) {
                if (!isset($used[$file->uuid()->id()])) $unused++;
                if (Helpers::isAltMissing($file)) $missingAlt++;
                if ($file->type() === 'audio') $hasAudio = true;
            }

            // Redundant copies, like `exactWasted` of the duplicates route;
            // null where that route is not available
            $duplicates = null;
            if (!Helpers::requirePro() && count($files) <= Helpers::MAX_DUPLICATE_SCAN) {
                $duplicates = count($files) - count(array_unique(Helpers::fileHashes($files)));
            }

            return [
                'total'      => count($files),
                'unused'     => $unused,
                'missingAlt' => $missingAlt,
                'duplicates' => $duplicates,
                'hasAudio'   => $hasAudio, // the type filter only offers it then
            ];
        },
    ],

    // ── Texts of the picker field, in the language of the Panel's dropdown ──
    [
        'pattern' => 'media-hub/labels',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => fn () => ['labels' => Helpers::labels()],
    ],

    // ── 12. Picker — search all media-hub files for the picker field ────────
    [
        'pattern' => 'media-hub/picker',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            $kirby  = App::instance();
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root   = $kirby->page($slug);
            $query  = trim((string) $kirby->request()->get('q', ''));
            $type   = (string) $kirby->request()->get('type', '');
            $folder = trim((string) $kirby->request()->get('folder', ''));
            $tag    = trim((string) $kirby->request()->get('tag', ''));
            $limit  = min(1000, max(1, (int) $kirby->request()->get('limit', 30)));
            $page   = max(1, (int) $kirby->request()->get('page', 1));
            $offset = max(0, (int) $kirby->request()->get('offset', ($page - 1) * $limit));

            if (!$root) {
                return ['data' => [], 'folders' => [], 'pagination' => ['total' => 0, 'page' => 1, 'limit' => $limit]];
            }

            // Collect files — specific folder or all
            $allFiles = [];
            if ($folder) {
                if (!Helpers::validatePath($folder, $slug)) {
                    return ['data' => [], 'pagination' => ['total' => 0, 'page' => 1, 'limit' => 30], 'folderTree' => [], 'tags' => []];
                }
                $folderPage = $kirby->page($slug . '/' . $folder);
                if ($folderPage) {
                    foreach ($folderPage->files() as $f) {
                        $allFiles[] = $f;
                    }
                }
            } else {
                foreach ($root->files() as $f) {
                    $allFiles[] = $f;
                }
                foreach ($root->index() as $child) {
                    foreach ($child->files() as $f) {
                        $allFiles[] = $f;
                    }
                }
            }

            // Type filter
            if ($type) {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => $f->type() === $type));
            }

            // Build tag list from type-filtered files so sidebar only shows tags
            // that actually have matching files in the current context
            $tagCounts = [];
            foreach ($allFiles as $f) {
                $raw = (string) $f->content()->get('tags')->value();
                if ($raw === '') continue;
                foreach (array_map('trim', explode(',', $raw)) as $t) {
                    if ($t !== '') $tagCounts[$t] = ($tagCounts[$t] ?? 0) + 1;
                }
            }
            arsort($tagCounts);
            $tagList = [];
            foreach ($tagCounts as $t => $count) {
                $tagList[] = ['tag' => $t, 'count' => $count];
            }

            // Tag filter
            if ($tag !== '') {
                $allFiles = array_values(array_filter($allFiles, function ($f) use ($tag) {
                    $raw  = (string) $f->content()->get('tags')->value();
                    $tags = array_filter(array_map('trim', explode(',', $raw)));
                    return in_array($tag, $tags, true);
                }));
            }

            // Full-text search: filename, title, alt, description, copyright, photographer
            if ($query !== '') {
                $allFiles = array_values(array_filter($allFiles, fn ($f) => Helpers::matchesSearch($f, $query)));
            }

            $allFiles = array_values($allFiles);
            $total    = count($allFiles);
            $slice    = array_slice($allFiles, $offset, $limit);

            $data = [];
            foreach ($slice as $file) {
                $thumb = null;
                if ($file->type() === 'image') {
                    try {
                        $thumb = $file->thumb(['width' => 400])->url();
                    } catch (\Throwable $e) {
                        $thumb = $file->url();
                    }
                }
                $data[] = [
                    'id'       => $file->id(),
                    'uuid'     => 'file://' . $file->uuid()->id(),
                    'filename' => $file->filename(),
                    'url'      => $file->url(),
                    'thumb'    => $thumb,
                    'type'     => $file->type(),
                    'title'    => Helpers::fileTitle($file),
                    'alt'      => (string) $file->content()->get('alt')->value(),
                    'focus'    => (string) $file->content()->get('focus')->value(),
                ];
            }

            return [
                'data'        => $data,
                // lets the picker build the upload target: pages/<root>+<folder>/files
                'root'        => $slug,
                'folderTree'  => Helpers::folderTree($root),
                'tags'        => $tagList,
                'pagination'  => [
                    'total' => $total,
                    'page'  => $page,
                    'limit' => $limit,
                ],
            ];
        },
    ],

    // ── 13. Unique uploaders (for Smart Filter dropdown) ───────────────────
    [
        'pattern' => 'media-hub/uploaders',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            if (!$root) return ['data' => []];

            $allFiles = [];
            foreach ($root->files() as $f) $allFiles[] = $f;
            foreach ($root->index() as $child) {
                foreach ($child->files() as $f) $allFiles[] = $f;
            }

            $uploaders = [];
            foreach ($allFiles as $f) {
                $u = (string) $f->content()->get('uploadedby')->value();
                if ($u && !in_array($u, $uploaders, true)) {
                    $uploaders[] = $u;
                }
            }
            sort($uploaders);

            return ['data' => $uploaders];
        },
    ],

    // ── 14. All unique tags across the media hub ────────────────────────────
    [
        'pattern' => 'media-hub/tags',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            if (!$root) {
                return ['data' => []];
            }

            $allFiles = [];
            foreach ($root->files() as $f) {
                $allFiles[] = $f;
            }
            foreach ($root->index() as $child) {
                foreach ($child->files() as $f) {
                    $allFiles[] = $f;
                }
            }

            $tagCounts = [];
            foreach ($allFiles as $f) {
                $raw = (string) $f->content()->get('tags')->value();
                if ($raw === '') continue;
                foreach (array_map('trim', explode(',', $raw)) as $tag) {
                    if ($tag === '') continue;
                    $tagCounts[$tag] = ($tagCounts[$tag] ?? 0) + 1;
                }
            }

            arsort($tagCounts);

            $data = [];
            foreach ($tagCounts as $tag => $count) {
                $data[] = ['tag' => $tag, 'count' => $count];
            }

            return ['data' => $data];
        },
    ],

    // ── 15. Delete a tag from all files ────────────────────────────────────
    [
        'pattern' => 'media-hub/tags/(:any)',
        'method'  => 'DELETE',
        'auth'    => true,
        'action'  => function (string $encodedTag) {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);
            $tag   = trim(rawurldecode($encodedTag));

            if (!$root || $tag === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.tag')];
            }

            $allFiles = [];
            foreach ($root->files() as $f) {
                $allFiles[] = $f;
            }
            foreach ($root->index() as $child) {
                foreach ($child->files() as $f) {
                    $allFiles[] = $f;
                }
            }

            $updated = 0;
            $errors  = [];
            foreach ($allFiles as $file) {
                $raw      = (string) $file->content()->get('tags')->value();
                $existing = array_filter(array_map('trim', explode(',', $raw)));
                if (!in_array($tag, $existing, true)) continue;

                if (!Helpers::can($file, 'update')) {
                    $errors[] = Helpers::t('msg.bulk.permission', ['name' => $file->filename()]);
                    continue;
                }

                $newTags = array_values(array_filter($existing, fn($t) => $t !== $tag));
                try {
                    $kirby->impersonate('kirby', fn () => $file->update(['tags' => implode(', ', $newTags)]));
                    $updated++;
                } catch (\Throwable $e) {
                    error_log('[MediaHub] tag delete failed for ' . $file->filename() . ': ' . $e->getMessage());
                    $errors[] = Helpers::t('msg.bulk.failed', ['name' => $file->filename()]);
                }
            }

            return ['status' => 'ok', 'data' => ['updated' => $updated, 'tag' => $tag], 'errors' => $errors];
        },
    ],

    // ── 16. Bulk delete ─────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/bulk/delete',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            $kirby   = App::instance();
            $slug    = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $ids     = (array) $kirby->request()->get('ids', []);
            $deleted = 0;
            $errors  = [];

            foreach ($ids as $encodedId) {
                $id   = str_replace('+', '/', rawurldecode((string) $encodedId));
                $file = Helpers::loadScopedFile($id, $slug);
                if ($file instanceof \Kirby\Http\Response) { $errors[] = Helpers::t('msg.bulk.access', ['name' => basename($id)]); continue; }
                if (!Helpers::canDeleteFile($file)) { $errors[] = Helpers::t('msg.bulk.permission', ['name' => basename($id)]); continue; }
                try {
                    $file->delete();
                    $deleted++;
                } catch (\Throwable $e) {
                    error_log('[MediaHub] bulk delete failed for ' . basename($id) . ': ' . $e->getMessage());
                    $errors[] = Helpers::t('msg.bulk.failed', ['name' => basename($id)]);
                }
            }

            return ['status' => 'ok', 'deleted' => $deleted, 'errors' => $errors];
        },
    ],

    // ── 17. Bulk move ────────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/bulk/move',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;
            $kirby        = App::instance();
            $slug         = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $ids          = (array) $kirby->request()->get('ids', []);
            $targetFolder = trim((string) $kirby->request()->get('targetFolder', ''));

            if ($targetFolder !== '' && !Helpers::validatePath($targetFolder, $slug)) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $target = $targetFolder !== ''
                ? $kirby->page($slug . '/' . $targetFolder)
                : $kirby->page($slug);

            if (!$target) {
                return ['status' => 'error', 'message' => Helpers::t('msg.folder.notfound')];
            }

            $moved  = 0;
            $errors = [];

            foreach ($ids as $encodedId) {
                $id   = str_replace('+', '/', rawurldecode((string) $encodedId));
                $file = Helpers::loadScopedFile($id, $slug);
                if ($file instanceof \Kirby\Http\Response) { $errors[] = Helpers::t('msg.bulk.access', ['name' => basename($id)]); continue; }
                if ($file->parent()->id() === $target->id()) { $moved++; continue; }

                // A move is create-in-target + delete-in-source for the real user
                if (!Helpers::can($file, 'delete') || !Helpers::canCreateFile($target, $file->filename())) {
                    $errors[] = Helpers::t('msg.bulk.permission', ['name' => $file->filename()]);
                    continue;
                }
                if ($target->file($file->filename())) {
                    $errors[] = Helpers::t('msg.bulk.exists', ['name' => $file->filename()]);
                    continue;
                }

                try {
                    $kirby->impersonate('kirby', function () use ($file, $target) {
                        $content  = $file->content()->toArray();
                        $oldUuid  = $file->uuid()->id();
                        $modified = filemtime($file->root());

                        $newFile = $target->createFile([
                            'source'   => $file->root(),
                            'filename' => $file->filename(),
                            'template' => 'media-hub-asset',
                            'content'  => $content,
                        ]);
                        if (method_exists($file->storage(), 'copyAll')) {
                            // The content of every language as it was, including the
                            // UUID, so existing references remain valid
                            $file->storage()->copyAll(to: $newFile->storage());
                        } else {
                            $newFile->update(['uuid' => $oldUuid]);
                        }
                        // A moved file isn't a new one
                        if ($modified !== false) {
                            @touch($newFile->root(), $modified);
                        }
                        $file->delete();
                    });
                    $moved++;
                } catch (\Throwable $e) {
                    error_log('[MediaHub] bulk move failed for ' . $file->filename() . ': ' . $e->getMessage());
                    $errors[] = Helpers::t('msg.bulk.failed', ['name' => $file->filename()]);
                }
            }

            return ['status' => 'ok', 'moved' => $moved, 'errors' => $errors];
        },
    ],

    // ── 18. Bulk rename ──────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/bulk/rename',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;
            $kirby   = App::instance();
            $slug    = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $ids     = (array) $kirby->request()->get('ids', []);
            $pattern = trim((string) $kirby->request()->get('pattern', ''));
            $startAt = max(1, (int) $kirby->request()->get('startAt', 1));

            if ($pattern === '') {
                return ['status' => 'error', 'message' => Helpers::t('msg.pattern')];
            }
            if (count($ids) > 1 && !str_contains($pattern, '{n}')) {
                return ['status' => 'error', 'message' => Helpers::t('msg.pattern.n')];
            }

            $renamed = 0;
            $errors  = [];
            $i       = $startAt;

            foreach ($ids as $encodedId) {
                $id   = str_replace('+', '/', rawurldecode((string) $encodedId));
                $file = Helpers::loadScopedFile($id, $slug);
                if ($file instanceof \Kirby\Http\Response) { $errors[] = Helpers::t('msg.bulk.access', ['name' => basename($id)]); $i++; continue; }

                $newSlug = Str::slug(str_replace('{n}', $i, $pattern));
                if ($newSlug === '') { $errors[] = Helpers::t('msg.bulk.name', ['name' => $file->filename()]); $i++; continue; }
                if (!Helpers::can($file, 'changeName')) { $errors[] = Helpers::t('msg.bulk.permission', ['name' => $file->filename()]); $i++; continue; }

                try {
                    $kirby->impersonate('kirby', function () use ($file, $newSlug) {
                        $file->changeName($newSlug);
                    });
                    $renamed++;
                } catch (\Throwable $e) {
                    error_log('[MediaHub] bulk rename failed for ' . $file->filename() . ': ' . $e->getMessage());
                    $errors[] = Helpers::t('msg.bulk.failed', ['name' => $file->filename()]);
                }
                $i++;
            }

            return ['status' => 'ok', 'renamed' => $renamed, 'errors' => $errors];
        },
    ],

    // ── 19. Bulk tag ─────────────────────────────────────────────────────────
    [
        'pattern' => 'media-hub/bulk/tag',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            if ($guard = Helpers::requireAdmin()) return $guard;
            $kirby  = App::instance();
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $ids    = (array) $kirby->request()->get('ids', []);
            $tags   = array_values(array_filter(array_map('trim', (array) $kirby->request()->get('tags', []))));
            $action = trim((string) $kirby->request()->get('action', 'add')); // add | remove | set

            $updated = 0;
            $errors  = [];

            foreach ($ids as $encodedId) {
                $id   = str_replace('+', '/', rawurldecode((string) $encodedId));
                $file = Helpers::loadScopedFile($id, $slug);
                if ($file instanceof \Kirby\Http\Response) { $errors[] = Helpers::t('msg.bulk.access', ['name' => basename($id)]); continue; }
                if (!Helpers::can($file, 'update')) { $errors[] = Helpers::t('msg.bulk.permission', ['name' => $file->filename()]); continue; }

                $raw      = (string) $file->content()->get('tags')->value();
                $existing = $raw !== '' ? array_map('trim', explode(',', $raw)) : [];

                if ($action === 'set') {
                    $newTags = $tags;
                } elseif ($action === 'remove') {
                    $newTags = array_values(array_diff($existing, $tags));
                } else {
                    $newTags = array_values(array_unique(array_merge($existing, $tags)));
                }

                try {
                    $kirby->impersonate('kirby', function () use ($file, $newTags) {
                        $file->update(['tags' => implode(', ', $newTags)]);
                    });
                    $updated++;
                } catch (\Throwable $e) {
                    error_log('[MediaHub] bulk tag failed for ' . $file->filename() . ': ' . $e->getMessage());
                    $errors[] = Helpers::t('msg.bulk.failed', ['name' => $file->filename()]);
                }
            }

            return ['status' => 'ok', 'updated' => $updated, 'errors' => $errors];
        },
    ],

    // ── 20. Duplicate detection ──────────────────────────────────────────────
    [
        'pattern' => 'media-hub/duplicates',
        'method'  => 'GET',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            // Read-only, so open to everyone with access to the Media Hub.
            // Deleting a copy checks the user's permission for that file.
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $root  = $kirby->page($slug);

            if (!$root) {
                return ['exact' => [], 'similar' => [], 'stats' => ['exactGroups' => 0, 'exactWasted' => 0, 'similarGroups' => 0]];
            }

            // Gather all files once
            $allFiles = Helpers::hubFiles($root);

            // Reject oversized libraries to prevent memory exhaustion / timeout DoS
            $limit = Helpers::MAX_DUPLICATE_SCAN;
            if (count($allFiles) > $limit) {
                return \Kirby\Http\Response::json([
                    'status'   => 'error',
                    'message'  => Helpers::t('duplicates.toolarge'),
                    'tooLarge' => true,
                ], 422);
            }

            // Compute MD5 hashes once (reused for both exact + similar checks)
            $hashById = Helpers::fileHashes($allFiles);

            // Where each copy is used, so editors can decide which one to keep
            $usages    = Helpers::usages($slug);
            $serialize = function (\Kirby\Cms\File $file) use ($usages) {
                $usage = $usages[$file->uuid()->id()] ?? ['count' => 0, 'usages' => []];
                return Helpers::serializeFile($file) + ['usageCount' => $usage['count'], 'usages' => $usage['usages']];
            };

            // ── Exact duplicates (identical content by hash) ─────────────────
            $hashMap = [];
            foreach ($allFiles as $file) {
                $h = $hashById[$file->id()];
                $hashMap[$h][] = $file;
            }

            $exactGroups    = [];
            $exactHashSet   = [];
            foreach ($hashMap as $hash => $group) {
                if (count($group) < 2) continue;
                $exactHashSet[] = $hash;
                usort($group, fn ($a, $b) => $a->modified() <=> $b->modified());
                $exactGroups[] = [
                    'hash'  => $hash,
                    'files' => array_map($serialize, $group),
                ];
            }

            // ── Similar names (same base after stripping version suffixes) ────
            $getBase = function (string $filename): string {
                $name = mb_strtolower(pathinfo($filename, PATHINFO_FILENAME));
                $patterns = [
                    '/-+final$/i', '/-+copy$/i', '/-+v\d+$/i', '/-+\d+$/',
                    '/_+\d+$/',    '/\(\d+\)$/', '/-+new$/i',   '/-+old$/i',
                    '/-+backup$/i','/-+revised$/i','/-+updated$/i','/-+original$/i',
                ];
                $prev = null;
                while ($prev !== $name) {
                    $prev = $name;
                    foreach ($patterns as $p) {
                        $name = preg_replace($p, '', $name);
                    }
                }
                return trim($name, '-_ ');
            };

            $nameMap = [];
            foreach ($allFiles as $file) {
                $base = $getBase($file->filename());
                if (mb_strlen($base) < 3) continue; // skip very short stems
                $nameMap[$base][] = $file;
            }

            $similarGroups = [];
            foreach ($nameMap as $base => $group) {
                if (count($group) < 2) continue;
                // If the whole group shares one hash, it's already in exactGroups
                $groupHashes = array_unique(array_map(fn ($f) => $hashById[$f->id()], $group));
                if (count($groupHashes) === 1 && in_array(reset($groupHashes), $exactHashSet, true)) continue;
                usort($group, fn ($a, $b) => strcmp($a->filename(), $b->filename()));
                $similarGroups[] = [
                    'baseName' => $base,
                    'files'    => array_map($serialize, $group),
                ];
            }

            $exactWasted = (int) array_sum(array_map(fn ($g) => count($g['files']) - 1, $exactGroups));

            return [
                'exact'   => $exactGroups,
                'similar' => $similarGroups,
                'stats'   => [
                    'exactGroups'   => count($exactGroups),
                    'exactWasted'   => $exactWasted,
                    'similarGroups' => count($similarGroups),
                ],
            ];
        },
    ],

    // ── 21. Merge identical files ───────────────────────────────────────────
    // Body: { keep: id, remove: [ids] }. Every use of the removed copies is
    // switched to the kept file, then the copies are deleted.
    [
        'pattern' => 'media-hub/duplicates/merge',
        'method'  => 'POST',
        'auth'    => true,
        'action'  => function () {
            if ($guard = Helpers::requirePro()) return $guard;
            $kirby = App::instance();
            $slug  = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $load  = fn ($id) => Helpers::loadScopedFile(str_replace('+', '/', rawurldecode((string) $id)), $slug);

            $keep   = $load($kirby->request()->get('keep', ''));
            $remove = array_values(array_unique(array_map('strval', (array) $kirby->request()->get('remove', []))));
            if ($keep instanceof \Kirby\Http\Response) return $keep;
            if ($remove === [] || count($remove) > Helpers::MAX_DUPLICATE_SCAN) {
                return \Kirby\Http\Response::json(['status' => 'error', 'message' => Helpers::t('msg.failed')], 400);
            }

            $copies = [];
            foreach ($remove as $id) {
                $copy = $load($id);
                if ($copy instanceof \Kirby\Http\Response) return $copy;
                $copies[] = $copy;
            }

            $result = Helpers::mergeFiles($keep, $copies, $slug);
            if ($result['status'] !== 'ok') {
                return \Kirby\Http\Response::json($result, 409);
            }
            return $result;
        },
    ],

];

return Helpers::guardAreaAccess($routes, [
    // used by the mediahubpicker field on any page — not Media Hub management
    'GET media-hub/picker',
    'GET media-hub/labels',
    'GET media-hub/previews',
    'GET media-hub/files/(:any)',
    'PATCH media-hub/files/(:any)/update',
    'POST media-hub/files/(:any)/suggest-alt',
    'POST media-hub/files/(:any)/replace',
]);
