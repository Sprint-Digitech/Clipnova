"use client";

import { useShallow } from "zustand/react/shallow";
import { useEditorStore } from "@/stores/useEditorStore";
import { Music, Volume2, Sparkles, Check } from "lucide-react";

const MUSIC_PRESETS = [
  { id: "lofi", name: "Deep Focus Lo-Fi", mood: "Chill & Calming", url: "/audio/lofi_sample.mp3" },
  { id: "cinematic", name: "Modern Cinematic", mood: "Motivational & Epic", url: "/audio/cinematic_sample.mp3" },
  { id: "upbeat", name: "Viral Upbeat", mood: "Energetic & Fun", url: "/audio/upbeat_sample.mp3" },
];

export default function AudioPanel() {
  const {
    audio, updateAudio, saveToServer,
  } = useEditorStore(
    useShallow((s) => ({
      audio: s.audio,
      updateAudio: s.updateAudio,
      saveToServer: s.saveToServer,
    }))
  );

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-ink-600/80 p-4">
        <h2 className="text-base font-bold text-paper mb-1">Audio</h2>
        <p className="text-xs text-paper/75">Add background music and audio enhancement</p>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Background Music Volume */}
        <div>
          <div className="flex justify-between text-xs text-paper mb-1.5 font-medium">
            <span className="flex items-center gap-1.5">
              <Music className="h-3.5 w-3.5 text-coral-500" />
              Music Volume
            </span>
            <span className="font-mono text-coral-500">{Math.round(audio.musicVolume * 100)}%</span>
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
            className="w-full h-1.5 rounded-lg bg-ink-600 cursor-pointer"
          />
        </div>

        {/* Auto Ducking Toggle */}
        <div className="flex items-center justify-between rounded-xl border border-ink-600 bg-ink-900 p-3.5">
          <div>
            <span className="text-xs font-semibold text-paper block">Auto Ducking</span>
            <span className="text-[10px] text-paper/60 block mt-0.5">
              Lowers background music automatically during speech (applied in the export; the preview plays
              music at a constant volume)
            </span>
          </div>
          <button
            onClick={() => {
              updateAudio({ autoDucking: !audio.autoDucking });
              saveToServer();
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              audio.autoDucking ? "bg-coral-400" : "bg-ink-500"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-cream shadow ring-0 transition duration-200 ease-in-out ${
                audio.autoDucking ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        {/* Music Library */}
        <div>
          <span className="block text-xs uppercase font-medium tracking-wider text-paper/75 mb-2">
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
                      ? "border-coral-400 bg-coral-500/10 shadow-glow"
                      : "border-ink-600 bg-ink-900 hover:border-ink-500"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink-600 text-coral-500">
                      <Music className="h-4 w-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold text-paper block">{track.name}</span>
                      <span className="text-[10px] text-paper/60 block">{track.mood}</span>
                    </div>
                  </div>

                  {isSelected && (
                    <div className="flex h-5 w-5 items-center justify-center rounded-full bg-coral-400 text-cream">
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
