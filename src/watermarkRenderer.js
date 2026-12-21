// Shared watermark geometry + WYSIWYG HTML5 Canvas renderer

export function hexToRgb01(hex) {
  const clean = (hex || '#0F766E').replace('#', '').trim();
  const full = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return { r: 0.06, g: 0.46, b: 0.43 };
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255
  };
}

export function getCssFont(wm, fontSizePx) {
  const weight = wm.bold ? '700' : '400';
  const style = wm.italic ? 'italic' : 'normal';
  let family = 'Helvetica, Arial, sans-serif';
  if (wm.fontFamily === 'Times') family = '"Times New Roman", Times, Georgia, serif';
  if (wm.fontFamily === 'Courier') family = '"Courier New", Courier, monospace';
  return `${style} ${weight} ${fontSizePx}px ${family}`;
}

export function computeTextFontSizePt(wm, pageW, pageH) {
  const lines = (wm.text || '').split(/\r?\n/).filter(l => l.length > 0);
  const maxLen = Math.max(1, ...lines.map(l => l.length));
  const lineCount = Math.max(1, lines.length);

  if (wm.scaleMode === 'adaptive') {
    const pad = Math.min(35, Math.max(1, Number(wm.adaptivePadding) || 10)) / 100;
    const availW = pageW * (1 - 2 * pad);
    const availH = pageH * (1 - 2 * pad);
    const byWidth = availW / (maxLen * 0.58);
    const byHeight = (availH * 0.8) / (lineCount * 1.25);
    return Math.max(8, Math.min(200, Math.min(byWidth, byHeight)));
  }
  if (wm.scaleMode === 'relative') {
    const frac = Math.max(0.01, Math.min(1, Number(wm.relativeScale) || 0.085));
    return Math.max(8, Math.min(240, Math.min(pageW, pageH) * frac));
  }
  return Math.max(8, Math.min(240, Number(wm.fontSize) || 48));
}

export function computeImageSizePt(wm, pageW, pageH) {
  const natW = wm.naturalWidth || 200;
  const natH = wm.naturalHeight || 200;
  const aspect = natH / Math.max(1, natW);

  if (wm.scaleMode === 'adaptive') {
    const pad = Math.min(35, Math.max(1, Number(wm.adaptivePadding) || 10)) / 100;
    const availW = pageW * (1 - 2 * pad);
    const availH = pageH * (1 - 2 * pad);
    const scale = Math.min(availW / natW, availH / natH);
    return { width: natW * scale, height: natH * scale };
  }
  if (wm.scaleMode === 'relative') {
    const mult = Math.max(0.02, Math.min(3, Number(wm.relativeScale) || 0.22));
    const w = Math.min(pageW, pageH) * mult;
    return { width: w, height: w * aspect };
  }
  const w = Math.max(10, Math.min(1200, Number(wm.fixedWidth) || 160));
  return { width: w, height: w * aspect };
}

/**
 * Compute watermark center anchor point(s) in top-left PDF point coordinates.
 */
export function computeWatermarkCenters(wm, pageW, pageH, boxW, boxH) {
  if (wm.positionMode === 'tiled') {
    const stepX = Math.max(60, Number(wm.tileSpacingX) || 220);
    const stepY = Math.max(60, Number(wm.tileSpacingY) || 160);
    const centers = [];
    // Offset slightly beyond page edges so rotated tiles cover corners evenly
    for (let row = -1, y = stepY * 0.4; y < pageH + stepY; row++, y += stepY) {
      const stagger = (row % 2 === 0) ? 0 : stepX * 0.5;
      for (let x = -stepX * 0.25 + stagger; x < pageW + stepX; x += stepX) {
        centers.push({ cx: x, cy: y });
      }
    }
    return centers;
  }

  if (wm.positionMode === 'manual') {
    const xOff = Math.max(-1, Math.min(1, Number(wm.xOffset) || 0));
    const yOff = Math.max(-1, Math.min(1, Number(wm.yOffset) || 0));
    return [{
      cx: pageW * (0.5 + xOff * 0.5),
      cy: pageH * (0.5 + yOff * 0.5)
    }];
  }

  // Relative 9-point alignment
  const pad = Math.max(0, Number(wm.edgePadding) || 24);
  const align = wm.alignment || 'center';
  const [vPos, hPos] = align === 'center' ? ['middle', 'center'] : align.split('-');

  let cx = pageW / 2;
  let cy = pageH / 2;

  if (hPos === 'left') cx = pad + boxW / 2;
  else if (hPos === 'right') cx = pageW - pad - boxW / 2;

  if (vPos === 'top') cy = pad + boxH / 2;
  else if (vPos === 'bottom') cy = pageH - pad - boxH / 2;

  return [{ cx, cy }];
}

export function drawWatermarksOnPreviewCanvas(ctx, pageW, pageH, pxPerPt, textWm, imageWm, loadedLogoImg, showGuides, marginPt) {
  // Draw Text Watermark
  if (textWm && textWm.enabled && (textWm.text || '').trim()) {
    const lines = textWm.text.split(/\r?\n/);
    const fontSizePt = computeTextFontSizePt(textWm, pageW, pageH);
    const fontSizePx = fontSizePt * pxPerPt;
    const lineHeightPt = fontSizePt * 1.22;

    ctx.save();
    ctx.font = getCssFont(textWm, fontSizePx);
    const maxLineW = Math.max(1, ...lines.map(l => ctx.measureText(l).width)) / pxPerPt;
    const boxH = lines.length * lineHeightPt;
    const centers = computeWatermarkCenters(textWm, pageW, pageH, maxLineW, boxH);

    ctx.fillStyle = textWm.color || '#0F766E';
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(textWm.opacity) ?? 0.25));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const rad = ((Number(textWm.rotation) || 0) * Math.PI) / 180;

    for (const { cx, cy } of centers) {
      ctx.save();
      ctx.translate(cx * pxPerPt, cy * pxPerPt);
      ctx.rotate(rad);
      const startY = -((lines.length - 1) * lineHeightPt * pxPerPt) / 2;
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], 0, startY + i * lineHeightPt * pxPerPt);
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // Draw Image Watermark
  if (imageWm && imageWm.enabled && loadedLogoImg && loadedLogoImg.complete && loadedLogoImg.naturalWidth > 0) {
    const wmWithDims = {
      ...imageWm,
      naturalWidth: loadedLogoImg.naturalWidth,
      naturalHeight: loadedLogoImg.naturalHeight
    };
    const { width: wPt, height: hPt } = computeImageSizePt(wmWithDims, pageW, pageH);
    const centers = computeWatermarkCenters(wmWithDims, pageW, pageH, wPt, hPt);
    const rad = ((Number(imageWm.rotation) || 0) * Math.PI) / 180;

    ctx.save();
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(imageWm.opacity) ?? 0.35));
    for (const { cx, cy } of centers) {
      ctx.save();
      ctx.translate(cx * pxPerPt, cy * pxPerPt);
      ctx.rotate(rad);
      ctx.drawImage(
        loadedLogoImg,
        (-wPt / 2) * pxPerPt,
        (-hPt / 2) * pxPerPt,
        wPt * pxPerPt,
        hPt * pxPerPt
      );
      ctx.restore();
    }
    ctx.restore();
  }

  // Optional alignment guides (crosshair + margin box)
  if (showGuides) {
    const wPx = pageW * pxPerPt;
    const hPx = pageH * pxPerPt;
    const mPx = (marginPt || 0) * pxPerPt;
    ctx.save();
    ctx.strokeStyle = 'rgba(15, 118, 110, 0.42)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 4]);
    // Margin rectangle
    if (mPx > 0) {
      ctx.strokeRect(mPx, mPx, Math.max(1, wPx - 2 * mPx), Math.max(1, hPx - 2 * mPx));
    }
    // Center crosshair
    ctx.beginPath();
    ctx.moveTo(wPx / 2, 0);
    ctx.lineTo(wPx / 2, hPx);
    ctx.moveTo(0, hPx / 2);
    ctx.lineTo(wPx, hPx / 2);
    ctx.stroke();
    ctx.restore();
  }
}
