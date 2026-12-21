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

let tesseractWorkerPromise = null;

async function runTesseractOcr(canvas, config, onStatus) {
  if (onStatus) onStatus('Loading offline Tesseract.js engine...');
  const Tesseract = await import('tesseract.js');
  const lang = config.tesseractLang || 'eng';

  if (!tesseractWorkerPromise) {
    tesseractWorkerPromise = Tesseract.createWorker(lang, 1, {
      logger: m => {
        if (onStatus && m.status) {
          const pct = typeof m.progress === 'number' ? ` ${Math.round(m.progress * 100)}%` : '';
          onStatus(`Offline OCR: ${m.status}${pct}`);
        }
      }
    });
  }
  const worker = await tesseractWorkerPromise;
  const { data } = await worker.recognize(canvas);
  const raw = (data?.text || '').trim();
  if (!raw) return '> *(No text recognized on this page by offline OCR. Try enhancing contrast or using Gemini Vision AI.)*';

  // Light formatting cleanup into Markdown lines
  const lines = raw.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length > 0) {
    lines[0] = `# ${lines[0]}`;
  }
  return lines.join('\n\n');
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
