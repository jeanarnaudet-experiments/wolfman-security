import { describe, expect, it } from "vitest";
import type { Facts, Firewall, Sock } from "./api";
import { buildChecks } from "./checks";
import { connections, doors, ownerOf, programInfo, remoteService } from "./knowledge";

function sock(p: Partial<Sock>): Sock {
  return {
    proto: "tcp", state: "established", local_ip: "192.168.1.20", local_port: 50000, remote_ip: "0.0.0.0", remote_port: 0,
    local_scope: "lan", remote_scope: "internet", remote_host: null, uid: 1000, user: "me", pid: 1, process: null, exe: null,
    cmdline: null, app_name: null, ...p,
  };
}

const fwOff: Firewall = { installed: true, enabled: false, default_incoming: "DROP", allowed: null, from_admin: false };
const fwOn: Firewall = { installed: true, enabled: true, default_incoming: "DROP", allowed: null, from_admin: false };

describe("who is on the other end", () => {
  it("knows companies by name and by address", () => {
    expect(ownerOf("fra16s52-in-f14.1e100.net", "1.2.3.4")).toBe("Google");
    expect(ownerOf("ec2-3-1-2-3.compute.amazonaws.com.", "3.1.2.3")).toBe("Amazon Web Services");
    expect(ownerOf(null, "160.79.104.10")).toBe("Anthropic");
    expect(ownerOf(null, "140.82.113.25")).toBe("GitHub");
    expect(ownerOf("notgoogle.com", "203.0.113.9")).toBeNull();
  });

  it("names what kind of conversation it is", () => {
    expect(remoteService("tcp", 443).encrypted).toBe(true);
    expect(remoteService("tcp", 80).encrypted).toBe(false);
    expect(remoteService("udp", 443).name).toContain("QUIC");
    expect(remoteService("tcp", 12345).name).toBe("port 12345");
  });
});

describe("programs", () => {
  it("uses friendly names and reads as a sentence", () => {
    const p = programInfo(sock({ process: "firefox-bin", exe: "/usr/lib/firefox/firefox-bin" }));
    expect(p.name).toBe("Firefox");
    expect(`${p.name} is ${p.what}`).toMatch(/^Firefox is a web browser/);
    expect(programInfo(sock({ process: "python3", cmdline: "python3 -u /opt/tool/run.py" })).name).toBe("Python program (run.py)");
    expect(programInfo(sock({ process: "zzz", app_name: "Zed Thing" })).name).toBe("Zed Thing");
  });

  it("explains programs Linux hides", () => {
    const p = programInfo(sock({ uid: 0, user: "root", pid: null }));
    expect(p.visible).toBe(false);
    expect(p.name).toBe("Hidden system program (root)");
  });
});

describe("connections", () => {
  it("tells outgoing from incoming", () => {
    const socks = [
      sock({ state: "listen", local_ip: "0.0.0.0", local_port: 22, local_scope: "any", remote_scope: "none", process: "sshd" }),
      sock({ local_port: 22, remote_ip: "203.0.113.5", remote_port: 40000, process: "sshd" }),
      sock({ local_port: 50001, remote_ip: "142.250.74.14", remote_port: 443, process: "firefox-bin" }),
      sock({ local_port: 50002, remote_ip: "93.184.215.14", remote_port: 80, process: "firefox-bin" }),
    ];
    const c = connections(socks);
    expect(c).toHaveLength(3);
    expect(c[0].dir).toBe("in");
    expect(c[0].level).toBe("bad");
    expect(c[1].dir).toBe("out");
    expect(c[1].level).toBe("ok");
    expect(c[1].sentence).toBe("Firefox is talking to Google using secure web (HTTPS).");
    expect(c[2].level).toBe("warn");
  });
});

describe("open doors", () => {
  const ssh = sock({ state: "listen", local_ip: "0.0.0.0", local_port: 22, local_scope: "any", remote_scope: "none", uid: 0, user: "root", pid: null });
  const cups = sock({ state: "listen", local_ip: "127.0.0.1", local_port: 631, local_scope: "loopback", remote_scope: "none", uid: 0, user: "root", pid: null });
  const temp = sock({ proto: "udp", state: "listen", local_ip: "0.0.0.0", local_port: 41234, local_scope: "any", remote_scope: "none", process: "firefox-bin" });

  it("rates doors by who can reach them", () => {
    const d = doors([ssh, cups, temp], fwOff);
    const byPort = Object.fromEntries(d.map((x) => [x.port, x]));
    expect(byPort[22].level).toBe("bad");
    expect(byPort[22].firewall).toBe("off");
    expect(byPort[631].level).toBe("ok");
    expect(byPort[631].reach).toBe("local");
    expect(byPort[41234].temporary).toBe(true);
    expect(d[0].port).toBe(22);
  });

  it("trusts a firewall that blocks incoming connections", () => {
    expect(doors([ssh], fwOn)[0].firewall).toBe("blocked");
    const withRule = doors([ssh], { ...fwOn, allowed: ["22/tcp"], from_admin: true })[0];
    expect(withRule.firewall).toBe("allowed");
    expect(withRule.level).toBe("bad");
    expect(doors([ssh], { ...fwOn, allowed: ["1714:1764/udp"], from_admin: true })[0].firewall).toBe("blocked");
  });

  it("joins the IPv4 and IPv6 halves of one door", () => {
    const v6 = { ...ssh, local_ip: "::" };
    expect(doors([ssh, v6], fwOff)).toHaveLength(1);
  });
});

describe("checkup", () => {
  const facts: Facts = {
    os_name: "LMDE 7",
    firewall: fwOff,
    updates: { total: 4, security: 1, names: [] },
    auto_updates: false,
    updater: "mintupdate",
    ssh: { installed: true, password_login: true, root_login: "prohibit-password" },
    autologin_user: null,
    screen_lock: true,
    reboot_required: false,
    disk_encrypted: null,
  };

  it("turns facts into plain advice", () => {
    const ssh = sock({ state: "listen", local_ip: "0.0.0.0", local_port: 22, local_scope: "any", remote_scope: "none", uid: 0, user: "root", pid: null });
    const c = buildChecks(facts, doors([ssh], fwOff), false);
    const by = Object.fromEntries(c.map((x) => [x.id, x]));
    expect(by.firewall.level).toBe("bad");
    expect(by.firewall.actions?.[0]).toMatchObject({ id: "fix", args: ["firewall-on"] });
    expect(by["auto-updates"].actions?.[0]).toMatchObject({ args: ["auto-updates-on"] });
    expect(by.ssh.actions?.map((a) => (a.id === "fix" ? a.args[0] : a.id))).toEqual(["ssh-off", "ssh-no-passwords"]);
    expect(by.updates.level).toBe("bad");
    expect(by.updates.summary).toContain("1 security fix is waiting");
    expect(by["auto-updates"].level).toBe("warn");
    expect(by.ssh.level).toBe("bad");
    expect(by["screen-lock"].level).toBe("ok");
    expect(by.visibility.level).toBe("info");
  });

  it("is calm when things are fine", () => {
    const ok: Facts = { ...facts, firewall: fwOn, updates: { total: 0, security: 0, names: [] }, auto_updates: true, ssh: { installed: false, password_login: null, root_login: null } };
    const c = buildChecks(ok, [], true);
    expect(c.every((x) => x.level === "ok")).toBe(true);
  });
});
