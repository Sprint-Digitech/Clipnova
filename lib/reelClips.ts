import path from "path";
import fs from "fs/promises";

export const REEL_TEMP_DIR = path.resolve(process.env.TEMP_DIR || "./temp");

/**
 * The user's own clips for the shots of one reference analysis, picked from their
 * computer in the Reel panel: temp/reel_clip_<analysisJobId>_<shot>.<ext>
 */
export async function findShotClips(analysisJobId: string): Promise<Map<number, string>> {
  const prefix = `reel_clip_${path.basename(analysisJobId)}_`;
  const clips = new Map<number, string>();
  const names = await fs.readdir(REEL_TEMP_DIR).catch(() => [] as string[]);
  for (const name of names) {
    if (!name.startsWith(prefix) || name.endsWith(".upload")) continue;
    const shot = Number(name.slice(prefix.length).split(".")[0]);
    if (Number.isInteger(shot) && shot > 0) clips.set(shot, path.join(REEL_TEMP_DIR, name));
  }
  return clips;
}

/** Delete every clip the user added for one reference analysis. */
export async function removeShotClips(analysisJobId: string) {
  const clips = await findShotClips(analysisJobId);
  await Promise.all([...clips.values()].map((p) => fs.unlink(p).catch(() => {})));
  await fs.unlink(trimsPath(analysisJobId)).catch(() => {});
}

/** Where each shot's clip starts playing (seconds into the user's clip), chosen with Trim: temp/reel_trim_<analysisJobId>.json */
function trimsPath(analysisJobId: string) {
  return path.join(REEL_TEMP_DIR, `reel_trim_${path.basename(analysisJobId)}.json`);
}

export async function readShotTrims(analysisJobId: string): Promise<Record<string, number>> {
  try {
    const raw = JSON.parse(await fs.readFile(trimsPath(analysisJobId), "utf-8"));
    const trims: Record<string, number> = {};
    for (const [shot, start] of Object.entries(raw || {})) {
      const value = Number(start);
      if (Number.isInteger(Number(shot)) && Number.isFinite(value) && value > 0) trims[shot] = value;
    }
    return trims;
  } catch {
    return {};
  }
}

/** Set (or with start <= 0, clear) the trim start of one shot's clip. */
export async function writeShotTrim(analysisJobId: string, shot: number, start: number) {
  const trims = await readShotTrims(analysisJobId);
  if (start > 0) trims[String(shot)] = Math.round(start * 1000) / 1000;
  else delete trims[String(shot)];
  const file = trimsPath(analysisJobId);
  if (Object.keys(trims).length === 0) {
    await fs.unlink(file).catch(() => {});
    return;
  }
  await fs.mkdir(REEL_TEMP_DIR, { recursive: true });
  await fs.writeFile(`${file}.tmp`, JSON.stringify(trims));
  await fs.rename(`${file}.tmp`, file);
}
