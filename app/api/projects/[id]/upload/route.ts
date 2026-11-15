import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService, { MAX_FILE_SIZE } from "@/lib/storage";
import { processUploadedVideo } from "@/lib/videoUpload";

interface Params {
  params: Promise<{ id: string }>;
}

const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");
const MAX_CHUNK_BYTES = 95 * 1024 * 1024; // Cloudflare tunnels reject request bodies over 100 MB
const STALE_PART_MS = 24 * 60 * 60 * 1000;

/**
 * Upload a video for a project.
 *
 * Chunked (used by the app): the browser sends the file in pieces as raw bytes,
 *   POST ?uploadId=<hex>&index=<n>&total=<count>&offset=<bytes before this piece>&name=<file name>&type=<mime>
 * Pieces are appended to a temp file; the last piece triggers processing. This keeps
 * every request small enough for proxies/tunnels with body size limits.
 *
 * Single request (multipart form field "file") is still accepted for small files.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({ where: { id } });
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden: Not your project" }, { status: 403 });
    }

    const q = req.nextUrl.searchParams;
    if (q.has("uploadId")) {
      return handleChunk(req, project);
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ error: "No video file provided" }, { status: 400 });
    }
    const stored = await StorageService.saveUpload(Buffer.from(await file.arrayBuffer()), file.name, file.type || "video/mp4");
    return respond(await processUploadedVideo(project, stored));
  } catch (error: any) {
    console.error("Upload video error:", error);
    return NextResponse.json({ error: error.message || "Failed to process video upload" }, { status: 500 });
  }
}

async function handleChunk(req: NextRequest, project: NonNullable<Awaited<ReturnType<typeof prisma.project.findUnique>>>) {
  const q = req.nextUrl.searchParams;
  const uploadId = q.get("uploadId") || "";
  const index = Number(q.get("index"));
  const total = Number(q.get("total"));
  const offset = Number(q.get("offset"));
  const name = (q.get("name") || "video.mp4").slice(0, 200);
  const type = q.get("type") || "video/mp4";

  if (!/^[a-f0-9]{16,64}$/.test(uploadId) || !Number.isInteger(index) || !Number.isInteger(total) ||
      !Number.isInteger(offset) || index < 0 || total < 1 || index >= total || offset < 0) {
    return NextResponse.json({ error: "Invalid upload chunk parameters" }, { status: 400 });
  }

  await fs.mkdir(TEMP_DIR, { recursive: true });
  const partPath = path.join(TEMP_DIR, `upload_${project.id}_${uploadId}.part`);

  if (index === 0) {
    await removeStaleParts();
    await fs.rm(partPath, { force: true });
  }

  // Pieces must arrive in order; a retried piece is accepted only at the right offset
  const currentSize = await fs.stat(partPath).then((s) => s.size).catch(() => 0);
  if (currentSize !== offset) {
    return NextResponse.json(
      { error: "Upload out of sync, please try again.", expectedOffset: currentSize },
      { status: 409 }
    );
  }

  const chunk = Buffer.from(await req.arrayBuffer());
  if (chunk.length === 0 || chunk.length > MAX_CHUNK_BYTES) {
    return NextResponse.json({ error: "Invalid chunk size" }, { status: 400 });
  }
  if (offset + chunk.length > MAX_FILE_SIZE) {
    await fs.rm(partPath, { force: true });
    return NextResponse.json({ error: "File exceeds maximum size limit of 500MB" }, { status: 413 });
  }
  await fs.appendFile(partPath, chunk);

  if (index < total - 1) {
    return NextResponse.json({ received: offset + chunk.length });
  }

  try {
    const stored = await StorageService.adoptUpload(partPath, name, type);
    return respond(await processUploadedVideo(project, stored));
  } catch (err) {
    await fs.rm(partPath, { force: true });
    throw err;
  }
}

function respond(result: Awaited<ReturnType<typeof processUploadedVideo>>) {
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ project: result.project, metadata: result.metadata, file: result.file });
}

/** Delete pieces of uploads that were abandoned more than a day ago. */
async function removeStaleParts() {
  const entries = await fs.readdir(TEMP_DIR).catch(() => [] as string[]);
  const now = Date.now();
  for (const entry of entries) {
    if (!entry.startsWith("upload_") || !entry.endsWith(".part")) continue;
    const full = path.join(TEMP_DIR, entry);
    const stat = await fs.stat(full).catch(() => null);
    if (stat && now - stat.mtimeMs > STALE_PART_MS) await fs.rm(full, { force: true });
  }
}
