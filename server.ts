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
  'en-US-AvaMultilingualNeural',
]);
const BILINGUAL_VOICES = new Set(['en-US-AvaMultilingualNeural']);
const DEFAULT_VOICE = 'fa-IR-DilaraNeural';
const MAX_TEXT_LENGTH = 2500;
const CACHE_DIR = path.join(os.tmpdir(), 'studyspace-edge-tts-cache-v9');
const MAX_CACHE_FILES = 280;

export interface SentenceBoundary {
  start: number;
  duration: number;
  text: string;
}

interface SynthesisResult {
  buffer: Buffer;
  boundaries: SentenceBoundary[];
}

const inflightSyntheses = new Map<string, Promise<SynthesisResult>>();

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

function stripDiacritics(text: string): string {
  // Keep standard Persian tanvin fathah (ً U+064B) visible while stripping short vowels & shadda
  return text.replace(/[\u064C-\u0652\u0670]/g, '');
}

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const JALALI_MONTHS = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];

function toPersianDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => PERSIAN_DIGITS[Number(d)]);
}

function toAsciiDigits(text: string): string {
  return text.replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)));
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
  'پردازد|پردازند|پردازیم|پردازم|پردازی|پردازید|' +
  'افزاید|افزایند|افزاییم|افزایم|افزایی|افزایید|' +
  'کاهد|کاهند|کاهیم|کاهم|کاهی|کاهید|' +
  'خورد|خورند|خوریم|خورم|خوری|خورید|' +
  'برد|برند|بریم|برم|بری|برید|' +
  'آورد|آورند|آوریم|آورم|آوری|آورید|' +
  'فروشد|فروشند|فروشیم|فروشم|' +
  'خرد|خرند|خریم|خرم|' +
  'بخشد|بخشند|بخشیم|بخشم|' +
  'کشد|کشند|کشیم|کشم|' +
  'افتد|افتند|افتیم|افتم|' +
  'نشیند|نشینند|نشینیم|نشینم|' +
  'خیزد|خیزند|خیزیم|' +
  'پیوندد|پیوندند|' +
  'شمارد|شمارند|شماریم|شمرند|' +
  'گذرد|گذرند|گذریم|' +
  'بندد|بندند|بندیم|' +
  'گردد|گردند|گردیم|' +
  'رساند|رسانند|رسانیم|' +
  'نماید|نمایند|نماییم|' +
  'پذیرد|پذیرند|پذیریم|' +
  'فهمد|فهمند|فهمیم|' +
  'چرخد|چرخند|تپد|تپند|' +
  'ریزد|ریزند|سوزد|سوزند|شکند|شکنند';

const ZWNJ_VERB_REGEX = new RegExp(
  `(^|[\\s،.؛:!؟\\(\\[«])((?:ن)?می)\\s+(${COMMON_ZWNJ_VERBS})(?=$|[\\s،.؛:!؟\\)\\]»])`,
  'g'
);

// Spoken Persian replacements for formulas, medical/bio, and academic acronyms
// (Only applied for native fa-IR voices; bilingual Ava pronounces English naturally!)
const PERSIAN_PHONETIC_TERMS: Array<[RegExp, string]> = [
  [/\bH2O\b|\bH₂O\b/g, 'اچ دو او'],
  [/\bCO2\b|\bCO₂\b/g, 'سی او دو'],
  [/\bSpO2\b|\bSpO₂\b/gi, 'اِس پی او دو'],
  [/\bPaO2\b|\bPaO₂\b/gi, 'پی اِی او دو'],
  [/\bPaCO2\b|\bPaCO₂\b/gi, 'پی اِی سی او دو'],
  [/\bHCO3[-⁻]/g, 'بی‌کربنات'],
  [/\bCa2[+⁺]|\bCa²⁺/g, 'کلسیم دو بار مثبت'],
  [/\bMg2[+⁺]|\bMg²⁺/g, 'منیزیم دو بار مثبت'],
  [/\bNa[+⁺]/g, 'یون سدیم'],
  [/\bK[+⁺]/g, 'یون پتاسیم'],
  [/\bCl[-⁻]/g, 'یون کلر'],
  [/\bH[+⁺]/g, 'یون هیدروژن'],
  [/\bO2\b|\bO₂\b/g, 'او دو'],
  [/\bN2\b|\bN₂\b/g, 'اِن دو'],
  [/\bmRNA\b/g, 'اِم آر اِن اِی'],
  [/\btRNA\b/g, 'تی آر اِن اِی'],
  [/\brRNA\b/g, 'آر آر اِن اِی'],
  [/\bDNA\b/g, 'دی اِن اِی'],
  [/\bRNA\b/g, 'آر اِن اِی'],
  [/\bATP\b/g, 'اِی تی پی'],
  [/\bADP\b/g, 'اِی دی پی'],
  [/\bAMP\b/g, 'اِی اِم پی'],
  [/\bPCR\b/g, 'پی سی آر'],
  [/\bELISA\b/g, 'الایزا'],
  [/\bNSAIDs?\b/g, 'داروهای ضدالتهاب غیراستروئیدی'],
  [/\bpH\b/g, 'پی اِچ'],
  [/\bRBC\b/g, 'آر بی سی'],
  [/\bWBC\b/g, 'دبلیو بی سی'],
  [/\bHb\b|\bHgb\b/g, 'هموگلوبین'],
  [/\bBP\b/g, 'فشار خون'],
  [/\bHR\b/g, 'ضربان قلب'],
  [/\bRR\b/g, 'تعداد تنفس'],
  [/\bECG\b|\bEKG\b/g, 'نوار قلب'],
  [/\bMRI\b/g, 'اِم آر آی'],
  [/\bCT\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, 'سی تی'],
  [/\bCSF\b/g, 'مایع مغزی نخاعی'],
  [/\bGFR\b/g, 'جی اِف آر'],
  [/\bBMI\b/g, 'بی اِم آی'],
  [/\bHDL\b/g, 'اِچ دی اِل'],
  [/\bLDL\b/g, 'اِل دی اِل'],
  [/\bTSH\b/g, 'تی اِس اِچ'],
  [/\bPRN\b/g, 'در صورت نیاز'],
  [/\bBID\b/g, 'دو بار در روز'],
  [/\bTID\b/g, 'سه بار در روز'],
  [/\bQID\b/g, 'چهار بار در روز'],
  [/\bIV\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, 'تزریق وریدی'],
  [/\bIM\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, 'تزریق عضلانی'],
  [/\bPO\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, 'خوراکی'],
  [/\bHTTPS\b/g, 'اِچ تی تی پی اِس'],
  [/\bHTTP\b/g, 'اِچ تی تی پی'],
  [/\bHTML\b/g, 'اِچ تی اِم اِل'],
  [/\bCSS\b/g, 'سی اِس اِس'],
  [/\bJSON\b/g, 'جیسون'],
  [/\bSQL\b/g, 'اِس کیو اِل'],
  [/\bAPI\b/g, 'اِی پی آی'],
  [/\bURL\b/g, 'یو آر اِل'],
  [/\bPDF\b/g, 'پی دی اِف'],
  [/\bCPU\b/g, 'سی پی یو'],
  [/\bGPU\b/g, 'جی پی یو'],
  [/\bRAM\b/g, 'رَم'],
  [/\bROM\b/g, 'رام'],
  [/\bSSD\b/g, 'اِس اِس دی'],
  [/\bUSB\b/g, 'یو اِس بی'],
  [/\bUI\b/g, 'یو آی'],
  [/\bUX\b/g, 'یو ایکس'],
  [/\bAI\b/g, 'اِی آی'],
  [/\bOS\b/g, 'سیستم عامل'],
  [/\bDNS\b/g, 'دی اِن اِس'],
  [/\bVPN\b/g, 'وی پی اِن'],
  [/\bKPI\b/g, 'کی پی آی'],
  [/\bROI\b/g, 'آر او آی'],
  [/\bGDP\b/g, 'تولید ناخالص داخلی'],
  [/\bWHO\b/g, 'سازمان بهداشت جهانی'],
];

// Unambiguous Persian diacritics & ezafe cues for fa-IR neural voices
// (Stripped cleanly before displaying SentenceBoundary captions to the user!)
const PERSIAN_PRONUNCIATION_FIXES: Array<[RegExp, string]> = [
  // Fixed ezafe & discourse phrases
  [/(^|[\s،.؛:!؟])به\s*عنوان\s+(?=[\u0600-\u06FF])/g, '$1به‌عُنوانِ '],
  [/(^|[\s،.؛:!؟])به\s*طور\s*کلی(?=$|[\s،.؛:!؟])/g, '$1به‌طورِ کُلّی،'],
  [/(^|[\s،.؛:!؟])به\s*طور\s*مثال(?=$|[\s،.؛:!؟])/g, '$1به‌طورِ مِثال،'],
  [/(^|[\s،.؛:!؟])به\s*طور\s+(?=[\u0600-\u06FF])/g, '$1به‌طورِ '],
  [/(^|[\s،.؛:!؟])بر\s+اساس\s+(?=[\u0600-\u06FF])/g, '$1بر اساسِ '],
  [/(^|[\s،.؛:!؟])در\s+مورد\s+(?=[\u0600-\u06FF])/g, '$1در موردِ '],
  [/(^|[\s،.؛:!؟])در\s+خصوص\s+(?=[\u0600-\u06FF])/g, '$1در خُصوصِ '],
  [/(^|[\s،.؛:!؟])به\s*دلیل\s+(?=[\u0600-\u06FF])/g, '$1به‌دلیلِ '],
  [/(^|[\s،.؛:!؟])به\s*علت\s+(?=[\u0600-\u06FF])/g, '$1به‌علّتِ '],
  [/(^|[\s،.؛:!؟])به\s*منظور\s+(?=[\u0600-\u06FF])/g, '$1به‌منظورِ '],
  [/(^|[\s،.؛:!؟])به\s*همراه\s+(?=[\u0600-\u06FF])/g, '$1به‌همراهِ '],
  [/(^|[\s،.؛:!؟])به\s*جای\s+(?=[\u0600-\u06FF])/g, '$1به‌جایِ '],
  [/(^|[\s،.؛:!؟])به\s*کمک\s+(?=[\u0600-\u06FF])/g, '$1به‌کُمَکِ '],
  [/(^|[\s،.؛:!؟])به\s*وسیله\s+(?=[\u0600-\u06FF])/g, '$1به‌وسیله‌یِ '],
  [/(^|[\s،.؛:!؟])از\s+طریق\s+(?=[\u0600-\u06FF])/g, '$1از طریقِ '],
  [/(^|[\s،.؛:!؟])در\s+نتیجه(?=$|[\s،.؛:!؟])/g, '$1در نَتیجه،'],
  [/(^|[\s،.؛:!؟])برای\s+مثال(?=$|[\s،.؛:!؟])/g, '$1برایِ مِثال،'],
  [/(^|[\s،.؛:!؟])به\s*ویژه(?=$|[\s،.؛:!؟])/g, '$1به‌ویژه،'],
  [/(^|[\s،.؛:!؟])علاوه\s*بر\s*این(?=$|[\s،.؛:!؟])/g, '$1عَلاوه‌بر این،'],
  [/(^|[\s،.؛:!؟])بنابراین(?=$|[\s،.؛:!؟])/g, '$1بُنابَراین،'],
  [/(^|[\s،.؛:!؟])همچنین(?=$|[\s،.؛:!؟])/g, '$1همچنین،'],
  [/(^|[\s،.؛:!؟])توسط\s+(?=[\u0600-\u06FF])/g, '$1تَوَسُّطِ '],
  [/(^|[\s،.؛:!؟])شامل\s+(?=[\u0600-\u06FF])/g, '$1شامِلِ '],
  [/(^|[\s،.؛:!؟])مانند\s+(?=[\u0600-\u06FF])/g, '$1مانَندِ '],
  [/(^|[\s،.؛:!؟])مثل\s+(?=[\u0600-\u06FF])/g, '$1مِثلِ '],
  [/(^|[\s،.؛:!؟])دارای\s+(?=[\u0600-\u06FF])/g, '$1دارایِ '],
  [/(^|[\s،.؛:!؟])در\s+حال\s+(?=[\u0600-\u06FF])/g, '$1در حالِ '],
  [/(^|[\s،.؛:!؟])در\s+برابر\s+(?=[\u0600-\u06FF])/g, '$1در برابرِ '],
  [/(^|[\s،.؛:!؟])با\s+وجود\s+(?=[\u0600-\u06FF])/g, '$1با وُجودِ '],
  [/(^|[\s،.؛:!؟])در\s+راستای\s+(?=[\u0600-\u06FF])/g, '$1در راستایِ '],
  // Unambiguous high-frequency academic/study words frequently misread without diacritics
  [/(^|[\s،.؛:!؟])مثال(?=$|[\s،.؛:!؟])/g, '$1مِثال'],
  [/(^|[\s،.؛:!؟])علت(?=$|[\s،.؛:!؟])/g, '$1عِلّت'],
  [/(^|[\s،.؛:!؟])مدت(?=$|[\s،.؛:!؟])/g, '$1مُدّت'],
  [/(^|[\s،.؛:!؟])شدت(?=$|[\s،.؛:!؟])/g, '$1شِدّت'],
  [/(^|[\s،.؛:!؟])دقت(?=$|[\s،.؛:!؟])/g, '$1دِقّت'],
  [/(^|[\s،.؛:!؟])کلی(?=$|[\s،.؛:!؟])/g, '$1کُلّی'],
  [/(^|[\s،.؛:!؟])وضعیت(?=$|[\s،.؛:!؟])/g, '$1وَضعیّت'],
  [/(^|[\s،.؛:!؟])مهم(?=$|[\s،.؛:!؟])/g, '$1مُهِم'],
  [/(^|[\s،.؛:!؟])مشخص(?=$|[\s،.؛:!؟])/g, '$1مُشَخَّص'],
  [/(^|[\s،.؛:!؟])مختلف(?=$|[\s،.؛:!؟])/g, '$1مُختَلِف'],
  [/(^|[\s،.؛:!؟])مرتبط(?=$|[\s،.؛:!؟])/g, '$1مُرتَبِط'],
  [/(^|[\s،.؛:!؟])متفاوت(?=$|[\s،.؛:!؟])/g, '$1مُتَفاوِت'],
  [/(^|[\s،.؛:!؟])(?:موثر|مؤثر)(?=$|[\s،.؛:!؟])/g, '$1مؤثّر'],
  [/(^|[\s،.؛:!؟])توجه(?=$|[\s،.؛:!؟])/g, '$1تَوَجُّه'],
  [/(^|[\s،.؛:!؟])تفاوت(?=$|[\s،.؛:!؟])/g, '$1تَفاوُت'],
  [/(^|[\s،.؛:!؟])تنظیم(?=$|[\s،.؛:!؟])/g, '$1تَنظیم'],
  [/(^|[\s،.؛:!؟])نکته(?=$|[\s،.؛:!؟])/g, '$1نُکته'],
  [/(^|[\s،.؛:!؟])عملکرد(?=$|[\s،.؛:!؟])/g, '$1عَمَلکَرد'],
  [/(^|[\s،.؛:!؟])مجموع(?=$|[\s،.؛:!؟])/g, '$1مَجموع'],
  [/(^|[\s،.؛:!؟])عمق(?=$|[\s،.؛:!؟])/g, '$1عُمق'],
  [/(^|[\s،.؛:!؟])حدود(?=$|[\s،.؛:!؟])/g, '$1حُدود'],
  [/(^|[\s،.؛:!؟])مثبت(?=$|[\s،.؛:!؟])/g, '$1مُثبَت'],
  [/(^|[\s،.؛:!؟])منفی(?=$|[\s،.؛:!؟])/g, '$1مَنفی'],
  [/(^|[\s،.؛:!؟])مرحله(?=$|[\s،.؛:!؟])/g, '$1مَرحَله'],
  [/(^|[\s،.؛:!؟])رابطه(?=$|[\s،.؛:!؟])/g, '$1رابِطه'],
  [/(^|[\s،.؛:!؟])واکنش(?=$|[\s،.؛:!؟])/g, '$1واکُنِش'],
  [/(^|[\s،.؛:!؟])افزایش(?=$|[\s،.؛:!؟])/g, '$1اَفزایِش'],
  [/(^|[\s،.؛:!؟])کاهش(?=$|[\s،.؛:!؟])/g, '$1کاهِش'],
  [/(^|[\s،.؛:!؟])مصرف(?=$|[\s،.؛:!؟])/g, '$1مَصرَف'],
  [/(^|[\s،.؛:!؟])ترکیب(?=$|[\s،.؛:!؟])/g, '$1تَرکیب'],
  [/(^|[\s،.؛:!؟])مکانیسم(?=$|[\s،.؛:!؟])/g, '$1مِکانیسم'],
  [/(^|[\s،.؛:!؟])سلول(?=$|[\s،.؛:!؟])/g, '$1سِلّول'],
  [/(^|[\s،.؛:!؟])درمان(?=$|[\s،.؛:!؟])/g, '$1دَرمان'],
  [/(^|[\s،.؛:!؟])تشخیص(?=$|[\s،.؛:!؟])/g, '$1تَشخیص'],
  [/(^|[\s،.؛:!؟])علائم(?=$|[\s،.؛:!؟])/g, '$1عَلائِم'],
  [/(^|[\s،.؛:!؟])عفونت(?=$|[\s،.؛:!؟])/g, '$1عُفونَت'],
  [/(^|[\s،.؛:!؟])التهاب(?=$|[\s،.؛:!؟])/g, '$1اِلتِهاب'],
  [/(^|[\s،.؛:!؟])مبحث(?=$|[\s،.؛:!؟])/g, '$1مَبحَث'],
  [/(^|[\s،.؛:!؟])ممیز(?=$|[\s،.؛:!؟])/g, '$1مُمَیِّز'],
  [/(^|[\s،.؛:!؟])ماده(?=$|[\s،.؛:!؟])/g, '$1مادّه'],
  [/(^|[\s،.؛:!؟])غده(?=$|[\s،.؛:!؟])/g, '$1غُدّه'],
  [/(^|[\s،.؛:!؟])کلیه(?=$|[\s،.؛:!؟])/g, '$1کُلّیه'],
  [/(^|[\s،.؛:!؟])فعال(?=$|[\s،.؛:!؟])/g, '$1فَعّال'],
  [/(^|[\s،.؛:!؟])فعالیت(?=$|[\s،.؛:!؟])/g, '$1فَعّالیّت'],
  [/(^|[\s،.؛:!؟])حساسیت(?=$|[\s،.؛:!؟])/g, '$1حَسّاسیّت'],
  [/(^|[\s،.؛:!؟])موقعیت(?=$|[\s،.؛:!؟])/g, '$1موقِعیّت'],
  [/(^|[\s،.؛:!؟])موفقیت(?=$|[\s،.؛:!؟])/g, '$1مُوَفَّقیّت'],
  [/(^|[\s،.؛:!؟])موفق(?=$|[\s،.؛:!؟])/g, '$1مُوَفَّق'],
  [/(^|[\s،.؛:!؟])متعدد(?=$|[\s،.؛:!؟])/g, '$1مُتَعَدِّد'],
  [/(^|[\s،.؛:!؟])متعلق(?=$|[\s،.؛:!؟])/g, '$1مُتَعَلِّق'],
  [/(^|[\s،.؛:!؟])متوسط(?=$|[\s،.؛:!؟])/g, '$1مُتَوَسِّط'],
  [/(^|[\s،.؛:!؟])مکمل(?=$|[\s،.؛:!؟])/g, '$1مُکَمِّل'],
  [/(^|[\s،.؛:!؟])محرک(?=$|[\s،.؛:!؟])/g, '$1مُحَرِّک'],
  [/(^|[\s،.؛:!؟])مضاعف(?=$|[\s،.؛:!؟])/g, '$1مُضاعَف'],
  [/(^|[\s،.؛:!؟])مختصر(?=$|[\s،.؛:!؟])/g, '$1مُختَصَر'],
  [/(^|[\s،.؛:!؟])منحصر(?=$|[\s،.؛:!؟])/g, '$1مُنحَصِر'],
  [/(^|[\s،.؛:!؟])مختل(?=$|[\s،.؛:!؟])/g, '$1مُختَل'],
  [/(^|[\s،.؛:!؟])مقدار(?=$|[\s،.؛:!؟])/g, '$1مِقدار'],
  [/(^|[\s،.؛:!؟])مقدمه(?=$|[\s،.؛:!؟])/g, '$1مُقَدِّمه'],
  [/(^|[\s،.؛:!؟])تجمع(?=$|[\s،.؛:!؟])/g, '$1تَجَمُّع'],
  [/(^|[\s،.؛:!؟])تحمل(?=$|[\s،.؛:!؟])/g, '$1تَحَمُّل'],
  [/(^|[\s،.؛:!؟])تخصص(?=$|[\s،.؛:!؟])/g, '$1تَخَصُّص'],
  [/(^|[\s،.؛:!؟])تعلق(?=$|[\s،.؛:!؟])/g, '$1تَعَلُّق'],
  [/(^|[\s،.؛:!؟])ترشح(?=$|[\s،.؛:!؟])/g, '$1تَرَشُّح'],
  [/(^|[\s،.؛:!؟])تنفس(?=$|[\s،.؛:!؟])/g, '$1تَنَفُّس'],
  [/(^|[\s،.؛:!؟])تداوم(?=$|[\s،.؛:!؟])/g, '$1تَداوُم'],
  [/(^|[\s،.؛:!؟])تداخل(?=$|[\s،.؛:!؟])/g, '$1تَداخُل'],
  [/(^|[\s،.؛:!؟])تکامل(?=$|[\s،.؛:!؟])/g, '$1تَکامُل'],
  [/(^|[\s،.؛:!؟])تکرار(?=$|[\s،.؛:!؟])/g, '$1تِکرار'],
  [/(^|[\s،.؛:!؟])تعامل(?=$|[\s،.؛:!؟])/g, '$1تَعامُل'],
  [/(^|[\s،.؛:!؟])تعادل(?=$|[\s،.؛:!؟])/g, '$1تَعادُل'],
  [/(^|[\s،.؛:!؟])عضله(?=$|[\s،.؛:!؟])/g, '$1عَضَله'],
  [/(^|[\s،.؛:!؟])عضلات(?=$|[\s،.؛:!؟])/g, '$1عَضَلات'],
  [/(^|[\s،.؛:!؟])عصب(?=$|[\s،.؛:!؟])/g, '$1عَصَب'],
  [/(^|[\s،.؛:!؟])اعصاب(?=$|[\s،.؛:!؟])/g, '$1اَعصاب'],
  [/(^|[\s،.؛:!؟])عوامل(?=$|[\s،.؛:!؟])/g, '$1عَوامِل'],
  [/(^|[\s،.؛:!؟])عوارض(?=$|[\s،.؛:!؟])/g, '$1عَوارِض'],
  [/(^|[\s،.؛:!؟])عملیات(?=$|[\s،.؛:!؟])/g, '$1عَمَلیّات'],
  [/(^|[\s،.؛:!؟])ظرفیت(?=$|[\s،.؛:!؟])/g, '$1ظَرفیّت'],
  [/(^|[\s،.؛:!؟])کیفیت(?=$|[\s،.؛:!؟])/g, '$1کِیفیّت'],
  [/(^|[\s،.؛:!؟])کمیت(?=$|[\s،.؛:!؟])/g, '$1کَمّیّت'],
  [/(^|[\s،.؛:!؟])خاصیت(?=$|[\s،.؛:!؟])/g, '$1خاصّیّت'],
  [/(^|[\s،.؛:!؟])نظریه(?=$|[\s،.؛:!؟])/g, '$1نَظَریّه'],
  [/(^|[\s،.؛:!؟])شخصیت(?=$|[\s،.؛:!؟])/g, '$1شَخصیّت'],
  [/(^|[\s،.؛:!؟])مسئولیت(?=$|[\s،.؛:!؟])/g, '$1مَسئولیّت'],
  [/(^|[\s،.؛:!؟])ضروری(?=$|[\s،.؛:!؟])/g, '$1ضَروری'],
  [/(^|[\s،.؛:!؟])غلظت(?=$|[\s،.؛:!؟])/g, '$1غِلظَت'],
  [/(^|[\s،.؛:!؟])حرارت(?=$|[\s،.؛:!؟])/g, '$1حَرارَت'],
  [/(^|[\s،.؛:!؟])حرکت(?=$|[\s،.؛:!؟])/g, '$1حَرَکَت'],
  [/(^|[\s،.؛:!؟])به\s*راحتی(?=$|[\s،.؛:!؟])/g, '$1به‌راحَتی'],
  [/(^|[\s،.؛:!؟])به\s*سرعت(?=$|[\s،.؛:!؟])/g, '$1به‌سُرعَت'],
  [/(^|[\s،.؛:!؟])به\s*خوبی(?=$|[\s،.؛:!؟])/g, '$1به‌خوبی'],
  [/(^|[\s،.؛:!؟])به\s*سادگی(?=$|[\s،.؛:!؟])/g, '$1به‌سادگی'],
  [/(^|[\s،.؛:!؟])به\s*درستی(?=$|[\s،.؛:!؟])/g, '$1به‌دُرُستی'],
  [/(^|[\s،.؛:!؟])به\s*وضوح(?=$|[\s،.؛:!؟])/g, '$1به‌وُضوح'],
  [/(^|[\s،.؛:!؟])به\s*شدت(?=$|[\s،.؛:!؟])/g, '$1به‌شِدّت'],
  [/(^|[\s،.؛:!؟])به\s*صورت\s+(?=[\u0600-\u06FF])/g, '$1به‌صُورَتِ '],
  [/(^|[\s،.؛:!؟])به\s*اندازه\s+(?=[\u0600-\u06FF])/g, '$1به‌اندازه‌یِ '],
  [/(^|[\s،.؛:!؟])هم\s+زمان(?=$|[\s،.؛:!؟])/g, '$1هم‌زمان'],
  [/(^|[\s،.؛:!؟])بی\s+نهایت(?=$|[\s،.؛:!؟])/g, '$1بی‌نهایت'],
];

// Common Persian adverbs frequently typed without tanvin fathah (ً)
const TANVIN_ADVERBS: Array<[string, string]> = [
  ['معمولا', 'معمولاً'],
  ['تقریبا', 'تقریباً'],
  ['مثلا', 'مثلاً'],
  ['کاملا', 'کاملاً'],
  ['اساسا', 'اساساً'],
  ['واقعا', 'واقعاً'],
  ['حتما', 'حتماً'],
  ['اصلا', 'اصلاً'],
  ['خصوصا', 'خصوصاً'],
  ['مخصوصا', 'مخصوصاً'],
  ['عملا', 'عملاً'],
  ['دقیقا', 'دقیقاً'],
  ['نسبتا', 'نسبتاً'],
  ['مستقیما', 'مستقیماً'],
  ['اکثرا', 'اکثراً'],
  ['موقتا', 'موقتاً'],
  ['تدریجا', 'تدریجاً'],
  ['احتمالا', 'احتمالاً'],
  ['مجددا', 'مجدداً'],
  ['مطمئنا', 'مطمئناً'],
  ['ظاهرا', 'ظاهراً'],
  ['قطعا', 'قطعاً'],
  ['شدیدا', 'شدیداً'],
  ['صرفا', 'صرفاً'],
  ['اصولا', 'اصولاً'],
  ['عموما', 'عموماً'],
  ['مکررا', 'مکرراً'],
  ['غالبا', 'غالباً'],
  ['الزاما', 'الزاماً'],
  ['لزوما', 'لزوماً'],
  ['اتفاقا', 'اتفاقاً'],
  ['فورا', 'فوراً'],
  ['نهایتا', 'نهایتاً'],
  ['دائما', 'دائماً'],
];

const TANVIN_MAP = new Map(TANVIN_ADVERBS);
const TANVIN_REGEX = new RegExp(
  `(^|[\\s،.؛:!؟(«])(${TANVIN_ADVERBS.map(([k]) => k).join('|')})(?=$|[\\s،.؛:!؟)»])`,
  'g'
);

function stripEmojis(text: string): string {
  try {
    return text.replace(/\p{Extended_Pictographic}/gu, ' ');
  } catch {
    return text;
  }
}

function normalizeSpokenText(raw: string, voice: string): string {
  const isBilingual = BILINGUAL_VOICES.has(voice);

  let out = raw
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ')
    // Markdown links: [label](url) -> label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)]+\)/gi, '$1')
    // Bare URLs & emails
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' لینک ')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, ' ایمیل ')
    .replace(/\uFE0F|\u200D/g, '');

  out = stripEmojis(out);

  out = out
    // Strip markdown/decorative formatting
    .replace(/[*_`#~]+/g, ' ')
    .replace(/\s*\|\s*/g, '، ')
    .replace(/[-_=]{3,}/g, '، ')
    .replace(/\s+[–—-]\s+/g, '، ')
    .replace(/[•▪◆●▸►✓✔✕✖★☆→←↔]/g, (m) => {
      if (m === '→') return ' به ';
      if (m === '←') return ' از ';
      if (m === '↔') return ' معادل با ';
      return '، ';
    })
    // Normalize Arabic glyphs -> standard Persian
    .replace(/\u064a/g, '\u06cc')
    .replace(/\u0649/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0623|\u0625/g, '\u0627')
    .replace(/\u0640/g, '')
    .replace(/\u200f|\u200e/g, '')
    // Remove thousands separators inside numbers (1,500 -> 1500) so TTS never pauses mid-number
    .replace(/([0-9۰-۹])[٬,](?=[0-9۰-۹]{3}(?![0-9۰-۹]))/g, '$1')
    // Jalali / numeric dates (e.g. 1403/05/12 -> ۱۲ مرداد ۱۴۰۳)
    .replace(
      /(?<![0-9۰-۹/])(1[34][0-9]{2}|۱[۳۴][۰-۹]{2})\s*\/\s*(0?[1-9]|1[0-2]|۰?[۱-۹]|۱[۰-۲])\s*\/\s*(0?[1-9]|[12][0-9]|3[01]|۰?[۱-۹]|[۱۲][۰-۹]|۳[۰۱])(?![0-9۰-۹/])/g,
      (_match, yearRaw: string, monthRaw: string, dayRaw: string) => {
        const monthIdx = Number(toAsciiDigits(monthRaw)) - 1;
        const dayNum = Number(toAsciiDigits(dayRaw));
        const yearStr = toPersianDigits(toAsciiDigits(yearRaw));
        const monthName = JALALI_MONTHS[monthIdx];
        if (!monthName || !dayNum) return _match;
        return `${toPersianDigits(String(dayNum))} ${monthName} ${yearStr}`;
      }
    )
    // Clock times (e.g. 14:30 -> ۱۴ و ۳۰ دقیقه, 08:00 -> ۸)
    .replace(
      /(?<![0-9۰-۹:])([01]?[0-9]|2[0-3]|[۰۱]?[۰-۹]|۲[۰-۳]):([0-5][0-9]|[۰-۵][۰-۹])(?![0-9۰-۹:])/g,
      (_match, hourRaw: string, minRaw: string) => {
        const hourNum = Number(toAsciiDigits(hourRaw));
        const minNum = Number(toAsciiDigits(minRaw));
        if (Number.isNaN(hourNum) || Number.isNaN(minNum)) return _match;
        const hStr = toPersianDigits(String(hourNum));
        if (minNum === 0) return hStr;
        return `${hStr} و ${toPersianDigits(String(minNum))} دقیقه`;
      }
    )
    // Greek letters & extra academic symbols
    .replace(/α/g, ' آلفا ')
    .replace(/β/g, ' بتا ')
    .replace(/γ/g, ' گاما ')
    .replace(/δ|Δ/g, ' دلتا ')
    .replace(/ε/g, ' اپسیلون ')
    .replace(/Ω/g, ' اهم ')
    .replace(/∞/g, ' بی‌نهایت ')
    .replace(/π/g, ' پی ')
    .replace(/⇒/g, ' نتیجه می‌دهد ')
    .replace(/⇔/g, ' معادل است با ')
    .replace(/≡/g, ' هم‌ارز با ')
    .replace(/∉/g, ' عضو نیست در ')
    .replace(/∈/g, ' عضوِ ')
    .replace(/⊂/g, ' زیرمجموعه‌یِ ')
    // Common vitamins & medical labels
    .replace(/\bCOVID-?19\b/gi, 'کووید نوزده')
    .replace(/ویتامین\s*B\s*12\b/gi, 'ویتامین بی دوازده')
    .replace(/ویتامین\s*B\s*6\b/gi, 'ویتامین بی شش')
    .replace(/ویتامین\s*D\s*3\b/gi, 'ویتامین دی سه')
    .replace(/ویتامین\s*([ABCDEK])(?=$|[\s،.؛:!؟)»])/gi, (_m, l: string) => {
      const map: Record<string, string> = {
        A: 'اِی',
        B: 'بی',
        C: 'سی',
        D: 'دی',
        E: 'ای',
        K: 'کا',
      };
      return `ویتامین ${map[l.toUpperCase()] || l}`;
    })
    // Convert ASCII arrows, math, exponents & comparison symbols to spoken Persian
    .replace(/->|=>/g, ' به ')
    .replace(/<-/g, ' از ')
    .replace(/≥|>=\s*/g, ' بیشتر یا مساوی ')
    .replace(/≤|<=\s*/g, ' کمتر یا مساوی ')
    .replace(/≠|!=/g, ' مخالف ')
    .replace(/≈/g, ' حدود ')
    .replace(/±/g, ' مثبت یا منفی ')
    .replace(/×/g, ' ضرب در ')
    .replace(/÷/g, ' تقسیم بر ')
    .replace(/√\s*/g, ' رادیکالِ ')
    .replace(/\bcm²\b/gi, ' سانتی‌متر مربع ')
    .replace(/\bcm³\b/gi, ' سانتی‌متر مکعب ')
    .replace(/\bm²\b/gi, ' متر مربع ')
    .replace(/\bm³\b/gi, ' متر مکعب ')
    .replace(/²/g, ' به توان دو ')
    .replace(/³/g, ' به توان سه ')
    .replace(/°\s*[cC]|℃/g, ' درجه سلسیوس ')
    .replace(/°\s*[fF]|℉/g, ' درجه فارنهایت ')
    .replace(/\s*>\s*/g, ' بیشتر از ')
    .replace(/\s*<\s*/g, ' کمتر از ')
    .replace(/\s*=\s*/g, ' مساوی ')
    .replace(/\s*\+\s*/g, ' به اضافه ')
    .replace(/\s*&\s*/g, ' و ')
    // Negative numbers (avoid ranges like 10-20)
    .replace(
      /(^|[\s،.؛:!؟(«=+*])[-−]([0-9۰-۹]+(?:[.٫][0-9۰-۹]+)?)(?=$|[\s،.؛:!؟)»%٪°a-zA-Z])/g,
      '$1منفی $2'
    )
    // Compound slash units BEFORE ratios/single units
    .replace(/\bmg\s*\/\s*d[lL]\b/g, ' میلی‌گرم بر دسی‌لیتر ')
    .replace(/\bmg\s*\/\s*kg\b/gi, ' میلی‌گرم بر کیلوگرم ')
    .replace(/\bmg\s*\/\s*L\b/g, ' میلی‌گرم بر لیتر ')
    .replace(/\bmEq\s*\/\s*L\b/g, ' میلی‌اکی‌والان بر لیتر ')
    .replace(/\bmmol\s*\/\s*L\b/gi, ' میلی‌مول بر لیتر ')
    .replace(/\bg\s*\/\s*d[lL]\b/g, ' گرم بر دسی‌لیتر ')
    .replace(/\bng\s*\/\s*m[lL]\b/g, ' نانوگرم بر میلی‌لیتر ')
    .replace(/\bpg\s*\/\s*m[lL]\b/g, ' پیکوگرم بر میلی‌لیتر ')
    .replace(/\b(?:mcg|μg)\s*\/\s*m[lL]\b/gi, ' میکروگرم بر میلی‌لیتر ')
    .replace(/\bIU\s*\/\s*L\b/g, ' واحد بین‌المللی بر لیتر ')
    .replace(/\bU\s*\/\s*L\b/g, ' واحد بر لیتر ')
    .replace(/\bm[lL]\s*\/\s*min\b/g, ' میلی‌لیتر در دقیقه ')
    .replace(/\bm[lL]\s*\/\s*hr?\b/g, ' میلی‌لیتر در ساعت ')
    .replace(/\bkm\s*\/\s*h\b/gi, ' کیلومتر بر ساعت ')
    .replace(/\bm\s*\/\s*s\b/gi, ' متر بر ثانیه ')
    .replace(/\bbpm\b/gi, ' ضربه در دقیقه ')
    // Number ratios like blood pressure 120/80 (avoid 3-part dates)
    .replace(/(?<![0-9۰-۹/])([0-9۰-۹]{1,3})\s*\/\s*([0-9۰-۹]{1,3})(?![0-9۰-۹/])/g, '$1 روی $2')
    // Numeric ranges like 10-20 -> 10 تا 20
    .replace(/([0-9۰-۹]+)\s*[-–—]\s*([0-9۰-۹]+)/g, '$1 تا $2')
    // Persian slash choices
    .replace(/([\u0600-\u06FF])\s*\/\s*([\u0600-\u06FF])/g, '$1 یا $2')
    // Percentages
    .replace(/([0-9۰-۹])\s*[%٪]/g, '$1 درصد')
    // Universal Latin connectors
    .replace(/\bvs\.?\b/gi, 'در مقابل')
    .replace(/\be\.g\.?,?/gi, 'مثلاً')
    .replace(/\bi\.e\.?,?/gi, 'یعنی')
    .replace(/\betc\.?\b/gi, 'و غیره')
    .replace(/\bapprox\.?\b/gi, 'حدود');

  // Scientific units
  out = out
    .replace(/\bmmHg\b/g, 'میلی‌متر جیوه')
    .replace(/([0-9۰-۹])\s*(?:mcg|μg)\b/gi, '$1 میکروگرم')
    .replace(/([0-9۰-۹])\s*mg\b/gi, '$1 میلی‌گرم')
    .replace(/([0-9۰-۹])\s*kg\b/gi, '$1 کیلوگرم')
    .replace(/([0-9۰-۹])\s*g\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, '$1 گرم')
    .replace(/([0-9۰-۹])\s*ml\b/gi, '$1 میلی‌لیتر')
    .replace(/([0-9۰-۹])\s*dl\b/gi, '$1 دسی‌لیتر')
    .replace(/([0-9۰-۹])\s*L\b(?=\s|$|[\u0600-\u06FF،.؛:!؟])/g, '$1 لیتر')
    .replace(/([0-9۰-۹])\s*μm\b/gi, '$1 میکرومتر')
    .replace(/([0-9۰-۹])\s*nm\b/gi, '$1 نانومتر')
    .replace(/([0-9۰-۹])\s*mm\b/gi, '$1 میلی‌متر')
    .replace(/([0-9۰-۹])\s*cm\b/gi, '$1 سانتی‌متر')
    .replace(/([0-9۰-۹])\s*km\b/gi, '$1 کیلومتر')
    .replace(/([0-9۰-۹])\s*mEq\b/g, '$1 میلی‌اکی‌والان')
    .replace(/([0-9۰-۹])\s*mmol\b/gi, '$1 میلی‌مول')
    .replace(/([0-9۰-۹])\s*mol\b/gi, '$1 مول')
    .replace(/([0-9۰-۹])\s*kcal\b/gi, '$1 کیلوکالری')
    .replace(/([0-9۰-۹])\s*GHz\b/gi, '$1 گیگاهرتز')
    .replace(/([0-9۰-۹])\s*MHz\b/gi, '$1 مگاهرتز')
    .replace(/([0-9۰-۹])\s*kHz\b/gi, '$1 کیلوهرتز')
    .replace(/([0-9۰-۹])\s*Hz\b/gi, '$1 هرتز')
    .replace(/([0-9۰-۹])\s*TB\b/g, '$1 ترابایت')
    .replace(/([0-9۰-۹])\s*GB\b/g, '$1 گیگابایت')
    .replace(/([0-9۰-۹])\s*MB\b/g, '$1 مگابایت')
    .replace(/([0-9۰-۹])\s*KB\b/g, '$1 کیلوبایت')
    .replace(/([0-9۰-۹])\s*IU\b/g, '$1 واحد بین‌المللی')
    .replace(/([0-9۰-۹])\s*ms\b/g, '$1 میلی‌ثانیه')
    .replace(/([0-9۰-۹])\s*sec\b/gi, '$1 ثانیه')
    .replace(/([0-9۰-۹])\s*min\b/gi, '$1 دقیقه')
    .replace(/([0-9۰-۹])\s*hr\b/gi, '$1 ساعت')
    // Persian study abbreviations
    .replace(/(^|[\s،.؛:!؟])ص\.\s*(?=[0-9۰-۹])/g, '$1صفحه ')
    .replace(/(^|[\s،.؛:!؟])ش\.\s*(?=[0-9۰-۹])/g, '$1شماره ')
    .replace(/(^|[\s،.؛:!؟])ج\.\s*(?=[0-9۰-۹])/g, '$1جلد ')
    .replace(/(^|[\s،.؛:!؟])ف\.\s*(?=[0-9۰-۹])/g, '$1فصل ')
    .replace(/(^|[\s،.؛:!؟])هـ?\.?\s*ش\.?(?=$|[\s،.؛:!؟])/g, '$1هجری شمسی')
    .replace(/(^|[\s،.؛:!؟])د\.\s*(?=[\u0600-\u06FF])/g, '$1دکتر ')
    // List markers like "1)" -> smooth brief pause
    .replace(/(^|[.!؟?\n]\s*)([0-9۰-۹]+)\s*\)\s*/g, '$1$2، ')
    // Gentle breath pauses around quotes and parentheses
    .replace(/«([^»]+)»/g, '، $1، ')
    .replace(/\(([^()]{1,60})\)/g, '، $1، ')
    // Normalize Persian punctuation for crisp intonation
    .replace(/([\u0600-\u06FF])\s*\?(?=\s|$|[\u0600-\u06FF])/g, '$1؟')
    .replace(/([\u0600-\u06FF])\s*;\s*/g, '$1؛ ')
    .replace(/([\u0600-\u06FF]),\s*(?=[\u0600-\u06FF0-9۰-۹])/g, '$1، ')
    // Restore standard tanvin fathah on common adverbs (معمولا -> معمولاً)
    .replace(TANVIN_REGEX, (_m, prefix: string, word: string) => `${prefix}${TANVIN_MAP.get(word) || word}`)
    // Smooth Persian ه + standalone ی ezafe (ماده ی اصلی -> ماده‌یِ اصلی)
    .replace(/([\u0600-\u06FF]\u0647)\s+ی(?=\s+[\u0600-\u06FF])/g, '$1\u200cیِ')
    // Natural breath pause before major clause connectors when missing punctuation
    .replace(/(?<=[\u0600-\u06FF])\s+(زیرا|بنابراین|یعنی|اما)(?=\s+[\u0600-\u06FF])/g, '، $1')
    // Standard Persian half-space (ZWNJ)
    .replace(ZWNJ_VERB_REGEX, '$1$2\u200c$3')
    .replace(
      /([\u0600-\u06FF])\s+(ها|های|هایی|هایم|هایت|هایش|هایمان|هایتان|هایشان|تر|ترین)(?=$|[\s،.؛:!؟\)\]»])/g,
      '$1\u200c$2'
    );

  // For native fa-IR voices: apply phonetic acronyms, Persian decimals (ممیز), Persian digits & diacritics
  if (!isBilingual) {
    for (const [pattern, replacement] of PERSIAN_PHONETIC_TERMS) {
      out = out.replace(pattern, replacement);
    }
    // Spoken decimals (37.5 -> ۳۷ ممیز ۵)
    out = out.replace(/(?<![0-9۰-۹]\.)([0-9۰-۹]+)[.٫](?=[0-9۰-۹]+)/g, (match, intPart, offset, str) => {
      // Avoid touching IP-like or version strings with multiple dots (e.g. 1.2.3)
      const after = str.slice(offset + match.length);
      if (/^[0-9۰-۹]+\./.test(after)) return match;
      return `${intPart} ممیز `;
    });
    out = toPersianDigits(out);
    for (const [pattern, replacement] of PERSIAN_PRONUNCIATION_FIXES) {
      out = out.replace(pattern, replacement);
    }
  }

  out = out
    .replace(/([،.؛:!?؟])\s*[.،؛]+/g, '$1')
    .replace(/\s+([،.؛:!?؟])/g, '$1')
    .replace(/^[،.؛:\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return out;
}

function getCacheKey(voice: string, text: string): string {
  return crypto
    .createHash('sha256')
    .update(`v9-96k-sb::${voice}::${text}`)
    .digest('hex');
}

function getCachePaths(key: string): { mp3Path: string; metaPath: string } {
  return {
    mp3Path: path.join(CACHE_DIR, `${key}.mp3`),
    metaPath: path.join(CACHE_DIR, `${key}.meta.json`),
  };
}

function pruneCacheIfNeeded() {
  try {
    const entries = fs
      .readdirSync(CACHE_DIR)
      .filter((name) => name.endsWith('.mp3'))
      .map((name) => {
        const full = path.join(CACHE_DIR, name);
        const stat = fs.statSync(full);
        return { full, meta: full.replace(/\.mp3$/, '.meta.json'), mtimeMs: stat.mtimeMs };
      });
    if (entries.length <= MAX_CACHE_FILES) return;
    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const removeCount = entries.length - MAX_CACHE_FILES;
    for (let i = 0; i < removeCount; i += 1) {
      try { fs.unlinkSync(entries[i].full); } catch {}
      try { if (fs.existsSync(entries[i].meta)) fs.unlinkSync(entries[i].meta); } catch {}
    }
  } catch {
    // Non-fatal
  }
}

function parseBoundaryChunks(rawChunks: string[]): SentenceBoundary[] {
  const results: SentenceBoundary[] = [];
  for (const raw of rawChunks) {
    if (!raw || !raw.trim()) continue;
    try {
      const parsed = JSON.parse(raw) as {
        Metadata?: Array<{
          Type?: string;
          Data?: {
            Offset?: number;
            Duration?: number;
            text?: { Text?: string };
          };
        }>;
      };
      if (!Array.isArray(parsed?.Metadata)) continue;
      for (const item of parsed.Metadata) {
        if (item?.Type !== 'SentenceBoundary') continue;
        const offsetTicks = Number(item.Data?.Offset ?? 0);
        const durationTicks = Number(item.Data?.Duration ?? 0);
        const text = stripDiacritics((item.Data?.text?.Text || '').trim());
        if (!text) continue;
        results.push({
          start: Math.max(0, offsetTicks / 1e7),
          duration: Math.max(0.1, durationTicks / 1e7),
          text,
        });
      }
    } catch {
      // Ignore malformed metadata chunk without breaking audio
    }
  }
  return results;
}

async function synthesizeEdgeOnce(voice: string, text: string): Promise<SynthesisResult> {
  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 12000,
    synthesisTimeoutMs: 30000,
  });

  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3, {
      sentenceBoundaryEnabled: true,
    });
    const speechRate = BILINGUAL_VOICES.has(voice) ? '-3%' : '-4%';
    const { audioStream, metadataStream } = tts.toStream(escapeXml(text), {
      rate: speechRate,
      pitch: '+0%',
    });
    const audioChunks: Buffer[] = [];
    const metaChunks: string[] = [];

    if (metadataStream) {
      metadataStream.on('data', (chunk: Buffer | Uint8Array | string) => {
        metaChunks.push(
          typeof chunk === 'string'
            ? chunk
            : Buffer.isBuffer(chunk)
              ? chunk.toString('utf8')
              : Buffer.from(chunk).toString('utf8')
        );
      });
      metadataStream.on('error', () => {
        // Non-fatal metadata error
      });
    }

    await new Promise<void>((resolve, reject) => {
      audioStream.on('data', (chunk: Buffer | Uint8Array) => {
        audioChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      audioStream.on('end', () => resolve());
      audioStream.on('error', (err: Error) => reject(err));
    });

    const buffer = Buffer.concat(audioChunks);
    if (buffer.length === 0) {
      throw new Error('Empty audio buffer received');
    }
    const boundaries = parseBoundaryChunks(metaChunks);
    return { buffer, boundaries };
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore close errors
    }
  }
}

async function synthesizeEdge(voice: string, text: string): Promise<SynthesisResult> {
  const cacheKey = getCacheKey(voice, text);
  const { mp3Path, metaPath } = getCachePaths(cacheKey);

  try {
    if (fs.existsSync(mp3Path)) {
      const cached = fs.readFileSync(mp3Path);
      if (cached.length > 0) {
        let boundaries: SentenceBoundary[] = [];
        if (fs.existsSync(metaPath)) {
          try {
            const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
            if (Array.isArray(parsed)) boundaries = parsed;
          } catch {}
        }
        return { buffer: cached, boundaries };
      }
    }
  } catch {
    // Continue with fresh synthesis
  }

  const inflight = inflightSyntheses.get(cacheKey);
  if (inflight) {
    return inflight;
  }

  const promise = (async (): Promise<SynthesisResult> => {
    let result: SynthesisResult;
    try {
      result = await synthesizeEdgeOnce(voice, text);
    } catch (firstErr) {
      await new Promise((r) => setTimeout(r, 250));
      try {
        result = await synthesizeEdgeOnce(voice, text);
      } catch {
        throw firstErr;
      }
    }

    try {
      fs.writeFileSync(mp3Path, result.buffer);
      fs.writeFileSync(metaPath, JSON.stringify(result.boundaries));
      pruneCacheIfNeeded();
    } catch {
      // Non-fatal cache write failure
    }
    return result;
  })();

  inflightSyntheses.set(cacheKey, promise);
  promise.finally(() => inflightSyntheses.delete(cacheKey));
  return promise;
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '128kb' }));

  app.post('/api/tts', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
    const requestedVoice = typeof req.body?.voice === 'string' ? req.body.voice : DEFAULT_VOICE;
    const includeBoundaries = Boolean(req.body?.includeBoundaries);
    const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_VOICE;
    const text = normalizeSpokenText(rawText, voice).slice(0, MAX_TEXT_LENGTH);

    if (!text) {
      res.status(400).json({ error: 'متن برای خواندن صوتی خالی است.' });
      return;
    }

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
      }
    });

    try {
      const { buffer, boundaries } = await synthesizeEdge(voice, text);
      if (clientClosed) return;

      if (includeBoundaries) {
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.json({
          audioBase64: buffer.toString('base64'),
          mimeType: 'audio/mpeg',
          boundaries,
        });
        return;
      }

      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.send(buffer);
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
