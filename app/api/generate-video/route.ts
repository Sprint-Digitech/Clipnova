import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";
import { startVeoGeneration, veoConfigured, VEO_DURATIONS, VeoOptions, VeoImage, MAX_REFERENCES } from "@/lib/veo";

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** Is AI video generation available on this server? */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ enabled: veoConfigured() });
}

/**
 * Generate a video from a text prompt with Gemini Omni.
 * Body: { prompt, negativePrompt?, title?, aspectRatio: "16:9"|"9:16", durationSeconds: 4|6|8|10|15,
 *         resolution?: "720p"|"1080p", startFrame?: dataURL, references?: dataURL[] (max 6),
 *         enhance?: boolean (default true), image?: dataURL (old name for startFrame) }
 * Creates a project and a VIDEO_GENERATION job; poll /api/jobs/<job.id> until COMPLETED.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!veoConfigured()) {
    return NextResponse.json({ error: "AI video generation is not set up on this server yet." }, { status: 503 });
  }

  const body = await req.json().catch(() => ({}));
  const prompt = String(body.prompt || "").trim();
  if (prompt.length < 5) {
    return NextResponse.json({ error: "Describe the video you want (at least a few words)." }, { status: 400 });
  }
  if (prompt.length > 4000) {
    return NextResponse.json({ error: "The prompt is too long (4000 characters max)." }, { status: 400 });
  }

  const aspectRatio = body.aspectRatio === "16:9" ? "16:9" : "9:16";
  const durationSeconds = VEO_DURATIONS.includes(Number(body.durationSeconds) as any)
    ? (Number(body.durationSeconds) as VeoOptions["durationSeconds"])
    : 8;
  const resolution = body.resolution === "1080p" ? "1080p" : "720p";
  const negativePrompt = String(body.negativePrompt || "").trim().slice(0, 1000) || undefined;

  // Optional photos, sent as data URLs (the browser resizes them to JPEG first)
  function parseImage(value: unknown): VeoImage | string {
    const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(String(value));
    if (!match) return "Photos must be JPEG or PNG images.";
    if ((match[2].length * 3) / 4 > MAX_IMAGE_BYTES) return "A photo is too large (10 MB max).";
    return { mimeType: match[1] as VeoImage["mimeType"], data: match[2] };
  }

  let startFrame: VeoImage | undefined;
  const startValue = body.startFrame || body.image;
  if (startValue) {
    const parsed = parseImage(startValue);
    if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
    startFrame = parsed;
  }

  const references: VeoImage[] = [];
  if (body.references !== undefined) {
    if (!Array.isArray(body.references)) {
      return NextResponse.json({ error: "references must be a list of photos." }, { status: 400 });
    }
    if (body.references.length > MAX_REFERENCES) {
      return NextResponse.json({ error: `Up to ${MAX_REFERENCES} reference photos.` }, { status: 400 });
    }
    for (const value of body.references) {
      const parsed = parseImage(value);
      if (typeof parsed === "string") return NextResponse.json({ error: parsed }, { status: 400 });
      references.push(parsed);
    }
  }
  const enhance = body.enhance !== false;

  // One generation at a time on this server (each one costs money and takes minutes)
  const running = await prisma.job.findMany({
    where: { type: "VIDEO_GENERATION", status: "PROCESSING" },
    select: { id: true },
  });
  if (running.some((j) => JobService.isJobRunning(j.id))) {
    return NextResponse.json(
      { error: "Another AI video is being generated right now. Please wait for it to finish." },
      { status: 409 }
    );
  }

  const title = String(body.title || "").trim().slice(0, 120) || `AI: ${prompt.slice(0, 60)}`;
  const project = await prisma.project.create({
    data: { userId: session.userId, title, aspectRatio, status: "DRAFT" },
  });

  try {
    const job = await startVeoGeneration(project.id, {
      prompt,
      negativePrompt,
      aspectRatio,
      durationSeconds,
      resolution,
      startFrame,
      references,
      enhance,
    });
    return NextResponse.json({ project, job }, { status: 202 });
  } catch (error: any) {
    console.error("Start video generation error:", error);
    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    return NextResponse.json({ error: "Could not start video generation." }, { status: 500 });
  }
}
