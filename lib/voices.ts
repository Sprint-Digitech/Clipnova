/**
 * Voice-over voices (local Kokoro model, see worker/voiceover.py).
 * Shared by the Voice panel and the voiceover API so only these ids are accepted.
 * "Child" voices are a pitched-up female voice (the model has no real child voices).
 */

export type VoiceLanguage = "hindi" | "english";

export interface VoiceOption {
  id: string;
  label: string;
  gender: "male" | "female" | "child";
  language: VoiceLanguage;
  /** Kokoro voice name */
  kokoroVoice: string;
  /** espeak language used to read the text */
  lang: "hi" | "en-us" | "en-gb";
  /** >1 raises the pitch (same length) */
  pitch: number;
}

export const VOICES: VoiceOption[] = [
  { id: "hi_f1", label: "Female 1", gender: "female", language: "hindi", kokoroVoice: "hf_alpha", lang: "hi", pitch: 1 },
  { id: "hi_f2", label: "Female 2", gender: "female", language: "hindi", kokoroVoice: "hf_beta", lang: "hi", pitch: 1 },
  { id: "hi_m1", label: "Male 1", gender: "male", language: "hindi", kokoroVoice: "hm_omega", lang: "hi", pitch: 1 },
  { id: "hi_m2", label: "Male 2", gender: "male", language: "hindi", kokoroVoice: "hm_psi", lang: "hi", pitch: 1 },
  { id: "hi_child", label: "Child", gender: "child", language: "hindi", kokoroVoice: "hf_beta", lang: "hi", pitch: 1.22 },

  { id: "en_f1", label: "Female 1 (US)", gender: "female", language: "english", kokoroVoice: "af_heart", lang: "en-us", pitch: 1 },
  { id: "en_f2", label: "Female 2 (US)", gender: "female", language: "english", kokoroVoice: "af_bella", lang: "en-us", pitch: 1 },
  { id: "en_f3", label: "Female (UK)", gender: "female", language: "english", kokoroVoice: "bf_emma", lang: "en-gb", pitch: 1 },
  { id: "en_m1", label: "Male 1 (US)", gender: "male", language: "english", kokoroVoice: "am_michael", lang: "en-us", pitch: 1 },
  { id: "en_m2", label: "Male 2 (US)", gender: "male", language: "english", kokoroVoice: "am_fenrir", lang: "en-us", pitch: 1 },
  { id: "en_m3", label: "Male (UK)", gender: "male", language: "english", kokoroVoice: "bm_george", lang: "en-gb", pitch: 1 },
  { id: "en_child", label: "Child", gender: "child", language: "english", kokoroVoice: "af_sky", lang: "en-us", pitch: 1.2 },
];

export const findVoice = (id: unknown): VoiceOption | undefined => VOICES.find((v) => v.id === id);

export const VOICE_SAMPLE_TEXT: Record<VoiceLanguage, string> = {
  hindi: "नमस्ते दोस्तों, यह मेरी आवाज़ का एक छोटा सा नमूना है।",
  english: "Hello everyone, this is a short sample of my voice.",
};

export const MAX_VOICEOVER_CHARS = 20000;
