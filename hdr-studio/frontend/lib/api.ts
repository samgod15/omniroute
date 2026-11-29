export const API =
  process.env.NEXT_PUBLIC_API_BASE?.replace(/\/$/, "") ?? "http://localhost:8000";

export type Params = {
  exposure: number;
  contrast: number;
  highlights: number;
  shadows: number;
  vibrance: number;
  warmth: number;
  clarity: number;
  sharpen: number;
  auto_wb: boolean;
};

export type FileMeta = {
  id: string;
  filename: string;
  taken_at: number | null;
  exposure_bias: number | null;
  exposure_time: number | null;
  iso: number | null;
  is_raw: boolean;
  size: number;
};

export type Group = {
  id: string;
  file_ids: string[];
  filenames: string[];
  state: "pending" | "running" | "done" | "error";
  error: string | null;
  params: Params | null;
  width: number | null;
  height: number | null;
  version: number;
};

export type Session = {
  session_id: string;
  job_id: string;
  state: "idle" | "processing" | "done";
  files: FileMeta[];
  groups: Group[];
  params: Params;
  rejected?: { filename: string; reason: string }[];
};

export type Status = {
  job_id: string;
  state: Session["state"];
  done: number;
  total: number;
  progress: number;
  groups: Group[];
};

export const DEFAULT_PARAMS: Params = {
  exposure: 0,
  contrast: 0.25,
  highlights: 0.25,
  shadows: 0.2,
  vibrance: 0.15,
  warmth: 0,
  clarity: 1.2,
  sharpen: 0.35,
  auto_wb: true,
};

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    // FastAPI puts the reason in `detail`; surface it instead of a bare status
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

/** Upload in batches so a 100-file drop doesn't become one giant request. */
export async function uploadFiles(
  files: File[],
  sessionId: string | null,
  onProgress: (sent: number, total: number) => void,
  batchSize = 8,
): Promise<Session> {
  let session: Session | null = null;
  let sid = sessionId;
  for (let i = 0; i < files.length; i += batchSize) {
    const form = new FormData();
    for (const f of files.slice(i, i + batchSize)) form.append("files", f, f.name);
    if (sid) form.append("session_id", sid);
    const next = await json<Session>(
      await fetch(`${API}/upload`, { method: "POST", body: form }),
    );
    // carry rejections across batches, the server only reports the latest one
    next.rejected = [...(session?.rejected ?? []), ...(next.rejected ?? [])];
    session = next;
    sid = next.session_id;
    onProgress(Math.min(i + batchSize, files.length), files.length);
  }
  if (!session) throw new Error("no files to upload");
  return session;
}

export const getGroups = (sid: string) =>
  fetch(`${API}/groups/${sid}`).then(json<Session>);

export const putGroups = (sid: string, groups: { id?: string; file_ids: string[] }[]) =>
  fetch(`${API}/groups/${sid}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ groups }),
  }).then(json<Session>);

export const autoGroup = (sid: string) =>
  fetch(`${API}/groups/${sid}/auto`, { method: "POST" }).then(json<Session>);

export const startProcess = (sid: string, params: Params) =>
  fetch(`${API}/process`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sid, params }),
  }).then(json<{ job_id: string; groups: number }>);

export const getStatus = (jobId: string) =>
  fetch(`${API}/status/${jobId}`).then(json<Status>);

export const adjustGroup = (sid: string, gid: string, params: Params) =>
  fetch(`${API}/adjust/${sid}/${gid}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ params }),
  }).then(json<Group>);

export const adjustAll = (sid: string, params: Params) =>
  fetch(`${API}/adjust/${sid}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ params }),
  }).then(json<Session>);

export const deleteSession = (sid: string) =>
  fetch(`${API}/session/${sid}`, { method: "DELETE" });

export const imageUrl = (sid: string, g: Group, kind: "before" | "after") =>
  `${API}/image/${sid}/${g.id}/${kind}?v=${g.version}`;

export const downloadOneUrl = (sid: string, gid: string, format: string) =>
  `${API}/download/${sid}/${gid}?format=${format}`;

export const downloadZipUrl = (sid: string, format: string) =>
  `${API}/download/${sid}?format=${format}`;

export function describeShot(f: FileMeta): string {
  const bits: string[] = [];
  if (f.exposure_bias !== null) {
    bits.push(`${f.exposure_bias > 0 ? "+" : ""}${f.exposure_bias.toFixed(1)} EV`);
  }
  if (f.exposure_time) {
    bits.push(f.exposure_time < 1 ? `1/${Math.round(1 / f.exposure_time)}s` : `${f.exposure_time}s`);
  }
  if (f.iso) bits.push(`ISO ${f.iso}`);
  return bits.join(" · ") || "no EXIF";
}
