# HDR Studio

Batch-merges bracketed exposures (RAW and JPEG) into natural, polished,
full-resolution images. Exposure fusion rather than tone-mapped HDR, so results
look like a well-exposed photograph instead of a "fake HDR" render.

- `backend/` — FastAPI + rawpy/OpenCV pipeline
- `frontend/` — Next.js (App Router) + TypeScript + Tailwind, dark studio UI

## Setup and run

Two terminals. Verified on Windows with Python 3.14.6 and Node v26.13.1.

**1. Backend** (http://localhost:8000)

```bash
cd hdr-studio/backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   # macOS/Linux: .venv/bin/python
.venv/Scripts/python -m uvicorn app:app --port 8000
```

**2. Frontend** (http://localhost:3001)

```bash
cd hdr-studio/frontend
npm install
npm run dev
```

Open http://localhost:3001.

> Port 3001, not 3000: this repo's Claude Code Web Studio already owns 3000.

## Tests

```bash
cd hdr-studio/backend
.venv/Scripts/python test_pipeline.py   # image pipeline, synthetic brackets
.venv/Scripts/python test_api.py        # API via the in-process test client
# with uvicorn running in another terminal:
.venv/Scripts/python test_live.py       # full flow over HTTP, real async job
```

All three generate their own synthetic bracketed images and clean up after
themselves. `test_pipeline.py` covers the things that quietly ruin output:
BGR/RGB channel swaps, the 0..1 vs 0..255 scale Mertens expects, 16-bit input,
alignment, and over-cooked polish.

## How it works

Each bracket group goes through:

1. **Decode** — RAW via `rawpy` with `use_camera_wb=True`, `no_auto_bright=True`,
   16-bit out, so nothing is clipped before fusion. JPEG/PNG/TIFF load directly.
2. **Align** — `AlignMTB` measures the shift between frames on 8-bit greys; the
   shift is then applied to the float frames, so tripod creep and handheld
   micro-shifts come out without losing precision.
3. **Fuse** — `MergeMertens` exposure fusion. No tone-mapping, so no halos and
   no colour shifts; window pulls stay believable.
4. **Polish** — in order: auto white balance (gray-world on midtones only),
   exposure, highlight recovery + shadow lift, gentle S-curve, CLAHE
   micro-contrast on the L channel, warmth, vibrance, unsharp mask.

Shadow lift is applied as one gain per pixel across all three channels, which
leaves hue and saturation untouched — blending toward white instead would lift
shadows but visibly wash the colour out of them.

The **master** saved per group is the fused image *before* polish, so moving a
slider re-renders from it rather than stacking one polish pass on another.
Previews re-render from a downscaled master (fast); exports apply the same
params to the full-resolution master.

### Defaults

| Slider | Default | Range |
|---|---|---|
| Exposure | 0.00 EV | -3 … +3 |
| Contrast | 0.25 | 0 … 1 |
| Highlights | 0.25 | 0 … 1 |
| Shadows | 0.20 | 0 … 1 |
| Vibrance | 0.15 | 0 … 1 |
| Warmth | 0.00 | -1 … +1 |
| Clarity (CLAHE clip) | 1.2 | 0 … 4 |
| Sharpen | 0.35 | 0 … 1.5 |

The API clamps every slider to these ranges, so a hand-made request can't push
the pipeline somewhere it hasn't been tested.

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/upload` | Add files (repeat with `session_id` to send in batches) |
| GET | `/groups/{sid}` | Current files and detected bracket sets |
| PUT | `/groups/{sid}` | Replace the grouping after a merge/split/remove |
| POST | `/groups/{sid}/auto` | Re-run auto-detection |
| POST | `/process` | Start the job → `{job_id}` |
| GET | `/status/{job_id}` | Per-group state and progress |
| GET | `/image/{sid}/{gid}/{before\|after}` | Preview JPEG |
| POST | `/adjust/{sid}/{gid}` | Re-render one preview |
| POST | `/adjust/{sid}` | Apply sliders to every finished group |
| GET | `/download/{job_id}/{gid}?format=` | One image |
| GET | `/download/{job_id}?format=` | Everything as a ZIP |
| DELETE | `/session/{sid}` | Delete the session and its files now |

`format` is `jpeg` (95%, sRGB) or `tiff` (16-bit). A session *is* a job, so
`session_id` and `job_id` are the same value.

### Bracket detection

Files are ordered by `DateTimeOriginal` (falling back to file mtime) and split
when either more than 2.5 s passes between shots **or** an exposure bias value
repeats — which is what marks the start of the next bracket during continuous
shooting with no gap. A group of one is allowed: it skips fusion and just gets
the polish pass.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `HDR_TMP_ROOT` | `backend/tmp` | Where uploads and results live |
| `HDR_ALLOW_ORIGINS` | `http://localhost:3001,http://127.0.0.1:3001` | CORS allow-list |
| `NEXT_PUBLIC_API_BASE` | `http://localhost:8000` | API base used by the browser |

## Limits worth knowing

- **Memory.** Fusion holds every frame of one bracket in float32 at once:
  roughly `frames × width × height × 12` bytes. A 5-frame 61 MP bracket is
  about 3.7 GB, so a big batch on a 16 GB machine wants 3-frame brackets or
  fewer. Groups run one at a time for this reason; running them in parallel
  would only thrash RAM.
- **State is in memory.** Restarting the API loses sessions; the files stay on
  disk and get swept after 24 hours. Fine for a single-user studio tool, not
  for several users behind a load balancer.
- **No authentication.** Anyone who can reach the port can use it. Keep it on
  localhost or put a proxy in front.
- **Cleanup.** Export ZIPs are deleted once sent. Sessions are removed on
  "Clear session" or by the 24-hour sweep (`SESSION_TTL` in `app.py`).
- **RAW decoding is untested on real camera files** — see below.

## Not yet verified

The pipeline's RAW path is exercised through 16-bit inputs, not real camera
files; no `.ARW`/`.CR3`/`.NEF` was available here. `rawpy` imports and reports
support, but the first real RAW batch is the actual test. The rest of the flow
is verified end to end over HTTP against a running server.
