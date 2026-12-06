# Contributing

Repmek is an independent editor for KEMPER PROFILER products. Contributions are
welcome, especially test reports and fixes from owners of models other than the
PROFILER Player, which is the only hardware the maintainer has.

## Ground rules

- **Public sources only.** Everything in the code must be traceable to what
  Kemper publishes or to the MIDI standard. Read the "Provenance" section of
  [AGENTS.md](AGENTS.md) before you start, and add any new source to the
  "Sources" table in the README. Do not analyse Kemper software or its traffic,
  and do not contribute anything learned that way.
- **Model-neutral.** The editor serves the whole PROFILER family. Model
  differences go in `deviceModels` in `app/model.js`.
- **English** for code, comments, texts and documentation.
- **Licence.** Repmek is under the [PolyForm Noncommercial License 1.0.0](LICENSE).
  By contributing you agree that your contribution is licensed under the same
  terms.

## How a change gets in

1. Create a branch; never commit to `main`.
   Run `git config core.hooksPath .githooks` once so a direct push to `main`
   is refused locally.
2. Make the change and run the checks:

   ```sh
   npm test
   npm run check
   npm run test:ui                # needs Edge or Chrome
   cargo test -p repmek-core
   ```
3. Open a pull request. The **Test** job must pass before it is merged.
4. If you tried the change on a device, add a row to "Hardware checks" in the
   README with the model, its OS version and what you checked. Say so plainly
   if you could not test on hardware.

## Releases

A release is cut from `main` after the changes for it are merged.

1. Raise the version in `package.json`, `Cargo.toml` and
   `src-tauri/tauri.conf.json` through a pull request.
   `node tools/check-version.mjs` confirms the three agree.
2. After that pull request is merged, tag the merge commit: `git tag v<version>`
   and `git push origin v<version>`.
3. The **Build** workflow tests the tag, builds the Windows installer, the
   Android APK and the macOS disk image, and publishes them as one release.
   If any of the three fails, no release is published.

A manual run of the workflow (**Actions → Build → Run workflow**) builds the same
three apps from any branch without releasing them.

### Android signing

Android only installs an update when it is signed with the same key as the
installed app, so releases are signed with one long-lived key that is not in
the repository. The workflow reads it from three repository secrets:
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`.
For a signed local build, put a `keystore.properties` file in
`src-tauri/gen/android/` with `storeFile`, `password` and `keyAlias`; the file
is ignored by git.
