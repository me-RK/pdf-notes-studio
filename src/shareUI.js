
import {
  drawCoverOnCanvas, loadImageEl, coverPageSize
} from './shareExtras.js';
import { getTargetPageSizePt } from './pdfEngine.js';
import { deepClone } from './state.js';

const $ = id => document.getElementById(id);

export const SHARE_TEMPLATES = {
  teacher: {
    label: 'Teacher',
    nameLabel: 'Your name',
    orgLabel: 'School name (optional)',
    handleLabel: '',
    text: (d) => d.name,
    footerHandle: (d) => d.org,
    coverStyle: 'classic',
    textWm: { positionMode: 'relative', alignment: 'center', rotation: -35, opacity: 0.12, scaleMode: 'relative', relativeScale: 0.09, bold: true, color: '#0f766e' },
    image: { alignment: 'bottom-right', opacity: 0.5, relativeScale: 0.16 }
  },
  college: {
    label: 'College department',
    nameLabel: 'Your name',
    orgLabel: 'Institute and department',
    handleLabel: '',
    text: (d) => d.org || d.name,
    footerHandle: (d) => (d.org ? d.name : ''),
    coverStyle: 'band',
    textWm: { positionMode: 'tiled', rotation: -30, opacity: 0.08, scaleMode: 'fixed', fontSize: 26, tileSpacingX: 230, tileSpacingY: 160, bold: true, color: '#1e3a8a' },
    image: { alignment: 'top-right', opacity: 0.6, relativeScale: 0.14 }
  },
  channel: {
    label: 'Notes channel',
    nameLabel: 'Channel name',
    orgLabel: '',
    handleLabel: 'Channel / social handle (e.g. @mynotes)',
    text: (d) => d.handle || d.name,
    footerHandle: (d) => (d.handle && d.name && d.handle !== d.name ? d.name : ''),
    coverStyle: 'minimal',
    textWm: { positionMode: 'relative', alignment: 'bottom-center', rotation: 0, opacity: 0.45, scaleMode: 'fixed', fontSize: 12, bold: false, edgePadding: 34, color: '#0f766e' },
    image: { positionMode: 'tiled', opacity: 0.07, relativeScale: 0.18, rotation: -20 }
  }
};

export function initShareUI(ctx) {
  const { appState, showToast } = ctx;
  let templateId = null;
  let templateLogo = null;

  const gs = () => appState.globalSettings;

  function remember() { ctx.remember(); }

  // ---------- Footer controls ----------
  function syncFooter() {
    const f = gs().footer;
    $('chk-footer').checked = Boolean(f.enabled);
    $('footer-fields').classList.toggle('hidden', !f.enabled);
    $('txt-footer-name').value = f.creatorName || '';
    $('txt-footer-handle').value = f.handle || '';
    $('chk-footer-numbers').checked = Boolean(f.showPageNumbers);
    $('sel-footer-placement').value = f.placement || 'footer';
    $('chk-footer-cover').checked = Boolean(f.numberOnCover);
    $('footer-cover-row').classList.toggle('hidden', !gs().cover.enabled);
  }
  $('chk-footer').onchange = e => { gs().footer.enabled = e.target.checked; syncFooter(); ctx.refresh(); remember(); };
  $('txt-footer-name').oninput = e => { gs().footer.creatorName = e.target.value; ctx.preview(); remember(); };
  $('txt-footer-handle').oninput = e => { gs().footer.handle = e.target.value; ctx.preview(); remember(); };
  $('chk-footer-numbers').onchange = e => { gs().footer.showPageNumbers = e.target.checked; ctx.preview(); remember(); };
  $('sel-footer-placement').onchange = e => { gs().footer.placement = e.target.value; ctx.preview(); remember(); };
  $('chk-footer-cover').onchange = e => { gs().footer.numberOnCover = e.target.checked; ctx.preview(); remember(); };

  // ---------- Cover controls ----------
  function syncCover() {
    const c = gs().cover;
    $('chk-cover').checked = Boolean(c.enabled);
    $('cover-fields').classList.toggle('hidden', !c.enabled);
    $('txt-cover-title').value = c.title || '';
    $('txt-cover-subtitle').value = c.subtitle || '';
    $('txt-cover-author').value = c.author || '';
    $('txt-cover-institute').value = c.institute || '';
    document.querySelectorAll('#cover-styles [data-cover-style]').forEach(b => b.classList.toggle('active', b.dataset.coverStyle === c.style));
    $('chk-cover-watermark').checked = Boolean(c.stampWatermark);
    $('cover-logo-row').classList.toggle('hidden', !c.logoDataUrl);
    if (c.logoDataUrl) $('cover-logo-thumb').src = c.logoDataUrl;
    $('btn-cover-preview').classList.toggle('hidden', !c.enabled);
  }
  $('chk-cover').onchange = async e => {
    gs().cover.enabled = e.target.checked;
    if (!e.target.checked) appState.viewingCover = false;
    syncCover(); syncFooter();
    await ctx.rerenderRail();
    ctx.refresh(); remember();
  };
  for (const [id, key] of [['txt-cover-title', 'title'], ['txt-cover-subtitle', 'subtitle'], ['txt-cover-author', 'author'], ['txt-cover-institute', 'institute']]) {
    $(id).oninput = e => { gs().cover[key] = e.target.value; ctx.preview(); remember(); ctx.rerenderRail(); };
  }
  document.querySelectorAll('#cover-styles [data-cover-style]').forEach(b => {
    b.onclick = () => { gs().cover.style = b.dataset.coverStyle; syncCover(); ctx.preview(); remember(); ctx.rerenderRail(); };
  });
  $('chk-cover-watermark').onchange = e => { gs().cover.stampWatermark = e.target.checked; ctx.preview(); remember(); };
  $('btn-cover-logo').onclick = () => $('input-cover-logo').click();
  $('input-cover-logo').onchange = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      const img = await loadImageEl(dataUrl);
      if (!img) throw new Error('bad image');
      gs().cover.logoDataUrl = dataUrl;
      syncCover(); ctx.preview(); remember(); ctx.rerenderRail();
    } catch { showToast('That image could not be opened. Try a PNG or JPG.', 'error'); }
  };
  $('btn-cover-logo-clear').onclick = () => { gs().cover.logoDataUrl = ''; syncCover(); ctx.preview(); remember(); ctx.rerenderRail(); };
  $('btn-cover-logo-from-wm').onclick = () => {
    const url = gs().imageWatermark.dataUrl;
    if (!url) { showToast('Upload a logo in the image watermark first.', 'error'); return; }
    gs().cover.logoDataUrl = url;
    syncCover(); ctx.preview(); remember(); ctx.rerenderRail();
  };
  $('btn-cover-preview').onclick = () => ctx.showCover();

  // ---------- Flatten ----------
  function syncFlatten() {
    for (const id of ['chk-flatten', 'chk-flatten-mobile']) if ($(id)) $(id).checked = Boolean(appState.exportOptions.flatten);
  }
  for (const id of ['chk-flatten', 'chk-flatten-mobile']) {
    if ($(id)) $(id).onchange = e => { appState.exportOptions.flatten = e.target.checked; syncFlatten(); };
  }

  // ---------- Templates ----------
  function openTemplate(id) {
    templateId = id;
    templateLogo = null;
    const t = SHARE_TEMPLATES[id];
    $('template-modal-title').textContent = t.label + ' style';
    $('lbl-template-name').textContent = t.nameLabel;
    $('field-template-org').classList.toggle('hidden', !t.orgLabel);
    $('lbl-template-org').textContent = t.orgLabel;
    $('field-template-handle').classList.toggle('hidden', !t.handleLabel);
    $('lbl-template-handle').textContent = t.handleLabel;
    const f = gs().footer, c = gs().cover;
    $('txt-template-name').value = f.creatorName || c.author || '';
    $('txt-template-org').value = c.institute || '';
    $('txt-template-handle').value = f.handle || '';
    $('txt-template-title').value = c.title || '';
    $('chk-template-cover').checked = true;
    $('template-logo-name').textContent = gs().imageWatermark.dataUrl ? 'Using your current logo: ' + (gs().imageWatermark.fileName || 'logo') : 'No logo chosen (optional)';
    $('template-modal').classList.remove('hidden');
    setTimeout(() => $('txt-template-name').focus(), 30);
  }
  document.querySelectorAll('[data-template]').forEach(b => b.onclick = () => openTemplate(b.dataset.template));
  const closeTemplate = () => $('template-modal').classList.add('hidden');
  $('btn-template-cancel').onclick = closeTemplate;
  $('btn-close-template').onclick = closeTemplate;
  $('template-modal').addEventListener('click', e => { if (e.target === $('template-modal')) closeTemplate(); });
  $('btn-template-logo').onclick = () => $('input-template-logo').click();
  $('input-template-logo').onchange = async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    const img = await loadImageEl(dataUrl);
    if (!img) { showToast('That image could not be opened. Try a PNG or JPG.', 'error'); return; }
    templateLogo = { dataUrl, name: file.name, w: img.naturalWidth, h: img.naturalHeight };
    $('template-logo-name').textContent = 'Logo: ' + file.name;
  };

  $('btn-template-apply').onclick = async () => {
    const t = SHARE_TEMPLATES[templateId];
    if (!t) return;
    const d = {
      name: $('txt-template-name').value.trim(),
      org: $('field-template-org').classList.contains('hidden') ? '' : $('txt-template-org').value.trim(),
      handle: $('field-template-handle').classList.contains('hidden') ? '' : $('txt-template-handle').value.trim()
    };
    if (!d.name && !d.org && !d.handle) { showToast('Please enter ' + t.nameLabel.toLowerCase() + '.', 'error'); return; }
    const g = gs();
    const wmText = t.text(d) || d.name;
    g.textWatermark = { ...g.textWatermark, ...deepClone(t.textWm), text: wmText, enabled: true };

    let logo = templateLogo;
    if (!logo && g.imageWatermark.dataUrl) logo = { dataUrl: g.imageWatermark.dataUrl, name: g.imageWatermark.fileName, w: g.imageWatermark.naturalWidth, h: g.imageWatermark.naturalHeight };
    if (logo) {
      g.imageWatermark = {
        ...g.imageWatermark, positionMode: 'relative', ...deepClone(t.image),
        dataUrl: logo.dataUrl, fileName: logo.name || '', naturalWidth: logo.w || 0, naturalHeight: logo.h || 0, enabled: true
      };
      if (templateLogo) await ctx.saveLogoToLibrary(templateLogo);
    }

    g.footer = { ...g.footer, enabled: true, placement: 'footer', creatorName: d.name, handle: t.footerHandle(d) || d.handle, showPageNumbers: true };
    const wantCover = $('chk-template-cover').checked;
    g.cover = {
      ...g.cover,
      enabled: wantCover,
      style: t.coverStyle,
      title: $('txt-template-title').value.trim() || g.cover.title,
      author: d.name,
      institute: d.org || d.handle,
      logoDataUrl: logo ? logo.dataUrl : g.cover.logoDataUrl,
      stampWatermark: false
    };
    closeTemplate();
    await ctx.rerenderRail();
    ctx.refresh();
    remember();
    showToast(t.label + ' style applied. You can change anything below.', 'success');
  };

  // ---------- Combine controls ----------
  $('btn-combine-docs').onclick = () => ctx.setCombinedMode(true);
  $('btn-separate-docs').onclick = () => ctx.setCombinedMode(false);

  function sync() {
    syncFooter();
    syncCover();
    syncFlatten();
  }

  return { sync };
}

export async function drawCoverPreview(canvas, appState, zoom, dpr) {
  const cover = appState.globalSettings.cover;
  const size = coverPageSize(appState.globalSettings.cleanup, getTargetPageSizePt);
  const cssW = Math.max(10, Math.round(size.width * zoom));
  const cssH = Math.max(10, Math.round(size.height * zoom));
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  const logo = await loadImageEl(cover.logoDataUrl);
  const ctx = canvas.getContext('2d');
  drawCoverOnCanvas(ctx, size.width, size.height, cover, logo, zoom * dpr);
  return size;
}
