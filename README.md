# ServerHub

ServerHub is a full-stack server operations panel for local or self-hosted environments.
It combines a TypeScript/Express backend with a React/Vite frontend to manage:

- authentication and user preferences
- monitoring and logs
- database and file operations
- cron jobs, services, connections, and requests
- Inventary: hierarchical inventories for personal storage, archives, libraries, and shops

## Monorepo Structure

```text
serverhub/
  backend/   # Express + TypeScript API
  frontend/  # React + Vite dashboard
  desktop/   # Electron app (macOS, Windows, Linux)
```

App pages load on demand. While an app's code loads, its loading screen shows dot-grid light waves
spreading from the top left, soft halos and the icon in its manifest colors. When supported, it also counts resource
requests completed during the wait; these can include unrelated concurrent requests and do not
indicate success or full app initialization. Reduced-motion preferences disable the animation;
loading finishes immediately when the page is ready, with no minimum delay.

## Disk Map index

Monitoring's Disk Map shows the on-disk size of its folder index next to Rescan. Clear cache removes
the saved index and its in-memory copy; the displayed folder remains visible and the next scan rebuilds
the index. This does not clear the separate large-files cache or delete user files. Storage tools are
available to administrators only.

## Environments

Environments (e.g. Famille, Shopify, Admin) are isolated contexts, each with its own members, enabled apps (dock list and order), top banner, contacts, calendars/tasks, message channels and inventories.

- The active environment is picked from the top-bar switcher; switching reloads the page and shows a context-change notice. Three Settings sections change the active environment only (switch to another one to change it): `/settings/environment` (identity, banner, server access, and visibility and deletion in the danger zone), `/settings/users` (people, invitations, and a Groups tab) and `/settings/applications` (enabled apps and dock order).
- Any registered user can create an environment and becomes its administrator. Creation only asks for its identity: name, description, color, icon (an uploaded image, optional) and visibility (private or public). It starts with every app and one default group; apps, groups and people are managed afterwards in Settings.
- **Permission groups**: every member belongs to one group. A group gives each app *no access*, *read only* or *full access*, and opens parts of the environment settings (identity, apps, banner, people, sources). Groups are managed in Settings → Users → Groups by environment administrators, who are not limited by any group. Someone allowed to manage people cannot give more access than they have. The API enforces all of it: `403 APP_FORBIDDEN`, `APP_READ_ONLY`, `ENVIRONMENT_PERMISSION`.
- A new public environment starts with a default group that does not open Graph: anyone who joins gets that group.
- *Full access* to Graph lets a graph use any source of the environment, even without the Sources permission. *Read only* sees graphs and runs them as they are saved.
- Graph, Files and Sources are native apps: always installed and in the dock. Groups can still be refused them, and Files needs server access.
- Apps that reach the server itself (Files, Monitoring) need *server access*, which only a platform administrator can give to an environment.
- The frontend sends the active environment in the `X-Environment-Id` header (messages use the `:workspaceId` path segment; the WebSocket requires `token` and an accessible `workspaceId`). Apps disabled in an environment are rejected by the API with `403 APP_DISABLED`.
- Data created before environments existed is migrated into the first (primary) environment, and accounts created with the `/api/users` API join it automatically.

## Accounts

- **Sign-up** (`/signup`, from the landing page or an invitation link): full name, optional display name and title, email, password, photo, then an optional passkey. From the landing page it leads to the setup of a first environment, from an invitation to the page that joins it.
- The platform is run by Polarstar, not by the people who use it: there is no user management in the app. `SIGN_UP` in `backend/.env` says who can open an account: `open` (anyone, default), `request` (a platform administrator accepts each one in Settings → Requests) or `invitation`. Platform administrators can still manage accounts through the `/api/users` API.
- Password resets and email checks are sent with Resend (`RESEND_API_KEY`, `APP_URL`). Without it, no such email is sent.
- Invitations are emailed by the platform with Resend, else from a mail account of the environment when it has one; otherwise each person has a link to send them. A link works once.
- **Settings → Account**: profile, photo, email, password, passkeys, and signing out other devices.
- Passkeys need HTTPS (or `localhost`) and belong to the domain they were created on: changing the domain means adding them again.

Tests: `cd backend && npx tsx --test tests/accounts.test.ts tests/invitations.test.ts tests/permissions.test.ts`
and `cd frontend && ../backend/node_modules/.bin/tsx --tsconfig tsconfig.app.json --test tests/environment-permissions.test.ts`.

## Globe, Map and Satellites

Globe (`/globe`) combines location search and satellite imagery controls with its existing 3D tracking view.
The toolbar groups search/geolocation, sources, annotations and panels with visual separators.
The Layers panel (`K`) holds the tile providers and a Display section: 2D/3D, place labels, lighting, the 2D grid,
locations, orbits and data layers. Their shortcuts also work with the panel closed.
Keyboard shortcuts: `F` or Space for search, `M` for geolocation, `W` or Escape to stop following an object and center the 3D view on the Earth again, over the same place (its button only shows when the Earth is not the center), `L` for labels, `G` for the 2D grid, `H` for
lighting, `P` or `O` for the Display section of the Layers panel, `T` for tracked objects, `K` for layers, `Y` for the timeline, `D` to switch 2D/3D,
and `V` for 2D satellite mode (Enter locks/unlocks its area). `R` opens Sources: what the file picker has
selected (locations, moving objects, objects in orbit, trajectories, layers), in a collapsible section per graph. Each section has its own search, and
with several graphs a common one applies to those without their own; they narrow the lists and the map together, even once the window is closed. The cross of a graph, or
of one of its outputs, removes it from the map. In the file picker, a click on a check mark (or ⌘/Ctrl-click on the row) adds or removes a source. Clicking an object, in a list or on the globe, opens its details. Shortcuts do not run while typing,
inside dialogs or with modifier keys. Button hints follow Display settings, including visibility while holding Alt.
Search locations from the toolbar or the magnifying-glass panel. Use the scan icon to toggle the satellite area-selection
view in 2D. The Layers panel's 2D/3D control switches between Cesium's flat map and globe. The 2D view has the legacy
tile grid, toggled by Map grid in the Layers panel. Tracking feeds, objects, orbits and the simulation timeline are available only
in 3D. Switching views releases camera tracking and any satellite area lock, while preserving imagery and display
preferences. Locking an area prevents camera movement until unlocked; the date controls are a preview and do not change
the imagery. The selected base provider is shared between modes. Use Place labels (`L`) in the Layers panel to toggle the
Esri Dark Gray Reference labels separately from the Waymarked Trails overlays. The labels are provided by Esri,
HERE, Garmin, OpenStreetMap contributors and the GIS user community. In normal mode, right-click the globe for the map menu (copy
coordinates, add a point, measure or draw from there). Enable Globe in environments with an explicit app list.

**Annotated maps.** The toolbar's Annotate button (`N`) opens a vertical toolbar on the left: select and edit (`1`),
points (`2`), coordinates (`3`), circle (`4`), rectangle (`5`), polygon (`6`) and distance (`7`), then colour, undo / redo,
delete, list, show / hide and save. Enter or a double-click ends a polygon or a distance, Backspace removes its last
point, Esc cancels. In Select, drag an annotation to move it, its handles to reshape it (the small ones add a
corner), or just outside a corner of a rectangle to turn it. Clicking an annotation opens its details, even with the
tools closed; double-click it to rename it.
Distances and areas are computed on the WGS84 ellipsoid. The pointer's coordinates are shown at the bottom; click them to
switch between decimal degrees and degrees, minutes, seconds.

A map is a `<name>.map.json` file of Files (the `Maps` folder of Assets by default): a GeoJSON FeatureCollection
other mapping tools can read, circles being written as polygons. Open one from the file picker, or by opening it in Files
(`/globe?map=<path>`). Changes save automatically; if the file was changed elsewhere, saving stops and you choose which
version to keep. Until it is saved to a file, a map stays in the browser as a draft. Saving needs the Files app in the
environment. Tests: `cd frontend && ../backend/node_modules/.bin/tsx --tsconfig tsconfig.app.json --test tests/globe-annotations.test.ts`.

Orbits in the Display section of the Layers panel chooses which orbits and trails of moving objects are drawn. Tracked Objects offers independent controls
for each object's model, point and label visibility, and its trajectory. The global orbit toggle temporarily hides
trajectories without changing those individual settings. Hiding a followed object stops camera tracking.

The legacy Map (`/map`, including `/map/:lat/:lng/:zoom`) and Satellites (`/sat`) routes remain available under
their existing access settings, but are hidden from Applications and the dock while the merge is being confirmed.
Map supports copying coordinates on right-click. The legacy Satellites request browser is an example, not a
ServerHub file browser.

Tiles are loaded from the selected external provider. Location searches are sent to the configured Photon service
(`VITE_PHOTON_API_URL`), without ServerHub credentials. Browser geolocation requires the user's permission.

## Graph, Feeds, Camera and Globe

- **Graph** (`/graph`) provides the original graph editor and sample entities. Its graph is kept in the current browser session, separately per environment; it is not shared or saved on the server.
- **Feeds** (`/feeds`) stores video feed URLs per environment. HLS playback uses native browser support or hls.js; direct playback requires the provider to allow browser access. With detection enabled, HLS playlists and media are relayed through ServerHub, which must be able to reach their public HTTP(S) addresses. Embedded URL credentials are visible to environment members and the provider.
- **Camera** (`/cam`) opens the local camera in Feeds. Camera permission and a secure browser context are required. Feeds downloads COCO-SSD models when needed and stores them in the browser; the Detection panel shows download progress, size and storage status, can remove a model, and lets you search and select the supported object classes. Browser storage may be cleared or unavailable.
- **FLIR** (`/flir`) is a standalone, full-screen camera view opened from Camera. It has no ServerHub header or dock, shares Camera's app access setting and provides a thermal-style display, zoom/pan, HUD and object tracking; webcam permission is requested separately.
- **Globe** (`/globe`) displays imagery, objects in orbit and moving objects such as aircraft. These come from graphs: the *Aircraft (ADS-B)* template of Graph, with adsb.lol saved as a REST API in Sources, shows aircraft and lets you search them; imagery is loaded from the selected provider. The *Ships (AIS)* template does the same for ships around Finland and the northern Baltic Sea, with Digitraffic (no key). Recorded flights (a CSV of positions and a 3D model) come from Graph: see *Trajectories* in `frontend/src/apps/graph/README.md`.

The ISS model is based on [3December 2021 - International Space Station](https://sketchfab.com/3d-models/3december-2021-international-space-station-a91871ba086749a492c12976cdcf321b) by [Jack Kelly](https://sketchfab.com/slightlyintelligent), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Interfaces

Sources (`/sources`; `/settings/sources` and `/data-sources` redirect there) is a native app, in the dock with Files and Graph.
A group needs access to it to open it; changing connections takes the *sources* setting, which opens the app too.
The catalogue supports CSV, TSV and Excel (.xlsx) upload and download, of any size (up to five files at a time). They are stored in the Assets space of Files, in the folder chosen at upload; from 100 MB a confirmation shows the size first. These files open in Table, which edits and saves them.
Files are stored in SQLite per environment; destination is a folder label, not a server filesystem path or
public URL. Files are deleted with their environment.

PostgreSQL and MySQL / MariaDB catalogue entries create real, persisted connections in the active environment.
Environment administrators can create, edit, remove and test them; members can browse/query them through Database
when that app is enabled. A test executes `SELECT 1`, not a simulated check. Saving does not imply connectivity;
the last saved-configuration test is displayed separately and cleared after edits. Testing an unsaved draft does
not change that status. Actual read/write permissions are enforced by the SQL account.

Connections support direct access or SSH password/private-key authentication. SSH requires a pinned
`SHA256:...` host-key fingerprint obtained through a trusted channel; unknown/changed keys are rejected.
Database TLS defaults to verified certificates and hostnames, with an optional custom PEM CA; it can be explicitly
disabled for local databases. SSH forwarding is bound only to loopback and closes with each operation.
Connection establishment is limited to 10 seconds, PostgreSQL statements/queries to 30 seconds, and MySQL socket
inactivity to 30 seconds.
The backend connector tests use isolated TCP/SSH protocol fixtures and OpenSSL-generated temporary TLS certificates
(`cd backend && npx tsx --test tests/connections.test.ts`); OpenSSL must be available to run these tests.

SQL connection configurations, including database passwords and SSH keys/passphrases, are encrypted with AES-256-GCM.
Public API responses never return those credentials. Set `DB_CREDENTIAL_KEY` to a base64-encoded random 32-byte key,
or ServerHub generates `backend/storage/db-credentials.key` with owner-only permissions (relative to backend cwd).
Back up the key separately and restrict access to it; losing/changing it makes saved credentials unreadable.
Deploy ServerHub behind HTTPS. Encryption does not protect against an attacker with access to both the key and storage.

Existing global SQL connections are moved, preserving IDs and saved queries, into the primary environment on first
connection access. Other environments do not inherit them. Legacy configurations retain TLS disabled to preserve
connectivity; review and enable TLS after migration. Old database/WAL copies and backups may still contain legacy
plaintext credentials and must be treated as secrets. Database browser selections and SQL drafts are now scoped
per environment. Other provider entries remain explicitly session-only demos; REST/scraper browse and standalone
SSH Connect are not implemented.

## Copilot (AI)

The Copilot is a chat panel built into the shell, like Desktop: open it from the **Copilot** button of the dock
(next to Search) or with `Ctrl+.` (`⌘.` on macOS), on top of any app. It stays open while you navigate, and an
answer keeps streaming when the panel is closed. The panel is the chat; its top bar has a **History** toggle,
New conversation, a link to its settings, Expand and Close.

- **Chat**: pick the agent by its name under the composer (switchable at any turn of a conversation); answers stream
  in, with light Markdown (code blocks with copy), a Stop button and the tokens of each answer.
- **History** (toggle): your conversations (personal, per environment), grouped by date; search, rename, delete.

**Settings → Copilot** has two views:

- **Agents**: the environment's AI agents (added, edited, tested and removed by environment administrators; members
  see them read-only). They are also listed in Sources → AI Agents.
- **Usage**: tokens consumed per hour (24 h) or per day (7/30/90 days), by agent or by model, with totals, tables by
  agent, model and (environment administrators, "Everyone") by user, and the recent calls.
- **Ollama** (environment administrators): pick a server (an Ollama agent's, this server's `127.0.0.1:11434` or
  another address) to see whether it runs, its version and whether a newer Ollama release exists (GitHub, checked at
  most every 6 hours; `OLLAMA_UPDATE_CHECK=off` disables it), its systemd service and CLI (system instance on port
  11434), the host CPU and memory, and the models loaded in memory. Installed models list their size, parameters,
  quantization and details (context length, capabilities, parameters, license). **Check for updates** compares each
  model's local manifest digest with the Ollama registry's; outdated models get an Update button. Download any model
  of the Ollama library by `name:tag`, with live progress and cancel; delete models.
  When a newer Ollama exists, **server administrators** (not environment administrators) get an **Update** button for
  this server's Ollama (Linux, port 11434): after confirmation ServerHub runs the official install script
  (`curl -fsSL https://ollama.com/install.sh | sh`, downloaded completely before it runs) as root, or with
  passwordless `sudo`, and shows its log live. It keeps the models, restarts the service, runs once at a time, keeps
  running if the page is closed and is logged with the administrator's name. Otherwise the command is shown to run
  on the server. `OLLAMA_INSTALL_SCRIPT_URL` and `OLLAMA_SYSTEM_URL` override the script and the system instance.

System Monitoring also shows an **Ollama** widget for this server's Ollama (hidden when Ollama is not installed):
version, installed models with their parameters, quantization and size (largest first), which are loaded in memory,
until when, on CPU or GPU, and the RAM and GPU memory they take. It refreshes every 15 seconds
(`GET /api/monitoring/ollama`).

Agent providers: Claude (Anthropic API key),
any OpenAI-compatible API (OpenAI, Mistral, Groq, OpenRouter, Gemini, LM Studio, vLLM… via its base URL) and Ollama
(local or remote, reached from the ServerHub server). An agent is a name you choose ("Fast", "Instruct", "Reason"…)
for one model of one provider, with its instructions (system prompt); it can be disabled. Agents are opaque to
members: the API gives them only each agent's name, the chat and their conversations never show the provider or the
model, provider errors reach them as a generic message (the details stay in the server log and for administrators),
and the server always uses the agent's model whatever the client asks. Environment administrators see and edit the
configuration in Settings → Copilot, and usage by model.
**Claude Code (CLI)** agents use the `claude` CLI installed on the server, with the account it is signed in with
(a Claude subscription or an API key: usage counts against that account), so no key is stored in ServerHub. The
agent form detects the CLI, its version and sign-in state; models are the CLI aliases (`sonnet`, `opus`, `haiku`,
`fable`) or full model names. Each answer is a sandboxed `claude -p` run: no tools (no shell, no file access), no MCP
servers, no slash commands, settings or CLAUDE.md, an empty temporary working directory, no saved session, the
agent's instructions instead of Claude Code's system prompt, earlier turns given as a transcript, streamed text and
real token counts; Stop kills the run, and a run is limited to 10 minutes. Only server administrators create or
change these agents. `CLAUDE_CLI_PATH` overrides where the CLI is looked for (default: the PATH, then
`~/.local/bin/claude`). A personal Claude subscription is meant for its owner: for an agent shared with other
people, sign the CLI in with an API key (`ANTHROPIC_API_KEY`) or use a Claude (Anthropic) agent.
For Ollama, the agent form detects the server while its address is typed and offers the installed models in a
drop-down; other providers fill it after "Test connection".
"Test connection" lists the provider's models. API keys are encrypted at rest with the database credential key
(`DB_CREDENTIAL_KEY` or `storage/db-credentials.key`) and never returned to the browser; members use agents without
seeing them.

Every model call is logged (`ai_usage`): user, agent, provider, model, input/output tokens, duration and status.
Token counts come from the provider; when it reports none (stopped answers, some compatible servers) they are
estimated at ~4 characters per token and marked `≈`. The last 40 messages of a conversation are sent as context.

Planned for a next iteration (shown as "Coming soon" in Sources): Claude Code (local CLI) as an agent, tools / MCP
servers so agents can act on ServerHub data, cost estimates per model, budgets and alerts, usage export, file
attachments, conversation sharing.

API: `/api/copilot/agents` (CRUD, `POST /agents/test`, `POST /agents/:id/test`, `GET /agents/:id/models`),
`/api/copilot/ollama/*` (`GET status`, `POST updates`, `POST show`, `POST delete`, `POST pull` streaming progress events;
`agentId` or `baseUrl`), `/api/copilot/conversations` (CRUD, `POST /conversations/:id/messages` streams Server-Sent Events `start`, `delta`,
`done` or `error`) and `GET /api/copilot/usage?from&to&bucket=hour|day&groupBy=agent|model&scope=me|environment&tzOffset`.
Tests: `cd backend && node --import tsx --test tests/copilot.test.ts` (uses local fake Ollama/OpenAI servers).

## Messages

Direct chats can include yourself, and groups can be created with only their creator. Messages can include up to five attachments, with a combined limit of 5 MiB. Images, audio and video in supported browser formats are previewed; all attachments can be downloaded. Files are stored in the application database and are accessible only to members of the conversation in its environment.

The right sidebar shows either Conversation Details or the channel/group edit form, never both. Edit actions in the details, conversation menu or context menu open the form instead of a modal. Save or Cancel returns to the details. In creation dialogs, Enter creates and Escape cancels. Enable **Return to send** in the composer to send with Enter and insert a newline with Alt+Enter; this setting is saved separately for each user and environment.

Channels can be public (all environment members) or private (only invited members); existing channels remain public. Choose visibility when creating a channel. Groups and private channels can add existing environment members in their edit form. Newly added members can see the conversation history. Channel and group colors are shared, and participants can be viewed in Conversation Details.

## Notepad

Notepad (app id `notes`, formerly Notes) holds three kinds of items: **documents**, **diagrams** and **Markdown notes**. They are personal: each user keeps their own items and folders in every environment, and nobody else (administrators included) sees them through the app. They save automatically while you type; the header shows the save status. If the same item was changed in another tab or device, saving stops and you choose between loading the latest version and keeping yours.

**Documents** (*New document*, Ctrl+N) are written on paper pages, as in a word processor. *Page setup* chooses the paper (A3, A4, A5, Letter, Legal), orientation, margins, header, footer and page numbers. The toolbar has paragraph styles, fonts and sizes, colours, alignment, line spacing, lists, checklists, links, pictures and tables; Ctrl/⌘ Enter starts a new page and Ctrl/⌘ F finds and replaces. Paragraphs break between lines, tables between rows, and headings stay with their text.

- *PDF* and *Print* (Ctrl/⌘ P) give the pages exactly as on screen; the PDF has selectable text and working links.
- *Download as Word* writes a `.docx` with real styles, lists, tables, header and footer. Bundled fonts stand for the Office ones with the same widths (Carlito for Calibri, Arimo for Arial, Tinos for Times New Roman…), and the Word file names the Office font.
- *Open file* imports `.docx`, `.md`, `.html` and `.txt`. A Word import keeps the text, styles, lists, tables and pictures, not the page setup, fonts, colours or alignment.
- Pictures are resized and stored inside the document, which is limited to 6 million characters (about 4 MB of pictures).

The code is in `frontend/src/apps/notes/document`: `pagination.ts` lays the pages out, `pdf.ts` draws them.

**Markdown notes** (File → New Markdown note) use a small dialect: `#`, `##`, `###` titles, `**bold**`, `*italic*`, `~~strike~~`, `==highlight==`, `` `code` ``, `[label](https://…)` and bare links, `-` and `1.` lists, `- [ ]` checklists (clickable in the preview), `>` quotes, fenced code blocks and `---` dividers. The toolbar and shortcuts (Ctrl/⌘ B, I, E, K, Shift+X, Shift+H, Shift+L, Shift+7, Shift+8) apply the same syntax; Enter continues a list and Tab indents it. Choose Edit, Split or Preview in the toolbar.

**Diagrams** (*New diagram*) are made of blocks — box, step, ellipse, decision, UML class, sticky note, text — joined by links (arrow, association, dependency, inheritance, composition) with optional labels. Double-click the canvas to add a block, drag the dots on a block onto another to link them (or into empty space to create a linked block), double-click a block or link to edit its text. Shift-drag selects several blocks; the inspector on the right changes shape, colour, text, link style and alignment. Ctrl/⌘ Z / Shift+Z, C, X, V, D and Delete work on the canvas; Ctrl/⌘ + wheel zooms. A diagram is stored as JSON in the note and saved automatically like text notes; each diagram remembers its zoom and position in the browser.

Folders group items; each can be pinned, duplicated or moved from its menu (⋯ or right click), and a Markdown note can be converted to a document (the note is kept). Deleting a folder keeps its items outside any folder unless you choose to delete them. A new item left empty is discarded when you move on.

Checks:
`cd backend && node --import tsx --test tests/notes.test.ts`
and `cd frontend && ../backend/node_modules/.bin/tsx --tsconfig tsconfig.app.json --test tests/notes-markdown.test.ts tests/notes-diagram.test.ts tests/notes-document.test.ts`.

## Desktop

The Desktop (`/desktop`) is part of the shell rather than an app: it sits at the top of the dock beside Apps and Search, has no header, and is never disabled by an environment. It holds shortcuts to websites (**Link**), ServerHub applications (**App**) and files or folders on the server (**File**, **Folder**), plus **desktop folders** that group shortcuts. Desktops are personal: each user has their own in every environment, and can keep several. Changes save automatically.

Everything is driven by right click. On the background: *New shortcut*, *New folder*, layout (**Grid**: shortcuts snap to cells and push aside the one they land on; **Free**: exact positions — each shortcut remembers both), icon size, *Arrange by name / type*, *Tidy up*, *Lock layout*, and *New / Rename / Delete desktop*. Switch desktops from the picker at the centre of the status bar (or Ctrl/⌘+O), like a file in Contacts or Planning; the save state shows beside it. On a shortcut: *Open*, *Edit* / *Rename*, *Copy address / path*, *Move to desktop*, *Remove* (never the target itself).

Drag to move, drag on the background to select several, Ctrl/⌘/Shift-click to add to the selection. Drop shortcuts onto a desktop folder (or into its open window) to put them inside; drag them out of the window onto the desktop to take them out. Double-click or Enter opens (a desktop folder opens in a floating window, which can be moved by its title); F2 renames; Delete removes; arrow keys move the selection; N creates a shortcut; Esc closes the folder window. A link dragged from another tab onto the desktop becomes a shortcut.

Links open in a new tab, apps in place, server folders in Files; a file opens its folder in Files. Links must be http(s), paths absolute, and folders cannot contain themselves; the server checks this too.

Checks:
`cd backend && node --import tsx --test tests/desktop.test.ts`
and `cd frontend && ../backend/node_modules/.bin/tsx --tsconfig tsconfig.app.json --test tests/desktop-layout.test.ts`.

## Situations

Situations are shared within the active environment and initially contain example tickets. Switch between grid and list views; selecting a ticket opens its details.
Environment administrators can manage priorities, statuses and tags at `/settings/situations`. When deleting a category in use, choose an existing replacement or create one; affected tickets are reassigned atomically.

## Planning

The Planning app is available at `/planning`; existing `/calendar` links redirect there.

Planning interface text, date labels, and built-in mask names are displayed in English. User-created calendar/mask/tag names, task titles, notes, and other saved content are left unchanged.

- File provides New event (Ctrl+N), New calendar (Shift+N) and New mask (Ctrl+Shift+N). Use Cmd instead of Ctrl on macOS. Creation shortcuts are disabled while a dialog is open; Shift+N is ignored while typing.
- The calendar sidebar manages tags and masks. Calendars are chosen and edited in the picker of the top bar.
- The Tags section manages environment-specific tags (name and color). Events can have multiple tags, selected in the event editor and shown in event details. Selecting tag filters displays events matching **all** selected tags, combined with calendar visibility, in day/week/month views. With no tag selected, all events are shown; tasks and scheduling are unaffected. Deleting a tag detaches it from events without deleting them.
- The date title of the toolbar opens a date picker for the current view: a day, a week, or a month and year. The month and the year in its header each open a grid to jump far.
- The toolbar search finds events and tasks on any date by title, notes, location, calendar or tag, ignoring case and accents; every word must match. Upcoming results come first, then past ones, then unscheduled tasks; recurring events appear once, at their next (or last) occurrence. Hidden calendars and tag filters apply. Choosing an event shows its day and details; choosing a task opens its editor.
- Tasks are created in the Tasks app, where *Generate to planning* turns them into events. Tasks that are not planned yet appear in the calendar as suggested slots (View menu to hide them); opening one edits its scheduling.

- Prerequisite search filters task titles as well as event suggestions, ignoring case and accents. Tasks are listed in status order: to do, in progress, done, failed.
- Task durations can be entered in minutes, hours, or days (24 hours), including fractional hours. Storage and scheduling continue to use whole minutes, with a five-minute minimum.
- The native `Nuit` mask has exactly one 00:00–06:00 slot per day. Existing databases automatically receive the corrected hours without changing custom masks.
- Calendar, event, task, mask, and tag dialogs use opaque black panels without background blur. Their primary buttons show borderless keyboard hints to the left of the label: Escape cancels/closes, Enter saves/creates (except in multiline fields, selectors, or on another focused button), and Backspace deletes only outside editable fields. Shortcuts are disabled while a save or deletion is pending; native masks remain read-only.

## Tasks

The Tasks app (`/tasks`) organizes tasks on boards, shared within the active environment. It works with or without Planning; `?board=<id>` and `?card=<id>` link to a board or a task.

- A task opens beside its board (N for a new one) with the whole task form: status, calendar, color, duration, priority, numeric goal, non-blocking slot, mask, recurrence, prerequisites (tasks or Planning events), deadline (a date or a Planning event), location and notes. A task without a duration is not planned by default. The board adds column, labels, members, checklists, comments and activity, which save as they change.
- **Board**: each column has a meaning (to do, in progress, done, failed); moving a task there changes its status, which is what Planning and prerequisites use. A column can have a task limit, shown as a warning when exceeded. Drag tasks and columns, or use their menus (right click or `…`). "Add a task" stays open after Enter to add several by title.
- **Graph**: tasks from left to right in the order they can happen, linked by their prerequisites and event deadlines. Numbers give the order to work in: prerequisites first, then in progress, then the planned slot, then the closest deadline (a task inherits the deadline of what waits for it). Tasks without links follow in chronological order. Drag the dot of a task onto another to make it a prerequisite, or onto an event to make the event its deadline; click a link to remove it. Loops are refused.
- **Focus** shows the tasks in progress and the next one to start, across all boards. Starting a task offers to complete another one in its place.
- **Board settings** (gear) is a side panel: labels, name, color and columns, automations, archived tasks.
- **Automations** are graphs: *Open in Graph*, or the board in Graph's file picker, opens the graph of the board (created the first time, switched off). Graphs can also fill a board from mail, tables, files or APIs with the *Tasks output*. See [Tasks automations](frontend/src/apps/graph/README.md#tasks-automations).
- **Generate to planning** (G) turns tasks into Planning events. It starts with the open board (every board from Focus); choose the boards, period, daily hours, what to do with tasks that have no duration, and the calendar. The preview lists each slot (uncheck the ones to skip) and why the other tasks are not planned. Generated events stay linked to their task: finishing, failing, archiving or deleting it removes its upcoming ones. *Replan* replaces the upcoming generated events, including those moved by hand.
- Tasks that existed before boards join the "My tasks" board the first time the app opens.
- Shortcuts: N new task, Shift+N new board, G generate to planning, R refresh. An open board follows changes made by others and by automations within a few seconds.

## Contacts

The Contacts app is available at `/contacts` and is registered automatically in Applications and the side dock.
It provides person/company profiles scoped to the active environment, with search, type/tag/favorite filters, multiple
emails and phone numbers, social/web links, structured addresses, birthdays, notes, and directed relationships.
Incoming relationships are also shown; deleting a profile removes its incoming and outgoing links.
Locations can be precise addresses or general places such as a city or region, with a label, name and description.
Existing addresses remain available as address locations. General locations can be entered manually without coordinates;
location details are searchable and retained in contact merges.
The Contacts interface, forms, import workspace, and validation messages are in English.
For a person, a display name is optional: saving uses the first and last names, or the company if neither is supplied.
At least one of these fields is required. Company profiles require a company name.
Display name is an optional Names field, added or removed like date of birth; generated names are not stored as overrides.
Optional aliases can also be added in Names (up to 50, 200 characters each). Details show any supplied display name and
aliases beside the other name fields, without the editor's Names/type labels; search includes aliases, and vCard
`NICKNAME` values are imported and combined during merges.
Press `N` to create, `I` to import, or `E` to edit the selected profile or import draft when not typing or using a dialog.
Use Up/Down to select visible contacts without triggering list scrolling and Right to edit; Left returns from an editor
using the same unsaved-changes confirmation as Cancel. Left and Escape work even when focus remains outside the editor.
Arrow shortcuts do not override typing, form controls, or an open dialog.
The Contacts header includes the app name alongside search. The subtle dot-grid background is visible only around
opaque headers, panels and forms, never through their fields or content.
An empty address book shows a single inset welcome view with create/import actions instead of the two-column browser.
Its header stays visible, with search and filters disabled until contacts exist.
Profile rows fill their container, including with selection checkboxes, and use compact neutral styling and small avatars.
Under **Settings > Contacts**, environment administrators can choose square (default) or round avatars for that environment;
the choice applies to the contact list, details, editor and import workspace.
Details use the editor's layout, with a large avatar
beside labeled name fields and structured sections shared with import.
Duplicate groups and details/edit forms have subtly raised opaque surfaces, fine borders and soft shadows.
Details/edit forms use a darker near-black surface than duplicate groups.
Read-only phone numbers use small labels above formatted, clickable boxes in an adaptive multi-column grid.
Ctrl/Cmd-click a contact to start selecting profiles independently of the currently displayed profile. Selection mode
ends when the last selection is removed. Checkboxes allow further selection in the list and import preview. **Select all** applies only to
the visible search/filter results; selections hidden by a later search remain selected and are counted in the action
buttons (the Select all tooltip also reports hidden selections).
**Select all (X)**, Clear and selection actions share one compact row. List rows show available phone and email
alongside the name and company; grid cards remain compact.
**Merge X** appears only with at least two selected profiles. Press `M` to merge or `Delete` to delete the selection;
these shortcuts work from selection checkboxes but do not override typing, editing, disabled actions or dialogs.
The selection toolbar offers confirmed bulk deletion and **Merge X**. Choose a selected primary profile, review each
comparison, click an Existing or Selected value to replace its Result field, or edit the Result column directly,
then inspect and confirm the result. Reset restores the default merge for that field, including combined lists;
later comparisons include earlier edits. Invalid results block confirmation. The comparison has four columns
in a narrower dialog, without a separate Choice column.
For people, only first/last names and the optional display name are compared; the computed Name is not a separate row.
Companies retain their Company name field. Fields empty in both sources and the result are hidden by default;
**Show empty fields** reveals them for editing. Manual result values remain visible when this option is turned off.
Saved-contact merges preserve the primary ID, creation date and
favorite status, combine outgoing relationships, redirect incoming relationships, and delete the other profiles.
Bulk saved-contact actions are atomic and reject stale versions or contacts outside the active environment.
The contact list is grouped by initial, with favorites first within each letter; non-letter names appear under `#`.
Contacts, the import workspace, Tasks, Situations and Files share the compact UI-library `AppToolbar`:
app title, expanding search field, then filters, view controls and actions as applicable.
The toolbar uses a full-width separator and the shared `SearchBar`; Situations keeps its detailed filters in the sidebar.
Files combines directory navigation, the editable path, folder search, sorting, view mode and details in one toolbar.
It fits on one line on desktop and wraps on narrow screens; path suggestions remain available.
Its magnifying glass sits inside the empty field like a placeholder and disappears while typing; an accessible label remains.
Data is persisted in dedicated SQLite tables in the existing `storage/app.db`, independently of account records.

Dropdowns and pickers replace native selects (all in `frontend/src/ui`, demonstrated in `/ui-library`):
`Select` (one choice), `MultiSelect` (several, for filters), `OptionList` (the same filterable list inline,
e.g. columns to keep) — options take a color dot, icon, description, count, group and search keywords;
`DatePicker` (a day, or a day and time with `withTime`) and `DateRangePicker` (quick ranges, any
"Last N minutes…years", two calendars for custom spans); `DateTitlePicker` makes the title of a calendar
view a button that chooses the day, week or month shown. Ranges stay relative until read with
`resolveDateRange` / `rangeToISO` from `ui/dateRange.ts`. They float in a shared `Popover` that stacks and
stays inside modals. Orders uses them for its filters (period, statuses and payments with colors and counts,
channels); `GET /api/orders` and `/api/orders/stats` accept repeated `status`, `paymentStatus` and `channel`
parameters (statuses also comma-separated) and match any of them.

Orders always shows a live feed (a graph's Orders output, read from the shop; the first one opens by
default, with no feed the page explains how to connect a shop). Its KPI charts follow the period, hour by
hour up to 5 days, then by day, week or month. Clicking Revenue replaces the other figures by revenue
excluding tax, excluding tax and shipping, purchase cost and net margin. The order binding also reads
`paymentMethod` / `shippingMethod` (Shopify gateways and shipping line, PrestaShop payment and carrier) and
a unit purchase price per line (`cost`, `wholesale_price`, PrestaShop `purchase_supplier_price`; 0 means
unknown), shown in the rows and the order detail.

Its Products tab browses the feed's catalog live: what is plugged into the Products input of its Orders output,
usually the *Products (ready)* pin of a Shopify or PrestaShop products node (one row per product, its variants
nested; `GET /api/graphs/order-sources` says `products: true` for such a feed, `GET /api/graphs/:id/outputs/:nodeId/products`
reads it, never stored). The order feed itself never reads the catalog. Graphs saved before this input existed got
their products node wired in once (the one reading the same store, else the only one). Products can be searched, filtered by status and stock level and
sorted by sales; their sales over the period come from the order feed's lines (matched by SKU, else by name).
The detail shows the facts, purchase price and unit margin, a units-sold chart, the orders and the variants.

Reusable `UserAvatar`, `UserCell`, `UserRow`, `UserDetails`, `PhoneField`, `DateField` and `AddressField`
components are demonstrated in `/ui-library`. Phone fields support international formatting
(French numbers by default); birthdays offer direct entry, month/year selection and arrow-key navigation.
Address search accepts a city or street address and sends the search text to Photon. Selected results
are saved as structured locations with coordinates. When a contact is saved with manually entered locations,
those locations are sent to Photon to find coordinates; other profile fields, cookies and authorization tokens
are not sent. If coordinates cannot be found, the contact is saved and a warning is shown. Imported locations
without coordinates can be geocoded by editing and saving the contact. Map previews use saved coordinates and
load tiles from OpenStreetMap.
Photon uses OpenStreetMap data; its free public demo is rate-limited and has no availability guarantee.
Search is debounced and cancellable. Set `VITE_PHOTON_API_URL` in the frontend environment to an absolute
Photon API endpoint (including `/api/`) for a self-hosted provider or larger workloads.

### Importing from macOS Contacts

In the Mac Contacts app, select contacts (`Cmd+A` for all), then **File > Export > Export vCard**.
In ServerHub Contacts, choose **File > Import...** (`Ctrl+I` / `Cmd+I`) or **Import** (`I`) to open the import modal.
**File > New** (`Ctrl+N` / `Cmd+N`) or `N` opens a create-contact side panel, with actions disabled while editing or importing.
In the import modal, `O` or `F` opens the file picker when idle. `Escape` closes the modal immediately and aborts
file reading if it is in progress; the Cancel button still asks for confirmation.
Inside the editor, `Enter` (or `Ctrl+Enter` / `Cmd+Enter`) saves and `Escape` cancels (with explicit discard confirmation
for unsaved edits). Plain Enter does not save from multiline fields, selectors or buttons. Shortcuts are disabled during saving.
The photo control accepts local JPEG, PNG or WebP images up to 20 MiB and resizes them to the same bounded avatar format
as imported photos. Photos stay local until the contact is saved.
Drop a `.vcf` file onto the dropzone or click to browse, then review the preview and warnings,
select the profiles to keep, then confirm. vCard 3.0/4.0 UTF-8 files are supported (1 GiB / 1000 cards per file);
old 2.1 exports and `.abbu` archives must be re-exported as vCard 3.0.
The filename and size appear before preview, with reading progress, processed-contact count and cancellation.
If the worker stops responding for two minutes, the import reports an error instead of waiting indefinitely.
A Web Worker reads the file progressively. Embedded JPEG, PNG and WebP photos (up to 2 MiB of encoded data)
are resized one contact at a time into JPEG avatars of at most 4 KiB and stored with the profile in SQLite.
External photo URLs are never fetched; oversized, unsupported or unreadable images produce explicit warnings.
Avatars appear in the preview, contact rows, details and photo merge comparisons.
Contact text is limited to 1,048,576 characters per card; oversized cards are reported rather than silently truncated.
Only selected profiles are sent to the authenticated ServerHub API; its JSON request limit remains 10 MiB.
There is no direct access to macOS Contacts or iCloud, and no third-party upload.

Names, organizations, titles, emails, phones, HTTP(S) profiles, addresses, full birthdays, notes,
categories and Apple custom labels are mapped to contact fields. Partial/yearless birthdays and
unsupported email/phone/web formats are kept in notes with warnings. Other unsupported properties
are listed in the preview. Invalid cards cannot be selected until repaired using **Edit**.
Recoverable invalid cards retain their editable fields; undecodable cards offer explicit manual replacement instead.
Edits remain local until import confirmation. Warnings can be marked reviewed explicitly.
After parsing, the modal gives way to a full-page import workspace: compact contact list on the left,
selected profile details/editor in the middle, and a searchable target picker shown only while choosing a merge target.
The header includes file details, counted filters and accent-insensitive search by name, email, phone, address or tag.
Groups are ordered by name without changing source indices or merge dependencies.
Letter separators are based on the first imported profile of each group, keeping all possible duplicates together.
Lists, selected profiles and comparisons use the shared custom scrollbar.
The comparison table also uses the shared scrollbar horizontally; its Result fields are editable during import reviews.
The segmented filters show all contacts, contacts to import, duplicates, or issues (invalid cards, warnings and duplicates),
without changing import selections. Counts describe all remaining contacts, not just the visible rows.
Matching duplicate groups keep all their related profiles visible for context, including existing contacts.
Duplicate counts include every imported member of a possible-duplicate group.
Duplicate-group merge actions sit at the top right beside the group label. With two or more checked group members, **Merge X**
compares only that subset; one checked member offers no merge action. With no checked members, **Merge group**
retains the existing group-merge workflow.
Import checkboxes and **Select all** select drafts for bulk actions, independently of their Skip/Create/Merge decisions.
Deleting selected import drafts only removes them from the preview, never saved contacts; drafts referenced as merge
targets cannot be removed until those dependencies are changed. **Merge X** compares selected valid drafts and
consolidates them into one draft, including when search finds profiles in different duplicate groups. Nothing is saved
until import confirmation. The selected primary's existing-contact merge target is retained; otherwise the combined
draft is created as a new contact. Other draft dependencies follow the combined draft automatically.
Possible duplicates (normalized name, email or phone) are ignored by default. Each valid card can be
skipped, created separately, or merged with an existing profile or an earlier new profile from the same file.
The profile's import action uses a segmented control: **Skip**, **Create**, or **Merge**.
**Import contact** (`I`) beside **Edit** saves only that profile, removes it from the preview, and leaves the other
contacts open. Importing the last profile closes the workspace. Individual merges require a comparison and a second
confirmation; import an unsaved merge target first, or choose an existing target. Dependent merges follow the newly
saved contact automatically. Failed imports retain the preview and show an error.
In the workspace, `Escape` requests cancellation and `Enter` triggers the batch import/review action (or the individual
action during an individual merge review). Both cancellation and saving require a confirmation modal, including
individual imports. In that modal, `Escape` goes back and `Enter` confirms; actions are blocked while saving.
The import shortcuts are disabled during draft editing, so the editor's Save/Cancel shortcuts retain priority.
Enter works from contact rows but does not import from text fields, selectors, links or another focused button.
Possible duplicates are grouped by shared normalized names, emails or phone numbers, including transitive matches.
Check the profiles that belong together, then use **Merge selected**. Unchecked profiles are created separately;
**Keep separate** also removes a selected profile from the merge. Excluding the earliest imported target
rebases the remaining merge onto the earliest included profile. Existing contacts are never merged with one another.
If several existing targets match, choose one explicitly in the picker (or choose a new merged profile).
Merges open a comparison step in the same workspace showing
existing, imported and resulting values. Nonempty existing scalar fields are kept by default; empty fields
are filled from the import. Click existing or imported values to replace a result field (including whole lists),
or edit the result directly. Coordinates, addresses and tags are combined/deduplicated by default.
Identity, creation date, favorites and
relationships of existing targets are preserved. No changes are saved before final confirmation.
The shared `Modal` component provides focus trapping and focus restoration for file selection.
Closing file selection during reading cancels the worker. Creation uses the editor's cancel/discard flow,
and saving blocks cancellation. A demo is available in `/ui-library`.

The entire create/merge batch is validated and saved in one SQLite transaction, with no partial writes.
If a target has changed since the preview, the server refuses the batch so changes cannot be overwritten
using an outdated comparison. Reload the contact list and repeat the import to compare the latest values.
After a connection interruption, reload the contact list before retrying to check whether the batch committed.

Import checks:
`cd backend && node --import tsx --test tests/contacts.test.ts`
and `cd frontend && ../backend/node_modules/.bin/tsx --tsconfig tsconfig.app.json --test tests/contacts-import.test.ts`.

This version does not include sales pipelines or contact export/sharing.

## Tech Stack

### Backend

- Node.js + TypeScript
- Express
- JWT auth
- systeminformation
- MySQL (`mysql2`) and PostgreSQL (`pg`) clients
- node-cron
- WebSocket (`ws`)

### Frontend

- React 19 + TypeScript
- Vite
- Tailwind CSS
- Axios
- React Router
- Cesium/Leaflet/Three.js tooling for visualization

## Prerequisites

- Node.js 20+ (recommended)
- npm 10+ (recommended)

## Quick Start

### 1. Install dependencies

```bash
cd backend && npm install
cd ../frontend && ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm install
```

The frontend's ONNX Runtime Node dependency attempts to download CUDA binaries on Linux x64, even
without CUDA installed. The installation commands and project scripts skip this optional download;
CPU support remains available. To explicitly request CUDA binaries in the scripts, set
`ONNXRUNTIME_NODE_INSTALL_CUDA` to a value supported by the installed ONNX Runtime version before
running them; a failed CUDA download will still fail the installation.

### 2. Configure environment

Backend uses `.env` (in `backend/`) and supports the variables below.

```env
PORT=4000
NODE_ENV=development

JWT_SECRET=change_me
JWT_EXPIRES_IN=8h

ADMIN_USERNAME=admin
ADMIN_PASSWORD=changeme

MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=

PG_HOST=127.0.0.1
PG_PORT=5432
PG_USER=postgres
PG_PASSWORD=

CORS_ORIGINS=http://localhost:5173

RESEND_API_KEY=
APP_URL=
MAIL_FROM=

SIGN_UP=open
```

With `RESEND_API_KEY` (from [resend.com](https://resend.com), where the sending domain must be verified) and `APP_URL`
(the public address of the platform, where the links of the emails lead), the platform emails invitations, password resets
and address checks itself. `MAIL_FROM` is optional: `Polarstar <no-reply@…>` on the domain of `APP_URL` by default.
Restart the backend after changing them.

**Files** never opens the server ServerHub runs on. Its picker, in the status bar, switches between:

- **Assets**: `storage/assets`, shared by the environments with *Server access*; any other environment has its own
  Assets (`storage/assets/environments/<id>`, 2 GB at most).
- the **FTP, FTPS and SFTP servers** added in Sources, opened at the folder chosen there. Credentials are
  encrypted, FTPS never falls back to plain FTP, and the SSH host key of an SFTP server is pinned. Without *Server
  access*, an environment only reaches servers on the Internet, not those of this server's network.

The API gives and takes paths such as `/assets/models/iss.glb` and `/sources/<id>/www/index.html`; the real folders are
never shown. `FILES_ROOT` and the former *Files root* and *Other locations* settings no longer have any effect.

The **Remote file** button downloads a public HTTP(S) URL into the current folder.
The filename defaults to the URL's final path segment, or can be specified explicitly.
Choose **Download once** or **Replace automatically** every X minutes (minimum 1 minute,
maximum 365 days). Downloads are limited to 300 MB and 60 seconds. Existing local files
are never overwritten by a new acquisition. Scheduled downloads atomically replace the
remote file's local copy, including local edits; failures keep the last successful copy
and appear in its details. Remote settings can be changed from the file's details panel.
Schedules persist in SQLite and run while the backend is running, with a check every
10 seconds and overdue refreshes attempted on startup. Renaming or deleting a file or
folder also moves or removes its remote configuration. Private/LAN addresses and embedded
URL credentials are not supported; redirects and DNS answers are checked before connecting.
Lazy/on-read acquisition is not part of this version.

Optional frontend environment (in `frontend/.env`):

```env
VITE_API_ORIGIN=
VITE_API_BASE_PATH=/api
```

Notes:

- leave `VITE_API_ORIGIN` empty for local dev to use the Vite proxy
- default frontend dev proxy forwards `/api` to `http://127.0.0.1:4000`

### 3. Run in development

Start both servers together from the repository root:

```bash
./dev.sh
```

The script uses ports 4000 (backend) and 5173 (frontend) when available.
It requires Bash and `setsid` (provided by `util-linux` on Linux) to stop
both servers and their child processes when interrupted.
If either port is occupied, it selects the next available port and prints
the selected URLs. The Vite API/WebSocket proxy automatically follows the
selected backend port; existing servers are not stopped or reused.
Port selection is a startup check, not a reservation: another process taking
the selected port before startup can still cause a bind error.

SSH sessions connected to the same remote machine share its ports. Use the
printed frontend port when configuring VS Code port forwarding or an SSH
tunnel. Multiple instances also share the backend's local storage and are
not isolated development environments.

Alternatively, start each server separately with the default ports:

Terminal 1:

```bash
cd backend
npm run dev
```

Terminal 2:

```bash
cd frontend
npm run dev
```

Frontend: `http://localhost:5173`  
Backend: `http://localhost:4000`

Health check:

```bash
curl http://localhost:4000/health
```

## Build and Run (Production-style)

### Backend

```bash
cd backend
npm run build
npm run start
```

### Frontend

```bash
cd frontend
npm run build
npm run preview
```

## Desktop app

`desktop/` is an Electron app that opens the production platform (`https://polarstar.eu.com`): deploying the platform
updates it too, and a new build is only needed when `desktop/` itself changes.

```bash
cd desktop
npm install && npx install-electron   # the second command downloads Electron itself
npm start                             # production; POLARSTAR_URL=http://localhost:5173 npm start for a local server
npm run dist:mac                      # on a Mac; also dist:win, dist:linux → dist/release/
npm test
npm run icons                         # redraws assets/ from the Polarstar mark
```

- **Connection.** The title bar and the offline, unreachable, update and crash screens are local (`shell/`). If the
  connection drops while a page is open, the page stays as it is and the title bar says so; a page that could not load is
  opened again by itself as soon as the server answers.
- **Session.** The login is kept after quitting until its token expires (`JWT_EXPIRES_IN`). The last page, the window's
  position and the zoom are restored.
- **Banner.** The environment's banner is drawn in the title bar of the window, not in the page.
- **Passkeys and passwords.** macOS only gives passkeys and password suggestions to apps signed by an Apple developer.
  *Sign in with your browser* (and *Sign up in your browser*) goes through `/open-app/…` in the default browser, where both
  work, and comes back by a `polarstar://` link with a single-use code: only an installed app receives it, not `npm start`.
  Passkeys are hidden in the app until the `PASSKEYS` flag of `src/page-preload.ts` is on (it needs a signed build).
  In a field, right-click → *AutoFill* offers the passwords saved on the Mac.
- **Links.** `polarstar://files?path=…` opens a page of the platform. Other sites open in the browser. Downloads go
  to the Downloads folder.
- **Shortcuts.** The app menu (star button on Windows and Linux) must not use those of the platform's apps: see `src/menu.ts`.
- **Distribution.** Builds are not signed with a developer certificate: macOS and Windows warn when the app was
  downloaded from elsewhere. There is no automatic update of the app itself.

## Backend API Overview

Base path: `/api`

- `/auth`
- `/monitoring`
- `/db`
- `/files`
- `/services`
- `/logs`
- `/cron`
- `/connections`
- `/requests`
- `/preferences`
- `/users`
- `/inventary`
- `/notes` (personal notes and folders of the signed-in user)

### Inventary

Open `/inventary` from Applications or the side dock. Create a context (personal,
business, archives, or library), then nest **containers** freely: city, building,
floor, shelf, box, folder, etc. Objects/products and documents are leaf records.
Their category and notes are free text; documents are catalog records, not file uploads.

- Containers have a predefined type: **Folder**, **Box**, **Home**, **Building**,
  **Room** or **Shelf**. Choose its icon when creating or editing a container.
  The same icon is used in the tree, results, breadcrumbs, current-container empty
  state and selected-parent preview. Changing this type preserves nested contents.
  Existing containers are migrated to Folder without modifying names or hierarchy.
- Items have predefined types with reusable icons: **Object**, **Product**,
  **Document**, **Clothing** (hanger), **Book** and **Equipment**. Select a type in
  the entry editor; its icon appears in results and record details. Item types are
  also available in the type filter. Document selection retains the existing
  document entry kind; all other item types use the item kind. Existing items
  default to Object and existing documents remain Document. Stock, references,
  categories and hierarchy are unchanged by this migration.
- The Inventary interface and API messages are in English. Existing user-entered
  names, categories, notes and units are preserved.
- Select the current context using the global header dropdown (including its usage
  and private/shared visibility). The sidebar is dedicated to the container tree.
- **File** offers **New context** (`Ctrl+N`), **New container** (`Ctrl+Shift+N`)
  and **New item / document** (`N`). Use `Cmd` instead of `Ctrl` on macOS.
  The single-key shortcut is ignored while typing in fields, editable content,
  or navigating menus. New entries are placed in the open container.
- The compact app toolbar contains breadcrumbs, then **Refresh**, **Edit container**
  (when inside a container), **Container**, and **Add entry**. Statistics and duplicate
  context metadata are omitted; search and the low-stock filter remain available.
- **View** offers **Refresh** (`R`) and fullscreen. The refresh shortcut is ignored
  while typing, navigating menus, loading/saving, or while a dialog is open.
- **Edit** offers **Edit container**, **Edit selected item**, **Context settings**
  and **Delete context** (with confirmation).
  Actions are disabled when there is no applicable selection, while loading/saving,
  or while a dialog is open. Context settings and deletion are restricted to the owner.
- The header reports actual loading, editing, saving, success and error states;
  success is only reported after the API confirms a mutation. Context switching
  and shortcuts are scoped to Inventary and blocked while a dialog is open.
  Idle status is hidden. The context/status group is centered using balanced side
  columns when space permits, with a wrapping layout on smaller screens.
- Contexts can be private to their creator or shared with **all authenticated
  platform users**, independently of the platform's workspace selector.
- All users with access can manage the content of a shared context. Only its
  creator can rename it, change its visibility, or delete it and its full contents.
- Entry editing also supports moving entries or entire subtrees within the same
  context. Moving across contexts is not supported. Cycles are rejected.
- Objects and documents have a nonnegative quantity, unit, low-stock threshold,
  optional SKU (unique within the context), and optional barcode stored as text
  to preserve leading zeroes. A barcode can be entered manually or with a
  keyboard-emulating scanner; camera scanning and barcode generation are not included.
- Search covers names, notes, categories, SKU, barcode, and location paths throughout
  the selected context. The low-stock filter also covers the entire context.
- Empty containers and individual records can be deleted after confirmation.
  Nonempty container deletion is blocked; deleting a context explicitly removes
  its entire hierarchy.
- Data is persisted in separate SQLite tables in the existing `storage/app.db`
  (relative to the backend working directory), without rewriting legacy storage.

Authenticated API (standard `success` / `data` / `error` / `message` envelope):

```text
GET    /api/inventary/contexts
POST   /api/inventary/contexts
PUT    /api/inventary/contexts/:contextId
DELETE /api/inventary/contexts/:contextId
GET    /api/inventary/contexts/:contextId/entries
POST   /api/inventary/contexts/:contextId/entries
PUT    /api/inventary/contexts/:contextId/entries/:entryId
DELETE /api/inventary/contexts/:contextId/entries/:entryId
POST   /api/inventary/contexts/:contextId/entries/:entryId/stock
```

Context create/update accepts `{ name, usage, visibility }`, where usage is
`personal | business | archives | library` and visibility is `private | shared`.
Entry create/update accepts the full record:
`{ parentId, kind, containerType, itemType, name, label, description, quantity, unit, minQuantity, sku, barcode }`.
`parentId` is `null` at the root; kind is `container | item | document`.
`containerType` is `folder | box | home | building | room | shelf` for containers
(omitted/null defaults to `folder` for older clients), and `null` for other entries.
`itemType` is `object | product | clothing | book | equipment` for items,
`document` for documents, and `null` for containers. Older clients may omit it
or pass `null` to use the default for the entry kind.
Containers require zero quantities and empty SKU/barcode. Stock adjustment accepts
`{ delta }` and applies it atomically; quantities and thresholds are capped at `1e12`.

Run isolated Inventary API tests without touching the runtime database:

```bash
cd backend
node --import tsx --test tests/inventary.test.ts
```

The shared header supports live app contributions through `useAppHeader` in
`frontend/src/components/Header/appHeader.ts`. `AppHeaderProvider` wraps the
authenticated layout; contributions are cleared on page unmount. Other apps retain
their manifest menus and View/fullscreen action, without sample file/save/notification
indicators.

Public endpoints:

- `GET /health`
- `POST /api/auth/login`
- `POST /api/leads` (forms of the landing page)
- Signed links and Shopify's OAuth redirects, which carry their own credential

The full list is in `backend/src/routes/index.ts`; every other API route answers 401 without a session.

Authenticated endpoint example:

- `GET /api/auth/me` with `Authorization: Bearer <token>`

## Security Notes

- The frontend is two bundles: `index.html` / `src/site.tsx` (landing, login) is public, `app.html` / `src/main.tsx`
  (the platform) is not. Without a session the backend (`middleware/frontend.ts`) only serves the files the public
  entry leads to, read from Vite's manifest; application code, `/dossiers`, `/samples` and `/cesium` answer 404.
  Anything imported from `site.tsx` becomes public.
- Accounts are checked on every request: deleting, deactivating or demoting one applies to its open sessions.
- In production the server refuses to start with the default `JWT_SECRET`.
- Default admin credentials are fallback values and must be changed in real deployments.
- Set a strong `JWT_SECRET` in non-development environments.
- Restrict `CORS_ORIGINS` to trusted frontend domains.

## Available Scripts

### backend/package.json

- `npm run dev` - run API in watch mode via `tsx`
- `npm run build` - compile TypeScript into `dist/`
- `npm run start` - run compiled API
- `npm run lint` - lint backend source

### frontend/package.json

- `npm run dev` - start Vite dev server
- `npm run build` - typecheck + production build
- `npm run preview` - preview built app
- `npm run lint` - lint frontend source

## Current Status

The repository already contains modular backend domains and a rich frontend structure.
If you want, this README can be extended with:

- endpoint-by-endpoint API docs
- contribution guidelines
- deployment examples (Docker, systemd, reverse proxy)
