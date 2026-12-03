"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  Video,
  Sparkles,
  Sliders,
  Type,
  Scissors,
  Music,
  Layers,
  Download,
  Undo2,
  Redo2,
  HelpCircle,
  Check,
  Eye,
  Film,
  FileText,
  Mic,
} from "lucide-react";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import WordsPanel from "./panels/WordsPanel";
import StylePanel from "./panels/StylePanel";
import AdjustPanel from "./panels/AdjustPanel";
import FontsPanel from "./panels/FontsPanel";
import VideoPanel from "./panels/VideoPanel";
import AudioPanel from "./panels/AudioPanel";
import SmartPanel from "./panels/SmartPanel";
import VideoPreview from "./VideoPreview";
import Timeline from "./Timeline";
import ExportModal from "./ExportModal";
import FullScriptModal from "./FullScriptModal";
import CaptioningWizard, { type WizardOptions } from "./CaptioningWizard";
import ReelAnalyzePanel from "./panels/ReelAnalyzePanel";
import VoicePanel from "./panels/VoicePanel";

interface EditorWorkspaceProps {
  initialProject: any;
}

const EMOJI_MAP: Record<string, string> = {
  money: "💰",
  rich: "🤑",
  fire: "🔥",
  rocket: "🚀",
  grow: "📈",
  viral: "⚡",
  video: "🎬",
  secret: "🤫",
  brain: "🧠",
  stop: "🛑",
  love: "❤️",
  win: "🏆",
  ai: "🤖",
  time: "⏳",
  excel: "📊",
};

function addEmojis(segments: any[]) {
  return segments.map((seg: any) => {
    const newWords = (seg.words || []).map((w: any) => {
      const cleanWord = (w.word || "").toLowerCase().replace(/[^a-z]/g, "");
      const emoji = EMOJI_MAP[cleanWord];
      if (emoji && !w.word.includes(emoji)) {
        return { ...w, word: `${w.word} ${emoji}` };
      }
      return w;
    });
    return {
      ...seg,
      words: newWords,
      text: newWords.map((w: any) => w.word).join(" "),
    };
  });
}

/**
 * The wizard's extras (emojis, hook) are applied in the browser once the
 * transcription finishes. They are remembered per project so they still apply
 * when the user closed the editor or went back while captions were generating.
 */
const pendingKey = (projectId: string) => `captionJob:${projectId}`;

function readPending(projectId: string): { jobId: string; options: WizardOptions } | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(pendingKey(projectId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writePending(projectId: string, value: { jobId: string; options: WizardOptions } | null) {
  try {
    if (value) window.localStorage.setItem(pendingKey(projectId), JSON.stringify(value));
    else window.localStorage.removeItem(pendingKey(projectId));
  } catch {
    // storage unavailable (private mode); extras just won't survive a reload
  }
}

export default function EditorWorkspace({ initialProject }: EditorWorkspaceProps) {
  const {
    initializeProject, projectTitle, aspectRatio, undo, redo, history, future, setIsPlaying, isWizardOpen, setIsWizardOpen, activeTab, setActiveTab, videoUrl, setIsPreviewMode,
  } = useEditorStore(
    useShallow((s) => ({
      initializeProject: s.initializeProject,
      projectTitle: s.projectTitle,
      aspectRatio: s.aspectRatio,
      undo: s.undo,
      redo: s.redo,
      history: s.history,
      future: s.future,
      setIsPlaying: s.setIsPlaying,
      isWizardOpen: s.isWizardOpen,
      setIsWizardOpen: s.setIsWizardOpen,
      activeTab: s.activeTab,
      setActiveTab: s.setActiveTab,
      videoUrl: s.videoUrl,
      setIsPreviewMode: s.setIsPreviewMode,
    }))
  );

  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isScriptOpen, setIsScriptOpen] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const router = useRouter();
  const resumeJobId: string | null = initialProject?.activeTranscriptionJobId ?? null;
  const [showWizard, setShowWizard] = useState<boolean>(() => {
    if (resumeJobId) return true;
    return initialProject?.captions?.length === 0 && Boolean(initialProject?.sourceVideo);
  });

  // Load the finished transcription into the editor, applying the wizard extras
  const applyTranscription = async (options?: WizardOptions) => {
    const projectId = initialProject.id;
    const res = await fetch(`/api/projects/${projectId}/captions`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      let newSegments = data.segments || [];
      if (options?.autoEmojis) newSegments = addEmojis(newSegments);
      // Fresh transcription: start a new undo history instead of letting
      // Ctrl+Z jump back to an empty caption list
      useEditorStore.setState({ segments: newSegments, history: [], future: [] });
    }
    if (options) {
      useEditorStore.getState().updateHook({
        enabled: options.hookOpener ?? false,
        snappyStart: options.snappyStart ?? true,
      });
    }
    useEditorStore.getState().saveToServer();
    writePending(projectId, null);
  };

  // Initialize store on project load
  useEffect(() => {
    initializeProject(initialProject);

    let cancelled = false;
    const projectId = initialProject.id;
    (async () => {
      // Captions that finished while the user was away (closed tab / went back)
      const pending = readPending(projectId);
      if (pending && !resumeJobId) {
        const jobRes = await fetch(`/api/jobs/${pending.jobId}`, { cache: "no-store" }).catch(() => null);
        const job = jobRes?.ok ? (await jobRes.json()).job : null;
        if (cancelled) return;
        if (job?.status === "COMPLETED") {
          await applyTranscription(pending.options);
          if (!cancelled) setShowWizard(false);
          return;
        }
        if (!job || job.status !== "PROCESSING") writePending(projectId, null);
      }

      // The page may have come from the browser's back/forward cache with an
      // old, caption-less copy of the project: re-read it from the server
      if (resumeJobId || useEditorStore.getState().segments.length > 0) return;
      const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" }).catch(() => null);
      if (!res?.ok || cancelled) return;
      const { project } = await res.json();
      if (!cancelled && project?.captions?.length > 0 && useEditorStore.getState().segments.length === 0) {
        initializeProject(project);
        setShowWizard(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialProject]);

  // Never lose the last edit: save immediately when leaving the editor or the tab
  useEffect(() => {
    const flush = () => {
      useEditorStore.getState().flushSave().catch(() => {});
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // Global hotkeys listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger shortcuts when typing in inputs/textareas
      const target = e.target as HTMLElement;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) || target.isContentEditable) return;

      if (e.code === "Space") {
        e.preventDefault();
        const { isPlaying } = useEditorStore.getState();
        setIsPlaying(!isPlaying);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        const { currentTime, setCurrentTime } = useEditorStore.getState();
        setCurrentTime(Math.max(0, currentTime - 1));
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        const { currentTime, setCurrentTime, duration } = useEditorStore.getState();
        setCurrentTime(Math.min(duration, currentTime + 1));
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyY") {
        e.preventDefault();
        redo();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const renderActivePanel = () => {
    switch (activeTab) {
      case "style":
        return <StylePanel />;
      case "fonts":
        return <FontsPanel />;
      case "adjust":
        return <AdjustPanel />;
      case "words":
        return <WordsPanel />;
      case "video":
        return <VideoPanel />;
      case "audio":
        return <AudioPanel />;
      case "smart":
        return <SmartPanel />;
      case "voice":
        return <VoicePanel />;
      case "reel":
        return <ReelAnalyzePanel projectId={initialProject.id} sourceVideo={initialProject.sourceVideo} />;
      default:
        return <WordsPanel />;
    }
  };

  if (showWizard || isWizardOpen) {
    return (
      <CaptioningWizard
        projectId={initialProject.id}
        projectTitle={projectTitle}
        sourceVideo={initialProject.sourceVideo}
        duration={initialProject.duration || 10}
        resumeJobId={resumeJobId}
        initialOptions={readPending(initialProject.id)?.options}
        onJobStarted={(jobId, options) => writePending(initialProject.id, { jobId, options })}
        onComplete={async (options) => {
          await applyTranscription(options);
          setShowWizard(false);
          setIsWizardOpen(false);
          setActiveTab("words");
        }}
        onCancel={() => {
          writePending(initialProject.id, null);
          setShowWizard(false);
          setIsWizardOpen(false);
        }}
        onLeave={() => {
          // Captions keep generating on the server; reopening the project resumes here
          setIsWizardOpen(false);
          router.push("/dashboard");
        }}
      />
    );
  }

  return (
    <div className="flex h-[100dvh] w-screen flex-col overflow-hidden bg-ink-900 text-paper select-none md:h-screen">
      {/* Top Navbar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-ink-600/80 bg-ink-800 px-2 z-40 md:gap-0 md:px-4">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <Link
            href="/dashboard"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ink-600 bg-ink-900 text-paper/75 hover:text-paper transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-semibold text-sm text-paper md:overflow-visible md:whitespace-normal">{projectTitle}</span>
            <span className="hidden rounded-md bg-ink-600 md:inline px-2 py-0.5 text-[10px] font-semibold text-coral-500 border border-coral-500/20">
              {aspectRatio}
            </span>
          </div>
        </div>

        {/* Center Actions: Undo / Redo */}
        <div className="flex shrink-0 items-center gap-0.5 md:gap-1.5">
          <button
            onClick={undo}
            disabled={history.length === 0}
            title="Undo (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-paper/75 hover:text-paper hover:bg-ink-600 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-paper/75 hover:text-paper hover:bg-ink-600 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setShowHelpModal(true)}
            title="Shortcuts & Help"
            className="hidden md:flex h-8 w-8 items-center justify-center rounded-lg text-paper/75 hover:text-paper hover:bg-ink-600"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>

        {/* Right Primary Action */}
        <div className="flex shrink-0 items-center gap-1.5 md:gap-3">
          <button
            onClick={() => setIsScriptOpen(true)}
            disabled={!videoUrl}
            title="Everything said in the video as one script (Hindi / Hinglish / English)"
            className="flex items-center gap-2 rounded-xl border border-ink-500 bg-ink-900 px-2.5 py-2 text-xs font-semibold text-paper hover:border-coral-500/50 hover:text-paper transition-all disabled:opacity-40 md:px-4 md:py-1.5"
          >
            <FileText className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Full Script</span>
          </button>
          <button
            onClick={() => setIsPreviewMode(true)}
            disabled={!videoUrl}
            title="Watch the video with captions full screen"
            className="flex items-center gap-2 rounded-xl border border-ink-500 bg-ink-900 px-2.5 py-2 text-xs font-semibold text-paper hover:border-coral-500/50 hover:text-paper transition-all disabled:opacity-40 md:px-4 md:py-1.5"
          >
            <Eye className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Preview</span>
          </button>
          <button
            onClick={() => setIsExportModalOpen(true)}
            className="flex items-center gap-2 rounded-xl bg-coral-400 px-3 py-2 text-xs font-semibold text-cream hover:bg-coral-300 transition-all shadow-glow active:scale-[0.98] md:px-4 md:py-1.5"
          >
            <Download className="h-3.5 w-3.5" />
            Export<span className="hidden md:inline"> &gt;</span>
          </button>
        </div>
      </header>

      {/* Editor Body */}
      {/* Phone: preview on top, panel below, tool bar at the bottom. md+: unchanged desktop layout */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
        {/* Left Vertical Icon Bar matching ClipCaption */}
        <aside className="order-3 flex w-full shrink-0 flex-row items-center gap-1 overflow-x-auto overflow-y-hidden border-t border-ink-600/80 bg-ink-900 px-2 py-1.5 z-30 md:order-none md:w-16 md:flex-col md:gap-3 md:overflow-y-auto md:overflow-x-hidden md:border-t-0 md:border-r md:px-0 md:py-3">
          {[
            { id: "style", label: "Style", icon: Sparkles },
            { id: "fonts", label: "Fonts", icon: Type },
            { id: "adjust", label: "Adjust", icon: Sliders },
            { id: "words", label: "Words", icon: Scissors },
            { id: "video", label: "Video", icon: Video },
            { id: "audio", label: "Audio", icon: Music },
            { id: "voice", label: "Voice", icon: Mic },
            { id: "smart", label: "Smart", icon: Layers },
            { id: "reel", label: "Reel", icon: Film },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`flex shrink-0 flex-col items-center gap-1 rounded-xl p-2 transition-all w-12 ${
                  isActive
                    ? "bg-coral-500/15 text-coral-500 border border-coral-500/30 shadow-glow"
                    : "text-paper/75 hover:bg-ink-700 hover:text-paper"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Left Drawer Panel */}
        <div className="order-2 min-h-0 w-full flex-1 border-t border-ink-600/80 bg-ink-800 overflow-hidden flex flex-col z-20 md:order-none md:w-80 md:flex-none md:shrink-0 md:border-t-0 md:border-r">
          {renderActivePanel()}
        </div>

        {/* Center Preview and Bottom Timeline Area */}
        <div className="order-1 flex h-[40dvh] shrink-0 flex-col overflow-hidden md:order-none md:h-auto md:flex-1 md:shrink">
          {/* Video Preview */}
          <VideoPreview />

          {/* Timeline (hidden on phones: the preview has its own play controls) */}
          <div className="hidden md:contents">
            <Timeline />
          </div>
        </div>
      </div>

      {/* Export Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
      />

      {/* Full Script Modal (read-only, captions untouched) */}
      <FullScriptModal isOpen={isScriptOpen} onClose={() => setIsScriptOpen(false)} />

      {/* Keyboard Shortcuts Modal */}
      {showHelpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-paper/30 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-ink-600 bg-ink-800 p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-paper mb-3">Editor Keyboard Shortcuts</h3>
            <div className="space-y-2 text-xs text-paper">
              <div className="flex justify-between py-1 border-b border-ink-600">
                <span>Play / Pause</span>
                <kbd className="rounded bg-ink-600 px-2 py-0.5 font-mono text-coral-500">Space</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-ink-600">
                <span>Step Forward / Backward</span>
                <kbd className="rounded bg-ink-600 px-2 py-0.5 font-mono text-coral-500">&larr; / &rarr;</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-ink-600">
                <span>Close full-screen preview</span>
                <kbd className="rounded bg-ink-600 px-2 py-0.5 font-mono text-coral-500">Esc</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-ink-600">
                <span>Undo</span>
                <kbd className="rounded bg-ink-600 px-2 py-0.5 font-mono text-coral-500">Ctrl + Z</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-ink-600">
                <span>Redo</span>
                <kbd className="rounded bg-ink-600 px-2 py-0.5 font-mono text-coral-500">Ctrl + Y</kbd>
              </div>
            </div>
            <button
              onClick={() => setShowHelpModal(false)}
              className="mt-4 w-full rounded-xl bg-ink-600 py-2 text-xs font-semibold text-paper hover:bg-ink-500"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
