// The Checkup: facts about the computer turned into a short list of checks, each with what it means
// and how to fix it, in everyday words.

import type { Facts } from "./api";
import { AUTO_UPDATES_ON, FIREWALL_ON, SSH_NO_PASSWORDS, SSH_OFF, doorActions, type Action } from "./fixes";
import type { Door, Level } from "./knowledge";

export interface Check {
  id: string;
  level: Level;
  title: string;
  /** One line under the title. */
  summary: string;
  /** What this means, in a few sentences. */
  meaning: string;
  /** How to fix it, step by step (empty when nothing needs doing). */
  steps: string[];
  /** Commands for people who like the terminal. */
  commands?: string[];
  /** Buttons that fix it (each asks first). */
  actions?: Action[];
}

export function buildChecks(f: Facts, doors: Door[], completeView: boolean): Check[] {
  const checks: Check[] = [];
  const fw = f.firewall;

  // Firewall
  if (!fw.installed) {
    checks.push({
      id: "firewall",
      level: "bad",
      title: "Firewall",
      summary: "No firewall is installed.",
      meaning: "A firewall is like a doorman: it stops other computers from reaching programs on yours unless you allow it. Without one, every open door on this computer can be reached by anyone on the same network, for example in a café or hotel.",
      steps: ["Open the Software Manager, search for \"Firewall Configuration\" (gufw) and install it.", "Open it and switch the firewall on."],
      commands: ["sudo apt install ufw gufw", "sudo ufw enable"],
    });
  } else if (fw.enabled === false) {
    checks.push({
      id: "firewall",
      level: "bad",
      title: "Firewall",
      summary: "The firewall is switched off.",
      meaning: "A firewall is like a doorman: it stops other computers from reaching programs on yours unless you allow it. Yours is installed but switched off, so every open door on this computer can be reached by anyone on the same network, for example in a café or hotel.",
      steps: [
        "Click \"Turn On Firewall\" below and type your password. Programs on this computer can still reach the internet as before; only connections coming in from other computers are stopped.",
        "Or open \"Firewall Configuration\" from the menu and switch Status on.",
      ],
      commands: ["sudo ufw enable"],
      actions: [FIREWALL_ON],
    });
  } else if (fw.enabled === null) {
    checks.push({
      id: "firewall",
      level: "info",
      title: "Firewall",
      summary: "Couldn't tell whether the firewall is on.",
      meaning: "Wolfman Security couldn't read the firewall's settings. Click \"Show everything\" so it can ask the firewall directly.",
      steps: [],
      actions: [{ id: "show-everything", label: "Show Everything" }],
    });
  } else if ((fw.default_incoming ?? "").toUpperCase() === "ACCEPT") {
    checks.push({
      id: "firewall",
      level: "warn",
      title: "Firewall",
      summary: "The firewall is on but lets everything in.",
      meaning: "The firewall is running, but its rule for incoming connections is \"allow\", so it doesn't stop anything.",
      steps: ["Open \"Firewall Configuration\" from the menu and set Incoming to Deny."],
      commands: ["sudo ufw default deny incoming"],
    });
  } else {
    checks.push({
      id: "firewall",
      level: "ok",
      title: "Firewall",
      summary: "The firewall is on and blocks incoming connections.",
      meaning: "Other computers can only reach programs on yours that you have allowed. Good.",
      steps: [],
    });
  }

  // Updates
  const u = f.updates;
  if (!u) {
    checks.push({
      id: "updates",
      level: "info",
      title: "Updates",
      summary: "Couldn't check for updates.",
      meaning: "Wolfman Security couldn't read the list of available updates.",
      steps: ["Open the Update Manager to check by hand."],
      actions: f.updater ? [{ id: "open-updater", label: "Open Update Manager" }] : undefined,
    });
  } else if (u.total > 0) {
    checks.push({
      id: "updates",
      level: u.security > 0 ? "bad" : "warn",
      title: "Updates",
      summary:
        u.security > 0
          ? `${u.security} security ${u.security === 1 ? "fix is" : "fixes are"} waiting (${u.total} updates in all).`
          : `${u.total} ${u.total === 1 ? "update is" : "updates are"} waiting.`,
      meaning:
        "Updates fix mistakes in programs, and security updates fix mistakes that attackers can use to get into a computer. Installing them is the single most useful thing you can do. The list was last refreshed by the Update Manager, so it may be a little out of date.",
      steps: ["Click \"Open Update Manager\".", "Click \"Install Updates\" and type your password.", "Restart the computer if it asks you to."],
      commands: ["sudo apt update && sudo apt upgrade"],
      actions: f.updater ? [{ id: "open-updater", label: "Open Update Manager" }] : undefined,
    });
  } else {
    checks.push({ id: "updates", level: "ok", title: "Updates", summary: "Everything is up to date.", meaning: "No updates are waiting. Good.", steps: [] });
  }

  // Automatic updates
  if (f.auto_updates === false) {
    checks.push({
      id: "auto-updates",
      level: "warn",
      title: "Automatic updates",
      summary: "Updates are only installed when you do it.",
      meaning: "Security fixes help only once they're installed. Letting the computer install them by itself means you're protected even when you forget.",
      steps:
        f.updater === "mintupdate"
          ? ["Click \"Turn On Automatic Updates\" below and type your password.", "Or open the Update Manager, choose Edit → Preferences → Automation and switch on \"Apply updates automatically\"."]
          : ["Click \"Turn On Automatic Updates\" below and type your password.", "Or open your update program's settings and turn on automatic security updates."],
      commands: f.updater === "mintupdate" ? ["sudo mintupdate-automation upgrade enable"] : ["sudo apt install unattended-upgrades", "sudo dpkg-reconfigure -plow unattended-upgrades"],
      actions: [AUTO_UPDATES_ON],
    });
  } else if (f.auto_updates) {
    checks.push({ id: "auto-updates", level: "ok", title: "Automatic updates", summary: "Updates are installed automatically.", meaning: "Security fixes are installed even when you forget. Good.", steps: [] });
  }

  if (f.reboot_required) {
    checks.push({
      id: "reboot",
      level: "warn",
      title: "Restart needed",
      summary: "An update needs a restart to take effect.",
      meaning: "Some updates, like a new system core (kernel), only protect you after the computer restarts.",
      steps: ["Save your work and restart the computer."],
    });
  }

  // Remote login
  const sshDoor = doors.find((d) => d.proto === "tcp" && d.port === 22);
  if (!f.ssh.installed || !sshDoor) {
    checks.push({
      id: "ssh",
      level: "ok",
      title: "Remote login",
      summary: f.ssh.installed ? "The remote login server is installed but not running." : "Nobody can log in from another computer.",
      meaning: "No remote login server (SSH) is listening, so nobody can log in to this computer over the network. Good.",
      steps: [],
    });
  } else {
    const reachable = sshDoor.reach === "network";
    const blocked = sshDoor.firewall === "blocked";
    const pw = f.ssh.password_login;
    const level: Level = !reachable ? "ok" : blocked ? "info" : pw === false ? "info" : "bad";
    checks.push({
      id: "ssh",
      level,
      title: "Remote login",
      summary: !reachable
        ? "Remote login only works from this computer."
        : `Remote login (SSH) is on${pw === true ? " and accepts passwords" : ""}${blocked ? ", but the firewall blocks it" : ""}.`,
      meaning:
        "A remote login server (SSH) is running. It lets anyone who knows a username and password, or has the right key, control this computer from another one. " +
        (pw === true ? "It accepts passwords, so attackers can try to guess yours, which they do automatically all day long on the internet. " : "") +
        (f.ssh.root_login === "yes" ? "It even allows logging in as the admin (root) directly. " : "") +
        "If you never log in to this computer from somewhere else, you don't need it.",
      steps: [
        "If you don't use it: click \"Turn Off Remote Login\" and type your password.",
        ...(pw === true ? ["If you do use it: set up key login first, then click \"Allow Only Key Logins\"."] : []),
      ],
      commands: [
        "sudo systemctl disable --now ssh",
        ...(pw === true ? ["echo 'PasswordAuthentication no' | sudo tee /etc/ssh/sshd_config.d/01-no-passwords.conf && sudo systemctl restart ssh"] : []),
      ],
      actions: level === "ok" ? undefined : pw === true ? [SSH_OFF, SSH_NO_PASSWORDS] : [SSH_OFF],
    });
  }

  // Doors reachable from other computers
  const risky = doors.filter((d) => d.reach === "network" && d.firewall !== "blocked" && !d.temporary && (d.level === "bad" || d.level === "warn") && !(d.proto === "tcp" && d.port === 22));
  if (risky.length) {
    checks.push({
      id: "doors",
      level: risky.some((d) => d.level === "bad") ? "bad" : "warn",
      title: "Open doors",
      summary: `${risky.length} ${risky.length === 1 ? "program accepts" : "programs accept"} connections from other computers.`,
      meaning: `These programs are listening for other computers: ${risky.map((d) => `${d.service?.name ?? d.programs[0]?.name ?? "port " + d.port} (port ${d.port})`).join(", ")}. Each one is a door an attacker could try. See the Open doors screen for what each one is.`,
      steps: [
        fw.enabled === false ? "Switch on the firewall (see above) so only doors you allow are reachable." : "Open each one on the Open Doors screen: it has buttons to close the door or turn off the program behind it.",
        "Stop or uninstall programs you don't use.",
      ],
      actions: risky.length === 1 ? doorActions(risky[0], fw) : undefined,
    });
  } else {
    checks.push({
      id: "doors",
      level: "ok",
      title: "Open doors",
      summary: "No risky program is reachable from other computers.",
      meaning: "Programs that listen for connections are either limited to this computer or kept out by the firewall. Good.",
      steps: [],
    });
  }

  if (f.autologin_user) {
    checks.push({
      id: "autologin",
      level: "warn",
      title: "Automatic login",
      summary: `The computer logs in as ${f.autologin_user} without a password.`,
      meaning: "Anyone who switches on this computer gets straight into your account, with your files, email and saved passwords.",
      steps: ["Open the menu → Login Window → Users.", "Switch off \"Automatic login\" (type your password when asked)."],
    });
  }

  if (f.screen_lock === false) {
    checks.push({
      id: "screen-lock",
      level: "warn",
      title: "Screen lock",
      summary: "The screen doesn't lock when you step away.",
      meaning: "If you leave the computer, anyone can sit down and use your account.",
      steps: ["Click \"Turn On Screen Lock\" below (no password needed).", "To choose after how long it locks, open the menu → Screensaver."],
      commands: ["gsettings set org.cinnamon.desktop.screensaver lock-enabled true"],
      actions: [{ id: "screen-lock", label: "Turn On Screen Lock" }],
    });
  } else if (f.screen_lock === true) {
    checks.push({ id: "screen-lock", level: "ok", title: "Screen lock", summary: "The screen locks when you step away.", meaning: "Nobody can use your account while you're away. Good.", steps: [] });
  }

  if (f.disk_encrypted === false) {
    checks.push({
      id: "encryption",
      level: "info",
      title: "Disk encryption",
      summary: "Files on the disk are not encrypted.",
      meaning: "If this computer is stolen, the thief can read your files by taking out the disk, even without your password. For a laptop that leaves the house this matters; for a desktop at home much less. Encrypting an existing disk means reinstalling, so plan it for your next fresh install (choose \"Encrypt the system\" in the installer).",
      steps: [],
    });
  }

  if (!completeView) {
    checks.push({
      id: "visibility",
      level: "info",
      title: "Hidden programs",
      summary: "Some system programs are hidden from this view.",
      meaning: "Linux only shows a normal user their own programs. System programs (owned by the admin account) show up as \"hidden\". Click \"Show everything\" and type your password to see them all. Wolfman Security only reads; it changes nothing.",
      steps: [],
      actions: [{ id: "show-everything", label: "Show Everything" }],
    });
  }

  return checks;
}
