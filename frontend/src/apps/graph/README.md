# Graph

Blueprint-style data pipelines at `/graph` (`/graph/:graphId`). A graph wires **sources**
through **queries**, **transforms** and **bindings** into typed **outputs** that can be pushed
into other apps. The former entity/UML Graph app is kept as **Notes Graph** (`apps/notes-graph`,
same storage key), as the base of a future graph-style notes app.

## Nodes

| Category  | Nodes | Output |
|-----------|-------|--------|
| Inputs    | Searchable locations (what is typed in Globe's search bar), On details (the object opened in Globe) | rows |
| Sources   | Database (saved SQL connection), REST API (Sources → REST API), Local folder (Sources → Local folder, registered by a platform administrator, or a folder of Assets), Table file (CSV from Sources) | connection · folder · rows |
| Queries   | SQL query (read-only), Table (pick a table, optional columns and limit), List files, Find files (match a column such as `avatar` against a folder) | rows · files |
| Web sources | API request (calls a saved REST API, see *Searchable, live data*), HTTP request (status, headers and body as one row), Remote file (a downloaded file) — see *HTTP cache* below | rows · files |
| Transforms| Filter, Sort & limit — keep the type of their input (a filtered contact list is still contacts); Parse JSON, Parse CSV (text of a column, e.g. an HTTP `body`, into rows; numbers converted, codes with a leading zero kept as text); Build date (separate year / month / day, and optionally hour / minute / second, columns into one ISO `date` column added to the rows; columns recognised by name in English and French); Unique key (adds an `id` column: generated from the content of the row, a row number, or taken from a column, made unique; the Bind nodes recognise `id` as their Unique key) | same as input · rows |
| Join      | Left / inner / right / full join of two row sets on key columns; adds the chosen right columns next to the left key, or replaces the left key column by them (e.g. `phone_number_id` → `number`), and on several matches emit one row each, gather values into lists, or keep the first | rows |
| Link contacts | Gives each contact a browsable dimension (Friends, Followers, Contacts…) from a table of links (`user_id → friend_id`). Without Related, links point to the same contacts (friends of friends); chain several for several dimensions. Contacts shows them as sections with a drill-down; a sync turns links between synced contacts into relationships | contacts |
| Bindings  | Bind → Contact / Event / File / Location / Orbit / Layer / Moving object / Trajectory: map columns onto typed fields (column, several columns, `{template}`, constant; unbound fields auto-match column names such as `first_name`, `phone`, `start_at`) | contacts · events · files · locations |
| Outputs   | Contacts, Events, Files, Locations, Orbits, Moving objects, Trajectories, Details, Globe layer, Table | — |

**Order before "Keep at most".** Every node that keeps at most N rows chooses which ones by an order, newest first by default. Store reads (PrestaShop, Shopify) have an *Order* setting: newest or oldest by creation date, recently updated (the default for products), highest or lowest id. A Shopify bulk export is read whole, then sorted. *Mail messages* reads newest or oldest first. *Table* and *Sort & limit* sort by the chosen column. Without one they use a date column (`created_at`, `date_add`, `date`, any `*_at`/`*_date`…), else the id, descending.

Nodes are coloured by category (sources, queries, transforms, bindings, outputs); pins are white (hover one to read its type of data), and graphs and templates are tinted by what they produce; a wire only plugs into a compatible input (any row set
feeds a generic *Rows* input). Dropping a wire on empty canvas opens the node palette filtered to
compatible nodes and connects the new node automatically.

A node's title is the name given to it in its settings, else what it reads (connection, table, file, folder, store, mail
account, host), else its kind. Hovering the header tells its kind and settings.

**Wires show where the run is**, never the type of data (hover one to read both, and the error that blocks it):

| Wire | Meaning |
|------|---------|
| White, dashed | Not run: no result yet, waiting for another node, or changed since the last run |
| White, solid with a moving flow | The node it feeds is running |
| Green | Passed: loaded, and used by the node it feeds |
| Red, with a cross | Blocked: the node at one of its ends failed |

`POST /api/graphs/run` streams that progress to clients that accept `text/event-stream` (`start`, `progress` and `result` per node,
then `done`); others get the whole result at the end. Nodes run one at a time. The canvas keeps each one lit for up to
160 ms (about a second for the whole graph) so quick runs can be followed. Closing the stream stops the run at its next node.

The running node has a white bar at the bottom of its header: how much is loaded for CSV files and for downloads whose
server gives their size, otherwise (SQL, stores, mail…) a moving bar once the node takes over 0.4 s.

## Templates and publishing

The gallery at `/graph` and the *New graph* dialog list two kinds of templates (`gallery.ts`):

- **By Polarstar**: `templates` of `model.ts`, part of the app, signed with the blue *Official* check.
- **From the community**: graphs users published with *Share → Publish* (title, description, category). Every user of the platform
  finds them, whatever their environment; using one makes a graph of their own. `GET /api/publications?kind=graph`, `POST /api/publications/:id/use`.

A publication is a copy of the saved graph, made when its owner publishes or updates it (`GET|PUT|DELETE /api/shares/graph/:id/publication`),
and it goes when the graph is deleted. `backend/src/modules/publications/publications.sanitize.ts` takes out what belongs to the environment
(connections, accounts, folders, boards, agents…) and secrets (keys in addresses, headers other than `Accept` and the like), and turns
*Active* and *Sync automatically* off. **A new field type naming something of the environment must be added to `OF_THE_ENVIRONMENT` there.**
The person who published it, and administrators of the platform, can remove it. Notepad documents are published the same way
(File → *New from a published document…*).

## Objects in orbit

*Bind → Orbit* turns rows into objects in orbit: mean orbital elements (OMM: epoch, mean motion, eccentricity,
inclination, RAAN, argument of pericenter, mean anomaly, B*, derivatives) or a TLE (line 1 + line 2, which fills the
elements left unbound). CelesTrak's columns (`OBJECT_NAME`, `NORAD_CAT_ID`, `MEAN_MOTION`…) bind automatically. An
epoch without offset counts as UTC; catalog numbers drop leading zeros (`00900` = `900`). Each object gets
`periodMinutes`, `semiMajorAxisKm`, `apogeeKm`, `perigeeKm` and `orbitClass` (LEO, MEO, GEO, HEO); rows without a
valid orbit are left out with a warning. The *Orbits output* is listed by `GET /api/graphs/orbit-sources` and paged by
`GET /api/graphs/:id/outputs/:nodeId/orbits?offset&limit(≤5000)&search&class=LEO,GEO` (runs shared for 30 s, like
Locations), with counts per class. Globe draws them and lists them in *Objects in orbit* (toolbar `S`, or the Orbits section of its file picker); `orbitToOmm` (`apps/globe/orbits.ts`) gives a row the
OMM names satellite.js `json2satrec` propagates.

**3D models.** *Attach 3D model* takes objects in orbit and returns the same list, where those that pass its condition
carry a `.glb` / `.gltf` of Files → Assets (`model`, `modelSize`, `modelScale`). One node per model, in series: *if name
is like `STARLINK*`* → Starlink, then *if noradId = 25544* → ISS. When several match an object, the last one wins; no
condition means every object. A model not chosen yet (or gone) warns and lets the objects pass. Pages of the output give
the signed links in `models`. A model on more objects than its *Max instances* (64 by
default, 200 at most) is drawn only on the active and tracked objects, the others being points; so is one that would take
the scene over 200 models or 2 million triangles (counted from the glTF, `modelTriangles`; the rarest models are placed
first). The node warns from its input, Globe from the objects it shows: filter them there and the models come back.
A model attached here wins over those joined in Files → Assets → Join to data. The *ISS tracker*
template shows the chain (CelesTrak `CATNR=25544`).

## Searchable, live data

The *Aircraft (ADS-B)* template shows the whole chain: *REST API* (adsb.lol) + *Searchable locations* → *API request* →
*Bind → Moving object* → *Moving objects output*. It replaced Globe's former built-in aircraft feed.

The *Ships (AIS)* template is its counterpart for ships: *REST API* (Digitraffic, open, no key) → positions *joined* to the ships'
records → *Bind → Moving object* with *Codes: AIS* → *Moving objects output* (*Symbol: Ship*). It covers Finland and the northern
Baltic Sea, large ships only (AIS class A, no fishing vessels). AIS codes (`graphs.ais.ts`) name the type (`70` → Cargo) and the
status (`5` → Moored), color ships by type and drop the values meaning "not available". *Hide after* on the output leaves out ships
not heard for that long: Digitraffic lists those of the last 24 hours. Opening a ship asks Wikidata (by IMO or MMSI number) and
Wikimedia Commons for its photo, author and licence (about 4 ships in 10 with an IMO number have one), Wikidata for the port behind the
code typed as destination, to which Globe draws a straight line (not a sea route: it may cross land), and Digitraffic for the next calls
announced at Finnish ports. No open source gives the past path of a ship: its trail is what ServerHub saw, up to 3 hours. Data: Fintraffic / digitraffic.fi, license CC 4.0 BY.

- **Searchable locations** (input) gives one row per kind of search, `{ query, kind }`. While its graph is shown in Globe, the
  toolbar's search bar runs the graph with what is typed; an empty search uses the node's default. *Rules* (`kind: regular
  expression`, one per line) tell what the text can be: `D-AIBD` is a registration, `A320` a type or a callsign. It works
  before a Locations output as well as a Moving objects output. Places stay searchable with Space.
- **API request** calls a path of a saved API (GET). `{column}` in the path or parameters takes the value of each row of
  *Values*, URL-encoded: one call per row, merged. Answers are kept in memory for the time set in the node; if the API
  fails, the last answer (1 h at most) is used with a warning. Each row gets `fetched_at`; a GeoJSON point also gets
  `latitude` and `longitude`. Compressed (gzip) answers are supported.
- **Bind → Moving object** maps key, label, position, altitude, heading, speed, vertical rate and time, converting units;
  ADS-B columns (`hex`, `flight`, `gs`, `alt_geom`…) bind automatically.
- **Moving objects output**: symbol (plane, ship, arrow), refresh interval, trail length. Objects without a position are left out,
  unless *Keep objects without a position* is on. `GET /api/graphs/track-sources` lists the outputs,
  `GET /api/graphs/:id/outputs/:nodeId/tracks?query=&trails=1` gives the rows. Trails are the positions seen by the
  server since someone first showed the object, in memory: they start empty and are lost at a restart. For the path before that, see *On details*.

### On details: a part of the graph that runs when an object is opened

*Bind → Moving object* (or *Bind → Orbit*) → **On details** → any nodes (API request, SQL, join, filter…) → **Details output**.
Nothing after *On details* runs while Globe shows and refreshes the objects: it runs when one is opened, for that object alone. The
aircraft template uses it to ask hexdb.io for a photo, the type and the owner: one request per aircraft opened, kept for a day.

- *On details* gives one row, the object (`key`, `label`, `reference`…; for aircraft `key` is the ICAO hex code): `/api/v2/aircraft/{key}`.
  In the editor it uses an example (the first object, or the one named). A filter before it limits which objects have details.
- *Details output* binds an image, title, description, link and credit, and lists the chosen columns. Several rows can be browsed (10
  at most); several outputs make several sections, titled by the name of their node. A provider that fails only shows in its section.
- Plugged into *Bind → Trajectory*, it draws where the object went and gives the duration and distance. The aircraft template asks
  OpenSky (`/api/tracks/all`) for the flight under way; Globe continues that path with the positions it saw itself. Each section is asked
  on its own (`section=`), so a slow provider does not hold the others.
- With a *Destination* bound, Globe draws the way left to it, see-through: the shortest way, not the flight plan. The aircraft template
  takes it from hexdb.io (`/api/v2/routes/{label}`), which knows the usual airports of a callsign and may be out of date.
- Images are loaded from their own site by default, which photo providers usually require; *Through ServerHub* hides who looks at them.
- `GET /api/graphs/:id/outputs/:nodeId/details?key=&section=&query=` (`graphs.details.ts`): the row already sent to Globe stands in for the Bind
  node, so the source of the objects is not asked again. The `details` of a source lists its Details outputs.

Globe (`E`, `/globe?tracks=<graphId>:<nodeId>`) asks again at the output's interval while the page is visible and, in between, moves
objects along their heading for 90 s at most (`apps/globe/tracks.ts`). They are live: the timeline does not move them. Trails follow
the 3D orbits setting (`O`).

Tests: `backend/tests/graphs-api.test.ts` (mocked API), `frontend/tests/globe-tracks.test.ts`.

## Trajectories

A recorded movement (a drone flight, a GPS track, a voyage), played by Globe's timeline; *Moving objects* are live. The
*Drone flight → Globe* template shows the chain: *Table file* (or any rows) → *Bind → Trajectory* → *Attach 3D model
(trajectory)* → *Trajectories output*. Its sample is in the repository, to upload in Sources and in Files → Assets:
`frontend/public/samples/tables/drone_flight.csv` and `frontend/public/samples/models/drone.glb`.

- **Bind → Trajectory** takes one row per position: time, latitude, longitude, altitude (metres or feet). *Unique key*
  (`flight_id`, else the label) tells the flights of a file apart; without either, all rows are one. The time is a date
  (UTC without an offset), a Unix time, or the seconds elapsed since the departure. It gives one row per trajectory:
  `start`, `end`, `durationSeconds`, `distanceKm`, `maxAltitudeM`, `positions` and `path` (20,000 positions at most).
- **Attach 3D model (trajectory)** works like the one for orbits, one per model in series. *Turn* corrects a model
  that does not face where it goes.
- **Trajectories output**: *Playback* is *When it was recorded* (an event of the timeline; the object shows only within its
  dates) or *Repeat without end*. Elapsed seconds have no date: those always repeat.

`GET /api/graphs/trajectory-sources` lists the outputs, `GET /api/graphs/:id/outputs/:nodeId/trajectories` gives the
trajectories (50 at most) and the signed links of their models. Globe (`/globe?trajectories=<graphId>:<nodeId>`, or the
file picker) draws them in 3D and lists them in *Tracked objects*: follow, hide, path, telemetry. Between two positions it
interpolates (`apps/globe/trajectories.ts`). Tests: `backend/tests/graphs-trajectories.test.ts`, `frontend/tests/globe-trajectories.test.ts`.

## Globe layers

A layer is a grid of values over time (rain, temperature, wind…), drawn whole: no points, no gathering, nothing to
browse. *Bind → Layer* takes one row per point and time: latitude, longitude, time (UTC without an offset) and either
*Value*, or for arrows *East* + *North* (u, v) or *Speed* + *Direction* (where it comes from). *Multiply values by*
changes the unit. Latitudes and longitudes must be evenly spaced; missing values leave holes.

*Globe layer output* sets how Globe draws it: **heat map** or **arrows** (*Density*: normal, twice the arrows by default, or four times), gradient (blue, radar, wind, heat, gray or
custom colors), lowest and highest value, fading of low values, unit and opacity.
In Globe, *Display → Layers* shows a layer with directions as vectors, as a heat map of their speed, or both (kept per layer in the browser). `GET /api/graphs/layer-sources` lists
these outputs, `GET /api/graphs/:id/outputs/:nodeId/layer` gives the grid, times, style and values (16-bit integers in
base64, at most 8 million numbers; the encoded layer is shared for 60 s).

In Globe, layers are in the file picker (*Layers*; ⌘/Ctrl-click shows several) or `/globe?layers=<graphId>:<nodeId>`. Each
is one event on the timeline: the period it covers. Values are interpolated between two times; outside the period
nothing is drawn and the legend offers to go back to it. The *1h/s* playback speed appears with a dated layer.

The *Rain forecast → Globe* and *Wind forecast → Globe* templates read NOAA's GFS from the PacIOOS ERDDAP server (no key).
`[last-64:2:last-24]` in the URL picks the times (3 hours each, counted from the end of the forecast) and `[0:4:360]`
one latitude out of four of the half-degree grid; a finer grid or more times make the download longer.

## Tasks automations

Graphs can act on the Tasks app when something happens there. *Task boards* in the file picker open the graph of a board (`/graph?tasks=<board id>`).

| Category | Nodes |
|----------|-------|
| Triggers | When a task is created, changes column (from / to), is updated (any or one field), has its requirements met, or its deadline comes (some time before, checked every minute) |
| Source   | Tasks: the tasks of a board, one row each |
| Actions  | Change column, Update task, Set deadline, Change labels, Change members, Add comment, Create task, Archive task |
| Output   | Tasks output: any rows (mail messages, a table, a CSV file, an API…) become tasks of a board |

- A trigger gives the task as a row (`title`, `list`, `previous_list`, `labels`, `by`…): Filter and the other transforms work on it, and texts take `{title}` templates.
- A trigger only fires when its **Active** setting is on. In the editor nothing is written: triggers show an example task, and actions show what they would do.
- When a trigger fires, only the actions wired after it write. The change is signed `Automation: <graph name>`. An action handles at most 200 rows.
- Automations can trigger others, but a trigger never fires on a change it caused, directly or not, so they cannot loop.
- **Tasks output** binds columns onto title, notes, column, deadline, priority, duration, location, labels, members and requirements; mail and ticket columns bind by themselves. *Sync to Tasks* adds the rows, or *Sync automatically* does it at an interval (5 minutes at least). A row keeps its task by its unique key: later syncs update it (or leave it, as chosen) without touching its column or status, and a task deleted in Tasks is not added again. At most 200 new tasks per sync. The tasks added set off the "created" triggers.
- Timed triggers fire once per task and date; those missed while the server was down fire late, up to a day.
- The last run and its error are in the board settings of Tasks. Code: `graphs.tasks.ts`, `graphs.automations.ts` and `graphs.taskSync.ts` in `backend/src/modules/graphs/`.

## Loops, agents and actions

| Category | Nodes |
|----------|-------|
| Loops    | For each row (runs the nodes after it once per row), Collect rows (closes the loop: what follows gets all the rows again) |
| Source   | Events: the events of Planning around today |
| Actions  | Ask an agent; Create / Update / Delete event; Write / Move / Copy / Delete file; Create contact; Create note; Reply to mail, Send mail, Mark mail; Create / Update / Delete task and the other Tasks actions |

- **Preview or real run.** *Preview* and auto-run never write, send or ask an agent: actions show what they would do. *Run for real* lists the actions, saves the graph and runs it; it goes on if the page is closed, and *Stop* ends it after the current node. One real run per graph at a time. Nodes after a Tasks trigger are left to that trigger.
- **For each row** finishes a row before starting the next. Previews show the first 5 rows. *Handle each row only once* remembers the rows (by `key`, `id`, a chosen column, else their whole content): a row that fails before anything is written is tried again, up to 3 times; one that fails after a write is not, unless allowed again in the node's settings. It always stops after 5 failures in a row. *Run by itself* runs it at an interval (one minute at least).
- **Texts** of actions and prompts take `{column}`, `{a.b}` for nested values and `{row}` for the whole row; the settings list the columns to insert.
- **Ask an agent** adds the answer as `{answer}`, or one column per field (`{answer_title}`…) with *Several fields*. The agent only answers: it has no access to the apps. *Test on the first row* asks it once. The model is chosen by administrators of the environment; members do not see it.
- **Mail** nodes put messages in Mail → *To review* by default, where they are read, changed, sent or discarded. *Send without review* sends them during the run.
- **Pins that do not match**: dropping a wire on one (amber ring while dragging) offers the nodes that fit between the two, such as Bind → Mail from a table to Reply to mail, or a query from a database, and connects both sides.
- An agent after a Tasks trigger delays the automations that wait behind it: 3 minutes at most per answer.
- API: `POST /api/graphs/:id/execute` (streamed), `…/execute/stop`, `GET …/runs`, `GET …/loops/:nodeId`, `POST …/loops/:nodeId/reset`, `POST /api/graphs/agent-test`, `/api/mail/reviews`. Code: `graphs.runs.ts`, `graphs.loops.ts`, `graphs.agents.ts`, `graphs.actions.ts` and `mail/mail.reviews.ts` in `backend/src/modules/`.

## HTTP cache

HTTP request and Remote file downloads are cached on disk only (`storage/cache/http`, `storage/cache/remote-files`),
keyed by the request (URL, method, headers, body), never by the graph: every graph making the same request shares
one file, and simultaneous runs share one download. Each node applies its own **Refresh interval** (presets or a
count and a unit; *Every run* = 0) to that shared download, counted from when it was downloaded.

A refresh only replaces the cached data with a response that passes the node's checks: **Expected status** (`200`,
`2xx`, `200-299`, several separated by commas; `2xx` by default), **Expected format** (CSV table, JSON, XML) and
**Required columns** (CSV header or first JSON object). Anything else (a network error, an error page, CelesTrak's
`403` "GP data has not updated… once every 2 hours") is a failed refresh: the node keeps the previous data, reports
**Data health: stale** (warning, Inspector, `health` / `lastError` columns) and waits min(interval, 15 min) before
trying again. With no data to fall back on, the node fails and nothing is cached. In the Inspector, *Reload* asks for
a new download but keeps the data if it fails; *Delete cache* removes the file for every graph sharing it. Previews
cut cells after 20,000 characters (a whole body stays on the server); wired nodes and exports get everything.

## Running and outputs

The editor runs the unsaved graph on every logical change (toggle *Auto-run*; `Ctrl+Enter` runs)
and shows, per node, a status, row count, warnings, errors (settings are read by hovering its header) and a preview (first 200 rows; *Export CSV*
exports every row). Output actions run the saved graph server-side:

- **Sync to Contacts** / **Sync to Calendar** create or update records. Each record's *unique key*
  (default: the `id` column) is remembered per graph and output, so re-running updates instead of
  duplicating. Invalid emails, phones and URLs are dropped rather than failing the contact; an
  unbound contact name becomes "first name last name".
- **End as a duration**: in Bind → Event and Bind → Location, *End* can be set to *Duration*: a number column and its unit
  (milliseconds to weeks), added to the start. Rows without a positive duration get the default end, with a warning.
- **Events output** has two destinations, like the Contacts output. *Sync into a calendar* shows the
  **Sync to Calendar** button. *Live calendar in Planning* writes nothing: Planning lists the graph
  under **Manage → Graphs** as a read-only calendar, computed by running the graph when it is shown.
  *Open in Planning* (in the node settings, once saved) opens `/planning?graph=<graphId>:<nodeId>`,
  which shows that calendar only (the others are hidden) and moves the view to its next event.
- **Read-only** (live Contacts and Events outputs only, on by default). Synced records are ordinary
  contacts and events, editable as usual. A live book or calendar is read-only unless this option is off.
  Then its records can be edited or removed in Contacts and Planning. Each change is stored as a local
  override, holding only the fields that differ from the graph's row and matched by its unique key.
  It is applied every time the output is computed, and the source is never written. *Revert to graph*
  drops one record's override. *Reset local changes* (node settings) drops all of them, which also
  brings removed records back. API: `PUT|DELETE /graphs/:id/outputs/:nodeId/records/:key`,
  `DELETE …/records/:key/override`, `DELETE /graphs/:id/outputs/:nodeId/overrides`.
- **Collect in Files** gathers the files (symbolic links by default, or copies) into a folder
  of Assets, then offers *Open in Files*.
- **Locations by time** joins dated events to their locations (`venue_id` = the location's key): one location per event,
  with its title, start and end. When a single table holds coordinates and dates, bind **Start** / **End** in Bind → Location
  instead (never bound automatically). Globe draws a dated location only while its timeline is within [start, end) (the timeline's
  filter button turns this off to show them all; Shift or Ctrl/⌘ + drag, or *Range*, shows the events of a period instead) and shows the
  events as bars above the ticks (Min / Hour / Day / Week scales, previous / next event). Without an end an event lasts one hour (configurable
  in the node), or the whole day for a date without a time; times without an offset use the server's time zone.
- **Locations output** exposes a saved graph in Globe's left-hand **Locations** browser. Open it with
  the blue folder **Browse locations** toolbar toggle (`R`) alongside the aircraft and ships.
  Open a source like a folder to show its points and browse its locations; select a location to focus it.
  Eye buttons independently show or hide sources.
  The header search filters locations in the opened source (before pagination), or searches across
  sources when browsing their list. Results match names, descriptions, categories and coordinates.
  At the source-list level, up to 20 matches per source are shown; open a source to page through all matches.
  Pipeline warnings are collapsed into a short summary; their details remain available.
  The Labels toggle also controls location labels. Globe loads visible points in batches of 200
  after the camera stops (250 ms debounce), aborts stale requests, and pages the source browser
  100 locations at a time independently of the viewport. Results are cached server-side for up to
  30 seconds (16 outputs maximum; graph edits invalidate them). Viewport filtering reduces network
  traffic and rendering work, but runs after the graph: its initial SQL read still uses the existing
  10,000-row limit. If the visible rectangle cannot be computed, Globe loads the whole output progressively.
  Locations are separate from the Layers / Tile Providers panel. Bind a label,
  latitude and longitude; image, color, altitude, category and description are optional. Coordinates
  must be decimal degrees within geographic bounds; invalid rows are reported and omitted. Images
  use the same URL or local-folder binding as contact photos. Globe falls back to orange for invalid colors.

SQL queries must be a single SELECT / WITH / SHOW / EXPLAIN statement; the backend runs them with
the extended protocol (PostgreSQL) or without multi-statements (MySQL) inside a READ ONLY
transaction. Folders are resolved inside Assets (or a registered local folder, read only), symlinks included. Limits: 10,000 rows
per query, 5,000 listed files, 20,000 files indexed by *Find files*.

## Editing

Pan by dragging the canvas (or middle button), zoom with the wheel, `F` frames the graph.
Add nodes with right-click, double-click, `Shift+A` or *Node*. `Shift`/`Ctrl`-drag draws a
selection box, `Ctrl+C` / `Ctrl+V` copy and paste nodes and annotations (also into another graph), `Ctrl+D` duplicates, `Delete` removes, `Ctrl+Z` / `Ctrl+Shift+Z` undo and redo.
A dragged node snaps to an 8 px grid, and to the height that makes one of its wires straight.
Alt-click a pin or wire to disconnect; drag a wired input to move its wire. Graphs save
automatically and belong to the active environment (backend: `backend/src/modules/graphs`).
The File menu also has *Save* (`Ctrl+S`, right away), *Save as* (`Ctrl+Shift+S`, copies the graph on screen
under another name and opens the copy) and *Delete graph*. Globe's File menu opens the graph behind each source shown.

### Layout and annotations

The bar over the canvas draws annotations and arranges the graph.

| Tool | Keys | What it does |
|------|------|--------------|
| Zone | `Z`, or `Ctrl+G` around the selection | A coloured frame with a title and a description. Moving it moves what it holds (`Alt`-drag: the frame alone); deleting it keeps the nodes |
| Text | `T` | A title, heading or body text straight on the canvas |
| Note | `N` | A coloured card |
| Line | `I` | Solid or dashed, any color and thickness. Its ends snap to the edges and middles of what is close, else to the grid; `Shift` keeps it horizontal or vertical |
| Bold | `Ctrl+B` | Selected texts and notes; their size in px is in the panel |
| Tidy | `L` | Arranges the selection (two items or more), else the whole graph, in columns that follow the wires |
| Auto layout | `Shift+L` | Tidies again after each change, in the same undo step. Saved with the graph |
| Align | `Alt+A` / `D` / `W` / `S` | Left, right, top, bottom; `Alt+H` / `Alt+V` line up the centers |
| Distribute | `Alt+Shift+H` / `V` | Equal gaps, from three items |
| Nudge | arrows | One grid step (`Shift`: four) |

A zone is arranged to the right (*Horizontal*) or downwards (*Vertical*). *Auto* reads it from where its contents are:
wired nodes above each other make a vertical zone. Choosing a direction arranges the zone at once; with one zone selected,
`L` tidies that zone only. Lines follow the item they are closest to.

Double-click an annotation to edit it in place; `Esc` ends. Tidy keeps nodes in their zones and resizes the zones; a text
right against a node is its caption and follows it, one above or below everything stays there. An item belongs to the
smallest zone around it, by position: nothing else is stored. Annotations live in the document (`annotations`,
`autoLayout`), so *Save as* and the `build()` of a template can carry them; the engine ignores them. Code: `layout.ts`
(pure, tested by `frontend/tests/graph-layout.test.ts`), `annotations.ts`.

## Images on the Globe

*Locations output → Display as: Images* draws the **Image** bound in Bind → Location instead of a point: webcams, places,
photos… Settings: shape (4:3, square, circle), size, label (none, below, when hovered; whatever Globe's Labels toggle says)
and what rows without an image become (a point, or nothing). It is set per output, so a map can mix images and points.
Globe's *Gather* shows one image per group with a count (`+12`), *Dots* shows each one, *Heatmap* ignores images. At most
150 images per source are drawn at once, the largest groups first; the others stay points. Clicking a group zooms onto it; an
image, or a group at one place, opens its details: large image, description, dates, and the **Credit** and **Link** bound.

*Photo metadata* reads the EXIF of listed files: `latitude`, `longitude`, `altitude`, `takenAt`, `camera`, and `image` (a
signed link Bind → Location recognises). A date without an offset is in the server's time zone. Bind `takenAt` to **Start**
for photos that follow the timeline. HEIC files are not read. The *Photos on the Globe* template shows the chain.

Images are asked reduced: `/api/graph-photos/<token>?w=256|512|1024` gives a WebP copy, kept in `storage/cache/thumbs`
(512 MB at most). A file's copy follows its date and size; one of a URL is made again after 10 minutes. Links whose
address expires (Windy webcams) stop loading once it does: Globe does not renew them yet.

## Contact photos

The Contact binding has a **Photo** field. Its *Image* mode builds the picture from a URL prefix
(`https://cdn.app.com/` + `image_name`) or a local folder source + a column. The engine turns each into a
signed link (`/api/graph-photos/<payload>.<signature>`): files stay confined to their folder, URLs must be
public http(s) (private and loopback addresses are refused), and the link stays valid once synced into a contact.
