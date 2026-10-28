import { spawn, execFile } from "child_process";
import path from "path";
import util from "util";
import fs from "fs/promises";

const execFileAsync = util.promisify(execFile);

const FFMPEG_BIN = path.resolve(process.env.FFMPEG_PATH || "./bin/ffmpeg.exe");
const FFPROBE_BIN = path.resolve(process.env.FFPROBE_PATH || "./bin/ffprobe.exe");

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  fps: number;
  aspectRatio: "9:16" | "16:9" | "1:1";
  hasAudio: boolean;
  bitrate?: number;
}

export const MediaService = {
  /**
   * Probe media details using ffprobe.
   */
  async probeVideo(filePath: string): Promise<VideoMetadata> {
    const args = [
      "-v", "quiet",
      "-print_format", "json",
      "-show_format",
      "-show_streams",
      filePath,
    ];

    const { stdout } = await execFileAsync(FFPROBE_BIN, args);
    const data = JSON.parse(stdout);

    const videoStream = data.streams?.find((s: any) => s.codec_type === "video");
    const audioStream = data.streams?.find((s: any) => s.codec_type === "audio");

    if (!videoStream) {
      throw new Error("No video stream found in uploaded file.");
    }

    const width = parseInt(videoStream.width || "1080", 10);
    const height = parseInt(videoStream.height || "1920", 10);
    const duration = parseFloat(data.format?.duration || videoStream.duration || "0");

    // Calculate fps
    let fps = 30;
    if (videoStream.r_frame_rate) {
      const [num, den] = videoStream.r_frame_rate.split("/").map(Number);
      if (den && num) {
        fps = Math.round(num / den);
      }
    }

    // Determine aspect ratio category
    let aspectRatio: "9:16" | "16:9" | "1:1" = "9:16";
    const ratio = width / height;
    if (Math.abs(ratio - 9 / 16) < 0.2 || height > width) {
      aspectRatio = "9:16";
    } else if (Math.abs(ratio - 16 / 9) < 0.2 || width > height) {
      aspectRatio = "16:9";
    } else {
      aspectRatio = "1:1";
    }

    return {
      duration,
      width,
      height,
      fps: fps || 30,
      aspectRatio,
      hasAudio: !!audioStream,
      bitrate: parseInt(data.format?.bit_rate || "0", 10),
    };
  },

  /**
   * Generate thumbnail frame from video using ffmpeg.
   */
  async generateThumbnail(videoPath: string, outputThumbPath: string, seekSec: number = 1.0): Promise<string> {
    const args = [
      "-y",
      "-ss", seekSec.toString(),
      "-i", videoPath,
      "-vframes", "1",
      "-q:v", "3",
      outputThumbPath,
    ];

    try {
      await execFileAsync(FFMPEG_BIN, args);
      return outputThumbPath;
    } catch (error) {
      // If 1.0s fails (e.g. video shorter than 1s), seek 0.0s
      const fallbackArgs = [
        "-y",
        "-ss", "0.0",
        "-i", videoPath,
        "-vframes", "1",
        "-q:v", "3",
        outputThumbPath,
      ];
      await execFileAsync(FFMPEG_BIN, fallbackArgs);
      return outputThumbPath;
    }
  },

  /**
   * Extract audio to 16kHz mono WAV for speech recognition.
   */
  async extractAudio(videoPath: string, outputWavPath: string): Promise<string> {
    const args = [
      "-y",
      "-i", videoPath,
      "-vn",
      "-acodec", "pcm_s16le",
      "-ar", "16000",
      "-ac", "1",
      outputWavPath,
    ];

    await execFileAsync(FFMPEG_BIN, args);
    return outputWavPath;
  },
};

export default MediaService;
