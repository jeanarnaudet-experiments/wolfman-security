// Data usage: totals per program per day, turned into plain numbers, comparisons and a bar chart.

import type { UsageView } from "./api";
import { esc } from "./dialogs";
import { programInfo, type ProgramInfo } from "./knowledge";

export interface DayTotal {
  date: string;
  sent: number;
  recv: number;
}

export interface ProgUsage {
  key: string;
  program: ProgramInfo;
  exe: string | null;
  user: string;
  /** One entry per day of the view, oldest first. */
  daily: DayTotal[];
  today: DayTotal;
  week: { sent: number; recv: number };
  month: { sent: number; recv: number };
}

export type Range = "today" | "week" | "month";

const sum = (xs: DayTotal[]) => xs.reduce((a, d) => ({ sent: a.sent + d.sent, recv: a.recv + d.recv }), { sent: 0, recv: 0 });

/**
 * The program for a usage entry. Traffic counted without a program name isn't "hidden" any more once
 * the user can see everything: it's connections Wolfman Security couldn't put a name to, so say that.
 */
function usageProgram(u: UsageView["days"][number]["programs"][number]): ProgramInfo {
  const p = programInfo({ ...u, cmdline: null });
  if (p.visible || u.process || p.key === "n:Software downloader (APT)") return p;
  const sys = u.uid < 1000;
  return {
    ...p,
    name: sys ? `Unnamed system connections (${u.user})` : `Unnamed connections (${u.user})`,
    what: "traffic Wolfman Security counted but couldn't tie to a program.",
  };
}

/** Groups the saved totals by program (as people know it) and adds up today, 7 and 30 days. */
export function aggregate(view: UsageView): { programs: ProgUsage[]; totals: DayTotal[] } {
  const dates = view.days.map((d) => d.date);
  const byKey = new Map<string, ProgUsage>();
  view.days.forEach((day, i) => {
    for (const u of day.programs) {
      const program = usageProgram(u);
      let p = byKey.get(program.key);
      if (!p) {
        p = {
          key: program.key, program, exe: u.exe, user: u.user,
          daily: dates.map((date) => ({ date, sent: 0, recv: 0 })),
          today: { date: "", sent: 0, recv: 0 }, week: { sent: 0, recv: 0 }, month: { sent: 0, recv: 0 },
        };
        byKey.set(program.key, p);
      }
      p.daily[i].sent += u.sent;
      p.daily[i].recv += u.recv;
    }
  });
  const programs = [...byKey.values()];
  for (const p of programs) {
    p.today = p.daily[p.daily.length - 1];
    p.week = sum(p.daily.slice(-7));
    p.month = sum(p.daily.slice(-30));
  }
  const totals = dates.map((date, i) => ({
    date,
    sent: programs.reduce((a, p) => a + p.daily[i].sent, 0),
    recv: programs.reduce((a, p) => a + p.daily[i].recv, 0),
  }));
  return { programs, totals };
}

export function rangeOf(p: ProgUsage, r: Range): { sent: number; recv: number } {
  return r === "today" ? p.today : r === "week" ? p.week : p.month;
}

export function formatBytes(n: number): string {
  if (n < 1000) return `${Math.round(n)} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** An everyday comparison for an amount of data. */
export function sizeHint(bytes: number): string {
  // a size comparison, not what the data was: "as much as 111 songs" (a song is about 4 MB)
  const MB = 1024 * 1024;
  if (bytes < 2 * MB) return "as much as a few web pages";
  if (bytes < 60 * MB) return `as much as ${Math.max(1, Math.round(bytes / (3 * MB)))} phone photos`;
  if (bytes < 600 * MB) return `as much as ${Math.round(bytes / (4 * MB))} songs`;
  const minutes = Math.round(bytes / (50 * MB));
  return minutes < 120 ? `as much as ${minutes} minutes of HD video` : `as much as ${Math.round(minutes / 6) / 10} hours of HD video`;
}

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dayLabel(date: string, isToday: boolean): string {
  if (isToday) return "Today";
  const [y, m, d] = date.split("-").map(Number);
  return WEEKDAY[new Date(y, m - 1, d).getDay()];
}

/** A small bar chart: received (solid) with sent stacked on top (lighter). */
export function barChart(days: DayTotal[], height = 150, w = 560): string {
  const top = 18;
  const bottom = 22;
  const h = height;
  const max = Math.max(1, ...days.map((d) => d.sent + d.recv));
  const slot = w / days.length;
  const bw = Math.min(44, slot * 0.62);
  const plot = h - top - bottom;
  const bars = days
    .map((d, i) => {
      const x = i * slot + (slot - bw) / 2;
      const rh = (d.recv / max) * plot;
      const sh = (d.sent / max) * plot;
      const total = d.sent + d.recv;
      const label = total > 0 ? `<text class="ch-val" x="${x + bw / 2}" y="${top + plot - rh - sh - 5}">${esc(formatBytes(total))}</text>` : "";
      const tip = `<title>${esc(`${d.date}: received ${formatBytes(d.recv)}, sent ${formatBytes(d.sent)}`)}</title>`;
      return `<g>${tip}
        <rect class="ch-recv" x="${x}" y="${top + plot - rh}" width="${bw}" height="${Math.max(rh, total ? 1 : 0)}" rx="3"/>
        <rect class="ch-sent" x="${x}" y="${top + plot - rh - sh}" width="${bw}" height="${sh}" rx="3"/>
        ${days.length <= 10 ? label : ""}
        <text class="ch-day" x="${x + bw / 2}" y="${h - 6}">${esc(dayLabel(d.date, i === days.length - 1))}</text></g>`;
    })
    .join("");
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Data per day">
    <line class="ch-base" x1="0" x2="${w}" y1="${top + plot + 0.5}" y2="${top + plot + 0.5}"/>${bars}</svg>
    <div class="ch-legend"><span><i class="lg-recv"></i>Received (downloaded)</span><span><i class="lg-sent"></i>Sent (uploaded)</span></div>`;
}

/** A plain remark about a program's traffic, when there is something worth saying. */
export function usageRemark(p: ProgUsage): string | null {
  const MB = 1024 * 1024;
  const w = p.week;
  if (w.sent > 500 * MB && w.sent > w.recv) {
    return `${p.program.name} sent out more than it received this week. That's normal for backup and cloud sync programs, video calls, and file sharing. If ${p.program.name} isn't one of those and you don't know why it uploads so much, it's worth looking into.`;
  }
  if (p.program.key === "n:Software downloader (APT)") return null;
  if (!p.program.visible) {
    return `Why no name? Either this traffic was counted while system programs were hidden (before you clicked "Show Everything", or after it switched off again), or the connections were so short that the program had already let go of them when Wolfman Security looked. Usually it's name lookups, the clock, or a quick check for updates. Since the latest version, names are read together with the counts, so this should stay small.`;
  }
  return null;
}
