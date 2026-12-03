import { NextRequest, NextResponse } from "next/server";
import { spawn } from "child_process";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";
import { findVoice, MAX_VOICEOVER_CHARS, VOICE_SAMPLE_TEXT } from "@/lib/voices";
import { parseTimedScript } from "@/lib/timedScript";

/**
 * Local voice-over (worker/voiceover.py, Kokoro model on this machine; nothing
 * leaves the server). Each run is a Job of type VOICEOVER whose outputPath is the
 * MP3 in uploads, so /uploads/<file> is served only to the project owner.
 *
 *   POST { text, voiceId, speed }   -> { job }       full voice-over. When the text carries
 *                                                    timestamps ([00:03.20 - 00:06.85] ... or SRT),
 *                                                    every line is spoken at its own time and the
 *                                                    timestamps themselves are never read out.
 *   POST { sample: true, voiceId }  -> { job }       short cached voice sample
 *   GET  ?job=<id>                  -> { job }       status / result
 */

const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const SCRIPT_PATH = path.join(path.resolve("."), "worker", "voiceover.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

interface Params {
  params: Promise<{ id: string }>;
}

function parsePayload(raw: string | null): any {
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

const publicJob = (job: { id: string; status: string; progress: number; error: string | null; outputPath: string | null; payload: string | null }) => ({
  id: job.id,
  status: job.status,
  progress: job.progress,
  error: job.error,
  url: job.status === "COMPLETED" ? job.outputPath : null,
  ...(() => {
    const p = parsePayload(job.payload);
    return { voiceId: p.voiceId, duration: p.duration ?? null, sample: Boolean(p.sample), timed: Boolean(p.timed), squeezed: p.squeezed ?? 0 };
  })(),
});

async function authorize(projectId: string) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { userId: true } });
  if (!project) return NextResponse.json({ error: "Project not found" }, { status: 404 });
  if (project.userId !== session.userId) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  return null;
}

export async function GET(req: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const denied = await authorize(projectId);
  if (denied) return denied;

  const jobId = req.nextUrl.searchParams.get("job");
  if (!jobId) return NextResponse.json({ error: "Missing job id" }, { status: 400 });
  const job = await prisma.job.findFirst({ where: { id: jobId, projectId, type: "VOICEOVER" } });
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ job: publicJob(job) });
}

export async function POST(req: NextRequest, { params }: Params) {
  const { id: projectId } = await params;
  const denied = await authorize(projectId);
  if (denied) return denied;

  const body = await req.json().catch(() => ({}));
  const voice = findVoice(body.voiceId);
  if (!voice) return NextResponse.json({ error: "Choose a voice." }, { status: 400 });

  const sample = body.sample === true;
  const rawText = sample ? VOICE_SAMPLE_TEXT[voice.language] : String(body.text ?? "").trim();
  const timed = sample ? null : parseTimedScript(rawText);
  // In a timed script only the spoken words count toward the limit
  const text = timed ? timed.map((l) => l.text).join("\n") : rawText;
  if (!text) return NextResponse.json({ error: "Write or paste a script first." }, { status: 400 });
  if (text.length > MAX_VOICEOVER_CHARS) {
    return NextResponse.json({ error: `Script is too long (max ${MAX_VOICEOVER_CHARS} characters).` }, { status: 400 });
  }
  const speed = sample ? 1 : Math.min(1.6, Math.max(0.6, Number(body.speed) || 1));

  // Samples are made once per voice and reused
  if (sample) {
    const existing = await prisma.job.findMany({
      where: { projectId, type: "VOICEOVER", status: { in: ["COMPLETED", "PROCESSING"] } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const match = existing.find((j) => {
      const p = parsePayload(j.payload);
      return p.sample && p.voiceId === voice.id;
    });
    if (match && (match.status === "PROCESSING" || (await fileExists(StorageService.resolvePublicUrl(match.outputPath))))) {
      return NextResponse.json({ job: publicJob(match) });
    }
  }

  const payload = { voiceId: voice.id, speed, sample, timed: Boolean(timed) };
  const job = await prisma.job.create({
    data: { projectId, type: "VOICEOVER", status: "PROCESSING", progress: 1, payload: JSON.stringify(payload) },
  });

  const filename = `voiceover_${Date.now()}_${job.id}.mp3`;
  const outputPath = StorageService.getUploadPath(filename);
  await fs.mkdir(TEMP_DIR, { recursive: true });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const textFile = path.join(TEMP_DIR, `voiceover_${job.id}.${timed ? "json" : "txt"}`);
  await fs.writeFile(textFile, timed ? JSON.stringify(timed) : text, "utf-8");

  const child = spawn(
    PYTHON_PATH,
    [
      SCRIPT_PATH,
      timed ? "--segments-file" : "--text-file", textFile,
      "--output", outputPath,
      "--voice", voice.kokoroVoice,
      "--lang", voice.lang,
      "--speed", String(speed),
      "--pitch", String(voice.pitch),
    ],
    { env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" } }
  );

  let stdoutBuffer = "";
  let stderrTail = "";
  let lastProgress = 1;
  let duration: number | null = null;
  let squeezed = 0;
  let finished = false;

  const finish = async (ok: boolean, error = "") => {
    if (finished) return;
    finished = true;
    fs.unlink(textFile).catch(() => {});
    try {
      if (ok) {
        await prisma.job.update({
          where: { id: job.id },
          data: {
            status: "COMPLETED",
            progress: 100,
            outputPath: `/uploads/${filename}`,
            payload: JSON.stringify({ ...payload, duration, squeezed }),
          },
        });
      } else {
        fs.unlink(outputPath).catch(() => {});
        await prisma.job.update({ where: { id: job.id }, data: { status: "FAILED", error } });
      }
    } catch (err) {
      console.error(`[VOICEOVER ${job.id}] could not save result:`, err);
    }
  };

  child.stdout.on("data", (data) => {
    stdoutBuffer += data.toString();
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("RESULT:")) {
        try {
          const result = JSON.parse(line.slice(7));
          duration = Number(result.duration) || null;
          squeezed = Number(result.squeezed) || 0;
        } catch {}
        continue;
      }
      if (!line.startsWith("PROGRESS:")) continue;
      const percent = parseInt(line.split(":")[1], 10);
      if (isNaN(percent) || percent <= lastProgress || percent >= 100) continue;
      lastProgress = percent;
      prisma.job
        .updateMany({ where: { id: job.id, status: "PROCESSING" }, data: { progress: percent } })
        .catch(console.error);
    }
  });
  child.stderr.on("data", (data) => {
    stderrTail = (stderrTail + data.toString()).slice(-2000);
  });
  child.on("error", (err) => finish(false, `Could not start the voice worker (${PYTHON_PATH}): ${err.message}`));
  child.on("close", (code) => {
    if (code === 0) return finish(true);
    const last = stderrTail.trim().split(/\r?\n/).slice(-2).join(" | ");
    finish(false, `Voice-over failed${last ? `: ${last}` : ""}`);
  });

  return NextResponse.json({ job: publicJob(job) });
}

async function fileExists(p: string | null): Promise<boolean> {
  if (!p) return false;
  return fs.access(p).then(() => true, () => false);
}
