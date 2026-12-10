// Typed wrappers around the Rust commands. Outside Tauri (plain `npm run dev` in a browser) a demo
// stands in, so the screens can be worked on without the desktop shell.

import { invoke } from "@tauri-apps/api/core";
import { demoAlerts, demoFacts, demoHistory, demoNet, demoUsage } from "./demo";

export type Scope = "loopback" | "lan" | "internet" | "multicast" | "none";

export interface Sock {
  proto: "tcp" | "udp";
  state: "listen" | "established" | "connecting" | "closing";
  local_ip: string;
  local_port: number;
  remote_ip: string;
  remote_port: number;
  /** For a listening socket: who can reach it. "loopback" = this computer only. */
  local_scope: "loopback" | "lan" | "any";
  remote_scope: Scope;
  remote_host: string | null;
  /** Country the address is registered in ("DE"), for internet addresses, once the lists are downloaded. */
  remote_country?: string | null;
  /** The public list of known bad servers this address is on, if any. */
  remote_bad?: string | null;
  uid: number;
  user: string;
  pid: number | null;
  process: string | null;
  exe: string | null;
  cmdline: string | null;
  app_name: string | null;
}

export interface AdminStatus {
  state: "off" | "asking" | "on" | "error";
  message: string | null;
  helper_problem: string | null;
}

export interface Firewall {
  installed: boolean;
  enabled: boolean | null;
  default_incoming: string | null;
  allowed: string[] | null;
  from_admin: boolean;
}

export interface NetView {
  sockets: Sock[];
  complete: boolean;
  taken_at: number;
  my_uid: number;
  my_user: string;
  admin: AdminStatus;
  firewall: Firewall;
}

export interface Facts {
  os_name: string;
  firewall: Firewall;
  updates: { total: number; security: number; names: string[] } | null;
  auto_updates: boolean | null;
  updater: string | null;
  ssh: { installed: boolean; password_login: boolean | null; root_login: string | null };
  autologin_user: string | null;
  screen_lock: boolean | null;
  reboot_required: boolean;
  disk_encrypted: boolean | null;
}

export interface Usage {
  process: string | null;
  exe: string | null;
  app_name: string | null;
  user: string;
  uid: number;
  /** bytes uploaded */
  sent: number;
  /** bytes downloaded */
  recv: number;
}

export interface UsageView {
  /** Oldest first, one entry per day (also days without traffic). */
  days: { date: string; programs: Usage[] }[];
  /** When counting started, ms since 1970. */
  since: number;
}

export interface Alert {
  id: number;
  time: number;
  kind: "program" | "door" | "bad";
  process: string | null;
  exe: string | null;
  app_name: string | null;
  user: string;
  uid: number;
  proto: string | null;
  port: number | null;
  remote_ip: string | null;
  remote_host: string | null;
  remote_scope: string | null;
  seen: boolean;
  /** For "bad": the list the address is on. */
  bad?: string | null;
  country?: string | null;
}

export interface BlockedProgram {
  exe: string;
  name: string;
  since: number;
}

export interface BlockView {
  programs: BlockedProgram[];
  /** Why blocking can't work right now, if it can't. */
  problem: string | null;
}

let demoBlocked: BlockedProgram[] = [];

export interface TrustedProgram {
  /** Program file (or process name when the file isn't known). */
  exe: string;
  name: string;
  since: number;
}

let demoTrusted: TrustedProgram[] = [];

/** One line of the history: a program talking to one place, possibly many times in a row. */
export interface HistoryEntry {
  first: number;
  last: number;
  count: number;
  process: string | null;
  exe: string | null;
  app_name: string | null;
  user: string;
  uid: number;
  /** "out": this program started it; "in": another computer connected to this one. */
  dir: "out" | "in";
  proto: "tcp" | "udp";
  remote_ip: string;
  remote_host: string | null;
  scope: "internet" | "lan";
  /** The other side's port for "out", this computer's door for "in". */
  port: number;
  country?: string | null;
  bad?: string | null;
}

export interface ListsStatus {
  countries_updated: number | null;
  bad_updated: number | null;
  bad_count: number;
  updating: boolean;
  error: string | null;
}

export const isTauri = "__TAURI_INTERNALS__" in window;

let demoAdmin: AdminStatus = { state: "off", message: null, helper_problem: null };

export const api = {
  network: (lookupNames: boolean): Promise<NetView> =>
    isTauri ? invoke("network_snapshot", { lookupNames }) : Promise.resolve(demoNet(demoAdmin)),
  /** Changes when something the Checkup looks at may have changed. */
  factsStamp: (): Promise<string> => (isTauri ? invoke("facts_stamp") : Promise.resolve("demo")),
  facts: (): Promise<Facts> => (isTauri ? invoke("checkup_facts") : Promise.resolve(demoFacts())),
  adminStatus: (): Promise<AdminStatus> => (isTauri ? invoke("admin_status") : Promise.resolve(demoAdmin)),
  adminStart: (): Promise<AdminStatus> => {
    if (isTauri) return invoke("admin_start");
    demoAdmin = { state: "on", message: null, helper_problem: null };
    return Promise.resolve(demoAdmin);
  },
  adminStop: (): Promise<AdminStatus> => {
    if (isTauri) return invoke("admin_stop");
    demoAdmin = { state: "off", message: null, helper_problem: null };
    return Promise.resolve(demoAdmin);
  },
  /** Runs one change of the fix helper (asks for the admin password); resolves to its message. */
  applyFix: (args: string[]): Promise<string> => {
    if (isTauri) return invoke("apply_fix", { args });
    if (args[0] === "block") demoBlocked.push({ exe: args[1], name: args[2], since: Date.now() });
    if (args[0] === "unblock") demoBlocked = demoBlocked.filter((b) => b.exe !== args[1]);
    return Promise.resolve("Done (demo).");
  },
  screenLockOn: (): Promise<void> => (isTauri ? invoke("screen_lock_on") : Promise.resolve()),
  listsStatus: (): Promise<ListsStatus> =>
    isTauri ? invoke("lists_status") : Promise.resolve({ countries_updated: Date.now() - 3 * 86_400_000, bad_updated: Date.now() - 3_600_000, bad_count: 3485, updating: false, error: null }),
  listsUpdate: (): Promise<ListsStatus> => (isTauri ? invoke("lists_update") : api.listsStatus()),
  /** Tells the panel icon how things look: 0 fine, 1 worth a look, 2 needs attention. */
  setTrayStatus: (level: number, reason: string): Promise<void> => (isTauri ? invoke("set_tray_status", { level, reason }) : Promise.resolve()),
  trusted: (): Promise<TrustedProgram[]> => (isTauri ? invoke("trusted") : Promise.resolve(demoTrusted)),
  setTrusted: (exe: string, name: string, on: boolean): Promise<void> => {
    if (isTauri) return invoke("set_trusted", { exe, name, on });
    demoTrusted = demoTrusted.filter((t) => t.exe !== exe);
    if (on) demoTrusted.push({ exe, name, since: Date.now() });
    return Promise.resolve();
  },
  /** Everything recorded on one day ("2026-12-10"), newest first. */
  history: (day: string): Promise<HistoryEntry[]> => (isTauri ? invoke("history", { day }) : Promise.resolve(demoHistory(day))),
  historyDays: (): Promise<string[]> => (isTauri ? invoke("history_days") : Promise.resolve([dayKey(new Date()), dayKey(new Date(Date.now() - 86_400_000))])),
  clearHistory: (): Promise<void> => (isTauri ? invoke("history_clear") : Promise.resolve()),
  blocked: (): Promise<BlockView> => (isTauri ? invoke("blocked") : Promise.resolve({ programs: demoBlocked, problem: null })),
  blockRefusal: (exe: string): Promise<string | null> => (isTauri ? invoke("block_refusal", { exe }) : Promise.resolve(null)),
  openUpdater: (): Promise<void> => (isTauri ? invoke("open_updater") : Promise.resolve()),
  usage: (days: number): Promise<UsageView> => (isTauri ? invoke("usage", { days }) : Promise.resolve(demoUsage(days))),
  alerts: (): Promise<Alert[]> => (isTauri ? invoke("alerts") : Promise.resolve(demoAlerts())),
  markSeen: (ids: number[] | null): Promise<void> => {
    if (isTauri) return invoke("alerts_mark_seen", { ids });
    for (const a of demoAlerts()) if (!ids || ids.includes(a.id)) a.seen = true;
    return Promise.resolve();
  },
  clearAlerts: (): Promise<void> => {
    if (isTauri) return invoke("alerts_clear");
    demoAlerts().length = 0;
    return Promise.resolve();
  },
  autostartEnabled: (): Promise<boolean> => (isTauri ? invoke("autostart_enabled") : Promise.resolve(false)),
  setAutostart: (on: boolean): Promise<void> => (isTauri ? invoke("set_autostart", { on }) : Promise.resolve()),
  quit: (): Promise<void> => (isTauri ? invoke("quit_app") : Promise.resolve()),
  getPref: (key: string): Promise<string | null> =>
    isTauri ? invoke("get_pref", { key }) : Promise.resolve(localStorage.getItem("demo-pref-" + key)),
  setPref: (key: string, value: string): Promise<void> => {
    if (isTauri) return invoke("set_pref", { key, value });
    localStorage.setItem("demo-pref-" + key, value);
    return Promise.resolve();
  },
};

/** "2026-12-10" for a local date. */
export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
