# Wolfman Security

A calm, plain-language security tool for Linux, from the makers of Wolfman Notes. It shows what your
computer says to the network and what you can do to keep it safe, in words anyone can follow.

## What it shows

- **Connections**: which programs are talking to the internet or your home network right now, who is on
  the other end (Google, Mozilla, a device at home…), whether the conversation is encrypted, and whether
  someone else started it. Connections that just ended stay visible for two minutes.
- **Open Doors**: every port a program is waiting on, which program it is, whether only this computer
  or other computers too can reach it, whether the firewall stops them, and what to do about it.
- **Data Usage**: how much each program received and sent today, in the last 7 and 30 days, with a
  chart and everyday comparisons ("about 40 songs"). Counts TCP traffic while the app runs; some
  streaming and calls over UDP (QUIC) can't be counted per program by Linux.
- **Alerts**: a desktop notification when a program uses the network for the first time, or when a
  new door opens to other computers, with what it means and what to do.
- **Checkup**: firewall, updates, automatic updates, remote login (SSH), risky open doors, automatic
  login, screen lock and disk encryption, each with what it means and how to fix it.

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

Fixes that change the system (for now only "Turn On Firewall") always explain what they do and ask first.

## Install

```bash
scripts/install-launcher.sh
```

Builds the release version, puts the app in `~/.local/bin` with a menu entry, and installs the admin
helper plus its password-prompt description (this step asks for your password via sudo).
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
