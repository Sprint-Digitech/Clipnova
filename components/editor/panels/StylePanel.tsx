"use client";

import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Sparkles, Check } from "lucide-react";
import { captionFontWeight } from "@/lib/captionLayout";

interface StylePreset {
  id: string;
  name: string;
  fontFamily: string;
  textColor: string;
  highlightColor: string;
  outlineColor: string;
  outlineWidth: number;
  bgBoxColor?: string;
  bgBoxOpacity?: number;
  textCase: "auto" | "uppercase" | "lowercase" | "title" | "sentence";
  description: string;
  previewBg: string;
}

const PRESETS: StylePreset[] = [
  // Two-colour combos (black/white, red/white, red/black), each both ways round
  {
    id: "black_white",
    name: "Black & White",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#FFFFFF",
    highlightColor: "#FFFFFF", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#000000",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "White text with a bold black outline. Works for Hindi too.",
    previewBg: "from-ink-600/60 to-[#0E1F1D]",
  },
  {
    id: "white_black",
    name: "White & Black",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#000000",
    highlightColor: "#000000", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#FFFFFF",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Black text with a bold white outline. Works for Hindi too.",
    previewBg: "from-ink-500/60 to-[#0E1F1D]",
  },
  {
    id: "red_white",
    name: "Red & White",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#FFFFFF",
    highlightColor: "#FFFFFF", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#DC2626",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "White text with a bold red outline. Works for Hindi too.",
    previewBg: "from-red-900/50 to-[#0E1F1D]",
  },
  {
    id: "white_red",
    name: "White & Red",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#DC2626",
    highlightColor: "#DC2626", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#FFFFFF",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Red text with a bold white outline. Works for Hindi too.",
    previewBg: "from-red-950/50 to-[#0E1F1D]",
  },
  {
    id: "red_black",
    name: "Red & Black",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#DC2626",
    highlightColor: "#DC2626", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#000000",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Red text with a bold black outline. Works for Hindi too.",
    previewBg: "from-red-900/40 to-[#0E1F1D]",
  },
  {
    id: "black_red",
    name: "Black & Red",
    fontFamily: "Poppins", // has Hindi (Devanagari) letters too
    textColor: "#000000",
    highlightColor: "#000000", // two colours only; the active word colour can be changed in Adjust
    outlineColor: "#DC2626",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Black text with a bold red outline. Works for Hindi too.",
    previewBg: "from-red-950/60 to-[#0E1F1D]",
  },
  {
    id: "editorial_depth",
    name: "Editorial Depth",
    fontFamily: "Montserrat",
    textColor: "#FACC15",
    highlightColor: "#FFFFFF",
    outlineColor: "#000000",
    outlineWidth: 6,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Viral yellow-to-white subtitle style popularized by Alex Hormozi.",
    previewBg: "from-yellow-900/40 to-[#0E1F1D]",
  },
  {
    id: "outline_depth",
    name: "Outline Depth",
    fontFamily: "Outfit",
    textColor: "#FFFFFF",
    highlightColor: "#00F5D4",
    outlineColor: "#000000",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Bold cinematic outline with high-contrast active word glow.",
    previewBg: "from-coral-900/40 to-[#0E1F1D]",
  },
  {
    id: "pixel_depth",
    name: "Pixel Depth",
    fontFamily: "Anton",
    textColor: "#FF2E93",
    highlightColor: "#00F5D4",
    outlineColor: "#120024",
    outlineWidth: 10,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Punchy cyber/gaming style with neon cyan highlight.",
    previewBg: "from-pink-900/40 to-[#0E1F1D]",
  },
  {
    id: "flank",
    name: "Flank",
    fontFamily: "Inter",
    textColor: "#F8FAFC",
    highlightColor: "#38BDF8",
    outlineColor: "#0F172A",
    outlineWidth: 4,
    bgBoxOpacity: 0,
    textCase: "auto",
    description: "Sleek, modern minimalist look for talking-head reels.",
    previewBg: "from-blue-900/40 to-[#0E1F1D]",
  },
  {
    id: "punchy",
    name: "Punchy",
    fontFamily: "Bebas Neue",
    textColor: "#FF7A00",
    highlightColor: "#FFFF00",
    outlineColor: "#000000",
    outlineWidth: 9,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "High-voltage energetic display captions with explosive color contrast.",
    previewBg: "from-amber-900/40 to-[#0E1F1D]",
  },
  {
    id: "minimalist",
    name: "Minimalist",
    fontFamily: "Inter",
    textColor: "#FFFFFF",
    highlightColor: "#60A5FA",
    outlineColor: "#000000",
    outlineWidth: 2,
    bgBoxColor: "#000000",
    bgBoxOpacity: 75,
    textCase: "sentence",
    description: "Clean dark semi-transparent box with crisp white sentence-case typography.",
    previewBg: "from-ink-600/60 to-[#0E1F1D]",
  },
  {
    id: "neon_glow",
    name: "Neon Glow",
    fontFamily: "Permanent Marker",
    textColor: "#E879F9",
    highlightColor: "#22D3EE",
    outlineColor: "#3B0764",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Electric pink & cyan street-marker glow with deep purple outline.",
    previewBg: "from-purple-900/40 to-[#0E1F1D]",
  },
  {
    id: "beast_mode",
    name: "Beast Mode",
    fontFamily: "Luckiest Guy",
    textColor: "#FFFFFF",
    highlightColor: "#22C55E",
    outlineColor: "#000000",
    outlineWidth: 10,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Chunky cartoon captions with a loud green active word.",
    previewBg: "from-green-900/40 to-[#0E1F1D]",
  },
  {
    id: "comic_pop",
    name: "Comic Pop",
    fontFamily: "Bangers",
    textColor: "#FDE047",
    highlightColor: "#EF4444",
    outlineColor: "#000000",
    outlineWidth: 9,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Comic-book yellow with red punch words for funny edits.",
    previewBg: "from-red-900/40 to-[#0E1F1D]",
  },
  {
    id: "clean_pro",
    name: "Clean Pro",
    fontFamily: "Poppins",
    textColor: "#FFFFFF",
    highlightColor: "#FACC15",
    outlineColor: "#000000",
    outlineWidth: 5,
    bgBoxOpacity: 0,
    textCase: "auto",
    description: "Friendly, polished look for podcasts and explainers.",
    previewBg: "from-yellow-900/30 to-[#0E1F1D]",
  },
  {
    id: "hindi_bold",
    name: "Desi Bold",
    fontFamily: "Hind",
    textColor: "#FFFFFF",
    highlightColor: "#FB923C",
    outlineColor: "#000000",
    outlineWidth: 6,
    bgBoxOpacity: 0,
    textCase: "auto",
    description: "Built for Hindi/Hinglish — renders Devanagari and Latin cleanly.",
    previewBg: "from-orange-900/40 to-[#0E1F1D]",
  },
  {
    id: "sports_hype",
    name: "Sports Hype",
    fontFamily: "Kanit",
    textColor: "#FFFFFF",
    highlightColor: "#F43F5E",
    outlineColor: "#0F172A",
    outlineWidth: 7,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Fast, sporty uppercase with a hot red highlight.",
    previewBg: "from-rose-900/40 to-[#0E1F1D]",
  },
  {
    id: "heavy_hitter",
    name: "Heavy Hitter",
    fontFamily: "Archivo Black",
    textColor: "#FFFFFF",
    highlightColor: "#A3E635",
    outlineColor: "#000000",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Ultra-heavy motivational captions with lime pop.",
    previewBg: "from-lime-900/40 to-[#0E1F1D]",
  },
  {
    id: "street_sign",
    name: "Street Sign",
    fontFamily: "Bungee",
    textColor: "#FDE047",
    highlightColor: "#FFFFFF",
    outlineColor: "#1E1B4B",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Urban signage vibe with indigo outline.",
    previewBg: "from-indigo-900/40 to-[#0E1F1D]",
  },
  {
    id: "retro_80s",
    name: "Retro 80s",
    fontFamily: "Righteous",
    textColor: "#F472B6",
    highlightColor: "#FDE68A",
    outlineColor: "#4C1D95",
    outlineWidth: 7,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Synthwave pink with warm gold active words.",
    previewBg: "from-fuchsia-900/40 to-[#0E1F1D]",
  },
  {
    id: "tactical",
    name: "Tactical",
    fontFamily: "Black Ops One",
    textColor: "#D9F99D",
    highlightColor: "#FACC15",
    outlineColor: "#1A2E05",
    outlineWidth: 7,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Military stencil for gaming and action clips.",
    previewBg: "from-emerald-900/40 to-[#0E1F1D]",
  },
  {
    id: "bubble_gum",
    name: "Bubble Gum",
    fontFamily: "Titan One",
    textColor: "#FFFFFF",
    highlightColor: "#F472B6",
    outlineColor: "#831843",
    outlineWidth: 8,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "Soft, rounded and cute — great for lifestyle reels.",
    previewBg: "from-pink-900/40 to-[#0E1F1D]",
  },
  {
    id: "news_flash",
    name: "News Flash",
    fontFamily: "Alfa Slab One",
    textColor: "#FFFFFF",
    highlightColor: "#FACC15",
    outlineColor: "#000000",
    outlineWidth: 2,
    bgBoxColor: "#B91C1C",
    bgBoxOpacity: 90,
    textCase: "uppercase",
    description: "Breaking-news slab type on a solid red box.",
    previewBg: "from-red-950/60 to-[#0E1F1D]",
  },
  {
    id: "sunset_script",
    name: "Sunset Script",
    fontFamily: "Pacifico",
    textColor: "#FFFFFF",
    highlightColor: "#FDBA74",
    outlineColor: "#7C2D12",
    outlineWidth: 6,
    bgBoxOpacity: 0,
    textCase: "auto",
    description: "Relaxed brush script for travel and vlog content.",
    previewBg: "from-orange-900/40 to-[#0E1F1D]",
  },
  {
    id: "arcade",
    name: "Arcade",
    fontFamily: "Press Start 2P",
    textColor: "#4ADE80",
    highlightColor: "#F0ABFC",
    outlineColor: "#000000",
    outlineWidth: 6,
    bgBoxOpacity: 0,
    textCase: "uppercase",
    description: "8-bit pixel captions for retro gaming edits.",
    previewBg: "from-green-950/60 to-[#0E1F1D]",
  },
];

export default function StylePanel() {
  const {
    style, styleScope, setStyleScope, applyPreset, saveToServer, activeSegmentId, segments,
  } = useEditorStore(
    useShallow((s) => ({
      style: s.style,
      styleScope: s.styleScope,
      setStyleScope: s.setStyleScope,
      applyPreset: s.applyPreset,
      saveToServer: s.saveToServer,
      activeSegmentId: s.activeSegmentId,
      segments: s.segments,
    }))
  );

  const activeSegment = segments.find((s) => s.id === activeSegmentId);
  const effectivePreset =
    styleScope === "current" && activeSegment?.styleOverrides?.preset
      ? activeSegment.styleOverrides.preset
      : style.preset;

  const handleSelectPreset = (preset: StylePreset) => {
    applyPreset(preset.id, {
      fontFamily: preset.fontFamily,
      textColor: preset.textColor,
      highlightColor: preset.highlightColor,
      outlineColor: preset.outlineColor,
      outlineWidth: preset.outlineWidth,
      bgBoxColor: preset.bgBoxColor,
      bgBoxOpacity: preset.bgBoxOpacity ?? 0,
      textCase: preset.textCase,
    });
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-ink-600/80 p-4">
        <h2 className="text-base font-bold text-paper mb-2">Style</h2>
        <div className="flex rounded-xl bg-ink-900 p-1 border border-ink-600">
          <button
            onClick={() => setStyleScope("all")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              styleScope === "all"
                ? "bg-coral-500/20 text-coral-500 border border-coral-500/30"
                : "text-paper/75 hover:text-paper"
            }`}
          >
            All captions
          </button>
          <button
            onClick={() => setStyleScope("current")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              styleScope === "current"
                ? "bg-coral-500/20 text-coral-500 border border-coral-500/30"
                : "text-paper/75 hover:text-paper"
            }`}
          >
            Just this one
          </button>
        </div>
      </div>

      {/* Preset Cards Grid */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-paper/75 flex items-center gap-1.5 mb-2">
          <Sparkles className="h-3.5 w-3.5 text-coral-500" />
          <span>AI Caption Styles</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {PRESETS.map((preset) => {
            const isSelected = effectivePreset === preset.id;

            return (
              <div
                key={preset.id}
                onClick={() => handleSelectPreset(preset)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border cursor-pointer transition-all ${
                  isSelected
                    ? "border-coral-400 bg-ink-700 shadow-glow"
                    : "border-ink-600 bg-ink-900 hover:border-ink-500"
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
                      fontWeight: captionFontWeight(preset.fontFamily),
                      color: preset.textColor,
                      textShadow: `0 0 10px ${preset.outlineColor}, 0 0 5px ${preset.outlineColor}`,
                    }}
                  >
                    <span style={{ color: preset.highlightColor }}>CREATIVE</span>
                    <br />
                    <span>FLOW</span>
                  </div>

                  {isSelected && (
                    <div className="absolute top-2 right-2 flex h-5 w-5 items-center justify-center rounded-full bg-coral-400 text-cream">
                      <Check className="h-3 w-3 stroke-[3]" />
                    </div>
                  )}
                </div>

                <div className="p-2.5">
                  <div className="text-xs font-bold text-paper group-hover:text-coral-500 transition-colors">
                    {preset.name}
                  </div>
                  <div className="text-[10px] text-paper/60 line-clamp-1 mt-0.5">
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
