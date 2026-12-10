// Plain-language knowledge: what programs are, what ports are for, who owns an internet address,
// and how worried to be about each connection and open door.

import type { Firewall, Sock } from "./api";

export type Level = "ok" | "info" | "warn" | "bad";
export const LEVEL_RANK: Record<Level, number> = { ok: 0, info: 1, warn: 2, bad: 3 };
export const worst = (levels: Level[]): Level =>
  levels.reduce<Level>((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a), "ok");

// ---------------------------------------------------------------------------------------------
// Programs

interface ProgramEntry {
  name: string;
  what: string;
}

/** Keyed by the process name (as Linux shows it, at most 15 characters) or the program file name. */
const PROGRAMS: Record<string, ProgramEntry> = {
  "firefox": { name: "Firefox", what: "a web browser. It connects to the websites you visit and to Mozilla for updates." },
  "firefox-bin": { name: "Firefox", what: "a web browser. It connects to the websites you visit and to Mozilla for updates." },
  "firefox-esr": { name: "Firefox", what: "a web browser. It connects to the websites you visit and to Mozilla for updates." },
  "chrome": { name: "Google Chrome", what: "a web browser. It connects to the websites you visit and to Google." },
  "chromium": { name: "Chromium", what: "a web browser. It connects to the websites you visit." },
  "brave": { name: "Brave", what: "a web browser. It connects to the websites you visit." },
  "opera": { name: "Opera", what: "a web browser." },
  "vivaldi-bin": { name: "Vivaldi", what: "a web browser." },
  "msedge": { name: "Microsoft Edge", what: "a web browser." },
  "thunderbird": { name: "Thunderbird", what: "an email program. It connects to your mail servers." },
  "evolution": { name: "Evolution", what: "an email and calendar program." },
  "spotify": { name: "Spotify", what: "a music player that streams from Spotify's servers." },
  "discord": { name: "Discord", what: "a chat and voice app." },
  "Discord": { name: "Discord", what: "a chat and voice app." },
  "slack": { name: "Slack", what: "a work chat app." },
  "signal-desktop": { name: "Signal", what: "an encrypted messaging app." },
  "telegram-deskto": { name: "Telegram", what: "a messaging app." },
  "zoom": { name: "Zoom", what: "a video call app." },
  "teams": { name: "Microsoft Teams", what: "a work chat and video call app." },
  "skypeforlinux": { name: "Skype", what: "a video call app." },
  "steam": { name: "Steam", what: "a game store and launcher." },
  "steamwebhelper": { name: "Steam", what: "part of the Steam game launcher (its built-in browser)." },
  "code": { name: "Visual Studio Code", what: "a code editor. It connects for extensions, updates and settings sync." },
  "dropbox": { name: "Dropbox", what: "a program that keeps a folder in sync with your Dropbox account." },
  "syncthing": { name: "Syncthing", what: "a program that keeps folders in sync between your own devices." },
  "transmission-gt": { name: "Transmission", what: "a BitTorrent program. It shares files with many strangers' computers at once." },
  "qbittorrent": { name: "qBittorrent", what: "a BitTorrent program. It shares files with many strangers' computers at once." },
  "warpinator": { name: "Warpinator", what: "Linux Mint's tool for sending files to other computers on your home network." },
  "kdeconnectd": { name: "KDE Connect", what: "a program that connects your phone to this computer over your home network." },
  "claude": { name: "Claude", what: "Anthropic's AI assistant. It talks to Anthropic's servers." },
  "claude-desktop": { name: "Claude", what: "Anthropic's AI assistant app. It talks to Anthropic's servers." },
  "mintupdate": { name: "Update Manager", what: "Linux Mint's updater. It checks for and downloads updates." },
  "mintUpdate": { name: "Update Manager", what: "Linux Mint's updater. It checks for and downloads updates." },
  "http": { name: "Software downloader (APT)", what: "the part of the system that downloads software and updates." },
  "https": { name: "Software downloader (APT)", what: "the part of the system that downloads software and updates." },
  "apt": { name: "Software installer (APT)", what: "the system's software installer." },
  "packagekitd": { name: "Software updates service", what: "a system service that checks for software updates." },
  "flatpak": { name: "Flatpak", what: "the tool that installs and updates Flatpak apps." },
  "snapd": { name: "Snap", what: "the tool that installs and updates Snap apps." },
  "NetworkManager": { name: "Network Manager", what: "the system service that connects you to Wi-Fi and wired networks." },
  "dhclient": { name: "Network address helper (DHCP)", what: "a helper that asks your router for this computer's network address." },
  "systemd-resolve": { name: "Name lookup service (DNS)", what: "a service that turns website names into internet addresses for all programs." },
  "dnsmasq": { name: "Name lookup service (dnsmasq)", what: "a small name lookup (DNS) service." },
  "systemd-timesyn": { name: "Clock sync", what: "a service that keeps the computer's clock correct by asking time servers." },
  "chronyd": { name: "Clock sync (chrony)", what: "a service that keeps the computer's clock correct by asking time servers." },
  "ntpd": { name: "Clock sync (NTP)", what: "a service that keeps the computer's clock correct by asking time servers." },
  "avahi-daemon": { name: "Local network discovery (Avahi)", what: "a service that finds printers and other devices on your home network, and lets them find this computer." },
  "cupsd": { name: "Printing service (CUPS)", what: "the system's printing service." },
  "cups-browsed": { name: "Printer finder (CUPS)", what: "a service that looks for shared printers on your network." },
  "sshd": { name: "Remote login server (SSH)", what: "a service that lets people log in to this computer from other computers, with a password or a key." },
  "smbd": { name: "Windows file sharing (Samba)", what: "a service that shares folders with Windows and other computers on your network." },
  "nmbd": { name: "Windows network names (Samba)", what: "a service that helps Windows computers find this one by name." },
  "rpcbind": { name: "RPC port mapper", what: "an old helper for network file sharing (NFS). Rarely needed on a home computer." },
  "exim4": { name: "Mail server (Exim)", what: "a mail server. Desktop computers rarely need one." },
  "master": { name: "Mail server (Postfix)", what: "a mail server. Desktop computers rarely need one." },
  "postgres": { name: "PostgreSQL database", what: "a database server, usually installed for programming work." },
  "mysqld": { name: "MySQL database", what: "a database server, usually installed for programming work." },
  "mariadbd": { name: "MariaDB database", what: "a database server, usually installed for programming work." },
  "redis-server": { name: "Redis database", what: "a database server, usually installed for programming work." },
  "mongod": { name: "MongoDB database", what: "a database server, usually installed for programming work." },
  "docker-proxy": { name: "Docker", what: "a helper that passes network traffic to a program running inside Docker." },
  "dockerd": { name: "Docker", what: "a tool that runs programs in containers." },
  "node": { name: "Node.js program", what: "a program written in JavaScript. Often a developer tool or a local web server." },
  "python3": { name: "Python program", what: "a program written in Python." },
  "python": { name: "Python program", what: "a program written in Python." },
  "java": { name: "Java program", what: "a program written in Java." },
  "pipewire": { name: "Sound system (PipeWire)", what: "the system's sound service." },
  "pulseaudio": { name: "Sound system (PulseAudio)", what: "the system's sound service." },
  "wolfman-securit": { name: "Wolfman Security", what: "this app." },
  "wolfman-notes": { name: "Wolfman Notes", what: "your notes app." },
  "x11vnc": { name: "Screen sharing (VNC)", what: "a program that shares this computer's screen with other computers." },
  "vino-server": { name: "Screen sharing (VNC)", what: "a program that shares this computer's screen with other computers." },
  "xrdp": { name: "Remote desktop (RDP)", what: "a service that lets other computers use this computer's desktop." },
  "teamviewerd": { name: "TeamViewer", what: "remote control software. It lets someone else control this computer." },
  "anydesk": { name: "AnyDesk", what: "remote control software. It lets someone else control this computer." },
  "rustdesk": { name: "RustDesk", what: "remote control software. It lets someone else control this computer." },
  "openvpn": { name: "VPN (OpenVPN)", what: "a VPN, which sends your internet traffic through another server." },
  "wireguard": { name: "VPN (WireGuard)", what: "a VPN, which sends your internet traffic through another server." },
  "tor": { name: "Tor", what: "a program that sends traffic through the Tor network to hide where it comes from." },
};

export interface ProgramInfo {
  /** Stable key used to group connections by program. */
  key: string;
  name: string;
  what: string;
  /** False when the owner was hidden from us (another user's program, normally a system service). */
  visible: boolean;
  /** What the trusted list knows it by (its program file, else its process name); null when hidden. */
  trustId: string | null;
  /** The user marked it as known and OK. */
  trusted: boolean;
}

/** Programs the user marked as known and OK (by program file, or process name). */
let trustedIds = new Set<string>();

export function setTrustedIds(ids: string[]) {
  trustedIds = new Set(ids);
}

/** The base name of the program file of a socket's process. */
function exeBase(s: Pick<Sock, "exe">): string | null {
  return s.exe ? s.exe.split("/").pop() ?? null : null;
}

/** For scripts run by an interpreter (python3 foo.py), the script's name. */
function scriptName(cmdline: string | null): string | null {
  if (!cmdline) return null;
  const parts = cmdline.split(" ").slice(1).filter((p) => !p.startsWith("-"));
  const first = parts[0];
  return first ? first.split("/").pop() ?? null : null;
}

export function programInfo(s: Pick<Sock, "process" | "exe" | "cmdline" | "app_name" | "user" | "uid">): ProgramInfo {
  if (!s.process && s.user === "_apt") {
    // apt downloads updates under its own account, in short connections that end quickly
    return {
      key: "n:Software downloader (APT)",
      name: "Software downloader (APT)",
      what: "the system's package downloader. It fetches software updates and programs you install, from the servers of your Linux distribution.",
      visible: false,
      trustId: null,
      trusted: false,
    };
  }
  if (!s.process) {
    const sys = s.uid === 0 || s.uid < 1000;
    return {
      key: `hidden:${s.user}`,
      name: sys ? `Hidden system program (${s.user})` : `Hidden program of ${s.user}`,
      what: sys
        ? "a program that belongs to the system, not to you. Linux hides other accounts' programs from normal users. Click \"Show everything\" to see which program it is."
        : `a program run by another account (${s.user}). Click "Show everything" to see which program it is.`,
      visible: false,
      trustId: null,
      trusted: false,
    };
  }
  const trustId = s.exe ?? s.process;
  const trusted = trustedIds.has(trustId);
  const base = exeBase(s);
  const known = PROGRAMS[s.process] ?? (base ? PROGRAMS[base] : undefined);
  const key = `p:${s.process}:${s.exe ?? ""}`;
  if (known) {
    let name = known.name;
    if (/^(Node\.js|Python|Java) program$/.test(name)) {
      const script = scriptName(s.cmdline);
      if (script) name = `${name} (${script})`;
    }
    // one entry per program people know, even if it runs as several processes (claude, claude-desktop)
    return { key: `n:${name}`, name, what: known.what, visible: true, trustId, trusted };
  }
  if (s.app_name)
    return { key: `n:${s.app_name}`, name: s.app_name, what: `the program "${s.app_name}" from your application menu.`, visible: true, trustId, trusted };
  return {
    key,
    name: s.process,
    what: trusted
      ? `a program called "${s.process}"${s.exe ? ` (${s.exe})` : ""}, which you marked as trusted.`
      : `a program called "${s.process}"${s.exe ? ` (${s.exe})` : ""}. Wolfman Security doesn't know it. If you don't recognize it, search for its name online, or mark it as trusted if you know it's fine.`,
    visible: true,
    trustId,
    trusted,
  };
}

// ---------------------------------------------------------------------------------------------
// Ports

export type Risk = "low" | "medium" | "high";

interface PortEntry {
  name: string;
  what: string;
  /** How bad it is when other computers can reach this door. */
  risk: Risk;
  /** What to do about it, when reachable from other computers. */
  advice?: string;
}

/** Doors programs open on this computer ("listening"). Keyed "tcp/22", or just "22" for both. */
const SERVICE_PORTS: Record<string, PortEntry> = {
  "21": { name: "File transfer (FTP)", what: "an old way to share files that sends passwords unencrypted.", risk: "high", advice: "Turn the FTP server off unless you really need it." },
  "22": { name: "Remote login (SSH)", what: "lets someone log in to this computer from another one and control it.", risk: "high", advice: "If you never log in to this computer from another one, turn the remote login server off. If you do, allow only key logins, not passwords." },
  "23": { name: "Telnet", what: "an old, unencrypted remote login. Nobody should use it today.", risk: "high", advice: "Turn it off." },
  "25": { name: "Mail server", what: "receives email. A normal desktop doesn't need it.", risk: "medium", advice: "Make it listen only on this computer, or remove it." },
  "53": { name: "Name lookups (DNS)", what: "a service that turns website names into addresses.", risk: "low" },
  "67": { name: "Address server (DHCP)", what: "hands out network addresses, normally your router's job.", risk: "medium" },
  "68": { name: "Address helper (DHCP)", what: "receives this computer's network address from your router. Normal.", risk: "low" },
  "80": { name: "Web server", what: "a website served from this computer.", risk: "medium", advice: "If you're not running a website on purpose, find the program and stop it." },
  "111": { name: "RPC port mapper", what: "an old helper for network file sharing (NFS).", risk: "medium", advice: "Remove the rpcbind package if you don't share folders with NFS." },
  "123": { name: "Clock sync (NTP)", what: "keeps the clock correct.", risk: "low" },
  "137": { name: "Windows network names", what: "helps Windows computers find this one.", risk: "medium" },
  "138": { name: "Windows network names", what: "helps Windows computers find this one.", risk: "medium" },
  "139": { name: "Windows file sharing", what: "shares folders with Windows computers.", risk: "medium", advice: "Only keep it if you share folders on purpose, and only on networks you trust." },
  "443": { name: "Secure web server", what: "a website served from this computer.", risk: "medium" },
  "445": { name: "Windows file sharing", what: "shares folders with Windows computers.", risk: "medium", advice: "Only keep it if you share folders on purpose, and only on networks you trust." },
  "631": { name: "Printing (CUPS)", what: "the printing service.", risk: "low", advice: "Printing only needs to be open to other computers if you share your printer." },
  "1716": { name: "KDE Connect", what: "talks to your phone.", risk: "low" },
  "1900": { name: "Device discovery (UPnP)", what: "finds media players and smart TVs on your network.", risk: "medium" },
  "2049": { name: "Network file sharing (NFS)", what: "shares folders with other Linux computers.", risk: "medium" },
  "3000": { name: "Developer web server", what: "a test website, often started by programming tools.", risk: "medium", advice: "Developer servers should only listen on this computer." },
  "3306": { name: "MySQL database", what: "a database.", risk: "high", advice: "Databases should only listen on this computer (bind-address = 127.0.0.1)." },
  "3389": { name: "Remote desktop (RDP)", what: "a service that lets other computers use this desktop.", risk: "high", advice: "Turn it off unless you use it, and never let it be reached from the internet." },
  "3702": { name: "Device discovery (WS-Discovery)", what: "helps Windows find this computer on the network.", risk: "low" },
  "4713": { name: "Network sound (PulseAudio)", what: "plays sound sent from other computers.", risk: "medium" },
  "5000": { name: "Developer or media server", what: "often a test web server or AirPlay receiver.", risk: "medium" },
  "5173": { name: "Developer web server (Vite)", what: "a test website from programming tools.", risk: "medium", advice: "Developer servers should only listen on this computer." },
  "5353": { name: "Local network discovery (mDNS)", what: "lets printers, phones and other devices on your home network find each other. Normal and harmless.", risk: "low" },
  "5355": { name: "Local name lookups (LLMNR)", what: "lets nearby computers find each other by name.", risk: "low" },
  "5432": { name: "PostgreSQL database", what: "a database.", risk: "high", advice: "Databases should only listen on this computer (listen_addresses = 'localhost')." },
  "5900": { name: "Screen sharing (VNC)", what: "shares your screen with other computers.", risk: "high", advice: "Turn screen sharing off when you're not using it, and always use a password." },
  "5901": { name: "Screen sharing (VNC)", what: "shares your screen with other computers.", risk: "high", advice: "Turn screen sharing off when you're not using it." },
  "6379": { name: "Redis database", what: "a database.", risk: "high", advice: "Databases should only listen on this computer." },
  "6881": { name: "BitTorrent", what: "lets other people's computers download pieces of files from you.", risk: "medium" },
  "8000": { name: "Developer web server", what: "a test website from programming tools.", risk: "medium", advice: "Developer servers should only listen on this computer." },
  "8080": { name: "Web server (alternative)", what: "a website or web tool served from this computer.", risk: "medium", advice: "If you're not running it on purpose, find the program and stop it." },
  "8384": { name: "Syncthing settings page", what: "Syncthing's control page.", risk: "medium" },
  "9100": { name: "Printer port", what: "receives print jobs directly.", risk: "medium" },
  "17500": { name: "Dropbox LAN sync", what: "lets Dropbox copy files from other computers on your network instead of the internet.", risk: "low" },
  "21027": { name: "Syncthing discovery", what: "finds your other Syncthing devices.", risk: "low" },
  "22000": { name: "Syncthing", what: "syncs your folders with your other devices.", risk: "low" },
  "27017": { name: "MongoDB database", what: "a database.", risk: "high", advice: "Databases should only listen on this computer." },
  "42000": { name: "Warpinator", what: "receives files from other computers on your network.", risk: "low" },
  "42001": { name: "Warpinator", what: "receives files from other computers on your network.", risk: "low" },
  "51413": { name: "BitTorrent (Transmission)", what: "lets other people's computers download pieces of files from you.", risk: "medium" },
  "57621": { name: "Spotify device sync", what: "lets Spotify find your other devices on the network.", risk: "low" },
};

export function servicePort(proto: string, port: number): PortEntry | null {
  if (proto === "tcp" && port >= 1714 && port <= 1764) return SERVICE_PORTS["1716"];
  return SERVICE_PORTS[`${proto}/${port}`] ?? SERVICE_PORTS[String(port)] ?? null;
}

interface RemoteService {
  name: string;
  encrypted: boolean | null;
}

/** What kind of conversation a connection is, from the other side's port. */
const REMOTE_PORTS: Record<number, RemoteService> = {
  443: { name: "secure web (HTTPS)", encrypted: true },
  80: { name: "plain web (HTTP), not encrypted", encrypted: false },
  8080: { name: "web (HTTP), not encrypted", encrypted: false },
  53: { name: "name lookups (DNS)", encrypted: false },
  853: { name: "private name lookups (DNS over TLS)", encrypted: true },
  22: { name: "remote login (SSH)", encrypted: true },
  21: { name: "file transfer (FTP), not encrypted", encrypted: false },
  23: { name: "Telnet, not encrypted", encrypted: false },
  25: { name: "sending email", encrypted: null },
  465: { name: "sending email (secure)", encrypted: true },
  587: { name: "sending email (secure)", encrypted: true },
  110: { name: "fetching email, not encrypted", encrypted: false },
  143: { name: "reading email, not encrypted", encrypted: false },
  993: { name: "reading email (secure)", encrypted: true },
  995: { name: "fetching email (secure)", encrypted: true },
  123: { name: "clock sync (NTP)", encrypted: null },
  5228: { name: "Google notifications", encrypted: true },
  5222: { name: "chat (XMPP)", encrypted: true },
  3478: { name: "voice or video call", encrypted: true },
  19302: { name: "voice or video call", encrypted: true },
  9418: { name: "code download (git)", encrypted: false },
  1194: { name: "VPN (OpenVPN)", encrypted: true },
  51820: { name: "VPN (WireGuard)", encrypted: true },
  4070: { name: "Spotify streaming", encrypted: true },
  3389: { name: "remote desktop (RDP)", encrypted: true },
  5900: { name: "screen sharing (VNC)", encrypted: false },
  6881: { name: "file sharing (BitTorrent)", encrypted: null },
  27015: { name: "game server (Steam)", encrypted: null },
};

export function remoteService(proto: string, port: number): RemoteService {
  if (proto === "udp" && port === 443) return { name: "fast secure web (QUIC)", encrypted: true };
  return REMOTE_PORTS[port] ?? { name: `port ${port}`, encrypted: null };
}

// ---------------------------------------------------------------------------------------------
// Who is on the other end

const HOST_OWNERS: [string, string][] = [
  ["1e100.net", "Google"], ["google.com", "Google"], ["googleusercontent.com", "Google Cloud"], ["gvt1.com", "Google"],
  ["googlevideo.com", "YouTube"], ["youtube.com", "YouTube"], ["bc.googleusercontent.com", "Google Cloud"],
  ["cloudfront.net", "Amazon CloudFront"], ["amazonaws.com", "Amazon Web Services"], ["awsglobalaccelerator.com", "Amazon Web Services"], ["amazon.com", "Amazon"],
  ["akamaitechnologies.com", "Akamai"], ["akamaiedge.net", "Akamai"], ["akamai.net", "Akamai"], ["linodeusercontent.com", "Akamai (Linode)"],
  ["fastly.net", "Fastly"], ["cloudflare.com", "Cloudflare"], ["cloudflare.net", "Cloudflare"],
  ["msedge.net", "Microsoft"], ["microsoft.com", "Microsoft"], ["azure.com", "Microsoft Azure"], ["cloudapp.net", "Microsoft Azure"], ["windows.net", "Microsoft"],
  ["github.com", "GitHub"], ["githubusercontent.com", "GitHub"],
  ["mozilla.com", "Mozilla"], ["mozilla.net", "Mozilla"], ["mozilla.org", "Mozilla"], ["mozaws.net", "Mozilla"],
  ["facebook.com", "Meta (Facebook)"], ["fbcdn.net", "Meta (Facebook)"], ["whatsapp.net", "Meta (WhatsApp)"],
  ["apple.com", "Apple"], ["icloud.com", "Apple"], ["spotify.com", "Spotify"], ["spotifycdn.com", "Spotify"],
  ["discord.gg", "Discord"], ["discord.com", "Discord"], ["slack.com", "Slack"], ["zoom.us", "Zoom"],
  ["dropbox.com", "Dropbox"], ["dropboxusercontent.com", "Dropbox"], ["steampowered.com", "Valve (Steam)"], ["steamcontent.com", "Valve (Steam)"],
  ["anthropic.com", "Anthropic"], ["claude.ai", "Anthropic"],
  ["linuxmint.com", "Linux Mint"], ["debian.org", "Debian"], ["ubuntu.com", "Canonical (Ubuntu)"], ["canonical.com", "Canonical (Ubuntu)"],
  ["flathub.org", "Flathub"], ["digitalocean.com", "DigitalOcean"], ["hetzner.com", "Hetzner"], ["your-server.de", "Hetzner"],
  ["ovh.net", "OVH"], ["ovh.com", "OVH"], ["wikimedia.org", "Wikipedia"], ["twitter.com", "X (Twitter)"], ["twimg.com", "X (Twitter)"],
  ["telegram.org", "Telegram"], ["signal.org", "Signal"], ["netflix.com", "Netflix"], ["nflxvideo.net", "Netflix"],
];

/** Address blocks of large companies whose servers often have no name. */
const IP_OWNERS: [string, string][] = [
  ["160.79.104.0/23", "Anthropic"],
  ["142.250.0.0/15", "Google"], ["172.217.0.0/16", "Google"], ["216.58.192.0/19", "Google"], ["74.125.0.0/16", "Google"],
  ["108.177.0.0/17", "Google"], ["209.85.128.0/17", "Google"], ["173.194.0.0/16", "Google"], ["64.233.160.0/19", "Google"],
  ["34.64.0.0/10", "Google Cloud"], ["35.184.0.0/13", "Google Cloud"],
  ["104.16.0.0/13", "Cloudflare"], ["172.64.0.0/13", "Cloudflare"], ["162.158.0.0/15", "Cloudflare"], ["1.1.1.0/24", "Cloudflare"],
  ["151.101.0.0/16", "Fastly"], ["199.232.0.0/16", "Fastly"],
  ["140.82.112.0/20", "GitHub"], ["185.199.108.0/22", "GitHub"],
  ["157.240.0.0/16", "Meta (Facebook)"], ["31.13.24.0/21", "Meta (Facebook)"],
  ["17.0.0.0/8", "Apple"], ["13.104.0.0/14", "Microsoft"], ["20.0.0.0/11", "Microsoft Azure"],
  ["8.8.8.0/24", "Google (public DNS)"], ["9.9.9.0/24", "Quad9 (public DNS)"],
];

function ipv4ToInt(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    const v = Number(x);
    if (!Number.isInteger(v) || v < 0 || v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inCidr(ip: number, cidr: string): boolean {
  const [base, bits] = cidr.split("/");
  const b = ipv4ToInt(base);
  if (b === null) return false;
  const size = 2 ** (32 - Number(bits));
  return Math.floor(ip / size) === Math.floor(b / size);
}

/** The company running a server, from its name or address, when we can tell. */
export function ownerOf(host: string | null, ip: string): string | null {
  if (host) {
    const h = host.toLowerCase().replace(/\.$/, "");
    for (const [suffix, owner] of HOST_OWNERS) {
      if (h === suffix || h.endsWith("." + suffix)) return owner;
    }
  }
  const n = ipv4ToInt(ip);
  if (n !== null) {
    for (const [cidr, owner] of IP_OWNERS) if (inCidr(n, cidr)) return owner;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Connections

export interface Conn {
  key: string;
  program: ProgramInfo;
  proto: string;
  dir: "out" | "in";
  scope: Sock["remote_scope"];
  remote_ip: string;
  remote_port: number;
  local_port: number;
  host: string | null;
  owner: string | null;
  service: RemoteService;
  state: Sock["state"];
  /** Country the address is registered in, and the bad-server list it's on, if any. */
  country: string | null;
  bad: string | null;
  level: Level;
  /** One plain sentence. */
  sentence: string;
}

/** Turns the sockets that are talking to someone into connections, with plain explanations. */
export function connections(sockets: Sock[]): Conn[] {
  const listening = new Set(sockets.filter((s) => s.state === "listen").map((s) => `${s.proto}/${s.local_port}`));
  const out: Conn[] = [];
  for (const s of sockets) {
    if (s.state === "listen" || s.state === "closing") continue;
    if (s.remote_scope === "none") continue;
    const program = programInfo(s);
    const incoming = s.proto === "tcp" && listening.has(`tcp/${s.local_port}`) && s.remote_scope !== "loopback";
    const dir: Conn["dir"] = incoming ? "in" : "out";
    const service = incoming
      ? { name: servicePort(s.proto, s.local_port)?.name ?? `port ${s.local_port}`, encrypted: null }
      : remoteService(s.proto, s.remote_port);
    const owner = ownerOf(s.remote_host, s.remote_ip);
    const where =
      s.remote_scope === "loopback" ? "another program on this computer"
      : s.remote_scope === "lan" ? `a device on your home network (${s.remote_host ?? s.remote_ip})`
      : s.remote_scope === "multicast" ? "everyone on your home network"
      : owner ? `${owner}${s.remote_host ? ` (${s.remote_host})` : ""}`
      : s.remote_host ?? `an internet address (${s.remote_ip})`;
    let level: Level = "ok";
    let sentence: string;
    if (incoming) {
      level = s.remote_scope === "internet" ? "bad" : "warn";
      const who = s.remote_scope === "internet" ? `Someone on the internet (${s.remote_ip})` : `A device on your network (${s.remote_host ?? s.remote_ip})`;
      sentence = `${who} is connected to this computer through its "${service.name}" door (port ${s.local_port}).`;
      if (s.remote_bad) sentence += ` This address is on a public list of known bad servers (${s.remote_bad.split(":")[0]}).`;
    } else {
      sentence = `${program.name} is ${s.state === "connecting" ? "trying to reach" : "talking to"} ${where} using ${service.name}.`;
      if (s.remote_bad) {
        level = "bad";
        sentence += ` This address is on a public list of known bad servers (${s.remote_bad.split(":")[0]}).`;
      } else if (program.trusted) level = "ok";
      else if (s.remote_scope === "internet" && service.encrypted === false && s.remote_port !== 53) level = "warn";
      else if (!program.visible && s.remote_scope === "internet") level = "info";
    }
    out.push({
      key: `${s.proto}|${s.local_ip}|${s.local_port}|${s.remote_ip}|${s.remote_port}`,
      program,
      proto: s.proto,
      dir,
      scope: s.remote_scope,
      remote_ip: s.remote_ip,
      remote_port: s.remote_port,
      local_port: s.local_port,
      host: s.remote_host,
      owner,
      service,
      state: s.state,
      country: s.remote_country ?? null,
      bad: s.remote_bad ?? null,
      level,
      sentence,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Open doors (listening ports)

export interface Door {
  key: string;
  proto: string;
  port: number;
  /** Who can knock: this computer only, or other computers too. */
  reach: "local" | "network";
  /** Whether the firewall keeps other computers out: "blocked", "allowed" or "unknown". */
  firewall: "blocked" | "allowed" | "off" | "unknown";
  programs: ProgramInfo[];
  /** The process names behind it, as Linux shows them (for the fixes). */
  processes: string[];
  service: PortEntry | null;
  /** A short-lived reply channel a program opened, not a real service. */
  temporary: boolean;
  level: Level;
  headline: string;
}

function firewallFor(fw: Firewall, proto: string, port: number): Door["firewall"] {
  if (!fw.installed || fw.enabled === false) return "off";
  if (fw.enabled === null) return "unknown";
  const policy = (fw.default_incoming ?? "").toUpperCase();
  if (policy === "ACCEPT") return "allowed";
  if (fw.allowed) {
    const hit = fw.allowed.some((r) => {
      const [ports, p] = r.split("/");
      if (p && p !== proto) return false;
      if (ports.includes(":")) {
        const [a, b] = ports.split(":").map(Number);
        return port >= a && port <= b;
      }
      return Number(ports) === port;
    });
    return hit ? "allowed" : "blocked";
  }
  // without admin rights we can't read the firewall's exceptions, only its default
  return policy === "DROP" || policy === "REJECT" ? "blocked" : "unknown";
}

export function doors(sockets: Sock[], fw: Firewall): Door[] {
  const byKey = new Map<string, { proto: string; port: number; reach: Door["reach"]; socks: Sock[] }>();
  for (const s of sockets) {
    if (s.state !== "listen") continue;
    const key = `${s.proto}/${s.local_port}`;
    const reach: Door["reach"] = s.local_scope === "loopback" ? "local" : "network";
    const d = byKey.get(key) ?? { proto: s.proto, port: s.local_port, reach, socks: [] };
    if (reach === "network") d.reach = "network";
    d.socks.push(s);
    byKey.set(key, d);
  }
  const out: Door[] = [];
  for (const [key, d] of byKey) {
    const programs: ProgramInfo[] = [];
    for (const s of d.socks) {
      const p = programInfo(s);
      if (!programs.some((x) => x.key === p.key)) programs.push(p);
    }
    const service = servicePort(d.proto, d.port);
    const temporary = !service && d.proto === "udp" && d.port >= 32768;
    const firewall = d.reach === "network" ? firewallFor(fw, d.proto, d.port) : "blocked";
    let level: Level = "ok";
    let headline: string;
    const what = service?.name ?? programs[0]?.name ?? `Port ${d.port}`;
    if (d.reach === "local") {
      headline = "Only programs on this computer can use it.";
    } else if (temporary) {
      headline = "A temporary reply channel. Normal.";
      level = "ok";
    } else if (firewall === "blocked") {
      headline = "Open, but your firewall keeps other computers out.";
      level = service?.risk === "high" ? "info" : "ok";
    } else {
      // a program the user trusts, on a door Wolfman Security has no special warning for
      const trustedOnly = !service && programs.length > 0 && programs.every((p) => p.trusted);
      const risk = service?.risk ?? (trustedOnly ? "low" : "medium");
      level = risk === "high" ? "bad" : risk === "medium" ? "warn" : "info";
      headline =
        firewall === "allowed" ? "Other computers can reach it: your firewall lets them in."
        : firewall === "off" ? "Other computers can reach it: your firewall is off."
        : "Other computers may be able to reach it.";
    }
    const processes = [...new Set(d.socks.map((s) => s.process).filter((p): p is string => !!p))];
    out.push({ key, proto: d.proto, port: d.port, reach: d.reach, firewall, programs, processes, service, temporary, level, headline: `${what}: ${headline}` });
  }
  out.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level] || Number(b.reach === "network") - Number(a.reach === "network") || a.port - b.port);
  return out;
}
