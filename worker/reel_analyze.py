"""
Reel template analyzer.

Reads an edited reel (e.g. an Instagram / CapCut edit) and measures its editing
frame by frame so the same edit can be re-applied to other clips:

  * shots / cuts       - hard cuts, cuts hidden behind flashes or fades
  * dissolves          - cross-fade transitions (position + length)
  * motion             - per-frame camera/edit motion (zoom, pan, rotation, shake)
                         as a similarity transform between consecutive frames
  * overlays           - flashes, fades to black/white/colour (per-frame alpha + colour)
  * preview sprite     - small thumbnails so the editor can show the original shots

Output: one JSON file (+ a JPEG sprite next to it with the same name).
"""
import os
import sys
import json
import math
import base64
import argparse
import subprocess
import tempfile

import numpy as np
import cv2

# Small analysis frames are faster on the CPU; OpenCL start-up made every call slow
cv2.ocl.setUseOpenCL(False)

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, ".."))


def _bin(env_name, default_name):
    path = os.environ.get(env_name) or os.path.join(PROJECT_ROOT, "bin", default_name)
    if not os.path.isabs(path):
        path = os.path.abspath(os.path.join(PROJECT_ROOT, path))
    return path


FFMPEG_BIN = _bin("FFMPEG_PATH", "ffmpeg.exe")
FFPROBE_BIN = _bin("FFPROBE_PATH", "ffprobe.exe")

ANALYSIS_PIXELS = 320 * 568  # analysis resolution (~320x568 for a 9:16 reel)
SPRITE_TILE_W = 72

# Motion sanity limits for one frame step (anything bigger is not camera motion)
MAX_STEP_SCALE = 0.18
MAX_STEP_ROT = 0.2  # radians
MAX_STEP_SHIFT = 0.25  # fraction of the frame
# A real clip in a reel is at least this long; shorter pieces are flashes, strobes or
# whip/blur transitions between clips (or inside one clip) and are not separate clips.
MIN_SHOT_SECONDS = 0.3
# Bump when shot detection changes so older saved analyses are not reused
ANALYSIS_VERSION = 2
# How far around a cut to look for clean (sharp, unflashed) frames when checking it
SCENE_WINDOW_SECONDS = 0.5
# Frames on both sides of a cut show the same scene (one continuous clip) when enough
# features agree on one camera move AND the aligned pictures really match; a very large
# number of agreeing features is enough on its own.
SAME_SCENE_INLIERS = 25
SAME_SCENE_MATCH = 0.6
SAME_SCENE_STRONG_INLIERS = 100


def log(msg):
    print(f"[REEL_ANALYZE] {msg}", flush=True)


def report_progress(percent, message=""):
    print(f"PROGRESS:{int(percent)}:{message}", flush=True)


def even(v):
    return max(2, int(round(v / 2.0)) * 2)


def parse_rate(rate):
    try:
        num, den = str(rate).split("/")
        num, den = float(num), float(den)
        return num / den if den else 0.0
    except (ValueError, ZeroDivisionError):
        return 0.0


def probe(path):
    res = subprocess.run(
        [FFPROBE_BIN, "-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if res.returncode != 0:
        raise RuntimeError("Could not read the reel (ffprobe failed)")
    data = json.loads(res.stdout or "{}")
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    if not video:
        raise RuntimeError("The reel has no video stream")
    width = int(video.get("width") or 0)
    height = int(video.get("height") or 0)
    rotation = 0
    for side in video.get("side_data_list", []) or []:
        if "rotation" in side:
            rotation = int(float(side["rotation"]))
    if not rotation and video.get("tags", {}).get("rotate"):
        rotation = int(float(video["tags"]["rotate"]))
    if abs(rotation) % 180 == 90:
        width, height = height, width

    fps = parse_rate(video.get("avg_frame_rate"))
    if not (5 <= fps <= 120):
        fps = parse_rate(video.get("r_frame_rate"))
    if not (5 <= fps <= 120):
        fps = 30.0
    duration = float(data.get("format", {}).get("duration") or video.get("duration") or 0)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)
    if width <= 0 or height <= 0:
        raise RuntimeError("Could not read the reel resolution")
    return width, height, fps, duration, has_audio


# ---------------------------------------------------------------------------
# Per-frame measurements
# ---------------------------------------------------------------------------
def frame_hist(bgr):
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1, 2], None, [16, 4, 4], [0, 180, 0, 256, 0, 256])
    cv2.normalize(hist, hist, 1.0, 0.0, cv2.NORM_L1)
    return hist


def normalized_gray(gray):
    """Contrast-normalised 8-bit image: tracking keeps working through flashes and fades."""
    mean = float(gray.mean())
    std = float(gray.std())
    z = (gray - mean) / (std + 1e-3)
    return np.clip(z * 40.0 + 128.0, 0, 255).astype(np.uint8), z.astype(np.float32)


def estimate_step(prev_u8, cur_u8):
    """
    Similarity transform prev -> cur (2x3, pixels) plus quality figures.
    Returns (M or None, inlier_ratio, inliers).
    """
    pts = cv2.goodFeaturesToTrack(prev_u8, maxCorners=400, qualityLevel=0.01, minDistance=7, blockSize=7)
    if pts is None or len(pts) < 12:
        return None, 0.0, 0
    lk = dict(winSize=(21, 21), maxLevel=3, criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 30, 0.01))
    nxt, st, _ = cv2.calcOpticalFlowPyrLK(prev_u8, cur_u8, pts, None, **lk)
    if nxt is None:
        return None, 0.0, 0
    back, st2, _ = cv2.calcOpticalFlowPyrLK(cur_u8, prev_u8, nxt, None, **lk)
    fb = np.linalg.norm((back - pts).reshape(-1, 2), axis=1)
    good = (st.reshape(-1) == 1) & (st2.reshape(-1) == 1) & (fb < 1.0)
    if good.sum() < 10:
        return None, float(good.sum()) / len(pts), int(good.sum())
    p0 = pts.reshape(-1, 2)[good]
    p1 = nxt.reshape(-1, 2)[good]
    M, inl = cv2.estimateAffinePartial2D(p0, p1, method=cv2.RANSAC, ransacReprojThreshold=1.5,
                                         maxIters=2000, confidence=0.99)
    if M is None or inl is None:
        return None, 0.0, 0
    n_inl = int(inl.sum())
    return M, n_inl / float(len(pts)), n_inl


def warped_difference(prev_z, cur_z, M):
    """Mean absolute difference of the contrast-normalised frames after aligning prev onto cur."""
    h, w = cur_z.shape
    if M is None:
        return float(np.mean(np.abs(prev_z - cur_z)))
    warped = cv2.warpAffine(prev_z, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=np.nan)
    valid = ~np.isnan(warped)
    # ignore a small border (edge pixels interpolated from outside)
    if valid.sum() < 0.3 * w * h:
        return float(np.mean(np.abs(prev_z - cur_z)))
    return float(np.mean(np.abs(warped[valid] - cur_z[valid])))


_CLAHE = None


def scene_features(img):
    """ORB features and a smoothed copy of one frame, computed once per frame for scene_match."""
    global _CLAHE
    if _CLAHE is None:
        _CLAHE = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4))
    eq = _CLAHE.apply(img)
    kp, des = cv2.ORB_create(nfeatures=1000, fastThreshold=8).detectAndCompute(eq, None)
    pts = np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32)
    return pts, des, cv2.GaussianBlur(eq.astype(np.float32), (0, 0), 2)


def scene_match(feat_a, feat_b):
    """
    How strongly two frames show the same scene, as (inliers, match):
      inliers - ORB features that agree on one similarity transform (zoom, rotation and
                camera moves between the frames are allowed);
      match   - correlation of the two pictures after aligning them (-1..1).
    Contrast is equalised first so light leaks, colour flashes and exposure changes do
    not hide a match. Look-alike frames from different shots (same people, other angle)
    can share features but do not line up as one picture.
    """
    ka, da, za = feat_a
    kb, db, zb = feat_b
    if da is None or db is None or len(ka) < 12 or len(kb) < 12:
        return 0, 0.0
    good = []
    for pair in cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(da, db, k=2):
        if len(pair) == 2 and pair[0].distance < 0.8 * pair[1].distance:
            good.append(pair[0])
    if len(good) < 10:
        return 0, 0.0
    src = ka[[m.queryIdx for m in good]]
    dst = kb[[m.trainIdx for m in good]]
    M, inl = cv2.estimateAffinePartial2D(src, dst, method=cv2.RANSAC, ransacReprojThreshold=4.0,
                                         maxIters=3000, confidence=0.995)
    if M is None or inl is None:
        return 0, 0.0
    scale = math.hypot(float(M[0, 0]), float(M[1, 0]))
    if not 0.5 < scale < 2.0:
        return 0, 0.0
    inliers = int(inl.sum())
    h, w = zb.shape
    warped = cv2.warpAffine(za, M, (w, h), flags=cv2.INTER_LINEAR, borderValue=np.nan)
    valid = ~np.isnan(warped)
    if valid.sum() < 0.3 * w * h:
        return inliers, 0.0
    x, y = warped[valid], zb[valid]
    x = (x - x.mean()) / (x.std() + 1e-6)
    y = (y - y.mean()) / (y.std() + 1e-6)
    return inliers, float((x * y).mean())


def verify_cuts(cuts, n, fps, flat, sharp, change_at, frame_image):
    """
    Keep only cuts where the reel really moves to another clip.

    Frame-to-frame detection also fires on light leaks, flashes, strobes, whip/blur
    transitions and fast zooms. Here:
      1. cuts closer together than MIN_SHOT_SECONDS form one group (a strobe or a
         transition); if the scene before and after the group is the same, the whole
         group is an effect inside one clip, otherwise it becomes one cut placed where
         the frames stop looking like the clip before and start looking like the next;
      2. every remaining cut is dropped when the clean frames on both sides show the
         same scene (one continuous clip with an effect over it);
      3. a piece shorter than MIN_SHOT_SECONDS at the very start or end joins its neighbour.
    Returns (kept cuts, dropped cut frames).
    """
    min_shot = max(2, int(round(MIN_SHOT_SECONDS * fps)))
    window = max(3, int(round(SCENE_WINDOW_SECONDS * fps)))
    match_cache = {}
    feature_cache = {}

    def match(fa, fb):
        key = (fa, fb) if fa < fb else (fb, fa)
        if key not in match_cache:
            for k in key:
                if k not in feature_cache:
                    feature_cache[k] = scene_features(frame_image(k))
            match_cache[key] = scene_match(feature_cache[key[0]], feature_cache[key[1]])
        return match_cache[key]

    def clean_frames(lo, hi):
        """Up to three sharpest non-flat frames in [lo, hi)."""
        idxs = [k for k in range(max(0, lo), min(n, hi)) if not flat[k]]
        idxs.sort(key=lambda k: sharp[k], reverse=True)
        return idxs[:3]

    def same_scene(before, after):
        for fa in before:
            for fb in after:
                inliers, similarity = match(fa, fb)
                if inliers >= SAME_SCENE_STRONG_INLIERS or (inliers >= SAME_SCENE_INLIERS and similarity >= SAME_SCENE_MATCH):
                    return True
        return False

    def affinity(k, refs):
        best = 0.0
        for r in refs:
            inliers, similarity = match(r, k)
            if inliers >= 12:
                best = max(best, similarity)
        return best

    def split_point(group, before, after):
        """Frame inside the group where the clip before ends and the next one begins."""
        start, end = group[0], group[-1]
        side = {}
        for k in range(start, end + 1):
            if flat[k]:
                continue
            a_b, a_a = affinity(k, before), affinity(k, after)
            if max(a_b, a_a) >= 0.3 and abs(a_b - a_a) >= 0.1:
                side[k] = "before" if a_b > a_a else "after"
        middle = (start + end) / 2.0
        if not side:
            return max(group, key=lambda c: (round(change_at(c), 3), -abs(c - middle)))
        best, best_key = start, None
        for c in range(start, end + 1):
            agree = sum(1 for k, v in side.items() if (v == "before") == (k < c))
            key = (agree, c in group, -abs(c - middle))
            if best_key is None or key > best_key:
                best, best_key = c, key
        return best

    dropped = set()
    cuts = sorted(c for c in set(cuts) if 0 < c < n)

    # 1. groups of cuts closer than one real clip
    groups = []
    for c in cuts:
        if groups and c - groups[-1][-1] < min_shot:
            groups[-1].append(c)
        else:
            groups.append([c])
    kept = []
    for gi, group in enumerate(groups):
        if len(group) == 1:
            kept.append(group[0])
            continue
        start, end = group[0], group[-1]
        prev_edge = groups[gi - 1][-1] if gi > 0 else 0
        next_edge = groups[gi + 1][0] if gi + 1 < len(groups) else n
        before = clean_frames(max(prev_edge, start - window), start)
        after = clean_frames(end, min(next_edge, end + window))
        if before and after and same_scene(before, after):
            dropped.update(group)
            continue
        best = split_point(group, before, after)
        kept.append(best)
        dropped.update(c for c in group if c != best)

    # 2. cuts with the same scene on both sides (repeat: dropping one joins two pieces)
    changed = True
    while changed:
        changed = False
        for i, c in enumerate(kept):
            prev_edge = kept[i - 1] if i > 0 else 0
            next_edge = kept[i + 1] if i + 1 < len(kept) else n
            before = clean_frames(max(prev_edge, c - window), c)
            after = clean_frames(c, min(next_edge, c + window))
            if before and after and same_scene(before, after):
                dropped.add(c)
                kept.pop(i)
                changed = True
                break

    # 3. a too-short first or last piece is part of its neighbour
    while kept and kept[0] < min_shot:
        dropped.add(kept.pop(0))
    while kept and n - kept[-1] < min_shot:
        dropped.add(kept.pop())

    return kept, dropped


def step_params(M, w, h):
    """2x3 pixel transform -> (scale, rotation, tx, ty) about the frame centre, shifts as frame fractions."""
    a, b = float(M[0, 0]), float(M[1, 0])
    s = math.hypot(a, b)
    r = math.atan2(b, a)
    cx, cy = w / 2.0, h / 2.0
    tx = M[0, 0] * cx + M[0, 1] * cy + M[0, 2] - cx
    ty = M[1, 0] * cx + M[1, 1] * cy + M[1, 2] - cy
    return s, r, tx / w, ty / h


# ---------------------------------------------------------------------------
# Analysis
# ---------------------------------------------------------------------------
def analyze(video_path, output_path, emit_progress=True):
    width, height, src_fps, duration, has_audio = probe(video_path)
    fps = int(round(src_fps))
    fps = max(12, min(60, fps))
    scale = min(1.0, math.sqrt(ANALYSIS_PIXELS / float(width * height)))
    aw, ah = even(width * scale), even(height * scale)
    expected = max(1, int(duration * fps))
    log(f"{width}x{height} @ {src_fps:.2f} fps -> analysing {aw}x{ah} @ {fps} fps, ~{expected} frames")

    tile_w = SPRITE_TILE_W
    tile_h = even(tile_w * height / float(width))
    step = max(1, int(round(fps / 4.0)))
    progress = report_progress if emit_progress else lambda *_args, **_kwargs: None

    cmd = [
        FFMPEG_BIN, "-v", "error", "-nostdin", "-i", video_path, "-an", "-sn",
        "-vf", f"fps={fps},scale={aw}:{ah}:flags=area,format=bgr24",
        "-f", "rawvideo", "-",
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    frame_bytes = aw * ah * 3

    lum, std, flat, hists, colors = [], [], [], [], []
    sharp = []       # Laplacian variance (focus / motion blur)
    gray_jpg = []    # small JPEG of each frame's gray image, for checking cuts afterwards
    diff_hist = []   # histogram distance to the previous frame (any frame)
    cut_score = []   # (hist distance, warped difference, inlier ratio) to the last normal frame
    steps = []       # similarity step from the last normal frame
    tiles = []

    ref = None  # last non-flat frame: (u8, z, hist)
    prev_hist = None
    idx = 0
    try:
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            bgr = np.frombuffer(buf, np.uint8).reshape(ah, aw, 3)
            gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
            m, sd = float(gray.mean()), float(gray.std())
            is_flat = sd < 0.035
            hist = frame_hist(bgr)
            mean_bgr = bgr.reshape(-1, 3).mean(axis=0)
            gray_u8 = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
            sharp.append(float(cv2.Laplacian(gray_u8, cv2.CV_32F).var()))
            ok_jpg, jpg = cv2.imencode(".jpg", gray_u8, [cv2.IMWRITE_JPEG_QUALITY, 90])
            gray_jpg.append(jpg.tobytes() if ok_jpg else b"")

            lum.append(m)
            std.append(sd)
            flat.append(is_flat)
            hists.append(hist)
            colors.append([int(mean_bgr[2]), int(mean_bgr[1]), int(mean_bgr[0])])
            diff_hist.append(0.0 if prev_hist is None else float(cv2.compareHist(prev_hist, hist, cv2.HISTCMP_BHATTACHARYYA)))
            prev_hist = hist

            if idx % step == 0:
                tiles.append(cv2.resize(bgr, (tile_w, tile_h), interpolation=cv2.INTER_AREA))

            if is_flat or ref is None:
                cut_score.append(None)
                steps.append(None)
                if not is_flat:
                    u8, z = normalized_gray(gray)
                    ref = (u8, z, hist)
            else:
                u8, z = normalized_gray(gray)
                M, ratio, n_inl = estimate_step(ref[0], u8)
                dh = float(cv2.compareHist(ref[2], hist, cv2.HISTCMP_BHATTACHARYYA))
                dw = warped_difference(ref[1], z, M)
                cut_score.append((dh, dw, ratio, n_inl))
                steps.append(step_params(M, aw, ah) if M is not None else None)
                ref = (u8, z, hist)

            idx += 1
            if idx % 15 == 0:
                progress(5 + 80 * min(1.0, idx / float(expected)), f"Analysing frame {idx}/{expected}")
    finally:
        proc.stdout.close()
        proc.wait()

    n = idx
    if n < 2:
        raise RuntimeError("The reel is too short or could not be decoded")
    progress(87, "Detecting cuts and transitions")

    # ---- hard cuts ---------------------------------------------------------
    cuts = set()
    for i in range(1, n):
        sc = cut_score[i]
        if sc is None:
            continue
        dh, dw, ratio, n_inl = sc
        # The new frame does not line up with the previous one and looks different
        unaligned = dw > 0.55 or ratio < 0.12
        if (dh > 0.30 and unaligned) or (dh > 0.55 and dw > 0.4) or (dw > 0.85 and dh > 0.12):
            cuts.add(i)

    # After a run of flat frames (flash / fade through a colour) the shot may change
    i = 1
    while i < n:
        if flat[i]:
            j = i
            while j < n and flat[j]:
                j += 1
            if j < n and i > 0 and not flat[i - 1] and j in cuts:
                # place the cut in the middle of the flat run (the moment of full cover)
                cuts.discard(j)
                cuts.add(i + (j - i) // 2 if j - i > 1 else j)
            i = j
        else:
            i += 1

    # Drop cuts that would create shots shorter than 2 frames (strobe / glitch noise)
    cut_list = sorted(c for c in cuts if 0 < c < n)
    filtered = []
    for c in cut_list:
        if filtered and c - filtered[-1] < 2:
            continue
        filtered.append(c)
    cut_list = filtered

    # ---- dissolves -----------------------------------------------------------
    dh_arr = np.array(diff_hist, dtype=np.float64)
    transitions = []
    cut_set = set(cut_list)
    i = 1
    while i < n:
        # Baseline from a wide window's quieter frames, so the dissolve's own frames don't raise it
        local = dh_arr[max(1, i - 30):min(n, i + 31)]
        base = float(np.percentile(local, 25)) if len(local) else 0.0
        thr = max(0.045, base * 2.5)
        if dh_arr[i] > thr and not flat[i] and i not in cut_set:
            j = i
            while j < n and dh_arr[j] > thr and not flat[j] and j not in cut_set:
                j += 1
            run = j - i
            if 3 <= run <= int(fps * 2):
                a, b = max(0, i - 1), min(n - 1, j)
                total = float(cv2.compareHist(hists[a], hists[b], cv2.HISTCMP_BHATTACHARYYA))
                if total > 0.30:
                    mid = i + run // 2
                    if all(abs(mid - c) > run for c in cut_list):
                        transitions.append({"frame": int(mid), "type": "dissolve", "frames": int(run + 1)})
                        cut_list.append(mid)
            i = max(j, i + 1)
        else:
            i += 1
    cut_list = sorted(set(cut_list))

    # ---- verify cuts: drop flashes, light leaks, strobes and whip transitions ----
    progress(89, "Checking which cuts start a new clip")

    def change_at(c):
        """Colour change across frame c: a few non-flat frames before vs after."""
        before = [hists[k] for k in range(max(0, c - 4), c) if not flat[k]]
        after = [hists[k] for k in range(c, min(n, c + 4)) if not flat[k]]
        if not before or not after:
            return 0.0
        ha = np.mean(before, axis=0).astype(np.float32)
        hb = np.mean(after, axis=0).astype(np.float32)
        return float(cv2.compareHist(ha, hb, cv2.HISTCMP_BHATTACHARYYA))

    def frame_image(k):
        data = gray_jpg[k]
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE) if data else None
        return img if img is not None else np.zeros((ah, aw), np.uint8)

    detected = len(cut_list)
    cut_list, dropped_cuts = verify_cuts(cut_list, n, fps, flat, sharp, change_at, frame_image)
    kept_set = set(cut_list)
    transitions = [t for t in transitions if int(t["frame"]) in kept_set]
    gray_jpg = None
    log(f"{detected} cut candidates -> {len(cut_list)} real cuts ({len(cut_list) + 1} clips)")

    dissolve_frames = set()
    for t in transitions:
        half = t["frames"] // 2
        for f in range(t["frame"] - half, t["frame"] - half + t["frames"]):
            dissolve_frames.add(f)

    # ---- motion steps --------------------------------------------------------
    motion = []
    cut_set = set(cut_list)
    for i in range(n):
        s = steps[i]
        if i == 0 or s is None or i in cut_set or i in dissolve_frames or i in dropped_cuts:
            motion.append([1.0, 0.0, 0.0, 0.0])
            continue
        sc, rot, tx, ty = s
        if abs(sc - 1.0) > MAX_STEP_SCALE or abs(rot) > MAX_STEP_ROT or abs(tx) > MAX_STEP_SHIFT or abs(ty) > MAX_STEP_SHIFT:
            motion.append([1.0, 0.0, 0.0, 0.0])
            continue
        # Sub-pixel jitter is tracking noise, not motion
        if abs(sc - 1.0) < 0.0004:
            sc = 1.0
        if abs(rot) < 0.0003:
            rot = 0.0
        if abs(tx) * aw < 0.08:
            tx = 0.0
        if abs(ty) * ah < 0.08:
            ty = 0.0
        motion.append([round(sc, 6), round(rot, 6), round(tx, 6), round(ty, 6)])

    # ---- overlays (flashes / fades) -----------------------------------------
    progress(92, "Detecting flashes and fades")
    overlay = []
    bounds = [0] + cut_list + [n]
    for si in range(len(bounds) - 1):
        a, b = bounds[si], bounds[si + 1]
        for k in range(a, b):
            if k in dissolve_frames:
                continue
            l, sd = lum[k], std[k]
            if flat[k]:
                r, g, bl = colors[k]
                overlay.append([k, 1.0, r, g, bl])
                continue
            # Local baseline (about one second around the frame, same shot): slow
            # brightness drift from zooms or lighting is not a flash/fade.
            idxs = [x for x in range(max(a, k - fps), min(b, k + fps + 1)) if not flat[x]]
            if not idxs:
                continue
            base_l = float(np.median([lum[x] for x in idxs]))
            base_s = float(np.median([std[x] for x in idxs]))
            alpha, col = 0.0, None
            if l > base_l + 0.03 and base_l < 0.97:
                a_w = (l - base_l) / (1.0 - base_l)
                if sd <= base_s * (1.0 - 0.5 * a_w) + 0.02:
                    alpha, col = a_w, (255, 255, 255)
            elif l < base_l - 0.03 and base_l > 0.03:
                a_b = (base_l - l) / base_l
                if sd <= base_s * (1.0 - 0.5 * a_b) + 0.02:
                    alpha, col = a_b, (0, 0, 0)
            if alpha >= 0.15 and col is not None:
                overlay.append([k, round(min(1.0, alpha), 3), *col])

    # ---- sprite ----------------------------------------------------------------
    progress(96, "Saving analysis")
    cols = 20
    sprite_name = None
    if tiles:
        rows = int(math.ceil(len(tiles) / float(cols)))
        sprite = np.zeros((rows * tile_h, cols * tile_w, 3), np.uint8)
        for t_i, tile in enumerate(tiles):
            r_, c_ = divmod(t_i, cols)
            sprite[r_ * tile_h:(r_ + 1) * tile_h, c_ * tile_w:(c_ + 1) * tile_w] = tile
        sprite_path = os.path.splitext(output_path)[0] + ".jpg"
        ok, enc = cv2.imencode(".jpg", sprite, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if ok:
            with open(sprite_path, "wb") as fh:
                fh.write(enc.tobytes())
            sprite_name = os.path.basename(sprite_path)

    shot_bounds = [0] + cut_list + [n]
    dissolve_at = {int(t["frame"]): t["type"] for t in transitions}
    overlay_at = {int(o[0]): o for o in overlay}
    shots = []
    for shot_i, (a, b) in enumerate(zip(shot_bounds, shot_bounds[1:])):
        tile_index = max(0, min(len(tiles) - 1, int(round(((a + b) / 2.0) / float(step)))) if tiles else 0)
        thumbnail = None
        if tiles:
            ok, thumb = cv2.imencode(".jpg", tiles[tile_index], [cv2.IMWRITE_JPEG_QUALITY, 82])
            if ok:
                thumbnail = "data:image/jpeg;base64," + base64.b64encode(thumb.tobytes()).decode("ascii")
        shots.append({
            "index": shot_i + 1,
            "startFrame": int(a),
            "endFrame": int(b),
            "startTime": round(a / float(fps), 3),
            "endTime": round(b / float(fps), 3),
            "duration": round((b - a) / float(fps), 3),
            "transitionIn": "start" if shot_i == 0 else dissolve_at.get(a, "hard cut"),
            "effects": shot_effects(motion, overlay_at, a, b, aw, ah),
            "thumbnail": thumbnail,
        })

    result = {
        # 2: cuts are verified, so flashes / light leaks / whips no longer split clips
        "version": ANALYSIS_VERSION,
        "width": width,
        "height": height,
        "fps": fps,
        "frameCount": n,
        "duration": n / float(fps),
        "analysisWidth": aw,
        "analysisHeight": ah,
        "hasAudio": has_audio,
        "cuts": cut_list,
        "shots": shots,
        "transitions": transitions,
        "motion": motion,
        "overlay": overlay,
        "sprite": {
            "file": sprite_name,
            "tileW": tile_w,
            "tileH": tile_h,
            "cols": cols,
            "step": step,
            "count": len(tiles),
        } if sprite_name else None,
    }
    tmp = output_path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(result, fh, separators=(",", ":"))
    os.replace(tmp, output_path)
    log(f"{n} frames, {len(cut_list) + 1} shots, {len(transitions)} dissolves, {len(overlay)} overlay frames")
    return result


# ---------------------------------------------------------------------------
# Motion helpers (shared by the shot summary and the renderer)
# ---------------------------------------------------------------------------
def step_matrix(step, w, h):
    """One analysed motion step as a 3x3 similarity matrix in centre-origin pixel coordinates."""
    s, r, tx, ty = (float(v) for v in step[:4])
    a, b = s * math.cos(r), s * math.sin(r)
    return np.array([[a, -b, tx * w], [b, a, ty * h], [0.0, 0.0, 1.0]], dtype=np.float64)


def shot_cumulative(motion, a, b, w, h):
    """Accumulated motion for every frame of shot [a, b), relative to the shot's first frame."""
    cum = []
    current = np.eye(3, dtype=np.float64)
    for f in range(a, b):
        if f > a and f < len(motion):
            step = motion[f]
            if isinstance(step, (list, tuple)) and len(step) >= 4:
                current = step_matrix(step, w, h) @ current
        cum.append(current.copy())
    return cum


def coverage_scale(cum, w, h, limit=2.0):
    """
    Smallest zoom of the replacement footage that keeps the frame filled for every
    motion step of the shot (no empty or mirrored borders), capped at `limit`.
    """
    hw, hh = w / 2.0, h / 2.0
    corners = np.array([[-hw, -hh, 1.0], [hw, -hh, 1.0], [hw, hh, 1.0], [-hw, hh, 1.0]]).T
    need = 1.0
    for C in cum:
        try:
            q = np.linalg.inv(C) @ corners
        except np.linalg.LinAlgError:
            continue
        need = max(need, float(np.max(np.abs(q[0]))) / hw, float(np.max(np.abs(q[1]))) / hh)
    return min(need, limit)


def shot_effects(motion, overlay_at, a, b, w, h):
    """Human readable list of the editing detected inside shot [a, b)."""
    effects = []
    cum = shot_cumulative(motion, a, b, w, h)
    scales = [math.hypot(C[0, 0], C[1, 0]) for C in cum]
    rots = [abs(math.atan2(C[1, 0], C[0, 0])) for C in cum]
    shifts = [math.hypot(C[0, 2] / w, C[1, 2] / h) for C in cum]
    final = scales[-1]
    if final > 1.04:
        effects.append("Zoom in")
    elif final < 0.96:
        effects.append("Zoom out")
    elif max(scales) > 1.06 or min(scales) < 0.94:
        effects.append("Zoom pulse")
    if max(rots) > 0.035:
        effects.append("Rotate")
    if max(shifts) > 0.05:
        effects.append("Pan")

    steps = [motion[f] for f in range(a + 1, min(b, len(motion)))]
    if len(steps) >= 6:
        sx = np.array([float(s[2]) for s in steps])
        sy = np.array([float(s[3]) for s in steps])
        jitter = float(np.std(np.diff(sx)) + np.std(np.diff(sy)))
        flips = int(np.sum(np.diff(np.sign(sx)) != 0) + np.sum(np.diff(np.sign(sy)) != 0))
        if jitter > 0.004 and flips >= len(steps) * 0.5:
            effects.append("Shake")

    flash = fade = colour = False
    for f in range(a, b):
        o = overlay_at.get(f)
        if not o or o[1] < 0.3:
            continue
        r, g, bl = o[2], o[3], o[4]
        if min(r, g, bl) >= 200:
            flash = True
        elif max(r, g, bl) <= 50:
            fade = True
        else:
            colour = True
    if flash:
        effects.append("Flash")
    if fade:
        effects.append("Fade")
    if colour:
        effects.append("Colour flash")
    return effects


# ---------------------------------------------------------------------------
# Shot replacement renderer
# ---------------------------------------------------------------------------
def output_size(ref_w, ref_h):
    """Export at full HD for the reel's shape (1080x1920 for 9:16, 1920x1080 for 16:9, 1080x1080 for 1:1)."""
    scale = min(1920.0 / max(ref_w, ref_h), 1080.0 / min(ref_w, ref_h))
    return even(ref_w * scale), even(ref_h * scale)


class FrameReader:
    """Decodes frames in order through FFmpeg at a fixed fps and size; repeats the last frame after the end."""

    def __init__(self, path, w, h, fps, start=0.0, duration=None, cover=False, loop=False):
        if cover:
            vf = (f"fps={fps},scale={w}:{h}:force_original_aspect_ratio=increase:flags=bicubic,"
                  f"crop={w}:{h},format=bgr24")
        else:
            vf = f"fps={fps},scale={w}:{h}:flags=bicubic,format=bgr24"
        cmd = [FFMPEG_BIN, "-v", "error", "-nostdin"]
        if loop:
            cmd += ["-stream_loop", "-1"]
        if start > 0:
            cmd += ["-ss", f"{start:.4f}"]
        if duration:
            cmd += ["-t", f"{duration:.4f}"]
        cmd += ["-i", path, "-an", "-sn", "-vf", vf, "-f", "rawvideo", "-"]
        self.w, self.h = w, h
        self.size = w * h * 3
        self.proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.index = -1
        self.frame = None
        self.eof = False

    def get(self, k):
        k = max(0, int(k))
        while self.index < k and not self.eof:
            buf = self.proc.stdout.read(self.size)
            if len(buf) < self.size:
                self.eof = True
                break
            self.frame = np.frombuffer(buf, np.uint8).reshape(self.h, self.w, 3)
            self.index += 1
        if self.frame is None:
            return np.zeros((self.h, self.w, 3), np.uint8)
        return self.frame

    def close(self):
        try:
            self.proc.stdout.close()
        except OSError:
            pass
        if self.proc.poll() is None:
            self.proc.kill()
        self.proc.wait()


def apply_overlay(frame, overlay):
    alpha, red, green, blue = overlay
    colour = np.empty_like(frame)
    colour[:] = (blue, green, red)
    return cv2.addWeighted(frame, 1.0 - alpha, colour, alpha, 0.0)


def apply_selected_shots(reference_path, replacement_path, output_path, analysis, selected_shots,
                         shot_clips=None):
    """
    Rebuild the reel frame by frame: selected shots show the user's clip with the
    reel's measured motion, flashes/fades and transitions; every other shot keeps
    the original reel frames. The reel's own audio (music) is kept.

    shot_clips maps a shot index to the clip the user picked for that shot, either a
    path or {"path": ..., "start": seconds}; it plays from that trim start (repeating
    if it runs out). Selected shots without their own clip play the next part of
    replacement_path one after another.
    """
    clip_starts = {}
    clips_in = {}
    for k, v in (shot_clips or {}).items():
        if isinstance(v, dict):
            clips_in[int(k)] = v["path"]
            clip_starts[int(k)] = max(0.0, float(v.get("start") or 0.0))
        else:
            clips_in[int(k)] = v
    shot_clips = clips_in
    shots = sorted(analysis.get("shots") or [], key=lambda s: int(s["startFrame"]))
    valid = {int(s["index"]) for s in shots}
    selected = {int(v) for v in selected_shots} & valid
    if not selected:
        raise RuntimeError("Select at least one reference shot to replace")

    fps = max(1, int(analysis["fps"]))
    n = max(1, int(analysis["frameCount"]))
    duration = n / float(fps)
    out_w, out_h = output_size(int(analysis["width"]), int(analysis["height"]))

    clip_duration = 0.0
    if any(i not in shot_clips for i in selected):
        if not replacement_path:
            raise RuntimeError("Add your own clip to each shot you want to replace")
        _, _, _, clip_duration, _ = probe(replacement_path)
        if clip_duration <= 0:
            raise RuntimeError("Could not read the length of your project clip")
    for i in sorted(selected):
        if i not in shot_clips:
            continue
        own_duration = probe(shot_clips[i])[3]
        if own_duration <= 0:
            raise RuntimeError(f"Could not read the video you added to clip {i}")
        # A trim past the end of the video falls back to its start
        if clip_starts.get(i, 0.0) >= own_duration:
            clip_starts[i] = 0.0

    motion = list(analysis.get("motion") or [])
    while len(motion) < n:
        motion.append([1.0, 0.0, 0.0, 0.0])

    shot_of = [0] * n
    for si, shot in enumerate(shots):
        for f in range(max(0, int(shot["startFrame"])), min(n, int(shot["endFrame"]))):
            shot_of[f] = si

    overlays = {}
    for item in analysis.get("overlay", []):
        if len(item) >= 5:
            overlays[int(item[0])] = (float(item[1]), int(item[2]), int(item[3]), int(item[4]))

    # Dissolve spans: [s, e) blends the shot before the cut (A) into the shot after it (B)
    spans = []
    span_at = {}
    pre_frames = {}
    post_frames = {}
    for t in analysis.get("transitions", []):
        mid = int(t.get("frame", 0))
        length = max(2, int(t.get("frames", 2)))
        if not (0 < mid < n):
            continue
        s = max(1, mid - length // 2)
        e = min(n, s + length)
        sp = {"s": s, "e": e, "len": e - s, "A": shot_of[mid - 1], "B": shot_of[mid]}
        if sp["A"] == sp["B"]:
            continue
        spans.append(sp)
        for f in range(s, e):
            span_at[f] = sp
        pre_frames[sp["B"]] = max(pre_frames.get(sp["B"], 0), mid - s)
        post_frames[sp["A"]] = max(post_frames.get(sp["A"], 0), e - mid)
    frozen_before = {sp["s"] - 1: sp for sp in spans}

    # Each selected shot plays the next part of the clip at normal speed
    plans = {}
    offset = 0.0
    for si, shot in enumerate(shots):
        if int(shot["index"]) not in selected:
            continue
        a, b = int(shot["startFrame"]), int(shot["endFrame"])
        shot_dur = (b - a) / float(fps)
        cum = shot_cumulative(motion, a, b, out_w, out_h)
        cover = coverage_scale(cum, out_w, out_h)
        pre, post = pre_frames.get(si, 0), post_frames.get(si, 0)
        own = shot_clips.get(int(shot["index"]))
        if own:
            trim = clip_starts.get(int(shot["index"]), 0.0)
            plans[si] = {
                "a": a, "b": b, "pre": pre, "post": post,
                "path": own, "loop": True,
                # Lead-in frames of a dissolve show the first frame of the trimmed part
                "clip_start": trim, "t0": trim,
                "span": (b - a + post) / float(fps) + 1.0,
                "cum": cum,
                "sw": even(out_w * cover), "sh": even(out_h * cover),
                "reader": None,
            }
            continue
        if offset + shot_dur > clip_duration + 1e-6:
            offset = 0.0
        clip_start = offset
        plans[si] = {
            "a": a, "b": b, "pre": pre, "post": post,
            "path": replacement_path, "loop": False,
            "clip_start": clip_start,
            "t0": max(0.0, clip_start - pre / float(fps)),
            "span": (b - a + pre + post) / float(fps) + 1.0,
            "cum": cum,
            "sw": even(out_w * cover), "sh": even(out_h * cover),
            "reader": None,
        }
        offset += shot_dur
    log(f"Replacing shots {sorted(selected)} of {len(shots)} at {out_w}x{out_h}, {fps} fps")

    def render_shot(si, f):
        p = plans[si]
        if p["reader"] is None:
            p["reader"] = FrameReader(p["path"], p["sw"], p["sh"], fps,
                                      start=p["t0"], duration=p["span"], cover=True, loop=p["loop"])
        clip_time = p["clip_start"] + (f - p["a"]) / float(fps)
        src = p["reader"].get(round((clip_time - p["t0"]) * fps))
        C = p["cum"][min(max(f - p["a"], 0), len(p["cum"]) - 1)]
        M = np.array([[1, 0, out_w / 2.0], [0, 1, out_h / 2.0], [0, 0, 1]], dtype=np.float64) @ C @ \
            np.array([[1, 0, -p["sw"] / 2.0], [0, 1, -p["sh"] / 2.0], [0, 0, 1]], dtype=np.float64)
        return cv2.warpAffine(src, M[:2], (out_w, out_h), flags=cv2.INTER_LINEAR,
                              borderMode=cv2.BORDER_REPLICATE)

    ref_reader = FrameReader(reference_path, out_w, out_h, fps)
    ahead_reader = None  # second pass over the reel for the first clean frame after a dissolve
    frozen = {}

    ref_has_audio = bool(probe(reference_path)[4])
    ffmpeg_cmd = [
        FFMPEG_BIN, "-v", "error", "-nostdin", "-y",
        "-f", "rawvideo", "-pixel_format", "bgr24", "-video_size", f"{out_w}x{out_h}",
        "-framerate", str(fps), "-i", "-",
    ]
    if ref_has_audio:
        ffmpeg_cmd += ["-i", reference_path, "-map", "0:v:0", "-map", "1:a:0?",
                       "-af", f"apad,atrim=duration={duration:.6f}", "-c:a", "aac", "-b:a", "192k"]
    else:
        ffmpeg_cmd += ["-map", "0:v:0", "-an"]
    ffmpeg_cmd += [
        "-t", f"{duration:.6f}", "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", output_path,
    ]

    err_log = tempfile.TemporaryFile()
    encoder = subprocess.Popen(ffmpeg_cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=err_log)
    try:
        for f in range(n):
            ref = ref_reader.get(f)
            if f in frozen_before:
                frozen[f] = ref.copy()

            sp = span_at.get(f)
            if sp is not None:
                a_sel, b_sel = sp["A"] in plans, sp["B"] in plans
                if not a_sel and not b_sel:
                    frame = ref
                else:
                    if a_sel:
                        fa = render_shot(sp["A"], f)
                    else:
                        fa = frozen.get(sp["s"] - 1, ref)
                    if b_sel:
                        fb = render_shot(sp["B"], f)
                    else:
                        if ahead_reader is None:
                            ahead_reader = FrameReader(reference_path, out_w, out_h, fps)
                        fb = ahead_reader.get(min(n - 1, sp["e"]))
                    w = (f - sp["s"] + 1) / float(sp["len"] + 1)
                    frame = cv2.addWeighted(fa, 1.0 - w, fb, w, 0.0)
            else:
                si = shot_of[f]
                if si in plans:
                    frame = render_shot(si, f)
                    if f in overlays:
                        frame = apply_overlay(frame, overlays[f])
                else:
                    frame = ref

            try:
                encoder.stdin.write(np.ascontiguousarray(frame).tobytes())
            except (BrokenPipeError, OSError) as err:
                raise RuntimeError("The video encoder stopped while replacing shots") from err

            # Close clip readers that are no longer needed
            for p in plans.values():
                if p["reader"] is not None and f >= p["b"] + p["post"]:
                    p["reader"].close()
                    p["reader"] = None
                    p["done"] = True
            if f % max(1, fps // 2) == 0:
                report_progress(5 + 90 * f / float(n), f"Replacing selected shots {f + 1}/{n}")

        encoder.stdin.close()
        code = encoder.wait()
        if code != 0:
            err_log.seek(0)
            detail = err_log.read().decode("utf-8", "replace").strip()[-1000:]
            raise RuntimeError(f"Could not encode the edited reel{': ' + detail if detail else ''}")
    except Exception:
        if encoder.poll() is None:
            encoder.kill()
            encoder.wait()
        raise
    finally:
        err_log.close()
        ref_reader.close()
        if ahead_reader is not None:
            ahead_reader.close()
        for p in plans.values():
            if p["reader"] is not None:
                p["reader"].close()

    log(f"Replaced reference shots {sorted(selected)}; kept all other original shots")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--video-path", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--replacement-clip-path", help="Project clip used for selected shot replacements")
    parser.add_argument("--selected-shots", default="", help="Comma-separated 1-based reference shot indices")
    parser.add_argument("--shot-clips", default="",
                        help='JSON map of shot index to the user clip for it, e.g. {"2": {"path": "a.mp4", "start": 1.5}}')
    parser.add_argument("--render-output", help="MP4 destination for the shot replacement")
    args = parser.parse_args()
    replacing = bool(args.replacement_clip_path or args.shot_clips)
    try:
        if replacing:
            if not args.render_output:
                raise RuntimeError("--render-output is required when replacing shots")
            with open(args.output, "r", encoding="utf-8") as fh:
                analysis = json.load(fh)
            selected = [int(v) for v in args.selected_shots.split(",") if v.strip()]
            report_progress(3, "Preparing selected shot replacements")
            shot_clips = json.loads(args.shot_clips) if args.shot_clips else {}
            apply_selected_shots(args.video_path, args.replacement_clip_path, args.render_output,
                                 analysis, selected, shot_clips)
        else:
            report_progress(2, "Reading reel")
            analyze(args.video_path, args.output)
        report_progress(99, "Done")
        print("COMPLETED", flush=True)
        sys.exit(0)
    except Exception as e:  # noqa: BLE001
        print(f"Reel analysis error: {e}", file=sys.stderr, flush=True)
        cleanup = [args.render_output] if replacing else [
            args.output, os.path.splitext(args.output)[0] + ".jpg", args.output + ".tmp"
        ]
        for p in cleanup:
            if not p:
                continue
            try:
                if os.path.exists(p):
                    os.remove(p)
            except OSError:
                pass
        sys.exit(1)


if __name__ == "__main__":
    main()
