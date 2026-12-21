// Vision AI OCR (Gemini Free Tier, OpenAI-compatible / OpenRouter) + lazy-loaded Tesseract.js offline fallback

export const HANDWRITING_OCR_PROMPT = `You are transcribing handwritten study notes from a scanned page into clean, accurate Markdown.

Rules:
1. Preserve the exact structure: use # for the main topic title, ## / ### for section headings, bullet lists (- ) and numbered lists (1. ) for points.
2. If the page contains a comparison table or data table (2 or 3 columns), transcribe it as a clean GitHub-flavored Markdown table (| Col 1 | Col 2 |).
3. Keep scientific/medical symbols clean: use → for arrows, ↑ / ↓ for increase/decrease, and standard subscripts like CO₂, O₂, H₂O, HCO₃⁻, Na⁺, Cl⁻.
4. Correct obvious handwriting ambiguities using subject context, but do NOT invent facts not written on the page.
5. If there is a hand-drawn diagram, flowchart, or branching tree, represent text labels cleanly (or as a structured list) and add a callout line: > [Diagram: brief description of the diagram shown].
6. Return ONLY the clean Markdown text—no surrounding code fences or commentary.`;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function stripMarkdownFences(text) {
  return (text || '')
    .trim()
    .replace(/^\`\`\`(?:markdown|md)?\s*/i, '')
    .replace(/\s*\`\`\`$/i, '')
    .trim();
}

async function runGeminiOcr(base64Jpeg, config) {
  const apiKey = (config.geminiApiKey || '').trim();
  if (!apiKey) {
    throw new Error('Please paste your free Google Gemini API key in OCR Settings (or switch to Offline Tesseract.js).');
  }
  const model = (config.geminiCustomModel || '').trim() || config.geminiModel || 'gemini-3.5-flash-lite';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const body = {
    contents: [
      {
        parts: [
          { text: HANDWRITING_OCR_PROMPT },
          { inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.1
    }
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (res.status === 429) {
    throw new Error('Gemini free-tier rate limit hit (HTTP 429). Wait 20–30 seconds and retry, or switch to gemini-3.5-flash-lite.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Gemini API error: ${msg}`);
  }

  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!text.trim()) {
    throw new Error('Gemini returned empty OCR text for this page.');
  }
  return stripMarkdownFences(text);
}

async function runOpenAiCompatibleOcr(base64Jpeg, config) {
  const apiKey = (config.openaiApiKey || '').trim();
  const baseUrl = (config.openaiBaseUrl || 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
  const model = (config.openaiModel || 'google/gemini-2.5-flash').trim();
  if (!apiKey) {
    throw new Error('Please enter an API key for the OpenAI-compatible / OpenRouter provider.');
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: HANDWRITING_OCR_PROMPT },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } }
          ]
        }
      ]
    })
  });

  if (res.status === 429) {
    throw new Error('Provider rate limit hit (HTTP 429). Please wait a moment and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Vision API error: ${msg}`);
  }

  const text = data?.choices?.[0]?.message?.content || '';
  return stripMarkdownFences(text);
}

// ---------- Offline Tesseract.js (self-hosted on GitHub Pages: no CDN needed after first load) ----------
let tesseractWorkerPromise = null;
let tesseractStatusCb = null;
let tesseractPhase = 'idle'; // 'loading' | 'recognizing'

function assetUrl(rel) {
  const base = import.meta.env.BASE_URL || './';
  return new URL(base + rel, window.location.href).href;
}

async function getTesseractWorker(config, onStatus) {
  tesseractStatusCb = onStatus || null;
  if (!tesseractWorkerPromise) {
    if (onStatus) onStatus('Loading offline OCR model… (first run only, ~7 MB)');
    tesseractPhase = 'loading';
    tesseractWorkerPromise = (async () => {
      const Tesseract = await import('tesseract.js');
      const lang = config.tesseractLang || 'eng';
      return await Tesseract.createWorker(lang, 1, {
        workerPath: assetUrl('tesseract/worker.min.js'),
        corePath: assetUrl('tesseract/core'),
        langPath: assetUrl('tesseract'),
        workerBlobURL: false,
        logger: m => {
          if (!tesseractStatusCb || !m || !m.status) return;
          const pct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : null;
          if (m.status === 'recognizing text') {
            tesseractPhase = 'recognizing';
            tesseractStatusCb({ phase: 'recognizing', pct });
          } else if (tesseractPhase !== 'recognizing') {
            tesseractStatusCb({ phase: 'loading', pct, status: m.status });
          }
        }
      });
    })().catch(err => {
      tesseractWorkerPromise = null;
      throw new Error('Could not load the offline OCR engine: ' + (err?.message || err));
    });
  }
  return await tesseractWorkerPromise;
}

/**
 * Prepare a scan for Tesseract: upscale small pages, convert to grayscale and
 * apply a gentle contrast stretch so pencil/blue ink strokes stand out on white paper.
 */
function prepareCanvasForTesseract(src) {
  const minSide = Math.min(src.width, src.height);
  const scale = minSide < 1400 ? Math.min(2.5, 1800 / Math.max(1, minSide)) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * scale);
  c.height = Math.round(src.height * scale);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);

  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  // Estimate paper brightness (high percentile) so grey scans are normalized to white
  const hist = new Uint32Array(256);
  const lums = new Uint8Array(d.length / 4);
  for (let i = 0, k = 0; i < d.length; i += 4, k++) {
    const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    lums[k] = l;
    hist[l]++;
  }
  let acc = 0;
  let paper = 235;
  const target = lums.length * 0.85;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= target) { paper = Math.max(120, v); break; }
  }
  for (let i = 0, k = 0; i < d.length; i += 4, k++) {
    let l = (lums[k] / paper) * 255;
    l = (l - 128) * 1.25 + 128; // gentle contrast boost
    l = l < 0 ? 0 : l > 255 ? 255 : l;
    if (l > 232) l = 255;
    d[i] = d[i + 1] = d[i + 2] = l;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Convert Tesseract output (with paragraphs) into readable Markdown. */
export function tesseractTextToMarkdown(data) {
  const clean = s => (s || '').replace(/[ \t]+/g, ' ').trim();
  let paragraphs = [];
  if (Array.isArray(data?.paragraphs) && data.paragraphs.length) {
    paragraphs = data.paragraphs.map(p => {
      const lines = (p.lines || []).map(l => clean(l.text)).filter(Boolean);
      return lines.length ? lines : [clean(p.text)].filter(Boolean);
    }).filter(ls => ls.length);
  } else {
    const blocks = (data?.text || '').split(/\n\s*\n/);
    paragraphs = blocks.map(b => b.split(/\r?\n/).map(clean).filter(Boolean)).filter(ls => ls.length);
  }
  if (!paragraphs.length) return '';

  const out = [];
  let first = true;
  for (const lines of paragraphs) {
    // Title: short first paragraph, mostly letters
    if (first && lines.length === 1 && lines[0].length <= 48 && /[A-Za-z]{3}/.test(lines[0])) {
      out.push('# ' + lines[0].replace(/[.:]+$/, ''));
      first = false;
      continue;
    }
    first = false;
    const bulletRe = /^([-–—•*·▪◦>→➜]|\d+[.)])\s*/;
    const bulletCount = lines.filter(l => bulletRe.test(l)).length;
    if (bulletCount >= Math.max(1, Math.ceil(lines.length * 0.5))) {
      const items = [];
      for (const l of lines) {
        if (bulletRe.test(l) || items.length === 0) {
          const m = l.match(/^(\d+)[.)]\s*/);
          const body = l.replace(bulletRe, '').trim();
          items.push({ num: m ? m[1] : null, text: body || l });
        } else {
          items[items.length - 1].text += ' ' + l; // wrapped continuation line
        }
      }
      out.push(items.map(it => (it.num ? it.num + '. ' : '- ') + it.text).join('\n'));
      continue;
    }
    if (lines.length === 1 && lines[0].length <= 40 && /[:：]$/.test(lines[0])) {
      out.push('## ' + lines[0].replace(/[:：]$/, ''));
      continue;
    }
    out.push(lines.join('  \n'));
  }
  return out.join('\n\n');
}

async function runTesseractOcr(canvas, config, onStatus) {
  const total = config.__pageLabel || '';
  const report = (msg) => { if (onStatus) onStatus(msg); };
  const worker = await getTesseractWorker(config, (ev) => {
    if (ev.phase === 'loading') {
      report('Loading offline OCR model…' + (ev.pct !== null ? ' ' + ev.pct + '%' : ''));
    }
  });
  tesseractPhase = 'recognizing';
  tesseractStatusCb = (ev) => {
    if (ev.phase === 'recognizing') {
      report('Recognizing ' + (total || 'page') + (ev.pct !== null ? ' — ' + ev.pct + '%' : ''));
    }
  };
  report('Recognizing ' + (total || 'page') + ' — 0%');

  const prepared = prepareCanvasForTesseract(canvas);
  let data;
  try {
    ({ data } = await worker.recognize(prepared));
  } finally {
    tesseractStatusCb = null;
  }
  const md = tesseractTextToMarkdown(data);
  if (!md.trim()) return '> *(No text recognized on this page by offline OCR. Try the Clean Notes or Blue Ink Boost preset, or switch to Gemini AI.)*';
  return md;
}

export async function runOcrOnCanvas(canvas, config, onStatus) {
  const provider = config.provider || 'gemini';
  if (provider === 'tesseract') {
    return await runTesseractOcr(canvas, config, onStatus);
  }
  if (onStatus) onStatus(`Sending page to ${provider === 'gemini' ? 'Gemini Vision AI' : 'Vision API'}...`);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
  const base64Jpeg = dataUrl.split(',')[1];

  if (provider === 'gemini') {
    return await runGeminiOcr(base64Jpeg, config);
  }
  return await runOpenAiCompatibleOcr(base64Jpeg, config);
}

export async function paceBetweenPages(provider) {
  if (provider === 'gemini' || provider === 'openai') {
    await sleep(1600);
  }
}

export { prepareCanvasForTesseract };
