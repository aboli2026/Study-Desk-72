import express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_VOICES = new Set([
  'fa-IR-DilaraNeural',
  'fa-IR-FaridNeural',
]);
const DEFAULT_VOICE = 'fa-IR-DilaraNeural';
const MAX_TEXT_LENGTH = 2500;
const CACHE_DIR = path.join(os.tmpdir(), 'studyspace-edge-tts-cache-v6');
const MAX_CACHE_FILES = 220;

try {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
} catch {
  // Ignore if temp dir creation fails
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const COMMON_ZWNJ_VERBS =
  'شود|شوند|شویم|شوم|شوی|شوید|شد|شدند|شدیم|شدم|شدی|شدید|' +
  'کند|کنند|کنیم|کنم|کنی|کنید|کرد|کردند|کردیم|کردم|کردی|کردید|' +
  'تواند|توانند|توانیم|توانم|توانی|توانید|توان|' +
  'باشد|باشند|باشیم|باشم|باشی|باشید|' +
  'دهد|دهند|دهیم|دهم|دهی|دهید|داد|دادند|دادیم|دادم|دادی|دادید|' +
  'گیرد|گیرند|گیریم|گیرم|گیری|گیرید|گرفت|گرفتند|' +
  'رود|روند|رویم|روم|روی|روید|رفت|رفتند|' +
  'آید|آیند|آییم|آیم|آیی|آیید|آمد|آمدند|' +
  'گوید|گویند|گوییم|گویم|گویی|گویید|گفت|گفتند|' +
  'داند|دانند|دانیم|دانم|دانی|دانید|دانست|دانستند|' +
  'خواهد|خواهند|خواهیم|خواهم|خواهی|خواهید|خواست|خواستند|' +
  'دارد|دارند|داریم|دارم|داری|دارید|داشت|داشتند|' +
  'بیند|بینند|بینیم|بینم|بینی|بینید|' +
  'خواند|خوانند|خوانیم|خوانم|خوانی|خوانید|' +
  'نویسد|نویسند|نویسیم|نویسم|نویسی|نویسید|' +
  'سازد|سازند|سازیم|سازم|سازی|سازید';

const ZWNJ_VERB_REGEX = new RegExp(
  `(^|[\\s،.؛:!؟\\(\\[«])((?:ن)?می)\\s+(${COMMON_ZWNJ_VERBS})(?=$|[\\s،.؛:!؟\\)\\]»])`,
  'g'
);

function normalizeSpokenText(raw: string): string {
  return raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    // Strip markdown/decorative bullets that make TTS stumble
    .replace(/[*_`#~]+/g, ' ')
    .replace(/[•▪◆●▸►✓✔✕✖★☆→←↔]/g, (m) => {
      if (m === '→') return ' به ';
      if (m === '←') return ' از ';
      if (m === '↔') return ' معادل با ';
      return '، ';
    })
    .replace(/[-_=]{3,}/g, '، ')
    // Arabic -> standard Persian glyphs
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0640/g, '')
    .replace(/\u200f|\u200e/g, '')
    // Convert ASCII arrows, math & comparison symbols to spoken Persian
    .replace(/->|=>/g, ' به ')
    .replace(/<-/g, ' از ')
    .replace(/≥|>=\s*/g, ' بیشتر یا مساوی ')
    .replace(/≤|<=\s*/g, ' کمتر یا مساوی ')
    .replace(/≠|!=/g, ' مخالف ')
    .replace(/±/g, ' مثبت یا منفی ')
    .replace(/×/g, ' ضرب در ')
    .replace(/÷/g, ' تقسیم بر ')
    .replace(/°\s*[cC]|℃/g, ' درجه سلسیوس ')
    .replace(/°\s*[fF]|℉/g, ' درجه فارنهایت ')
    .replace(/\s*>\s*/g, ' بیشتر از ')
    .replace(/\s*<\s*/g, ' کمتر از ')
    .replace(/\s*=\s*/g, ' مساوی ')
    .replace(/\s*\+\s*/g, ' به اضافه ')
    .replace(/\s*&\s*/g, ' و ')
    .replace(/([\u0600-\u06FF])\s*\/\s*([\u0600-\u06FF])/g, '$1 یا $2')
    // Common scientific/study abbreviations
    .replace(/\bvs\.?\b/gi, 'در مقابل')
    .replace(/\be\.g\.?,?/gi, 'مثلاً')
    .replace(/\bi\.e\.?,?/gi, 'یعنی')
    .replace(/\betc\.?\b/gi, 'و غیره')
    .replace(/\bmmHg\b/g, 'میلی‌متر جیوه')
    .replace(/([0-9۰-۹])\s*mg\b/gi, '$1 میلی‌گرم')
    .replace(/([0-9۰-۹])\s*ml\b/gi, '$1 میلی‌لیتر')
    .replace(/([0-9۰-۹])\s*kg\b/gi, '$1 کیلوگرم')
    .replace(/([0-9۰-۹])\s*cm\b/gi, '$1 سانتی‌متر')
    .replace(/([0-9۰-۹])\s*km\b/gi, '$1 کیلومتر')
    .replace(/([0-9۰-۹])\s*Hz\b/gi, '$1 هرتز')
    // Common Persian study abbreviations
    .replace(/(^|[\s،.؛:!؟])ص\.\s*(?=[0-9۰-۹])/g, '$1صفحه ')
    .replace(/(^|[\s،.؛:!؟])ش\.\s*(?=[0-9۰-۹])/g, '$1شماره ')
    .replace(/(^|[\s،.؛:!؟])ج\.\s*(?=[0-9۰-۹])/g, '$1جلد ')
    .replace(/(^|[\s،.؛:!؟])ف\.\s*(?=[0-9۰-۹])/g, '$1فصل ')
    // Percentages
    .replace(/([0-9۰-۹])\s*[%٪]/g, '$1 درصد')
    // Normalize Persian punctuation for natural pauses and intonation
    .replace(/([\u0600-\u06FF])\s*\?(?=\s|$|[\u0600-\u06FF])/g, '$1؟')
    .replace(/([\u0600-\u06FF])\s*;\s*/g, '$1؛ ')
    .replace(/([\u0600-\u06FF]),\s*(?=[\u0600-\u06FF0-9۰-۹])/g, '$1، ')
    // Standard Persian half-space (ZWNJ) for clear pronunciation
    .replace(ZWNJ_VERB_REGEX, '$1$2\u200c$3')
    .replace(/([\u0600-\u06FF])\s+(ها|های|هایی|ترین)(?=$|[\s،.؛:!؟\)\]»])/g, '$1\u200c$2')
    // Clean redundant punctuation
    .replace(/([،.؛:!?؟])\s*[.،]+/g, '$1')
    .replace(/\s+([،.؛:!?؟])/g, '$1')
    .replace(/^[،.؛:\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCacheFilePath(voice: string, text: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`v6-96k-m6::${voice}::${text}`)
    .digest('hex');
  return path.join(CACHE_DIR, `${hash}.mp3`);
}

function pruneCacheIfNeeded() {
  try {
    const entries = fs
      .readdirSync(CACHE_DIR)
      .filter((name) => name.endsWith('.mp3'))
      .map((name) => {
        const full = path.join(CACHE_DIR, name);
        const stat = fs.statSync(full);
        return { full, mtimeMs: stat.mtimeMs };
      });
    if (entries.length <= MAX_CACHE_FILES) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const removeCount = entries.length - MAX_CACHE_FILES;
    for (let i = 0; i < removeCount; i += 1) {
      fs.unlinkSync(entries[i].full);
    }
  } catch {
    // Non-fatal
  }
}

async function synthesizeEdgeMp3Once(voice: string, text: string): Promise<Buffer> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 12000,
    synthesisTimeoutMs: 30000,
  });

  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    // Slightly calmer rate (-6%) makes Persian syllables and study terms significantly clearer
    const { audioStream } = tts.toStream(escapeXml(text), { rate: '-6%' });
    const chunks: Buffer[] = [];

    await new Promise<void>((resolve, reject) => {
      audioStream.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      audioStream.on('end', () => resolve());
      audioStream.on('error', (err: Error) => reject(err));
    });

    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0) {
      throw new Error('Empty audio buffer received');
    }
    return buffer;
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore close errors
    }
  }
}

async function synthesizeEdgeMp3(voice: string, text: string): Promise<Buffer> {
  try {
    return await synthesizeEdgeMp3Once(voice, text);
  } catch (firstErr) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      return await synthesizeEdgeMp3Once(voice, text);
    } catch {
      throw firstErr;
    }
  }
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '128kb' }));

  app.post('/api/tts', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice : DEFAULT_VOICE;
    const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_VOICE;
    const text = normalizeSpokenText(rawText).slice(0, MAX_TEXT_LENGTH);

    if (!text) {
      res.status(400).json({ error: 'متن برای خواندن صوتی خالی است.' });
      return;
    }

    const cachePath = getCacheFilePath(voice, text);
    try {
      if (fs.existsSync(cachePath)) {
        const cached = fs.readFileSync(cachePath);
        if (cached.length > 0) {
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', String(cached.length));
          res.setHeader('Cache-Control', 'private, max-age=86400');
          res.send(cached);
          return;
        }
      }
    } catch {
      // Continue with fresh synthesis
    }

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    try {
      const mp3Buffer = await synthesizeEdgeMp3(voice, text);

      try {
        fs.writeFileSync(cachePath, mp3Buffer);
        pruneCacheIfNeeded();
      } catch {
        // Non-fatal cache write failure
      }

      if (clientClosed) return;

      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(mp3Buffer.length));
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(mp3Buffer);
    } catch (err) {
      console.error('Edge TTS synthesis error:', err);
      if (!clientClosed && !res.headersSent) {
        res.status(502).json({
          error: 'تولید صدای فارسی در حال حاضر ناموفق بود. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.',
        });
      }
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Study Space server running on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
