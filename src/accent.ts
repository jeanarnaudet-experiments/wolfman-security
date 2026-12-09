// The accent colour: a preset or any colour the user picks (Settings → Appearance). Everything tinted in the
// UI (selected note, chips, focus rings, checkboxes, links, tags, match highlights …) comes from CSS variables
// derived here from that one colour, separately for the light and the dark theme.

export interface AccentPreset {
  id: string;
  label: string;
  hex: string;
}

export const DEFAULT_ACCENT = "#d4940a";

export const PRESETS: AccentPreset[] = [
  { id: "amber", label: "Amber", hex: DEFAULT_ACCENT },
  { id: "blue", label: "Blue", hex: "#2f6fd6" },
  { id: "teal", label: "Teal", hex: "#107a7d" },
  { id: "green", label: "Green", hex: "#2a8043" },
  { id: "purple", label: "Purple", hex: "#8650cf" },
  { id: "pink", label: "Pink", hex: "#c43a7e" },
  { id: "red", label: "Red", hex: "#d2403a" },
  { id: "graphite", label: "Graphite", hex: "#6c6c74" },
];

export type Theme = "light" | "dark";
type RGB = [number, number, number];

/** The editor background of each theme (what text and links sit on). */
export const THEME_BG: Record<Theme, string> = { light: "#ffffff", dark: "#1c1c1e" };
/** Body text of each theme. */
export const THEME_TEXT: Record<Theme, string> = { light: "#1d1d1f", dark: "#f2f2f4" };
const DARK_INK = "#1d1d1f";

export function normalizeHex(s: string): string | null {
  let v = s.trim().toLowerCase();
  if (!v.startsWith("#")) v = "#" + v;
  if (/^#[0-9a-f]{3}$/.test(v)) v = "#" + [...v.slice(1)].map((c) => c + c).join("");
  return /^#[0-9a-f]{6}$/.test(v) ? v : null;
}

export function hexToRgb(hex: string): RGB {
  const v = normalizeHex(hex) ?? DEFAULT_ACCENT;
  return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
}

export function rgbToHex([r, g, b]: RGB): string {
  return "#" + [r, g, b].map((x) => Math.round(Math.min(255, Math.max(0, x))).toString(16).padStart(2, "0")).join("");
}

export function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): RGB {
  s = Math.min(1, Math.max(0, s));
  l = Math.min(1, Math.max(0, l));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function rgbToHsv([r, g, b]: RGB): [number, number, number] {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const d = max - Math.min(R, G, B);
  let h = d === 0 ? 0 : max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, max === 0 ? 0 : d / max, max];
}

export function hsvToRgb(h: number, s: number, v: number): RGB {
  const l = v * (1 - s / 2);
  const sl = l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l);
  return hslToRgb(h, sl, l);
}

/** WCAG relative luminance. */
export function luminance([r, g, b]: RGB): number {
  const f = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function contrast(a: RGB | string, b: RGB | string): number {
  const la = luminance(typeof a === "string" ? hexToRgb(a) : a);
  const lb = luminance(typeof b === "string" ? hexToRgb(b) : b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `top` at `alpha` over `bottom`. */
export function blend(bottom: RGB | string, top: RGB | string, alpha: number): RGB {
  const b = typeof bottom === "string" ? hexToRgb(bottom) : bottom;
  const t = typeof top === "string" ? hexToRgb(top) : top;
  return [0, 1, 2].map((i) => b[i] + (t[i] - b[i]) * alpha) as RGB;
}

/** Highlight strength of matches (search results, find in note) in each theme. */
export const MARK_ALPHA: Record<Theme, number> = { light: 0.3, dark: 0.42 };

/**
 * The accent as used in one theme: a very light colour gets darker on the light theme, a very dark one
 * lighter on the dark theme, until it stands out from the page (links and tags must be readable).
 */
export function themeAccent(hex: string, theme: Theme): RGB {
  let rgb = hexToRgb(hex);
  const [h, s] = rgbToHsl(rgb);
  let l = rgbToHsl(rgb)[2];
  for (let i = 0; i < 60 && contrast(rgb, THEME_BG[theme]) < 2.5; i++) {
    l += theme === "light" ? -0.01 : 0.01;
    rgb = hslToRgb(h, s, l);
  }
  return rgb.map(Math.round) as RGB;
}

/** White or dark text, whichever reads better on `fill`. */
export function textOn(fill: RGB | string): string {
  return contrast("#ffffff", fill) >= contrast(DARK_INK, fill) ? "#ffffff" : DARK_INK;
}

/** The tick in a checked checklist box, drawn in `ink`. */
function checkMark(ink: string): string {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'><path d='M2.5 6.3l2.3 2.3 4.7-5' fill='none' stroke='${ink}' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg).replace(/%20/g, " ").replace(/%3D/g, "=").replace(/%2F/g, "/").replace(/%3A/g, ":")}")`;
}

/** Every accent CSS variable for `hex` in `theme`. */
export function deriveAccent(hex: string, theme: Theme): Record<string, string> {
  const acc = themeAccent(hex, theme);
  const [h, s] = rgbToHsl(acc);
  const rgb = acc.join(", ");
  const hx = (c: RGB) => rgbToHex(c);
  const light = theme === "light";
  const paper = themeAccent(hex, "light");
  const [ph, ps] = rgbToHsl(paper);
  return {
    "--accent": hx(acc),
    "--accent-rgb": rgb,
    "--on-accent": textOn(acc),
    "--accent-soft": `rgba(${rgb}, 0.16)`,
    "--mark": `rgba(${rgb}, ${MARK_ALPHA[theme]})`,
    "--item-sel": hx(light ? hslToRgb(h, Math.min(s, 0.92), 0.8) : hslToRgb(h, Math.min(s, 0.68), 0.25)),
    "--item-sel-text-2": hx(light ? hslToRgb(h, Math.min(s, 0.26), 0.29) : hslToRgb(h, Math.min(s, 0.48), 0.81)),
    "--code-inline-bg": `rgba(${rgb}, ${light ? 0.12 : 0.16})`,
    "--code-inline-text": hx(light ? hslToRgb(h, Math.min(s, 1), 0.24) : hslToRgb(h, Math.min(s, 0.84), 0.7)),
    "--backdrop-tint": (light ? hslToRgb(h, Math.min(s, 0.93), 0.77) : hslToRgb(h, Math.min(s, 0.71), 0.27)).map(Math.round).join(", "),
    "--check-mark": checkMark(textOn(acc)),
    // printing and exported files are always on white paper
    "--accent-paper": hx(paper),
    "--accent-paper-rgb": paper.join(", "),
    "--paper-code-inline-text": hx(hslToRgb(ph, Math.min(ps, 1), 0.24)),
  };
}

// ---------------------------------------------------------------------------
// The chosen colour: remembered in the app's settings (and in localStorage, so it shows from the first frame)

const LOCAL = "ws-accent";
let current = normalizeHex(localStorage.getItem(LOCAL) ?? "") ?? DEFAULT_ACCENT;

export function currentAccent(): string {
  return current;
}

/** The colour to use in a file that leaves the app (HTML export, PDF): the light-theme accent. */
export function paperAccent(): string {
  return rgbToHex(themeAccent(current, "light"));
}

export function applyAccent(theme: Theme = (document.documentElement.dataset.theme as Theme) ?? "light") {
  const root = document.documentElement;
  for (const [k, v] of Object.entries(deriveAccent(current, theme))) root.style.setProperty(k, v);
}

type Store = { get(): Promise<string | null>; set(v: string): Promise<void> };
let store: Store | null = null;

/** Show the remembered colour and follow theme changes; then read the saved setting. */
export async function initAccent(s: Store | null) {
  store = s;
  applyAccent();
  new MutationObserver(() => applyAccent()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const saved = normalizeHex((await s?.get().catch(() => null)) ?? "");
  if (saved && saved !== current) {
    current = saved;
    localStorage.setItem(LOCAL, current);
    applyAccent();
  }
}

/** Use `hex` from now on (shown at once; `persist` false while dragging in the colour picker). */
export function setAccent(hex: string, persist = true): boolean {
  const v = normalizeHex(hex);
  if (!v) return false;
  current = v;
  localStorage.setItem(LOCAL, v);
  applyAccent();
  if (persist) void store?.set(v).catch(() => {});
  return true;
}
