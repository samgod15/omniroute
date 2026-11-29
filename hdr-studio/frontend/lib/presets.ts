import type { Params } from "@/lib/api";

export type Preset = { name: string; params: Params };

const KEY = "hdr-studio:presets";

/** Presets live in localStorage: they are personal and need no server state. */
export function loadPresets(): Preset[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function savePresets(list: Preset[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}
