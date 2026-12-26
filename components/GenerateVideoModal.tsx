"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import PreviewScreen, { PreviewItem } from "@/components/ai-studio/PreviewScreen";
import MediaMenu, { MediaAction } from "@/components/ai-studio/MediaMenu";
import {
  AlertCircle,
  ChevronDown,
  ChevronLeft,
  Folder,
  FolderKanban,
  FolderPlus,
  Pencil,
  CornerDownLeft,
  Heart,
  MoreVertical,
  ArrowRight,
  Ban,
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
  /** Called when a clip finishes, so the page can refresh its project list. */
  onGenerated?: () => void;
}

interface MediaProject {
  id: string;
  title: string;
  aspectRatio: string;
  thumbnailUrl: string | null;
  sourceVideo: string | null;
  updatedAt: string;
  /** The AI Studio project (folder) it is in, if any */
  studioProjectId?: string | null;
}

/** An AI Studio project, like a project in Google Flow: it holds the videos made in it. */
interface StudioProjectItem {
  id: string;
  name: string;
  videoCount: number;
  coverUrl: string | null;
  updatedAt: string;
}

type View = "projects" | "all" | "images" | "videos" | "characters" | "scenes" | "uploads" | "library" | "tools" | "trash";

const DURATIONS = [4, 6, 8, 10, 15, 30]; // 30 s is made in parts, joined on the server
/** Long briefs are fine: the GPU path plans/condenses them; the server checks the same limit. */
const MAX_PROMPT_CHARS = 20000;
const MODEL_NAME = { gemini: "Omni 1.2 Flash", gpu: "LTX-2.5 (free GPU)" } as const;
/** Gemini Omni 1.2 Flash, US$ per second of video (720p is Google's price; 360p/1080p as reported). */
const COST_PER_SEC = { "360p": 0.023, "720p": 0.07, "1080p": 0.104 } as const;
const MAX_IMAGES = 6; // the video model accepts up to 6 images
const MAX_PHOTO_EDGE = 1920; // px; larger photos are scaled down before upload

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
const ROLE_CHIP: Record<ImageRole, string> = {
  start: "bg-coral-400 text-cream",
  ref: "bg-sky-500 text-white",
  screen: "bg-emerald-500 text-white",
  end: "bg-coral-500 text-cream",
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
      el.onerror = () => reject(new Error("This photo could not be opened. Try a JPEG or PNG."));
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

/** AI video studio: our own GPU (free) or Gemini Omni (paid). Describe the shot, wait, then open it in the editor. */
export default function GenerateVideoModal({ open, onClose, onGenerated }: Props) {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");
  const [negativePrompt, setNegativePrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9">("9:16");
  const [duration, setDuration] = useState(8);
  const [resolution, setResolution] = useState<"360p" | "720p" | "1080p">("720p");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  // Like Google Flow: "Frames" = the photo the video starts on, "Ingredients" = reference photos
  const [images, setImages] = useState<AttachedImage[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [providers, setProviders] = useState<{ gpu: boolean; gemini: boolean }>({ gpu: false, gemini: false });
  const [provider, setProvider] = useState<"gpu" | "gemini">("gpu");
  const onGeneratedRef = useRef(onGenerated);
  onGeneratedRef.current = onGenerated;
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
  const [view, setView] = useState<View>("projects");
  // Like Flow: projects hold their own videos; the open project scopes the grid and new videos
  const [studioProjects, setStudioProjects] = useState<StudioProjectItem[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [renamingProject, setRenamingProject] = useState<string | null>(null);
  const generatingFolderRef = useRef<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [noticeHidden, setNoticeHidden] = useState(false);
  const [media, setMedia] = useState<MediaProject[]>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Like Flow: the prompt being generated shows on its tile; finished clips open in a preview here
  const [submittedPrompt, setSubmittedPrompt] = useState("");
  const submittedPromptRef = useRef("");
  const submittedImagesRef = useRef<string[]>([]);
  // Flow-style tile actions: favourites (kept in this browser), the ⋮ menu and a short toast
  const [favorites, setFavorites] = useState<string[]>([]);
  const [tileMenu, setTileMenu] = useState<{ project: MediaProject; x: number; y: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    try {
      setFavorites(JSON.parse(localStorage.getItem("aiStudioFavorites") || "[]"));
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);
  const [preview, setPreview] = useState<{ item: PreviewItem; prompt: string | null; refImages: string[] } | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    fetch("/api/generate-video")
      .then((r) => r.json())
      .then((d) => {
        const p = { gpu: Boolean(d.gpu), gemini: Boolean(d.gemini) };
        setProviders(p);
        setProvider((cur) => (p[cur] ? cur : p.gpu ? "gpu" : "gemini"));
        setEnabled(Boolean(d.enabled));
      })
      .catch(() => setEnabled(false));
  }, [open]);

  // Gemini cannot make a 15 s clip from several images: use 10 s then
  const multiImage = provider === "gemini" && images.length >= 2;
  useEffect(() => {
    if (multiImage && duration === 15) setDuration(10);
  }, [multiImage, duration]);
  const longParts = images.some((i) => i.role !== "start") ? "three 10 s" : "two 15 s";

  // Load the user's projects for the media grid
  function loadMedia() {
    setMediaLoading(true);
    return fetch("/api/projects")
      .then((r) => (r.ok ? r.json() : { projects: [] }))
      .then((d) => setMedia(d.projects || []))
      .catch(() => setMedia([]))
      .finally(() => setMediaLoading(false));
  }
  useEffect(() => {
    if (!open) return;
    void loadMedia();
    void loadProjects();
  }, [open]);

  function loadProjects() {
    setProjectsLoading(true);
    return fetch("/api/studio-projects")
      .then((r) => (r.ok ? r.json() : { projects: [] }))
      .then((d) => setStudioProjects(d.projects || []))
      .catch(() => setStudioProjects([]))
      .finally(() => setProjectsLoading(false));
  }

  function openProject(id: string | null) {
    setCurrentProjectId(id);
    setSearch("");
    setView("all");
  }

  /** New project (opened straight away, like Flow); returns its id. */
  async function createProject(openIt = true): Promise<string | null> {
    const name = window.prompt("Project name", "Untitled project");
    if (name === null) return null;
    const r = await fetch("/api/studio-projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => null);
    if (!r || !r.ok) {
      setError("Could not create the project.");
      return null;
    }
    const { project } = await r.json();
    setStudioProjects((prev) => [project, ...prev]);
    if (openIt) openProject(project.id);
    return project.id;
  }

  async function renameProject(id: string, name: string) {
    const clean = name.trim();
    setRenamingProject(null);
    const old = studioProjects.find((p) => p.id === id);
    if (!clean || !old || clean === old.name) return;
    setStudioProjects((prev) => prev.map((p) => (p.id === id ? { ...p, name: clean } : p)));
    const r = await fetch(`/api/studio-projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: clean }),
    }).catch(() => null);
    if (!r || !r.ok) {
      setStudioProjects((prev) => prev.map((p) => (p.id === id ? old : p)));
      setError("Could not rename the project.");
    }
  }

  async function deleteProject(id: string) {
    const p = studioProjects.find((x) => x.id === id);
    if (!p || !confirm(`Delete the project "${p.name}"? Its videos are kept and move to All media.`)) return;
    const r = await fetch(`/api/studio-projects/${id}`, { method: "DELETE" }).catch(() => null);
    if (!r || !r.ok) return setError("Could not delete the project.");
    setStudioProjects((prev) => prev.filter((x) => x.id !== id));
    setMedia((prev) => prev.map((m) => (m.studioProjectId === id ? { ...m, studioProjectId: null } : m)));
    if (currentProjectId === id) setCurrentProjectId(null);
    setToast("Project deleted");
  }

  /** Move a video into a project ("new" makes one first) or out of its project (null). */
  async function moveVideo(video: MediaProject, target: string | "new" | null) {
    const folder = target === "new" ? await createProject(false) : target;
    if (target === "new" && !folder) return;
    const r = await fetch(`/api/projects/${video.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ studioProjectId: folder }),
    }).catch(() => null);
    if (!r || !r.ok) return setError("Could not move this video.");
    setMedia((prev) => prev.map((m) => (m.id === video.id ? { ...m, studioProjectId: folder } : m)));
    const name = studioProjects.find((x) => x.id === folder)?.name;
    setToast(folder ? `Moved to ${name || "the project"}` : "Removed from the project");
    void loadProjects();
  }

  /** Open a clip in the preview page; the prompt comes from its generation job when not known. */
  async function openPreview(item: PreviewItem, knownPrompt?: string, refImages: string[] = []) {
    setPreview({ item, prompt: knownPrompt || null, refImages });
    try {
      const r = await fetch(`/api/projects/${item.id}`);
      if (!r.ok) return;
      const { project } = await r.json();
      const job = (project.jobs || []).find((j: any) => j.type === "VIDEO_GENERATION");
      let jobPrompt: string | null = null;
      try {
        jobPrompt = job?.payload ? JSON.parse(job.payload).prompt || null : null;
      } catch {
        /* payload not JSON */
      }
      setPreview((cur) =>
        cur && cur.item.id === item.id
          ? {
              ...cur,
              item: {
                id: project.id,
                title: project.title,
                thumbnailUrl: project.thumbnailUrl,
                sourceVideo: project.sourceVideo,
                duration: project.duration,
              },
              prompt: cur.prompt || jobPrompt,
            }
          : cur
      );
    } catch {
      /* the preview still works with what we have */
    }
  }

  function toggleFavorite(id: string) {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      localStorage.setItem("aiStudioFavorites", JSON.stringify(next));
      return next;
    });
  }

  /** The prompt a clip was made from (saved on its generation job). */
  async function promptOf(id: string): Promise<string | null> {
    try {
      const r = await fetch(`/api/projects/${id}`);
      if (!r.ok) return null;
      const { project } = await r.json();
      const job = (project.jobs || []).find((j: any) => j.type === "VIDEO_GENERATION");
      return job?.payload ? JSON.parse(job.payload).prompt || null : null;
    } catch {
      return null;
    }
  }

  async function reusePromptOf(p: MediaProject) {
    const text = await promptOf(p.id);
    if (!text) {
      setToast("No prompt is saved for this video");
      return;
    }
    setPrompt(text);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function saveFile(url: string, name: string) {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function onTileAction(p: MediaProject, action: MediaAction) {
    const link = p.sourceVideo ? new URL(p.sourceVideo, window.location.origin).toString() : "";
    switch (action) {
      case "favorite":
        return toggleFavorite(p.id);
      case "reuse":
        return reusePromptOf(p);
      case "addToPrompt": {
        // Like Flow: the clip's frame becomes an ingredient (reference image) of the next prompt
        if (!p.thumbnailUrl) return;
        if (images.length >= MAX_IMAGES) return setError(`Up to ${MAX_IMAGES} images. Remove one to add another.`);
        try {
          const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error("load"));
            el.src = p.thumbnailUrl!;
          });
          const src = toJpeg(img, img.naturalWidth, img.naturalHeight);
          setImages((prev) => [...prev, { src, role: "ref" as ImageRole }].slice(0, MAX_IMAGES));
          setToast("Added to prompt");
        } catch {
          setError("Could not add this video's frame to the prompt.");
        }
        return;
      }
      case "downloadVideo":
        return p.sourceVideo && saveFile(p.sourceVideo, `${p.title || "ai-video"}.mp4`);
      case "downloadFrame":
        return p.thumbnailUrl && saveFile(p.thumbnailUrl, `${p.title || "ai-video"}.jpg`);
      case "copy":
        try {
          await navigator.clipboard.writeText(link);
          setToast("Link copied");
        } catch {
          setError("Could not copy the link.");
        }
        return;
      case "share":
        try {
          if (navigator.share) await navigator.share({ title: p.title, url: link });
          else {
            await navigator.clipboard.writeText(link);
            setToast("Link copied");
          }
        } catch {
          /* share sheet dismissed */
        }
        return;
      case "rename": {
        const title = window.prompt("Rename video", p.title)?.trim();
        if (!title || title === p.title) return;
        const r = await fetch(`/api/projects/${p.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        }).catch(() => null);
        if (!r || !r.ok) return setError("Could not rename this video.");
        setMedia((prev) => prev.map((m) => (m.id === p.id ? { ...m, title } : m)));
        onGeneratedRef.current?.();
        return;
      }
      case "trash":
        if (!confirm("Delete this video? This cannot be undone.")) return;
        return deleteFromPreview(p.id);
    }
  }

  async function deleteFromPreview(id: string) {
    const res = await fetch(`/api/projects/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res || !res.ok) {
      setError("Could not delete this video. Please try again.");
      return;
    }
    setMedia((prev) => prev.filter((p) => p.id !== id));
    setPreview(null);
    void loadProjects();
    onGeneratedRef.current?.();
  }

  // Close the settings popover on outside click; Escape closes popover, then the studio
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
        setModelMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (tileMenu) return; // the ⋮ menu closes itself
      if (settingsOpen) setSettingsOpen(false);
      else if (preview) setPreview(null);
      else if (!busy) onClose();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, settingsOpen, busy, onClose, preview, tileMenu]);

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
    setPrompt((cur) => cur || submittedPromptRef.current); // give the prompt back so it can be retried
    setError(message);
    setBusy(false);
  }

  /** Open the photo picker for a start frame or for reference photos. */
  function openPicker(target: "ingredients" | "frames" = photoMode) {
    if (images.length >= MAX_IMAGES) {
      setError(`Up to ${MAX_IMAGES} images. Remove one to add another.`);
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
        const { src } = await photoToJpeg(files[0]);
        setImages((prev) =>
          [
            { src, role: "start" as ImageRole },
            ...prev.map((img) => (img.role === "start" ? { ...img, role: "ref" as ImageRole } : img)),
          ].slice(0, MAX_IMAGES)
        );
      } else {
        const room = MAX_IMAGES - images.length;
        const added = await Promise.all(files.slice(0, room).map(photoToJpeg));
        setImages((prev) =>
          [...prev, ...added.map(({ src, screen }) => ({ src, role: (screen ? "screen" : "ref") as ImageRole }))].slice(
            0,
            MAX_IMAGES
          )
        );
        if (files.length > room) setError(`Only ${MAX_IMAGES} images can be used; extra ones were skipped.`);
      }
    } catch (err: any) {
      setError(err.message || "This photo could not be opened.");
    }
  }

  /** Add pasted or dropped image files. */
  async function addFiles(files: File[]) {
    const photos = files.filter((f) => f.type.startsWith("image/"));
    if (!photos.length) return false;
    setError(null);
    const room = MAX_IMAGES - images.length;
    if (room <= 0) {
      setError(`Up to ${MAX_IMAGES} images. Remove one to add another.`);
      return true;
    }
    try {
      const added = await Promise.all(photos.slice(0, room).map(photoToJpeg));
      setImages((prev) => appendImages(prev, added));
      if (photos.length > room) setError(`Only ${MAX_IMAGES} images can be used; extra ones were skipped.`);
    } catch (err: any) {
      setError(err.message || "This image could not be opened.");
    }
    return true;
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = Array.from(e.clipboardData.files || []);
    // Word / Google Docs also put a picture of the copied text on the clipboard: when there is
    // text, paste the text (the prompt) and ignore that picture. Only a real image paste adds files.
    if (e.clipboardData.getData("text/plain").trim()) return;
    if (files.some((f) => f.type.startsWith("image/"))) {
      e.preventDefault();
      void addFiles(files);
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (busy) return;
    void addFiles(Array.from(e.dataTransfer.files || []));
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSettingsOpen(false);
    setBusy(true);
    setProgress(1);
    setSubmittedPrompt(prompt);
    submittedPromptRef.current = prompt;
    submittedImagesRef.current = images.map((i) => i.src);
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
          resolution: provider === "gpu" && resolution === "360p" ? "720p" : resolution,
          images: images.length ? images.map((i) => i.src) : undefined,
          imageRoles: images.length ? images.map((i) => i.role) : undefined,
          enhance,
          studioProjectId: currentProjectId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not start generation.");
      jobRef.current = { jobId: data.job.id, projectId: data.project.id };
      generatingFolderRef.current = currentProjectId;
      setPrompt(""); // like Flow: the composer clears and the prompt moves to the generating tile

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
            jobRef.current = null;
            onGeneratedRef.current?.();
            // Stay in the studio: show the finished clip in the preview page
            await loadMedia();
            void loadProjects();
            setBusy(false);
            setView("all");
            void openPreview(
              { id: current.projectId, title: data.project.title || "AI video", thumbnailUrl: null, sourceVideo: null },
              submittedPromptRef.current,
              submittedImagesRef.current
            );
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

  const hasPhotos = images.length > 0;
  const expanded = hasPhotos || prompt.length > 80 || prompt.includes("\n");
  const shownResolution = provider === "gpu" && resolution === "360p" ? "720p" : resolution;
  const canGenerate = !busy && enabled !== false && prompt.trim().length >= 5;
  const durationIndex = Math.max(0, DURATIONS.indexOf(duration));
  const generatingProject = jobRef.current?.projectId;

  const q = search.trim().toLowerCase();
  const currentProject = studioProjects.find((p) => p.id === currentProjectId) || null;
  const visibleMedia = media.filter(
    (p) =>
      p.id !== generatingProject &&
      (!currentProjectId || p.studioProjectId === currentProjectId) &&
      (!q || p.title.toLowerCase().includes(q))
  );
  // The generating tile shows in the project it is being made in (and in All media)
  const showGenerating = busy && (!currentProjectId || generatingFolderRef.current === currentProjectId);
  const mediaForView =
    view === "all" ? visibleMedia : view === "videos" ? visibleMedia.filter((p) => p.sourceVideo || p.thumbnailUrl) : [];

  const navTop: { id: View; label: string; icon: any }[] = [
    { id: "projects", label: "Projects", icon: FolderKanban },
    { id: "all", label: currentProject ? "Project media" : "All media", icon: LayoutGrid },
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
      onClick={() => {
        if (id === "projects") setCurrentProjectId(null);
        setView(id);
      }}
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

  const generatingTile = showGenerating && (
    <div className="relative aspect-video overflow-hidden rounded-2xl border border-ink-600 bg-gradient-to-br from-ink-700 via-ink-800 to-ink-950 shadow-card">
      <div className="absolute inset-0 animate-pulse bg-[radial-gradient(circle_at_30%_20%,rgba(255,104,69,0.14),transparent_60%)]" />
      <span className="absolute left-4 top-4 text-paper/50">
        {progress >= 95 ? <Play className="h-5 w-5" /> : <ImageIcon className="h-5 w-5" />}
      </span>
      <span className="absolute right-4 top-4 text-lg font-medium tabular-nums text-paper/70">{progress}%</span>
      <div className="absolute inset-0 flex items-center justify-center">
        <p className="text-sm font-medium text-paper/55">
          {progress >= 95 ? "Preparing the preview…" : progress < 5 && enhance ? "Planning the shots…" : "Generating…"}
        </p>
      </div>
      <p className="absolute bottom-4 left-4 right-28 truncate text-sm text-paper/80">{submittedPrompt}</p>
      <div className="absolute bottom-3 right-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPrompt(submittedPrompt)}
          title="Reuse prompt"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-ink-600 bg-ink-700 text-paper hover:border-coral-400 hover:text-coral-500"
        >
          <CornerDownLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={cancel}
          title="Cancel"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-ink-600 bg-ink-700 text-paper hover:border-red-500/40 hover:text-red-600"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const mediaTile = (p: MediaProject) => {
    const fav = favorites.includes(p.id);
    const toolBtn =
      "flex h-9 w-9 items-center justify-center rounded-xl text-paper transition-colors hover:bg-ink-600/70 hover:text-coral-500";
    return (
      <div
        key={p.id}
        role="button"
        tabIndex={0}
        onClick={() => openPreview({ id: p.id, title: p.title, thumbnailUrl: p.thumbnailUrl, sourceVideo: p.sourceVideo })}
        onKeyDown={(e) => {
          if (e.key === "Enter") openPreview({ id: p.id, title: p.title, thumbnailUrl: p.thumbnailUrl, sourceVideo: p.sourceVideo });
        }}
        className="group relative aspect-video cursor-pointer overflow-hidden rounded-2xl border border-ink-600 bg-ink-950 text-left shadow-card transition-all hover:-translate-y-0.5 hover:border-coral-400/50"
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

        {/* Flow-style hover tools: favourite, reuse prompt, more */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute right-3 top-3 flex items-center gap-0.5 rounded-2xl bg-cream/95 p-1 shadow-card transition-opacity ${
            tileMenu?.project.id === p.id ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          }`}
        >
          <button type="button" title={fav ? "Unfavorite" : "Favorite"} onClick={() => toggleFavorite(p.id)} className={toolBtn}>
            <Heart className={`h-5 w-5 ${fav ? "fill-coral-500 text-coral-500" : ""}`} />
          </button>
          <button type="button" title="Reuse prompt" onClick={() => reusePromptOf(p)} className={toolBtn}>
            <CornerDownLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            title="More"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setTileMenu(tileMenu?.project.id === p.id ? null : { project: p, x: r.right, y: r.bottom });
            }}
            className={toolBtn}
          >
            <MoreVertical className="h-5 w-5" />
          </button>
        </div>

        {fav && (
          <Heart className="absolute bottom-3 right-3 h-5 w-5 fill-coral-500 text-coral-500 drop-shadow group-hover:opacity-0" />
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-3 pb-2.5 pt-8 opacity-0 transition-opacity group-hover:opacity-100">
          <p className="truncate text-sm font-medium text-cream">{p.title}</p>
        </div>
      </div>
    );
  };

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

  const projectCard = (p: StudioProjectItem) => (
    <div
      key={p.id}
      role="button"
      tabIndex={0}
      onClick={() => renamingProject !== p.id && openProject(p.id)}
      onKeyDown={(e) => e.key === "Enter" && renamingProject !== p.id && openProject(p.id)}
      className="group cursor-pointer overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-card transition-colors hover:border-coral-400"
    >
      <div className="relative aspect-video bg-ink-700">
        {p.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.coverUrl} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full items-center justify-center text-paper/35">
            <Folder className="h-12 w-12" strokeWidth={1.3} />
          </div>
        )}
        <div className="absolute right-3 top-3 flex gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            title="Rename project"
            onClick={(e) => {
              e.stopPropagation();
              setRenamingProject(p.id);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-800/90 text-paper hover:text-coral-500"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            title="Delete project (videos are kept)"
            onClick={(e) => {
              e.stopPropagation();
              void deleteProject(p.id);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink-800/90 text-paper hover:text-red-600"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="px-4 py-3">
        {renamingProject === p.id ? (
          <input
            autoFocus
            defaultValue={p.name}
            maxLength={80}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => void renameProject(p.id, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenamingProject(null);
            }}
            className="w-full rounded-lg border border-coral-400 bg-ink-700 px-2 py-1 text-[15px] font-semibold text-paper focus:outline-none"
          />
        ) : (
          <p className="truncate text-[15px] font-semibold text-paper">{p.name}</p>
        )}
        <p className="mt-0.5 text-xs text-paper/60">
          {p.videoCount} video{p.videoCount === 1 ? "" : "s"} · {new Date(p.updatedAt).toLocaleDateString()}
        </p>
      </div>
    </div>
  );

  const renderProjects = () => (
    <div>
      <h2 className="mb-5 font-display text-2xl font-bold text-paper">Projects</h2>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
        <button
          type="button"
          onClick={() => void createProject(true)}
          className="flex aspect-video flex-col items-center justify-center gap-4 rounded-2xl border border-dashed border-ink-500 bg-ink-800 text-paper transition-colors hover:border-coral-400 hover:text-coral-500 sm:aspect-auto sm:min-h-[220px]"
        >
          <FolderPlus className="h-10 w-10" strokeWidth={1.5} />
          <span className="text-base font-medium">New project</span>
        </button>
        <button
          type="button"
          onClick={() => openProject(null)}
          className="flex aspect-video flex-col items-center justify-center gap-2 rounded-2xl border border-ink-600 bg-ink-800 text-paper shadow-card transition-colors hover:border-coral-400 sm:aspect-auto sm:min-h-[220px]"
        >
          <LayoutGrid className="h-10 w-10 text-coral-400" strokeWidth={1.5} />
          <span className="text-base font-semibold">All media</span>
          <span className="text-xs text-paper/60">Every video, in a project or not</span>
        </button>
        {projectsLoading && !studioProjects.length
          ? [0, 1].map((i) => <div key={i} className="min-h-[220px] animate-pulse rounded-2xl bg-ink-600/60" />)
          : studioProjects.map(projectCard)}
      </div>
    </div>
  );

  const projectBar = currentProject && view !== "projects" && (
    <div className="mb-5 flex items-center gap-2 text-paper">
      <button
        type="button"
        onClick={() => {
          setCurrentProjectId(null);
          setView("projects");
        }}
        className="flex items-center gap-1 rounded-xl px-2 py-1.5 text-sm font-medium text-paper/70 hover:bg-ink-600/60 hover:text-paper"
      >
        <ChevronLeft className="h-4 w-4" />
        Projects
      </button>
      <span className="text-paper/40">/</span>
      {renamingProject === currentProject.id ? (
        <input
          autoFocus
          defaultValue={currentProject.name}
          maxLength={80}
          onBlur={(e) => void renameProject(currentProject.id, e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
            if (e.key === "Escape") setRenamingProject(null);
          }}
          className="rounded-lg border border-coral-400 bg-ink-700 px-2 py-1 font-display text-xl font-bold text-paper focus:outline-none"
        />
      ) : (
        <button
          type="button"
          title="Rename project"
          onClick={() => setRenamingProject(currentProject.id)}
          className="group flex items-center gap-2 rounded-xl px-2 py-1 font-display text-xl font-bold hover:bg-ink-600/60"
        >
          <span className="max-w-[420px] truncate">{currentProject.name}</span>
          <Pencil className="h-4 w-4 text-paper/40 group-hover:text-coral-500" />
        </button>
      )}
    </div>
  );

  const renderMain = () => {
    if (view === "projects") return renderProjects();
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
          {images.map((img, i) =>
            photoCard(img.src, `${ROLE_LABEL[img.role]} ${i + 1}`, () =>
              setImages((prev) => prev.filter((_, j) => j !== i))
            )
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
      if (!showGenerating && mediaForView.length === 0) {
        return emptyState(
          Wand2,
          q ? "No media matches your search" : currentProject ? "This project is empty" : "Nothing created yet",
          q
            ? "Try a different word."
            : currentProject
              ? "Describe a shot in the box below: the video is saved in this project."
              : "Describe a shot in the box below and your first AI video will appear here."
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

      {tileMenu && (
        <MediaMenu
          anchor={{ x: tileMenu.x, y: tileMenu.y }}
          favorite={favorites.includes(tileMenu.project.id)}
          hasVideo={Boolean(tileMenu.project.sourceVideo)}
          hasFrame={Boolean(tileMenu.project.thumbnailUrl)}
          onAction={(a) => void onTileAction(tileMenu.project, a)}
          onClose={() => setTileMenu(null)}
          projects={studioProjects}
          currentProjectId={tileMenu.project.studioProjectId ?? null}
          onMove={(target) => void moveVideo(tileMenu.project, target)}
        />
      )}
      {toast && (
        <div className="fixed bottom-32 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-paper px-4 py-2 text-sm font-medium text-cream shadow-card">
          {toast}
        </div>
      )}

      {preview && (
        <PreviewScreen
          item={preview.item}
          prompt={preview.prompt}
          refImages={preview.refImages}
          onBack={() => setPreview(null)}
          onDelete={deleteFromPreview}
          onOpenEditor={(id) => router.push(`/editor/${id}`)}
          onReusePrompt={(text) => {
            setPreview(null);
            setPrompt(text);
            setTimeout(() => textareaRef.current?.focus(), 0);
          }}
          onNew={() => {
            setPreview(null);
            setView("all");
            setTimeout(() => textareaRef.current?.focus(), 0);
          }}
        />
      )}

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
                AI video generation is not available right now: the GPU video server is not running and no Gemini API key is set.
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
          {projectBar}
          {renderMain()}
        </main>

        <p className="pointer-events-none absolute bottom-3 left-4 hidden text-xs text-paper/60 lg:block">
          AI can make mistakes, so double check it
        </p>

        {/* Composer (not on the projects page: videos are made inside a project or All media) */}
        {view !== "projects" && (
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
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
            className={`relative w-full max-w-[830px] rounded-[28px] border border-ink-600 bg-ink-700/95 shadow-card backdrop-blur-xl transition-all ${
              expanded ? "bg-gradient-to-br from-ink-700 via-ink-700 to-coral-50" : ""
            } ${dragOver ? "ring-2 ring-coral-400" : ""}`}
          >
            {/* Settings popover */}
            {settingsOpen && (
              <div className="absolute bottom-[64px] right-[68px] z-20 max-h-[calc(100vh-150px)] w-[360px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-[22px] border border-ink-600 bg-ink-800 p-2 shadow-card">
                <div className="grid grid-cols-2 gap-1">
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

                <div className="mt-1 grid grid-cols-2 gap-1 rounded-2xl bg-ink-900 p-1">
                  {(["16:9", "9:16"] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      disabled={busy}
                      onClick={() => setAspectRatio(r)}
                      className={`flex flex-col items-center gap-0.5 rounded-xl py-2 text-sm font-medium transition-colors ${
                        aspectRatio === r ? "bg-coral-400 text-cream" : "text-paper hover:bg-ink-600/60"
                      }`}
                    >
                      {r === "16:9" ? <RectangleHorizontal className="h-4 w-4" /> : <RectangleVertical className="h-4 w-4" />}
                      {r}
                    </button>
                  ))}
                </div>

                {/* Model */}
                <div className="relative mt-1 border-t border-ink-600 pt-1">
                  <button
                    type="button"
                    disabled={busy || !(providers.gpu && providers.gemini)}
                    onClick={() => setModelMenuOpen((v) => !v)}
                    className="flex w-full items-center justify-between rounded-2xl bg-ink-700 px-4 py-3 text-sm font-semibold disabled:cursor-default"
                  >
                    <span>{MODEL_NAME[provider]}</span>
                    {providers.gpu && providers.gemini && <ChevronDown className="h-4 w-4 text-paper/70" />}
                  </button>
                  {modelMenuOpen && (
                    <div className="absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 shadow-card">
                      {(["gemini", "gpu"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setProvider(m);
                            setModelMenuOpen(false);
                          }}
                          className={`flex w-full flex-col items-start px-4 py-2.5 text-left hover:bg-ink-600/60 ${
                            provider === m ? "text-coral-500" : ""
                          }`}
                        >
                          <span className="text-sm font-semibold">{MODEL_NAME[m]}</span>
                          <span className="text-xs text-paper/60">
                            {m === "gemini" ? "Google, same as Flow · paid per second" : "Our own GPU · free, lower quality"}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-1 grid grid-cols-3 gap-1 rounded-2xl bg-ink-900 p-1">
                  {(["360p", "720p", "1080p"] as const).map((r) => {
                    const off = r === "360p" && provider === "gpu";
                    return (
                      <button
                        key={r}
                        type="button"
                        disabled={busy || off}
                        onClick={() => setResolution(r)}
                        title={r === "360p" ? (off ? "360p is for Gemini only" : "Cheaper draft quality") : undefined}
                        className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-sm font-medium transition-colors ${
                          shownResolution === r ? "bg-coral-400 text-cream" : "text-paper hover:bg-ink-600/60"
                        } ${off ? "cursor-not-allowed opacity-40" : ""}`}
                      >
                        {r}
                        {r === "360p" && <Info className="h-3.5 w-3.5" />}
                      </button>
                    );
                  })}
                </div>

                <div className="px-3 pb-1 pt-3">
                  <div className="mb-2 flex justify-between text-sm font-medium">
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
                    onChange={(e) => {
                      const d = DURATIONS[Number(e.target.value)];
                      setDuration(multiImage && d === 15 ? 10 : d);
                    }}
                    className="w-full cursor-pointer accent-coral-400"
                  />
                  {duration === 30 && provider === "gemini" && (
                    <p className="mt-1 text-xs text-paper/60">Made as {longParts} parts</p>
                  )}
                </div>

                <div className="mt-1 grid grid-cols-4 gap-1 rounded-2xl bg-ink-900 p-1">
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

                <div className="mt-1 flex items-center gap-2 rounded-2xl bg-ink-700 px-3.5 py-2">
                  <Ban className="h-4 w-4 shrink-0 text-paper/50" />
                  <input
                    value={negativePrompt}
                    onChange={(e) => setNegativePrompt(e.target.value)}
                    disabled={busy}
                    placeholder="Avoid (optional): text, watermarks…"
                    className="w-full bg-transparent text-sm text-paper placeholder-paper/40 focus:outline-none"
                  />
                </div>

                <p className="px-2 pb-1 pt-2.5 text-center text-sm text-paper/75">
                  {provider === "gpu" ? (
                    <>Generating is <span className="underline underline-offset-2">free</span> on our GPU</>
                  ) : (
                    <>
                      Generating will cost about{" "}
                      <span className="underline underline-offset-2">${(COST_PER_SEC[shownResolution] * duration).toFixed(2)}</span>
                    </>
                  )}
                </p>
              </div>
            )}

            {/* Attached photos: start frame + reference photos */}
            {hasPhotos && (
              <div className="flex flex-wrap gap-3 px-5 pt-4">
                {images.map((img, i) => (
                  <div key={i} className="group relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={img.src} alt={ROLE_LABEL[img.role]} className="h-16 w-16 rounded-xl border border-ink-600 object-cover" />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setImages((l) => cycleRole(l, i))}
                      title={ROLE_TITLE[img.role]}
                      className={`absolute bottom-1 left-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${ROLE_CHIP[img.role]}`}
                    >
                      {ROLE_LABEL[img.role]}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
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
                onPaste={onPaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !expanded && canGenerate) {
                    e.preventDefault();
                    (e.currentTarget.form as HTMLFormElement | null)?.requestSubmit();
                  }
                }}
                disabled={busy}
                rows={1}
                maxLength={MAX_PROMPT_CHARS}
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
                <span className="hidden sm:inline">Video · {shownResolution} · {duration}s</span>
                <span className="sm:hidden">{duration}s</span>
                {aspectRatio === "16:9" ? <RectangleHorizontal className="h-4 w-4" /> : <RectangleVertical className="h-4 w-4" />}
                <span>x1</span>
              </button>

              {providers.gemini && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setEnhance((v) => !v)}
                  title={enhance ? "Enhance prompt: on (turns a long brief into a clean shot plan)" : "Enhance prompt: off"}
                  className={`relative flex h-10 w-14 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    enhance ? "border-coral-400 bg-coral-50 text-coral-500" : "border-ink-600 bg-ink-800 text-paper/60"
                  }`}
                >
                  <Wand2 className="h-4 w-4" />
                  {!enhance && <span className="absolute h-0.5 w-6 rotate-45 rounded bg-current" />}
                </button>
              )}

              <button
                type="submit"
                disabled={!canGenerate}
                title={busy ? "A video is being generated. One at a time." : "Generate"}
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors ${
                  busy
                    ? "bg-coral-400 text-cream ring-2 ring-coral-200"
                    : canGenerate
                      ? "bg-coral-400 text-cream shadow-glow hover:bg-coral-300"
                      : "bg-ink-600 text-paper/40"
                }`}
              >
                {busy ? <Info className="h-5 w-5" /> : <ArrowRight className="h-5 w-5" />}
              </button>
            </div>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}
