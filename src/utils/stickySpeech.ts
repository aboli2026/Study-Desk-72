import { useSyncExternalStore } from 'react';

export const STICKY_TTS_RATES = [0.75, 0.9, 1, 1.15, 1.25, 1.5, 1.75] as const;

const VOICE_STORAGE_KEY = 'study_sticky_tts_voice';
const RATE_STORAGE_KEY = 'study_sticky_tts_rate';
const AUTO_ADVANCE_STORAGE_KEY = 'study_sticky_tts_auto_next';
const LOOP_STORAGE_KEY = 'study_sticky_tts_loop';
const CAPTIONS_STORAGE_KEY = 'study_sticky_tts_captions';
const AUTO_ADVANCE_PAUSE_MS = 450;
const MAX_CHUNK_CHARS = 560;
const MAX_MEM_CACHE_ITEMS = 60;
const IDB_NAME = 'studyspace_tts_cache_v9';
const IDB_STORE = 'audio_chunks';

export type SpeechStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface SentenceBoundary {
  start: number;
  duration: number;
  text: string;
}

export interface StickySpeechQueueItem {
  id: string;
  title: string;
  text: string;
}

export interface SpeechVoiceOption {
  id: string;
  name: string;
  shortName: string;
}

export const PERSIAN_NEURAL_VOICES: readonly SpeechVoiceOption[] = [
  { id: 'fa-IR-DilaraNeural', name: 'دلارا (فارسی · زن)', shortName: 'دلارا' },
  { id: 'fa-IR-FaridNeural', name: 'فرید (فارسی · مرد)', shortName: 'فرید' },
  { id: 'en-US-AvaMultilingualNeural', name: 'آوا (دوزبانه · فارسی و انگلیسی)', shortName: 'آوا' },
] as const;

const DEFAULT_VOICE_ID = PERSIAN_NEURAL_VOICES[0].id;

interface CachedSpeechEntry {
  blob: Blob;
  boundaries: SentenceBoundary[];
}

export interface StickySpeechState {
  activeNoteId: string | null;
  activeNoteTitle: string;
  status: SpeechStatus;
  currentTime: number;
  duration: number;
  currentChunkIndex: number;
  totalChunks: number;
  currentSentenceText: string;
  currentSentenceIndex: number;
  totalSentences: number;
  loadingMessage: string | null;
  errorMessage: string | null;
  selectedVoiceUri: string;
  availableVoices: readonly SpeechVoiceOption[];
  rate: number;
  autoAdvance: boolean;
  loopCurrent: boolean;
  showCaptions: boolean;
  isDownloading: boolean;
  hasPrevInQueue: boolean;
  hasNextInQueue: boolean;
  queuePosition: number;
  queueTotal: number;
}

function loadSavedVoiceId(): string {
  try {
    const saved = localStorage.getItem(VOICE_STORAGE_KEY) || '';
    if (PERSIAN_NEURAL_VOICES.some((v) => v.id === saved)) {
      return saved;
    }
  } catch {}
  return DEFAULT_VOICE_ID;
}

function loadSavedRate(): number {
  try {
    const saved = Number(localStorage.getItem(RATE_STORAGE_KEY));
    if (STICKY_TTS_RATES.includes(saved as (typeof STICKY_TTS_RATES)[number])) {
      return saved;
    }
  } catch {}
  return 1;
}

function loadSavedBool(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === 'true';
  } catch {}
  return fallback;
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
  'بیند|بینند|بینیم|بینم|بینی|بینید|دید|دیدند|' +
  'خواند|خوانند|خوانیم|خوانم|خوانی|خوانید|خواندند|' +
  'نویسد|نویسند|نویسیم|نویسم|نویسی|نویسید|نوشت|نوشتند|' +
  'سازد|سازند|سازیم|سازم|سازی|سازید|ساخت|ساختند|' +
  'رسد|رسند|رسیم|رسم|رسی|رسید|رسیدند|' +
  'یافت|یابد|یابند|یابیم|یابم|یابی|یابید|' +
  'ماند|مانند|مانیم|مانم|مانی|مانید|' +
  'گذارد|گذارند|گذاریم|گذارم|گذاری|گذارید|' +
  'پردازد|پردازند|پردازیم|پردازم|پردازی|پردازید';

const ZWNJ_VERB_REGEX = new RegExp(
  `(^|[\\s،.؛:!؟\\(\\[«])((?:ن)?می)\\s+(${COMMON_ZWNJ_VERBS})(?=$|[\\s،.؛:!؟\\)\\]»])`,
  'g'
);

function normalizeTextForSpeech(text: string): string {
  return text
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0640/g, '')
    .replace(/\u200f|\u200e|\u200b/g, '')
    .replace(/([\u0600-\u06FF])\s*\?(?=\s|$|[\u0600-\u06FF])/g, '$1؟')
    .replace(/([\u0600-\u06FF])\s*;\s*/g, '$1؛ ')
    .replace(/([\u0600-\u06FF]),\s*(?=[\u0600-\u06FF0-9۰-۹])/g, '$1، ')
    .replace(/([0-9۰-۹])\s*[%٪]/g, '$1 درصد')
    .replace(ZWNJ_VERB_REGEX, '$1$2\u200c$3')
    .replace(/([،.؛:!?؟])\s*[.،]+/g, '$1')
    .replace(/\s+([،.؛:!?؟])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function estimateChunkDurationSec(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.2, words / 2.3);
}

function splitTextIntoChunks(text: string): string[] {
  const normalized = normalizeTextForSpeech(text);
  if (!normalized) return [];
  if (normalized.length <= MAX_CHUNK_CHARS) return [normalized];

  const rawParts = normalized.split(/(?<=[.!؟?؛\n])\s+/);
  const chunks: string[] = [];
  let buffer = '';

  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const candidate = buffer ? `${buffer} ${trimmed}` : trimmed;
    if (candidate.length <= MAX_CHUNK_CHARS) {
      buffer = candidate;
      continue;
    }
    if (buffer) {
      chunks.push(buffer.trim());
      buffer = '';
    }
    if (trimmed.length <= MAX_CHUNK_CHARS) {
      buffer = trimmed;
      continue;
    }
    const subParts = trimmed.split(/(?<=[،,])\s+/);
    for (const sub of subParts) {
      const subCandidate = buffer ? `${buffer} ${sub}` : sub;
      if (subCandidate.length <= MAX_CHUNK_CHARS) {
        buffer = subCandidate;
      } else {
        if (buffer) chunks.push(buffer.trim());
        if (sub.length <= MAX_CHUNK_CHARS) {
          buffer = sub;
        } else {
          const words = sub.split(' ');
          let wordBuf = '';
          for (const w of words) {
            const wc = wordBuf ? `${wordBuf} ${w}` : w;
            if (wc.length <= MAX_CHUNK_CHARS) {
              wordBuf = wc;
            } else {
              if (wordBuf) chunks.push(wordBuf.trim());
              wordBuf = w;
            }
          }
          buffer = wordBuf;
        }
      }
    }
  }

  if (buffer.trim()) chunks.push(buffer.trim());
  return chunks;
}

// Persistent IndexedDB cache storing MP3 audio + exact sentence boundaries for offline replay
let idbPromise: Promise<IDBDatabase | null> | null = null;

function openAudioCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;

  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function readFromIdbCache(key: string): Promise<CachedSpeechEntry | null> {
  const db = await openAudioCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => {
        const val = req.result;
        if (val && val.blob instanceof Blob) {
          resolve({
            blob: val.blob,
            boundaries: Array.isArray(val.boundaries) ? val.boundaries : [],
          });
        } else if (val instanceof Blob) {
          resolve({ blob: val, boundaries: [] });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeToIdbCache(key: string, entry: CachedSpeechEntry): Promise<void> {
  const db = await openAudioCacheDb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(entry, key);
  } catch {
    // Non-fatal
  }
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

let state: StickySpeechState = {
  activeNoteId: null,
  activeNoteTitle: '',
  status: 'idle',
  currentTime: 0,
  duration: 0,
  currentChunkIndex: 0,
  totalChunks: 0,
  currentSentenceText: '',
  currentSentenceIndex: 0,
  totalSentences: 0,
  loadingMessage: null,
  errorMessage: null,
  selectedVoiceUri: typeof window !== 'undefined' ? loadSavedVoiceId() : DEFAULT_VOICE_ID,
  availableVoices: PERSIAN_NEURAL_VOICES,
  rate: typeof window !== 'undefined' ? loadSavedRate() : 1,
  autoAdvance: typeof window !== 'undefined' ? loadSavedBool(AUTO_ADVANCE_STORAGE_KEY, true) : true,
  loopCurrent: typeof window !== 'undefined' ? loadSavedBool(LOOP_STORAGE_KEY, false) : false,
  showCaptions: typeof window !== 'undefined' ? loadSavedBool(CAPTIONS_STORAGE_KEY, true) : true,
  isDownloading: false,
  hasPrevInQueue: false,
  hasNextInQueue: false,
  queuePosition: 0,
  queueTotal: 0,
};

let currentChunks: string[] = [];
let chunkDurationsSec: number[] = [];
let chunkBoundaries: SentenceBoundary[][] = [];
let currentChunkIdx = 0;
let currentRunToken = 0;
let lastPlayedText = '';
let currentNoteId: string | null = null;
let autoAdvanceTimerId: number | null = null;
let activeAudio: HTMLAudioElement | null = null;
let activeObjectUrl: string | null = null;
let activeMediaSource: MediaElementAudioSourceNode | null = null;
let activeAbortController: AbortController | null = null;
let speechQueue: StickySpeechQueueItem[] = [];
let onQueueAdvanceListener: ((noteId: string) => void) | null = null;

// Warm, fatigue-free audiobook mastering chain:
// high-pass (75Hz) -> low-shelf warmth (165Hz +0.9dB) -> soft clarity (2.95kHz +1.1dB)
// -> de-esser (6.2kHz -2.0dB) -> gentle air rolloff (10.8kHz) -> soft compressor (-14dB, 2.2:1) -> gain (1.08)
const SPEECH_MASTER_GAIN = 1.08;
let masterAudioCtx: AudioContext | null = null;
let masterInputNode: AudioNode | null = null;

function ensureMasteringChain(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  try {
    if (!masterAudioCtx || masterAudioCtx.state === 'closed') {
      masterAudioCtx = new AudioCtx();

      const highPass = masterAudioCtx.createBiquadFilter();
      highPass.type = 'highpass';
      highPass.frequency.value = 75;
      highPass.Q.value = 0.7;

      const warmth = masterAudioCtx.createBiquadFilter();
      warmth.type = 'lowshelf';
      warmth.frequency.value = 165;
      warmth.gain.value = 0.9;

      const presence = masterAudioCtx.createBiquadFilter();
      presence.type = 'peaking';
      presence.frequency.value = 2950;
      presence.Q.value = 0.9;
      presence.gain.value = 1.1;

      const deEsser = masterAudioCtx.createBiquadFilter();
      deEsser.type = 'peaking';
      deEsser.frequency.value = 6200;
      deEsser.Q.value = 2.2;
      deEsser.gain.value = -2.0;

      const airRolloff = masterAudioCtx.createBiquadFilter();
      airRolloff.type = 'lowpass';
      airRolloff.frequency.value = 10800;
      airRolloff.Q.value = 0.7;

      const compressor = masterAudioCtx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 2.2;
      compressor.attack.value = 0.015;
      compressor.release.value = 0.22;

      const gain = masterAudioCtx.createGain();
      gain.gain.value = SPEECH_MASTER_GAIN;

      highPass.connect(warmth);
      warmth.connect(presence);
      presence.connect(deEsser);
      deEsser.connect(airRolloff);
      airRolloff.connect(compressor);
      compressor.connect(gain);
      gain.connect(masterAudioCtx.destination);

      masterInputNode = highPass;
    }
    if (masterAudioCtx.state === 'suspended') {
      void masterAudioCtx.resume().catch(() => {});
    }
    return masterAudioCtx;
  } catch {
    return null;
  }
}

function attachMasteringChain(audio: HTMLAudioElement) {
  audio.volume = 1;
  const ctx = ensureMasteringChain();
  if (!ctx || !masterInputNode) return;
  try {
    const source = ctx.createMediaElementSource(audio);
    source.connect(masterInputNode);
    activeMediaSource = source;
  } catch {
    // Graceful fallback: plain audio playback at volume = 1
  }
}

const memCache = new Map<string, CachedSpeechEntry>();
const inflightFetches = new Map<string, Promise<CachedSpeechEntry>>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function findQueueIndex(noteId: string | null): number {
  if (!noteId || speechQueue.length === 0) return -1;
  return speechQueue.findIndex((item) => item.id === noteId);
}

function findPrevQueueItem(noteId: string | null): StickySpeechQueueItem | null {
  const idx = findQueueIndex(noteId);
  if (idx <= 0) return null;
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (speechQueue[i].text.trim()) return speechQueue[i];
  }
  return null;
}

function findNextQueueItem(noteId: string | null): StickySpeechQueueItem | null {
  const idx = findQueueIndex(noteId);
  if (idx === -1 || speechQueue.length <= 1) return null;
  for (let i = idx + 1; i < speechQueue.length; i += 1) {
    if (speechQueue[i].text.trim()) return speechQueue[i];
  }
  return null;
}

function findNoteTitle(noteId: string | null): string {
  if (!noteId) return '';
  const item = speechQueue.find((q) => q.id === noteId);
  return item?.title || '';
}

function updateState(patch: Partial<StickySpeechState>) {
  const nextActiveId =
    patch.activeNoteId !== undefined ? patch.activeNoteId : state.activeNoteId;
  const qIdx = findQueueIndex(nextActiveId);
  const queueTotal = qIdx !== -1 ? speechQueue.length : 0;
  const queuePosition = qIdx !== -1 ? qIdx + 1 : 0;
  const hasPrevInQueue = Boolean(findPrevQueueItem(nextActiveId));
  const hasNextInQueue = Boolean(findNextQueueItem(nextActiveId));
  const activeNoteTitle =
    patch.activeNoteTitle !== undefined
      ? patch.activeNoteTitle
      : findNoteTitle(nextActiveId) || state.activeNoteTitle;

  state = {
    ...state,
    ...patch,
    activeNoteTitle,
    hasPrevInQueue,
    hasNextInQueue,
    queuePosition,
    queueTotal,
  };
  syncMediaSessionState();
  emit();
}

function computeTotalDurationSec(): number {
  const sum = chunkDurationsSec.reduce((acc, d) => acc + d, 0);
  return Math.max(0.5, sum);
}

function computeElapsedBeforeChunk(index: number): number {
  let sum = 0;
  for (let i = 0; i < index && i < chunkDurationsSec.length; i += 1) {
    sum += chunkDurationsSec[i];
  }
  return sum;
}

function resolveSentenceAtChunkTime(
  chunkIdx: number,
  localTimeSec: number
): { text: string; index: number; total: number } {
  const bounds = chunkBoundaries[chunkIdx] || [];
  if (bounds.length === 0) {
    return { text: '', index: 0, total: 0 };
  }
  let chosen = 0;
  for (let i = 0; i < bounds.length; i += 1) {
    if (localTimeSec >= bounds[i].start - 0.08) {
      chosen = i;
    } else {
      break;
    }
  }
  return {
    text: bounds[chosen]?.text || '',
    index: chosen + 1,
    total: bounds.length,
  };
}

function clearTimers() {
  if (autoAdvanceTimerId !== null) {
    window.clearTimeout(autoAdvanceTimerId);
    autoAdvanceTimerId = null;
  }
}

function abortPendingFetch() {
  if (activeAbortController) {
    try {
      activeAbortController.abort();
    } catch {}
    activeAbortController = null;
  }
}

function cleanupAudioElement() {
  if (activeMediaSource) {
    try {
      activeMediaSource.disconnect();
    } catch {}
    activeMediaSource = null;
  }
  if (activeAudio) {
    activeAudio.onended = null;
    activeAudio.onerror = null;
    activeAudio.ontimeupdate = null;
    activeAudio.onloadedmetadata = null;
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch {}
    activeAudio = null;
  }
  if (activeObjectUrl) {
    try {
      URL.revokeObjectURL(activeObjectUrl);
    } catch {}
    activeObjectUrl = null;
  }
}

function applyAudioPlaybackRate(audio: HTMLAudioElement, rate: number) {
  audio.playbackRate = rate;
  const mediaEl = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in mediaEl) mediaEl.preservesPitch = true;
  if ('webkitPreservesPitch' in mediaEl) mediaEl.webkitPreservesPitch = true;
  if ('mozPreservesPitch' in mediaEl) mediaEl.mozPreservesPitch = true;
}

function getCacheKey(voiceId: string, text: string): string {
  return `v9::${voiceId}::${text}`;
}

function saveToMemCache(key: string, entry: CachedSpeechEntry) {
  if (memCache.size >= MAX_MEM_CACHE_ITEMS) {
    const oldest = memCache.keys().next().value;
    if (oldest) memCache.delete(oldest);
  }
  memCache.set(key, entry);
}

type ElectronTTSResult =
  | {
      ok: true;
      audio: Uint8Array | ArrayBuffer;
      mimeType?: string;
      boundaries?: SentenceBoundary[];
    }
  | { ok: false; error?: string };

interface ElectronTTSBridge {
  synthesize: (payload: { voice: string; text: string }) => Promise<ElectronTTSResult>;
}

function getElectronTTSBridge(): ElectronTTSBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as Window & { electronTTS?: ElectronTTSBridge }).electronTTS;
  return candidate && typeof candidate.synthesize === 'function' ? candidate : null;
}

async function fetchSpeechEntry(
  voiceId: string,
  text: string,
  signal?: AbortSignal
): Promise<CachedSpeechEntry> {
  const key = getCacheKey(voiceId, text);
  const inMem = memCache.get(key);
  if (inMem) return inMem;

  const inIdb = await readFromIdbCache(key);
  if (inIdb && inIdb.blob.size > 0) {
    saveToMemCache(key, inIdb);
    return inIdb;
  }

  const existing = inflightFetches.get(key);
  if (existing && !signal) return existing;

  const requestPromise = (async (): Promise<CachedSpeechEntry> => {
    const electronTTS = getElectronTTSBridge();
    if (electronTTS) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const result = await electronTTS.synthesize({ voice: voiceId, text });
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (!result || !result.ok) {
        throw new Error(
          result?.error || 'تولید صدای فارسی در نسخه دسکتاپ با خطا مواجه شد.'
        );
      }
      const raw = result.audio;
      const bytes = raw instanceof Uint8Array ? new Uint8Array(raw) : new Uint8Array(raw);
      if (bytes.byteLength === 0) {
        throw new Error('فایل صوتی دریافتی خالی بود.');
      }
      const entry: CachedSpeechEntry = {
        blob: new Blob([bytes], { type: result.mimeType || 'audio/mpeg' }),
        boundaries: Array.isArray(result.boundaries) ? result.boundaries : [],
      };
      saveToMemCache(key, entry);
      void writeToIdbCache(key, entry);
      return entry;
    }

    let resp: Response;
    try {
      resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice: voiceId, text, includeBoundaries: true }),
        signal,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
        throw new Error(
          'سرویس پخش صدای فارسی در این نسخه دسکتاپ فعال نیست. نسخه جدید را با فایل‌های به‌روزشده electron دوباره بسازید.'
        );
      }
      throw new Error(
        'ارتباط با سرور پخش صدای فارسی برقرار نشد. اینترنت یا اجرای سرور را بررسی کنید.'
      );
    }

    if (!resp.ok) {
      let msg = 'ساخت صدای فارسی با خطا مواجه شد.';
      try {
        const errData = (await resp.json()) as { error?: string };
        if (errData?.error) msg = errData.error;
      } catch {}
      throw new Error(msg);
    }

    const contentType = (resp.headers.get('Content-Type') || '').toLowerCase();
    let entry: CachedSpeechEntry;

    if (contentType.includes('application/json')) {
      const payload = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        boundaries?: SentenceBoundary[];
      };
      if (!payload?.audioBase64) {
        throw new Error('فایل صوتی دریافتی خالی بود.');
      }
      entry = {
        blob: base64ToBlob(payload.audioBase64, payload.mimeType || 'audio/mpeg'),
        boundaries: Array.isArray(payload.boundaries) ? payload.boundaries : [],
      };
    } else {
      const rawBlob = await resp.blob();
      if (rawBlob.size === 0) {
        throw new Error('فایل صوتی دریافتی خالی بود.');
      }
      const mime = contentType || rawBlob.type || 'audio/mpeg';
      entry = {
        blob: rawBlob.type === mime ? rawBlob : new Blob([rawBlob], { type: mime }),
        boundaries: [],
      };
    }

    saveToMemCache(key, entry);
    void writeToIdbCache(key, entry);
    return entry;
  })();

  if (!signal) {
    inflightFetches.set(key, requestPromise);
    requestPromise.finally(() => inflightFetches.delete(key));
  }

  return requestPromise;
}

let mediaSessionBound = false;

function ensureMediaSessionHandlers() {
  if (mediaSessionBound || typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  mediaSessionBound = true;
  const ms = navigator.mediaSession;
  try {
    ms.setActionHandler('play', () => {
      if (state.activeNoteId && lastPlayedText && state.status === 'paused') {
        void toggleStickySpeech(state.activeNoteId, lastPlayedText);
      }
    });
    ms.setActionHandler('pause', () => {
      if (state.activeNoteId && lastPlayedText && state.status === 'playing') {
        void toggleStickySpeech(state.activeNoteId, lastPlayedText);
      }
    });
    ms.setActionHandler('seekbackward', (details) => {
      seekStickySpeechRelative(-(details.seekOffset || 10));
    });
    ms.setActionHandler('seekforward', (details) => {
      seekStickySpeechRelative(details.seekOffset || 10);
    });
    ms.setActionHandler('previoustrack', () => {
      if (!skipToPrevStickyInQueue()) jumpToPrevSentence();
    });
    ms.setActionHandler('nexttrack', () => {
      if (!skipToNextStickyInQueue()) jumpToNextSentence();
    });
    ms.setActionHandler('stop', () => {
      stopStickySpeech();
    });
  } catch {
    // Non-fatal on browsers lacking specific handlers
  }
}

function syncMediaSessionState() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  try {
    if (!state.activeNoteId || state.status === 'idle') {
      ms.playbackState = 'none';
      return;
    }
    ensureMediaSessionHandlers();
    ms.playbackState = state.status === 'playing' ? 'playing' : 'paused';
    const voiceObj = PERSIAN_NEURAL_VOICES.find((v) => v.id === state.selectedVoiceUri);
    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: state.activeNoteTitle || 'یادداشت چسبان',
        artist: voiceObj ? `گوینده: ${voiceObj.shortName}` : 'میز مطالعه',
        album: 'میز مطالعه',
      });
    }
  } catch {
    // Ignore unsupported MediaSession calls
  }
}

function handlePlaybackFinished(runToken: number) {
  if (runToken !== currentRunToken) return;
  clearTimers();
  cleanupAudioElement();

  if (state.loopCurrent && currentNoteId && lastPlayedText) {
    void playFromChunk(0, 0, runToken, state.selectedVoiceUri);
    return;
  }

  if (state.autoAdvance) {
    const nextItem = findNextQueueItem(currentNoteId);
    if (nextItem) {
      updateState({
        status: 'loading',
        currentTime: 0,
        currentSentenceText: '',
        loadingMessage: 'در حال رفتن به یادداشت بعدی...',
        errorMessage: null,
      });
      autoAdvanceTimerId = window.setTimeout(() => {
        autoAdvanceTimerId = null;
        if (runToken !== currentRunToken || !state.autoAdvance) return;
        onQueueAdvanceListener?.(nextItem.id);
        void toggleStickySpeech(nextItem.id, nextItem.text);
      }, AUTO_ADVANCE_PAUSE_MS);
      return;
    }
  }

  updateState({
    status: 'idle',
    currentTime: 0,
    currentChunkIndex: 0,
    currentSentenceText: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
    loadingMessage: null,
  });
}

async function playFromChunk(
  index: number,
  offsetSec: number,
  runToken: number,
  voiceId: string
) {
  if (runToken !== currentRunToken) return;
  if (index >= currentChunks.length) {
    handlePlaybackFinished(runToken);
    return;
  }

  currentChunkIdx = index;
  const chunkText = currentChunks[index];
  const key = getCacheKey(voiceId, chunkText);

  if (!memCache.has(key)) {
    updateState({
      status: 'loading',
      currentChunkIndex: index,
      loadingMessage: index === 0 ? 'در حال آماده‌سازی صدا...' : 'در حال بارگذاری ادامه...',
      errorMessage: null,
    });
  }

  abortPendingFetch();
  const abortController = new AbortController();
  activeAbortController = abortController;

  try {
    const entry = await fetchSpeechEntry(voiceId, chunkText, abortController.signal);
    if (runToken !== currentRunToken) return;
    if (activeAbortController === abortController) {
      activeAbortController = null;
    }

    chunkBoundaries[index] = entry.boundaries;

    cleanupAudioElement();
    const objectUrl = URL.createObjectURL(entry.blob);
    activeObjectUrl = objectUrl;

    const audio = new Audio(objectUrl);
    activeAudio = audio;
    applyAudioPlaybackRate(audio, state.rate);
    attachMasteringChain(audio);

    const baseOffset = computeElapsedBeforeChunk(index);

    audio.onloadedmetadata = () => {
      if (runToken !== currentRunToken) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        chunkDurationsSec[index] = audio.duration;
        const totalDur = computeTotalDurationSec();
        if (offsetSec > 0 && offsetSec < audio.duration) {
          audio.currentTime = offsetSec;
        }
        updateState({
          duration: totalDur,
        });
      }
    };

    audio.ontimeupdate = () => {
      if (runToken !== currentRunToken || state.status !== 'playing') return;
      const totalDur = computeTotalDurationSec();
      const localTime = audio.currentTime || 0;
      const curTime = Math.min(totalDur, baseOffset + localTime);
      const sent = resolveSentenceAtChunkTime(index, localTime);
      updateState({
        currentTime: curTime,
        duration: totalDur,
        currentSentenceText: sent.text,
        currentSentenceIndex: sent.index,
        totalSentences: sent.total,
      });
    };

    audio.onended = () => {
      if (runToken !== currentRunToken) return;
      if (index + 1 < currentChunks.length) {
        void playFromChunk(index + 1, 0, runToken, voiceId);
      } else {
        handlePlaybackFinished(runToken);
      }
    };

    audio.onerror = () => {
      if (runToken !== currentRunToken) return;
      cleanupAudioElement();
      updateState({
        status: 'error',
        loadingMessage: null,
        errorMessage: 'پخش صدا با خطا مواجه شد. دوباره تلاش کنید.',
      });
    };

    await audio.play();
    if (runToken !== currentRunToken) {
      cleanupAudioElement();
      return;
    }

    const initialSent = resolveSentenceAtChunkTime(index, offsetSec);
    updateState({
      status: 'playing',
      currentChunkIndex: index,
      currentTime: Math.min(computeTotalDurationSec(), baseOffset + offsetSec),
      duration: computeTotalDurationSec(),
      currentSentenceText: initialSent.text,
      currentSentenceIndex: initialSent.index,
      totalSentences: initialSent.total,
      loadingMessage: null,
      errorMessage: null,
    });

    // Prefetch next chunks in the background for seamless gapless reading
    if (index + 1 < currentChunks.length) {
      const nextText = currentChunks[index + 1];
      if (!memCache.has(getCacheKey(voiceId, nextText))) {
        void fetchSpeechEntry(voiceId, nextText)
          .then(() => {
            if (runToken !== currentRunToken) return;
            if (index + 2 < currentChunks.length) {
              const afterNext = currentChunks[index + 2];
              if (!memCache.has(getCacheKey(voiceId, afterNext))) {
                void fetchSpeechEntry(voiceId, afterNext).catch(() => {});
              }
            }
          })
          .catch(() => {});
      } else if (index + 2 < currentChunks.length) {
        const afterNext = currentChunks[index + 2];
        if (!memCache.has(getCacheKey(voiceId, afterNext))) {
          void fetchSpeechEntry(voiceId, afterNext).catch(() => {});
        }
      }
    }
  } catch (err) {
    if (runToken !== currentRunToken) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    updateState({
      status: 'error',
      loadingMessage: null,
      errorMessage:
        err instanceof Error && err.message
          ? err.message
          : 'ارتباط برای تولید صدای فارسی برقرار نشد.',
    });
  }
}

export function setStickySpeechQueue(items: StickySpeechQueueItem[]): void {
  speechQueue = items.filter((item) => item.id && item.text.trim());
  const qIdx = findQueueIndex(state.activeNoteId);
  const queueTotal = qIdx !== -1 ? speechQueue.length : 0;
  const queuePosition = qIdx !== -1 ? qIdx + 1 : 0;
  const hasPrevInQueue = Boolean(findPrevQueueItem(state.activeNoteId));
  const hasNextInQueue = Boolean(findNextQueueItem(state.activeNoteId));
  if (
    hasPrevInQueue !== state.hasPrevInQueue ||
    hasNextInQueue !== state.hasNextInQueue ||
    queuePosition !== state.queuePosition ||
    queueTotal !== state.queueTotal
  ) {
    state = { ...state, hasPrevInQueue, hasNextInQueue, queuePosition, queueTotal };
    emit();
  }
}

export function setStickyAutoAdvanceListener(
  listener: ((noteId: string) => void) | null
): void {
  onQueueAdvanceListener = listener;
}

export function toggleStickyAutoAdvance(): void {
  const next = !state.autoAdvance;
  try {
    localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, String(next));
  } catch {}
  updateState({ autoAdvance: next });
}

export function toggleStickyLoop(): void {
  const next = !state.loopCurrent;
  try {
    localStorage.setItem(LOOP_STORAGE_KEY, String(next));
  } catch {}
  updateState({ loopCurrent: next });
}

export function toggleStickyCaptions(): void {
  const next = !state.showCaptions;
  try {
    localStorage.setItem(CAPTIONS_STORAGE_KEY, String(next));
  } catch {}
  updateState({ showCaptions: next });
}

export function skipToPrevStickyInQueue(): boolean {
  const prevItem = findPrevQueueItem(state.activeNoteId);
  if (!prevItem) return false;
  clearTimers();
  abortPendingFetch();
  cleanupAudioElement();
  onQueueAdvanceListener?.(prevItem.id);
  void toggleStickySpeech(prevItem.id, prevItem.text);
  return true;
}

export function skipToNextStickyInQueue(): boolean {
  const nextItem = findNextQueueItem(state.activeNoteId);
  if (!nextItem) return false;
  clearTimers();
  abortPendingFetch();
  cleanupAudioElement();
  onQueueAdvanceListener?.(nextItem.id);
  void toggleStickySpeech(nextItem.id, nextItem.text);
  return true;
}

export function seekStickySpeechRelative(deltaSeconds: number): void {
  if (currentChunks.length === 0) return;
  seekStickySpeech(state.currentTime + deltaSeconds);
}

export function jumpToPrevSentence(): void {
  if (currentChunks.length === 0) return;
  const bounds = chunkBoundaries[currentChunkIdx] || [];
  const localTime = activeAudio?.currentTime || 0;
  const base = computeElapsedBeforeChunk(currentChunkIdx);

  if (bounds.length > 0) {
    let curSentIdx = 0;
    for (let i = 0; i < bounds.length; i += 1) {
      if (localTime >= bounds[i].start - 0.08) curSentIdx = i;
    }
    const curStart = bounds[curSentIdx]?.start ?? 0;
    if (localTime - curStart > 1.8) {
      seekStickySpeech(base + curStart);
      return;
    }
    if (curSentIdx > 0) {
      seekStickySpeech(base + bounds[curSentIdx - 1].start);
      return;
    }
  }
  if (currentChunkIdx > 0) {
    const prevBase = computeElapsedBeforeChunk(currentChunkIdx - 1);
    seekStickySpeech(prevBase);
  } else {
    seekStickySpeech(0);
  }
}

export function jumpToNextSentence(): void {
  if (currentChunks.length === 0) return;
  const bounds = chunkBoundaries[currentChunkIdx] || [];
  const localTime = activeAudio?.currentTime || 0;
  const base = computeElapsedBeforeChunk(currentChunkIdx);

  if (bounds.length > 0) {
    for (let i = 0; i < bounds.length; i += 1) {
      if (bounds[i].start > localTime + 0.15) {
        seekStickySpeech(base + bounds[i].start);
        return;
      }
    }
  }
  if (currentChunkIdx + 1 < currentChunks.length) {
    const nextBase = computeElapsedBeforeChunk(currentChunkIdx + 1);
    seekStickySpeech(nextBase);
  }
}

export async function downloadActiveStickySpeech(titleHint?: string): Promise<void> {
  if (currentChunks.length === 0 || state.isDownloading) return;
  const voiceId = state.selectedVoiceUri;
  const chunksSnapshot = [...currentChunks];
  updateState({ isDownloading: true });
  try {
    const blobs: Blob[] = [];
    for (const chunk of chunksSnapshot) {
      const entry = await fetchSpeechEntry(voiceId, chunk);
      blobs.push(entry.blob);
    }
    const combined =
      blobs.length === 1 ? blobs[0] : new Blob(blobs, { type: 'audio/mpeg' });
    const rawName = (titleHint || state.activeNoteTitle || 'study-note-voice')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, '-')
      .slice(0, 60)
      .trim();
    const filename = `${rawName || 'study-note-voice'}.mp3`;
    const url = URL.createObjectURL(combined);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (err) {
    updateState({
      errorMessage:
        err instanceof Error && err.message
          ? err.message
          : 'ذخیره فایل صوتی انجام نشد.',
    });
  } finally {
    updateState({ isDownloading: false });
  }
}

/**
 * Converts sticky note title and rich HTML content into clean, natural spoken text
 * with brief pauses at headings, list items, and table cells.
 */
export function buildStickySpeechText(title?: string, content?: string): string {
  const cleanTitle = (title || '')
    .replace(/[\u200b\u200e\u200f\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  let body = content || '';

  if (body) {
    if (typeof DOMParser !== 'undefined') {
      const parser = new DOMParser();
      const doc = parser.parseFromString(body, 'text/html');
      doc.querySelectorAll('img, svg, script, style').forEach((n) => n.remove());

      // Preserve chemical formulas and simple exponents (H₂O, CO₂, cm², m³)
      const SUB_DIGITS: Record<string, string> = {
        '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
        '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
        '+': '₊', '-': '₋',
      };
      const SUP_DIGITS: Record<string, string> = {
        '2': '²', '3': '³', '+': '⁺', '-': '⁻',
      };
      doc.querySelectorAll('sub').forEach((sub) => {
        const raw = (sub.textContent || '').trim();
        if (raw && [...raw].every((ch) => ch in SUB_DIGITS)) {
          sub.replaceWith([...raw].map((ch) => SUB_DIGITS[ch]).join(''));
        }
      });
      doc.querySelectorAll('sup').forEach((sup) => {
        const raw = (sup.textContent || '').trim();
        if (raw && [...raw].every((ch) => ch in SUP_DIGITS)) {
          sup.replaceWith([...raw].map((ch) => SUP_DIGITS[ch]).join(''));
        }
      });

      doc.querySelectorAll('br').forEach((br) => {
        const prevText = (br.previousSibling?.textContent || '').trim();
        if (!prevText) {
          br.replaceWith(' ');
          return;
        }
        if (/[.!؟?:؛]$/.test(prevText)) {
          br.replaceWith(' ');
          return;
        }
        const words = prevText.split(/\s+/).filter(Boolean).length;
        br.replaceWith(words >= 4 ? '. ' : '، ');
      });

      doc.querySelectorAll('td, th').forEach((cell) => {
        const txt = (cell.textContent || '').trim();
        if (txt && !/[،.؛:!?؟]$/.test(txt)) {
          cell.append('، ');
        }
      });

      const blocks = doc.querySelectorAll('p, div, li, tr, blockquote, h1, h2, h3, h4, h5, h6');
      blocks.forEach((block) => {
        const hasChildBlock = block.querySelector(
          'p, div, li, tr, blockquote, h1, h2, h3, h4, h5, h6'
        );
        if (hasChildBlock) return;
        const txt = (block.textContent || '').trim();
        if (!txt) return;
        if (/^H[1-6]$/.test(block.tagName) && txt.length <= 90) {
          if (!/[.!؟?:؛]$/.test(txt)) {
            block.append(': ');
          } else {
            block.append(' ');
          }
          return;
        }
        if (!/[.!؟?:؛،]$/.test(txt)) {
          block.append('. ');
        } else {
          block.append(' ');
        }
      });

      body = doc.body.textContent || '';
    } else {
      body = body.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
    }
  }

  // Preserve meaningful plain-text line breaks (e.g. sticky notes typed with Enter)
  const lines = body
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b\u200e\u200f\uFEFF]/g, '')
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:#{1,6}\s+|\[[ xX✓✔]\]\s*|[☐☑✓✔•▪◆●▸►\-*]\s+)/, '')
        .replace(/[-_=]{3,}/g, ' ')
        .trim()
    )
    .filter(Boolean);

  const joinedLines = lines
    .map((line) => {
      if (/[.!؟?:؛،]$/.test(line)) return line;
      const wordCount = line.split(/\s+/).filter(Boolean).length;
      return wordCount >= 3 ? `${line}.` : `${line}،`;
    })
    .join(' ');

  const cleanBody = joinedLines
    .replace(/[•▪◆●▸►✓✔✕✖☐☑]/g, '، ')
    .replace(/\s+/g, ' ')
    .replace(/([،.؛:!?؟])\s*[.،]+/g, '$1')
    .replace(/\s+([،.؛:!?؟])/g, '$1')
    .replace(/^\s*[.،؛:]+\s*/, '')
    .trim();

  const isDefaultTitle = !cleanTitle || cleanTitle === 'یادداشت چسبان';
  if (cleanBody && !isDefaultTitle && !cleanBody.startsWith(cleanTitle)) {
    const titleSep = /[.!؟?:؛]$/.test(cleanTitle) ? ' ' : ': ';
    return `${cleanTitle}${titleSep}${cleanBody}`;
  }
  if (cleanBody) return cleanBody;
  if (!isDefaultTitle) return cleanTitle;
  return '';
}

export async function toggleStickySpeech(
  noteId: string,
  text: string,
  forceRestart = false
): Promise<void> {
  const trimmed = text.trim();
  if (!trimmed) {
    updateState({
      activeNoteId: noteId,
      status: 'error',
      errorMessage: 'متن این یادداشت برای خواندن خالی است.',
    });
    return;
  }

  // Unlock/resume Web Audio mastering chain inside user gesture
  ensureMasteringChain();

  // Toggle play/pause if same note and same text already active
  if (
    !forceRestart &&
    state.activeNoteId === noteId &&
    lastPlayedText === trimmed
  ) {
    if (state.status === 'playing' && activeAudio) {
      activeAudio.pause();
      updateState({ status: 'paused' });
      return;
    }

    if (state.status === 'paused' && activeAudio) {
      try {
        applyAudioPlaybackRate(activeAudio, state.rate);
        await activeAudio.play();
        updateState({ status: 'playing', errorMessage: null });
        return;
      } catch {
        // Fall through to replay chunk
      }
    }
  }

  currentRunToken += 1;
  const runToken = currentRunToken;
  clearTimers();
  abortPendingFetch();
  cleanupAudioElement();

  currentNoteId = noteId;
  lastPlayedText = trimmed;
  currentChunks = splitTextIntoChunks(trimmed);
  chunkDurationsSec = currentChunks.map(estimateChunkDurationSec);
  chunkBoundaries = currentChunks.map(() => []);
  currentChunkIdx = 0;

  if (currentChunks.length === 0) {
    updateState({
      activeNoteId: noteId,
      status: 'error',
      errorMessage: 'متن این یادداشت قابل خواندن نیست.',
    });
    return;
  }

  updateState({
    activeNoteId: noteId,
    status: 'loading',
    currentTime: 0,
    duration: computeTotalDurationSec(),
    currentChunkIndex: 0,
    totalChunks: currentChunks.length,
    currentSentenceText: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
    loadingMessage: 'در حال آماده‌سازی صدا...',
    errorMessage: null,
  });

  void playFromChunk(0, 0, runToken, state.selectedVoiceUri);
}

export function stopStickySpeech(): void {
  currentRunToken += 1;
  clearTimers();
  abortPendingFetch();
  cleanupAudioElement();
  currentChunks = [];
  chunkDurationsSec = [];
  chunkBoundaries = [];
  currentChunkIdx = 0;
  currentNoteId = null;
  lastPlayedText = '';
  updateState({
    activeNoteId: null,
    activeNoteTitle: '',
    status: 'idle',
    currentTime: 0,
    duration: 0,
    currentChunkIndex: 0,
    totalChunks: 0,
    currentSentenceText: '',
    currentSentenceIndex: 0,
    totalSentences: 0,
    loadingMessage: null,
    errorMessage: null,
    isDownloading: false,
  });
}

export function seekStickySpeech(seconds: number): void {
  if (currentChunks.length === 0) return;
  const totalDur = computeTotalDurationSec();
  const clamped = Math.max(0, Math.min(totalDur, seconds));

  let acc = 0;
  let targetChunk = 0;
  let offsetInChunk = 0;
  for (let i = 0; i < chunkDurationsSec.length; i += 1) {
    const d = chunkDurationsSec[i];
    if (clamped < acc + d || i === chunkDurationsSec.length - 1) {
      targetChunk = i;
      offsetInChunk = Math.max(0, clamped - acc);
      break;
    }
    acc += d;
  }

  if (targetChunk === currentChunkIdx && activeAudio && Number.isFinite(activeAudio.duration)) {
    activeAudio.currentTime = Math.min(activeAudio.duration - 0.05, offsetInChunk);
    const sent = resolveSentenceAtChunkTime(targetChunk, activeAudio.currentTime);
    updateState({
      currentTime: clamped,
      currentSentenceText: sent.text,
      currentSentenceIndex: sent.index,
      totalSentences: sent.total,
    });
    return;
  }

  currentRunToken += 1;
  const runToken = currentRunToken;
  clearTimers();
  abortPendingFetch();
  cleanupAudioElement();
  updateState({
    currentTime: clamped,
    currentChunkIndex: targetChunk,
  });
  void playFromChunk(targetChunk, offsetInChunk, runToken, state.selectedVoiceUri);
}

export function setStickySpeechRate(rate: number): void {
  try {
    localStorage.setItem(RATE_STORAGE_KEY, String(rate));
  } catch {}
  if (activeAudio) {
    applyAudioPlaybackRate(activeAudio, rate);
  }
  updateState({ rate });
}

export function cycleStickySpeechRate(): void {
  const idx = STICKY_TTS_RATES.indexOf(state.rate as (typeof STICKY_TTS_RATES)[number]);
  const next = STICKY_TTS_RATES[(idx + 1) % STICKY_TTS_RATES.length];
  setStickySpeechRate(next);
}

export function setStickySpeechVoice(
  voiceId: string,
  noteId?: string,
  text?: string
): void {
  if (!PERSIAN_NEURAL_VOICES.some((v) => v.id === voiceId)) return;
  try {
    localStorage.setItem(VOICE_STORAGE_KEY, voiceId);
  } catch {}

  const shouldReplay =
    Boolean(noteId && text) &&
    state.activeNoteId === noteId &&
    (state.status === 'playing' || state.status === 'paused' || state.status === 'loading');

  updateState({ selectedVoiceUri: voiceId });

  if (shouldReplay && noteId && text) {
    void toggleStickySpeech(noteId, text, true);
  }
}

export function cycleStickySpeechVoice(noteId?: string, text?: string): void {
  const idx = PERSIAN_NEURAL_VOICES.findIndex((v) => v.id === state.selectedVoiceUri);
  const next = PERSIAN_NEURAL_VOICES[(idx + 1) % PERSIAN_NEURAL_VOICES.length];
  setStickySpeechVoice(next.id, noteId, text);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): StickySpeechState {
  return state;
}

export function useStickySpeech(): StickySpeechState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
