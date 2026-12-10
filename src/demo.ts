// Example data for working on the screens in a plain browser (npm run dev), without the desktop app.

import type { AdminStatus, Alert, Facts, HistoryEntry, NetView, Sock, Usage, UsageView } from "./api";

function sock(p: Partial<Sock>): Sock {
  return {
    proto: "tcp", state: "established", local_ip: "192.168.1.20", local_port: 40000 + Math.floor(Math.random() * 20000),
    remote_ip: "0.0.0.0", remote_port: 0, local_scope: "lan", remote_scope: "internet", remote_host: null,
    uid: 1000, user: "you", pid: 4242, process: null, exe: null, cmdline: null, app_name: null, ...p,
  };
}

const ff = { process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", pid: 2101 };
const sp = { process: "spotify", exe: "/usr/share/spotify/spotify", pid: 3302 };

const userSockets: Sock[] = [
  sock({ ...ff, local_port: 41010, remote_ip: "142.250.74.14", remote_port: 443, remote_host: "fra16s52-in-f14.1e100.net" }),
  sock({ ...ff, local_port: 41012, remote_ip: "151.101.1.69", remote_port: 443 }),
  sock({ ...ff, local_port: 41013, remote_ip: "93.184.215.14", remote_port: 80, remote_host: "example.org" }),
  sock({ ...ff, proto: "udp", local_port: 50555, remote_ip: "142.250.74.14", remote_port: 443, remote_host: "fra16s52-in-f14.1e100.net" }),
  sock({ ...sp, local_port: 42020, remote_ip: "35.186.224.25", remote_port: 4070 }),
  sock({ process: "thunderbird", exe: "/usr/lib/thunderbird/thunderbird", pid: 4100, local_port: 43001, remote_ip: "40.99.10.2", remote_port: 993, remote_host: "outlook.office365.com" }),
  sock({ process: "node", exe: "/usr/bin/node", cmdline: "node /home/you/site/server.js", pid: 5100, state: "listen", local_ip: "0.0.0.0", local_port: 3000, local_scope: "any", remote_scope: "none" }),
  sock({ process: "warpinator", exe: "/usr/bin/python3", pid: 5200, state: "listen", local_ip: "0.0.0.0", local_port: 42000, local_scope: "any", remote_scope: "none" }),
  sock({ process: "warpinator", exe: "/usr/bin/python3", pid: 5200, local_port: 42000, remote_ip: "192.168.1.31", remote_port: 51000, remote_scope: "lan", remote_host: "phone.lan" }),
  sock({ process: "code", exe: "/usr/share/code/code", pid: 6100, state: "listen", local_ip: "127.0.0.1", local_port: 45123, local_scope: "loopback", remote_scope: "none" }),
];

const systemSockets: Sock[] = ([
  sock({ uid: 0, user: "root", state: "listen", local_ip: "0.0.0.0", local_port: 22, local_scope: "any", remote_scope: "none" }),
  sock({ uid: 0, user: "root", state: "listen", local_ip: "127.0.0.1", local_port: 631, local_scope: "loopback", remote_scope: "none" }),
  sock({ uid: 108, user: "avahi", proto: "udp", state: "listen", local_ip: "0.0.0.0", local_port: 5353, local_scope: "any", remote_scope: "none" }),
  sock({ uid: 0, user: "root", local_port: 44100, remote_ip: "185.125.190.36", remote_port: 80, remote_host: "packages.linuxmint.com" }),
  sock({ uid: 0, user: "root", local_port: 44101, remote_ip: "203.0.113.50", remote_port: 22, local_ip: "192.168.1.20" }),
] as Sock[]).map((s) => ({ ...s, pid: null }));

const owners: Record<string, Partial<Sock>> = {
  "22": { process: "sshd", exe: "/usr/sbin/sshd", pid: 800 },
  "631": { process: "cupsd", exe: "/usr/sbin/cupsd", pid: 801 },
  "5353": { process: "avahi-daemon", exe: "/usr/sbin/avahi-daemon", pid: 802 },
  "44100": { process: "http", exe: "/usr/lib/apt/methods/http", pid: 803 },
  "44101": { process: "sshd", exe: "/usr/sbin/sshd", pid: 804 },
};

export function demoNet(admin: AdminStatus): NetView {
  const on = admin.state === "on";
  const sys = systemSockets.map((s) => (on ? { ...s, ...owners[String(s.local_port)] } : s));
  // incoming SSH from the internet: make it an incoming connection on port 22
  const incoming = sys[4];
  incoming.local_port = 22;
  return {
    sockets: [...userSockets, ...sys],
    complete: on,
    taken_at: Date.now(),
    my_uid: 1000,
    my_user: "you",
    admin,
    firewall: { installed: true, enabled: false, default_incoming: "DROP", allowed: on ? [] : null, from_admin: on },
  };
}

export function demoFacts(): Facts {
  return {
    os_name: "LMDE 7 (Gigi)",
    firewall: { installed: true, enabled: false, default_incoming: "DROP", allowed: null, from_admin: false },
    updates: { total: 12, security: 3, names: ["firefox", "openssl", "libc6"] },
    auto_updates: false,
    updater: "mintupdate",
    ssh: { installed: true, password_login: true, root_login: "prohibit-password" },
    autologin_user: null,
    screen_lock: false,
    reboot_required: false,
    disk_encrypted: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Data usage and alerts

const MB = 1024 * 1024;

export function demoUsage(days: number): UsageView {
  const out: UsageView["days"] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400_000);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const wave = 0.6 + 0.4 * Math.sin(i * 1.7);
    const programs: Usage[] = [
      { process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", app_name: null, user: "you", uid: 1000, sent: 40 * MB * wave, recv: 900 * MB * wave },
      { process: "spotify", exe: "/usr/share/spotify/spotify", app_name: null, user: "you", uid: 1000, sent: 3 * MB, recv: 120 * MB * wave },
      { process: "dropbox", exe: "/home/you/.dropbox-dist/dropbox", app_name: null, user: "you", uid: 1000, sent: (i === 1 ? 2400 : 30) * MB, recv: 20 * MB },
      { process: null, exe: null, app_name: null, user: "root", uid: 0, sent: 2 * MB, recv: (i === 3 ? 600 : 15) * MB },
    ].map((p) => ({ ...p, sent: Math.round(p.sent), recv: Math.round(p.recv) }));
    out.push({ date, programs: i === 0 ? programs.map((p) => ({ ...p, sent: p.sent / 3, recv: p.recv / 3 })) : programs });
  }
  return { days: out, since: Date.now() - 20 * 86400_000 };
}

let alertsDemo: Alert[] | null = null;
export function demoAlerts(): Alert[] {
  alertsDemo ??= [
    { id: 3, time: Date.now() - 4 * 60_000, kind: "door", process: "node", exe: "/usr/bin/node", app_name: null, user: "you", uid: 1000, proto: "tcp", port: 3000, remote_ip: null, remote_host: null, remote_scope: null, seen: false },
    { id: 2, time: Date.now() - 50 * 60_000, kind: "program", process: "zoom", exe: "/opt/zoom/zoom", app_name: "Zoom Workplace", user: "you", uid: 1000, proto: "tcp", port: 443, remote_ip: "170.114.52.2", remote_host: "zoom.us", remote_scope: "internet", seen: false },
    { id: 1, time: Date.now() - 26 * 3600_000, kind: "program", process: "xmrig", exe: "/tmp/.x/xmrig", app_name: null, user: "you", uid: 1000, proto: "tcp", port: 3333, remote_ip: "198.51.100.7", remote_host: null, remote_scope: "internet", seen: true },
  ];
  return alertsDemo;
}

/** A made-up day of history (null: today). Yesterday includes some activity in the night. */
export function demoHistory(day: string | null): HistoryEntry[] {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const base = new Date(now);
  if (day && day !== today) base.setDate(base.getDate() - 1);
  base.setHours(0, 0, 0, 0);
  const at = (h: number, m: number) => base.getTime() + (h * 60 + m) * 60_000;
  const e = (p: Partial<HistoryEntry>): HistoryEntry => ({
    first: 0, last: 0, count: 1, process: null, exe: null, app_name: null, user: "you", uid: 1000, dir: "out", proto: "tcp",
    remote_ip: "0.0.0.0", remote_host: null, scope: "internet", port: 443, ...p,
  });
  const ff = { process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin", app_name: "Firefox" };
  const list = [
    e({ ...ff, first: at(8, 2), last: at(8, 48), count: 37, remote_ip: "142.250.74.14", remote_host: "fra16s52-in-f14.1e100.net", country: "US" }),
    e({ ...ff, first: at(9, 10), last: at(9, 12), count: 2, remote_ip: "93.184.215.14", remote_host: "example.org", port: 80, country: "US" }),
    e({ process: "thunderbird", exe: "/usr/lib/thunderbird/thunderbird", app_name: "Thunderbird", first: at(7, 30), last: at(11, 0), count: 12, remote_ip: "52.97.146.162", remote_host: "outlook.office365.com", port: 993, country: "IE" }),
    e({ process: "warpinator", exe: "/usr/bin/warpinator", app_name: "Warpinator", first: at(10, 5), last: at(10, 6), remote_ip: "192.168.1.31", remote_host: "pixel-7.lan", scope: "lan", port: 42000 }),
    e({ process: null, exe: null, user: "root", uid: 0, first: at(6, 0), last: at(6, 1), count: 3, remote_ip: "151.101.2.132", remote_host: "deb.debian.org", port: 80, country: "SE" }),
  ];
  if (day && day !== today)
    list.push(
      e({ process: "syncd", exe: "/home/you/.local/share/.syncd/syncd", first: at(2, 14), last: at(3, 40), count: 54, remote_ip: "198.51.100.7", port: 4444, country: "RU", bad: "Feodo Tracker: servers that control networks of infected computers" }),
      e({ dir: "in", process: "sshd", exe: "/usr/sbin/sshd", user: "root", uid: 0, first: at(3, 2), last: at(3, 3), count: 6, remote_ip: "203.0.113.50", port: 22, country: "CN" }),
    );
  return list.filter((x) => x.first <= Date.now()).sort((a, b) => b.last - a.last);
}
