import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import { createReadStream } from "fs";
import { Readable } from "stream";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import { ALLOWED_VIDEO_TYPES, MAX_FILE_SIZE } from "@/lib/storage";
import { findShotClips, writeShotTrim, REEL_TEMP_DIR as TEMP_DIR } from "@/lib/reelClips";

interface Params {
  params: Promise<{ id: string }>;
}

const EXTENSIONS: Record<string, string> = {
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
};
const CONTENT_TYPES: Record<string, string> = Object.fromEntries(
  Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]),
);

async function loadAnalysis(params: Params["params"], analysisJobId: string) {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const { id: projectId } = await params;
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { userId: true } });
  if (!project) return { error: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  if (project.userId !== session.userId) return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  const job = analysisJobId ? await prisma.job.findUnique({ where: { id: analysisJobId } }) : null;
  if (!job || job.projectId !== projectId || job.type !== "REEL_ANALYZE" || job.status !== "COMPLETED") {
    return { error: NextResponse.json({ error: "Reference shot analysis expired. Analyze the reel again." }, { status: 404 }) };
  }
  let shots: number[] = [];
  try {
    shots = (JSON.parse(job.payload || "{}").shots || []).map((s: { index: number }) => Number(s.index));
  } catch {
    shots = [];
  }
  return { job, shots: new Set<number>(shots) };
}

/** Save the user's own clip (picked from their computer) for one reference shot. */
export async function POST(req: NextRequest, { params }: Params) {
  let savedPath: string | null = null;
  try {
    const form = await req.formData();
    const analysisJobId = String(form.get("analysisJobId") || "");
    const shot = Number(form.get("shot"));
    const clip = form.get("clip");

    const loaded = await loadAnalysis(params, analysisJobId);
    if (loaded.error) return loaded.error;
    if (!Number.isInteger(shot) || !loaded.shots.has(shot)) {
      return NextResponse.json({ error: "That shot does not exist in the reference reel." }, { status: 400 });
    }
    if (!clip || typeof clip === "string" || clip.size === 0) {
      return NextResponse.json({ error: "Choose a video for this shot." }, { status: 400 });
    }
    if (clip.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: "This video exceeds the 500MB limit." }, { status: 413 });
    }
    const mimeType = clip.type || "video/mp4";
    if (!ALLOWED_VIDEO_TYPES.includes(mimeType)) {
      return NextResponse.json({ error: "Choose an MP4, MOV, WebM, or MKV video." }, { status: 400 });
    }

    await fs.mkdir(TEMP_DIR, { recursive: true });
    const safeId = path.basename(analysisJobId);
    savedPath = path.join(TEMP_DIR, `reel_clip_${safeId}_${shot}${EXTENSIONS[mimeType] || ".mp4"}`);
    const tmpPath = `${savedPath}.upload`;
    await fs.writeFile(tmpPath, Buffer.from(await clip.arrayBuffer()));

    // Replace any clip chosen earlier for this shot
    const existing = (await findShotClips(safeId)).get(shot);
    if (existing && existing !== savedPath) await fs.unlink(existing).catch(() => {});
    await fs.rename(tmpPath, savedPath);
    // A new video starts untrimmed
    await writeShotTrim(safeId, shot, 0);

    return NextResponse.json({ shot });
  } catch (error: any) {
    if (savedPath) await fs.unlink(`${savedPath}.upload`).catch(() => {});
    console.error("Reel clip upload error:", error);
    return NextResponse.json({ error: error.message || "Could not upload this clip." }, { status: 500 });
  }
}

/** Remove the user's clip from one shot so it shows the original reel again. */
export async function DELETE(req: NextRequest, { params }: Params) {
  try {
    const q = req.nextUrl.searchParams;
    const analysisJobId = q.get("analysisJobId") || "";
    const shot = Number(q.get("shot"));
    const loaded = await loadAnalysis(params, analysisJobId);
    if (loaded.error) return loaded.error;
    const existing = (await findShotClips(analysisJobId)).get(shot);
    if (existing) await fs.unlink(existing).catch(() => {});
    await writeShotTrim(analysisJobId, shot, 0);
    return NextResponse.json({ shot });
  } catch (error: any) {
    console.error("Reel clip delete error:", error);
    return NextResponse.json({ error: error.message || "Could not remove this clip." }, { status: 500 });
  }
}

/** Save which part of the user's clip plays in the shot: { analysisJobId, shot, start } (seconds). */
export async function PATCH(req: NextRequest, { params }: Params) {
  try {
    const body = await req.json().catch(() => ({}));
    const analysisJobId = String(body.analysisJobId || "");
    const shot = Number(body.shot);
    const start = Number(body.start);
    const loaded = await loadAnalysis(params, analysisJobId);
    if (loaded.error) return loaded.error;
    if (!Number.isInteger(shot) || !loaded.shots.has(shot)) {
      return NextResponse.json({ error: "That shot does not exist in the reference reel." }, { status: 400 });
    }
    if (!Number.isFinite(start) || start < 0 || start > 24 * 3600) {
      return NextResponse.json({ error: "Invalid trim start." }, { status: 400 });
    }
    if (!(await findShotClips(analysisJobId)).has(shot)) {
      return NextResponse.json({ error: "Add a video to this clip first." }, { status: 404 });
    }
    await writeShotTrim(analysisJobId, shot, start);
    return NextResponse.json({ shot, start });
  } catch (error: any) {
    console.error("Reel clip trim error:", error);
    return NextResponse.json({ error: error.message || "Could not save the trim." }, { status: 500 });
  }
}

/** Stream the user's clip for one shot (with Range support) so the Trim view works after a reload. */
export async function GET(req: NextRequest, { params }: Params) {
  try {
    const q = req.nextUrl.searchParams;
    const analysisJobId = q.get("analysisJobId") || "";
    const shot = Number(q.get("shot"));
    const loaded = await loadAnalysis(params, analysisJobId);
    if (loaded.error) return loaded.error;
    const file = (await findShotClips(analysisJobId)).get(shot);
    if (!file) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const size = (await fs.stat(file)).size;
    const headers: Record<string, string> = {
      "Content-Type": CONTENT_TYPES[path.extname(file).toLowerCase()] || "video/mp4",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") || "");
    if (range && size > 0) {
      let start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2] || 0));
      let end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (!range[1] && !range[2]) start = 0;
      if (start >= size || start > end) {
        return new NextResponse(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
      }
      end = Math.min(end, size - 1);
      const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
      return new NextResponse(stream, {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) },
      });
    }
    const stream = Readable.toWeb(createReadStream(file)) as ReadableStream;
    return new NextResponse(stream, { status: 200, headers: { ...headers, "Content-Length": String(size) } });
  } catch (error: any) {
    console.error("Reel clip stream error:", error);
    return NextResponse.json({ error: "Could not load this clip." }, { status: 500 });
  }
}
