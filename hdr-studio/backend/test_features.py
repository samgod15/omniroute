"""Checks for the editing features added after the first release.

Run:  .venv/Scripts/python test_features.py
Covers: neutral defaults, geometry/levels direction, fusion clamping, re-merge,
BEFORE frame picker, and export options (format, size, filename).
"""

from __future__ import annotations

import os
import tempfile

TMP = tempfile.mkdtemp(prefix="hdr_feat_")
os.environ["HDR_TMP_ROOT"] = os.path.join(TMP, "sessions")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app as A  # noqa: E402
import pipeline as P  # noqa: E402
import test_pipeline as T  # noqa: E402

client = TestClient(A.app)


def check(label: str, cond: bool, extra: str = "") -> None:
    if not cond:
        raise AssertionError(f"FAILED: {label} {extra}")
    print(f"  ok   {label}{(' - ' + extra) if extra else ''}")


def unit_checks() -> None:
    rng = np.random.default_rng(0)
    img = rng.random((120, 160, 3)).astype(np.float32)

    # neutral values are the identity, so existing output does not change
    check("neutral polish is unchanged",
          np.allclose(P._levels(img, 0, 0), img) and np.allclose(P._tint(img, 0), img))

    # perspective > 0 widens the top: a left-top pixel moves outward
    grad = np.tile(np.linspace(0, 1, 160, dtype=np.float32)[None, :, None], (120, 1, 3))
    out = P._geometry(grad, 0.0, 1.0)
    # widening the top means the top-left output pixel samples from further inside
    # the source, so its value on a left-to-right ramp must rise
    check("positive perspective widens the top edge", out[0, 3, 0] > grad[0, 3, 0],
          f"{out[0, 3, 0]:.3f} vs {grad[0, 3, 0]:.3f}")

    gray = np.full((50, 50, 3), 0.5, np.float32)
    desat = P._saturation(np.dstack([gray[..., 0], gray[..., 1] * 0.5 + 0.25,
                                     gray[..., 2]]), -1.0)
    check("saturation -1 removes chroma",
          float(np.ptp(desat, axis=2).max()) < 1e-3)

    check("export quality clamped", A.export_opts(999, None, None, None)["quality"] == 100)
    check("export size whitelisted", A.export_opts(None, "2048", None, None)["max_side"] == 2048)
    check("export name is sanitised",
          A.export_opts(None, None, 'a/b:c', None)["prefix"] == "abc")
    check("fusion weights clamped",
          A.clean_fusion({"w_contrast": 9, "align": 0}, dict(P.DEFAULT_FUSION))["w_contrast"] == 2.0)


def api_checks() -> None:
    src = os.path.join(TMP, "src")
    os.makedirs(src, exist_ok=True)
    paths = T.make_bracket(src, "feat", 10)

    files = [("files", (os.path.basename(p), open(p, "rb"), "image/jpeg")) for p in paths]
    try:
        r = client.post("/upload", files=files)
    finally:
        for _, (_, fh, _) in files:
            fh.close()
    sid = r.json()["session_id"]
    client.post("/process", json={"session_id": sid, "params": {}})
    group = client.get(f"/status/{sid}").json()["groups"][0]
    gid = group["id"]
    check("group merged", group["state"] == "done", group["state"])

    rf = client.get(f"/frame/{sid}/{gid}/0")
    check("frame picker serves a frame", rf.status_code == 200 and rf.content[:2] == b"\xff\xd8")
    check("frame index out of range refused",
          client.get(f"/frame/{sid}/{gid}/99").status_code == 404)

    rr = client.post(f"/remerge/{sid}/{gid}", json={"fusion": {"align": False, "w_exposure": 1.0}})
    check("re-merge accepted", rr.status_code == 200, rr.text[:160])
    body = rr.json()
    check("re-merge keeps the group done", body["state"] == "done", body["state"])
    check("fusion settings stored",
          body["fusion"]["align"] is False and body["fusion"]["w_exposure"] == 1.0,
          str(body["fusion"]))

    rx = client.get(f"/download/{sid}/{gid}",
                    params={"format": "jpeg", "quality": 80, "size": "2048",
                            "prefix": "pre_", "suffix": "_post"})
    check("export honours prefix and suffix",
          rx.status_code == 200 and 'filename="pre_' in rx.headers.get("content-disposition", "")
          and '_post.jpg"' in rx.headers.get("content-disposition", ""),
          rx.headers.get("content-disposition", ""))
    check("export resized to 2048 long edge",
          max(cv2.imdecode(np.frombuffer(rx.content, np.uint8), cv2.IMREAD_COLOR).shape[:2]) <= 2048)

    rp = client.get(f"/download/{sid}/{gid}", params={"format": "png"})
    check("PNG export served", rp.status_code == 200 and rp.content[:4] == b"\x89PNG")
    check("unknown size refused",
          client.get(f"/download/{sid}/{gid}", params={"size": "9999"}).status_code == 400)


def main() -> int:
    print("unit")
    unit_checks()
    print("api")
    api_checks()
    print("ALL FEATURE CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
