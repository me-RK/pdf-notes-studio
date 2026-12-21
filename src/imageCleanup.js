// Scan enhancement & crop pipeline (runs on HTML5 Canvas for both preview & export)

export function isCleanupActive(cleanup) {
  if (!cleanup) return false;
  return (
    cleanup.brightness !== 0 ||
    cleanup.contrast !== 0 ||
    cleanup.whitenThreshold > 0 ||
    cleanup.grayscale ||
    cleanup.blueBoost ||
    cleanup.crispBW ||
    cleanup.cropTop > 0 ||
    cleanup.cropRight > 0 ||
    cleanup.cropBottom > 0 ||
    cleanup.cropLeft > 0
  );
}

export function cropCanvas(sourceCanvas, cleanup) {
  const top = Math.min(35, Math.max(0, Number(cleanup.cropTop) || 0)) / 100;
  const right = Math.min(35, Math.max(0, Number(cleanup.cropRight) || 0)) / 100;
  const bottom = Math.min(35, Math.max(0, Number(cleanup.cropBottom) || 0)) / 100;
  const left = Math.min(35, Math.max(0, Number(cleanup.cropLeft) || 0)) / 100;

  if (top === 0 && right === 0 && bottom === 0 && left === 0) {
    return sourceCanvas;
  }

  const sx = Math.round(sourceCanvas.width * left);
  const sy = Math.round(sourceCanvas.height * top);
  const sw = Math.max(10, Math.round(sourceCanvas.width * (1 - left - right)));
  const sh = Math.max(10, Math.round(sourceCanvas.height * (1 - top - bottom)));

  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

export function enhanceCanvas(sourceCanvas, cleanup) {
  const cropped = cropCanvas(sourceCanvas, cleanup);
  const hasPixelOps =
    (cleanup.brightness || 0) !== 0 ||
    (cleanup.contrast || 0) !== 0 ||
    (cleanup.whitenThreshold || 0) > 0 ||
    cleanup.grayscale ||
    cleanup.blueBoost ||
    cleanup.crispBW;

  if (!hasPixelOps) return cropped;

  const out = document.createElement('canvas');
  out.width = cropped.width;
  out.height = cropped.height;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(cropped, 0, 0);

  const imgData = ctx.getImageData(0, 0, out.width, out.height);
  const d = imgData.data;

  const brightness = (Number(cleanup.brightness) || 0) * 2.55; // -100..100 -> -255..255
  const contrastVal = Number(cleanup.contrast) || 0;          // -100..100
  const contrastFactor = (259 * (contrastVal * 2.55 + 255)) / (255 * (259 - contrastVal * 2.55));
  const whiten = Number(cleanup.whitenThreshold) || 0;        // 0 (off) or 140..250
  const grayscale = Boolean(cleanup.grayscale);
  const blueBoost = Boolean(cleanup.blueBoost);
  const crispBW = Boolean(cleanup.crispBW);

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    // Apply brightness & contrast
    r = contrastFactor * (r - 128) + 128 + brightness;
    g = contrastFactor * (g - 128) + 128 + brightness;
    b = contrastFactor * (b - 128) + 128 + brightness;

    r = r < 0 ? 0 : r > 255 ? 255 : r;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    b = b < 0 ? 0 : b > 255 ? 255 : b;

    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    // Background whiten: push near-white paper/shadows smoothly to pure white
    if (whiten > 0) {
      if (lum >= whiten) {
        r = 255;
        g = 255;
        b = 255;
      } else if (lum >= whiten - 24) {
        const t = (lum - (whiten - 24)) / 24;
        r = r + (255 - r) * t * 0.75;
        g = g + (255 - g) * t * 0.75;
        b = b + (255 - b) * t * 0.75;
      }
    }

    if (blueBoost) {
      // Deepen blue pen strokes while keeping paper clean white
      const blueness = b - (r + g) * 0.5;
      if (blueness > 12 && lum < 235) {
        r = Math.max(0, r * 0.65);
        g = Math.max(0, g * 0.75);
        b = Math.min(255, b * 1.08);
      } else if (lum < 170) {
        // Slightly darken black headings too
        r *= 0.85;
        g *= 0.85;
        b *= 0.85;
      }
    }

    if (crispBW) {
      const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
      // Soft S-curve binarization so handwriting stays anti-aliased, not jagged
      let v;
      if (l2 > 200) v = 255;
      else if (l2 < 115) v = Math.max(0, l2 * 0.45);
      else v = ((l2 - 115) / 85) * 255;
      r = g = b = v;
    } else if (grayscale) {
      const l2 = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = l2;
    }

    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }

  ctx.putImageData(imgData, 0, 0);
  return out;
}

export function composeNormalizedPageCanvas(sourceCanvas, targetWidthPt, targetHeightPt, marginPt, pixelsPerPt) {
  const outW = Math.max(1, Math.round(targetWidthPt * pixelsPerPt));
  const outH = Math.max(1, Math.round(targetHeightPt * pixelsPerPt));
  const marginPx = Math.max(0, Math.round(marginPt * pixelsPerPt));

  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);

  const availW = Math.max(10, outW - 2 * marginPx);
  const availH = Math.max(10, outH - 2 * marginPx);
  const scale = Math.min(availW / sourceCanvas.width, availH / sourceCanvas.height);
  const drawW = sourceCanvas.width * scale;
  const drawH = sourceCanvas.height * scale;
  const dx = marginPx + (availW - drawW) / 2;
  const dy = marginPx + (availH - drawH) / 2;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, dx, dy, drawW, drawH);

  return out;
}
