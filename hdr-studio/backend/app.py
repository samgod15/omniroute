"""HDR Studio API: upload brackets, fuse them, tune and export.

One session is one job, so `session_id` and `job_id` are the same value and
there is no second id to keep in sync. State lives in memory; the files that
matter live under TMP_ROOT/<session_id>/ and are swept on a TTL.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import time
import uuid
import zipfile
from contextlib import asynccontextmanager

from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.background import BackgroundTask

import pipeline as P

TMP_ROOT = os.environ.get(
    "HDR_TMP_ROOT", os.path.join(os.path.dirname(os.path.abspath(__file__)), "tmp")
)
SESSION_TTL = 24 * 3600  # seconds a session survives without being touched
MAX_FILES_PER_SESSION = 300
MAX_FILE_BYTES = 300 * 1024 * 1024
CHUNK = 1024 * 1024

ID_RE = re.compile(r"^[0-9a-f]{32}$")

SESSIONS: dict[str, dict] = {}


# --------------------------------------------------------------------------
# session helpers
# --------------------------------------------------------------------------

def session_dir(sid: str) -> str:
    return os.path.join(TMP_ROOT, sid)


def _check_id(value: str, label: str = "session") -> str:
    """Path params land in filesystem paths, so only accept our own id shape."""
    if not ID_RE.match(value or ""):
        raise HTTPException(400, f"malformed {label} id")
    return value


def get_session(sid: str) -> dict:
    _check_id(sid)
    s = SESSIONS.get(sid)
    if s is None:
        raise HTTPException(404, "session not found or expired")
    s["touched_at"] = time.time()
    return s


def sweep_expired() -> int:
    """Drop sessions nobody has touched inside the TTL."""
    now = time.time()
    dead = [k for k, v in SESSIONS.items() if now - v["touched_at"] > SESSION_TTL]
    for k in dead:
        destroy_session(k)
    # also clear orphaned directories left by a previous process
    if os.path.isdir(TMP_ROOT):
        for name in os.listdir(TMP_ROOT):
            path = os.path.join(TMP_ROOT, name)
            if name not in SESSIONS and os.path.isdir(path):
                try:
                    if now - os.path.getmtime(path) > SESSION_TTL:
                        shutil.rmtree(path, ignore_errors=True)
                except OSError:
                    pass
    return len(dead)


def destroy_session(sid: str) -> None:
    SESSIONS.pop(sid, None)
    shutil.rmtree(session_dir(sid), ignore_errors=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    os.makedirs(TMP_ROOT, exist_ok=True)
    sweep_expired()
    yield
    # leave finished work on disk; the TTL sweep owns cleanup


app = FastAPI(title="HDR Studio", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    # 3001 by default: port 3000 is already taken by this repo's Web Studio
    allow_origins=os.environ.get(
        "HDR_ALLOW_ORIGINS", "http://localhost:3001,http://127.0.0.1:3001"
    ).split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------
# serialisation
# --------------------------------------------------------------------------

def group_view(s: dict, g: dict) -> dict:
    return {
        "id": g["id"],
        "file_ids": g["file_ids"],
        "filenames": [s["files"][f]["filename"] for f in g["file_ids"] if f in s["files"]],
        "state": g["state"],
        "error": g.get("error"),
        "params": g.get("params"),
        "width": g.get("width"),
        "height": g.get("height"),
        "version": g.get("version", 0),
    }


def session_view(s: dict) -> dict:
    return {
        "session_id": s["id"],
        "job_id": s["id"],
        "state": s["state"],
        "files": list(s["files"].values()),
        "groups": [group_view(s, g) for g in s["groups"]],
        "params": s["params"],
    }


# --------------------------------------------------------------------------
# upload + grouping
# --------------------------------------------------------------------------

@app.post("/upload")
async def upload(
    files: list[UploadFile] = File(...),
    session_id: str | None = Form(None),
):
    """Accept a batch of files, read EXIF, and re-derive the bracket groups.

    Called repeatedly with the same session_id so the browser can send 100+
    files in manageable batches.
    """
    sweep_expired()

    if session_id:
        s = get_session(session_id)
        if s["state"] == "processing":
            raise HTTPException(409, "cannot add files while the job is running")
    else:
        sid = uuid.uuid4().hex
        s = {
            "id": sid,
            "state": "idle",
            "files": {},
            "groups": [],
            "params": dict(P.DEFAULT_PARAMS),
            "touched_at": time.time(),
            "manual_groups": False,
        }
        SESSIONS[sid] = s
        os.makedirs(os.path.join(session_dir(sid), "uploads"), exist_ok=True)

    sid = s["id"]
    up_dir = os.path.join(session_dir(sid), "uploads")
    os.makedirs(up_dir, exist_ok=True)
    rejected: list[dict] = []

    for uf in files:
        name = os.path.basename(uf.filename or "")
        ext = os.path.splitext(name)[1].lower()
        if ext not in P.SUPPORTED_EXT:
            rejected.append({"filename": name, "reason": f"unsupported type {ext or '?'}"})
            continue
        if len(s["files"]) >= MAX_FILES_PER_SESSION:
            rejected.append({"filename": name, "reason": "session file limit reached"})
            continue

        fid = uuid.uuid4().hex
        # stored under a generated name: the client's filename never touches
        # the filesystem, so it cannot escape the session directory
        dest = os.path.join(up_dir, f"{fid}{ext}")
        size = 0
        try:
            with open(dest, "wb") as out:
                while chunk := await uf.read(CHUNK):
                    size += len(chunk)
                    if size > MAX_FILE_BYTES:
                        raise ValueError("file too large")
                    out.write(chunk)
        except ValueError as exc:
            os.unlink(dest)
            rejected.append({"filename": name, "reason": str(exc)})
            continue
        finally:
            await uf.close()

        meta = await asyncio.to_thread(P.read_metadata, dest)
        meta.update({"id": fid, "filename": name, "path": dest, "size": size})
        s["files"][fid] = meta

    if not s["manual_groups"]:
        regroup(s)
    else:
        # keep the user's edits, just park anything new in its own group
        known = {f for g in s["groups"] for f in g["file_ids"]}
        for fid in s["files"]:
            if fid not in known:
                s["groups"].append(new_group([fid]))

    s["touched_at"] = time.time()
    return {**session_view(s), "rejected": rejected}


def new_group(file_ids: list[str]) -> dict:
    return {"id": uuid.uuid4().hex, "file_ids": file_ids, "state": "pending", "version": 0}


def regroup(s: dict) -> None:
    items = [dict(m, id=fid) for fid, m in s["files"].items()]
    s["groups"] = [new_group(ids) for ids in P.group_brackets(items)]


@app.get("/groups/{sid}")
async def get_groups(sid: str):
    return session_view(get_session(sid))


@app.put("/groups/{sid}")
async def put_groups(sid: str, body: dict):
    """Replace the grouping wholesale after the user merges/splits/removes.

    Validated here rather than trusted: unknown or duplicated file ids would
    otherwise surface much later as a confusing processing error.
    """
    s = get_session(sid)
    if s["state"] == "processing":
        raise HTTPException(409, "cannot regroup while the job is running")

    incoming = body.get("groups")
    if not isinstance(incoming, list):
        raise HTTPException(400, "body needs a 'groups' list")

    seen: set[str] = set()
    rebuilt: list[dict] = []
    for g in incoming:
        ids = g.get("file_ids") if isinstance(g, dict) else None
        if not isinstance(ids, list) or not ids:
            continue
        clean: list[str] = []
        for fid in ids:
            if fid not in s["files"]:
                raise HTTPException(400, f"unknown file id {fid}")
            if fid in seen:
                raise HTTPException(400, f"file {fid} appears in two groups")
            seen.add(fid)
            clean.append(fid)
        old = next((x for x in s["groups"] if x["id"] == g.get("id")), None)
        if old and old["file_ids"] == clean:
            rebuilt.append(old)  # unchanged, so keep any result it already has
        else:
            rebuilt.append(new_group(clean))

    # files the user dropped from every group are deleted, not left orphaned
    for fid in list(s["files"]):
        if fid not in seen:
            try:
                os.unlink(s["files"][fid]["path"])
            except OSError:
                pass
            del s["files"][fid]

    s["groups"] = rebuilt
    s["manual_groups"] = True
    return session_view(s)


@app.post("/groups/{sid}/auto")
async def reset_groups(sid: str):
    s = get_session(sid)
    if s["state"] == "processing":
        raise HTTPException(409, "cannot regroup while the job is running")
    s["manual_groups"] = False
    regroup(s)
    return session_view(s)


# --------------------------------------------------------------------------
# processing
# --------------------------------------------------------------------------

def clean_params(raw: dict | None, base: dict) -> dict:
    """Keep only known keys, coerced and clamped. Sliders are user input."""
    limits = {
        "exposure": (-3.0, 3.0), "contrast": (0.0, 1.0), "highlights": (0.0, 1.0),
        "shadows": (0.0, 1.0), "vibrance": (0.0, 1.0), "warmth": (-1.0, 1.0),
        "clarity": (0.0, 4.0), "sharpen": (0.0, 1.5),
    }
    out = dict(base)
    for key, value in (raw or {}).items():
        if key == "auto_wb":
            out[key] = bool(value)
        elif key in limits:
            try:
                lo, hi = limits[key]
                out[key] = max(lo, min(hi, float(value)))
            except (TypeError, ValueError):
                raise HTTPException(400, f"{key} must be a number")
    return out


def run_group(s: dict, g: dict) -> None:
    out_dir = os.path.join(session_dir(s["id"]), "out")
    paths = [s["files"][f]["path"] for f in g["file_ids"] if f in s["files"]]
    info = P.process_group(paths, out_dir, g["id"], g.get("params") or s["params"])
    g.update(width=info["width"], height=info["height"], state="done")
    g["version"] = g.get("version", 0) + 1


async def run_job(sid: str) -> None:
    s = SESSIONS.get(sid)
    if s is None:
        return
    s["state"] = "processing"
    for g in s["groups"]:
        if SESSIONS.get(sid) is None:  # session deleted mid-flight
            return
        if g["state"] == "done":
            continue
        g["state"] = "running"
        try:
            # one group at a time, off the event loop: this is CPU and memory
            # heavy, and running brackets in parallel just thrashes RAM
            await asyncio.to_thread(run_group, s, g)
        except Exception as exc:
            g["state"] = "error"
            g["error"] = str(exc)
        s["touched_at"] = time.time()
    s["state"] = "done"


@app.post("/process")
async def process(body: dict, background: BackgroundTasks):
    sid = _check_id(body.get("session_id", ""))
    s = get_session(sid)
    if s["state"] == "processing":
        raise HTTPException(409, "already running")
    if not s["groups"]:
        raise HTTPException(400, "nothing to process")

    s["params"] = clean_params(body.get("params"), P.DEFAULT_PARAMS)
    for g in s["groups"]:
        g.update(state="pending", error=None, params=None)
    background.add_task(run_job, sid)
    return {"job_id": sid, "groups": len(s["groups"])}


@app.get("/status/{job_id}")
async def status(job_id: str):
    s = get_session(job_id)
    groups = s["groups"]
    done = sum(1 for g in groups if g["state"] in ("done", "error"))
    return {
        "job_id": s["id"],
        "state": s["state"],
        "done": done,
        "total": len(groups),
        "progress": (done / len(groups)) if groups else 0.0,
        "groups": [group_view(s, g) for g in groups],
    }


# --------------------------------------------------------------------------
# previews + adjustments
# --------------------------------------------------------------------------

def find_group(s: dict, gid: str) -> dict:
    _check_id(gid, "group")
    g = next((x for x in s["groups"] if x["id"] == gid), None)
    if g is None:
        raise HTTPException(404, "group not found")
    return g


@app.get("/image/{sid}/{gid}/{kind}")
async def image(sid: str, gid: str, kind: str):
    if kind not in ("before", "after"):
        raise HTTPException(400, "kind must be before or after")
    s = get_session(sid)
    find_group(s, gid)
    path = os.path.join(session_dir(sid), "out", f"{gid}_{kind}.jpg")
    if not os.path.exists(path):
        raise HTTPException(404, "preview not rendered yet")
    return FileResponse(path, media_type="image/jpeg",
                        headers={"Cache-Control": "no-cache"})


@app.post("/adjust/{sid}/{gid}")
async def adjust(sid: str, gid: str, body: dict):
    """Re-render one group's preview from its cached master."""
    s = get_session(sid)
    g = find_group(s, gid)
    if g["state"] != "done":
        raise HTTPException(409, "group has not been merged yet")

    g["params"] = clean_params(body.get("params"), g.get("params") or s["params"])
    out_dir = os.path.join(session_dir(sid), "out")
    try:
        await asyncio.to_thread(P.render_preview, out_dir, gid, g["params"])
    except RuntimeError as exc:
        raise HTTPException(409, str(exc))
    g["version"] = g.get("version", 0) + 1
    return group_view(s, g)


@app.post("/adjust/{sid}")
async def adjust_all(sid: str, body: dict):
    """Apply one set of sliders to every finished group."""
    s = get_session(sid)
    s["params"] = clean_params(body.get("params"), s["params"])
    out_dir = os.path.join(session_dir(sid), "out")
    for g in s["groups"]:
        if g["state"] != "done":
            continue
        g["params"] = dict(s["params"])
        try:
            await asyncio.to_thread(P.render_preview, out_dir, g["id"], g["params"])
            g["version"] = g.get("version", 0) + 1
        except RuntimeError as exc:
            g["error"] = str(exc)
    return session_view(s)


# --------------------------------------------------------------------------
# export
# --------------------------------------------------------------------------

def export_name(s: dict, g: dict, fmt: str) -> str:
    first = next((s["files"][f]["filename"] for f in g["file_ids"] if f in s["files"]), g["id"])
    stem = os.path.splitext(os.path.basename(first))[0] or g["id"]
    return f"{stem}_hdr.{'tif' if fmt == 'tiff' else 'jpg'}"


def _fmt(value: str | None) -> str:
    fmt = (value or "jpeg").lower()
    if fmt not in ("jpeg", "tiff"):
        raise HTTPException(400, "format must be jpeg or tiff")
    return fmt


@app.get("/download/{job_id}/{gid}")
async def download_one(job_id: str, gid: str, format: str | None = None):
    fmt = _fmt(format)
    s = get_session(job_id)
    g = find_group(s, gid)
    if g["state"] != "done":
        raise HTTPException(409, "group has not been merged yet")

    out_dir = os.path.join(session_dir(job_id), "out")
    exp_dir = os.path.join(session_dir(job_id), "export")
    os.makedirs(exp_dir, exist_ok=True)
    name = export_name(s, g, fmt)
    dest = os.path.join(exp_dir, f"{gid}_{fmt}_{g.get('version', 0)}_{name}")
    if not os.path.exists(dest):
        await asyncio.to_thread(
            P.render_export, out_dir, gid, g.get("params") or s["params"], fmt, dest
        )
    return FileResponse(dest, filename=name, media_type="application/octet-stream")


@app.get("/download/{job_id}")
async def download_zip(job_id: str, format: str | None = None):
    fmt = _fmt(format)
    s = get_session(job_id)
    ready = [g for g in s["groups"] if g["state"] == "done"]
    if not ready:
        raise HTTPException(409, "nothing finished to download")

    out_dir = os.path.join(session_dir(job_id), "out")
    exp_dir = os.path.join(session_dir(job_id), "export")
    os.makedirs(exp_dir, exist_ok=True)
    zip_path = os.path.join(exp_dir, f"hdr_{fmt}_{uuid.uuid4().hex[:8]}.zip")

    def build() -> None:
        used: set[str] = set()
        with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_STORED) as zf:
            for g in ready:
                name = export_name(s, g, fmt)
                if name in used:  # two brackets can share a leading filename
                    name = f"{os.path.splitext(name)[0]}_{g['id'][:6]}{os.path.splitext(name)[1]}"
                used.add(name)
                dest = os.path.join(exp_dir, f"{g['id']}_{fmt}_{g.get('version', 0)}_{name}")
                if not os.path.exists(dest):
                    P.render_export(out_dir, g["id"], g.get("params") or s["params"], fmt, dest)
                zf.write(dest, arcname=name)

    # images are already compressed, so ZIP_STORED keeps this cheap
    await asyncio.to_thread(build)
    return FileResponse(
        zip_path,
        filename=f"hdr-studio-{fmt}.zip",
        media_type="application/zip",
        # the zip is a throwaway: drop it once it has been sent
        background=BackgroundTask(lambda: os.path.exists(zip_path) and os.unlink(zip_path)),
    )


@app.delete("/session/{sid}")
async def delete_session(sid: str):
    get_session(sid)
    destroy_session(sid)
    return JSONResponse({"deleted": sid})


@app.get("/health")
async def health():
    return {
        "ok": True,
        "raw_support": P.rawpy is not None,
        "sessions": len(SESSIONS),
        "supported": sorted(P.SUPPORTED_EXT),
    }
