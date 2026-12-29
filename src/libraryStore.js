// On-device storage for the Saved Logos library, named presets and last-used settings.
import {
  createDefaultFooter,
  createDefaultCover
} from './shareExtras.js';
import {
  STORAGE_KEYS,
  createDefaultCleanup,
  createDefaultTextWatermark,
  createDefaultImageWatermark
} from './state.js';

const DB_NAME = 'pdf-notes-studio-library';
const STORES = ['logos', 'texts', 'presets', 'meta'];
let dbPromise = null;

export function newLogoId() {
  return 'logo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try {
        if (!window.indexedDB) throw new Error('This browser does not provide IndexedDB storage.');
        req = window.indexedDB.open(DB_NAME, 1);
      } catch (e) {
        reject(e);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('logos')) db.createObjectStore('logos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('texts')) db.createObjectStore('texts', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('presets')) db.createObjectStore('presets', { keyPath: 'name' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbPromise = null; };
        db.onclose = () => { dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('Could not open browser storage.'));
      req.onblocked = () => reject(new Error('Browser storage is blocked by another open tab. Close other PDF Notes Studio tabs and reload.'));
    }).catch(e => {
      dbPromise = null;
      throw e;
    });
  }
  return dbPromise;
}

// Runs a read-modify-write operation atomically. The work callback must be synchronous.
async function mutate(work, mode = 'readwrite') {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let t;
    let failure = null;
    let result;
    try {
      t = db.transaction(STORES, mode);
    } catch (e) {
      reject(e);
      return;
    }
    const data = {};
    let remaining = STORES.length;
    const fail = (e) => {
      failure = e;
      try { t.abort(); } catch { reject(e); }
    };
    t.oncomplete = () => resolve(result);
    t.onabort = () => reject(failure || t.error || new Error('Saving to browser storage was aborted.'));
    t.onerror = (e) => {
      if (!failure && e.target?.error) failure = e.target.error;
    };
    try {
      STORES.forEach(name => {
        const req = t.objectStore(name).getAll();
        req.onsuccess = () => {
          data[name] = req.result;
          remaining -= 1;
          if (remaining === 0) {
            try {
              const changes = work(data) || {};
              const apply = (store, action) => {
                const s = t.objectStore(store);
                                (action?.delete || []).forEach(k => s.delete(k));
                (action?.put || []).forEach(v => s.put(v));
              };
              if (mode === 'readwrite') STORES.forEach(n => apply(n, changes[n]));
              result = changes.result;
            } catch (e) {
              fail(e);
            }
          }
        };
      });
    } catch (e) {
      fail(e);
    }
  });
}

function presetKindSafe(p) { return p?.kind === 'text' || p?.kind === 'image' ? p.kind : 'both'; }

function normalizeSettings(value = {}, imageOverride) {
  const image = imageOverride || value?.imageWatermark || {};
  const imageWatermark = { ...createDefaultImageWatermark(), ...image };
  if (!imageWatermark.dataUrl) {
    imageWatermark.dataUrl = '';
    imageWatermark.fileName = '';
  }
  return {
    cleanup: { ...createDefaultCleanup(), ...(value?.cleanup || {}) },
    textWatermark: { ...createDefaultTextWatermark(), ...(value?.textWatermark || {}) },
    imageWatermark,
    footer: { ...createDefaultFooter(), ...(value?.footer || {}) },
    cover: { ...createDefaultCover(), ...(value?.cover || {}) }
  };
}

export { normalizeSettings };

function readLegacy() {
  const legacy = { raw: {}, logo: null, presets: [], last: null, warnings: [], removable: [] };
  for (const key of [STORAGE_KEYS.LOGO, STORAGE_KEYS.PRESETS, STORAGE_KEYS.LAST_SETTINGS]) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch (e) {
      legacy.warnings.push('Older browser storage could not be read: ' + describeStorageError(e));
      continue;
    }
    if (raw === null) continue;
    legacy.raw[key] = raw;
    try {
      const parsed = JSON.parse(raw);
      if (key === STORAGE_KEYS.PRESETS) {
        if (!Array.isArray(parsed)) throw new Error('invalid preset list');
        if (parsed.some(p => !p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name)) {
          throw new Error('invalid preset');
        }
        legacy.presets = parsed;
      } else if (key === STORAGE_KEYS.LOGO) {
        if (parsed && typeof parsed === 'object' && parsed.dataUrl) legacy.logo = parsed;
        else if (parsed) throw new Error('invalid logo');
      } else if (parsed && typeof parsed === 'object') {
        legacy.last = parsed;
      }
      legacy.removable.push(key);
    } catch (e) {
      legacy.warnings.push('Some older saved data could not be read and was left untouched.');
    }
  }
  return legacy;
}

function snapshot(data) {
  const logos = [...data.logos].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const presets = [...data.presets].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const texts = [...(data.texts || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const last = data.meta.find(m => m.key === 'last')?.value || null;
  return { logos, texts, presets, last };
}

export async function initLibrary() {
  const legacy = readLegacy();
  let legacyAlreadyMigrated = false;
  try { legacyAlreadyMigrated = localStorage.getItem('pns_library_migrated_v1') === '1'; } catch { /* ignore */ }
  const legacyToRemove = [...legacy.removable];
  if (legacyAlreadyMigrated) {
    legacy.logo = null; legacy.presets = []; legacy.last = null;
    legacy.removable = [];
  }
  try {
    const result = await mutate(data => {
      const logos = [...data.logos];
      const presets = [...data.presets];
      const legacyFix = { presets: [], meta: [] };
      const missingEnabled = (tw) => !tw || typeof tw.enabled !== 'boolean';
      for (const pr of presets) {
        if (presetKindSafe(pr) !== 'image' && missingEnabled(pr.textWatermark)) {
          const fixed = { ...pr, textWatermark: { ...(pr.textWatermark || {}), enabled: true } };
          presets[presets.indexOf(pr)] = fixed;
          legacyFix.presets.push(fixed);
        }
      }
      const storedLast = data.meta.find(m => m.key === 'last');
      if (storedLast?.value && missingEnabled(storedLast.value.textWatermark)) {
        legacyFix.meta.push({ key: 'last', value: { ...storedLast.value, textWatermark: { ...(storedLast.value.textWatermark || {}), enabled: true } } });
      }
      // Older versions had the text watermark on by default. Keep that for people
      // who already used the app, so their pages don't change.
      const keepLegacyText = (obj) => {
        if (obj && obj.textWatermark && typeof obj.textWatermark.enabled !== 'boolean') {
          obj.textWatermark = { ...obj.textWatermark, enabled: true };
        } else if (obj && !obj.textWatermark) {
          obj.textWatermark = { enabled: true };
        }
        return obj;
      };
      const addedLogos = [];
      const addedPresets = [];
      let last = (legacyFix.meta[0]?.value) || data.meta.find(m => m.key === 'last')?.value || null;
      const hadLast = Boolean(last);

      const addLogo = (img) => {
        if (!img?.dataUrl) return null;
        const existing = logos.find(l => l.dataUrl === img.dataUrl);
        if (existing) return existing;
        const logo = {
          id: newLogoId(),
          name: img.fileName || 'Saved logo',
          dataUrl: img.dataUrl,
          naturalWidth: img.naturalWidth || 0,
          naturalHeight: img.naturalHeight || 0,
          order: logos.reduce((m, l) => Math.max(m, l.order ?? 0), 0) + 1
        };
        logos.push(logo);
        addedLogos.push(logo);
        return logo;
      };

      let legacyLogo = null;
      if (legacy.logo) legacyLogo = addLogo(legacy.logo);

      // Keep the old display order: new presets are placed first.
      const existingNames = new Set(presets.map(p => p.name));
      const prepared = [];
      for (const old of legacy.presets) {
        addLogo(old.imageWatermark);
        let name = old.name;
        let suffix = 2;
        while (existingNames.has(name)) name = old.name + ' (previous ' + (suffix++) + ')';
        existingNames.add(name);
        keepLegacyText(old);
        prepared.push({ ...old, name, ...normalizeSettings(old) });
      }
      let first = presets.reduce((m, p) => Math.min(m, p.order ?? 0), 0) - prepared.length;
      for (const p of prepared) {
        const saved = { ...p, order: first++ };
        presets.push(saved);
        addedPresets.push(saved);
      }

      if (legacy.last) keepLegacyText(legacy.last);
      if (!hadLast && (legacy.last || legacy.logo)) {
        if (legacy.logo) {
          const img = {
            ...createDefaultImageWatermark(),
            ...legacy.logo,
            fileName: legacy.logo.fileName || legacyLogo.name,
            enabled: typeof legacy.logo.enabled === 'boolean' ? legacy.logo.enabled : true
          };
          last = normalizeSettings(legacy.last || {}, img);
        } else {
          last = normalizeSettings(legacy.last);
        }
      }

      const metaPut = [];
      if (legacy.removable.length) {
        metaPut.push({ key: 'migration-v1', migratedAt: Date.now() });
      }
      if (!hadLast && last) metaPut.push({ key: 'last', value: last });

      return {
        logos: { put: addedLogos },
        presets: { put: [...addedPresets, ...legacyFix.presets] },
        meta: { put: [...metaPut, ...legacyFix.meta] },
        result: snapshot({ logos, texts: data.texts, presets, meta: last ? [{ key: 'last', value: last }] : (legacyFix.meta.length ? legacyFix.meta : data.meta) })
      };
    });

    // The IndexedDB transaction committed successfully; only now remove the old copies.
    // Don't remove legacy data that could not be parsed.
    // If removal fails, keep a marker so the next start doesn't import deleted items again.
    const cleanupFailed = [];
    for (const key of legacyToRemove) {
      try {
        if (localStorage.getItem(key) === legacy.raw[key]) localStorage.removeItem(key);
      } catch {
        cleanupFailed.push(key);
      }
    }
    try {
      if (cleanupFailed.length) localStorage.setItem('pns_library_migrated_v1', '1');
      else if (legacyAlreadyMigrated) localStorage.removeItem('pns_library_migrated_v1');
    } catch { /* ignore */ }
    return { ...result, available: true, warnings: [...new Set(legacy.warnings)] };
  } catch (e) {
    // Still show legacy items for this session; never remove them after a failure.
    const logos = [];
    for (const img of [legacy.logo, ...legacy.presets.map(p => p.imageWatermark)]) {
      if (img?.dataUrl && !logos.some(l => l.dataUrl === img.dataUrl)) {
        logos.push({
          id: newLogoId(),
          name: img.fileName || 'Saved logo',
          dataUrl: img.dataUrl,
          naturalWidth: img.naturalWidth || 0,
          naturalHeight: img.naturalHeight || 0,
          order: logos.length + 1
        });
      }
    }
    const last = legacy.logo
      ? normalizeSettings(legacy.last || {}, {
          ...createDefaultImageWatermark(),
          ...legacy.logo,
          enabled: typeof legacy.logo.enabled === 'boolean' ? legacy.logo.enabled : true
        })
      : (legacy.last ? normalizeSettings(legacy.last) : null);
    return {
      logos,
      texts: [],
      presets: legacy.presets.map(p => ({ ...p, ...normalizeSettings(p) })),
      last,
      available: false,
      warnings: [
        ...new Set(legacy.warnings),
        'Could not open saved logos and presets in this browser. ' + describeStorageError(e) +
        ' Your previous saved data has not been removed.'
      ]
    };
  }
}

export async function addLibraryLogos(items) {
  return mutate(data => {
    const logos = [...data.logos];
    const put = [];
    const selected = [];
    for (const item of items) {
      const existing = logos.find(l => l.dataUrl === item.dataUrl);
      if (existing) { selected.push(existing); continue; }
      const logo = {
        ...item,
        id: newLogoId(),
        order: logos.reduce((m, l) => Math.max(m, l.order ?? 0), 0) + 1
      };
      logos.push(logo);
      put.push(logo);
      selected.push(logo);
    }
    return { logos: { put }, result: { ...snapshot({ ...data, logos }), selected } };
  });
}

export async function renameLibraryLogo(id, name) {
  return mutate(data => {
    const logo = data.logos.find(l => l.id === id);
    if (!logo) throw new Error('This logo no longer exists in Saved Logos.');
    const updated = { ...logo, name };
    const logos = data.logos.map(l => l.id === id ? updated : l);
    return { logos: { put: [updated] }, result: snapshot({ ...data, logos }) };
  });
}

export async function deleteLibraryLogo(id) {
  return mutate(data => {
    const logos = data.logos.filter(l => l.id !== id);
    return { logos: { delete: [id] }, result: snapshot({ ...data, logos }) };
  });
}

export function presetKind(p) {
  return p?.kind === 'text' || p?.kind === 'image' ? p.kind : 'both';
}

export async function storePreset(name, settings, mustExist = false, kind = 'both') {
  return mutate(data => {
    const existing = data.presets.find(p => p.name === name);
    if (mustExist && !existing) throw new Error('This preset no longer exists.');
    const order = existing
      ? existing.order
      : data.presets.reduce((m, p) => Math.min(m, p.order ?? 0), 0) - 1;
    const normalized = JSON.parse(JSON.stringify(normalizeSettings(settings)));
    let content = normalized;
    if (kind === 'text') content = { textWatermark: { ...normalized.textWatermark, enabled: true } };
    if (kind === 'image') content = { imageWatermark: { ...normalized.imageWatermark, enabled: true } };
    const preset = { name, kind, ...content, order, savedAt: Date.now() };
    const presets = existing
      ? data.presets.map(p => p.name === name ? preset : p)
      : [preset, ...data.presets];
    return {
      presets: { put: [preset] },
      result: { ...snapshot({ ...data, presets }), overwritten: Boolean(existing) }
    };
  });
}

export async function storeTextWatermark(name, settings, id = null) {
  return mutate(data => {
    const existing = id
      ? data.texts.find(t => t.id === id)
      : data.texts.find(t => t.name === name);
    if (id && !existing) throw new Error('This saved text no longer exists.');
    const text = {
      id: existing?.id || ('text-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)),
      name: existing && id ? existing.name : name,
      settings: { ...createDefaultTextWatermark(), ...JSON.parse(JSON.stringify(settings)), enabled: true },
      order: existing ? existing.order : data.texts.reduce((m, t) => Math.max(m, t.order ?? 0), 0) + 1
    };
    const texts = existing ? data.texts.map(t => t.id === existing.id ? text : t) : [...data.texts, text];
    return { texts: { put: [text] }, result: { ...snapshot({ ...data, texts }), overwritten: Boolean(existing) } };
  });
}

export async function renameTextWatermark(id, name) {
  return mutate(data => {
    const text = data.texts.find(t => t.id === id);
    if (!text) throw new Error('This saved text no longer exists.');
    if (data.texts.some(t => t.id !== id && t.name === name)) throw new Error('Another saved text already has that name.');
    const updated = { ...text, name };
    return {
      texts: { put: [updated] },
      result: snapshot({ ...data, texts: data.texts.map(t => t.id === id ? updated : t) })
    };
  });
}

export async function deleteTextWatermark(id) {
  return mutate(data => ({
    texts: { delete: [id] },
    result: snapshot({ ...data, texts: data.texts.filter(t => t.id !== id) })
  }));
}

export async function storeLogoSettings(id, settings) {
  return mutate(data => {
    const logo = data.logos.find(l => l.id === id);
    if (!logo) throw new Error('This logo no longer exists in Saved Logos.');
    const updated = { ...logo };
    if (settings) {
      const { dataUrl, fileName, naturalWidth, naturalHeight, ...rest } = settings;
      updated.settings = { ...rest, enabled: true };
    } else {
      delete updated.settings;
    }
    return {
      logos: { put: [updated] },
      result: snapshot({ ...data, logos: data.logos.map(l => l.id === id ? updated : l) })
    };
  });
}

export async function removePreset(name) {
  return mutate(data => ({
    presets: { delete: [name] },
    result: snapshot({ ...data, presets: data.presets.filter(p => p.name !== name) })
  }));
}

export async function storeLastSettings(settings) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    let t;
    try {
      t = db.transaction(['meta'], 'readwrite');
      t.objectStore('meta').put({ key: 'last', value: normalizeSettings(settings) });
      t.oncomplete = () => resolve();
      t.onabort = () => reject(t.error || new Error('Saving current settings was aborted.'));
      t.onerror = () => { /* onabort reports the failure */ };
    } catch (e) {
      reject(e);
    }
  });
}

export function describeStorageError(e) {
  if (e?.name === 'QuotaExceededError') {
    return 'Browser storage is full. Delete unused logos or presets, or free up device storage, and try again.';
  }
  const msg = e?.message || String(e || 'Unknown error');
  return msg.endsWith('.') ? msg : msg + '.';
}

export async function readLibrary() {
  return mutate(data => ({ result: snapshot(data) }), 'readonly');
}

export async function renamePreset(oldName, name) {
  return mutate(data => {
    const p = data.presets.find(x => x.name === oldName);
    if (!p) throw new Error('This saved item no longer exists.');
    if (oldName !== name && data.presets.some(x => x.name === name)) throw new Error('Another preset already has that name.');
    const updated = { ...p, name };
    return {
      presets: { delete: oldName === name ? [] : [oldName], put: [updated] },
      result: snapshot({ ...data, presets: data.presets.map(x => x.name === oldName ? updated : x) })
    };
  });
}
