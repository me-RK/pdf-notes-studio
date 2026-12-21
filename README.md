# PDF Notes Studio

A fast, 100% client-side web studio for **cleaning up handwritten PDF scans**, **normalizing mixed page sizes to crisp A4**, **adding customizable text & image watermarks**, and **running Vision AI or offline OCR into a clean typeset PDF**.

**Live App:** https://me-rk.github.io/pdf-notes-studio/

## Features

- **Multi-File & Batch Processing:** Drop single PDFs, multiple PDFs, or an entire folder (`webkitdirectory`). Switch between PDFs in batch mode and export everything as a ZIP archive preserving subfolder paths plus `export_log.txt`.
- **Page Manager:** Inspect original page dimensions and orientation, reorder pages, rotate 90° CW/CCW, and delete or restore individual pages.
- **Page Normalization & Scan Cleanup:** Standardize mixed phone-scan page sizes to **A4 Portrait**, **A4 Landscape**, **Auto-Orient A4**, **US Letter**, or keep original sizes with customizable margins. Enhance scans with *Clean Notes*, *Crisp B&W*, *Blue Ink Boost*, manual brightness/contrast, paper background whitening, and edge crop %.
- **Full Watermark Studio:**
  - Enable **Text** and **Image** watermarks simultaneously.
  - Real alpha opacity (0.05–1.0) and full arbitrary rotation (−180° to +180°) for both text and logos.
  - 9-point alignment grid, manual X/Y offsets, and **Tiled/Repeating Grid** layouts.
  - Relative, Fixed, and Adaptive auto-fit scaling + quick style presets (*Diagonal Center*, *Tiled Grid*, *Subtle Footer*, *Corner Stamp*).
  - Per-page overrides (honored on export) and named presets saved in `localStorage`.
- **Handwriting OCR & Clean Typeset PDF:**
  - **Google Gemini (Free Tier)** default (`gemini-3.5-flash-lite`, `gemini-3.8-flash`, `gemini-helium`, or custom model).
  - **OpenAI-Compatible / OpenRouter** vision provider option.
  - **Free Offline OCR (Tesseract.js)**: the default when no API key is saved. Pick it from the **OCR Mode** switcher at the top of the *OCR & PDF* tab and click **Run Free Offline OCR (Page)** or **All Pages**. No key or setup needed. The OCR engine, WebAssembly core and English language model are hosted with the app itself (about 7 MB, downloaded on first use and then cached by the browser).
  - Side-by-side Original Scan + Markdown Editor / Live Preview, then export a styled A4 PDF with crisp headings, bullets, bordered tables, page numbers, optional original scan appendix, and optional watermark.

## Using Free Gemini Handwriting OCR

1. Create a free API key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
2. Click **OCR: Gemini** in the top bar, paste your key, and click **Save Settings** (stored only in your browser's `localStorage`).

## Local Development

```bash
npm install
npm run dev
npm run build
```
