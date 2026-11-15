"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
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
import CaptioningWizard from "./CaptioningWizard";

interface EditorWorkspaceProps {
  initialProject: any;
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
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showWizard, setShowWizard] = useState<boolean>(() => {
    return initialProject?.captions?.length === 0 && Boolean(initialProject?.sourceVideo);
  });

  // Initialize store on project load
  useEffect(() => {
    initializeProject(initialProject);
  }, [initialProject]);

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
        onComplete={async (options) => {
          const res = await fetch(`/api/projects/${initialProject.id}/captions`);
          if (res.ok) {
            const data = await res.json();
            let newSegments = data.segments || [];
            if (options?.autoEmojis) {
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
              newSegments = newSegments.map((seg: any) => {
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
            // Fresh transcription: start a new undo history instead of letting
            // Ctrl+Z jump back to an empty caption list
            useEditorStore.setState({ segments: newSegments, history: [], future: [] });
          }
          if (options) {
            useEditorStore.getState().updateHook({
              enabled: options.hookOpener ?? true,
              snappyStart: options.snappyStart ?? true,
            });
          }
          useEditorStore.getState().saveToServer();
          setShowWizard(false);
          setIsWizardOpen(false);
          setActiveTab("words");
        }}
        onCancel={() => {
          setShowWizard(false);
          setIsWizardOpen(false);
        }}
      />
    );
  }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-ink-900 text-paper select-none">
      {/* Top Navbar */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-stone-800/80 bg-ink-800 px-4 z-40">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-stone-800 bg-ink-900 text-stone-400 hover:text-paper transition-colors"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div className="flex items-center gap-2">
            <span className="font-semibold text-sm text-paper">{projectTitle}</span>
            <span className="rounded-md bg-stone-800 px-2 py-0.5 text-[10px] font-semibold text-gold-400 border border-gold-500/20">
              {aspectRatio}
            </span>
          </div>
        </div>

        {/* Center Actions: Undo / Redo */}
        <div className="flex items-center gap-1.5">
          <button
            onClick={undo}
            disabled={history.length === 0}
            title="Undo (Ctrl+Z)"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:text-paper hover:bg-stone-800 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <Undo2 className="h-4 w-4" />
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:text-paper hover:bg-stone-800 disabled:opacity-30 disabled:hover:bg-transparent"
          >
            <Redo2 className="h-4 w-4" />
          </button>
          <button
            onClick={() => setShowHelpModal(true)}
            title="Shortcuts & Help"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:text-paper hover:bg-stone-800"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
        </div>

        {/* Right Primary Action */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setIsPreviewMode(true)}
            disabled={!videoUrl}
            title="Watch the video with captions full screen"
            className="flex items-center gap-2 rounded-xl border border-stone-700 bg-ink-900 px-4 py-1.5 text-xs font-semibold text-stone-200 hover:border-gold-500/50 hover:text-paper transition-all disabled:opacity-40"
          >
            <Eye className="h-3.5 w-3.5" />
            Preview
          </button>
          <button
            onClick={() => setIsExportModalOpen(true)}
            className="flex items-center gap-2 rounded-xl bg-gold-400 px-4 py-1.5 text-xs font-semibold text-ink-950 hover:bg-gold-300 transition-all shadow-glow active:scale-[0.98]"
          >
            <Download className="h-3.5 w-3.5" />
            Export &gt;
          </button>
        </div>
      </header>

      {/* Editor Body */}
      <div className="flex flex-1 overflow-hidden">
        {/* Left Vertical Icon Bar matching ClipCaption */}
        <aside className="flex w-16 shrink-0 flex-col items-center gap-3 border-r border-stone-800/80 bg-ink-900 py-3 z-30">
          {[
            { id: "style", label: "Style", icon: Sparkles },
            { id: "fonts", label: "Fonts", icon: Type },
            { id: "adjust", label: "Adjust", icon: Sliders },
            { id: "words", label: "Words", icon: Scissors },
            { id: "video", label: "Video", icon: Video },
            { id: "audio", label: "Audio", icon: Music },
            { id: "smart", label: "Smart", icon: Layers },
          ].map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id as any)}
                className={`flex flex-col items-center gap-1 rounded-xl p-2 transition-all w-12 ${
                  isActive
                    ? "bg-gold-500/15 text-gold-400 border border-gold-500/30 shadow-glow"
                    : "text-stone-400 hover:bg-stone-900 hover:text-stone-200"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="text-[10px] font-medium">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Left Drawer Panel */}
        <div className="w-80 shrink-0 border-r border-stone-800/80 bg-ink-800 overflow-hidden flex flex-col z-20">
          {renderActivePanel()}
        </div>

        {/* Center Preview and Bottom Timeline Area */}
        <div className="flex flex-1 flex-col overflow-hidden">
          {/* Video Preview */}
          <VideoPreview />

          {/* Timeline */}
          <Timeline />
        </div>
      </div>

      {/* Export Modal */}
      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
      />

      {/* Keyboard Shortcuts Modal */}
      {showHelpModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-stone-800 bg-ink-800 p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-paper mb-3">Editor Keyboard Shortcuts</h3>
            <div className="space-y-2 text-xs text-stone-300">
              <div className="flex justify-between py-1 border-b border-stone-800">
                <span>Play / Pause</span>
                <kbd className="rounded bg-stone-800 px-2 py-0.5 font-mono text-gold-400">Space</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-stone-800">
                <span>Step Forward / Backward</span>
                <kbd className="rounded bg-stone-800 px-2 py-0.5 font-mono text-gold-400">&larr; / &rarr;</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-stone-800">
                <span>Close full-screen preview</span>
                <kbd className="rounded bg-stone-800 px-2 py-0.5 font-mono text-gold-400">Esc</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-stone-800">
                <span>Undo</span>
                <kbd className="rounded bg-stone-800 px-2 py-0.5 font-mono text-gold-400">Ctrl + Z</kbd>
              </div>
              <div className="flex justify-between py-1 border-b border-stone-800">
                <span>Redo</span>
                <kbd className="rounded bg-stone-800 px-2 py-0.5 font-mono text-gold-400">Ctrl + Y</kbd>
              </div>
            </div>
            <button
              onClick={() => setShowHelpModal(false)}
              className="mt-4 w-full rounded-xl bg-stone-800 py-2 text-xs font-semibold text-paper hover:bg-stone-700"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
