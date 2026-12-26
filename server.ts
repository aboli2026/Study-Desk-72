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
const CACHE_DIR = path.join(os.tmpdir(), 'studyspace-edge-tts-cache-v4');
const MAX_CACHE_FILES = 200;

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
    // Arabic -> standard Persian glyphs
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0640/g, '')
    .replace(/\u200f|\u200e/g, '')
    // Normalize spaces around Persian/ASCII punctuation without disturbing natural phrasing
    .replace(/([\u0600-\u06FF])\s*\?(?=\s|$|[\u0600-\u06FF])/g, '$1؟')
    .replace(/([\u0600-\u06FF])\s*;\s*/g, '$1؛ ')
    .replace(/([\u0600-\u06FF]),\s*(?=[\u0600-\u06FF0-9۰-۹])/g, '$1، ')
    // Percentage attached to digits reads cleanly as "درصد"
    .replace(/([0-9۰-۹])\s*[%٪]/g, '$1 درصد')
    // Insert standard Persian half-space in unambiguous می/نمی + verb pairs
    .replace(ZWNJ_VERB_REGEX, '$1$2\u200c$3')
    // Clean duplicate punctuation (preserve Persian question mark ؟)
    .replace(/([،.؛:!?؟])\s*[.،]+/g, '$1')
    .replace(/\s+([،.؛:!?؟])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCacheFilePath(voice: string, text: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`v4-96k::${voice}::${text}`)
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
    // Keep natural default prosody (no pitch/rate distortion); upgrade encoding clarity to 96kbps
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(escapeXml(text));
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
          error: 'تولید صدای فارسی در حال حاضر ناموفق بود. لحظه‌ای بعد دوباره تلاش کنید.',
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
