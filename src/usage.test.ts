import { describe, expect, it } from "vitest";
import type { Alert, UsageView } from "./api";
import { alertLevel, alertTitle, suspiciousPath } from "./alerts";
import { aggregate, barChart, formatBytes, sizeHint, usageRemark } from "./usage";

const MB = 1024 * 1024;

const view: UsageView = {
  since: 0,
  days: [
    { date: "2026-12-07", programs: [{ process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", app_name: null, user: "me", uid: 1000, sent: 10, recv: 100 }] },
    { date: "2026-12-08", programs: [] },
    {
      date: "2026-12-09",
      programs: [
        { process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", app_name: null, user: "me", uid: 1000, sent: 5, recv: 50 },
        { process: "claude", exe: "/usr/bin/claude", app_name: null, user: "me", uid: 1000, sent: 1, recv: 2 },
        { process: "claude-desktop", exe: "/opt/claude/claude-desktop", app_name: null, user: "me", uid: 1000, sent: 3, recv: 4 },
        { process: "dropbox", exe: "/home/me/.dropbox-dist/dropbox", app_name: null, user: "me", uid: 1000, sent: 900 * MB, recv: 10 * MB },
      ],
    },
  ],
};

describe("data usage", () => {
  it("adds up per program, today and over the week", () => {
    const { programs, totals } = aggregate(view);
    const ff = programs.find((p) => p.program.name === "Firefox")!;
    expect(ff.today).toMatchObject({ sent: 5, recv: 50 });
    expect(ff.week).toEqual({ sent: 15, recv: 150 });
    // two processes of the same program are counted together
    const claude = programs.find((p) => p.program.name === "Claude")!;
    expect(claude.today).toMatchObject({ sent: 4, recv: 6 });
    expect(totals.map((t) => t.recv)).toEqual([100, 0, 50 + 2 + 4 + 10 * MB]);
  });

  it("speaks in everyday sizes", () => {
    expect(formatBytes(512)).toBe("512 bytes");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(250 * MB)).toBe("250 MB");
    expect(formatBytes(3.2 * 1024 * MB)).toBe("3.2 GB");
    expect(sizeHint(9 * MB)).toBe("as much as 3 phone photos");
    expect(sizeHint(40 * MB * 50)).toBe("as much as 40 minutes of HD video");
  });

  it("points out heavy uploaders", () => {
    const dropbox = aggregate(view).programs.find((p) => p.program.name === "Dropbox")!;
    expect(usageRemark(dropbox)).toContain("sent out more than it received");
    const ff = aggregate(view).programs.find((p) => p.program.name === "Firefox")!;
    expect(usageRemark(ff)).toBeNull();
  });

  it("draws one bar per day", () => {
    const svg = barChart(aggregate(view).totals);
    expect(svg.match(/class="ch-recv"/g)).toHaveLength(3);
    expect(svg).toContain("Today");
  });
});

describe("alerts", () => {
  const base: Alert = {
    id: 1, time: 0, kind: "program", process: "spotify", exe: "/usr/share/spotify/spotify", app_name: null, user: "me", uid: 1000,
    proto: "tcp", port: 443, remote_ip: "35.186.224.25", remote_host: null, remote_scope: "internet", seen: false,
  };

  it("names what happened", () => {
    expect(alertTitle(base)).toBe("Spotify went online for the first time");
    expect(alertTitle({ ...base, kind: "door", process: "sshd", port: 22 })).toBe("New open door: Remote login (SSH)");
  });

  it("flags programs hiding in temporary or hidden folders", () => {
    expect(suspiciousPath("/tmp/.x/miner")).toBe(true);
    expect(suspiciousPath("/home/me/.hidden/thing")).toBe(true);
    expect(suspiciousPath("/home/me/.local/share/app/bin")).toBe(false);
    expect(suspiciousPath("/opt/zoom/zoom")).toBe(false);
    expect(alertLevel({ ...base, exe: "/dev/shm/x" })).toBe("bad");
    expect(alertLevel(base)).toBe("info");
    expect(alertLevel({ ...base, kind: "door", port: 22 })).toBe("warn");
  });
});
