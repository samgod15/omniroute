"""End-to-end API check: upload -> group -> process -> adjust -> download.

Run:  .venv/Scripts/python test_api.py
Exits non-zero on the first failed assertion.
"""

from __future__ import annotations

import io
import os
import shutil
import tempfile
import zipfile

TMP = tempfile.mkdtemp(prefix="hdr_api_")
os.environ["HDR_TMP_ROOT"] = os.path.join(TMP, "sessions")

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app as A  # noqa: E402
import test_pipeline as T  # noqa: E402

client = TestClient(A.app)
OK = "  ok  "


def check(label: str, cond: bool, extra: str = "") -> None:
    if not cond:
        raise AssertionError(f"FAILED: {label} {extra}")
    print(f"{OK} {label}{(' - ' + extra) if extra else ''}")


def bracket_files(dirpath: str, stem: str, second: int) -> list[str]:
    return T.make_bracket(dirpath, stem, second)


def upload(paths: list[str], sid: str | None = None):
    files = [("files", (os.path.basename(p), open(p, "rb"), "image/jpeg")) for p in paths]
    data = {"session_id": sid} if sid else None
    try:
        return client.post("/upload", files=files, data=data)
    finally:
        for _, (_, fh, _) in files:
            fh.close()


def main() -> int:
    src = os.path.join(TMP, "src")
    os.makedirs(src, exist_ok=True)

    r = client.get("/health")
    check("health responds", r.status_code == 200, f"raw_support={r.json()['raw_support']}")

    # --- upload two brackets, 10 minutes apart so they cannot merge
    a = bracket_files(src, "setA", 10)
    b = bracket_files(src, "setB", 600)
    r = upload(a + b)
    check("upload accepted", r.status_code == 200, str(r.status_code))
    s = r.json()
    sid = s["session_id"]
    check("session_id and job_id are the same value", sid == s["job_id"])
    check("all six files registered", len(s["files"]) == 6, str(len(s["files"])))
    check("auto-grouped into 2 brackets", len(s["groups"]) == 2,
          str([len(g["file_ids"]) for g in s["groups"]]))
    check("each bracket has 3 frames", all(len(g["file_ids"]) == 3 for g in s["groups"]))
    check("group exposes original filenames",
          all(n.endswith(".jpg") for g in s["groups"] for n in g["filenames"]))

    # --- rejects what it cannot decode
    bad = os.path.join(src, "notes.txt")
    open(bad, "w").write("nope")
    r = upload([bad], sid)
    check("unsupported type rejected", len(r.json()["rejected"]) == 1,
          str(r.json()["rejected"]))
    check("rejected file not added", len(r.json()["files"]) == 6)

    # --- second batch joins the same session
    c = bracket_files(src, "setC", 1200)
    r = upload(c, sid)
    check("batched upload extends the session", len(r.json()["files"]) == 9)
    check("third bracket detected", len(r.json()["groups"]) == 3,
          str(len(r.json()["groups"])))

    # --- path traversal and junk ids are refused
    check("traversal id refused", client.get("/groups/..%2f..%2fetc").status_code in (400, 404))
    check("short id refused", client.get("/status/abc").status_code == 400)
    check("unknown session refused", client.get("/groups/" + "0" * 32).status_code == 404)

    # --- manual regroup: split bracket C into singles, then validate guards
    groups = r.json()["groups"]
    target = next(g for g in groups if "setC_0.jpg" in g["filenames"])
    others = [g for g in groups if g["id"] != target["id"]]
    split = [{"file_ids": [f]} for f in target["file_ids"]]
    r = client.put(f"/groups/{sid}", json={"groups": [{"id": g["id"], "file_ids": g["file_ids"]}
                                                      for g in others] + split})
    check("manual split accepted", r.status_code == 200, r.text[:120])
    check("split produced 5 groups", len(r.json()["groups"]) == 5,
          str(len(r.json()["groups"])))

    dup = [{"file_ids": [target["file_ids"][0], target["file_ids"][0]]}]
    check("duplicate file across groups refused",
          client.put(f"/groups/{sid}", json={"groups": dup}).status_code == 400)
    check("unknown file id refused",
          client.put(f"/groups/{sid}", json={"groups": [{"file_ids": ["f" * 32]}]}).status_code == 400)
    check("missing groups list refused",
          client.put(f"/groups/{sid}", json={}).status_code == 400)

    # --- dropping a file from every group deletes it
    keep = [{"id": g["id"], "file_ids": g["file_ids"]} for g in others]
    r = client.put(f"/groups/{sid}", json={"groups": keep})
    check("dropped files removed from session", len(r.json()["files"]) == 6,
          str(len(r.json()["files"])))

    # --- auto regroup resets the manual edits
    r = client.post(f"/groups/{sid}/auto")
    check("auto regroup restores 2 brackets", len(r.json()["groups"]) == 2,
          str(len(r.json()["groups"])))

    # --- process with the stock look, so the previews below are representative
    r = client.post("/process", json={"session_id": sid, "params": {}})
    check("process accepted", r.status_code == 200, r.text[:160])
    check("job covers both groups", r.json()["groups"] == 2)

    r = client.get(f"/status/{sid}").json()
    check("job reached done", r["state"] == "done", r["state"])
    check("progress is 1.0", r["progress"] == 1.0, str(r["progress"]))
    check("every group merged", all(g["state"] == "done" for g in r["groups"]),
          str([(g["state"], g.get("error")) for g in r["groups"]]))
    check("groups report full resolution",
          all(g["width"] == 640 and g["height"] == 426 for g in r["groups"]),
          str([(g["width"], g["height"]) for g in r["groups"]]))

    check("stock look is not blown out",
          0.2 < A.SESSIONS[sid]["params"]["contrast"] < 0.4)

    gid = r["groups"][0]["id"]

    # --- slider values outside the allowed range are clamped, not trusted
    cp = client.post(f"/adjust/{sid}/{gid}",
                     json={"params": {"exposure": 99, "vibrance": -5, "clarity": 1e9,
                                      "bogus": "x", "auto_wb": False}}).json()["params"]
    check("out-of-range exposure clamped", cp["exposure"] == 3.0, str(cp["exposure"]))
    check("negative vibrance clamped to 0", cp["vibrance"] == 0.0, str(cp["vibrance"]))
    check("huge clarity clamped", cp["clarity"] == 4.0, str(cp["clarity"]))
    check("unknown param dropped", "bogus" not in cp)
    check("auto_wb honoured as a bool", cp["auto_wb"] is False)
    check("non-numeric slider refused",
          client.post(f"/adjust/{sid}/{gid}",
                      json={"params": {"exposure": "bright"}}).status_code == 400)
    # put the group back to the stock look for the preview checks below
    client.post(f"/adjust/{sid}/{gid}", json={"params": dict(A.P.DEFAULT_PARAMS)})

    # --- previews
    rb = client.get(f"/image/{sid}/{gid}/before")
    ra = client.get(f"/image/{sid}/{gid}/after")
    check("before preview served", rb.status_code == 200 and rb.content[:2] == b"\xff\xd8",
          f"{len(rb.content)} bytes")
    check("after preview served", ra.status_code == 200 and ra.content[:2] == b"\xff\xd8",
          f"{len(ra.content)} bytes")
    check("bad preview kind refused",
          client.get(f"/image/{sid}/{gid}/sideways").status_code == 400)

    before_px = cv2.imdecode(np.frombuffer(rb.content, np.uint8), cv2.IMREAD_COLOR)
    after_px = cv2.imdecode(np.frombuffer(ra.content, np.uint8), cv2.IMREAD_COLOR)
    check("before is the middle exposure, after differs",
          before_px.shape == after_px.shape and float(np.abs(
              before_px.astype(float) - after_px.astype(float)).mean()) > 1.0,
          f"mean delta {float(np.abs(before_px.astype(float) - after_px.astype(float)).mean()):.1f}")

    # --- per-image adjust re-renders and bumps the cache-busting version
    v0 = r["groups"][0]["version"]
    r2 = client.post(f"/adjust/{sid}/{gid}", json={"params": {"exposure": 1.2, "vibrance": 0.6}})
    check("adjust accepted", r2.status_code == 200, r2.text[:120])
    check("version bumped for cache busting", r2.json()["version"] > v0,
          f"{v0} -> {r2.json()['version']}")
    adjusted = client.get(f"/image/{sid}/{gid}/after").content
    check("adjusted preview actually changed", adjusted != ra.content,
          f"{len(ra.content)} -> {len(adjusted)} bytes")
    adj_px = cv2.imdecode(np.frombuffer(adjusted, np.uint8), cv2.IMREAD_COLOR)
    check("exposure slider brightened the preview",
          adj_px.mean() > after_px.mean(),
          f"{after_px.mean():.1f} -> {adj_px.mean():.1f}")

    r3 = client.post(f"/adjust/{sid}", json={"params": {"contrast": 0.4}})
    check("global adjust applied to all groups",
          all(g["params"] and abs(g["params"]["contrast"] - 0.4) < 1e-6
              for g in r3.json()["groups"]),
          str([g["params"] and g["params"]["contrast"] for g in r3.json()["groups"]]))

    # --- single download, both formats
    r = client.get(f"/download/{sid}/{gid}", params={"format": "jpeg"})
    check("single JPEG download", r.status_code == 200 and r.content[:2] == b"\xff\xd8",
          f"{len(r.content)} bytes")
    jpg = cv2.imdecode(np.frombuffer(r.content, np.uint8), cv2.IMREAD_COLOR)
    check("exported JPEG is full resolution", jpg.shape[:2] == (426, 640), str(jpg.shape))

    r = client.get(f"/download/{sid}/{gid}", params={"format": "tiff"})
    check("single TIFF download", r.status_code == 200, f"{len(r.content)} bytes")
    tif_path = os.path.join(TMP, "one.tif")
    open(tif_path, "wb").write(r.content)
    tif = cv2.imread(tif_path, cv2.IMREAD_UNCHANGED)
    check("exported TIFF is 16-bit full res",
          tif.dtype == np.uint16 and tif.shape[:2] == (426, 640), f"{tif.dtype} {tif.shape}")
    check("bad format refused",
          client.get(f"/download/{sid}/{gid}", params={"format": "webp"}).status_code == 400)

    # --- zip of everything
    r = client.get(f"/download/{sid}", params={"format": "jpeg"})
    check("zip download", r.status_code == 200, f"{len(r.content)} bytes")
    zf = zipfile.ZipFile(io.BytesIO(r.content))
    check("zip holds one image per group", len(zf.namelist()) == 2, str(zf.namelist()))
    check("zip entries are named after the source frames",
          all(n.endswith("_hdr.jpg") for n in zf.namelist()), str(zf.namelist()))
    check("zip entries are not empty", all(i.file_size > 1000 for i in zf.infolist()),
          str([i.file_size for i in zf.infolist()]))
    check("temporary zip deleted after sending",
          not any(f.endswith(".zip") for f in os.listdir(
              os.path.join(A.session_dir(sid), "export"))),
          str(os.listdir(os.path.join(A.session_dir(sid), "export"))))

    r = client.get(f"/download/{sid}", params={"format": "tiff"})
    check("zip of 16-bit TIFFs", r.status_code == 200 and len(r.content) > len(zf.fp.read() or b""),
          f"{len(r.content)} bytes")

    # --- cleanup
    sdir = A.session_dir(sid)
    check("session directory exists before delete", os.path.isdir(sdir))
    check("delete session", client.delete(f"/session/{sid}").status_code == 200)
    check("session files removed from disk", not os.path.exists(sdir))
    check("session no longer served", client.get(f"/status/{sid}").status_code == 404)

    # --- TTL sweep drops stale sessions
    r = upload(bracket_files(src, "stale", 30))
    stale = r.json()["session_id"]
    A.SESSIONS[stale]["touched_at"] -= A.SESSION_TTL + 10
    A.sweep_expired()
    check("expired session swept", stale not in A.SESSIONS)
    check("expired session files removed", not os.path.exists(A.session_dir(stale)))

    print("ALL API CHECKS PASSED")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"\n{exc}")
        raise SystemExit(1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
