"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { uploadVideoInChunks } from "@/lib/uploadClient";
import GenerateVideoModal from "@/components/GenerateVideoModal";
import {
  Video,
  Plus,
  Trash2,
  Edit2,
  Clock,
  Sparkles,
  LogOut,
  UploadCloud,
  FileVideo,
  CheckCircle2,
  AlertCircle,
  Search,
  ShieldCheck,
  Languages,
  Wand2,
  Film,
  ArrowRight,
} from "lucide-react";

interface Project {
  id: string;
  title: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  duration: number;
  status: string;
  thumbnailUrl: string | null;
  sourceVideo: string | null;
  updatedAt: string;
  _count?: {
    captions: number;
    jobs: number;
  };
}

interface User {
  id: string;
  email: string;
  name: string | null;
  role?: "USER" | "ADMIN";
}

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGenerateOpen, setIsGenerateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchSessionAndProjects();
  }, []);

  const fetchSessionAndProjects = async () => {
    try {
      const authRes = await fetch("/api/auth/me");
      if (!authRes.ok) {
        router.push("/login");
        return;
      }
      const authData = await authRes.json();
      setUser(authData.user);

      const projRes = await fetch("/api/projects");
      if (projRes.ok) {
        const projData = await projRes.json();
        setProjects(projData.projects || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  };

  const handleDeleteProject = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirm("Are you sure you want to delete this project? This cannot be undone.")) return;

    try {
      const res = await fetch(`/api/projects/${id}`, { method: "DELETE" });
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== id));
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Failed to delete project. Please try again.");
      }
    } catch (err: any) {
      console.error("Delete error:", err);
      alert(err.message || "Network error while deleting project.");
    }
  };

  const ACCEPTED_TYPES = ["video/mp4", "video/quicktime", "video/webm", "video/x-matroska"];

  const selectFile = (file: File) => {
    if (file.type && !ACCEPTED_TYPES.includes(file.type)) {
      setModalError("Unsupported file type. Please choose an MP4, MOV, WebM or MKV video.");
      return;
    }
    if (file.size > 500 * 1024 * 1024) {
      setModalError("The video is larger than 500MB.");
      return;
    }
    setModalError(null);
    setSelectedFile(file);
    if (!newTitle) setNewTitle(file.name.replace(/\.[^/.]+$/, ""));
  };

  const handleCreateAndUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);

    if (!selectedFile) {
      setModalError("Please select a video file to upload.");
      return;
    }

    setIsUploading(true);
    setUploadStatus("Creating project...");
    setUploadProgress(10);

    try {
      // 1. Create Project
      const projectRes = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: newTitle.trim() || selectedFile.name.replace(/\.[^/.]+$/, ""),
        }),
      });

      if (!projectRes.ok) {
        const errData = await projectRes.json();
        throw new Error(errData.error || "Failed to create project");
      }

      const { project } = await projectRes.json();
      setUploadProgress(5);
      setUploadStatus("Uploading video...");

      // 2. Upload the video in pieces (works through tunnels with request size limits)
      try {
        await uploadVideoInChunks(project.id, selectedFile, (pct) => {
          setUploadProgress(5 + Math.round(pct * 0.85));
          if (pct === 100) setUploadStatus("Analyzing video with FFmpeg...");
        });
      } catch (uploadErr) {
        // Don't leave an empty project behind
        await fetch(`/api/projects/${project.id}`, { method: "DELETE" }).catch(() => {});
        throw uploadErr;
      }

      setUploadProgress(95);
      setUploadStatus("Finalizing studio workspace...");

      // Short delay for smooth progress
      setTimeout(() => {
        setIsModalOpen(false);
        router.push(`/editor/${project.id}`);
      }, 500);
    } catch (err: any) {
      setModalError(err.message || "An unexpected error occurred");
      setIsUploading(false);
    }
  };

  const openNewProject = () => {
    setNewTitle("");
    setSelectedFile(null);
    setModalError(null);
    setUploadProgress(0);
    setIsModalOpen(true);
  };

  const greeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  };

  const formatDuration = (seconds: number) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const filteredProjects = projects.filter((p) =>
    p.title.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-ink-900 text-paper">
      {/* Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-ink-600/80 bg-ink-900/80 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" title="About Vocalix Studio" className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-coral-500/10 border border-coral-500/30 text-coral-500 shadow-glow">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <span className="text-lg font-bold tracking-tight text-paper flex items-center gap-1.5">
                Vocalix <span className="text-xs px-2 py-0.5 rounded-full bg-coral-500/20 text-coral-500 font-semibold border border-coral-500/30">STUDIO</span>
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-4">
            {user && (
              <div className="flex items-center gap-3">
                {user.role === "ADMIN" && (
                  <Link
                    href="/admin"
                    className="flex items-center gap-1.5 rounded-lg border border-coral-300 bg-coral-50 px-3 py-1.5 text-xs font-semibold text-coral-700 hover:bg-coral-100 transition-colors"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Admin
                  </Link>
                )}
                <div className="flex items-center gap-2 rounded-lg bg-ink-700 border border-ink-600 px-3 py-1.5 text-xs text-paper">
                  <div className="h-2 w-2 rounded-full bg-coral-400 animate-pulse" />
                  <span>{user.name || user.email}</span>
                </div>
                <button
                  onClick={handleLogout}
                  title="Sign out"
                  className="flex h-9 w-9 items-center justify-center rounded-lg border border-ink-600 bg-ink-700 text-paper/75 hover:text-red-600 hover:border-red-500/30 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Home hero */}
        <section className="relative mb-8 overflow-hidden rounded-3xl bg-paper px-6 py-8 text-cream shadow-card sm:px-10 sm:py-10">
          <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-coral-400/40 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 left-1/3 h-56 w-56 rounded-full bg-coral-300/20 blur-3xl" />
          <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-medium text-cream/75">{greeting()},</p>
              <h1 className="mt-1 font-display text-3xl font-bold tracking-tight sm:text-4xl">
                {user?.name || user?.email?.split("@")[0] || "Creator"} 👋
              </h1>
              <p className="mt-2 max-w-md text-sm text-cream/80">
                {projects.length > 0
                  ? `You have ${projects.length} project${projects.length === 1 ? "" : "s"}. Pick up where you left off or start something new.`
                  : "Let's make your first reel. Upload a video and we'll write the captions for you."}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
            <button
              onClick={() => setIsGenerateOpen(true)}
              className="flex w-fit items-center gap-2 rounded-2xl border border-cream/40 bg-cream/10 px-6 py-3.5 text-sm font-bold text-cream transition-all hover:bg-cream/20 active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4" />
              Generate with AI
            </button>
            <button
              onClick={openNewProject}
              className="group flex w-fit items-center gap-2 rounded-2xl bg-coral-400 px-6 py-3.5 text-sm font-bold text-cream shadow-glow transition-all hover:bg-coral-300 active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              New Project
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </button>
            </div>
          </div>
        </section>

        {/* Quick start */}
        <section className="mb-10 grid gap-4 sm:grid-cols-3">
          {[
            { icon: Languages, title: "Auto captions", text: "Hindi, Hinglish or English, word-synced" },
            { icon: Wand2, title: "Hook & emojis", text: "Add a viral opener and emojis automatically" },
            { icon: Film, title: "Reels from long videos", text: "Find the best moments and cut short clips" },
          ].map(({ icon: Icon, title, text }) => (
            <button
              key={title}
              onClick={openNewProject}
              className="group flex items-start gap-3 rounded-2xl border border-ink-600 bg-ink-800 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-coral-400/50 hover:shadow-card"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-coral-50 text-coral-500 ring-1 ring-coral-200 transition-colors group-hover:bg-coral-400 group-hover:text-cream">
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-paper">{title}</div>
                <div className="mt-0.5 text-xs text-paper/65">{text}</div>
              </div>
            </button>
          ))}
        </section>

        {/* Actions Bar */}
        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-paper">Recent projects</h2>
            <p className="text-sm text-paper/75">Open a project to keep editing</p>
          </div>

          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-paper/60" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search projects..."
                className="w-48 sm:w-64 rounded-xl border border-ink-600 bg-ink-800 py-2 pl-9 pr-4 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none transition-colors"
              />
            </div>
          </div>
        </div>

        {/* Loading state */}
        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="flex flex-col items-center gap-3">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-coral-400 border-t-transparent" />
              <span className="text-sm text-paper/75">Loading your video projects...</span>
            </div>
          </div>
        ) : filteredProjects.length === 0 ? (
          /* Empty state */
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-600 bg-ink-800/40 p-12 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-coral-500/10 border border-coral-500/30 text-coral-500 mb-4">
              <FileVideo className="h-8 w-8" />
            </div>
            <h3 className="text-lg font-semibold text-paper">No projects found</h3>
            <p className="mt-1 max-w-sm text-sm text-paper/75">
              {searchQuery ? "No projects match your search query." : "Upload your first video to generate AI word-level captions and hook openers."}
            </p>
            {!searchQuery && (
              <button
                onClick={openNewProject}
                className="mt-6 flex items-center gap-2 rounded-xl bg-coral-400 px-5 py-2.5 text-sm font-semibold text-cream hover:bg-coral-300 transition-all shadow-glow"
              >
                <Plus className="h-4 w-4" />
                Upload First Video
              </button>
            )}
          </div>
        ) : (
          /* Projects Grid */
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
            {filteredProjects.map((project) => (
              <div
                key={project.id}
                onClick={() => router.push(`/editor/${project.id}`)}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-ink-600 bg-ink-800 hover:border-coral-500/50 hover:shadow-glow transition-all duration-300 cursor-pointer"
              >
                {/* Thumbnail container */}
                <div className="relative aspect-[9/16] w-full overflow-hidden bg-ink-950/80">
                  {project.thumbnailUrl ? (
                    <img
                      src={project.thumbnailUrl}
                      alt={project.title}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-ink-700 text-paper/45">
                      <FileVideo className="h-12 w-12" />
                    </div>
                  )}

                  {/* Gradient overlay */}
                  <div className="absolute inset-0 bg-gradient-to-t from-ink-800 via-transparent to-black/40" />

                  {/* Badges on preview */}
                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="rounded-md bg-black/60 backdrop-blur-md px-2 py-0.5 text-[10px] font-semibold text-coral-300 border border-coral-400/40">
                      {project.aspectRatio}
                    </span>
                    <span className="rounded-md bg-black/60 backdrop-blur-md px-2 py-0.5 text-[10px] font-semibold text-cream">
                      {project.status}
                    </span>
                  </div>

                  <div className="absolute top-3 right-3">
                    <button
                      onClick={(e) => handleDeleteProject(project.id, e)}
                      title="Delete project"
                      className="opacity-0 group-hover:opacity-100 flex h-7 w-7 items-center justify-center rounded-lg bg-black/70 text-cream/80 hover:text-red-400 hover:bg-black transition-all"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Duration pill */}
                  <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 text-xs font-mono text-cream backdrop-blur-md">
                    <Clock className="h-3 w-3 text-coral-500" />
                    <span>{formatDuration(project.duration)}</span>
                  </div>
                </div>

                {/* Details Footer */}
                <div className="p-4">
                  <h3 className="font-semibold text-paper line-clamp-1 group-hover:text-coral-500 transition-colors">
                    {project.title}
                  </h3>
                  <div className="mt-2 flex items-center justify-between text-xs text-paper/60">
                    <span>
                      {new Date(project.updatedAt).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </span>
                    <span className="flex items-center gap-1 text-coral-500 group-hover:translate-x-0.5 transition-transform font-medium">
                      Open Editor &rarr;
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <GenerateVideoModal
        open={isGenerateOpen}
        onClose={() => setIsGenerateOpen(false)}
        onGenerated={fetchSessionAndProjects}
      />

      {/* New Project Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-2xl border border-ink-600 bg-ink-800 p-6 shadow-2xl">
            <h2 className="text-xl font-bold text-paper mb-1">Create New Video Project</h2>
            <p className="text-xs text-paper/75 mb-6">Upload your video to begin automatic word-level transcription</p>

            {modalError && (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-600">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            <form onSubmit={handleCreateAndUpload} className="space-y-5">
              {/* Project Title */}
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-paper/75 mb-1.5">
                  Project Title
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. 1027 (1) Viral Clip"
                  className="w-full rounded-xl border border-ink-600 bg-ink-900 py-2.5 px-3.5 text-sm text-paper placeholder-paper/40 focus:border-coral-500 focus:outline-none transition-colors"
                />
              </div>

              {/* Video File Drop Zone */}
              <div>
                <label className="block text-xs font-medium uppercase tracking-wider text-paper/75 mb-1.5">
                  Video File (MP4, MOV, WebM, MKV - Up to 500MB)
                </label>
                <div
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragOver(true);
                  }}
                  onDragLeave={() => setIsDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) selectFile(file);
                  }}
                  className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-all ${
                    selectedFile || isDragOver
                      ? "border-coral-500/50 bg-coral-500/5"
                      : "border-ink-600 bg-ink-900 hover:border-coral-500/30"
                  }`}
                >
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files?.[0]) selectFile(e.target.files[0]);
                    }}
                  />

                  {selectedFile ? (
                    <div className="flex items-center gap-3 text-left">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-coral-500/20 text-coral-500">
                        <CheckCircle2 className="h-5 w-5" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-paper line-clamp-1">{selectedFile.name}</div>
                        <div className="text-xs text-paper/75">
                          {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <UploadCloud className="h-8 w-8 text-coral-500 mb-2" />
                      <span className="text-sm font-medium text-paper">Click or drag video here</span>
                      <span className="text-xs text-paper/60 mt-1">MP4, MOV, WebM, MKV accepted</span>
                    </>
                  )}
                </div>
                <p className="mt-2 text-[11px] text-paper/60">
                  The project uses your video&apos;s own aspect ratio (9:16, 16:9 or 1:1 is detected automatically).
                </p>
              </div>

              {/* Upload Progress */}
              {isUploading && (
                <div className="space-y-2">
                  <div className="flex justify-between text-xs text-paper/75">
                    <span>{uploadStatus}</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-ink-600">
                    <div
                      className="h-full bg-coral-400 transition-all duration-300"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Actions */}
              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={() => setIsModalOpen(false)}
                  className="rounded-xl border border-ink-600 px-4 py-2.5 text-sm font-medium text-paper hover:bg-ink-600 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading || !selectedFile}
                  className="flex items-center gap-2 rounded-xl bg-coral-400 px-5 py-2.5 text-sm font-semibold text-cream hover:bg-coral-300 disabled:opacity-50 transition-all shadow-glow"
                >
                  {isUploading ? "Uploading Video..." : "Create & Launch Editor"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
