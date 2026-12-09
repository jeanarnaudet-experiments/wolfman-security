import { describe, expect, it } from "vitest";
import type { Firewall, Sock } from "./api";
import { doorActions } from "./fixes";
import { doors } from "./knowledge";

const sock = (o: Partial<Sock>): Sock =>
  ({
    proto: "tcp", state: "listen", local_ip: "0.0.0.0", local_port: 445, remote_ip: "0.0.0.0", remote_port: 0, local_scope: "any",
    remote_scope: "none", remote_host: null, uid: 0, user: "root", pid: 10, process: "smbd", exe: "/usr/sbin/smbd", cmdline: null, app_name: null, ...o,
  }) as Sock;
const fwOn: Firewall = { installed: true, enabled: true, default_incoming: "ALLOW", allowed: null } as unknown as Firewall;
const fwOff: Firewall = { installed: true, enabled: false, default_incoming: null, allowed: null } as unknown as Firewall;

const args = (a: ReturnType<typeof doorActions>) => a.map((x) => (x.id === "fix" ? x.args.join(" ") : x.id));

describe("door fixes", () => {
  it("offers to turn off a known service and to close the door", () => {
    const [d] = doors([sock({})], fwOn);
    expect(args(doorActions(d, fwOn))).toEqual(["service-off smbd", "close-door 445 tcp"]);
  });
  it("offers the firewall when it's off", () => {
    const [d] = doors([sock({ process: "weird", exe: "/opt/weird" , local_port: 9800})], fwOff);
    expect(args(doorActions(d, fwOff))).toEqual(["firewall-on"]);
  });
  it("turns off remote login for SSH", () => {
    const [d] = doors([sock({ process: "sshd", local_port: 22 })], fwOn);
    expect(args(doorActions(d, fwOn))[0]).toBe("ssh-off");
  });
  it("offers nothing for doors only this computer can use", () => {
    const [d] = doors([sock({ local_ip: "127.0.0.1", local_scope: "loopback" })], fwOn);
    expect(doorActions(d, fwOn)).toEqual([]);
  });
});
