import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export async function loadPdfFromFile(file, relPath = null) {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  // Copy bytes for pdf.js because pdf.js may transfer the underlying buffer to its worker
  const pdfJsBytes = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data: pdfJsBytes });
  const pdfDoc = await loadingTask.promise;

  const pages = [];
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    pages.push({
      originalIndex: i - 1, // 0-based in source PDF
      width: Math.round(vp.width * 10) / 10,
      height: Math.round(vp.height * 10) / 10,
      rotation: 0, // extra user rotation (0, 90, 180, 270)
      deleted: false,
      thumbDataUrl: null
    });
  }

  return {
    id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()),
    name: file.name,
    relPath: relPath || file.webkitRelativePath || file.name,
    bytes,
    pdfDoc,
    pages
  };
}

export async function renderPageToCanvas(pdfDoc, pageIndex0, scale = 1.5, extraRotation = 0) {
  const page = await pdfDoc.getPage(pageIndex0 + 1);
  const totalRot = ((page.rotate || 0) + extraRotation) % 360;
  const viewport = page.getViewport({ scale, rotation: totalRot });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return { canvas, widthPt: viewport.width / scale, heightPt: viewport.height / scale };
}

export async function renderThumbnail(pdfDoc, pageIndex0, extraRotation = 0) {
  const page = await pdfDoc.getPage(pageIndex0 + 1);
  const totalRot = ((page.rotate || 0) + extraRotation) % 360;
  const baseVp = page.getViewport({ scale: 1, rotation: totalRot });
  const targetW = 140;
  const scale = targetW / Math.max(baseVp.width, 1);
  const viewport = page.getViewport({ scale, rotation: totalRot });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  return canvas.toDataURL('image/jpeg', 0.72);
}

export function getTargetPageSizePt(origW, origH, cleanup) {
  const mode = cleanup.pageSize || 'a4_portrait';
  if (mode === 'original') return { width: origW, height: origH };
  if (mode === 'a4_portrait') return { width: 595.28, height: 841.89 };
  if (mode === 'a4_landscape') return { width: 841.89, height: 595.28 };
  if (mode === 'letter_portrait') return { width: 612, height: 792 };
  if (mode === 'a4_auto') {
    return origW > origH
      ? { width: 841.89, height: 595.28 }
      : { width: 595.28, height: 841.89 };
  }
  return { width: 595.28, height: 841.89 };
}

export function mmToPt(mm) {
  return (mm * 72) / 25.4;
}

// Turn a JPG/PNG/WebP photo into a one-page PDF so it behaves like any other page.
export function isImageFile(file) {
  const n = (file.name || '').toLowerCase();
  return /^image\/(jpeg|png|webp)$/.test(file.type || '') || /\.(jpe?g|png|webp)$/.test(n);
}

async function decodeImage(file) {
  if (window.createImageBitmap) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This image could not be opened.'));
      img.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function loadImageAsPdf(file, relPath = null) {
  const { PDFDocument } = await import('pdf-lib');
  const bmp = await decodeImage(file);
  const w = bmp.width || bmp.naturalWidth;
  const h = bmp.height || bmp.naturalHeight;
  // Limit very large phone photos to keep memory and file size reasonable.
  const maxSide = 2600;
  const k = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (bmp.close) bmp.close();
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.9));
  const jpg = new Uint8Array(await blob.arrayBuffer());

  const pdf = await PDFDocument.create();
  const img = await pdf.embedJpg(jpg);
  // Size the page like the photo at ~150 DPI, but no larger than A4 on its long side.
  let pw = canvas.width * 72 / 150;
  let ph = canvas.height * 72 / 150;
  const longSide = Math.max(pw, ph);
  if (longSide > 841.89) { const f = 841.89 / longSide; pw *= f; ph *= f; }
  const page = pdf.addPage([pw, ph]);
  page.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
  const bytes = await pdf.save();

  const item = await loadPdfFromFile(new File([bytes], file.name, { type: 'application/pdf' }), relPath || file.webkitRelativePath || file.name);
  item.isImage = true;
  item.name = file.name;
  return item;
}
