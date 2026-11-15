"use client";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Check } from "lucide-react";
import { captionFontWeight } from "@/lib/captionLayout";

const FONTS = [
  { id: "Outfit", name: "Outfit", sample: "VIBRANT CREATOR", category: "Geometric Sans" },
  { id: "Montserrat", name: "Montserrat", sample: "POWER HOOKS", category: "Punchy Editorial" },
  { id: "Anton", name: "Anton", sample: "CYBER BOLD", category: "Heavy Impact" },
  { id: "Bebas Neue", name: "Bebas Neue", sample: "ATTENTION GRABBER", category: "Tall Condensed" },
  { id: "Inter", name: "Inter", sample: "Modern Minimalist", category: "Clean UI Sans" },
  { id: "Permanent Marker", name: "Permanent Marker", sample: "VIRAL STREET", category: "Handwritten Marker" },
  { id: "Poppins", name: "Poppins", sample: "STOP SCROLLING", category: "Friendly Geometric" },
  { id: "Kanit", name: "Kanit", sample: "GAME CHANGER", category: "Sporty Sans" },
  { id: "Hind", name: "Hind", sample: "बात पक्की है", category: "Hindi + Latin" },
  { id: "Archivo Black", name: "Archivo Black", sample: "NO EXCUSES", category: "Ultra Heavy" },
  { id: "Bangers", name: "Bangers", sample: "BOOM! POW!", category: "Comic Book" },
  { id: "Luckiest Guy", name: "Luckiest Guy", sample: "SO FUNNY", category: "Playful Cartoon" },
  { id: "Bungee", name: "Bungee", sample: "LEVEL UP", category: "Urban Signage" },
  { id: "Righteous", name: "Righteous", sample: "RETRO WAVE", category: "Retro Rounded" },
  { id: "Black Ops One", name: "Black Ops One", sample: "MISSION ON", category: "Military Stencil" },
  { id: "Titan One", name: "Titan One", sample: "BIG MOOD", category: "Chunky Rounded" },
  { id: "Alfa Slab One", name: "Alfa Slab One", sample: "BREAKING NEWS", category: "Heavy Slab" },
  { id: "Pacifico", name: "Pacifico", sample: "Good Vibes", category: "Brush Script" },
  { id: "Lobster", name: "Lobster", sample: "Weekend Mood", category: "Bold Script" },
  { id: "Press Start 2P", name: "Press Start 2P", sample: "GAME OVER", category: "8-bit Pixel" },
];

export default function FontsPanel() {
  const {
    style, updateStyle, styleScope, setStyleScope, saveToServer, activeSegmentId, segments,
  } = useEditorStore(
    useShallow((s) => ({
      style: s.style,
      updateStyle: s.updateStyle,
      styleScope: s.styleScope,
      setStyleScope: s.setStyleScope,
      saveToServer: s.saveToServer,
      activeSegmentId: s.activeSegmentId,
      segments: s.segments,
    }))
  );

  const activeSegment = segments.find((s) => s.id === activeSegmentId);
  const effectiveFont =
    styleScope === "current" && activeSegment?.styleOverrides?.fontFamily
      ? activeSegment.styleOverrides.fontFamily
      : style.fontFamily;

  const handleSelectFont = (fontId: string) => {
    updateStyle({ fontFamily: fontId });
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-stone-800/80 p-4">
        <h2 className="text-base font-bold text-paper mb-2">Fonts</h2>
        <div className="flex rounded-xl bg-ink-900 p-1 border border-stone-800">
          <button
            onClick={() => setStyleScope("all")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              styleScope === "all"
                ? "bg-gold-500/20 text-gold-400 border border-gold-500/30"
                : "text-stone-400 hover:text-paper"
            }`}
          >
            All captions
          </button>
          <button
            onClick={() => setStyleScope("current")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              styleScope === "current"
                ? "bg-gold-500/20 text-gold-400 border border-gold-500/30"
                : "text-stone-400 hover:text-paper"
            }`}
          >
            Just this one
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {FONTS.map((font) => {
          const isSelected = effectiveFont === font.id;

          return (
            <div
              key={font.id}
              onClick={() => handleSelectFont(font.id)}
              className={`flex items-center justify-between rounded-xl border p-3.5 cursor-pointer transition-all ${
                isSelected
                  ? "border-gold-400 bg-gold-500/10 shadow-glow"
                  : "border-stone-800 bg-ink-900 hover:border-stone-700"
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-stone-300">{font.name}</span>
                  <span className="text-[10px] text-stone-500 rounded bg-stone-800/60 px-1.5 py-0.5">
                    {font.category}
                  </span>
                </div>
                <span
                  className="text-lg font-bold text-paper mt-1 block"
                  style={{ fontFamily: font.id, fontWeight: captionFontWeight(font.id) }}
                >
                  {font.sample}
                </span>
              </div>

              {isSelected && (
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-gold-400 text-ink-950">
                  <Check className="h-3.5 w-3.5 stroke-[3]" />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
