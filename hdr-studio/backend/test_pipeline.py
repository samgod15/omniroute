"""End-to-end self-check: synthesise brackets, run them through the pipeline.

Run:  .venv/Scripts/python -I test_pipeline.py
Exits non-zero on the first failed assertion.
"""

from __future__ import annotations

import gc
import os
import shutil
import tempfile
import tracemalloc

import cv2
import numpy as np
from PIL import Image

import pipeline as P

OK = "  ok  "


def check(label: str, cond: bool, extra: str = "") -> None:
    if not cond:
        raise AssertionError(f"FAILED: {label} {extra}")
    print(f"{OK} {label}{(' - ' + extra) if extra else ''}")


# --------------------------------------------------------------------------
# synthetic scene
# --------------------------------------------------------------------------

def linear_scene(w: int = 640, h: int = 426) -> np.ndarray:
    """A high-dynamic-range scene in linear BGR: bright window, dark interior.

    Returns float32 with values well outside 0..1, so no single exposure can
    hold all of it - which is the whole point of a bracket.
    """
    rng = np.random.default_rng(7)
    img = np.zeros((h, w, 3), np.float32)

    # dim interior wall, ~5 stops under
    img[:, :] = (0.030, 0.034, 0.040)

    # window in the upper right, far brighter than clipping
    img[20:180, 360:620] = (26.0, 28.0, 30.0)

    # deep shadow corner, needs the shadow lift to show anything
    img[300:410, 20:150] = (0.0045, 0.0050, 0.0055)

    # strong RED patch - channel-order canary (BGR, so index 2 is red)
    img[220:280, 60:200] = (0.02, 0.03, 0.62)
    # strong BLUE patch
    img[220:280, 230:370] = (0.58, 0.04, 0.02)

    # fine texture so AlignMTB and the unsharp pass have real detail
    tex = rng.normal(0.0, 0.012, (h, w, 1)).astype(np.float32)
    img += tex
    for x in range(0, w, 32):
        img[:, x : x + 2] *= 1.9
    return np.maximum(img, 1e-5)


def expose(linear: np.ndarray, ev: float) -> np.ndarray:
    """Camera-ish render: scale by EV, clip, gamma-encode to 8-bit."""
    return (np.clip(linear * (2.0 ** ev), 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


def write_jpeg_with_exif(path: str, bgr: np.ndarray, when: str, bias: float) -> bool:
    """Write a JPEG carrying DateTimeOriginal + ExposureBiasValue.

    Uses Pillow's Exif writer so the test needs no extra dependency. Returns
    False if this Pillow build won't round-trip the Exif IFD.
    """
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    exif = Image.Exif()
    exif[0x0132] = when  # Image DateTime
    ifd = exif.get_ifd(0x8769)  # Exif sub-IFD
    ifd[0x9003] = when  # DateTimeOriginal
    ifd[0x9204] = bias  # ExposureBiasValue
    ifd[0x829A] = (1, 125)  # ExposureTime
    Image.fromarray(rgb).save(path, quality=96, exif=exif)
    return True


def make_bracket(dirpath: str, stem: str, second: int, evs=(-2.0, 0.0, 2.0),
                 linear=None, shift_px: int = 0) -> list[str]:
    linear = linear_scene() if linear is None else linear
    paths = []
    for i, ev in enumerate(evs):
        frame = expose(linear, ev)
        if shift_px and i == 0:
            m = np.float32([[1, 0, shift_px], [0, 1, shift_px]])
            frame = cv2.warpAffine(frame, m, (frame.shape[1], frame.shape[0]),
                                   borderMode=cv2.BORDER_REPLICATE)
        p = os.path.join(dirpath, f"{stem}_{i}.jpg")
        write_jpeg_with_exif(p, frame, f"2026:03:14 10:{second // 60:02d}:{second % 60:02d}", ev)
        paths.append(p)
    return paths


# --------------------------------------------------------------------------
# tests
# --------------------------------------------------------------------------

def test_metadata(tmp: str) -> None:
    paths = make_bracket(tmp, "meta", 10)
    m = P.read_metadata(paths[0])
    check("EXIF DateTimeOriginal parsed", m["taken_at"] is not None)
    check("EXIF ExposureBiasValue parsed", m["exposure_bias"] is not None,
          f"bias={m['exposure_bias']}")
    check("exposure bias matches written value", abs(m["exposure_bias"] - (-2.0)) < 0.01,
          f"got {m['exposure_bias']}")
    # regression: a rational shutter must not be read as its numerator
    check("exposure time read as a fraction, not its numerator",
          m["exposure_time"] is not None and abs(m["exposure_time"] - 1 / 125) < 1e-6,
          f"got {m['exposure_time']}")
    check("raw flag false for jpeg", m["is_raw"] is False)


def test_grouping(tmp: str) -> None:
    # three brackets back to back, no gap: must split on the bias pattern repeat
    items = []
    for b in range(3):
        for i, ev in enumerate((-2.0, 0.0, 2.0)):
            items.append({"id": f"b{b}f{i}", "filename": f"b{b}f{i}.jpg",
                          "taken_at": 1000.0 + b * 3 + i, "exposure_bias": ev})
    groups = P.group_brackets(items)
    check("continuous burst splits into 3 brackets", len(groups) == 3, f"got {len(groups)}")
    check("each bracket holds 3 frames", all(len(g) == 3 for g in groups),
          str([len(g) for g in groups]))

    # same frames, but a long pause mid-sequence and no bias data at all
    items = [{"id": f"t{i}", "filename": f"t{i}.jpg",
              "taken_at": 1000.0 + (0 if i < 3 else 60) + i, "exposure_bias": None}
             for i in range(6)]
    groups = P.group_brackets(items)
    check("time gap splits when bias is missing", len(groups) == 2, f"got {len(groups)}")

    single = P.group_brackets([{"id": "s", "filename": "s.jpg",
                               "taken_at": 1.0, "exposure_bias": None}])
    check("lone frame becomes its own group", single == [["s"]])


def test_merge_quality(tmp: str) -> None:
    linear = linear_scene()
    paths = make_bracket(tmp, "merge", 20, linear=linear)
    frames = [P.load_image(p) for p in paths]
    dark, mid, bright = frames

    # merge() consumes its input, so take the reference numbers off the
    # originals first rather than keeping full copies around
    shape_in = mid.shape
    win = (slice(20, 180), slice(360, 620))
    sh = (slice(300, 410), slice(20, 150))
    blown_bright = float((bright[win].mean(axis=2) > 0.995).mean())
    dark_shadow_mean = float(dark[sh].mean())

    fused = P.merge(P.align(frames))
    check("fused dtype is float32", fused.dtype == np.float32, str(fused.dtype))
    check("fused shape matches input", fused.shape == shape_in, str(fused.shape))
    check("fused has no NaN/Inf", np.isfinite(fused).all())
    check("fused stays in 0..1", fused.min() >= 0.0 and fused.max() <= 1.0,
          f"range {fused.min():.3f}..{fused.max():.3f}")

    # the window region should not be a flat white blob the way it is in the
    # over-exposed frame
    blown_fused = float((fused[win].mean(axis=2) > 0.995).mean())
    check("window highlights recovered vs bright frame",
          blown_fused < blown_bright,
          f"clipped {blown_fused:.3f} vs {blown_bright:.3f}")

    # the deep shadow corner should be lifted off the floor vs the dark frame
    check("shadow detail lifted vs dark frame",
          float(fused[sh].mean()) > dark_shadow_mean,
          f"{float(fused[sh].mean()):.4f} vs {dark_shadow_mean:.4f}")

    # sanity on the fusion itself: a real fuse lands in the midtones, a
    # scale bug lands near black
    check("fused frame is actually exposed", 0.15 < float(fused.mean()) < 0.85,
          f"mean {float(fused.mean()):.3f}")


def test_channel_order(tmp: str) -> None:
    """A red patch must stay red end to end. Catches any BGR/RGB swap."""
    paths = make_bracket(tmp, "chan", 30)
    fused = P.merge(P.align([P.load_image(p) for p in paths]))
    out = P.polish(fused)

    red = out[235:270, 80:180]
    blue = out[235:270, 250:350]
    check("red patch is red after pipeline (BGR index 2 dominates)",
          red[..., 2].mean() > red[..., 0].mean() * 1.5,
          f"R={red[..., 2].mean():.3f} B={red[..., 0].mean():.3f}")
    check("blue patch is blue after pipeline (BGR index 0 dominates)",
          blue[..., 0].mean() > blue[..., 2].mean() * 1.5,
          f"B={blue[..., 0].mean():.3f} R={blue[..., 2].mean():.3f}")

    # and the same check after a real file round-trip through the writer
    p = os.path.join(tmp, "chan_out.jpg")
    P.save_jpeg(p, out)
    reread = cv2.imread(p, cv2.IMREAD_COLOR)
    r2 = reread[235:270, 80:180]
    check("red stays red after save+reload",
          r2[..., 2].mean() > r2[..., 0].mean() * 1.5,
          f"R={r2[..., 2].mean():.1f} B={r2[..., 0].mean():.1f}")


def test_polish_is_gentle(tmp: str) -> None:
    paths = make_bracket(tmp, "polish", 40)
    fused = P.merge(P.align([P.load_image(p) for p in paths]))
    out = P.polish(fused)
    check("polish output finite", np.isfinite(out).all())
    check("polish output in 0..1", out.min() >= 0 and out.max() <= 1.0)

    clipped_white = (out.mean(axis=2) > 0.999).mean()
    clipped_black = (out.mean(axis=2) < 0.001).mean()
    check("polish does not blow out the frame", clipped_white < 0.12,
          f"{clipped_white:.3f} of pixels at white")
    check("polish does not crush the frame", clipped_black < 0.05,
          f"{clipped_black:.3f} of pixels at black")

    def sat(img):
        return float(cv2.cvtColor(img, cv2.COLOR_BGR2HSV)[..., 1].mean())

    # isolate vibrance: comparing full polish against the raw fuse would also
    # pick up auto-WB neutralising the scene's colour cast
    flat = P.polish(fused, {"vibrance": 0.0})
    juiced = P.polish(fused, {"vibrance": 0.35})
    check("vibrance raises saturation", sat(juiced) > sat(flat),
          f"{sat(flat):.3f} -> {sat(juiced):.3f}")
    check("vibrance does not oversaturate", sat(juiced) < sat(flat) * 1.6,
          f"{sat(flat):.3f} -> {sat(juiced):.3f}")
    check("vibrance leaves no fully-saturated blowout",
          (cv2.cvtColor(juiced, cv2.COLOR_BGR2HSV)[..., 1] > 0.999).mean() < 0.02)

    # the shadow lift must not wash colour out: tone is a per-pixel gain, so
    # saturation should come through it essentially unchanged
    toned = P._tone(fused, 0.3, 0.3)
    check("shadow lift preserves saturation", abs(sat(toned) - sat(fused)) < 0.005,
          f"{sat(fused):.4f} -> {sat(toned):.4f}")
    check("shadow lift actually brightens", float(toned.mean()) > float(fused.mean()),
          f"{float(fused.mean()):.3f} -> {float(toned.mean()):.3f}")

    # auto-WB should pull a cast scene's channel means together
    casty = np.clip(fused * np.float32([1.25, 1.0, 0.8]), 0, 1)
    spread_before = float(np.ptp(casty.reshape(-1, 3).mean(axis=0)))
    spread_after = float(np.ptp(P._auto_white_balance(casty).reshape(-1, 3).mean(axis=0)))
    check("auto white balance reduces colour cast", spread_after < spread_before,
          f"channel spread {spread_before:.4f} -> {spread_after:.4f}")

    neutral = P.polish(fused, {"contrast": 0, "highlights": 0, "shadows": 0,
                               "vibrance": 0, "sharpen": 0, "clarity": 0,
                               "auto_wb": False, "exposure": 0})
    check("all-zero params is near identity",
          float(np.abs(neutral - fused).mean()) < 1e-6,
          f"mean delta {float(np.abs(neutral - fused).mean()):.2e}")


def test_alignment(tmp: str) -> None:
    linear = linear_scene()
    paths = make_bracket(tmp, "align", 50, linear=linear, shift_px=4)
    frames = [P.load_image(p) for p in paths]
    ref = frames[1]

    def offset_err(a, b):
        ga = (np.clip(cv2.cvtColor(a, cv2.COLOR_BGR2GRAY), 0, 1) * 255).astype(np.uint8)
        gb = (np.clip(cv2.cvtColor(b, cv2.COLOR_BGR2GRAY), 0, 1) * 255).astype(np.uint8)
        return abs(cv2.createAlignMTB().calculateShift(ga, gb)[0])

    before = offset_err(ref, frames[0])
    after = offset_err(ref, P.align(frames)[0])
    check("AlignMTB detected the injected shift", before > 0, f"{before}px")
    check("alignment reduces the shift", after < before, f"{before}px -> {after}px")


def test_16bit_input(tmp: str) -> None:
    """The 16-bit path must behave like the 8-bit one (stands in for RAW)."""
    linear = linear_scene()
    paths = []
    for i, ev in enumerate((-2.0, 0.0, 2.0)):
        frame16 = (np.clip(linear * (2.0 ** ev), 0, 1) ** (1 / 2.2) * 65535).astype(np.uint16)
        p = os.path.join(tmp, f"deep_{i}.png")
        cv2.imwrite(p, frame16)
        paths.append(p)

    img = P.load_image(paths[0])
    check("16-bit PNG loads as float32", img.dtype == np.float32, str(img.dtype))
    check("16-bit load normalised to 0..1", img.max() <= 1.0 and img.min() >= 0.0,
          f"max {img.max():.3f}")
    fused = P.merge(P.align([P.load_image(p) for p in paths]))
    check("16-bit bracket fuses cleanly", np.isfinite(fused).all() and fused.max() <= 1.0)

    out_dir = os.path.join(tmp, "out16")
    info = P.process_group(paths, out_dir, "g16")
    check("16-bit group reports full resolution",
          (info["width"], info["height"]) == (img.shape[1], img.shape[0]),
          f"{info['width']}x{info['height']}")


def test_group_and_export(tmp: str) -> None:
    paths = make_bracket(tmp, "grp", 60)
    out_dir = os.path.join(tmp, "out")
    info = P.process_group(paths, out_dir, "g1")
    check("process_group reports frame count", info["frames"] == 3)

    for suffix in ("_before.jpg", "_after.jpg", "_master.tif", "_master_small.png"):
        f = os.path.join(out_dir, f"g1{suffix}")
        check(f"wrote g1{suffix}", os.path.exists(f) and os.path.getsize(f) > 0)

    master = cv2.imread(os.path.join(out_dir, "g1_master.tif"), cv2.IMREAD_UNCHANGED)
    check("master is 16-bit", master.dtype == np.uint16, str(master.dtype))
    check("master is 3-channel", master.shape[2] == 3, str(master.shape))
    check("master kept full resolution", master.shape[0] == 426, str(master.shape))

    small = cv2.imread(os.path.join(out_dir, "g1_master_small.png"), cv2.IMREAD_UNCHANGED)
    check("small master is 16-bit", small.dtype == np.uint16)
    check("preview capped at PREVIEW_MAX", max(small.shape[:2]) <= P.PREVIEW_MAX)

    # slider re-render must actually change the output, not silently no-op
    first = open(os.path.join(out_dir, "g1_after.jpg"), "rb").read()
    P.render_preview(out_dir, "g1", {"exposure": 1.0, "vibrance": 0.5})
    second = open(os.path.join(out_dir, "g1_after.jpg"), "rb").read()
    check("render_preview re-renders with new params", first != second)

    jpg = P.render_export(out_dir, "g1", {}, "jpeg", os.path.join(tmp, "final.jpg"))
    tif = P.render_export(out_dir, "g1", {}, "tiff", os.path.join(tmp, "final.tif"))
    j = cv2.imread(jpg, cv2.IMREAD_UNCHANGED)
    t = cv2.imread(tif, cv2.IMREAD_UNCHANGED)
    check("JPEG export is 8-bit full res", j.dtype == np.uint8 and j.shape[0] == 426,
          f"{j.dtype} {j.shape}")
    check("TIFF export is 16-bit full res", t.dtype == np.uint16 and t.shape[0] == 426,
          f"{t.dtype} {t.shape}")


def test_no_runaway_memory(tmp: str) -> None:
    """Loose leak check: repeated groups must not keep piling up arrays."""
    paths = make_bracket(tmp, "leak", 70)
    out_dir = os.path.join(tmp, "leak_out")
    P.process_group(paths, out_dir, "warm")
    gc.collect()
    tracemalloc.start()
    baseline = tracemalloc.get_traced_memory()[0]
    for i in range(4):
        P.process_group(paths, out_dir, f"loop{i}")
    gc.collect()
    current = tracemalloc.get_traced_memory()[0]
    tracemalloc.stop()
    growth = (current - baseline) / max(baseline, 1)
    check("no runaway allocation across 4 groups", growth < 2.0,
          f"heap grew {growth * 100:.0f}%")


def main() -> int:
    tmp = tempfile.mkdtemp(prefix="hdr_test_")
    print(f"scratch dir: {tmp}\n")
    try:
        for fn in (test_metadata, test_grouping, test_merge_quality,
                   test_channel_order, test_polish_is_gentle, test_alignment,
                   test_16bit_input, test_group_and_export, test_no_runaway_memory):
            print(f"-- {fn.__name__}")
            fn(tmp)
            print()
        print("ALL CHECKS PASSED")
        return 0
    except AssertionError as exc:
        print(f"\n{exc}")
        return 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
