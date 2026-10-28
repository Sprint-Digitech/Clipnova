"use client";

import { useState } from "react";
import { useEditorStore, CaptionSegment, Word } from "@/stores/useEditorStore";
import { Sparkles, Edit2, Split, ArrowDown, Volume2, Check, X, AlertCircle } from "lucide-react";

export default function WordsPanel() {
  const {
    projectId,
    segments,
    setSegments,
    updateWordText,
    updateWordTiming,
    toggleWordEnabled,
    toggleSegmentEnabled,
    splitSegment,
    mergeAdjacentSegments,
    currentTime,
    setCurrentTime,
    activeSegmentId,
    activeWordId,
    saveToServer,
  } = useEditorStore();

  const [editingWord, setEditingWord] = useState<{
    segmentId: string;
    word: Word;
  } | null>(null);

  const [editText, setEditText] = useState("");
  const [editStart, setEditStart] = useState(0);
  const [editEnd, setEditEnd] = useState(0);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState(0);
  const [transcribeStatus, setTranscribeStatus] = useState<string | null>(null);
  const [targetPerLine, setTargetPerLine] = useState(4);
  const [error, setError] = useState<string | null>(null);

  const handleStartEditingWord = (segId: string, word: Word, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingWord({ segmentId: segId, word });
    setEditText(word.word);
    setEditStart(word.start);
    setEditEnd(word.end);
  };

  const handleSaveWordEdit = () => {
    if (!editingWord) return;
    updateWordText(editingWord.segmentId, editingWord.word.id, editText.trim());
    updateWordTiming(editingWord.segmentId, editingWord.word.id, editStart, editEnd);
    setEditingWord(null);
    saveToServer();
  };

  const handleTriggerTranscription = async () => {
    setIsTranscribing(true);
    setTranscribeProgress(5);
    setTranscribeStatus("Starting faster-whisper local worker...");
    setError(null);

    try {
      const res = await fetch(`/api/projects/${projectId}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelSize: "tiny",
          wordsPerLine: targetPerLine,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to trigger transcription");
      }

      const { jobId } = await res.json();

      // Poll job progress
      const pollInterval = setInterval(async () => {
        try {
          const jobRes = await fetch(`/api/jobs/${jobId}`);
          if (jobRes.ok) {
            const { job } = await jobRes.json();
            setTranscribeProgress(job.progress || 10);

            if (job.status === "COMPLETED") {
              clearInterval(pollInterval);
              setIsTranscribing(false);

              // Reload captions
              const capsRes = await fetch(`/api/projects/${projectId}/captions`);
              if (capsRes.ok) {
                const capsData = await capsRes.json();
                setSegments(capsData.segments || []);
              }
            } else if (job.status === "FAILED") {
              clearInterval(pollInterval);
              setIsTranscribing(false);
              setError(job.error || "Transcription failed");
            }
          }
        } catch (err) {
          console.error("Polling error:", err);
        }
      }, 1000);
    } catch (err: any) {
      setError(err.message);
      setIsTranscribing(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header matching ClipCaption */}
      <div className="border-b border-slate-800/80 p-4">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-base font-bold text-white">Words</h2>
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#0B0F17] px-2 py-1 text-[11px] text-slate-400">
            <button
              onClick={() => setTargetPerLine((prev) => Math.max(1, prev - 1))}
              className="text-slate-400 hover:text-white px-1 font-bold"
            >
              -
            </button>
            <span>Target {targetPerLine} / line</span>
            <button
              onClick={() => setTargetPerLine((prev) => Math.min(8, prev + 1))}
              className="text-slate-400 hover:text-white px-1 font-bold"
            >
              +
            </button>
          </div>
        </div>
        <p className="text-xs text-slate-400">
          Tap a word to edit; tap a gap to split.
        </p>
      </div>

      {/* Transcription Banner / Progress */}
      {isTranscribing && (
        <div className="m-4 rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3.5 space-y-2">
          <div className="flex items-center justify-between text-xs text-cyan-300">
            <span className="flex items-center gap-1.5 font-medium">
              <Sparkles className="h-3.5 w-3.5 animate-spin" />
              Transcribing speech locally...
            </span>
            <span className="font-mono font-bold">{transcribeProgress}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
            <div
              className="h-full bg-cyan-400 transition-all duration-300 shadow-glow"
              style={{ width: `${transcribeProgress}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="m-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Segments List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {segments.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-64 text-center border border-dashed border-slate-800 rounded-2xl p-6">
            <Sparkles className="h-8 w-8 text-cyan-400 mb-2" />
            <h3 className="text-sm font-semibold text-white">No Captions Generated Yet</h3>
            <p className="text-xs text-slate-400 mt-1 mb-4">
              Run speech recognition to generate word-level animated subtitles.
            </p>
            <button
              onClick={handleTriggerTranscription}
              disabled={isTranscribing}
              className="flex items-center gap-2 rounded-xl bg-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-300 transition-all shadow-glow"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate Auto Captions
            </button>
          </div>
        ) : (
          segments.map((seg, segIdx) => {
            const isCurrentSeg = activeSegmentId === seg.id;

            return (
              <div key={seg.id} className="space-y-2">
                {/* Segment Card */}
                <div
                  onClick={() => setCurrentTime(seg.startTime)}
                  className={`rounded-2xl border p-3 transition-all cursor-pointer ${
                    isCurrentSeg
                      ? "border-cyan-500/60 bg-[#162030] shadow-glow"
                      : "border-slate-800/80 bg-[#121926] hover:border-slate-700"
                  } ${!seg.enabled ? "opacity-40" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    {/* Words Chips with Gaps */}
                    <div className="flex flex-wrap items-center gap-1">
                      {seg.words.map((w, wIdx) => {
                        const isCurrentWord = activeWordId === w.id;

                        return (
                          <div key={w.id} className="flex items-center">
                            {/* Word Pill */}
                            <span
                              onClick={(e) => handleStartEditingWord(seg.id, w, e)}
                              className={`rounded-lg px-2 py-1 text-xs font-medium transition-all ${
                                isCurrentWord
                                  ? "bg-cyan-400 text-slate-950 font-bold shadow-glow scale-105"
                                  : "bg-[#182335] text-slate-200 hover:bg-slate-700 hover:text-white"
                              } ${w.enabled === false ? "line-through text-slate-500" : ""}`}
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
                                className="h-4 w-1.5 mx-0.5 rounded bg-transparent hover:bg-cyan-400 transition-colors"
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
                        seg.enabled ? "bg-cyan-400" : "bg-slate-800"
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-slate-950 shadow ring-0 transition duration-200 ease-in-out ${
                          seg.enabled ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>

                  {/* Timing line */}
                  <div className="mt-2 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-mono">
                      {seg.startTime.toFixed(1)}s - {seg.endTime.toFixed(1)}s
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setCurrentTime(seg.startTime);
                      }}
                      className="text-slate-400 hover:text-cyan-400 transition-colors"
                    >
                      <Volume2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                {/* Merge Button Between Adjacent Segments */}
                {segIdx < segments.length - 1 && (
                  <div className="flex items-center justify-center">
                    <button
                      onClick={() => {
                        mergeAdjacentSegments(segIdx);
                        saveToServer();
                      }}
                      className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] text-slate-500 hover:text-cyan-400 hover:bg-slate-800/80 transition-all"
                    >
                      <ArrowDown className="h-2.5 w-2.5" />
                      <span>merge</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Inline Word Edit Modal / Drawer */}
      {editingWord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#101622] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-white mb-3">Edit Word & Timestamp</h3>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                  Word Text
                </label>
                <input
                  type="text"
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  className="w-full rounded-xl border border-slate-800 bg-[#0B0F17] py-2 px-3 text-sm text-white focus:border-cyan-500 focus:outline-none"
                  autoFocus
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                    Start (sec)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={editStart}
                    onChange={(e) => setEditStart(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-800 bg-[#0B0F17] py-2 px-3 text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                    End (sec)
                  </label>
                  <input
                    type="number"
                    step="0.05"
                    value={editEnd}
                    onChange={(e) => setEditEnd(parseFloat(e.target.value) || 0)}
                    className="w-full rounded-xl border border-slate-800 bg-[#0B0F17] py-2 px-3 text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => {
                    toggleWordEnabled(editingWord.segmentId, editingWord.word.id);
                    setEditingWord(null);
                    saveToServer();
                  }}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  {editingWord.word.enabled === false ? "Enable word" : "Disable word"}
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingWord(null)}
                    className="rounded-lg border border-slate-800 px-3 py-1.5 text-xs text-slate-400 hover:bg-slate-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveWordEdit}
                    className="rounded-lg bg-cyan-400 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-300"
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
