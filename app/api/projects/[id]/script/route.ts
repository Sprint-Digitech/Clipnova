import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";

/**
 * Full script of the project's video in Hindi (original), Hinglish or English.
 * Runs worker/full_script.py in the background and caches the result per video.
 * Captions are never read or changed here.
 *
 *   GET  ?lang=hindi|hinglish|english  -> { status: "idle" | "running" | "done" | "failed", ... }
 *                                         done also carries segments: [{ start, end, text }] (seconds)
 *                                         and edited: true when the user changed the text
 *   PUT  { lang, segments, text }      -> saves the user's edits for that language
 *   PUT  { lang, reset: true }         -> drops the edits, back to what was heard
 *   POST { lang }                      -> starts the worker (no-op if already running/done)
 */

type Lang = "hindi" | "hinglish" | "english";
type Mode = "original" | "english";

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const SCRIPT_PATH = path.join(path.resolve("."), "worker", "full_script.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

interface RunState {
  status: "running" | "failed";
  progress: number;
  message: string;
  error?: string;
  sourceVideo: string;
}

// Survives Next.js hot reloads in dev
const g = globalThis as unknown as { __scriptRuns?: Map<string, RunState> };
const runs = (g.__scriptRuns ??= new Map<string, RunState>());

function parseLang(value: unknown): Lang | null {
  return value === "hindi" || value === "hinglish" || value === "english" ? value : null;
}

// Hindi and Hinglish come out of the same run
const modeFor = (lang: Lang): Mode => (lang === "english" ? "english" : "original");
const runKey = (projectId: string, mode: Mode) => `${projectId}:${mode}`;
const cachePath = (projectId: string, mode: Mode) =>
  path.join(TEMP_DIR, `script_${path.basename(projectId)}_${mode}.json`);

async function readCache(projectId: string, mode: Mode, sourceVideo: string): Promise<any | null> {
  try {
    const data = JSON.parse(await fs.readFile(cachePath(projectId, mode), "utf-8"));
    // Caches written before timed lines existed are treated as stale
    return data.sourceVideo === sourceVideo && Array.isArray(data.segments) ? data : null;
  } catch {
    return null;
  }
}

function segmentsFor(data: any, lang: Lang) {
  const key = lang === "english" ? "english" : lang === "hinglish" ? "hinglish" : "original";
  return (data.segments || [])
    .map((s: any) => ({ start: s.start, end: s.end, text: (s[key] || "").trim() }))
    .filter((s: any) => s.text);
}

function textFor(data: any, lang: Lang): string {
  if (lang === "english") return data.english || "";
  if (lang === "hinglish") return data.hinglish || "";
  return data.original || "";
}

async function loadProject(projectId: string) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { userId: true, sourceVideo: true },
  });
  if (!project) return { error: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  if (project.userId !== session.userId) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  if (!project.sourceVideo) {
    return { error: NextResponse.json({ error: "Upload a video first." }, { status: 400 }) };
  }
  return { sourceVideo: project.sourceVideo };
}

async function statusFor(projectId: string, lang: Lang, sourceVideo: string) {
  const mode = modeFor(lang);
  const cached = await readCache(projectId, mode, sourceVideo);
  if (cached) {
    const edit = cached.edits?.[lang];
    return {
      status: "done",
      text: typeof edit?.text === "string" ? edit.text : textFor(cached, lang),
      segments: Array.isArray(edit?.segments) ? edit.segments : segmentsFor(cached, lang),
      edited: !!edit,
      languageName: cached.languageName,
    };
  }
  const run = runs.get(runKey(projectId, mode));
  if (run && run.sourceVideo === sourceVideo) {
    return { status: run.status, progress: run.progress, message: run.message, error: run.error };
  }
  return { status: "idle" };
}

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const lang = parseLang(req.nextUrl.searchParams.get("lang"));
  if (!lang) return NextResponse.json({ error: "Unknown language" }, { status: 400 });

  const loaded = await loadProject(projectId);
  if ("error" in loaded) return loaded.error;
  return NextResponse.json(await statusFor(projectId, lang, loaded.sourceVideo));
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const body = await req.json().catch(() => ({}));
  const lang = parseLang(body.lang);
  if (!lang) return NextResponse.json({ error: "Unknown language" }, { status: 400 });

  const loaded = await loadProject(projectId);
  if ("error" in loaded) return loaded.error;
  const { sourceVideo } = loaded;

  const current = await statusFor(projectId, lang, sourceVideo);
  if (current.status === "done" || current.status === "running") return NextResponse.json(current);

  const mode = modeFor(lang);
  const key = runKey(projectId, mode);
  await fs.mkdir(TEMP_DIR, { recursive: true });
  const outPath = path.join(TEMP_DIR, `script_${path.basename(projectId)}_${mode}_${Date.now()}.tmp.json`);
  const videoPath = StorageService.getUploadPath(sourceVideo.replace(/^\/uploads\//, ""));

  const state: RunState = { status: "running", progress: 1, message: "Starting", sourceVideo };
  runs.set(key, state);

  const child = spawn(
    PYTHON_PATH,
    [SCRIPT_PATH, "--video-path", videoPath, "--output-json", outPath, "--mode", mode],
    { env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } }
  );

  let stdoutBuffer = "";
  let stderrTail = "";
  let finished = false;
  const fail = (message: string) => {
    if (finished) return;
    finished = true;
    runs.set(key, { ...state, status: "failed", error: message });
    fs.unlink(outPath).catch(() => {});
  };

  child.stdout.on("data", (data) => {
    stdoutBuffer += data.toString();
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith("PROGRESS:")) continue;
      const [, pct, ...msg] = line.split(":");
      const percent = parseInt(pct, 10);
      if (!isNaN(percent) && percent > state.progress) state.progress = Math.min(99, percent);
      if (msg.length) state.message = msg.join(":");
    }
  });
  child.stderr.on("data", (data) => {
    stderrTail = (stderrTail + data.toString()).slice(-2000);
  });
  child.on("error", (err) => fail(`Could not start worker (${PYTHON_PATH}): ${err.message}`));
  child.on("close", async (code) => {
    if (finished) return;
    if (code !== 0) {
      const last = stderrTail.trim().split(/\r?\n/).slice(-2).join(" | ");
      fail(`Script worker failed${last ? `: ${last}` : ""}`);
      return;
    }
    try {
      const data = JSON.parse(await fs.readFile(outPath, "utf-8"));
      await fs.writeFile(cachePath(projectId, mode), JSON.stringify({ ...data, sourceVideo }), "utf-8");
      await fs.unlink(outPath).catch(() => {});
      finished = true;
      runs.delete(key);
    } catch (err: any) {
      fail(`Could not read the script: ${err.message}`);
    }
  });

  return NextResponse.json({ status: "running", progress: state.progress, message: state.message });
}

const MAX_TEXT_CHARS = 200_000;

function cleanSegments(value: unknown) {
  if (!Array.isArray(value) || value.length > 5000) return null;
  const out = [];
  for (const s of value) {
    const start = Number(s?.start);
    const end = Number(s?.end);
    if (!isFinite(start) || !isFinite(end) || end < start) return null;
    out.push({ start, end, text: String(s?.text ?? "").slice(0, 5000) });
  }
  return out;
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const body = await req.json().catch(() => ({}));
  const lang = parseLang(body.lang);
  if (!lang) return NextResponse.json({ error: "Unknown language" }, { status: 400 });

  const loaded = await loadProject(projectId);
  if ("error" in loaded) return loaded.error;

  const mode = modeFor(lang);
  const cached = await readCache(projectId, mode, loaded.sourceVideo);
  if (!cached) return NextResponse.json({ error: "Script is not ready yet." }, { status: 409 });

  const edits = { ...(cached.edits || {}) };
  if (body.reset) {
    delete edits[lang];
  } else {
    const segments = cleanSegments(body.segments);
    if (!segments) return NextResponse.json({ error: "Invalid timed lines" }, { status: 400 });
    if (typeof body.text !== "string" || body.text.length > MAX_TEXT_CHARS) {
      return NextResponse.json({ error: "Invalid script text" }, { status: 400 });
    }
    edits[lang] = { segments, text: body.text };
  }

  await fs.writeFile(cachePath(projectId, mode), JSON.stringify({ ...cached, edits }), "utf-8");
  return NextResponse.json(await statusFor(projectId, lang, loaded.sourceVideo));
}
