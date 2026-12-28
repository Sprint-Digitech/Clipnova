"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore, CaptionSegment, Word } from "@/stores/useEditorStore";
import { Sparkles, ArrowDown, Volume2, AlertCircle, SpellCheck, Loader2, Languages } from "lucide-react";

export default function WordsPanel() {
  const {
    segments, style, updateWordText, updateWordTiming, toggleWordEnabled, reflowWordsPerLine, activeSegmentId, activeWordId, saveToServer, setIsWizardOpen,
    projectId, setSegments,
  } = useEditorStore(
    useShallow((s) => ({
      projectId: s.projectId,
      setSegments: s.setSegments,
      segments: s.segments,
      style: s.style,
      updateWordText: s.updateWordText,
      updateWordTiming: s.updateWordTiming,
      toggleWordEnabled: s.toggleWordEnabled,
      reflowWordsPerLine: s.reflowWordsPerLine,
      activeSegmentId: s.activeSegmentId,
      activeWordId: s.activeWordId,
      saveToServer: s.saveToServer,
      setIsWizardOpen: s.setIsWizardOpen,
    }))
  );

  const [editingWord, setEditingWord] = useState<{
    segmentId: string;
    word: Word;
  } | null>(null);

  const [editText, setEditText] = useState("");
  const [editStart, setEditStart] = useState(0);
  const [editEnd, setEditEnd] = useState(0);

  const [editError, setEditError] = useState<string | null>(null);
  const [spelling, setSpelling] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });

  // Correct misspelt words in every caption (same words, same timings; Ctrl+Z undoes it)
  const handleFixSpelling = async () => {
    if (spelling.busy || !projectId) return;
    setSpelling({ busy: true, note: null });
    try {
      const res = await fetch(`/api/projects/${projectId}/captions/fix-spelling`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: segments.map((s) => ({ id: s.id, words: s.words.map((w) => ({ word: w.word })) })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Spelling fix failed");
      const byId = new Map<string, string[]>((data.segments || []).map((s: any) => [s.id, s.words]));
      let changed = 0;
      const current = useEditorStore.getState().segments;
      const next = current.map((seg) => {
        const fixed = byId.get(seg.id);
        if (!fixed || fixed.length !== seg.words.length) return seg;
        const words = seg.words.map((w, i) => {
          if (typeof fixed[i] !== "string" || !fixed[i] || fixed[i] === w.word) return w;
          changed++;
          return { ...w, word: fixed[i] };
        });
        return { ...seg, words, text: words.map((w) => w.word).join(" ") };
      });
      if (changed) {
        setSegments(next);
        saveToServer();
      }
      setSpelling({ busy: false, note: changed ? `Fixed ${changed} word${changed > 1 ? "s" : ""}` : "No spelling mistakes found" });
    } catch (err: any) {
      setSpelling({ busy: false, note: err.message || "Spelling fix failed" });
    }
  };

  // Hinglish captions (English letters) -> Hindi in Devanagari, word for word (Ctrl+Z undoes it)
  const [hindi, setHindi] = useState<{ busy: boolean; note: string | null }>({ busy: false, note: null });
  const hasLatinWords = segments.some((s) => s.words.some((w) => /[A-Za-z]/.test(w.word)));
  const handleToHindi = async () => {
    if (hindi.busy || !projectId) return;
    setHindi({ busy: true, note: null });
    try {
      const res = await fetch(`/api/projects/${projectId}/captions/to-hindi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: segments.map((s) => ({ id: s.id, words: s.words.map((w) => ({ word: w.word })) })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Hindi conversion failed");
      const byId = new Map<string, string[]>((data.segments || []).map((s: any) => [s.id, s.words]));
      let changed = 0;
      const current = useEditorStore.getState().segments;
      const next = current.map((seg) => {
        const out = byId.get(seg.id);
        if (!out || out.length !== seg.words.length) return seg;
        const words = seg.words.map((w, i) => {
          if (typeof out[i] !== "string" || !out[i] || out[i] === w.word) return w;
          changed++;
          return { ...w, word: out[i] };
        });
        return { ...seg, words, text: words.map((w) => w.word).join(" ") };
      });
      if (changed) {
        setSegments(next);
        saveToServer();
      }
      const failed = Number(data.failed) || 0;
      setHindi({
        busy: false,
        note: changed
          ? `Converted ${changed} word${changed > 1 ? "s" : ""} to हिंदी${failed ? ` (${failed} line${failed > 1 ? "s" : ""} unchanged, try again)` : ""}. Tip: the Hind font shows Hindi best.`
          : failed
            ? "Could not convert right now. Please try again."
            : "Captions are already in हिंदी",
      });
    } catch (err: any) {
      setHindi({ busy: false, note: err.message || "Hindi conversion failed" });
    }
  };
  const targetPerLine = style.wordsPerLine || 4;

  const handleStartEditingWord = useCallback((segId: string, word: Word, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingWord({ segmentId: segId, word });
    setEditText(word.word);
    setEditStart(word.start);
    setEditEnd(word.end);
    setEditError(null);
  }, []);

  const handleSaveWordEdit = () => {
    if (!editingWord) return;
    const text = editText.trim();
    if (!text) {
      setEditError("Word text can't be empty. Use \"Disable word\" to hide it instead.");
      return;
    }
    if (!(editStart >= 0) || !(editEnd > editStart)) {
      setEditError("End time must be greater than start time.");
      return;
    }
    updateWordText(editingWord.segmentId, editingWord.word.id, text);
    updateWordTiming(editingWord.segmentId, editingWord.word.id, editStart, editEnd);
    setEditingWord(null);
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header matching ClipCaption */}
      <div className="border-b border-ink-600/80 p-4">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-base font-bold text-paper">Words</h2>
          <div className="flex items-center gap-1.5 rounded-lg border border-ink-600 bg-ink-900 px-2 py-1 text-[11px] text-paper/75">
            <button
              onClick={() => {
                reflowWordsPerLine(Math.max(1, targetPerLine - 1));
              }}
              className="text-paper/75 hover:text-paper px-1 font-bold"
            >
              -
            </button>
            <span>Target {targetPerLine} / line</span>
            <button
              onClick={() => {
                reflowWordsPerLine(Math.min(8, targetPerLine + 1));
              }}
              className="text-paper/75 hover:text-paper px-1 font-bold"
            >
              +
            </button>
          </div>
        </div>
        <div className="flex items-center justify-between mt-2 pt-2 border-t border-ink-600/40">
          <p className="text-xs text-paper/75">
            Tap a word to edit; tap a gap to split.
          </p>
          <div className="flex items-center gap-3">
            {segments.length > 0 && (
              <button
                onClick={handleFixSpelling}
                disabled={spelling.busy}
                title="Correct misspelt words (timings stay the same, Ctrl+Z to undo)"
                className="flex items-center gap-1 text-[11px] text-coral-500 hover:text-coral-600 font-semibold transition-colors disabled:opacity-60"
              >
                {spelling.busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <SpellCheck className="h-3 w-3" />}
                {spelling.busy ? "Fixing..." : "Fix spelling"}
              </button>
            )}
            <button
              onClick={() => setIsWizardOpen(true)}
              className="flex items-center gap-1 text-[11px] text-coral-500 hover:text-coral-600 font-semibold transition-colors"
            >
              <Sparkles className="h-3 w-3" />
              Re-transcribe
            </button>
          </div>
        </div>
        {spelling.note && <p className="mt-1.5 text-[11px] text-paper/75">{spelling.note}</p>}
        {segments.length > 0 && hasLatinWords && (
          <button
            onClick={handleToHindi}
            disabled={hindi.busy}
            title="Write these captions in Hindi letters (Devanagari). Timings stay the same, Ctrl+Z to undo."
            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-coral-400/50 bg-coral-400/10 py-1.5 text-[12px] font-semibold text-coral-500 transition-colors hover:bg-coral-400/20 disabled:opacity-60"
          >
            {hindi.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Languages className="h-3.5 w-3.5" />}
            {hindi.busy ? "Converting..." : "Convert to हिंदी (अ आ इ)"}
          </button>
        )}
        {hindi.note && <p className="mt-1.5 text-[11px] text-paper/75">{hindi.note}</p>}
      </div>

      {/* Segments List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {segments.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center border border-dashed border-ink-600 rounded-2xl p-6">
            <Sparkles className="h-8 w-8 text-coral-500 mb-2" />
            <h3 className="text-sm font-semibold text-paper">No Captions Generated Yet</h3>
            <p className="text-xs text-paper/75 mt-1 mb-4">
              Run speech recognition to generate word-level animated subtitles.
            </p>
            <button
              onClick={() => setIsWizardOpen(true)}
              className="flex items-center gap-2 rounded-xl bg-coral-400 px-4 py-2 text-xs font-semibold text-cream hover:bg-coral-300 transition-all shadow-glow"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate Auto Captions
            </button>
          </div>
        ) : (
          segments.map((seg, segIdx) => (
            <SegmentCard
              key={seg.id}
              seg={seg}
              segIdx={segIdx}
              isLast={segIdx === segments.length - 1}
              isCurrentSeg={activeSegmentId === seg.id}
              activeWordId={activeSegmentId === seg.id ? activeWordId : null}
              onEditWord={handleStartEditingWord}
            />
          ))
        )}
      </div>

      {/* Inline Word Edit Modal / Drawer */}
      {editingWord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-paper mb-3">Edit Word & Timestamp</h3>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-paper/75 mb-1">
                  Word Text
                </label>
                <input
                  type="text"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2 px-3 text-sm text-paper focus:border-coral-500 focus:outline-none"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-paper/75 mb-1">
                    Start (sec)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={editStart}
                    onChange={(e) => setEditStart(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2 px-3 text-xs text-paper focus:border-coral-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-paper/75 mb-1">
                    End (sec)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={editEnd}
                    onChange={(e) => setEditEnd(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2 px-3 text-xs text-paper focus:border-coral-500 focus:outline-none"
                  />
                </div>
              </div>

              {editError && (
                <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2 text-[11px] text-red-600">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => {
                    toggleWordEnabled(editingWord.segmentId, editingWord.word.id);
                    setEditingWord(null);
                    saveToServer();
                  }}
                  className="text-xs text-paper/75 hover:text-paper"
                >
                  {editingWord.word.enabled === false ? "Enable word" : "Disable word"}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingWord(null)}
                    className="rounded-lg border border-ink-600 px-3 py-1.5 text-xs text-paper/75 hover:bg-ink-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveWordEdit}
                    className="rounded-lg bg-coral-400 px-4 py-1.5 text-xs font-semibold text-cream hover:bg-coral-300"
                  >
                    Save
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface SegmentCardProps {
  seg: CaptionSegment;
  segIdx: number;
  isLast: boolean;
  isCurrentSeg: boolean;
  activeWordId: string | null;
  onEditWord: (segId: string, word: Word, e: React.MouseEvent) => void;
}

/**
 * One caption line. Memoized so that during playback only the line being
 * spoken re-renders, not every line of a long video.
 */
const SegmentCard = memo(function SegmentCard({
  seg,
  segIdx,
  isLast,
  isCurrentSeg,
  activeWordId,
  onEditWord,
}: SegmentCardProps) {
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const splitSegment = useEditorStore((s) => s.splitSegment);
  const toggleSegmentEnabled = useEditorStore((s) => s.toggleSegmentEnabled);
  const mergeAdjacentSegments = useEditorStore((s) => s.mergeAdjacentSegments);
  const saveToServer = useEditorStore((s) => s.saveToServer);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const cardRef = useRef<HTMLDivElement>(null);

  // Follow along in the list while the video plays
  useEffect(() => {
    if (isCurrentSeg && isPlaying) cardRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [isCurrentSeg, isPlaying]);

  return (
    <div ref={cardRef} className="space-y-2">
      {/* Segment Card */}
      <div
        onClick={() => setCurrentTime(seg.startTime)}
        className={`rounded-2xl border p-3 transition-all cursor-pointer ${
          isCurrentSeg
            ? "border-coral-500/60 bg-ink-700 shadow-glow"
            : "border-ink-600/80 bg-ink-700 hover:border-ink-500"
        } ${!seg.enabled ? "opacity-40" : ""}`}
      >
        <div className="flex items-start justify-between gap-2">
          {/* Words Chips with Gaps */}
          <div className="flex flex-wrap items-center gap-1">
            {seg.words.map((w, wIdx) => {
              const isCurrentWord = isCurrentSeg && activeWordId === w.id;

              return (
                <div key={w.id} className="flex items-center">
                  {/* Word Pill */}
                  <span
                    onClick={(e) => onEditWord(seg.id, w, e)}
                    className={`rounded-lg px-2 py-1 text-xs font-medium transition-all ${
                      isCurrentWord
                        ? "bg-coral-400 text-cream font-bold shadow-glow scale-105"
                        : "bg-ink-700 text-paper hover:bg-ink-500 hover:text-paper"
                    } ${w.enabled === false ? "line-through text-paper/60" : ""}`}
                  >
                    {w.word}
                  </span>

                  {/* Gap Split Button */}
                  {wIdx < seg.words.length - 1 && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        splitSegment(seg.id, wIdx + 1);
                        saveToServer();
                      }}
                      title="Split line here"
                      className="h-4 w-1.5 mx-0.5 rounded bg-transparent hover:bg-coral-400 transition-colors"
                    />
                  )}
                </div>
              );
            })}
          </div>

          {/* Enable / Disable Toggle Switch */}
          <button
            onClick={(e) => {
              e.stopPropagation();
              toggleSegmentEnabled(seg.id);
              saveToServer();
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
              seg.enabled ? "bg-coral-400" : "bg-ink-500"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-cream shadow ring-0 transition duration-200 ease-in-out ${
                seg.enabled ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* Timing line */}
        <div className="mt-2 flex items-center justify-between text-[11px] text-paper/60">
          <span className="font-mono">
            {seg.startTime.toFixed(1)}s - {seg.endTime.toFixed(1)}s
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setCurrentTime(seg.startTime);
            }}
            className="text-paper/75 hover:text-coral-500 transition-colors"
          >
            <Volume2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Merge Button Between Adjacent Segments */}
      {!isLast && (
        <div className="flex items-center justify-center">
          <button
            onClick={() => {
              mergeAdjacentSegments(segIdx);
              saveToServer();
            }}
            className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] text-paper/60 hover:text-coral-500 hover:bg-ink-600/80 transition-all"
          >
            <ArrowDown className="h-2.5 w-2.5" />
            <span>merge</span>
          </button>
        </div>
      )}
    </div>
  );
});
