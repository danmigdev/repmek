# Project language

Use English for all work on this project: conversation, interface text, errors,
documentation, code comments, test descriptions, and generated reports.

# Workflow

Never commit to `main` directly. Every change follows these steps:

1. Work on a branch and open a pull request.
2. Merge only after the tests pass: `npm test`, `npm run check`,
   `cargo test -p repmek-core`, and the **Test** job on the pull request.
3. After the merge, a release is made by raising the version in `package.json`,
   `Cargo.toml` and `src-tauri/tauri.conf.json` (through a pull request like
   any other change) and pushing the tag `v<version>` on `main`.
4. Every release ships the Windows, Android and macOS apps together. The
   workflow publishes a release only when all three were built; do not publish
   a partial release by hand.

Follow this whether or not GitHub enforces it. `.githooks/pre-push` blocks direct
pushes to `main`; enable it with `git config core.hooksPath .githooks`. Details
are in `CONTRIBUTING.md`.

# Licence

Repmek is under the PolyForm Noncommercial License 1.0.0. Do not add code or
assets whose licence forbids that, and do not change the licence or describe
the project as open source.

# Scope

Repmek targets the whole KEMPER PROFILER family (Head, Rack, Stage, Player), not
one model. Keep names, texts and code model-neutral, and keep Kemper's product
names out of the app's own name; model differences belong in
`deviceModels` in `app/model.js`. The only hardware available to the maintainer
is a PROFILER Player, so say plainly that other models are untested rather than
implying coverage.

# Provenance

Repmek is built only from what Kemper publishes. Every address, message format,
parameter name, range, and device behaviour in the code must be traceable to a
public Kemper source (the MIDI Parameter Documentation, manuals, FAQ, or staff
posts on the support forum) or to the MIDI standard, and listed under "Sources"
in the README.

Do not analyse Kemper software, its files, or its USB or network traffic, and
do not add anything learned that way. Do not add research notes, captures, or
tools for such analysis to this repository. When a public source does not state
something, leave it out or mark it in the README as this project's own choice.

`app/data/midi-spec.json` is the single parameter table. Change it only to
match the public document, and record the document revision in its `source`.

# Typography

Maintain the enlarged UI typography consistently across screens, controls,
helper text, menus, dialogs, and responsive layouts.

# Hardware verification

Keep demo data clearly separate from a live session. Edits require fresh device
responses and must be validated by the Rust backend as well as the interface.
Do not claim that a parameter or effect type was tested on hardware solely
because it is in the parameter table. Record actual hardware tests under
"Hardware checks" in the README, with the model they were run on, and restore
any temporary test changes.
