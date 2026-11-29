import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "fs";
import fs from "fs/promises";
import path from "path";
import { Readable } from "stream";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";

interface Params {
  params: Promise<{ kind: string; file: string }>;
}

const CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
};

/**
 * Serves uploaded and rendered media. Next.js only serves files that existed in
 * public/ at build time, so runtime uploads/exports are streamed from here
 * (next.config.mjs rewrites /uploads/* and /exports/* to this route).
 * Supports HTTP Range requests so the editor's <video> element can seek.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { kind, file } = await params;
  if ((kind !== "uploads" && kind !== "exports") || file !== path.basename(file)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const publicUrl = `/${kind}/${file}`;
  const owned =
    kind === "uploads"
      ? (await prisma.project.findFirst({
          where: {
            userId: session.userId,
            OR: [{ sourceVideo: publicUrl }, { thumbnailUrl: publicUrl }],
          },
          select: { id: true },
        })) ||
        // Processed clip audio (vocal remover / noise reduction) lives in uploads too
        (await prisma.job.findFirst({
          where: { outputPath: publicUrl, project: { userId: session.userId } },
          select: { id: true },
        }))
      : await prisma.job.findFirst({
          where: { outputPath: publicUrl, project: { userId: session.userId } },
          select: { id: true },
        });

  if (!owned) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const absolutePath = StorageService.resolvePublicUrl(publicUrl);
  if (!absolutePath) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  let size: number;
  try {
    size = (await fs.stat(absolutePath)).size;
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const contentType = CONTENT_TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };

  const range = req.headers.get("range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    let start: number;
    let end: number;
    if (match[1]) {
      start = parseInt(match[1], 10);
      end = match[2] ? Math.min(parseInt(match[2], 10), size - 1) : size - 1;
    } else {
      // Suffix range: last N bytes
      start = Math.max(0, size - parseInt(match[2], 10));
      end = size - 1;
    }

    if (start > end || start >= size) {
      return new NextResponse(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${size}` },
      });
    }

    const stream = Readable.toWeb(createReadStream(absolutePath, { start, end })) as ReadableStream;
    return new NextResponse(stream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${size}`,
      },
    });
  }

  const stream = Readable.toWeb(createReadStream(absolutePath)) as ReadableStream;
  return new NextResponse(stream, {
    status: 200,
    headers: { ...baseHeaders, "Content-Length": String(size) },
  });
}
