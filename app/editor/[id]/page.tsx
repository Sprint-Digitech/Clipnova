import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import EditorWorkspace from "@/components/editor/EditorWorkspace";
import JobService from "@/lib/queue";

// Always read captions fresh from the database
export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

export default async function EditorPage({ params }: Props) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  const { id } = await params;

  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      captions: {
        orderBy: { index: "asc" },
      },
      audioTracks: true,
      jobs: {
        orderBy: { createdAt: "desc" },
        take: 3,
      },
    },
  });

  if (!project) {
    redirect("/dashboard");
  }

  if (project.userId !== session.userId) {
    redirect("/dashboard");
  }

  // A transcription still running in the background (the user left the wizard
  // mid-way): the editor resumes it instead of asking to generate captions again
  const runningTranscription = await prisma.job.findFirst({
    where: { projectId: id, type: "TRANSCRIPTION", status: "PROCESSING" },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  const activeTranscriptionJobId =
    runningTranscription && JobService.isJobRunning(runningTranscription.id) ? runningTranscription.id : null;

  return <EditorWorkspace initialProject={{ ...project, activeTranscriptionJobId }} />;
}
