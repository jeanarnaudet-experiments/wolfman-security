// Settings: appearance (theme and accent colour, as in Wolfman Notes), privacy and refresh speed.

import { api, isTauri, type ListsStatus } from "./api";
import { PRESETS, currentAccent, hexToRgb, hsvToRgb, normalizeHex, rgbToHex, rgbToHsv, setAccent } from "./accent";
import { esc, openDialog, type Dialog } from "./dialogs";
import { icons } from "./icons";
import { setThemeChoice, themeChoice, type ThemeChoice } from "./theme";

export interface Prefs {
  lookupNames: boolean;
  refreshSeconds: number;
}

const KEY = "ws-prefs";

export function loadPrefs(): Prefs {
  const d: Prefs = { lookupNames: true, refreshSeconds: 3 };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return d;
  }
}

function savePrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

let open: Dialog | null = null;

export function openSettings(
  prefs: Prefs,
  onChange: () => void,
  onUnblock: (exe: string, name: string) => Promise<void>,
  onUntrust: (exe: string, name: string) => Promise<void>,
) {
  if (open) return;
  const t = themeChoice();
  open = openDialog(
    "settings-modal",
    `<div class="st-head"><div class="modal-title">Settings</div>
       <button class="st-x" data-close title="Close">${icons.x}</button></div>
     <section class="st-section">
       <h3>Appearance</h3>
       <div class="st-label">Theme</div>
       <div class="seg" id="st-theme" role="radiogroup" aria-label="Theme">
         ${(["system", "light", "dark"] as ThemeChoice[])
           .map((c) => `<button type="button" class="seg-btn${c === t ? " on" : ""}" data-theme="${c}" role="radio" aria-checked="${c === t}">${c === "system" ? "Automatic" : c === "light" ? "Light" : "Dark"}</button>`)
           .join("")}
       </div>
       <div class="st-label" style="margin-top:14px">Accent colour</div>
       <div class="st-accent" id="st-accent" role="radiogroup" aria-label="Accent colour">${accentSwatches()}</div>
       <div class="st-picker" id="st-picker" hidden>
         <div class="stp-sv" id="stp-sv" aria-label="Saturation and brightness"><div class="stp-knob" id="stp-knob"></div></div>
         <input type="range" class="stp-hue" id="stp-hue" min="0" max="359" step="1" aria-label="Hue" />
       </div>
       <div class="st-accent-custom">
         <label for="st-accent-hex">Hex</label>
         <input id="st-accent-hex" class="st-hex" spellcheck="false" maxlength="7" value="${currentAccent()}" aria-label="Accent colour as hex" />
       </div>
       <div class="st-hint">Used for the selected item, icons, buttons and switches, in both themes. Warning colours (orange and red) never change, so they always stand out.</div>
     </section>
     <section class="st-section">
       <h3>Monitoring</h3>
       <div class="st-keep">Update the lists every
         <select id="st-refresh">${[1, 2, 3, 5, 10].map((s) => `<option value="${s}" ${s === prefs.refreshSeconds ? "selected" : ""}>${s} second${s === 1 ? "" : "s"}</option>`).join("")}</select>
       </div>
       <label class="st-check"><input type="checkbox" id="st-names" ${prefs.lookupNames ? "checked" : ""}/> Look up the names of computers you talk to</label>
       <div class="st-hint">Names like "fra16s52-in-f14.1e100.net" help tell who is on the other end (here: Google). They are asked from the same name service your browser already uses, so nobody new learns anything. Switch this off if you'd rather see only numbers.</div>
     </section>
     <section class="st-section">
       <h3>Alerts</h3>
       <label class="st-check"><input type="checkbox" data-pref="alerts_programs" /> Tell me when a program uses the network for the first time</label>
       <label class="st-check"><input type="checkbox" data-pref="alerts_doors" /> Tell me when a new door opens to other computers</label>
       <label class="st-check"><input type="checkbox" data-pref="alerts_bad" /> Tell me when a program connects to a known bad server</label>
       <div class="st-hint">Alerts appear as desktop notifications and in the Alerts list. Programs and doors that were already there when Wolfman Security first ran are treated as known.</div>
     </section>
     <section class="st-section">
       <h3>Countries and Bad Servers</h3>
       <label class="st-check"><input type="checkbox" data-pref="online_lists" /> Download the country and bad-server lists once a day</label>
       <div class="st-hint">Wolfman Security looks up every address on its own copy of these public lists, so nothing about your connections is sent anywhere. Downloading them only fetches the lists: countries from iptoasn.com, bad servers from abuse.ch (Feodo Tracker), Spamhaus (DROP) and Emerging Threats.</div>
       <div class="st-hint" id="st-lists"></div>
       ${isTauri ? `<div class="st-actions"><button class="btn" id="st-lists-update">Update Now</button></div>` : ""}
     </section>
     <section class="st-section">
       <h3>Trusted Programs</h3>
       <div id="st-trusted" class="st-blocked"></div>
       <div class="st-hint">Trusted programs raise no alerts and aren't flagged as unknown. To add one, open it on any screen and click "Mark as Trusted". Doors and incoming connections are still checked.</div>
     </section>
     <section class="st-section">
       <h3>Blocked Programs</h3>
       <div id="st-blocked" class="st-blocked"></div>
       <div class="st-hint">To block a program, open it on the Connections screen and click "Block Internet". Blocked programs can still talk to other programs on this computer.</div>
     </section>
     <section class="st-section">
       <h3>In the Background</h3>
       <label class="st-check"><input type="checkbox" data-pref="keep_running" /> Keep watching when I close the window</label>
       <label class="st-check"><input type="checkbox" id="st-autostart" /> Start watching when I log in (in the panel, without a window)</label>
       <div class="st-hint">Data usage is only counted and alerts only shown while Wolfman Security runs. When it runs in the background, a shield in the panel opens it again.</div>
       ${isTauri ? `<div class="st-actions"><button class="btn" id="st-quit">Quit and Stop Watching</button></div>` : ""}
     </section>
     <section class="st-section">
       <h3>About</h3>
       <div class="st-hint" style="margin-top:0">Wolfman Security 0.4. It only looks: it never sends anything about you or your computer anywhere (the only thing it fetches is the public lists above), and it changes your computer only when you click a fix and say yes.</div>
     </section>`,
    () => (open = null),
  );
  const body = open.root;
  body.querySelector("#st-theme")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".seg-btn");
    if (!b) return;
    setThemeChoice(b.dataset.theme as ThemeChoice);
    body.querySelectorAll(".seg-btn").forEach((x) => {
      x.classList.toggle("on", x === b);
      x.setAttribute("aria-checked", String(x === b));
    });
  });
  body.querySelector<HTMLSelectElement>("#st-refresh")!.addEventListener("change", (e) => {
    prefs.refreshSeconds = Number((e.target as HTMLSelectElement).value);
    savePrefs(prefs);
    onChange();
  });
  body.querySelector<HTMLInputElement>("#st-names")!.addEventListener("change", (e) => {
    prefs.lookupNames = (e.target as HTMLInputElement).checked;
    savePrefs(prefs);
    onChange();
  });
  wireAccent(body);
  // settings the background watcher reads live in the app (Rust), not in the page
  body.querySelectorAll<HTMLInputElement>("input[data-pref]").forEach(async (box) => {
    const key = box.dataset.pref!;
    box.checked = ((await api.getPref(key).catch(() => null)) ?? "1") === "1";
    box.addEventListener("change", () => void api.setPref(key, box.checked ? "1" : "0"));
  });
  const auto = body.querySelector<HTMLInputElement>("#st-autostart")!;
  void api.autostartEnabled().then((on) => (auto.checked = on));
  auto.addEventListener("change", () => void api.setAutostart(auto.checked).catch(() => (auto.checked = !auto.checked)));
  body.querySelector("#st-quit")?.addEventListener("click", () => void api.quit());
  const blockedEl = body.querySelector<HTMLElement>("#st-blocked")!;
  const showBlocked = async () => {
    const v = await api.blocked().catch(() => null);
    if (!v) return;
    blockedEl.innerHTML =
      (v.problem ? `<div class="st-hint warn">${esc(v.problem)}</div>` : "") +
      (v.programs.length
        ? v.programs
            .map(
              (b, i) =>
                `<div class="st-brow"><div><b>${esc(b.name)}</b><div class="st-hint">${esc(b.exe)} · since ${esc(new Date(b.since).toLocaleDateString())}</div></div><button class="btn" data-unblock="${i}">Allow…</button></div>`,
            )
            .join("")
        : `<div class="st-hint" style="margin-top:0">No program is blocked.</div>`);
    blockedEl.querySelectorAll<HTMLElement>("[data-unblock]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const b = v.programs[Number(btn.dataset.unblock)];
        await onUnblock(b.exe, b.name);
        void showBlocked();
  const listsEl = body.querySelector<HTMLElement>("#st-lists")!;
  const showLists = (s: ListsStatus) => {
    const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "never");
    listsEl.textContent = s.updating
      ? "Downloading the lists…"
      : `Countries: ${when(s.countries_updated)}. Bad servers: ${when(s.bad_updated)}${s.bad_count ? ` (${s.bad_count.toLocaleString()} addresses and ranges)` : ""}.${s.error ? ` ${s.error}` : ""}`;
  };
  void api.listsStatus().then(showLists);
  const upd = body.querySelector<HTMLButtonElement>("#st-lists-update");
  upd?.addEventListener("click", async () => {
    upd.disabled = true;
    listsEl.textContent = "Downloading the lists…";
    showLists(await api.listsUpdate().catch((e) => ({ countries_updated: null, bad_updated: null, bad_count: 0, updating: false, error: String(e) })));
    upd.disabled = false;
  });
      }),
    );
  };
  void showBlocked();
  const listsEl = body.querySelector<HTMLElement>("#st-lists")!;
  const showLists = (s: ListsStatus) => {
    const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "never");
    listsEl.textContent = s.updating
      ? "Downloading the lists…"
      : `Countries: ${when(s.countries_updated)}. Bad servers: ${when(s.bad_updated)}${s.bad_count ? ` (${s.bad_count.toLocaleString()} addresses and ranges)` : ""}.${s.error ? ` ${s.error}` : ""}`;
  };
  void api.listsStatus().then(showLists);
  const upd = body.querySelector<HTMLButtonElement>("#st-lists-update");
  upd?.addEventListener("click", async () => {
    upd.disabled = true;
    listsEl.textContent = "Downloading the lists…";
    showLists(await api.listsUpdate().catch((e) => ({ countries_updated: null, bad_updated: null, bad_count: 0, updating: false, error: String(e) })));
    upd.disabled = false;
  });
  const trustedEl = body.querySelector<HTMLElement>("#st-trusted")!;
  const showTrusted = async () => {
    const list = await api.trusted().catch(() => null);
    if (!list) return;
    trustedEl.innerHTML = list.length
      ? list
          .map(
            (t, i) =>
              `<div class="st-brow"><div><b>${esc(t.name)}</b><div class="st-hint">${esc(t.exe)}</div></div><button class="btn" data-untrust="${i}">Remove</button></div>`,
          )
          .join("")
      : `<div class="st-hint" style="margin-top:0">No program is marked as trusted yet.</div>`;
    trustedEl.querySelectorAll<HTMLElement>("[data-untrust]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        const t = list[Number(btn.dataset.untrust)];
        await onUntrust(t.exe, t.name);
        void showTrusted();
      }),
    );
  };
  void showTrusted();
}

const CHECK = `<svg width="12" height="12" viewBox="0 0 12 12"><path d="M2.5 6.3l2.3 2.3 4.7-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function accentSwatches(): string {
  const cur = currentAccent();
  const isPreset = PRESETS.some((p) => p.hex === cur);
  const sw = PRESETS.map((p) => {
    const on = p.hex === cur;
    return `<button type="button" class="st-swatch${on ? " on" : ""}" data-hex="${p.hex}" style="--sw:${p.hex}" role="radio" aria-checked="${on}" title="${p.label}">${on ? CHECK : ""}</button>`;
  }).join("");
  const custom = `<button type="button" class="st-swatch st-swatch-custom${isPreset ? "" : " on"}" id="st-accent-custom" style="${isPreset ? "" : `--sw:${cur}`}" role="radio" aria-checked="${!isPreset}" title="Custom…">${isPreset ? "+" : CHECK}</button>`;
  return sw + custom;
}

function wireAccent(body: HTMLElement) {
  const box = body.querySelector<HTMLElement>("#st-accent")!;
  const hex = body.querySelector<HTMLInputElement>("#st-accent-hex")!;
  const picker = body.querySelector<HTMLElement>("#st-picker")!;
  const sv = body.querySelector<HTMLElement>("#stp-sv")!;
  const knob = body.querySelector<HTMLElement>("#stp-knob")!;
  const hue = body.querySelector<HTMLInputElement>("#stp-hue")!;
  let [h, sat, val] = rgbToHsv(hexToRgb(currentAccent()));
  const paintPicker = () => {
    sv.style.setProperty("--hue", `hsl(${Math.round(h)} 100% 50%)`);
    knob.style.left = `${sat * 100}%`;
    knob.style.top = `${(1 - val) * 100}%`;
    hue.value = String(Math.round(h));
  };
  const fromHex = () => {
    const [nh, ns, nv] = rgbToHsv(hexToRgb(currentAccent()));
    if (ns > 0.01) h = nh; // grey has no hue: keep the slider where it is
    sat = ns;
    val = nv;
    paintPicker();
  };
  const repaint = () => {
    box.innerHTML = accentSwatches();
    if (document.activeElement !== hex) hex.value = currentAccent();
    hex.classList.remove("bad");
  };
  const pick = (persist: boolean) => {
    setAccent(rgbToHex(hsvToRgb(h, sat, val)), persist);
    repaint();
    paintPicker();
  };
  box.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>(".st-swatch");
    if (!b) return;
    if (b.id === "st-accent-custom") {
      picker.hidden = !picker.hidden;
      fromHex();
      return;
    }
    setAccent(b.dataset.hex!);
    repaint();
    fromHex();
  });
  const svAt = (e: PointerEvent) => {
    const r = sv.getBoundingClientRect();
    sat = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    val = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
  };
  sv.addEventListener("pointerdown", (e) => {
    sv.setPointerCapture(e.pointerId);
    svAt(e);
    pick(false);
  });
  sv.addEventListener("pointermove", (e) => {
    if (!sv.hasPointerCapture(e.pointerId)) return;
    svAt(e);
    pick(false);
  });
  sv.addEventListener("pointerup", () => pick(true));
  hue.addEventListener("input", () => {
    h = Number(hue.value);
    pick(false);
  });
  hue.addEventListener("change", () => pick(true));
  hex.addEventListener("input", () => {
    const v = normalizeHex(hex.value);
    hex.classList.toggle("bad", !v && hex.value.trim().length > 0);
    if (v && hex.value.trim().replace("#", "").length === 6) {
      setAccent(v);
      box.innerHTML = accentSwatches();
      fromHex();
    }
  });
  hex.addEventListener("change", () => {
    const v = normalizeHex(hex.value);
    if (v) setAccent(v);
    repaint();
    fromHex();
  });
  fromHex();
}
