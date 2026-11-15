/**
 * Browser-side video upload in 50 MB pieces. Large files then pass through
 * proxies and tunnels that limit request size (Cloudflare: 100 MB per request).
 */
const CHUNK_SIZE = 50 * 1024 * 1024;
const MAX_RETRIES = 3;

function randomId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Uploads the file and resolves with the server's final JSON response
 * ({ project, metadata, file }). onProgress receives 0-100 for the transfer.
 */
export async function uploadVideoInChunks(
  projectId: string,
  file: File,
  onProgress?: (percent: number) => void
): Promise<any> {
  const uploadId = randomId();
  const total = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
  const type = file.type || "video/mp4";

  for (let index = 0; index < total; index++) {
    const offset = index * CHUNK_SIZE;
    const piece = file.slice(offset, Math.min(file.size, offset + CHUNK_SIZE));
    const query = new URLSearchParams({
      uploadId,
      index: String(index),
      total: String(total),
      offset: String(offset),
      name: file.name,
      type,
    });

    let lastError = "Video upload failed";
    let done = false;
    for (let attempt = 0; attempt < MAX_RETRIES && !done; attempt++) {
      try {
        const res = await fetch(`/api/projects/${projectId}/upload?${query}`, {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: piece,
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          onProgress?.(Math.round(((index + 1) / total) * 100));
          if (index === total - 1) return data;
          done = true;
        } else if (res.status >= 500 || res.status === 409) {
          lastError = data.error || `Upload failed (${res.status})`;
          if (res.status === 409) break; // out of sync: restarting is the only safe option
        } else {
          throw new Error(data.error || `Upload failed (${res.status})`);
        }
      } catch (err: any) {
        if (err instanceof TypeError) {
          lastError = "Network error while uploading. Check your connection.";
        } else {
          throw err;
        }
      }
    }
    if (!done) throw new Error(lastError);
  }
  throw new Error("Video upload failed");
}
