"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ChevronRight,
  Copy,
  CornerDownLeft,
  Download,
  Film,
  Flag,
  FolderInput,
  FolderMinus,
  FolderPlus,
  Heart,
  ImageIcon,
  Pencil,
  Plus,
  Share2,
  Trash2,
  Youtube,
} from "lucide-react";

export type MediaAction =
  | "favorite"
  | "reuse"
  | "addToPrompt"
  | "downloadVideo"
  | "downloadFrame"
  | "copy"
  | "rename"
  | "share"
  | "trash";

interface Props {
  /** Where the ⋮ button is (viewport coordinates); the menu opens below it, kept on screen. */
  anchor: { x: number; y: number };
  favorite: boolean;
  hasVideo: boolean;
  hasFrame: boolean;
  onAction: (action: MediaAction) => void;
  onClose: () => void;
  /** AI Studio projects the video can be moved to, and the one it is in now. */
  projects?: { id: string; name: string }[];
  currentProjectId?: string | null;
  /** Move into a project id, "new" for a new project, or null to take it out of its project. */
  onMove?: (target: string | "new" | null) => void;
}

/** Flow-style "More" menu for a media tile. Items the app cannot do yet are shown disabled. */
export default function MediaMenu({ anchor, favorite, hasVideo, hasFrame, onAction, onClose, projects = [], currentProjectId = null, onMove }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchor.x, top: anchor.y });
  const [sub, setSub] = useState<"download" | "scene" | "move" | null>(null);

  // Keep the menu inside the window
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(anchor.x - width, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(anchor.y + 8, window.innerHeight - height - 8)),
    });
  }, [anchor.x, anchor.y]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  const act = (a: MediaAction) => {
    onAction(a);
    onClose();
  };

  const item = (
    Icon: any,
    label: string,
    onClick?: () => void,
    opts: { danger?: boolean; arrow?: boolean; soon?: boolean; filled?: boolean } = {}
  ) => (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      title={opts.soon ? "Coming soon" : undefined}
      className={`flex w-full items-center gap-4 rounded-xl px-4 py-2.5 text-left text-[15px] transition-colors ${
        opts.danger ? "text-red-600 hover:bg-red-500/10" : "text-paper hover:bg-ink-600/60"
      } disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent`}
    >
      <Icon className={`h-5 w-5 shrink-0 ${opts.filled ? "fill-current text-coral-500" : ""}`} />
      <span className="flex-1">{label}</span>
      {opts.soon && <span className="rounded-md bg-ink-600 px-1.5 py-0.5 text-[10px] font-semibold">Soon</span>}
      {opts.arrow && <ChevronRight className="h-4 w-4 text-paper/60" />}
    </button>
  );

  const divider = <div className="my-1.5 h-px bg-ink-600" />;

  return (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-[60] w-[270px] rounded-[22px] border border-ink-600 bg-ink-800 p-1.5 shadow-card"
      onClick={(e) => e.stopPropagation()}
    >
      {item(Heart, favorite ? "Unfavorite" : "Favorite", () => act("favorite"), { filled: favorite })}
      {item(CornerDownLeft, "Reuse prompt", () => act("reuse"))}
      {divider}
      <div className="relative" onMouseEnter={() => setSub("scene")} onMouseLeave={() => setSub(null)}>
        {item(Film, "Add to scene", undefined, { arrow: true, soon: true })}
      </div>
      {divider}
      {item(Plus, "Add to prompt", hasFrame ? () => act("addToPrompt") : undefined)}
      <div className="relative" onMouseEnter={() => setSub("download")} onMouseLeave={() => setSub(null)}>
        {item(Download, "Download", hasVideo || hasFrame ? () => setSub(sub === "download" ? null : "download") : undefined, {
          arrow: true,
        })}
        {sub === "download" && (
          <div className="absolute right-full top-0 mr-1 w-[200px] rounded-[18px] border border-ink-600 bg-ink-800 p-1.5 shadow-card">
            {item(Film, "Video (MP4)", hasVideo ? () => act("downloadVideo") : undefined)}
            {item(ImageIcon, "Frame (JPG)", hasFrame ? () => act("downloadFrame") : undefined)}
          </div>
        )}
      </div>
      {onMove && (
        <div className="relative" onMouseEnter={() => setSub("move")} onMouseLeave={() => setSub(null)}>
          {item(FolderInput, "Move to project", () => setSub(sub === "move" ? null : "move"), { arrow: true })}
          {sub === "move" && (
            <div className="absolute right-full top-0 mr-1 max-h-[320px] w-[230px] overflow-y-auto rounded-[18px] border border-ink-600 bg-ink-800 p-1.5 shadow-card">
              {item(FolderPlus, "New project…", () => {
                onMove("new");
                onClose();
              })}
              {projects
                .filter((p) => p.id !== currentProjectId)
                .map((p) => (
                  <div key={p.id}>
                    {item(FolderInput, p.name, () => {
                      onMove(p.id);
                      onClose();
                    })}
                  </div>
                ))}
              {currentProjectId &&
                item(FolderMinus, "Remove from project", () => {
                  onMove(null);
                  onClose();
                })}
            </div>
          )}
        </div>
      )}
      {item(Copy, "Copy", hasVideo ? () => act("copy") : undefined)}
      {item(Pencil, "Rename", () => act("rename"))}
      {item(Share2, "Share", hasVideo ? () => act("share") : undefined)}
      {item(Youtube, "Publish to YouTube", undefined, { soon: true })}
      {divider}
      {item(ImageIcon, "Set project cover", undefined, { soon: true })}
      {divider}
      {item(Flag, "Flag output", undefined, { soon: true })}
      {divider}
      {item(Trash2, "Move to trash", () => act("trash"), { danger: true })}
    </div>
  );
}
