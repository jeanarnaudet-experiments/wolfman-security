// Dialog shell, a yes/no question, and short messages at the bottom of the window.

import { icons } from "./icons";

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export interface Dialog {
  root: HTMLElement;
  close: () => void;
}

export function openDialog(className: string, html: string, onClose?: () => void): Dialog {
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `<div class="modal ${className}" role="dialog" aria-modal="true">${html}</div>`;
  const prevFocus = document.activeElement as HTMLElement | null;
  const close = () => {
    document.removeEventListener("keydown", onKey, true);
    overlay.classList.remove("open");
    window.setTimeout(() => overlay.remove(), 150);
    prevFocus?.focus();
    onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    const all = document.querySelectorAll(".modal-overlay");
    if (all[all.length - 1] !== overlay) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", close));
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("open"));
  return { root: overlay.querySelector(".modal") as HTMLElement, close };
}

/** Asks a yes/no question; resolves true on yes. */
export function confirmDialog(title: string, message: string, yes: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const d = openDialog(
      "confirm-modal",
      `<div class="modal-title">${esc(title)}</div>
       <div class="modal-msg">${esc(message)}</div>
       <div class="modal-actions">
         <button class="btn" data-close>Cancel</button>
         <button class="btn ${danger ? "btn-danger" : "btn-accent"}" id="dlg-yes">${esc(yes)}</button>
       </div>`,
      () => {
        if (!answered) resolve(false);
      },
    );
    const y = d.root.querySelector<HTMLButtonElement>("#dlg-yes")!;
    y.addEventListener("click", () => {
      answered = true;
      resolve(true);
      d.close();
    });
    y.focus();
  });
}

/** A message with only an OK button. */
export function infoDialog(title: string, message: string) {
  const d = openDialog(
    "confirm-modal",
    `<div class="modal-title">${esc(title)}</div>
     <div class="modal-msg">${esc(message)}</div>
     <div class="modal-actions"><button class="btn btn-accent" data-close>OK</button></div>`,
  );
  d.root.querySelector<HTMLButtonElement>(".btn")?.focus();
}

let toastTimer = 0;
export function toast(text: string, ok = false) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.innerHTML = `${ok ? `<span class="toast-ok">${icons.check}</span>` : ""}<span>${esc(text)}</span>`;
  el.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove("show"), 3200);
}
