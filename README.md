# Kirby Media Hub Pro

**One media library for your whole Kirby site.** Upload, organise, describe and reuse images, videos and documents in one place, right in the Panel. You can see where every file is used, find files without alt text or that nobody uses, and merge duplicates without breaking a single link.

Works with **Kirby 5 and 6**. Free to use; **Pro costs €40 per website**, with one year of updates.

![Media Hub: library with folders, checks and tiles](screenshots/overview.png)

**Buy Pro – €40:** [shiv.sheladiya@gmail.com](mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence) · [Installation](#installation) · [Free vs. Pro](#free-vs-pro) · [For developers](#for-developers) · [Changelog](CHANGELOG.md)

---

## Highlights

- **One library instead of files spread over pages.** Folders in the sidebar, drag-and-drop upload, search across file names and all texts, and a filter by type.
- **Tiles or list.** The list shows type, size, dimensions, alt text and how often each file is used. Click a column to sort.
- **A detail panel that saves on its own.** Title, alt text, description, copyright and photographer are saved while you type. Use **←** / **→** to go to the previous or next file, and **Esc** to close.
- **"Used on" for every file.** It lists the pages and drafts that use a file, including the site settings, all languages and unsaved changes. Each entry links to the page.
- **Checks.** The sidebar lists unused files, images without alt text and duplicates. One click shows exactly those files.
- **AI alt text.** One click suggests an alt text in the current language, using the [Alter](https://github.com/medienbaecker/kirby-alter) plugin. Files can be marked **AI-generated** once for all languages.
- **Real previews.** Images are shown whole, so logos aren't cropped. Videos show a frame and their length. PDF and Word files show their first page. Everything is drawn in the browser, so the server needs no extra software.
- **Merge duplicates (Pro).** Every use of the copies is switched to the file you keep, and then the copies are deleted.
- **A picker field for your blueprints.** It shows a thumbnail, offers **Choose** and **Upload**, and lets you edit alt text without leaving the page.
- **Focus points.** Click the image to set one. It's applied to every `<img>` on the website automatically.
- **Five languages.** German, English, Spanish, French and Italian. Texts can be entered per content language.

---

## Screenshots

| | |
|---|---|
| ![List view with type, size, dimensions, alt text and usage](screenshots/list.png) | ![Detail panel with AI alt text suggestion and focus point](screenshots/detail.png) |
| **List view**: sort by name, type, size, alt text or usage | **Detail panel**: texts save automatically, AI alt text, "Used on" |
| ![Picker field in a page](screenshots/picker.png) | ![Duplicates: keep one file, merge the rest](screenshots/duplicates.png) |
| **Picker**: choose or upload without leaving the page | **Duplicates**: usage per copy, one click to merge |

---

## Free vs. Pro

The Free edition is a complete media library, and you may use it on any number of websites. Pro adds the tools for larger libraries and teams.

| | Free | Pro |
|---|:---:|:---:|
| Library with folders, tiles and list view, search, type filter, sorting | ✓ | ✓ |
| Drag-and-drop upload, replace a file (all uses keep working) | ✓ | ✓ |
| Detail panel with automatic saving, texts per language | ✓ | ✓ |
| "Used on" per file, checks for unused files and missing alt text | ✓ | ✓ |
| AI alt text (with Alter), "AI-generated" marker | ✓ | ✓ |
| Previews for images, videos, PDF and Word | ✓ | ✓ |
| `mediahubpicker` field, focus points, image snippet | ✓ | ✓ |
| Panel in German, English, Spanish, French and Italian | ✓ | ✓ |
| **Subfolders**, moving and sorting folders | | ✓ |
| **Renaming** files and folders (all uses keep working) | | ✓ |
| **Bulk actions**: move, download, rename and delete several files | | ✓ |
| **Duplicates**: find identical files and merge them | | ✓ |
| **WebP**: convert JPG/PNG on upload, compress images | | ✓ |
| Upload progress | | ✓ |

### Price

**€40 per website**, paid once, including **1 year of updates**.

- One licence covers one production domain. Staging and local copies of the same site are included.
- After the year, the plugin keeps working with the version you have. You need to renew only for newer versions.
- **To buy a licence, write to [shiv.sheladiya@gmail.com](mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence).** You get the key by email.

The full terms are in [LICENSE](LICENSE).

---

## Requirements

| | |
|---|---|
| Kirby | 5 or 6 |
| PHP | 8.2 or newer |
| PHP GD extension | Optional. Needed only for WebP conversion and compression (Pro). Without it, uploads still work. |
| [Alter](https://github.com/medienbaecker/kirby-alter) plugin | Optional. Needed only for AI alt text suggestions. |

---

## Installation

### Composer

```bash
composer require kirbycode/media-hub-pro
```

### Download

Download the ZIP of the [latest release](https://github.com/logitechshiv/kirby-media-hub-pro/releases) and unpack it to `site/plugins/media-hub-pro`.

### First start

Open the Panel. **Media Hub** appears in the menu, and the plugin creates `content/media-hub/` the first time it is used. That's all for the Free edition.

### Activating Pro

1. Buy a licence by writing to [shiv.sheladiya@gmail.com](mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence).
2. Add the key to `site/config/config.php`:

   ```php
   return [
       'kirbycode.media-hub.license' => 'MHPRO-XXXX-XXXX-XXXX-XXXX',
   ];
   ```

3. In the Media Hub, click the **Free** badge in the sidebar, then **Check license now**. The badge changes to **Pro**.

A valid key is checked again once a week. If the licence server can't be reached, Pro keeps working for 48 hours.

---

## Using the Media Hub

### Library

- **Upload:** drop files on the strip above the files (or click it), or anywhere on the file area. They go into the open folder.
- **Find:** the search looks through file names, titles, alt texts, descriptions, copyright and photographer. Next to it, filter by images, videos, documents or audio.
- **View:** switch between tiles and list. The list sorts by name, type, size, dimensions, alt text, usage or date. The browser remembers your view and order.
- **Names:** tiles show the file's title or, without one, a readable version of the file name. Folders named only by a slug are shown readable too ("loesungen" → "Lösungen").

### Detail panel

Click a file to open it. The panel opens over the grid:

- **Texts:** title, alt text, description, copyright, photographer. Changes are saved about a second after you stop typing, and when you close the panel or open another file. A status line tells you if something could not be saved.
- **AI-generated:** a toggle that applies to all languages at once.
- **Used on:** every page that uses the file, as links.
- **Actions:** Replace (UUID, texts and folder stay, so every use shows the new file), Rename (Pro), Optimize (Pro), Download, Delete.

Tiles and rows have no delete button. Delete from the detail panel; if the file is used somewhere, the confirmation says where.

### Checks

Under **Check** in the sidebar:

| Check | Shows |
|---|---|
| **Not used** | Files no page, draft, site setting, language or unsaved change refers to |
| **Without alt text** | Images with an empty alt text in the current language |
| **Duplicates** (Pro) | Identical files, and files with similar names |

![The check "Without alt text" shows the three images that still need one](screenshots/checks.png)

A file counts as used when content refers to it by UUID (`file://…`), as the picker, Kirby's files field and blocks do. Links pasted as a URL or written as a path can't be detected.

### Merging duplicates (Pro)

**Duplicates** groups files with identical content. For each group:

1. Each copy shows the pages it is used on.
2. The radio button marks the file that stays. The Media Hub suggests the most used one, then one with alt text, then the oldest.
3. **Merge** asks once, for example: *“logo.svg” stays, the 2 other files are deleted. Pages using them will show “logo.svg” instead.*

Then every use of the copies, in all languages, in blocks and in unsaved changes, is switched to the file that stays. Empty texts of that file are filled from the copies. Only then are the copies deleted.

Nothing changes if:

- one of the pages is being edited by someone else,
- you may not edit one of the pages, or
- you may not delete one of the copies.

The message names the pages.

Files with **similar names** but different content are listed separately. You see their usage and can delete single files, but not merge them.

### AI alt text

Install [Alter](https://github.com/medienbaecker/kirby-alter) and allow its Panel generation:

```php
'medienbaecker.alter.panel.generation' => true,
```

A button next to the alt text field then suggests a text in the language selected in the Panel. It uses Alter's provider, model, prompt and length limit. Nothing is saved until you accept it.

### Previews

| File | Preview |
|---|---|
| Images (jpg, png, webp, avif, gif, svg) | The whole image on a checkerboard, never cropped |
| Videos (mp4, mov, webm, …) | A frame with the length; plays in the detail panel |
| PDF, Word (docx) | The first page |
| PowerPoint, Excel, OpenDocument | The preview picture stored in the file, if there is one |
| Old `.doc`, `.xls`, `.ppt` and others | An icon |

The previews are drawn in the editor's browser by libraries that come with the plugin ([`assets/preview`](assets/preview/LICENSES.txt)). The server needs no Imagick, Ghostscript or ffmpeg, and no file is sent anywhere.

### Languages

The Media Hub speaks **German, English, Spanish, French and Italian**. On multi-language sites, it follows the language selected in the Panel. Otherwise it uses the language of the user's account.

File texts and folder names are content. To enter them per language, select the language in the toolbar. "AI-generated" is the same in every language.

To add a language or change a text, register translations in your own plugin with the keys of [`translations/en.php`](translations/en.php). Missing texts fall back to English.

### Folders

| Action | How | Edition |
|---|---|---|
| Create a folder | **New folder** in the sidebar | Free |
| Create a subfolder | Open a folder, then **New folder** | Pro |
| Rename | Hover a folder, click the pencil; **Enter** saves, **Esc** cancels | Pro |
| Move and sort | Drag folders in the sidebar | Pro |
| Delete | Hover a folder, click **×**. Deletes its subfolders and files too; the confirmation names files in use | Admins |

When a folder is renamed, its name and URL slug change. In another language, only the name changes. Pages refer to files by UUID, so every use keeps working. Only links that use a file's **path** (for example `(image: media-hub/photos/a.jpg)`) or a pasted media URL would break.

### Bulk actions (Pro)

Tick one or more files (on tiles, the checkbox appears on hover). In the bar above the files, you can:

- **Move** the files to another folder,
- **Download** them,
- **Rename** them with a pattern (`photo-{n}` → `photo-1.jpg`, `photo-2.jpg`, …), or
- **Delete** them.

Kirby's permissions are checked for every file.

### WebP and compression (Pro)

- JPG and PNG uploads are converted to WebP. Transparency is kept, and SVG and GIF are left alone.
- The UUID stays, so all uses keep working.
- **Optimize** in the detail panel converts or compresses an existing image. A file is replaced only if the result is smaller.

---

## Focus points

A focus point marks the part of an image that must stay visible when it is cropped, such as a face in a wide hero image. To set one, click the image in the detail panel or in the picker. **Reset** goes back to the point the image had when opened, and **Remove** clears it.

The point is stored in Kirby's own `focus` field. So `$file->crop()`, Kirby's file view and the Media Hub all use it.

**On the website, it works automatically.** Every `<img>` of an image with a focus point gets `object-position: X% Y%`, whichever template, block or snippet wrote it. With `object-fit: cover`, the browser crops around the point.

- Images without a focus point are left alone.
- An inline `object-position` in your markup always wins.
- It runs before Kirby's page cache.
- It doesn't reach CSS background images or images added by JavaScript. For those, use the methods below.
- To switch it off: `'kirbycode.media-hub.focus-frontend' => false`.

---

## For developers

### The `mediahubpicker` field

```yaml
fields:
  hero:
    label: Hero image
    type: mediahubpicker
    multiple: false
    accept: image

  gallery:
    label: Gallery
    type: mediahubpicker
    accept: image

  download:
    label: Brochure
    type: mediahubpicker
    multiple: false
    accept: document
```

| Option | Default | |
|---|---|---|
| `multiple` | `true` | Allow more than one file |
| `accept` | all types | `image`, `video`, `document` or `audio` |
| `label`, `help`, `required`, `disabled` | | As for any Kirby field |

The field stores `file://` UUIDs, exactly like Kirby's own files field:

```
Hero:

- file://p7d2kZ4aQ1rT9wXc
```

So the usual field methods work:

```php
<?php if ($image = $page->hero()->toFile()): ?>
  <img src="<?= $image->thumb(['width' => 1200])->url() ?>"
       alt="<?= $image->alt()->esc() ?>"
       style="<?= $image->focusStyle() ?>">
<?php endif ?>

<?php foreach ($page->gallery()->toFiles() as $image): ?>
  <?= $image->crop(600, 400)->html(['alt' => $image->alt()->value()]) ?>
<?php endforeach ?>
```

### The image snippet

A responsive `<img>` with srcset, alt text, lazy loading and the focus point:

```php
<?php snippet('media-hub/image', [
    'file'  => $page->hero()->toFile(),
    'class' => 'object-cover w-full h-full',
    'sizes' => '(min-width: 1024px) 50vw, 100vw',
]) ?>

<?php // server-side crop instead (1x and 2x), also around the focus point ?>
<?php snippet('media-hub/image', ['file' => $image, 'crop' => [400, 300], 'format' => 'webp']) ?>
```

| Option | Description |
|---|---|
| `file` | The image (required) |
| `class`, `style`, `attrs` | Your own attributes; `style` is merged with the focus point |
| `alt` | Default: the file's alt text, then the file name |
| `sizes` | Default: `100vw` |
| `srcset` | A preset name from `thumbs.srcsets`, or an array. Default: `default` |
| `fallbackWidth` | Width of the `src` image. Default: `1600` |
| `format`, `quality` | Thumb options, for example `'webp'` |
| `crop` | `[width, height]` for a server-side crop |
| `loading`, `fetchpriority`, `width`, `height` | Passed on. `loading` defaults to `lazy` |

SVG and GIF are output as the original file.

### File methods

| Method | Returns |
|---|---|
| `$file->focusPosition()` | `"62.5% 30.1%"`, or `null` without a focus point |
| `$file->focusStyle()` | `"object-position: 62.5% 30.1%"`, or `''` |

### File fields

The texts are stored in the file's content, so you can read them like any field: `$file->alt()`, `->title()`, `->description()`, `->copyright()`, `->photographer()`.

"AI-generated" is stored once, in the default language. Read it with:

```php
$isAi = $file->content('default')->get('aigenerated')->toBool();
```

### Options

All options go in `site/config/config.php`. Every option is optional.

```php
return [
    // Pro licence key
    'kirbycode.media-hub.license' => 'MHPRO-XXXX-XXXX-XXXX-XXXX',

    // Slug of the library page (default: 'media-hub')
    'kirbycode.media-hub.root-slug' => 'media-hub',

    // Apply focus points to <img> on the website (default: true)
    'kirbycode.media-hub.focus-frontend' => true,

    // WebP conversion and compression on upload (Pro)
    'kirbycode.media-hub.optimization' => [
        'enabled' => true,
        'quality' => ['webp' => 82],
    ],

    // Allowed uploads; replaces the file blueprint's `accept`
    'kirbycode.media-hub.accept' => [
        'extension' => ['jpg', 'jpeg', 'png', 'webp', 'svg', 'pdf', 'mp4'],
        'maxsize'   => 10 * 1024 * 1024,
    ],

    // Limit actions to these roles (default: everyone Kirby allows)
    'kirbycode.media-hub.delete-roles' => ['admin', 'editor'],
    'kirbycode.media-hub.rename-roles' => ['admin', 'editor'],
    'kirbycode.media-hub.move-roles'   => ['admin'],
];
```

By default, these file types can be uploaded:

| Kind | Extensions |
|---|---|
| Images | jpg, jpeg, png, gif, webp, svg, avif |
| Documents | pdf, doc, docx, xls, xlsx, ppt, pptx, odt, ods, odp, txt, csv |
| Video | mp4, mov, m4v, webm, avi |
| Audio | mp3, wav, ogg, m4a |
| Other | zip, gz, tar, ai, eps, psd |

Scripts and markup (`.js`, `.html`, `.xml`, …) can never be uploaded.

### Permissions

Kirby's own permissions always apply: the user's role and the file blueprint. The options `delete-roles`, `rename-roles` (files and folders) and `move-roles` (folders) narrow them further to named roles. Bulk move and bulk rename are reserved for admins. Every action runs as the current user, so Kirby checks its own rules again.

### How it works

- **Storage:** the library is a normal Kirby page, `content/media-hub/`. Folders are its child pages, using the `media-hub-folder` template. Files are ordinary Kirby files with `.txt` sidecars, so backups, Git and deployments work as before.
- **Panel:** the Panel area is written in Vue 3 with no build step.
- **API:** all actions go through routes under `/api/media-hub/`.

---

## Privacy

- **Licence check (Pro only):** the licence key, the site's domain and the plugin version are sent to kirbycode.com, about once a week.
- **Update check:** the latest version number is read from Packagist. Nothing is sent.
- **AI alt text:** handled by the Alter plugin and the AI provider you set up there. The Media Hub sends nothing itself.
- **Previews:** drawn in the editor's browser. Files never leave your site.

---

## Upgrading from 1.x

Version 2.0 has a new interface and removes some features that editors found confusing:

- **Tags, smart filters, the statistics bar and "Select mode" are gone.** Tags you stored stay in the files' content, and the `tags` API routes still answer, so your own code keeps working.
- **Duplicates:** the "keep oldest / newest / shortest" buttons were replaced by **Merge**. Merge switches every use to the file that stays before it deletes anything.
- **"AI-generated" now applies to all languages.** It is stored in the default language. If your templates read it, use `$file->content('default')->get('aigenerated')`.
- **"Pro Smart" is now simply "Pro".** Your licence key stays valid.
- **Kirby 6** is supported, and PHP 8.2 is now the minimum.

All changes are listed in the [changelog](CHANGELOG.md).

---

## Support

Questions, bugs and ideas: [open an issue](https://github.com/logitechshiv/kirby-media-hub-pro/issues), or write to [shiv.sheladiya@gmail.com](mailto:shiv.sheladiya@gmail.com).

## Licence

The Free edition may be used on any number of websites. Pro needs one licence per website. See [LICENSE](LICENSE).

The plugin bundles pdf.js, JSZip and docx-preview for the document previews. They keep their own licences; see [assets/preview/LICENSES.txt](assets/preview/LICENSES.txt).

Made by [kirbycode.com](https://www.kirbycode.com) for [Kirby](https://getkirby.com).
