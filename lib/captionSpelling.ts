/**
 * Spelling fix for captions. Whisper hears Hindi/Hinglish speech in Devanagari and the Roman
 * (Hinglish) letters are made from that by rules, so English words said in Hindi ("salary",
 * "attendance") and many Hindi words come out misspelt. This asks a text model to correct the
 * spelling one word for one word: the number and order of words never change, so every word keeps
 * its own timing. Any line that does not come back word for word keeps its original text, and
 * without an API key (or if the call fails) the captions are returned unchanged.
 */

const INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const MODEL = process.env.CAPTION_SPELL_MODEL || process.env.PROMPT_ENHANCER_MODEL || "gemini-4-hydrogen";
const LINES_PER_CALL = 80;

interface Word {
  word: string;
  [key: string]: unknown;
}
export interface SpellSegment {
  text?: string;
  words?: Word[];
  [key: string]: unknown;
}

function instructions(language: string | undefined, romanHindi: boolean) {
  const lang = romanHindi
    ? `The speech is Hindi / Hinglish written in Roman (English) letters. Write English words with their correct English spelling (salary, payroll, attendance, anomalies, process, employee, dashboard) and Hindi words in the everyday Hinglish spelling most people use (mein, hai, hain, nahi, karte, zaroori, pehle, aur, kya, bahut).`
    : `The speech language code is "${language || "unknown"}". Use the correct standard spelling for that language.`;
  return `You correct the spelling of video captions made by speech recognition.
${lang}
Rules:
- Fix spelling only. Do not translate, rephrase, reorder, add or remove words.
- Return exactly one output word for every input word, in the same order: each line must have the same number of words as the input line.
- Keep any punctuation attached to a word where it was. Keep numbers as they are.
- Product and brand names: use their usual spelling (for example Fovestta, LinkedIn, Naukri).
- If a word is already right, or you are not sure, return it unchanged.
Answer with JSON only, no markdown: {"lines": [["word", "word", ...], ...]} with one array per input line.

INPUT LINES (one per row, as a JSON array of word arrays):
`;
}

function lastText(data: any): string {
  if (typeof data?.output_text === "string") return data.output_text;
  const steps: any[] = data?.steps || data?.outputs || [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    const items = Array.isArray(step?.content) ? step.content : step?.content ? [step.content] : [step];
    const text = items
      .filter((it: any) => it?.type === "text" && it.text)
      .map((it: any) => it.text)
      .join("\n");
    if (text.trim()) return text;
  }
  return "";
}

async function askModel(apiKey: string, prompt: string, lines: string[][]) {
  const res = await fetch(INTERACTIONS_URL, {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      input: [{ type: "text", text: prompt + JSON.stringify(lines) }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
  const answer = lastText(data);
  const json = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
  const out = JSON.parse(json || "{}");
  return Array.isArray(out.lines) ? (out.lines as unknown[]) : [];
}

/**
 * Sends the captions' words to the model with `prompt` and takes back one word for each word.
 * Lines that do not come back word for word keep their text; timings never change.
 */
async function rewriteWords<T extends SpellSegment>(apiKey: string, segments: T[], prompt: string, label: string) {
  const result = segments.map((s) => ({ ...s, words: (s.words || []).map((w) => ({ ...w })) }));
  let changed = 0;
  let failed = 0;
  for (let from = 0; from < result.length; from += LINES_PER_CALL) {
    const chunk = result.slice(from, from + LINES_PER_CALL);
    const lines = chunk.map((s) => s.words!.map((w) => String(w.word ?? "").trim()));
    let fixed: unknown[];
    try {
      fixed = await askModel(apiKey, prompt, lines);
    } catch (err: any) {
      failed += chunk.length;
      console.warn(`[CAPTIONS] ${label} skipped for lines ${from + 1}-${from + chunk.length}: ${err?.message || err}`);
      continue;
    }
    chunk.forEach((seg, i) => {
      const line = fixed[i];
      if (!Array.isArray(line) || line.length !== lines[i].length) return void failed++; // not word for word: keep it
      const ok = line.every((w) => typeof w === "string" && w.trim() && !/\s/.test(w.trim()) && w.trim().length <= 40);
      if (!ok) return void failed++;
      line.forEach((w, k) => {
        const word = (w as string).trim();
        if (word !== lines[i][k]) {
          seg.words![k].word = word;
          changed++;
        }
      });
      seg.text = seg.words!.map((w) => w.word).join(" ");
    });
  }
  if (changed) console.log(`[CAPTIONS] ${label}: ${changed} word(s) changed with ${MODEL}`);
  return { segments: result, changed, failed };
}

/** Returns the segments with corrected word spellings (same words, same timings). */
export async function fixCaptionSpelling<T extends SpellSegment>(
  segments: T[],
  opts: { language?: string; romanHindi?: boolean } = {}
): Promise<T[]> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !segments.length || process.env.CAPTION_SPELLCHECK === "off") return segments;
  const { segments: out } = await rewriteWords(apiKey, segments, instructions(opts.language, !!opts.romanHindi), "spelling fix");
  return out;
}

const TO_HINDI = `You convert video captions into Hindi written in Devanagari (हिंदी वर्णमाला).
The captions are Hindi / Hinglish speech written in English letters (for example "sarve bhi tu", "jivan bhi tu", "main kuchh nahi bhagvaan").
Rules:
- Write every word in Devanagari with correct standard Hindi spelling: right matras (ि ी ु ू े ै ो ौ), halant (्), nukta (ज़ फ़), anusvara and chandrabindu (ं ँ). Examples: sarve → सर्वे, jivan → जीवन, mrity / mrityu → मृत्यु, daata → दाता, bhagvaan → भगवान, kuchh → कुछ, nahi → नहीं, hai → है, main → मैं, mein → में, zaroori → ज़रूरी.
- English words spoken in Hindi are written in Devanagari the way Hindi writers usually spell them (salary → सैलरी, payroll → पेरोल, attendance → अटेंडेंस).
- Words already in Devanagari: keep them, only fixing their spelling. Numbers stay as they are.
- Keep punctuation attached to a word where it was (a full stop may become ।).
- Do not translate meaning, rephrase, reorder, add or remove words: return exactly one output word for every input word, in the same order.
Answer with JSON only, no markdown: {"lines": [["शब्द", "शब्द", ...], ...]} with one array per input line.

INPUT LINES (one per row, as a JSON array of word arrays):
`;

/** Captions in English letters (Hinglish) turned into Hindi in Devanagari, word for word (same timings). */
export async function convertCaptionsToHindi<T extends SpellSegment>(segments: T[]) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Hindi conversion is not set up on this server (GEMINI_API_KEY is missing).");
  return rewriteWords(apiKey, segments, TO_HINDI, "Hindi conversion");
}
