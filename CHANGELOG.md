# Changelog

All notable changes to **AI Desk** are documented in this file.

## [0.3.1] - 2026-12-25

### Fixed (P0 — Stability, Cloud-First Reliability & Security)
- **Dark Mode Writable Composer Contrast (`P0-1`)**: Fixed `Composer.tsx` missing `dark:focus-within:bg-zinc-900` in `受控可写` / `自动执行` mode, preventing the dark-mode input box from turning pure white on focus.
- **Google Drive Picker Instant Open & Accelerator (`P0-2`)**:
  - Added disk-persisted directory cache (`cloud-tree-cache.json`) with 12-minute stale-while-revalidate refresh and in-flight deduplication so `WorkspacePickerModal` opens immediately instead of stalling for 30s+ on Google's shared rclone `client_id` rate-limit.
  - Added an 18s UI timeout guard with an explicit **「立即重试」** action and an optional collapsible **「云端提速设置」** form to configure a dedicated free Google OAuth `client_id` / `client_secret` locally in `rclone.conf`.
- **Cloud-First Local Cache Auto Sync-Back (`P0-3`)**:
  - After writable turns in `gdrive://` workspaces (both AGY ACP and non-AGY engines), AI Desk now diffs `cloud-cache/_workspace` changes, enforces upload blocking, checks remote SHA-256 to rename conflicting writes as `*-conflict-<timestamp>.*`, retries twice on transient failures, and emits a visible step receipt card.
  - Verified SHA-256 parity (`mirrorSha256Match`) when mirroring saved cloud drafts to the local mirror directory.
- **Strict Large Binary / Archive Cloud Upload Guard (`P0-4`)**:
  - Expanded blocked extensions to `.mph`, `.mphbin`, `.p2sav`, `.p3sav`, `.sav`, `.exe`, `.msi`, `.dmg`, `.zip`, `.7z`, `.rar`, `.tar`, `.gz`, `.bz2`, `.xz`, `.class`, `.iso`, `.bin`, `.dll`, `.so`, `.dylib` and added a hard `10 MiB` per-file upload cap across both draft attachments and `_workspace` sync-back.
- **Graceful Post-Restart AGY Session Continuity (`P0-5`)**:
  - When `agy acp` `session/resume` expires across restarts, AI Desk automatically falls back to a fresh ACP session injected with recent conversation context and displays a recovery step notice rather than failing the turn.
- **Local HTTP Backend Token Auth & Strict CORS (`P0-6`)**:
  - Generated a per-boot random `X-AiDesk-Token` injected into same-origin `index.html`, removed wildcard `*` / `null` CORS fallback, and enforced token validation on all mutating/exec `POST /api/*` routes and sensitive `GET` routes while keeping `GET /api/health` public without leaking secrets.

### Added (P1 — AGY Desktop & Codex Experience Parity)
- **Codex-Style Project Folders Sidebar (`项目文件夹`)**: Groups conversations into collapsible project folders for both Google Drive (`gdrive://...`) cloud workspaces and local directories (`projects.json` synced across Electron & Web), with hover `+` quick new thread inside a project, `项目 / 时间线` view toggle, **「添加项目」** picker, and Codex-style right-click / `···` menu (**置顶项目** / **重命名显示名** / **项目规则设置** / **移至分区** / **打开目录** / **一键归档项目聊天** / **移除项目**).
- **Clickable `file:///` Markdown Links (`P1-1`)**: `file:///` links (including `#L10-L20` anchors) now safely reveal/select the target file in Explorer/Finder without executing binaries.
- **Native AGY Slash Command Discovery (`P1-2`)**: Surfaces official AGY commands (`/goal`, `/plan`, `/compact`, `/schedule`, `/boost`, `/grill-me`, `/learn`, `/teamwork`, plus dynamic ACP `available_commands_update`) in the `/` popup.
- **Live Plan Checklist Card (`P1-3`)**: Renders ACP `plan` updates (`pending` / `in_progress` / `completed`) live above message output in `ChatPane`.
- **Per-Message Actual Model Badge (`P1-4`)**: Displays the actual invoked model (including Gemini API 429/503 automatic fallback to `gemini-3.5-flash-lite`) next to the assistant header.
- **Unlimited Cloud Folder Drill-Down & Honest Cloud Banner (`P1-5`)**: `FilesTab` now supports clickable cloud folder navigation with breadcrumb trails (`depth=1` fast fetch), and `Composer` displays an accurate cloud auto-sync banner instead of claiming local checkpoints on `gdrive://` workspaces.
- **Rolling Runtime Logs & Web Local Asset Preview (`P1-6`)**: Added 2 MB redacted rolling log (`<dataRoot>/logs/runtime.log`) with a one-click **「运行日志」** button in `CliDoctorModal`, and registered active local workspaces in `localServer.cjs` to eliminate Web `/api/asset` `403` errors.
- **Thread Archiving, Tags & Multi-Client Safe Persistence (`P1-7`)**: Added **「归档」** filter + archive/tag controls in `Sidebar`, and upgraded `store.saveThreads()` with `updatedAt` merge + explicit `deletedIds` + `threads.backup.json` safety backup.

### Known Official Protocol Boundaries (Cannot Achieve 100% Parity Over Public ACP)
- Official AGY Desktop private internal UI RPCs (built-in Artifact Approve/Comment bar, `/swarm` multi-worker shared board UI, background `schedule` cron push when idle, and host-managed subagent cards) are not exposed by the public `agy acp` JSON-RPC 2.0 specification. AI Desk provides transparent equivalents via native ACP approval cards, interactive Artifact sandbox preview, `/goal`/`/plan` command passthrough, and Multi-AI Arena.

### Deferred (P2)
- Multi-tab side-by-side conversation view & fine-grained folder tree drag-and-drop.
- Background scheduled automation wakeup daemon outside active chat turns.

## [0.3.0] - 2026-12-25
- Cloud-First Google Drive (`rclone` OAuth) default workspace with switchable local workspaces & local draft mirroring.
- Persistent interactive `agy acp` engine replacing headless `-p` mode; cross-platform system proxy auto-bridge.
- Performance & architecture overhaul: RAF streaming delta batching, `React.memo` static Markdown plugins, single-instance lock, clean child-process shutdown, and UI de-bloating.
