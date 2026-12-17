/**
 * Kirby Media Hub Pro — Panel Vue 3 Components
 * Registered via window.panel.plugin() — no build step required.
 */

/**
 * Uploads one file through Kirby's own files API, so Kirby enforces the
 * user's permissions, the media-hub-asset upload whitelist and our
 * file.create:after hook. Returns the created file model (already the
 * final .webp when optimization ran) or throws with Kirby's message.
 */
async function mediaHubUploadFile(apiBase, pageApiPath, file) {
  const csrf = window.panel?.system?.csrf || '';
  const fd   = new FormData();
  fd.append('file', file);
  fd.append('filename', file.name);
  fd.append('template', 'media-hub-asset');

  const res = await fetch(apiBase.replace(/\/?$/, '/') + pageApiPath, {
    method:      'POST',
    body:        fd,
    credentials: 'include',
    headers:     csrf ? { 'X-CSRF': csrf } : {},
  });
  const json = await res.json().catch(() => ({}));
  // Kirby's upload handler reports rule/permission failures as HTTP 200
  // with status: 'error', so both have to be checked
  if (!res.ok || json.status === 'error') {
    throw new Error(json.message || res.statusText || '');
  }
  return json.data || null;
}

/**
 * Replaces a Media Hub file's content (same UUID, so every page using it
 * updates). Returns the serialized file — its filename/extension may change.
 */
function mediaHubReplaceFile(apiBase, fileId, file) {
  const encoded = encodeURIComponent(fileId).replace(/%2F/g, '+');
  return mediaHubUploadFile(apiBase, 'media-hub/files/' + encoded + '/replace', file);
}

/** Last request per file, see mediaHubUpdateFile() */
const mediaHubUpdates = {};

/**
 * Stores some fields of a file. One request at a time per file: Kirby rewrites
 * the whole content file, so parallel ones would undo each other. Addressed by
 * UUID, which stays the same if the file is renamed or moved meanwhile.
 */
function mediaHubUpdateFile(api, uuid, data, language = null) {
  const options = language ? { headers: { 'x-language': language } } : {};
  const url     = 'media-hub/files/' + encodeURIComponent('file://' + uuid).replace(/%2F/g, '+') + '/update';
  const request = (mediaHubUpdates[uuid] || Promise.resolve()).catch(() => {}).then(async () => {
    const res = await api.patch(url, data, options, true);
    if (res && res.status === 'error') throw new Error(res.message || '');
  });
  mediaHubUpdates[uuid] = request;
  return request;
}

/**
 * Stores the changes in a metadata form before it goes away. Resolves to false
 * if that failed and the editor wants to stay.
 * @param form k-media-hub-meta-form or k-media-hub-file-detail, if there is one
 */
function mediaHubLeave(vm, form) {
  if (!form) return Promise.resolve(true);
  // Only one question, however often the editor tries to leave
  if (!vm.leaving) {
    vm.leaving = (async () => {
      try {
        if (await form.flush()) return true;
        if (!confirm(vm.mt('meta.discard'))) return false;
        form.discard();
        return true;
      } finally {
        vm.leaving = null;
      }
    })();
  }
  return vm.leaving;
}

/** Native file-picker accept value for a Kirby file type. */
function mediaHubAcceptFor(type) {
  return { image: 'image/*', video: 'video/*', audio: 'audio/*' }[type] || '';
}

/** Files loaded at first and with every "load more". */
const MEDIA_HUB_PAGE_SIZE        = 40;
const MEDIA_HUB_PICKER_PAGE_SIZE = 30;

/** Seconds as 0:23 or 1:02:03, '' if unknown */
function mediaHubDuration(seconds) {
  if (!seconds || !isFinite(seconds)) return '';
  const total = Math.max(1, Math.round(seconds));
  const pad   = n => String(n).padStart(2, '0');
  const h = Math.floor(total / 3600);
  const m = Math.floor(total / 60) % 60;
  return (h ? h + ':' + pad(m) : m) + ':' + pad(total % 60);
}

/** Documents the browser can draw the first page of, or that contain a picture of it */
const MEDIA_HUB_PREVIEWS = /\.(pdf|docx|pptx|xlsx|odt|ods|odp)$/i;

/** Width of the pictures. Wide enough for the detail panel on sharp screens. */
const MEDIA_HUB_PREVIEW_WIDTH = 720;

/** Where the libraries in assets/preview are, the loaded ones, and the finished pictures by URL */
let mediaHubPreviewUrls = null;
const mediaHubLibraries = {};
const mediaHubPreviews  = {};
let mediaHubPreviewQueue = Promise.resolve();

/** Loads something once, but tries again after a failure */
function mediaHubOnce(store, key, load) {
  if (!store[key]) {
    store[key] = load();
    store[key].catch(() => delete store[key]);
  }
  return store[key];
}

async function mediaHubPreviewUrl(name) {
  if (!mediaHubPreviewUrls) mediaHubPreviewUrls = await window.panel.api.get('media-hub/previews');
  return mediaHubPreviewUrls[name];
}

function mediaHubScript(name) {
  return mediaHubOnce(mediaHubLibraries, name, async () => {
    const src = await mediaHubPreviewUrl(name);
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src     = src;
      script.onload  = resolve;
      script.onerror = reject;
      document.head.append(script);
    });
  });
}

/**
 * Picture of a document's first page, as the URL of an image. Rejects if there
 * is none, e.g. for a PDF with a password. One document at a time, so a folder
 * full of them doesn't slow the Panel down.
 */
function mediaHubPreview(url, filename) {
  return mediaHubOnce(mediaHubPreviews, url, () => {
    const type = filename.split('.').pop().toLowerCase();
    const draw = type === 'pdf' ? mediaHubPdfPreview : mediaHubOfficePreview;
    const result = mediaHubPreviewQueue.then(() => draw(url, type));
    mediaHubPreviewQueue = result.catch(() => {});
    return result;
  });
}

async function mediaHubPdfPreview(url) {
  const { pdfjs, worker } = await mediaHubOnce(mediaHubLibraries, 'pdf', async () => {
    const pdfjs = await import(await mediaHubPreviewUrl('pdf'));
    pdfjs.GlobalWorkerOptions.workerSrc = await mediaHubPreviewUrl('pdfWorker');
    return { pdfjs, worker: new pdfjs.PDFWorker() };
  });
  // Of a large file, only the parts needed for the first page are loaded
  const task = pdfjs.getDocument({ url, worker, isEvalSupported: false, enableXfa: false, disableAutoFetch: true, disableStream: true });
  try {
    const page     = await (await task.promise).getPage(1);
    const viewport = page.getViewport({ scale: MEDIA_HUB_PREVIEW_WIDTH / page.getViewport({ scale: 1 }).width });
    const canvas   = document.createElement('canvas');
    canvas.width  = Math.round(viewport.width);
    canvas.height = Math.min(Math.round(viewport.height), MEDIA_HUB_PREVIEW_WIDTH * 3);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    task.destroy();
  }
}

async function mediaHubOfficePreview(url, type) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(response.statusText);
  const data = await response.arrayBuffer();
  await mediaHubScript('zip');

  // Some programs store a picture of the first page in the file
  if (type !== 'docx') {
    const zip     = await window.JSZip.loadAsync(data);
    const picture = zip.file(/^(docProps\/thumbnail\.(jpe?g|png)|Thumbnails\/thumbnail\.png)$/i)[0];
    if (!picture) throw new Error('No preview');
    return 'data:image/' + (/png$/i.test(picture.name) ? 'png' : 'jpeg') + ';base64,' + await picture.async('base64');
  }

  await mediaHubScript('docx');
  const box = document.createElement('div');
  await window.docx.renderAsync(data, box, box, {
    inWrapper:       false,
    useBase64URL:    true,
    renderAltChunks: false,
    renderComments:  false,
  });
  const page = box.querySelector('section');
  if (!page) throw new Error('No preview');
  const px     = (value, fallback) => /pt$/.test(value) ? Math.round(parseFloat(value) * 96 / 72) : fallback;
  const width  = px(page.style.width, 794);
  const height = px(page.style.minHeight || page.style.height, 1123);
  page.style.boxSizing = 'border-box';
  page.style.height    = height + 'px';
  page.style.overflow  = 'hidden';
  page.style.background = '#fff';

  // As an SVG in an <img>, nothing in the document can run or load anything
  const root = document.createElement('div');
  root.append(...box.querySelectorAll('style'), page);
  const html = new XMLSerializer().serializeToString(root).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="100%" height="100%">${html}</foreignObject></svg>`
  );
}

/** Icon of a file type, as markup. */
function mediaHubIcon(type) {
  const m = {
    image: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
    document: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`,
    video: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/></svg>`,
    audio: `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
  };
  return m[type] || m.document;
}

/** What a file is called in the Panel: its title, else the filename made readable. */
function mediaHubTitle(file) {
  return (file.title || '').trim() || file.readableName || file.filename || '';
}

/** A choice the browser remembers. Anything unexpected counts as no choice. */
function mediaHubRemembered(key, isValid, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem('kirbycode.media-hub.' + key));
    return isValid(value) ? value : fallback;
  } catch (e) {
    return fallback;
  }
}

function mediaHubRemember(key, value) {
  try {
    localStorage.setItem('kirbycode.media-hub.' + key, JSON.stringify(value));
  } catch (e) {
    // private mode or storage full — it just isn't remembered
  }
}

/** What the file list can be sorted by, and the direction that is useful first. */
const MEDIA_HUB_SORT = {
  date: 'desc', name: 'asc', type: 'asc', size: 'desc', dimensions: 'desc', alt: 'asc', usage: 'asc',
};

/** Whether files (and not a folder of the sidebar or a text) are dragged over the page */
function mediaHubHasFiles(event) {
  return Array.from(event.dataTransfer?.types || []).includes('Files');
}

/** Downloads files one after the other; with several, the browser may ask once. */
async function mediaHubDownload(files) {
  for (const [i, file] of files.entries()) {
    // Browsers drop downloads that start at the same moment
    if (i) await new Promise(resolve => setTimeout(resolve, 300));
    const link = document.createElement('a');
    link.href     = file.url;
    link.download = file.filename;
    link.target   = '_blank'; // files on another server open instead, but not over the Panel
    link.rel      = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }
}

/** Copies a text. navigator.clipboard only exists on https and localhost. */
async function mediaHubCopy(text) {
  if (navigator.clipboard && window.isSecureContext) {
    return navigator.clipboard.writeText(text);
  }
  const input = document.createElement('textarea');
  input.value = text;
  input.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('');
}

/**
 * Texts and notifications, used by every component.
 *
 * The Media Hub views get `labels` from the server, in the language selected in
 * the Panel's language dropdown, and pass them on to the components inside.
 * The picker field follows the dropdown too, but loads its labels itself.
 */
const mediaHubTexts = {
  props: {
    labels: { type: Object, default: null },
  },

  inject: {
    mediaHubLabels: { default: null },
  },

  provide() {
    // A function, so the components inside react to a language switch
    return { mediaHubLabels: () => this.currentLabels() };
  },

  methods: {
    currentLabels() {
      return this.labels || (this.mediaHubLabels ? this.mediaHubLabels() : null);
    },

    // Text for a key of translations/*.php, without its prefix. Only the
    // placeholders given in `data` are replaced.
    mt(key, data = {}) {
      const id     = 'kirbycode.media-hub.' + key;
      const labels = this.currentLabels();
      const panel  = this.$panel.translation && this.$panel.translation.data;
      const text   = (labels && labels[key]) || (panel && panel[id]) || this.$t(id) || key;
      return text.replace(/\{(\w+)\}/g, (all, name) => (name in data ? String(data[name]) : all));
    },

    // Singular or plural: '<key>.one' or '<key>.other'
    mtn(key, count) {
      return this.mt(key + (count === 1 ? '.one' : '.other'), { count });
    },

    formatDate(date) {
      const value = new Date(date);
      return date && !isNaN(value) ? value.toLocaleDateString(this.mt('locale'), { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    },

    done(text) {
      this.$panel.notification.success(text);
    },

    // "What failed: why", where the reason is an error or a message of the server
    fail(key, error = null) {
      const reason = error && (error.message || (typeof error === 'string' ? error : ''));
      this.$panel.notification.error(this.mt(key) + (reason ? ': ' + reason : ''));
    },
  },
};

/** Texts of the picker field per language, shared by all fields: { code: labels } */
const mediaHubFieldLabels = {};
const mediaHubFieldLabelRequests = {};

/** Loads the texts for a language of the dropdown, once for all fields. */
function mediaHubLoadFieldLabels(api, code) {
  if (!mediaHubFieldLabelRequests[code]) {
    const options = code ? { headers: { 'x-language': code } } : {};
    mediaHubFieldLabelRequests[code] = api.get('media-hub/labels', {}, options, true)
      .then(res => (mediaHubFieldLabels[code] = res.labels))
      .catch(e => {
        delete mediaHubFieldLabelRequests[code]; // the next field tries again
        throw e;
      });
  }
  return mediaHubFieldLabelRequests[code];
}

/** "a, b, c …" — at most five names, then how many more there are. */
function mediaHubNameList(mt, names, total = names.length) {
  const shown = names.slice(0, 5);
  const list  = shown.join(', ');
  if (total <= shown.length) return list;
  return list + ' ' + mt('delete.more', { count: total - shown.length });
}

/**
 * Asks before deleting several files or a folder and says which of the files
 * are in use. Resolves to true only if the user confirmed; if the check fails,
 * nothing may be deleted.
 *
 * @param target { ids: [file ids] } or { folder: 'path' }
 */
async function mediaHubConfirmDelete(vm, target, question) {
  const body = target.ids
    ? { ids: target.ids.map(id => encodeURIComponent(id).replace(/%2F/g, '+')) }
    : target;
  let check;
  try {
    check = await vm.$panel.api.post('media-hub/delete-check', body);
    if (!check || !Array.isArray(check.used)) throw new Error('Unexpected response');
  } catch (e) {
    vm.$panel.notification.error(vm.mt('delete.checkfailed'));
    return false;
  }

  const parts = [question];
  if (check.used.length) {
    parts.push(vm.mt('delete.used.many', {
      count: check.used.length,
      total: check.total,
      names: mediaHubNameList(vm.mt, check.used),
    }));
  }
  parts.push(vm.mt('delete.final'));
  return confirm(parts.join('\n\n'));
}

window.panel.plugin('kirbycode/media-hub', {

  components: {

    // ── Main view: sidebar + file grid + detail panel ─────────────────────
    'k-media-hub-view': {
      mixins: [mediaHubTexts],
      props: {
        folders:       { type: Array,   default: () => [] },
        currentFolder: { type: String,  default: null },
        apiUrl:        { type: String,  required: true },
        uploadApiBase: { type: String,  required: true },
        isPro:           { type: Boolean, default: false },
        isAdmin:         { type: Boolean, default: false },
        canDelete:       { type: Boolean, default: false },
        canRenameFolders: { type: Boolean, default: false },
        canMoveFolders:   { type: Boolean, default: false },
        updateAvailable: { type: Boolean, default: false },
        latestVersion:   { type: String,  default: '' },
      },

      data() {
        return {
          localFolders:     [...(this.folders || [])],
          activeFolderPath: this.currentFolder || null,
          expandedFolders:  [],
          deleteBusy:       false, // usage check before a bulk or folder delete
          bulkBusy:         false,
          files:            [],
          loading:          false,
          uploading:        false,
          uploadCurrent:    0,
          uploadTotal:      0,
          pagination:       { total: 0 },
          loadingMore:      false,
          moreRequest:      0,
          searchQuery:      '',
          activeType:       '',
          activeCheck:      '',     // '' | 'unused' | 'missing-alt' | 'duplicates'
          checks:           { total: null, unused: null, missingAlt: null, duplicates: null, hasAudio: false },
          viewMode:         mediaHubRemembered('view', v => v === 'grid' || v === 'list', 'grid'),
          sort:             mediaHubRemembered('sort', v => v && v.by in MEDIA_HUB_SORT && ['asc', 'desc'].includes(v.dir), { by: 'date', dir: 'desc' }),
          filesRequest:     0,
          showNewFolder:    false,
          newFolderName:    '',
          renamingFolder:   null,   // path of the folder whose name is being edited
          renameFolderName: '',
          renamingBusy:     false,
          movingFolder:     null,
          moveFolderTarget: '',
          draggingFolder:     null,
          dragOverFolder:     null,
          dragReorderTarget:  null,
          activeFile:       null,
          leaving:          null,   // see mediaHubLeave()
          stepping:         false,
          searchTimer:      null,
          statsRefreshKey:  0,
          selectedFiles:    [],     // UUIDs: ids change when a file is renamed or moved
          dragDepth:        0,      // > 0 while files are dragged over the list
          bulkAction:       '',
          bulkMove:         { targetFolder: '' },
          bulkRename:       { pattern: this.mt('bulk.rename.default'), startAt: 1 },
        };
      },

      created() {
        // Opened directly on a subfolder URL → show its parent expanded
        if (this.activeFolderPath && this.activeFolderPath.includes('/')) {
          this.expandedFolders.push(this.activeFolderPath.split('/')[0]);
        }
        this.loadFiles();
        this.loadFolders();
        this.loadChecks();
      },

      mounted() {
        document.addEventListener('keydown', this.onKeydown);
      },

      beforeUnmount() {
        document.removeEventListener('keydown', this.onKeydown);
      },

      watch: {
        // Every upload, delete, replace … bumps this key
        statsRefreshKey() {
          this.loadChecks();
        },

        // An unchanged suggestion follows the language
        defaultPattern(now, before) {
          if (this.bulkRename.pattern === before) this.bulkRename.pattern = now;
        },

        // Titles, alt texts and folder names are stored per language
        async currentLanguage() {
          this.syncFolderUrl(this.activeFolderPath); // the Panel reload resets the address
          this.loadChecks();
          this.loadFolders();
          const id = this.activeFile && this.activeFile.id;
          await this.loadFiles({ keep: true });
          // Only if no other file was opened meanwhile
          if (id && this.activeFile && this.activeFile.id === id) {
            this.activeFile = this.files.find(f => f.id === id) || null;
            this.loadFileInfo();
          }
        },
      },

      computed: {
        languages() {
          return this.$panel.languages || [];
        },

        currentLanguage() {
          return this.$panel.language ? this.$panel.language.code : null;
        },

        defaultPattern() {
          return this.mt('bulk.rename.default');
        },

        // Position of the open file in the list, -1 if it isn't in there (any more)
        activeIndex() {
          return this.activeFile ? this.files.findIndex(f => f.uuid === this.activeFile.uuid) : -1;
        },

        hasNext() {
          return this.activeIndex > -1 && (this.activeIndex < this.files.length - 1 || this.files.length < this.pagination.total);
        },

        // Files that got their alt text stay in the "without alt text" list until
        // the detail panel is closed, but the server doesn't count them any more
        finishedCount() {
          return this.activeCheck === 'missing-alt' ? this.files.filter(f => !f.altMissing).length : 0;
        },

        // The duplicates check has its own view instead of the file grid
        showDuplicates() {
          return this.activeCheck === 'duplicates';
        },

        emptyText() {
          if (this.activeCheck === 'unused')      return this.mt('unused.empty');
          if (this.activeCheck === 'missing-alt') return this.mt('missingalt.empty');
          return this.searchQuery || this.activeType ? this.mt('files.none') : this.mt('files.empty');
        },

        panelUrl() {
          const path = window.location.pathname;
          const idx  = path.indexOf('/media-hub');
          return idx > -1 ? path.substring(0, idx) : '/panel';
        },

        currentUploadUrl() {
          if (this.activeFolderPath) {
            // e.g. 'events/2024' → 'pages/media-hub+events+2024/files'
            const encoded = this.activeFolderPath.split('/').join('+');
            return this.uploadApiBase + '+' + encoded + '/files';
          }
          return this.uploadApiBase + '/files';
        },

        breadcrumbs() {
          if (!this.activeFolderPath) return [];
          const parts = this.activeFolderPath.split('/');
          return parts.map((_, i) => {
            const partPath = parts.slice(0, i + 1).join('/');
            let title = parts[i];
            if (i === 0) {
              const f = this.localFolders.find(f => f.path === parts[0]);
              if (f) title = f.title;
            } else {
              const parent = this.localFolders.find(f => f.path === parts[0]);
              if (parent && parent.children) {
                const sub = parent.children.find(c => c.path === partPath);
                if (sub) title = sub.title;
              }
            }
            return { path: partPath, title };
          });
        },

        fileCountText() {
          return this.mtn('files.count', this.pagination.total);
        },

        checkTitle() {
          return { unused: this.mt('unused'), 'missing-alt': this.mt('missingalt') }[this.activeCheck] || '';
        },

        uploadTargetTitle() {
          const crumbs = this.breadcrumbs;
          return crumbs.length ? crumbs[crumbs.length - 1].title : 'Media Hub';
        },

        sortValue() {
          return this.sort.by + '-' + this.sort.dir;
        },

        sortOptions() {
          const options = [
            { value: 'date-desc', label: this.mt('sort.newest') },
            { value: 'date-asc',  label: this.mt('sort.oldest') },
            { value: 'name-asc',  label: this.mt('sort.nameasc') },
            { value: 'name-desc', label: this.mt('sort.namedesc') },
            { value: 'size-desc', label: this.mt('sort.largest') },
          ];
          // Sorted by another column of the list
          if (!options.some(o => o.value === this.sortValue)) {
            const column = {
              type:       this.mt('file.type'),
              size:       this.mt('file.size'),
              dimensions: this.mt('file.dimensions'),
              alt:        this.mt('meta.alt'),
              usage:      this.mt('list.usage'),
            }[this.sort.by];
            options.push({ value: this.sortValue, label: column + (this.sort.dir === 'asc' ? ' ↑' : ' ↓') });
          }
          return options;
        },

        // The selected files, in the order they were selected. Only those in the
        // list: nothing happens to files the editor can't see.
        selection() {
          return this.selectedFiles.map(uuid => this.files.find(f => f.uuid === uuid)).filter(Boolean);
        },

        parentForNewFolder() {
          if (this.activeFolderPath && !this.activeFolderPath.includes('/')) {
            const f = this.localFolders.find(f => f.path === this.activeFolderPath);
            return f ? f.title : this.activeFolderPath;
          }
          return '';
        },

        isAllSelected() {
          return this.files.length > 0 && this.selection.length === this.files.length;
        },

        allFolderPaths() {
          const paths = [{ path: '', label: this.mt('folder.root') }];
          for (const f of this.localFolders) {
            paths.push({ path: f.path, label: f.title });
            for (const c of (f.children || [])) {
              paths.push({ path: c.path, label: '   ' + f.title + ' / ' + c.title });
            }
          }
          return paths;
        },
      },

      methods: {
        fileParams(offset, limit) {
          const params = new URLSearchParams({ offset, limit });
          if (this.activeCheck)      params.set('check',  this.activeCheck);
          if (this.activeFolderPath) params.set('folder', this.activeFolderPath);
          if (this.searchQuery)      params.set('q',      this.searchQuery);
          if (this.activeType)       params.set('type',   this.activeType);
          params.set('sort', this.sort.by);
          params.set('dir',  this.sort.dir);
          if (this.viewMode === 'list') params.set('details', 1);
          return params.toString();
        },

        /**
         * Loads the list from the top.
         * @param keep  the same list again after a change: as many files as are
         *              loaded now, and without a spinner, so the editor keeps
         *              their place
         * @param extra with `keep`: this many files more
         */
        async loadFiles({ keep = false, extra = 0 } = {}) {
          // Only the latest request may fill the grid — a slow earlier answer
          // must not replace the files of a filter chosen afterwards
          const request = ++this.filesRequest;
          this.cancelLoadMore();
          if (this.showDuplicates) return; // loads its own files
          if (!keep) this.loading = true;
          try {
            const limit = keep ? Math.max(MEDIA_HUB_PAGE_SIZE, this.files.length + extra) : MEDIA_HUB_PAGE_SIZE;
            const res   = await this.$panel.api.get('media-hub/files?' + this.fileParams(0, limit));
            if (request !== this.filesRequest) return;
            this.files      = res.data       || [];
            this.pagination = res.pagination || { total: this.files.length };
            this.selectedFiles = this.selection.map(f => f.uuid);
          } catch (e) {
            if (request === this.filesRequest) this.fail('error.files', e);
          } finally {
            if (request === this.filesRequest) this.loading = false;
          }
        },

        async loadMore() {
          if (this.loading || this.loadingMore) return;
          const request = ++this.moreRequest;
          this.loadingMore = true;
          try {
            const finished = this.finishedCount;
            const res = await this.$panel.api.get('media-hub/files?' + this.fileParams(this.files.length - finished, MEDIA_HUB_PAGE_SIZE));
            if (request !== this.moreRequest) return;
            const known = new Set(this.files.map(f => f.uuid));
            const added = (res.data || []).filter(f => !known.has(f.uuid));
            if (res.pagination) this.pagination = { ...res.pagination, total: res.pagination.total + finished };
            this.files.push(...added);
            // The order changed meanwhile (file renamed, or added by someone else)
            if (!added.length && this.files.length < this.pagination.total) {
              await this.loadFiles({ keep: true, extra: MEDIA_HUB_PAGE_SIZE });
            }
          } catch (e) {
            if (request === this.moreRequest) this.fail('error.files', e);
          } finally {
            if (request === this.moreRequest) this.loadingMore = false;
          }
        },

        // The list changed, so a running "load more" would not fit any more
        cancelLoadMore() {
          this.moreRequest++;
          this.loadingMore = false;
        },

        // Keep the address bar in sync so reloads and shared links open the same folder.
        // replaceState keeps Kirby's history state object, so the Panel router is unaffected.
        syncFolderUrl(path) {
          try {
            const segments = path ? path.split('/').map(encodeURIComponent) : [];
            const url      = [this.panelUrl, 'media-hub', ...segments].join('/');
            if (url !== window.location.pathname) {
              window.history.replaceState(window.history.state, '', url + window.location.search);
            }
          } catch (e) {
            // non-critical — navigation still works without the URL update
          }
        },

        async loadChecks() {
          try {
            const res = await this.$panel.api.get('media-hub/stats/unused');
            this.checks = {
              total:      res.total,
              unused:     res.unused,
              missingAlt: res.missingAlt,
              duplicates: res.duplicates,
              hasAudio:   res.hasAudio,
            };
          } catch (e) {
            // non-critical
          }
        },

        // Shows exactly the files behind the count, so every other filter is
        // reset first. Type and search can narrow the result afterwards.
        async setCheck(check) {
          if (!(await this.leaveDetail())) return;
          clearTimeout(this.searchTimer);
          this.activeCheck      = this.activeCheck === check ? '' : check;
          this.activeFolderPath = null;
          this.activeFile       = null;
          this.activeType       = '';
          this.searchQuery      = '';
          this.deselectAll(); // never keep files selected that are no longer visible
          this.syncFolderUrl(null);
          this.loadFiles();
        },

        async changeLanguage(event) {
          const select = event.target;
          const code   = select.value;
          if (!(await this.leaveDetail())) {
            select.value = this.currentLanguage;
            return;
          }
          this.$panel.reload({ query: { language: code } });
        },

        async selectFolder(path) {
          if (!(await this.leaveDetail())) return;
          this.activeCheck      = '';
          this.deselectAll();
          this.activeFolderPath = path;
          this.activeFile       = null;
          this.syncFolderUrl(path);
          if (path && path.includes('/')) {
            const parent = path.split('/')[0];
            if (!this.expandedFolders.includes(parent)) {
              this.expandedFolders.push(parent);
            }
          }
          this.loadFiles();
        },

        toggleExpand(path) {
          const i = this.expandedFolders.indexOf(path);
          if (i > -1) this.expandedFolders.splice(i, 1);
          else this.expandedFolders.push(path);
        },

        onSearchInput() {
          this.leaveDuplicates();
          this.deselectAll();
          clearTimeout(this.searchTimer);
          this.searchTimer = setTimeout(() => this.loadFiles(), 400);
        },

        setType(type) {
          this.leaveDuplicates();
          this.deselectAll();
          this.activeType = type;
          this.loadFiles();
        },

        setSort(by, dir) {
          this.sort = { by, dir };
          mediaHubRemember('sort', this.sort);
          this.loadFiles({ keep: true });
        },

        onSortSelected(event) {
          this.setSort(...event.target.value.split('-'));
        },

        // Click on a column of the list: the second one reverses
        sortByColumn(by) {
          const reverse = this.sort.dir === 'asc' ? 'desc' : 'asc';
          this.setSort(by, this.sort.by === by ? reverse : MEDIA_HUB_SORT[by]);
        },

        setViewMode(mode) {
          if (this.viewMode === mode) return;
          this.viewMode = mode;
          mediaHubRemember('view', mode);
          // Only the list shows dimensions and usage
          if (mode === 'list') this.loadFiles({ keep: true });
        },

        // Search and type filter work on the file grid
        leaveDuplicates() {
          if (this.showDuplicates) {
            this.activeCheck = '';
            this.files       = [];
            this.loading     = true;
          }
        },

        toggleNewFolder() {
          this.showNewFolder = !this.showNewFolder;
          this.newFolderName = '';
          if (!this.showNewFolder) return;
          this.$nextTick(() => {
            if (this.$refs.newFolderInput) this.$refs.newFolderInput.focus();
          });
        },

        async createFolder() {
          const title      = this.newFolderName.trim();
          if (!title) return;
          const parentPath = (this.activeFolderPath && !this.activeFolderPath.includes('/'))
            ? this.activeFolderPath
            : '';
          if (parentPath && !this.isPro) return;
          try {
            const res = await this.$panel.api.post('media-hub/folders', { title, parent: parentPath });
            if (res.status === 'ok') {
              await this.loadFolders();
              if (parentPath && !this.expandedFolders.includes(parentPath)) {
                this.expandedFolders.push(parentPath);
              }
              this.statsRefreshKey++;
              this.done(this.mt('folder.created'));
            } else {
              this.$panel.notification.error(res.message || this.mt('error.folder.create'));
            }
          } catch (e) {
            this.fail('error.folder.create', e);
          }
          this.newFolderName = '';
          this.showNewFolder = false;
        },

        startRenameFolder(folder) {
          this.renamingFolder   = folder.path;
          this.renameFolderName = folder.title;
          this.$nextTick(() => {
            const input = this.$el.querySelector('.k-media-hub-folder-rename-input');
            if (input) { input.focus(); input.select(); }
          });
        },

        cancelRenameFolder() {
          this.renamingFolder   = null;
          this.renameFolderName = '';
        },

        // Renames title + slug. The slug changes the folder's path and every
        // file id inside it (UUIDs stay), so paths in view state are remapped.
        async renameFolder(folder) {
          const title = this.renameFolderName.trim();
          if (this.renamingBusy) return;
          // Saving an unchanged name is allowed: the one shown can be a slug made
          // readable, and this stores it as the title
          if (!title) {
            this.cancelRenameFolder();
            return;
          }
          if (!(await this.leaveDetail())) return;
          this.renamingBusy = true;
          const encodedPath = encodeURIComponent(folder.path).replace(/%2F/g, '+');
          try {
            const res = await this.$panel.api.patch('media-hub/folders/' + encodedPath, { title });
            if (!res || res.status !== 'ok') {
              this.$panel.notification.error((res && res.message) || this.mt('error.folder.rename'));
              return;
            }
            const { oldPath, path } = res.data;
            const remap = p => (p === oldPath ? path : (p && p.startsWith(oldPath + '/') ? path + p.slice(oldPath.length) : p));

            this.expandedFolders = this.expandedFolders.map(remap);
            this.cancelRenameFolder();
            await this.loadFolders();

            const active = remap(this.activeFolderPath);
            if (active !== this.activeFolderPath) {
              this.activeFolderPath = active;
              this.syncFolderUrl(active);
            }
            // File ids contain the folder path, so any loaded list is stale
            if (path !== oldPath) {
              this.activeFile = null;
              this.loadFiles();
            }
            this.done(this.mt('folder.renamed'));
          } catch (e) {
            this.fail('error.folder.rename', e);
          } finally {
            this.renamingBusy = false;
          }
        },

        async deleteFolder(folder) {
          if (this.deleteBusy) return;
          this.deleteBusy = true;
          const confirmed = await mediaHubConfirmDelete(
            this,
            { folder: folder.path },
            this.mt('delete.folder', { name: folder.title })
          );
          this.deleteBusy = false;
          if (!confirmed) return;
          const encodedPath = encodeURIComponent(folder.path).replace(/%2F/g, '+');
          try {
            const res = await this.$panel.api.delete('media-hub/folders/' + encodedPath);
            if (res && res.status === 'error') {
              // The request succeeded but the folder was not (fully) removed
              await this.loadFolders();
              this.$panel.notification.error(res.message || this.mt('error.folder.delete'));
              return;
            }
            await this.loadFolders();
            this.statsRefreshKey++;
            if (this.activeFolderPath === folder.path ||
                (this.activeFolderPath && this.activeFolderPath.startsWith(folder.path + '/'))) {
              this.activeFolderPath = null;
              this.syncFolderUrl(null);
              this.loadFiles();
            }
            this.done(this.mt('folder.deleted'));
          } catch (e) {
            // 403 can mean: not admin, no Media Hub access, or no delete permission —
            // the server message says which
            this.fail('error.folder.delete', e);
          }
        },

        startMoveFolder(folder) {
          this.movingFolder     = folder.path;
          this.moveFolderTarget = '';
        },

        cancelMoveFolder() {
          this.movingFolder     = null;
          this.moveFolderTarget = '';
        },

        moveFolderOptions(folder) {
          const topPart = folder.path.split('/')[0];
          const opts    = [{ path: '', label: this.mt('folder.root') }];
          for (const f of this.localFolders) {
            if (f.path === topPart) continue; // exclude self and its top-level ancestor
            opts.push({ path: f.path, label: f.title });
          }
          return opts;
        },

        async moveFolder(folder) {
          const ok = await this.doMoveFolder(folder, this.moveFolderTarget);
          if (ok) this.cancelMoveFolder();
        },

        async doMoveFolder(folder, targetPath) {
          if (!(await this.leaveDetail())) return false;
          const encodedPath = encodeURIComponent(folder.path).replace(/%2F/g, '+');
          try {
            const res = await this.$panel.api.post('media-hub/folders/' + encodedPath + '/move', {
              target: targetPath,
            });
            if (!res || res.status !== 'ok') {
              this.$panel.notification.error((res && res.message) || this.mt('error.folder.move'));
              return false;
            }
            const oldPath = (res.data && res.data.oldPath) || '';
            const path    = (res.data && res.data.path)    || '';
            const remap = p => {
              if (typeof p !== 'string') return p;
              if (p === oldPath) return path;
              if (oldPath && p.startsWith(oldPath + '/')) return path + p.slice(oldPath.length);
              return p;
            };
            this.expandedFolders = this.expandedFolders.map(remap);
            const active = typeof this.activeFolderPath === 'string' ? remap(this.activeFolderPath) : this.activeFolderPath;
            if (active !== this.activeFolderPath) {
              this.activeFolderPath = active;
              this.syncFolderUrl(active);
            }
            await this.loadFolders();
            if (path !== oldPath) {
              this.activeFile = null;
              this.loadFiles();
            }
            this.done(this.mt('folder.moved'));
            return true;
          } catch (e) {
            this.fail('error.folder.move', e);
            return false;
          }
        },

        onFolderDragStart(folder, event) {
          this.draggingFolder = folder;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', folder.path);
        },

        onFolderDragEnd() {
          this.draggingFolder    = null;
          this.dragOverFolder    = null;
          this.dragReorderTarget = null;
        },

        onFolderDragOver(folderPath, event) {
          if (!this.draggingFolder || this.draggingFolder.path === folderPath) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';

          // Root zone or subfolder target → always "move into" mode
          if (folderPath === '' || folderPath.includes('/')) {
            this.dragOverFolder    = folderPath;
            this.dragReorderTarget = null;
            return;
          }

          // Subfolder being dragged → move-into mode only (can't reorder subfolders here)
          if (this.draggingFolder.path.includes('/')) {
            this.dragOverFolder    = folderPath;
            this.dragReorderTarget = null;
            return;
          }

          // Top-level drag over top-level: use y-position to decide mode
          const rect = event.currentTarget.getBoundingClientRect();
          const pct  = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;

          if (pct < 0.35) {
            this.dragReorderTarget = { path: folderPath, position: 'before' };
            this.dragOverFolder    = null;
          } else if (pct > 0.65) {
            this.dragReorderTarget = { path: folderPath, position: 'after' };
            this.dragOverFolder    = null;
          } else {
            this.dragReorderTarget = null;
            this.dragOverFolder    = folderPath;
          }
        },

        onFolderDragEnter(folderPath) {
          if (!this.draggingFolder || this.draggingFolder.path === folderPath) return;
          this.dragOverFolder    = folderPath;
          this.dragReorderTarget = null;
        },

        onFolderDragLeave(folderPath, event) {
          const rt = event.relatedTarget;
          if (rt && event.currentTarget.contains(rt)) return;
          if (this.dragOverFolder === folderPath) this.dragOverFolder = null;
          if (this.dragReorderTarget && this.dragReorderTarget.path === folderPath) {
            this.dragReorderTarget = null;
          }
        },

        async onFolderDrop(folderPath) {
          if (!this.draggingFolder) return;
          const folder        = this.draggingFolder;
          const reorderTarget = this.dragReorderTarget;
          this.draggingFolder    = null;
          this.dragOverFolder    = null;
          this.dragReorderTarget = null;

          if (folder.path === folderPath && !reorderTarget) return;

          if (reorderTarget) {
            // Build new order: remove dragged folder, insert at desired position
            const paths       = this.localFolders.map(f => f.path);
            const currentIdx  = paths.indexOf(folder.path);
            const targetIdx   = paths.indexOf(reorderTarget.path);
            if (currentIdx === -1 || targetIdx === -1 || currentIdx === targetIdx) return;
            paths.splice(currentIdx, 1);
            const newTargetIdx = paths.indexOf(reorderTarget.path);
            const insertAt     = reorderTarget.position === 'before' ? newTargetIdx : newTargetIdx + 1;
            paths.splice(insertAt, 0, folder.path);
            await this.reorderFolders(paths);
            return;
          }

          if (folderPath !== '' && folderPath.includes('/')) {
            this.$panel.notification.error(this.mt('folder.nosub'));
            return;
          }
          await this.doMoveFolder(folder, folderPath);
        },

        async reorderFolders(orderedPaths) {
          try {
            const res = await this.$panel.api.post('media-hub/folders-reorder', { order: orderedPaths });
            if (!res || res.status !== 'ok') {
              this.$panel.notification.error((res && res.message) || this.mt('error.folder.sort'));
              return;
            }
            await this.loadFolders();
          } catch (e) {
            this.fail('error.folder.sort', e);
          }
        },

        triggerUpload() {
          this.$refs.fileInput.click();
        },

        async handleFileInput(event) {
          const files = event.target.files;
          if (files && files.length) {
            await this.uploadFiles(files);
            event.target.value = '';
          }
        },

        // A file dropped next to the list must not replace the page
        onPageDrag(event) {
          if (mediaHubHasFiles(event)) event.preventDefault();
        },

        // Files can be dropped anywhere on the list. Entering an element inside
        // comes before leaving the one around it, so the events are counted.
        onFilesDragEnter(event) {
          if (!this.uploading && !this.showDuplicates && mediaHubHasFiles(event)) this.dragDepth++;
        },

        onFilesDragLeave(event) {
          if (mediaHubHasFiles(event)) this.dragDepth = Math.max(0, this.dragDepth - 1);
        },

        onFilesDrop(event) {
          this.dragDepth = 0;
          if (this.uploading || this.showDuplicates || !mediaHubHasFiles(event)) return;
          const files = Array.from(event.dataTransfer.files);
          if (files.length) this.uploadFiles(files);
        },

        async uploadFiles(fileList) {
          const apiBase = this.apiUrl.replace(/\/media-hub\/?$/, '/');
          const total   = fileList.length;

          this.uploading     = true;
          this.uploadTotal   = total;
          this.uploadCurrent = 0;

          let uploaded = 0;
          for (const file of fileList) {
            this.uploadCurrent++;
            try {
              await mediaHubUploadFile(apiBase, this.currentUploadUrl, file);
              uploaded++;
            } catch (e) {
              this.fail('error.upload', file.name + (e.message ? ' — ' + e.message : ''));
            }
          }

          this.uploading     = false;
          this.uploadCurrent = 0;
          this.uploadTotal   = 0;

          if (uploaded > 0) {
            this.done(this.mtn('uploaded', uploaded));
            this.loadFiles({ keep: true });
            this.loadFolders();
            this.statsRefreshKey++;
          }
        },

        toggleSelect(file) {
          const idx = this.selectedFiles.indexOf(file.uuid);
          if (idx > -1) this.selectedFiles.splice(idx, 1);
          else this.selectedFiles.push(file.uuid);
          if (!this.selectedFiles.length) this.bulkAction = '';
        },

        toggleSelectAll() {
          if (this.isAllSelected) this.deselectAll();
          else this.selectedFiles = this.files.map(f => f.uuid);
        },

        deselectAll() {
          this.selectedFiles = [];
          this.bulkAction    = '';
        },

        downloadSelected() {
          mediaHubDownload(this.selection);
        },

        encodedIds(files) {
          return files.map(f => encodeURIComponent(f.id).replace(/%2F/g, '+'));
        },

        setBulkAction(action) {
          this.bulkAction = (this.bulkAction === action) ? '' : action;
        },

        async doBulkDelete() {
          if (!this.selection.length || this.deleteBusy) return;
          // Exactly the files that were checked get deleted, even if the
          // selection changes while the check is running
          const selected = [...this.selection];
          this.deleteBusy = true;
          const confirmed = await mediaHubConfirmDelete(
            this,
            { ids: selected.map(f => f.id) },
            this.mt('delete.files', { count: selected.length })
          );
          this.deleteBusy = false;
          if (!confirmed) return;
          await this.bulkRequest('delete', { ids: this.encodedIds(selected) }, 'deleted', 'error.delete');
        },

        doBulkMove() {
          return this.bulkRequest('move', {
            ids:          this.encodedIds(this.selection),
            targetFolder: this.bulkMove.targetFolder,
          }, 'moved', 'error.move');
        },

        async doBulkRename() {
          const pattern = this.bulkRename.pattern.trim();
          if (!pattern) return;
          await this.bulkRequest('rename', {
            ids:     this.encodedIds(this.selection),
            pattern,
            startAt: this.bulkRename.startAt || 1,
          }, 'renamed', 'error.rename');
        },

        /**
         * Changes the selected files. The detail panel closes first: its file can
         * be one of them, and then have another id or be gone.
         * @param done  key of the message, and name of the number in the answer
         * @param error key of the message if it failed
         */
        async bulkRequest(action, body, done, error) {
          if (!body.ids.length || this.bulkBusy) return;
          this.bulkBusy = true;
          try {
            if (!(await this.closeDetail())) return;
            const res = await this.$panel.api.post('media-hub/bulk/' + action, body);
            if (res.status === 'error') throw new Error(res.message || '');
            if (res[done]) this.done(this.mtn(done, res[done]));
            if (res.errors && res.errors.length) this.$panel.notification.error(res.errors[0]);
            this.deselectAll();
            this.loadFiles({ keep: true });
            this.loadFolders();
            this.statsRefreshKey++;
          } catch (e) {
            this.fail(error, e);
          } finally {
            this.bulkBusy = false;
          }
        },

        async openFile(file) {
          if (this.activeFile && this.activeFile.uuid === file.uuid) return;
          if (!(await this.leaveDetail())) return;
          this.activeFile = file;
          this.loadFileInfo();
        },

        // What the list doesn't contain. Only these fields: the texts may have
        // been changed and saved before the answer arrives.
        async loadFileInfo() {
          if (!this.activeFile) return;
          const uuid = this.activeFile.uuid;
          try {
            const res = await this.$panel.api.get('media-hub/files/' + encodeURIComponent('file://' + uuid).replace(/%2F/g, '+'));
            if (!this.activeFile || this.activeFile.uuid !== uuid) return;
            const { width, height, canUpdate, canReplace, canRename } = res;
            this.activeFile = { ...this.activeFile, width, height, canUpdate, canReplace, canRename };
          } catch (e) {
            // non-critical: no dimensions, and the server checks permissions anyway
          }
        },

        leaveDetail() {
          return mediaHubLeave(this, this.$refs.detail);
        },

        async closeDetail() {
          if (!(await this.leaveDetail())) return false;
          this.activeFile = null;
          if (this.finishedCount) this.loadFiles({ keep: true });
          return true;
        },

        // Previous (-1) or next (1) file of the list
        async stepFile(direction) {
          if (this.stepping || this.activeIndex < 0) return;
          const uuid = this.activeFile.uuid;
          this.stepping = true;
          try {
            if (direction > 0 && this.activeIndex === this.files.length - 1 && this.hasNext) {
              await this.loadMore();
              // Closed, or another file opened meanwhile
              if (!this.activeFile || this.activeFile.uuid !== uuid || this.activeIndex < 0) return;
            }
            const file = this.files[this.activeIndex + direction];
            if (!file) return;
            await this.openFile(file);
            await this.$nextTick();
            const open = this.$el.querySelector('.k-media-hub-content .is-open');
            if (open) open.scrollIntoView({ block: 'nearest' });
          } finally {
            this.stepping = false;
          }
        },

        // Escape closes the form of the selection bar, then the detail panel.
        // The arrow keys go through the files.
        onKeydown(e) {
          if (!(this.activeFile || this.bulkAction) || e.defaultPrevented || e.isComposing) return;
          if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
          // Something on top of the panel comes first
          if (document.querySelector('dialog[open]')) return;

          const target = e.target;
          if (e.key === 'Escape') {
            if (target.type === 'search' && target.value) return; // clears the search
            e.preventDefault();
            if (this.bulkAction) this.bulkAction = '';
            else this.closeDetail();
          } else if (this.activeFile && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
            const isField = /^(INPUT|TEXTAREA|SELECT|VIDEO)$/.test(target.tagName) && target.type !== 'checkbox';
            if (target.isContentEditable || isField) return;
            e.preventDefault();
            this.stepFile(e.key === 'ArrowLeft' ? -1 : 1);
          }
        },

        onFileUpdated(updated) {
          const idx    = this.files.findIndex(f => f.uuid === updated.uuid);
          const isOpen = this.activeFile && this.activeFile.uuid === updated.uuid;
          const before = this.files[idx] || (isOpen && this.activeFile);
          // The list also knows the number of pages using the file
          if (idx > -1) this.files.splice(idx, 1, { ...this.files[idx], ...updated });
          if (isOpen) this.activeFile = updated;
          if (!before || before.altMissing !== updated.altMissing) this.loadChecks();
        },

        async loadFolders() {
          try {
            const res = await this.$panel.api.get('media-hub/folders');
            this.localFolders = res.data || [];
          } catch (e) {
            // non-critical
          }
        },

        onFileDeleted(fileId) {
          const before = this.files.length;
          this.cancelLoadMore();
          this.files = this.files.filter(f => f.id !== fileId);
          this.pagination.total -= before - this.files.length;
          if (this.activeFile && this.activeFile.id === fileId) this.activeFile = null;
          this.statsRefreshKey++;
          this.loadFolders();
        },

        async onFileOptimized({ uuid, converted }) {
          const isOpen = () => this.activeFile && this.activeFile.uuid === uuid;
          // File ID changed (JPEG/PNG → WebP)
          if (converted) await this.loadFiles({ keep: true });
          try {
            const res = await this.$panel.api.get('media-hub/files/' + encodeURIComponent('file://' + uuid).replace(/%2F/g, '+'));
            const idx = this.files.findIndex(f => f.uuid === uuid);
            if (idx !== -1) this.files.splice(idx, 1, { ...this.files[idx], ...res });
            if (isOpen()) this.activeFile = res;
          } catch (e) {
            // non-critical
          }
          this.statsRefreshKey++;
        },

        // Another id, and perhaps not in this list any more: same as a converted file
        onFileMoved(uuid) {
          this.loadFolders();
          return this.onFileOptimized({ uuid, converted: true });
        },

        // A rename changes id and filename but keeps the UUID, so the replace
        // handler already does exactly the right thing
        onFileRenamed(updated) {
          this.onFileReplaced(updated);
        },

        // Same UUID, but filename/id/thumb can change (e.g. PNG onto JPG)
        onFileReplaced(updated) {
          if (!updated || !updated.uuid) return;
          const idx = this.files.findIndex(f => f.uuid === updated.uuid);
          if (idx !== -1) this.files.splice(idx, 1, { ...this.files[idx], ...updated });
          if (this.activeFile && this.activeFile.uuid === updated.uuid) this.activeFile = updated;
          this.statsRefreshKey++;
        },
      },

      // k-panel-inside renders Kirby's menu sidebar, topbar and notifications —
      // without it the view takes over the whole screen
      template: `
        <k-panel-inside class="k-media-hub-area">
        <div class="k-media-hub-view" @dragover="onPageDrag" @drop="onPageDrag">

          <!-- Update available banner -->
          <div v-if="updateAvailable" class="k-media-hub-update-bar">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            {{ mt('update.available', { version: latestVersion }) }}
            <a href="https://packagist.org/packages/kirbycode/media-hub-pro" target="_blank" rel="noopener">{{ mt('update.changelog') }}</a>
            <span>· {{ mt('update.command') }} <code>composer update kirbycode/media-hub-pro</code></span>
          </div>

          <div class="k-media-hub-toolbar">
            <input
              v-model="searchQuery"
              type="search"
              :aria-label="mt('search')"
              :placeholder="mt('search')"
              class="k-media-hub-input k-media-hub-search-input"
              @input="onSearchInput"
            />
            <k-media-hub-type-filter :active="activeType" :audio="!!checks.hasAudio" @change="setType" />
            <div class="k-media-hub-toolbar-end">
              <select
                class="k-media-hub-input k-media-hub-select k-media-hub-sort"
                :value="sortValue"
                :disabled="showDuplicates"
                :aria-label="mt('sort')"
                :title="mt('sort')"
                @change="onSortSelected"
              >
                <option v-for="o in sortOptions" :key="o.value" :value="o.value">{{ o.label }}</option>
              </select>
              <div class="k-media-hub-view-switch">
                <button type="button" :class="{ active: viewMode === 'grid' }" :aria-pressed="viewMode === 'grid' ? 'true' : 'false'" :disabled="showDuplicates" :title="mt('view.grid')" :aria-label="mt('view.grid')" @click="setViewMode('grid')">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/></svg>
                </button>
                <button type="button" :class="{ active: viewMode === 'list' }" :aria-pressed="viewMode === 'list' ? 'true' : 'false'" :disabled="showDuplicates" :title="mt('view.list')" :aria-label="mt('view.list')" @click="setViewMode('list')">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
                </button>
              </div>
              <select
                v-if="languages.length > 1"
                class="k-media-hub-input k-media-hub-select k-media-hub-language"
                :value="currentLanguage"
                :aria-label="mt('language')"
                :title="mt('language')"
                @change="changeLanguage"
              >
                <option v-for="lang in languages" :key="lang.code" :value="lang.code">{{ lang.name }}</option>
              </select>
              <button type="button" class="k-media-hub-btn k-media-hub-btn--primary k-media-hub-upload-btn" :disabled="uploading" @click="triggerUpload">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4M5 11l7-7 7 7"/></svg>
                {{ mt('upload') }}
              </button>
              <input ref="fileInput" type="file" multiple style="display:none" @change="handleFileInput" />
            </div>
          </div>

          <div class="k-media-hub-layout">

            <!-- Sidebar -->
            <nav class="k-media-hub-sidebar"
              @dragover.prevent="onFolderDragOver('', $event)"
              @drop.prevent="onFolderDrop('')"
            >
              <div class="k-media-hub-sidebar-label">{{ mt('folders') }}</div>
              <ul class="k-media-hub-folder-list">
                <li
                  :class="['k-media-hub-nav', { active: !activeFolderPath && !activeCheck, 'drag-over': dragOverFolder === '' }]"
                  @click="selectFolder(null)"
                  @dragover.prevent.stop="onFolderDragOver('', $event)"
                  @dragenter.stop="onFolderDragEnter('')"
                  @dragleave.stop="onFolderDragLeave('', $event)"
                  @drop.prevent.stop="onFolderDrop('')"
                >
                  <span class="k-media-hub-folder-name">{{ mt('allfiles') }}</span>
                  <span v-if="checks.total !== null" class="k-media-hub-folder-count">{{ checks.total }}</span>
                </li>
                <li
                  v-for="folder in localFolders"
                  :key="folder.path || folder.id"
                  class="k-media-hub-folder-entry"
                >
                  <div
                    :class="['k-media-hub-nav', 'k-media-hub-folder-row', { active: activeFolderPath === folder.path, 'drag-over': dragOverFolder === folder.path, dragging: draggingFolder && draggingFolder.path === folder.path, 'drag-insert-before': dragReorderTarget && dragReorderTarget.path === folder.path && dragReorderTarget.position === 'before', 'drag-insert-after': dragReorderTarget && dragReorderTarget.path === folder.path && dragReorderTarget.position === 'after' }]"
                    @click="selectFolder(folder.path)"
                    :draggable="renamingFolder !== folder.path"
                    @dragstart="onFolderDragStart(folder, $event)"
                    @dragend="onFolderDragEnd"
                    @dragover.prevent.stop="onFolderDragOver(folder.path, $event)"
                    @dragenter.stop="onFolderDragEnter(folder.path)"
                    @dragleave.stop="onFolderDragLeave(folder.path, $event)"
                    @drop.prevent.stop="onFolderDrop(folder.path)"
                  >
                    <input
                      v-if="renamingFolder === folder.path"
                      v-model="renameFolderName"
                      type="text"
                      class="k-media-hub-folder-rename-input"
                      :disabled="renamingBusy"
                      @click.stop
                      @keydown.enter.prevent="renameFolder(folder)"
                      @keydown.esc.prevent="cancelRenameFolder"
                      @blur="cancelRenameFolder"
                    />
                    <template v-else>
                      <span class="k-media-hub-folder-name" :title="folder.title">{{ folder.title }}</span>
                      <button
                        v-if="folder.children && folder.children.length"
                        type="button"
                        class="k-media-hub-folder-expand"
                        @click.stop="toggleExpand(folder.path)"
                        :title="expandedFolders.includes(folder.path) ? mt('folder.collapse') : mt('folder.expand')"
                      >
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"
                             :style="{ transform: expandedFolders.includes(folder.path) ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }">
                          <polyline points="9 18 15 12 9 6"/>
                        </svg>
                      </button>
                      <span class="k-media-hub-folder-count">{{ folder.fileCount }}</span>
                      <span class="k-media-hub-folder-actions">
                        <button
                          v-if="isPro && canRenameFolders"
                          class="k-media-hub-folder-rename"
                          @click.stop="startRenameFolder(folder)"
                          :title="mt('folder.rename')"
                        ><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
                        <button
                          v-if="isPro && canMoveFolders"
                          class="k-media-hub-folder-move"
                          @click.stop="startMoveFolder(folder)"
                          :title="mt('folder.move')"
                        ><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>
                        <button
                          v-if="isAdmin"
                          class="k-media-hub-folder-delete"
                          @click.stop="deleteFolder(folder)"
                          :title="mt('folder.remove')"
                        >×</button>
                      </span>
                    </template>
                  </div>
                  <div v-if="movingFolder === folder.path" class="k-media-hub-folder-move-panel" @click.stop>
                    <span class="k-media-hub-folder-move-label">{{ mt('folder.move.to') }}</span>
                    <select v-model="moveFolderTarget" class="k-media-hub-folder-move-select">
                      <option v-for="opt in moveFolderOptions(folder)" :key="opt.path" :value="opt.path">{{ opt.label }}</option>
                    </select>
                    <button class="k-media-hub-btn k-media-hub-btn--primary" @click.stop="moveFolder(folder)">{{ mt('move') }}</button>
                    <button class="k-media-hub-btn" @click.stop="cancelMoveFolder">{{ mt('cancel') }}</button>
                  </div>
                  <ul
                    v-if="folder.children && folder.children.length && expandedFolders.includes(folder.path)"
                    class="k-media-hub-subfolder-list"
                  >
                    <li
                      v-for="sub in folder.children"
                      :key="sub.path"
                      :class="['k-media-hub-nav', 'k-media-hub-subfolder-item', { active: activeFolderPath === sub.path, dragging: draggingFolder && draggingFolder.path === sub.path }]"
                      @click="selectFolder(sub.path)"
                      :draggable="renamingFolder !== sub.path"
                      @dragstart="onFolderDragStart(sub, $event)"
                      @dragend="onFolderDragEnd"
                    >
                      <input
                        v-if="renamingFolder === sub.path"
                        v-model="renameFolderName"
                        type="text"
                        class="k-media-hub-folder-rename-input"
                        :disabled="renamingBusy"
                        @click.stop
                        @keydown.enter.prevent="renameFolder(sub)"
                        @keydown.esc.prevent="cancelRenameFolder"
                        @blur="cancelRenameFolder"
                      />
                      <template v-else>
                        <span class="k-media-hub-folder-name" :title="sub.title">{{ sub.title }}</span>
                        <span class="k-media-hub-folder-count">{{ sub.fileCount }}</span>
                        <span class="k-media-hub-folder-actions">
                          <button
                            v-if="isPro && canRenameFolders"
                            class="k-media-hub-folder-rename"
                            @click.stop="startRenameFolder(sub)"
                            :title="mt('folder.rename')"
                          ><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg></button>
                          <button
                            v-if="isPro && canMoveFolders"
                            class="k-media-hub-folder-move"
                            @click.stop="startMoveFolder(sub)"
                            :title="mt('folder.move')"
                          ><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M12 5l7 7-7 7"/></svg></button>
                          <button
                            v-if="isAdmin"
                            class="k-media-hub-folder-delete"
                            @click.stop="deleteFolder(sub)"
                            :title="mt('folder.remove')"
                          >×</button>
                        </span>
                      </template>
                      <div v-if="movingFolder === sub.path" class="k-media-hub-folder-move-panel k-media-hub-folder-move-panel--sub" @click.stop>
                        <span class="k-media-hub-folder-move-label">{{ mt('folder.move.to') }}</span>
                        <select v-model="moveFolderTarget" class="k-media-hub-folder-move-select">
                          <option v-for="opt in moveFolderOptions(sub)" :key="opt.path" :value="opt.path">{{ opt.label }}</option>
                        </select>
                        <button class="k-media-hub-btn k-media-hub-btn--primary" @click.stop="moveFolder(sub)">{{ mt('move') }}</button>
                        <button class="k-media-hub-btn" @click.stop="cancelMoveFolder">{{ mt('cancel') }}</button>
                      </div>
                    </li>
                  </ul>
                </li>
              </ul>

              <!-- Drop zone: appears below folder list when dragging a folder -->
              <div
                v-show="draggingFolder"
                :class="['k-media-hub-root-drop-zone', { active: dragOverFolder === '' }]"
                @dragover.prevent.stop="onFolderDragOver('', $event)"
                @dragenter.stop="onFolderDragEnter('')"
                @dragleave.stop="onFolderDragLeave('', $event)"
                @drop.prevent.stop="onFolderDrop('')"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                {{ mt('folder.move.root') }}
              </div>

              <button v-if="!showNewFolder" type="button" class="k-media-hub-new-folder-btn" @click="toggleNewFolder">+ {{ mt('folder.new') }}</button>
              <div v-else class="k-media-hub-new-folder">
                <k-media-hub-upgrade v-if="parentForNewFolder && !isPro" :feature="mt('pro.feature.subfolders')" />
                <template v-else>
                  <small v-if="parentForNewFolder">{{ mt('folder.in', { name: parentForNewFolder }) }}</small>
                  <input
                    ref="newFolderInput"
                    v-model="newFolderName"
                    type="text"
                    :aria-label="mt('folder.name')"
                    :placeholder="mt('folder.name')"
                    class="k-media-hub-input"
                    @keydown.enter.prevent="createFolder"
                    @keydown.esc.prevent="toggleNewFolder"
                  />
                  <button type="button" class="k-media-hub-btn k-media-hub-btn--primary" @click="createFolder">{{ mt('folder.create') }}</button>
                </template>
                <button type="button" class="k-media-hub-btn" @click="toggleNewFolder">{{ mt('cancel') }}</button>
              </div>

              <!-- Checks: files that need attention -->
              <div class="k-media-hub-sidebar-section">
                <div class="k-media-hub-sidebar-label">{{ mt('check') }}</div>
                <div class="k-media-hub-tag-list">
                  <button
                    type="button"
                    :class="['k-media-hub-nav', 'k-media-hub-tag-btn', { active: activeCheck === 'unused' }]"
                    :aria-pressed="activeCheck === 'unused' ? 'true' : 'false'"
                    @click="setCheck('unused')"
                  >
                    <span class="k-media-hub-folder-name">{{ mt('unused') }}</span>
                    <span v-if="checks.unused !== null" class="k-media-hub-folder-count">{{ checks.unused }}</span>
                  </button>
                  <button
                    type="button"
                    :class="['k-media-hub-nav', 'k-media-hub-tag-btn', { active: activeCheck === 'missing-alt', 'k-media-hub-tag-btn--alert': checks.missingAlt > 0 }]"
                    :aria-pressed="activeCheck === 'missing-alt' ? 'true' : 'false'"
                    @click="setCheck('missing-alt')"
                  >
                    <span class="k-media-hub-folder-name">{{ mt('missingalt') }}</span>
                    <span v-if="checks.missingAlt !== null" class="k-media-hub-folder-count">{{ checks.missingAlt }}</span>
                  </button>
                  <button
                    v-if="isPro"
                    type="button"
                    :class="['k-media-hub-nav', 'k-media-hub-tag-btn', { active: showDuplicates }]"
                    :aria-pressed="showDuplicates ? 'true' : 'false'"
                    @click="setCheck('duplicates')"
                  >
                    <span class="k-media-hub-folder-name">{{ mt('duplicates') }}</span>
                    <span v-if="checks.duplicates !== null" class="k-media-hub-folder-count">{{ checks.duplicates }}</span>
                  </button>
                  <a v-else :href="panelUrl + '/media-hub/license'" class="k-media-hub-nav k-media-hub-tag-btn" :title="mt('pro.duplicates')">
                    <span class="k-media-hub-folder-name">{{ mt('duplicates') }}</span>
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                  </a>
                </div>
              </div>

              <a
                :href="panelUrl + '/media-hub/license'"
                :class="['k-media-hub-license-badge', isPro ? 'k-media-hub-license-badge--pro' : 'k-media-hub-license-badge--free']"
                :title="mt('license.title')"
              >
                <svg v-if="isPro" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                {{ isPro ? 'Pro' : mt('free') }}
              </a>
            </nav>

            <!-- Main content -->
            <div
              :class="['k-media-hub-main', { 'has-detail': activeFile }]"
              @dragenter="onFilesDragEnter"
              @dragleave="onFilesDragLeave"
              @drop="onFilesDrop"
            >

              <!-- One line of fixed height, so the files never move: where we are,
                   what is selected, or how far the upload is -->
              <div v-if="!showDuplicates" class="k-media-hub-head">
                <div v-if="uploading" class="k-media-hub-head-upload" role="status">
                  <div class="k-media-hub-upload-spinner"></div>
                  <span>{{ mt('upload.progress', { current: uploadCurrent, total: uploadTotal }) }}</span>
                  <div class="k-media-hub-upload-bar-wrap">
                    <div class="k-media-hub-upload-bar" :style="{ width: Math.round((uploadCurrent - 1) / uploadTotal * 100) + '%' }"></div>
                  </div>
                </div>

                <div v-else-if="selection.length" class="k-media-hub-bulk-bar">
                  <input
                    type="checkbox"
                    class="k-media-hub-checkbox"
                    :checked="isAllSelected"
                    :indeterminate.prop="!isAllSelected"
                    :title="mt('select.all')"
                    :aria-label="mt('select.all')"
                    @change="toggleSelectAll"
                  />
                  <span class="k-media-hub-bulk-count" role="status">{{ mt('selected.count', { count: selection.length }) }}</span>
                  <button v-if="isAdmin" type="button" :class="{ active: bulkAction === 'move' }" :disabled="bulkBusy" @click="setBulkAction('move')">{{ mt('move') }}</button>
                  <button type="button" @click="downloadSelected">{{ mt('download') }}</button>
                  <button v-if="isAdmin" type="button" :class="{ active: bulkAction === 'rename' }" :disabled="bulkBusy" @click="setBulkAction('rename')">{{ mt('rename') }}</button>
                  <button v-if="canDelete" type="button" :disabled="deleteBusy || bulkBusy" @click="doBulkDelete">{{ mt('delete') }}</button>
                  <button type="button" class="k-media-hub-bulk-clear" @click="deselectAll">{{ mt('selected.clear') }}</button>
                </div>

                <div v-else class="k-media-hub-where">
                  <strong v-if="checkTitle">{{ checkTitle }}</strong>
                  <strong v-else-if="!breadcrumbs.length">{{ mt('allfiles') }}</strong>
                  <span v-for="(crumb, i) in breadcrumbs" :key="crumb.path">
                    <strong v-if="i === breadcrumbs.length - 1">{{ crumb.title }}</strong>
                    <template v-else><button type="button" @click="selectFolder(crumb.path)">{{ crumb.title }}</button> /</template>
                  </span>
                  <span v-if="!loading" class="k-media-hub-where-count">{{ fileCountText }}</span>
                </div>

                <!-- Forms of the selection bar, over the files -->
                <form v-if="selection.length && bulkAction === 'move'" class="k-media-hub-bulk-panel" @submit.prevent="doBulkMove">
                  <label for="k-media-hub-bulk-target">{{ mt('bulk.move', { count: selection.length }) }}</label>
                  <select id="k-media-hub-bulk-target" v-model="bulkMove.targetFolder" class="k-media-hub-input k-media-hub-select">
                    <option v-for="f in allFolderPaths" :key="f.path" :value="f.path">{{ f.label }}</option>
                  </select>
                  <div class="k-media-hub-bulk-form-actions">
                    <button type="submit" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="bulkBusy">{{ mt('move') }}</button>
                    <button type="button" class="k-media-hub-btn" @click="bulkAction = ''">{{ mt('cancel') }}</button>
                  </div>
                </form>
                <form v-if="selection.length && bulkAction === 'rename'" class="k-media-hub-bulk-panel" @submit.prevent="doBulkRename">
                  <label for="k-media-hub-bulk-pattern">{{ mt('bulk.rename', { count: selection.length }) }}</label>
                  <div class="k-media-hub-bulk-rename-row">
                    <input id="k-media-hub-bulk-pattern" v-model="bulkRename.pattern" type="text" class="k-media-hub-input" :placeholder="mt('bulk.rename.default')" />
                    <span>{{ mt('bulk.rename.start') }}</span>
                    <input v-model.number="bulkRename.startAt" type="number" min="1" class="k-media-hub-input" :aria-label="mt('bulk.rename.start')" />
                  </div>
                  <small>{{ mt('bulk.rename.hint') }}</small>
                  <div class="k-media-hub-bulk-form-actions">
                    <button type="submit" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="bulkBusy">{{ mt('rename') }}</button>
                    <button type="button" class="k-media-hub-btn" @click="bulkAction = ''">{{ mt('cancel') }}</button>
                  </div>
                </form>
              </div>

              <button v-if="!showDuplicates" type="button" class="k-media-hub-dropzone" :disabled="uploading" @click="triggerUpload">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
                {{ mt('files.drop') }}
              </button>

              <div v-if="dragDepth" class="k-media-hub-drop-overlay">{{ mt('picker.drop', { name: uploadTargetTitle }) }}</div>

            <div class="k-media-hub-content">

              <!-- Duplicates view (replaces the files when active) -->
              <k-media-hub-duplicates
                v-if="showDuplicates"
                :key="currentLanguage"
                :api-url="apiUrl"
                @changed="loadFolders(); statsRefreshKey++"
              />

              <template v-if="!showDuplicates">

              <!-- Loading -->
              <div v-if="loading" class="k-media-hub-loading">
                <div class="k-media-hub-spinner"></div>
              </div>

              <!-- Files -->
              <k-media-hub-file-list
                v-else-if="files.length && viewMode === 'list'"
                :files="files"
                :sort="sort"
                :selectable="isPro"
                :selected="selectedFiles"
                :all-selected="isAllSelected"
                :open-uuid="activeFile ? activeFile.uuid : ''"
                @open="openFile"
                @select="toggleSelect"
                @select-all="toggleSelectAll"
                @sort="sortByColumn"
              />
              <div v-else-if="files.length" :class="['k-media-hub-grid', { 'has-selection': selection.length }]">
                <k-media-hub-file-card
                  v-for="file in files"
                  :key="file.id"
                  :file="file"
                  :selectable="isPro"
                  :selected="selectedFiles.includes(file.uuid)"
                  :open="!!activeFile && activeFile.uuid === file.uuid"
                  @click="openFile(file)"
                  @select="toggleSelect(file)"
                />
              </div>

              <!-- Empty state -->
              <div v-else class="k-media-hub-empty">
                <div class="k-media-hub-empty-icon-wrap">
                  <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                </div>
                <p>{{ emptyText }}</p>
                <p v-if="!activeCheck && !searchQuery && !activeType" class="k-media-hub-empty-subtitle">{{ mt('picker.empty.hint') }}</p>
              </div>

              <!-- Load more -->
              <div v-if="!loading && files.length && files.length < pagination.total" class="k-media-hub-more">
                <button type="button" class="k-media-hub-link" :disabled="loadingMore" @click="loadMore">
                  <span v-if="loadingMore" class="k-media-hub-upload-spinner" aria-hidden="true"></span>
                  {{ mt('files.more') }} ↓
                </button>
                <span>{{ mt('files.shown', { shown: files.length, total: pagination.total }) }}</span>
              </div>

              </template>

            </div>
            </div>

            <!-- File detail side panel: lies over the grid, so the tiles don't move -->
            <k-media-hub-file-detail
              v-if="activeFile"
              ref="detail"
              :file="activeFile"
              :api-url="apiUrl"
              :is-pro="isPro"
              :is-admin="isAdmin"
              :folders="allFolderPaths"
              :position="activeIndex + 1"
              :total="pagination.total"
              :has-next="hasNext"
              @close="closeDetail"
              @step="stepFile"
              @updated="onFileUpdated"
              @deleted="onFileDeleted"
              @optimized="onFileOptimized"
              @replaced="onFileReplaced"
              @renamed="onFileRenamed"
              @moved="onFileMoved"
            />
          </div>

        </div>
        </k-panel-inside>
      `,
    },

    // ── Video: a frame with the duration, or a player ──────────────────────
    // The browser reads both from the file, the server needs no video tools.
    // Only a small part is loaded, and only once the video comes into view.
    // The slot is shown until then, and if the browser can't play the file.
    'k-media-hub-video': {
      props: {
        src:      { type: String,  required: true },
        controls: { type: Boolean, default: false },
        badge:    { type: Boolean, default: false }, // duration on the frame
      },
      emits: ['info'],

      data() {
        return { visible: this.controls, ready: false, failed: false, frameAt: 0, duration: '' };
      },

      mounted() {
        if (this.visible) return;
        this.observer = new IntersectionObserver(entries => {
          if (!entries.some(e => e.isIntersecting)) return;
          this.observer.disconnect();
          this.visible = true;
        });
        this.observer.observe(this.$el);
      },

      beforeUnmount() {
        if (this.observer) this.observer.disconnect();
        // Stops a running download
        const video = this.$refs.video;
        if (video) {
          video.pause();
          video.removeAttribute('src');
          video.load();
        }
      },

      methods: {
        onMetadata(e) {
          const video = e.target;
          if (!video.videoWidth) { // sound only
            this.failed = !this.controls;
            this.ready  = this.controls;
            return;
          }
          const seconds = isFinite(video.duration) ? video.duration : 0;
          this.duration = mediaHubDuration(seconds);
          this.$emit('info', { duration: this.duration, width: video.videoWidth, height: video.videoHeight });
          // The very first frame is often black
          this.frameAt = Math.min(1, seconds / 10);
          if (this.frameAt) video.currentTime = this.frameAt;
        },

        // The frame is there: directly, or after jumping to it
        onFrame(e) {
          if (!e.target.seeking) this.ready = true;
        },

        // The player starts at the beginning, not at the frame shown before
        onPlay(e) {
          if (this.frameAt && Math.abs(e.target.currentTime - this.frameAt) < 0.05) e.target.currentTime = 0;
          this.frameAt = 0;
        },
      },

      template: `
        <span :class="['k-media-hub-video', { 'is-ready': ready, 'is-player': controls }]">
          <video
            v-if="visible && !failed"
            ref="video"
            :src="src"
            :controls="controls"
            :muted="!controls"
            :tabindex="controls ? null : -1"
            preload="metadata"
            playsinline
            @loadedmetadata="onMetadata"
            @loadeddata="onFrame"
            @seeked="onFrame"
            @play="onPlay"
            @error="failed = true"
          ></video>
          <span v-if="!ready || failed" class="k-media-hub-video-icon"><slot /></span>
          <span v-if="badge && ready" class="k-media-hub-video-badge">
            <svg width="8" height="8" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5 2 22 12 5 22"/></svg>
            {{ duration }}
          </span>
        </span>
      `,
    },

    // ── Document: a picture of its first page ──────────────────────────────
    // Drawn by the browser once it comes into view, the server needs no tools.
    // The slot is shown until then, and for files without a preview.
    'k-media-hub-document': {
      props: {
        file: { type: Object,  required: true },
        full: { type: Boolean, default: false }, // the whole page, not just its top
      },

      data() {
        return { image: '' };
      },

      mounted() {
        if (!this.file.url || !MEDIA_HUB_PREVIEWS.test(this.file.filename || '')) return;
        this.observer = new IntersectionObserver(entries => {
          if (!entries.some(e => e.isIntersecting)) return;
          this.observer.disconnect();
          mediaHubPreview(this.file.url, this.file.filename).then(image => { this.image = image; }, () => {});
        });
        this.observer.observe(this.$el);
      },

      beforeUnmount() {
        if (this.observer) this.observer.disconnect();
      },

      template: `
        <span :class="['k-media-hub-document', { 'is-ready': image, 'is-full': full }]">
          <img v-if="image" :src="image" alt="" @error="image = ''" />
          <slot v-else />
        </span>
      `,
    },

    // ── File card in the grid ──────────────────────────────────────────────
    'k-media-hub-file-card': {
      mixins: [mediaHubTexts],
      props: {
        file:       { type: Object,  required: true },
        selectable: { type: Boolean, default: false },
        selected:   { type: Boolean, default: false },
        open:       { type: Boolean, default: false }, // shown in the detail panel
      },
      emits: ['click', 'select'],
      computed: {
        title() {
          return mediaHubTitle(this.file);
        },
      },
      methods: {
        iconFor: mediaHubIcon,
      },
      template: `
        <div
          :class="['k-media-hub-file-card', { 'is-selected': selected, 'is-open': open }]"
          @click="$emit('click', file)"
        >
          <input
            v-if="selectable"
            type="checkbox"
            class="k-media-hub-checkbox"
            :checked="selected"
            :aria-label="mt('select.file', { name: title })"
            @click.stop
            @change="$emit('select', file)"
          />
          <div class="k-media-hub-file-preview">
            <img v-if="file.thumb" :src="file.thumb" :alt="file.alt || title" loading="lazy" />
            <k-media-hub-video v-else-if="file.type === 'video'" :key="file.url" :src="file.url" badge>
              <span class="k-media-hub-file-icon" v-html="iconFor(file.type)"></span>
            </k-media-hub-video>
            <k-media-hub-document v-else :key="'doc:' + file.url" :file="file">
              <span class="k-media-hub-file-icon" v-html="iconFor(file.type)"></span>
            </k-media-hub-document>
            <span v-if="file.altMissing" class="k-media-hub-noalt-badge">{{ mt('missingalt.badge') }}</span>
            <span v-if="file.aigenerated" class="k-media-hub-ai-badge" :title="mt('files.ai')">{{ mt('files.ai.badge') }}</span>
          </div>
          <div class="k-media-hub-file-info">
            <span class="k-media-hub-file-name" :title="file.filename">{{ title }}</span>
            <span class="k-media-hub-file-meta">{{ (file.extension || '').toUpperCase() }} &middot; {{ file.niceSize }}</span>
          </div>
        </div>
      `,
    },

    // ── The files as a table ───────────────────────────────────────────────
    // Dimensions and usage are undefined for a moment after switching to it
    'k-media-hub-file-list': {
      mixins: [mediaHubTexts],
      props: {
        files:       { type: Array,   required: true },
        sort:        { type: Object,  required: true },    // { by, dir }
        selectable:  { type: Boolean, default: false },
        selected:    { type: Array,   default: () => [] }, // UUIDs
        allSelected: { type: Boolean, default: false },
        openUuid:    { type: String,  default: '' },       // shown in the detail panel
      },
      emits: ['open', 'select', 'select-all', 'sort'],
      computed: {
        columns() {
          return [
            { by: 'name',       label: this.mt('list.name') },
            { by: 'type',       label: this.mt('file.type') },
            { by: 'size',       label: this.mt('file.size') },
            { by: 'dimensions', label: this.mt('file.dimensions') },
            { by: 'alt',        label: this.mt('meta.alt') },
            { by: 'usage',      label: this.mt('list.usage') },
          ];
        },
      },
      methods: {
        iconFor: mediaHubIcon,
        title:   mediaHubTitle,

        ariaSort(by) {
          if (this.sort.by !== by) return null;
          return this.sort.dir === 'asc' ? 'ascending' : 'descending';
        },
      },
      template: `
        <table class="k-media-hub-list">
          <thead>
            <tr>
              <th v-if="selectable" class="is-check">
                <input
                  type="checkbox"
                  class="k-media-hub-checkbox"
                  :checked="allSelected"
                  :indeterminate.prop="!allSelected && selected.length > 0"
                  :title="mt('select.all')"
                  :aria-label="mt('select.all')"
                  @change="$emit('select-all')"
                />
              </th>
              <th class="is-thumb"></th>
              <th v-for="c in columns" :key="c.by" :class="'is-' + c.by" :aria-sort="ariaSort(c.by)">
                <button type="button" @click="$emit('sort', c.by)">{{ c.label }}<span aria-hidden="true">{{ sort.by !== c.by ? '' : sort.dir === 'asc' ? '▲' : '▼' }}</span></button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="file in files"
              :key="file.uuid"
              :class="['k-media-hub-file-row', { 'is-selected': selected.includes(file.uuid), 'is-open': openUuid === file.uuid }]"
              @click="$emit('open', file)"
            >
              <td v-if="selectable" class="is-check" @click.stop>
                <input
                  type="checkbox"
                  class="k-media-hub-checkbox"
                  :checked="selected.includes(file.uuid)"
                  :aria-label="mt('select.file', { name: title(file) })"
                  @change="$emit('select', file)"
                />
              </td>
              <td class="is-thumb">
                <span class="k-media-hub-file-preview">
                  <img v-if="file.thumb" :src="file.thumb" alt="" loading="lazy" />
                  <k-media-hub-video v-else-if="file.type === 'video'" :key="file.url" :src="file.url">
                    <span class="k-media-hub-file-icon" v-html="iconFor(file.type)"></span>
                  </k-media-hub-video>
                  <k-media-hub-document v-else :key="'doc:' + file.url" :file="file">
                    <span class="k-media-hub-file-icon" v-html="iconFor(file.type)"></span>
                  </k-media-hub-document>
                </span>
              </td>
              <td class="is-name">
                <button type="button" :title="title(file)" @click.stop="$emit('open', file)">{{ title(file) }}</button>
                <small :title="file.filename">{{ file.filename }}</small>
              </td>
              <td class="is-type">{{ (file.extension || '').toUpperCase() }}</td>
              <td class="is-size">{{ file.niceSize }}</td>
              <td class="is-dimensions">{{ file.width && file.height ? file.width + ' × ' + file.height : '–' }}</td>
              <td class="is-alt">
                <span v-if="file.type !== 'image'">–</span>
                <span v-else-if="file.altMissing" class="k-media-hub-list-missing">{{ mt('list.alt.missing') }}</span>
                <span v-else class="k-media-hub-list-ok" :title="file.alt">✓ {{ mt('list.alt.ok') }}</span>
              </td>
              <td class="is-usage">
                <template v-if="file.usageCount > 0">{{ mtn('list.pages', file.usageCount) }}</template>
                <span v-else-if="file.usageCount === 0" class="k-media-hub-list-unused">{{ mt('unused') }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      `,
    },

    // ── Type filter tabs ───────────────────────────────────────────────────
    'k-media-hub-type-filter': {
      mixins: [mediaHubTexts],
      props: {
        active: { type: String,  default: '' },
        audio:  { type: Boolean, default: false }, // there are audio files
      },
      emits: ['change'],
      computed: {
        types() {
          return [
            { value: '',         label: 'type.all' },
            { value: 'image',    label: 'type.image' },
            { value: 'video',    label: 'type.video' },
            { value: 'document', label: 'type.document' },
            { value: 'audio',    label: 'type.audio' },
          ].filter(t => t.value !== 'audio' || this.audio || this.active === 'audio');
        },
      },
      template: `
        <div class="k-media-hub-type-filter">
          <button
            v-for="t in types"
            :key="t.value"
            :class="['k-media-hub-type-btn', { active: active === t.value }]"
            type="button"
            :aria-pressed="active === t.value ? 'true' : 'false'"
            @click="$emit('change', t.value)"
          >{{ mt(t.label) }}</button>
        </div>
      `,
    },

    // ── File detail side panel ─────────────────────────────────────────────
    // ── Focus point (shared by the Media Hub detail panel and the picker modal) ──
    // Writes Kirby's own `focus` field ("X% Y%"), so $file->crop() and the
    // native file view use the same point.
    'k-media-hub-focus': {
      mixins: [mediaHubTexts],
      props: {
        file:     { type: Object,  required: true },
        src:      { type: String,  required: true },
        readonly: { type: Boolean, default: false },
      },
      emits: ['saved'],

      data() {
        // Focus point as it was when this file was opened — what Reset restores
        return { saving: false, original: this.file.focus || '' };
      },

      watch: {
        // A different file shown in the same panel: that file's focus becomes
        // the new original. Keyed on the UUID, so a rename keeps it.
        fileKey() {
          this.original = this.file.focus || '';
        },
      },

      computed: {
        fileKey() {
          return this.file.uuid || this.file.id;
        },
        changed() {
          return (this.file.focus || '') !== this.original;
        },
        // Kirby can't crop SVGs, so a focus point would do nothing
        canFocus() {
          return this.file.extension !== 'svg';
        },
        point() {
          const m = /^([\d.]+)% ([\d.]+)%$/.exec((this.file.focus || '').trim());
          return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : null;
        },
      },

      methods: {
        onClick(e) {
          if (this.readonly || !this.canFocus || this.saving) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const clamp = v => Math.min(100, Math.max(0, Math.round(v * 10) / 10));
          const x = clamp((e.clientX - rect.left) / rect.width  * 100);
          const y = clamp((e.clientY - rect.top)  / rect.height * 100);
          this.save(x + '% ' + y + '%');
        },

        reset() {
          this.save(this.original, this.mt(this.original ? 'focus.restored' : 'focus.removed'));
        },

        async save(focus, message = null) {
          this.saving = true;
          try {
            await mediaHubUpdateFile(this.$panel.api, this.file.uuid, { focus });
            this.done(message || this.mt(focus ? 'focus.set' : 'focus.removed'));
            this.$emit('saved', { ...this.file, focus });
          } catch (e) {
            this.fail('error.focus', e);
          } finally {
            this.saving = false;
          }
        },
      },

      template: `
        <div class="k-media-hub-focus">
          <div
            :class="['k-media-hub-focus-frame', { 'is-vector': !canFocus, 'is-editable': canFocus && !readonly, 'is-saving': saving }]"
            @click="onClick"
          >
            <img :src="src" :alt="file.alt" draggable="false" />
            <span
              v-if="canFocus && point"
              class="k-media-hub-focus-marker"
              :style="{ left: point.x + '%', top: point.y + '%' }"
            ></span>
          </div>
          <div v-if="canFocus" class="k-media-hub-focus-bar">
            <span v-if="point">{{ mt('focus.value', { value: file.focus }) }}</span>
            <span v-else-if="!readonly">{{ mt('focus.hint') }}</span>
            <span v-else>{{ mt('focus.none') }}</span>
            <span v-if="!readonly && (changed || point)" class="k-media-hub-focus-actions">
              <button
                v-if="changed"
                type="button"
                class="k-media-hub-focus-reset"
                :disabled="saving"
                :title="original ? mt('focus.reset.to', { value: original }) : mt('focus.reset.none')"
                @click.stop="reset"
              >{{ mt('focus.reset') }}</button>
              <button
                v-if="point"
                type="button"
                class="k-media-hub-focus-remove"
                :disabled="saving"
                @click.stop="save('')"
              >{{ mt('remove') }}</button>
            </span>
          </div>
        </div>
      `,
    },

    // ── Metadata form (shared by the Media Hub detail panel and the picker modal) ──
    // Saves by itself: shortly after the last change, and at once when the form
    // is left (see mediaHubLeave). Needs a :key with the file's UUID and the
    // language, so every file and translation has a form of its own.
    'k-media-hub-meta-form': {
      mixins: [mediaHubTexts],
      props: {
        file:     { type: Object,  required: true },
        readonly: { type: Boolean, default: false },
      },
      emits: ['saved'],

      data() {
        return {
          form:       this.formFrom(this.file),
          baseline:   this.formFrom(this.file), // as stored on the server
          language:   this.$panel.language ? this.$panel.language.code : null,
          timer:      null,
          running:    null,  // promise of the request on its way
          held:       false, // no more saving: the file gets deleted
          saved:      false, // at least once
          error:      null,  // why the last attempt failed
          suggesting: false,
          suggestion: '',
          moreOpen:   !!this.file.photographer,
        };
      },

      watch: {
        // New data from outside must not replace what the editor is typing
        file(file) {
          const stored = this.formFrom(file);
          for (const key of Object.keys(stored)) {
            if (!(key in this.changes)) this.form[key] = stored[key];
            this.baseline[key] = stored[key];
          }
        },

        changes() {
          clearTimeout(this.timer);
          if (this.isDirty) this.timer = setTimeout(() => this.save(), 1000);
          else if (!this.running) this.error = null; // changed back by hand
        },
      },

      mounted() {
        window.addEventListener('beforeunload', this.onBeforeUnload);
      },

      // Left without asking first, e.g. through Kirby's menu
      beforeUnmount() {
        window.removeEventListener('beforeunload', this.onBeforeUnload);
        this.flush().then(ok => {
          if (!ok) this.fail('error.save', this.error);
        });
      },

      computed: {
        // Only what differs from the server, so nothing else is overwritten
        changes() {
          const changes = {};
          for (const key of Object.keys(this.form)) {
            if (this.form[key] !== this.baseline[key]) changes[key] = this.form[key];
          }
          return changes;
        },
        isDirty() {
          return !this.readonly && !this.held && Object.keys(this.changes).length > 0;
        },
        status() {
          if (this.running)           return 'saving';
          if (this.error !== null)    return 'error';
          if (this.isDirty)           return 'saving';
          return this.saved ? 'saved' : 'idle';
        },
        // file.alt may be a fallback from the default language, which must not be
        // edited or saved as if it were a translation — it is only the placeholder
        altPlaceholder() {
          return (this.file.altMissing && this.file.alt) || this.mt('meta.alt.placeholder');
        },
      },

      methods: {
        formFrom(file) {
          return {
            title:        file.title        || '',
            alt:          file.altMissing ? '' : (file.alt || ''),
            description:  file.description  || '',
            copyright:    file.copyright    || '',
            photographer: file.photographer || '',
            aigenerated:  file.aigenerated  || false,
          };
        },

        // Only shown: a suggestion goes live when the editor has accepted it
        async suggestAlt() {
          if (this.suggesting || this.readonly) return;
          this.suggesting = true;
          this.suggestion = '';
          try {
            const encodedId = encodeURIComponent(this.file.id).replace(/%2F/g, '+');
            const res = await this.$panel.api.post('media-hub/files/' + encodedId + '/suggest-alt', {});
            if (!res || !res.alt) throw new Error((res && res.message) || this.mt('suggest.failed'));
            this.suggestion = res.alt;
          } catch (e) {
            if (!this.held) this.$panel.notification.error(e.message || String(e));
          } finally {
            this.suggesting = false;
          }
        },

        acceptSuggestion() {
          this.form.alt   = this.suggestion;
          this.suggestion = '';
          this.save();
        },

        /** Sends the changes. Resolves to false if that failed. */
        save() {
          clearTimeout(this.timer);
          if (this.running)  return this.running;
          if (!this.isDirty) return Promise.resolve(true);

          const changes = this.changes;
          this.running = mediaHubUpdateFile(this.$panel.api, this.file.uuid, changes, this.language)
            .then(() => {
              Object.assign(this.baseline, changes);
              this.error = null;
              this.saved = true;
              const updated = { ...this.file, ...changes };
              if ('alt' in changes) updated.altMissing = this.file.type === 'image' && !changes.alt.trim();
              this.$emit('saved', updated);
              return true;
            })
            .catch(e => {
              this.error = (e && e.message) || '';
              return false;
            })
            .finally(() => {
              this.running = null;
            });
          return this.running;
        },

        /** Saves everything now. Resolves to true if nothing is left to save. */
        async flush() {
          if (this.readonly || this.held) return true;
          // More than once if something was typed while a request was running
          while (this.running || this.isDirty) {
            if (!(await this.save())) return false;
          }
          return true;
        },

        /** Back to what is stored */
        discard() {
          this.form  = { ...this.baseline };
          this.error = null;
        },

        /** Stops (or resumes) saving */
        hold(held) {
          clearTimeout(this.timer);
          this.held = held;
          if (!held && this.isDirty) this.save();
        },

        onBeforeUnload(e) {
          if (!this.running && !this.isDirty) return;
          e.preventDefault();
          e.returnValue = '';
        },
      },

      template: `
        <form class="k-media-hub-detail-form" @submit.prevent="flush">
          <fieldset :disabled="readonly" class="k-media-hub-meta-fieldset">
            <label class="k-media-hub-field">
              <span>{{ mt('meta.title') }}</span>
              <input v-model="form.title" type="text" class="k-media-hub-input" :placeholder="file.readableName || mt('meta.title.placeholder')" />
            </label>
            <div class="k-media-hub-field">
              <div class="k-media-hub-field-head">
                <span>{{ mt('meta.alt') }}</span>
                <button
                  v-if="file.canSuggestAlt && !readonly"
                  type="button"
                  class="k-media-hub-suggest"
                  :disabled="suggesting"
                  @click="suggestAlt"
                ><span aria-hidden="true">✨</span> {{ suggesting ? mt('suggest.loading') : mt('suggest') }}</button>
              </div>
              <textarea v-model="form.alt" rows="2" class="k-media-hub-input k-media-hub-alt-input" :aria-label="mt('meta.alt')" :placeholder="altPlaceholder" @keydown.enter.prevent></textarea>
              <div v-if="suggestion" class="k-media-hub-suggestion" role="status">
                <p>{{ suggestion }}</p>
                <div>
                  <button type="button" class="k-media-hub-btn k-media-hub-btn--primary" @click="acceptSuggestion">{{ mt('suggest.accept') }}</button>
                  <button type="button" class="k-media-hub-btn" @click="suggestion = ''">{{ mt('suggest.discard') }}</button>
                </div>
              </div>
            </div>
            <label class="k-media-hub-field">
              <span>{{ mt('meta.description') }}</span>
              <textarea v-model="form.description" class="k-media-hub-input k-media-hub-textarea" rows="3" :placeholder="mt('meta.description.placeholder')"></textarea>
            </label>
            <label class="k-media-hub-field">
              <span>{{ mt('meta.copyright') }}</span>
              <input v-model="form.copyright" type="text" class="k-media-hub-input" placeholder="© …" />
            </label>
            <label class="k-media-hub-field k-media-hub-field--checkbox">
              <span>{{ mt('files.ai') }}</span>
              <span class="k-media-hub-toggle">
                <input v-model="form.aigenerated" type="checkbox" class="k-media-hub-toggle-input" />
                <span class="k-media-hub-toggle-track"></span>
              </span>
            </label>
            <details class="k-media-hub-more-fields" :open="moreOpen" @toggle="moreOpen = $event.target.open">
              <summary>{{ mt('meta.more') }}</summary>
              <label class="k-media-hub-field">
                <span>{{ mt('meta.photographer') }}</span>
                <input v-model="form.photographer" type="text" class="k-media-hub-input" :placeholder="mt('meta.photographer.placeholder')" />
              </label>
            </details>
          </fieldset>
          <p v-if="readonly" class="k-media-hub-meta-readonly">{{ mt('meta.readonly') }}</p>
          <div v-else :class="['k-media-hub-save-status', 'is-' + status]" role="status">
            <template v-if="status === 'error'">
              <span>{{ mt('meta.unsaved') }}{{ error ? ': ' + error : '' }}</span>
              <button type="button" class="k-media-hub-btn" @click="flush">{{ mt('meta.retry') }}</button>
            </template>
            <span v-else-if="status === 'saving'">{{ mt('meta.saving') }}</span>
            <span v-else-if="status === 'saved'">✓ {{ mt('saved') }}</span>
            <span v-else>{{ mt('meta.autosave') }}</span>
          </div>
        </form>
      `,
    },

    // ── Native <dialog> modal ──────────────────────────────────────────────
    // Uses showModal() so it joins the browser top layer. Kirby 5 drawers are
    // also top-layer <dialog>s; a fixed/teleported overlay would sit behind them
    // and be inert. A dialog opened later stacks above and stays interactive.
    'k-media-hub-modal': {
      props: {
        open: { type: Boolean, default: false },
      },
      emits: ['close'],

      watch: {
        open(val) {
          this.sync(val);
        },
      },

      mounted() {
        this.sync(this.open);
      },

      beforeDestroy() {
        const d = this.$refs.dialog;
        if (d && d.open) d.close();
      },

      methods: {
        sync(val) {
          const d = this.$refs.dialog;
          if (!d) return;
          if (val && !d.open) d.showModal();
          if (!val && d.open) d.close();
        },

        // Esc: native 'cancel' fires on the topmost dialog only.
        // Prevent the default close so the parent always drives `open`.
        onCancel(e) {
          e.preventDefault();
          this.$emit('close');
        },

        // Clicks on the dialog element itself (not its content) = backdrop
        onClick(e) {
          if (e.target === this.$refs.dialog) this.$emit('close');
        },
      },

      template: `
        <dialog
          ref="dialog"
          class="k-media-hub-modal"
          @cancel="onCancel"
          @click="onClick"
          @keydown.esc.stop
          @mousedown.stop
          @dragover.prevent
          @drop.prevent
        >
          <div v-if="open" class="k-media-hub-modal-box">
            <slot />
          </div>
        </dialog>
      `,
    },

    'k-media-hub-file-detail': {
      mixins: [mediaHubTexts],
      props: {
        file:     { type: Object,  required: true },
        apiUrl:   { type: String,  required: true },
        isPro:    { type: Boolean, default: false },
        isAdmin:  { type: Boolean, default: false },
        folders:  { type: Array,   default: () => [] }, // { path, label }: where the file can go
        position: { type: Number,  default: 0 }, // in the list, 0: not in there
        total:    { type: Number,  default: 0 },
        hasNext:  { type: Boolean, default: false },
      },
      emits: ['close', 'step', 'updated', 'deleted', 'optimized', 'replaced', 'renamed', 'moved'],

      beforeUnmount() {
        this.gone = true;
      },

      data() {
        return {
          gone:       false,
          videoInfo:  null, // duration and size, read by the player
          deleting:   false,
          optimizing: false,
          replacing:  false,
          renaming:    false,
          renameOpen:  false,
          renameValue: '',
          moveOpen:    false,
          moveTarget:  '',
          moving:      false,
          usage:       null, // { count, usages, failed }, null while loading
        };
      },

      watch: {
        'file.url'() {
          this.videoInfo = null;
        },

        // Another file, not just new data of the same one
        'file.uuid'() {
          this.renameOpen  = false;
          this.renameValue = '';
          this.moveOpen    = false;
        },

        // Another file, or another language for the titles of the pages
        formKey: {
          immediate: true,
          handler() {
            this.loadUsage();
          },
        },
      },

      computed: {
        encodedId() {
          return encodeURIComponent(this.file.id).replace(/%2F/g, '+');
        },
        replaceAccept() {
          return mediaHubAcceptFor(this.file.type);
        },
        // Only the base name is editable — Kirby keeps the extension on rename
        baseName() {
          const name = this.file.filename || '';
          const dot  = name.lastIndexOf('.');
          return dot > 0 ? name.slice(0, dot) : name;
        },
        extension() {
          const name = this.file.filename || '';
          const dot  = name.lastIndexOf('.');
          return dot > 0 ? name.slice(dot) : '';
        },
        readonly() {
          return this.file.canUpdate === false;
        },
        dimensions() {
          const { width, height } = this.videoInfo || this.file;
          return width && height ? width + ' × ' + height : '';
        },
        // "WEBP · 1920 × 1080 · 212 KB · hochgeladen 28.11.2026"
        info() {
          const uploaded = this.formatDate(this.file.uploaddate);
          const changed  = this.formatDate(this.file.modified);
          return [
            (this.file.extension || '').toUpperCase(),
            this.dimensions,
            this.videoInfo && this.videoInfo.duration,
            this.file.niceSize,
            uploaded ? this.mt('file.uploaded', { date: uploaded }) : changed && this.mt('file.changed', { date: changed }),
          ].filter(Boolean).join(' · ');
        },
        // Pages the user may not read are counted, but not named
        usageMore() {
          return this.usage ? this.usage.count - this.usage.usages.length : 0;
        },
        canOptimize() {
          return this.isPro && this.isAdmin && this.file.type === 'image' && !['svg', 'gif'].includes(this.file.extension);
        },
        canMove() {
          return this.isPro && this.isAdmin && this.file.canDelete !== false && this.moveTargets.length > 0;
        },
        // Every folder except the one the file is in
        moveTargets() {
          const current = (this.file.parent || '').split('/').slice(1).join('/');
          return this.folders.filter(f => f.path !== current);
        },
        formKey() {
          return this.file.uuid + ':' + (this.$panel.language ? this.$panel.language.code : '');
        },
        canRename() {
          return this.isPro && this.file.canRename !== false;
        },
      },

      methods: {
        /** Waits until everything is stored. Resolves to false if that failed. */
        async flush() {
          if (!(await this.$refs.form.flush())) return false;
          // A focus point on its way
          await (mediaHubUpdates[this.file.uuid] || Promise.resolve()).catch(() => {});
          return true;
        },

        discard() {
          this.$refs.form.discard();
        },

        hold(held) {
          if (this.$refs.form) this.$refs.form.hold(held);
        },

        // Changes of the file itself only start when its texts are stored
        async ready() {
          const uuid = this.file.uuid;
          if (await this.flush()) return !this.gone && this.file.uuid === uuid;
          this.fail('error.save', this.$refs.form && this.$refs.form.error);
          return false;
        },

        startRename() {
          if (!this.canRename) return;
          this.renameValue = this.baseName;
          this.renameOpen  = true;
          this.$nextTick(() => {
            const input = this.$refs.renameInput;
            if (input) { input.focus(); input.select(); }
          });
        },

        cancelRename() {
          this.renameOpen  = false;
          this.renameValue = '';
        },

        async saveRename() {
          const name = (this.renameValue || '').trim();
          if (!name || this.renaming) return;
          if (name === this.baseName) { this.cancelRename(); return; }

          this.renaming = true;
          try {
            if (!(await this.ready())) return;
            const res = await this.$panel.api.post(
              'media-hub/files/' + this.encodedId + '/rename',
              { name }
            );

            // A refused rename (duplicate name, empty slug) comes back as
            // status:error with a message rather than an HTTP error
            if (res && res.status === 'error') {
              this.$panel.notification.error(res.message || this.mt('error.rename'));
              return;
            }

            this.done(this.mt('file.renamed', { name: res.filename }));
            this.renameOpen = false;
            this.$emit('renamed', res);
          } catch (e) {
            this.fail('error.rename', e);
          } finally {
            this.renaming = false;
          }
        },

        pickReplacement() {
          if (!this.replacing) this.$refs.replaceInput.click();
        },

        async onReplacementChosen(e) {
          const upload = (e.target.files || [])[0];
          e.target.value = '';
          if (!upload) return;

          this.replacing = true;
          try {
            if (!(await this.ready())) return;
            const apiBase = this.apiUrl.replace(/\/media-hub\/?$/, '/');
            const updated = await mediaHubReplaceFile(apiBase, this.file.id, upload);
            this.done(this.mt('file.replaced'));
            this.$emit('replaced', updated);
          } catch (err) {
            this.fail('error.replace', err);
          } finally {
            this.replacing = false;
          }
        },

        async deleteFile() {
          if (this.deleting) return;
          const file = this.file;
          const id   = this.encodedId;
          this.deleting = true;
          try {
            // Always ask the server: the file may have been used somewhere
            // since the panel was opened
            let usage;
            try {
              usage = await this.$panel.api.get('media-hub/usage/' + encodeURIComponent(file.uuid));
              if (!usage || typeof usage.count !== 'number') throw new Error('Unexpected response');
            } catch (e) {
              this.$panel.notification.error(this.mt('delete.checkfailed'));
              return;
            }
            // Panel closed or another file opened in the meantime
            if (this.gone || this.file.id !== file.id) return;

            const parts = [this.mt('delete.file', { name: file.filename })];
            if (usage.count) {
              const titles = (usage.usages || []).map(u => u.title || u.pageId);
              // No titles: only used on pages this user may not read
              parts.push(this.mt('delete.used.' + (titles.length ? 'one' : 'hidden'), {
                count: usage.count,
                names: mediaHubNameList(this.mt, titles, usage.count),
              }));
            }
            parts.push(this.mt('delete.final'));
            if (!confirm(parts.join('\n\n'))) return;

            // Nothing may be saved to the file any more
            this.hold(true);
            await (mediaHubUpdates[file.uuid] || Promise.resolve()).catch(() => {});
            try {
              await this.$panel.api.delete('media-hub/files/' + id + '/delete');
            } catch (e) {
              if (this.file.uuid === file.uuid) this.hold(false);
              throw e;
            }
            this.done(this.mtn('deleted', 1));
            this.$emit('deleted', file.id);
          } catch (e) {
            this.fail('error.delete', e);
          } finally {
            this.deleting = false;
          }
        },

        async optimizeFile() {
          this.optimizing = true;
          try {
            if (!(await this.ready())) return;
            const file = this.file;
            const res  = await this.$panel.api.post('media-hub/files/' + this.encodedId + '/optimize', {});
            const data = (res && res.data) ? res.data : (res || {});
            const c    = data.compressed;
            let msg;

            if (!c) {
              msg = this.mt('optimize.unavailable');
            } else if (c.saved > 0) {
              const mb = bytes => (bytes / 1024 / 1024).toLocaleString(this.mt('locale'), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
              msg = this.mt('optimize.saved', { percent: c.percent, before: mb(c.originalSize), after: mb(c.newSize) });
              if (data.converted) msg += ' · ' + this.mt('optimize.webp');
            } else {
              msg = this.mt('optimize.optimal');
            }

            this.done(msg);
            this.$emit('optimized', {
              uuid:      file.uuid,
              converted: data.converted || false,
            });
          } catch (e) {
            this.fail('error.optimize', e);
          } finally {
            this.optimizing = false;
          }
        },

        async loadUsage() {
          const key = this.formKey;
          let usage;
          this.usage = null;
          try {
            const res = await this.$panel.api.get('media-hub/usage/' + encodeURIComponent(this.file.uuid));
            usage = { count: res.count, usages: res.usages || [] };
          } catch (e) {
            usage = { count: 0, usages: [], failed: true };
          }
          // Not if another file was opened meanwhile
          if (key === this.formKey) this.usage = usage;
        },

        async copyUrl() {
          try {
            await mediaHubCopy(this.file.url);
            this.done(this.mt('file.copied'));
          } catch (e) {
            this.fail('error.copy', this.file.url);
          }
        },

        download() {
          mediaHubDownload([this.file]);
        },

        toggleMove() {
          this.moveOpen   = !this.moveOpen;
          this.moveTarget = this.moveTargets[0].path;
          this.$nextTick(() => {
            if (this.$refs.moveForm) this.$refs.moveForm.scrollIntoView({ block: 'nearest' });
          });
        },

        async moveFile() {
          if (this.moving) return;
          this.moving = true;
          try {
            if (!(await this.ready())) return;
            const uuid = this.file.uuid;
            const res  = await this.$panel.api.post('media-hub/bulk/move', {
              ids:          [this.encodedId],
              targetFolder: this.moveTarget,
            });
            if (!res || !res.moved) {
              throw new Error((res && (res.message || (res.errors || [])[0])) || '');
            }
            this.done(this.mtn('moved', 1));
            this.moveOpen = false;
            this.$emit('moved', uuid);
          } catch (e) {
            this.fail('error.move', e);
          } finally {
            this.moving = false;
          }
        },
      },

      template: `
        <div class="k-media-hub-detail">
          <div class="k-media-hub-detail-header">
            <button type="button" class="k-media-hub-detail-prev" :disabled="position < 2" :title="mt('file.previous')" @click="$emit('step', -1)">‹ {{ mt('previous') }}</button>
            <button type="button" class="k-media-hub-detail-next" :disabled="!hasNext" :title="mt('file.next')" @click="$emit('step', 1)">{{ mt('next') }} ›</button>
            <span class="k-media-hub-detail-position">{{ position ? position + ' / ' + total : '' }}</span>
            <button type="button" class="k-media-hub-detail-close" :title="mt('close')" :aria-label="mt('close')" @click="$emit('close')">×</button>
          </div>

          <div class="k-media-hub-detail-preview">
            <k-media-hub-focus
              v-if="file.type === 'image' && file.url"
              :key="file.uuid"
              :file="file"
              :src="file.url"
              :readonly="readonly"
              @saved="$emit('updated', $event)"
            />
            <k-media-hub-video v-else-if="file.type === 'video'" :key="file.url" :src="file.url" controls @info="videoInfo = $event">
              <span class="k-media-hub-detail-icon">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              </span>
            </k-media-hub-video>
            <k-media-hub-document v-else :key="'doc:' + file.url" :file="file" full>
              <span class="k-media-hub-detail-icon">
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              </span>
            </k-media-hub-document>
          </div>

          <div class="k-media-hub-detail-name">
            <span v-if="!renameOpen" class="k-media-hub-detail-filename" :title="file.filename">{{ file.filename }}</span>
            <button
              v-if="canRename && !renameOpen"
              type="button"
              class="k-media-hub-rename-toggle"
              :title="mt('file.rename.title')"
              @click="startRename"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
            </button>
            <span v-if="renameOpen" class="k-media-hub-detail-filename">{{ mt('file.rename') }}</span>
          </div>

          <!-- Rename keeps the UUID, so every page using the file still resolves it -->
          <form v-if="renameOpen" class="k-media-hub-rename" @submit.prevent="saveRename">
            <div class="k-media-hub-rename-row">
              <input
                ref="renameInput"
                v-model="renameValue"
                type="text"
                class="k-media-hub-input"
                :disabled="renaming"
                :placeholder="mt('file.rename.name')"
                @keydown.esc.prevent="cancelRename"
              />
              <span class="k-media-hub-rename-ext">{{ extension }}</span>
            </div>
            <div class="k-media-hub-rename-actions">
              <button type="button" class="k-media-hub-btn" :disabled="renaming" @click="cancelRename">{{ mt('cancel') }}</button>
              <button type="submit" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="renaming || !renameValue.trim()">
                {{ renaming ? mt('renaming') : mt('save') }}
              </button>
            </div>
          </form>

          <k-media-hub-meta-form
            ref="form"
            :key="formKey"
            :file="file"
            :readonly="readonly"
            @saved="$emit('updated', $event)"
          />

          <div class="k-media-hub-detail-meta">
            <div>{{ info }}</div>
            <div class="k-media-hub-usage">
              <template v-if="!usage">{{ mt('checking') }}</template>
              <template v-else-if="usage.failed">{{ mt('usage.failed') }}</template>
              <template v-else-if="!usage.count">{{ mt('usage.none') }}</template>
              <template v-else-if="!usage.usages.length">{{ mt('usage.hidden') }}</template>
              <template v-else>
                {{ mt('usage.on') }}
                <span v-for="(u, i) in usage.usages" :key="u.pageId">{{ i ? ', ' : '' }}<a :href="u.url" target="_blank" :title="u.field">{{ u.title || u.pageId }}</a></span>
                <span v-if="usageMore > 0">{{ ' ' + mt('delete.more', { count: usageMore }) }}</span>
              </template>
            </div>
          </div>

          <div class="k-media-hub-detail-actions">
            <!-- Replace: new content, same file, so the pages using it keep working -->
            <button v-if="file.canReplace !== false" type="button" class="k-media-hub-btn" :disabled="replacing" :title="mt('file.replace.title')" @click="pickReplacement">{{ replacing ? mt('file.replacing') : mt('file.replace') }}</button>
            <input ref="replaceInput" type="file" :accept="replaceAccept || null" style="display:none" @change="onReplacementChosen" />
            <button type="button" class="k-media-hub-btn" :title="file.url" @click="copyUrl">{{ mt('file.copy') }}</button>
            <button type="button" class="k-media-hub-btn" @click="download">{{ mt('download') }}</button>
            <button v-if="canMove" type="button" :class="['k-media-hub-btn', { 'k-media-hub-btn--active': moveOpen }]" @click="toggleMove">{{ mt('move') }}</button>
            <button v-if="canOptimize" type="button" class="k-media-hub-btn" :disabled="optimizing" @click="optimizeFile">{{ optimizing ? mt('optimize.running') : mt('optimize') }}</button>
            <button v-if="file.canDelete !== false" type="button" class="k-media-hub-btn k-media-hub-btn--danger-outline" :disabled="deleting" @click="deleteFile">{{ deleting ? mt('deleting') : mt('delete') }}</button>
          </div>
          <form v-if="moveOpen" ref="moveForm" class="k-media-hub-detail-move" @submit.prevent="moveFile">
            <select v-model="moveTarget" class="k-media-hub-input k-media-hub-select" :aria-label="mt('folder.move.to')">
              <option v-for="f in moveTargets" :key="f.path" :value="f.path">{{ f.label }}</option>
            </select>
            <button type="submit" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="moving">{{ mt('move') }}</button>
          </form>

          <!-- Upgrade CTA — shown for Free users at bottom of panel -->
          <div v-if="!isPro" class="k-media-hub-detail-upgrade">
            <div class="k-media-hub-detail-upgrade-inner">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              <div class="k-media-hub-detail-upgrade-text">
                <strong>{{ mt('pro.unlock') }}</strong>
                <span>{{ mt('pro.unlock.list') }}</span>
              </div>
              <a href="mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence" class="k-media-hub-btn k-media-hub-btn--primary k-media-hub-btn--sm">
                €40 →
              </a>
            </div>
          </div>
        </div>
      `,
    },

    // ── Duplicate detection view ───────────────────────────────────────────
    'k-media-hub-duplicates': {
      mixins: [mediaHubTexts],
      props: {
        apiUrl: { type: String, required: true },
      },
      emits: ['changed'],

      data() {
        return {
          loading:  true,
          tooLarge: false,
          exact:    [],
          similar:  [],
          stats:    {},
          working:  false,
          keep:     {}, // group hash => id of the file that stays
        };
      },

      async created() {
        await this.scan();
      },

      methods: {
        title(file) {
          return mediaHubTitle(file);
        },

        async scan() {
          this.loading  = true;
          this.tooLarge = false;
          try {
            const res    = await this.$panel.api.get('media-hub/duplicates');
            this.exact   = res.exact   || [];
            this.similar = res.similar || [];
            this.stats   = res.stats   || {};
            this.suggest();
          } catch (e) {
            if (e.status === 422 && e.tooLarge) {
              this.tooLarge = true;
            } else {
              this.fail('error.duplicates', e);
            }
          } finally {
            this.loading = false;
          }
        },

        // The file a group is merged into: the most used, then one with alt
        // text, then the oldest. Groups the editor already chose for stay.
        suggest() {
          const keep = {};
          for (const group of this.exact) {
            const ids = group.files.map(f => f.id);
            if (ids.includes(this.keep[group.hash])) {
              keep[group.hash] = this.keep[group.hash];
              continue;
            }
            const best = [...group.files].sort((a, b) =>
              (b.usageCount || 0) - (a.usageCount || 0)
              || (b.alt ? 1 : 0) - (a.alt ? 1 : 0)
              || (a.uploaddate || a.modified || '').localeCompare(b.uploaddate || b.modified || '')
            )[0];
            keep[group.hash] = best.id;
          }
          this.keep = keep;
        },

        // Uses of the copies switch to the kept file, then the copies are deleted
        async merge(group) {
          const keep   = group.files.find(f => f.id === this.keep[group.hash]);
          const copies = group.files.filter(f => f !== keep);
          if (!keep || !copies.length) return;
          const name = this.title(keep);
          if (!confirm(this.mt('duplicates.merge.confirm.' + (copies.length === 1 ? 'one' : 'other'), { name, count: copies.length }))) return;

          const encode = id => encodeURIComponent(id).replace(/%2F/g, '+');
          this.working = true;
          try {
            const res = await this.$panel.api.post('media-hub/duplicates/merge', {
              keep:   encode(keep.id),
              remove: copies.map(f => encode(f.id)),
            });
            if (res && res.errors && res.errors.length) {
              this.fail('error.delete', res.errors.join(', '));
            } else {
              this.done(this.mt('duplicates.merged', { name }));
            }
            this.$emit('changed');
          } catch (e) {
            this.fail('error.merge', e);
          } finally {
            this.working = false;
          }
          await this.scan();
        },

        async deleteSingle(file) {
          this.working = true;
          try {
            if (!await mediaHubConfirmDelete(
              this,
              { ids: [file.id] },
              this.mt('delete.file', { name: file.filename })
            )) return;
            const enc = encodeURIComponent(file.id).replace(/%2F/g, '+');
            await this.$panel.api.delete('media-hub/files/' + enc + '/delete');
            this.done(this.mt('file.deleted', { name: file.filename }));
            this.$emit('changed');
            await this.scan();
          } catch (e) {
            this.fail('error.delete', file.filename);
          } finally {
            this.working = false;
          }
        },

        // Merging deletes the copies
        canClean(groupFiles) {
          return groupFiles.every(f => f.canDelete !== false);
        },

      },

      template: `
        <div class="k-media-hub-dupes">

          <!-- Header -->
          <div class="k-media-hub-dupes-header">
            <div class="k-media-hub-dupes-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              {{ mt('duplicates.title') }}
            </div>
            <button type="button" class="k-media-hub-btn" @click="scan" :disabled="loading || working">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
              {{ mt('duplicates.rescan') }}
            </button>
          </div>

          <!-- Loading -->
          <div v-if="loading" class="k-media-hub-dupes-scanning">
            <div class="k-media-hub-spinner"></div>
            <span>{{ mt('duplicates.scanning') }}</span>
          </div>

          <!-- Library too large -->
          <div v-else-if="tooLarge" class="k-media-hub-dupes-clean">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            <p>{{ mt('duplicates.toolarge') }}</p>
          </div>

          <!-- All clean -->
          <div v-else-if="!exact.length && !similar.length" class="k-media-hub-dupes-clean">
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
            <p>{{ mt('duplicates.empty') }}</p>
          </div>

          <template v-else>

            <!-- Summary banner -->
            <div class="k-media-hub-dupes-summary">
              <span v-if="stats.exactGroups">{{ mt('duplicates.summary.exact', { groups: stats.exactGroups, copies: stats.exactWasted }) }}</span>
              <span v-if="stats.exactGroups && stats.similarGroups"> &bull; </span>
              <span v-if="stats.similarGroups">{{ mt('duplicates.summary.similar', { groups: stats.similarGroups }) }}</span>
            </div>

            <!-- Identical files: pick the one that stays, merge the others into it -->
            <div v-if="exact.length" class="k-media-hub-dupes-section">
              <div class="k-media-hub-dupes-section-title">
                {{ mt('duplicates.exact') }}
                <span class="k-media-hub-dupes-section-hint">— {{ mt('duplicates.hint') }}</span>
              </div>
              <div v-for="group in exact" :key="group.hash" class="k-media-hub-dupes-group">
                <div class="k-media-hub-dupes-group-actions">
                  <strong class="k-media-hub-dupes-group-title">{{ mt('duplicates.count', { count: group.files.length }) }}</strong>
                  <span v-if="canClean(group.files)" class="k-media-hub-dupes-group-hint">{{ mt('duplicates.merge.hint') }}</span>
                  <button v-if="canClean(group.files)" type="button" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="working" @click="merge(group)">{{ mt('duplicates.merge') }}</button>
                </div>
                <div class="k-media-hub-dupes-cards">
                  <label v-for="file in group.files" :key="file.id" :class="['k-media-hub-dupes-card', { 'is-kept': keep[group.hash] === file.id }]">
                    <input v-if="canClean(group.files)" v-model="keep[group.hash]" type="radio" class="k-media-hub-dupes-radio" :name="'keep-' + group.hash" :value="file.id" :disabled="working" />
                    <div class="k-media-hub-dupes-card-thumb">
                      <img v-if="file.thumb" :src="file.thumb" alt="" loading="lazy" />
                      <k-media-hub-video v-else-if="file.type === 'video'" :key="file.url" :src="file.url">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-video>
                      <k-media-hub-document v-else :key="'doc:' + file.url" :file="file">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-document>
                    </div>
                    <div class="k-media-hub-dupes-card-info">
                      <span class="k-media-hub-dupes-card-name" :title="title(file)">
                        {{ title(file) }}
                        <span v-if="keep[group.hash] === file.id && canClean(group.files)" class="k-media-hub-dupes-kept">{{ mt('duplicates.keep.label') }}</span>
                      </span>
                      <span class="k-media-hub-dupes-card-file" :title="file.id">{{ file.filename }} &middot; {{ file.niceSize }}</span>
                      <span class="k-media-hub-dupes-usage k-media-hub-usage">
                        <template v-if="!file.usageCount">{{ mt('usage.none') }}</template>
                        <template v-else-if="!file.usages || !file.usages.length">{{ mt('usage.hidden') }}</template>
                        <template v-else>
                          {{ mt('usage.on') }}
                          <span v-for="(u, i) in file.usages" :key="u.pageId">{{ i ? ', ' : '' }}<a :href="u.url" target="_blank" :title="u.field" @click.stop>{{ u.title || u.pageId }}</a></span>
                        </template>
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            <!-- Similar names: different content, so only deleting -->
            <div v-if="similar.length" class="k-media-hub-dupes-section">
              <div class="k-media-hub-dupes-section-title">
                {{ mt('duplicates.similar') }}
                <span class="k-media-hub-dupes-section-hint">— {{ mt('duplicates.similar.hint') }}</span>
              </div>
              <div v-for="group in similar" :key="group.baseName" class="k-media-hub-dupes-group">
                <div class="k-media-hub-dupes-group-actions">
                  <strong class="k-media-hub-dupes-group-title">{{ group.baseName }}</strong>
                  <span class="k-media-hub-dupes-group-hint">{{ mt('duplicates.files', { count: group.files.length }) }}</span>
                </div>
                <div class="k-media-hub-dupes-cards">
                  <div v-for="file in group.files" :key="file.id" class="k-media-hub-dupes-card">
                    <div class="k-media-hub-dupes-card-thumb">
                      <img v-if="file.thumb" :src="file.thumb" alt="" loading="lazy" />
                      <k-media-hub-video v-else-if="file.type === 'video'" :key="file.url" :src="file.url">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-video>
                      <k-media-hub-document v-else :key="'doc:' + file.url" :file="file">
                        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-document>
                    </div>
                    <div class="k-media-hub-dupes-card-info">
                      <span class="k-media-hub-dupes-card-name" :title="title(file)">{{ title(file) }}</span>
                      <span class="k-media-hub-dupes-card-file" :title="file.id">{{ file.filename }} &middot; {{ file.niceSize }} &middot; {{ formatDate(file.uploaddate || file.modified) }}</span>
                      <span class="k-media-hub-dupes-usage k-media-hub-usage">
                        <template v-if="!file.usageCount">{{ mt('usage.none') }}</template>
                        <template v-else-if="!file.usages || !file.usages.length">{{ mt('usage.hidden') }}</template>
                        <template v-else>
                          {{ mt('usage.on') }}
                          <span v-for="(u, i) in file.usages" :key="u.pageId">{{ i ? ', ' : '' }}<a :href="u.url" target="_blank" :title="u.field" @click.stop>{{ u.title || u.pageId }}</a></span>
                        </template>
                      </span>
                    </div>
                    <div class="k-media-hub-dupes-card-btns">
                      <button v-if="file.canDelete !== false" type="button" class="k-media-hub-btn k-media-hub-btn--danger-outline" :disabled="working" @click="deleteSingle(file)">{{ mt('delete') }}</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

          </template>

        </div>
      `,
    },

    // ── Media Hub Picker field component ───────────────────────────────────
    // Opens the library in a native <dialog> modal (k-media-hub-modal) so it
    // stacks above Kirby's own drawers/dialogs. Clicking a file shows an
    // "Attachment details" pane where metadata can be edited in place.
    'k-mediahubpicker-field': {
      mixins: [mediaHubTexts],
      props: {
        label:    { type: String,  default: 'Media Hub' },
        help:     { type: String,  default: null },
        disabled: { type: Boolean, default: false },
        value:    { type: Array,   default: () => [] },
        multiple: { type: Boolean, default: true },
        accept:   { type: String,  default: '' },
      },
      emits: ['input'],

      data() {
        return {
          selected:              Array.isArray(this.value) ? [...this.value] : [],
          fieldLabels:           null,
          labelsReady:           false, // loaded, or failed: then the account's language is used
          showPicker:            false,
          mode:                  'pick', // pick | edit
          pickerItems:           [],
          pickerFolders:         [],
          pickerFolder:          '',
          expandedPickerFolders: [],
          pickerLoading:         false,
          pickerSearch:          '',
          pickerTotal:           0,
          pickerOffset:          0, // files fetched from the list so far
          pickerLoadingMore:     false,
          pickerRequest:         0,
          pickerTimer:           null,
          pending:               [],
          activeUuid:            null,
          activeFile:            null,
          activeLoading:         false,
          leaving:               null, // see mediaHubLeave()
          pickerRoot:            'media-hub',
          uploading:             false,
          uploadCurrent:         0,
          uploadTotal:           0,
          dragDepth:             0,
          replacing:             false,
        };
      },

      watch: {
        // Changed from outside: discarded, reloaded or another language
        value(value) {
          this.selected = Array.isArray(value) ? [...value] : [];
        },
        languageCode: {
          immediate: true,
          handler(code) {
            this.loadLabels(code);
          },
        },
      },

      computed: {
        // Selected in the Panel's language dropdown
        languageCode() {
          return (this.$panel.language && this.$panel.language.code) || '';
        },
        // Upload target: the folder selected in the sidebar, else the root
        uploadPageApiPath() {
          const parts = [this.pickerRoot, ...this.pickerFolder.split('/').filter(Boolean)];
          return 'pages/' + parts.join('+') + '/files';
        },
        uploadTargetTitle() {
          if (!this.pickerFolder) return 'Media Hub';
          for (const f of this.pickerFolders) {
            if (f.path === this.pickerFolder) return f.title;
            const c = (f.children || []).find(c => c.path === this.pickerFolder);
            if (c) return c.title;
          }
          return this.pickerFolder;
        },
        acceptMime() {
          return mediaHubAcceptFor(this.accept);
        },
        replaceAccept() {
          return mediaHubAcceptFor(this.activeFile && this.activeFile.type);
        },
        isDragOver() {
          return this.dragDepth > 0;
        },
      },

      methods: {
        currentLabels() {
          return this.fieldLabels;
        },

        // The old texts stay until the new ones are there
        async loadLabels(code) {
          let labels = mediaHubFieldLabels[code] || null;
          if (!labels) {
            try {
              labels = await mediaHubLoadFieldLabels(this.$panel.api, code);
            } catch (e) {
              // not worth a message: the field works in the account's language
            }
            if (code !== this.languageCode) return; // switched again meanwhile
          }
          this.fieldLabels = labels;
          this.labelsReady = true;
        },

        openPicker() {
          this.mode       = 'pick';
          this.pending    = [...this.selected];
          this.activeUuid = null;
          this.activeFile = null;
          this.showPicker = true;
          return this.loadPicker();
        },

        // Jump straight to one selected file's details (no grid)
        openEditor(item) {
          this.mode       = 'edit';
          this.showPicker = true;
          this.loadDetails(item.uuid);
        },

        // Cancels the selection; texts changed in the details are stored
        async closePicker() {
          if (!(await this.leaveDetails())) return;
          clearTimeout(this.pickerTimer);
          this.pickerRequest++; // ignore answers still on their way
          this.pickerLoading         = false;
          this.pickerLoadingMore     = false;
          this.showPicker            = false;
          this.pickerSearch          = '';
          this.pickerFolder          = '';
          this.pickerItems           = [];
          this.pickerFolders         = [];
          this.expandedPickerFolders = [];
          this.activeUuid            = null;
          this.activeFile            = null;
          this.dragDepth             = 0;
        },

        // ── Upload / drag-and-drop ───────────────────────────────────────
        // "Upload" next to the field: the picker opens with the new file
        // selected, so the editor can add the alt text and confirm
        async onFieldFileInput(e) {
          const files = this.allowedFiles(Array.from(e.target.files || []));
          e.target.value = '';
          if (!files.length || this.uploading) return;

          await this.openPicker(); // also tells where to upload to
          if (this.showPicker) await this.uploadFiles(files);
        },

        triggerPickerUpload() {
          if (!this.uploading) this.$refs.pickerFileInput.click();
        },

        onPickerFileInput(e) {
          this.uploadFiles(Array.from(e.target.files || []));
          e.target.value = '';
        },

        onPickerDragEnter(e) {
          if (this.disabled || this.uploading || !mediaHubHasFiles(e)) return;
          this.dragDepth++;
        },

        onPickerDragLeave(e) {
          if (!mediaHubHasFiles(e)) return;
          this.dragDepth = Math.max(0, this.dragDepth - 1);
        },

        onPickerDrop(e) {
          this.dragDepth = 0;
          if (this.disabled || this.uploading) return;
          this.uploadFiles(Array.from(e.dataTransfer?.files || []));
        },

        // The files this field can take; says which ones it can't
        allowedFiles(files) {
          // Respect the field's accept option (image/video/audio) before uploading
          if (this.acceptMime) {
            const prefix   = this.accept + '/';
            const rejected = files.filter(f => !(f.type || '').startsWith(prefix));
            files = files.filter(f => (f.type || '').startsWith(prefix));
            if (rejected.length) {
              this.$panel.notification.error(this.mt('picker.only', { type: this.mt('type.' + this.accept), names: rejected.map(f => f.name).join(', ') }));
            }
          }
          if (!this.multiple && files.length > 1) {
            this.$panel.notification.info(this.mt('picker.single', { name: files[0].name }));
            files = files.slice(0, 1);
          }
          return files;
        },

        async uploadFiles(files) {
          files = this.allowedFiles(files);
          if (!files.length) return;

          // Closing the picker resets the folder, a running upload keeps its target
          const target  = this.uploadPageApiPath;
          const apiBase = this.$panel?.urls?.api || window.panel?.urls?.api || '/api';
          this.uploading     = true;
          this.uploadTotal   = files.length;
          this.uploadCurrent = 0;

          const added = [];
          for (const file of files) {
            this.uploadCurrent++;
            try {
              const created = await mediaHubUploadFile(apiBase, target, file);
              if (!created || !created.id) continue;
              // Same shape as the picker route's items
              const f = await this.$panel.api.get('media-hub/files/' + this.encodeRef(created.id));
              added.push({
                id:       f.id,
                uuid:     'file://' + f.uuid,
                filename: f.filename,
                url:      f.url,
                thumb:    f.thumb,
                type:     f.type,
                title:    mediaHubTitle(f),
                alt:      f.alt,
                focus:    f.focus || '',
              });
            } catch (e) {
              this.fail('error.upload', file.name + (e.message ? ' — ' + e.message : ''));
            }
          }

          this.uploading     = false;
          this.uploadCurrent = 0;
          this.uploadTotal   = 0;

          if (!added.length) return;
          this.done(this.mtn('uploaded', added.length));

          // Closed meanwhile: the files are in the Media Hub, the field stays as it is
          if (!this.showPicker || this.mode !== 'pick') return;

          // Preselect the new files so the editor can add alt text and confirm
          if (this.multiple) {
            for (const item of added) {
              if (!this.isSelected(item)) this.pending.push(item);
            }
          } else {
            this.pending = [added[added.length - 1]];
          }

          this.loadDetails(added[added.length - 1].uuid);

          // Show them first: in a large library they could be far down the list
          const request = this.pickerRequest + 1;
          await this.loadPicker();
          if (request !== this.pickerRequest) return;
          const isNew = new Set(added.map(f => f.uuid));
          this.pickerItems = [...added, ...this.pickerItems.filter(f => !isNew.has(f.uuid))];
        },

        pickerParams(offset) {
          const params = new URLSearchParams({ offset, limit: MEDIA_HUB_PICKER_PAGE_SIZE, q: this.pickerSearch });
          if (this.accept)       params.set('type',   this.accept);
          if (this.pickerFolder) params.set('folder', this.pickerFolder);
          return params.toString();
        },

        async loadPicker() {
          const request = ++this.pickerRequest; // only the latest answer counts
          this.pickerLoading     = true;
          this.pickerLoadingMore = false;
          try {
            const res = await this.$panel.api.get('media-hub/picker?' + this.pickerParams(0));
            if (request !== this.pickerRequest) return;
            this.pickerRoot    = res.root       || this.pickerRoot;
            this.pickerItems   = res.data       || [];
            this.pickerOffset  = this.pickerItems.length;
            this.pickerFolders = res.folderTree || [];
            this.pickerTotal   = res.pagination ? res.pagination.total : this.pickerItems.length;
          } catch (e) {
            if (request === this.pickerRequest) this.fail('error.files', e);
          } finally {
            if (request === this.pickerRequest) this.pickerLoading = false;
          }
        },

        async loadMorePicker() {
          if (this.pickerLoading || this.pickerLoadingMore) return;
          const request = ++this.pickerRequest;
          this.pickerLoadingMore = true;
          try {
            const res = await this.$panel.api.get('media-hub/picker?' + this.pickerParams(this.pickerOffset));
            if (request !== this.pickerRequest) return;
            const known = new Set(this.pickerItems.map(f => f.uuid));
            const files = res.data || [];
            this.pickerItems.push(...files.filter(f => !known.has(f.uuid)));
            this.pickerOffset += files.length;
            // End of the list: the library changed meanwhile, and what is loaded is all there is
            this.pickerTotal = files.length ? res.pagination.total : this.pickerItems.length;
          } catch (e) {
            if (request === this.pickerRequest) this.fail('error.files', e);
          } finally {
            if (request === this.pickerRequest) this.pickerLoadingMore = false;
          }
        },

        // file://uuid → URL segment; slashes become '+' like the other file routes
        encodeRef(uuid) {
          return encodeURIComponent(uuid).replace(/%2F/g, '+');
        },

        leaveDetails() {
          return mediaHubLeave(this, this.$refs.metaForm);
        },

        async loadDetails(uuid) {
          if (!(await this.leaveDetails())) return;
          this.activeUuid    = uuid;
          this.activeFile    = null;
          this.activeLoading = true;
          try {
            const res = await this.$panel.api.get('media-hub/files/' + this.encodeRef(uuid));
            // Ignore stale responses if another file was clicked meanwhile
            if (this.activeUuid === uuid) this.activeFile = res;
          } catch (e) {
            if (this.activeUuid === uuid) {
              this.fail('error.details');
              this.activeUuid = null;
            }
          } finally {
            if (this.activeUuid === uuid || this.activeUuid === null) this.activeLoading = false;
          }
        },

        setPickerFolder(path) {
          this.pickerFolder = path;
          this.loadPicker();
        },

        togglePickerExpand(path) {
          const i = this.expandedPickerFolders.indexOf(path);
          if (i > -1) this.expandedPickerFolders.splice(i, 1);
          else this.expandedPickerFolders.push(path);
        },

        onPickerSearch() {
          clearTimeout(this.pickerTimer);
          this.pickerTimer = setTimeout(() => this.loadPicker(), 400);
        },

        isSelected(item) {
          return this.pending.some(s => s.uuid === item.uuid);
        },

        toggleItem(item) {
          if (this.multiple) {
            const idx = this.pending.findIndex(s => s.uuid === item.uuid);
            if (idx > -1) this.pending.splice(idx, 1);
            else this.pending.push(item);
          } else {
            this.pending = [item];
          }
        },

        // WordPress-style: clicking a card selects it and shows its details
        onItemClick(item) {
          this.toggleItem(item);
          if (this.activeUuid !== item.uuid) this.loadDetails(item.uuid);
        },

        showDetails(item) {
          if (this.activeUuid !== item.uuid) this.loadDetails(item.uuid);
        },

        async confirmPicker() {
          if (!(await this.leaveDetails())) return;
          this.selected = [...this.pending];
          this.$emit('input', [...this.selected]);
          this.closePicker();
        },

        removeItem(idx) {
          this.selected.splice(idx, 1);
          this.$emit('input', [...this.selected]);
        },

        // ── Replace ──────────────────────────────────────────────────────
        pickReplacement() {
          if (!this.replacing) this.$refs.replaceInput.click();
        },

        async onReplacementChosen(e) {
          const upload = (e.target.files || [])[0];
          e.target.value = '';
          if (!upload || !this.activeFile) return;

          const uuid = this.activeUuid;
          this.replacing = true;
          try {
            if (!(await this.leaveDetails()) || !this.activeFile || this.activeUuid !== uuid) return;
            const apiBase = this.$panel?.urls?.api || window.panel?.urls?.api || '/api';
            const updated = await mediaHubReplaceFile(apiBase, this.activeFile.id, upload);
            this.done(this.mt('file.replaced'));
            if (this.activeUuid === uuid) this.activeFile = updated;

            // Same file:// UUID, so the field value is unchanged (no 'input'
            // emit) — only refresh how the file is shown
            const patch = {
              id:       updated.id,
              filename: updated.filename,
              url:      updated.url,
              thumb:    updated.thumb,
              title:    mediaHubTitle(updated),
              alt:      updated.alt,
            };
            for (const list of [this.pickerItems, this.pending, this.selected]) {
              const i = list.findIndex(s => s.uuid === uuid);
              if (i > -1) list.splice(i, 1, { ...list[i], ...patch });
            }
          } catch (err) {
            this.fail('error.replace', err);
          } finally {
            this.replacing = false;
          }
        },

        // Metadata saved: refresh the file everywhere it is shown. The field value
        // only stores file:// UUIDs, so no 'input' is emitted — editing metadata
        // must not mark the page as changed.
        onSaved(updated) {
          if (this.activeFile && this.activeFile.uuid === updated.uuid) {
            this.activeFile = { ...this.activeFile, ...updated };
          }
          const ref   = 'file://' + updated.uuid;
          const patch = { title: mediaHubTitle(updated), alt: updated.alt, focus: updated.focus || '' };
          for (const list of [this.pickerItems, this.pending, this.selected]) {
            const i = list.findIndex(s => s.uuid === ref);
            if (i > -1) list.splice(i, 1, { ...list[i], ...patch });
          }
        },
      },

      template: `
        <div class="k-mediahubpicker-field">
          <label class="k-mediahubpicker-label">{{ label }}</label>

          <!-- Selected files -->
          <div v-if="selected.length" :class="['k-mediahubpicker-selected', { 'is-multiple': multiple }]">
            <div v-for="(item, idx) in selected" :key="item.uuid" class="k-mediahubpicker-card">
              <button type="button" class="k-mediahubpicker-card-preview" :title="mt('picker.details.show')" @click.stop="openEditor(item)">
                <img v-if="item.type === 'image' && item.thumb" :src="item.thumb" :alt="item.alt || item.title" />
                <k-media-hub-video v-else-if="item.type === 'video'" :key="item.url" :src="item.url" badge>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </k-media-hub-video>
                <k-media-hub-document v-else :key="'doc:' + item.url" :file="item">
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                </k-media-hub-document>
                <span v-if="labelsReady && item.type === 'image' && !item.alt" class="k-media-hub-noalt-badge">{{ mt('missingalt.badge') }}</span>
              </button>
              <div class="k-mediahubpicker-card-info">
                <span class="k-mediahubpicker-card-name" :title="item.filename">{{ item.title || item.filename }}</span>
                <div v-if="!disabled" class="k-mediahubpicker-card-actions" :style="{ visibility: labelsReady ? null : 'hidden' }">
                  <button type="button" :title="mt('picker.edit.title')" @click.stop="openEditor(item)">{{ mt('edit') }}</button>
                  <button type="button" class="k-mediahubpicker-card-remove" @click.stop="removeItem(idx)">{{ mt('remove') }}</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Choose or upload: both end in the picker -->
          <div v-if="!disabled" class="k-mediahubpicker-buttons" :style="{ visibility: labelsReady ? null : 'hidden' }">
            <button type="button" class="k-media-hub-btn k-media-hub-btn--primary" @click.stop="openPicker">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              {{ mt('picker.select') }}
            </button>
            <button type="button" class="k-media-hub-btn" :disabled="uploading" @click.stop="$refs.fieldFileInput.click()">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
              {{ mt('upload') }}
            </button>
            <!-- Closing the file dialog fires "cancel", which would also close the drawer around the field -->
            <input
              ref="fieldFileInput"
              type="file"
              :multiple="multiple"
              :accept="acceptMime || null"
              style="display:none"
              @click.stop
              @cancel.stop
              @change.stop="onFieldFileInput"
            />
          </div>

          <p v-if="help" class="k-mediahubpicker-help">{{ help }}</p>

          <!-- Modal -->
          <k-media-hub-modal :open="showPicker" @close="closePicker">
            <div :class="['k-mediahubpicker-modal', { 'is-edit-only': mode === 'edit', 'has-details': !!activeUuid }]">

              <div class="k-mediahubpicker-modal-header">
                <strong class="k-mediahubpicker-modal-title">{{ mode === 'edit' ? mt('picker.edit') : 'Media Hub' }}</strong>
                <input
                  v-if="mode === 'pick'"
                  v-model="pickerSearch"
                  type="text"
                  :placeholder="mt('search')"
                  class="k-media-hub-input"
                  @input="onPickerSearch"
                />
                <template v-if="mode === 'pick' && !disabled">
                  <button
                    type="button"
                    class="k-media-hub-btn k-mediahubpicker-upload-btn"
                    :disabled="uploading"
                    :title="mt('picker.upload.to', { name: uploadTargetTitle })"
                    @click="triggerPickerUpload"
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
                    {{ mt('upload') }}
                  </button>
                  <input
                    ref="pickerFileInput"
                    type="file"
                    :multiple="multiple"
                    :accept="acceptMime || null"
                    style="display:none"
                    @cancel.stop
                    @change="onPickerFileInput"
                  />
                </template>
                <button type="button" class="k-media-hub-btn" @click="closePicker" :title="mt('close')">×</button>
              </div>

              <!-- Whole content area is the drop zone in pick mode (it doesn't
                   scroll, so the overlay always covers what the editor sees) -->
              <div
                class="k-mediahubpicker-content"
                @dragenter="mode === 'pick' && onPickerDragEnter($event)"
                @dragleave="mode === 'pick' && onPickerDragLeave($event)"
                @drop.prevent="mode === 'pick' && onPickerDrop($event)"
              >

                <div v-if="isDragOver" class="k-mediahubpicker-dropzone-overlay">
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/></svg>
                  <span>{{ mt('picker.drop', { name: uploadTargetTitle }) }}</span>
                </div>

                <!-- Left sidebar: folders -->
                <div v-if="mode === 'pick'" class="k-mediahubpicker-sidebar">
                  <div class="k-mediahubpicker-sb-section">
                    <div class="k-mediahubpicker-sb-label">{{ mt('folders') }}</div>
                    <button
                      type="button"
                      :class="['k-mediahubpicker-sb-item', { active: pickerFolder === '' }]"
                      @click="setPickerFolder('')"
                    >
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
                      {{ mt('allfiles') }}
                    </button>
                    <template v-for="f in pickerFolders">
                      <div :key="f.path" class="k-mediahubpicker-sb-folder-row">
                        <button
                          v-if="f.children && f.children.length"
                          type="button"
                          class="k-mediahubpicker-sb-expand"
                          @click="togglePickerExpand(f.path)"
                        >{{ expandedPickerFolders.includes(f.path) ? '▾' : '▸' }}</button>
                        <span v-else class="k-mediahubpicker-sb-expand"></span>
                        <button
                          type="button"
                          :class="['k-mediahubpicker-sb-item k-mediahubpicker-sb-item--folder', { active: pickerFolder === f.path }]"
                          @click="setPickerFolder(f.path)"
                        >{{ f.title }}</button>
                      </div>
                      <template v-if="f.children && f.children.length && expandedPickerFolders.includes(f.path)">
                        <button
                          v-for="c in f.children"
                          :key="c.path"
                          type="button"
                          :class="['k-mediahubpicker-sb-item k-mediahubpicker-sb-item--sub', { active: pickerFolder === c.path }]"
                          @click="setPickerFolder(c.path)"
                        >{{ c.title }}</button>
                      </template>
                    </template>
                  </div>
                </div>

                <!-- File grid -->
                <div v-if="mode === 'pick'" class="k-mediahubpicker-modal-body">
                  <div v-if="uploading" class="k-mediahubpicker-upload-progress">
                    <div class="k-media-hub-upload-progress">
                      <div class="k-media-hub-upload-spinner"></div>
                      <div class="k-media-hub-upload-label">
                        {{ mt('upload.progress', { current: uploadCurrent, total: uploadTotal }) }}
                      </div>
                      <div class="k-media-hub-upload-bar-wrap">
                        <div
                          class="k-media-hub-upload-bar"
                          :style="{ width: Math.round((uploadCurrent - 1) / uploadTotal * 100) + '%' }"
                        ></div>
                      </div>
                    </div>
                  </div>
                  <div v-if="pickerLoading" class="k-media-hub-loading">
                    <div class="k-media-hub-spinner"></div>
                  </div>
                  <div v-else-if="pickerItems.length" class="k-mediahubpicker-modal-grid">
                    <div
                      v-for="item in pickerItems"
                      :key="item.uuid"
                      :class="['k-mediahubpicker-pick', { selected: isSelected(item), active: activeUuid === item.uuid }]"
                      @click="onItemClick(item)"
                    >
                      <div class="k-mediahubpicker-pick-preview">
                        <img v-if="item.thumb" :src="item.thumb" :alt="item.alt || item.title" loading="lazy" />
                        <k-media-hub-video v-else-if="item.type === 'video'" :key="item.url" :src="item.url" badge>
                          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                        </k-media-hub-video>
                        <k-media-hub-document v-else :key="'doc:' + item.url" :file="item">
                          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                        </k-media-hub-document>
                      </div>
                      <span class="k-mediahubpicker-pick-name" :title="item.filename">{{ item.title || item.filename }}</span>
                      <span v-if="isSelected(item)" class="k-mediahubpicker-pick-check">✓</span>
                      <span v-if="item.type === 'image' && !item.alt" class="k-mediahubpicker-noalt k-mediahubpicker-noalt--card" :title="mt('missingalt.badge')">ALT</span>
                      <button
                        type="button"
                        class="k-mediahubpicker-pick-info"
                        :title="mt('picker.details.show')"
                        @click.stop="showDetails(item)"
                      >i</button>
                    </div>
                  </div>
                  <div v-if="!pickerLoading && pickerItems.length && pickerItems.length < pickerTotal" class="k-media-hub-more">
                    <button type="button" class="k-media-hub-btn" :disabled="pickerLoadingMore" @click="loadMorePicker">
                      <span v-if="pickerLoadingMore" class="k-media-hub-upload-spinner" aria-hidden="true"></span>
                      {{ mt('files.more') }}
                    </button>
                    <span>{{ mt('files.shown', { shown: pickerItems.length, total: pickerTotal }) }}</span>
                  </div>
                  <div v-if="!pickerLoading && !pickerItems.length" class="k-media-hub-empty" style="padding:1.5rem;text-align:center;color:var(--color-text-dimmed,#888)">
                    {{ mt('files.none') }}
                    <template v-if="!disabled"><br>{{ mt('picker.empty.hint') }}</template>
                  </div>
                </div>

                <!-- Attachment details -->
                <aside v-if="activeUuid" class="k-mediahubpicker-details">
                  <div v-if="activeLoading || !activeFile" class="k-media-hub-loading">
                    <div class="k-media-hub-spinner"></div>
                  </div>
                  <template v-else>
                    <div class="k-mediahubpicker-details-heading">{{ mt('picker.details') }}</div>
                    <div class="k-mediahubpicker-details-preview">
                      <k-media-hub-focus
                        v-if="activeFile.type === 'image' && (activeFile.thumb || activeFile.url)"
                        :key="activeFile.uuid"
                        :file="activeFile"
                        :src="activeFile.thumb || activeFile.url"
                        :readonly="activeFile.canUpdate === false"
                        @saved="onSaved"
                      />
                      <k-media-hub-video v-else-if="activeFile.type === 'video'" :key="activeFile.url" :src="activeFile.url" controls>
                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-video>
                      <k-media-hub-document v-else :key="'doc:' + activeFile.url" :file="activeFile" full>
                        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
                      </k-media-hub-document>
                    </div>
                    <div class="k-mediahubpicker-details-file">
                      <strong :title="activeFile.filename">{{ activeFile.filename }}</strong>
                      <span>
                        {{ activeFile.niceSize }} · {{ (activeFile.extension || '').toUpperCase() }}
                        <template v-if="activeFile.width && activeFile.height"> · {{ activeFile.width }}×{{ activeFile.height }}</template>
                      </span>
                      <a :href="activeFile.url" target="_blank" rel="noopener">{{ mt('picker.original') }} ↗</a>
                    </div>
                    <div v-if="activeFile.canReplace" class="k-media-hub-replace">
                      <button
                        type="button"
                        class="k-media-hub-btn k-media-hub-btn--outlined k-media-hub-btn--full"
                        :disabled="replacing"
                        :title="mt('file.replace.title')"
                        @click="pickReplacement"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                        {{ replacing ? mt('file.replacing') : mt('file.replace') }}
                      </button>
                      <input
                        ref="replaceInput"
                        type="file"
                        :accept="replaceAccept || null"
                        style="display:none"
                        @cancel.stop
                        @change="onReplacementChosen"
                      />
                    </div>
                    <k-media-hub-meta-form
                      ref="metaForm"
                      :key="activeFile.uuid + ':' + languageCode"
                      :file="activeFile"
                      :readonly="activeFile.canUpdate === false"
                      @saved="onSaved"
                    />
                  </template>
                </aside>

              </div>

              <div class="k-mediahubpicker-modal-footer">
                <template v-if="mode === 'pick'">
                  <div class="k-mediahubpicker-modal-actions">
                    <button type="button" class="k-media-hub-btn" @click="closePicker">{{ mt('cancel') }}</button>
                    <button type="button" class="k-media-hub-btn k-media-hub-btn--primary" :disabled="uploading" @click="confirmPicker">
                      {{ mt('picker.confirm') }}{{ pending.length ? ' (' + pending.length + ')' : '' }}
                    </button>
                  </div>
                </template>
                <div v-else class="k-mediahubpicker-modal-actions">
                  <button type="button" class="k-media-hub-btn k-media-hub-btn--primary" @click="closePicker">{{ mt('done') }}</button>
                </div>
              </div>

            </div>
          </k-media-hub-modal>
        </div>
      `,
    },

    // ── License status page ────────────────────────────────────────────────
    'k-media-hub-license-view': {
      mixins: [mediaHubTexts],
      props: {
        apiUrl:          { type: String,  required: true },
        status:          { type: Object,  required: true },
        updateAvailable: { type: Boolean, default: false },
        latestVersion:   { type: String,  default: '' },
      },

      data() {
        return {
          current:    { ...this.status },
          rechecking: false,
        };
      },

      computed: {
        panelUrl() {
          const path = window.location.pathname;
          const idx  = path.indexOf('/media-hub');
          return idx > -1 ? path.substring(0, idx) : '/panel';
        },
        hubUrl()  { return this.panelUrl + '/media-hub'; },
        fmtDate() {
          return (ts) => ts ? new Date(ts * 1000).toLocaleString(this.mt('locale')) : null;
        },
        nextCheckDate() {
          if (!this.current.cachedAt) return null;
          return new Date((this.current.cachedAt + 7 * 24 * 3600) * 1000).toLocaleString(this.mt('locale'));
        },
        proFeatures() {
          return [
            this.mt('pro.feature.subfolders'),
            this.mt('pro.feature.rename'),
            this.mt('pro.feature.bulk'),
            this.mt('duplicates.title'),
            this.mt('pro.feature.webp'),
            this.mt('pro.feature.compress'),
            this.mt('pro.feature.progress'),
          ];
        },
      },

      methods: {
        async recheck() {
          this.rechecking = true;
          try {
            this.current = await this.$panel.api.post('media-hub/license/recheck', {});
            const msg = this.current.isPro
              ? this.mt('license.ok')
              : this.current.hasKey
                ? this.mt('license.unknown')
                : this.mt('license.missing');
            this.current.isPro
              ? this.$panel.notification.success(msg)
              : this.$panel.notification.error(msg);
          } catch (e) {
            this.fail('error.license', e);
          } finally {
            this.rechecking = false;
          }
        },
      },

      template: `
        <k-panel-inside class="k-media-hub-area">
        <div class="k-media-hub-view k-media-hub-license-page">

          <!-- Topbar -->
          <div class="k-media-hub-topbar">
            <div class="k-media-hub-breadcrumb">
              <a :href="panelUrl" :title="mt('backtopanel')">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>
                Panel
              </a>
              <span class="k-media-hub-breadcrumb-sep">/</span>
              <a :href="hubUrl" class="k-media-hub-breadcrumb-link">Media Hub</a>
              <span class="k-media-hub-breadcrumb-sep">/</span>
              <span class="k-media-hub-breadcrumb-current">{{ mt('license') }}</span>
            </div>
          </div>

          <div class="k-media-hub-license-body">

            <!-- Update available notice -->
            <div v-if="updateAvailable" class="k-media-hub-update-notice">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
              <div>
                <strong>{{ mt('update.available', { version: latestVersion }) }}</strong>
                <p>{{ mt('update.command') }} <code>composer update kirbycode/media-hub-pro</code></p>
                <a href="https://packagist.org/packages/kirbycode/media-hub-pro" target="_blank" rel="noopener">{{ mt('update.changelog') }} →</a>
              </div>
            </div>

            <!-- Status card -->
            <div class="k-media-hub-license-card">
              <div class="k-media-hub-license-status-row">
                <span :class="['k-media-hub-license-dot', current.isPro ? 'is-active' : 'is-inactive']"></span>
                <strong class="k-media-hub-license-status-label">
                  {{ current.isPro ? mt('license.active') : current.hasKey ? mt('license.invalid') : mt('license.free') }}
                </strong>
              </div>

              <div v-if="current.maskedKey" class="k-media-hub-license-key">{{ current.maskedKey }}</div>

              <div class="k-media-hub-license-meta-rows">
                <div v-if="fmtDate(current.cachedAt)" class="k-media-hub-license-meta-row">
                  <span>{{ mt('license.validated') }}</span>
                  <span>{{ fmtDate(current.cachedAt) }}</span>
                </div>
                <div v-if="current.isPro && nextCheckDate" class="k-media-hub-license-meta-row">
                  <span>{{ mt('license.next') }}</span>
                  <span>{{ nextCheckDate }}</span>
                </div>
                <div v-if="current.graceUntil && !current.cacheValid" class="k-media-hub-license-meta-row k-media-hub-license-grace">
                  <span>{{ mt('license.grace') }}</span>
                  <span>{{ fmtDate(current.graceUntil) }}</span>
                </div>
              </div>

              <div class="k-media-hub-license-actions">
                <button
                  class="k-media-hub-btn k-media-hub-btn--primary"
                  :disabled="rechecking"
                  @click="recheck"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                  {{ rechecking ? mt('checking') : mt('license.recheck') }}
                </button>
                <a
                  v-if="!current.isPro"
                  href="mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence"
                  class="k-media-hub-btn"
                >
                  {{ mt('pro.get') }} →
                </a>
              </div>
            </div>

            <!-- Setup instructions (when no key) -->
            <div v-if="!current.hasKey" class="k-media-hub-license-instructions">
              <h3>{{ mt('license.how') }}</h3>
              <ol>
                <li>{{ mt('license.how.buy') }} <a href="mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence">shiv.sheladiya@gmail.com</a></li>
                <li>{{ mt('license.how.config') }} <code>site/config/config.php</code></li>
              </ol>
              <pre class="k-media-hub-license-code">'kirbycode.media-hub.license' => 'MHPRO-XXXX-XXXX-XXXX-XXXX',</pre>
              <p>{{ mt('license.how.check') }}</p>
            </div>

            <!-- Pro features checklist -->
            <div class="k-media-hub-license-features">
              <h3>{{ current.isPro ? mt('license.features') : mt('license.features.free') }}</h3>
              <ul class="k-media-hub-license-feature-list">
                <li v-for="(feature, i) in proFeatures" :key="i" :class="current.isPro ? 'is-active' : 'is-locked'">
                  <svg v-if="current.isPro" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                  <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
                  {{ feature }}
                </li>
              </ul>
            </div>

          </div>
        </div>
        </k-panel-inside>
      `,
    },

    // ── Pro upgrade notice ─────────────────────────────────────────────────
    'k-media-hub-upgrade': {
      mixins: [mediaHubTexts],
      props: {
        feature: { type: String, required: true },
        compact: { type: Boolean, default: false },
      },
      template: `
        <div v-if="compact" class="k-media-hub-upgrade-compact">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
          <span>{{ feature }}</span>
          <a href="mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence">Pro →</a>
        </div>
        <div v-else class="k-media-hub-upgrade-notice">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
          <strong>{{ feature }}</strong> {{ mt('pro.only') }}
          <a href="mailto:shiv.sheladiya@gmail.com?subject=Media%20Hub%20Pro%20licence">Media Hub Pro →</a>
        </div>
      `,
    },

  }, // end components

}); // end window.panel.plugin
