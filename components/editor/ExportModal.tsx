"use client";

import { useState, useEffect, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Download, Sparkles, CheckCircle2, AlertCircle, X, Film, RefreshCw } from "lucide-react";

interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function ExportModal({ isOpen, onClose }: ExportModalProps) {
  const {
    projectId, projectTitle, flushSave,
  } = useEditorStore(
    useShallow((s) => ({
      projectId: s.projectId,
      projectTitle: s.projectTitle,
      flushSave: s.flushSave,
    }))
  );

  const [resolution, setResolution] = useState("1080p");
  const [fps, setFps] = useState(30);

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState("Initializing export engine...");
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Stop polling when the editor unmounts
  useEffect(() => {
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, []);

  if (!isOpen) return null;

  const handleStartExport = async () => {
    setIsExporting(true);
    setProgress(5);
    setStatusMessage("Saving latest subtitle changes...");
    setError(null);
    setDownloadUrl(null);

    try {
      // Export renders what is stored on the server, so the save must succeed first
      try {
        await flushSave();
      } catch (err: any) {
        throw new Error(`Could not save your latest changes: ${err.message}`);
      }
      setStatusMessage("Starting render...");

      const res = await fetch(`/api/projects/${projectId}/export`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ resolution, fps }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to start export");
      }

      const { jobId } = await res.json();

      // Poll render job progress
      if (pollRef.current) clearInterval(pollRef.current);
      const pollInterval = setInterval(async () => {
        try {
          const jobRes = await fetch(`/api/jobs/${jobId}`);
          if (jobRes.ok) {
            const { job } = await jobRes.json();
            setProgress(job.progress || 10);

            if (job.progress > 15 && job.progress < 90) {
              setStatusMessage(`Rendering H.264 video with baked captions (${job.progress}%)...`);
            }

            if (job.status === "COMPLETED") {
              clearInterval(pollInterval);
              setIsExporting(false);
              setProgress(100);
              setStatusMessage("Export finished!");
              setDownloadUrl(job.outputPath);
            } else if (job.status === "FAILED" || job.status === "CANCELLED") {
              clearInterval(pollInterval);
              setIsExporting(false);
              setError(job.error || "Rendering failed");
            }
          }
        } catch (err) {
          console.error("Polling error:", err);
        }
      }, 1000);
      pollRef.current = pollInterval;
    } catch (err: any) {
      setError(err.message);
      setIsExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
      <div className="w-full max-w-md rounded-2xl border border-stone-800 bg-ink-800 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Film className="h-5 w-5 text-gold-400" />
            <h2 className="text-lg font-bold text-paper">Export Video</h2>
          </div>
          <button
            onClick={onClose}
            disabled={isExporting}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-stone-400 hover:text-paper hover:bg-stone-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!isExporting && !downloadUrl && (
          <div className="space-y-4">
            <div>
              <label className="block text-xs uppercase font-medium tracking-wider text-stone-400 mb-2">
                Resolution
              </label>
              <div className="grid grid-cols-2 gap-2">
                {["1080p", "720p"].map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`rounded-xl border py-2.5 text-xs font-semibold transition-all ${
                      resolution === res
                        ? "border-gold-400 bg-gold-500/10 text-gold-400 shadow-glow"
                        : "border-stone-800 bg-ink-900 text-stone-400 hover:text-paper"
                    }`}
                  >
                    {res} {res === "1080p" ? "(Full HD)" : "(Fast)"}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs uppercase font-medium tracking-wider text-stone-400 mb-2">
                Frame Rate
              </label>
              <div className="grid grid-cols-2 gap-2">
                {[30, 60].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setFps(f)}
                    className={`rounded-xl border py-2.5 text-xs font-semibold transition-all ${
                      fps === f
                        ? "border-gold-400 bg-gold-500/10 text-gold-400 shadow-glow"
                        : "border-stone-800 bg-ink-900 text-stone-400 hover:text-paper"
                    }`}
                  >
                    {f} FPS
                  </button>
                ))}
              </div>
            </div>

            <button
              onClick={handleStartExport}
              className="w-full mt-4 flex items-center justify-center gap-2 rounded-xl bg-gold-400 py-3 text-sm font-semibold text-ink-950 hover:bg-gold-300 transition-all shadow-glow"
            >
              <Sparkles className="h-4 w-4" />
              Render &amp; Export MP4
            </button>
          </div>
        )}

        {isExporting && (
          <div className="py-6 space-y-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gold-500/10 text-gold-400 border border-gold-500/20 shadow-glow animate-pulse">
              <RefreshCw className="h-6 w-6 animate-spin" />
            </div>

            <div>
              <h3 className="text-sm font-bold text-paper">{statusMessage}</h3>
              <p className="text-xs text-stone-400 mt-0.5">Please do not close this window</p>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-mono text-gold-400">
                <span>Progress</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800">
                <div
                  className="h-full bg-gold-400 transition-all duration-300 shadow-glow"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {downloadUrl && (
          <div className="py-6 space-y-4 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shadow-glow">
              <CheckCircle2 className="h-7 w-7" />
            </div>

            <div>
              <h3 className="text-base font-bold text-paper">Export Complete!</h3>
              <p className="text-xs text-stone-400 mt-1">
                Your video with animated captions is ready to download.
              </p>
            </div>

            <a
              href={downloadUrl}
              download={`${projectTitle.replace(/[^a-zA-Z0-9_-]/g, "_")}_captioned.mp4`}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-gold-400 py-3 text-sm font-semibold text-ink-950 hover:bg-gold-300 transition-all shadow-glow"
            >
              <Download className="h-4 w-4" />
              Download MP4 Video
            </a>

            <button
              onClick={() => {
                setDownloadUrl(null);
                onClose();
              }}
              className="text-xs text-stone-500 hover:text-paper"
            >
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
