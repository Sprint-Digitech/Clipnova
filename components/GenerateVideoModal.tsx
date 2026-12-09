"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Camera,
  ExternalLink,
  ImagePlus,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Called when a clip finishes, so the page can refresh its project list. */
  onGenerated?: () => void;
}

interface Clip {
  jobId: string;
  projectId: string;
  prompt: string;
  aspectRatio: "9:16" | "16:9";
  duration: number;
  imageCount: number;
  status: "running" | "done" | "failed" | "cancelled";
  progress: number;
  videoUrl?: string;
  error?: string;
}

const DURATIONS = [4, 6, 8, 10, 15, 30]; // 30 s is made in parts, joined on the server
const MAX_IMAGES = 6;

/** What an attached image is for: the first frame, the last frame, a reference to copy (logo, product,
 * person), or a screenshot that is shown in the video exactly as it is (an app or website screen). */
type ImageRole = "start" | "ref" | "screen" | "end";
interface AttachedImage {
  src: string;
  role: ImageRole;
}
const ROLE_LABEL: Record<ImageRole, string> = { start: "Start", ref: "Ref", screen: "Screen", end: "End" };
const ROLE_TITLE: Record<ImageRole, string> = {
  start: "First frame: the video starts from this image. Click to change.",
  ref: "Reference: a logo, product or person the video should show exactly like this. Click to change.",
  screen: "Screenshot: shown in the video exactly as it is, sharp and readable (app or website screens). Click to change.",
  end: "Last frame: the video ends on this image. Click to change.",
};
const NEXT_ROLE: Record<ImageRole, ImageRole> = { start: "ref", ref: "screen", screen: "end", end: "start" };

interface NewImage {
  src: string;
  /** Looks like an app or website screenshot: it is then shown as it is rather than animated. */
  screen?: boolean;
}

/** Adds images: screenshots become "screen"; of the others, the first becomes the start frame if
 * there is none yet, the rest references. */
function appendImages(list: AttachedImage[], items: NewImage[]) {
  let hasStart = list.some((img) => img.role === "start");
  const added = items.map(({ src, screen }) => {
    if (screen) return { src, role: "screen" as const };
    const role: ImageRole = hasStart ? "ref" : "start";
    hasStart = true;
    return { src, role };
  });
  return [...list, ...added].slice(0, MAX_IMAGES);
}

/** Moves image i to its next role; only one start and one end, so a previous holder becomes a reference. */
function cycleRole(list: AttachedImage[], i: number) {
  const role = NEXT_ROLE[list[i].role];
  const single = role === "start" || role === "end";
  return list.map((img, j) =>
    j === i ? { ...img, role } : single && img.role === role ? { ...img, role: "ref" as const } : img
  );
}

/**
 * Guesses whether an image is a screenshot of an app or website: by its file name, or by how much
 * of it is flat colour (UI screens are mostly flat panels and text; photos and renders are not).
 */
function looksLikeScreenshot(source: CanvasImageSource, width: number, height: number, name = ""): boolean {
  if (/screen ?shot|screenshot|screen[_-]?capture|snip|capture/i.test(name)) return true;
  const scale = Math.min(1, 480 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(source, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  let flat = 0;
  let total = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 1; x < w; x++) {
      const a = (y * w + x) * 4;
      const b = a - 4;
      total++;
      if (Math.abs(d[a] - d[b]) + Math.abs(d[a + 1] - d[b + 1]) + Math.abs(d[a + 2] - d[b + 2]) <= 3) flat++;
    }
  }
  return total > 0 && flat / total > 0.72;
}
const MAX_PHOTO_EDGE = 1920; // px; larger photos are scaled down before upload

/** Draw an image source onto a canvas and return it as a JPEG data URL, scaled down if large. */
function toJpeg(source: CanvasImageSource, width: number, height: number): string {
  const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This image could not be processed.");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.9);
}

/** Read any photo the browser can open and re-encode it as a JPEG data URL. */
async function photoToJpeg(file: File): Promise<NewImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("An image could not be opened. Try a JPEG or PNG."));
      el.src = url;
    });
    return {
      src: toJpeg(img, img.naturalWidth, img.naturalHeight),
      screen: looksLikeScreenshot(img, img.naturalWidth, img.naturalHeight, file.name),
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function imageHint(images: AttachedImage[]) {
  if (images.length === 0) return `Paste (Ctrl+V), drop or attach up to ${MAX_IMAGES} images.`;
  return "Click the label under an image: Start = first frame, Ref = logo, product or person to copy, Screen = app/website screenshot shown exactly as it is, End = last frame.";
}

/**
 * AI video generator (our own GPU or Gemini Omni), laid out like a session: the prompt box stays on top for the next
 * clip, and every clip made in this session plays below it.
 */
export default function GenerateVideoModal({ open, onClose, onGenerated }: Props) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9">("9:16");
  const [duration, setDuration] = useState(8);
  const [hd, setHd] = useState(false);
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // Which engine makes the clip: our own GPU (free) or the paid Gemini API.
  const [providers, setProviders] = useState<{ gpu: boolean; gemini: boolean }>({ gpu: false, gemini: false });
  const [provider, setProvider] = useState<"gpu" | "gemini">("gpu");
  const [clips, setClips] = useState<Clip[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const pollsRef = useRef(new Map<string, ReturnType<typeof setInterval>>());
  const onGeneratedRef = useRef(onGenerated);
  onGeneratedRef.current = onGenerated;

  const generating = clips.some((c) => c.status === "running");
  const multiImage = provider === "gemini" && images.length >= 2;
  // 30 s is made in parts. References and end frames go into every part, which then has 2+ images
  // and must be 10 s, so it takes three parts; otherwise two 15 s parts.
  const longParts = images.some((img) => img.role !== "start") ? "three 10 s" : "two 15 s";

  useEffect(() => {
    if (!open) return;
    setError(null);
    fetch("/api/generate-video")
      .then((r) => r.json())
      .then((d) => {
        setEnabled(Boolean(d.enabled));
        const p = { gpu: Boolean(d.gpu), gemini: Boolean(d.gemini) };
        setProviders(p);
        setProvider((cur) => (p[cur] ? cur : p.gpu ? "gpu" : "gemini"));
      })
      .catch(() => setEnabled(false));
  }, [open]);

  // Stop every poll when the page goes away (closing the window keeps them running).
  useEffect(() => {
    const polls = pollsRef.current;
    return () => {
      polls.forEach((t) => clearInterval(t));
      polls.clear();
    };
  }, []);

  // 15 s is not allowed with two or more images (the model's limit is 10 s then; 30 s is made in 10 s parts).
  useEffect(() => {
    if (multiImage && duration === 15) setDuration(10);
  }, [multiImage, duration]);

  function updateClip(jobId: string, patch: Partial<Clip>) {
    setClips((list) => list.map((c) => (c.jobId === jobId ? { ...c, ...patch } : c)));
  }

  function stopPoll(jobId: string) {
    const t = pollsRef.current.get(jobId);
    if (t) clearInterval(t);
    pollsRef.current.delete(jobId);
  }

  async function addFiles(files: File[]) {
    const picked = files.filter((f) => f.type.startsWith("image/"));
    if (!picked.length) {
      if (files.length) setError("Only images can be added (JPEG, PNG or WebP).");
      return;
    }
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setError(`You can add up to ${MAX_IMAGES} images.`);
      return;
    }
    setError(picked.length > room ? `Only the first ${room} image(s) were added (${MAX_IMAGES} max).` : null);
    try {
      const converted = await Promise.all(picked.slice(0, room).map(photoToJpeg));
      setImages((list) => appendImages(list, converted));
    } catch (err: any) {
      setError(err.message || "An image could not be opened.");
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData.files || []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return; // plain text: paste normally
    // Keep any text that came along; only swallow the paste when it is just images.
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    addFiles(files);
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    addFiles(Array.from(e.dataTransfer.files || []));
  }

  function pollClip(jobId: string, projectId: string) {
    const timer = setInterval(async () => {
      try {
        const r = await fetch(`/api/jobs/${jobId}`);
        if (!r.ok) return; // transient; try again next tick
        const { job } = await r.json();
        if (job.status === "COMPLETED") {
          stopPoll(jobId);
          const p = await fetch(`/api/projects/${projectId}`).then((res) => res.json()).catch(() => null);
          updateClip(jobId, { status: "done", progress: 100, videoUrl: p?.project?.sourceVideo || undefined });
          onGeneratedRef.current?.();
        } else if (job.status === "FAILED" || job.status === "CANCELLED") {
          stopPoll(jobId);
          await fetch(`/api/projects/${projectId}`, { method: "DELETE" }).catch(() => {});
          updateClip(jobId, {
            status: job.status === "FAILED" ? "failed" : "cancelled",
            error: job.status === "FAILED" ? job.error || "Video generation failed." : "Cancelled.",
          });
        } else {
          updateClip(jobId, { progress: job.progress || 1 });
        }
      } catch {
        /* network blip: keep polling */
      }
    }, 4000);
    pollsRef.current.set(jobId, timer);
  }

  async function generate(e?: React.FormEvent) {
    e?.preventDefault();
    if (generating || starting || prompt.trim().length < 5) return;
    setError(null);
    setStarting(true);
    try {
      const res = await fetch("/api/generate-video", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          prompt,
          negativePrompt,
          aspectRatio,
          durationSeconds: duration,
          resolution: hd ? "1080p" : "720p",
          images: images.length ? images.map((img) => img.src) : undefined,
          imageRoles: images.length ? images.map((img) => img.role) : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start generation.");
      const clip: Clip = {
        jobId: data.job.id,
        projectId: data.project.id,
        prompt: prompt.trim(),
        aspectRatio,
        duration,
        imageCount: images.length,
        status: "running",
        progress: 1,
      };
      setClips((list) => [clip, ...list]);
      pollClip(clip.jobId, clip.projectId);
    } catch (err: any) {
      setError(err.message || "Something went wrong.");
    } finally {
      setStarting(false);
    }
  }

  async function cancelClip(clip: Clip) {
    stopPoll(clip.jobId);
    updateClip(clip.jobId, { status: "cancelled", error: "Cancelled." });
    await fetch(`/api/jobs/${clip.jobId}`, { method: "DELETE" }).catch(() => {});
    await fetch(`/api/projects/${clip.projectId}`, { method: "DELETE" }).catch(() => {});
  }

  function reusePrompt(clip: Clip) {
    setPrompt(clip.prompt);
    setAspectRatio(clip.aspectRatio);
    if (DURATIONS.includes(clip.duration)) setDuration(clip.duration);
    promptRef.current?.focus();
  }

  function addFrame(dataUrl: string) {
    if (images.length >= MAX_IMAGES) {
      setError(`You can add up to ${MAX_IMAGES} images.`);
      return;
    }
    setError(null);
    setImages((list) => appendImages(list, [{ src: dataUrl }]));
    promptRef.current?.focus();
  }

  if (!open) return null;

  const pill = (active: boolean) =>
    `rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors disabled:opacity-40 ${
      active ? "border-coral-500 bg-coral-500/15 text-coral-500" : "border-ink-600 text-paper/75 hover:border-coral-500/40"
    }`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-md">
      <div className="flex w-full max-w-4xl max-h-[94vh] flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-ink-600 px-6 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-paper">
              <Sparkles className="h-5 w-5 text-coral-500" /> Generate video with AI
            </h2>
            <p className="mt-0.5 text-xs text-paper/75">
              Describe a shot, add images if you like, and generate. Your clips stay below so you can make the next one
              right away.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title={generating ? "Close (the clip keeps generating)" : "Close"}
            className="rounded-lg p-1.5 text-paper/60 transition-colors hover:bg-ink-600 hover:text-paper"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {enabled === false && (
            <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700">
              AI video generation is not available right now: the GPU video server is not running and no Gemini API key is set.
            </div>
          )}
          {error && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span className="flex-1">{error}</span>
              <button type="button" onClick={() => setError(null)} className="opacity-70 hover:opacity-100">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Prompt box: images, text and settings in one place */}
          <form onSubmit={generate}>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={`rounded-2xl border bg-ink-900 transition-colors ${
                dragOver ? "border-coral-500 ring-2 ring-coral-500/30" : "border-ink-600 focus-within:border-coral-500"
              }`}
            >
              {images.length > 0 && (
                <div className="flex flex-wrap gap-2 px-3 pt-3">
                  {images.map((img, i) => (
                    <div key={i} className="group relative flex flex-col items-center gap-1">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.src} alt={`Image ${i + 1}`} className="h-16 w-16 rounded-lg border border-ink-600 object-cover" />
                      <span className="absolute left-0.5 top-0.5 rounded bg-black/60 px-1 text-[10px] font-bold text-white">
                        {i + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => setImages((list) => cycleRole(list, i))}
                        title={ROLE_TITLE[img.role]}
                        className={`w-16 rounded-md border px-1 py-0.5 text-[10px] font-semibold transition-colors ${
                          img.role === "ref"
                            ? "border-sky-500/50 bg-sky-500/15 text-sky-500"
                            : img.role === "screen"
                              ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-500"
                              : "border-coral-500/50 bg-coral-500/15 text-coral-500"
                        }`}
                      >
                        {ROLE_LABEL[img.role]}
                      </button>
                      <button
                        type="button"
                        onClick={() => setImages((list) => list.filter((_, j) => j !== i))}
                        title="Remove image"
                        className="absolute -right-1.5 -top-1.5 rounded-full bg-ink-700 p-0.5 text-paper shadow ring-1 ring-ink-600 hover:bg-red-500 hover:text-white"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <textarea
                ref={promptRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onPaste={onPaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) generate();
                }}
                rows={3}
                maxLength={4000}
                placeholder="Describe your shot, e.g. Slow cinematic drone shot over a misty tea plantation at sunrise, birds chirping. Paste or drop images here too."
                className="w-full resize-none bg-transparent px-3.5 py-3 text-sm text-paper placeholder-paper/40 focus:outline-none"
              />
              <div className="flex items-center gap-2 px-3 pb-2.5 text-[11px] text-paper/60">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = ""; // let the same files be picked again later
                    addFiles(files);
                  }}
                />
                <button
                  type="button"
                  disabled={images.length >= MAX_IMAGES}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-600 px-2.5 py-1 text-xs font-semibold text-paper/75 transition-colors hover:border-coral-500/50 hover:text-coral-500 disabled:opacity-40"
                >
                  <ImagePlus className="h-3.5 w-3.5" /> Images {images.length > 0 && `${images.length}/${MAX_IMAGES}`}
                </button>
                <span className="truncate" title={imageHint(images)}>
                  {imageHint(images)}
                </span>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
              {providers.gpu && providers.gemini && (
                <div>
                  <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-paper/60">Engine</div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      className={pill(provider === "gpu")}
                      onClick={() => setProvider("gpu")}
                      title="LTX-2.5 on our own GPU: free, with sound. Takes a few minutes."
                    >
                      Free (GPU)
                    </button>
                    <button
                      type="button"
                      className={pill(provider === "gemini")}
                      onClick={() => setProvider("gemini")}
                      title="Gemini Omni API: paid per clip"
                    >
                      Gemini (paid)
                    </button>
                  </div>
                </div>
              )}
              <div>
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-paper/60">Format</div>
                <div className="flex gap-1.5">
                  <button type="button" className={pill(aspectRatio === "9:16")} onClick={() => setAspectRatio("9:16")}>
                    9:16 Reel
                  </button>
                  <button type="button" className={pill(aspectRatio === "16:9")} onClick={() => setAspectRatio("16:9")}>
                    16:9 Wide
                  </button>
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-paper/60">Length</div>
                <div className="flex gap-1.5">
                  {DURATIONS.map((d) => (
                    <button
                      key={d}
                      type="button"
                      disabled={multiImage && d === 15}
                      title={
                        multiImage && d === 15
                          ? "Not available with two or more images (10 s max per part); pick 10s or 30s"
                          : d > 15 && provider === "gemini"
                            ? `Made from ${longParts} parts joined together: takes longer and costs ${
                                longParts.startsWith("three") ? "three" : "two"
                              } times as much`
                            : undefined
                      }
                      className={pill(duration === d)}
                      onClick={() => setDuration(d)}
                    >
                      {d}s
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-paper/60">Resolution</div>
                <div className="flex gap-1.5">
                  <button type="button" className={pill(!hd)} onClick={() => setHd(false)}>
                    720p
                  </button>
                  <button type="button" className={pill(hd)} onClick={() => setHd(true)}>
                    1080p
                  </button>
                </div>
              </div>
              <div className="min-w-[10rem] flex-1">
                <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-paper/60">Avoid (optional)</div>
                <input
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  placeholder="e.g. text, watermarks"
                  className="w-full rounded-lg border border-ink-600 bg-ink-900 px-2.5 py-1 text-xs text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={generating || starting || enabled === false || prompt.trim().length < 5}
                title={generating ? "Wait for the current clip to finish" : "Generate (Ctrl+Enter)"}
                className="ml-auto flex items-center gap-2 rounded-xl bg-coral-400 px-5 py-2.5 text-sm font-semibold text-cream shadow-glow transition-all hover:bg-coral-300 disabled:opacity-50"
              >
                {generating || starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {starting ? "Starting..." : generating ? "Generating..." : clips.length ? "Generate next" : "Generate"}
              </button>
            </div>
          </form>

          {/* Clips made in this session, newest first */}
          {clips.length > 0 && (
            <div className="mt-6">
              <div className="mb-3 text-xs font-medium uppercase tracking-wider text-paper/60">
                Your clips ({clips.length})
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {clips.map((clip) => (
                  <ClipCard
                    key={clip.jobId}
                    clip={clip}
                    onCancel={() => cancelClip(clip)}
                    onDismiss={() => setClips((list) => list.filter((c) => c.jobId !== clip.jobId))}
                    onReuse={() => reusePrompt(clip)}
                    onOpen={() => router.push(`/editor/${clip.projectId}`)}
                    onUseFrame={addFrame}
                    onFrameError={setError}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ClipCard({
  clip,
  onCancel,
  onDismiss,
  onReuse,
  onOpen,
  onUseFrame,
  onFrameError,
}: {
  clip: Clip;
  onCancel: () => void;
  onDismiss: () => void;
  onReuse: () => void;
  onOpen: () => void;
  onUseFrame: (dataUrl: string) => void;
  onFrameError: (message: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const tall = clip.aspectRatio === "9:16";

  function captureFrame() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    try {
      onUseFrame(toJpeg(v, v.videoWidth, v.videoHeight));
    } catch {
      onFrameError("This frame could not be captured.");
    }
  }

  const btn =
    "flex items-center gap-1 rounded-lg border border-ink-600 px-2 py-1 text-[11px] font-semibold text-paper/75 transition-colors hover:border-coral-500/50 hover:text-coral-500";

  return (
    <div className="overflow-hidden rounded-xl border border-ink-600 bg-ink-900">
      <div className={`flex items-center justify-center bg-black ${tall ? "h-80" : "aspect-video"}`}>
        {clip.status === "done" && clip.videoUrl ? (
          <video
            ref={videoRef}
            src={clip.videoUrl}
            controls
            loop
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
          />
        ) : clip.status === "running" ? (
          <div className="w-3/4 space-y-2 text-center text-xs text-white/80">
            <Loader2 className="mx-auto h-6 w-6 animate-spin text-coral-400" />
            <div>{clip.progress >= 95 ? "Finishing up..." : "Generating… usually 1–4 minutes"}</div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div className="h-full bg-coral-400 transition-all duration-500" style={{ width: `${clip.progress}%` }} />
            </div>
            <div className="text-white/60">{clip.progress}%</div>
          </div>
        ) : clip.status === "done" ? (
          <div className="px-4 text-center text-xs text-white/70">Ready. Open it in the editor to watch.</div>
        ) : (
          <div className="flex items-start gap-2 px-4 text-xs text-red-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{clip.error}</span>
          </div>
        )}
      </div>
      <div className="space-y-2 p-3">
        <p className="line-clamp-2 text-xs text-paper/85" title={clip.prompt}>
          {clip.prompt}
        </p>
        <div className="text-[10px] text-paper/50">
          {clip.aspectRatio} · {clip.duration}s{clip.imageCount ? ` · ${clip.imageCount} image(s)` : ""}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {clip.status === "running" && (
            <button type="button" onClick={onCancel} className={btn}>
              <X className="h-3 w-3" /> Cancel
            </button>
          )}
          {clip.status === "done" && (
            <>
              <button type="button" onClick={onOpen} className={btn}>
                <ExternalLink className="h-3 w-3" /> Open in editor
              </button>
              {clip.videoUrl && (
                <button type="button" onClick={captureFrame} className={btn} title="Add the paused frame as an image for the next clip">
                  <Camera className="h-3 w-3" /> Use this frame
                </button>
              )}
            </>
          )}
          {clip.status !== "running" && (
            <button type="button" onClick={onReuse} className={btn}>
              <RotateCcw className="h-3 w-3" /> Reuse prompt
            </button>
          )}
          {(clip.status === "failed" || clip.status === "cancelled") && (
            <button type="button" onClick={onDismiss} className={btn}>
              <Trash2 className="h-3 w-3" /> Dismiss
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
