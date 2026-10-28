"use client";

import { useState } from "react";
import { useEditorStore, defaultStyle } from "@/stores/useEditorStore";
import { RotateCcw } from "lucide-react";

export default function AdjustPanel() {
  const { style, updateStyle, saveToServer } = useEditorStore();
  const [scope, setScope] = useState<"all" | "current">("all");

  const handleReset = () => {
    updateStyle(defaultStyle);
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-slate-800/80 p-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-base font-bold text-white">Adjust</h2>
          <button
            onClick={handleReset}
            className="flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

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

      {/* Adjust Controls */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Overall Size */}
        <div>
          <div className="flex justify-between text-xs text-slate-300 mb-1.5 font-medium">
            <span>Overall size</span>
            <span className="font-mono text-cyan-400">{style.overallSize}%</span>
          </div>
          <input
            type="range"
            min="40"
            max="150"
            value={style.overallSize}
            onChange={(e) => {
              updateStyle({ overallSize: parseInt(e.target.value) });
              saveToServer();
            }}
            className="w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer"
          />
        </div>

        {/* Font Size */}
        <div>
          <div className="flex justify-between text-xs text-slate-300 mb-1.5 font-medium">
            <span>Font Size</span>
            <span className="font-mono text-cyan-400">{style.fontSize}px</span>
          </div>
          <input
            type="range"
            min="32"
            max="120"
            value={style.fontSize}
            onChange={(e) => {
              updateStyle({ fontSize: parseInt(e.target.value) });
              saveToServer();
            }}
            className="w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer"
          />
        </div>

        {/* Outline / Wire Width */}
        <div>
          <div className="flex justify-between text-xs text-slate-300 mb-1.5 font-medium">
            <span>Outline width</span>
            <span className="font-mono text-cyan-400">{style.outlineWidth}px</span>
          </div>
          <input
            type="range"
            min="0"
            max="20"
            value={style.outlineWidth}
            onChange={(e) => {
              updateStyle({ outlineWidth: parseInt(e.target.value) });
              saveToServer();
            }}
            className="w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer"
          />
        </div>

        {/* Text Case Selector */}
        <div>
          <span className="block text-xs text-slate-300 mb-1.5 font-medium">Text case</span>
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-[#0B0F17] p-1 border border-slate-800">
            {[
              { id: "auto", label: "Auto" },
              { id: "uppercase", label: "AA" },
              { id: "lowercase", label: "aa" },
              { id: "title", label: "Title" },
              { id: "sentence", label: "Sent" },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  updateStyle({ textCase: item.id as any });
                  saveToServer();
                }}
                className={`rounded-lg py-1 text-xs font-semibold transition-all ${
                  style.textCase === item.id
                    ? "bg-cyan-400 text-slate-950 shadow-glow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Color Controls */}
        <div className="space-y-3 pt-2 border-t border-slate-800">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-300">Base Text Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-500">{style.textColor}</span>
              <input
                type="color"
                value={style.textColor}
                onChange={(e) => {
                  updateStyle({ textColor: e.target.value });
                  saveToServer();
                }}
                className="h-7 w-7 rounded-lg border border-slate-700 bg-transparent cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-300">Active Highlight Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-500">{style.highlightColor}</span>
              <input
                type="color"
                value={style.highlightColor}
                onChange={(e) => {
                  updateStyle({ highlightColor: e.target.value });
                  saveToServer();
                }}
                className="h-7 w-7 rounded-lg border border-slate-700 bg-transparent cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-300">Outline Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-500">{style.outlineColor}</span>
              <input
                type="color"
                value={style.outlineColor}
                onChange={(e) => {
                  updateStyle({ outlineColor: e.target.value });
                  saveToServer();
                }}
                className="h-7 w-7 rounded-lg border border-slate-700 bg-transparent cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Words Per Line Selector */}
        <div className="pt-2 border-t border-slate-800">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-xs text-slate-300 font-medium">Words per line</span>
            <span className="text-xs font-mono text-cyan-400">{style.wordsPerLine}</span>
          </div>
          <div className="grid grid-cols-6 gap-1 rounded-xl bg-[#0B0F17] p-1 border border-slate-800">
            {[1, 2, 3, 4, 5, 6].map((num) => (
              <button
                key={num}
                onClick={() => {
                  updateStyle({ wordsPerLine: num });
                  saveToServer();
                }}
                className={`rounded-lg py-1 text-xs font-semibold transition-all ${
                  style.wordsPerLine === num
                    ? "bg-cyan-400 text-slate-950 shadow-glow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>

        {/* Alignment */}
        <div className="pt-2 border-t border-slate-800">
          <span className="block text-xs text-slate-300 mb-1.5 font-medium">Align</span>
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: "top", label: "Top", pos: 25 },
              { id: "center", label: "Centre", pos: 50 },
              { id: "bottom", label: "Bottom", pos: 75 },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => {
                  updateStyle({ align: item.id as any, positionY: item.pos });
                  saveToServer();
                }}
                className={`rounded-xl border py-2 text-xs font-semibold transition-all ${
                  style.align === item.id
                    ? "border-cyan-400 bg-cyan-500/10 text-cyan-400 shadow-glow"
                    : "border-slate-800 bg-[#0B0F17] text-slate-400 hover:text-white"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Position Y Slider */}
        <div>
          <div className="flex justify-between text-xs text-slate-300 mb-1.5 font-medium">
            <span>Vertical Position</span>
            <span className="font-mono text-cyan-400">{style.positionY}%</span>
          </div>
          <input
            type="range"
            min="10"
            max="90"
            value={style.positionY}
            onChange={(e) => {
              updateStyle({ positionY: parseInt(e.target.value) });
              saveToServer();
            }}
            className="w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer"
          />
        </div>

        <p className="text-[11px] text-slate-500 italic text-center pt-2">
          Drag the caption directly on the preview to reposition.
        </p>
      </div>
    </div>
  );
}
