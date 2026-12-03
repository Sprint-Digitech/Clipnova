"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
import { TimedLine, formatClock, timedText, srtText } from "@/lib/timedScript";
import { X, Copy, Check, Download, FileText, AlertCircle, RefreshCw, Clock, AlignLeft, RotateCcw } from "lucide-react";

/**
 * Everything said in the video as one script, in Hindi, Hinglish or English,
 * with the exact time of every line. Generated on the server from the audio;
 * the user can edit any line (the times stay fixed) and edits are saved per
 * language. The caption segments in the editor are not touched.
 */

type Lang = "hindi" | "hinglish" | "english";

const LANGS: { id: Lang; label: string }[] = [
  { id: "hindi", label: "Hindi" },
  { id: "hinglish", label: "Hinglish" },
  { id: "english", label: "English" },
];

type View = "timed" | "plain";

interface ScriptState {
  status: "idle" | "running" | "done" | "failed";
  text?: string;
  segments?: TimedLine[];
  edited?: boolean;
  progress?: number;
  message?: string;
  error?: string;
}

/** Textarea that grows with its content, so it reads like normal text */
function AutoTextarea({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      value={value}
      rows={1}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      className={`w-full resize-none overflow-hidden bg-transparent outline-none ${className || ""}`}
    />
  );
}

type SaveStatus = "idle" | "saving" | "saved" | "error";

interface PendingSave {
  projectId: string;
  lang: Lang;
  segments: TimedLine[];
  text: string;
}

async function putScript(projectId: string, body: object) {
  const res = await fetch(`/api/projects/${projectId}/script`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Could not save");
  return data;
}

interface FullScriptModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function FullScriptModal({ isOpen, onClose }: FullScriptModalProps) {
  const projectId = useEditorStore((s) => s.projectId);
  const projectTitle = useEditorStore((s) => s.projectTitle);

  const [lang, setLang] = useState<Lang>("hindi");
  const [view, setView] = useState<View>("timed");
  const [state, setState] = useState<ScriptState>({ status: "idle" });
  const [copied, setCopied] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestRef = useRef(0);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<PendingSave | null>(null);

  // Sends the queued edit right away (used on a timer, and on language switch / close)
  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    setSaveStatus("saving");
    try {
      await putScript(pending.projectId, { lang: pending.lang, segments: pending.segments, text: pending.text });
      if (!pendingRef.current) setSaveStatus("saved");
    } catch {
      setSaveStatus("error");
    }
  }, []);

  const queueSave = (segments: TimedLine[], text: string) => {
    if (!projectId) return;
    pendingRef.current = { projectId, lang, segments, text };
    setSaveStatus("saving");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushSave, 800);
  };

  const editLine = (index: number, value: string) => {
    const segments = (state.segments || []).map((l, i) => (i === index ? { ...l, text: value } : l));
    const nextText = state.text || "";
    setState({ ...state, segments, edited: true });
    queueSave(segments, nextText);
  };

  const editText = (value: string) => {
    const segments = state.segments || [];
    setState({ ...state, text: value, edited: true });
    queueSave(segments, value);
  };

  const handleReset = async () => {
    if (!projectId) return;
    if (!window.confirm("Throw away your edits for this language and go back to what was heard in the video?")) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    pendingRef.current = null;
    setSaveStatus("saving");
    try {
      const data = await putScript(projectId, { lang, reset: true });
      setState(data);
      setSaveStatus("idle");
    } catch {
      setSaveStatus("error");
    }
  };

  const stopPolling = () => {
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
  };

  const load = useCallback(
    async (target: Lang, start: boolean) => {
      stopPolling();
      const requestId = ++requestRef.current;
      try {
        const res = start
          ? await fetch(`/api/projects/${projectId}/script`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ lang: target }),
            })
          : await fetch(`/api/projects/${projectId}/script?lang=${target}`);
        const data = await res.json();
        // A newer request (e.g. another language tab) has started: ignore this answer
        if (requestId !== requestRef.current) return;
        if (!res.ok) throw new Error(data.error || "Could not load the script");

        if (data.status === "idle" && !start) {
          // Nothing generated yet for this language: start it
          return load(target, true);
        }
        setState(data);
        if (data.status === "running") {
          pollRef.current = setTimeout(() => load(target, false), 2000);
        }
      } catch (err: any) {
        if (requestId !== requestRef.current) return;
        setState({ status: "failed", error: err.message });
      }
    },
    [projectId]
  );

  useEffect(() => {
    if (!isOpen || !projectId) return;
    setState({ status: "running", progress: 0, message: "Loading" });
    setCopied(false);
    setSaveStatus("idle");
    load(lang, false);
    return () => {
      stopPolling();
      requestRef.current++;
      flushSave();
    };
  }, [isOpen, projectId, lang, load, flushSave]);

  if (!isOpen) return null;

  const text = state.status === "done" ? state.text || "" : "";
  const lines = state.status === "done" ? state.segments || [] : [];
  const showTimed = view === "timed" && lines.length > 0;
  const countSource = showTimed ? lines.map((l) => l.text).join(" ") : text;
  const wordCount = countSource.split(/\s+/).filter(Boolean).length;
  const shownText = showTimed ? timedText(lines) : text;

  const handleCopy = async () => {
    if (!shownText) return;
    await navigator.clipboard.writeText(shownText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const downloadFile = (content: string, fileName: string) => {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const baseName = `${(projectTitle || "script").replace(/[^\w\- ]+/g, "").trim() || "script"} - ${lang}`;

  const handleDownload = () => {
    if (shownText) downloadFile(shownText, `${baseName}${showTimed ? " (timed)" : ""}.txt`);
  };

  const handleDownloadSrt = () => {
    if (lines.length) downloadFile(srtText(lines), `${baseName}.srt`);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-ink-600 px-5 py-3">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-coral-500" />
            <h3 className="text-sm font-bold text-paper">Full Script</h3>
          </div>
          <button
            onClick={onClose}
            title="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-paper/75 hover:bg-ink-600 hover:text-paper"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Language select + actions */}
        <div className="flex items-center justify-between gap-3 border-b border-ink-600 px-5 py-3">
          <div className="flex rounded-xl border border-ink-500 bg-ink-900 p-0.5">
            {LANGS.map((l) => (
              <button
                key={l.id}
                onClick={() => setLang(l.id)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition-all ${
                  lang === l.id ? "bg-coral-400 text-cream" : "text-paper/75 hover:text-paper"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <div className="flex rounded-xl border border-ink-500 bg-ink-900 p-0.5">
              <button
                onClick={() => setView("timed")}
                title="Every line with its start and end time"
                className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-all ${
                  view === "timed" ? "bg-ink-600 text-paper" : "text-paper/60 hover:text-paper"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                Timed
              </button>
              <button
                onClick={() => setView("plain")}
                title="Plain paragraphs"
                className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-all ${
                  view === "plain" ? "bg-ink-600 text-paper" : "text-paper/60 hover:text-paper"
                }`}
              >
                <AlignLeft className="h-3.5 w-3.5" />
                Plain
              </button>
            </div>
            <button
              onClick={handleCopy}
              disabled={!shownText}
              className="flex items-center gap-1.5 rounded-xl border border-ink-500 bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50 disabled:opacity-40"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              onClick={handleDownload}
              disabled={!shownText}
              className="flex items-center gap-1.5 rounded-xl border border-ink-500 bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              .txt
            </button>
            <button
              onClick={handleDownloadSrt}
              disabled={!lines.length}
              title="Subtitle file with exact timings, for AI voice / dubbing tools"
              className="flex items-center gap-1.5 rounded-xl border border-ink-500 bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              .srt
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {state.status === "done" && (
            !text ? (
              <p className="text-sm text-paper/60">No speech was found in this video.</p>
            ) : showTimed ? (
              <div className="flex flex-col gap-1">
                {lines.map((l, i) => (
                  <div
                    key={i}
                    className="flex gap-3 rounded-lg border border-transparent px-2 py-1.5 hover:bg-ink-700 focus-within:border-coral-500/40 focus-within:bg-ink-700"
                  >
                    <div className="w-[9.5rem] shrink-0 pt-0.5 font-mono text-[11px] leading-5 text-coral-500">
                      {formatClock(l.start)} - {formatClock(l.end)}
                      <span className="ml-1.5 text-paper/40">{(l.end - l.start).toFixed(1)}s</span>
                    </div>
                    <AutoTextarea
                      value={l.text}
                      onChange={(v) => editLine(i, v)}
                      className="text-sm leading-relaxed text-paper"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <AutoTextarea
                value={text}
                onChange={editText}
                className="text-sm leading-relaxed text-paper"
              />
            )
          )}

          {(state.status === "running" || state.status === "idle") && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <RefreshCw className="h-5 w-5 animate-spin text-coral-500" />
              <p className="text-xs text-paper/75">
                {state.message || "Writing script"}
                {state.progress ? ` (${state.progress}%)` : ""}
              </p>
              <div className="h-1.5 w-56 overflow-hidden rounded-full bg-ink-600">
                <div
                  className="h-full bg-coral-400 transition-all"
                  style={{ width: `${Math.max(3, state.progress || 0)}%` }}
                />
              </div>
              {lang === "english" && (
                <p className="max-w-sm text-[11px] text-paper/50">
                  English translation uses a larger model, so the first time can take a few minutes.
                </p>
              )}
            </div>
          )}

          {state.status === "failed" && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <AlertCircle className="h-5 w-5 text-red-400" />
              <p className="max-w-md text-xs text-paper/75">{state.error || "Something went wrong."}</p>
              <button
                onClick={() => {
                  setState({ status: "running", progress: 0, message: "Starting" });
                  load(lang, true);
                }}
                className="rounded-xl bg-coral-400 px-4 py-1.5 text-xs font-semibold text-cream hover:bg-coral-300"
              >
                Try again
              </button>
            </div>
          )}
        </div>

        {state.status === "done" && text && (
          <div className="flex items-center justify-between gap-3 border-t border-ink-600 px-5 py-2 text-[11px] text-paper/50">
            <span>
              {wordCount} words{lines.length ? ` · ${lines.length} timed lines` : ""}
              <span className="ml-2 text-paper/40">Click any line to edit it. Times stay the same.</span>
            </span>
            <span className="flex items-center gap-3">
              {saveStatus === "saving" && <span>Saving…</span>}
              {saveStatus === "saved" && <span className="text-emerald-500">Saved</span>}
              {saveStatus === "error" && <span className="text-red-400">Could not save</span>}
              {state.edited && (
                <button
                  onClick={handleReset}
                  className="flex items-center gap-1 font-semibold text-paper/60 hover:text-paper"
                >
                  <RotateCcw className="h-3 w-3" />
                  Restore original
                </button>
              )}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
