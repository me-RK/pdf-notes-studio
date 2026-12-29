import {
  initLibrary, addLibraryLogos, renameLibraryLogo, deleteLibraryLogo,
  storePreset, storeTextWatermark, renameTextWatermark, deleteTextWatermark,
  storeLogoSettings, removePreset, renamePreset, storeLastSettings,
  describeStorageError, normalizeSettings, presetKind
} from './libraryStore.js';
import { createDefaultImageWatermark, createDefaultTextWatermark, deepClone } from './state.js';

const $ = id => document.getElementById(id);

function el(tag, cls, content) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (content !== undefined) n.textContent = content;
  return n;
}
function button(label, cls, fn, title) {
  const b = el('button', cls, label);
  b.type = 'button';
  if (title) { b.title = title; b.setAttribute('aria-label', title); }
  if (fn) b.addEventListener('click', fn);
  return b;
}
function decode(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be opened.'));
    img.src = dataUrl;
  });
}
function readFile(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Could not read "' + file.name + '".'));
    r.readAsDataURL(file);
  });
}

export function initWatermarkLibrary(ctx) {
  const { appState, showToast } = ctx;
  let lib = { logos: [], texts: [], presets: [] };
  let ready = false;
  let storageAvailable = true;
  let filter = 'all';
  let editor = null; // { key, mode: 'rename' | 'delete' }
  let timer = null;
  let pending = null;
  let lastError = '';
  let returnFocus = null;
  let uploadQueue = Promise.resolve();
  let saveChain = Promise.resolve();

  const setLib = result => {
    lib = { logos: result.logos || [], texts: result.texts || [], presets: result.presets || [] };
    render();
  };

  function showStorageError(message) {
    lastError = message;
    for (const id of ['library-storage-error', 'my-saved-error']) {
      $(id).textContent = message;
      $(id).classList.toggle('hidden', !message);
    }
  }
  function failure(prefix, e) {
    const msg = prefix + ' ' + describeStorageError(e);
    showStorageError(msg);
    showToast(msg, 'error');
    return msg;
  }

  async function ensureStorage() {
    await readyPromise;
    if (!storageAvailable) {
      // Retry migration before allowing any new writes, so legacy data is never skipped.
      const res = await initLibrary();
      if (!res.available) throw new Error(res.warnings.join(' ') || 'Browser storage is unavailable.');
      storageAvailable = true;
      setLib(res);
      showStorageError(res.warnings.join(' '));
    }
  }

  async function operation(prefix, fn) {
    try {
      await ensureStorage();
      const result = await fn();
      if (result?.logos) setLib(result);
      showStorageError('');
      return result || true;
    } catch (e) {
      failure(prefix, e);
      return null;
    }
  }

  const withShare = (s) => ({ ...s, footer: appState.globalSettings.footer, cover: appState.globalSettings.cover });

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!ready || !pending) return saveChain;
    const value = { ...pending, footer: appState.globalSettings.footer, cover: appState.globalSettings.cover };
    pending = null;
    saveChain = saveChain.then(async () => {
      try {
        if (!storageAvailable) throw new Error('Browser storage is unavailable.');
        await storeLastSettings(value);
      } catch (e) {
        const msg = 'Your current settings could not be remembered. ' + describeStorageError(e);
        if (lastError !== msg) {
          showStorageError(msg);
          showToast(msg, 'error');
        }
      }
    });
    return saveChain;
  }

  function remember(settings = ctx.getActiveSettings(), immediate = false) {
    pending = { ...settings, cleanup: { ...settings.cleanup }, textWatermark: { ...settings.textWatermark }, imageWatermark: { ...settings.imageWatermark } };
    // Keep references to the live settings object so later edits are included before flushing.
    pending = settings;
    clearTimeout(timer);
    if (!ready) return;
    if (immediate) flush();
    else timer = setTimeout(flush, 250);
  }

  function changed(settings = ctx.getActiveSettings(), immediate = false) {
    ctx.sync();
    ctx.preview();
    remember(settings, immediate);
  }

  function applyLogo(logo, restore = true) {
    const target = ctx.getActiveSettings();
    const iw = target.imageWatermark;
    if (restore && logo.settings && $('chk-restore-logo-settings').checked) {
      target.imageWatermark = {
        ...createDefaultImageWatermark(),
        ...deepClone(logo.settings),
        dataUrl: logo.dataUrl,
        fileName: logo.name,
        naturalWidth: logo.naturalWidth || 0,
        naturalHeight: logo.naturalHeight || 0,
        enabled: true
      };
    } else {
      iw.dataUrl = logo.dataUrl;
      iw.fileName = logo.name;
      iw.naturalWidth = logo.naturalWidth || 0;
      iw.naturalHeight = logo.naturalHeight || 0;
      iw.enabled = true;
    }
    if (target !== appState.globalSettings) {
      appState.globalSettings.imageWatermark = deepClone(target.imageWatermark);
    }
    changed(target, true);
  }

  async function applyEntry(entry, close = false) {
    const target = ctx.getActiveSettings();
    if (entry.type === 'logo') {
      applyLogo(entry.item);
      ctx.showSubpanel('image');
    } else if (entry.type === 'text') {
      target.textWatermark = { ...createDefaultTextWatermark(), ...deepClone(entry.item.settings), enabled: true };
      ctx.showSubpanel('text');
      changed(target, true);
    } else {
      const p = entry.item;
      const kind = presetKind(p);
      const full = normalizeSettings(deepClone(p));
      if (kind === 'both') {
        target.cleanup = full.cleanup;
        target.textWatermark = full.textWatermark;
        target.imageWatermark = full.imageWatermark;
        if (full.footer) target.footer = full.footer;
        if (full.cover) target.cover = full.cover;
      } else if (kind === 'text') {
        target.textWatermark = full.textWatermark;
        ctx.showSubpanel('text');
      } else if (kind === 'image') {
        target.imageWatermark = full.imageWatermark;
        ctx.showSubpanel('image');
      }
      changed(target, true);
      if (kind === 'both') ctx.fitZoom();
    }
    await ctx.waitForLogo();
    if (close) closeDialogs();
    showToast('Applied "' + entry.item.name + '".', 'success');
  }

  function entries() {
    return [
      ...lib.presets.map(item => ({ type: 'preset', key: 'preset:' + item.name, item })),
      ...lib.texts.map(item => ({ type: 'text', key: 'text:' + item.id, item })),
      ...lib.logos.map(item => ({ type: 'logo', key: 'logo:' + item.id, item }))
    ];
  }
  function category(e) {
    if (e.type === 'logo') return 'logos';
    if (e.type === 'text') return 'texts';
    const k = presetKind(e.item);
    return k === 'text' ? 'texts' : k === 'image' ? 'logos' : 'presets';
  }

  function entryDetails(e) {
    const p = e.item;
    if (e.type === 'logo') {
      return { badge: 'Image', image: p.dataUrl, desc: p.settings ? 'Logo with remembered settings' : 'Logo', text: '' };
    }
    if (e.type === 'text') {
      return { badge: 'Text', image: '', desc: 'Text watermark', text: p.settings.text, style: p.settings };
    }
    const k = presetKind(p);
    if (k === 'text') {
      return { badge: 'Text', image: '', desc: 'Text watermark', text: p.textWatermark?.text || '', style: p.textWatermark };
    }
    if (k === 'image') {
      return { badge: 'Image', image: p.imageWatermark?.dataUrl || '', desc: 'Image watermark and its settings', text: '' };
    }
    const tw = p.textWatermark || {};
    const iw = p.imageWatermark || {};
    const parts = [];
    parts.push('Text: ' + (tw.enabled ? (tw.text || '(empty)') : 'off'));
    parts.push('Image: ' + (iw.dataUrl ? (iw.enabled ? (iw.fileName || 'on') : 'off') : 'none'));
    return {
      badge: 'Text + Image',
      image: iw.dataUrl || '',
      desc: parts.join(' · ') + ' · Cleanup',
      text: tw.enabled ? tw.text : '',
      style: tw
    };
  }

  function thumbnail(e, d) {
    const box = el('span', 'lib-thumb');
    if (d.image) {
      const img = el('img');
      img.src = d.image;
      img.alt = '';
      box.append(img);
    } else if (d.style) {
      const t = el('span', 'lib-text-thumb', d.text || 'Text');
      t.style.color = d.style.color || '#0f766e';
      t.style.fontWeight = d.style.bold ? '700' : '500';
      t.style.fontStyle = d.style.italic ? 'italic' : 'normal';
      t.style.fontFamily = d.style.fontFamily === 'Times' ? 'serif' : d.style.fontFamily === 'Courier' ? 'monospace' : 'sans-serif';
      box.append(t);
    } else {
      box.append(el('span', 'lib-no-image', 'No image'));
    }
    return box;
  }

  function logoUsers(logo) {
    return lib.presets.filter(p => p.imageWatermark?.dataUrl === logo.dataUrl);
  }

  function isActive(e) {
    const s = ctx.getActiveSettings();
    if (e.type === 'logo') return Boolean(s.imageWatermark.enabled && s.imageWatermark.dataUrl === e.item.dataUrl);
    return false;
  }

  async function rename(e, name) {
    let res;
    if (e.type === 'logo') res = await renameLibraryLogo(e.item.id, name);
    else if (e.type === 'text') res = await renameTextWatermark(e.item.id, name);
    else res = await renamePreset(e.item.name, name);
    if (e.type === 'logo') {
      const all = [appState.globalSettings, ...Object.values(appState.pageOverrides)];
      let hit = false;
      for (const s of all) {
        if (s.imageWatermark.dataUrl === e.item.dataUrl) { s.imageWatermark.fileName = name; hit = true; }
      }
      if (hit) changed(ctx.getActiveSettings());
    }
    return res;
  }

  function editArea(e) {
    const box = el('div', 'lib-editor');
    if (editor.mode === 'rename') {
      const input = el('input');
      input.type = 'text';
      input.maxLength = 100;
      input.value = e.item.name;
      input.setAttribute('aria-label', 'New name');
      const commit = async () => {
        const name = input.value.trim();
        if (!name) { input.focus(); showToast('Enter a name first.', 'error'); return; }
        const previous = editor;
        editor = null;
        const res = await operation('Could not rename this item.', () => rename(e, name));
        if (!res) editor = previous;
        render();
        if (res) showToast('Renamed to "' + name + '".', 'success');
      };
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); commit(); }
      });
      const row = el('div', 'lib-actions');
      row.append(button('Save', 'btn btn-primary btn-sm', commit));
      row.append(button('Cancel', 'btn btn-ghost btn-sm', () => { editor = null; render(); }));
      box.append(input, row);
      setTimeout(() => { if (input.isConnected && input.offsetParent !== null) { input.focus(); input.select(); } }, 0);
    } else if (editor.mode === 'delete') {
      let msg = 'Delete "' + e.item.name + '" from My saved?';
      if (e.type === 'logo') {
        const users = logoUsers(e.item);
        if (users.length) {
          msg += ' ' + users.length + ' saved preset' + (users.length === 1 ? '' : 's') +
            ' (' + users.map(p => p.name).join(', ') + ') ' +
            (users.length === 1 ? 'uses' : 'use') + ' this logo and will keep ' +
            (users.length === 1 ? 'its' : 'their') + ' own copy.';
        } else {
          msg += ' Any logo currently on your page will stay there until you remove it.';
        }
      } else {
        msg += ' Your current page will not change.';
      }
      box.append(el('p', 'lib-hint', msg));
      const row = el('div', 'lib-actions');
      row.append(button('Delete', 'btn btn-danger btn-sm', async () => {
        const previous = editor;
        editor = null;
        const res = await operation('Could not delete this item.', () => {
          if (e.type === 'logo') return deleteLibraryLogo(e.item.id);
          if (e.type === 'text') return deleteTextWatermark(e.item.id);
          return removePreset(e.item.name);
        });
        if (!res) editor = previous;
        render();
        if (res) showToast('Deleted "' + e.item.name + '".');
      }));
      row.append(button('Cancel', 'btn btn-ghost btn-sm', () => { editor = null; render(); }));
      box.append(row);
    } else if (editor.mode === 'update') {
      box.append(el('p', 'lib-hint', 'Replace "' + e.item.name + '" with your current settings?'));
      const row = el('div', 'lib-actions');
      row.append(button('Update', 'btn btn-primary btn-sm', async () => {
        const current = deepClone(ctx.getActiveSettings());
        let error = '';
        if (e.type === 'logo' && current.imageWatermark.dataUrl !== e.item.dataUrl) error = 'Choose this logo first, then save its settings.';
        if (e.type === 'preset' && presetKind(e.item) === 'image' && !current.imageWatermark.dataUrl) error = 'Choose a logo or image first.';
        if (e.type === 'text' && !current.textWatermark.text.trim()) error = 'Enter some watermark text first.';
        if (error) { showToast(error, 'error'); return; }
        const previous = editor;
        editor = null;
        const res = await operation('Could not update this item.', () => {
          if (e.type === 'logo') return storeLogoSettings(e.item.id, current.imageWatermark);
          if (e.type === 'text') return storeTextWatermark(e.item.name, current.textWatermark, e.item.id);
          if (e.type === 'preset') return storePreset(e.item.name, withShare(current), true, presetKind(e.item));
        });
        if (!res) editor = previous;
        render();
        if (res) showToast('Updated "' + e.item.name + '".', 'success');
      }));
      row.append(button('Cancel', 'btn btn-ghost btn-sm', () => { editor = null; render(); }));
      box.append(row);
    }
    return box;
  }

  function card(e, view) {
    const compactLogo = view === 'image';
    const c = el('div', compactLogo ? 'lib-logo-card' : 'lib-card');
    c.dataset.libraryKey = e.key;
    c.dataset.type = e.type;
    if (isActive(e)) c.classList.add('active');
    const d = entryDetails(e);

    const apply = button('', compactLogo ? 'lib-logo-apply' : 'lib-apply', () => applyEntry(e, view === 'modal'));
    apply.title = 'Use "' + e.item.name + '"';
    apply.setAttribute('aria-label', 'Use "' + e.item.name + '"');
    if (compactLogo) {
      apply.append(thumbnail(e, d), el('span', 'lib-name', e.item.name));
      if (e.item.settings) apply.append(el('span', 'lib-desc', 'Settings remembered'));
    } else {
      const info = el('span', 'lib-info');
      const top = el('span', 'lib-card-top');
      top.append(el('span', 'lib-name', e.item.name), el('span', 'lib-badge ' + d.badge.replace(/\W+/g, '-').toLowerCase(), d.badge));
      info.append(top);
      if (e.type === 'text' || (e.type === 'preset' && presetKind(e.item) === 'text')) {
        info.append(el('span', 'lib-desc', d.text || '(empty text)'));
      } else {
        info.append(el('span', 'lib-desc', d.desc));
      }
      apply.append(thumbnail(e, d), info);
    }
    c.append(apply);

    // Render an inline editor only in the view where the user opened it.
    if (editor?.key === e.key && editor.view === view) {
      c.append(editArea(e));
    } else {
      const actions = el('div', 'lib-actions');
      const open = mode => { editor = { key: e.key, mode, view }; render(); };
      if (!compactLogo) actions.append(button('Use', 'btn btn-secondary btn-sm', () => applyEntry(e, view === 'modal'), 'Use "' + e.item.name + '"'));
      actions.append(button('Rename', 'btn btn-ghost btn-sm', () => open('rename'), 'Rename "' + e.item.name + '"'));
      if (!compactLogo) actions.append(button('Update', 'btn btn-ghost btn-sm', () => open('update'), 'Replace "' + e.item.name + '" with current settings'));
      actions.append(button('Delete', 'btn btn-ghost btn-sm lib-delete', () => open('delete'), 'Delete "' + e.item.name + '"'));
      c.append(actions);
    }
    return c;
  }

  function fill(id, list, view, emptyText) {
    const root = $(id);
    root.replaceChildren();
    if (!list.length) {
      root.append(el('p', 'lib-empty', emptyText));
      return;
    }
    list.forEach(e => root.append(card(e, view)));
  }

  function render() {
    const all = entries();
    $('my-saved-count').textContent = String(all.length);
    $('saved-texts-count').textContent = lib.texts.length ? '(' + lib.texts.length + ')' : '';
    $('saved-logos-count').textContent = String(lib.logos.length);
    fill('saved-logos-list', all.filter(e => e.type === 'logo'), 'image', 'No saved logos yet.');
    const textEntries = all.filter(e => category(e) === 'texts');
    $('saved-texts-count').textContent = textEntries.length ? '(' + textEntries.length + ')' : '';
    fill('saved-texts-list', textEntries, 'text', 'No saved texts yet. Use Save at the top and choose Text only.');
    if (!$('my-saved-modal').classList.contains('hidden')) {
      const shown = filter === 'all' ? all : all.filter(e => category(e) === filter);
      fill('my-saved-list', shown, 'modal', 'Nothing saved here yet. Save your current watermark or upload logos.');
    }
    document.querySelectorAll('#lib-filters [data-filter]').forEach(b => {
      b.classList.toggle('active', b.dataset.filter === filter);
      b.setAttribute('aria-selected', String(b.dataset.filter === filter));
    });
    syncSelection();
  }

  let lastSelection = '';
  function syncSelection(force = false) {
    const iw = ctx.getActiveSettings().imageWatermark;
    const logo = lib.logos.find(l => l.dataUrl && l.dataUrl === iw.dataUrl);
    const key = [iw.dataUrl.length, logo?.id, iw.enabled, Boolean(logo?.settings)].join('|');
    document.querySelectorAll('[data-library-key][data-type="logo"]').forEach(c => {
      const l = lib.logos.find(x => 'logo-' + x.id === c.dataset.libraryKey || 'logo:' + x.id === c.dataset.libraryKey);
      c.classList.toggle('active', Boolean(l && iw.enabled && l.dataUrl === iw.dataUrl));
    });
    if (!force && key === lastSelection) return;
    lastSelection = key;
    const save = $('btn-save-logo-settings');
    save.disabled = !iw.dataUrl;
    save.textContent = iw.dataUrl && !logo ? 'Save this image and settings' : logo?.settings ? 'Update settings for this logo' : 'Save settings to this logo';
    $('btn-forget-logo-settings').classList.toggle('hidden', !logo?.settings);
  }

  function openDialog(id) {
    if ($('save-library-modal').classList.contains('hidden') && $('my-saved-modal').classList.contains('hidden')) {
      returnFocus = document.activeElement;
    }
    $('save-library-modal').classList.add('hidden');
    $('my-saved-modal').classList.add('hidden');
    $(id).classList.remove('hidden');
    editor = null;
    render();
  }
  function closeDialogs() {
    $('save-library-modal').classList.add('hidden');
    $('my-saved-modal').classList.add('hidden');
    editor = null;
    $('my-saved-list').replaceChildren();
    render();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function selectedKind() {
    return document.querySelector('input[name="save-kind"]:checked')?.value || 'both';
  }
  function existingFor(name, kind) {
    if (kind === 'text') return lib.texts.find(t => t.name === name);
    // Image-only and combined presets share the preset names.
    return lib.presets.find(p => p.name === name);
  }
  function updateSaveHint() {
    const name = $('txt-preset-name').value.trim();
    const kind = selectedKind();
    const existing = name ? existingFor(name, kind) : null;
    $('save-library-hint').textContent = existing
      ? '"' + name + '" already exists. Saving will replace it.'
      : 'Saved only on this device. Using an existing name replaces that saved item.';
    $('btn-save-preset').textContent = existing ? 'Replace' : 'Save';
  }
  function openSave() {
    const imageActive = !$('wm-sub-image').classList.contains('hidden');
    const image = ctx.getActiveSettings().imageWatermark;
    document.querySelector('input[name="save-kind"][value="image"]').disabled = !image.dataUrl;
    $('save-library-error').classList.add('hidden');
    // Keep the default as Everything unless the user is editing an image? 
    // Default to everything so existing preset behavior remains familiar.
    const selected = document.querySelector('input[name="save-kind"]:checked');
    if (!selected || selected.disabled) document.querySelector('input[name="save-kind"][value="both"]').checked = true;
    void imageActive;
    updateSaveHint();
    openDialog('save-library-modal');
    setTimeout(() => $('txt-preset-name').focus(), 0);
  }

  $('btn-open-save').onclick = openSave;
  $('btn-open-saved').onclick = () => {
    filter = 'all';
    openDialog('my-saved-modal');
    $('lib-filters').querySelector('button').focus();
  };
  $('btn-saved-new').onclick = openSave;
  $('btn-saved-add-logo').onclick = () => $('input-logo').click();
  $('txt-preset-name').addEventListener('input', updateSaveHint);
  document.querySelectorAll('input[name="save-kind"]').forEach(r => r.addEventListener('change', updateSaveHint));

  document.querySelectorAll('[data-close-library]').forEach(b => b.addEventListener('click', closeDialogs));
  for (const id of ['save-library-modal', 'my-saved-modal']) {
    $(id).addEventListener('click', e => { if (e.target === $(id)) closeDialogs(); });
  }
  document.addEventListener('keydown', e => {
    const modal = ['save-library-modal', 'my-saved-modal'].map($).find(m => !m.classList.contains('hidden'));
    if (!modal) return;
    if (e.key === 'Escape') { e.preventDefault(); closeDialogs(); return; }
    if (e.key === 'Tab') {
      const items = [...modal.querySelectorAll('button, input, select, textarea, summary, [tabindex="0"]')]
        .filter(n => !n.disabled && n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  document.querySelectorAll('#lib-filters [data-filter]').forEach(b => {
    b.onclick = () => { filter = b.dataset.filter; editor = null; render(); };
  });

  $('save-library-form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const name = $('txt-preset-name').value.trim();
    const kind = selectedKind();
    const current = deepClone(ctx.getActiveSettings());
    const err = message => {
      $('save-library-error').textContent = message;
      $('save-library-error').classList.remove('hidden');
    };
    if (!name) { err('Enter a name first.'); $('txt-preset-name').focus(); return; }
    if (kind === 'image' && !current.imageWatermark.dataUrl) { err('Upload or choose a logo or image first.'); return; }
    if (kind === 'text' && !current.textWatermark.text.trim()) { err('Enter some watermark text first.'); return; }

    const btn = $('btn-save-preset');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      await ensureStorage();
      const res = kind === 'text'
        ? await storeTextWatermark(name, current.textWatermark)
        : await storePreset(name, withShare(current), false, kind);
      setLib(res);
      showStorageError('');
      $('txt-preset-name').value = '';
      closeDialogs();
      remember(ctx.getActiveSettings(), true);
      showToast((res.overwritten ? 'Updated "' : 'Saved "') + name + '".', 'success');
    } catch (e) {
      err(failure('Could not save "' + name + '".', e));
    } finally {
      btn.disabled = false;
    }
  });

  $('btn-upload-logo').onclick = () => $('input-logo').click();
  $('input-logo').onchange = e => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    uploadQueue = uploadQueue.then(async () => {
      await readyPromise;
      const valid = [];
      const errors = [];
      for (const file of files) {
        try {
          if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
            throw new Error('"' + file.name + '" is not a PNG, JPG, WebP or GIF image.');
          }
          const dataUrl = await readFile(file);
          const img = await decode(dataUrl);
          valid.push({ name: file.name, dataUrl, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight });
        } catch (err) {
          errors.push(err.message);
        }
      }
      if (errors.length) showToast(errors.join(' '), 'error');
      if (!valid.length) return;

      const res = await operation('Could not save the uploaded logo. You can still use it until you close this page.', () => addLibraryLogos(valid));
      if (res) {
        applyLogo(res.selected[0]);
        showToast(valid.length === 1 ? 'Logo "' + res.selected[0].name + '" saved.' : valid.length + ' logos saved.', 'success');
      } else {
        // Keep upload failure visible even if remembering current settings succeeds.
        const message = lastError;
        const unsaved = valid.filter(v => !lib.logos.some(l => l.dataUrl === v.dataUrl))
          .map((v, i) => ({ ...v, id: 'unsaved-' + Date.now() + '-' + i, unsaved: true }));
        lib.logos.push(...unsaved);
        applyLogo(valid[0], false);
        render();
        showStorageError(message);
      }
    });
  };

  $('btn-clear-logo').onclick = () => {
    const target = ctx.getActiveSettings();
    const targets = target === appState.globalSettings ? [target] : [target, appState.globalSettings];
    for (const t of targets) {
      t.imageWatermark.dataUrl = '';
      t.imageWatermark.fileName = '';
      t.imageWatermark.naturalWidth = 0;
      t.imageWatermark.naturalHeight = 0;
      t.imageWatermark.enabled = false;
    }
    changed(target, true);
  };

  $('btn-save-logo-settings').onclick = async () => {
    const iw = deepClone(ctx.getActiveSettings().imageWatermark);
    if (!iw.dataUrl) return;
    const res = await operation('Could not save this logo’s settings.', async () => {
      let logo = lib.logos.find(l => l.dataUrl === iw.dataUrl && !l.unsaved);
      if (!logo) {
        const added = await addLibraryLogos([{
          name: iw.fileName || 'Logo', dataUrl: iw.dataUrl,
          naturalWidth: iw.naturalWidth, naturalHeight: iw.naturalHeight
        }]);
        logo = added.selected[0];
      }
      return storeLogoSettings(logo.id, iw);
    });
    if (res) showToast('This logo’s settings are saved.', 'success');
  };
  $('btn-forget-logo-settings').onclick = async () => {
    const iw = ctx.getActiveSettings().imageWatermark;
    const logo = lib.logos.find(l => l.dataUrl === iw.dataUrl);
    if (!logo) return;
    const res = await operation('Could not change this logo.', () => storeLogoSettings(logo.id, null));
    if (res) showToast('Logo settings forgotten. The logo is still saved.');
  };

  // Remember edits made in the Cleanup and Watermark panels.
  const track = e => {
    const panel = e.target.closest?.('#tab-cleanup, #tab-watermark');
    if (!panel) return;
    if (e.target.closest('.lib-card, .lib-logo-card, #lib-toolbar, #logo-settings-controls, summary')) return;
    if (e.type === 'click' && !e.target.closest('button')) return;
    if (e.target.closest('#btn-upload-logo, #btn-clear-logo, [data-go]')) return;
    const target = e.target.closest('#btn-apply-cleanup-all') ? appState.globalSettings : ctx.getActiveSettings();
    remember(target);
    setTimeout(() => syncSelection(), 0);
  };
  for (const type of ['input', 'change', 'click']) document.addEventListener(type, track);

  window.addEventListener('pagehide', () => { flush(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  const readyPromise = (async () => {
    const res = await initLibrary();
    storageAvailable = res.available;
    lib = { logos: res.logos || [], texts: res.texts || [], presets: res.presets || [] };
    if (res.warnings.length) showStorageError(res.warnings.join(' '));
    if (res.last && !pending) {
      appState.globalSettings = normalizeSettings(res.last);
    }
    ready = true;
    ctx.sync();
    if (ctx.hasDoc()) ctx.fitZoom();
    render();
    if (pending) flush();
  })();

  return { ready: readyPromise, syncSelection, flush, rememberSettings: () => remember(ctx.getActiveSettings()) };
}
