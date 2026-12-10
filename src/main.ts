import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "./styles.css";

import { initAccent } from "./accent";
import { alertDetail, alertLevel, alertLine, alertProgram, alertTitle } from "./alerts";
import { api, dayKey, type Alert, type BlockView, type Facts, type HistoryEntry, type ListsStatus, type NetView, type TrustedProgram, type UsageView } from "./api";
import { buildChecks, type Check } from "./checks";
import { blockAction, doorActions, trustAction, unblockAction, type Action } from "./fixes";
import { byHour, dayLabel, historyItem, timeRange, type HistoryItem } from "./history";
import { countryName, flag, listMeaning, listName } from "./countries";
import { byCountry, withoutCountry, worldMap, type CountryUsage } from "./world";
import { confirmDialog, esc, infoDialog, toast } from "./dialogs";
import { icons } from "./icons";
import { LEVEL_RANK, connections, doors, programInfo, setTrustedIds, worst, type Conn, type Door, type Level, type ProgramInfo } from "./knowledge";
import { loadPrefs, openSettings } from "./settings";
import { currentTheme, initTheme, toggleTheme } from "./theme";
import { aggregate, barChart, formatBytes, rangeOf, sizeHint, usageRemark, type ProgUsage, type Range } from "./usage";

type Screen = "connections" | "history" | "world" | "doors" | "usage" | "alerts" | "checkup";
/** Sidebar order; Ctrl+1… follow it. */
const SCREENS: Screen[] = ["connections", "history", "world", "doors", "usage", "alerts", "checkup"];

const prefs = loadPrefs();
const state = {
  screen: "connections" as Screen,
  selected: { connections: null, history: null, world: null, doors: null, usage: null, alerts: null, checkup: null } as Record<Screen, string | null>,
  filter: "",
  paused: false,
  showLocal: false,
  showTemporary: false,
  net: null as NetView | null,
  facts: null as Facts | null,
  factsLoading: false,
  error: null as string | null,
  usage: null as UsageView | null,
  alerts: [] as Alert[],
  range: "today" as Range,
  blocked: { programs: [], problem: null } as BlockView,
  trusted: [] as TrustedProgram[],
  /** The day shown in History ("2026-12-10"), its entries, and the days that have a history. */
  historyDay: dayKey(new Date()),
  history: null as HistoryEntry[] | null,
  historyDays: [] as string[],
  lists: null as ListsStatus | null,
  /** A fix is running (waiting for the password or the change): its buttons are disabled. */
  busy: false,
};

/** Connections seen recently: kept for two minutes after they end, so short ones don't slip by. */
interface Tracked {
  conn: Conn;
  first: number;
  last: number;
  live: boolean;
}
const tracked = new Map<string, Tracked>();
const KEEP_ENDED_MS = 120_000;

// ---------------------------------------------------------------------------------------------
// Layout

const app = document.getElementById("app")!;
app.innerHTML = `
<div class="app">
  <aside class="sidebar">
    <div class="sb-header"><span class="sb-logo">${icons.shield}</span>Wolfman Security</div>
    <div class="sb-scroll">
      <div class="sb-label">Your computer</div>
      <ul class="folder-list" id="nav">
        <li class="folder-row" data-screen="connections"><span class="f-icon">${icons.connections}</span><span class="f-name">Connections</span><span class="f-dot" id="dot-connections"></span><span class="f-count" id="count-connections"></span></li>
        <li class="folder-row" data-screen="history"><span class="f-icon">${icons.clock}</span><span class="f-name">History</span><span class="f-dot" id="dot-history"></span><span class="f-count" id="count-history"></span></li>
        <li class="folder-row" data-screen="world"><span class="f-icon">${icons.pin}</span><span class="f-name">World</span><span class="f-dot" id="dot-world"></span><span class="f-count" id="count-world"></span></li>
        <li class="folder-row" data-screen="doors"><span class="f-icon">${icons.doors}</span><span class="f-name">Open Doors</span><span class="f-dot" id="dot-doors"></span><span class="f-count" id="count-doors"></span></li>
        <li class="folder-row" data-screen="usage"><span class="f-icon">${icons.usage}</span><span class="f-name">Data Usage</span><span class="f-dot" id="dot-usage"></span><span class="f-count" id="count-usage"></span></li>
        <li class="folder-row" data-screen="alerts"><span class="f-icon">${icons.bell}</span><span class="f-name">Alerts</span><span class="f-dot" id="dot-alerts"></span><span class="f-count" id="count-alerts"></span></li>
        <li class="folder-row" data-screen="checkup"><span class="f-icon">${icons.checkup}</span><span class="f-name">Checkup</span><span class="f-dot" id="dot-checkup"></span><span class="f-count" id="count-checkup"></span></li>
      </ul>
      <div class="admin-card" id="admin-card"></div>
    </div>
    <div class="sb-foot">
      <button class="sb-gear" id="btn-theme" title="Light/Dark"></button>
      <span class="tb-spacer"></span>
      <button class="sb-gear" id="btn-settings" title="Settings (Ctrl+,)">${icons.gear}</button>
    </div>
  </aside>
  <main class="main">
    <div class="toolbar">
      <div class="tb-list">
        <div class="tb-title"><div class="tb-name" id="tb-name"></div><div class="tb-count" id="tb-count"></div></div>
      </div>
      <div class="tb-editor" id="tb-editor"></div>
    </div>
    <div class="content">
      <div class="list-col">
        <div class="list-search">
          <span class="ls-icon">${icons.search}</span>
          <input id="filter" placeholder="Filter" spellcheck="false" autocomplete="off" />
          <button class="search-clear" id="filter-clear" title="Clear">${icons.clear}</button>
        </div>
        <div class="note-list" id="list" tabindex="0"></div>
        <div class="list-foot" id="list-foot"></div>
      </div>
      <div class="detail" id="detail"></div>
    </div>
  </main>
</div>`;

const $ = (id: string) => document.getElementById(id)!;
const listEl = $("list");
const detailEl = $("detail");

// ---------------------------------------------------------------------------------------------
// Little helpers

function ago(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const dot = (l: Level) => `<span class="lv-dot lv-${l}"></span>`;
const LEVEL_WORD: Record<Level, string> = { ok: "Fine", info: "Good to know", warn: "Worth a look", bad: "Needs attention" };
const pill = (l: Level, text = LEVEL_WORD[l]) => `<span class="pill lv-${l}">${esc(text)}</span>`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function matches(...parts: (string | null | undefined)[]): boolean {
  const f = state.filter.trim().toLowerCase();
  return !f || parts.some((p) => p?.toLowerCase().includes(f));
}

// ---------------------------------------------------------------------------------------------
// Data → view models

interface AppGroup {
  key: string;
  program: ProgramInfo;
  conns: Tracked[];
  live: number;
  level: Level;
  where: "internet" | "lan" | "loopback";
  owners: string[];
  exe: string | null;
  user: string;
  pid: number | null;
  lastSeen: number;
}

function updateTracked(net: NetView) {
  const now = Date.now();
  const seen = new Set<string>();
  for (const c of connections(net.sockets)) {
    seen.add(c.key);
    const t = tracked.get(c.key);
    if (t) {
      t.conn = c;
      t.last = now;
      t.live = true;
    } else tracked.set(c.key, { conn: c, first: now, last: now, live: true });
  }
  for (const [k, t] of tracked) {
    if (!seen.has(k)) {
      t.live = false;
      if (now - t.last > KEEP_ENDED_MS) tracked.delete(k);
    }
  }
}

function appGroups(): AppGroup[] {
  const sockByKey = new Map<string, { exe: string | null; user: string; pid: number | null }>();
  for (const s of state.net?.sockets ?? []) {
    const p = programInfo(s).key;
    if (!sockByKey.has(p)) sockByKey.set(p, { exe: s.exe, user: s.user, pid: s.pid });
  }
  const groups = new Map<string, AppGroup>();
  for (const t of tracked.values()) {
    const c = t.conn;
    if (c.scope === "loopback" && !state.showLocal) continue;
    const g =
      groups.get(c.program.key) ??
      ({ key: c.program.key, program: c.program, conns: [], live: 0, level: "ok", where: "loopback", owners: [], exe: null, user: "", pid: null, lastSeen: 0, ...sockByKey.get(c.program.key) } as AppGroup);
    g.conns.push(t);
    if (t.live) g.live++;
    g.lastSeen = Math.max(g.lastSeen, t.last);
    const w = c.scope === "internet" ? "internet" : c.scope === "loopback" ? "loopback" : "lan";
    const rank = { internet: 2, lan: 1, loopback: 0 };
    if (rank[w] > rank[g.where]) g.where = w;
    const who = c.scope === "internet" ? c.owner ?? c.host ?? null : c.scope === "lan" ? "home network" : null;
    if (who && !g.owners.includes(who)) g.owners.push(who);
    groups.set(g.key, g);
  }
  const out = [...groups.values()];
  for (const g of out) {
    g.level = worst(g.conns.filter((t) => t.live).map((t) => t.conn.level));
    g.conns.sort((a, b) => Number(b.live) - Number(a.live) || LEVEL_RANK[b.conn.level] - LEVEL_RANK[a.conn.level] || a.first - b.first);
  }
  out.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || Number(b.live > 0) - Number(a.live > 0) || b.live - a.live || a.program.name.localeCompare(b.program.name));
  return out;
}

function currentDoors(): Door[] {
  return state.net ? doors(state.net.sockets, state.net.firewall) : [];
}

function currentChecks(): Check[] {
  if (!state.facts || !state.net) return [];
  return buildChecks(state.facts, currentDoors(), state.net.complete);
}

function usagePrograms(): ProgUsage[] {
  if (!state.usage) return [];
  const { programs } = aggregate(state.usage);
  const total = (p: ProgUsage) => {
    const r = rangeOf(p, state.range);
    return r.sent + r.recv;
  };
  return programs.filter((p) => total(p) > 0).sort((a, b) => total(b) - total(a));
}

function todayAndYesterday(): [string, string] {
  return [dayKey(new Date()), dayKey(new Date(Date.now() - 86_400_000))];
}

function historyItems(): HistoryItem[] {
  return (state.history ?? []).map(historyItem);
}

function countriesOfDay(): CountryUsage[] {
  return byCountry(state.history ?? []);
}

async function loadHistory() {
  try {
    const [entries, days] = await Promise.all([api.history(state.historyDay), api.historyDays()]);
    state.history = entries;
    state.historyDays = days;
  } catch (e) {
    state.error = String(e);
  }
  render();
}

const unseenAlerts = () => state.alerts.filter((a) => !a.seen);

// ---------------------------------------------------------------------------------------------
// Sidebar

function renderSidebar() {
  document.querySelectorAll<HTMLElement>("#nav .folder-row").forEach((r) => r.classList.toggle("selected", r.dataset.screen === state.screen));
  const groups = appGroups().filter((g) => g.live > 0 && g.where !== "loopback");
  $("count-connections").textContent = state.net ? String(groups.length) : "";
  const gl = worst(groups.map((g) => g.level));
  $("dot-connections").innerHTML = LEVEL_RANK[gl] >= 2 ? dot(gl) : "";
  const ds = currentDoors().filter((d) => d.reach === "network" && !d.temporary);
  $("count-doors").textContent = state.net ? String(ds.length) : "";
  const dl = worst(ds.map((d) => d.level));
  $("dot-doors").innerHTML = LEVEL_RANK[dl] >= 2 ? dot(dl) : "";
  const cs = currentChecks();
  const issues = cs.filter((c) => LEVEL_RANK[c.level] >= 2);
  $("count-checkup").textContent = state.facts ? (issues.length ? String(issues.length) : "✓") : "";
  const cl = worst(cs.map((c) => c.level));
  $("dot-checkup").innerHTML = LEVEL_RANK[cl] >= 2 ? dot(cl) : "";
  if (state.usage) {
    const tt = aggregate(state.usage).totals;
    const t = tt[tt.length - 1];
    $("count-usage").textContent = formatBytes(t.sent + t.recv).replace(" bytes", " B");
  }
  const un = unseenAlerts();
  $("count-alerts").textContent = un.length ? String(un.length) : "";
  $("dot-alerts").innerHTML = un.length ? dot(worst(un.map(alertLevel)) === "bad" ? "bad" : "info") : "";
  $("btn-theme").innerHTML = currentTheme() === "dark" ? icons.sun : icons.moon;
  renderAdminCard();
  sendTrayStatus(cs, groups);
}

let lastTray = "";

/** Tells the panel shield how things look, so it shows it while the window is closed. */
function sendTrayStatus(checks: Check[], groups: AppGroup[]) {
  if (!state.net) return;
  const bad = groups.filter((g) => g.level === "bad").map((g) => g.program.name);
  const issues = checks.filter((c) => LEVEL_RANK[c.level] >= 2);
  const doorsBad = currentDoors().filter((d) => d.reach === "network" && !d.temporary && d.level === "bad");
  let level = 0;
  let reason = "All good";
  if (issues.length || doorsBad.length) {
    level = issues.some((c) => c.level === "bad") || doorsBad.length ? 2 : 1;
    reason = issues.length ? `${plural(issues.length, "thing needs", "things need")} a look in the Checkup` : "A risky door is open to other computers";
  }
  if (bad.length) {
    level = 2;
    reason = `${bad[0]} needs attention (see Connections)`;
  }
  const key = `${level}|${reason}`;
  if (key === lastTray) return;
  lastTray = key;
  void api.setTrayStatus(level, reason);
}

function renderAdminCard() {
  const a = state.net?.admin;
  const card = $("admin-card");
  if (!a) {
    card.innerHTML = "";
    return;
  }
  let html: string;
  if (a.state === "on") {
    html = `<div class="ac-title">${icons.eye} Showing everything</div>
      <div class="ac-text">You can see every program, including system ones. Wolfman Security only reads; it changes nothing.</div>
      <button class="btn ac-btn" id="admin-stop">Show Only Mine</button>`;
  } else if (a.state === "asking") {
    html = `<div class="ac-title">${icons.key} Waiting for your password…</div>
      <div class="ac-text">Type your password in the window that opened.</div>
      <button class="btn ac-btn" id="admin-stop">Cancel</button>`;
  } else {
    html = `<div class="ac-title">${icons.eye} Seeing your programs</div>
      <div class="ac-text">System programs are hidden by Linux. To see them too, give your password once.</div>
      <button class="btn btn-accent ac-btn" id="admin-start">Show Everything…</button>
      ${a.message ? `<div class="ac-note">${esc(a.message)}</div>` : ""}`;
  }
  if (card.dataset.html !== html) {
    card.innerHTML = html;
    card.dataset.html = html;
    card.className = `admin-card${a.state === "on" ? " on" : ""}`;
  }
}

// ---------------------------------------------------------------------------------------------
// Toolbar

function renderToolbar() {
  const names: Record<Screen, string> = { connections: "Connections", history: "History", world: "World", doors: "Open Doors", usage: "Data Usage", alerts: "Alerts", checkup: "Checkup" };
  $("tb-name").textContent = names[state.screen];
  let count = "";
  let tools = "";
  if (state.screen === "usage") {
    const ps = usagePrograms();
    const tot = ps.reduce((a, p) => a + rangeOf(p, state.range).sent + rangeOf(p, state.range).recv, 0);
    const label = { today: "today", week: "in the last 7 days", month: "in the last 30 days" }[state.range];
    count = state.usage ? `${formatBytes(tot)} ${label}` : "";
    tools = `<div class="seg" id="tb-range">${(["today", "week", "month"] as Range[])
      .map((r) => `<button class="seg-btn${r === state.range ? " on" : ""}" data-range="${r}">${{ today: "Today", week: "7 Days", month: "30 Days" }[r]}</button>`)
      .join("")}</div>`;
  } else if (state.screen === "history" || state.screen === "world") {
    const items = historyItems();
    const cs = state.screen === "world" ? countriesOfDay() : [];
    count = !state.history
      ? ""
      : state.screen === "world"
        ? `${dayLabel(state.historyDay, ...todayAndYesterday())}: ${plural(cs.length, "country", "countries")}`
        : `${dayLabel(state.historyDay, ...todayAndYesterday())}: ${plural(items.length, "entry", "entries")}`;
    const days = [...new Set([dayKey(new Date()), ...state.historyDays])].sort().reverse();
    tools = `<select class="tb-select" id="tb-day" title="Choose a day">${days
      .map((d) => `<option value="${d}"${d === state.historyDay ? " selected" : ""}>${esc(dayLabel(d, ...todayAndYesterday()))}</option>`)
      .join("")}</select>
      <span class="tb-spacer"></span>
      <button class="tb-btn tb-text" id="tb-clear-history" ${state.historyDays.length ? "" : "disabled"}><span>Clear History…</span></button>`;
  } else if (state.screen === "alerts") {
    const n = unseenAlerts().length;
    count = state.alerts.length ? (n ? plural(n, "new alert", "new alerts") : "No new alerts") : "";
    tools = `<button class="tb-btn tb-text" id="tb-readall" ${n ? "" : "disabled"}>${icons.check}<span>Mark All as Read</span></button>
      <button class="tb-btn tb-text" id="tb-clear" ${state.alerts.length ? "" : "disabled"}><span>Clear List</span></button>`;
  } else if (state.screen === "checkup") {
    const cs = currentChecks();
    const n = cs.filter((c) => LEVEL_RANK[c.level] >= 2).length;
    count = state.factsLoading ? "Checking…" : state.facts ? (n ? plural(n, "thing to look at", "things to look at") : "All good") : "";
    tools = `<button class="tb-btn tb-text" id="tb-recheck" ${state.factsLoading ? "disabled" : ""}>${icons.refresh}<span>Check Again</span></button>`;
  } else {
    if (state.screen === "connections") {
      const live = [...tracked.values()].filter((t) => t.live && (state.showLocal || t.conn.scope !== "loopback")).length;
      count = state.net ? plural(live, "connection now", "connections now") : "";
      tools = `<label class="tb-toggle"><input type="checkbox" id="tg-local" ${state.showLocal ? "checked" : ""}/> Include talk inside this computer</label>`;
    } else {
      const ds = currentDoors();
      const n = ds.filter((d) => d.reach === "network" && !d.temporary).length;
      count = state.net ? `${plural(n, "door", "doors")} open to other computers` : "";
      tools = `<label class="tb-toggle"><input type="checkbox" id="tg-temp" ${state.showTemporary ? "checked" : ""}/> Show temporary reply channels</label>`;
    }
    tools += `<span class="tb-spacer"></span><span class="tb-status" id="tb-status"></span>
      <button class="tb-btn" id="tb-pause" title="${state.paused ? "Resume updates" : "Pause updates"}">${state.paused ? icons.play : icons.pause}</button>`;
  }
  $("tb-count").textContent = count;
  const ed = $("tb-editor");
  if (ed.dataset.html !== tools) {
    ed.innerHTML = tools;
    ed.dataset.html = tools;
  }
  const st = document.getElementById("tb-status");
  if (st) st.textContent = state.error ? "Couldn't update" : state.paused ? "Paused" : state.net ? `Updated ${ago(state.net.taken_at)}` : "";
}

// ---------------------------------------------------------------------------------------------
// List column

function header(text: string) {
  return `<div class="list-header">${esc(text)}</div>`;
}

function renderList() {
  let html = "";
  let foot = "";
  if (state.screen === "usage") {
    const ps = usagePrograms().filter((p) => matches(p.program.name, p.exe));
    if (state.usage) {
      const totals = aggregate(state.usage).totals.slice(-7);
      html += `<div class="us-summary">${barChart(totals, 130, 300)}</div>`;
    }
    if (ps.length) {
      html += header({ today: "Today", week: "Last 7 days", month: "Last 30 days" }[state.range]);
      for (const p of ps) {
        const r = rangeOf(p, state.range);
        const sel = state.selected.usage === p.key;
        html += `<div class="note-item${sel ? " selected" : ""}" data-key="${esc(p.key)}">
          <div class="ni-title"><span class="us-amt">${esc(formatBytes(r.sent + r.recv))}</span><span>${esc(p.program.name)}</span></div>
          <div class="ni-line">↓ ${esc(formatBytes(r.recv))} received · ↑ ${esc(formatBytes(r.sent))} sent</div></div>`;
      }
    } else html += `<div class="list-empty">${state.usage ? "No traffic counted yet for this period." : "Loading…"}</div>`;
    foot = "Counted while Wolfman Security runs (also with its window closed). Some streaming and video calls use a kind of traffic Linux doesn't count per program, so those may show less.";
  } else if (state.screen === "history") {
    const items = historyItems().filter((it) => matches(it.program.name, it.entry.exe, it.where, it.service, it.entry.remote_ip));
    for (const [title, group] of byHour(items)) {
      html += header(title);
      for (const it of group) {
        const sel = state.selected.history === it.key;
        const arrow = it.entry.dir === "in" ? "←" : "→";
        html += `<div class="note-item${sel ? " selected" : ""}" data-key="${esc(it.key)}">
          <div class="ni-title">${dot(it.level)}<span>${esc(`${it.program.name} ${arrow} ${it.whereShort}`)}</span></div>
          <div class="ni-line">${esc(timeRange(it.entry))} · ${esc(it.service)}${it.entry.count > 1 ? ` · ${it.entry.count}×` : ""}</div></div>`;
      }
    }
    if (!html)
      html = `<div class="list-empty">${
        state.history === null ? "Loading…" : state.filter ? "Nothing matches the filter." : "Nothing was recorded on this day. History is kept while Wolfman Security runs (also with its window closed)."
      }</div>`;
    foot = "Repeated connections from a program to the same place are shown as one line. Kept for 30 days, only on this computer.";
  } else if (state.screen === "world") {
    const cs = countriesOfDay().filter((c) => matches(c.name, c.cc, ...c.programs));
    if (cs.length) html += header("Where this computer connected");
    for (const c of cs) {
      const sel = state.selected.world === c.cc;
      html += `<div class="note-item${sel ? " selected" : ""}" data-key="${c.cc}">
        <div class="ni-title">${c.bad ? dot("bad") : `<span class="ni-flag">${flag(c.cc)}</span>`}<span>${esc(c.name)}</span></div>
        <div class="ni-line">${esc(plural(c.connections, "connection", "connections"))} · ${esc(c.programs.slice(0, 3).join(", "))}${c.programs.length > 3 ? "…" : ""}</div></div>`;
    }
    if (!html)
      html = `<div class="list-empty">${
        state.history === null ? "Loading…" : state.filter ? "Nothing matches the filter." : !state.lists?.countries_updated ? "The country list hasn't been downloaded yet. See Settings → Countries and Bad Servers." : "No internet connections were recorded on this day."
      }</div>`;
    const missing = state.history ? withoutCountry(state.history) : 0;
    foot = `Countries are where an address is registered, which is usually, but not always, where the server stands.${missing ? ` ${plural(missing, "line", "lines")} without a known country ${missing === 1 ? "isn't" : "aren't"} shown.` : ""}`;
  } else if (state.screen === "alerts") {
    const as = state.alerts.filter((a) => matches(alertTitle(a), a.exe, a.process));
    const parts: [Alert[], string][] = [[as.filter((a) => !a.seen), "New"], [as.filter((a) => a.seen), "Earlier"]];
    for (const [part, title] of parts) {
      if (!part.length) continue;
      html += header(title);
      for (const a of part) {
        const sel = state.selected.alerts === String(a.id);
        html += `<div class="note-item${sel ? " selected" : ""}${a.seen ? "" : " unseen"}" data-key="${a.id}">
          <div class="ni-title">${dot(alertLevel(a))}<span>${esc(alertTitle(a))}</span></div>
          <div class="ni-line">${esc(ago(a.time))} · ${esc(alertLine(a))}</div></div>`;
      }
    }
    if (!html) html = `<div class="list-empty">No alerts yet. Wolfman Security will tell you when a program uses the network for the first time, or when a new door opens to other computers.</div>`;
  } else if (state.screen === "connections") {
    const groups = appGroups().filter((g) => matches(g.program.name, g.exe, ...g.owners, ...g.conns.map((t) => t.conn.host ?? t.conn.remote_ip)));
    const sections: [AppGroup["where"], string][] = [["internet", "Talking to the internet"], ["lan", "On your home network"], ["loopback", "Inside this computer"]];
    for (const [where, title] of sections) {
      const gs = groups.filter((g) => g.where === where);
      if (!gs.length) continue;
      html += header(title);
      for (const g of gs) {
        const sel = state.selected.connections === g.key;
        const line =
          g.live > 0
            ? `${plural(g.live, "connection", "connections")}${g.owners.length ? ` · ${esc(g.owners.slice(0, 3).join(", "))}${g.owners.length > 3 ? "…" : ""}` : ""}`
            : `Finished ${ago(g.lastSeen)}`;
        html += `<div class="note-item${sel ? " selected" : ""}${g.live ? "" : " ended"}" data-key="${esc(g.key)}">
          <div class="ni-title">${dot(g.live ? g.level : "ok")}<span>${esc(g.program.name)}</span></div>
          <div class="ni-line">${line}</div></div>`;
      }
    }
    if (!html) html = `<div class="list-empty">${state.net ? (state.filter ? "Nothing matches the filter." : "No program is talking to the network right now.") : "Looking…"}</div>`;
    if (state.net && !state.net.complete) foot = `Some system programs are hidden. Click "Show Everything" to see them.`;
  } else if (state.screen === "doors") {
    const ds = currentDoors().filter((d) => (state.showTemporary || !d.temporary) && matches(String(d.port), d.service?.name, ...d.programs.map((p) => p.name)));
    const sections: [(d: Door) => boolean, string][] = [
      [(d) => d.reach === "network" && !d.temporary, "Open to other computers"],
      [(d) => d.reach === "local", "Only this computer"],
      [(d) => d.temporary, "Temporary reply channels"],
    ];
    for (const [pred, title] of sections) {
      const part = ds.filter(pred);
      if (!part.length) continue;
      html += header(title);
      for (const d of part) {
        const sel = state.selected.doors === d.key;
        const name = d.service?.name ?? d.programs[0]?.name ?? "Unknown";
        html += `<div class="note-item${sel ? " selected" : ""}" data-key="${esc(d.key)}">
          <div class="ni-title">${dot(d.level)}<span>${esc(name)}</span></div>
          <div class="ni-line">Port ${d.port} · ${d.proto.toUpperCase()} · ${esc(d.programs.map((p) => p.name).join(", ") || "unknown program")}</div></div>`;
      }
    }
    if (!html) html = `<div class="list-empty">${state.net ? "No open doors." : "Looking…"}</div>`;
  } else {
    const cs = currentChecks().filter((c) => matches(c.title, c.summary));
    if (state.facts) {
      const issues = cs.filter((c) => LEVEL_RANK[c.level] >= 2);
      const lvl = worst(cs.map((c) => c.level));
      html += `<div class="ck-summary lv-${lvl}">
        <div class="ck-shield">${icons.shieldBig}</div>
        <div><div class="ck-big">${issues.length ? plural(issues.length, "thing needs", "things need") + " a look" : "Looking good"}</div>
        <div class="ck-small">${esc(state.facts.os_name)}</div></div></div>`;
      const order: [Level[], string][] = [[["bad", "warn"], "To do"], [["info"], "Good to know"], [["ok"], "All fine"]];
      for (const [lv, title] of order) {
        const part = cs.filter((c) => lv.includes(c.level));
        if (!part.length) continue;
        html += header(title);
        for (const c of part) {
          const sel = state.selected.checkup === c.id;
          html += `<div class="note-item${sel ? " selected" : ""}" data-key="${esc(c.id)}">
            <div class="ni-title">${dot(c.level)}<span>${esc(c.title)}</span></div>
            <div class="ni-line">${esc(c.summary)}</div></div>`;
        }
      }
    } else html = `<div class="list-empty">${state.factsLoading ? "Checking your computer…" : ""}</div>`;
  }
  if (listEl.dataset.html !== html) {
    listEl.innerHTML = html;
    listEl.dataset.html = html;
  }
  const lf = $("list-foot");
  lf.textContent = foot;
  lf.hidden = !foot;
}

// ---------------------------------------------------------------------------------------------
// Detail pane

function emptyDetail(text: string) {
  return `<div class="detail-empty"><div class="de-icon">${icons.shieldBig}</div><div>${esc(text)}</div></div>`;
}

/** Buttons for the detail pane's actions; the click handler finds them again by number. */
let shownActions: Action[] = [];

function actionButtons(actions: Action[] | undefined): string {
  if (!actions?.length) return "";
  const btns = actions.map((a) => {
    const n = shownActions.push(a) - 1;
    const dots = a.id === "fix" || a.id === "show-everything" ? "…" : "";
    const cls = "secondary" in a && a.secondary ? "btn" : "btn btn-accent";
    return `<button class="${cls}" data-act="${n}"${state.busy ? " disabled" : ""}>${esc(a.label)}${dots}</button>`;
  });
  return `<div class="dt-actions">${btns.join("")}</div>`;
}

const blockedExe = (exe: string | null) => !!exe && state.blocked.programs.some((b) => b.exe === exe);

function connAdvice(c: Conn): string | null {
  if (c.dir === "in" && c.scope === "internet")
    return "Someone outside your home is connected to this computer. If you didn't set this up yourself, switch on the firewall (see Checkup) and turn this program off.";
  if (c.dir === "in") return "Another device on your network is connected to this computer. That's normal for things like file sharing or a phone app, if you use them.";
  if (c.service.encrypted === false && c.scope === "internet" && c.remote_port !== 53)
    return "This conversation is not encrypted. Others on the same Wi-Fi, or along the way, could read it. That's fine for downloading public software updates (they are signed), but never type passwords on a page whose address starts with http:// instead of https://.";
  return null;
}

function renderConnDetail(g: AppGroup): string {
  const liveConns = g.conns.filter((t) => t.live);
  const ended = g.conns.filter((t) => !t.live);
  const card = (t: Tracked) => {
    const c = t.conn;
    const advice = connAdvice(c);
    const meta = [
      c.scope === "internet" || c.scope === "lan" ? esc(c.remote_ip) : null,
      c.country ? `${flag(c.country)} ${esc(countryName(c.country))}` : null,
      `port ${c.dir === "in" ? c.local_port : c.remote_port}`,
      c.proto.toUpperCase(),
      t.live ? `open for ${duration(Date.now() - t.first)}` : `ended ${ago(t.last)}`,
    ].filter(Boolean).join(" · ");
    return `<div class="cn-card lv-${t.live ? c.level : "ok"}${t.live ? "" : " ended"}">
      <span class="cn-dir" title="${c.dir === "in" ? "Incoming: someone else started it" : "Outgoing: this program started it"}">${c.dir === "in" ? icons.in : icons.out}</span>
      <div class="cn-body"><div class="cn-text">${esc(c.sentence)}</div><div class="cn-meta">${meta}</div>
      ${advice && t.live ? `<div class="cn-advice">${esc(advice)}</div>` : ""}</div></div>`;
  };
  const facts = [
    g.exe ? `<div class="kv"><span>Program file</span><code>${esc(g.exe)}</code></div>` : "",
    g.user ? `<div class="kv"><span>Runs as</span><b>${esc(g.user === state.net?.my_user ? `you (${g.user})` : g.user)}</b></div>` : "",
    g.pid ? `<div class="kv"><span>Process number</span><b>${g.pid}</b></div>` : "",
  ].join("");
  const blocked = blockedExe(g.exe);
  return `<div class="dt-head"><h1>${esc(g.program.name)}</h1>${blocked ? pill("info", "Blocked") : g.program.trusted && (!g.live || g.level === "ok") ? pill("ok", "Trusted") : pill(g.live ? g.level : "ok")}</div>
    <p class="lead">${esc(`${g.program.visible ? g.program.name + " is " : "This is "}${g.program.what}`)}</p>
    ${facts ? `<div class="kv-box">${facts}</div>` : ""}
    ${!g.program.visible ? actionButtons([{ id: "show-everything", label: "Show Everything" }]) : ""}
    ${blocked ? `<div class="cn-card lv-info" style="margin-top:10px"><div class="cn-body"><div class="cn-text">You blocked ${esc(g.program.name)} from the network. It can only talk to other programs on this computer.</div></div></div>` : ""}
    ${actionButtons([...trustAction(g.program), ...(g.exe && g.program.visible ? [blocked ? unblockAction(g.exe, g.program.name) : blockAction(g.exe, g.program.name)] : [])])}
    <h3>${liveConns.length ? `Talking now (${liveConns.length})` : "Not talking right now"}</h3>
    ${liveConns.map(card).join("") || `<div class="dt-muted">This program has no open connections at the moment.</div>`}
    ${ended.length ? `<h3>Finished in the last two minutes (${ended.length})</h3>${ended.map(card).join("")}` : ""}
    <div class="dt-help"><b>How to read this:</b> ${icons.out} outgoing means this program started the conversation, which is how almost all apps work. ${icons.in} incoming means another computer started it. "Secure" means the conversation is encrypted, so nobody in between can read it.</div>`;
}

function renderDoorDetail(d: Door): string {
  const name = d.service?.name ?? d.programs[0]?.name ?? `Port ${d.port}`;
  const programs = d.programs
    .map((p) => `<div class="kv"><span>Program</span><b>${esc(p.name)}</b></div><div class="dt-muted small">${esc(p.visible ? `${p.name} is ${p.what}` : `This is ${p.what}`)}</div>`)
    .join("");
  const reach =
    d.reach === "local"
      ? "Only programs on this computer can connect to it. Other computers can't, so it's safe."
      : d.temporary
        ? "A program opened this channel to receive replies (for example to a name lookup or a video call). It closes again by itself."
        : d.firewall === "blocked"
          ? "The program accepts connections from other computers, but your firewall stops them before they get there."
          : d.firewall === "off"
            ? "Other computers on the same network can connect to it, because your firewall is off. On a home network behind a router, computers on the internet normally can't, unless the router was told to let them."
            : d.firewall === "allowed"
              ? "Other computers can connect to it: your firewall has an exception for this door."
              : "Other computers may be able to connect to it. Click \"Show Everything\" so Wolfman Security can ask the firewall.";
  let todo = "";
  if (d.reach === "network" && !d.temporary && d.firewall !== "blocked") {
    todo = d.service?.advice ?? (LEVEL_RANK[d.level] >= 2 ? "If you don't know what this is or don't use it, find the program in the menu and switch off its sharing or server option, or uninstall it. Switching on the firewall also closes this door to other computers." : "Nothing to do. This is normal on most computers.");
    if (d.firewall === "off") todo += " The simplest protection is to switch on the firewall (see Checkup).";
  } else todo = "Nothing to do.";
  return `<div class="dt-head"><h1>${esc(name)}</h1>${pill(d.level)}</div>
    <p class="lead">Door number ${d.port} (${d.proto.toUpperCase()}). ${esc(d.headline.slice(d.headline.indexOf(": ") + 2))}</p>
    ${d.service ? `<h3>What is it?</h3><p>${esc(d.service.what.charAt(0).toUpperCase() + d.service.what.slice(1))}</p>` : ""}
    <h3>Which program?</h3><div class="kv-box">${programs || `<div class="dt-muted">Unknown.</div>`}</div>
    <h3>Who can knock?</h3><p>${esc(reach)}</p>
    <h3>What should I do?</h3><p>${esc(todo)}</p>
    ${state.net ? actionButtons([...doorActions(d, state.net.firewall), ...(d.programs.length === 1 ? trustAction(d.programs[0]) : [])]) : ""}
    <div class="dt-help"><b>What's a door (port)?</b> Programs that want other programs to contact them open a numbered door, called a port, and wait there. A door that only this computer can use is harmless. A door other computers can reach is only as safe as the program behind it.</div>`;
}

function renderWorldDetail(cs: CountryUsage[], c: CountryUsage | null): string {
  const map = `<div class="wm-box">${worldMap(cs, c?.cc ?? null)}</div>`;
  if (!c) return `${map}<div class="dt-muted">${cs.length ? "Choose a country on the left, or on the map." : "Nothing to show for this day."}</div>`;
  const rows = c.items
    .slice(0, 60)
    .map(
      (it) => `<div class="cn-card lv-${it.level}"><span class="cn-dir">${it.entry.dir === "in" ? icons.in : icons.out}</span>
        <div class="cn-body"><div class="cn-text">${esc(it.sentence)}</div><div class="cn-meta">${esc(timeRange(it.entry))} · ${esc(it.entry.remote_ip)} · port ${it.entry.port}</div></div></div>`,
    )
    .join("");
  return `${map}
    <div class="dt-head"><h1>${flag(c.cc)} ${esc(c.name)}</h1>${c.bad ? pill("bad", "Known bad server") : ""}</div>
    <p class="lead">${esc(`${plural(c.connections, "connection", "connections")} from ${plural(c.programs.length, "program", "programs")}: ${c.programs.join(", ")}.`)}</p>
    ${c.bad ? `<div class="cn-card lv-bad"><div class="cn-body"><div class="cn-text">${esc(`${plural(c.bad, "line goes", "lines go")} to an address on a public list of known bad servers. Open it below, or on the History screen, to see what to do.`)}</div></div></div>` : ""}
    <h3>What connected here</h3>${rows}
    ${c.items.length > 60 ? `<div class="dt-muted small">…and ${c.items.length - 60} more on the History screen.</div>` : ""}
    <div class="dt-help"><b>Is a foreign country a problem?</b> Not by itself. Big companies run servers all over the world, and websites often use delivery networks registered in another country. It's worth a look when a program you don't know talks to a country you wouldn't expect, especially often or at night.</div>`;
}

function renderHistoryDetail(it: HistoryItem): string {
  const e = it.entry;
  const mins = Math.round((e.last - e.first) / 60_000);
  const when = `${new Date(e.first).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })}, ${timeRange(e)}${mins >= 1 ? ` (${duration(e.last - e.first)})` : ""}`;
  const facts = [
    `<div class="kv"><span>When</span><b>${esc(when)}</b></div>`,
    `<div class="kv"><span>${e.dir === "in" ? "From" : "To"}</span><b>${esc(e.remote_host ? `${e.remote_host} (${e.remote_ip})` : e.remote_ip)}</b></div>`,
    `<div class="kv"><span>${e.dir === "in" ? "Door" : "Port"}</span><b>${e.port} (${e.proto.toUpperCase()})</b></div>`,
    e.country ? `<div class="kv"><span>Country</span><b>${flag(e.country)} ${esc(countryName(e.country))}</b></div>` : "",
    e.bad ? `<div class="kv"><span>Listed by</span><b>${esc(listName(e.bad))}</b></div>` : "",
    `<div class="kv"><span>Connections</span><b>${e.count}</b></div>`,
    e.exe ? `<div class="kv"><span>Program file</span><code>${esc(e.exe)}</code></div>` : "",
    `<div class="kv"><span>Runs as</span><b>${esc(e.user === state.net?.my_user ? `you (${e.user})` : e.user)}</b></div>`,
  ].join("");
  let advice = "";
  if (e.bad)
    advice = `This address is on ${listName(e.bad)}, a public list of ${listMeaning(e.bad).toLowerCase()}. If ${it.program.name} keeps connecting to it and isn't a web browser, or you don't know it, block it on the Connections screen, install your updates, and ask someone you trust to look at the computer.`;
  else if (e.dir === "in")
    advice =
      e.scope === "internet"
        ? "Someone outside your home connected to this computer. If you didn't set this up yourself, check Open Doors and switch on the firewall (see Checkup)."
        : "Another device on your network connected to this computer. That's normal for things like file sharing or a phone app, if you use them.";
  else if (it.level === "bad")
    advice = "This program runs from a hidden or temporary folder, which is a common sign of unwanted software. If you don't know it, search for its name online, block it, and consider asking someone you trust to look at the computer.";
  else if (it.level === "warn")
    advice = "This conversation was not encrypted, so others on the same Wi-Fi or along the way could have read it. That's fine for public software updates, but never type passwords on pages starting with http://.";
  return `<div class="dt-head"><h1>${esc(it.program.name)}</h1>${it.program.trusted && it.level === "ok" ? pill("ok", "Trusted") : pill(it.level)}</div>
    <p class="lead">${esc(it.sentence)}</p>
    <div class="kv-box">${facts}</div>
    ${advice ? `<div class="cn-card lv-${it.level}" style="margin-top:10px"><div class="cn-body"><div class="cn-text">${esc(advice)}</div></div></div>` : ""}
    <h3>What is it?</h3><p>${esc(`${it.program.visible ? it.program.name + " is " : "This is "}${it.program.what}`)}</p>
    ${actionButtons(trustAction(it.program))}
    <div class="dt-help"><b>How to read this:</b> each line is one program talking to one place. When it talks to the same place again and again within ten minutes, it stays one line, with the number of connections.</div>`;
}

function renderCheckDetail(c: Check): string {
  const steps = c.steps.length ? `<h3>How to fix it</h3><ol class="steps">${c.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>` : "";
  const cmds = c.commands?.length
    ? `<h3>Or in a terminal</h3>${c.commands.map((cmd) => `<div class="cmd"><code>${esc(cmd)}</code><button class="tb-btn" data-copy="${esc(cmd)}" title="Copy">${icons.copy}</button></div>`).join("")}`
    : "";
  const action = actionButtons(c.actions);
  return `<div class="dt-head"><h1>${esc(c.title)}</h1>${pill(c.level)}</div>
    <p class="lead">${esc(c.summary)}</p>
    <h3>What this means</h3><p>${esc(c.meaning)}</p>
    ${steps}${action}${cmds}`;
}

function renderUsageDetail(p: ProgUsage): string {
  const r = rangeOf(p, state.range);
  const label = { today: "Today", week: "In the last 7 days", month: "In the last 30 days" }[state.range];
  const remark = usageRemark(p);
  return `<div class="dt-head"><h1>${esc(p.program.name)}</h1></div>
    <p class="lead">${esc(`${p.program.visible ? p.program.name + " is " : "This is "}${p.program.what}`)}</p>
    <div class="us-cards">
      <div class="us-card"><div class="us-k">${icons.in} Received</div><div class="us-v">${esc(formatBytes(r.recv))}</div><div class="us-h">${esc(sizeHint(r.recv))}</div></div>
      <div class="us-card"><div class="us-k">${icons.out} Sent</div><div class="us-v">${esc(formatBytes(r.sent))}</div><div class="us-h">${esc(sizeHint(r.sent))}</div></div>
    </div>
    <div class="dt-muted small">${esc(`${label}: ${formatBytes(r.sent + r.recv)} in all.${state.range === "today" ? ` Last 7 days: ${formatBytes(p.week.sent + p.week.recv)}.` : ` Today: ${formatBytes(p.today.sent + p.today.recv)}.`}`)}</div>
    ${remark ? `<div class="cn-card lv-warn"><div class="cn-body"><div class="cn-text">${esc(remark)}</div></div></div>` : ""}
    <h3>Last 7 days</h3>
    ${barChart(p.daily.slice(-7))}
    ${p.exe ? `<h3>Program</h3><div class="kv-box"><div class="kv"><span>Program file</span><code>${esc(p.exe)}</code></div><div class="kv"><span>Runs as</span><b>${esc(p.user)}</b></div></div>` : ""}
    <div class="dt-help"><b>Received</b> is what came in to this computer: web pages, videos, music, updates. <b>Sent</b> is what went out: messages, photos and files you upload, backups, your side of video calls. Most programs receive much more than they send.</div>`;
}

function renderDetail() {
  // don't pull text away from under someone selecting or copying it
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && detailEl.contains(sel.anchorNode)) return;
  shownActions = [];
  let html: string;
  if (state.screen === "usage") {
    const p = usagePrograms().find((x) => x.key === state.selected.usage);
    html = p ? renderUsageDetail(p) : emptyDetail(state.usage ? "Choose a program on the left to see how much it sends and receives." : "Loading…");
  } else if (state.screen === "world") {
    const cs = countriesOfDay();
    const c = cs.find((x) => x.cc === state.selected.world) ?? null;
    html = renderWorldDetail(cs, c);
  } else if (state.screen === "history") {
    const it = historyItems().find((x) => x.key === state.selected.history);
    html = it ? renderHistoryDetail(it) : emptyDetail(state.history?.length ? "Choose a line on the left to see what happened." : "Nothing to show.");
  } else if (state.screen === "alerts") {
    const a = state.alerts.find((x) => String(x.id) === state.selected.alerts);
    if (a && !a.seen && document.visibilityState === "visible") {
      a.seen = true;
      void api.markSeen([a.id]);
      queueMicrotask(() => {
        renderSidebar();
        renderToolbar();
      });
    }
    html = a
      ? `<div class="dt-head"><h1>${esc(alertTitle(a))}</h1>${pill(alertLevel(a))}</div>${alertDetail(a)}${actionButtons(trustAction(alertProgram(a)))}`
      : emptyDetail("Nothing to show.");
  } else if (state.screen === "connections") {
    const groups = appGroups();
    const g = groups.find((x) => x.key === state.selected.connections);
    html = g ? renderConnDetail(g) : emptyDetail(groups.length ? "Choose a program on the left to see who it's talking to." : "Nothing to show yet.");
  } else if (state.screen === "doors") {
    const d = currentDoors().find((x) => x.key === state.selected.doors);
    html = d ? renderDoorDetail(d) : emptyDetail("Choose a door on the left to see what it is and whether it's safe.");
  } else {
    const c = currentChecks().find((x) => x.id === state.selected.checkup);
    html = c ? renderCheckDetail(c) : emptyDetail(state.factsLoading ? "Checking your computer…" : "Choose a check on the left.");
  }
  if (detailEl.dataset.html !== html) {
    detailEl.innerHTML = html;
    detailEl.dataset.html = html;
  }
}

/** Selects the first row when nothing (or something gone) is selected. */
function ensureSelection() {
  const keys = [...listEl.querySelectorAll<HTMLElement>(".note-item")].map((e) => e.dataset.key!);
  const cur = state.selected[state.screen];
  if (!cur || !keys.includes(cur)) {
    // a connection group that just ended stays selected while it's still listed
    state.selected[state.screen] = keys[0] ?? null;
    return true;
  }
  return false;
}

function render() {
  renderSidebar();
  renderToolbar();
  renderList();
  if (ensureSelection()) renderList();
  renderDetail();
}

// ---------------------------------------------------------------------------------------------
// Loading

let pollTimer = 0;

/** Last seen value of api.factsStamp(). */
let factsStamp: string | null = null;

async function poll() {
  window.clearTimeout(pollTimer);
  if (!state.paused && document.visibilityState === "visible") {
    try {
      const [net, usage, alerts, blocked, stamp] = await Promise.all([
        api.network(prefs.lookupNames),
        api.usage(30),
        api.alerts(),
        api.blocked(),
        api.factsStamp(),
      ]);
      // updates installed, firewall or settings changed elsewhere: check again by itself
      if (factsStamp !== null && stamp !== factsStamp && state.facts) void loadFacts();
      factsStamp = stamp;
      if ((state.screen === "history" || state.screen === "world") && state.historyDay === dayKey(new Date())) void loadHistory();
      state.net = net;
      state.blocked = blocked;
      state.usage = usage;
      state.alerts = alerts;
      state.error = null;
      updateTracked(state.net);
    } catch (e) {
      state.error = String(e);
    }
    render();
  }
  pollTimer = window.setTimeout(poll, prefs.refreshSeconds * 1000);
}

async function loadFacts() {
  if (state.factsLoading) return;
  state.factsLoading = true;
  render();
  try {
    state.facts = await api.facts();
  } catch (e) {
    toast(`Checkup failed: ${e}`);
  }
  state.factsLoading = false;
  render();
}

// ---------------------------------------------------------------------------------------------
// Actions

async function showEverything() {
  try {
    const st = await api.adminStart();
    if (state.net) state.net.admin = st;
    render();
    // the helper's first report arrives a moment after the password
    window.setTimeout(poll, 600);
  } catch (e) {
    infoDialog("Can't show everything yet", String(e));
  }
}

async function runAction(a: Action) {
  if (state.busy) return;
  if (a.id === "show-everything") return showEverything();
  if (a.id === "open-updater") {
    try {
      await api.openUpdater();
      toast("Opening the Update Manager…");
    } catch (e) {
      infoDialog("Couldn't open the Update Manager", String(e));
    }
    return;
  }
  if (a.id === "screen-lock") {
    try {
      await api.screenLockOn();
      toast("The screen now locks when the computer goes to sleep.", true);
    } catch (e) {
      infoDialog("The screen lock wasn't turned on", String(e));
    }
    await loadFacts();
    return;
  }
  if (a.id === "trust") {
    await api.setTrusted(a.exe, a.name, a.on);
    await loadTrusted();
    toast(a.on ? `${a.name} is marked as trusted.` : `${a.name} is no longer trusted.`, true);
    render();
    return;
  }
  if (a.id !== "fix") return;
  // a change to the system: explain, ask, then the password prompt
  if (a.args[0] === "block") {
    const why = (await api.blockRefusal(a.args[1])) ?? state.blocked.problem;
    if (why) return infoDialog("This program can't be blocked", why);
  }
  if (!(await confirmDialog(a.title, a.confirm, a.button))) return;
  state.busy = true;
  render();
  try {
    const msg = await api.applyFix(a.args);
    toast(msg || "Done.", true);
  } catch (e) {
    infoDialog("Nothing was changed", String(e));
  }
  state.busy = false;
  await Promise.all([loadFacts(), poll()]);
}

async function loadTrusted() {
  state.trusted = await api.trusted().catch(() => state.trusted);
  setTrustedIds(state.trusted.map((t) => t.exe));
}

/** Removes a program from the trusted list (from Settings). */
async function untrustProgram(exe: string, name: string) {
  await runAction({ id: "trust", label: "", exe, name, on: false });
}

/** Lets a program back on the network (from Settings). */
function unblockProgram(exe: string, name: string) {
  return runAction(unblockAction(exe, name));
}

// ---------------------------------------------------------------------------------------------
// Events

function goTo(screen: Screen) {
  state.screen = screen;
  if (screen === "checkup" && !state.facts) void loadFacts();
  if (screen === "history" || screen === "world") void loadHistory();
  render();
}

$("nav").addEventListener("click", (e) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>(".folder-row");
  if (!row) return;
  goTo(row.dataset.screen as Screen);
});

listEl.addEventListener("click", (e) => {
  const item = (e.target as HTMLElement).closest<HTMLElement>(".note-item");
  if (!item) return;
  state.selected[state.screen] = item.dataset.key!;
  render();
});

listEl.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  const items = [...listEl.querySelectorAll<HTMLElement>(".note-item")];
  const i = items.findIndex((x) => x.dataset.key === state.selected[state.screen]);
  const next = items[Math.min(items.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
  if (next) {
    state.selected[state.screen] = next.dataset.key!;
    render();
    listEl.querySelector(".note-item.selected")?.scrollIntoView({ block: "nearest" });
  }
});

const filterEl = $("filter") as HTMLInputElement;
filterEl.addEventListener("input", () => {
  state.filter = filterEl.value;
  $("filter-clear").style.visibility = state.filter ? "visible" : "hidden";
  render();
});
$("filter-clear").addEventListener("click", () => {
  filterEl.value = "";
  state.filter = "";
  $("filter-clear").style.visibility = "hidden";
  render();
});

$("tb-editor").addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  if (b.id === "tb-pause") {
    state.paused = !state.paused;
    if (!state.paused) void poll();
    else render();
  } else if (b.id === "tb-recheck") void Promise.all([loadFacts(), poll()]);
  else if (b.dataset.range) {
    state.range = b.dataset.range as Range;
    render();
  } else if (b.id === "tb-readall") {
    state.alerts.forEach((a) => (a.seen = true));
    void api.markSeen(null);
    render();
  } else if (b.id === "tb-clear") {
    void confirmDialog("Clear the list of alerts?", "The alerts are removed from this list. Programs and doors you've already seen still won't raise new alerts.", "Clear").then(async (ok) => {
      if (!ok) return;
      await api.clearAlerts();
      state.alerts = [];
      render();
    });
  } else if (b.id === "tb-clear-history") {
    void confirmDialog("Clear the whole history?", "Everything Wolfman Security recorded about which program connected where is deleted, for all days. New connections are recorded again from now on.", "Clear History", true).then(async (ok) => {
      if (!ok) return;
      await api.clearHistory();
      await loadHistory();
    });
  }
});
$("tb-editor").addEventListener("change", (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === "tg-local") state.showLocal = t.checked;
  if (t.id === "tg-temp") state.showTemporary = t.checked;
  if (t.id === "tb-day") {
    state.historyDay = t.value;
    state.history = null;
    state.selected.history = null;
    void loadHistory();
  }
  render();
});

$("admin-card").addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  if (b.id === "admin-start") await showEverything();
  if (b.id === "admin-stop") {
    const st = await api.adminStop();
    if (state.net) state.net.admin = st;
    await poll();
  }
});

detailEl.addEventListener("click", async (e) => {
  const land = (e.target as Element).closest<SVGElement>("[data-cc]");
  if (land) {
    state.selected.world = land.dataset.cc!;
    render();
    return;
  }
  const b = (e.target as HTMLElement).closest<HTMLElement>("button");
  if (!b) return;
  if (b.dataset.copy) {
    await navigator.clipboard.writeText(b.dataset.copy).catch(() => {});
    toast("Copied. Paste it in a terminal with Ctrl+Shift+V.", true);
  } else if (b.dataset.act) {
    const a = shownActions[Number(b.dataset.act)];
    if (a) void runAction(a);
  }
});

$("btn-theme").addEventListener("click", () => toggleTheme());
const settings = () => openSettings(prefs, () => void poll(), unblockProgram, untrustProgram);
$("btn-settings").addEventListener("click", settings);

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "q") {
    e.preventDefault();
    void api.quit();
  } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
    e.preventDefault();
    settings();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    filterEl.focus();
    filterEl.select();
  } else if ((e.ctrlKey || e.metaKey) && /^[1-7]$/.test(e.key)) {
    e.preventDefault();
    goTo(SCREENS[Number(e.key) - 1]);
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void poll();
});

// "Updated 3 s ago" keeps counting between updates
window.setInterval(() => {
  const st = document.getElementById("tb-status");
  if (st && state.net && !state.paused && !state.error) st.textContent = `Updated ${ago(state.net.taken_at)}`;
}, 1000);

// ---------------------------------------------------------------------------------------------
// Start

initTheme(() => render());
void initAccent({ get: () => api.getPref("accent"), set: (v) => api.setPref("accent", v) });
render();
void loadTrusted().then(() => poll());
void api.listsStatus().then((s) => (state.lists = s));
void loadFacts();
requestAnimationFrame(() => document.body.classList.add("ready"));
