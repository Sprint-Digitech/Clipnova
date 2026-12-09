"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Ban,
  ChevronDown,
  Clapperboard,
  Film,
  FolderOpen,
  Frame,
  Home,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  PersonStanding,
  Puzzle,
  RectangleHorizontal,
  RectangleVertical,
  Search,
  Trash2,
  Upload,
  UserRound,
  Video,
  Wand2,
  X,
} from "lucide-react";

interface Props {
  open: boolean;
  onClose: () => void;
}

interface MediaProject {
  id: string;
  title: string;
  aspectRatio: string;
  thumbnailUrl: string | null;
  sourceVideo: string | null;
  updatedAt: string;
}

type View = "all" | "images" | "videos" | "characters" | "scenes" | "uploads" | "library" | "tools" | "trash";

const DURATIONS = [4, 6, 8, 10, 15];
const MAX_REFERENCES = 6; // the video model accepts up to 6 reference photos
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
  // Like Google Flow: "Frames" = the photo the video starts on, "Ingredients" = reference photos
  const [startFrame, setStartFrame] = useState<string | null>(null);
  const [references, setReferences] = useState<string[]>([]);
  const [photoMode, setPhotoMode] = useState<"ingredients" | "frames">("ingredients");
  const [enhance, setEnhance] = useState(true);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const pickTargetRef = useRef<"ingredients" | "frames">("ingredients");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const jobRef = useRef<{ jobId: string; projectId: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Studio layout state (display only)
  const [view, setView] = useState<View>("all");
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [noticeHidden, setNoticeHidden] = useState(false);
  const [media, setMedia] = useState<MediaProject[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    fetch("/api/generate-video")
      .then((r) => r.json())
      .then((d) => setEnabled(Boolean(d.enabled)))
      .catch(() => setEnabled(false));
  }, [open]);

  // Load the user's projects for the media grid
  useEffect(() => {
    if (!open) return;
    setMediaLoading(true);
    fetch("/api/projects")
      .then((r) => (r.ok ? r.json() : { projects: [] }))
      .then((d) => setMedia(d.projects || []))
      .catch(() => setMedia([]))
      .finally(() => setMediaLoading(false));
  }, [open]);

  // Close the settings popover on outside click; Escape closes popover, then the studio
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) setSettingsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (settingsOpen) setSettingsOpen(false);
      else if (!busy) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, settingsOpen, busy, onClose]);

  // Grow the prompt box with its text, like the expanded composer
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, Math.round(window.innerHeight * 0.45))}px`;
  }, [prompt, open]);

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

  /** Open the photo picker for a start frame or for reference photos. */
  function openPicker(target: "ingredients" | "frames" = photoMode) {
    if (target === "ingredients" && references.length >= MAX_REFERENCES) {
      setError(`Up to ${MAX_REFERENCES} reference photos. Remove one to add another.`);
      return;
    }
    pickTargetRef.current = target;
    if (photoInputRef.current) photoInputRef.current.multiple = target === "ingredients";
    photoInputRef.current?.click();
  }

  async function pickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = ""; // let the same file be picked again later
    if (!files.length) return;
    if (files.some((f) => !f.type.startsWith("image/"))) {
      setError("Please choose a photo (JPEG, PNG or WebP).");
      return;
    }
    setError(null);
    try {
      if (pickTargetRef.current === "frames") {
        setStartFrame(await photoToJpeg(files[0]));
      } else {
        const room = MAX_REFERENCES - references.length;
        const added = await Promise.all(files.slice(0, room).map(photoToJpeg));
        setReferences((prev) => [...prev, ...added].slice(0, MAX_REFERENCES));
        if (files.length > room) setError(`Only ${MAX_REFERENCES} reference photos can be used; extra ones were skipped.`);
      }
    } catch (err: any) {
      setError(err.message || "This photo could not be opened.");
    }
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSettingsOpen(false);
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
          startFrame: startFrame || undefined,
          references: references.length ? references : undefined,
          enhance,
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

  const hasPhotos = Boolean(startFrame) || references.length > 0;
  const expanded = hasPhotos || prompt.length > 80 || prompt.includes("\n");
  const canGenerate = !busy && enabled !== false && prompt.trim().length >= 5;
  const durationIndex = Math.max(0, DURATIONS.indexOf(duration));
  const generatingProject = jobRef.current?.projectId;

  const q = search.trim().toLowerCase();
  const visibleMedia = media.filter(
    (p) => p.id !== generatingProject && (!q || p.title.toLowerCase().includes(q))
  );
  const mediaForView =
    view === "all" ? visibleMedia : view === "videos" ? visibleMedia.filter((p) => p.sourceVideo || p.thumbnailUrl) : [];

  const navTop: { id: View; label: string; icon: any }[] = [
    { id: "all", label: "All media", icon: LayoutGrid },
    { id: "images", label: "Images", icon: ImageIcon },
    { id: "videos", label: "Videos", icon: Video },
    { id: "characters", label: "Characters", icon: PersonStanding },
    { id: "scenes", label: "Scenes", icon: Clapperboard },
    { id: "uploads", label: "Uploads", icon: Upload },
  ];

  const navButton = (id: View, label: string, Icon: any, extra?: React.ReactNode) => (
    <button
      key={id}
      type="button"
      onClick={() => setView(id)}
      title={collapsed ? label : undefined}
      className={`group flex w-full items-center gap-4 rounded-2xl px-4 py-3 text-[15px] font-medium transition-colors ${
        view === id ? "bg-coral-400/15 text-coral-500" : "text-paper hover:bg-ink-600/60"
      } ${collapsed ? "justify-center px-0" : ""}`}
    >
      <Icon className="h-[22px] w-[22px] shrink-0" strokeWidth={1.8} />
      {!collapsed && <span className="flex-1 text-left">{label}</span>}
      {!collapsed && extra}
    </button>
  );

  const seg = (active: boolean) =>
    `flex flex-1 items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-medium transition-colors ${
      active ? "bg-coral-400 text-cream shadow-glow" : "text-paper hover:bg-ink-600/60"
    }`;

  const emptyState = (Icon: any, title: string, text: string) => (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <Icon className="mb-4 h-10 w-10 text-coral-400/60" strokeWidth={1.5} />
      <p className="text-base font-semibold text-paper">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-paper/70">{text}</p>
    </div>
  );

  const generatingTile = busy && (
    <div
      className={`relative flex flex-col items-center justify-center overflow-hidden rounded-2xl border border-ink-600 bg-gradient-to-br from-ink-700 to-ink-950 shadow-card ${
        aspectRatio === "9:16" ? "aspect-[9/16] max-h-[420px]" : "aspect-video"
      }`}
    >
      <div className="absolute inset-0 animate-pulse bg-[radial-gradient(circle_at_30%_20%,rgba(255,104,69,0.18),transparent_60%)]" />
      <Loader2 className="relative mb-3 h-8 w-8 animate-spin text-coral-400" />
      <p className="relative text-sm font-semibold text-paper">
        {progress >= 95 ? "Preparing the editor..." : progress < 5 && enhance ? "Planning the shots…" : "Generating…"}
      </p>
      <p className="relative mt-1 text-xs text-paper/70">This usually takes 1–4 minutes</p>
      <div className="relative mt-4 h-1.5 w-2/3 overflow-hidden rounded-full bg-ink-600">
        <div className="h-full bg-coral-400 transition-all duration-500" style={{ width: `${progress}%` }} />
      </div>
      <span className="relative mt-2 text-xs text-paper/75">{progress}%</span>
      <p className="absolute bottom-3 left-3 right-14 truncate text-xs text-paper/75">{prompt}</p>
      <button
        type="button"
        onClick={cancel}
        className="absolute bottom-2.5 right-2.5 rounded-full border border-ink-600 bg-ink-700 px-3 py-1 text-xs font-medium text-paper hover:border-red-500/40 hover:text-red-600"
      >
        Cancel
      </button>
    </div>
  );

  const mediaTile = (p: MediaProject) => (
    <button
      key={p.id}
      type="button"
      onClick={() => router.push(`/editor/${p.id}`)}
      className="group relative aspect-video overflow-hidden rounded-2xl border border-ink-600 bg-ink-950 text-left shadow-card transition-all hover:-translate-y-0.5 hover:border-coral-400/50"
    >
      {p.thumbnailUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.thumbnailUrl} alt={p.title} className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]" />
      ) : p.sourceVideo ? (
        <video src={p.sourceVideo} muted preload="metadata" className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Film className="h-8 w-8 text-paper/30" />
        </div>
      )}
      <span className="absolute left-3 top-3 flex h-7 w-7 items-center justify-center rounded-full bg-cream text-coral-500 shadow">
        <Play className="h-3.5 w-3.5 fill-current" />
      </span>
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2.5 pt-8 opacity-0 transition-opacity group-hover:opacity-100">
        <p className="truncate text-sm font-medium text-cream">{p.title}</p>
      </div>
    </button>
  );

  const photoCard = (src: string, label: string, remove: () => void) => (
    <div key={label} className="group relative aspect-square overflow-hidden rounded-2xl border border-ink-600 shadow-card">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={label} className="h-full w-full object-cover" />
      <PersonStanding className="absolute left-3 top-3 h-6 w-6 text-cream drop-shadow" />
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-4 pb-3 pt-10">
        <p className="text-xl font-medium text-cream">{label}</p>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={remove}
        title="Remove photo"
        className="absolute right-2.5 top-2.5 flex h-8 w-8 items-center justify-center rounded-full bg-cream/90 text-paper opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );

  const renderMain = () => {
    if (view === "characters" || view === "uploads") {
      return (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 xl:grid-cols-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => openPicker(view === "characters" ? "ingredients" : photoMode)}
            className="flex aspect-square flex-col items-center justify-center gap-6 rounded-2xl border border-dashed border-ink-500 bg-ink-800 text-paper transition-colors hover:border-coral-400 hover:text-coral-500 disabled:opacity-50"
          >
            <Plus className="h-10 w-10" strokeWidth={1.5} />
            <span className="text-base font-medium">{view === "characters" ? "New character" : "Upload photo"}</span>
          </button>
          {view === "characters" && (
            <button
              type="button"
              disabled={busy}
              onClick={() => openPicker("ingredients")}
              className="flex aspect-square flex-col items-center justify-center gap-6 rounded-2xl border border-dashed border-ink-500 bg-ink-800 text-paper transition-colors hover:border-coral-400 hover:text-coral-500 disabled:opacity-50"
            >
              <UserRound className="h-10 w-10 fill-current" strokeWidth={1.2} />
              <span className="text-base font-medium">Create my avatar</span>
            </button>
          )}
          {view === "uploads" && startFrame && photoCard(startFrame, "Start frame", () => setStartFrame(null))}
          {references.map((src, i) =>
            photoCard(src, `Reference ${i + 1}`, () => setReferences((prev) => prev.filter((_, j) => j !== i)))
          )}
        </div>
      );
    }

    if (view === "all" || view === "videos") {
      if (mediaLoading && !busy) {
        return (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="aspect-video animate-pulse rounded-2xl bg-ink-600/60" />
            ))}
          </div>
        );
      }
      if (!busy && mediaForView.length === 0) {
        return emptyState(
          Wand2,
          q ? "No media matches your search" : "Nothing created yet",
          q ? "Try a different word." : "Describe a shot in the box below and your first AI video will appear here."
        );
      }
      return (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {generatingTile}
          {mediaForView.map(mediaTile)}
        </div>
      );
    }

    const empty: Record<string, [any, string, string]> = {
      images: [ImageIcon, "No images yet", "Image generation is coming soon. Videos you create show up under Videos."],
      scenes: [Clapperboard, "No scenes yet", "Scenes you build from your clips will show up here."],
      library: [FolderOpen, "Your library is empty", "Collections of your media will show up here."],
      tools: [Puzzle, "Tools", "More creative tools are coming soon."],
      trash: [Trash2, "Trash is empty", "Deleted projects are removed for good from the dashboard."],
    };
    const [Icon, title, text] = empty[view];
    return emptyState(Icon, title, text);
  };

  return (
    <div className="fixed inset-0 z-50 flex bg-ink-900 font-sans text-paper">
      <input ref={photoInputRef} type="file" accept="image/*" className="hidden" onChange={pickPhoto} />

      {/* Sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-ink-600 bg-ink-800 px-5 pb-6 pt-6 transition-[width] duration-200 md:flex ${
          collapsed ? "w-[92px]" : "w-[300px]"
        }`}
      >
        <div className={`mb-8 flex items-center gap-4 ${collapsed ? "justify-center" : "px-3"}`}>
          <button
            type="button"
            onClick={busy ? undefined : onClose}
            disabled={busy}
            title="Back to dashboard"
            className="text-paper transition-colors hover:text-coral-500 disabled:opacity-40"
          >
            <Home className="h-6 w-6" strokeWidth={1.8} />
          </button>
          {!collapsed && <span className="flex-1 truncate font-display text-xl font-bold">AI Studio</span>}
        </div>

        <nav className="space-y-1.5">{navTop.map((n) => navButton(n.id, n.label, n.icon))}</nav>
        <div className="my-4 h-px bg-ink-600" />
        {navButton("library", "Library", FolderOpen, <Plus className="h-5 w-5 text-paper/70" />)}
        <div className="my-4 h-px bg-ink-600" />
        {navButton("tools", "Tools", Puzzle, <Plus className="h-5 w-5 text-paper/70" />)}

        <div className="mt-auto space-y-1.5">
          {navButton("trash", "Trash", Trash2)}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className={`flex w-full items-center gap-4 rounded-2xl px-4 py-3 text-[15px] font-medium text-paper hover:bg-ink-600/60 ${
              collapsed ? "justify-center px-0" : ""
            }`}
          >
            {collapsed ? <PanelLeftOpen className="h-[22px] w-[22px]" /> : <PanelLeftClose className="h-[22px] w-[22px]" />}
            {!collapsed && <span>Collapse</span>}
          </button>
        </div>
      </aside>

      {/* Main column */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex items-center gap-3 px-4 pb-4 pt-5 md:pr-8">
          <button
            type="button"
            onClick={busy ? undefined : onClose}
            disabled={busy}
            className="text-paper md:hidden"
            title="Back to dashboard"
          >
            <Home className="h-6 w-6" />
          </button>
          <div className="mx-auto flex w-full max-w-[600px] items-center gap-3">
            <label className="flex h-12 flex-1 items-center gap-3 rounded-full border border-ink-600 bg-ink-700 px-5 focus-within:border-coral-400">
              <Search className="h-5 w-5 text-paper/70" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search your media"
                className="w-full bg-transparent text-sm text-paper placeholder-paper/40 focus:outline-none"
              />
            </label>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setView("all");
                textareaRef.current?.focus();
              }}
              title="New video"
              className="text-paper hover:text-coral-500 disabled:opacity-40"
            >
              <Plus className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={busy ? cancel : onClose}
              title={busy ? "Cancel generation and close" : "Close"}
              className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-coral-400 bg-ink-700 text-paper hover:bg-coral-50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Scrollable content */}
        <main className="flex-1 overflow-y-auto px-4 pb-48 md:pr-8">
          {enabled === false && !noticeHidden && (
            <div className="mb-4 flex items-center gap-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-6 py-4 text-amber-700">
              <Info className="h-5 w-5 shrink-0" />
              <p className="flex-1 text-[15px]">
                AI video generation is not set up on this server yet. Ask the admin to add a Gemini API key.
              </p>
              <button type="button" onClick={() => setNoticeHidden(true)} className="hover:text-amber-900">
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          {error && (
            <div className="mb-4 flex items-center gap-4 rounded-2xl border border-red-500/30 bg-red-500/10 px-6 py-4 text-red-600">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <p className="flex-1 text-[15px]">{error}</p>
              <button type="button" onClick={() => setError(null)} className="hover:text-red-800">
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          {renderMain()}
        </main>

        <p className="pointer-events-none absolute bottom-3 left-4 hidden text-xs text-paper/60 lg:block">
          AI can make mistakes, so double check it
        </p>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            if (!canGenerate) {
              e.preventDefault();
              return;
            }
            generate(e);
          }}
          className="absolute inset-x-0 bottom-8 z-10 flex justify-center px-4"
        >
          <div
            ref={settingsRef}
            className={`relative w-full max-w-[830px] rounded-[28px] border border-ink-600 bg-ink-700/95 shadow-card backdrop-blur-xl transition-all ${
              expanded ? "bg-gradient-to-br from-ink-700 via-ink-700 to-coral-50" : ""
            }`}
          >
            {/* Settings popover */}
            {settingsOpen && (
              <div className="absolute bottom-[calc(100%-8px)] right-24 z-20 w-[370px] max-w-[calc(100vw-2rem)] rounded-[24px] border border-ink-600 bg-ink-800 p-2.5 shadow-card">
                <div className="grid grid-cols-2 gap-1.5">
                  <button type="button" disabled title="Image generation is coming soon" className={`${seg(false)} cursor-not-allowed opacity-60`}>
                    <ImageIcon className="h-4 w-4" /> Image
                  </button>
                  <button type="button" className={seg(true)}>
                    <Video className="h-4 w-4" /> Video
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPhotoMode("frames")}
                    title="The + button adds the photo the video starts on"
                    className={seg(photoMode === "frames")}
                  >
                    <Frame className="h-4 w-4" /> Frames
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPhotoMode("ingredients")}
                    title="The + button adds reference photos: characters, products, screenshots"
                    className={seg(photoMode === "ingredients")}
                  >
                    <Puzzle className="h-4 w-4" /> Ingredients
                  </button>
                </div>

                <div className="mt-1.5 grid grid-cols-2 gap-1.5 rounded-2xl bg-ink-900 p-1">
                  {(["16:9", "9:16"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={busy}
                      onClick={() => setAspectRatio(r)}
                      className={`flex flex-col items-center gap-1 rounded-xl py-2 text-sm font-medium transition-colors ${
                        aspectRatio === r ? "bg-coral-400 text-cream" : "text-paper hover:bg-ink-600/60"
                      }`}
                    >
                      {r === "16:9" ? <RectangleHorizontal className="h-4 w-4" /> : <RectangleVertical className="h-4 w-4" />}
                      {r}
                    </button>
                  ))}
                </div>

                <div className="mt-1.5 flex items-center justify-between rounded-2xl border border-ink-600 bg-ink-700 px-4 py-3 text-sm font-medium">
                  <span>Omni 1.2 Flash</span>
                  <ChevronDown className="h-4 w-4 text-paper/60" />
                </div>

                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setHd(false)}
                    className={`rounded-2xl py-2.5 text-sm font-medium ${!hd ? "bg-coral-400 text-cream" : "bg-ink-900 text-paper hover:bg-ink-600/60"}`}
                  >
                    720p
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setHd(true)}
                    className={`rounded-2xl py-2.5 text-sm font-medium ${hd ? "bg-coral-400 text-cream" : "bg-ink-900 text-paper hover:bg-ink-600/60"}`}
                  >
                    1080p
                  </button>
                </div>

                <div className="mt-1.5 px-2.5 pb-1 pt-2">
                  <div className="mb-3 flex justify-between text-sm font-medium">
                    <span className="text-paper/80">Length</span>
                    <span>{duration} Sec</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={DURATIONS.length - 1}
                    step={1}
                    value={durationIndex}
                    disabled={busy}
                    onChange={(e) => setDuration(DURATIONS[Number(e.target.value)])}
                    className="w-full cursor-pointer accent-coral-400"
                  />
                </div>

                <div className="mt-2 grid grid-cols-4 gap-1 rounded-2xl bg-ink-900 p-1">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      disabled={n !== 1}
                      title={n !== 1 ? "One video at a time on this server" : undefined}
                      className={`rounded-xl py-2.5 text-sm font-medium ${
                        n === 1 ? "bg-coral-400 text-cream" : "cursor-not-allowed text-paper/35"
                      }`}
                    >
                      x{n}
                    </button>
                  ))}
                </div>

                <div className="mt-2 flex items-center gap-2 rounded-2xl border border-ink-600 bg-ink-700 px-3.5 py-2.5">
                  <Ban className="h-4 w-4 shrink-0 text-paper/50" />
                  <input
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    disabled={busy}
                    placeholder="Avoid (optional): text, watermarks…"
                    className="w-full bg-transparent text-sm text-paper placeholder-paper/40 focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEnhance((v) => !v)}
                  className="mt-2 flex w-full items-center gap-3 rounded-2xl border border-ink-600 bg-ink-700 px-3.5 py-2.5 text-left"
                >
                  <Wand2 className="h-4 w-4 shrink-0 text-coral-500" />
                  <span className="flex-1">
                    <span className="block text-sm font-medium">Enhance prompt</span>
                    <span className="block text-xs text-paper/60">Turns a long brief into a clean shot plan first</span>
                  </span>
                  <span className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${enhance ? "bg-coral-400" : "bg-ink-500"}`}>
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-cream shadow transition-all ${enhance ? "left-[18px]" : "left-0.5"}`} />
                  </span>
                </button>

                <p className="px-2 pb-1 pt-3 text-center text-sm text-paper/75">
                  Generates <span className="underline underline-offset-2">1 clip with sound</span>, then opens it in the editor
                </p>
              </div>
            )}

            {/* Attached photos: start frame + reference photos */}
            {hasPhotos && (
              <div className="flex flex-wrap gap-3 px-5 pt-4">
                {[
                  ...(startFrame ? [{ src: startFrame, label: "Start", remove: () => setStartFrame(null) }] : []),
                  ...references.map((src, i) => ({
                    src,
                    label: `Ref ${i + 1}`,
                    remove: () => setReferences((prev) => prev.filter((_, j) => j !== i)),
                  })),
                ].map((item) => (
                  <div key={item.label} className="group relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.src} alt={item.label} className="h-16 w-16 rounded-xl border border-ink-600 object-cover" />
                    <span
                      className={`absolute bottom-1 left-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        item.label === "Start" ? "bg-paper text-cream" : "bg-coral-400 text-cream"
                      }`}
                    >
                      {item.label}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={item.remove}
                      title="Remove photo"
                      className="absolute -right-2 -top-2 flex h-6 w-6 items-center justify-center rounded-full bg-paper text-cream opacity-0 ring-1 ring-ink-600 transition-opacity group-hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 px-3 py-3">
              <button
                type="button"
                disabled={busy}
                onClick={() => openPicker()}
                title={photoMode === "frames" ? "Add the start frame" : "Add reference photos (characters, screenshots)"}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-ink-600 bg-ink-800 text-paper transition-colors hover:border-coral-400 hover:text-coral-500 disabled:opacity-40"
              >
                <Plus className="h-5 w-5" />
              </button>

              {expanded && <div className="flex-1" />}

              <textarea
                ref={textareaRef}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !expanded && canGenerate) {
                    e.preventDefault();
                    (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                  }
                }}
                disabled={busy}
                rows={1}
                maxLength={4000}
                placeholder="What do you want to create?"
                className={`resize-none bg-transparent text-[17px] text-paper placeholder-paper/45 focus:outline-none ${
                  expanded ? "order-first mb-1 w-full basis-full px-2 pt-1 leading-relaxed" : "min-w-0 flex-1 py-1.5"
                }`}
              />

              <button
                type="button"
                onClick={() => setSettingsOpen((o) => !o)}
                className={`flex shrink-0 items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium text-paper transition-colors ${
                  settingsOpen ? "border-coral-400 bg-coral-50 text-coral-600" : "border-ink-600 bg-ink-800 hover:border-coral-400/60"
                }`}
              >
                <span className="hidden sm:inline">Video · {hd ? "1080p" : "720p"} · {duration}s</span>
                <span className="sm:hidden">{duration}s</span>
                {aspectRatio === "16:9" ? <RectangleHorizontal className="h-4 w-4" /> : <RectangleVertical className="h-4 w-4" />}
                <span>x1</span>
              </button>

              <button
                type="submit"
                disabled={!canGenerate}
                title={busy ? "Generating…" : "Generate"}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                  canGenerate ? "bg-coral-400 text-cream shadow-glow hover:bg-coral-300" : "bg-ink-600 text-paper/40"
                }`}
              >
                {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
