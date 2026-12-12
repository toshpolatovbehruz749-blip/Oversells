# Oversells — Architecture and Roadmap

Oversells is an online LaTeX editor (in the spirit of Overleaf) built for
educators and educational publishers, with first-class support for Uzbek
(Latin and Cyrillic) textbooks and mathematical content.

This document describes the target architecture for all phases, the details of
Phase 1 (MVP), and the decisions taken along the way.

---

## 1. Architecture overview

Production layout (Phase 4, `docker-compose.prod.yml`). For local work the
same services run without Caddy (`docker-compose.yml`), and the app can also
compile in-process (`COMPILE_MODE=inline`, Phases 1–3 style).

```mermaid
flowchart LR
  subgraph Browser
    UI[React SPA<br/>Vite + CodeMirror 6 + PDF.js<br/>i18n: uz / ru / en]
    YC[Y.Doc per open file<br/>y-websocket provider]
    SW[Spell-check web worker<br/>nspell + Hunspell dictionaries]
  end

  CADDY[Caddy<br/>HTTPS, HSTS]

  subgraph Apps["app instances (Node.js 22, Fastify) × N — no Docker socket"]
    API[REST API /api/*<br/>auth, projects, files, SyncTeX,<br/>AI, admin, /api/ready, /metrics]
    WS[WebSocket /api/collab/:project/:file]
    DM[DocManager<br/>one Y.Doc per text file]
  end

  REDIS[(Redis<br/>doc pub/sub, rate limits)]
  DB[(PostgreSQL<br/>data, Yjs updates,<br/>compile queue)]
  S3[(MinIO / S3<br/>files, versions, PDFs)]
  CLAUDE[[Claude API<br/>only when AI_ENABLED]]

  subgraph Workers["compile workers × M"]
    CW[CompileWorker<br/>SKIP LOCKED + heartbeats]
  end
  DOCKER[[Docker Engine]]
  subgraph Job["job container (one per compile)"]
    TL[TeX Live 2023 + latexmk<br/>no network, ro rootfs]
  end

  UI -- HTTPS --> CADDY --> API
  YC <-- WSS --> CADDY <--> WS --> DM
  DM <-- updates, awareness, flush --> REDIS
  DM -- updates + snapshots --> DB
  DM -- text mirror --> S3
  API --> DB
  API --> S3
  API -- explain / fix / exercises / TikZ --> CLAUDE
  API -- INSERT job + NOTIFY --> DB
  CW -- claim job / NOTIFY done --> DB
  CW -- sources / outputs --> S3
  CW --> DOCKER --> Job
```

### Components

| Component | Technology | Responsibility |
|---|---|---|
| Web client | React 19, Vite, CodeMirror 6 (`stex` mode), pdfjs-dist, i18next, nspell (web worker) | Project list, editor, file tree, PDF preview with SyncTeX, error panel with AI help, spell checking, admin page |
| API server (app) | Node.js 22, Fastify 5, Zod, Yjs, pino | REST API, WebSocket collaboration, validation, serving the built SPA; stateless apart from loaded documents, so it scales horizontally |
| Compile worker | Same image, `worker` command | Takes queued jobs from PostgreSQL, runs the sandbox, stores outputs, renders template previews; the only container with the Docker socket |
| Database | PostgreSQL 16 via Prisma 6 | All metadata, Yjs update log, compile queue (`FOR UPDATE SKIP LOCKED`, LISTEN/NOTIFY) |
| Storage | `Storage` interface; `LocalDiskStorage` and `S3Storage` (MinIO, AWS S3) | File contents, version snapshots, compile outputs (PDF, log, SyncTeX), template previews |
| Redis | `ioredis` | Live documents across app instances (pub/sub), shared rate-limit counters |
| Reverse proxy | Caddy 2 | HTTPS (Let's Encrypt), HSTS, load balancing over app instances, WebSockets |
| AI | Claude API (`@anthropic-ai/sdk`) | Optional; off unless `AI_ENABLED=true` |
| Compiler | Docker image `oversells-texlive` (Ubuntu 24.04, TeX Live 2023) | Runs latexmk inside a locked-down, throw-away container per job |
| Shared package | `@oversells/shared` (TypeScript) | DTO types, path validation and file-name sanitising shared by client and server |

---

## 2. Data model (Phases 1–2)

```mermaid
erDiagram
  User ||--o{ Project : owns
  User ||--o{ Session : has
  User ||--o{ PasswordResetToken : has
  Project ||--o{ ShareLink : "shared via"
  Project ||--o{ ProjectFile : contains
  Project ||--o{ CompileJob : has
  User {
    string id PK
    string email UK "lower-cased"
    string name
    string passwordHash "argon2id, or ! = no password"
  }
  Session {
    string id PK "sha256(cookie token)"
    string userId FK
    datetime expiresAt
  }
  PasswordResetToken {
    string id PK "sha256(e-mailed token)"
    string userId FK
    datetime expiresAt
    datetime usedAt
  }
  ShareLink {
    string id PK
    string projectId FK
    string token UK "192-bit random"
    enum role "viewer | editor"
    string createdById FK
    datetime revokedAt
  }
  Project {
    string id PK "cuid"
    string name
    enum compiler "pdflatex | xelatex | lualatex"
    string mainFile "e.g. main.tex"
    string ownerId FK
    datetime createdAt
    datetime updatedAt
  }
  ProjectFile {
    string id PK
    string projectId FK
    string path "unique per project, e.g. chapters/ch1.tex"
    enum kind "text | binary"
    int size
    string mimeType
    string storageKey "projects/<pid>/files/<fid>"
    datetime createdAt
    datetime updatedAt
  }
  CompileJob {
    string id PK
    string projectId FK
    enum status "queued | running | success | failed | timeout | error"
    enum compiler
    string mainFile
    datetime createdAt
    datetime startedAt
    datetime finishedAt
    int durationMs
    int exitCode
    json entries "parsed LogEntry[]"
    string errorMessage
    string pdfKey
    string logKey
  }
```

* File **contents** never live in the database; the database stores metadata
  and a `storageKey`. Renaming or moving a file is a metadata-only update.
* Folders are implicit (derived from file paths). Empty folders exist only in
  the client until a file is created inside them.
* Templates are not in the database: they are directories under
  `apps/server/templates/<name>/` with a `template.json` (localized title and
  description, compiler, main file). Their preview PNGs are cached in storage
  under `templates/<name>/<content-hash>.png`.
* Phase 3 adds (see `apps/server/prisma/schema.prisma`):
  * `DocUpdate` — Yjs updates of a text file in order; `snapshot=true` rows
    hold a compacted full state that replaced all earlier rows;
  * `Version` — project version (`auto` / `named` / `restore`), with the text
    of all text files as JSON in storage (`projects/<pid>/versions/<vid>.json`);
  * `Comment` — thread root (anchors = encoded Yjs relative positions, quote)
    or reply (`parentId`); `resolvedAt`;
  * `SharedProjectAccess` — "shared with me" (user × share link), deleted when
    the link is revoked.
* Phase 4 adds:
  * `CompileJob.synctexKey` (stored `main.synctex.gz`), and for the queue
    `workerId`, `heartbeatAt`, `attempts`; a partial unique index allows one
    `queued`/`running` job per project; `CompileWorker` lists running workers;
  * `Project.spellLanguage` (`off`, `uz-latn`, `uz-cyrl`, `ru`, `en`) and
    `UserWord` (personal dictionary);
  * `User.role` (`user`/`admin`), `blockedAt`, and per-user overrides
    `maxProjects`, `storageQuotaBytes`, `aiDailyLimit` (null = server default);
  * `AiRequest` — one row per AI request (kind, tokens), for the daily quota
    and statistics.

---

## 3. API (Phases 1–3)

All endpoints are under `/api`. Errors use one shape:
`{ "error": { "code": "file_exists", "message": "..." } }` — the client
translates `code` into the UI language.

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Liveness + whether the compiler image is available |
| GET | `/api/auth/me` | Current user (`{ user: null }` if logged out); issues the CSRF cookie |
| POST | `/api/auth/register` | `{ email, password, name? }` → creates account and session (rate limited) |
| POST | `/api/auth/login` | `{ email, password }` → session cookie (rate limited) |
| POST | `/api/auth/logout` | Ends the session |
| POST | `/api/auth/password-reset/request` | `{ email, lang? }` → e-mails a reset link; always `{ ok: true }` (rate limited) |
| POST | `/api/auth/password-reset/confirm` | `{ token, password }` → new password, all sessions ended (rate limited) |
| GET | `/api/templates` | Template gallery (localized titles/descriptions) |
| GET | `/api/templates/:name/preview.png` | First page of the compiled template |
| GET | `/api/share/:token` | Resolve a share link → `{ projectId, projectName, linkRole, role }` |
| GET | `/api/projects` | The caller's own projects (most recently updated first) — login required |
| POST | `/api/projects` | Create project `{ name, template?, compiler? }` — login required |
| GET | `/api/projects/:id` | Project with its file list and the caller's `access` (`owner`/`editor`/`viewer`) |
| PATCH | `/api/projects/:id` | Rename (owner) / change compiler or main file (editor) |
| DELETE | `/api/projects/:id` | Delete project, its files and outputs (owner) |
| GET | `/api/projects/:id/download.zip` | Download the project sources as ZIP |
| GET | `/api/projects/:id/share-links` | Active share links (owner) |
| POST | `/api/projects/:id/share-links` | Create a link `{ role: "viewer" \| "editor" }` (owner) |
| DELETE | `/api/projects/:id/share-links/:linkId` | Revoke a link (owner) |
| POST | `/api/projects/:id/files` | Create a text file `{ path, content? }` |
| POST | `/api/projects/:id/upload?folder=&overwrite=` | Multipart upload (one or more files) |
| GET | `/api/projects/:id/files/:fileId` | Raw file content |
| PUT | `/api/projects/:id/files/:fileId/content` | Save text content `{ content }` (auto-save) |
| PATCH | `/api/projects/:id/files/:fileId` | Rename / move `{ path }` |
| DELETE | `/api/projects/:id/files/:fileId` | Delete file |
| POST | `/api/projects/:id/folders/rename` | Rename / move a folder `{ from, to }` |
| DELETE | `/api/projects/:id/folders?path=` | Delete a folder and everything in it |
| POST | `/api/projects/:id/compile` | Start a compile (`{ wait?: boolean }`); returns the job (202, or 200 when `wait`) |
| GET | `/api/projects/:id/compile/latest` | Latest compile job (`{ job: null }` if never compiled) |
| GET | `/api/projects/:id/compile/:jobId` | Job status, parsed errors/warnings |
| GET | `/api/projects/:id/compile/:jobId/output.pdf` | PDF (`?download=1` for attachment) |
| GET | `/api/projects/:id/compile/:jobId/output.log` | Raw LaTeX log + latexmk output |
| WS | `/api/collab/:id/:fileId[?share=]` | Real-time editing of one text file (y-websocket protocol); viewers read-only |
| GET | `/api/projects/shared` | Projects the user opened through share links ("shared with me") |
| GET | `/api/projects/:id/comments[?fileId=]` | Comment threads with replies and current range (read) |
| POST | `/api/projects/:id/comments` | Start a thread `{ fileId, anchorStart, anchorEnd, body }` (write) |
| POST | `/api/projects/:id/comments/:commentId/replies` | Reply `{ body }` (write) |
| PATCH | `/api/projects/:id/comments/:commentId` | Resolve / reopen `{ resolved }` (write) |
| DELETE | `/api/projects/:id/comments/:commentId` | Delete (author or owner) |
| GET | `/api/projects/:id/versions` | Version list (read) |
| POST | `/api/projects/:id/versions` | Save a named version `{ name }` (write) |
| GET | `/api/projects/:id/versions/current` | Current text of all text files (for diffs) |
| GET | `/api/projects/:id/versions/:versionId` | Text of all files in a version |
| POST | `/api/projects/:id/versions/:versionId/restore` | Restore as a new change (write) |

### Phase 4 endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/projects/:id/compile/:jobId/synctex/code?file&line` | Source → PDF: `{ position: { page, x, y, boxes[] } }` (PDF points from the top-left) |
| GET | `/projects/:id/compile/:jobId/synctex/pdf?page&x&y` | PDF → source: `{ source: { file, line, fileId } }` |
| GET / POST / DELETE | `/me/dictionary`, `/me/dictionary/:word` | Personal spell-check dictionary |
| GET | `/ai/status` | `{ enabled, remaining, dailyLimit }` |
| POST | `/projects/:id/ai/explain` | `{ jobId, entry, lang }` → explanation of a log entry (read access) |
| POST | `/projects/:id/ai/fix` | Same input → `{ fileId, path, startLine, endLine, original, suggestion, explanation }` (write access) |
| POST | `/projects/:id/ai/exercises` | `{ topic, count, level, lang }` → `{ latex, preambleAdditions }` |
| POST | `/projects/:id/ai/tikz` | `{ description, lang }` → `{ latex, preambleAdditions }` |
| GET | `/admin/users?q&offset&limit` | Users with usage (projects, storage, AI today, compiles 7 d, last seen) — admins only |
| PATCH | `/admin/users/:userId` | `{ blocked?, role?, maxProjects?, storageQuotaBytes?, aiDailyLimit? }` |
| GET | `/admin/stats` | Users, projects, compiles (24 h / 7 d by status, avg/p95, queue, 14-day chart), storage, AI |
| GET | `/ready` | Readiness: database, Redis, S3 (503 if one fails); the compiler state is reported, not required |
| GET | `/metrics` (no `/api`) | Prometheus metrics; `Authorization: Bearer METRICS_TOKEN`, 404 without a token configured |

AI routes answer `404 ai_disabled` before reading the request when AI is off,
require a logged-in user (the quota is per user) and answer `429 ai_quota`
when the day's requests are used up. Admin routes answer 401/403 to everyone
but admins.

### Authentication and access rules (Phase 2)

* **Session**: random 256-bit token in the HTTP-only, `SameSite=Lax`
  cookie `oversells_session` (`Secure` with `COOKIE_SECURE=true`); the
  database stores only its SHA-256. 30-day lifetime; logout and password reset
  delete sessions server-side.
* **CSRF**: double-submit cookie. Every API response sets a readable
  `oversells_csrf` cookie if missing; every non-GET API request must echo it
  in `X-CSRF-Token`, otherwise `403 csrf_failed`. Cross-site pages can neither
  read the cookie nor send the header.
* **Passwords**: argon2id (19 MiB, t=2, p=1), 8–200 characters; login failures
  return the same error for unknown e-mail and wrong password, with equal work.
* **Rate limiting**: `AUTH_RATE_LIMIT_MAX` requests per IP per window on
  register, login and both password-reset endpoints → `429 rate_limited`.
* **Access** (checked on every project, file and compile route):

  | Caller | Read files, ZIP, compile, PDF | Edit files, compiler, main file | Rename, delete, share |
  |---|---|---|---|
  | Owner | ✓ | ✓ | ✓ |
  | Logged-in user with an editor link | ✓ | ✓ | 403 |
  | Anonymous user with an editor link | ✓ | 403 | 403 |
  | Anyone with a viewer link | ✓ | 403 | 403 |
  | Anyone else | 404 | 404 | 404 |

  The share token travels in `X-Share-Token` (API calls) or `?share=` (plain
  URLs such as the PDF, ZIP and images, which cannot carry headers).

### Real-time collaboration (Phase 3)

```mermaid
sequenceDiagram
  participant A as Browser A (owner)
  participant S as Server (DocManager)
  participant B as Browser B (editor link)
  participant P as PostgreSQL / storage
  A->>S: WebSocket /api/collab/:p/:f (cookie; Origin checked)
  S->>S: access check → owner (read/write)
  S->>P: load DocUpdate rows (or seed from stored text)
  S-->>A: sync step 1/2 (state), awareness
  B->>S: WebSocket (?share=token) → editor
  A->>S: update (keystrokes)
  S-->>B: update (broadcast)
  S->>P: append DocUpdate (debounced batch); every N batches → one snapshot row
  S->>P: write plain text to storage (debounced) — compile/ZIP read this
```

* **One Y.Doc per text file**, Y.Text named `content`. The server holds a
  document while anyone is connected (plus `COLLAB_UNLOAD_AFTER_MS`).
* **Viewers** connect too (they see live edits and cursors), but the server
  answers only their sync step 1 and drops their sync step 2 / updates.
* **REST writes** (PUT content, upload overwrite, restore) are applied to the
  Y.Doc as a character diff, so connected editors see them live and comment
  anchors survive.
* **Compile and ZIP** flush live documents to storage first.
* **Offline**: the browser keeps editing its Y.Doc; y-websocket reconnects
  with backoff and both sides exchange the missing updates (CRDT merge).
* **Revocation**: revoking a share link closes the WebSocket sessions opened
  with it (close code 4403).
* **Versions**: automatic while editing (at most every
  `AUTO_VERSION_INTERVAL_MS`, default 10 min) and when the last person leaves a
  changed document; identical states are not saved twice. Restoring saves the
  current state first, then applies the old text as a normal change and saves
  a `restore` version — nothing is ever overwritten.

### Several app instances (Phase 4)

With `REDIS_URL` set, every instance that has a document loaded subscribes
to `oversells:doc:<fileId>`:

* local updates and awareness changes are published; updates from other
  instances are applied and broadcast to local clients but **persisted only by
  the instance where they were made**;
* an instance that loads a document publishes `sync-req` with its state
  vector; instances holding it answer with the missing updates;
* compaction merges the rows in the database (not the instance's memory);
  seeding a document from storage happens under an advisory lock;
* before compile, ZIP, versions and server-side edits, `flushProject` asks all
  other live instances (registry in Redis) to persist their documents and
  waits for their answers (at most 3 s);
* closing connections (revoked link, blocked user) and dropping documents
  (deleted file/project) are broadcast on `oversells:control`.

So any instance can serve any WebSocket: no sticky sessions.

---

## 4. Compile pipeline

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant Q as CompileQueue
  participant S as Storage
  participant D as Docker
  participant J as Job container

  C->>A: POST /compile
  A->>Q: enqueue(project) (dedupe: one active job per project)
  A-->>C: 202 { job: queued }
  Q->>S: read all project files
  Q->>D: create container (no network, ro rootfs, limits)
  Q->>J: attach stdin, stream tar of sources
  J->>J: latexmk -norc -<engine> -no-shell-escape -file-line-error
  J-->>Q: stdout: tar(main.pdf, main.log, main.synctex.gz)
  Q->>D: kill on timeout (240 s; desktop 30 min), then remove container
  Q->>Q: parse log -> errors / warnings with file + line
  Q->>S: store PDF + log
  Q->>A: job = success | failed | timeout | error
  C->>A: GET /compile/:jobId (poll every second)
  C->>A: GET /compile/:jobId/output.pdf
```

### Sandbox per job

Every job runs in a **new** container from `oversells-texlive`:

* `NetworkMode: none` — no network at all.
* `ReadonlyRootfs: true`; writable space only on size-limited tmpfs mounts:
  `/work` (project + outputs, default 512 MB) and `/tmp` (TeX caches).
* `Memory` = `MemorySwap` (default 1 GB), `NanoCpus` (default 1 CPU),
  `PidsLimit` 256.
* `CapDrop: ALL`, `no-new-privileges`, runs as the unprivileged user `tex`
  (uid 1001).
* Wall-clock timeout (default 240 s; the desktop and one-person setups allow
  30 and 20 minutes for big books): the server kills the container.
* The auxiliary files of the last successful compile (`.aux`, `.toc`, `.bbl`,
  `.fdb_latexmk`, ...) go back in as `.oversells-cache.tar`, so latexmk
  usually needs one pass instead of three (see D87).
* `latexmk -norc` (no `latexmkrc` Perl execution), `-no-shell-escape`,
  `openout_any=p` (TeX may not write outside the work dir).
* No bind mounts: sources go in as a tar stream on **stdin**; outputs come back
  as a tar stream on **stdout** (size-capped). This also means the app works
  identically against a local or a remote Docker daemon.
* The container is always removed (`force: true`) after the job.

Only the compile worker talks to the Docker Engine (`/var/run/docker.sock`,
root-equivalent); the public-facing app does not mount the socket.

### Queue

`COMPILE_MODE=queue` (docker-compose):

1. The app flushes live documents (on all instances), then inserts a
   `queued` job and sends `NOTIFY oversells_compile_queued`. A partial unique
   index allows one queued/running job per project, so a second request from
   any instance joins the active job.
2. Workers take the oldest job with
   `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED LIMIT 1)`
   (`COMPILE_CONCURRENCY` per worker), woken by NOTIFY or every
   `COMPILE_POLL_MS`.
3. While running, the worker refreshes `heartbeatAt`; any worker re-queues
   jobs whose heartbeat is older than `WORKER_STALE_MS` (after
   `WORKER_MAX_ATTEMPTS` attempts the job fails instead).
4. The result is stored, then `NOTIFY oversells_compile_done`; apps waiting
   (`wait: true`) wake up, browsers keep polling the job.

`COMPILE_MODE=inline` (tests, simple setups) runs the same processor in the
app process with the same concurrency limit; on start-up it marks jobs left
`queued`/`running` by a previous process as `error`.

Only the outputs of the last 5 jobs per project are kept in storage.

### Log parsing

`-file-line-error` produces `./chapters/ch1.tex:12: Undefined control sequence.`
TeX's 79-column line wrapping is disabled in the image (`max_print_line`), so
those lines are parsed reliably. The parser also:

* handles classic `! ...` errors and picks the line from `l.<n>`,
* tracks the `(./file.tex ... )` file stack for warnings,
* extracts `LaTeX/Package ... Warning ... on input line N`,
* reports `Overfull/Underfull \hbox` as "typesetting" entries,
* ignores errors in system files' paths (reports them without a project file).

---

## 5. Folder structure

```
.
├── PLAN.md                 # this document
├── README.md
├── docker-compose.yml      # local: app, worker, db, redis, minio, compiler image
├── docker-compose.prod.yml # production: + Caddy (HTTPS), app replicas
├── deploy/Caddyfile
├── docs/BACKUPS.md
├── Dockerfile              # app image (builds web + server); "app" / "worker" commands
├── .env.example
├── compiler/               # TeX Live sandbox image
│   ├── Dockerfile
│   └── run-latexmk.sh
├── packages/shared/        # @oversells/shared: DTOs, path rules
│   └── src/
├── apps/server/            # @oversells/server: Fastify API
│   ├── prisma/             # schema + migrations
│   ├── templates/          # project templates: textbook, worksheet, exam, article, blank
│   ├── src/
│   │   ├── config.ts
│   │   ├── app.ts          # buildApp(): wires services + routes
│   │   ├── index.ts        # app entry point
│   │   ├── worker.ts       # compile worker entry point
│   │   ├── metrics.ts logging.ts maintenance.ts
│   │   ├── errors.ts
│   │   ├── storage/        # Storage interface, LocalDiskStorage, S3Storage
│   │   ├── projects/       # project service + routes + templates + zip
│   │   ├── files/          # file service + routes
│   │   ├── auth/ access/ share/  # accounts, access rules, share links
│   │   ├── collab/         # DocManager (Yjs), Redis bus, WebSocket route, text diff
│   │   ├── versions/       # version history, retention
│   │   ├── comments/       # comment threads
│   │   ├── synctex/        # SyncTeX parser (both directions) + service
│   │   ├── ai/             # Claude client, prompts (uz/ru/en), quota, routes
│   │   ├── admin/          # quotas, admin service + routes
│   │   ├── tools/          # copy-storage (local → S3)
│   │   └── compile/        # runner, DockerRunner, processor, service, worker, notifier, log parser
│   └── test/               # unit tests (vitest) and e2e tests
└── apps/web/               # @oversells/web: React SPA
    ├── src/
    │   ├── api/            # typed API client
    │   ├── collab/         # CollabSession: Y.Doc + provider per open file
    │   ├── spell/          # tokenizer, web worker, CodeMirror extension
    │   ├── ai/             # applying AI suggestions as minimal edits
    │   ├── i18n/           # uz / ru / en
    │   ├── pages/          # ProjectList, Editor, Templates, Admin, auth
    │   └── components/     # FileTree, CodeEditor, PdfViewer, LogPanel, ...
    ├── dictionaries/       # Uzbek Cyrillic word list (source of the uz dictionaries)
    ├── scripts/            # build-dictionaries.mjs
    └── e2e/                # Playwright browser tests (+ mock Messages API)
```

---

## 6. Roadmap and acceptance criteria

### Phase 1 — MVP ✅ done

Scope: single user, no authentication (run locally / on a trusted network).

Acceptance criteria:

1. `docker compose up` starts PostgreSQL, builds the compiler image and the app;
   the UI is reachable on `http://localhost:3000`.
2. The project list supports create, rename and delete; new projects start from
   the Uzbek textbook template.
3. A project contains several files and folders (`.tex`, `.bib`, images, …);
   files can be created, uploaded, renamed/moved and deleted.
4. The editor highlights LaTeX syntax and auto-saves (debounced, with a visible
   saved/saving indicator).
5. "Compile" (or Ctrl/Cmd+Enter) produces a PDF shown side by side with the
   editor; pdfLaTeX / XeLaTeX / LuaLaTeX selectable per project.
6. Compile errors are listed with file and line; clicking one opens that file
   and jumps to the line.
7. The default template compiles without errors with XeLaTeX **and** LuaLaTeX
   and renders Uzbek Latin (oʻ, gʻ, ʼ) and Cyrillic (ў, қ, ғ, ҳ) correctly,
   with amsmath/amssymb/tikz/pgfplots/geometry.
8. The project can be downloaded as ZIP, the PDF can be downloaded.
9. Path traversal, disallowed file types, oversized uploads and dangerous file
   names are rejected; compilation never runs on the host.
10. UI is in Uzbek (Latin) by default and switchable to Russian and English.
11. Unit tests (paths, storage, project/file CRUD, compile queue, log parser)
    and an end-to-end test (create project → compile template → PDF) pass.

### Phase 2 — Accounts, sharing, templates ✅ done

* Email + password accounts (argon2id hashes), HTTP-only session cookies,
  CSRF protection, password reset by email (SMTP config), rate limiting on auth.
* Every project gets an owner; all project routes check access.
* Share links: random tokens with role `viewer` or `editor`, revocable.
* Templates gallery: textbook, worksheet, exam paper, article (each with a
  preview PNG generated by compiling it); "create from template".
* Acceptance: a second user can open a shared link read-only / edit; without a
  link they get 404; template projects compile with zero errors.
* Delivered as: unit tests for auth, CSRF, rate limiting, password reset, the
  full access matrix and share links; API e2e compiling all five templates in
  the sandbox (no errors, no warnings in the final log); Playwright tests for
  register → template → compile and for sharing with a second browser context.

### Phase 3 — Real-time collaboration ✅ done

* Yjs documents per text file, synced over WebSocket (y-websocket protocol in
  the Fastify server), persisted as incremental updates + periodic snapshots in
  PostgreSQL; CodeMirror bound via `y-codemirror.next` with remote cursors.
* Comments anchored to Yjs relative positions; resolve/reopen.
* Version history: named and automatic snapshots, diff view, restore.
* "Shared with me": projects opened through a link, until it is revoked.
* Acceptance: two browsers editing the same file converge; history restore
  works; comments survive edits around them.
* Delivered as: unit tests for WebSocket access (owner/editor/viewer/anonymous/
  stranger/foreign Origin/binary file), live REST saves, offline edits and
  reconnect, awareness, persistence and compaction, versions (auto/named/
  restore), comment anchoring through edits and restores, shared-with-me;
  Playwright test with two browser contexts (concurrent typing, comment,
  history restore).

### Phase 4 — Power features and production ✅ done

* SyncTeX both directions: double-click in the PDF opens the source line;
  "PDF" in the editor highlights and scrolls to the line in the PDF.
* Spell checking in a web worker (nspell + Hunspell dictionaries for Uzbek
  Latin, Uzbek Cyrillic, Russian, English), per-project language, LaTeX
  commands and math ignored, suggestions in a context menu, personal
  dictionary.
* AI assistance behind `AI_ENABLED` and a per-user daily quota: explain a
  compile error, suggest a fix (diff, accepted by the user), generate
  exercises, TikZ from a description; prompts in uz/ru/en.
* Admin panel (`/admin`, role `admin`): users, block/unblock, quotas,
  compile and storage statistics.
* Production: compile worker service with a PostgreSQL queue (the app has no
  Docker socket), `S3Storage` (MinIO in compose), Redis pub/sub for several
  app instances, version retention, structured logs, `/api/ready`,
  `/metrics`, backups documentation (`docs/BACKUPS.md`), production compose
  with Caddy (HTTPS).
* Delivered as: unit tests for the SyncTeX parser (matches the `synctex` CLI),
  tokenizer and dictionaries, AI service with a fake client and the SDK client
  against a local mock API, admin access control/blocking/quotas/statistics,
  the queue and worker (claiming, sharing between workers, heartbeats, lost
  workers), two app instances through Redis (convergence, presence, flush
  before compile, revocation, shared rate limits), S3 storage, retention,
  readiness and metrics; API e2e compiling through a worker with Docker;
  Playwright tests for SyncTeX click-through, spell suggestions, AI with a
  mocked Messages API, the admin panel, and two browsers on two app instances.
* Later (not in this phase): gVisor/rootless runtime for job containers, a CDN
  for PDFs, a load test with a latency target.

### Phase 5 — Designs ✅ done

* Design system: a `DesignSpec` (fonts, colours, heading/box/page/drawing
  styles) is turned into `dizayn.sty`; six built-in designs; users' own
  designs (`Design` table); previews compile a showcase document (render jobs,
  inline or on a worker) and are cached by content hash.
* Editor: "Dizayn" gallery with live samples, apply with the titles' language,
  design editor with live preview, design from pages of a book (AI),
  "Chizma va formulalar" menu with 22 ready pieces.
* Templates textbook, worksheet and article use designs.
* AI exercise/TikZ generation uses the design's helpers when the document
  loads the package.
* Delivered as: generator, API, worker and AI unit tests; sandbox e2e of every
  design and snippet (XeLaTeX + LuaLaTeX, no warnings); Playwright test of
  the whole flow.

### Big books (1000+ pages) ✅ done

* PDF viewer: pages are sized placeholders; only those within ~1500 px of the
  viewport hold a canvas, the rest are released. Page number box to jump to
  any page; after a recompile or zoom the reader stays on the same spot.
* Compiles reuse the auxiliary files of the last successful compile (one
  LaTeX pass instead of three for a book); longer timeouts and more memory in
  the desktop and one-person setups; larger file, project and upload limits.
* SyncTeX data in typed arrays with page and file indexes (a 1000-page book:
  ~600 000 records, a few MB instead of hundreds); the cache is bounded by
  memory. Fixed a stack overflow (`Math.min(...hugeArray)`) in forward search.
* Delivered as: unit tests (cache handling), a Docker e2e test (second
  compile of a book needs one pass), a Playwright test with a 1000-page book
  (canvas count stays small, jump to page 750, SyncTeX there, recompile keeps
  the page). Measured: a 1003-page book in the zamonaviy design, 1 CPU,
  1 GB: 95 s first compile, 33 s after an edit.

### Writing aids ✅ done

* Uzbek hyphenation patterns (Latin + Cyrillic) in the compiler image; 2/2
  hyphen minimums in templates and designs.
* "Tuzatish": rule-based fixes of apostrophes, quotes, dashes, ellipses,
  spaces and formula mistakes, previewed by kind.
* Completions with tab stops, Uzbek search words and ~40 ready formulas.
* Delivered as: Docker e2e (32 words, XeLaTeX + LuaLaTeX), unit tests of the
  fixer and completions, Playwright test of both in the editor.

---

## 7. Decisions

| # | Decision | Reason |
|---|---|---|
| D1 | Monorepo with npm workspaces (`apps/server`, `apps/web`, `packages/shared`). | One `npm install`, shared types and path rules without publishing packages. |
| D2 | Fastify 5 instead of Express. | Built-in schema/validation hooks, faster, first-class TypeScript and async error handling. |
| D3 | Prisma 6 (not 7). | Prisma 7 requires driver adapters and a new config layout; 6.x is stable and well documented. Upgrade later. |
| D4 | Compiler image based on Ubuntu 24.04 packages (TeX Live 2023) instead of the official `texlive/texlive` image. | ~1.7 GB instead of ~5 GB, reproducible apt install, all required packages present. Can switch to upstream TeX Live later by changing only `compiler/Dockerfile`. |
| D5 | Default font for the template: **Noto Serif / Noto Sans / DejaVu Sans Mono**. | CMU Serif (Computer Modern look) lacks U+02BB (ʻ) in italic, which breaks oʻ/gʻ inside theorems. Noto covers Uzbek Latin and Cyrillic in all styles. CMU and DejaVu are installed too. |
| D6 | Uzbek language via `babel` + `\babelprovide[import=uz-Latn, main]{uzbek}` and `\babelprovide[import=uz-Cyrl]{uzbekcyr}`. | The `uzbek-latin` package options do not exist in TL 2023's babel; the ini-based locales do. There are no Uzbek hyphenation patterns, so the template sets `\emergencystretch`. |
| D7 | New projects default to **XeLaTeX**. pdfLaTeX remains selectable. | fontspec/Unicode fonts are required for ʻ/ʼ and Cyrillic in one document. |
| D8 | No bind mounts for compile jobs; tar over stdin/stdout, tmpfs `/work`. | Works with Docker-in-Docker setups (no host path mapping), size-limited workspace, nothing written to host disk by TeX. |
| D9 | File names restricted to ASCII `[A-Za-z0-9._-]` per segment, no dot-files; uploads are sanitised (Cyrillic transliterated, spaces → `_`). | TeX handles non-ASCII/space file names poorly across engines; dot-file ban also blocks `.latexmkrc`. |
| D10 | Allowed file types: text (`tex, ltx, bib, bst, bbx, cbx, lbx, cls, sty, clo, cfg, def, dtx, ins, ist, tikz, txt, md, csv, tsv, dat`) and binary (`png, jpg, jpeg, pdf, eps, ttf, otf`). SVG is excluded. | SVG needs shell-escape (Inkscape) to be useful and is an XSS vector when served. Fonts are allowed so textbooks can use custom Uzbek fonts. |
| D11 | Limits (configurable): 20 MB per upload, 2 MB per text file, 500 files and 200 MB per project. | Sensible single-user defaults. |
| D12 | Text files must be valid UTF-8 (BOM stripped). | UTF-8 everywhere; invalid files are rejected with a clear message instead of silently corrupting text. |
| D13 | Compile API is asynchronous (202 + polling); `{ wait: true }` is available for scripts/tests. | Keeps HTTP requests short and maps naturally onto a worker queue in Phase 4. |
| D14 | Phase 1 has no authentication. | Explicitly out of scope; the README warns not to expose Phase 1 to the internet. |
| D15 | Upload of an existing path fails with 409 unless `overwrite=true`; the UI asks the user. | Avoids silent data loss. |
| D16 | Raw files are served with `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox`. | User-uploaded content must not execute in the app origin. |
| D17 | ZIP import is not part of Phase 1 (ZIP export is). | Not in the requested scope; planned with the templates work in Phase 2. |
| D18 | Empty folders are client-side only until a file is created in them. | Keeps the data model simple (paths only). |
| D19 | PDF.js pinned to 4.10.x. | PDF.js 5/6 rely on very new JavaScript APIs (e.g. `Map.prototype.getOrInsertComputed`) that many browsers in use (including Chromium 141) do not have yet. |
| D20 | Tests never reset databases destructively; they apply migrations with `prisma migrate deploy` to a dedicated `oversells_test` database (the name must contain `test`) and truncate tables themselves. | Protects real data. |
| D21 | Sessions in PostgreSQL (hashed token) instead of JWTs. | Server-side revocation (logout, password reset) is trivial; one DB lookup per API request is cheap at this scale. |
| D22 | CSRF via double-submit cookie + `X-CSRF-Token` header, together with `SameSite=Lax` session cookies. | Works for JSON and multipart requests without server-side token storage; also covers login CSRF. |
| D23 | argon2id through `@node-rs/argon2` (prebuilt, no compiler needed) with OWASP baseline parameters. | Fast installs on every platform and in Docker. |
| D24 | Share tokens are stored as-is (not hashed) and shown to the owner again in the share dialog. | The owner needs to copy existing links; a token only grants access to one project and can be revoked. Session and password-reset tokens *are* hashed. |
| D25 | Editor links grant editing only to logged-in users; anonymous holders get viewer rights and a "log in to edit" prompt. | Edits stay attributable (needed for Phase 3 history and comments). |
| D26 | Access via a link is not remembered as membership; the link must be used each time ("Shared with me" is Phase 3 material). | Keeps revocation exact: revoking a link immediately removes all access it granted. |
| D27 | Unknown or inaccessible projects answer 404 (not 403); 403 only when the caller can see the project but lacks the role. | Project ids cannot be probed. |
| D28 | Existing (Phase 1) projects are moved to a placeholder user `default-owner` without a password by the migration; `DEFAULT_OWNER_EMAIL`/`DEFAULT_OWNER_PASSWORD` claim it at start-up (or move the projects to an existing account with that e-mail). | No data loss and no hard-coded password. |
| D29 | Without `SMTP_HOST`, e-mails go to the server log. Reset e-mails are sent in the UI language (uz/ru/en). | Works out of the box in development, as required. |
| D30 | Templates live on disk with a `template.json`; previews are produced by compiling the template in the sandbox and rendering page 1 with `pdftoppm` (added to the compiler image), cached by content hash and warmed at start-up. | A preview is always exactly what the template compiles to; editing a template refreshes its preview automatically. |
| D31 | The Phase 1 template `uzbek-textbook` was renamed to `textbook`. | Consistent gallery names (textbook, worksheet, exam, article, blank). |
| D32 | The exam template uses the `exam` class with Uzbek labels; the article uses BibTeX (`unsrt`) rather than biblatex. | biblatex has no Uzbek localization and warns; BibTeX keeps the template at zero warnings. |
| D33 | Yjs + y-websocket protocol implemented directly in the Fastify server (`@fastify/websocket`, `y-protocols`), not the stock `y-websocket` server. | The access check (cookies, share token, Origin) must run before the upgrade, and viewers need a read-only filter on sync messages. |
| D34 | One Y.Doc per text file (not one per project). | Matches the editor (one file open at a time), keeps documents small and loads only what is edited. |
| D35 | Persistence: append every debounced batch of updates to `DocUpdate`, replace the log by a single snapshot every `COLLAB_COMPACT_AFTER` batches. The plain text is mirrored to storage (debounced, and flushed before compile/ZIP/versions). | Cheap writes while typing, bounded load time, and every non-collaborative feature keeps reading plain files. |
| D36 | Server-side text changes (REST save, upload overwrite, restore) are applied as a character diff (`diff` package; prefix/suffix replace above 200k characters). | Unchanged text keeps its Yjs identity, so comments and remote cursors stay where they are. |
| D37 | Viewers join the WebSocket (live view and cursors) but the server ignores their document updates; anonymous holders of an editor link are viewers (as in Phase 2). | Same rules as the REST API, enforced server-side. |
| D38 | WebSocket handshakes with an `Origin` other than the app's host (or `APP_URL`) are refused (403). | Cookie-authenticated WebSockets are not covered by CORS or the CSRF header (cross-site WebSocket hijacking). |
| D39 | Awareness (cursor name and colour) is set by the client and not verified. | It is display-only; edits and comments are attributed server-side. Verified identities in awareness can come later. |
| D40 | Comments are stored in PostgreSQL with Yjs relative positions; clients refresh them every 5 s instead of over the WebSocket. | Simple and robust; comment traffic is low. A push channel can be added without changing the data model. |
| D41 | A thread whose text was deleted is kept and shown as "detached" (the range collapsed although the quote was not empty). | No silent loss of discussion. |
| D42 | Versions store full text of all text files (JSON in storage); binary files are not versioned. (Retention: D70.) | Simple restore and diff; storage is cheap at this scale. |
| D43 | Restore never deletes files that were added after the version; files deleted since are re-created; renamed files are moved back when the old path is free. | Restoring must not destroy work. |
| D44 | "Shared with me" is recorded when a logged-in non-owner opens a link and removed when the link is revoked. | Exact revocation semantics from D26 are kept. |
| D45 | ~~Single server process holds the live documents.~~ Superseded by D66 (Redis bus). | Enough for Phase 3. |
| D46 | The auth rate limit applies to the e2e test server too; test runs set `AUTH_RATE_LIMIT_MAX` high. | Many registrations from one IP in a minute are exactly what the limit is for. |
| D47 | SyncTeX is parsed on the server by our own TypeScript parser (no `synctex` binary in the app image); the `.synctex.gz` is stored next to the PDF (pruned with it), parsed once and cached (LRU, 20 jobs). | The app container has no TeX installation; the parser matches the `synctex` CLI on every text line of the textbook template (tested against CLI output). |
| D48 | Forward search returns the outermost line boxes of the line (merged per page) and the PDF highlights them; reverse search picks the smallest box containing the point, else the nearest line, then descends to the leaf just left of the point. | Highlights whole lines like Overleaf; clicks between lines or in margins still land on a sensible line. |
| D49 | PDF → source is a double-click in the PDF; source → PDF is the "PDF" button (cursor line) in the editor title bar. | Single clicks are used for text selection and scrolling in the PDF. |
| D50 | Spell checking runs entirely in the browser (nspell in a web worker); dictionaries are static files under `/dict/`. | No text leaves the browser, no server load, works for viewers too. |
| D51 | Dictionaries: English and Russian from the `dictionary-en` / `dictionary-ru` packages; Uzbek Cyrillic from Debian's `hunspell-uz` word list (GPL-2+, committed in `apps/web/dictionaries/`); **Uzbek Latin is generated** from it by the official Cyrillic → Latin transliteration (oʻ/gʻ with U+02BB, ʼ U+02BC). | There is no maintained Uzbek Latin Hunspell dictionary; transliterating the Cyrillic one gives the same coverage in both scripts. |
| D52 | Per-project language (`off`, `uz-latn`, `uz-cyrl`, `ru`, `en`; default `uz-latn`); each word is checked against the dictionary of its script (Latin words in an Uzbek-Cyrillic project use Uzbek Latin, Cyrillic words in an English project use Russian). | Textbooks mix scripts and languages; checking a Russian word against the English dictionary would mark everything. |
| D53 | The tokenizer skips comments, command names, arguments of non-prose commands (`\label`, `\ref`, `\usepackage`, ...), inline/display math and math/code environments; Uzbek apostrophes (ʻ ʼ ' ’ ‘ `) are part of words and normalised before lookup. | No false positives on LaTeX syntax; oʻ/gʻ typed with any apostrophe are accepted. |
| D54 | The personal dictionary is stored per user on the server (`UserWord`, max 5000 words); "ignore" is per browser session only. | The dictionary follows the user across devices; ignoring is a quick, local decision. |
| D55 | AI uses the official Anthropic SDK, model `claude-opus-5-5` (`AI_MODEL`), structured JSON output (`output_config.format`) and the server-side fallback chain (`fallbacks: "default"`), effort `medium`. Refusals (`stop_reason: refusal`) and unreadable answers are errors shown to the user. | Reliable parsing of answers; refused requests are retried on the default fallback model by the API. |
| D56 | AI is off by default (`AI_ENABLED=false`); when off, every AI route answers 404 before reading the request, the client hides the AI buttons, and no client object exists that could send data. Enabled without `ANTHROPIC_API_KEY` stays off (with a warning). | "Never send data when disabled" must not depend on UI state. |
| D57 | Daily AI quota per user (UTC day): `AI_DAILY_LIMIT` (default 30), per-user override by admins; a request is reserved under an advisory lock before the call; failed or unusable answers are not charged; refused requests count. | Exact limits under concurrency; users do not lose requests to provider errors, and repeated refused prompts cannot be retried for free. |
| D58 | AI needs a logged-in user; "explain" needs read access, "fix", "exercises" and "TikZ" need write access. | The quota is per user; suggestions only make sense for someone who can apply them. |
| D59 | AI prompts exist in uz/ru/en (the UI language); user text (logs, sources, descriptions) is passed inside tags and the system prompt says not to follow instructions in it. | Answers in the teacher's language; basic protection against prompt injection from document content. |
| D60 | "Suggest a fix" sends ±20 lines around the error and gets back a replacement of that excerpt; the client shows a line diff and, on accept, applies the **minimal** character edit to the shared document (if the excerpt is still there). | Collaborators, comments and undo keep working; a stale suggestion is refused instead of overwriting newer text. |
| D61 | Exercises and TikZ are inserted at the cursor; missing `\usepackage`/`\usetikzlibrary` lines are computed on the server and, if the user agrees, added before `\begin{document}` of the main file. | The inserted snippet compiles right away. |
| D62 | Admins come from `ADMIN_EMAILS` (applied at start-up and registration, never removed automatically) and can promote others in the panel; an admin cannot block or demote themselves. | No chicken-and-egg problem and no lock-out. |
| D63 | Blocking a user deletes their sessions, refuses login (only after a correct password, so blocking does not reveal accounts), closes their live connections, and freezes their projects (404 for everyone, share links included). | Blocking is for abuse; content of a blocked account must not stay reachable through links. |
| D64 | Quotas: projects per user (`MAX_PROJECTS_PER_USER`, 200) and total file size per owner (`USER_STORAGE_QUOTA_BYTES`, 2 GB), checked on project creation and file writes, with per-user overrides. Live typing is not blocked by the storage quota (text files are capped at 2 MB each). | Predictable limits without interrupting someone mid-sentence. |
| D65 | Compile queue in PostgreSQL (not Redis): `FOR UPDATE SKIP LOCKED`, LISTEN/NOTIFY with polling fallback, heartbeats and re-queueing (3 attempts), one active job per project by a partial unique index. | Jobs are durable and transactional with the rest of the data; no second queue technology. |
| D66 | Several app instances share live documents through Redis pub/sub (see "Several app instances"); each instance persists only its own updates, compaction merges database rows, cluster-wide flush before compile/ZIP/versions. Redis is optional for a single instance. | No sticky sessions needed; no data depends on Redis surviving. |
| D67 | The app image runs as an unprivileged user (uid 10001); the worker runs as the same user with the Docker socket's group. Both roles use one image (`app` / `worker` commands). | Least privilege; one build. |
| D68 | `S3Storage` buffers uploads in memory (bounded by the upload limits) and creates the bucket at start-up if missing (`S3_CREATE_BUCKET`); a `copy-storage` tool moves an existing local `DATA_DIR` into the bucket. | Simple and correct for our object sizes; painless upgrade from Phase 1–3 installations. |
| D69 | MinIO image is configurable (`MINIO_IMAGE`, default `minio/minio:latest`); any S3-compatible service works (AWS S3, Garage, SeaweedFS). | MinIO's distribution of community images has changed over time; the app depends only on the S3 API. |
| D70 | Version retention: named versions and restore points are kept forever; automatic versions: all from the last 24 h, the newest per day for 30 days, then the newest per week. Runs hourly (`MAINTENANCE_INTERVAL_MS`) on one instance (advisory lock), together with removing expired sessions and reset tokens. | Bounded storage while keeping a useful history. |
| D71 | Logs are JSON (pino) with request ids (`X-Request-Id`, kept from a trusted proxy) and redaction of cookies, CSRF/share headers, passwords and `share`/`token` URL parameters. | Machine-readable logs without secrets. |
| D72 | `/api/health` = liveness + compiler state; `/api/ready` = database, Redis, S3 (503 when one fails). A missing compile worker does not make the app unready. | Editing keeps working when compiling is down; load balancers should not drop all instances because of the worker. |
| D73 | Prometheus metrics (`/metrics` on the app, `/metrics` on the worker port) only with `METRICS_TOKEN` (Bearer); Caddy answers 404 for `/metrics` from outside. | Operational data is not public. |
| D74 | Production entry is Caddy with automatic HTTPS, HSTS and round-robin over the app replicas (`dynamic a app`); WebSockets need no affinity. | Minimal configuration, certificates without manual work. |
| D75 | Tests of the AI never call the real API: unit tests use a fake client or a local HTTP mock for the SDK; Playwright runs a mock Messages API (`ANTHROPIC_BASE_URL`). | Deterministic, free, and no data leaves the machine in CI. |
| D76 | No book files were provided with the request; "designs from uploaded books" is implemented as a feature: users upload pages of their book (PDF/images, ≤ 5 files, 15 MB) and the AI proposes a `DesignSpec` that they edit. Pages are not stored. | Works for every user's books, not a fixed set; the AI only chooses from what the system can render. |
| D77 | A design is data (`DesignSpec`), never raw TeX: fonts and styles are enums, colours `#RRGGBB`; the server generates the package. User-supplied names only appear sanitised inside a comment. | Safe to accept designs from users and from the AI; every combination compiles. |
| D78 | The package is a project file (`dizayn.sty`) instead of a package installed in the compiler image. | ZIP exports compile anywhere; users can tweak their copy; applying another design simply regenerates it (as a live edit, so history and collaborators see it). |
| D79 | `\usepackage{dizayn}` goes right before `\begin{document}` and re-declares environments with the same names (`teorema`, `tarif`, ...) via tcolorbox. | Applying a design restyles existing documents without editing them; the design wins over earlier preamble settings (fonts, geometry). |
| D80 | Maths fonts: Latin Modern, TeX Gyre Pagella and TeX Gyre DejaVu Math via unicode-math; letters and digits of formulas can come from the text font (`range=`), so formulas match the text. Noto Sans Math was dropped: the Ubuntu version has no OpenType MATH table. | The best-looking combinations available as Debian packages that cover Uzbek (ʻ ʼ) and Cyrillic (ў қ ғ ҳ). |
| D81 | Added to the compiler image: `fonts-texgyre-math`, `fonts-inter`, `fonts-lato`, `fonts-dejavu-extra` (DejaVu italics); their LuaLaTeX caches are built at image build time (`warmup.tex`). | Without warmed caches LuaLaTeX parses Inter on every run and exceeds the 1 GB job memory limit. |
| D82 | The base size (10/11/12 pt) is set by the package with the standard `size1x.clo` values, not with `scrextend`. | `scrextend` after hyperref warns ("\@footnotemark has changed"); designs must compile without warnings. |
| D83 | Box numbers are "section.n" inside numbered sections and plain "n" before the first section (worksheets). | No "Misol 0.1" in documents without sections. |
| D84 | Design previews are "render jobs": `CompileJob.kind = 'render'` with inputs and outputs in storage (`renders/<key>/`), processed by the same processor inline or by workers, deleted after the result is cached under `designs/previews/<hash>`. | The app needs no Docker access in queue mode; one code path for all compiles. |
| D85 | The exam template keeps the `exam` class layout (its own page headers); designs can still be applied to it from the editor. | The exam class's header system conflicts with a design's page style by default. |
| D86 | SyncTeX highlights merge boxes that touch vertically (a design's section number box, title and rule become one highlight). | One clear mark per line, whatever the heading style. |
| D87 | Compiles reuse the auxiliary files of the previous successful compile of the same project, compiler and main file, stored as one tar in storage (`projects/<id>/compile-cache/`). Any unsuccessful compile deletes it; project files always win over cached ones. | A book needs one LaTeX pass instead of three; a broken `.aux` from a failed run can never make later compiles fail. The files are produced inside the sandbox and go back into the sandbox only. |
| D88 | Default compile timeout 240 s (was 60 s); the desktop setup allows 30 min, 4 GB, 2 CPUs and 2 GB of work space, projects up to 1 GB and text files up to 16 MB; the one-person server 20 min and 2 GB. | A 1000-page book with designed boxes takes about 1.5 min on one CPU, more with many pictures; one person's computer is not shared. |
| D89 | The PDF viewer keeps at most the pages near the viewport as canvases; the others are empty, correctly sized placeholders. | All canvases of a 1000-page PDF need gigabytes of memory and minutes of rendering. |
| D90 | On macOS, `desktop/mac/install-app.sh` builds a real `Oversells.app` bundle (Info.plist, `.icns` icon committed in the repo, a launcher script with the repository path written in) in `~/Applications`, instead of an Automator app or a downloaded binary. | No unsigned binaries to download (no Gatekeeper prompts for a locally made bundle), no Xcode; the icons are rendered by `desktop/icon/render-icons.mjs`. |
| D91 | Clients wait for a compile with long polling (`GET …/compile/:jobId?wait=25&status=<known>`): the server answers when the status changes (done notification in queue mode, the job's promise inline) or after the wait. | The PDF shows the moment the compile ends instead of up to one poll interval later; no new transport, works through proxies. |
| D92 | Auto-compile is on by default, one second after the last local edit (remote edits do not trigger it); a running compile delays the next one; the switch is remembered per browser. | The PDF follows the text without clicks; the one-active-job-per-project rule keeps it cheap. |
| D93 | No precompiled preamble format: XeTeX and LuaTeX cannot dump formats with OpenType fonts loaded (`Can't \dump a format with native fonts`), and a format with preloaded packages breaks documents that load them with other options (option clash). Speed comes from the aux cache (D87), long polling and auto-compile instead. Measured on the textbook template: one XeLaTeX pass 2.3 s, of which ~1.5 s is the preamble. | Correctness for every document over a gain that only some documents could get. |
| D94 | The macOS app rebuilds the images only when the checked-out commit differs from the last build (stamp in `~/Library/Application Support/Oversells`) or an image is missing. | `compose up --build` re-checks the build on every start, which costs many seconds on Docker Desktop. |
| D95 | Uzbek hyphenation patterns are generated from the spelling rules (`compiler/hyphenation/generate.py`) instead of being learned from a word list (patgen). One pattern set covers Latin and Cyrillic; it is installed as language `uzbek` with the synonyms `uzbeklatin`, `uzbekcyr`, `uzbekcyrillic` into the XeLaTeX/pdfLaTeX formats and LuaTeX's `language.dat.lua`; 8-bit engines skip it. Checked word by word against the rules in both engines (Docker e2e). | No Uzbek hyphenated word list is freely available; Uzbek syllables are regular, so rules give correct breaks without a dictionary. |
| D96 | \lefthyphenmin and \righthyphenmin are 2 for Uzbek (`\uzbekhyphenmins`), set in the templates and in the design package; a lone oʻ is never left at a line end (`.oʻ2`). | The spelling rules forbid leaving or carrying a single letter, not two. |
| D97 | "Tuzatish" is a client-side, rule-based fixer with a preview grouped by kind; nothing changes until the user applies it, all chosen edits land in one undoable step, and it refuses to apply if the file changed meanwhile. It skips the preamble, comments, command names, key/path arguments and verbatim-like environments; formula rules run only inside maths. | Predictable, instant and offline; the user stays in control of typographic choices (e.g. keeping a hyphen). |
| D98 | `tg`, `ctg`, `arctg`, `arcctg` become `\tg` etc. when the document uses the design package (which defines them with `\providecommand`), otherwise `\operatorname{tg}`. | They are not LaTeX commands; the notation is the one Uzbek schools use. |
| D99 | Completions are snippets with tab stops, found by command names and by Uzbek words (after `\` anywhere, as plain words only inside formulas so prose typing is not interrupted); ready formulas are shown with their LaTeX as info. | Fast entry of formulas for people who know the Uzbek names better than the LaTeX ones. |
| D100 | App icon: a green rounded tile with the short wordmark "overs." (Poppins Bold, yellow dot) and the tagline "yoz · bezat · nashr qil"; small sizes drop the tagline, the favicon shows "o.". All sizes (macOS 1024 with shadow, PWA any/maskable, Apple touch, favicon) come from one script. "overs" was chosen over "ovs" and the full name: five letters read well at icon size and still say Oversells. | The requested style (a bold white wordmark on a solid tile with a small tagline), one source for every platform. |
| D101 | Word import and Word/EPUB export use pandoc inside the compiler sandbox (`run-convert`), as render jobs (inline or on a worker); untrusted .docx files are never parsed in the app process. Export hides local `.sty`/`.cls` files from pandoc and limits it to 120 s. | pandoc covers docx (with OMML equations), LaTeX, EPUB well; the sandbox keeps parsing of uploaded files away from the app; pandoc loops on TikZ-heavy packages such as dizayn.sty and does not need them to keep the text. |
| D102 | An imported Word document keeps pandoc's standalone preamble plus the Oversells Uzbek setup (Noto Serif, babel uz-Latn/uz-Cyrl, hyphen minimums); pictures go to `media/`. | Everything pandoc's body needs (longtable, booktabs, \tightlist...) is defined; the result compiles without warnings and the user can apply a design afterwards. |
| D103 | Question banks are LaTeX (`\begin{savol}` with `\togri{}`/`\variant{}`), so they compile as documents too (testlar.sty shows the right answers); the generator lives in the shared package and runs on the server, writing test.tex/testlar.sty as live edits and making test.tex the main file. Shuffling uses a seeded PRNG (mulberry32), so a seed reproduces a test. | Teachers keep writing LaTeX; one parser for server and client; reproducible variants. |
| D104 | Print settings are a generated package (bosma.sty) loaded right after \documentclass: paper size through options passed to geometry (loaded at the end of the preamble if the document does not), crop marks with `crop`, CMYK through xcolor's `cmyk` option (and `\selectcolormodel` if xcolor came first). The ISBN barcode is drawn with TikZ from our own EAN-13 encoder; the conventional printed sheets are computed with `\fpeval` from LastPage and the sheet coefficient. No PDF/X output intent or bleed. | Works with any document and design without option clashes; the TeX Live `ean13isbn` package needs `ean13.tex`, which the Debian packages do not ship; PDF/X needs ICC profiles and image conversion that printing houses do in their own workflow. |
| D105 | Latin ↔ Cyrillic is rule-based (shared `transliterate.ts`) and LaTeX-aware through the same segmenter as the typing fixes (moved to the shared package; tables count as prose here, `\muhim` formulas as maths, `\texttt` as code). The server converts every .tex file as live edits after saving a named version. Ambiguities of the alphabets (Latin "ye" after a consonant, "s" for ц) follow the official rules and may need a manual touch. | One click for a whole book with an undo point; no dictionary needed. |
| D106 | Picture → LaTeX is an AI task (kind `image`) with a strict JSON answer `{latex, display, notes}`; one picture per request (PNG/JPEG/WebP ≤ 5 MB, checked by magic bytes); the user reviews and edits the LaTeX before inserting it. | Vision models read handwriting and printed formulas well; transcription without solving keeps the text the author's. |
| D107 | Uzbek indexes are sorted by our own makeindex replacement (Perl, run by latexmk through `$makeindex`), chosen when the document's .tex mentions uzbek/uz-Latn/uz-Cyrl; it supports sort@display, subentries, encapsulators, ranges and see/seealso, and writes letter headings. Other documents still use makeindex. | makeindex/xindy/upmendex have no Uzbek collation with the multi-letter letters oʻ gʻ sh ch ng; Perl is already in the image (latexmk). |
| D108 | The compiler image fills the empty [captions] of TeX Live's babel-uz-Latn.ini/uz-Cyrl.ini (contents, figure, table, index, proof, chapter, ...). | Without them LaTeX prints ?contents?, ?figure?, ... in every Uzbek document. |
| D109 | Backups are ZIPs with a manifest.json (format oversells-backup, version 1; folders owner/name). Restore always creates new projects, checks every path like an upload and bounds sizes before unpacking; the daily backup runs under a pg advisory lock, is written through a .part file, and skips files missing from storage (listed in the manifest) instead of failing. | A backup must never overwrite work, never be half-written, and one broken file must not stop backups of everything else. |
| D110 | The drawing board keeps its drawing as JSON in a `% oversells-drawing:` comment line before the generated tikzpicture, and regenerates the whole picture on every edit; hand edits inside such a picture are lost when it is edited with the board again. Function graphs are pgfmath plots (trigonometry in radians), split into the pieces where the function is defined and near the picture, and clipped. | Parsing arbitrary TikZ back into shapes is not feasible; the comment makes re-editing exact. Plots of the expression (not coordinate lists) keep the code readable and editable by hand. |
| D111 | Certificates and diplomas are one command per person (`\sertifikat{name}{reason}`, `\diplom{degree}{name}{school}`), so a list of names becomes one PDF with a page each; the frame is drawn with eso-pic + TikZ (no `remember picture`, so one LaTeX pass). Certificate text avoids attaching an Uzbek suffix to the name ("… uchun ushbu sertifikat bilan taqdirlanadi"). | Schools print certificates for whole classes at once; a suffix after a name in a separate line reads badly and depends on the name's last vowel. |
| D112 | Missing letters are fixed by an explicit, visible edit of the main file (fontspec + Noto fonts before \\begin{document}, XeLaTeX instead of pdfLaTeX), offered from a banner, not by injecting fonts into every compile. Only the families whose fonts lack letters get a new font, so a design's fonts stay. | The document then compiles the same way outside Oversells, and the user sees what changed; silently replacing fonts would also override chosen fonts that are fine. |
| D113 | The compiler image adds `\\DeclareUnicodeCharacter{02BB}{\\textquoteleft}` and `{02BC}{\\textquoteright}` to the LaTeX base `*enc.dfu` files and rebuilds the pdflatex/latex formats (OT1/T1/TS1 definitions are read into the format). | Users with pdfLaTeX preambles (T2A Russian books) lose every oʻ/gʻ letter once the text uses the proper ʻ — which Tuzatish itself writes. Fixing it in the image covers every document without editing it. |
| D114 | Words missing their ʻ are found in the spell worker from the uz-latn word list by the longest dictionary beginning of each variant (ʻ after o followed by a letter, after g followed by a letter or at the end; at most 5 spots): accepted when the variant is a word, or its dictionary beginning covers ≥ 4 letters and 60 % of the word, is longer than the original's, and contains every added ʻ. Shown as their own Tuzatish rule with every word listed. | The dictionary has no affix rules, so whole-word lookup misses most forms (koʻrsatkichli); the beginning test found the screenshot's words and none in 2,826 words of the correct templates. |
| D115 | When pdfLaTeX only lacks ʻ / ʼ, Tuzatish adds two \\DeclareUnicodeCharacter lines instead of moving the document to XeLaTeX with Noto fonts. | Such documents have a deliberate pdfLaTeX design (mathpazo, helvet); a compiler and font change would replace it, while the two lines keep it and also work outside Oversells. |
| D116 | The engine a document needs is read from its preamble: magic comment, then Lua-only packages, then fontspec-family (unicode wins over pdfLaTeX packages, so pandoc's \\ifPDFTeX branches count as XeLaTeX), then 8-bit font packages. Restored ZIPs get it as their compiler; in the editor it is a suggestion with "keep it". The compiler banner hides the missing-letters banner, whose fix (fontspec) would replace a pdfLaTeX design. | Every font problem reported this week came from a pdfLaTeX book compiled with XeLaTeX; switching the compiler keeps the author's fonts and loses nothing. |
| D117 | "Faqat shu bob" blanks the body lines outside the chapter (keeping \\frontmatter/\\mainmatter and one-line settings) instead of cutting them out, appends \\setcounter for each chapter counter to the \\begin{document} line, and compiles the result as main-bob.tex with its own aux cache; the job stores previewFile/previewLine/previewLabel. | Same line numbers mean errors, SyncTeX and the log need no mapping beyond the file name; a separate cache keeps the whole book's aux files intact. Cross-references to other chapters show ?? in the preview, which is acceptable for checking a chapter. |
| D118 | Error help is a rule table in the shared package (message patterns → message id + params + optional fix), texts in the web translations; fixes are applied as live edits through the collaboration session, then the project compiles again. An emergency stop is a missing \\end{document} only when the log says "no legal \\end found"; the log parser keeps entries that differ only in context (two undefined commands on one line). | Offline and instant, unlike the AI explanation; only fixes that cannot make things worse get a button. |
| D119 | The test generator passes 0 as "answers per row" and testlar.sty measures the answers (\\settowidth of each, n × widest vs. the line): one row, two per row, or one per row, with \\leftskip so every row starts under the question; explicit numbers in older test.tex files still work. QR links must start with http(s):// or tg:// and get #, %, &, _ escaped for the qrcode package. | Only TeX knows the width of a formula; the old JavaScript estimate split short formulas and squeezed long text. |
| D120 | Pictures are prepared in the browser (createImageBitmap + canvas) before the upload: longest side at most 3000 px, PNG/JPEG only, dpi warning below 150 at 12.8 cm (0.8 of an A4 text block). The server stores what it gets. | No image library on the server or in the compiler image; the user sees the result at once, and the stored file is already what the book uses. |
| D121 | Presence in the file tree comes from the awareness states of this instance's live connections (DocManager.presence), polled with the comments; no file locks. | Yjs already merges concurrent edits, so a lock would only block work; a hint is what people need. Cross-instance presence would need the bus to publish per-project state, which the one-computer app does not need. |
| D122 | TeX Gyre text fonts (`fonts-texgyre`) go into the compiler image in a layer of their own; a font that is not installed is explained with a one-click fix (`QuickFix` kind `font`) that comments out the whole font command and sets a font of the same look; "Faqat shu bob" falls back to page-opening topic commands (`\mavzu`) before `\section`, and keeps body definitions over several lines but only top-level settings. | A 2nd-grade workbook asked for `texgyreheros` by file name and came out with no text. A separate layer keeps the rebuild to minutes. A missing font is a common case (Windows fonts in Overleaf documents), so the fix is generic rather than a list of fonts; Noto has Uzbek and Cyrillic letters, which TeX Gyre lacks. Topics are only chapters when the document has no chapter-level command, so `\mavzu` inside `\bob` (mathpro.sty) keeps being a section. |
| D123 | Under XeLaTeX/LuaLaTeX, when the fonts lack only ʻ ʼ, «Tuzatish» maps them to ‘ ’ with newunicodechar instead of replacing the fonts. | TeX Gyre Heros (and many design fonts) has ‘ ’ but not U+02BB/U+02BC, so a workbook's contents read "Qo shish"; swapping the design font for Noto would change the whole book for two letters, as with pdfLaTeX (D-okina). |
| D124 | Phones: one pane at a time below 760px with a bottom bar (files, code, PDF, compile); `desktop/phone.sh` binds the desktop app to 0.0.0.0 via `OVERSELLS_BIND`; `desktop/update-offline.sh` builds the app image on top of the installed one when Docker Hub is unreachable. | Three columns do not fit a phone, and on a phone the work is reading, downloading and small edits; the desktop stays localhost-only by default because it has no HTTPS. Without Docker Hub new web code could not reach the user at all; the installed image already has Ubuntu and Node, so only the Ubuntu and npm mirrors are needed. Building on a fixed `offline-base` tag keeps each update from stacking on the last; `npm ci --include=dev` because that base sets NODE_ENV=production. |
| D125 | New letters Ö Ğ Ş Ç (oʻ gʻ sh ch) as a third script next to Latin and Cyrillic: `latinToYangi`/`yangiToLatin`, project language `uz-yangi`, design titles in it, AI exercises/TikZ converted after generation; TikZ node labels are converted, option lists are not; `\begin{document}`/`\end{document}` in comments are ignored. | The user writes their books in these letters. Keeping the official Latin dictionary and mapping ş→sh at lookup costs no new word list; converting the AI's answer is reliable where asking the model is not. The book had its visible text in TikZ nodes and its options right after commands (`\draw[dashed]` became `daşed`), and a comment mentioning `\end{document}` in the preamble made the converter see an empty body. |
| D126 | Interface language `oz` («Özbekça», the default): built in the browser from `uz.ts` with `latinToYangiText` (keeps `{{placeholders}}`, `` `code` ``, `\\commands`, links, file names), except the keys that name the letters themselves; the server and the AI still get `uz`, their texts are converted where shown; the e2e tests pin `uz` through `storageState`. | One source of Uzbek texts instead of a second hand-kept file that would drift; converting `{{chars}}` or `\\chapter` would break the interface. The official-Latin interface stays one choice away for other teachers. |
| D127 | «Sahifa dizayni» MVP (styles and master pages) behind `PAGE_DESIGN_ENABLED`: the model as JSON comments at the top of a generated `sahifa.sty`; paragraph styles as `\begin{uslub}{id}`, character styles as `\matnuslubi{id}{…}` (both through `\csname`, ids `[a-z][a-z0-9]*`), masters as fancyhdr page styles switched by `\sahifausta{id}`, the chapter master as `plain`; headings stay `\chapter`/`\section` and only change their look (titlesec); the panel is not modal. | One text file keeps History, collaboration and plain-LaTeX compiles working without a second store. Generic environments keep the ids free for new styles and let the converters treat them as keys; keeping the sectioning commands keeps the contents, «Faqat shu bob» and SyncTeX. A modal dialog would hide the code the style is applied to. |
| D128 | «Sahifa dizayni» phase 2 (part 1): margins/columns/microtype/drop caps in the model; `\rasmramka` frames (in flow, wrapfig, fixed on the page via a zref abspage label, full page cover-filled to the bleed); preflight as a `pdf-preflight` job running an inline poppler script in the compile sandbox; templates with `feature: pageDesign` and a `sahifa.json` model turned into `sahifa.sty` at load. | eso-pic's "next shipout" put fixed frames on the wrong page (TeX had not broken the page yet), so the page is taken from a label of the previous run. Sending the preflight script with the job uses poppler already in the image: no rebuild on the user's offline Mac. Generating sahifa.sty from the template's model keeps templates in step with the generator, as dizayn.sty is. Visual handles come next. |
| D129 | Visual mode of «Sahifa dizayni»: sahifa.sty writes the page geometry and fixed frames (file, line, page, box) into the log; the server parses the latest log into a layout; the client draws it over the PDF.js pages and turns drags into mm, written as the margins of the model or the keys of one `\rasmramka` (found by the line TeX reports). Flow frames are not dragged. Also: under LuaLaTeX bosma.sty now restores the page size with the crop marks after geometry. | The log is already stored and needs no new output channel; positions TeX computed are exact, where guessing them in the browser is not. Writing only the dragged keys keeps hand-written code intact. A page being dragged is not redrawn, as a compile finishing meanwhile would replace the element. The LuaLaTeX crop bug was found while measuring frames: the marks were cut off and the page shifted by 15 mm. |
| D130 | «Sahifa dizayni», phase 2 continued: `joy=fon` background pictures, `matnquti` text boxes (also moved in visual mode), workbook helpers, the picture-book and workbook templates, and Word import with styles. The import runs pandoc `docx+styles` with a Lua filter shipped inside the job's shell script (written with `printf '%s'`, no heredoc) and returns `styles.txt`; the server turns it into `sahifa.sty`. Only with `PAGE_DESIGN_ENABLED`; otherwise the old import is unchanged. | No compiler image rebuild (same approach as the preflight). Built-in Word styles (Normal, Heading n, Caption, lists) already map to LaTeX structure, so only custom styles become `uslub`s — the user designs them afterwards instead of us guessing fonts from Word. A page made only of a background and text boxes has no content of its own, so `fon` adds `\null` to make the page exist. |
| D131 | Master backgrounds (rect, line, picture; optional mirroring on even pages) drawn with eso-pic + TikZ from a per-master macro chosen by `\sahifausta`; blank pages set a one-shot switch so they stay empty. Chapter-end ornament via the `cmd/chapter/before` and `enddocument` hooks. Baseline grid shown in visual mode only, from `OVS-G3` (`\baselineskip`, `\topskip`). | The master in force is a global macro, as fancyhdr's page style is; the shipout hook sees the right page parity there. Hooks need no patching of the class. Snapping spaces to the grid automatically is a promise TeX cannot keep with formulas and pictures (spec risk section), so the grid is a check, not a constraint. |
| D132 | The compiler image gets `texlive-lang-arabic` (bidi, arabxetex) and `fonts-hosny-amiri` in a layer of their own; the «Diniy matn» template uses LuaLaTeX with babel `bidi=basic`, `\babelfont[arabic]{rm}[Renderer=HarfBuzz]{Amiri}` (under XeLaTeX `bidi=default` and plain Amiri, chosen with iftex) and paracol (translation left, Arabic right, one row per verse). Paragraph styles there set only size, spacing and colour, not the font. | The user chose to add bidi. The image layer must come before the Uzbek hyphenation layer: installing a TeX Live language package rewrites language.dat and silently dropped those patterns (caught by the Docker e2e tests). LuaLaTeX with HarfBuzz shapes Arabic marks best and needs no package besides babel; bidi.sty is there for XeLaTeX documents people bring. A style font set through `\newfontfamily` would lose babel's Arabic script settings, so the Arabic font stays babel's. |
| D133 | Cover designer: the model in comment lines of `muqova.tex`, the spread drawn with TikZ from the page's bottom-left corner; geometry in shared code (`coverGeometry`) so the panel shows the spine before saving. `POST /cover/pdf` compiles `muqova.tex` as the main file of a render job with all project files. Paper list with typical thicknesses for every common kind (the user asked for all), plus an exact per-book value; the page count defaults to the last PDF's (`Output written … (N pages)` in its log). | The spec had said no estimates; the user wanted all paper kinds, so the values are listed as typical (±10 %) with the exact value one field away. A render job keeps the book's main file and its compile cache untouched. Hard-cover values (2.5 mm board, 3 mm overhang, 7 mm joint, 15 mm turn-in) are common defaults, flagged for checking with the printing house. |
| D134 | IDML import in the server (no sandbox): fflate unpacks only the `.xml` parts, a small regex-based XML reader (no DTD, no external entities, so no XXE) parses them, shared `idmlToLatex` writes `main.tex` and `sahifa.sty`. Stories follow the order of their text frames on the spreads; fonts are listed, not set. | The user confirmed IDML is needed. IDML is generated, regular XML; a dependency-free reader is enough and cannot fetch anything. Fonts from InDesign are rarely installed in the sandbox, and an unknown font stops fontspec, so they are listed for upload and the styles keep the document font. |
| D135 | Templates «Lugʻat», «Oshpazlik kitobi», «Fotoalbom», «Katalog»; sahifa.sty gets `rasmtori`/`\torrasm` (a grid that cover-crops every picture to one height). The dictionary puts each headword into `\markboth{w}{w}`, so `\rightmark` is the page's first and `\leftmark` its last headword (the master's «section» and «chapter» slots). Pictures are small generated PNGs. | A grid with equal heights is what albums and catalogues need and was missing; as a package command it serves every book, and the converter keeps its file argument. Using LaTeX's own first/last mark semantics needs no extra package. |
| D136 | Chapter-head ornament through titlesec's after-code (`\endgraf`, the argument is not long); `joy=yoyilma` draws each half of one cover-filled picture with eso-pic + TikZ on two pages, clipped to that page plus the outer bleed. | The head ornament must sit between title and text, which only the heading's own format can do reliably; a cmd hook after `\chapter` would be eaten as its argument. One picture filled once and clipped twice keeps the halves aligned exactly at the gutter. |
| D137 | Preflight: «short pages» from `pdftotext -layout` lines per page (≤ 3 lines and < 160 characters, no picture: a line or two besides head and folio), and «bleed» when the log has `OVS-BLEED` (written by `tola`, `fon`, `yoyilma`) but the PDF page is no larger than the trimmed page from `OVS-G1`. | True widows are prevented by the penalties already; what slips through in books is the near-empty last page of a chapter. Bleed cannot be seen in poppler's output, but the two sizes tell whether there is room for it. |
| D138 | PDF text import: `pdftotext -layout` (the plain mode drops paragraph breaks and joins hyphenated words itself), paragraphs from first-line indents and blank lines, edges repeated on ≥ 2 pages (or a third of them) removed, a hyphen at a line end joined unless the next word starts with the part before it. | Layout mode keeps what tells paragraphs apart in typeset books; the doubled-word rule saves Uzbek pairs like bir-biri, asta-asta, which a plain join would spoil. |
| D139 | Style mapping as a merge: `POST /page-design/merge {kind, from, to}` rewrites `\begin{uslub}{from}` / `\matnuslubi{from}` in every .tex file through the live documents (collaborators see it, it lands in history) and removes the style from sahifa.sty. Heading styles are not merged. | A mapping table is a list of merges; doing them one at a time keeps each change visible and reversible in «Tarix», and works for any style, not only right after an import. |
| D140 | AI page design from a description: `POST /api/projects/:id/ai/page-design` (AI and page-design flags), structured output in `AI_PAGE_DESIGN_SCHEMA` (nullable fields as `anyOf`, no numeric constraints, both per the API's schema limits), `pageDesignFromAi` cleans ids, clamps sizes and margins, builds the masters and runs `normalizePageDesign`; the panel shows a proposal that changes the design only when accepted and sahifa.sty only when saved. | The spec's «a proposal only» rule; fonts are left out because a font the sandbox lacks stops the compile. Clamping in code instead of in the schema follows the structured-output limits. |
| D141 | The script converter leaves file names alone (a word with a path and a picture/TeX extension), also inside arguments of a book's own commands (`\taom{…}{rasmlar/osh.png}`). Every template is checked in Cyrillic and Ö Ğ Ş Ç: all 18 compile with 0 errors, and a unit test keeps every picture path intact after the change. | Found by compiling the templates in all scripts: the converter only knew the file arguments of known commands, so `rasmlar/osh.png` became `расмлар/ош.пнг`. |
| D142 | Dropping a picture on a PDF page (visual mode): the drop point goes to mm on the trimmed page and through SyncTeX to a source line; `\rasmramka[joy=sahifa,…]{…}{}%` is inserted after that line (the `%` keeps a paragraph's spacing). Cropping stays numeric in the frame form. | A fixed frame belongs to the page its code is on, and SyncTeX already answers «which line is on this page here». Dragging to crop would need the picture's natural size, which only TeX knows, so it would be imprecise. |
| D143 | AI page design from pages of a sample book: `POST /api/projects/:id/ai/page-design-from-book` (multipart, the same file checks and limits as design-from-book), the same schema and cleaning as D140, the prompt asks to follow the pages. | One service method for both, so a proposal from pages is checked exactly like one from words. |
| D144 | The one-person server (`docker-compose.single.yml`) sets `BACKUP_DIR=/backups` (the host's `./backups`) and passes `SMTP_SECURE`. | Found while preparing deployment: only the database was dumped, the project files on the local volume were in no backup; and SMTP over port 465 could not be configured. The nightly cron now also archives the `app-data` volume, the entrypoint makes `BACKUP_DIR` writable for the app user, and a full restore (dump + archive) was rehearsed. |
| D145 | Stage 6 starts on a free Oracle Cloud «Always Free» ARM VM (the user's choice: free first, paid later) with the free `<ip>.sslip.io` address; `install.sh` opens 80/443 in the image's iptables when it rejects other ports (Oracle's Ubuntu). | Moving to a paid server later is a restore from the nightly dump and file archive (rehearsed, D144). Oracle's image firewall would otherwise block Caddy even with the security list open. |
| D146 | The project list shows cards in a grid (coloured initial from the name, compiler chip, relative time in the interface language, icon actions with labels) with a search box, on a warm gradient background; time phrases come from our translations, not `Intl.RelativeTimeFormat`, which has no Uzbek in the browsers' data. | The user asked for a friendlier page; the table was plain. Links and buttons keep their names, so tests and screen readers work as before. |
| D147 | A pending auto-compile is skipped when a compile started after the last edit (edits are counted; a compile records how many it includes). | Pressing Ctrl+Enter right after typing ran the same compile twice; the second replaced the first result, so an AI explanation of its error vanished (found by the AI browser test). |
| D148 | The editor gets the same warm look as the project list, in CSS only (scoped to `.editor-page`): gradient background, the three panes as rounded cards with a gap (desktop), pill buttons in the pane bars, a gradient Compile button, softer gutter and active line, shadowed PDF pages. The mobile layout is unchanged. | The user asked for a friendlier editor; changing only styles keeps every control, test and keyboard path as it was. |
| D149 | Resizable panes: two 12 px borders between the panes take pointer drags; the tree width (150–480 px) and the code/PDF share (15–85 %) go into a CSS variable for the desktop grid only, and into localStorage with the folded tree and tools. The code pane's tools are icons (labels kept for screen readers and tooltips) on a row of their own, foldable into one button. | The user asked to resize the screen and to gather the icons in one foldable place. A variable leaves the mobile layout (one pane at a time) untouched. |
| D150 | «Sahifa dizayni» is on by default (`PAGE_DESIGN_ENABLED` defaults to `true`; `false` still hides it). Before that, an audit fixed: IDML names kept inside comment lines (a newline in a font name or link would have run as TeX), invalid %-escapes, margins over 80 mm and `BasedOn` loops no longer fail an import, line breaks at paragraph edges dropped; the model's JSON is cut by code points (emoji) with U+2028/2029 escaped and read with `\r?\n`; absolute picture/font paths refused; `\matnuslubi{m+m}`; pdfLaTeX gets ʻ ʼ unless the document set them; a visual-mode drag only touches `joy=sahifa` frames and text boxes; `GET /page-design` returns a version (hash of sahifa.sty) that `PUT` may send back, answered with 409 `page_design_changed` when the file changed; an accepted AI proposal keeps styles and masters it does not replace. | The feature had been used for a while behind the flag and the user asked for it for everyone; nothing changes for a project until its owner saves a design (reading writes nothing, tested). The version check is optional so scripts and the «write over it» answer keep working; the drag guard stops a stale line number from editing a frame in the flow. Word import now keeps Word styles for everyone (the styled path was the flag's); the plain path stays for servers with the flag off. |
| D151 | IDML export (`GET /api/projects/:id/idml`, page-design flag): `latexToBlocks` (shared) reads the body as paragraphs with runs — a small LaTeX reader that knows sectioning, «Sahifa dizayni» styles, lists, quotes, captions, footnotes, pictures and text commands, keeps the arguments of unknown commands as text, and counts formulas, drawings and tables; `projectToIdml` writes the IDML parts with one story threaded through a frame per page (`PagesPerDocument="1"`: InDesign creates that many pages of its own otherwise), masters with running heads (page number `<?ACE 18?>`, chapter/section through `MatchParagraphStyle` text variables), inline picture frames linked as `file:Links/<name>` (InDesign resolves it next to the .idml), and the parts the minimal document needs (styles' root groups, Black/Paper/Registration, Solid stroke); the server zips `mimetype` first and stored, and packs pictures and uploaded fonts with it when there are any. The import learnt the facing-pages master margins and to skip master stories. | IDML is the format InDesign opens without loss of its own objects; generating it from our model keeps the conversion in Node (no sandbox job). The text is one story because LaTeX decides the breaks, not frames; InDesign re-flows it with its own fonts. Each IDML element was checked by opening the result in InDesign 2026 through AppleScript (`do script` of a JSX that opens, counts pages, overset stories, missing fonts and links, and exports a PDF): all ten templates open with no overset text. Formulas cannot become InDesign math, so they are made readable rather than left as raw LaTeX. |
| D152 | Stage 3 of «Sahifa dizayni»: (a) a `joy=sahifa` frame on an even page of a two-sided book with x + width > \paperwidth is drawn in two TikZ-clipped parts, the second on the next page at x − paperwidth (`\sahifa@frameat` at shipout, nine expanded arguments); (b) `baselineSnap`: `\sahifa@snap` (nearest) and `\sahifa@snapup` (up) multiples of the body `\baselineskip` taken at `\begin{document}`, in `\addvspace`, `\fontsize` and `\parskip`; titlesec spaces as numbers worked out in `\AtBeginDocument` (titlesec reads them through calc, which cannot take `\dimexpr`), and an after-code `\sahifa@gridalign` that adds the space that puts the next baseline on the grid from `\pagetotal − \topskip`; flow pictures in a box padded to whole lines placed on the previous baseline; (c) preflight check `cover-spine` with a `coverPages` fix (`POST /preflight/cover-pages`); (d) a pdf.js TextLayer over rendered pages in visual mode, the selection's first point → SyncTeX → `findSelectionInSource` (a tolerant regex of the selection, the nearest match to the line within 40 lines, not in comments) → `applyCharacterStyle` on the shared Y.Text. | Each was checked where it matters: the spread and the grid by compiling in the sandbox and reading the PDF (pdftotext bounding boxes: body lines within 1 pt of the grid instead of 3–10 pt), the PDF selection by a Playwright test that selects on the page and finds `\matnuslubi` in the code, the IDML grid by opening it in InDesign. Snapping to the measured \pagetotal after headings replaced an estimate of titlesec's spacing, which was 2.7 pt off. The yoyilma and cover were already there as full-spread pictures and the spine calculation; what was missing is a frame of any size across the gutter and noticing a stale cover. |
| D153 | The Docker runner runs a job again (up to twice) when the sandbox says it could not unpack its input (exit 3 with tar's "does not look like a tar archive"). | Docker Desktop on macOS sometimes drops the start of what is written to an attached stdin: measured 1 compile in 25 failing in 0.2 s with no log ("The compiler did not produce a log"), which made browser tests flaky and would hit the desktop app's users the same way. Nothing ran in such a job, so running it again is safe; after the change 60 compiles in a row succeeded. |
| D154 | «InDesignʼda ochish» in the desktop app: a custom URL scheme `oversells-indesign://open?ticket=…` handled by an AppleScript applet that `install-app.sh` builds with `osacompile` (URL types and LSUIElement added with PlistBuddy, signed again ad hoc); the applet runs `open-in-indesign.sh`, which accepts only a ticket of `[A-Za-z0-9_-]{20,64}`, downloads `GET /api/idml-ticket/:ticket` from `127.0.0.1:<port baked at install>` with curl, unpacks with `ditto` and runs `open -a` on the newest `/Applications/Adobe InDesign */Adobe InDesign *.app`. Tickets (`POST /api/projects/:id/idml/ticket`, read access) are 24 random bytes, one project, two minutes, one use, kept in memory. `/api/features` gives `indesign` from `$DESKTOP_STATE_DIR/indesign`, which the launchers write on every start (`desktop/mac/indesign-state.sh`) when InDesign and the helper are there; the desktop compose mounts `./desktop/state` read-only. | The app runs in Docker and cannot start programs on the Mac; a URL scheme needs no server on the Mac and is what browsers already ask the user about. The ticket keeps the download working without the browser's cookie and without the helper holding any secret; any web page could open such a link, but without a valid ticket for this computer it gets nothing, and the helper never takes a path, host or command from it. The state file instead of an environment variable follows InDesign being installed or removed without recreating the containers. Tested end to end on this Mac: the link opened through LaunchServices put the package into Documents and InDesign 2026 opened it with its picture linked. |
| D155 | CorelDRAW: a package of PDFs instead of a .cdr (`buildCorelExport`: latest successful PDF, the cover rendered from `muqova.tex`, `Rasmlar/`, `Shriftlar/`, `OQING.txt`, and `.oversells` = `app=coreldraw` for the helper); tickets get a `kind`; the helper became «Oversells Yordamchi» (`oversells-open://`, the old scheme still accepted), `oversells-open.sh` opens an `.idml` with InDesign or, for a CorelDRAW package, the book PDF with CorelDRAW; `apps-state.sh` writes `indesign` and `coreldraw`; `/api/features` gives both. | CorelDRAW's .cdr has no public specification and no writer outside Corel; its PDF import keeps text editable, which is what a publisher needs to adjust a layout or a cover there. CorelDRAW is not installed on the development Mac yet: the chain was tested to the end with Preview standing in for it (`OVERSELLS_COREL_APP`), and the InDesign chain again through LaunchServices with the new scheme; opening in CorelDRAW itself is left to the user once it is installed. |
| D156 | A second AI provider: `AI_PROVIDER=gemini` makes `GeminiAiClient` the `AiClient` (REST `POST /v1beta/models/{model}:generateContent` with `x-goog-api-key`, `systemInstruction`, attachments as `inlineData`, `generationConfig.responseMimeType` + `responseJsonSchema` from the same schemas, thought parts left out of the answer, thinking counted as output; SAFETY-like finish reasons and `promptFeedback.blockReason` → `ai_refused`, `MAX_TOKENS` → unavailable, 429/503 tried once more, then `ai_busy`). Default model `gemini-3.8-flash` (on the free tier), `GEMINI_MODEL` to change it. Claude stays the default. | The user wants the free tier. The AI features already go through one `complete(system, prompt, attachments, schema)` call, so a provider is one class; the REST API needs no new dependency. Written from Google's API reference (field names checked there, not recalled) and tested against a local mock; the prompts were tuned on Claude, so Gemini's answers are to be checked in use. On the free tier Google may use the content sent to improve its products (its pricing page), which the README states. |
| D157 | «AI oʻqituvchi»: a fixed button in the editor's corner with a chat panel; `POST /api/projects/:id/ai/chat` (write access, kind `chat` in the daily quota) takes the question, up to 20 earlier turns (10 are sent), and the selection or the lines around the cursor; the answer is `{answer, latex | null}` in a JSON schema; the robot is our own SVG drawing in the look the user showed. | The user wanted an always-visible assistant like the reference picture. The client keeps the conversation so the server stores nothing new; the context is what the user is looking at, so a question like «explain the error here» needs no other input. Checked with a real Gemini answer in the browser, which also used the template's own `\\muhim` macro offered through the design helpers. |
| D156 | The editor's downloads (PDF, Word, EPUB, ZIP) are one «⬇ Yuklab olish» menu, held in the top right corner of the top bar on a desktop (absolute, with room kept on the right however the bar wraps) and first on a phone; `AppExportMenu` items can be download links. Playwright finds the browser installed next to it at `/opt/pw-browsers/chromium` too. | The user asked for the download button in the top right corner; four separate buttons wrapped across two rows. |
| D157 | Downloads from the editor are fetched first (`api/download.ts`) and saved from memory: the menu button shows «⏳ … tayyorlanmoqda…» meanwhile and ignores more clicks, a toast names the saved file (from `filename*` of Content-Disposition) and the Downloads folder, and a refused download shows the server's message (a failed Word/EPUB conversion gets its own advice: PDF or ZIP still work). | The user said downloading did not work well: Word/EPUB of a big book took seconds with no sign, an error opened a page of JSON, and the app window shows no download bar. |
| D158 | «PDF» is always in the download menu. It saves the shown PDF when that is the whole book and nothing was typed since; otherwise it waits for a running compile, compiles the whole book (`compile({ whole: true })` now returns the finished job) and saves that; a book that makes no PDF says to look at «Xatolar va ogohlantirishlar». | The user asked for PDF download: the item was hidden until a compile had made a PDF, and after an edit or with «Faqat shu bob» it gave an old or partial PDF. |
| D159 | «⚙ Sozlamalar» (`/settings`, linked from the name and a gear in the user menu): name (`PATCH /api/auth/me`), language, password change with the current password (`POST /api/auth/password`; the other sessions end, this one stays), the number of logged-in devices and «Boshqa qurilmalardan chiqish» (`GET /api/auth/account`, `POST /api/auth/logout-others`). No Google or other third-party password is ever stored: the forms carry `autocomplete=username/current-password/new-password` so the browser's own password manager remembers them. | The user asked for a settings button where the login and password are kept; storing a Google password is unsafe and against Google's terms, so the user chose the settings page with the browser remembering the password (and no Google sign-in for now). |
| D160 | With `AI_PROVIDER=gemini` a Claude key (`ANTHROPIC_API_KEY`) is the backup: `FallbackAiClient` asks Gemini first and Claude when Gemini answers `ai_busy` or `ai_unavailable` (busy, out of its free limit, not reachable); a refusal is final. With only the Claude key, Claude answers. | The user wanted a backup key. A second Gemini key from the same project shares its limits, and more projects to get round them break Google's terms; a paid Claude key is a real second provider. |
| D161 | «Mundarija» lives under the file tree and reads only the open file (headings `\part`…`\paragraph`, starred ones marked, `\input`/`\include`/`\subfile` as links that open the file); it is re-read 0.4 s after typing stops. The editor tells side panels about changes through a small subscription (`editor/events.ts`), so a key press does not re-render the whole editor page. Words are counted without the preamble, comments, commands with non-text arguments and formulas; formulas are counted apart. | Every compared editor (Overleaf, TeXstudio, VS Code) has an outline; a book in one file of 1000+ lines needs it most. A project-wide outline would need every file's text live; the `\input` links cover moving between chapters. |
| D162 | Formula preview with KaTeX: the formula around the cursor (a tooltip that follows typing) and the one under the mouse; `$…$`, `$$…$$`, `\(…\)`, `\[…\]` and the amsmath display environments (as `aligned`/`gathered`, labels and tags dropped). KaTeX is a separate chunk loaded on first use; textbook functions (`\tg`, `\ctg`, `\arctg`, …) and one-line `\newcommand`/`\DeclareMathOperator` of the file are given to it. | Checking a formula without compiling is the most common ask from the comparison (Overleaf, TeXstudio, LyX). KaTeX is fast and small next to MathJax; what it cannot draw shows in red in the preview and is still compiled by TeX as before. |
| D163 | Symbol palette and table wizard insert through `insertMath`: CodeMirror snippet syntax (#{} fields, Tab between them), `$…$` around it when the cursor is in text (`\[…\]` for several lines), the selection becomes the first field. The palette stays open over the code (kept per browser); tg/ctg are put in as `\operatorname{tg}` so they compile without the design package. | Teachers who do not remember commands asked for buttons; the wizard covers tables, three matrix kinds and systems, which are the slowest to type by hand. |
| D164 | `\ref{`-like commands complete with `\label`s of the open file (live) and of the project's other .tex files; `\cite{` with keys of its .bib files. Other files are read through the file API once per version (`updatedAt`) after the project opens; the completion closes the brace if it is missing. | Labels usually sit in one chapter file and are referred to from another; reading other files once is cheap and needs no new server code. |
| D165 | Dark theme: `data-theme` on `<html>` swaps the CSS colour variables, plus overrides for the places with fixed colours; CodeMirror uses One Dark through a compartment. The choice is per browser, light by default (not taken from the system setting); PDF pages and the formula preview stay white. | Long evening work; following the system setting would have switched people's editor to dark without asking. |
| D166 | On a phone the «AI oʻqituvchi» button sits above the editor's bottom bar of pane buttons. | It covered the ▶ compile button (found by the phone e2e test). |
| D167 | Changing numbers live in the bank question itself: `\parametrlar{…}`, `\shart{…}`, `\son{…}`, evaluated by a small parser of our own (no `eval`); each variant draws its numbers from the test's seed, retries until the conditions hold (500 tries) and again when answers coincide. In the bank document testlar.sty prints the definitions and `\son` as boxed formulas. | The bank stays plain LaTeX that compiles (D103); a teacher writes one question and gets a different one per variant with the right answer computed, which no compared editor does. `eval` on text from a shared project would run code in other people's browsers and on the server. |
| D168 | The question bank is per user in the database (`BankQuestion`: the `savol` body, topic, grade, difficulty, plain text for search, a hash against duplicates), not a project file. Meta is written into `\begin{savol}[mavzu=…, sinf=…, qiyinlik=…]` when a question goes back into a project, and read from it on import. Up to 5000 questions. Picked questions become `bank-savollar.tex`, then the existing Test dialog makes the test. | Questions are reused across classes and years, so they cannot belong to one project; keeping the LaTeX form means nothing new to learn and nothing lost in a round trip. |
| D169 | The graph wizard writes pgfplots (functions, bar and line charts) and pgf-pie (pie charts) code the teacher sees first; functions are typed in school notation (implicit `2x`, `|x|`, `tg`) and turned into pgfplots syntax, radians. It adds the package after `\documentclass` when missing and moves a graph out of the preamble. | Both packages are in the TeX image already; the code stays editable afterwards, unlike a picture. |
| D170 | Online tests store a copy of the questions (TestQuestion[] as JSON), not a link to the bank, so editing the bank does not change a test students already took. A student needs no account: a name and a random per-attempt secret (only its SHA-256 is stored) kept in the browser to come back and hand in. The variant comes from a seed kept on the server with the key; the right answers leave the server only after hand-in; the first hand-in counts; one minute of grace after the time limit, later hand-ins are kept and marked late. Public routes are rate limited per IP. | Students in a class have phones, not accounts; a secret per attempt stops others handing in for them without a login. Keeping the key on the server is the only way a phone page cannot reveal it. |
| D171 | In the IDML export formulas and TikZ drawings are pictures set by LaTeX: one document with the book's preamble plus `preview` (tightpage), every formula/drawing (identical ones once) in a box whose height, depth and width go to the log (`OVS-SNIP`), compiled once in the sandbox into `Links/formulalar.pdf`; each is an inline PDF frame of its page (`PDFAttribute PageNumber`), an inline one with `AnchorYoffset` = −depth. Cached in storage under the hash of the source; a failed compile falls back to the text form with a warning. The LaTeX goes into the frame's Label (`oversells:latex`) and the IDML import puts it back. | A maths book has formulas on every page; text approximations lose fractions, roots and matrices and InDesign has no maths of its own. One compile for all of them is as fast as a single one (1–2 s); LaTeX's own box sizes keep the baseline exact, unlike measuring the ink. The Label makes the round trip lossless. Not checked in InDesign itself (not installed here): verified by the IDML structure, the round trip and the real compile. |
| D172 | Tables go to InDesign as real tables: `tabular`/`tabular*`/`tabularx`/`longtable` are parsed into a grid (column spec with `|`, `p{}`, `X`, `>{\\centering}`, `*{n}{}`; rows and cells split outside braces, environments and maths; `\\multicolumn`, `\\multirow`, `\\hline`/`\\cline`/booktabs rules with their weights) and written as an IDML `Table` with merged cells (the covered places have no `Cell`) and cell edge strokes; a merged cell's edge has a rule only where all its columns have one. The IDML import turns any InDesign table back into a `tabular`, choosing booktabs when the outer rules are heavy and there are no vertical ones. | Tables are common in textbooks and tab-separated text has to be rebuilt by hand in InDesign. Building the table from LaTeX's own description keeps widths and rules; reading tables back makes the round trip complete. Not checked in InDesign itself: verified by the IDML structure, the round trip (the same `tabular` comes back) and compiling it. |
| D173 | The book's fonts travel with the InDesign and CorelDRAW packages: a sandbox script (sent with the job, like the preflight) lists the fonts of the last compiled PDF with `pdffonts` and copies their OpenType/TrueType files found by fontconfig or kpsewhich; the result is kept per compile. CorelDRAW also gets the PDF with its text as curves (Ghostscript `-dNoOutputFonts`; Ghostscript added to the TeX image, and by `update-offline.sh` to an installed one), and the Mac helper installs the package's fonts into `~/Library/Fonts` when missing (file names checked). Type 1 TeX fonts are not packed (InDesign dropped Type 1); fonts of formulas are not warned about. | «Font missing» was the first thing seen when opening an export. Every font in the TeX image has a free licence, so packing them is allowed; reading the PDF tells exactly which ones the book uses. The outlined PDF is the safe choice for print and checks in CorelDRAW. Not checked in InDesign or CorelDRAW themselves (not installed here). |
| D174 | The IDML import also takes the `.zip` of an InDesign package: the `.idml` nearest the top, `Links/` pictures (PNG, JPEG, PDF) into `rasmlar/`, `Document fonts/` into `fonts/` (500 MB unpacked at most; a file over the upload limit is skipped). The text is read twice: first to check it and learn which pictures are linked, then with the uploaded paths, so inline frames become `\\includegraphics` at their width. The CorelDRAW package gets every page as its own PDF (`pdfseparate`) and the cover in CMYK (Ghostscript `ColorConversionStrategy=CMYK`). | Pictures listed but not brought back meant uploading them by hand; InDesign's own Package command already gathers them, so taking its ZIP is natural, and Oversells' own package round-trips. A big book opens slowly in CorelDRAW as one PDF; printers ask for CMYK covers. Not checked in InDesign or CorelDRAW themselves. |
| D175 | The IDML export sets InDesign's composition like a book designer: paragraph composer, word spacing 80/100/133, hyphenation limits, Keep Lines Together 2/2 from `widowControl`, optical kerning and balanced ragged lines in headings; `microtype` becomes optical margin alignment (size = body size) and glyph scaling 98–102 %. Chapter ornaments are real paragraphs in two «Bob bezagi» styles (stars and fleuron as text, the rule as a 30 mm paragraph rule), placed as `sahifa.sty`'s hooks place them; the import turns them back into the design's settings and microtype from the story preference. The story language stays «[No Language]». | InDesign's defaults (single-line composer, no widow control) look worse than the LaTeX output the user approved; ornaments missing in InDesign was a visible difference. The language: InDesign has no Uzbek, and a Language element with an unverified id could break opening the file; without InDesign to check, the designer sets it (Turkish for Latin Uzbek, Russian for Cyrillic) in the Normal style. |
| D176 | The IDML export brings a style kit: paragraph style folders (headings stay at the root, so the TOC entries and text variables name them plainly), a table style with body and header cell styles, header rows only for booktabs (`\toprule` … `\midrule` within the first three rows, no merged cell across), object styles «Formula» and «Rasm», and a TOC style with three levels and a dotted leader. The import skips the kit's styles and the export's own extras by name. | A designer expects to change tables, frames and the contents in one place, not hundreds of local overrides. Header rows from `\hline` tables are not guessed: every row has the same rule there. The header look (bold, 8 % tint) differs from the LaTeX PDF on purpose, as the approved plan asked; the LaTeX rules stay local cell strokes so the tables still match. Not checked in InDesign itself. |
| D177 | Book colours (`bookPalette`: styles, then the cover, each hex once) become named InDesign swatches with CMYK twins in two colour groups, and a CorelDRAW palette (.xml) plus an Adobe Swatch Exchange file (.ase) in the CorelDRAW package. CMYK is the simple formula, not a profile conversion. The package also gets the book with crop marks and TrimBox/BleedBox (each page on a 12 mm larger page, XeLaTeX + eso-pic, `\XeTeXpdfpagecount`) and the cover with its guides (trim, bleed/turn-in, folds, 10 mm safe area) drawn from `coverGeometry`; both compiled through `render` with generated files, so the TeX image needs nothing new. The Mac helper skips these PDFs when choosing the book. | Designers and printers ask for named, grouped swatches, marks and boxes; the cover already carries crop and fold marks in its slug, but placing things needs the lines across the whole spread. A profile-based CMYK (Ghostscript's) would differ from the swatches slightly, so the guide says the twins are a starting point. Not checked in InDesign or CorelDRAW themselves. |
