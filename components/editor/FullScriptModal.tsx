"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
import { X, Copy, Check, Download, FileText, AlertCircle, RefreshCw } from "lucide-react";

/**
 * Read-only view of everything said in the video as one script, in Hindi,
 * Hinglish or English. Generated on the server from the audio; the caption
 * segments in the editor are not touched.
 */

type Lang = "hindi" | "hinglish" | "english";

const LANGS: { id: Lang; label: string }[] = [
  { id: "hindi", label: "Hindi" },
  { id: "hinglish", label: "Hinglish" },
  { id: "english", label: "English" },
];

interface ScriptState {
  status: "idle" | "running" | "done" | "failed";
  text?: string;
  progress?: number;
  message?: string;
  error?: string;
}

interface FullScriptModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function FullScriptModal({ isOpen, onClose }: FullScriptModalProps) {
  const projectId = useEditorStore((s) => s.projectId);
  const projectTitle = useEditorStore((s) => s.projectTitle);

  const [lang, setLang] = useState<Lang>("hindi");
  const [state, setState] = useState<ScriptState>({ status: "idle" });
  const [copied, setCopied] = useState(false);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopPolling = () => {
    if (pollRef.current) clearTimeout(pollRef.current);
    pollRef.current = null;
  };

  const load = useCallback(
    async (target: Lang, start: boolean) => {
      stopPolling();
      try {
        const res = start
          ? await fetch(`/api/projects/${projectId}/script`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ lang: target }),
            })
          : await fetch(`/api/projects/${projectId}/script?lang=${target}`);
        const data = await res.json();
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
        setState({ status: "failed", error: err.message });
      }
    },
    [projectId]
  );

  useEffect(() => {
    if (!isOpen || !projectId) return;
    setState({ status: "running", progress: 0, message: "Loading" });
    setCopied(false);
    load(lang, false);
    return stopPolling;
  }, [isOpen, projectId, lang, load]);

  if (!isOpen) return null;

  const text = state.status === "done" ? state.text || "" : "";
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;

  const handleCopy = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    if (!text) return;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeTitle = (projectTitle || "script").replace(/[^\w\- ]+/g, "").trim() || "script";
    a.href = url;
    a.download = `${safeTitle} - ${lang}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-sm">
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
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
            <button
              onClick={handleCopy}
              disabled={!text}
              className="flex items-center gap-1.5 rounded-xl border border-ink-500 bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50 disabled:opacity-40"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              onClick={handleDownload}
              disabled={!text}
              className="flex items-center gap-1.5 rounded-xl border border-ink-500 bg-ink-900 px-3 py-1.5 text-xs font-semibold text-paper hover:border-coral-500/50 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              .txt
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {state.status === "done" && (
            text ? (
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-paper select-text">{text}</div>
            ) : (
              <p className="text-sm text-paper/60">No speech was found in this video.</p>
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
          <div className="border-t border-ink-600 px-5 py-2 text-[11px] text-paper/50">{wordCount} words</div>
        )}
      </div>
    </div>
  );
}
