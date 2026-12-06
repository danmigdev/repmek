# Public-protocol rebuild, macOS and Android builds, and release pipeline

Started 2026-12-06 for version 0.3.0.

## Goals

1. The editor uses only what Kemper publishes. Every address, message format,
   name and range is traceable to a public source listed in the README.
2. A macOS desktop build alongside the Windows one.
3. A GitHub Actions pipeline that tests every push and builds installers for
   both systems.

4. The editor serves the whole KEMPER PROFILER family, not only the Player.
   Only a Player is available for hardware checks; other models are untested.

5. An Android app, released together with the Windows and macOS apps.
6. Changes reach `main` only through a branch and a pull request whose tests
   passed; a release is a version tag on `main`.

## Provenance rule

A constant, address, name, range, or behaviour belongs in the code only if it is
one of:

- **Public:** stated in a Kemper publication (MIDI Parameter Documentation,
  FAQ, staff posts on the support forum) or in the MIDI standard.
- **Original:** project work that encodes no device knowledge (interface,
  library, snapshots, workspace, appearance).

Where a public source does not state something, it is left out or listed in the
README as this project's own choice. The rule is recorded in `AGENTS.md`.

## Steps

- [x] Obtain the public MIDI Parameter Documentation (revision 13, June 2025)
      and transcribe its parameter list into `app/data/midi-spec.json`.
- [x] Cross-check the transcription against the document text: every address
      on the included pages and all 95 effect types match.
- [x] Confirm the Player-specific facts against Kemper's FAQ and forum posts
      (bank counts per level, Bank Select LSB with Program Change).
- [x] Interface model, Web MIDI transport and editor screens on the table.
- [x] Rust core: MIDI codec, table checks, USB MIDI session with edit guards.
- [x] Display text through the documented render request.
- [x] Tests: JavaScript, Rust, and a browser check against a simulated Player.
- [x] macOS: bundle settings, ad-hoc signing, universal build in CI.
- [x] GitHub workflow: test on push, package on tags and manual runs, draft
      release on tags.
- [x] README and project instructions.
- [x] Model-neutral naming; model selector that sets the number of banks
      (125 Performances, or 10 on a Player below Level III).
- [x] macOS packaging confirmed on GitHub (universal `.dmg`, first run).
- [x] Android project (`src-tauri/gen/android`), USB MIDI features in the
      manifest, minimum Android 10 for the MIDI library, optional release signing.
- [x] Workflow: Android job, release only when all three apps built, tag must
      match the version, runs on main and tags are never cancelled.
- [x] Branch and release rules in `AGENTS.md` and `CONTRIBUTING.md`; pre-push
      guard against direct pushes to `main`.
- [x] Windows, macOS and Android packaging confirmed on GitHub (manual run on
      the `android-release` branch).
- [x] Tauri updated to 2.13: earlier versions did not initialise the Android
      context the MIDI library needs, so listing ports failed on Android.
      Confirmed in the emulator after the update.
- [x] Android release signing key created (kept outside the repository) and
      stored as repository secrets; a signed APK was produced by the workflow.
- [x] Licence: PolyForm Noncommercial 1.0.0.
- [x] Parameter table updated to revision 14.1 (May 2026) for version 0.4.0:
      two cabinet parameters added, ranges for interval and key parameters,
      changed module names, and parameter-unit markers. Cross-checked against
      the document text.
- [ ] Read-only hardware check with the rebuilt core, recorded in the README
      (no device was connected when this was attempted on 2026-12-06).

## Decisions

- Installers are built on tags and manual runs only, to limit macOS runner cost.
- The macOS app is a universal binary, ad-hoc signed, not notarized.
- A parameter is a switch only where the document says On/Off or Enable, and
  has a range only where the document states one.
- Pages 118 and 125 of the document are left for a later version.
- App identifier is `dev.repmek.studio`; device captures are stored with
  source `device` (the earlier `player` value is still read).
- The library moved to a new storage key; an earlier library is read without
  being changed, keeping only values for documented addresses.

## Open points

- The macOS build has not been run on a Mac.
- The Android app has not been run with a PROFILER attached.
- The branch rule relies on the project instructions and a local hook wherever
  GitHub branch protection is not in force.
- Which documented addresses each Player level answers is unknown until tried.
