# Changelog

All notable changes to Kirby Media Hub are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.0.0] — 2026-12-16

A new interface for editors, built from their feedback. Tags, the stats bar and the Smart Filter are gone; see "Removed" and the README's [upgrade notes](README.md#upgrading-from-1x).

### Added

- **Merging duplicates** — the Duplicates view shows where each copy is used and offers one action, "Merge": the editor picks the file that stays (the most used one is suggested), every use of the other copies is switched to it on all pages, drafts, translations, unsaved changes and the site settings, and the copies are deleted. Empty texts of the kept file are filled from the copies. Nothing changes if a page using a copy can't be edited right now. New route: `POST media-hub/duplicates/merge`; `GET media-hub/duplicates` returns `usageCount` and `usages` per file.
- **List view** — a compact table with thumbnail, name, type, size, dimensions, alt text status and usage, next to the tiles. Every column can be sorted. The browser remembers the view and the order.
- **Sorting** — a menu in the toolbar for both views. `GET media-hub/files` accepts `sort` (`date`, `name`, `type`, `size`, `dimensions`, `alt`, `usage`) and `dir` (`asc`, `desc`); without `sort`, the order is unchanged. `details=1` adds `width`, `height` and `usageCount`.
- **Download** — for a single file in the detail panel, and for all selected files.
- **Move, copy URL** as buttons in the detail panel.
- **Checks in the sidebar** — "Not used" and "Without alt text" show a count and filter the grid to exactly those files. `GET media-hub/files` accepts `check=unused` or `check=missing-alt`.
- **AI alt text suggestion** — a button next to the alt text field, in the detail panel and the picker, fills in a suggestion using the Alter plugin's configuration. The suggestion is shown below the field and only stored when the editor accepts it. New route: `POST media-hub/files/(:any)/suggest-alt`.
- **"Alt text missing" badge** on image cards.
- **Language switch** in the toolbar on multi-language sites.
- **Translations** — the whole Media Hub is available in German, English, Spanish, French and Italian (`translations/*.php`). The Media Hub and the picker field follow the language selected in the Panel's language dropdown, including messages from the server and date formats. Kirby's file view follows the language of the user's account.
- **Readable names** — a file without a title is shown with a readable version of its filename ("hero-video-poster.webp" → "Hero Video Poster"), a folder titled with a slug as "Lösungen" instead of "loesungen". Display only, nothing is changed in the content. Search finds the readable names too.
- **"Load more"** instead of pages, in the Media Hub and the picker. `GET media-hub/files` and `GET media-hub/picker` accept `offset` and `limit`; `page` still works.

- **Previous/next in the detail panel** — buttons and the arrow keys go through the current list, loading more files at its end.
- **Image dimensions** in the detail panel.
- **Document previews** — PDF and Word files (docx) show their first page instead of an icon, in the Media Hub, the picker and the picker field. PowerPoint, Excel and OpenDocument files show the picture stored in them, if there is one. The browser draws them with PDF.js and docx-preview, which come with the plugin and are only loaded when a document comes into view.
- **Video previews** — tiles, the picker and the picker field show a frame of the video with its duration instead of an icon. The detail panels have a player, with duration and dimensions next to it.

### Changed

- **Calmer design** — one toolbar instead of two bars, a plain sidebar with "New folder" below the folders, larger tiles without coloured lines, and the same two colours everywhere, also in the picker.
- **Newest files first** instead of by filename.
- **Selecting without a mode** — every file has a checkbox, and a click on the file still opens it. The actions are in a bar above the files that doesn't move them. The "Select" button is gone.
- **Upload by dropping files anywhere** on the file area, not only on the strip above the files.
- **Shorter detail panel** — one line with the file's data, "Used on" without an extra click, and small buttons for all actions. The photographer is under "More details", in the picker as well. The optimize button is only shown to admins, who are the only ones allowed to use it.
- **Uncropped images** — the grid, the picker and the Duplicates view show the whole image on a checkerboard instead of cutting it to the tile.
- **Detail panel over the grid** — opening it no longer makes the grid narrower, so the tiles stay where they are. The open file is framed, and **Esc** closes the panel.
- **Automatic saving** — title, alt text and the other fields of a file are saved by themselves, in the detail panel and the picker. The "Save metadata" button is gone. If saving fails, the text stays and leaving asks first. Only changed fields are sent.
- **Picker field with thumbnail** — the selected file is shown as a card with a proper thumbnail and title instead of a small chip. "Choose from Media Hub" and "Upload" are always available, so a file can be replaced without removing it first. After an upload, the picker opens with the new file selected.
- The picker field and the picker use 400 px thumbnails, like the Media Hub.
- **No delete button on tiles** — hovering a tile no longer shows an ×. Single files are deleted in the detail panel.
- **Warning before deleting files in use** — the detail panel, bulk delete, folder delete and the Duplicates view say which files are in use. If the check fails, nothing is deleted. New route: `POST media-hub/delete-check`.
- **File tiles show the title** over up to two lines, with the filename as tooltip. The Duplicates view shows both.
- **Folder names per language** — renaming a folder in a translation changes only the name in that language. The slug belongs to the default language.
- After saving, uploading or switching the language, all files loaded so far stay loaded.
- Duplicates view: deleting always asks first. The "Keep shortest name / oldest / newest" buttons are replaced by merging.
- `GET media-hub/usage/(:any)`: `count` includes pages the user cannot read; `usages` still lists only readable ones.
- Saving an alt text also updates an unsaved draft of it, so the Alter plugin's area shows the same text.
- Saving metadata no longer copies the default language's alt text into a translation.
- **"Pro Smart" is now called "Pro".**
- **Search field always visible** — the search field now sits permanently in the toolbar, next to the type filter. The "Search" button in the top bar is gone; clear the field to show all files again.
- **Duplicates moved to the sidebar** — listed under "Check" with the number of redundant copies. Open to everyone with access to the Media Hub, no longer only to admins; delete buttons only appear for files the user may delete.
- The duplicate scan only reads files that share their size with another file.
- `GET media-hub/stats/unused` also returns `total` and `duplicates`.

### Removed

- **Stats bar, tag list and Smart Filter** in the Media Hub view, including deleting a tag from all files at once. The API routes and parameters are unchanged.
- **Tags** — no longer in the selection bar, the metadata form, the picker's sidebar and the file blueprint. Stored tags stay in the content files, and the API routes are unchanged.

### Fixed

- **"AI-generated" per language** — the switch had to be set in every language. It now applies to all of them, whichever language is selected, and is stored in the default language only. Templates should read it with `$file->content('default')->get('aigenerated')`, because older translations may still contain a value of their own until the switch is used again.
- **Moving files lost texts** — moving a file copied the texts of the current language over the default language and dropped the others. "Uploaded by" and the file's date changed as well. All of this is now kept.
- **Picker field empty after saving** — on Kirby 6, the Save button emptied the picker field. The selection is now kept. The field also updates when changes are discarded or the language is switched.
- **Closing the file dialog** without choosing a file also closed the picker.
- **Picker in the top left corner** — the Panel's styles moved the picker window to the top left of the screen. It is centred again.
- **Folders renamed in a translation** — the folder's path changed with the language, and it could no longer be opened. Paths are now the same in every language.
- **Metadata form without permission** — the detail panel let users type into the form even if they may not edit the file. It is now read-only for them.
- **Delete button without permission** — the detail panel offered "Delete File" to users who may not delete the file. It is now hidden.
- **Unused files** — files used only in the site settings, a draft, another language or an unsaved change were counted as unused. "Used on" now lists these places too.
- **"Used on" links** — page links in the file detail panel opened a 404. They now open the page in the Panel, including on subfolder installs and with a custom Panel slug.

---

## [1.8.0] — 2026-10-21

### Added

- **Rename folder** — a pencil next to each folder and subfolder in the sidebar renames it inline (**Enter** saves, **Esc** cancels). Title and slug both change, with the slug derived from the name the same way as when creating a folder; subfolders and files move along and keep their UUIDs, so `file://` references keep resolving. The open folder, its expanded state and the address bar follow the new path. Pro only.
  - New route: `PATCH media-hub/folders/(:any)` with `{ "title": "…" }`; returns `oldPath`, `path`, `slug` and `title`. A name whose slug is already taken by a sibling is refused.
  - Permissions: Kirby's `changeTitle` and `changeSlug` on the folder, narrowed by `kirbycode.media-hub.rename-roles`, which now covers folders as well as files. Runs as the current user, so Kirby re-checks its own rules.
  - New Panel view prop `canRenameFolders` and helpers `Helpers::canRenameFolder()` / `canRenameFolders()`.

- **Reset focus point** — after changing an image's focus point, a **Reset** action next to **Remove** restores the point it had when the image was opened (or no point, if it had none). Available in the Media Hub detail panel and the picker's details pane. Opening another image starts over from that image's point; renaming keeps it.
- **Automatic focus points on the frontend** (Free and Pro) — after a page is rendered, every `<img>` of an image with a focus point gets `object-position: X% Y%`, whichever template, snippet or block wrote it. Covers originals, thumbs, `srcset` and `data-src`; never overrides an inline `object-position`; keeps other inline styles. Runs before the page cache. Turn off with the new option `kirbycode.media-hub.focus-frontend` (default `true`). The same feature is available for sites without the Media Hub as the [Media Focus Point](https://github.com/logitechshiv/media-focus-point) add-on, which steps aside when both are installed.

### Fixed

- **License and update checks are cached again.** The cache was registered under a plugin key Kirby ignores, so it was a `NullCache`: every Pro check called kirbycode.com and every Panel view called Packagist. That meant one request per check, several per page, and a 3–4 s wait each while either service was slow or down. It is now registered through the plugin's `cache.license` option, so a valid license is checked once per 7 days and updates once per day. Existing `.grace` files keep working.
- **License server outages no longer slow every request.** When kirbycode.com can't be reached, the grace-period result is cached for 15 minutes instead of retrying on every check. The 48-hour grace period itself is unchanged.
- Folder rename works for folders that contain orphaned sidecars (`photo.jpg.txt` without `photo.jpg`) left by older versions' WebP conversion. Kirby picked such a file as the folder's content file, so the rename was refused with "Folder not found". The orphans are now removed before renaming.
- Media Hub detail panel: sections no longer shrink to fit the screen height. With a long metadata form, the preview was squeezed to its minimum height, cutting off the bottom of the image and hiding the focus bar (focus value, **Reset**, **Remove**). The panel now scrolls instead.

### Changed

- `$file->focusPosition()` and `$file->focusStyle()` accept every focus format Kirby does: besides `X% Y%`, keywords such as `top left` and the former Focus plugin's JSON. `focusStyle()` returns `''` for non-image files.
- README: new **Focus Points** (Panel usage, Reset/Remove, frontend), **Folders** (create, subfolders, rename, delete) and **Upgrading → To 1.8** sections.

---

## [1.7.0] — 2026-10-20

### Added

- **Focus point** — click an image in the Media Hub detail panel or the picker's details pane to set its focus point, with a marker and a **Remove** action. It is stored in Kirby's native `focus` field (`X% Y%`), so `$file->crop()` and the Panel's own file view use the same point. Grid and picker thumbnails follow it via `object-position`. Not offered for SVGs. Requires Kirby's `update` permission on the file.
  - `PATCH media-hub/files/(:any)/update` accepts `focus`: `"X% Y%"` (clamped to 0–100) or an empty string to clear; anything else is rejected with 400.
  - `focus` is included in file, picker and picker-field payloads.
- **Frontend focus helpers** — file methods `$file->focusPosition()` (`"X% Y%"` or `null`) and `$file->focusStyle()` (`"object-position: X% Y%"` or `''`) for `object-fit: cover` images. They read Kirby's native field, so they also work for files outside the Media Hub.
- **`media-hub/image` snippet** — responsive `<img>` (srcset, sizes, alt, lazy loading) with the focus point applied; `crop: [w, h]` switches to server-side 1x/2x crops around the focus point.

### Changed

- The detail panel preview no longer caps its own height (the image still does), so the focus bar below the image is not clipped.

## [1.6.0] — 2026-10-13

### Added

- **Rename file** — a pencil next to the filename in the Media Hub detail panel renames a single file inline. The extension is fixed and the UUID is kept, so every page referencing the file keeps resolving it — the same guarantee as **Replace file**. Names are sanitised with `Str::slug()`, identical to bulk rename, and a clash with an existing filename is reported instead of overwriting anything. Pro only.
  - New route: `POST media-hub/files/(:any)/rename`.
  - New option `kirbycode.media-hub.rename-roles` restricts renaming to named roles, e.g. `['admin', 'manager']`. Unset (the default) means Kirby's own `changeName` permission alone decides.

### Changed

- `Helpers::canDeleteFile()`/`canDeleteFiles()` now share a generic `roleAllowed()` role gate with the new rename helper. No behaviour change.
- The file detail component declares its `replaced` event, which it previously emitted without declaring.

## [1.5.0] — 2026-10-01

### Added

- **Replace file** — a "Replace file" button in the Media Hub detail panel and in the picker's "Attachment details" pane. The new upload keeps the file's UUID, metadata and folder, so every page using the file shows the new version right away, like Kirby's own Replace. Available in Free and Pro; respects Kirby's `replace` permission (also for editors via the picker).
  - Replacing a `.webp` with a JPG/PNG converts the upload to WebP, so the filename stays the same. With Pro optimization enabled, JPG/PNG replacements are converted to WebP in general.
  - Other extension changes (e.g. PNG onto JPG) rename the file to the new extension; references still resolve via UUID.
  - The replacement must be the same kind of file (an image stays an image).

### Changed

- `MediaOptimizer::encodeWebp()` is now a reusable public helper (upload optimization unchanged).
- Upload errors that Kirby reports as `status: error` are now shown instead of being treated as success.

---

## [1.4.0] — 2026-10-01

### Added

- **Upload / drag-and-drop in the picker** — editors can drop files onto the `mediahubpicker` modal or use the new **Upload** button instead of detouring through the Media Hub area. Files land in the folder selected in the sidebar (or the Media Hub root), are preselected, and their details pane opens so alt text can be added right away. Uploads go through Kirby's files API, so role permissions, the upload whitelist and WebP optimization apply as usual. Files that don't match the field's `accept` type are skipped; single-file fields take only the first dropped file.

### Changed

- The main view's upload code and the picker share one upload helper.
- `GET media-hub/picker` now also returns the root slug (`root`).

### Fixed

- **Kirby menu sidebar on the Media Hub views** — the Media Hub and License views are now wrapped in Kirby's `k-panel-inside`, so the Panel menu (Site, Users, System, …) stays visible for navigation, and Kirby's notification toasts appear. On small screens Kirby's ☰ button opens the menu.
- Vue template error in the folder breadcrumb (`key` on a `<template>`).

---

## [1.3.0] — 2026-09-26

### Upgrade notes

- **Upload whitelist:** uploads to the Media Hub are now limited to common image, document, video, audio, archive and design formats (see README → Supported File Types). If your editors upload other types, set `kirbycode.media-hub.accept` in `config.php`.
- **Area access is enforced in the API:** roles with `access: media-hub: false` can no longer use the Media Hub API (the picker field keeps working). Roles without that setting are unaffected.
- **Stray `name.jpg.txt` files** created by earlier versions are removed automatically when their folder is deleted.

### Added

- **Picker opens as a modal** — the `mediahubpicker` field now opens the Media Hub in a WordPress-style overlay with folders/tags sidebar, larger grid, and an "Attachment details" pane. Uses a native `<dialog>` so it stacks correctly above Kirby block and structure drawers.
- **Edit metadata without leaving the page** — clicking a file in the picker shows its details; title, alt text, description, copyright, photographer, AI flag and tags can be edited and saved in place.
- **✎ Edit on selected files** — each file already selected in the field has an edit button that opens its details directly. Metadata edits do not mark the page as changed (the field only stores `file://` UUIDs).
- **Missing alt text badge** — images without alt text show an "ALT" badge in the picker grid and in the field.

### Changed

- **Metadata editing permission** — `PATCH media-hub/files/…/update` now allows any user whose Kirby role may update files (previously admins only). The update runs as the current user so Kirby's own file rules apply. Delete and bulk operations remain admin-only.
- Metadata values are type-checked before saving (strings only; `aigenerated` normalised to a boolean).

### Security

- **Folder creation respects Kirby permissions** — `POST media-hub/folders` was open to every Panel user. It now requires the current user to be allowed to create `media-hub-folder` pages (role permissions + blueprint options).
- **No more permission bypass via the `kirby` user** — folder delete, bulk move, bulk rename, bulk tag and global tag delete now check the real user's Kirby permissions (`delete`, `create`, `changeName`, `update`) per file/folder before running. Files the user may not change are reported in `errors` instead of being modified.
- **Upload hook scoped exactly to the Media Hub** — `file.create:after` used a prefix match, so uploads to pages like `media-hub-docs` were stamped and sent to the optimizer. Now uses an exact boundary check (same fix in the unused-files scan).
- **Media Hub area permission enforced in the API** — a role with `access: media-hub: false` could not open the Media Hub in the Panel, but could still list files, create folders and run other actions through `/api/media-hub/*`. All API routes now require access to the area, except the three the page picker field uses (`GET media-hub/picker`, `GET media-hub/files/…`, `PATCH media-hub/files/…/update`), which stay governed by Kirby's file permissions. New routes are protected by default.
- **Upload whitelist** — the `media-hub-asset` file blueprint now accepts only common image, document, video and audio extensions (scripts and markup such as `.js`/`.xml` are rejected). Override with the `kirbycode.media-hub.accept` option.

### Fixed

- **Folders needed two deletes after JPG/PNG uploads** — the upload hook converted the file to WebP but Kirby still answered the upload with the old `.jpg` object, which wrote an orphaned `name.jpg.txt` next to the `.webp`. Kirby then treated that orphan as the folder's content file, so the first delete only removed the orphan (and the files) and left the folder. The hook now returns the converted file (Kirby uses an after-hook's return value as the upload result), so no orphan is created and the upload response reports the `.webp` name. Folder delete also cleans up orphans left by earlier versions and only reports success once the folder is really gone; the Panel now shows the error if it is not.
- **Uploads failed when the Media Hub was opened on a folder URL** — on `/panel/media-hub/photos` uploads went to `media-hub+photos+photos` (and to the wrong parent after clicking another folder). The upload base is now always the Media Hub root.
- **Selected folder kept in the URL** — clicking a folder updates the address bar, so reloading or sharing the link opens the same folder. Subfolder URLs (`/panel/media-hub/events/2024`) are supported; unknown or invalid paths fall back to the main view.
- **Bulk rename** — rejects a pattern without `{n}` when renaming several files (every file got the same name, all but the first failed).
- **Global tag delete** — one failing file no longer aborts the whole request with a 500; failures are returned in `errors`.
- **Bulk move** — skips files whose name already exists in the target folder instead of failing mid-copy.

---

## [1.2.1] — 2026-09-09

### Fixed

- **Panel System page showed 1.0.0** — plugin version is now passed into `App::plugin()` from `UpdateChecker::CURRENT_VERSION` so Kirby reads the same number as Packagist after deploy

---

## [1.2.0] — 2026-09-09

### Fixed

- **JPG/PNG uploads leaving a duplicate original** — WebP conversion now replaces bytes on the same Kirby file and changes the extension in place (UUID unchanged). The old create-then-delete path could leave both `.jpg`/`.png` and `.webp` when delete failed.
- **Kirby 5 immutable storage blocking conversion** — `file.create:after` now uses the file instance returned from `update()` before running optimization.

---

## [3.0.0] — 2026-06-11

### Added

- **Auto WebP conversion on upload** — JPEG and PNG files are automatically converted to WebP by PHP GD when uploaded to the Media Hub; the original file and its `.txt` sidecar are replaced by a `.webp` file carrying the same UUID, so all `file://` references in content continue to resolve without any manual edits
- **PNG transparency preservation** — alpha channel is retained when converting PNG to WebP
- **In-place WebP compression** — existing WebP files are re-encoded at the configured quality level; the file is only replaced if the result is strictly smaller than the original
- **Re-optimize button** — manually trigger optimization on any image from the file detail panel; shows a success notification with bytes saved, percentage reduction, and whether a format conversion occurred
- **Upload progress indicator** — animated spinner and progress bar displayed in the drop zone while upload and server-side optimization run; label shows "Uploading & optimizing X of Y…"
- **Optimization badges** in the file grid — "→ WebP" badge on JPEG/PNG files (will be converted), "WebP ✓" badge on WebP files (already optimized format)
- **`kirbycode.media-hub.optimization` config key** — control optimization globally (`enabled`), set WebP output quality (`quality.webp`, default 82); all keys are optional with safe defaults
- GD availability check — if the GD extension is not loaded, upload always succeeds and optimization is silently skipped; the Re-optimize button reports "GD not available" instead of failing

### Fixed

- Re-optimize button showed "0 variants registered" and did nothing — root cause was use of Kirby's lazy `$file->thumb()` which does not generate files server-side; replaced with direct PHP GD calls
- JPEG was not converted to WebP on upload — conversion was never implemented in earlier optimization stub; now handled by `convertToWebP()` in `MediaOptimizer`
- `onFileOptimized()` threw `TypeError: Cannot read properties of undefined (reading 'find')` on re-optimize — root cause was reference to `this.localFiles` which does not exist; corrected to `this.files`
- `$panel.api.post()` called without a body argument could silently fail — all optimize POST calls now pass an explicit `{}` body

---

## [2.0.0] — 2026-06-09

### Added

- **2-level subfolder support** — nested folders in the sidebar with inline expand/collapse, breadcrumb navigation, and correct upload URLs for each subfolder level
- **Tags & Keywords** — tag any file with comma-separated keywords; tag cloud in the sidebar with click-to-filter; autocomplete from existing tags when editing metadata
- **Delete tag globally** — hover a tag in the sidebar to reveal a × button; clicking removes that tag from every file in the library (files are untouched)
- **Smart Filtering** — collapsible filter panel with upload date range, uploaded-by user dropdown, and file size range (min/max KB)
- **Bulk Delete** — select multiple files and delete them all in one action
- **Bulk Move** — move a selection of files to any folder while preserving UUIDs and metadata
- **Bulk Rename** — rename multiple files using a pattern with a `{n}` counter (e.g. `event-2024-{n}`)
- **Bulk Tag Assignment** — add, remove, or replace tags on a selection of files at once
- **Duplicate Detection** — scan the entire library for exact duplicates (MD5 hash) and similar-named files (suffix stripping); keep oldest / newest / shortest name per group
- **Improved mediahubpicker** — sidebar layout with scrollable folder tree (subfolders collapsible with ▸/▾) and tag filter; replaces flat tab row that became unwieldy with many folders or tags

### Changed

- Folder count in Dashboard stats now includes all subfolder levels (not just top-level folders)
- Picker API now accepts `tag` parameter for tag-based filtering
- Picker sidebar tag list is built from type-filtered files so only relevant tags appear when `accept` is set on a picker field

### Fixed

- Regex delimiter missing in duplicate-detection base-name extractor caused infinite loop and 500 error on scan
- Tag panel action selector stacked vertically instead of inline — replaced `<select>` with a button group (Add / Remove / Replace all)

---

## [1.0.0] — 2026-06-08

### Added

- Dedicated **Media Hub** area in the Kirby Panel sidebar
- Folder create and delete (subfolders as Kirby child pages)
- Drag-and-drop and button-triggered file upload to any folder
- **Full-text search** across filename, title, alt text, description, copyright, and photographer fields
- File metadata editing: title, alt text, description, copyright, photographer, upload date
- **`mediahubpicker`** custom field — inline expandable picker compatible with Kirby structure fields
- UUID-based file references (`file://uuid`) — same format as Kirby's native `files` field
- Folder filter tabs inside the picker
- **Usage tracking** — lists every page that references a given file
- **Dashboard statistics**: total files, unused files, file-type breakdown, recent uploads, largest files
- Auto-refresh stats after upload or delete
- Professional Panel UI with breadcrumb navigation back to the Kirby dashboard
- Auto-creates `content/media-hub/` on first load (no manual setup required)
- Configurable root slug via `kirbycode.media-hub.root-slug` config option
- Support for extended file types: ai, eps, psd
