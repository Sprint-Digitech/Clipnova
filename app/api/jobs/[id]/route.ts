import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import JobService from "@/lib/queue";

interface Params {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const job = await prisma.job.findUnique({
      where: { id },
      include: {
        project: {
          select: { userId: true },
        },
      },
    });

    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (job.project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // The worker died with the server (restart/crash): report it instead of
    // leaving the client waiting on a job that will never finish
    if (job.status === "PROCESSING" && !JobService.isJobRunning(job.id)) {
      const failed = await prisma.job.update({
        where: { id: job.id },
        data: { status: "FAILED", error: "The server restarted while this was running. Please try again." },
      });
      return NextResponse.json({ job: failed });
    }

    return NextResponse.json({ job });
  } catch (error: any) {
    console.error("Get job error:", error);
    return NextResponse.json({ error: "Failed to fetch job" }, { status: 500 });
  }
}

/** Cancel a running job (e.g. the Cancel button in the captioning wizard). */
export async function DELETE(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const job = await prisma.job.findUnique({
      where: { id },
      include: { project: { select: { userId: true, id: true } } },
    });

    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (job.project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (job.status === "PROCESSING" || job.status === "PENDING") {
      const killed = await JobService.cancelJob(id);
      if (!killed) {
        await prisma.job.update({ where: { id }, data: { status: "CANCELLED" } });
      }
      if (job.type === "TRANSCRIPTION") {
        const captionCount = await prisma.captionSegment.count({ where: { projectId: job.project.id } });
        await prisma.project.update({
          where: { id: job.project.id },
          data: { status: captionCount > 0 ? "READY" : "DRAFT" },
        });
      }
    }

    return NextResponse.json({ success: true });
  } catch (error: any) {
    console.error("Cancel job error:", error);
    return NextResponse.json({ error: "Failed to cancel job" }, { status: 500 });
  }
}
