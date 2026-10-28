import { create } from "zustand";

export interface Word {
  id: string;
  word: string;
  start: number;
  end: number;
  probability?: number;
  enabled?: boolean;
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
}

export interface CaptionStyle {
  preset: string; // "outline_depth" | "editorial_depth" | "pixel_depth" | "flank" | "neon"
  fontFamily: string;
  overallSize: number; // percentage, e.g. 80
  fontSize: number; // e.g. 72
  wireWidth: number; // e.g. 100
  wireColor: string; // e.g. "#FFFFFF"
  textColor: string; // e.g. "#F7F3E9"
  highlightColor: string; // e.g. "#00F5D4"
  outlineColor: string; // e.g. "#000000"
  outlineWidth: number; // e.g. 6
  textCase: "auto" | "uppercase" | "lowercase" | "title" | "sentence";
  wordsPerLine: number; // 1 to 6
  align: "center" | "top" | "bottom";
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
}

interface EditorState {
  // Project Info
  projectId: string;
  projectTitle: string;
  aspectRatio: "9:16" | "16:9" | "1:1";
  videoUrl: string | null;
  duration: number;

  // Playback
  currentTime: number;
  isPlaying: boolean;
  activeSegmentId: string | null;
  activeWordId: string | null;

  // Captions
  segments: CaptionSegment[];

  // Styling
  style: CaptionStyle;

  // Video Hooks
  hook: HookConfig;

  // Audio Mixing
  audio: AudioConfig;

  // Undo / Redo
  history: CaptionSegment[][];
  future: CaptionSegment[][];

  // Actions
  initializeProject: (project: any) => void;
  setCurrentTime: (t: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setSegments: (segments: CaptionSegment[]) => void;
  updateWordText: (segmentId: string, wordId: string, text: string) => void;
  updateWordTiming: (segmentId: string, wordId: string, start: number, end: number) => void;
  toggleWordEnabled: (segmentId: string, wordId: string) => void;
  toggleSegmentEnabled: (segmentId: string) => void;
  splitSegment: (segmentId: string, wordIndex: number) => void;
  mergeAdjacentSegments: (segmentIndex: number) => void;
  updateStyle: (partial: Partial<CaptionStyle>) => void;
  updateHook: (partial: Partial<HookConfig>) => void;
  updateAudio: (partial: Partial<AudioConfig>) => void;
  undo: () => void;
  redo: () => void;
  saveToServer: () => Promise<void>;
}

export const defaultStyle: CaptionStyle = {
  preset: "outline_depth",
  fontFamily: "Outfit",
  overallSize: 85,
  fontSize: 72,
  wireWidth: 100,
  wireColor: "#FFFFFF",
  textColor: "#F7F3E9",
  highlightColor: "#00F5D4",
  outlineColor: "#000000",
  outlineWidth: 6,
  textCase: "auto",
  wordsPerLine: 4,
  align: "center",
  positionY: 75,
};

export const defaultHook: HookConfig = {
  enabled: true,
  style: "knockout",
  text: "STOP SCROLLING!",
  snappyStart: true,
  shutterSound: true,
};

export const defaultAudio: AudioConfig = {
  musicUrl: null,
  musicName: null,
  musicVolume: 0.35,
  autoDucking: true,
};

export const useEditorStore = create<EditorState>((set, get) => ({
  projectId: "",
  projectTitle: "Untitled Project",
  aspectRatio: "9:16",
  videoUrl: null,
  duration: 0,
  currentTime: 0,
  isPlaying: false,
  activeSegmentId: null,
  activeWordId: null,
  segments: [],
  style: defaultStyle,
  hook: defaultHook,
  audio: defaultAudio,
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
        styleId: c.styleId || "default",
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
      segments: parsedSegments,
      style: savedState?.style ? { ...defaultStyle, ...savedState.style } : defaultStyle,
      hook: savedState?.hook ? { ...defaultHook, ...savedState.hook } : defaultHook,
      audio: savedState?.audio ? { ...defaultAudio, ...savedState.audio } : defaultAudio,
      history: [],
      future: [],
    });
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
    };

    const segB: CaptionSegment = {
      id: `seg_${Date.now()}_b`,
      index: segIdx + 1,
      startTime: rightWords[0].start,
      endTime: rightWords[rightWords.length - 1].end,
      text: rightWords.map((w) => w.word).join(" "),
      enabled: seg.enabled,
      words: rightWords,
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

  updateStyle: (partial) => {
    set((state) => ({
      style: { ...state.style, ...partial },
    }));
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

  undo: () => {
    const { history, segments, future } = get();
    if (history.length === 0) return;
    const previous = history[history.length - 1];
    set({
      segments: previous,
      history: history.slice(0, -1),
      future: [segments, ...future],
    });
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
  },

  saveToServer: async () => {
    const { projectId, segments, style, hook, audio } = get();
    if (!projectId) return;

    try {
      // Save editor state to project
      await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editorState: { style, hook, audio },
        }),
      });

      // Save caption segments
      await fetch(`/api/projects/${projectId}/captions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments }),
      });
    } catch (e) {
      console.error("Autosave error:", e);
    }
  },
}));
