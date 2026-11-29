"""HDR bracket merge + polish pipeline.

Color convention: every array here is BGR, OpenCV's native order. rawpy hands
back RGB so it is flipped once at load; cv2.imwrite wants BGR so nothing is
flipped on save. Pixels are float32 0..1 between load and save.
"""

from __future__ import annotations

import os
from datetime import datetime

import cv2
import exifread
import numpy as np

try:
    import rawpy
except ImportError:  # JPEG/PNG still work without it
    rawpy = None

RAW_EXT = {".arw", ".dng", ".cr2", ".cr3", ".nef", ".raf", ".orf", ".rw2"}
LDR_EXT = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}
SUPPORTED_EXT = RAW_EXT | LDR_EXT

# Polish defaults: deliberately mild. Anything stronger starts to look "HDR".
DEFAULT_PARAMS = {
    "exposure": 0.0,  # EV
    "contrast": 0.25,  # S-curve strength
    "highlights": 0.25,  # recovery (pull down)
    "shadows": 0.20,  # lift
    "vibrance": 0.15,
    "warmth": 0.0,  # -1 cool .. +1 warm
    "clarity": 1.2,  # CLAHE clip limit on L
    "sharpen": 0.35,  # unsharp amount
    "auto_wb": True,
    # Added after the first release. All neutral at 0, so old output is unchanged.
    "whites": 0.0,  # -1..1, gain on the top end
    "blacks": 0.0,  # -1..1, gain on the bottom end
    "tint": 0.0,  # -1 green .. +1 magenta
    "saturation": 0.0,  # -1 grey .. +1 vivid
    "rotate": 0.0,  # degrees, -10..10
    "perspective": 0.0,  # -1..1, vertical keystone correction
}

# Per-group fusion settings. The Mertens weights are OpenCV's own defaults, so a
# group that was never re-merged fuses exactly as before.
DEFAULT_FUSION = {
    "align": True,  # AlignMTB before fusion
    "w_contrast": 1.0,
    "w_saturation": 1.0,
    "w_exposure": 0.0,
}

PREVIEW_MAX = 1600


# --------------------------------------------------------------------------
# metadata + grouping
# --------------------------------------------------------------------------

def _ratio(tag) -> float | None:
    """Coerce an exifread tag to a float.

    Shapes seen in the wild: a Ratio object with num/den (most cameras), a
    bare number, a flat [num, den] pair, or a single-element container
    wrapping any of those. Guessing wrong here silently reports a 1/125s
    shutter as 1.0, so each shape is handled explicitly.
    """
    def coerce(v, depth: int = 0):
        if depth > 3:
            return None
        if hasattr(v, "den"):  # exifread Ratio
            return float(v.num) / float(v.den) if v.den else None
        if isinstance(v, (int, float)):
            return float(v)
        if isinstance(v, (list, tuple)):
            if len(v) == 1:
                return coerce(v[0], depth + 1)
            if len(v) == 2 and all(isinstance(x, (int, float)) for x in v):
                return float(v[0]) / float(v[1]) if v[1] else None
            return coerce(v[0], depth + 1) if v else None
        return None

    try:
        return coerce(tag.values)
    except Exception:
        return None


def read_metadata(path: str) -> dict:
    """EXIF fields the grouper needs. Falls back to mtime when EXIF is absent."""
    meta = {
        "filename": os.path.basename(path),
        "taken_at": None,
        "exposure_bias": None,
        "exposure_time": None,
        "iso": None,
        "is_raw": os.path.splitext(path)[1].lower() in RAW_EXT,
    }
    try:
        with open(path, "rb") as fh:
            tags = exifread.process_file(fh, details=False)
    except Exception:
        tags = {}

    dt = tags.get("EXIF DateTimeOriginal") or tags.get("Image DateTime")
    if dt:
        try:
            meta["taken_at"] = datetime.strptime(
                str(dt), "%Y:%m:%d %H:%M:%S"
            ).timestamp()
        except ValueError:
            pass
    if meta["taken_at"] is None:
        meta["taken_at"] = os.path.getmtime(path)

    if "EXIF ExposureBiasValue" in tags:
        meta["exposure_bias"] = _ratio(tags["EXIF ExposureBiasValue"])
    if "EXIF ExposureTime" in tags:
        meta["exposure_time"] = _ratio(tags["EXIF ExposureTime"])
    if "EXIF ISOSpeedRatings" in tags:
        meta["iso"] = _ratio(tags["EXIF ISOSpeedRatings"])
    return meta


def group_brackets(items: list[dict], max_gap: float = 2.5) -> list[list[str]]:
    """Group shots into bracket sets by capture time, then by bias pattern.

    `items` need `id` and the fields from read_metadata. Shots more than
    `max_gap` seconds apart start a new set; inside one burst, a repeat of an
    already-seen exposure bias means the next bracket has started.
    """
    ordered = sorted(items, key=lambda m: (m["taken_at"], m["filename"]))
    groups: list[list[dict]] = []
    current: list[dict] = []
    seen_bias: set[float] = set()

    for item in ordered:
        bias = item.get("exposure_bias")
        if current:
            gap = item["taken_at"] - current[-1]["taken_at"]
            repeat = bias is not None and round(bias, 2) in seen_bias
            if gap > max_gap or repeat:
                groups.append(current)
                current, seen_bias = [], set()
        current.append(item)
        if bias is not None:
            seen_bias.add(round(bias, 2))
    if current:
        groups.append(current)
    return [[m["id"] for m in g] for g in groups]


# --------------------------------------------------------------------------
# loading
# --------------------------------------------------------------------------

def load_image(path: str) -> np.ndarray:
    """Decode to float32 0..1 BGR, keeping the full capture dynamic range."""
    ext = os.path.splitext(path)[1].lower()
    if ext in RAW_EXT:
        if rawpy is None:
            raise RuntimeError(f"rawpy is not installed, cannot read {ext} files")
        with rawpy.imread(path) as raw:
            rgb = raw.postprocess(
                use_camera_wb=True,
                no_auto_bright=True,
                output_bps=16,
                gamma=(2.222, 4.5),
                output_color=rawpy.ColorSpace.sRGB,
            )
        img = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        del rgb
        return img.astype(np.float32) / 65535.0

    img = cv2.imread(path, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise RuntimeError(f"could not decode {path}")
    if img.ndim == 2:
        img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    elif img.shape[2] == 4:
        img = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
    scale = 65535.0 if img.dtype == np.uint16 else 255.0
    return img.astype(np.float32) / scale


# --------------------------------------------------------------------------
# align + merge
# --------------------------------------------------------------------------

def align(images: list[np.ndarray]) -> list[np.ndarray]:
    """Align frames to the middle exposure with AlignMTB's median-bitmap shift.

    AlignMTB only measures 8-bit input, so the shift is found on 8-bit greys
    and then applied to the float frames, which keeps full precision.
    """
    if len(images) < 2:
        return images
    mtb = cv2.createAlignMTB()
    greys = [
        (np.clip(cv2.cvtColor(im, cv2.COLOR_BGR2GRAY), 0, 1) * 255).astype(np.uint8)
        for im in images
    ]
    ref = len(images) // 2
    out = []
    for i, im in enumerate(images):
        if i == ref:
            out.append(im)
            continue
        dx, dy = mtb.calculateShift(greys[ref], greys[i])
        if dx == 0 and dy == 0:
            out.append(im)
            continue
        m = np.float32([[1, 0, dx], [0, 1, dy]])
        out.append(
            cv2.warpAffine(
                im, m, (im.shape[1], im.shape[0]),
                flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE,
            )
        )
    del greys
    return out


def merge(images: list[np.ndarray], fusion: dict | None = None) -> np.ndarray:
    """Exposure-fuse the bracket. Mertens keeps natural colour and no halos.

    Consumes `images`: each array is rescaled in place and must not be reused
    afterwards. Done this way because copying first would double peak memory,
    which is already len(images) * w * h * 12 bytes (see README).
    """
    if len(images) == 1:
        return np.clip(images[0], 0, 1)
    f = {**DEFAULT_FUSION, **(fusion or {})}
    # OpenCV's Mertens reads float input on a 0..255 scale, not 0..1. Feeding
    # it 0..1 fuses to a near-black frame instead of failing, so the scale-up
    # is load-bearing, not cosmetic.
    for im in images:
        np.multiply(im, 255.0, out=im)
    fused = cv2.createMergeMertens(
        float(f["w_contrast"]), float(f["w_saturation"]), float(f["w_exposure"])
    ).process(images)
    # Mertens overshoots both ends; rescale the top rather than clip so
    # recovered highlights survive, then clamp the small negative lobe.
    peak = float(fused.max())
    if peak > 1.0:
        fused /= peak
    return np.clip(fused, 0, 1).astype(np.float32)


# --------------------------------------------------------------------------
# polish
# --------------------------------------------------------------------------

def _auto_white_balance(img: np.ndarray) -> np.ndarray:
    """Gray-world on midtones only, so a big sky or dark frame can't skew it."""
    lum = img.mean(axis=2)
    mask = (lum > 0.15) & (lum < 0.9)
    if mask.sum() < 1000:
        mask = np.ones_like(lum, dtype=bool)
    means = np.array([img[..., c][mask].mean() for c in range(3)])
    means = np.maximum(means, 1e-6)
    gain = np.clip(means.mean() / means, 0.85, 1.18)  # conservative: no hard cast swing
    return np.clip(img * gain.astype(np.float32), 0, 1)


def _tone(img: np.ndarray, highlights: float, shadows: float) -> np.ndarray:
    """Luminance-masked recovery and lift, applied as one gain per pixel.

    Scaling all three channels by the same gain leaves the channel ratios -
    and so the hue and saturation - untouched. Blending toward white instead
    would lift shadows but visibly wash the colour out of them. Masks are
    smooth functions of luminance, so there are no edges to halo.
    """
    if not highlights and not shadows:
        return img
    lum = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    target = lum.copy()
    if shadows:
        lifted = np.power(lum, 1.0 / (1.0 + 2.0 * shadows))
        target += ((1.0 - lum) ** 2) * (lifted - lum)
    if highlights:
        compressed = np.power(lum, 1.0 + 1.2 * highlights)
        target += (lum ** 2) * (compressed - lum)
    # clipped because gain is unbounded as luminance approaches zero
    gain = np.clip(target / np.maximum(lum, 1e-4), 0.2, 4.0)
    return np.clip(img * gain[..., None], 0, 1)


def _s_curve(img: np.ndarray, amount: float) -> np.ndarray:
    """Smoothstep blended with identity: contrast without crushing either end."""
    if not amount:
        return img
    s = img * img * (3.0 - 2.0 * img)
    return np.clip(img + amount * (s - img), 0, 1)


def _micro_contrast(img: np.ndarray, clip_limit: float) -> np.ndarray:
    """CLAHE on L in LAB only, clipped low so it reads as clarity, not crunch."""
    if clip_limit <= 0:
        return img
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)  # float32 LAB: L is 0..100
    # shortcut: CLAHE is 8-bit only, so L round-trips through uint8 (~0.4% step).
    # Invisible at these clip limits; revisit if clarity is ever pushed hard.
    l8 = np.clip(lab[..., 0] * 2.55, 0, 255).astype(np.uint8)
    lab[..., 0] = cv2.createCLAHE(
        clipLimit=clip_limit, tileGridSize=(8, 8)
    ).apply(l8).astype(np.float32) / 2.55
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2BGR), 0, 1)


def _vibrance(img: np.ndarray, amount: float) -> np.ndarray:
    """Boost that tapers to zero as a pixel approaches full saturation."""
    if not amount:
        return img
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)  # float32 HSV: S is 0..1
    s = hsv[..., 1]
    hsv[..., 1] = np.clip(s + amount * s * (1.0 - s), 0, 1)
    return np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR), 0, 1)


def _warmth(img: np.ndarray, amount: float) -> np.ndarray:
    if not amount:
        return img
    img = img.copy()
    img[..., 2] = np.clip(img[..., 2] * (1.0 + 0.18 * amount), 0, 1)  # R
    img[..., 0] = np.clip(img[..., 0] * (1.0 - 0.18 * amount), 0, 1)  # B
    return img


def _unsharp(img: np.ndarray, amount: float, radius: float = 1.2) -> np.ndarray:
    if not amount:
        return img
    blur = cv2.GaussianBlur(img, (0, 0), radius)
    return np.clip(cv2.addWeighted(img, 1.0 + amount, blur, -amount, 0), 0, 1)


def _geometry(img: np.ndarray, rotate: float, perspective: float) -> np.ndarray:
    """Rotate (degrees) and correct converging verticals.

    Positive `perspective` widens the top edge, which straightens buildings
    that lean in. Edge pixels replicate so no black wedges appear.
    """
    if not rotate and not perspective:
        return img
    h, w = img.shape[:2]
    out = img
    if rotate:
        m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), float(rotate), 1.0)
        out = cv2.warpAffine(out, m, (w, h), flags=cv2.INTER_LINEAR,
                             borderMode=cv2.BORDER_REPLICATE)
    if perspective:
        k = 0.08 * float(perspective) * w  # up to 8% of the width at full strength
        src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
        dst = np.float32([[-k, 0], [w + k, 0], [w, h], [0, h]])
        m = cv2.getPerspectiveTransform(src, dst)
        out = cv2.warpPerspective(out, m, (w, h), flags=cv2.INTER_LINEAR,
                                  borderMode=cv2.BORDER_REPLICATE)
    return out


def _luma_gain(img: np.ndarray, target: np.ndarray) -> np.ndarray:
    """Apply a luminance target as one gain per pixel, keeping hue (see _tone)."""
    lum = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    gain = np.clip(target / np.maximum(lum, 1e-4), 0.2, 4.0)
    return np.clip(img * gain[..., None], 0, 1)


def _levels(img: np.ndarray, whites: float, blacks: float) -> np.ndarray:
    """Whites move the top end, blacks the bottom end, each on a smooth mask."""
    if not whites and not blacks:
        return img
    lum = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    target = lum + float(whites) * 0.15 * lum ** 3 + float(blacks) * 0.15 * (1.0 - lum) ** 3
    return _luma_gain(img, np.maximum(target, 0))


def _tint(img: np.ndarray, amount: float) -> np.ndarray:
    """Green<->magenta: magenta lifts red and blue, green drops."""
    if not amount:
        return img
    img = img.copy()
    img[..., 1] = np.clip(img[..., 1] * (1.0 - 0.12 * amount), 0, 1)  # G
    img[..., 2] = np.clip(img[..., 2] * (1.0 + 0.05 * amount), 0, 1)  # R
    img[..., 0] = np.clip(img[..., 0] * (1.0 + 0.05 * amount), 0, 1)  # B
    return img


def _saturation(img: np.ndarray, amount: float) -> np.ndarray:
    """Global saturation, unlike vibrance which protects saturated pixels."""
    if not amount:
        return img
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    hsv[..., 1] = np.clip(hsv[..., 1] * (1.0 + float(amount)), 0, 1)
    return np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2BGR), 0, 1)


def polish(img: np.ndarray, params: dict | None = None) -> np.ndarray:
    """Finishing pass. Order matters: geometry, neutralise, expose, tone, texture."""
    p = {**DEFAULT_PARAMS, **(params or {})}
    out = _geometry(img, float(p["rotate"]), float(p["perspective"]))
    if p["auto_wb"]:
        out = _auto_white_balance(out)
    out = _tint(out, float(p["tint"]))
    if p["exposure"]:
        out = np.clip(out * (2.0 ** float(p["exposure"])), 0, 1)
    out = _levels(out, float(p["whites"]), float(p["blacks"]))
    out = _tone(out, float(p["highlights"]), float(p["shadows"]))
    out = _s_curve(out, float(p["contrast"]))
    out = _micro_contrast(out, float(p["clarity"]))
    out = _warmth(out, float(p["warmth"]))
    out = _vibrance(out, float(p["vibrance"]))
    out = _saturation(out, float(p["saturation"]))
    out = _unsharp(out, float(p["sharpen"]))
    return out


# --------------------------------------------------------------------------
# saving
# --------------------------------------------------------------------------

def to_uint8(img: np.ndarray) -> np.ndarray:
    return (np.clip(img, 0, 1) * 255.0 + 0.5).astype(np.uint8)


def to_uint16(img: np.ndarray) -> np.ndarray:
    return (np.clip(img, 0, 1) * 65535.0 + 0.5).astype(np.uint16)


def downscale(img: np.ndarray, max_side: int = PREVIEW_MAX) -> np.ndarray:
    h, w = img.shape[:2]
    if max(h, w) <= max_side:
        return img
    s = max_side / float(max(h, w))
    return cv2.resize(img, (round(w * s), round(h * s)), interpolation=cv2.INTER_AREA)


def save_jpeg(path: str, img: np.ndarray, quality: int = 95) -> None:
    if not cv2.imwrite(path, to_uint8(img), [cv2.IMWRITE_JPEG_QUALITY, quality]):
        raise RuntimeError(f"failed to write {path}")


def save_tiff16(path: str, img: np.ndarray) -> None:
    if not cv2.imwrite(path, to_uint16(img)):
        raise RuntimeError(f"failed to write {path}")


def save_png16(path: str, img: np.ndarray) -> None:
    if not cv2.imwrite(path, to_uint16(img)):
        raise RuntimeError(f"failed to write {path}")


# --------------------------------------------------------------------------
# whole-group entry point
# --------------------------------------------------------------------------

def process_group(paths: list[str], out_dir: str, gid: str, params: dict | None = None,
                  fusion: dict | None = None) -> dict:
    """Merge one bracket and write master + before/after previews.

    The master is the fused image *before* polish, so slider changes later
    re-render from it instead of stacking one polish pass onto another.
    """
    if not paths:
        raise ValueError("empty group")
    os.makedirs(out_dir, exist_ok=True)
    f = {**DEFAULT_FUSION, **(fusion or {})}

    images = [load_image(p) for p in paths]
    middle = images[len(images) // 2]
    save_jpeg(os.path.join(out_dir, f"{gid}_before.jpg"), downscale(middle), 90)

    if f["align"]:
        images = align(images)
    master = merge(images, f)
    del images

    save_tiff16(os.path.join(out_dir, f"{gid}_master.tif"), master)
    small = downscale(master)
    save_png16(os.path.join(out_dir, f"{gid}_master_small.png"), small)
    save_jpeg(os.path.join(out_dir, f"{gid}_after.jpg"), polish(small, params), 90)

    h, w = master.shape[:2]
    del master, small
    return {"group_id": gid, "width": int(w), "height": int(h), "frames": len(paths)}


def render_preview(out_dir: str, gid: str, params: dict | None = None) -> str:
    """Re-polish the cached small master. Fast enough for slider feedback."""
    src = os.path.join(out_dir, f"{gid}_master_small.png")
    img = cv2.imread(src, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise RuntimeError(f"no master preview for group {gid}")
    out = os.path.join(out_dir, f"{gid}_after.jpg")
    save_jpeg(out, polish(img.astype(np.float32) / 65535.0, params), 90)
    return out


def render_frame(src: str, dest: str) -> str:
    """Downscaled, unmerged bracket frame for the BEFORE picker."""
    img = load_image(src)
    save_jpeg(dest, downscale(img), 90)
    del img
    return dest


def render_export(out_dir: str, gid: str, params: dict | None, fmt: str, dest: str,
                  quality: int = 95, max_side: int | None = None) -> str:
    """Apply the final params to the full-res master and write the deliverable.

    `max_side` resizes after polish (None keeps the original size).
    """
    src = os.path.join(out_dir, f"{gid}_master.tif")
    img = cv2.imread(src, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise RuntimeError(f"no master for group {gid}")
    final = polish(img.astype(np.float32) / 65535.0, params)
    del img
    if max_side:
        final = downscale(final, max_side)
    if fmt == "tiff":
        save_tiff16(dest, final)
    elif fmt == "png":
        save_png16(dest, final)
    else:
        save_jpeg(dest, final, quality)
    del final
    return dest
