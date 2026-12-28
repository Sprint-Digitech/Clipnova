import { create } from "zustand";
import { VideoEditConfig, defaultVideoEdit, normalizeVideoEdit, audioFxKey } from "@/lib/videoEdit";

export type { VideoEditConfig } from "@/lib/videoEdit";

export interface Word {
  id: string;
  word: string;
  start: number;
  end: number;
  probability?: number;
  enabled?: boolean;
  /** Start a new line after this word (set by editing the caption on the video) */
  lineBreak?: boolean;
}

export interface CaptionSegment {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  text: string;
  enabled: boolean;
  words: Word[];
  styleId?: string;
  styleOverrides?: Partial<CaptionStyle>;
}

export interface CaptionStyle {
  preset: string; // id of a StylePanel PRESETS entry, e.g. "outline_depth"
  fontFamily: string;
  overallSize: number; // percentage, e.g. 85
  fontSize: number; // e.g. 72
  wireWidth: number; // e.g. 100
  wireColor: string; // e.g. "#FFFFFF"
  textColor: string; // e.g. "#F7F3E9"
  highlightColor: string; // e.g. "#00F5D4"
  outlineColor: string; // e.g. "#000000"
  outlineWidth: number; // e.g. 6
  bgBoxColor?: string; // e.g. "#000000"
  bgBoxOpacity?: number; // 0 to 100, default 0
  lineHeight?: number; // default 1.15
  letterSpacing?: number; // e.g. -0.02
  textCase: "auto" | "uppercase" | "lowercase" | "title" | "sentence";
  wordsPerLine: number; // 1 to 6
  align: "center" | "top" | "bottom";
  positionX?: number; // percentage from left, default 50
  positionY: number; // percentage from top, default 75
}

export interface HookConfig {
  enabled: boolean;
  style: "knockout" | "press" | "prompt" | "flicker";
  text: string;
  snappyStart: boolean; // Skips 0.3s warm-up
  shutterSound: boolean; // Plays shutter audio when hook lands
}

export interface AudioConfig {
  musicUrl: string | null;
  musicName: string | null;
  musicVolume: number; // 0 to 1
  autoDucking: boolean; // Lower music when speech active
  /** Generated voice-over (Voice panel); placed on the export timeline */
  voiceoverUrl: string | null;
  voiceoverName: string | null;
  voiceoverVolume: number; // 0 to 1
  voiceoverStart: number; // seconds into the exported clip
  voiceoverDuration: number; // seconds
}

/** Processed clip audio (vocal remover / noise reduction); runtime only, never saved. */
export interface AudioFxState {
  key: string | null;
  status: "idle" | "processing" | "ready" | "error";
  progress: number;
  url: string | null;
  error: string | null;
}

export type VideoTool = "crop" | "logo" | null;

interface EditorState {
  // Project Info
  projectId: string;
  projectTitle: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  videoUrl: string | null;
  duration: number;
  videoWidth: number;
  videoHeight: number;

  // Playback
  currentTime: number;
  isPlaying: boolean;
  activeSegmentId: string | null;
  activeWordId: string | null;
  isWizardOpen: boolean;
  /** Full-screen preview of the final video (captions, hook, music) */
  isPreviewMode: boolean;
  activeTab: "style" | "fonts" | "adjust" | "words" | "video" | "audio" | "smart" | "reel" | "voice";

  // Captions
  segments: CaptionSegment[];

  // Styling Scope: "all" applies to project style; "current" overrides active segment
  styleScope: "all" | "current";
  style: CaptionStyle;

  // Video Hooks
  hook: HookConfig;

  // Audio Mixing
  audio: AudioConfig;

  // Video edits (Video panel)
  video: VideoEditConfig;
  /** On-preview editing tool (crop box / logo box) */
  videoTool: VideoTool;
  audioFx: AudioFxState;

  // Undo / Redo
  history: CaptionSegment[][];
  future: CaptionSegment[][];

  // Actions
  initializeProject: (project: any) => void;
  setCurrentTime: (t: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setIsWizardOpen: (open: boolean) => void;
  setIsPreviewMode: (open: boolean) => void;
  setActiveTab: (tab: "style" | "fonts" | "adjust" | "words" | "video" | "audio" | "smart" | "reel" | "voice") => void;
  setStyleScope: (scope: "all" | "current") => void;
  setSegments: (segments: CaptionSegment[]) => void;
  updateWordText: (segmentId: string, wordId: string, text: string) => void;
  updateWordTiming: (segmentId: string, wordId: string, start: number, end: number) => void;
  toggleWordEnabled: (segmentId: string, wordId: string) => void;
  toggleSegmentEnabled: (segmentId: string) => void;
  splitSegment: (segmentId: string, wordIndex: number) => void;
  mergeAdjacentSegments: (segmentIndex: number) => void;
  reflowWordsPerLine: (targetCount: number) => void;
  updateStyle: (partial: Partial<CaptionStyle>) => void;
  updateSegmentStyle: (segmentId: string, partial: Partial<CaptionStyle>) => void;
  applyPreset: (presetId: string, partial: Partial<CaptionStyle>) => void;
  updateHook: (partial: Partial<HookConfig>) => void;
  updateAudio: (partial: Partial<AudioConfig>) => void;
  updateVideo: (partial: Partial<VideoEditConfig>) => void;
  setVideoTool: (tool: VideoTool) => void;
  /** Start / look up the processed audio the current vocal remover + noise settings need. */
  syncAudioFx: () => Promise<void>;
  undo: () => void;
  redo: () => void;
  /** Schedule a debounced save of captions + editor state. */
  saveToServer: () => void;
  /** Save immediately (waiting for any in-flight save); throws if the save fails. */
  flushSave: () => Promise<void>;
}

export const defaultStyle: CaptionStyle = {
  preset: "outline_depth",
  fontFamily: "Outfit",
  overallSize: 85,
  fontSize: 72,
  wireWidth: 100,
  wireColor: "#FFFFFF",
  textColor: "#F3EEE8",
  highlightColor: "#FF6845",
  outlineColor: "#000000",
  outlineWidth: 6,
  bgBoxColor: "#000000",
  bgBoxOpacity: 0,
  lineHeight: 1.15,
  letterSpacing: 0,
  textCase: "auto",
  wordsPerLine: 4,
  align: "center",
  positionX: 50,
  positionY: 75,
};

// Off by default: the hook opener (and its shutter SFX) is only added when the user turns it on
export const defaultHook: HookConfig = {
  enabled: false,
  style: "knockout",
  text: "STOP SCROLLING!",
  snappyStart: true,
  shutterSound: false,
};

export const defaultAudio: AudioConfig = {
  musicUrl: null,
  musicName: null,
  musicVolume: 0.35,
  autoDucking: true,
  voiceoverUrl: null,
  voiceoverName: null,
  voiceoverVolume: 1,
  voiceoverStart: 0,
  voiceoverDuration: 0,
};

const idleAudioFx: AudioFxState = { key: null, status: "idle", progress: 0, url: null, error: null };
let audioFxPoll: ReturnType<typeof setTimeout> | null = null;

const SAVE_DEBOUNCE_MS = 600;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let saveInFlight: Promise<void> | null = null;
let saveQueued = false;

async function sendJson(url: string, method: string, body: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Save failed (${res.status})`);
  }
}

function parseStoredOverrides(c: any): Partial<CaptionStyle> | undefined {
  const raw =
    typeof c.styleOverrides === "string"
      ? c.styleOverrides
      : c.styleId && c.styleId.startsWith("{")
      ? c.styleId
      : null;
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  return c.styleOverrides && typeof c.styleOverrides === "object" ? c.styleOverrides : undefined;
}

export const useEditorStore = create<EditorState>((set, get) => ({
  projectId: "",
  projectTitle: "Untitled Project",
  aspectRatio: "9:16",
  videoUrl: null,
  duration: 0,
  videoWidth: 1080,
  videoHeight: 1920,
  currentTime: 0,
  isPlaying: false,
  activeSegmentId: null,
  activeWordId: null,
  isWizardOpen: false,
  isPreviewMode: false,
  activeTab: "words",
  segments: [],
  styleScope: "all",
  style: defaultStyle,
  hook: defaultHook,
  audio: defaultAudio,
  video: defaultVideoEdit,
  videoTool: null,
  audioFx: idleAudioFx,
  history: [],
  future: [],

  initializeProject: (project) => {
    let parsedSegments: CaptionSegment[] = [];
    if (project.captions && Array.isArray(project.captions)) {
      parsedSegments = project.captions.map((c: any) => ({
        id: c.id,
        index: c.index,
        startTime: c.startTime,
        endTime: c.endTime,
        text: c.text,
        enabled: c.enabled ?? true,
        words: typeof c.wordsJson === "string" ? JSON.parse(c.wordsJson) : c.words || [],
        styleId: "default",
        styleOverrides: parseStoredOverrides(c),
      }));
    }

    let savedState: any = null;
    if (project.editorState) {
      try {
        savedState = typeof project.editorState === "string" 
          ? JSON.parse(project.editorState) 
          : project.editorState;
      } catch (e) {
        savedState = null;
      }
    }

    set({
      projectId: project.id,
      projectTitle: project.title,
      aspectRatio: project.aspectRatio || "9:16",
      videoUrl: project.sourceVideo || null,
      duration: project.duration || 0,
      videoWidth: project.videoWidth || 1080,
      videoHeight: project.videoHeight || 1920,
      segments: parsedSegments,
      styleScope: "all",
      isPreviewMode: false,
      style: savedState?.style ? { ...defaultStyle, ...savedState.style } : defaultStyle,
      hook: savedState?.hook ? { ...defaultHook, ...savedState.hook } : defaultHook,
      audio: savedState?.audio ? { ...defaultAudio, ...savedState.audio } : defaultAudio,
      video: normalizeVideoEdit(savedState?.video),
      videoTool: null,
      audioFx: idleAudioFx,
      history: [],
      future: [],
    });
    if (audioFxPoll) {
      clearTimeout(audioFxPoll);
      audioFxPoll = null;
    }
    get().syncAudioFx();
  },

  setCurrentTime: (t) => {
    const { segments } = get();
    let currentSegId: string | null = null;
    let currentWordId: string | null = null;

    for (const seg of segments) {
      if (seg.enabled && t >= seg.startTime && t <= seg.endTime) {
        currentSegId = seg.id;
        for (const w of seg.words) {
          if (w.enabled !== false && t >= w.start && t <= w.end) {
            currentWordId = w.id;
            break;
          }
        }
        break;
      }
    }

    set({
      currentTime: t,
      activeSegmentId: currentSegId,
      activeWordId: currentWordId,
    });
  },

  setIsPlaying: (playing) => set({ isPlaying: playing }),
  setIsWizardOpen: (open) => set({ isWizardOpen: open }),
  setIsPreviewMode: (open) => set({ isPreviewMode: open }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  setStyleScope: (scope) => set({ styleScope: scope }),

  setSegments: (segments) => {
    const { segments: current, history } = get();
    set({
      segments,
      history: [...history.slice(-15), current],
      future: [],
    });
  },

  updateWordText: (segmentId, wordId, text) => {
    const { segments, history } = get();
    const updated = segments.map((seg) => {
      if (seg.id !== segmentId) return seg;
      const newWords = seg.words.map((w) => (w.id === wordId ? { ...w, word: text } : w));
      return {
        ...seg,
        words: newWords,
        text: newWords.map((w) => w.word).join(" "),
      };
    });
    set({
      segments: updated,
      history: [...history.slice(-15), segments],
      future: [],
    });
  },

  updateWordTiming: (segmentId, wordId, start, end) => {
    const { segments } = get();
    const updated = segments.map((seg) => {
      if (seg.id !== segmentId) return seg;
      const newWords = seg.words.map((w) => (w.id === wordId ? { ...w, start, end } : w));
      const segStart = Math.min(...newWords.map((w) => w.start));
      const segEnd = Math.max(...newWords.map((w) => w.end));
      return {
        ...seg,
        startTime: segStart,
        endTime: segEnd,
        words: newWords,
      };
    });
    set({ segments: updated });
  },

  toggleWordEnabled: (segmentId, wordId) => {
    const { segments, history } = get();
    const updated = segments.map((seg) => {
      if (seg.id !== segmentId) return seg;
      const newWords = seg.words.map((w) =>
        w.id === wordId ? { ...w, enabled: w.enabled === false ? true : false } : w
      );
      return { ...seg, words: newWords };
    });
    set({
      segments: updated,
      history: [...history.slice(-15), segments],
      future: [],
    });
  },

  toggleSegmentEnabled: (segmentId) => {
    const { segments, history } = get();
    const updated = segments.map((seg) =>
      seg.id === segmentId ? { ...seg, enabled: !seg.enabled } : seg
    );
    set({
      segments: updated,
      history: [...history.slice(-15), segments],
      future: [],
    });
  },

  splitSegment: (segmentId, wordIndex) => {
    const { segments, history } = get();
    const segIdx = segments.findIndex((s) => s.id === segmentId);
    if (segIdx === -1) return;

    const seg = segments[segIdx];
    if (wordIndex <= 0 || wordIndex >= seg.words.length) return;

    const leftWords = seg.words.slice(0, wordIndex);
    const rightWords = seg.words.slice(wordIndex);

    const segA: CaptionSegment = {
      id: `seg_${Date.now()}_a`,
      index: segIdx,
      startTime: leftWords[0].start,
      endTime: leftWords[leftWords.length - 1].end,
      text: leftWords.map((w) => w.word).join(" "),
      enabled: seg.enabled,
      words: leftWords,
      styleOverrides: seg.styleOverrides,
    };

    const segB: CaptionSegment = {
      id: `seg_${Date.now()}_b`,
      index: segIdx + 1,
      startTime: rightWords[0].start,
      endTime: rightWords[rightWords.length - 1].end,
      text: rightWords.map((w) => w.word).join(" "),
      enabled: seg.enabled,
      words: rightWords,
      styleOverrides: seg.styleOverrides,
    };

    const newSegments = [
      ...segments.slice(0, segIdx),
      segA,
      segB,
      ...segments.slice(segIdx + 1),
    ].map((s, idx) => ({ ...s, index: idx }));

    set({
      segments: newSegments,
      history: [...history.slice(-15), segments],
      future: [],
    });
  },

  mergeAdjacentSegments: (segmentIndex) => {
    const { segments, history } = get();
    if (segmentIndex < 0 || segmentIndex >= segments.length - 1) return;

    const segA = segments[segmentIndex];
    const segB = segments[segmentIndex + 1];

    const mergedWords = [...segA.words, ...segB.words];
    const mergedSeg: CaptionSegment = {
      id: `seg_${Date.now()}_m`,
      index: segmentIndex,
      startTime: segA.startTime,
      endTime: segB.endTime,
      text: `${segA.text} ${segB.text}`,
      enabled: segA.enabled || segB.enabled,
      words: mergedWords,
      styleOverrides: segA.styleOverrides || segB.styleOverrides,
    };

    const newSegments = [
      ...segments.slice(0, segmentIndex),
      mergedSeg,
      ...segments.slice(segmentIndex + 2),
    ].map((s, idx) => ({ ...s, index: idx }));

    set({
      segments: newSegments,
      history: [...history.slice(-15), segments],
      future: [],
    });
  },

  reflowWordsPerLine: (targetCount) => {
    const { segments, history } = get();
    if (!segments.length || targetCount < 1) return;

    // Flatten all words; words of hidden lines stay hidden, and each word remembers
    // its line's style overrides so they survive the regrouping.
    const allWords: { word: Word; overrides?: Partial<CaptionStyle> }[] = [];
    segments.forEach((seg) => {
      seg.words.forEach((w) => {
        allWords.push({
          word: seg.enabled ? { ...w } : { ...w, enabled: false },
          overrides: seg.styleOverrides,
        });
      });
    });

    if (allWords.length === 0) return;

    // Same grouping rules as the transcription worker: break on the target
    // count, sentence punctuation, or a pause of 0.5s or more.
    const MAX_GAP = 0.5;
    const groups: (typeof allWords)[] = [];
    let current: typeof allWords = [];
    for (const item of allWords) {
      const prev = current[current.length - 1];
      if (prev) {
        const gap = item.word.start - prev.word.end;
        const endsSentence = /[.!?]$/.test(prev.word.word.trim());
        if (current.length >= targetCount || endsSentence || gap >= MAX_GAP) {
          groups.push(current);
          current = [];
        }
      }
      current.push(item);
    }
    if (current.length) groups.push(current);

    const stamp = Date.now();
    const newSegments: CaptionSegment[] = groups.map((group, idx) => {
      const words = group.map((g) => g.word);
      return {
        id: `seg_${stamp}_${idx}`,
        index: idx,
        startTime: words[0].start,
        endTime: words[words.length - 1].end,
        text: words.map((w) => w.word).join(" "),
        enabled: true,
        words,
        styleOverrides: group[0].overrides,
      };
    });

    set((state) => ({
      segments: newSegments,
      style: { ...state.style, wordsPerLine: targetCount },
      history: [...history.slice(-15), segments],
      future: [],
    }));

    get().saveToServer();
  },

  updateStyle: (partial) => {
    const { styleScope, activeSegmentId, segments } = get();
    if (styleScope === "current" && activeSegmentId) {
      const updated = segments.map((seg) =>
        seg.id === activeSegmentId
          ? { ...seg, styleOverrides: { ...(seg.styleOverrides || {}), ...partial } }
          : seg
      );
      set({ segments: updated });
    } else {
      set((state) => ({
        style: { ...state.style, ...partial },
      }));
    }
  },

  updateSegmentStyle: (segmentId, partial) => {
    const { segments } = get();
    const updated = segments.map((seg) =>
      seg.id === segmentId
        ? { ...seg, styleOverrides: { ...(seg.styleOverrides || {}), ...partial } }
        : seg
    );
    set({ segments: updated });
  },

  applyPreset: (presetId, partial) => {
    const { styleScope, activeSegmentId, segments, style } = get();
    if (styleScope === "current" && activeSegmentId) {
      const updated = segments.map((seg) =>
        seg.id === activeSegmentId
          ? {
              ...seg,
              styleOverrides: {
                ...(seg.styleOverrides || {}),
                preset: presetId,
                ...partial,
              },
            }
          : seg
      );
      set({ segments: updated });
    } else {
      set({
        style: {
          ...style,
          preset: presetId,
          ...partial,
        },
      });
    }
  },

  updateHook: (partial) => {
    set((state) => ({
      hook: { ...state.hook, ...partial },
    }));
  },

  updateAudio: (partial) => {
    set((state) => ({
      audio: { ...state.audio, ...partial },
    }));
  },

  updateVideo: (partial) => {
    set((state) => ({ video: normalizeVideoEdit({ ...state.video, ...partial }) }));
  },

  setVideoTool: (tool) => set({ videoTool: tool }),

  syncAudioFx: async () => {
    const { projectId, video, audioFx } = get();
    const key = audioFxKey(video);
    if (!projectId || !key) {
      if (audioFx.key !== null || audioFx.status !== "idle") set({ audioFx: idleAudioFx });
      return;
    }
    if (audioFx.key === key && (audioFx.status === "processing" || audioFx.status === "ready")) return;

    if (audioFxPoll) {
      clearTimeout(audioFxPoll);
      audioFxPoll = null;
    }
    set({ audioFx: { key, status: "processing", progress: 0, url: null, error: null } });

    const stillCurrent = () => audioFxKey(get().video) === key && get().audioFx.key === key && get().projectId === projectId;
    const fail = (message: string) => {
      if (stillCurrent()) set({ audioFx: { key, status: "error", progress: 0, url: null, error: message } });
    };
    const apply = (job: any): boolean => {
      if (!stillCurrent()) return true;
      if (job.status === "COMPLETED" && job.outputPath) {
        set({ audioFx: { key, status: "ready", progress: 100, url: job.outputPath, error: null } });
        return true;
      }
      if (job.status === "FAILED" || job.status === "CANCELLED") {
        fail(job.error || "Audio processing failed");
        return true;
      }
      set({ audioFx: { key, status: "processing", progress: job.progress || 0, url: null, error: null } });
      return false;
    };

    try {
      const res = await fetch(`/api/projects/${projectId}/audio-fx`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vocalRemover: video.vocalRemover,
          noiseReduction: video.noiseReduction,
          noiseStrength: video.noiseStrength,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.job) throw new Error(data.error || `Could not start audio processing (${res.status})`);
      if (apply(data.job)) return;

      const jobId = data.job.id;
      const poll = async () => {
        audioFxPoll = null;
        if (!stillCurrent()) return;
        try {
          const r = await fetch(`/api/jobs/${jobId}`);
          if (!r.ok) throw new Error(`Status check failed (${r.status})`);
          const { job } = await r.json();
          if (apply(job)) return;
        } catch (err) {
          console.error("Audio processing poll error:", err);
        }
        if (stillCurrent()) audioFxPoll = setTimeout(poll, 1500);
      };
      audioFxPoll = setTimeout(poll, 1000);
    } catch (err: any) {
      fail(err.message || "Audio processing failed");
    }
  },

  undo: () => {
    const { history, segments, future } = get();
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    set({
      segments: previous,
      history: history.slice(0, -1),
      future: [segments, ...future],
    });
    get().saveToServer();
  },

  redo: () => {
    const { future, segments, history } = get();
    if (future.length === 0) return;
    const next = future[0];
    set({
      segments: next,
      history: [...history, segments],
      future: future.slice(1),
    });
    get().saveToServer();
  },

  saveToServer: () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      get()
        .flushSave()
        .catch((e) => console.error("Autosave error:", e));
    }, SAVE_DEBOUNCE_MS);
  },

  flushSave: async () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }

    // Serialise saves so an older snapshot can never overwrite a newer one
    if (saveInFlight) {
      saveQueued = true;
      try {
        await saveInFlight;
        // The running loop picked up our request and saved the latest state
        if (!saveQueued) return;
      } catch {
        // the in-flight save failed before reaching our request; retry below
      }
      if (saveInFlight) return saveInFlight;
    }

    const run = async () => {
      do {
        saveQueued = false;
        const { projectId, segments, style, hook, audio, video } = get();
        if (!projectId) return;
        await sendJson(`/api/projects/${projectId}`, "PATCH", {
          editorState: { style, hook, audio, video },
        });
        // Nothing in the editor deletes every line, so an empty list means this tab
        // never loaded captions (e.g. it was opened before transcription finished).
        // Saving it would wipe captions created elsewhere.
        if (segments.length > 0) {
          await sendJson(`/api/projects/${projectId}/captions`, "PUT", { segments });
        }
      } while (saveQueued);
    };

    saveInFlight = run().finally(() => {
      saveInFlight = null;
    });
    return saveInFlight;
  },
}));
