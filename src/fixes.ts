// One-click fixes: what each button does, in plain words, before anything changes.
//
// Changes to the system run the app's fix helper with the admin password (see src-tauri/src/bin/fix.rs).
// Every fix is explained in a confirmation first, and nothing happens without a yes.

import type { Firewall } from "./api";
import type { Door } from "./knowledge";

export type Action =
  | { id: "open-updater" | "show-everything" | "screen-lock"; label: string }
  | {
      id: "trust";
      label: string;
      /** The program's file (or process name), as the trusted list knows it. */
      exe: string;
      name: string;
      on: boolean;
      secondary?: boolean;
    }
  | {
      id: "fix";
      label: string;
      /** The change for the fix helper, e.g. ["close-door", "445", "tcp"]. */
      args: string[];
      /** Question in the confirmation. */
      title: string;
      /** What will happen, in plain words. */
      confirm: string;
      /** The confirmation's button. */
      button: string;
      /** A second, less common choice (drawn as a plain button). */
      secondary?: boolean;
    };

export const FIREWALL_ON: Action = {
  id: "fix",
  label: "Turn On Firewall",
  args: ["firewall-on"],
  title: "Turn on the firewall?",
  confirm:
    "This switches on the firewall (ufw) and keeps it on after restarts. Other computers will no longer be able to connect to this one, for example to log in remotely or use a shared printer, unless you allow it later. Your own internet use doesn't change.",
  button: "Turn On",
};

export const AUTO_UPDATES_ON: Action = {
  id: "fix",
  label: "Turn On Automatic Updates",
  args: ["auto-updates-on"],
  title: "Install updates automatically?",
  confirm:
    "The computer will download and install updates by itself in the background, so security fixes arrive even when you forget. You'll still be asked before a restart. You can switch this off again in the Update Manager's preferences.",
  button: "Turn On",
};

export const SSH_OFF: Action = {
  id: "fix",
  label: "Turn Off Remote Login",
  args: ["ssh-off"],
  title: "Turn off remote login?",
  confirm:
    "This stops the remote login server (SSH) and keeps it off after restarts. Nobody, including you, will be able to log in to this computer from another one. Logging in to other computers from this one still works.",
  button: "Turn Off",
};

export const SSH_NO_PASSWORDS: Action = {
  id: "fix",
  label: "Allow Only Key Logins",
  args: ["ssh-no-passwords"],
  title: "Switch off password logins?",
  confirm:
    "Remote login will only accept keys (a secret file on the other computer), not passwords, so attackers can no longer guess their way in. Only do this if you already log in with a key: otherwise you won't be able to log in remotely any more.",
  button: "Switch Off Passwords",
  secondary: true,
};

/** Background services that can be switched off from the app, by the name Linux shows for their process. */
export const SERVICE_UNITS: Record<string, string> = {
  smbd: "smbd",
  nmbd: "nmbd",
  rpcbind: "rpcbind",
  exim4: "exim4",
  "cups-browsed": "cups-browsed",
  xrdp: "xrdp",
  apache2: "apache2",
  nginx: "nginx",
  lighttpd: "lighttpd",
  vsftpd: "vsftpd",
  "avahi-daemon": "avahi-daemon",
  x11vnc: "x11vnc",
  minidlnad: "minidlna",
};

/** The fixes offered for a door that other computers can reach. */
export function doorActions(d: Door, fw: Firewall): Action[] {
  if (d.reach !== "network" || d.temporary || d.firewall === "blocked") return [];
  const out: Action[] = [];
  const name = d.service?.name ?? d.programs[0]?.name ?? `door ${d.port}`;
  if (d.processes.includes("sshd") || (d.proto === "tcp" && d.port === 22 && !d.processes.length)) out.push(SSH_OFF);
  else {
    const unit = d.processes.map((p) => SERVICE_UNITS[p]).find(Boolean);
    if (unit)
      out.push({
        id: "fix",
        label: `Turn Off ${name}`,
        args: ["service-off", unit],
        title: `Turn off ${name}?`,
        confirm: `This stops the background service "${unit}" and keeps it off after restarts, which closes this door. Anything that uses it stops working too, so only do this if you don't use it.`,
        button: "Turn Off",
      });
  }
  if (fw.installed && fw.enabled === true) {
    out.push({
      id: "fix",
      label: "Close This Door",
      args: ["close-door", String(d.port), d.proto],
      title: `Close door ${d.port} to other computers?`,
      confirm: `The firewall will stop other computers from connecting to ${name} (door ${d.port}). It keeps running for programs on this computer. You can undo it in "Firewall Configuration" from the menu.`,
      button: "Close Door",
      secondary: out.length > 0,
    });
  } else if (fw.installed && fw.enabled === false) {
    out.push({ ...FIREWALL_ON, secondary: out.length > 0 } as Action);
  }
  return out;
}

export function blockAction(exe: string, name: string): Action {
  return {
    id: "fix",
    label: "Block Internet",
    args: ["block", exe, name],
    title: `Block ${name} from the network?`,
    confirm: `${name} will no longer be able to reach the internet or other computers on your network, also after restarts. Its open connections end now. It can still talk to other programs on this computer. You can allow it again any time, here or in Settings.`,
    button: "Block",
    secondary: true,
  };
}

export function unblockAction(exe: string, name: string): Action {
  return {
    id: "fix",
    label: "Allow Internet Again",
    args: ["unblock", exe],
    title: `Let ${name} use the network again?`,
    confirm: `${name} can reach the internet again once you close it and open it again.`,
    button: "Allow",
  };
}

/** "Mark as Trusted" / "Remove from Trusted" for a program we can name. */
export function trustAction(p: { trustId: string | null; trusted: boolean; name: string; visible: boolean }): Action[] {
  if (!p.visible || !p.trustId) return [];
  return [{ id: "trust", label: p.trusted ? "Remove from Trusted" : "Mark as Trusted", exe: p.trustId, name: p.name, on: !p.trusted, secondary: true }];
}
