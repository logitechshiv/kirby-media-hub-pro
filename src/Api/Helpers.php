<?php

namespace Kirbycode\MediaHub\Api;

use Kirby\Cms\App;
use Kirby\Cms\File;
use Kirby\Cms\ModelWithContent;
use Kirby\Cms\Page;
use Kirby\Http\Response;
use Kirby\Toolkit\Str;

class Helpers
{
    /** Largest library the duplicate scan handles */
    public const MAX_DUPLICATE_SCAN = 500;

    /** Prefix of all translation keys */
    private const PREFIX = 'kirbycode.media-hub.';

    /** Words that stay lower case inside a readable name */
    private const SMALL_WORDS = [
        'und', 'oder', 'der', 'die', 'das', 'des', 'dem', 'den', 'von', 'vom', 'zu', 'zum', 'zur',
        'für', 'mit', 'im', 'in', 'am', 'an', 'auf', 'bei', 'aus',
        'and', 'or', 'of', 'the', 'for', 'to', 'with', 'on', 'at', 'by',
        'de', 'del', 'la', 'le', 'les', 'et', 'du', 'el', 'los', 'las', 'di', 'da', 'della', 'per', 'con',
    ];

    /** Spelling of common abbreviations in a readable name */
    private const ABBREVIATIONS = [
        'ki' => 'KI', 'ai' => 'AI', 'cnc' => 'CNC', 'pdf' => 'PDF', 'faq' => 'FAQ', 'led' => 'LED',
        'din' => 'DIN', 'iso' => 'ISO', 'usb' => 'USB', 'tv' => 'TV', 'qr' => 'QR', 'url' => 'URL',
        'seo' => 'SEO', 'ip' => 'IP', 'co2' => 'CO2', '3d' => '3D', 'gmbh' => 'GmbH', 'ag' => 'AG',
    ];

    /** Words in which ae, oe or ue is not an umlaut (German names only) */
    private const NO_UMLAUT = '/'
        . '[tdnsx]uell|blues$|valu|issue|venue|statue|revue|bluetooth|fuels?$|samuel|manuel'
        . '|guest|guerilla|influen|zuerst|zuein'
        . '|israel|michael|raphael|aero|paella|caesar|maestro'
        . '|poe[ts]|koeff|koex|oboe|aloe|shoe|phoenix|noel|goethe|boeing|oelek'
        . '/';

    /** Titles of the site's own pages by uid, per App instance */
    private static ?\WeakMap $pageTitles = null;

    /**
     * Language of the Media Hub's labels and messages: the language selected in
     * the Panel's language dropdown. Sites without languages, or with a language
     * the plugin has no texts for, use the Panel language of the user.
     */
    public static function labelLanguage(): string
    {
        $kirby = App::instance();

        foreach ([$kirby->language()?->code(), $kirby->user()?->language()] as $code) {
            $code = strtolower(substr((string) $code, 0, 2));
            if ($code !== '' && isset($kirby->extension('translations', $code, [])[self::PREFIX . 'locale'])) {
                return $code;
            }
        }

        return 'en';
    }

    /**
     * All texts in the label language, English where one is missing.
     *
     * @return array<string, string> key without prefix => text
     */
    public static function labels(): array
    {
        $kirby = App::instance();
        $texts = array_merge(
            $kirby->extension('translations', 'en', []),
            $kirby->extension('translations', self::labelLanguage(), [])
        );

        $labels = [];
        foreach ($texts as $key => $text) {
            if (str_starts_with($key, self::PREFIX)) {
                $labels[substr($key, strlen(self::PREFIX))] = $text;
            }
        }

        return $labels;
    }

    /**
     * One text in the label language. Only placeholders given in $data are replaced.
     */
    public static function t(string $key, array $data = []): string
    {
        $kirby = App::instance();
        $id    = self::PREFIX . $key;
        $text  = $kirby->extension('translations', self::labelLanguage(), [])[$id]
            ?? $kirby->extension('translations', 'en', [])[$id]
            ?? $key;

        $replace = [];
        foreach ($data as $name => $value) {
            $replace['{' . $name . '}'] = (string) $value;
        }

        return strtr($text, $replace);
    }

    /**
     * Turns a slug or filename into a readable name:
     * 'neue-loesungen' → 'Neue Lösungen', 'hero-video-poster' → 'Hero Video Poster'.
     */
    public static function readableName(string $name): string
    {
        $words = preg_split('/[\s_+-]+/u', $name, -1, PREG_SPLIT_NO_EMPTY) ?: [];
        if ($words === []) {
            return $name;
        }

        $kirby  = App::instance();
        $german = str_starts_with(
            strtolower((string) ($kirby->defaultLanguage()?->code() ?? $kirby->option('panel.language', 'en'))),
            'de'
        );

        foreach ($words as $i => $word) {
            // Capitals were set on purpose: IMG, iPhone, GmbH
            if ($word !== mb_strtolower($word)) {
                continue;
            }
            if (isset(self::ABBREVIATIONS[$word])) {
                $words[$i] = self::ABBREVIATIONS[$word];
                continue;
            }
            if ($german && !preg_match('/\d/', $word) && !preg_match(self::NO_UMLAUT, $word)) {
                // "neue", "Bauer", "Quelle" and endings like "blue" have no umlaut either
                $word = preg_replace(['/ae(?!$)/', '/oe(?!$)/', '/(?<![aeoq])ue(?!$)|(?<=e)ue(?=ber(?!at))|(?<=men)ue$/'], ['ä', 'ö', 'ü'], $word);
            }
            $words[$i] = $i > 0 && in_array($word, self::SMALL_WORDS, true)
                ? $word
                : mb_strtoupper(mb_substr($word, 0, 1)) . mb_substr($word, 1);
        }

        return implode(' ', $words);
    }

    /**
     * Name of a Media Hub folder as shown to editors. A proper title is shown
     * unchanged. If it is only a slug ("loesungen"), the title of the site page
     * with the same slug is used, or else the slug is made readable.
     */
    public static function folderTitle(Page $folder): string
    {
        $title = trim((string) $folder->title()->value());

        if (preg_match('/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/', $title) !== 1) {
            return $title;
        }

        return self::pageTitles()[$title] ?? self::readableName($title);
    }

    /**
     * @return array<string, string> uid => title in the current language
     */
    private static function pageTitles(): array
    {
        $kirby = App::instance();
        self::$pageTitles ??= new \WeakMap();

        // The current language can change within a request
        $cache = self::$pageTitles[$kirby] ?? [];
        $code  = self::languageCode();

        if (!isset($cache[$code])) {
            $slug   = $kirby->option('kirbycode.media-hub.root-slug', 'media-hub');
            $titles = [];
            foreach ($kirby->site()->index() as $page) {
                if (self::isInsideRoot($page->id(), $slug)) continue;
                $title = trim((string) $page->title()->value());
                // A page without a title reports its slug
                if ($title !== '' && $title !== $page->slug()) {
                    $titles[$page->uid()] ??= $title;
                }
            }
            $cache[$code] = $titles;
            self::$pageTitles[$kirby] = $cache;
        }

        return $cache[$code];
    }

    /**
     * The folder as the Panel needs it. Paths consist of uids: unlike slugs they
     * are the same in every language.
     */
    public static function serializeFolder(Page $folder, string $parentPath = ''): array
    {
        $path     = ($parentPath !== '' ? $parentPath . '/' : '') . $folder->uid();
        $children = [];

        // Media Hub folders have one level of subfolders
        if ($parentPath === '') {
            foreach ($folder->children()->listed() as $child) {
                $children[] = self::serializeFolder($child, $path);
            }
        }

        return [
            'id'        => $folder->id(),
            'slug'      => $folder->uid(),
            'path'      => $path,
            'title'     => self::folderTitle($folder),
            'fileCount' => $folder->files()->count(),
            'children'  => $children,
        ];
    }

    /** All listed folders with their subfolders */
    public static function folderTree(?Page $root): array
    {
        $tree = [];
        foreach ($root?->children()->listed() ?? [] as $folder) {
            $tree[] = self::serializeFolder($folder);
        }
        return $tree;
    }

    /**
     * Title of a file as shown to editors: the stored title, otherwise the
     * filename made readable.
     */
    public static function fileTitle(File $file): string
    {
        $title = trim((string) $file->content()->get('title')->value());

        return $title !== '' ? $title : self::readableName($file->name());
    }

    /** Whether $file matches a search text (any upper/lower case) */
    public static function matchesSearch(File $file, string $query): bool
    {
        $query = mb_strtolower($query);
        $texts = [$file->filename(), self::readableName($file->name())];
        foreach (['title', 'alt', 'description', 'copyright', 'photographer'] as $field) {
            $texts[] = (string) $file->content()->get($field)->value();
        }

        foreach ($texts as $text) {
            if (str_contains(mb_strtolower($text), $query)) {
                return true;
            }
        }

        return false;
    }

    public static function requirePro(): ?Response
    {
        if (!\Kirbycode\MediaHub\Licensing\LicenseManager::isPro()) {
            return Response::json([
                'status'  => 'error',
                'code'    => 402,
                'message' => self::t('msg.pro'),
            ], 402);
        }
        return null;
    }

    public static function requireAdmin(): ?Response
    {
        $user = App::instance()->user();
        if (!$user || $user->role()->id() !== 'admin') {
            return Response::json([
                'status'  => 'error',
                'message' => self::t('msg.admin'),
            ], 403);
        }
        return null;
    }

    /**
     * Whether the CURRENT (real) user may perform $action on $model, honouring
     * both the role permissions and the model's blueprint options.
     *
     * Always call this before any impersonate('kirby') block — the almighty
     * kirby user skips all of these checks.
     */
    public static function can(ModelWithContent $model, string $action): bool
    {
        try {
            return $model->permissions()->can($action) === true;
        } catch (\Throwable $e) {
            return false;
        }
    }

    /**
     * Whether the current user may delete $file from the Media Hub.
     *
     * Kirby's own file permissions (role + file blueprint) always apply. On top
     * of that, a site may restrict deletion to named roles via the option
     * `kirbycode.media-hub.delete-roles`, e.g. ['admin', 'manager']. Left unset
     * (the default) the Kirby permissions alone decide.
     */
    public static function canDeleteFile(File $file): bool
    {
        if (!self::can($file, 'delete')) {
            return false;
        }

        return self::roleAllowed('delete-roles');
    }

    /**
     * Role-level counterpart of canDeleteFile(), for Panel view props and the
     * file list: whether this user may delete files at all. Per-file blueprint
     * rules are still enforced on every actual delete.
     */
    public static function canDeleteFiles(): bool
    {
        $user = App::instance()->user();

        if ($user === null || $user->role()->permissions()->for('files', 'delete') !== true) {
            return false;
        }

        return self::roleAllowed('delete-roles');
    }

    /**
     * Whether the current user may rename $file. Kirby's `changeName`
     * permission applies first; `kirbycode.media-hub.rename-roles` can then
     * narrow it to named roles, exactly like `delete-roles` above.
     */
    public static function canRenameFile(File $file): bool
    {
        if (!self::can($file, 'changeName')) {
            return false;
        }

        return self::roleAllowed('rename-roles');
    }

    /**
     * Whether the current user may rename the Media Hub folder $folder: Kirby's
     * `changeTitle` and `changeSlug` permissions, narrowed by `rename-roles`
     * (the same option as for files).
     */
    public static function canRenameFolder(Page $folder): bool
    {
        if (!self::can($folder, 'changeTitle') || !self::can($folder, 'changeSlug')) {
            return false;
        }

        return self::roleAllowed('rename-roles');
    }

    /**
     * Role-level counterpart of canRenameFolder(), for the Panel view props.
     * Per-folder blueprint rules are still enforced on every actual rename.
     */
    public static function canRenameFolders(): bool
    {
        $user = App::instance()->user();

        if (
            $user === null ||
            $user->role()->permissions()->for('pages', 'changeTitle') !== true ||
            $user->role()->permissions()->for('pages', 'changeSlug') !== true
        ) {
            return false;
        }

        return self::roleAllowed('rename-roles');
    }

    /**
     * Whether the current user may move folders in the Media Hub.
     * Controlled by `kirbycode.media-hub.move-roles`, same idea as rename-roles.
     */
    public static function canMoveFolders(): bool
    {
        $user = App::instance()->user();

        if (
            $user === null ||
            $user->role()->permissions()->for('pages', 'changeSlug') !== true
        ) {
            return false;
        }

        return self::roleAllowed('move-roles');
    }

    /**
     * Checks the current user's role against `kirbycode.media-hub.{$key}`,
     * e.g. 'delete-roles'. No option set → every role that Kirby already
     * permits may perform the action.
     */
    private static function roleAllowed(string $key): bool
    {
        $roles = App::instance()->option('kirbycode.media-hub.' . $key);

        if ($roles === null) {
            return true;
        }

        $user = App::instance()->user();

        return $user !== null && in_array($user->role()->id(), (array) $roles, true);
    }

    /**
     * Whether the current user may create a file with the given template in $parent.
     * Uses an unsaved model so the file blueprint's `create` option is evaluated.
     */
    public static function canCreateFile(Page $parent, string $filename, string $template = 'media-hub-asset'): bool
    {
        return self::can(File::factory([
            'filename' => $filename,
            'parent'   => $parent,
            'template' => $template,
        ]), 'create');
    }

    /**
     * Whether the current user may create a child page with the given template.
     */
    public static function canCreatePage(Page $parent, string $slug, string $template): bool
    {
        return self::can(Page::factory([
            'slug'     => $slug,
            'template' => $template,
            'model'    => $template,
            'parent'   => $parent,
            'isDraft'  => true,
        ]), 'create');
    }

    /**
     * Honour the Panel area permission (`access: media-hub: false` in a user
     * blueprint). Kirby only enforces it for Panel views, not for plugin API
     * routes, so the routes check it themselves.
     */
    public static function requireAreaAccess(): ?Response
    {
        $kirby = App::instance();
        // App::panel() was added in Kirby 6; on Kirby 4/5 skip the area check
        // and rely on the role/permission guards that follow in each route
        if (!method_exists($kirby, 'panel')) {
            return null;
        }
        if ($kirby->panel()->access()->area('media-hub') !== true) {
            return self::forbidden(self::t('msg.access'));
        }
        return null;
    }

    /**
     * Wraps every route action with requireAreaAccess(), except the patterns
     * in $open. New routes are therefore protected by default.
     */
    public static function guardAreaAccess(array $routes, array $open): array
    {
        foreach ($routes as $i => $route) {
            if (in_array($route['method'] . ' ' . $route['pattern'], $open, true)) {
                continue;
            }
            $action = $route['action'];
            // Fully-qualified names only: Kirby runs route actions via
            // Closure::call($api), which rebinds scope — `self::` would then
            // resolve to Kirby\Api\Api. The inner action keeps the same $this.
            $routes[$i]['action'] = function (...$args) use ($action) {
                if ($guard = \Kirbycode\MediaHub\Api\Helpers::requireAreaAccess()) return $guard;
                return $action->call($this, ...$args);
            };
        }
        return $routes;
    }

    /**
     * Deletes orphaned sidecars ("name.ext.txt" whose "name.ext" is gone)
     * directly inside $dir, without touching subfolders or the folder's own
     * content file. Returns how many were removed.
     */
    public static function removeOrphanSidecarsIn(string $dir): int
    {
        $removed = 0;
        foreach (scandir($dir) ?: [] as $name) {
            $path = $dir . '/' . $name;
            if (!is_file($path) || !str_ends_with($name, '.txt')) continue;

            // Same rule as below: "photo.jpg.txt" without "photo.jpg"
            if (pathinfo(substr($name, 0, -4), PATHINFO_EXTENSION) !== ''
                && !file_exists(substr($path, 0, -4))
                && @unlink($path)) {
                $removed++;
            }
        }
        return $removed;
    }

    /**
     * Cleans up what Kirby leaves behind when deleting a Media Hub folder that
     * contains orphaned sidecars ("name.ext.txt" whose "name.ext" is gone).
     *
     * Kirby picks such an orphan as the folder's content file, so its delete
     * removes the orphan and leaves the real "media-hub-folder.txt". This
     * recursively deletes orphaned sidecars and leftover media-hub-folder
     * content files (incl. language variants), then removes directories that
     * became empty. Nothing else is touched. Returns the paths (relative to
     * $dir) of anything that is left.
     */
    public static function removeOrphanSidecars(string $dir): array
    {
        $left = [];
        foreach (scandir($dir) ?: [] as $name) {
            if ($name === '.' || $name === '..') continue;
            $path = $dir . '/' . $name;

            if (is_dir($path)) {
                foreach (self::removeOrphanSidecars($path) as $sub) {
                    $left[] = $name . '/' . $sub;
                }
                continue;
            }

            // "photo.jpg.txt" is a sidecar of "photo.jpg"; plain "folder.txt" is not
            $media = substr($path, 0, -4);
            $isOrphanSidecar = str_ends_with($name, '.txt')
                && pathinfo(substr($name, 0, -4), PATHINFO_EXTENSION) !== ''
                && !file_exists($media);

            $isFolderContent = preg_match('/^media-hub-folder(\.[a-z]{2,3}(-[a-z]{2,4})?)?\.txt$/i', $name) === 1;

            if (!($isOrphanSidecar || $isFolderContent) || !@unlink($path)) {
                $left[] = $name;
            }
        }

        if ($left === []) {
            @rmdir($dir);
        }

        return $left;
    }

    public static function forbidden(?string $message = null): Response
    {
        return Response::json(['status' => 'error', 'message' => $message ?? self::t('msg.forbidden')], 403);
    }

    public static function validatePath(string $path, string $root): bool
    {
        if ($path === '') return true;
        if (preg_match('#(^|/)\.\.(/|$)#', $path)) return false;
        if (str_contains($path, "\0")) return false;

        $page = App::instance()->page($root . '/' . $path);
        if (!$page) return false;

        return str_starts_with($page->id(), $root . '/');
    }

    /**
     * Returns true when $id is exactly the root slug or a direct descendant of it.
     * Uses an exact boundary check — str_starts_with($id, $root) alone would allow
     * a page named 'media-hub-evil' to match a root slug of 'media-hub'.
     */
    public static function isInsideRoot(string $id, string $root): bool
    {
        return $id === $root || str_starts_with($id, $root . '/');
    }

    /**
     * Load a file by ID and verify it lives within the Media Hub directory.
     * Returns 404 for both missing and out-of-scope files so the API does not
     * confirm whether a file exists outside the Media Hub.
     */
    public static function loadScopedFile(string $id, string $slug): File|Response
    {
        $file = App::instance()->file($id);
        if (!$file) {
            return Response::json(['status' => 'error', 'message' => self::t('msg.file.notfound')], 404);
        }
        if (!self::isInsideRoot($file->parent()->id(), $slug)) {
            return Response::json(['status' => 'error', 'message' => self::t('msg.file.notfound')], 404);
        }
        return $file;
    }

    /**
     * All files of the Media Hub: root level plus every folder.
     *
     * @return File[]
     */
    public static function hubFiles(Page $root): array
    {
        $files = array_values($root->files()->data());
        foreach ($root->index() as $folder) {
            array_push($files, ...array_values($folder->files()->data()));
        }
        return $files;
    }

    /**
     * Content hash per file ID. Files with a size no other file has can't have
     * an identical copy, so they are not read and get a unique placeholder.
     *
     * @param File[] $files
     * @return array<string, string> file ID => hash
     */
    public static function fileHashes(array $files): array
    {
        $sizes = array_map(fn (File $file) => (int) $file->size(), $files);
        $same  = array_count_values($sizes);

        $hashes = [];
        foreach ($files as $i => $file) {
            $hash = $same[$sizes[$i]] > 1 ? md5_file($file->root()) : false;
            $hashes[$file->id()] = $hash !== false ? $hash : 'unique:' . $file->id();
        }

        return $hashes;
    }

    /**
     * Code of the language the Panel is currently working in.
     */
    public static function languageCode(): string
    {
        return App::instance()->language()?->code() ?? 'default';
    }

    /**
     * UUIDs of all files referenced by a page or the site, grouped by field.
     *
     * Looks at every language and at unsaved changes, not only at the current
     * language: a file that is only used in a translation or a draft is in use.
     * Reads the stored content directly, so language fallbacks play no role.
     *
     * @return array<string, array<string, true>> field => [uuid => true]
     */
    public static function modelReferences(ModelWithContent $model): array
    {
        $codes = App::instance()->multilang()
            ? App::instance()->languages()->codes()
            : ['default'];
        $refs  = [];

        foreach (['latest', 'changes'] as $versionId) {
            $version = $model->version($versionId);
            foreach ($codes as $code) {
                foreach ($version->read($code) ?? [] as $field => $value) {
                    // "file://uuid" (pickers, KirbyText) and "/@/file/uuid" (permalinks);
                    // slashes may be escaped inside nested JSON
                    if (is_string($value) && preg_match_all('~(?:file:\\\\*/\\\\*/|/@\\\\*/file\\\\*/)([A-Za-z0-9_-]+)~', $value, $m)) {
                        foreach ($m[1] as $uuid) {
                            $refs[$field][$uuid] = true;
                        }
                    }
                }
            }
        }

        return $refs;
    }

    /**
     * Where the files are used outside the Media Hub: the site settings and
     * every page, including drafts, each once per file. Same scope as
     * usageCounts(). Pages the user may not read are counted, not named.
     *
     * @return array<string, array{count: int, usages: array}> uuid => usage
     */
    public static function usages(string $slug): array
    {
        $site   = App::instance()->site();
        $result = [];

        foreach (self::referencingModels($slug) as [$model, $refs]) {
            $isPage = $model instanceof Page;
            $seen   = [];
            foreach ($refs as $field => $uuids) {
                foreach (array_keys($uuids) as $uuid) {
                    if (isset($seen[$uuid])) continue;
                    $seen[$uuid] = true;
                    $result[$uuid]['count'] = ($result[$uuid]['count'] ?? 0) + 1;
                    $result[$uuid]['usages'] ??= [];
                    if ($isPage && !$model->isReadable()) continue;
                    $result[$uuid]['usages'][] = [
                        'pageId' => $isPage ? $model->id() : 'site',
                        'title'  => $isPage ? $model->title()->value() : self::t('usage.site'),
                        // Absolute URL: the link is a plain <a href>, not a Panel router link
                        'url'    => $model->panel()->url(),
                        'field'  => $field,
                    ];
                }
            }
        }

        return $result;
    }

    /**
     * The site and all pages outside the Media Hub that reference any file,
     * with their references (see modelReferences()).
     *
     * @return array<int, array{0: ModelWithContent, 1: array}>
     */
    public static function referencingModels(string $slug): array
    {
        $site   = App::instance()->site();
        $models = [];

        foreach ([$site, ...array_values($site->index(true)->data())] as $model) {
            if ($model instanceof Page && self::isInsideRoot($model->id(), $slug)) continue;
            $refs = self::modelReferences($model);
            if ($refs !== []) $models[] = [$model, $refs];
        }

        return $models;
    }

    /**
     * Fields that are filled from the copies when files are merged, if the
     * kept file has no text of its own in that language.
     */
    public const MERGE_FIELDS = ['title', 'alt', 'description', 'copyright', 'photographer'];

    /**
     * Merges identical files into one: every reference to a copy is switched
     * to $keep, empty texts of $keep are filled from the copies, then the
     * copies are deleted. Nothing changes if anything is not allowed.
     *
     * @param File[] $copies
     * @return array{status: string, message?: string, pages?: int, deleted?: int, errors?: string[]}
     */
    public static function mergeFiles(File $keep, array $copies, string $slug): array
    {
        $kirby = App::instance();
        $error = fn (string $message) => ['status' => 'error', 'message' => $message];

        // Identical content only: a merge must not change what visitors see
        $hash = md5_file($keep->root());
        foreach ($copies as $copy) {
            if ($copy->id() === $keep->id() || md5_file($copy->root()) !== $hash) {
                return $error(self::t('msg.merge.different'));
            }
            if (!self::canDeleteFile($copy)) {
                return $error(self::t('msg.file.delete'));
            }
        }

        // Every page using a copy must be editable now, or nothing is changed
        $old      = array_map(fn (File $copy) => $copy->uuid()->id(), $copies);
        $affected = [];
        $refused  = [];
        foreach (self::referencingModels($slug) as [$model, $refs]) {
            $uuids = array_replace([], ...array_values($refs));
            if (array_intersect($old, array_keys($uuids)) === []) continue;
            $name = $model instanceof Page ? $model->title()->value() : self::t('usage.site');
            if ($model->permissions()->can('update') !== true
                || ($model instanceof Page && !$model->isReadable())
                || $model->version('changes')->isLocked('*')
                || $model->version('latest')->isLocked('*')) {
                $refused[] = $name;
                continue;
            }
            $affected[] = $model;
        }
        if ($refused !== []) {
            return $error(self::t('msg.merge.locked', ['pages' => implode(', ', array_slice($refused, 0, 5))]));
        }

        // file://uuid and /@/file/uuid, with slashes escaped inside JSON
        $pattern = '~(file:\\\\*/\\\\*/|/@\\\\*/file\\\\*/)(' . implode('|', array_map(fn ($u) => preg_quote($u, '~'), $old)) . ')(?![A-Za-z0-9_-])~';
        $new     = $keep->uuid()->id();
        $codes   = $kirby->multilang() ? $kirby->languages()->codes() : ['default'];

        try {
            foreach ($affected as $model) {
                foreach (['latest', 'changes'] as $versionId) {
                    $version = $model->version($versionId);
                    foreach ($codes as $code) {
                        if (!$version->exists($code)) continue;
                        $fields  = $version->read($code) ?? [];
                        $changed = false;
                        foreach ($fields as $key => $value) {
                            if (!is_string($value)) continue;
                            $replaced = preg_replace($pattern, '${1}' . $new, $value);
                            if ($replaced !== $value) {
                                $fields[$key] = $replaced;
                                $changed      = true;
                            }
                        }
                        if ($changed) $version->replace($fields, $code);
                    }
                }
            }
        } catch (\Throwable $e) {
            // The copies still exist, so pages not switched yet keep working
            error_log('[MediaHub] merge failed: ' . $e->getMessage());
            return $error(self::t('msg.failed'));
        }

        try {
            self::fillFromCopies($keep, $copies, $codes);
        } catch (\Throwable $e) {
            // Texts are a bonus: the references are already switched
            error_log('[MediaHub] merge: texts not copied: ' . $e->getMessage());
        }

        $deleted = 0;
        $errors  = [];
        foreach ($copies as $copy) {
            try {
                $copy->delete();
                $deleted++;
            } catch (\Throwable $e) {
                $errors[] = $copy->filename();
            }
        }

        $kirby->cache('pages')->flush();

        return ['status' => 'ok', 'pages' => count($affected), 'deleted' => $deleted, 'errors' => $errors];
    }

    /**
     * Fills empty texts of $keep, per language, from the first copy that has one.
     *
     * @param File[] $copies
     */
    private static function fillFromCopies(File $keep, array $copies, array $codes): void
    {
        if (!self::isAiGenerated($keep) && array_filter($copies, fn (File $copy) => self::isAiGenerated($copy))) {
            $keep = self::setAiGenerated($keep, true);
        }

        foreach ($codes as $code) {
            $latest = $keep->version('latest');
            $fields = $latest->read($code) ?? [];
            $add    = [];
            foreach (self::MERGE_FIELDS as $field) {
                if (trim((string) ($fields[$field] ?? '')) !== '') continue;
                foreach ($copies as $copy) {
                    $value = trim((string) ($copy->version('latest')->read($code)[$field] ?? ''));
                    if ($value !== '') {
                        $add[$field] = $value;
                        break;
                    }
                }
            }
            if ($add === []) continue;
            if ($latest->exists($code)) {
                $latest->replace([...$fields, ...$add], $code);
            } else {
                $latest->create($add, $code);
            }
        }
    }

    /**
     * How often the files are used outside the Media Hub: in the site settings
     * and on every page, including drafts. Each of them counts once per file.
     * Unused files are not in the list.
     *
     * @return array<string, int> uuid => count
     */
    public static function usageCounts(string $slug): array
    {
        $site   = App::instance()->site();
        $counts = [];

        foreach ([$site, ...array_values($site->index(true)->data())] as $model) {
            if ($model instanceof Page && self::isInsideRoot($model->id(), $slug)) continue;
            $uuids = array_replace([], ...array_values(self::modelReferences($model)));
            foreach (array_keys($uuids) as $uuid) {
                $counts[$uuid] = ($counts[$uuid] ?? 0) + 1;
            }
        }

        return $counts;
    }

    /**
     * Sorts files for the file list. Files that don't have what is sorted by
     * (a PDF has no alt text) come last in both directions. Files that are equal
     * are always in the same order, which "load more" needs.
     *
     * @param File[] $files
     * @param string $sort  name, type, size, dimensions, alt, usage or date;
     *                      anything else: by filename
     * @param array<string, int> $usage see usageCounts(), only for 'usage'
     * @return File[]
     */
    public static function sortFiles(array $files, string $sort, bool $desc = false, array $usage = []): array
    {
        $value = match ($sort) {
            'name'       => fn (File $file) => self::sortableName(self::fileTitle($file)),
            'type'       => fn (File $file) => $file->extension(),
            'size'       => fn (File $file) => (int) $file->size(),
            'dimensions' => function (File $file) {
                $size = self::dimensions($file);
                return $size['width'] * $size['height'] ?: null;
            },
            'alt'        => fn (File $file) => $file->type() === 'image' ? (int) !self::isAltMissing($file) : null,
            'usage'      => fn (File $file) => $usage[$file->uuid()->id()] ?? 0,
            'date'       => fn (File $file) => self::uploadTime($file),
            default      => fn (File $file) => $file->filename(),
        };

        $rows = array_map(fn (File $file) => [$value($file), $file->filename(), $file->id(), $file], $files);

        usort($rows, function (array $a, array $b) use ($sort, $desc) {
            if ($a[0] === null || $b[0] === null) {
                $order = ($a[0] === null) <=> ($b[0] === null);
            } else {
                $order = $sort === 'name' ? strnatcmp($a[0], $b[0]) : $a[0] <=> $b[0];
                $order = $desc ? -$order : $order;
            }
            return $order ?: strcmp($a[1], $b[1]) ?: strcmp($a[2], $b[2]);
        });

        return array_column($rows, 3);
    }

    /** For sorting: "Übersicht" belongs between "Tür" and "Villa" */
    private static function sortableName(string $name): string
    {
        $name = strtr(mb_strtolower($name), ['ä' => 'a', 'ö' => 'o', 'ü' => 'u', 'ß' => 'ss']);

        return strtolower(Str::ascii($name));
    }

    /**
     * When the file was uploaded, as a sortable text. Only the day is stored, so
     * the time of the file itself decides between files of the same day.
     */
    private static function uploadTime(File $file): string
    {
        $changed = @filemtime($file->root()) ?: 0;
        $day     = substr((string) $file->content()->get('uploaddate')->value(), 0, 10);

        if (preg_match('/^\d{4}-\d\d-\d\d$/', $day) !== 1) {
            $day = date('Y-m-d', $changed);
        }

        return $day . ' ' . str_pad((string) $changed, 12, '0', STR_PAD_LEFT);
    }

    /**
     * @return array{width: int|null, height: int|null} null if unknown or not an image
     */
    public static function dimensions(File $file): array
    {
        $image = $file->type() === 'image';

        return [
            'width'  => $image ? ($file->width()  ?: null) : null,
            'height' => $image ? ($file->height() ?: null) : null,
        ];
    }

    /**
     * Whether an image has no alt text of its own in the current language.
     * A fallback to the default language does not count as an alt text.
     */
    public static function isAltMissing(File $file): bool
    {
        if ($file->type() !== 'image') {
            return false;
        }

        $content = $file->version('latest')->read(self::languageCode()) ?? [];

        return trim((string) ($content['alt'] ?? '')) === '';
    }

    /**
     * Whether an AI alt text suggestion is available for $file. Uses the
     * optional medienbaecker/alter plugin and follows its own Panel switch.
     */
    public static function canSuggestAlt(File $file): bool
    {
        return class_exists(\Medienbaecker\Alter\Generator::class)
            && App::instance()->option('medienbaecker.alter.panel.generation', false) === true
            && \Medienbaecker\Alter\Generator::isSupported($file);
    }

    /**
     * After an alt text was saved: bring an unsaved draft of the same file in
     * line, so the "Alt texts" area does not keep showing the outdated draft.
     */
    public static function syncAltDraft(File $file, string $alt): void
    {
        try {
            $code    = self::languageCode();
            $changes = $file->version('changes');

            if ($changes->exists($code) !== true) {
                return;
            }

            $changes->update(['alt' => $alt], $code);

            if ($changes->isIdentical('latest', $code)) {
                $changes->delete($code);
            }
        } catch (\Throwable $e) {
            // The alt text itself is saved — an outdated draft is not worth failing for
            error_log('[MediaHub] alt draft sync failed: ' . $e->getMessage());
        }
    }

    /**
     * "AI-generated" is about the file, not its texts: it applies to all
     * languages and is stored in the default language only.
     */
    public static function isAiGenerated(File $file): bool
    {
        return $file->content('default')->get('aigenerated')->toBool();
    }

    public static function setAiGenerated(File $file, bool $value): File
    {
        $file = $file->update(
            ['aigenerated' => $value ? 'true' : 'false'],
            \Kirby\Cms\Language::ensure('default')->code()
        );

        // Values stored per language by earlier versions would override it
        $latest = $file->version('latest');
        foreach (App::instance()->languages() as $language) {
            $fields = $language->isDefault() ? [] : ($latest->read($language) ?? []);
            if (array_key_exists('aigenerated', $fields)) {
                unset($fields['aigenerated']);
                $latest->replace($fields, $language);
            }
        }

        return $file;
    }

    public static function serializeFile(File $file, bool $detailed = false): array
    {
        $thumb = null;
        if ($file->type() === 'image') {
            try {
                $thumb = $file->thumb(['width' => 400])->url();
            } catch (\Throwable $e) {
                $thumb = $file->url();
            }
        }

        $tagsRaw = (string) $file->content()->get('tags')->value();
        $data = [
            'id'           => $file->id(),
            'uuid'         => $file->uuid()->id(),
            'filename'     => $file->filename(),
            'url'          => $file->url(),
            'thumb'        => $thumb,
            'type'         => $file->type(),
            'extension'    => $file->extension(),
            'niceSize'     => $file->niceSize(self::labelLanguage()),
            'size'         => $file->size(),
            'modified'     => $file->modified('Y-m-d'),
            'parent'       => $file->parent()->id(),
            'title'        => (string) $file->content()->get('title')->value(),
            // Shown instead of a missing title
            'readableName' => self::readableName($file->name()),
            'alt'          => (string) $file->content()->get('alt')->value(),
            'altMissing'   => self::isAltMissing($file),
            'canSuggestAlt' => self::canSuggestAlt($file),
            'description'  => (string) $file->content()->get('description')->value(),
            'copyright'    => (string) $file->content()->get('copyright')->value(),
            'photographer' => (string) $file->content()->get('photographer')->value(),
            'aigenerated'  => self::isAiGenerated($file),
            'tags'         => $tagsRaw ? array_values(array_filter(array_map('trim', explode(',', $tagsRaw)))) : [],
            'uploadedby'   => (string) $file->content()->get('uploadedby')->value(),
            'uploaddate'   => (string) $file->content()->get('uploaddate')->value(),
            'focus'        => (string) $file->content()->get('focus')->value(),
            // Lists need it too: the detail panel and the duplicates view hide their delete buttons
            'canDelete'    => self::canDeleteFile($file),
        ];

        if ($detailed) {
            $data['canUpdate']  = $file->permissions()->can('update') === true;
            $data['canReplace'] = $file->permissions()->can('replace') === true;
            $data['canRename']  = self::canRenameFile($file);
            $data += self::dimensions($file);
        }

        return $data;
    }
}
