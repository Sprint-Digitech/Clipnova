"use client";

import { useEditorStore } from "@/stores/useEditorStore";
import { Check } from "lucide-react";

const FONTS = [
  { id: "Outfit", name: "Outfit", sample: "VIBRANT CREATOR", style: "font-['Outfit']" },
  { id: "Montserrat", name: "Montserrat", sample: "POWER HOOKS", style: "font-['Montserrat']" },
  { id: "Anton", name: "Anton", sample: "CYBER BOLD", style: "font-['Anton']" },
  { id: "Bebas Neue", name: "Bebas Neue", sample: "ATTENTION GRABBER", style: "font-['Bebas_Neue']" },
  { id: "Inter", name: "Inter", sample: "Modern Minimalist", style: "font-['Inter']" },
];

export default function FontsPanel() {
  const { style, updateStyle, saveToServer } = useEditorStore();

  const handleSelectFont = (fontId: string) => {
    updateStyle({ fontFamily: fontId });
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-800/80 p-4">
        <h2 className="text-base font-bold text-white mb-1">Fonts</h2>
        <p className="text-xs text-slate-400">Choose typography for animated captions</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {FONTS.map((font) => {
          const isSelected = style.fontFamily === font.id;

          return (
            <div
              key={font.id}
              onClick={() => handleSelectFont(font.id)}
              className={`flex items-center justify-between rounded-xl border p-3.5 cursor-pointer transition-all ${
                isSelected
                  ? "border-cyan-400 bg-cyan-500/10 shadow-glow"
                  : "border-slate-800 bg-[#0B0F17] hover:border-slate-700"
              }`}
            >
              <div>
                <span className="text-xs font-semibold text-slate-400 block">{font.name}</span>
                <span
                  className="text-lg font-bold text-white mt-1 block"
                  style={{ fontFamily: font.id }}
                >
                  {font.sample}
                </span>
              </div>

              {isSelected && (
                <div className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-400 text-slate-950">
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
