"use client";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore, defaultStyle } from "@/stores/useEditorStore";
import { RotateCcw } from "lucide-react";

export default function AdjustPanel() {
  const {
    style, updateStyle, styleScope, setStyleScope, reflowWordsPerLine, saveToServer, activeSegmentId, segments,
  } = useEditorStore(
    useShallow((s) => ({
      style: s.style,
      updateStyle: s.updateStyle,
      styleScope: s.styleScope,
      setStyleScope: s.setStyleScope,
      reflowWordsPerLine: s.reflowWordsPerLine,
      saveToServer: s.saveToServer,
      activeSegmentId: s.activeSegmentId,
      segments: s.segments,
    }))
  );

  const activeSegment = segments.find((s) => s.id === activeSegmentId);
  const effectiveStyle =
    styleScope === "current" && activeSegment
      ? { ...style, ...(activeSegment.styleOverrides || {}) }
      : style;

  const handleReset = () => {
    if (styleScope === "current" && activeSegment) {
      // Drop this line's overrides so it follows the project style again
      useEditorStore.setState({
        segments: segments.map((seg) =>
          seg.id === activeSegment.id ? { ...seg, styleOverrides: undefined } : seg
        ),
      });
    } else {
      // Keep the current grouping; words-per-line is applied through reflow
      updateStyle({ ...defaultStyle, wordsPerLine: style.wordsPerLine });
    }
    saveToServer();
  };

  const handleStyleChange = (partial: any) => {
    updateStyle(partial);
    saveToServer();
  };

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-ink-600/80 p-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-base font-bold text-paper">Adjust</h2>
          <button
            onClick={handleReset}
            className="flex items-center gap-1 text-xs text-paper/75 hover:text-paper transition-colors"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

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

      {/* Adjust Controls */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Overall Size */}
        <div>
          <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
            <span>Overall size</span>
            <span className="font-mono text-coral-500">{effectiveStyle.overallSize}%</span>
          </div>
          <input
            type="range"
            min="40"
            max="150"
            value={effectiveStyle.overallSize}
            onChange={(e) => handleStyleChange({ overallSize: parseInt(e.target.value) })}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Font Size */}
        <div>
          <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
            <span>Font Size</span>
            <span className="font-mono text-coral-500">{effectiveStyle.fontSize}px</span>
          </div>
          <input
            type="range"
            min="32"
            max="120"
            value={effectiveStyle.fontSize}
            onChange={(e) => handleStyleChange({ fontSize: parseInt(e.target.value) })}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Outline / Wire Width */}
        <div>
          <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
            <span>Outline width</span>
            <span className="font-mono text-coral-500">{effectiveStyle.outlineWidth}px</span>
          </div>
          <input
            type="range"
            min="0"
            max="20"
            value={effectiveStyle.outlineWidth}
            onChange={(e) => handleStyleChange({ outlineWidth: parseInt(e.target.value) })}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Text Case Selector */}
        <div>
          <span className="block text-xs text-paper mb-1.5 font-medium">Text case</span>
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-ink-900 p-1 border border-ink-600">
            {[
              { id: "auto", label: "Auto" },
              { id: "uppercase", label: "AA" },
              { id: "lowercase", label: "aa" },
              { id: "title", label: "Title" },
              { id: "sentence", label: "Sent" },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => handleStyleChange({ textCase: item.id })}
                className={`rounded-lg py-1 text-xs font-semibold transition-all ${
                  effectiveStyle.textCase === item.id
                    ? "bg-coral-400 text-cream shadow-glow"
                    : "text-paper/75 hover:text-paper"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Color Controls */}
        <div className="space-y-3 pt-2 border-t border-ink-600">
          <div className="flex items-center justify-between">
            <span className="text-xs text-paper">Base Text Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-paper/60">{effectiveStyle.textColor}</span>
              <input
                type="color"
                value={effectiveStyle.textColor}
                onChange={(e) => handleStyleChange({ textColor: e.target.value })}
                className="h-7 w-7 rounded-lg border border-ink-500 bg-transparent cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-paper">Active Highlight Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-paper/60">{effectiveStyle.highlightColor}</span>
              <input
                type="color"
                value={effectiveStyle.highlightColor}
                onChange={(e) => handleStyleChange({ highlightColor: e.target.value })}
                className="h-7 w-7 rounded-lg border border-ink-500 bg-transparent cursor-pointer"
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-xs text-paper">Outline Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-paper/60">{effectiveStyle.outlineColor}</span>
              <input
                type="color"
                value={effectiveStyle.outlineColor}
                onChange={(e) => handleStyleChange({ outlineColor: e.target.value })}
                className="h-7 w-7 rounded-lg border border-ink-500 bg-transparent cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Background Box Settings */}
        <div className="space-y-3 pt-2 border-t border-ink-600">
          <div className="flex justify-between text-xs text-paper font-medium">
            <span>Background Box Opacity</span>
            <span className="font-mono text-coral-500">{effectiveStyle.bgBoxOpacity ?? 0}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={effectiveStyle.bgBoxOpacity ?? 0}
            onChange={(e) => handleStyleChange({ bgBoxOpacity: parseInt(e.target.value) })}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />

          <div className="flex items-center justify-between">
            <span className="text-xs text-paper">Box Colour</span>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-paper/60">{effectiveStyle.bgBoxColor || "#000000"}</span>
              <input
                type="color"
                value={effectiveStyle.bgBoxColor || "#000000"}
                onChange={(e) => handleStyleChange({ bgBoxColor: e.target.value })}
                className="h-7 w-7 rounded-lg border border-ink-500 bg-transparent cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Letter Spacing */}
        <div className="pt-2 border-t border-ink-600">
          <div className="flex justify-between text-xs text-paper mb-1">
            <span>Letter Spacing</span>
            <span className="font-mono text-coral-500">{effectiveStyle.letterSpacing ?? 0}px</span>
          </div>
          <input
            type="range"
            min="-2"
            max="8"
            value={effectiveStyle.letterSpacing ?? 0}
            onChange={(e) => handleStyleChange({ letterSpacing: parseInt(e.target.value) })}
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Words Per Line Selector */}
        <div className="pt-2 border-t border-ink-600">
          <div className="flex justify-between items-center mb-1.5">
            <span className="text-xs text-paper font-medium">Words per line (dynamic reflow)</span>
            <span className="text-xs font-mono text-coral-500">{style.wordsPerLine}</span>
          </div>
          <div className="grid grid-cols-6 gap-1 rounded-xl bg-ink-900 p-1 border border-ink-600">
            {[1, 2, 3, 4, 5, 6].map((num) => (
              <button
                key={num}
                onClick={() => reflowWordsPerLine(num)}
                className={`rounded-lg py-1 text-xs font-semibold transition-all ${
                  style.wordsPerLine === num
                    ? "bg-coral-400 text-cream shadow-glow font-bold"
                    : "text-paper/75 hover:text-paper"
                }`}
              >
                {num}
              </button>
            ))}
          </div>
        </div>

        {/* Alignment */}
        <div className="pt-2 border-t border-ink-600">
          <span className="block text-xs text-paper mb-1.5 font-medium">Align</span>
          <div className="grid grid-cols-3 gap-2">
            {[
              { id: "top", label: "Top", pos: 25 },
              { id: "center", label: "Centre", pos: 50 },
              { id: "bottom", label: "Bottom", pos: 75 },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => handleStyleChange({ align: item.id, positionY: item.pos })}
                className={`rounded-xl border py-2 text-xs font-semibold transition-all ${
                  effectiveStyle.align === item.id
                    ? "border-coral-400 bg-coral-500/10 text-coral-500 shadow-glow"
                    : "border-ink-600 bg-ink-900 text-paper/75 hover:text-paper"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Position Sliders */}
        <div className="space-y-3 pt-2 border-t border-ink-600">
          <div>
            <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
              <span>Vertical Position (Y)</span>
              <span className="font-mono text-coral-500">{effectiveStyle.positionY}%</span>
            </div>
            <input
              type="range"
              min="10"
              max="90"
              value={effectiveStyle.positionY}
              onChange={(e) => handleStyleChange({ positionY: parseInt(e.target.value) })}
              className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
            />
          </div>

          <div>
            <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
              <span>Horizontal Position (X)</span>
              <span className="font-mono text-coral-500">{effectiveStyle.positionX ?? 50}%</span>
            </div>
            <input
              type="range"
              min="15"
              max="85"
              value={effectiveStyle.positionX ?? 50}
              onChange={(e) => handleStyleChange({ positionX: parseInt(e.target.value) })}
              className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
            />
          </div>
        </div>

        <p className="text-[11px] text-paper/60 italic text-center pt-2">
          Tip: You can also drag captions directly on the video preview to reposition and scale!
        </p>
      </div>
    </div>
  );
}
