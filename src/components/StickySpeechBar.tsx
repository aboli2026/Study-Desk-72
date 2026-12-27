import React from 'react';
import {
  Loader2,
  Pause,
  Play,
  X,
  AlertCircle,
  ListOrdered,
  SkipBack,
  SkipForward,
  Repeat,
  RotateCcw,
  RotateCw,
  Subtitles,
  Download,
  ChevronRight,
  ChevronLeft,
} from 'lucide-react';
import {
  StickySpeechState,
  cycleStickySpeechRate,
  downloadActiveStickySpeech,
  formatAudioTime,
  jumpToNextSentence,
  jumpToPrevSentence,
  seekStickySpeech,
  seekStickySpeechRelative,
  setStickySpeechVoice,
  skipToNextStickyInQueue,
  skipToPrevStickyInQueue,
  stopStickySpeech,
  toggleStickyAutoAdvance,
  toggleStickyCaptions,
  toggleStickyLoop,
  toggleStickySpeech,
} from '../utils/stickySpeech';

interface StickySpeechBarProps {
  noteId: string;
  speechText: string;
  speech: StickySpeechState;
  compact?: boolean;
  embedded?: boolean;
}

export const StickySpeechBar: React.FC<StickySpeechBarProps> = ({
  noteId,
  speechText,
  speech,
  compact = false,
  embedded = false,
}) => {
  if (speech.activeNoteId !== noteId || speech.status === 'idle') {
    return null;
  }

  const isLoading = speech.status === 'loading';
  const isPlaying = speech.status === 'playing';
  const isError = speech.status === 'error';
  const progressPct =
    speech.duration > 0
      ? Math.min(100, (speech.currentTime / speech.duration) * 100)
      : speech.totalChunks > 1
        ? Math.min(100, ((speech.currentChunkIndex + 0.5) / speech.totalChunks) * 100)
        : 0;

  const showQueueMeta = speech.queueTotal > 1 && speech.queuePosition > 0;
  const showSentenceMeta = speech.totalSentences > 1 && speech.currentSentenceIndex > 0;
  const showCaptionLine =
    !isLoading && speech.showCaptions && Boolean(speech.currentSentenceText);

  if (isError) {
    return (
      <div
        role="alert"
        className={`flex items-center justify-between gap-3 bg-rose-50/95 dark:bg-rose-950/55 text-rose-700 dark:text-rose-200 ${
          embedded
            ? 'px-5 pb-4 pt-2 text-[13px]'
            : compact
              ? 'mt-2 px-4 py-3.5 rounded-2xl border border-rose-200/80 dark:border-rose-900/60 text-xs'
              : 'px-5 sm:px-6 py-3.5 border-b border-rose-200/80 dark:border-rose-900/60 text-[13px]'
        }`}
        dir="rtl"
      >
        <div className="flex items-start gap-2.5 min-w-0 leading-relaxed">
          <AlertCircle className="w-4.5 h-4.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span className="font-medium break-words">{speech.errorMessage}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void toggleStickySpeech(noteId, speechText, true)}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs cursor-pointer transition-colors ios-spring-btn whitespace-nowrap"
          >
            تلاش مجدد
          </button>
          <button
            type="button"
            onClick={stopStickySpeech}
            className="w-9 h-9 rounded-xl hover:bg-rose-200/60 dark:hover:bg-rose-900/60 flex items-center justify-center cursor-pointer transition-colors"
            title="بستن"
            aria-label="بستن"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  const containerClass = embedded
    ? 'px-5 sm:px-6 pb-5 pt-2'
    : compact
      ? 'mt-2.5 px-4 sm:px-5 py-4 rounded-2xl bg-neutral-50/95 dark:bg-neutral-800/85 border border-neutral-200/80 dark:border-neutral-700/70 shadow-sm'
      : 'px-5 sm:px-6 py-4 bg-gradient-to-b from-neutral-50 to-neutral-100/85 dark:from-neutral-900/90 dark:to-neutral-800/80 border-b border-neutral-200/80 dark:border-neutral-700/70';

  return (
    <div className={embedded ? '' : 'shrink-0'} dir="rtl">
      <div className={`flex flex-col gap-3.5 ${containerClass}`}>
        {/* Row 1: Studio Transport + Accent Scrubber */}
        <div className="flex items-center gap-3 sm:gap-3.5">
          <button
            type="button"
            onClick={() => void toggleStickySpeech(noteId, speechText)}
            disabled={isLoading}
            className="w-12 h-12 rounded-full bg-neutral-900 hover:bg-neutral-800 dark:bg-white dark:hover:bg-neutral-200 text-white dark:text-neutral-950 disabled:opacity-65 flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-default ios-spring-btn"
            title={isPlaying ? 'مکث' : 'پخش'}
            aria-label={isPlaying ? 'مکث' : 'پخش'}
          >
            {isLoading ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current -mr-0.5" />
            )}
          </button>

          {isLoading ? (
            <div className="flex-1 min-w-0 flex items-center gap-2.5">
              <div className="flex items-end gap-0.5 h-3.5 shrink-0 tts-eq-playing" aria-hidden="true">
                <span className="tts-eq-bar" />
                <span className="tts-eq-bar" />
                <span className="tts-eq-bar" />
              </div>
              <span className="text-sm font-semibold text-neutral-700 dark:text-neutral-200 truncate">
                {speech.loadingMessage || 'در حال آماده‌سازی صدا...'}
              </span>
            </div>
          ) : (
            <div className="flex-1 min-w-0 flex flex-col gap-1.5">
              <div className="flex items-center gap-2.5 sm:gap-3" dir="ltr">
                <span className="text-[11.5px] font-mono font-bold tabular-nums text-neutral-800 dark:text-neutral-100 w-10 text-right shrink-0">
                  {formatAudioTime(speech.currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={speech.duration || 1}
                  step={0.15}
                  value={Math.min(speech.currentTime, speech.duration || 1)}
                  onChange={(e) => seekStickySpeech(Number(e.target.value))}
                  aria-label="موقعیت پخش صدا"
                  className="tts-scrubber flex-1 min-w-0"
                  style={{
                    background: `linear-gradient(to right, var(--accent) ${progressPct}%, rgba(128,128,128,0.22) ${progressPct}%)`,
                  }}
                />
                <span className="text-[11.5px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-10 shrink-0">
                  {formatAudioTime(speech.duration)}
                </span>
              </div>

              {(showQueueMeta || showSentenceMeta) && (
                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-medium text-neutral-500 dark:text-neutral-400 px-12" dir="rtl">
                  {showQueueMeta && (
                    <span className="tabular-nums">
                      کارت {speech.queuePosition} از {speech.queueTotal}
                    </span>
                  )}
                  {showQueueMeta && showSentenceMeta && <span aria-hidden="true">·</span>}
                  {showSentenceMeta && (
                    <span className="tabular-nums">
                      جمله {speech.currentSentenceIndex} از {speech.totalSentences}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {!isLoading && (
            <div className="hidden sm:flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => seekStickySpeechRelative(-10)}
                className="w-9 h-9 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
                title="۱۰ ثانیه عقب"
                aria-label="۱۰ ثانیه عقب"
              >
                <RotateCcw className="w-4.5 h-4.5" />
              </button>
              <button
                type="button"
                onClick={() => seekStickySpeechRelative(10)}
                className="w-9 h-9 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10 flex items-center justify-center cursor-pointer transition-colors"
                title="۱۰ ثانیه جلو"
                aria-label="۱۰ ثانیه جلو"
              >
                <RotateCw className="w-4.5 h-4.5" />
              </button>
            </div>
          )}

          {!embedded && (
            <button
              type="button"
              onClick={stopStickySpeech}
              className="w-9 h-9 rounded-xl text-neutral-500 hover:text-neutral-950 hover:bg-neutral-200/70 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              title="توقف و بستن پخش‌کننده"
              aria-label="توقف و بستن پخش‌کننده"
            >
              <X className="w-4.5 h-4.5" />
            </button>
          )}
        </div>

        {/* Row 2: Live Synced Editorial Subtitle Stage */}
        {showCaptionLine && (
          <div className="flex items-center gap-2 pt-3 border-t border-neutral-200/70 dark:border-white/10">
            <button
              type="button"
              onClick={jumpToPrevSentence}
              className="w-8 h-8 rounded-xl text-neutral-400 hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              title="جمله قبلی یا تکرار همین جمله"
              aria-label="جمله قبلی"
            >
              <ChevronRight className="w-4.5 h-4.5" />
            </button>
            <div className="flex-1 min-w-0 flex items-start gap-2.5">
              <div
                className={`flex items-end gap-0.5 h-4 mt-1.5 shrink-0 ${
                  isPlaying ? 'tts-eq-playing' : 'tts-eq-paused'
                }`}
                aria-hidden="true"
              >
                <span className="tts-eq-bar" />
                <span className="tts-eq-bar" />
                <span className="tts-eq-bar" />
              </div>
              <p
                className="flex-1 min-w-0 text-[13.5px] sm:text-[15px] leading-[1.85] font-medium text-neutral-800 dark:text-neutral-100 line-clamp-3"
                aria-live="polite"
              >
                {speech.currentSentenceText}
              </p>
            </div>
            <button
              type="button"
              onClick={jumpToNextSentence}
              className="w-8 h-8 rounded-xl text-neutral-400 hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-white hover:bg-neutral-200/60 dark:hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              title="جمله بعدی"
              aria-label="جمله بعدی"
            >
              <ChevronLeft className="w-4.5 h-4.5" />
            </button>
          </div>
        )}

        {/* Row 3: Calm, Unboxed Studio Controls Toolbar */}
        <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-neutral-200/60 dark:border-white/8 flex-wrap">
          {/* Voice Segmented Control + Speed */}
          <div className="flex items-center gap-2 min-w-0">
            {speech.availableVoices.length > 1 && (
              <div
                className="inline-flex items-center p-0.5 rounded-xl bg-neutral-200/65 dark:bg-white/8"
                role="group"
                aria-label="انتخاب گوینده فارسی"
              >
                {speech.availableVoices.map((v) => {
                  const selected = v.id === speech.selectedVoiceUri;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => setStickySpeechVoice(v.id, noteId, speechText)}
                      aria-pressed={selected}
                      title={v.name}
                      className={`h-8 px-3 rounded-[10px] text-xs font-bold cursor-pointer transition-all whitespace-nowrap ${
                        selected
                          ? 'bg-white dark:bg-neutral-800 text-neutral-950 dark:text-white shadow-2xs'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                      }`}
                    >
                      {v.shortName}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={cycleStickySpeechRate}
              className="h-9 min-w-[52px] px-2.5 rounded-xl bg-neutral-200/55 dark:bg-white/8 hover:bg-neutral-200/90 dark:hover:bg-white/14 text-xs font-mono font-bold tabular-nums text-neutral-800 dark:text-neutral-100 cursor-pointer transition-colors whitespace-nowrap"
              title="تغییر سرعت پخش"
              aria-label={`سرعت پخش ${speech.rate} برابر`}
              dir="ltr"
            >
              {speech.rate}×
            </button>
          </div>

          {/* Playback Modes & Actions */}
          <div className="flex items-center gap-1 shrink-0">
            {(speech.hasPrevInQueue || speech.hasNextInQueue) && (
              <>
                <button
                  type="button"
                  disabled={!speech.hasPrevInQueue}
                  onClick={() => skipToPrevStickyInQueue()}
                  className="w-9 h-9 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10 disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent flex items-center justify-center cursor-pointer transition-colors"
                  title="یادداشت قبلی"
                  aria-label="یادداشت قبلی"
                >
                  <SkipForward className="w-4.5 h-4.5" />
                </button>
                <button
                  type="button"
                  disabled={!speech.hasNextInQueue}
                  onClick={() => skipToNextStickyInQueue()}
                  className="w-9 h-9 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10 disabled:opacity-30 disabled:cursor-default disabled:hover:bg-transparent flex items-center justify-center cursor-pointer transition-colors"
                  title="یادداشت بعدی"
                  aria-label="یادداشت بعدی"
                >
                  <SkipBack className="w-4.5 h-4.5" />
                </button>
                <span className="w-px h-5 bg-neutral-300/70 dark:bg-white/12 mx-0.5" aria-hidden="true" />
              </>
            )}

            <button
              type="button"
              onClick={toggleStickyLoop}
              aria-pressed={speech.loopCurrent}
              className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                speech.loopCurrent
                  ? 'tts-btn-active'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10'
              }`}
              title="تکرار همین یادداشت"
              aria-label="تکرار یادداشت"
            >
              <Repeat className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={toggleStickyAutoAdvance}
              aria-pressed={speech.autoAdvance}
              className={`h-9 px-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                speech.autoAdvance
                  ? 'tts-btn-active'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10'
              }`}
              title="پخش خودکار کارت بعدی"
              aria-label="پخش خودکار کارت بعدی"
            >
              <ListOrdered className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">خودکار</span>
            </button>

            <button
              type="button"
              onClick={toggleStickyCaptions}
              aria-pressed={speech.showCaptions}
              className={`w-9 h-9 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                speech.showCaptions
                  ? 'tts-btn-active'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10'
              }`}
              title="نمایش زنده جمله در حال پخش"
              aria-label="نمایش زیرنویس جمله"
            >
              <Subtitles className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => void downloadActiveStickySpeech(speech.activeNoteTitle)}
              disabled={speech.isDownloading || isLoading}
              className="w-9 h-9 rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white hover:bg-neutral-200/65 dark:hover:bg-white/10 disabled:opacity-35 flex items-center justify-center cursor-pointer transition-colors"
              title="دانلود فایل صوتی MP3"
              aria-label="دانلود فایل صوتی MP3"
            >
              {speech.isDownloading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
