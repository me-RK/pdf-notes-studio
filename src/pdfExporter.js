import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import JSZip from 'jszip';
import { renderPageToCanvas, getTargetPageSizePt, mmToPt } from './pdfEngine.js';
import { enhanceCanvas, isCleanupActive } from './imageCleanup.js';
import {
  hexToRgb01,
  computeTextFontSizePt,
  computeImageSizePt,
  computeWatermarkCenters,
  getCssFont
} from './watermarkRenderer.js';
import { makePageKey } from './state.js';
import * as pdfjsLib from 'pdfjs-dist';
import { drawFooterOnCanvas, drawCoverOnCanvas, loadImageEl, coverPageSize } from './shareExtras.js';

function getStandardFontEnum(wm) {
  const fam = wm.fontFamily || 'Helvetica';
  const b = Boolean(wm.bold);
  const it = Boolean(wm.italic);
  if (fam === 'Times') {
    if (b && it) return StandardFonts.TimesRomanBoldItalic;
    if (b) return StandardFonts.TimesRomanBold;
    if (it) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }
  if (fam === 'Courier') {
    if (b && it) return StandardFonts.CourierBoldOblique;
    if (b) return StandardFonts.CourierBold;
    if (it) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }
  if (b && it) return StandardFonts.HelveticaBoldOblique;
  if (b) return StandardFonts.HelveticaBold;
  if (it) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
}

function canEncodeWinAnsi(font, text) {
  try {
    font.encodeText(text);
    return true;
  } catch {
    return false;
  }
}

async function dataUrlToBytes(dataUrl) {
  const res = await fetch(dataUrl);
  return new Uint8Array(await res.arrayBuffer());
}

async function canvasToJpegBytes(canvas, quality = 0.9) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  return new Uint8Array(await blob.arrayBuffer());
}

async function canvasToPngBytes(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Render non-WinAnsi text watermark to a transparent high-res PNG for embedding.
 */
async function renderTextBlockToPng(textWm, fontSizePt) {
  const scale = 3; // ~216 DPI
  const lines = textWm.text.split(/\r?\n/);
  const lineH = fontSizePt * 1.22;
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  mctx.font = getCssFont(textWm, fontSizePt * scale);
  const maxW = Math.max(10, ...lines.map(l => mctx.measureText(l).width));
  const pad = Math.ceil(fontSizePt * scale * 0.35);
  const wPx = Math.ceil(maxW + pad * 2);
  const hPx = Math.ceil(lines.length * lineH * scale + pad * 2);

  const c = document.createElement('canvas');
  c.width = wPx;
  c.height = hPx;
  const ctx = c.getContext('2d');
  ctx.font = getCssFont(textWm, fontSizePt * scale);
  ctx.fillStyle = textWm.color || '#0F766E';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const startY = pad + (lineH * scale) / 2;
  lines.forEach((line, idx) => {
    ctx.fillText(line, wPx / 2, startY + idx * lineH * scale);
  });
  return {
    bytes: await canvasToPngBytes(c),
    widthPt: wPx / scale,
    heightPt: hPx / scale
  };
}

/**
 * Stamp text and/or image watermarks onto a pdf-lib page, matching preview coordinates exactly.
 */
export async function stampWatermarksOnPdfPage(pdfDoc, page, textWm, imageWm, fontCache = {}, imgCache = {}) {
  const { width: pageW, height: pageH } = page.getSize();

  // 1. Text Watermark
  if (textWm && textWm.enabled && (textWm.text || '').trim()) {
    const lines = textWm.text.split(/\r?\n/);
    const fontSizePt = computeTextFontSizePt(textWm, pageW, pageH);
    const lineHeightPt = fontSizePt * 1.22;
    const fontEnum = getStandardFontEnum(textWm);
    if (!fontCache[fontEnum]) {
      fontCache[fontEnum] = await pdfDoc.embedFont(fontEnum);
    }
    const font = fontCache[fontEnum];
    const opacity = Math.max(0.05, Math.min(1, Number(textWm.opacity) ?? 0.25));
    const { r, g, b } = hexToRgb01(textWm.color);
    // Canvas positive rotation is clockwise; PDF positive rotation is counter-clockwise
    const pdfAngleDeg = -(Number(textWm.rotation) || 0);
    const theta = (pdfAngleDeg * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    const allWinAnsi = lines.every(l => canEncodeWinAnsi(font, l));

    if (allWinAnsi) {
      const lineWidths = lines.map(l => font.widthOfTextAtSize(l, fontSizePt));
      const maxLineW = Math.max(1, ...lineWidths);
      const boxH = lines.length * lineHeightPt;
      const centers = computeWatermarkCenters(textWm, pageW, pageH, maxLineW, boxH);

      for (const { cx, cy } of centers) {
        const pdfCx = cx;
        const pdfCy = pageH - cy;
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const lw = lineWidths[i];
          // Local offset of line baseline origin relative to block center (before rotation):
          // Horizontal: -lw/2; Vertical (Y-up): top line has positive localY
          const localX = -lw / 2;
          const lineCenterOffsetY = ((lines.length - 1) / 2 - i) * lineHeightPt;
          const localY = lineCenterOffsetY - fontSizePt * 0.32;

          const drawX = pdfCx + localX * cosT - localY * sinT;
          const drawY = pdfCy + localX * sinT + localY * cosT;

          page.drawText(line, {
            x: drawX,
            y: drawY,
            size: fontSizePt,
            font,
            color: rgb(r, g, b),
            opacity,
            rotate: degrees(pdfAngleDeg)
          });
        }
      }
    } else {
      // Unicode fallback via crisp transparent PNG
      const { bytes, widthPt, heightPt } = await renderTextBlockToPng(textWm, fontSizePt);
      const embedded = await pdfDoc.embedPng(bytes);
      const centers = computeWatermarkCenters(textWm, pageW, pageH, widthPt, heightPt);
      for (const { cx, cy } of centers) {
        const pdfCx = cx;
        const pdfCy = pageH - cy;
        const localX = -widthPt / 2;
        const localY = -heightPt / 2;
        const drawX = pdfCx + localX * cosT - localY * sinT;
        const drawY = pdfCy + localX * sinT + localY * cosT;
        page.drawImage(embedded, {
          x: drawX,
          y: drawY,
          width: widthPt,
          height: heightPt,
          opacity,
          rotate: degrees(pdfAngleDeg)
        });
      }
    }
  }

  // 2. Image Watermark
  if (imageWm && imageWm.enabled && imageWm.dataUrl) {
    if (!imgCache[imageWm.dataUrl]) {
      const bytes = await dataUrlToBytes(imageWm.dataUrl);
      const isPng = imageWm.dataUrl.startsWith('data:image/png');
      let embedded;
      if (isPng) {
        embedded = await pdfDoc.embedPng(bytes);
      } else if (imageWm.dataUrl.startsWith('data:image/jpeg') || imageWm.dataUrl.startsWith('data:image/jpg')) {
        embedded = await pdfDoc.embedJpg(bytes);
      } else {
        // Convert WebP / GIF / BMP via canvas to PNG
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = imageWm.dataUrl;
        });
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        embedded = await pdfDoc.embedPng(await canvasToPngBytes(c));
      }
      imgCache[imageWm.dataUrl] = embedded;
    }

    const embedded = imgCache[imageWm.dataUrl];
    const wmWithDims = {
      ...imageWm,
      naturalWidth: embedded.width,
      naturalHeight: embedded.height
    };
    const { width: wPt, height: hPt } = computeImageSizePt(wmWithDims, pageW, pageH);
    const centers = computeWatermarkCenters(wmWithDims, pageW, pageH, wPt, hPt);
    const opacity = Math.max(0.05, Math.min(1, Number(imageWm.opacity) ?? 0.35));
    const pdfAngleDeg = -(Number(imageWm.rotation) || 0);
    const theta = (pdfAngleDeg * Math.PI) / 180;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);

    for (const { cx, cy } of centers) {
      const pdfCx = cx;
      const pdfCy = pageH - cy;
      const localX = -wPt / 2;
      const localY = -hPt / 2;
      const drawX = pdfCx + localX * cosT - localY * sinT;
      const drawY = pdfCy + localX * sinT + localY * cosT;

      page.drawImage(embedded, {
        x: drawX,
        y: drawY,
        width: wPt,
        height: hPt,
        opacity,
        rotate: degrees(pdfAngleDeg)
      });
    }
  }
}

/**
 * Apply watermarks to an existing PDF byte array (used for Clean OCR PDF export too).
 */
export async function applyWatermarksToPdfBytes(pdfBytes, textWm, imageWm) {
  const pdfDoc = await PDFDocument.load(pdfBytes);
  const fontCache = {};
  const imgCache = {};
  for (const page of pdfDoc.getPages()) {
    await stampWatermarksOnPdfPage(pdfDoc, page, textWm, imageWm, fontCache, imgCache);
  }
  return await pdfDoc.save();
}


async function canvasToPngBytesLocal(canvas) {
  return canvasToPngBytes(canvas);
}

async function stampFooterOnPdfPage(pdfDoc, page, footer, info) {
  if (!footer?.enabled) return;
  const { width, height } = page.getSize();
  const scale = 3;
  const c = document.createElement('canvas');
  c.width = Math.ceil(width * scale);
  c.height = Math.ceil(height * scale);
  const ctx = c.getContext('2d');
  drawFooterOnCanvas(ctx, width, height, footer, info, scale);
  const png = await pdfDoc.embedPng(await canvasToPngBytesLocal(c));
  page.drawImage(png, { x: 0, y: 0, width, height });
}

async function buildCoverCanvas(cover, size, scale) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(size.width * scale);
  c.height = Math.ceil(size.height * scale);
  const ctx = c.getContext('2d');
  const logo = await loadImageEl(cover.logoDataUrl);
  drawCoverOnCanvas(ctx, size.width, size.height, cover, logo, scale);
  return c;
}

export async function renderCoverPreviewCanvas(cover, size, scale = 1.5) {
  return buildCoverCanvas(cover, size, scale);
}

async function flattenPdfBytes(bytes, onProgress) {
  const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  const out = await PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i);
    const base = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: 2.0 }); // ~144 DPI
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width));
    c.height = Math.max(1, Math.round(vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    const img = await out.embedJpg(await canvasToJpegBytes(c, 0.85));
    const np = out.addPage([base.width, base.height]);
    np.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    if (onProgress) onProgress(i, pdf.numPages);
  }
  await pdf.destroy();
  return await out.save();
}

/**
 * Export a single loaded PDF item with page order, deletions, rotations,
 * normalization, scan enhancement, and per-page watermark overrides.
 */
export async function exportSinglePdf(docItem, globalSettings, pageOverrides, onProgress, options = {}) {
  const activePages = docItem.pages.filter(p => !p.deleted);
  if (activePages.length === 0) {
    throw new Error('All pages are deleted. Restore at least one page to export.');
  }

  const outDoc = await PDFDocument.create();
  const srcDocs = new Map();
  const getSrcDoc = async (bytes) => {
    if (!srcDocs.has(bytes)) srcDocs.set(bytes, await PDFDocument.load(bytes, { ignoreEncryption: true }));
    return srcDocs.get(bytes);
  };
  const fontCache = {};
  const imgCache = {};
  const footer = globalSettings.footer;
  const cover = globalSettings.cover;
  const total = activePages.length;

  if (cover?.enabled) {
    const size = coverPageSize(globalSettings.cleanup, getTargetPageSizePt);
    const coverCanvas = await buildCoverCanvas(cover, size, 2.5);
    const coverPage = outDoc.addPage([size.width, size.height]);
    const coverImg = await outDoc.embedJpg(await canvasToJpegBytes(coverCanvas, 0.92));
    coverPage.drawImage(coverImg, { x: 0, y: 0, width: size.width, height: size.height });
    if (cover.stampWatermark) {
      await stampWatermarksOnPdfPage(outDoc, coverPage, globalSettings.textWatermark, globalSettings.imageWatermark, fontCache, imgCache);
    }
    if (footer?.enabled && footer.numberOnCover && footer.showPageNumbers) {
      await stampFooterOnPdfPage(outDoc, coverPage, { ...footer, creatorName: '', handle: '' }, { index: -1, total, cover: true });
    }
  }

  for (let i = 0; i < activePages.length; i++) {
    const pMeta = activePages[i];
    const key = makePageKey(pMeta.sourceKey || docItem.relPath, pMeta.originalIndex);
    const pagePdfDoc = pMeta.pdfDoc || docItem.pdfDoc;
    const override = pageOverrides[key];
    const cleanup = override?.cleanup || globalSettings.cleanup;
    const textWm = override?.textWatermark || globalSettings.textWatermark;
    const imageWm = override?.imageWatermark || globalSettings.imageWatermark;

    // Effective source dimensions accounting for user rotation
    const swapped = (pMeta.rotation % 180) !== 0;
    const effW = swapped ? pMeta.height : pMeta.width;
    const effH = swapped ? pMeta.width : pMeta.height;
    const target = getTargetPageSizePt(effW, effH, cleanup);
    const marginPt = mmToPt(Number(cleanup.marginMm) || 0);

    const outPage = outDoc.addPage([target.width, target.height]);
    // Pure white page background
    outPage.drawRectangle({
      x: 0,
      y: 0,
      width: target.width,
      height: target.height,
      color: rgb(1, 1, 1)
    });

    const needsRaster = isCleanupActive(cleanup);

    if (needsRaster) {
      // Render at ~200 DPI (scale 2.5x PDF pts), apply enhancement & crop, embed crisp JPEG
      const { canvas } = await renderPageToCanvas(pagePdfDoc, pMeta.originalIndex, 2.4, pMeta.rotation);
      const enhanced = enhanceCanvas(canvas, cleanup);
      const jpgBytes = await canvasToJpegBytes(enhanced, 0.9);
      const embeddedImg = await outDoc.embedJpg(jpgBytes);

      const availW = Math.max(10, target.width - 2 * marginPt);
      const availH = Math.max(10, target.height - 2 * marginPt);
      const scale = Math.min(availW / enhanced.width, availH / enhanced.height);
      const drawW = enhanced.width * scale;
      const drawH = enhanced.height * scale;
      const dx = marginPt + (availW - drawW) / 2;
      const dy = marginPt + (availH - drawH) / 2;

      outPage.drawImage(embeddedImg, { x: dx, y: dy, width: drawW, height: drawH });
    } else {
      // Lossless vector embed via pdf-lib embedPage!
      const srcDoc = await getSrcDoc(pMeta.sourceBytes || docItem.bytes);
      const [embeddedPage] = await outDoc.embedPages([srcDoc.getPage(pMeta.originalIndex)]);
      const srcW = embeddedPage.width;
      const srcH = embeddedPage.height;
      const availW = Math.max(10, target.width - 2 * marginPt);
      const availH = Math.max(10, target.height - 2 * marginPt);

      if (pMeta.rotation === 0) {
        const scale = Math.min(availW / srcW, availH / srcH);
        const drawW = srcW * scale;
        const drawH = srcH * scale;
        outPage.drawPage(embeddedPage, {
          x: marginPt + (availW - drawW) / 2,
          y: marginPt + (availH - drawH) / 2,
          width: drawW,
          height: drawH
        });
      } else {
        // Rotate cleanly via canvas render when user rotated page
        const { canvas } = await renderPageToCanvas(pagePdfDoc, pMeta.originalIndex, 2.4, pMeta.rotation);
        const jpgBytes = await canvasToJpegBytes(canvas, 0.92);
        const embeddedImg = await outDoc.embedJpg(jpgBytes);
        const scale = Math.min(availW / canvas.width, availH / canvas.height);
        const drawW = canvas.width * scale;
        const drawH = canvas.height * scale;
        outPage.drawImage(embeddedImg, {
          x: marginPt + (availW - drawW) / 2,
          y: marginPt + (availH - drawH) / 2,
          width: drawW,
          height: drawH
        });
      }
    }

    await stampWatermarksOnPdfPage(outDoc, outPage, textWm, imageWm, fontCache, imgCache);
    await stampFooterOnPdfPage(outDoc, outPage, footer, { index: i, total, cover: Boolean(cover?.enabled) });

    if (onProgress) {
      onProgress(i + 1, activePages.length);
    }
  }

  const bytes = await outDoc.save();
  if (options.flatten) return await flattenPdfBytes(bytes, options.onFlattenProgress);
  return bytes;
}

/**
 * Batch export all loaded PDFs to a ZIP archive preserving relative folder paths + export_log.txt.
 */
export async function exportBatchZip(docItems, globalSettings, pageOverrides, onProgress, options = {}) {
  const zip = new JSZip();
  const startTime = Date.now();
  const logLines = [
    `PDF Notes Studio — Batch Export Log`,
    `Timestamp: ${new Date().toISOString()}`,
    `Total PDFs: ${docItems.length}`,
    `----------------------------------------`
  ];

  let successCount = 0;
  let failCount = 0;

  for (let idx = 0; idx < docItems.length; idx++) {
    const item = docItems[idx];
    let relOut = item.relPath || item.name;
    if (!/\.pdf$/i.test(relOut)) relOut = relOut.replace(/\.(jpe?g|png|webp)$/i, '') + '.pdf';
    try {
      const pdfBytes = await exportSinglePdf(item, globalSettings, pageOverrides, undefined, options);
      zip.file(relOut, pdfBytes);
      const activeCount = item.pages.filter(p => !p.deleted).length;
      logLines.push(`[${idx + 1}/${docItems.length}] OK    ${relOut} (${activeCount} pages, ${(pdfBytes.byteLength / 1024).toFixed(1)} KB)`);
      successCount++;
    } catch (err) {
      logLines.push(`[${idx + 1}/${docItems.length}] ERROR ${relOut} -> ${err.message}`);
      failCount++;
    }
    if (onProgress) onProgress(idx + 1, docItems.length, item.name);
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
  logLines.push(
    `----------------------------------------`,
    `Success: ${successCount} | Failed: ${failCount} | Elapsed: ${elapsed}s`
  );
  zip.file('export_log.txt', logLines.join('\n'));

  return await zip.generateAsync({ type: 'blob' });
}
