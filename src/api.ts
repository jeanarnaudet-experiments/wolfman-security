// Typed wrappers around the Rust commands. Outside Tauri (plain `npm run dev` in a browser) a demo
// stands in, so the screens can be worked on without the desktop shell.

import { invoke } from "@tauri-apps/api/core";
import { demoFacts, demoNet } from "./demo";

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

export const isTauri = "__TAURI_INTERNALS__" in window;

let demoAdmin: AdminStatus = { state: "off", message: null, helper_problem: null };

export const api = {
  network: (lookupNames: boolean): Promise<NetView> =>
    isTauri ? invoke("network_snapshot", { lookupNames }) : Promise.resolve(demoNet(demoAdmin)),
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
  enableFirewall: (): Promise<void> => (isTauri ? invoke("fix_enable_firewall") : Promise.resolve()),
  openUpdater: (): Promise<void> => (isTauri ? invoke("open_updater") : Promise.resolve()),
  getPref: (key: string): Promise<string | null> =>
    isTauri ? invoke("get_pref", { key }) : Promise.resolve(localStorage.getItem("demo-pref-" + key)),
  setPref: (key: string, value: string): Promise<void> => {
    if (isTauri) return invoke("set_pref", { key, value });
    localStorage.setItem("demo-pref-" + key, value);
    return Promise.resolve();
  },
};
