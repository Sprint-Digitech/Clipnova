"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, ImagePlus, Sparkles, X } from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

const DURATIONS = [4, 6, 8, 10, 15];
const MAX_PHOTO_EDGE = 1920; // px; larger photos are scaled down before upload

/** Read any photo the browser can open and re-encode it as a JPEG data URL, scaled down if large. */
async function photoToJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("This photo could not be opened. Try a JPEG or PNG."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This photo could not be processed.");
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Text-to-video with Gemini Omni: describe the shot, wait, then open it in the editor. */
export default function GenerateVideoModal({ open, onClose }: Props) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9">("9:16");
  const [duration, setDuration] = useState(8);
  const [hd, setHd] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const jobRef = useRef<{ jobId: string; projectId: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    fetch("/api/generate-video")
      .then((r) => r.json())
      .then((d) => setEnabled(Boolean(d.enabled)))
      .catch(() => setEnabled(false));
  }, [open]);

  useEffect(() => () => stopPolling(), []);

  function stopPolling() {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
  }

  async function fail(message: string) {
    stopPolling();
    const current = jobRef.current;
    jobRef.current = null;
    if (current) await fetch(`/api/projects/${current.projectId}`, { method: "DELETE" }).catch(() => {});
    setError(message);
    setBusy(false);
  }

  async function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // let the same file be picked again later
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please choose a photo (JPEG, PNG or WebP).");
      return;
    }
    setError(null);
    try {
      setPhoto(await photoToJpeg(file));
    } catch (err: any) {
      setError(err.message || "This photo could not be opened.");
    }
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    setProgress(1);
    try {
      const res = await fetch("/api/generate-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          negativePrompt,
          aspectRatio,
          durationSeconds: duration,
          resolution: hd ? "1080p" : "720p",
          image: photo || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start generation.");
      jobRef.current = { jobId: data.job.id, projectId: data.project.id };

      pollRef.current = setInterval(async () => {
        const current = jobRef.current;
        if (!current) return;
        try {
          const r = await fetch(`/api/jobs/${current.jobId}`);
          if (!r.ok) return; // transient; try again next tick
          const { job } = await r.json();
          setProgress(job.progress || 1);
          if (job.status === "COMPLETED") {
            stopPolling();
            router.push(`/editor/${current.projectId}`);
          } else if (job.status === "FAILED" || job.status === "CANCELLED") {
            await fail(job.error || "Video generation stopped.");
          }
        } catch {
          /* network blip: keep polling */
        }
      }, 4000);
    } catch (err: any) {
      await fail(err.message || "Something went wrong.");
    }
  }

  async function cancel() {
    const current = jobRef.current;
    if (current) await fetch(`/api/jobs/${current.jobId}`, { method: "DELETE" }).catch(() => {});
    await fail("Cancelled.");
    setError(null);
    onClose();
  }

  if (!open) return null;

  const pill = (active: boolean) =>
    `rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
      active ? "border-coral-500 bg-coral-500/15 text-coral-500" : "border-ink-600 text-paper/75 hover:border-coral-500/40"
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-md">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-ink-600 bg-ink-800 p-6 shadow-2xl">
        <h2 className="mb-1 flex items-center gap-2 text-xl font-bold text-paper">
          <Sparkles className="h-5 w-5 text-coral-500" /> Generate video with AI
        </h2>
        <p className="mb-5 text-xs text-paper/75">
          Describe the shot, and add a photo if you want it brought to life. Gemini Omni creates a short clip with
          sound, then it opens in the editor.
        </p>

        {enabled === false && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700">
            AI video generation is not set up on this server yet. Ask the admin to add a Gemini API key.
          </div>
        )}
        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={generate} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-paper/75">Prompt</label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              disabled={busy}
              rows={4}
              maxLength={4000}
              placeholder="e.g. Slow cinematic drone shot over a misty tea plantation at sunrise, birds chirping, soft piano music"
              className="w-full resize-none rounded-xl border border-ink-600 bg-ink-900 px-3.5 py-2.5 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-paper/75">
              Photo (optional)
            </label>
            <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />
            {photo ? (
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo} alt="Selected photo" className="h-20 w-20 rounded-lg border border-ink-600 object-cover" />
                <div className="flex flex-col gap-1.5 text-xs text-paper/75">
                  <span>The video will be based on this photo. Say in the prompt how it should move.</span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => photoInputRef.current?.click()}
                      className="rounded-lg border border-ink-600 px-2.5 py-1 font-semibold hover:border-coral-500/40"
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setPhoto(null)}
                      className="flex items-center gap-1 rounded-lg border border-ink-600 px-2.5 py-1 font-semibold hover:border-red-500/40"
                    >
                      <X className="h-3 w-3" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => photoInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-ink-600 bg-ink-900 px-3.5 py-3 text-sm text-paper/75 transition-colors hover:border-coral-500/60 hover:text-coral-500"
              >
                <ImagePlus className="h-4 w-4" /> Upload a photo to animate
              </button>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-paper/75">
              Avoid (optional)
            </label>
            <input
              value={negativePrompt}
              onChange={(e) => setNegativePrompt(e.target.value)}
              disabled={busy}
              placeholder="e.g. text, watermarks, cartoon style"
              className="w-full rounded-xl border border-ink-600 bg-ink-900 px-3.5 py-2 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-paper/75">Format</div>
              <div className="flex gap-2">
                <button type="button" disabled={busy} className={pill(aspectRatio === "9:16")} onClick={() => setAspectRatio("9:16")}>
                  9:16 Reel
                </button>
                <button type="button" disabled={busy} className={pill(aspectRatio === "16:9")} onClick={() => setAspectRatio("16:9")}>
                  16:9 Wide
                </button>
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-paper/75">Length</div>
              <div className="flex flex-wrap gap-2">
                {DURATIONS.map((d) => (
                  <button key={d} type="button" disabled={busy} className={pill(duration === d)} onClick={() => setDuration(d)}>
                    {d}s
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-medium uppercase tracking-wider text-paper/75">Resolution</div>
              <div className="flex gap-2">
                <button type="button" disabled={busy} className={pill(!hd)} onClick={() => setHd(false)}>
                  720p
                </button>
                <button type="button" disabled={busy} className={pill(hd)} onClick={() => setHd(true)}>
                  1080p
                </button>
              </div>
            </div>
          </div>

          {busy && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-paper/75">
                <span>{progress >= 95 ? "Preparing the editor..." : "Generating… this usually takes 1–4 minutes"}</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-ink-600">
                <div className="h-full bg-coral-400 transition-all duration-500" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={busy ? cancel : onClose}
              className="rounded-xl border border-ink-600 px-4 py-2.5 text-sm font-medium text-paper transition-colors hover:bg-ink-600"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || enabled === false || prompt.trim().length < 5}
              className="flex items-center gap-2 rounded-xl bg-coral-400 px-5 py-2.5 text-sm font-semibold text-cream shadow-glow transition-all hover:bg-coral-300 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {busy ? "Generating..." : "Generate"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
