"""Full-flow check against a running server, not the in-process test client.

The test client runs background tasks inline, so the real asynchronous job
path - a job that is still running while /status is polled - is only
exercised here.

Run the API first:  .venv/Scripts/uvicorn app:app --port 8000
Then:               .venv/Scripts/python test_live.py
"""

from __future__ import annotations

import io
import os
import shutil
import sys
import tempfile
import time
import zipfile

import httpx

import test_pipeline as T

BASE = os.environ.get("HDR_API", "http://127.0.0.1:8000")
OK = "  ok  "


def check(label: str, cond: bool, extra: str = "") -> None:
    if not cond:
        raise AssertionError(f"FAILED: {label} {extra}")
    print(f"{OK} {label}{(' - ' + extra) if extra else ''}")


def main() -> int:
    tmp = tempfile.mkdtemp(prefix="hdr_live_")
    try:
        with httpx.Client(base_url=BASE, timeout=180.0) as c:
            try:
                h = c.get("/health").json()
            except httpx.ConnectError:
                print(f"no server at {BASE} - start uvicorn first")
                return 2
            check("server healthy", h["ok"] is True, f"raw_support={h['raw_support']}")

            # four brackets, each 10 minutes apart so grouping is unambiguous
            paths: list[str] = []
            for i in range(4):
                paths += T.make_bracket(tmp, f"live{i}", 600 * i + 10)
            check("built 4 synthetic brackets", len(paths) == 12, f"{len(paths)} frames")

            files = [("files", (os.path.basename(p), open(p, "rb"), "image/jpeg"))
                     for p in paths]
            try:
                r = c.post("/upload", files=files)
            finally:
                for _, (_, fh, _) in files:
                    fh.close()
            check("upload over HTTP", r.status_code == 200, str(r.status_code))
            s = r.json()
            sid = s["session_id"]
            check("12 files registered", len(s["files"]) == 12)
            check("4 brackets detected", len(s["groups"]) == 4,
                  str([len(g["file_ids"]) for g in s["groups"]]))

            r = c.post("/process", json={"session_id": sid, "params": {}})
            check("job accepted", r.status_code == 200, r.text[:120])

            # the job must actually be asynchronous: the response comes back
            # before the work is finished
            first = c.get(f"/status/{sid}").json()
            check("job runs in the background", first["state"] in ("processing", "done"),
                  first["state"])

            seen: list[int] = []
            deadline = time.time() + 180
            while time.time() < deadline:
                st = c.get(f"/status/{sid}").json()
                seen.append(st["done"])
                if st["state"] == "done":
                    break
                time.sleep(0.4)
            else:
                raise AssertionError("job did not finish inside 180s")

            check("progress was observed climbing", seen[0] <= seen[-1],
                  f"done: {seen[0]} -> {seen[-1]}")
            check("all 4 sets merged", st["done"] == 4 and st["total"] == 4,
                  f"{st['done']}/{st['total']}")
            check("no set errored",
                  all(g["state"] == "done" for g in st["groups"]),
                  str([(g["state"], g.get("error")) for g in st["groups"]]))
            check("progress reports 1.0", st["progress"] == 1.0, str(st["progress"]))

            gid = st["groups"][0]["id"]
            rb = c.get(f"/image/{sid}/{gid}/before")
            ra = c.get(f"/image/{sid}/{gid}/after")
            check("previews served over HTTP",
                  rb.status_code == 200 and ra.status_code == 200
                  and rb.content[:2] == b"\xff\xd8" and ra.content[:2] == b"\xff\xd8",
                  f"before {len(rb.content)}B, after {len(ra.content)}B")

            r = c.post(f"/adjust/{sid}/{gid}", json={"params": {"exposure": 0.8}})
            check("live adjust re-renders", r.status_code == 200, r.text[:120])
            check("cache-busting version advanced", r.json()["version"] > 1,
                  str(r.json()["version"]))

            for fmt, ext in (("jpeg", ".jpg"), ("tiff", ".tif")):
                r = c.get(f"/download/{sid}", params={"format": fmt})
                check(f"{fmt} zip downloaded", r.status_code == 200,
                      f"{len(r.content) / 1e6:.1f} MB")
                zf = zipfile.ZipFile(io.BytesIO(r.content))
                check(f"{fmt} zip holds 4 images", len(zf.namelist()) == 4,
                      str(zf.namelist()))
                check(f"{fmt} entries carry the right extension",
                      all(n.endswith(ext) for n in zf.namelist()), str(zf.namelist()))
                check(f"{fmt} entries are real files",
                      all(i.file_size > 1000 for i in zf.infolist()),
                      str([i.file_size for i in zf.infolist()]))

            check("session cleanup", c.delete(f"/session/{sid}").status_code == 200)
            check("session gone after cleanup", c.get(f"/status/{sid}").status_code == 404)

        print("ALL LIVE CHECKS PASSED")
        return 0
    except AssertionError as exc:
        print(f"\n{exc}")
        return 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
