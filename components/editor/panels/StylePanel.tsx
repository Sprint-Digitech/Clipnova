"use client";

import { useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
import { Sparkles, Check } from "lucide-react";

interface StylePreset {
  id: string;
  name: string;
  fontFamily: string;
  textColor: string;
  highlightColor: string;
  outlineColor: string;
  outlineWidth: number;
  textCase: "auto" | "uppercase" | "lowercase" | "title" | "sentence";
  description: string;
  previewBg: string;
}

const PRESETS: StylePreset[] = [
  {
    id: "outline_depth",
    name: "Outline Depth",
    fontFamily: "Outfit",
    textColor: "#FFFFFF",
    highlightColor: "#00F5D4",
    outlineColor: "#000000",
    outlineWidth: 8,
    textCase: "uppercase",
    description: "Bold cinematic outline with high-contrast active word glow.",
    previewBg: "from-cyan-900/40 to-slate-950",
  },
  {
    id: "editorial_depth",
    name: "Editorial Depth",
    fontFamily: "Montserrat",
    textColor: "#FACC15",
    highlightColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidth: 6,
    textCase: "uppercase",
    description: "Viral yellow-to-white subtitle style popularized by Alex Hormozi.",
    previewBg: "from-yellow-900/40 to-slate-950",
  },
  {
    id: "pixel_depth",
    name: "Pixel Depth",
    fontFamily: "Anton",
    textColor: "#FF2E93",
    highlightColor: "#00F5D4",
    outlineColor: "#120024",
    outlineWidth: 10,
    textCase: "uppercase",
    description: "Punchy cyber/gaming style with neon cyan highlight.",
    previewBg: "from-pink-900/40 to-slate-950",
  },
  {
    id: "flank",
    name: "Flank Minimal",
    fontFamily: "Inter",
    textColor: "#F8FAFC",
    highlightColor: "#38BDF8",
    outlineColor: "#0F172A",
    outlineWidth: 4,
    textCase: "auto",
    description: "Sleek, modern minimalist look for talking-head reels.",
    previewBg: "from-blue-900/40 to-slate-950",
  },
  {
    id: "neon_vibes",
    name: "Neon Glow",
    fontFamily: "Bebas Neue",
    textColor: "#A855F7",
    highlightColor: "#F43F5E",
    outlineColor: "#000000",
    outlineWidth: 8,
    textCase: "uppercase",
    description: "Electric pink & purple glow with strong outline.",
    previewBg: "from-purple-900/40 to-slate-950",
  },
];

export default function StylePanel() {
  const { style, updateStyle, saveToServer } = useEditorStore();
  const [scope, setScope] = useState<"all" | "current">("all");

  const handleSelectPreset = (preset: StylePreset) => {
    updateStyle({
      preset: preset.id,
      fontFamily: preset.fontFamily,
      textColor: preset.textColor,
      highlightColor: preset.highlightColor,
      outlineColor: preset.outlineColor,
      outlineWidth: preset.outlineWidth,
      textCase: preset.textCase,
    });
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-slate-800/80 p-4">
        <h2 className="text-base font-bold text-white mb-2">Style</h2>
        <div className="flex rounded-xl bg-[#0B0F17] p-1 border border-slate-800">
          <button
            onClick={() => setScope("all")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              scope === "all"
                ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            All captions
          </button>
          <button
            onClick={() => setScope("current")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              scope === "current"
                ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Just this one
          </button>
        </div>
      </div>

      {/* Preset Cards Grid */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 mb-2">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          <span>AI Caption Styles</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {PRESETS.map((preset) => {
            const isSelected = style.preset === preset.id;

            return (
              <div
                key={preset.id}
                onClick={() => handleSelectPreset(preset)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border cursor-pointer transition-all ${
                  isSelected
                    ? "border-cyan-400 bg-[#162030] shadow-glow"
                    : "border-slate-800 bg-[#0B0F17] hover:border-slate-700"
                }`}
              >
                {/* Visual Typography Mockup Preview */}
                <div
                  className={`flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br ${preset.previewBg} p-2 relative overflow-hidden`}
                >
                  <div
                    className="text-center font-bold leading-tight"
                    style={{
                      fontFamily: preset.fontFamily,
                      color: preset.textColor,
                      textShadow: `0 0 10px ${preset.outlineColor}, 0 0 5px ${preset.outlineColor}`,
                    }}
                  >
                    <span style={{ color: preset.highlightColor }}>CREATIVE</span>
                    <br />
                    <span>FLOW</span>
                  </div>

                  {isSelected && (
                    <div className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-cyan-400 text-slate-950">
                      <Check className="h-3 w-3 stroke-[3]" />
                    </div>
                  )}
                </div>

                <div className="p-2.5">
                  <div className="text-xs font-bold text-white group-hover:text-cyan-400 transition-colors">
                    {preset.name}
                  </div>
                  <div className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                    {preset.fontFamily}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
