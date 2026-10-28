"use client";

import { useEditorStore } from "@/stores/useEditorStore";
import { Music, Volume2, Sparkles, Check } from "lucide-react";

const MUSIC_PRESETS = [
  { id: "lofi", name: "Deep Focus Lo-Fi", mood: "Chill & Calming", url: "/audio/lofi_sample.mp3" },
  { id: "cinematic", name: "Modern Cinematic", mood: "Motivational & Epic", url: "/audio/cinematic_sample.mp3" },
  { id: "upbeat", name: "Viral Upbeat", mood: "Energetic & Fun", url: "/audio/upbeat_sample.mp3" },
];

export default function AudioPanel() {
  const { audio, updateAudio, saveToServer } = useEditorStore();

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-slate-800/80 p-4">
        <h2 className="text-base font-bold text-white mb-1">Audio</h2>
        <p className="text-xs text-slate-400">Add background music and audio enhancement</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Background Music Volume */}
        <div>
          <div className="flex justify-between text-xs text-slate-300 mb-1.5 font-medium">
            <span className="flex items-center gap-1.5">
              <Music className="h-3.5 w-3.5 text-cyan-400" />
              Music Volume
            </span>
            <span className="font-mono text-cyan-400">{Math.round(audio.musicVolume * 100)}%</span>
          </div>
          <input
            type="range"
            min="0"
            max="100"
            value={Math.round(audio.musicVolume * 100)}
            onChange={(e) => {
              updateAudio({ musicVolume: parseInt(e.target.value) / 100 });
              saveToServer();
            }}
            className="w-full h-1.5 rounded-lg bg-slate-800 cursor-pointer"
          />
        </div>

        {/* Auto Ducking Toggle */}
        <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#0B0F17] p-3.5">
          <div>
            <span className="text-xs font-semibold text-white block">Auto Ducking</span>
            <span className="text-[10px] text-slate-500 block mt-0.5">
              Lowers background music automatically during speech
            </span>
          </div>
          <button
            onClick={() => {
              updateAudio({ autoDucking: !audio.autoDucking });
              saveToServer();
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              audio.autoDucking ? "bg-cyan-400" : "bg-slate-800"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-slate-950 shadow ring-0 transition duration-200 ease-in-out ${
                audio.autoDucking ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* Music Library */}
        <div>
          <span className="block text-xs uppercase font-medium tracking-wider text-slate-400 mb-2">
            Royalty-Free Tracks
          </span>
          <div className="space-y-2">
            {MUSIC_PRESETS.map((track) => {
              const isSelected = audio.musicUrl === track.url;
              return (
                <div
                  key={track.id}
                  onClick={() => {
                    if (isSelected) {
                      updateAudio({ musicUrl: null, musicName: null });
                    } else {
                      updateAudio({ musicUrl: track.url, musicName: track.name });
                    }
                    saveToServer();
                  }}
                  className={`flex items-center justify-between rounded-xl border p-3 cursor-pointer transition-all ${
                    isSelected
                      ? "border-cyan-400 bg-cyan-500/10 shadow-glow"
                      : "border-slate-800 bg-[#0B0F17] hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-cyan-400">
                      <Music className="h-4 w-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-white block">{track.name}</span>
                      <span className="text-[10px] text-slate-500 block">{track.mood}</span>
                    </div>
                  </div>

                  {isSelected && (
                    <div className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-400 text-slate-950">
                      <Check className="h-3 w-3 stroke-[3]" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
