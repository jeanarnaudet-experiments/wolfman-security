// Alerts: a program on the network for the first time, or a new door other computers can reach,
// with what happened, whether it's a problem, and what to do, in plain words.

import { countryName, listMeaning, listName } from "./countries";
import type { Alert } from "./api";
import { esc } from "./dialogs";
import { ownerOf, programInfo, remoteService, servicePort, type Level } from "./knowledge";

export function alertProgram(a: Alert) {
  return programInfo({ process: a.process, exe: a.exe, cmdline: null, app_name: a.app_name, user: a.user, uid: a.uid });
}

/** A program file in a temporary or hidden folder is a classic sign of something unwanted. */
export function suspiciousPath(exe: string | null): boolean {
  if (!exe) return false;
  return /^\/(tmp|var\/tmp|dev\/shm)\//.test(exe) || /\/\.[^/]+\//.test(exe.replace(/^\/home\/[^/]+\/\.(local|cache|config|mozilla|var|steam|npm|nvm|cargo|rustup|dropbox-dist)\//, "/home/x/"));
}

export function alertLevel(a: Alert): Level {
  if (a.kind === "bad") return "bad";
  if (alertProgram(a).trusted) return "ok";
  if (suspiciousPath(a.exe)) return "bad";
  if (a.kind === "door") {
    const risk = servicePort(a.proto ?? "tcp", a.port ?? 0)?.risk ?? "medium";
    return risk === "low" ? "info" : "warn";
  }
  return "info";
}

export function alertTitle(a: Alert): string {
  const p = alertProgram(a);
  if (a.kind === "bad") return `${p.name} connected to a known bad server`;
  if (a.kind === "door") {
    const svc = servicePort(a.proto ?? "tcp", a.port ?? 0);
    return `New open door: ${svc?.name ?? `port ${a.port}`}`;
  }
  return `${p.name} went online for the first time`;
}

export function alertLine(a: Alert): string {
  const p = alertProgram(a);
  if (a.kind === "door") return `${p.name} · port ${a.port} · open to other computers`;
  if (a.kind === "bad") return `${a.remote_host ?? a.remote_ip} · ${listName(a.bad ?? "")}`;
  const owner = ownerOf(a.remote_host, a.remote_ip ?? "");
  const where = a.remote_scope === "lan" ? "home network" : owner ?? a.remote_host ?? a.remote_ip ?? "the internet";
  return `Talked to ${where}`;
}

export function alertDetail(a: Alert): string {
  const p = alertProgram(a);
  const sus = suspiciousPath(a.exe);
  const facts = [
    a.exe ? `<div class="kv"><span>Program file</span><code>${esc(a.exe)}</code></div>` : "",
    `<div class="kv"><span>Runs as</span><b>${esc(a.user)}</b></div>`,
    `<div class="kv"><span>When</span><b>${esc(new Date(a.time).toLocaleString())}</b></div>`,
  ].join("");
  let happened: string;
  let problem: string;
  let todo: string;
  if (a.kind === "bad") {
    const svc = remoteService(a.proto ?? "tcp", a.port ?? 0);
    const where = `${a.remote_host ? `${a.remote_host} (${a.remote_ip})` : a.remote_ip}${a.country ? `, registered in ${countryName(a.country)}` : ""}`;
    happened = `${p.name} connected to ${where} using ${svc.name}. That address is on a public list of known bad servers: ${listName(a.bad ?? "")}, which lists ${listMeaning(a.bad ?? "").toLowerCase()}.`;
    problem =
      "It can be. Lists like this are kept by security researchers and are usually right, but an address can be shared by many websites, or be listed after it was already cleaned up. A web browser touching one once, for example through an advertisement, is less worrying than a program that keeps going back to it.";
    todo = `Check the History screen to see whether ${p.name} keeps connecting to it. If it does and ${p.name} isn't a browser, or you don't know ${p.name}: block it on the Connections screen, run your updates, and ask someone you trust to look at the computer. Don't type passwords until then.`;
  } else if (a.kind === "door") {
    const svc = servicePort(a.proto ?? "tcp", a.port ?? 0);
    happened = `${p.name} opened door number ${a.port} (${(a.proto ?? "").toUpperCase()}) and is now waiting for connections from other computers.${svc ? ` This door is normally used for ${svc.name.toLowerCase()}.` : ""}`;
    problem = svc?.risk === "low"
      ? "Probably not. This kind of door is common and low-risk."
      : "Maybe. Every door other computers can reach is a way in that an attacker could try. It's fine if you started something on purpose, for example file sharing or a program you're developing.";
    todo = `${svc?.advice ?? "If you didn't expect it, close the program or switch off its sharing or server option."} With the firewall on, other computers can't use the door unless you allow it. The Open Doors screen shows whether they can.`;
  } else {
    const owner = ownerOf(a.remote_host, a.remote_ip ?? "");
    const svc = remoteService(a.proto ?? "tcp", a.port ?? 0);
    const where = a.remote_scope === "lan" ? `a device on your home network (${a.remote_host ?? a.remote_ip})` : owner ? `${owner}${a.remote_host ? ` (${a.remote_host})` : ""}` : a.remote_host ?? `the internet address ${a.remote_ip}`;
    happened = `${p.name} connected to the network for the first time since Wolfman Security started watching. It talked to ${where} using ${svc.name}.`;
    problem = sus
      ? "Possibly. The program file is in a temporary or hidden folder, which is where unwanted software likes to hide. Programs you install normally live in /usr, /opt or a visible folder."
      : "Usually not. Most of the time this is a program you just installed, updated or opened for the first time.";
    todo = sus
      ? "If you don't know this program, disconnect from the internet, and ask someone you trust to look at the computer. Don't type passwords until it's checked."
      : `If you recognize ${p.name}, there's nothing to do. If you don't, search for its name and program file online to learn what it is, and uninstall it if you don't want it.`;
  }
  return `<p class="lead">${esc(happened)}</p>
    <div class="kv-box">${facts}</div>
    <h3>Is this a problem?</h3><p>${esc(problem)}</p>
    <h3>What should I do?</h3><p>${esc(todo)}</p>`;
}
