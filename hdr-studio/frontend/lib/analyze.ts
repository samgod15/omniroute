/**
 * Histogram and clipping mask, computed from the preview image in the browser.
 * Runs on an 800px copy, so it is cheap enough to redo after each adjustment.
 */
export type Analysis = {
  /** r, g, b, luminance: 256 bins each */
  hist: Uint32Array[];
  /** PNG overlay: red = highlights clipped to white, blue = shadows clipped to black */
  clipUrl: string;
};

const SIDE = 800;

export async function analyze(src: string): Promise<Analysis> {
  const img = new Image();
  img.crossOrigin = "anonymous"; // the preview server allows this origin
  img.src = src;
  await img.decode();

  const scale = Math.min(1, SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const hist = [0, 1, 2, 3].map(() => new Uint32Array(256));
  const overlay = ctx.createImageData(w, h);
  const o = overlay.data;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    hist[0][r]++;
    hist[1][g]++;
    hist[2][b]++;
    hist[3][(0.2126 * r + 0.7152 * g + 0.0722 * b + 0.5) | 0]++;
    if (r >= 254 || g >= 254 || b >= 254) {
      o[i] = 255; o[i + 1] = 60; o[i + 2] = 60; o[i + 3] = 220;
    } else if (r <= 1 && g <= 1 && b <= 1) {
      o[i] = 60; o[i + 1] = 140; o[i + 2] = 255; o[i + 3] = 220;
    }
  }
  const out = document.createElement("canvas");
  out.width = w;
  out.height = h;
  out.getContext("2d")?.putImageData(overlay, 0, 0);
  return { hist, clipUrl: out.toDataURL("image/png") };
}
