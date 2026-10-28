"use client";

import { useState } from "react";
import { useEditorStore } from "@/stores/useEditorStore";
import { Sparkles, Camera, FastForward, Check } from "lucide-react";

const HOOK_STYLES = [
  { id: "knockout", name: "Knockout", preview: "KNOCKOUT", desc: "Punchy zoom pop" },
  { id: "press", name: "Press", preview: "EXCEL", desc: "Solid 3D block press" },
  { id: "prompt", name: "Prompt", preview: "PROMPT", desc: "Typing terminal opener" },
  { id: "flicker", name: "Flicker", preview: "FLICKER", desc: "Strobe flash entrance" },
];

export default function VideoPanel() {
  const { hook, updateHook, saveToServer } = useEditorStore();
  const [tab, setTab] = useState<"hook" | "effects">("hook");

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-b border-slate-800/80 p-4">
        <h2 className="text-base font-bold text-white mb-2">Video</h2>
        <div className="flex rounded-xl bg-[#0B0F17] p-1 border border-slate-800">
          <button
            onClick={() => setTab("hook")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              tab === "hook"
                ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Hook
          </button>
          <button
            onClick={() => setTab("effects")}
            className={`flex-1 rounded-lg py-1 text-xs font-semibold transition-all ${
              tab === "effects"
                ? "bg-cyan-500/20 text-cyan-400 border border-cyan-500/30"
                : "text-slate-400 hover:text-white"
            }`}
          >
            Effects
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {tab === "hook" ? (
          <>
            {/* Hook Master Toggle */}
            <div className="flex items-center justify-between rounded-2xl border border-slate-800 bg-[#0B0F17] p-4">
              <div>
                <span className="text-sm font-bold text-white block">Hook Opener</span>
                <span className="text-xs text-slate-400 block mt-0.5">
                  A scroll-stopping opener for the first 2 seconds
                </span>
              </div>
              <button
                onClick={() => {
                  updateHook({ enabled: !hook.enabled });
                  saveToServer();
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                  hook.enabled ? "bg-cyan-400" : "bg-slate-800"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-slate-950 shadow ring-0 transition duration-200 ease-in-out ${
                    hook.enabled ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            {hook.enabled && (
              <>
                {/* Hook Styles Grid */}
                <div>
                  <span className="block text-xs uppercase font-medium tracking-wider text-slate-400 mb-2">
                    Hook Animation Style
                  </span>
                  <div className="grid grid-cols-2 gap-2.5">
                    {HOOK_STYLES.map((item) => {
                      const isSelected = hook.style === item.id;
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            updateHook({ style: item.id as any });
                            saveToServer();
                          }}
                          className={`flex flex-col items-center justify-center rounded-xl border p-3 cursor-pointer transition-all ${
                            isSelected
                              ? "border-cyan-400 bg-cyan-500/10 text-cyan-400 shadow-glow"
                              : "border-slate-800 bg-[#0B0F17] text-slate-300 hover:border-slate-700"
                          }`}
                        >
                          <span className="font-bold text-xs tracking-wider">{item.preview}</span>
                          <span className="text-[10px] text-slate-500 mt-1">{item.name}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Custom Hook Text */}
                <div>
                  <label className="block text-xs uppercase font-medium tracking-wider text-slate-400 mb-1.5">
                    Hook Headline Text
                  </label>
                  <input
                    type="text"
                    value={hook.text}
                    onChange={(e) => {
                      updateHook({ text: e.target.value });
                      saveToServer();
                    }}
                    placeholder="e.g. STOP SCROLLING!"
                    className="w-full rounded-xl border border-slate-800 bg-[#0B0F17] py-2.5 px-3.5 text-xs font-semibold text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                {/* Snappy Start Toggle */}
                <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-[#0B0F17] p-3">
                  <div className="flex items-center gap-2.5">
                    <FastForward className="h-4 w-4 text-cyan-400" />
                    <div>
                      <span className="text-xs font-semibold text-white block">Snappy start</span>
                      <span className="text-[10px] text-slate-500 block">Skips 0.3s of warm-up silence</span>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      updateHook({ snappyStart: !hook.snappyStart });
                      saveToServer();
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                      hook.snappyStart ? "bg-cyan-400" : "bg-slate-800"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-slate-950 shadow ring-0 transition duration-200 ease-in-out ${
                        hook.snappyStart ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>

                {/* Shutter Sound Toggle */}
                <div className="flex items-center justify-between rounded-xl border border-slate-800/80 bg-[#0B0F17] p-3">
                  <div className="flex items-center gap-2.5">
                    <Camera className="h-4 w-4 text-cyan-400" />
                    <div>
                      <span className="text-xs font-semibold text-white block">Shutter sound</span>
                      <span className="text-[10px] text-slate-500 block">Plays SFX as the hook lands</span>
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      updateHook({ shutterSound: !hook.shutterSound });
                      saveToServer();
                    }}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                      hook.shutterSound ? "bg-cyan-400" : "bg-slate-800"
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-slate-950 shadow ring-0 transition duration-200 ease-in-out ${
                        hook.shutterSound ? "translate-x-4" : "translate-x-0"
                      }`}
                    />
                  </button>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="text-center py-8 text-slate-500 text-xs">
            Video effects (cinematic crop, punch zoom, flash) are applied automatically with active hook openers.
          </div>
        )}
      </div>
    </div>
  );
}
