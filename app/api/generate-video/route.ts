import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";
import { startVeoGeneration, veoConfigured, VEO_DURATIONS, VeoOptions } from "@/lib/veo";

/** Is AI video generation available on this server? */
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({ enabled: veoConfigured() });
}

/**
 * Generate a video from a text prompt with Google Veo.
 * Body: { prompt, negativePrompt?, title?, aspectRatio: "16:9"|"9:16", durationSeconds: 4|6|8,
 *         resolution?: "720p"|"1080p", quality?: "fast"|"standard" }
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
  // 1080p is only offered for 8-second clips
  const resolution = body.resolution === "1080p" && durationSeconds === 8 ? "1080p" : "720p";
  const quality = body.quality === "standard" ? "standard" : "fast";
  const negativePrompt = String(body.negativePrompt || "").trim().slice(0, 1000) || undefined;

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
      quality,
    });
    return NextResponse.json({ project, job }, { status: 202 });
  } catch (error: any) {
    console.error("Start video generation error:", error);
    await prisma.project.delete({ where: { id: project.id } }).catch(() => {});
    return NextResponse.json({ error: "Could not start video generation." }, { status: 500 });
  }
}
