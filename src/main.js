import './styles.css';
import { initWatermarkLibrary } from './libraryUI.js';
import { initSimpleUI } from './simpleUI.js';
import { initMobileLayout, initInstall, registerServiceWorker, setOcrOpenClass, isMobileLayout } from './mobile.js';
import {
  ENHANCE_PRESETS,
  QUICK_WATERMARK_PRESETS,
  createDefaultCleanup,
  createDefaultTextWatermark,
  createDefaultImageWatermark,
  loadOcrConfig,
  saveOcrConfig,
  deepClone,
  makePageKey
} from './state.js';
import {
  loadPdfFromFile,
  renderPageToCanvas,
  renderThumbnail, loadImageAsPdf, isImageFile,
  getTargetPageSizePt,
  mmToPt
} from './pdfEngine.js';
import { enhanceCanvas, composeNormalizedPageCanvas } from './imageCleanup.js';
import { drawWatermarksOnPreviewCanvas } from './watermarkRenderer.js';
import { exportSinglePdf, exportBatchZip } from './pdfExporter.js';
import { runOcrOnCanvas, paceBetweenPages } from './ocrEngine.js';
import { renderMarkdownToHtml, generateCleanOcrPdf } from './markdownPdf.js';
import {
  createDefaultFooter, createDefaultCover, createDefaultExportOptions,
  drawFooterOnCanvas, drawCoverOnCanvas, loadImageEl, coverPageSize
} from './shareExtras.js';
import { initShareUI, drawCoverPreview } from './shareUI.js';

const $ = (id) => document.getElementById(id);

const appState = {
  docs: [],
  currentDocIdx: 0,
  currentPagePos: 0, // position in doc.pages[]
  zoom: 1.0,
  showGuides: true,
  showOriginalOnly: false,
  ocrSplitOpen: false,

  // Active settings being edited (either global or current page's override)
  globalSettings: {
    cleanup: createDefaultCleanup(),
    textWatermark: createDefaultTextWatermark(),
    imageWatermark: createDefaultImageWatermark(),
    footer: createDefaultFooter(),
    cover: createDefaultCover()
  },
  exportOptions: createDefaultExportOptions(),
  sourceDocs: [],
  combined: false,
  viewingCover: false,
  // Per-page overrides keyed by makePageKey(relPath, originalIndex)
  pageOverrides: {},
  // Cached raw rendered page canvas for fast live slider updates
  rawCacheKey: null,
  rawCacheCanvas: null,

  // Loaded HTMLImageElement for watermark logo
  logoImgEl: null,

  // OCR state
  ocrConfig: loadOcrConfig(),
  ocrMarkdownByDoc: {}, // { [docId]: string }
  ocrViewMode: 'edit'   // 'edit' | 'preview'
};

const logoImageCache = new Map();
let requestedLogoUrl = '';
let logoLoadPromise = Promise.resolve();

function loadLogoImageElement(dataUrl) {
  if (!dataUrl) {
    requestedLogoUrl = '';
    appState.logoImgEl = null;
    logoLoadPromise = Promise.resolve();
    return logoLoadPromise;
  }
  if (requestedLogoUrl === dataUrl && appState.logoImgEl) {
    return logoLoadPromise;
  }
  if (requestedLogoUrl === dataUrl && !appState.logoImgEl && loadingLogoUrl === dataUrl) return logoLoadPromise;

  requestedLogoUrl = dataUrl;
  const cached = logoImageCache.get(dataUrl);
  if (cached) {
    appState.logoImgEl = cached;
    loadingLogoUrl = '';
    logoLoadPromise = Promise.resolve();
    return logoLoadPromise;
  }
  appState.logoImgEl = null;
  loadingLogoUrl = dataUrl;
  logoLoadPromise = new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      logoImageCache.set(dataUrl, img);
      if (logoImageCache.size > 8) logoImageCache.delete(logoImageCache.keys().next().value);
      if (requestedLogoUrl === dataUrl) {
        appState.logoImgEl = img;
        loadingLogoUrl = '';
        for (const settings of [appState.globalSettings, ...Object.values(appState.pageOverrides)]) {
          if (settings.imageWatermark.dataUrl === dataUrl) {
            settings.imageWatermark.naturalWidth = img.naturalWidth;
            settings.imageWatermark.naturalHeight = img.naturalHeight;
          }
        }
        schedulePreview();
      }
      resolve();
    };
    img.onerror = () => {
      if (requestedLogoUrl === dataUrl) {
        loadingLogoUrl = '';
        appState.logoImgEl = null;
        showToast('The saved logo could not be displayed.', 'error');
      }
      resolve();
    };
    img.src = dataUrl;
  });
  return logoLoadPromise;
}
let loadingLogoUrl = '';

function getCurrentDoc() {
  return appState.docs[appState.currentDocIdx] || null;
}

function getCurrentPageMeta() {
  const doc = getCurrentDoc();
  if (!doc) return null;
  return doc.pages[appState.currentPagePos] || null;
}

function getCurrentPageKey() {
  const doc = getCurrentDoc();
  const page = getCurrentPageMeta();
  if (!doc || !page) return null;
  return makePageKey(page.sourceKey || doc.relPath, page.originalIndex);
}

function getActiveSettings() {
  const key = getCurrentPageKey();
  if (key && appState.pageOverrides[key]) {
    return appState.pageOverrides[key];
  }
  return appState.globalSettings;
}

function showToast(message, type = 'info') {
  const root = $('toast-root');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

function setBusy(active, title = 'Processing...', pct = 0, sub = '') {
  const ov = $('busy-overlay');
  if (!active) {
    ov.classList.add('hidden');
    return;
  }
  ov.classList.remove('hidden');
  $('busy-title').textContent = title;
  $('busy-bar').style.width = `${Math.min(100, Math.max(0, pct))}%`;
  $('busy-sub').textContent = sub;
}

function exportOpts() {
  return { flatten: Boolean(appState.exportOptions?.flatten) };
}

function batchDocs() {
  return appState.sourceDocs.length ? appState.sourceDocs : appState.docs;
}

function triggerDownload(blobOrBytes, fileName, mime = 'application/pdf') {
  const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// ==========================================
// FILE LOADING (Single, Multiple, Folder, Drag-Drop)
// ==========================================

function isSupportedFile(f) {
  return (f.name || '').toLowerCase().endsWith('.pdf') || f.type === 'application/pdf' || isImageFile(f);
}

function tagSourcePages(item) {
  item.pages.forEach(pg => {
    pg.pdfDoc = item.pdfDoc;
    pg.sourceBytes = item.bytes;
    pg.sourceKey = item.relPath + '#' + item.id;
    pg.sourceName = item.name;
  });
  return item;
}

function escapeHtml(t) {
  return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function makeCombinedDoc() {
  const pages = [];
  appState.sourceDocs.forEach(d => d.pages.forEach(pg => pages.push(pg)));
  return { id: 'combined', name: 'Combined document', relPath: 'combined', combined: true, pages };
}

function refreshDocsView() {
  if (appState.combined && appState.sourceDocs.length) {
    appState.docs = [makeCombinedDoc()];
  } else {
    appState.docs = [...appState.sourceDocs];
  }
  if (appState.currentDocIdx >= appState.docs.length) appState.currentDocIdx = 0;
}

function askAddChoice(title, text, choices) {
  return new Promise(resolve => {
    const modal = $('add-choice-modal');
    $('add-choice-title').textContent = title;
    $('add-choice-text').textContent = text;
    const box = $('add-choice-buttons');
    box.innerHTML = '';
    const done = (v) => { modal.classList.add('hidden'); resolve(v); };
    choices.forEach(c => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice-card' + (c.primary ? ' primary' : '');
      b.dataset.choice = c.value;
      const t = document.createElement('span'); t.className = 'export-title'; t.textContent = c.label;
      const d = document.createElement('span'); d.className = 'export-sub'; d.textContent = c.desc;
      b.append(t, d);
      b.onclick = () => done(c.value);
      box.appendChild(b);
    });
    $('btn-add-choice-cancel').onclick = () => done(null);
    modal.classList.remove('hidden');
  });
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []).filter(isSupportedFile);
  if (files.length === 0) {
    showToast('Please choose PDF files or photos (JPG, PNG, WebP).', 'error');
    return;
  }

  let mode = 'replace';
  const hasDocs = appState.sourceDocs.length > 0;
  if (hasDocs) {
    mode = await askAddChoice('Add these files', files.length + (files.length > 1 ? ' files' : ' file') + ' selected. What should happen to them?', [
      { value: 'combine', label: 'Add to my pages (one combined PDF)', desc: 'Put them after your current pages. You can reorder everything together.', primary: true },
      { value: 'separate', label: 'Keep as separate PDFs', desc: 'Each file stays its own PDF, so you can download them together as a ZIP.' },
      { value: 'replace', label: 'Start over with these files', desc: 'Remove the files that are open now.' }
    ]);
    if (!mode) return;
  } else if (files.length > 1) {
    mode = await askAddChoice('How should these files be used?', files.length + ' files selected.', [
      { value: 'combine', label: 'Combine into one PDF', desc: 'All pages go into one document. Reorder pages from any file.', primary: true },
      { value: 'separate', label: 'Keep as separate PDFs', desc: 'Work on each file and download them together as a ZIP.' }
    ]);
    if (!mode) return;
  }

  setBusy(true, 'Opening files...', 5, '0 / ' + files.length);
  const loaded = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    try {
      const rel = f.webkitRelativePath || f.name;
      const item = isImageFile(f) && !(f.name || '').toLowerCase().endsWith('.pdf')
        ? await loadImageAsPdf(f, rel)
        : await loadPdfFromFile(f, rel);
      if (f === sampleFile) item.isSample = true;
      loaded.push(tagSourcePages(item));
      setBusy(true, 'Opening files...', ((i + 1) / files.length) * 100, f.name);
    } catch (err) {
      console.error('Failed to load file:', f.name, err);
      showToast('Could not open ' + f.name + ': ' + err.message, 'error');
    }
  }
  setBusy(false);
  if (loaded.length === 0) return;

  if (mode === 'replace') {
    appState.sourceDocs = loaded;
    appState.combined = false;
    appState.pageOverrides = {};
  } else if (mode === 'combine') {
    appState.sourceDocs = [...appState.sourceDocs, ...loaded];
    appState.combined = true;
  } else {
    appState.sourceDocs = [...appState.sourceDocs, ...loaded];
    appState.combined = false;
  }
  refreshDocsView();
  appState.currentDocIdx = (mode === 'separate' && hasDocs) ? appState.docs.length - loaded.length : 0;
  appState.currentPagePos = 0;
  appState.viewingCover = false;
  appState.rawCacheKey = null;

  $('empty-state').classList.add('hidden');
  $('stage-body').classList.remove('hidden');
  $('btn-export-pdf').disabled = false;
  $('btn-export-zip').disabled = false;
  $('btn-ocr-page').disabled = false;
  $('btn-ocr-all').disabled = false;

  updateBatchBar();
  updateCombineControls();
  syncControlsFromActiveSettings();
  syncOcrEditorForDoc();
  await renderPageRail();
  fitZoom();
  const pages = loaded.reduce((n, d) => n + d.pages.length, 0);
  if (loaded.length === 1 && files[0] === sampleFile) return;
  showToast(appState.combined ? 'Added ' + pages + ' page' + (pages > 1 ? 's' : '') + ' to one combined PDF.' : 'Loaded ' + loaded.length + ' file' + (loaded.length > 1 ? 's' : '') + '.', 'success');
}

let sampleFile = null;
let sampleHintDismissed = false;

function updateSampleHint() {
  const hint = $('sample-hint');
  if (!hint) return;
  hint.classList.toggle('hidden', sampleHintDismissed || !appState.sourceDocs.some(d => d.isSample));
}

function updateCombineControls() {
  updateSampleHint();
  const box = $('combine-controls');
  if (!box) return;
  const n = appState.sourceDocs.length;
  box.classList.toggle('hidden', n === 0);
  const combined = appState.combined;
  $('combine-status').textContent = combined
    ? 'One combined PDF · ' + n + ' file' + (n > 1 ? 's' : '')
    : (n > 1 ? n + ' separate PDFs (batch)' : 'One file');
  $('btn-combine-docs').classList.toggle('hidden', combined || n < 2);
  $('btn-separate-docs').classList.toggle('hidden', !combined);
}

async function setCombinedMode(combined) {
  if (!appState.sourceDocs.length) return;
  appState.combined = combined;
  refreshDocsView();
  appState.currentDocIdx = 0;
  appState.currentPagePos = 0;
  appState.rawCacheKey = null;
  updateBatchBar();
  updateCombineControls();
  syncOcrEditorForDoc();
  await renderPageRail();
  fitZoom();
  showToast(combined ? 'All pages are now in one combined PDF.' : 'Files are separate again. Batch ZIP downloads each one.', 'success');
}

function updateBatchBar() {
  const bar = $('batch-bar');
  if (appState.docs.length <= 1 || appState.combined) {
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const doc = getCurrentDoc();
  $('batch-label').textContent = `PDF ${appState.currentDocIdx + 1}/${appState.docs.length}: ${doc.name}`;
  $('btn-prev-pdf').disabled = appState.currentDocIdx <= 0;
  $('btn-next-pdf').disabled = appState.currentDocIdx >= appState.docs.length - 1;
}

async function selectDoc(idx) {
  if (idx < 0 || idx >= appState.docs.length) return;
  appState.currentDocIdx = idx;
  appState.currentPagePos = 0;
  appState.rawCacheKey = null;
  updateBatchBar();
  syncControlsFromActiveSettings();
  syncOcrEditorForDoc();
  await renderPageRail();
  fitZoom();
}

// ==========================================
// LEFT RAIL: PAGE MANAGER
// ==========================================
async function renderPageRail() {
  const doc = getCurrentDoc();
  const list = $('page-list');
  list.innerHTML = '';

  if (!doc) {
    $('page-count-pill').textContent = '0';
    return;
  }

  const activeCount = doc.pages.filter(p => !p.deleted).length;
  const anyDeleted = activeCount < doc.pages.length;
  $('page-count-pill').textContent = `${activeCount}/${doc.pages.length}`;
  $('btn-restore-all').classList.toggle('hidden', !anyDeleted);

  if (appState.globalSettings.cover?.enabled) {
    const coverCard = document.createElement('div');
    coverCard.className = 'page-card cover-card' + (appState.viewingCover ? ' active' : '');
    coverCard.id = 'cover-page-card';
    const size = coverPageSize(appState.globalSettings.cleanup, getTargetPageSizePt);
    const c = document.createElement('canvas');
    c.width = 140; c.height = Math.round(140 * size.height / size.width);
    const logo = await loadImageEl(appState.globalSettings.cover.logoDataUrl);
    drawCoverOnCanvas(c.getContext('2d'), size.width, size.height, appState.globalSettings.cover, logo, 140 / size.width);
    coverCard.innerHTML = '<div class="page-thumb-wrap"><img alt="Cover page" src="' + c.toDataURL('image/jpeg', 0.8) + '" /></div><div class="page-card-meta"><span class="page-num-label">Cover page</span><span class="page-dim-label">First page</span></div>';
    coverCard.addEventListener('click', () => {
      appState.viewingCover = true;
      renderPageRail();
      schedulePreview(true);
    });
    list.appendChild(coverCard);
  }

  for (let idx = 0; idx < doc.pages.length; idx++) {
    const p = doc.pages[idx];
    if (!p.thumbDataUrl) {
      p.thumbDataUrl = await renderThumbnail(p.pdfDoc || doc.pdfDoc, p.originalIndex, p.rotation);
    }
    const swapped = (p.rotation % 180) !== 0;
    const w = Math.round(swapped ? p.height : p.width);
    const h = Math.round(swapped ? p.width : p.height);
    const orient = w > h ? 'L' : 'P';
    const hasOverride = Boolean(appState.pageOverrides[makePageKey(p.sourceKey || doc.relPath, p.originalIndex)]);

    const card = document.createElement('div');
    card.className = `page-card${idx === appState.currentPagePos ? ' active' : ''}${p.deleted ? ' deleted' : ''}`;
    card.innerHTML = `
      <div class="page-thumb-wrap">
        <img src="${p.thumbDataUrl}" alt="Page ${idx + 1}" />
        ${hasOverride ? '<span class="override-dot" title="Custom per-page settings saved"></span>' : ''}
      </div>
      <div class="page-card-meta">
        <span class="page-num-label">Page ${idx + 1}${p.deleted ? ' (Removed)' : ''}</span>
        <span class="page-dim-label">${w}×${h} ${orient}</span>
        ${doc.combined ? '<span class="page-source-label">' + escapeHtml(p.sourceName || '') + '</span>' : ''}
      </div>
      <div class="page-card-actions">
        <button data-act="up" title="Move Up" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button data-act="down" title="Move Down" ${idx === doc.pages.length - 1 ? 'disabled' : ''}>↓</button>
        <button data-act="rotL" title="Rotate 90° CCW">↺</button>
        <button data-act="rotR" title="Rotate 90° CW">↻</button>
        <button data-act="del" class="danger" title="${p.deleted ? 'Restore Page' : 'Remove Page'}">${p.deleted ? '↩' : '✕'}</button>
      </div>
    `;

    card.querySelectorAll('button[data-act]').forEach(b => {
      const label = ({ up: 'Move earlier', down: 'Move later', rotL: 'Rotate left', rotR: 'Rotate right', del: p.deleted ? 'Restore' : 'Remove' })[b.dataset.act];
      b.title = label + ' — Page ' + (idx + 1);
      b.setAttribute('aria-label', b.title);
    });

    card.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (btn) {
        e.stopPropagation();
        handlePageAction(idx, btn.dataset.act);
        return;
      }
      appState.viewingCover = false;
      selectPage(idx);
    });

    list.appendChild(card);
  }
  updatePageNavToolbar();
}

async function handlePageAction(idx, action) {
  const doc = getCurrentDoc();
  if (!doc) return;
  const p = doc.pages[idx];

  if (action === 'up' && idx > 0) {
    [doc.pages[idx - 1], doc.pages[idx]] = [doc.pages[idx], doc.pages[idx - 1]];
    if (appState.currentPagePos === idx) appState.currentPagePos = idx - 1;
    else if (appState.currentPagePos === idx - 1) appState.currentPagePos = idx;
  } else if (action === 'down' && idx < doc.pages.length - 1) {
    [doc.pages[idx + 1], doc.pages[idx]] = [doc.pages[idx], doc.pages[idx + 1]];
    if (appState.currentPagePos === idx) appState.currentPagePos = idx + 1;
    else if (appState.currentPagePos === idx + 1) appState.currentPagePos = idx;
  } else if (action === 'rotL') {
    p.rotation = (p.rotation + 270) % 360;
    p.thumbDataUrl = null;
    appState.rawCacheKey = null;
  } else if (action === 'rotR') {
    p.rotation = (p.rotation + 90) % 360;
    p.thumbDataUrl = null;
    appState.rawCacheKey = null;
  } else if (action === 'del') {
    p.deleted = !p.deleted;
  }

  await renderPageRail();
  schedulePreview();
}

function selectPage(idx) {
  const doc = getCurrentDoc();
  if (!doc || idx < 0 || idx >= doc.pages.length) return;
  appState.currentPagePos = idx;
  appState.viewingCover = false;
  appState.rawCacheKey = null;
  syncControlsFromActiveSettings();
  updatePageNavToolbar();
  // Highlight active card without rebuilding thumbnails
  const cards = $('page-list').querySelectorAll('.page-card');
  cards.forEach((c, i) => c.classList.toggle('active', i === idx));
  schedulePreview();
}

function updatePageNavToolbar() {
  const doc = getCurrentDoc();
  if (!doc) {
    $('page-indicator').textContent = 'No PDF';
    $('btn-prev-page').disabled = true;
    $('btn-next-page').disabled = true;
    $('btn-zoom-in').disabled = true;
    $('btn-zoom-out').disabled = true;
    $('btn-zoom-fit').disabled = true;
    return;
  }
  $('page-indicator').textContent = `${appState.currentPagePos + 1} / ${doc.pages.length}`;
  $('btn-prev-page').disabled = appState.currentPagePos <= 0;
  $('btn-next-page').disabled = appState.currentPagePos >= doc.pages.length - 1;
  $('btn-zoom-in').disabled = false;
  $('btn-zoom-out').disabled = false;
  $('btn-zoom-fit').disabled = false;
}

// ==========================================
// PREVIEW RENDERING (WYSIWYG)
// ==========================================
let previewTimer = null;
let previewRenderId = 0;

function schedulePreview(immediate = false) {
  if (previewTimer) clearTimeout(previewTimer);
  if (immediate) {
    renderPreview();
  } else {
    previewTimer = setTimeout(renderPreview, 40);
  }
}

function contentPageInfo(doc, pageMeta) {
  const active = doc.pages.filter(p => !p.deleted);
  let idx = active.indexOf(pageMeta);
  if (idx < 0) idx = 0;
  return { index: idx, total: active.length, cover: Boolean(appState.globalSettings.cover?.enabled) };
}

async function renderPreview() {
  const doc = getCurrentDoc();
  if (doc && appState.viewingCover && appState.globalSettings.cover?.enabled) {
    const myId = ++previewRenderId;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = $('preview-canvas');
    await drawCoverPreview(canvas, appState, appState.zoom, dpr);
    if (myId !== previewRenderId) return;
    const f = appState.globalSettings.footer;
    if (f?.enabled && f.numberOnCover && f.showPageNumbers) {
      const total = doc.pages.filter(p => !p.deleted).length;
      const k = appState.zoom * dpr;
      drawFooterOnCanvas(canvas.getContext('2d'), canvas.width / k, canvas.height / k, { ...f, creatorName: '', handle: '' }, { index: -1, total, cover: true }, k);
    }
    if (appState.globalSettings.cover.stampWatermark) {
      const size = coverPageSize(appState.globalSettings.cleanup, getTargetPageSizePt);
      drawWatermarksOnPreviewCanvas(canvas.getContext('2d'), size.width, size.height, appState.zoom * dpr,
        appState.globalSettings.textWatermark, appState.globalSettings.imageWatermark, appState.logoImgEl, false, 0);
    }
    $('page-dim-badge').textContent = 'COVER PAGE';
    if (window.__pnsOnPreview) window.__pnsOnPreview();
    return;
  }
  const pageMeta = getCurrentPageMeta();
  if (!doc || !pageMeta) return;

  const myId = ++previewRenderId;
  const settings = getActiveSettings();
  const { cleanup, textWatermark, imageWatermark } = settings;

  const cacheKey = `${doc.id}:${pageMeta.sourceKey || ''}:${pageMeta.originalIndex}:${pageMeta.rotation}`;
  if (appState.rawCacheKey !== cacheKey || !appState.rawCacheCanvas) {
    const rendered = await renderPageToCanvas(pageMeta.pdfDoc || doc.pdfDoc, pageMeta.originalIndex, 1.8, pageMeta.rotation);
    if (myId !== previewRenderId) return;
    appState.rawCacheKey = cacheKey;
    appState.rawCacheCanvas = rendered.canvas;
  }

  const swapped = (pageMeta.rotation % 180) !== 0;
  const origW = swapped ? pageMeta.height : pageMeta.width;
  const origH = swapped ? pageMeta.width : pageMeta.height;

  const canvas = $('preview-canvas');
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (appState.showOriginalOnly) {
    const cssW = Math.max(10, Math.round(origW * appState.zoom));
    const cssH = Math.max(10, Math.round(origH * appState.zoom));
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.drawImage(appState.rawCacheCanvas, 0, 0, cssW, cssH);
    $('page-dim-badge').textContent = `ORIGINAL · ${Math.round(origW)}×${Math.round(origH)} pt`;
    if (window.__pnsOnPreview) window.__pnsOnPreview();
    return;
  }

  const target = getTargetPageSizePt(origW, origH, cleanup);
  const marginPt = mmToPt(Number(cleanup.marginMm) || 0);
  const cssW = Math.max(10, Math.round(target.width * appState.zoom));
  const cssH = Math.max(10, Math.round(target.height * appState.zoom));
  const pxPerPt = appState.zoom * dpr;

  const enhanced = enhanceCanvas(appState.rawCacheCanvas, cleanup);
  const normalized = composeNormalizedPageCanvas(enhanced, target.width, target.height, marginPt, pxPerPt);

  canvas.width = normalized.width;
  canvas.height = normalized.height;
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(normalized, 0, 0);

  drawWatermarksOnPreviewCanvas(
    ctx,
    target.width,
    target.height,
    pxPerPt,
    textWatermark,
    imageWatermark,
    appState.logoImgEl,
    appState.showGuides,
    marginPt
  );

  $('page-dim-badge').textContent = `${Math.round(origW)}×${Math.round(origH)} → ${Math.round(target.width)}×${Math.round(target.height)} pt`;
  drawFooterOnCanvas(ctx, target.width, target.height, appState.globalSettings.footer, contentPageInfo(doc, pageMeta), pxPerPt);

  if (window.__pnsOnPreview) window.__pnsOnPreview();
}

function fitZoom() {
  const doc = getCurrentDoc();
  const pageMeta = getCurrentPageMeta();
  if (!doc || !pageMeta) return;
  const vp = $('canvas-viewport');
  const settings = getActiveSettings();
  const swapped = (pageMeta.rotation % 180) !== 0;
  const origW = swapped ? pageMeta.height : pageMeta.width;
  const origH = swapped ? pageMeta.width : pageMeta.height;
  const target = getTargetPageSizePt(origW, origH, settings.cleanup);

  const availW = Math.max(240, vp.clientWidth - 56);
  const availH = Math.max(240, vp.clientHeight - 56);
  appState.zoom = Math.max(0.25, Math.min(2.0, Math.min(availW / target.width, availH / target.height)));
  $('zoom-label').textContent = `${Math.round(appState.zoom * 100)}%`;
  schedulePreview(true);
}

function adjustZoom(mult) {
  appState.zoom = Math.max(0.25, Math.min(3.5, appState.zoom * mult));
  $('zoom-label').textContent = `${Math.round(appState.zoom * 100)}%`;
  schedulePreview(true);
}

// ==========================================
// SYNC CONTROLS <-> ACTIVE SETTINGS
// ==========================================
function syncControlsFromActiveSettings() {
  const s = getActiveSettings();
  const { cleanup: c, textWatermark: tw, imageWatermark: iw } = s;

  // Cleanup tab
  $('sel-page-size').value = c.pageSize;
  $('rng-margin-mm').value = c.marginMm;
  $('val-margin-mm').textContent = `${c.marginMm} mm`;
  $('rng-brightness').value = c.brightness;
  $('val-brightness').textContent = String(c.brightness);
  $('rng-contrast').value = c.contrast;
  $('val-contrast').textContent = String(c.contrast);
  $('rng-whiten').value = c.whitenThreshold;
  $('val-whiten').textContent = c.whitenThreshold === 0 ? 'Off' : String(c.whitenThreshold);
  $('num-crop-top').value = c.cropTop;
  $('num-crop-bottom').value = c.cropBottom;
  $('num-crop-left').value = c.cropLeft;
  $('num-crop-right').value = c.cropRight;
  $('enhance-presets').querySelectorAll('button').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.preset === c.preset);
  });

  // Watermark toggles
  $('chk-text-wm').checked = tw.enabled;
  $('chk-img-wm').checked = iw.enabled;

  // Text watermark
  $('txt-wm-content').value = tw.text;
  $('sel-wm-font').value = tw.fontFamily;
  $('clr-wm-text').value = tw.color;
  $('txt-wm-color').value = tw.color;
  $('chk-wm-bold').checked = tw.bold;
  $('chk-wm-italic').checked = tw.italic;
  $('rng-wm-opacity').value = tw.opacity;
  $('num-wm-opacity').value = tw.opacity;
  $('rng-wm-rot').value = tw.rotation;
  $('num-wm-rot').value = tw.rotation;
  setSegmentedActive('txt-pos-mode', 'mode', tw.positionMode);
  togglePosBoxes('txt-pos', tw.positionMode);
  setAlignActive('txt-align-grid', tw.alignment);
  $('rng-txt-edge').value = tw.edgePadding;
  $('val-txt-edge').textContent = String(tw.edgePadding);
  $('rng-txt-x').value = tw.xOffset;
  $('num-txt-x').value = tw.xOffset;
  $('rng-txt-y').value = tw.yOffset;
  $('num-txt-y').value = tw.yOffset;
  $('rng-txt-tx').value = tw.tileSpacingX;
  $('val-txt-tx').textContent = String(tw.tileSpacingX);
  $('rng-txt-ty').value = tw.tileSpacingY;
  $('val-txt-ty').textContent = String(tw.tileSpacingY);
  setSegmentedActive('txt-scale-mode', 'mode', tw.scaleMode);
  toggleScaleBoxes('txt-scale', tw.scaleMode);
  $('rng-txt-rel').value = (tw.relativeScale * 100).toFixed(1);
  $('num-txt-rel').value = (tw.relativeScale * 100).toFixed(1);
  $('rng-txt-size').value = tw.fontSize;
  $('num-txt-size').value = tw.fontSize;
  $('rng-txt-apad').value = tw.adaptivePadding;
  $('val-txt-apad').textContent = `${tw.adaptivePadding}%`;

  // Image watermark
  loadLogoImageElement(iw.dataUrl || '');
  if (iw.dataUrl) {
    $('logo-preview-row').classList.remove('hidden');
    $('logo-thumb').src = iw.dataUrl;
    $('logo-name').textContent = iw.fileName || 'Logo loaded';
  } else {
    $('logo-preview-row').classList.add('hidden');
    $('logo-thumb').removeAttribute('src');
    $('logo-name').textContent = '';
  }
  $('rng-img-opacity').value = iw.opacity;
  $('num-img-opacity').value = iw.opacity;
  $('rng-img-rot').value = iw.rotation;
  $('num-img-rot').value = iw.rotation;
  setSegmentedActive('img-pos-mode', 'mode', iw.positionMode);
  togglePosBoxes('img-pos', iw.positionMode);
  setAlignActive('img-align-grid', iw.alignment);
  $('rng-img-edge').value = iw.edgePadding;
  $('val-img-edge').textContent = String(iw.edgePadding);
  $('rng-img-x').value = iw.xOffset;
  $('num-img-x').value = iw.xOffset;
  $('rng-img-y').value = iw.yOffset;
  $('num-img-y').value = iw.yOffset;
  $('rng-img-tx').value = iw.tileSpacingX;
  $('val-img-tx').textContent = String(iw.tileSpacingX);
  $('rng-img-ty').value = iw.tileSpacingY;
  $('val-img-ty').textContent = String(iw.tileSpacingY);
  setSegmentedActive('img-scale-mode', 'mode', iw.scaleMode);
  toggleScaleBoxes('img-scale', iw.scaleMode);
  $('rng-img-rel').value = iw.relativeScale;
  $('num-img-rel').value = iw.relativeScale;
  $('rng-img-width').value = iw.fixedWidth;
  $('num-img-width').value = iw.fixedWidth;
  $('rng-img-apad').value = iw.adaptivePadding;
  $('val-img-apad').textContent = `${iw.adaptivePadding}%`;

  // Per-page override status
  const key = getCurrentPageKey();
  const isCustom = Boolean(key && appState.pageOverrides[key]);
  const st = $('override-status');
  if (isCustom) {
    st.textContent = `Page ${appState.currentPagePos + 1} has its own settings. Changes here affect only this page.`;
    st.classList.add('custom');
  } else {
    st.textContent = 'Changes apply to every page, except pages with their own settings.';
    st.classList.remove('custom');
  }
  if (window.__pnsOnSync) window.__pnsOnSync();
}

function setSegmentedActive(containerId, attr, val) {
  $(containerId).querySelectorAll('button').forEach(b => {
    b.classList.toggle('active', b.dataset[attr] === val);
  });
}

function setAlignActive(gridId, val) {
  $(gridId).querySelectorAll('button').forEach(b => {
    b.classList.toggle('active', b.dataset.align === val);
  });
}

function togglePosBoxes(prefix, mode) {
  if (mode === 'manual' || mode === 'tiled') {
    const advanced = $('' + prefix + '-pos-' + mode)?.querySelector('details');
    if (advanced) advanced.open = true;
  }
  $(`${prefix}-relative`).classList.toggle('hidden', mode !== 'relative');
  $(`${prefix}-manual`).classList.toggle('hidden', mode !== 'manual');
  $(`${prefix}-tiled`).classList.toggle('hidden', mode !== 'tiled');
}

function toggleScaleBoxes(prefix, mode) {
  $(`${prefix}-relative`).classList.toggle('hidden', mode !== 'relative');
  $(`${prefix}-fixed`).classList.toggle('hidden', mode !== 'fixed');
  $(`${prefix}-adaptive`).classList.toggle('hidden', mode !== 'adaptive');
}

// ==========================================
// PRESETS & OCR CONFIG UI
// ==========================================
function hasKeyFor(provider) {
  const cfg = appState.ocrConfig;
  if (provider === 'gemini') return Boolean((cfg.geminiApiKey || '').trim());
  if (provider === 'openai') return Boolean((cfg.openaiApiKey || '').trim());
  return true;
}

function setOcrProvider(provider, { openSettingsIfMissingKey = true } = {}) {
  appState.ocrConfig.provider = provider;
  appState.ocrConfig.providerChosen = true;
  saveOcrConfig(appState.ocrConfig);
  updateOcrProviderBadges();
  if (provider !== 'tesseract' && !hasKeyFor(provider) && openSettingsIfMissingKey) {
    openOcrModal();
    $('sel-ocr-provider').value = provider;
    toggleOcrProviderFields(provider);
  }
}

function updateOcrProviderBadges() {
  const cfg = appState.ocrConfig;
  const narrow = window.innerWidth <= 380;
  const dot = $('ocr-provider-dot');
  const badge = $('ocr-provider-badge');
  const nameEl = $('ocr-engine-name');
  const subEl = $('ocr-engine-sub');
  const note = $('ocr-mode-note');
  const pasteBtn = $('btn-ocr-paste-key');

  document.querySelectorAll('#ocr-mode-switch .mode-card, #btn-ocr-custom-service').forEach(b => {
    const on = b.dataset.provider === cfg.provider;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
  });

  const geminiKey = hasKeyFor('gemini');
  let pageLabel = 'OCR Current Page';
  let allLabel = 'OCR All Pages';
  note.classList.remove('warn', 'ok');
  pasteBtn.classList.add('hidden');

  if (cfg.provider === 'gemini') {
    const model = cfg.geminiCustomModel || cfg.geminiModel;
    dot.classList.toggle('ready', geminiKey);
    badge.textContent = narrow ? (geminiKey ? 'Gemini ✓' : 'Gemini') : (geminiKey ? 'OCR: Gemini ✓' : 'OCR: Gemini');
    nameEl.textContent = 'Google Gemini (Free Tier)';
    subEl.textContent = `${model} · ${geminiKey ? 'API key saved' : 'Key not set'}`;
    pageLabel = 'Convert this page';
    allLabel = 'Convert all pages';
    if (geminiKey) {
      note.textContent = 'Gemini AI understands handwriting, tables and diagrams best. Page images are sent to Google.';
      note.classList.add('ok');
    } else {
      note.textContent = 'Gemini needs a free API key. Paste one, or use Free Offline OCR with no setup.';
      note.classList.add('warn');
      pasteBtn.textContent = 'Paste free Gemini key';
      pasteBtn.classList.remove('hidden');
    }
  } else if (cfg.provider === 'openai') {
    const hasKey = hasKeyFor('openai');
    dot.classList.toggle('ready', hasKey);
    badge.textContent = narrow ? (hasKey ? 'AI API ✓' : 'AI API') : (hasKey ? 'OCR: Vision API ✓' : 'OCR: Vision API');
    nameEl.textContent = 'OpenAI-Compatible / OpenRouter';
    subEl.textContent = `${cfg.openaiModel} · ${hasKey ? 'API key saved' : 'Key not set'}`;
    pageLabel = 'Convert this page';
    allLabel = 'Convert all pages';
    if (hasKey) {
      note.textContent = `Using ${cfg.openaiModel} at ${cfg.openaiBaseUrl}.`;
      note.classList.add('ok');
    } else {
      note.textContent = 'This provider needs an API key. Add one, or use Free Offline OCR with no setup.';
      note.classList.add('warn');
      pasteBtn.textContent = 'Add API key';
      pasteBtn.classList.remove('hidden');
    }
  } else {
    dot.classList.add('ready');
    badge.textContent = narrow ? 'Offline ✓' : 'OCR: Free Offline ✓';
    nameEl.textContent = 'Free Offline OCR';
    subEl.textContent = 'Free · works without an account';
    pageLabel = 'Convert this page (free)';
    allLabel = 'Convert all pages';
    note.textContent = 'Works right away with no key. Best for neat handwriting and printed text; for messy handwriting or complex tables, try Gemini AI.';
    note.classList.add('ok');
  }

  $('btn-ocr-page').textContent = pageLabel;
  $('btn-ocr-all').textContent = allLabel;
  $('btn-split-ocr-page').textContent = cfg.provider === 'tesseract' ? 'Free Offline OCR' : 'OCR Page';
}

function openOcrModal() {
  const cfg = appState.ocrConfig;
  $('sel-ocr-provider').value = cfg.provider;
  const knownModels = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-helium'];
  if (cfg.geminiCustomModel) {
    $('sel-gemini-model').value = '__custom__';
    $('txt-gemini-custom').value = cfg.geminiCustomModel;
    $('field-gemini-custom').classList.remove('hidden');
  } else {
    $('sel-gemini-model').value = knownModels.includes(cfg.geminiModel) ? cfg.geminiModel : 'gemini-3.5-flash-lite';
    $('txt-gemini-custom').value = '';
    $('field-gemini-custom').classList.add('hidden');
  }
  $('txt-gemini-key').value = cfg.geminiApiKey || '';
  $('txt-openai-url').value = cfg.openaiBaseUrl || 'https://openrouter.ai/api/v1';
  $('txt-openai-model').value = cfg.openaiModel || 'google/gemini-2.5-flash';
  $('txt-openai-key').value = cfg.openaiApiKey || '';

  toggleOcrProviderFields(cfg.provider);
  $('ocr-modal').classList.remove('hidden');
}

function toggleOcrProviderFields(provider) {
  $('ocr-fields-gemini').classList.toggle('hidden', provider !== 'gemini');
  $('ocr-fields-openai').classList.toggle('hidden', provider !== 'openai');
  $('ocr-fields-tesseract').classList.toggle('hidden', provider !== 'tesseract');
}

function syncOcrEditorForDoc() {
  const doc = getCurrentDoc();
  const md = doc ? (appState.ocrMarkdownByDoc[doc.id] || '') : '';
  $('ocr-markdown-editor').value = md;
  if (doc) {
    $('txt-ocr-doc-title').value = doc.name.replace(/\.pdf$/i, '');
  }
  if (appState.ocrViewMode === 'preview') {
    $('ocr-markdown-preview').innerHTML = renderMarkdownToHtml(md);
  }
}

let setOcrSplit = function (open) {
  appState.ocrSplitOpen = open;
  $('chk-ocr-split').checked = open;
  $('ocr-split-pane').classList.toggle('hidden', !open);
  setOcrOpenClass(open);
  $('btn-toggle-split').textContent = open ? 'Close text editor' : 'Open text editor';
  if (getCurrentDoc()) {
    setTimeout(fitZoom, 60);
  }
}

// ==========================================
// OCR EXECUTION & CLEAN PDF EXPORT
// ==========================================
async function runOcrForPages(pagePositions) {
  const doc = getCurrentDoc();
  if (!doc) return;

  // Never block: if the chosen AI provider has no key, run Free Offline OCR instead.
  if (!hasKeyFor(appState.ocrConfig.provider)) {
    appState.ocrConfig.provider = 'tesseract';
    updateOcrProviderBadges();
    showToast('No API key saved — using Free Offline OCR instead.');
  }
  const provider = appState.ocrConfig.provider;
  const isOffline = provider === 'tesseract';
  const modeName = isOffline ? 'Free Offline OCR' : (provider === 'gemini' ? 'Gemini AI OCR' : 'AI OCR');

  setOcrSplit(true);
  setBusy(true, `Running ${modeName}...`, 3, isOffline ? 'Loading offline OCR model…' : `0 / ${pagePositions.length} pages`);
  const results = [];

  try {
    for (let i = 0; i < pagePositions.length; i++) {
      const pos = pagePositions[i];
      const pMeta = doc.pages[pos];
      if (!pMeta || pMeta.deleted) continue;

      const key = makePageKey(pMeta.sourceKey || doc.relPath, pMeta.originalIndex);
      const cleanup = appState.pageOverrides[key]?.cleanup || appState.globalSettings.cleanup;

      const pageLabel = `page ${i + 1}/${pagePositions.length}`;
      setBusy(true, `${modeName} — ${pageLabel}`, (i / pagePositions.length) * 100, 'Preparing cleaned scan...');
      const { canvas } = await renderPageToCanvas(pMeta.pdfDoc || doc.pdfDoc, pMeta.originalIndex, 2.0, pMeta.rotation);
      const enhanced = enhanceCanvas(canvas, cleanup);

      const md = await runOcrOnCanvas(enhanced, { ...appState.ocrConfig, __pageLabel: pageLabel }, (status) => {
        $('ocr-status-line').textContent = status;
        const m = status.match(/(\d+)%/);
        const inner = m ? Number(m[1]) / 100 : 0.5;
        const frac = status.startsWith('Recognizing') ? (i + inner) / pagePositions.length : (i + 0.05) / pagePositions.length;
        setBusy(true, `${modeName} — ${pageLabel}`, frac * 100, status);
      });

      results.push(pagePositions.length > 1 ? `## Page ${pos + 1}\n\n${md}` : md);
      if (i < pagePositions.length - 1) {
        await paceBetweenPages(appState.ocrConfig.provider);
      }
    }

    const combined = results.join('\n\n---\n\n');
    appState.ocrMarkdownByDoc[doc.id] = combined;
    $('ocr-markdown-editor').value = combined;
    $('ocr-markdown-preview').innerHTML = renderMarkdownToHtml(combined);
    $('ocr-status-line').textContent = `OCR complete (${results.length} page${results.length > 1 ? 's' : ''}). Edit Markdown or export Clean PDF.`;
    showToast(`OCR finished for ${results.length} page${results.length > 1 ? 's' : ''}.`, 'success');
  } catch (err) {
    console.error(err);
    $('ocr-status-line').textContent = err.message;
    showToast(err.message, 'error');
  } finally {
    setBusy(false);
  }
}

async function handleExportCleanOcrPdf() {
  const doc = getCurrentDoc();
  const md = $('ocr-markdown-editor').value.trim();
  if (!md) {
    showToast('No Markdown content yet. Run OCR or type notes in the OCR Split editor first.', 'error');
    setOcrSplit(true);
    return;
  }

  setBusy(true, 'Generating Clean Typeset A4 PDF...', 35, 'Building layout & tables...');
  try {
    const includeScans = $('chk-ocr-append-scans').checked;
    const applyWm = $('chk-ocr-apply-wm').checked;
    const title = $('txt-ocr-doc-title').value.trim() || (doc ? doc.name.replace(/\.pdf$/i, '') : 'Clean Study Notes');

    const scanUrls = [];
    if (includeScans && doc) {
      const activePages = doc.pages.filter(p => !p.deleted);
      for (let i = 0; i < activePages.length; i++) {
        const pMeta = activePages[i];
        const { canvas } = await renderPageToCanvas(pMeta.pdfDoc || doc.pdfDoc, pMeta.originalIndex, 1.5, pMeta.rotation);
        const enhanced = enhanceCanvas(canvas, appState.globalSettings.cleanup);
        scanUrls.push(enhanced.toDataURL('image/jpeg', 0.85));
      }
    }

    const bytes = await generateCleanOcrPdf({
      markdown: md,
      docTitle: title,
      includeOriginalScans: includeScans,
      originalScanDataUrls: scanUrls,
      applyWatermark: applyWm,
      textWatermark: appState.globalSettings.textWatermark,
      imageWatermark: appState.globalSettings.imageWatermark
    });

    const outName = `${title.replace(/[^a-z0-9_\- ]/gi, '_').trim() || 'clean_notes'}_OCR_Clean.pdf`;
    triggerDownload(bytes, outName, 'application/pdf');
    showToast(`Exported ${outName}`, 'success');
  } catch (err) {
    console.error(err);
    showToast(`Clean PDF export failed: ${err.message}`, 'error');
  } finally {
    setBusy(false);
  }
}

// ==========================================
// WIRE ALL EVENTS
// ==========================================
function bindEvents() {
  // File inputs
  $('btn-open-files').onclick = () => $('input-files').click();
  $('btn-empty-open').onclick = () => $('input-files').click();
  $('btn-open-folder').onclick = () => $('input-folder').click();
  $('btn-empty-folder').onclick = () => $('input-folder').click();
  $('input-files').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };
  $('input-folder').onchange = (e) => { handleFiles(e.target.files); e.target.value = ''; };

  // Drag & drop
  const dz = $('drop-zone');
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.add('drag-over');
  }));
  ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, (e) => {
    e.preventDefault();
    dz.classList.remove('drag-over');
  }));
  dz.addEventListener('drop', (e) => {
    if (e.dataTransfer?.files?.length) handleFiles(e.dataTransfer.files);
  });

  // Batch & page nav
  $('btn-prev-pdf').onclick = () => selectDoc(appState.currentDocIdx - 1);
  $('btn-next-pdf').onclick = () => selectDoc(appState.currentDocIdx + 1);
  $('btn-prev-page').onclick = () => selectPage(appState.currentPagePos - 1);
  $('btn-next-page').onclick = () => selectPage(appState.currentPagePos + 1);
  $('btn-restore-all').onclick = async () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    doc.pages.forEach(p => { p.deleted = false; });
    await renderPageRail();
  };

  // Zoom & stage toggles
  $('btn-zoom-in').onclick = () => adjustZoom(1.2);
  $('btn-zoom-out').onclick = () => adjustZoom(1 / 1.2);
  $('btn-zoom-fit').onclick = fitZoom;
  $('canvas-viewport').addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }
  }, { passive: false });

  $('chk-guides').onchange = (e) => { appState.showGuides = e.target.checked; schedulePreview(true); };
  $('chk-before-after').onchange = (e) => { appState.showOriginalOnly = e.target.checked; schedulePreview(true); };
  $('chk-ocr-split').onchange = (e) => setOcrSplit(e.target.checked);

  // Right inspector tabs
  document.querySelectorAll('.inspector-tabs .tab-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.inspector-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
    };
  });

  // Cleanup controls
  $('sel-page-size').onchange = (e) => {
    getActiveSettings().cleanup.pageSize = e.target.value;
    fitZoom();
  };
  $('rng-margin-mm').oninput = (e) => {
    const v = Number(e.target.value);
    getActiveSettings().cleanup.marginMm = v;
    $('val-margin-mm').textContent = `${v} mm`;
    schedulePreview();
  };

  $('enhance-presets').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.preset;
      const preset = ENHANCE_PRESETS[key];
      if (!preset) return;
      const c = getActiveSettings().cleanup;
      c.preset = key;
      c.brightness = preset.brightness;
      c.contrast = preset.contrast;
      c.whitenThreshold = preset.whitenThreshold;
      c.grayscale = preset.grayscale;
      c.blueBoost = preset.blueBoost;
      c.crispBW = preset.crispBW;
      syncControlsFromActiveSettings();
      schedulePreview();
    };
  });

  $('rng-brightness').oninput = (e) => {
    const c = getActiveSettings().cleanup;
    c.brightness = Number(e.target.value);
    c.preset = 'custom';
    $('val-brightness').textContent = String(c.brightness);
    schedulePreview();
  };
  $('rng-contrast').oninput = (e) => {
    const c = getActiveSettings().cleanup;
    c.contrast = Number(e.target.value);
    c.preset = 'custom';
    $('val-contrast').textContent = String(c.contrast);
    schedulePreview();
  };
  $('rng-whiten').oninput = (e) => {
    const c = getActiveSettings().cleanup;
    c.whitenThreshold = Number(e.target.value);
    c.preset = 'custom';
    $('val-whiten').textContent = c.whitenThreshold === 0 ? 'Off' : String(c.whitenThreshold);
    schedulePreview();
  };

  ['top', 'bottom', 'left', 'right'].forEach(side => {
    const prop = `crop${side[0].toUpperCase() + side.slice(1)}`;
    $(`num-crop-${side}`).oninput = (e) => {
      getActiveSettings().cleanup[prop] = Math.max(0, Math.min(25, Number(e.target.value) || 0));
      schedulePreview();
    };
  });

  $('btn-apply-cleanup-all').onclick = () => {
    const cur = deepClone(getActiveSettings().cleanup);
    appState.globalSettings.cleanup = cur;
    Object.values(appState.pageOverrides).forEach(ov => { ov.cleanup = deepClone(cur); });
    showToast('Cleanup & page size applied to all pages.', 'success');
    schedulePreview();
  };

  $('btn-reset-cleanup').onclick = () => {
    getActiveSettings().cleanup = createDefaultCleanup();
    syncControlsFromActiveSettings();
    schedulePreview();
  };

  // Watermark quick presets
  $('quick-wm-presets').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      const p = QUICK_WATERMARK_PRESETS[btn.dataset.qwm];
      if (!p) return;
      Object.assign(getActiveSettings().textWatermark, p.text);
      syncControlsFromActiveSettings();
      schedulePreview();
    };
  });

  // Watermark enable toggles & subtabs
  $('chk-text-wm').onchange = (e) => { getActiveSettings().textWatermark.enabled = e.target.checked; schedulePreview(); };
  $('chk-img-wm').onchange = (e) => { getActiveSettings().imageWatermark.enabled = e.target.checked; schedulePreview(); };

  $('wm-subtabs').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      setSegmentedActive('wm-subtabs', 'sub', btn.dataset.sub);
      $('wm-sub-text').classList.toggle('hidden', btn.dataset.sub !== 'text');
      $('wm-sub-image').classList.toggle('hidden', btn.dataset.sub !== 'image');
    };
  });

  // Text watermark bindings
  $('txt-wm-content').oninput = (e) => { getActiveSettings().textWatermark.text = e.target.value; schedulePreview(); };
  $('sel-wm-font').onchange = (e) => { getActiveSettings().textWatermark.fontFamily = e.target.value; schedulePreview(); };
  $('chk-wm-bold').onchange = (e) => { getActiveSettings().textWatermark.bold = e.target.checked; schedulePreview(); };
  $('chk-wm-italic').onchange = (e) => { getActiveSettings().textWatermark.italic = e.target.checked; schedulePreview(); };
  $('clr-wm-text').oninput = (e) => {
    getActiveSettings().textWatermark.color = e.target.value;
    $('txt-wm-color').value = e.target.value;
    schedulePreview();
  };
  $('txt-wm-color').onchange = (e) => {
    if (/^#[0-9a-f]{6}$/i.test(e.target.value.trim())) {
      getActiveSettings().textWatermark.color = e.target.value.trim();
      $('clr-wm-text').value = e.target.value.trim();
      schedulePreview();
    }
  };

  bindRangeAndNumber('rng-wm-opacity', 'num-wm-opacity', v => { getActiveSettings().textWatermark.opacity = v; schedulePreview(); });
  bindRangeAndNumber('rng-wm-rot', 'num-wm-rot', v => { getActiveSettings().textWatermark.rotation = v; schedulePreview(); });

  $('txt-pos-mode').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().textWatermark.positionMode = btn.dataset.mode;
      setSegmentedActive('txt-pos-mode', 'mode', btn.dataset.mode);
      togglePosBoxes('txt-pos', btn.dataset.mode);
      schedulePreview();
    };
  });
  $('txt-align-grid').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().textWatermark.alignment = btn.dataset.align;
      setAlignActive('txt-align-grid', btn.dataset.align);
      schedulePreview();
    };
  });
  $('rng-txt-edge').oninput = (e) => {
    getActiveSettings().textWatermark.edgePadding = Number(e.target.value);
    $('val-txt-edge').textContent = e.target.value;
    schedulePreview();
  };
  bindRangeAndNumber('rng-txt-x', 'num-txt-x', v => { getActiveSettings().textWatermark.xOffset = v; schedulePreview(); });
  bindRangeAndNumber('rng-txt-y', 'num-txt-y', v => { getActiveSettings().textWatermark.yOffset = v; schedulePreview(); });
  $('rng-txt-tx').oninput = (e) => { getActiveSettings().textWatermark.tileSpacingX = Number(e.target.value); $('val-txt-tx').textContent = e.target.value; schedulePreview(); };
  $('rng-txt-ty').oninput = (e) => { getActiveSettings().textWatermark.tileSpacingY = Number(e.target.value); $('val-txt-ty').textContent = e.target.value; schedulePreview(); };

  $('txt-scale-mode').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().textWatermark.scaleMode = btn.dataset.mode;
      setSegmentedActive('txt-scale-mode', 'mode', btn.dataset.mode);
      toggleScaleBoxes('txt-scale', btn.dataset.mode);
      schedulePreview();
    };
  });
  bindRangeAndNumber('rng-txt-rel', 'num-txt-rel', v => { getActiveSettings().textWatermark.relativeScale = v / 100; schedulePreview(); });
  bindRangeAndNumber('rng-txt-size', 'num-txt-size', v => { getActiveSettings().textWatermark.fontSize = v; schedulePreview(); });
  $('rng-txt-apad').oninput = (e) => { getActiveSettings().textWatermark.adaptivePadding = Number(e.target.value); $('val-txt-apad').textContent = `${e.target.value}%`; schedulePreview(); };

  // Image watermark bindings (upload and library are handled by libraryUI.js)
  bindRangeAndNumber('rng-img-opacity', 'num-img-opacity', v => { getActiveSettings().imageWatermark.opacity = v; schedulePreview(); });
  bindRangeAndNumber('rng-img-rot', 'num-img-rot', v => { getActiveSettings().imageWatermark.rotation = v; schedulePreview(); });

  $('img-pos-mode').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().imageWatermark.positionMode = btn.dataset.mode;
      setSegmentedActive('img-pos-mode', 'mode', btn.dataset.mode);
      togglePosBoxes('img-pos', btn.dataset.mode);
      schedulePreview();
    };
  });
  $('img-align-grid').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().imageWatermark.alignment = btn.dataset.align;
      setAlignActive('img-align-grid', btn.dataset.align);
      schedulePreview();
    };
  });
  $('rng-img-edge').oninput = (e) => { getActiveSettings().imageWatermark.edgePadding = Number(e.target.value); $('val-img-edge').textContent = e.target.value; schedulePreview(); };
  bindRangeAndNumber('rng-img-x', 'num-img-x', v => { getActiveSettings().imageWatermark.xOffset = v; schedulePreview(); });
  bindRangeAndNumber('rng-img-y', 'num-img-y', v => { getActiveSettings().imageWatermark.yOffset = v; schedulePreview(); });
  $('rng-img-tx').oninput = (e) => { getActiveSettings().imageWatermark.tileSpacingX = Number(e.target.value); $('val-img-tx').textContent = e.target.value; schedulePreview(); };
  $('rng-img-ty').oninput = (e) => { getActiveSettings().imageWatermark.tileSpacingY = Number(e.target.value); $('val-img-ty').textContent = e.target.value; schedulePreview(); };

  $('img-scale-mode').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      getActiveSettings().imageWatermark.scaleMode = btn.dataset.mode;
      setSegmentedActive('img-scale-mode', 'mode', btn.dataset.mode);
      toggleScaleBoxes('img-scale', btn.dataset.mode);
      schedulePreview();
    };
  });
  bindRangeAndNumber('rng-img-rel', 'num-img-rel', v => { getActiveSettings().imageWatermark.relativeScale = v; schedulePreview(); });
  bindRangeAndNumber('rng-img-width', 'num-img-width', v => { getActiveSettings().imageWatermark.fixedWidth = v; schedulePreview(); });
  $('rng-img-apad').oninput = (e) => { getActiveSettings().imageWatermark.adaptivePadding = Number(e.target.value); $('val-img-apad').textContent = `${e.target.value}%`; schedulePreview(); };

  // Per-page overrides
  $('btn-save-override').onclick = async () => {
    const key = getCurrentPageKey();
    if (!key) { showToast('Load a PDF first.', 'error'); return; }
    appState.pageOverrides[key] = deepClone(getActiveSettings());
    syncControlsFromActiveSettings();
    await renderPageRail();
    showToast(`Saved custom settings for Page ${appState.currentPagePos + 1}.`, 'success');
  };
  $('btn-clear-override').onclick = async () => {
    const key = getCurrentPageKey();
    if (!key || !appState.pageOverrides[key]) return;
    delete appState.pageOverrides[key];
    syncControlsFromActiveSettings();
    await renderPageRail();
    schedulePreview();
    showToast(`Page ${appState.currentPagePos + 1} reverted to global settings.`);
  };

  // Export PDF & Batch ZIP
  $('btn-export-pdf').onclick = async () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    setBusy(true, `Exporting ${doc.name}...`, 5, '');
    try {
      const bytes = await exportSinglePdf(doc, appState.globalSettings, appState.pageOverrides, (cur, tot) => {
        setBusy(true, `Exporting ${doc.name}...`, (cur / tot) * 100, `Page ${cur} / ${tot}`);
      }, exportOpts());
      const outName = doc.name.replace(/\.pdf$/i, '') + '_studio.pdf';
      triggerDownload(bytes, outName, 'application/pdf');
      showToast(`Exported ${outName}`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Export failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  $('btn-export-zip').onclick = async () => {
    if (appState.docs.length === 0) return;
    setBusy(true, 'Exporting Batch ZIP...', 5, `0 / ${batchDocs().length} PDFs`);
    try {
      const blob = await exportBatchZip(batchDocs(), appState.globalSettings, appState.pageOverrides, (cur, tot, name) => {
        setBusy(true, 'Exporting Batch ZIP...', (cur / tot) * 100, `${cur}/${tot}: ${name}`);
      }, exportOpts());
      triggerDownload(blob, 'watermark_done_batch.zip', 'application/zip');
      showToast(`Batch ZIP exported (${batchDocs().length} PDFs + export_log.txt).`, 'success');
    } catch (err) {
      console.error(err);
      showToast(`Batch export failed: ${err.message}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  // OCR Modal & Controls
  $('btn-ocr-settings').onclick = openOcrModal;
  document.querySelectorAll('#ocr-mode-switch .mode-card').forEach(btn => {
    btn.onclick = () => setOcrProvider(btn.dataset.provider);
  });
  $('btn-ocr-paste-key').onclick = () => {
    openOcrModal();
    const want = appState.ocrConfig.provider === 'openai' ? 'openai' : 'gemini';
    $('sel-ocr-provider').value = want;
    toggleOcrProviderFields(want);
    setTimeout(() => $(want === 'openai' ? 'txt-openai-key' : 'txt-gemini-key').focus(), 50);
  };
  $('btn-open-ocr-modal').onclick = openOcrModal;
  $('btn-close-ocr-modal').onclick = () => $('ocr-modal').classList.add('hidden');
  $('ocr-modal').addEventListener('click', (e) => {
    if (e.target === $('ocr-modal')) $('ocr-modal').classList.add('hidden');
  });
  $('sel-ocr-provider').onchange = (e) => toggleOcrProviderFields(e.target.value);
  $('sel-gemini-model').onchange = (e) => {
    $('field-gemini-custom').classList.toggle('hidden', e.target.value !== '__custom__');
  };
  $('btn-clear-gemini-key').onclick = () => {
    $('txt-gemini-key').value = '';
    appState.ocrConfig.geminiApiKey = '';
    if (appState.ocrConfig.provider === 'gemini') appState.ocrConfig.provider = 'tesseract';
    saveOcrConfig(appState.ocrConfig);
    updateOcrProviderBadges();
    showToast('Gemini API key cleared — Free Offline OCR is active.');
  };
  $('btn-clear-openai-key').onclick = () => {
    $('txt-openai-key').value = '';
    appState.ocrConfig.openaiApiKey = '';
    if (appState.ocrConfig.provider === 'openai') appState.ocrConfig.provider = 'tesseract';
    saveOcrConfig(appState.ocrConfig);
    updateOcrProviderBadges();
    showToast('Vision API key cleared — Free Offline OCR is active.');
  };
  $('btn-save-ocr-settings').onclick = () => {
    const provider = $('sel-ocr-provider').value;
    const selModel = $('sel-gemini-model').value;
    appState.ocrConfig = {
      ...appState.ocrConfig,
      provider,
      geminiModel: selModel === '__custom__' ? 'gemini-3.5-flash-lite' : selModel,
      geminiCustomModel: selModel === '__custom__' ? $('txt-gemini-custom').value.trim() : '',
      geminiApiKey: $('txt-gemini-key').value.trim(),
      openaiBaseUrl: $('txt-openai-url').value.trim() || 'https://openrouter.ai/api/v1',
      openaiModel: $('txt-openai-model').value.trim() || 'google/gemini-2.5-flash',
      openaiApiKey: $('txt-openai-key').value.trim()
    };
    appState.ocrConfig.providerChosen = true;
    // Saving AI settings without a key keeps Free Offline OCR active so OCR still works.
    if (!hasKeyFor(appState.ocrConfig.provider)) {
      appState.ocrConfig.provider = 'tesseract';
    }
    saveOcrConfig(appState.ocrConfig);
    updateOcrProviderBadges();
    $('ocr-modal').classList.add('hidden');
    showToast(provider !== appState.ocrConfig.provider ? 'Saved. No key entered, so Free Offline OCR stays active.' : 'OCR settings saved locally.', 'success');
  };

  $('btn-toggle-split').onclick = () => setOcrSplit(!appState.ocrSplitOpen);
  $('btn-ocr-page').onclick = () => runOcrForPages([appState.currentPagePos]);
  $('btn-split-ocr-page').onclick = () => runOcrForPages([appState.currentPagePos]);
  $('btn-ocr-all').onclick = () => {
    const doc = getCurrentDoc();
    if (!doc) return;
    const positions = doc.pages.map((p, i) => (p.deleted ? -1 : i)).filter(i => i >= 0);
    runOcrForPages(positions);
  };
  $('btn-split-ocr-all').onclick = () => $('btn-ocr-all').click();

  $('ocr-view-tabs').querySelectorAll('button').forEach(btn => {
    btn.onclick = () => {
      appState.ocrViewMode = btn.dataset.view;
      setSegmentedActive('ocr-view-tabs', 'view', btn.dataset.view);
      const isEdit = btn.dataset.view === 'edit';
      $('ocr-markdown-editor').classList.toggle('hidden', !isEdit);
      $('ocr-markdown-preview').classList.toggle('hidden', isEdit);
      if (!isEdit) {
        $('ocr-markdown-preview').innerHTML = renderMarkdownToHtml($('ocr-markdown-editor').value);
      }
    };
  });

  $('ocr-markdown-editor').oninput = (e) => {
    const doc = getCurrentDoc();
    if (doc) appState.ocrMarkdownByDoc[doc.id] = e.target.value;
  };

  $('btn-export-clean-pdf').onclick = handleExportCleanOcrPdf;
  $('btn-split-export').onclick = handleExportCleanOcrPdf;

  const copyMd = async () => {
    const md = $('ocr-markdown-editor').value;
    if (!md.trim()) { showToast('Nothing to copy yet.', 'error'); return; }
    await navigator.clipboard.writeText(md);
    showToast('Markdown copied to clipboard.', 'success');
  };
  $('btn-copy-md').onclick = copyMd;
  $('btn-split-copy').onclick = copyMd;

  $('btn-download-md').onclick = () => {
    const md = $('ocr-markdown-editor').value;
    if (!md.trim()) { showToast('Nothing to download yet.', 'error'); return; }
    const title = ($('txt-ocr-doc-title').value.trim() || 'notes').replace(/[^a-z0-9_\- ]/gi, '_');
    triggerDownload(md, `${title}.md`, 'text/markdown;charset=utf-8');
  };
}

function bindRangeAndNumber(rangeId, numId, onValue) {
  const rng = $(rangeId);
  const num = $(numId);
  rng.oninput = () => {
    const v = Number(rng.value);
    num.value = rng.value;
    onValue(v);
  };
  num.oninput = () => {
    const v = Number(num.value);
    if (!Number.isNaN(v)) {
      rng.value = String(v);
      onValue(v);
    }
  };
}

// Expose a small debug hook for automated verification tests
window.__pdfNotesStudio = {
  getState: () => appState,
  exportCurrentPdfBytes: async () => {
    const doc = getCurrentDoc();
    return await exportSinglePdf(doc, appState.globalSettings, appState.pageOverrides, undefined, exportOpts());
  },
  exportCleanOcrPdfBytes: async (markdown) => {
    return await generateCleanOcrPdf({
      markdown,
      docTitle: 'Test Clean Notes',
      applyWatermark: true,
      textWatermark: appState.globalSettings.textWatermark,
      imageWatermark: appState.globalSettings.imageWatermark
    });
  }
};

// Bootstrap
bindEvents();
window.__pnsRenderMd = renderMarkdownToHtml;
const mobileLayout = initMobileLayout({
  onViewChange: () => {
    if (getCurrentDoc()) setTimeout(fitZoom, 60);
  }
});
initInstall(showToast);
registerServiceWorker();
window.addEventListener('resize', () => updateOcrProviderBadges());
// On phones, opening the OCR editor switches to the Preview pane showing the editor
const _setOcrSplitOrig = setOcrSplit;
setOcrSplit = function (open) {
  _setOcrSplitOrig(open);
  if (open && isMobileLayout()) mobileLayout.showEditorPane('edit');
};
syncControlsFromActiveSettings();
updateOcrProviderBadges();

const watermarkLibrary = initWatermarkLibrary({
  appState,
  getActiveSettings,
  showToast,
  sync: () => syncControlsFromActiveSettings(),
  preview: () => schedulePreview(),
  fitZoom: () => { if (getCurrentDoc()) fitZoom(); },
  hasDoc: () => Boolean(getCurrentDoc()),
  waitForLogo: () => logoLoadPromise,
  showSubpanel: (sub) => {
    setSegmentedActive('wm-subtabs', 'sub', sub);
    $('wm-sub-text').classList.toggle('hidden', sub !== 'text');
    $('wm-sub-image').classList.toggle('hidden', sub !== 'image');
  }
});
const simpleUI = initSimpleUI({
  appState, getActiveSettings, getCurrentDoc, mobileLayout, isMobileLayout,
  setOcrProvider, showToast
});
const shareUI = initShareUI({
  appState, showToast,
  preview: () => schedulePreview(),
  refresh: () => { syncControlsFromActiveSettings(); schedulePreview(true); },
  rerenderRail: () => renderPageRail(),
  remember: () => watermarkLibrary.rememberSettings ? watermarkLibrary.rememberSettings() : null,
  setCombinedMode,
  showCover: () => {
    appState.viewingCover = true;
    if (isMobileLayout()) mobileLayout.setView('preview');
    renderPageRail();
    schedulePreview(true);
  },
  saveLogoToLibrary: async () => {}
});

window.__pnsOnSync = () => {
  watermarkLibrary.syncSelection();
  simpleUI.sync();
  shareUI.sync();
};
window.__pnsOnPreview = () => simpleUI.updatePreview();
window.__pdfNotesStudio.libraryReady = () => watermarkLibrary.ready;
window.__pdfNotesStudio.flushSettings = () => watermarkLibrary.flush();
simpleUI.sync();

updateOcrProviderBadges();

// Original sample document, downloaded only when the visitor asks for it.
$('btn-try-sample').onclick = async () => {
  const btn = $('btn-try-sample');
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Loading sample...';
  try {
    const res = await fetch(import.meta.env.BASE_URL + 'samples/sample-notes.pdf');
    if (!res.ok) throw new Error('Sample download failed');
    const file = new File([await res.arrayBuffer()], 'Sample notes.pdf', { type: 'application/pdf' });
    await watermarkLibrary.ready;
    if (appState.sourceDocs.length === 0) {
      sampleFile = file;
      sampleHintDismissed = false;
      await handleFiles([file]);
      updateSampleHint();
      if (isMobileLayout()) mobileLayout.setView('preview');
      fitZoom();
    }
  } catch (err) {
    showToast('Could not load the sample. Check your connection and try again.', 'error');
  } finally {
    sampleFile = null;
    btn.disabled = false;
    btn.textContent = 'Try a sample';
  }
};

$('btn-sample-styles').onclick = () => {
  simpleUI.go('watermark');
  $('share-templates').scrollIntoView({ block: 'start', behavior: 'smooth' });
};
$('btn-sample-hint-close').onclick = () => {
  sampleHintDismissed = true;
  updateSampleHint();
  fitZoom();
};
