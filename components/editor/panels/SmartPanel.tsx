"use client";

import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Sparkles, Scissors, Smile, Check } from "lucide-react";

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

export default function SmartPanel() {
  const {
    segments, setSegments, saveToServer,
  } = useEditorStore(
    useShallow((s) => ({
      segments: s.segments,
      setSegments: s.setSegments,
      saveToServer: s.saveToServer,
    }))
  );
  const [emojisApplied, setEmojisApplied] = useState(false);

  const handleAutoEmojis = () => {
    const updated = segments.map((seg) => {
      const newWords = seg.words.map((w) => {
        const cleanWord = w.word.toLowerCase().replace(/[^a-z]/g, "");
        if (EMOJI_MAP[cleanWord] && !w.word.includes(EMOJI_MAP[cleanWord])) {
          return {
            ...w,
            word: `${w.word} ${EMOJI_MAP[cleanWord]}`,
          };
        }
        return w;
      });
      return {
        ...seg,
        words: newWords,
        text: newWords.map((w) => w.word).join(" "),
      };
    });

    setSegments(updated);
    setEmojisApplied(true);
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-stone-800/80 p-4">
        <h2 className="text-base font-bold text-paper mb-1">Smart AI</h2>
        <p className="text-xs text-stone-400">Automated optimizations for virality</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Emoji Suggestions Card */}
        <div className="rounded-2xl border border-stone-800 bg-ink-900 p-4 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gold-500/10 text-gold-400 border border-gold-500/20">
              <Smile className="h-4 w-4" />
            </div>
            <div>
              <span className="text-xs font-bold text-paper block">Auto Emoji Highlights</span>
              <span className="text-[10px] text-stone-400 block">
                Automatically attaches emojis to power words
              </span>
            </div>
          </div>

          <button
            onClick={handleAutoEmojis}
            disabled={emojisApplied || segments.length === 0}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gold-400 py-2.5 text-xs font-semibold text-ink-950 hover:bg-gold-300 disabled:opacity-50 transition-all shadow-glow"
          >
            {emojisApplied ? (
              <>
                <Check className="h-3.5 w-3.5 stroke-[3]" />
                Emojis Injected!
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Inject Smart Emojis
              </>
            )}
          </button>
        </div>

        {/* Silence Trimmer */}
        <div className="rounded-2xl border border-stone-800 bg-ink-900 p-4 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gold-500/10 text-gold-400 border border-gold-500/20">
              <Scissors className="h-4 w-4" />
            </div>
            <div>
              <span className="text-xs font-bold text-paper block">Silence Trimmer</span>
              <span className="text-[10px] text-stone-400 block">
                Keeps captions off silent stretches
              </span>
            </div>
          </div>

          <div className="text-[11px] text-stone-500">
            Voice Activity Detection (VAD) runs during transcription, so captions only cover spoken audio and
            lines break on pauses of 0.5s or more. The video itself is not trimmed.
          </div>
        </div>
      </div>
    </div>
  );
}
