import { redirect } from "next/navigation";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import EditorWorkspace from "@/components/editor/EditorWorkspace";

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

  return <EditorWorkspace initialProject={project} />;
}
