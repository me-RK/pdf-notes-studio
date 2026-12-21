import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { applyWatermarksToPdfBytes } from './pdfExporter.js';

/**
 * Normalize Unicode symbols that standard WinAnsi PDF fonts cannot render directly
 * into clean, readable equivalents so jsPDF never produces garbled characters.
 */
export function sanitizeForPdfText(str) {
  if (!str) return '';
  const map = {
    '→': ' -> ',
    '⇒': ' => ',
    '←': ' <- ',
    '↔': ' <-> ',
    '↑': '(up) ',
    '↓': '(down) ',
    '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
    '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
    '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4',
    '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9',
    '⁺': '+', '⁻': '-',
    '≥': '>=', '≤': '<=', '≠': '!=', '≈': '~=',
    'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'Δ': 'Delta',
    'μ': 'u', 'µ': 'u', '•': '-', '◦': '-', '▪': '-',
    '✓': '[ok]', '✔': '[ok]', '✕': '[x]'
  };
  let out = str.replace(/[→⇒←↔↑↓₀₁₂₃₄₅₆₇₈₉⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻≥≤≠≈αβγΔμµ•◦▪✓✔✕]/g, ch => map[ch] ?? ch);
  // Collapse double spaces caused by arrow replacements while preserving leading indent
  out = out.replace(/ {2,}/g, ' ');
  // Strip any remaining characters outside printable Latin-1 / WinAnsi safe range
  out = out.replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
  return out.trim();
}

function stripInlineMd(str) {
  return (str || '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/\*(.+?)\*/g, '$1')
    .replace(/_(.+?)_/g, '$1')
    .replace(/\`(.+?)\`/g, '$1');
}

function escapeHtml(s) {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderInlineHtml(s) {
  let out = escapeHtml(s);
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*(.+?)\*/g, '<em>$1</em>');
  out = out.replace(/\`(.+?)\`/g, '<code>$1</code>');
  return out;
}

/**
 * Parse Markdown into structured blocks: h1, h2, h3, table, bullet, ordered, quote, hr, paragraph
 */
export function parseMarkdownBlocks(md) {
  const lines = (md || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      i++;
      continue;
    }

    if (/^---+$|^\*\*\*+$/.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      blocks.push({ type: `h${hMatch[1].length}`, text: hMatch[2].trim() });
      i++;
      continue;
    }

    // Markdown table: header row with | followed by separator row |---|
    if (line.includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim())) {
      const parseRow = r => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        const r = parseRow(lines[i]);
        if (r.some(Boolean)) rows.push(r);
        i++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    if (line.startsWith('>')) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'quote', text: qLines.join(' ') });
      continue;
    }

    if (/^[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        const indent = lines[i].match(/^(\s*)/)[1].length >= 2 ? 1 : 0;
        items.push({ text: lines[i].trim().replace(/^[-*•]\s+/, ''), indent });
        i++;
      }
      blocks.push({ type: 'bullet', items });
      continue;
    }

    if (/^\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push({ type: 'ordered', items });
      continue;
    }

    // Paragraph (join consecutive plain lines)
    const pLines = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i].trim()) &&
      !/^[-*•]\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim()) &&
      !lines[i].trim().startsWith('>') &&
      !/^---+$/.test(lines[i].trim()) &&
      !(lines[i].trim().includes('|') && i + 1 < lines.length && /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim()))
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: 'paragraph', text: pLines.join(' ') });
  }

  return blocks;
}

export function renderMarkdownToHtml(md) {
  const blocks = parseMarkdownBlocks(md);
  if (blocks.length === 0) {
    return '<p class="md-empty">Run OCR or type Markdown notes here to preview your clean typeset document.</p>';
  }
  return blocks.map(b => {
    if (b.type === 'h1') return `<h1>${renderInlineHtml(b.text)}</h1>`;
    if (b.type === 'h2') return `<h2>${renderInlineHtml(b.text)}</h2>`;
    if (b.type === 'h3') return `<h3>${renderInlineHtml(b.text)}</h3>`;
    if (b.type === 'hr') return '<hr/>';
    if (b.type === 'quote') return `<blockquote>${renderInlineHtml(b.text)}</blockquote>`;
    if (b.type === 'paragraph') return `<p>${renderInlineHtml(b.text)}</p>`;
    if (b.type === 'bullet') {
      return `<ul>${b.items.map(it => `<li class="${it.indent ? 'sub' : ''}">${renderInlineHtml(it.text)}</li>`).join('')}</ul>`;
    }
    if (b.type === 'ordered') {
      return `<ol>${b.items.map(it => `<li>${renderInlineHtml(it)}</li>`).join('')}</ol>`;
    }
    if (b.type === 'table') {
      const th = b.headers.map(h => `<th>${renderInlineHtml(h)}</th>`).join('');
      const trs = b.rows.map(r => `<tr>${b.headers.map((_, idx) => `<td>${renderInlineHtml(r[idx] || '')}</td>`).join('')}</tr>`).join('');
      return `<table><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`;
    }
    return '';
  }).join('\n');
}

/**
 * Generate a clean, styled A4 typeset PDF from Markdown notes.
 * Optionally appends original page scans and/or stamps the configured watermark on top.
 */
export async function generateCleanOcrPdf({
  markdown,
  docTitle = 'Clean Study Notes',
  includeOriginalScans = false,
  originalScanDataUrls = [],
  applyWatermark = false,
  textWatermark = null,
  imageWatermark = null
}) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 48;
  const marginTop = 54;
  const marginBottom = 48;
  const contentW = pageW - marginX * 2;
  let y = marginTop;

  const ensureSpace = (neededPt) => {
    if (y + neededPt > pageH - marginBottom) {
      doc.addPage();
      y = marginTop;
    }
  };

  const blocks = parseMarkdownBlocks(markdown);

  for (const b of blocks) {
    if (b.type === 'hr') {
      ensureSpace(16);
      doc.setDrawColor(210, 214, 218);
      doc.setLineWidth(0.75);
      doc.line(marginX, y + 4, pageW - marginX, y + 4);
      y += 16;
      continue;
    }

    if (b.type === 'h1') {
      const text = sanitizeForPdfText(stripInlineMd(b.text));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.setTextColor(15, 23, 42);
      const lines = doc.splitTextToSize(text, contentW);
      ensureSpace(lines.length * 22 + 16);
      doc.text(lines, marginX, y);
      y += lines.length * 22;
      // Subtle teal accent rule under H1
      doc.setDrawColor(15, 118, 110);
      doc.setLineWidth(1.5);
      doc.line(marginX, y - 4, marginX + Math.min(contentW, 140), y - 4);
      y += 10;
      continue;
    }

    if (b.type === 'h2') {
      const text = sanitizeForPdfText(stripInlineMd(b.text));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13.5);
      doc.setTextColor(15, 118, 110);
      const lines = doc.splitTextToSize(text, contentW);
      ensureSpace(lines.length * 17 + 12);
      y += 4;
      doc.text(lines, marginX, y);
      y += lines.length * 17 + 4;
      continue;
    }

    if (b.type === 'h3') {
      const text = sanitizeForPdfText(stripInlineMd(b.text));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(30, 41, 59);
      const lines = doc.splitTextToSize(text, contentW);
      ensureSpace(lines.length * 15 + 8);
      y += 2;
      doc.text(lines, marginX, y);
      y += lines.length * 15 + 3;
      continue;
    }

    if (b.type === 'quote') {
      const text = sanitizeForPdfText(stripInlineMd(b.text));
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(10);
      doc.setTextColor(51, 65, 85);
      const lines = doc.splitTextToSize(text, contentW - 22);
      const boxH = lines.length * 14 + 14;
      ensureSpace(boxH + 8);
      doc.setFillColor(244, 248, 247);
      doc.setDrawColor(15, 118, 110);
      doc.roundedRect(marginX, y - 4, contentW, boxH, 4, 4, 'F');
      doc.setLineWidth(2.5);
      doc.line(marginX, y - 4, marginX, y - 4 + boxH);
      doc.text(lines, marginX + 12, y + 9);
      y += boxH + 8;
      continue;
    }

    if (b.type === 'paragraph') {
      const text = sanitizeForPdfText(stripInlineMd(b.text));
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      const lines = doc.splitTextToSize(text, contentW);
      ensureSpace(lines.length * 15 + 8);
      doc.text(lines, marginX, y);
      y += lines.length * 15 + 6;
      continue;
    }

    if (b.type === 'bullet') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      for (const item of b.items) {
        const text = sanitizeForPdfText(stripInlineMd(item.text));
        const indentX = marginX + (item.indent ? 24 : 10);
        const lines = doc.splitTextToSize(text, contentW - (indentX - marginX) - 12);
        ensureSpace(lines.length * 14.5 + 4);
        doc.setFillColor(15, 118, 110);
        doc.circle(indentX + 2, y - 3.5, 2, 'F');
        doc.text(lines, indentX + 11, y);
        y += lines.length * 14.5 + 3.5;
      }
      y += 4;
      continue;
    }

    if (b.type === 'ordered') {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      b.items.forEach((rawItem, idx) => {
        const text = sanitizeForPdfText(stripInlineMd(rawItem));
        const lines = doc.splitTextToSize(text, contentW - 24);
        ensureSpace(lines.length * 14.5 + 4);
        doc.setFont('helvetica', 'bold');
        doc.text(`${idx + 1}.`, marginX + 6, y);
        doc.setFont('helvetica', 'normal');
        doc.text(lines, marginX + 24, y);
        y += lines.length * 14.5 + 3.5;
      });
      y += 4;
      continue;
    }

    if (b.type === 'table') {
      ensureSpace(64);
      const head = [b.headers.map(h => sanitizeForPdfText(stripInlineMd(h)))];
      const body = b.rows.map(r => b.headers.map((_, idx) => sanitizeForPdfText(stripInlineMd(r[idx] || ''))));
      autoTable(doc, {
        startY: y,
        head,
        body,
        margin: { left: marginX, right: marginX, top: marginTop, bottom: marginBottom },
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 9.5,
          cellPadding: 6,
          textColor: [30, 41, 59],
          lineColor: [203, 213, 225],
          lineWidth: 0.5
        },
        headStyles: {
          fillColor: [15, 118, 110],
          textColor: [255, 255, 255],
          fontStyle: 'bold'
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        }
      });
      y = (doc.lastAutoTable?.finalY || y + 40) + 14;
      continue;
    }
  }

  // Optionally append original scans as reference pages
  if (includeOriginalScans && originalScanDataUrls.length > 0) {
    for (let i = 0; i < originalScanDataUrls.length; i++) {
      doc.addPage();
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(100, 116, 139);
      doc.text(`Original Scan Reference — Page ${i + 1}`, marginX, 34);

      const dataUrl = originalScanDataUrls[i];
      const dims = await new Promise(resolve => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ w: 600, h: 800 });
        img.src = dataUrl;
      });
      const availW = pageW - marginX * 2;
      const availH = pageH - 96;
      const scale = Math.min(availW / dims.w, availH / dims.h);
      const dw = dims.w * scale;
      const dh = dims.h * scale;
      doc.addImage(dataUrl, 'JPEG', marginX + (availW - dw) / 2, 46 + (availH - dh) / 2, dw, dh);
    }
  }

  // Stamp subtle header title and page numbers on every page
  const totalPages = doc.getNumberOfPages();
  const safeTitle = sanitizeForPdfText(docTitle || 'Clean Study Notes');
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(148, 163, 184);
    if (safeTitle) {
      doc.text(safeTitle, marginX, 26);
    }
    doc.text(`Page ${p} of ${totalPages}`, pageW - marginX, pageH - 22, { align: 'right' });
  }

  let pdfBytes = new Uint8Array(doc.output('arraybuffer'));

  // Optional watermark overlay on top of the clean OCR PDF
  if (applyWatermark && (textWatermark?.enabled || imageWatermark?.enabled)) {
    pdfBytes = await applyWatermarksToPdfBytes(pdfBytes, textWatermark, imageWatermark);
  }

  return pdfBytes;
}
