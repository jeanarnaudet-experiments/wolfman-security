# Wolfman Security

A calm, plain-language security tool for Linux, from the makers of Wolfman Notes. It shows what your
computer says to the network and what you can do to keep it safe, in words anyone can follow.

## What it shows

- **Connections**: which programs are talking to the internet or your home network right now, who is on
  the other end (Google, Mozilla, a device at home…), whether the conversation is encrypted, and whether
  someone else started it. Connections that just ended stay visible for two minutes.
- **History**: what connected where, day by day and hour by hour, so you can look back at last night.
  Repeated connections from a program to the same place within ten minutes are one line with a count.
  Kept 30 days in `~/.local/share/com.wolfman.security/history/`, only on this computer.
- **World**: a map and list of the countries this computer talked to on a day, and which programs went
  where. Countries are where an address is registered (usually, not always, where the server stands).
- **Open Doors**: every port a program is waiting on, which program it is, whether only this computer
  or other computers too can reach it, whether the firewall stops them, and what to do about it.
- **Data Usage**: how much each program received and sent today, in the last 7 and 30 days, with a
  chart and size comparisons ("as much as 40 songs"). Counts TCP traffic while the app runs; some
  streaming and calls over UDP (QUIC) can't be counted per program by Linux.
- **Alerts**: a desktop notification when a program uses the network for the first time, or when a
  new door opens to other computers, with what it means and what to do.
- **Checkup**: firewall, updates, automatic updates, remote login (SSH), risky open doors, automatic
  login, screen lock and disk encryption, each with what it means and how to fix it, and a button that
  fixes it where that's safe (see below).

## Countries and known bad servers

Every internet address is looked up offline in public lists the app downloads once a day into
`~/.local/share/com.wolfman.security/lists/` (Settings can switch this off): countries from iptoasn.com,
known bad servers from abuse.ch Feodo Tracker, Spamhaus DROP and Emerging Threats. A connection to a listed
address turns red everywhere and raises an alert and a desktop notification. Nothing about your
connections is sent anywhere.

## Panel icon

The shield in the panel is green when all is fine, amber when something is worth a look (Checkup items,
a new open door) and red when something needs attention (a known bad server, a risky open door, an
incoming connection from the internet). Hover it to see why.

## Trusted programs

**Mark as Trusted** (on Connections, History, Alerts and Open Doors) tells Wolfman Security a program is
known and OK: it stops being flagged as unknown, raises no more alerts, and its connections count as fine.
Doors and incoming connections are still checked. Settings lists trusted programs to remove them.

## In the background

Closing the window keeps Wolfman Security watching, with a shield in the panel to open it again or
quit. Settings can make it start at login (hidden in the panel). Both can be switched off.

## Admin rights, safely

The app always runs as you. Linux hides other accounts' programs (system services) from normal users, so
by default those show up as "hidden". **Show Everything…** asks for your password with the system's own
prompt and runs a tiny read-only helper (`src-tauri/src/bin/helper.rs`) as root. The helper only reads the
socket list, the program behind each one and the firewall status; it writes nothing, takes no input, and
exits as soon as the app closes the pipe to it.

The helper must live at `/usr/local/libexec/wolfman-security/` and belong to root. The app refuses to use
it otherwise, so no other program can swap it and ask for your password in its name.

## One-click fixes

Buttons in the Checkup and on Open Doors: turn on the firewall, turn on automatic updates, turn off remote
login or allow only key logins, close a door in the firewall, turn off a known sharing service (Samba,
remote desktop, web servers…), turn on the screen lock. Each one explains what it changes and asks first.
System changes then run `wolfman-security-fix` (`src-tauri/src/bin/fix.rs`) with your password: it only
knows that short list of changes, checks every detail, and accepts no program names or commands.

## Blocking a program

**Block Internet…** on a program in Connections keeps it off the internet and the home network, also after
restarts; it can still talk to programs on the same computer. Settings lists blocked programs to allow
them again. The list is `/etc/wolfman-security/blocked.json` (only root can change it).

A small root service, `wolfman-security-guard` (`src-tauri/src/bin/guard.rs`), puts every process of a
blocked program into the control group `/sys/fs/cgroup/wolfman-blocked` as it starts, ends the connections
it already had, and keeps an nftables rule (`table inet wolfman_security`) that refuses new connections from
that group. Runners for many programs (python, java, node, wine, flatpak…) and system parts the computer
needs to stay online and updated can't be blocked. Stopping the service lifts all blocks.

## Install

```bash
scripts/install-launcher.sh
```

Builds the release version, puts the app in `~/.local/bin` with a menu entry, and installs the admin
helper, the fix helper, the blocking service (`wolfman-security-guard.service`) and the password-prompt
descriptions (this step asks for your password via sudo).
`--no-build` installs what is already built; `--uninstall` removes everything.

## Develop

```bash
npm install
npm run tauri dev     # the desktop app
npm run dev           # the screens in a browser, with example data
npm test              # TypeScript tests
cd src-tauri && cargo test
```

Stack: Tauri 2, Rust (`src-tauri`), Vite + TypeScript without a framework, same look, themes and accent
colours as Wolfman Notes.
