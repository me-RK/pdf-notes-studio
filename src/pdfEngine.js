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
