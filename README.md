# Repmek Studio

An independent editor for KEMPER PROFILER products, built with **Svelte 5, Rust, and Tauri 2**. It runs on Windows, macOS and Android and talks to the PROFILER over USB MIDI.

Repmek uses only what Kemper publishes: the messages and parameter addresses in the *KEMPER PROFILER MIDI Parameter Documentation*, plus a few statements from Kemper's FAQ and support forum. That document covers the whole PROFILER family, so the same editor addresses Head, Rack, Stage and Player. See [Sources](#sources) for the list and for what each one is used for.

Independent project, not affiliated with Kemper. KEMPER and PROFILER are trademarks of their respective owners.

## Status

Version 0.3 was a rewrite on the public MIDI protocol. Version 0.4 follows revision 14.1 of the MIDI document.

| Area | Status |
| --- | --- |
| Automated tests | JavaScript and Rust test suites and a browser check against a simulated PROFILER all pass |
| Windows desktop app | Builds locally and in GitHub Actions |
| macOS desktop app | Built in GitHub Actions as a universal app; not yet run on a Mac |
| Android app | Builds for 64-bit and 32-bit ARM, Android 10 or later. In the Android emulator it starts, lists MIDI ports and exports files; it has not yet been run with a PROFILER attached |
| Hardware | The only hardware available to the project is a **PROFILER Player**. Head, Rack and Stage use the same published protocol but nobody has tried them yet |

If you own another PROFILER model, see [Testing on your hardware](#testing-on-your-hardware).

## Features

- **Editor** for 100 documented parameters across rig settings, fixed effects, input, amplifier, amplifier equalizer, cabinet and global settings, and 102 documented addresses in each of the eight effect modules.
- **Effect modules**: choose any of the 95 documented effect types. Each module address shows every name the document gives it; names that match the selected effect are listed first, and a filter narrows the view to those. The document does not say which addresses each effect type uses, so nothing is hidden by default.
- **Display text from the PROFILER**: the document gives no units, so Repmek asks the device for the text it shows for a value (the documented render request). Until an answer arrives, the 14-bit MIDI value is shown. This can be turned off under Connection.
- **Guarded edits**: an edit is sent only for a documented address and value, only when the value on screen is still the device's fresh value, and for module parameters only while the effect type is unchanged. Each edit is read back. The Rust backend repeats these checks.
- **Undo and redo**, block **A/B** comparison, and up to eight pinned **Quick controls**.
- **Slot recall** across 125 Performances of five Slots (10 banks on a Player below Level III), module on/off, Morph, Wah, Pitch and Volume pedals, tap tempo, and opening or closing the tuner.
- **Local library** of parameter snapshots with tags, collections, search, comparison, Trash, import and export. Snapshots hold parameter values only; rigs and audio profiles stay on the PROFILER.
- **Demo mode** that opens no ports and sends nothing.

## Install

Download an installer from the repository's Releases page, or from the artifacts of a **Build** workflow run.

- **Windows**: run `Repmek_<version>_x64-setup.exe`, or use the standalone `repmek.exe`. WebView2 is required and is part of Windows 11.
- **macOS**: open `Repmek_<version>_universal.dmg` and drag Repmek to Applications. The app is not signed with an Apple Developer ID, so the first launch needs a right-click → **Open**. If macOS still refuses, run `xattr -dr com.apple.quarantine /Applications/Repmek.app`.
- **Android** (10 or later): install `Repmek_<version>_android.apk`; Android asks you to allow installs from the app you opened it with. Connect the PROFILER to the phone or tablet with a USB cable or adapter, so that the Android device is the USB host.

Then choose **Connection → Scan MIDI ports**, pick the PROFILER's input and output, set its MIDI channel and model, and press **Connect PROFILER**. If nothing is received, try the other SysEx variant.

The model only sets how many slots can be recalled. On Head, Rack and Stage, slot recall addresses Performance Mode.

## Develop

Install Node.js 20.19+ (or 22.12+) and Rust, plus the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system. The Android app also needs the Android SDK and NDK, a JDK, and the Rust targets `aarch64-linux-android` and `armv7-linux-androideabi`.

```sh
npm install
npm run tauri dev        # desktop app with live reload
npm start                # browser version at http://127.0.0.1:1420 (Edge or Chrome, Web MIDI)
npm run tauri android dev                                  # Android app on a device or emulator
npm run tauri android build -- --apk --target aarch64 armv7  # Android APK
```

On Windows, `npm run desktop` and `npm run desktop:build` wrap the same commands through `tools/cargo.ps1`, which finds the Rust toolchain and Windows SDK and falls back to Rust's bundled linker when the MSVC linker is missing.

### Checks

```sh
npm test                           # model, protocol, library and workflow tests
npm run check                      # Svelte and type check
npm run test:ui                    # browser check against a simulated PROFILER (needs Edge or Chrome)
cargo test -p repmek-core          # MIDI codec, parameter table and session guards
cargo run -p repmek-core --example probe   # read-only check against a connected PROFILER
```

The protocol tests use the worked examples printed in the MIDI document as their expected bytes.

## Builds and releases

Changes go through a branch and a pull request, and are merged only when the tests pass. [CONTRIBUTING.md](CONTRIBUTING.md) has the steps.

`.github/workflows/build.yml` does the rest:

1. **Test** runs on every pull request and every push to `main`, on Linux.
2. **Package** builds the Windows installer, the macOS universal `.dmg` and the Android APK. It runs for version tags (`v*`) and for manual runs (**Actions → Build → Run workflow**), not for every push, which keeps routine checks quick.
3. **Release** runs for version tags. It publishes one release holding all three apps, and only if all three were built.

## Layout

| Path | Contents |
| --- | --- |
| `app/data/midi-spec.json` | Parameter table transcribed from the MIDI document; the single source for addresses, names and ranges |
| `app/` | Svelte interface, Web MIDI transport, library and workspace logic |
| `crates/repmek-core/` | Rust MIDI codec, parameter table checks and the device session |
| `src-tauri/` | Desktop and mobile shell; `gen/android/` is the Android project |
| `tests/`, `tools/ui-smoke.mjs` | Automated checks |

## Sources

| Source | Used for |
| --- | --- |
| *KEMPER PROFILER MIDI Parameter Documentation 14.1* (Rev. May 2026), Kemper GmbH, from Kemper's download page | Every address, parameter name, stated range, effect type and tag; the CC, NRPN and SysEx message formats; 125 Performances of five Slots |
| Kemper FAQ, "Which features are included in the PROFILER Player upgrades?" and "How to transfer Rigs…" (kemper-amps.com/faqs) | 10 banks on a Player below Level III, 125 at Level III |
| Kemper support forum, thread 64988, staff post of 22 December 2024 | Loading all 625 Slots with Bank Select LSB and a Program Change |
| Kemper support forum, thread 66332, staff post of 28 July 2025 | Program Changes never trigger Morphing |
| MIDI 1.0 specification | Bank Select LSB is controller 32 |

Three things in the code are choices made by this project rather than statements from those sources:

- A parameter is treated as a switch only when the document calls it On/Off or Enable, and gets a range only where the document states one. The document does not classify the rest, so they use the full 14-bit range with single-step buttons for parameters that turn out to be selections.
- Slots are numbered linearly, five per bank and 128 programs per Bank Select value. Kemper's posts name the mechanism but not the numbering.
- Matching parameter names to effect types is done by shared words, for ordering and filtering only.

Pages 118 (user scales) and 125 (looper and freeze) of the document are not included yet. The table records where the document marks the start of each parameter unit, but the app still reads parameters one at a time rather than with multi parameter requests.

## Testing on your hardware

Reports from every PROFILER model are welcome, and so are fixes.

1. Connect the PROFILER by USB and run `cargo run -p repmek-core --example probe`. It only sends read requests and prints what came back.
2. In the app, connect, open a block, and check that values and display text match the device.
3. Change one parameter you can easily set back, confirm the readback, and restore it.
4. Add a row to the table below with what you tried, including anything that did not answer.

Keep to the [provenance rule](AGENTS.md#provenance): a fix may rely on Kemper's published documents and on what the device does in response to documented messages, nothing else.

## Hardware checks

A parameter being in the table does not mean it was tried on a device. Each row is one check that was actually run.

| Date | Model and OS version | Host | What was checked | Result |
| --- | --- | --- | --- | --- |
| | | | _No check has been recorded yet._ | |

## Limits

- Each model supports the subset of the documented parameters that matches its features, and a Player the subset for its level. An address a device does not support stays unread; Repmek does not know in advance which ones those are.
- Rig files, profile transfer, stored-rig management, slot names, firmware information, a tuner display and network connections are outside the published MIDI protocol and are not part of this app.
- After a recall, the selected slot shown is the last one requested from Repmek, not a position reported by the device.
- The macOS build is ad-hoc signed and not notarized.
- On Android, exported libraries and workspaces are written to the app's own `Download` folder under `Android/data/dev.repmek.studio/files/`, which is reached with a file manager or over USB.

## Licence

Repmek is free for **non-commercial use** under the [PolyForm Noncommercial License 1.0.0](LICENSE): you may use, change and share it for personal, hobby, research, educational and other non-commercial purposes. Commercial use needs the author's permission. Because of that restriction it is source-available rather than open source.

Required Notice: Copyright (c) 2026 Danilo Migliarino (https://github.com/danmigdev/repmek)

The licence covers this project's code and documentation. It grants no rights to Kemper's products, documents or trademarks; KEMPER and PROFILER are named here only to say what the editor works with.
