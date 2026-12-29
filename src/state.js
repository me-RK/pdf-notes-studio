// State defaults, per-page override keys, presets, and localStorage persistence

export const STORAGE_KEYS = {
  PRESETS: 'pns_watermark_presets_v1',
  LOGO: 'pns_watermark_logo_v1',
  OCR_CONFIG: 'pns_ocr_config_v1',
  LAST_SETTINGS: 'pns_last_settings_v1'
};

export const PAGE_SIZES = {
  original: { label: 'Keep Original', width: null, height: null },
  a4_portrait: { label: 'A4 Portrait (210 × 297 mm)', width: 595.28, height: 841.89 },
  a4_landscape: { label: 'A4 Landscape (297 × 210 mm)', width: 841.89, height: 595.28 },
  a4_auto: { label: 'Auto-Orient A4', width: 595.28, height: 841.89 },
  letter_portrait: { label: 'US Letter (8.5 × 11 in)', width: 612, height: 792 }
};

export const ENHANCE_PRESETS = {
  original: {
    label: 'Original',
    brightness: 0,
    contrast: 0,
    whitenThreshold: 0,
    grayscale: false,
    blueBoost: false,
    crispBW: false
  },
  clean_notes: {
    label: 'Clean Notes',
    brightness: 8,
    contrast: 26,
    whitenThreshold: 205,
    grayscale: false,
    blueBoost: false,
    crispBW: false
  },
  crisp_bw: {
    label: 'Crisp B&W',
    brightness: 10,
    contrast: 48,
    whitenThreshold: 195,
    grayscale: true,
    blueBoost: false,
    crispBW: true
  },
  blue_ink: {
    label: 'Blue Ink Boost',
    brightness: 6,
    contrast: 32,
    whitenThreshold: 205,
    grayscale: false,
    blueBoost: true,
    crispBW: false
  }
};

export function createDefaultCleanup() {
  return {
    pageSize: 'a4_portrait',
    marginMm: 10,
    preset: 'clean_notes',
    brightness: 8,
    contrast: 26,
    whitenThreshold: 205,
    grayscale: false,
    blueBoost: false,
    crispBW: false,
    cropTop: 0,
    cropRight: 0,
    cropBottom: 0,
    cropLeft: 0
  };
}

export function createDefaultTextWatermark() {
  return {
    enabled: false, // new users start with no watermark; saved settings keep their own choice
    text: 'CONFIDENTIAL',
    fontFamily: 'Helvetica',
    bold: true,
    italic: false,
    color: '#0F766E',
    opacity: 0.22,
    rotation: -38,
    positionMode: 'relative', // 'relative' | 'manual' | 'tiled'
    alignment: 'center',      // 9-point: top-left, top-center, top-right, middle-left, center, middle-right, bottom-left, bottom-center, bottom-right
    edgePadding: 28,
    xOffset: 0,               // -1.0 to 1.0
    yOffset: 0,               // -1.0 to 1.0
    tileSpacingX: 220,
    tileSpacingY: 160,
    scaleMode: 'relative',    // 'relative' | 'fixed' | 'adaptive'
    relativeScale: 0.085,     // fraction of min(w, h)
    fontSize: 48,             // 8..200 pt
    adaptivePadding: 12       // 1..30 %
  };
}

export function createDefaultImageWatermark() {
  return {
    enabled: false,
    dataUrl: '',
    fileName: '',
    naturalWidth: 0,
    naturalHeight: 0,
    opacity: 0.35,
    rotation: 0,
    positionMode: 'relative', // 'relative' | 'manual' | 'tiled'
    alignment: 'bottom-right',
    edgePadding: 24,
    xOffset: 0,
    yOffset: 0,
    tileSpacingX: 240,
    tileSpacingY: 200,
    scaleMode: 'relative',    // 'relative' | 'fixed' | 'adaptive'
    relativeScale: 0.22,      // 0.02..2.0
    fixedWidth: 160,          // 10..1000 pt
    adaptivePadding: 12       // 1..30 %
  };
}

export const QUICK_WATERMARK_PRESETS = {
  diagonal_center: {
    name: 'Diagonal Center',
    text: {
      enabled: true,
      positionMode: 'relative',
      alignment: 'center',
      rotation: -38,
      opacity: 0.2,
      scaleMode: 'relative',
      relativeScale: 0.095,
      bold: true
    }
  },
  tiled_protection: {
    name: 'Tiled Protection',
    text: {
      enabled: true,
      positionMode: 'tiled',
      rotation: -35,
      opacity: 0.14,
      scaleMode: 'fixed',
      fontSize: 28,
      tileSpacingX: 210,
      tileSpacingY: 150,
      bold: true
    }
  },
  subtle_footer: {
    name: 'Subtle Footer',
    text: {
      enabled: true,
      positionMode: 'relative',
      alignment: 'bottom-center',
      edgePadding: 18,
      rotation: 0,
      opacity: 0.45,
      scaleMode: 'fixed',
      fontSize: 11,
      bold: false
    }
  },
  corner_stamp: {
    name: 'Corner Stamp',
    text: {
      enabled: true,
      positionMode: 'relative',
      alignment: 'top-right',
      edgePadding: 20,
      rotation: 0,
      opacity: 0.65,
      scaleMode: 'fixed',
      fontSize: 14,
      bold: true
    }
  }
};

export function createDefaultOcrConfig() {
  return {
    provider: 'tesseract', // 'tesseract' (free offline, default) | 'gemini' | 'openai'
    providerChosen: false, // true once the user explicitly picks a mode
    geminiModel: 'gemini-3.5-flash-lite',
    geminiCustomModel: '',
    geminiApiKey: '',
    openaiBaseUrl: 'https://openrouter.ai/api/v1',
    openaiModel: 'google/gemini-2.5-flash',
    openaiApiKey: '',
    tesseractLang: 'eng'
  };
}

export function loadOcrConfig() {
  const def = createDefaultOcrConfig();
  let cfg = def;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.OCR_CONFIG);
    if (raw) cfg = { ...def, ...JSON.parse(raw) };
  } catch {
    cfg = def;
  }
  // If an AI provider is selected but has no key saved, fall back to Free Offline OCR
  // so OCR always works in one click.
  if (cfg.provider === 'gemini' && !(cfg.geminiApiKey || '').trim()) cfg.provider = 'tesseract';
  if (cfg.provider === 'openai' && !(cfg.openaiApiKey || '').trim()) cfg.provider = 'tesseract';
  return cfg;
}

export function saveOcrConfig(cfg) {
  try {
    localStorage.setItem(STORAGE_KEYS.OCR_CONFIG, JSON.stringify(cfg));
  } catch {
    // ignore quota errors
  }
}

export function loadSavedPresets() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PRESETS);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function savePresetsList(list) {
  try {
    localStorage.setItem(STORAGE_KEYS.PRESETS, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

export function loadSavedLogo() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LOGO);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveLogoData(logoObj) {
  try {
    if (!logoObj || !logoObj.dataUrl) {
      localStorage.removeItem(STORAGE_KEYS.LOGO);
      return true;
    }
    // Only persist logos <= 1.5 MB data URL
    if (logoObj.dataUrl.length > 1_500_000) return false;
    localStorage.setItem(STORAGE_KEYS.LOGO, JSON.stringify(logoObj));
    return true;
  } catch {
    return false;
  }
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function makePageKey(filePathKey, pageIndex) {
  return `${filePathKey}::page_${pageIndex}`;
}
