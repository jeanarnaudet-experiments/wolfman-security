// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ACCENT, MARK_ALPHA, PRESETS, THEME_BG, THEME_TEXT, blend, contrast, deriveAccent, hexToRgb, normalizeHex,
  hsvToRgb, rgbToHex, rgbToHsv, themeAccent, type Theme,
} from "./accent";

const THEMES: Theme[] = ["light", "dark"];
const rgbOf = (s: string) => s.split(",").map(Number) as [number, number, number];

describe("accent colours", () => {
  it("reads colours people type", () => {
    expect(normalizeHex("D4940A")).toBe("#d4940a");
    expect(normalizeHex("#abc")).toBe("#aabbcc");
    expect(normalizeHex("#12345")).toBeNull();
    expect(normalizeHex("orange")).toBeNull();
    expect(rgbToHex(hexToRgb("#2f6fd6"))).toBe("#2f6fd6");
  });

  it("the colour picker's HSV goes there and back", () => {
    for (const p of PRESETS) expect(rgbToHex(hsvToRgb(...rgbToHsv(hexToRgb(p.hex))))).toBe(p.hex);
    expect(rgbToHex(hsvToRgb(0, 0, 1))).toBe("#ffffff");
    expect(rgbToHex(hsvToRgb(120, 1, 0.5))).toBe("#008000");
  });

  it("the default keeps today's look", () => {
    const light = deriveAccent(DEFAULT_ACCENT, "light");
    expect(light["--accent"]).toBe(DEFAULT_ACCENT);
    expect(light["--accent-soft"]).toBe("rgba(212, 148, 10, 0.16)");
    // close to the selected-row colours the app had (#fbe2a0, #6a5114)
    const near = (a: string, b: string) => hexToRgb(a).every((v, i) => Math.abs(v - hexToRgb(b)[i]) <= 14);
    expect(near(light["--item-sel"], "#fbe2a0")).toBe(true);
    expect(near(deriveAccent(DEFAULT_ACCENT, "dark")["--item-sel"], "#6a5114")).toBe(true);
  });

  for (const p of PRESETS) {
    for (const theme of THEMES) {
      it(`${p.label} is readable in the ${theme} theme`, () => {
        const v = deriveAccent(p.hex, theme);
        const acc = v["--accent"];
        // links, tags and icons stand out from the page
        expect(contrast(acc, THEME_BG[theme])).toBeGreaterThanOrEqual(2.5);
        // text on an accent fill (menu highlight, current find match, buttons)
        expect(contrast(v["--on-accent"], acc)).toBeGreaterThanOrEqual(4.5);
        // text on a match highlight
        const mark = blend(THEME_BG[theme], acc, MARK_ALPHA[theme]);
        expect(contrast(THEME_TEXT[theme], mark)).toBeGreaterThanOrEqual(4.5);
        // the selected note row and its second line
        const sel = v["--item-sel"];
        const selText = theme === "light" ? "#1d1d1f" : "#ffffff";
        expect(contrast(selText, sel)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--item-sel-text-2"], sel)).toBeGreaterThanOrEqual(4.5);
        // inline code text on its tint
        const codeBg = blend(theme === "light" ? "#ffffff" : "#1c1c1e", acc, theme === "light" ? 0.12 : 0.16);
        expect(contrast(v["--code-inline-text"], codeBg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("a very light or very dark custom colour is adjusted to stand out", () => {
    const yellow = rgbToHex(themeAccent("#ffff66", "light"));
    expect(contrast(yellow, "#ffffff")).toBeGreaterThanOrEqual(2.5);
    expect(contrast(rgbToHex(themeAccent("#101030", "dark")), "#1c1c1e")).toBeGreaterThanOrEqual(2.5);
    // and the colour in exported files is the light one
    expect(deriveAccent("#ffff66", "dark")["--accent-paper"]).toBe(yellow);
    expect(rgbOf(deriveAccent("#2f6fd6", "light")["--accent-rgb"])).toEqual([47, 111, 214]);
  });
});

describe("remembering the accent", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("is applied, saved, and read back from the settings", async () => {
    const saved: string[] = [];
    const m = await import("./accent");
    await m.initAccent({ get: async () => null, set: async (v) => void saved.push(v) });
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe(DEFAULT_ACCENT);
    expect(m.setAccent("#2F6FD6")).toBe(true);
    expect(m.setAccent("nope")).toBe(false);
    expect(saved).toEqual(["#2f6fd6"]);
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#2f6fd6");
    expect(localStorage.getItem("ws-accent")).toBe("#2f6fd6");
    // the dark theme gets its own variables
    document.documentElement.dataset.theme = "dark";
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.style.getPropertyValue("--item-sel")).toBe(deriveAccent("#2f6fd6", "dark")["--item-sel"]);
    delete document.documentElement.dataset.theme;

    // next start: the saved setting wins over a stale local copy
    vi.resetModules();
    localStorage.setItem("ws-accent", "#d4940a");
    const m2 = await import("./accent");
    await m2.initAccent({ get: async () => "#cf3f86", set: async () => {} });
    expect(m2.currentAccent()).toBe("#cf3f86");
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("#cf3f86");
  });
});
