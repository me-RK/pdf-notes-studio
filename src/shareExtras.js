// Share-ready extras: creator credit footer / header, cover page, and flattening.

export function createDefaultFooter() {
  return {
    enabled: false,
    placement: 'footer', // 'footer' | 'header'
    creatorName: '',
    handle: '',
    showPageNumbers: true,
    numberOnCover: false,
    color: '#4b5563',
    fontSize: 9
  };
}

export function createDefaultCover() {
  return {
    enabled: false,
    style: 'classic', // 'classic' | 'band' | 'minimal'
    title: '',
    subtitle: '',
    author: '',
    institute: '',
    logoDataUrl: '',
    stampWatermark: false
  };
}

export function createDefaultExportOptions() {
  return { flatten: false };
}

export function footerCreditText(footer) {
  return [footer?.creatorName, footer?.handle].map(s => (s || '').trim()).filter(Boolean).join('  ·  ');
}

export function pageNumberText(n, total) {
  return 'Page ' + n + ' of ' + total;
}

/**
 * Work out the page number shown on a content page.
 * info: { index, total, cover } where index is 0-based among content pages.
 */
export function numberingFor(footer, info) {
  if (!footer?.showPageNumbers || !info) return null;
  if (footer.numberOnCover && info.cover) {
    return { n: info.index + 2, total: info.total + 1 };
  }
  return { n: info.index + 1, total: info.total };
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

/**
 * Draw the credit line on a canvas whose transform maps PDF points to pixels
 * (top-left origin). pageW/pageH in points.
 */
export function drawFooterOnCanvas(ctx, pageW, pageH, footer, info, pxPerPt = 1) {
  if (!footer?.enabled) return;
  const credit = footerCreditText(footer);
  const num = numberingFor(footer, info);
  if (!credit && !num) return;
  const size = Math.max(6, Math.min(20, Number(footer.fontSize) || 9));
  const margin = 28;
  const y = footer.placement === 'header' ? 24 : pageH - 22;
  ctx.save();
  ctx.setTransform(pxPerPt, 0, 0, pxPerPt, 0, 0);
  ctx.strokeStyle = footer.color || '#4b5563';
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 0.6;
  ctx.beginPath();
  const lineY = footer.placement === 'header' ? y + 7 : y - 12;
  ctx.moveTo(margin, lineY);
  ctx.lineTo(pageW - margin, lineY);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = footer.color || '#4b5563';
  ctx.font = size + 'px Helvetica, Arial, sans-serif';
  ctx.textBaseline = 'middle';
  const numText = num ? pageNumberText(num.n, num.total) : '';
  const numW = numText ? ctx.measureText(numText).width : 0;
  if (credit) {
    ctx.textAlign = 'left';
    const avail = pageW - margin * 2 - (numText ? numW + 16 : 0);
    ctx.fillText(fitText(ctx, credit, avail), margin, y);
  }
  if (numText) {
    if (credit) {
      ctx.textAlign = 'right';
      ctx.fillText(numText, pageW - margin, y);
    } else {
      ctx.textAlign = 'center';
      ctx.fillText(numText, pageW / 2, y);
    }
  }
  ctx.restore();
}

const logoCache = new Map();
export function loadImageEl(dataUrl) {
  if (!dataUrl) return Promise.resolve(null);
  if (logoCache.has(dataUrl)) return logoCache.get(dataUrl);
  const p = new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
  logoCache.set(dataUrl, p);
  return p;
}

function wrapLines(ctx, text, maxWidth, maxLines = 3) {
  const words = (text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (ctx.measureText(test).width > maxWidth && cur) {
      lines.push(cur);
      cur = w;
    } else cur = test;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1] + '…';
    return kept;
  }
  return lines;
}

/**
 * Draw a cover page onto ctx (pixel canvas). pxPerPt scales points to pixels.
 */
export function drawCoverOnCanvas(ctx, pageW, pageH, cover, logoImg, pxPerPt = 1) {
  ctx.save();
  ctx.setTransform(pxPerPt, 0, 0, pxPerPt, 0, 0);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pageW, pageH);
  const accent = '#0f766e';
  const ink = '#1b222a';
  const muted = '#5b6570';
  const title = (cover.title || '').trim() || 'Untitled notes';
  const subtitle = (cover.subtitle || '').trim();
  const author = (cover.author || '').trim();
  const inst = (cover.institute || '').trim();
  const cx = pageW / 2;

  const drawLogo = (x, y, maxW, maxH, align = 'center') => {
    if (!logoImg) return 0;
    const s = Math.min(maxW / logoImg.naturalWidth, maxH / logoImg.naturalHeight);
    const w = logoImg.naturalWidth * s, h = logoImg.naturalHeight * s;
    const dx = align === 'center' ? x - w / 2 : x;
    ctx.drawImage(logoImg, dx, y, w, h);
    return h;
  };

  if (cover.style === 'band') {
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, pageW, pageH * 0.34);
    let y = pageH * 0.06;
    if (logoImg) {
      // white plate behind logo
      const s = Math.min(120 / logoImg.naturalWidth, 90 / logoImg.naturalHeight);
      const w = logoImg.naturalWidth * s, h = logoImg.naturalHeight * s;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx - w / 2 - 8, y - 6, w + 16, h + 12);
      ctx.drawImage(logoImg, cx - w / 2, y, w, h);
    }
    if (inst) {
      ctx.fillStyle = '#ffffff';
      ctx.font = '600 15px Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, inst, pageW - 80), cx, pageH * 0.28);
    }
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 34px Helvetica, Arial, sans-serif';
    const lines = wrapLines(ctx, title, pageW - 90);
    let ty = pageH * 0.48;
    lines.forEach(l => { ctx.fillText(l, cx, ty); ty += 42; });
    if (subtitle) {
      ctx.fillStyle = muted;
      ctx.font = '16px Helvetica, Arial, sans-serif';
      ctx.fillText(fitText(ctx, subtitle, pageW - 90), cx, ty + 6);
    }
    if (author) {
      ctx.fillStyle = ink;
      ctx.font = '18px Helvetica, Arial, sans-serif';
      ctx.fillText(fitText(ctx, author, pageW - 90), cx, pageH * 0.8);
    }
  } else if (cover.style === 'minimal') {
    const left = 64;
    let y = 120;
    if (logoImg) { y += drawLogo(left, y, 110, 80, 'left') + 28; }
    ctx.fillStyle = accent;
    ctx.fillRect(left, y, 64, 5);
    y += 40;
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '700 36px Helvetica, Arial, sans-serif';
    const lines = wrapLines(ctx, title, pageW - left * 2);
    lines.forEach(l => { ctx.fillText(l, left, y); y += 44; });
    if (subtitle) {
      ctx.fillStyle = muted;
      ctx.font = '17px Helvetica, Arial, sans-serif';
      ctx.fillText(fitText(ctx, subtitle, pageW - left * 2), left, y + 4);
    }
    let by = pageH - 120;
    ctx.fillStyle = ink;
    ctx.font = '16px Helvetica, Arial, sans-serif';
    if (author) { ctx.fillText(fitText(ctx, author, pageW - left * 2), left, by); by += 24; }
    if (inst) {
      ctx.fillStyle = muted;
      ctx.fillText(fitText(ctx, inst, pageW - left * 2), left, by);
    }
  } else {
    // classic
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, pageW - 56, pageH - 56);
    ctx.lineWidth = 0.6;
    ctx.strokeRect(34, 34, pageW - 68, pageH - 68);
    let y = pageH * 0.16;
    if (logoImg) { y += drawLogo(cx, y, 140, 110) + 30; }
    if (inst) {
      ctx.fillStyle = accent;
      ctx.font = '600 15px Helvetica, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, inst, pageW - 110), cx, y);
      y += 40;
    }
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 36px Helvetica, Arial, sans-serif';
    const lines = wrapLines(ctx, title, pageW - 120);
    y += 20;
    lines.forEach(l => { ctx.fillText(l, cx, y); y += 44; });
    if (subtitle) {
      ctx.fillStyle = muted;
      ctx.font = '17px Helvetica, Arial, sans-serif';
      ctx.fillText(fitText(ctx, subtitle, pageW - 120), cx, y + 4);
      y += 30;
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 50, y + 16);
    ctx.lineTo(cx + 50, y + 16);
    ctx.stroke();
    if (author) {
      ctx.fillStyle = ink;
      ctx.font = '19px Helvetica, Arial, sans-serif';
      ctx.fillText(fitText(ctx, author, pageW - 120), cx, pageH * 0.8);
    }
  }
  ctx.restore();
}

export function coverPageSize(cleanup, getTargetPageSizePt) {
  const t = getTargetPageSizePt(595.28, 841.89, { ...(cleanup || {}), pageSize: cleanup?.pageSize === 'original' ? 'a4_portrait' : (cleanup?.pageSize || 'a4_portrait') });
  return t;
}
