import path from "path";
import fs from "fs/promises";
import crypto from "crypto";

const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || "./public/uploads");
const EXPORT_DIR = path.resolve(process.env.EXPORT_DIR || "./public/exports");
const TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

// Ensure directories exist
async function ensureDirs() {
  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  await fs.mkdir(EXPORT_DIR, { recursive: true });
  await fs.mkdir(TEMP_DIR, { recursive: true });
}
ensureDirs().catch(console.error);

export const ALLOWED_VIDEO_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-matroska",
];

export const ALLOWED_AUDIO_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/aac",
  "audio/ogg",
];

export const MAX_FILE_SIZE = 500 * 1024 * 1024; // 500MB

export function sanitizeFilename(originalName: string): string {
  // Extract extension safely
  const ext = path.extname(originalName).toLowerCase();
  // Generate random prefix
  const random = crypto.randomBytes(16).toString("hex");
  return `${Date.now()}_${random}${ext}`;
}

export function validateSafePath(baseDir: string, filePath: string): boolean {
  const resolved = path.resolve(baseDir, filePath);
  return resolved === baseDir || resolved.startsWith(baseDir + path.sep);
}

export interface StoredFile {
  filename: string;
  originalName: string;
  size: number;
  mimeType: string;
  absolutePath: string;
  publicUrl: string;
}

export const StorageService = {
  /**
   * Save an uploaded file buffer securely to local storage.
   */
  async saveUpload(
    buffer: Buffer,
    originalName: string,
    mimeType: string
  ): Promise<StoredFile> {
    if (!ALLOWED_VIDEO_TYPES.includes(mimeType) && !ALLOWED_AUDIO_TYPES.includes(mimeType)) {
      throw new Error(`Unsupported media type: ${mimeType}`);
    }

    if (buffer.length > MAX_FILE_SIZE) {
      throw new Error(`File exceeds maximum size limit of 500MB`);
    }

    const safeName = sanitizeFilename(originalName);
    const absolutePath = path.join(UPLOAD_DIR, safeName);

    if (!validateSafePath(UPLOAD_DIR, absolutePath)) {
      throw new Error("Invalid destination path");
    }

    await fs.writeFile(absolutePath, buffer);

    return {
      filename: safeName,
      originalName,
      size: buffer.length,
      mimeType,
      absolutePath,
      publicUrl: `/uploads/${safeName}`,
    };
  },

  /**
   * Move a fully received upload (assembled from chunks in the temp folder) into
   * the uploads folder under a random safe name.
   */
  async adoptUpload(tempPath: string, originalName: string, mimeType: string): Promise<StoredFile> {
    if (!ALLOWED_VIDEO_TYPES.includes(mimeType)) {
      throw new Error(`Unsupported media type: ${mimeType}`);
    }
    if (!validateSafePath(TEMP_DIR, tempPath)) {
      throw new Error("Invalid upload path");
    }

    const { size } = await fs.stat(tempPath);
    if (size > MAX_FILE_SIZE) {
      throw new Error(`File exceeds maximum size limit of 500MB`);
    }

    const safeName = sanitizeFilename(originalName);
    const absolutePath = path.join(UPLOAD_DIR, safeName);
    await fs.rename(tempPath, absolutePath);

    return {
      filename: safeName,
      originalName,
      size,
      mimeType,
      absolutePath,
      publicUrl: `/uploads/${safeName}`,
    };
  },

  getUploadPath(filename: string): string {
    const fullPath = path.join(UPLOAD_DIR, path.basename(filename));
    return fullPath;
  },

  getExportPath(filename: string): string {
    const fullPath = path.join(EXPORT_DIR, path.basename(filename));
    return fullPath;
  },

  /**
   * Map a public media URL ("/uploads/x.mp4" or "/exports/y.mp4") to its absolute path on disk.
   */
  resolvePublicUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    const match = url.match(/^\/(uploads|exports)\/([^/\\]+)$/);
    if (!match) return null;
    const baseDir = match[1] === "uploads" ? UPLOAD_DIR : EXPORT_DIR;
    return path.join(baseDir, path.basename(match[2]));
  },

  async deleteFile(absolutePath: string): Promise<boolean> {
    try {
      if (
        validateSafePath(UPLOAD_DIR, absolutePath) ||
        validateSafePath(EXPORT_DIR, absolutePath) ||
        validateSafePath(TEMP_DIR, absolutePath)
      ) {
        await fs.unlink(absolutePath);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },
};

export default StorageService;
