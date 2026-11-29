"use client";

import { useState, useEffect, useRef } from "react";
import { ChevronLeft, CheckCircle2, Sparkles, AlertCircle } from "lucide-react";

interface CaptioningWizardProps {
  projectId: string;
  projectTitle: string;
  sourceVideo: string;
  duration: number;
  onComplete: (options?: WizardOptions) => void;
  /** Cancel button: stops a running transcription, then closes the wizard */
  onCancel: () => void;
  /** Back arrow while transcription runs: leave it running in the background */
  onLeave: () => void;
  /** Called once the transcription job is queued, so the caller can remember it */
  onJobStarted?: (jobId: string, options: WizardOptions) => void;
  /** Re-attach to a transcription that is already running (user came back) */
  resumeJobId?: string | null;
  initialOptions?: WizardOptions;
}

export interface WizardOptions {
  hookOpener?: boolean;
  autoEmojis?: boolean;
  snappyStart?: boolean;
}

// Languages written in Devanagari can be shown in English letters (Hinglish)
const DEVANAGARI_LANGUAGES = ["hi", "mr"];

const SUPPORTED_LANGUAGES = [
  { code: "hi", name: "Hindi" },
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "fr", name: "French" },
  { code: "de", name: "German" },
  { code: "it", name: "Italian" },
  { code: "pt", name: "Portuguese" },
  { code: "ja", name: "Japanese" },
  { code: "ar", name: "Arabic" },
  { code: "ur", name: "Urdu" },
  { code: "bn", name: "Bengali" },
  { code: "mr", name: "Marathi" },
];

export default function CaptioningWizard({
  projectId,
  projectTitle,
  sourceVideo,
  duration,
  onComplete,
  onCancel,
  onLeave,
  onJobStarted,
  resumeJobId,
  initialOptions,
}: CaptioningWizardProps) {
  // Wizard Steps: 1: Uploading, 2: Language, 3: AI Extras, 4: Transcribe, 5: Build
  const [currentStep, setCurrentStep] = useState<number>(resumeJobId ? 4 : 2);
  // The transcription job this wizard is waiting on (null until started)
  const jobIdRef = useRef<string | null>(resumeJobId ?? null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Language Detection (Step 2). "" means let Whisper auto-detect while transcribing.
  const [detected, setDetected] = useState<{ code: string; name: string } | null>(null);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [selectedLang, setSelectedLang] = useState<string>("");
  const [showInEnglishLetters, setShowInEnglishLetters] = useState<boolean>(true);
  const [isDetectingLang, setIsDetectingLang] = useState<boolean>(!resumeJobId);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Stop polling if the wizard unmounts
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  const languageOptions =
    detected && !SUPPORTED_LANGUAGES.some((l) => l.code === detected.code)
      ? [...SUPPORTED_LANGUAGES, detected]
      : SUPPORTED_LANGUAGES;
  const canTransliterate = DEVANAGARI_LANGUAGES.includes(selectedLang);

  // AI Extras (Step 3)
  const [hookOpener, setHookOpener] = useState<boolean>(initialOptions?.hookOpener ?? false);
  const [autoEmojis, setAutoEmojis] = useState<boolean>(initialOptions?.autoEmojis ?? true);
  const [snappyStart, setSnappyStart] = useState<boolean>(initialOptions?.snappyStart ?? true);

  // Transcription (Step 4 & 5)
  const [transcribeProgress, setTranscribeProgress] = useState<number>(resumeJobId ? 15 : 0);
  const [statusMessage, setStatusMessage] = useState<string>(
    resumeJobId ? "Still working on your captions..." : "Initializing speech engine..."
  );
  const [error, setError] = useState<string | null>(null);

  // While We Work Carousel State
  const [activeSlide, setActiveSlide] = useState<number>(0);

  // Auto-advance the carousel
  useEffect(() => {
    const timer = setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % 3);
    }, 4500);
    return () => clearInterval(timer);
  }, []);

  // Run fast language detection on load
  useEffect(() => {
    if (resumeJobId) return;
    const detect = async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/detect-language`, {
          method: "POST",
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.detection?.language) {
          const code = data.detection.language;
          setDetected({ code, name: data.detection.languageName || code });
          setSelectedLang(code);
        } else {
          setDetectError(data.error || "Could not detect the language.");
        }
      } catch (err) {
        console.error("Language detection error:", err);
        setDetectError("Could not detect the language.");
      } finally {
        setIsDetectingLang(false);
      }
    };
    detect();
  }, [projectId]);

  // Poll a transcription job until it finishes
  const watchJob = (jobId: string) => {
    if (pollRef.current) clearInterval(pollRef.current);
    const pollInterval = setInterval(async () => {
      try {
        const jobRes = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        if (jobRes.ok) {
          const { job } = await jobRes.json();
          setTranscribeProgress(job.progress || 15);

          if (job.progress > 80) {
            setCurrentStep(5);
            setStatusMessage("Building word-synced karaoke captions...");
          } else if (job.progress > 40) {
            setStatusMessage("Transcribing audio with faster-whisper...");
          }

          if (job.status === "COMPLETED") {
            clearInterval(pollInterval);
            jobIdRef.current = null;
            setTranscribeProgress(100);
            setTimeout(() => {
              onComplete({ hookOpener, autoEmojis, snappyStart });
            }, 800);
          } else if (job.status === "FAILED" || job.status === "CANCELLED") {
            clearInterval(pollInterval);
            jobIdRef.current = null;
            setError(job.error || "Transcription failed");
          }
        }
      } catch (err) {
        console.error("Polling error:", err);
      }
    }, 1000);
    pollRef.current = pollInterval;
  };

  // Came back while a transcription was still running: keep watching it
  useEffect(() => {
    if (resumeJobId) watchJob(resumeJobId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeJobId]);

  // Back arrow: a running transcription keeps going on the server
  const handleBack = () => {
    if (jobIdRef.current) onLeave();
    else onCancel();
  };

  // Cancel: actually stop the transcription
  const handleCancel = async () => {
    const jobId = jobIdRef.current;
    if (jobId) {
      setIsCancelling(true);
      if (pollRef.current) clearInterval(pollRef.current);
      await fetch(`/api/jobs/${jobId}`, { method: "DELETE" }).catch(() => {});
      jobIdRef.current = null;
    }
    onCancel();
  };

  // Handle continuing from Language step to AI Extras
  const handleLanguageContinue = () => {
    setCurrentStep(3);
  };

  // Handle triggering transcription from AI Extras
  const handleStartTranscription = async () => {
    setCurrentStep(4);
    setTranscribeProgress(10);
    setError(null);
    setStatusMessage("Extracting audio with local FFmpeg...");

    try {
      const res = await fetch(`/api/projects/${projectId}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelSize: "auto",
          wordsPerLine: 4,
          language: selectedLang || null,
          showInEnglishLetters: showInEnglishLetters && canTransliterate,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to start speech recognition");
      }

      const { jobId } = await res.json();

      jobIdRef.current = jobId;
      onJobStarted?.(jobId, { hookOpener, autoEmojis, snappyStart });
      watchJob(jobId);
    } catch (err: any) {
      setError(err.message);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-ink-950 text-paper select-none">
      {/* Top Navbar matching Screenshot */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-ink-600/60 bg-ink-950 px-4 z-40">
        <div className="flex items-center gap-3">
          <button
            onClick={handleBack}
            title="Back (captions keep generating in the background)"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-600/80 bg-ink-800 text-paper/75 hover:text-paper transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>

        {/* Center Project Dropdown */}
        <div className="flex items-center gap-1 text-sm font-semibold text-paper">
          <span>{projectTitle}</span>
        </div>

        {/* Right Export Button */}
        <div>
          <button
            disabled
            className="flex items-center gap-2 rounded-xl bg-coral-400/30 px-4 py-1.5 text-xs font-semibold text-paper/75 cursor-not-allowed"
          >
            Export &gt;
          </button>
        </div>
      </header>

      {/* Main Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Wizard Drawer (matching ClipCaption Screenshot 1 & 2) */}
        <div className="w-[380px] shrink-0 border-r border-ink-600/60 bg-ink-800 flex flex-col justify-between overflow-y-auto">
          <div className="p-6">
            {/* Step Header */}
            <div className="flex items-center justify-between mb-2">
              <h1 className="text-xl font-bold tracking-tight text-paper">
                {currentStep === 2 ? "Confirm the language" : "Creating your captions..."}
              </h1>
              <span className="text-xs font-medium text-paper/75">Step {currentStep} of 5</span>
            </div>

            {/* Accent Progress Line */}
            <div className="h-1 w-full bg-ink-600 rounded-full overflow-hidden mb-5">
              <div
                className="h-full bg-coral-400 transition-all duration-500 shadow-glow"
                style={{ width: `${(currentStep / 5) * 100}%` }}
              />
            </div>

            {error && (
              <div className="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span className="break-words">{error}</span>
                </div>
                <button
                  onClick={handleStartTranscription}
                  className="rounded-lg bg-red-500/20 px-3 py-1 font-semibold text-red-600 hover:bg-red-500/30"
                >
                  Try again
                </button>
              </div>
            )}

            {/* Vertical Steps List */}
            <div className="space-y-6 relative before:absolute before:left-3.5 before:top-4 before:bottom-4 before:w-0.5 before:bg-ink-600">
              {/* Step 1: Uploading Video */}
              <div className="relative flex items-start gap-4">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-coral-400 text-cream shadow-glow z-10">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="flex-1 pt-0.5">
                  <span className="text-sm font-semibold text-paper">Uploaded</span>
                </div>
              </div>

              {/* Step 2: Language Confirmation (Active in Screenshot 2) */}
              <div className="relative flex items-start gap-4">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full z-10 transition-colors ${
                    currentStep > 2
                      ? "bg-coral-400 text-cream shadow-glow"
                      : currentStep === 2
                      ? "border-2 border-coral-400 bg-coral-500/10 text-coral-500"
                      : "border border-ink-500 bg-ink-700 text-paper/45"
                  }`}
                >
                  {currentStep > 2 ? <CheckCircle2 className="h-4 w-4" /> : <div className="h-2 w-2 rounded-full bg-coral-400" />}
                </div>

                <div className="flex-1 pt-0.5">
                  <span className="text-sm font-semibold text-paper block">Language</span>

                  {currentStep === 2 && (
                    <div className="mt-3 rounded-2xl border border-ink-600 bg-ink-950 p-4 space-y-4">
                      <div>
                        <label className="block text-xs text-paper/75 mb-1.5">
                          {isDetectingLang ? (
                            "Detecting the spoken language..."
                          ) : detected ? (
                            <>
                              Detected <span className="text-coral-500 font-semibold">{detected.name}</span> — change if it&apos;s wrong
                            </>
                          ) : (
                            <>{detectError} Pick the language, or leave it on auto-detect.</>
                          )}
                        </label>
                        <select
                          value={selectedLang}
                          disabled={isDetectingLang}
                          onChange={(e) => setSelectedLang(e.target.value)}
                          className="w-full rounded-xl border border-ink-600 bg-ink-800 py-2 px-3 text-xs font-semibold text-paper focus:border-coral-500 focus:outline-none disabled:opacity-50"
                        >
                          <option value="">Auto-detect</option>
                          {languageOptions.map((l) => (
                            <option key={l.code} value={l.code}>
                              {l.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {/* "Show in English letters" toggle (Devanagari languages only) */}
                      {canTransliterate && (
                      <div className="pt-2 border-t border-ink-600/80">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs font-bold text-paper">Show in English letters</span>
                          <button
                            type="button"
                            onClick={() => setShowInEnglishLetters(!showInEnglishLetters)}
                            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                              showInEnglishLetters ? "bg-coral-400" : "bg-ink-500"
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-cream shadow ring-0 transition duration-200 ease-in-out ${
                                showInEnglishLetters ? "translate-x-4" : "translate-x-0"
                              }`}
                            />
                          </button>
                        </div>
                        <p className="text-[11px] text-paper/75 mb-2">
                          Keep the same words — just written with English letters
                        </p>
                        <div className="inline-flex items-center gap-2 rounded-lg bg-ink-700 px-2.5 py-1 text-[11px] font-mono border border-ink-600 text-paper">
                          <span>नमस्ते</span>
                          <span className="text-coral-500">&rarr;</span>
                          <span className="font-semibold text-coral-500">namaste</span>
                        </div>
                      </div>
                      )}

                      <button
                        onClick={handleLanguageContinue}
                        disabled={isDetectingLang}
                        className="disabled:opacity-50 w-full flex items-center justify-center gap-2 rounded-xl bg-coral-400 py-2.5 text-xs font-bold text-cream hover:bg-coral-300 transition-all shadow-glow active:scale-[0.98]"
                      >
                        Continue &rarr;
                      </button>
                      <p className="text-[10px] text-paper/60 text-center">
                        Language can&apos;t be changed after this step.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 3: AI Extras */}
              <div className="relative flex items-start gap-4">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full z-10 transition-colors ${
                    currentStep > 3
                      ? "bg-coral-400 text-cream shadow-glow"
                      : currentStep === 3
                      ? "border-2 border-coral-400 bg-coral-500/10 text-coral-500"
                      : "border border-ink-500 bg-ink-700 text-paper/45"
                  }`}
                >
                  {currentStep > 3 ? <CheckCircle2 className="h-4 w-4" /> : <div className="h-2 w-2 rounded-full bg-coral-400" />}
                </div>

                <div className="flex-1 pt-0.5">
                  <span className="text-sm font-semibold text-paper block">AI extras</span>

                  {currentStep === 3 && (
                    <div className="mt-3 rounded-2xl border border-ink-600 bg-ink-950 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-xs font-semibold text-paper block">Viral Hook Opener</span>
                          <span className="text-[10px] text-paper/60">First 2 seconds retention opener</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={hookOpener}
                          onChange={(e) => setHookOpener(e.target.checked)}
                          className="h-4 w-4 accent-coral-400 cursor-pointer"
                        />
                      </div>

                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-xs font-semibold text-paper block">Auto Emoji Highlights</span>
                          <span className="text-[10px] text-paper/60">Inject emojis into key power words</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={autoEmojis}
                          onChange={(e) => setAutoEmojis(e.target.checked)}
                          className="h-4 w-4 accent-coral-400 cursor-pointer"
                        />
                      </div>

                      <div className="flex items-center justify-between">
                        <div>
                          <span className="text-xs font-semibold text-paper block">Snappy Start</span>
                          <span className="text-[10px] text-paper/60">Skip initial 0.3s silence</span>
                        </div>
                        <input
                          type="checkbox"
                          checked={snappyStart}
                          onChange={(e) => setSnappyStart(e.target.checked)}
                          className="h-4 w-4 accent-coral-400 cursor-pointer"
                        />
                      </div>

                      <button
                        onClick={handleStartTranscription}
                        className="w-full flex items-center justify-center gap-2 rounded-xl bg-coral-400 py-2.5 text-xs font-bold text-cream hover:bg-coral-300 transition-all shadow-glow active:scale-[0.98]"
                      >
                        Generate Captions &rarr;
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 4: Transcribe Audio */}
              <div className="relative flex items-start gap-4">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full z-10 transition-colors ${
                    currentStep > 4
                      ? "bg-coral-400 text-cream shadow-glow"
                      : currentStep === 4
                      ? "border-2 border-coral-400 bg-coral-500/10 text-coral-500 animate-pulse"
                      : "border border-ink-500 bg-ink-700 text-paper/45"
                  }`}
                >
                  {currentStep > 4 ? <CheckCircle2 className="h-4 w-4" /> : <div className="h-2 w-2 rounded-full bg-coral-400" />}
                </div>

                <div className="flex-1 pt-0.5">
                  <span className="text-sm font-semibold text-paper block">Transcribe audio</span>
                  <span className="text-[11px] text-paper/60 block">
                    ~ {Math.max(5, Math.round(duration * 0.4))}s for a clip this length
                  </span>

                  {currentStep === 4 && (
                    <div className="mt-2 space-y-1.5">
                      <div className="flex justify-between text-[11px] font-mono text-coral-500">
                        <span>{statusMessage}</span>
                        <span>{transcribeProgress}%</span>
                      </div>
                      <div className="h-1.5 w-full bg-ink-600 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-coral-400 transition-all duration-300 shadow-glow"
                          style={{ width: `${transcribeProgress}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Step 5: Build Captions */}
              <div className="relative flex items-start gap-4">
                <div
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full z-10 transition-colors ${
                    currentStep === 5
                      ? "border-2 border-coral-400 bg-coral-500/10 text-coral-500 animate-pulse"
                      : "border border-ink-500 bg-ink-700 text-paper/45"
                  }`}
                >
                  <div className="h-2 w-2 rounded-full bg-coral-400" />
                </div>

                <div className="flex-1 pt-0.5">
                  <span className="text-sm font-semibold text-paper block">Build captions</span>
                  {currentStep === 5 && (
                    <span className="text-[11px] text-coral-500 block mt-1">
                      Finalizing word alignment and styles...
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Cancel Link */}
          <div className="p-6 pt-0">
            <button
              onClick={handleCancel}
              disabled={isCancelling}
              className="text-xs text-paper/75 hover:text-paper transition-colors disabled:opacity-50"
            >
              {isCancelling ? "Cancelling..." : "Cancel"}
            </button>
          </div>
        </div>

        {/* Right Main Canvas: "WHILE WE WORK" Dynamic Animation & Tips Carousel (matching Screenshot 1 & 2) */}
        <div className="flex flex-1 flex-col items-center justify-center bg-ink-950 p-8 relative">
          <div className="w-full max-w-2xl rounded-3xl border border-ink-600/80 bg-ink-800 p-10 shadow-2xl relative overflow-hidden">
            {/* Header Tag */}
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider uppercase text-paper/75 mb-8">
              <Sparkles className="h-3.5 w-3.5 text-coral-500" />
              <span>
                {activeSlide === 0
                  ? "WHILE WE WORK · WORD-PERFECT TIMING"
                  : activeSlide === 1
                  ? "WHILE WE WORK · 30+ CAPTION STYLES"
                  : "WHILE WE WORK · VIRAL RETENTION HOOKS"}
              </span>
            </div>

            {/* Slide 1: Word-Perfect Timing (Matching Screenshot 1) */}
            {activeSlide === 0 && (
              <div className="flex flex-col items-center justify-center py-10 text-center animate-fadeIn">
                <div className="text-3xl sm:text-4xl font-extrabold tracking-tight mb-6">
                  <span>this </span>
                  <span className="text-coral-500 shadow-glow font-black inline-block animate-pulse">
                    is
                  </span>
                  <span> the part that pops</span>
                </div>
                <p className="max-w-md text-sm text-paper/75">
                  Karaoke word-sync — every word lands on the beat. No timeline, no manual dragging.
                </p>
              </div>
            )}

            {/* Slide 2: 30+ Caption Styles (Matching Screenshot 2) */}
            {activeSlide === 1 && (
              <div className="flex flex-col items-center justify-center py-6 text-center animate-fadeIn">
                <div className="grid grid-cols-4 gap-3 mb-6 w-full max-w-md">
                  {["KARAOKE", "HORMOZI", "BOXED", "SCATTER"].map((name) => (
                    <div
                      key={name}
                      className="aspect-[3/4] rounded-xl border border-ink-500 bg-ink-700 flex items-center justify-center text-[11px] font-extrabold text-paper shadow-lg hover:border-coral-400 transition-colors"
                    >
                      {name}
                    </div>
                  ))}
                </div>
                <p className="max-w-md text-sm text-paper/75">
                  Pick the look that stops the scroll — the preview matches your export pixel for pixel.
                </p>
              </div>
            )}

            {/* Slide 3: Retention Hooks */}
            {activeSlide === 2 && (
              <div className="flex flex-col items-center justify-center py-8 text-center animate-fadeIn">
                <div className="rounded-2xl border-2 border-yellow-400/40 bg-gradient-to-r from-yellow-400 to-amber-500 px-6 py-3 text-2xl sm:text-3xl font-extrabold text-[#0F172A] shadow-2xl mb-6">
                  STOP SCROLLING!
                </div>
                <p className="max-w-md text-sm text-paper/75">
                  Opener templates in the first two seconds that hook viewers and double watch time.
                </p>
              </div>
            )}

            {/* Carousel Dots Indicator */}
            <div className="flex items-center justify-center gap-2 mt-8">
              {[0, 1, 2].map((idx) => (
                <button
                  key={idx}
                  onClick={() => setActiveSlide(idx)}
                  className={`h-1.5 rounded-full transition-all ${
                    activeSlide === idx ? "w-6 bg-coral-400" : "w-1.5 bg-ink-500 hover:bg-ink-500"
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
