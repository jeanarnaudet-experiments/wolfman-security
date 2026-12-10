// History: what connected where on a given day, in plain words.

import type { HistoryEntry } from "./api";
import { suspiciousPath } from "./alerts";
import { listName } from "./countries";
import { ownerOf, programInfo, remoteService, servicePort, type Level, type ProgramInfo } from "./knowledge";

export interface HistoryItem {
  key: string;
  entry: HistoryEntry;
  program: ProgramInfo;
  /** Who was on the other end, in words ("Google", "a device on your home network (pixel-7.lan)"). */
  where: string;
  /** Short form for lists ("Google", "home network", "203.0.113.50"). */
  whereShort: string;
  service: string;
  encrypted: boolean | null;
  level: Level;
  /** One plain sentence in the past tense. */
  sentence: string;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** "23:02" or "23:02–23:48". */
export function timeRange(e: HistoryEntry): string {
  const a = time(e.first);
  const b = time(e.last);
  return a === b ? a : `${a}–${b}`;
}

export function historyItem(e: HistoryEntry): HistoryItem {
  const program = programInfo({ process: e.process, exe: e.exe, cmdline: null, app_name: e.app_name, user: e.user, uid: e.uid });
  const owner = e.scope === "internet" ? ownerOf(e.remote_host, e.remote_ip) : null;
  const where =
    e.scope === "lan"
      ? `a device on your home network (${e.remote_host ?? e.remote_ip})`
      : owner
        ? `${owner}${e.remote_host ? ` (${e.remote_host})` : ""}`
        : e.remote_host ?? `an internet address (${e.remote_ip})`;
  const whereShort = e.scope === "lan" ? "home network" : owner ?? e.remote_host ?? e.remote_ip;
  let service: string;
  let encrypted: boolean | null = null;
  let level: Level = "ok";
  let sentence: string;
  const times = e.count > 1 ? ` (${e.count} times)` : "";
  if (e.dir === "in") {
    service = servicePort(e.proto, e.port)?.name ?? `port ${e.port}`;
    level = e.scope === "internet" ? "bad" : "warn";
    const who = e.scope === "internet" ? `Someone on the internet (${e.remote_ip})` : `A device on your network (${e.remote_host ?? e.remote_ip})`;
    sentence = `${who} connected to this computer through its "${service}" door (port ${e.port})${times}.`;
    if (e.bad) sentence += ` This address is on a public list of known bad servers (${listName(e.bad)}).`;
  } else {
    const rs = remoteService(e.proto, e.port);
    service = rs.name;
    encrypted = rs.encrypted;
    sentence = `${program.name} talked to ${where} using ${service}${times}.`;
    if (e.bad) {
      level = "bad";
      sentence += ` This address is on a public list of known bad servers (${listName(e.bad)}).`;
    } else if (program.trusted) level = "ok";
    else if (suspiciousPath(e.exe)) level = "bad";
    else if (e.scope === "internet" && encrypted === false && e.port !== 53) level = "warn";
  }
  return { key: `${e.first}|${e.process}|${e.exe}|${e.uid}|${e.dir}|${e.proto}|${e.remote_ip}|${e.port}`, entry: e, program, where, whereShort, service, encrypted, level, sentence };
}

/** Night, morning, afternoon or evening header for an hour of the day. */
export function partOfDay(hour: number): string {
  if (hour < 6) return "Night";
  if (hour < 12) return "Morning";
  if (hour < 18) return "Afternoon";
  return "Evening";
}

/** Groups items (newest first) by the hour they last happened in: "23:00", "22:00"… */
export function byHour(items: HistoryItem[]): [string, HistoryItem[]][] {
  const groups = new Map<number, HistoryItem[]>();
  for (const it of items) {
    const h = new Date(it.entry.last).getHours();
    const g = groups.get(h) ?? [];
    g.push(it);
    groups.set(h, g);
  }
  return [...groups.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([h, g]) => [`${partOfDay(h)}, ${String(h).padStart(2, "0")}:00–${String(h + 1).padStart(2, "0")}:00`, g]);
}

/** "Today", "Yesterday" or a date in words. */
export function dayLabel(day: string, today: string, yesterday: string): string {
  if (day === today) return "Today";
  if (day === yesterday) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}
