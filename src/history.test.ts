import { describe, expect, it } from "vitest";
import type { HistoryEntry } from "./api";
import { byHour, dayLabel, historyItem } from "./history";
import { setTrustedIds } from "./knowledge";

const at = (h: number, m = 0) => new Date(2026, 11, 9, h, m).getTime();
const e = (p: Partial<HistoryEntry>): HistoryEntry => ({
  first: at(23), last: at(23, 30), count: 1, process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", app_name: "Firefox", user: "you", uid: 1000,
  dir: "out", proto: "tcp", remote_ip: "142.250.74.14", remote_host: "fra16s52-in-f14.1e100.net", scope: "internet", port: 443, ...p,
});

describe("history", () => {
  it("says what happened in the past tense", () => {
    const it = historyItem(e({ count: 14 }));
    expect(it.sentence).toBe("Firefox talked to Google (fra16s52-in-f14.1e100.net) using secure web (HTTPS) (14 times).");
    expect(it.level).toBe("ok");
    expect(it.whereShort).toBe("Google");
  });
  it("flags someone coming in from the internet and programs in hidden folders", () => {
    expect(historyItem(e({ dir: "in", port: 22, process: "sshd", exe: "/usr/sbin/sshd", remote_ip: "203.0.113.50", remote_host: null })).level).toBe("bad");
    expect(historyItem(e({ process: "syncd", exe: "/home/you/.local/share/.syncd/syncd", app_name: null, port: 4444 })).level).toBe("bad");
  });
  it("trusted programs are fine", () => {
    setTrustedIds(["/home/you/.local/share/.syncd/syncd"]);
    const it = historyItem(e({ process: "syncd", exe: "/home/you/.local/share/.syncd/syncd", app_name: null, port: 80 }));
    expect(it.level).toBe("ok");
    expect(it.program.trusted).toBe(true);
    expect(it.program.what).toContain("marked as trusted");
    setTrustedIds([]);
  });
  it("groups by hour, newest first", () => {
    const groups = byHour([e({ last: at(23, 5) }), e({ last: at(2, 40) }), e({ last: at(23, 50) })].map(historyItem));
    expect(groups.map(([t, g]) => [t, g.length])).toEqual([["Evening, 23:00–24:00", 2], ["Night, 02:00–03:00", 1]]);
  });
  it("names days", () => {
    expect(dayLabel("2026-12-10", "2026-12-10", "2026-12-09")).toBe("Today");
    expect(dayLabel("2026-12-09", "2026-12-10", "2026-12-09")).toBe("Yesterday");
  });
});
