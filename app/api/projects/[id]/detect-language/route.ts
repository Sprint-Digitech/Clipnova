import { NextRequest, NextResponse } from "next/server";
import path from "path";
import fs from "fs/promises";
import { execFile } from "child_process";
import util from "util";
import prisma from "@/lib/db";
import { getSession } from "@/lib/auth";
import StorageService from "@/lib/storage";

const execFileAsync = util.promisify(execFile);
const PYTHON_PATH = process.env.PYTHON_PATH || "python";
const TRANSCRIBE_SCRIPT = path.resolve("./worker/transcribe.py");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

interface Params {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: Params) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  try {
    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project || !project.sourceVideo) {
      return NextResponse.json({ error: "Project or video source not found." }, { status: 404 });
    }

    if (project.userId !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const videoFilename = project.sourceVideo.replace(/^\/uploads\//, "");
    const videoAbsolutePath = StorageService.getUploadPath(videoFilename);
    await fs.mkdir(TEMP_DIR, { recursive: true });
    const outputJsonPath = path.join(TEMP_DIR, `lang_detect_${id}_${Date.now()}.json`);

    const args = [
      TRANSCRIBE_SCRIPT,
      "--video-path", videoAbsolutePath,
      "--output-json", outputJsonPath,
      "--detect-language-only",
      "--model-size", "auto",
    ];

    try {
      await execFileAsync(PYTHON_PATH, args, {
        env: { ...process.env, PYTHONIOENCODING: "utf-8" },
        maxBuffer: 10 * 1024 * 1024,
      });
      const rawData = await fs.readFile(outputJsonPath, "utf-8");
      const result = JSON.parse(rawData);
      return NextResponse.json({ success: true, detection: result });
    } finally {
      await fs.unlink(outputJsonPath).catch(() => {});
    }
  } catch (error: any) {
    console.error("Detect language error:", error);
    // Do not invent a language here: the wizard lets the user pick one manually.
    return NextResponse.json(
      { success: false, error: "Could not detect the spoken language automatically." },
      { status: 500 }
    );
  }
}
