# Changelog

## [1.4.0] - 2026-12-18

This release also ships every change of 1.3.0, which was tagged but never published.

### Added

- **IDE file icon theme integration**: the commit details file list (tree and list modes) and the Staging Area now show the exact file and folder icons of the File Icon Theme active in VS Code / Antigravity, including distinct open/closed folder icons.
- Supports both image-based themes (Material Icon Theme, VSCode Icons, ...) and font-glyph themes (Seti), with automatic Light / Dark / High Contrast variants.
- Live hot-reload: switching the icon theme, the colour theme, or installing/removing icon extensions updates the icons without reopening the graph.
- Zero bundle growth: no icons are packaged; the webview is granted read access to the active icon theme extension folder only, plus a local-only `font-src` CSP rule.
- Icon lookups are coalesced into a single `icons.resolve` RPC per render and cached per session; folder expand/collapse needs no extra request.

### Changed

- File icons keep their full theme colours; only deleted files are dimmed to 65%. A monochrome fallback icon is shown when the IDE has icons turned off or an icon image is missing.

## [1.3.0] - 2026-12-18 (not published)

### Added

- **Git SHA-256 repository support**: repositories created with `extensions.objectformat = sha256` (64-character commit hashes) now load their full commit graph, branch filtering, Topological/Date ordering, commit details, diffs and hash search.
- **3-level resilient storage cascade** in the F# core: memory-mapped `commit-graph` (SHA-1 & SHA-256) → in-process LibGit2 → new read-only `GitCliReader` (`git rev-list --topo-order --timestamp --parents`) fallback when LibGit2 cannot open the repository (SHA-256, `reftable`, ...).
- The VS Code `git.path` setting is now forwarded to the core engine (optional `gitPath` key in the `InitializeRepo` MessagePack frame, backward compatible).
- **Graph load error card**: failures while loading the commit graph now show a Cyber-Lab error frame with a clear English message and a **Retry** button instead of a silent empty table.

### Fixed

- `commit-graph` parser now validates the header (format version, hash version, split `commit-graph-chain` files) and decodes the 30-bit generation number and 34-bit commit time correctly.
- `git_repository_open` failures other than `GIT_ENOTFOUND` are reported as native library errors instead of "repository not found".
- Commit metadata queries are split into batches of 150 hashes (with a `--` terminator) to stay well below the Windows command-line length limit for 64-character hashes.

## [1.2.1] - 2026-11-05

### Fixed

- **Commit UI & Typing Experience**: Removed intrusive global keyboard shortcuts (`Space`, `Alt + W`, `Ctrl + Space` from the radial command hub) that interfered with text entry in the Commit Composer header and description. Typing commit messages, spaces, and search queries is now completely smooth and interruption-free.

## [1.1.0] - 2026-10-16

### Added

- **Phase 3.1 — Staging Area & Commit Composer**: a new Cyber-Lab styled staging workflow with a 4-corner rivet frame (`CornerCrossFrame`), neon status badges (Added/Modified/Deleted/Renamed/Untracked), hover-to-reveal row actions, and a `DiscardConfirmModal` safety dialog.
- **Commit Composer** with title/description fields, a 50-character title counter, amend & GPG-sign options, and `Ctrl/Cmd + Enter` submit shortcut.
- **Backend Git mutation layer** (`GitCliMutator`): stage / unstage / discard / commit operations routed through the native Git CLI with `--` path separators, plus a Git version probe and `git restore` fallback for Git < 2.23.
- **`workspaceStatus` parser**: `git status --porcelain=v2 -z` NUL-delimited state machine producing `WorkspaceStatusResult` with branch header and file records.
- **DAG click integration**: the `UNCOMMITTED_CHANGES` row now opens the staging panel, with geometric invariance guarantees for existing DAG layout.
- **Watcher debounce (150ms)** with RPC sync to the webview.

## [1.0.0] - 2026-10-05

### Added

- Native F# Ahead-Of-Time (Native AOT) core engine (`f-gitgraph-core`) for ultra-high-speed DAG computation.
- Full cross-platform support for **Windows (x64, arm64)**, **Linux (x64, arm64)**, and **macOS (Apple Silicon arm64, Intel x64)**.
- Automated file permission resolution (`chmod +x`) on Unix platforms for seamless zero-config startup.
- Memory-mapped `commit-graph` binary parser and in-process LibGit2 C-binding fallback.
- Binary MessagePack streaming IPC daemon via standard I/O (zero TCP/HTTP overhead).
- Modern Preact UI with hexagon SVG commit nodes, neon ambient glow, branch filtering, commit detail inspector, and 5x avatar zoom preview.
- Safe Git write operations (merge, branch, checkout, tag, commit actions) routed directly through native Git CLI (preserving SSH, GPG signing, and Git Credential Manager).
- Automated multi-platform CI/CD build matrix and VSIX release pipeline.

## [0.6.0] - 2026-08-25

### Added

- View for repositories without commits
- Faster tab restoration by retaining the webview context

### Changed

- Migrate the webview to Preact
- Improve long branch name display and emphasize the checked-out branch
- Deprecate the `fetchAvatars` setting

### Fixed

- Handle root commit actions correctly
- Avoid reloading a retained panel when it is restored
- Make repository watcher muting safe

## [0.5.0] - 2026-07-24

### Added

- Git Graph button in the Source Control view title
- Centralized logging with a dedicated "Git Graph" output channel

### Changed

- Optimize extension initialization logic
- Replace the "Locate HEAD" button with a highlighted HEAD commit row in the graph
- Status bar: add icons for the active and watching states
- Simplify localization to use English-string keys extracted with @vscode/l10n-dev

### Fixed

- Native browser context menu appearing over the graph in browser-based VS Code (vscode.dev / Codespaces)
- Header layout quirks around the refresh button

## [0.4.0] - 2026-04-10

### Added

- Full internationalization (i18n) support with multiple languages
- Language support: English (default), Simplified Chinese (简体中文), Traditional Chinese (繁體中文)

### Fixed

- Escape HTML in git output before rendering

## [0.3.0] - 2026-03-26

### Added

- Introduce gitClient based on simple-git
- Added a button to locate HEAD in the graph

### Changed

- Extract webview bridge
- Extract webview lifecycle

## [0.2.0] - 2026-03-17

### Added

- Add initial test suite and CI configuration

### Fixed

- Remove information message

## [0.1.1] - 2026-02-23

### Changed

- Migrate build system to esbuild and upgrade dependencies
- Add oxlint linter and oxfmt formatter

## [0.1.0] - 2026-02-18

Initial release

[Unreleased]: https://github.com/thatislg/f-gitgraph/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/thatislg/f-gitgraph/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/thatislg/f-gitgraph/compare/v0.6.0...v1.0.0
[0.6.0]: https://github.com/thatislg/f-gitgraph/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/thatislg/f-gitgraph/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/thatislg/f-gitgraph/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/thatislg/f-gitgraph/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/thatislg/f-gitgraph/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/thatislg/f-gitgraph/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/thatislg/f-gitgraph/releases/tag/v0.1.0
