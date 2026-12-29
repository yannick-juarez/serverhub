# Sources

Integration hub at `/sources` (`/settings/sources` and `/data-sources` redirect there). It is a native
app, like Files and Graph: always installed and in the dock. Groups can be refused it; managing
connections requires the *sources* setting of the environment, which opens the app too.

The app includes a searchable grouped catalog and Connections tab.
PostgreSQL and MySQL / MariaDB entries create real connections scoped to the active
environment. Environment administrators can save, edit, remove and test connections;
members can consume them in Database when that app is enabled. Tests execute `SELECT 1`.
Saving does not imply that a connection was tested; draft tests do not overwrite the
last saved-configuration check.

SQL sources support verified database TLS, optional custom PEM CA certificates, and
real SSH tunnels with password or private-key authentication. A trusted SHA256 SSH
host-key fingerprint is mandatory. Credentials are encrypted on the backend and never
returned by list/update APIs. Empty credential fields on edits preserve saved values;
explicit clear controls or switching SSH authentication removes the corresponding
old credentials. SQL permissions remain those of the database account.

Catalog categories are ordered Files & Storage, Databases, Web Services,
Productivity, Commerce, then Infrastructure. They appear in a left-hand anchor navigation on desktop and above
the catalog on smaller screens. Search narrows both the catalog and its category
links. Links jump within the catalog's internal scroll area without filtering it.
The dotted background is disabled. CSV uploads remain available from the Table File
catalog card, without a New table file shortcut in the header.
My connections uses the same category order and navigation, with responsive card grids
for saved SQL connections, temporary demos and CSV files. Cards offer direct editing
for demos and, for environment administrators, saved SQL connections. Database testing,
removal and browsing remain available; CSV cards retain their download action.

Table files (CSV, TSV, XLSX) are stored as real files in the **Assets** space of Files, in the folder chosen at upload
(typed folders are created). There is no size limit: from 100 MB the app asks for a confirmation showing the size, and
the server only refuses a file that does not fit on its disk (1 GB is kept free). Uploads go through
`/api/interfaces/uploads` in parts of 16 MB written straight to `Assets/.uploads`, below nginx's `client_max_body_size`;
a part cut by the network is sent again. Table edits files up to 500 MB (it asks from 50 MB); Graph reads a CSV of any
size as a stream, up to its row limit. A file moved, renamed or deleted in Files is no longer found by its source.
Assets is shared by the environments with server access; the others each have their own.
Search includes category names, provider names and connection metadata. Empty categories
are hidden.

## Shopify (real connector)

**One form, the method chosen by Shopify's answer.** The editor asks for a name (required, the display
name in ServerHub), the store (`my-store` / `my-store.myshopify.com`, never the store's own domain) and the
client ID / secret of a Dev Dashboard app (or "Same app as …"). "Connect" saves, then tests:

1. **Client credentials** (app and store in the same organization, app installed): ServerHub gets 24-hour tokens
   by itself. Nothing else to do.
2. Shopify answers `app_not_installed` or `shop_not_permitted`: the editor shows **Approve on Shopify**. The
   app version needs App URL `…/api/shopify-oauth/install` and allowed redirection URL `…/api/shopify-oauth/callback`.
   A store outside the Dev Dashboard's organization also needs Distribution → Custom distribution → install link.
   The approval (authorization code grant, `expiring=1`) installs the app; the store then switches to `oauth`
   with the same app and ServerHub renews its access with the refresh token (90 days, rotated).
   Opening the app from Shopify (Install app / install link) lands on `/install`, which connects an installed
   store at once or redirects to the approval screen.

Legacy tokens and the server app (`SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_INSTALL_URL`) still
work for stores saved with them; no screen creates new ones.

The Shopify card in Commerce connects real stores, scoped to the environment and managed by
environment administrators (members only pick them in Graph). Three authentication modes:

- **Access token**: the Admin API token (`shpat_…`) of a custom app made in the store admin. No expiry.
- **Client credentials**: client ID and secret of a Dev Dashboard app installed on a store of the
  same organization. The backend requests the 24-hour token and renews it 5 minutes before expiry.
- **OAuth** (authorization code grant): for any store. Saving opens Shopify's consent screen; the
  callback `…/api/shopify-oauth/callback` (shown in the editor, to add to the app's allowed
  redirection URLs, https only) checks the single-use state, the shop and the HMAC, then exchanges the
  code for an *expiring offline* token (1 h) and its rotating refresh token (90 days). Shopify then
  sends the browser back to Sources with `?shopify=connected|error&message=…`.

Secrets are encrypted like SQL credentials and never returned; empty secret fields keep the saved
value, and changing the mode, shop or client ID drops the saved tokens. Tests read the shop name,
currency and granted scopes and are recorded as the store's last check. Customer names, emails and
addresses need the app's protected customer data access, or Shopify returns them empty.

In Graph, **Shopify store** feeds **Shopify orders** (orders + line items), **Shopify customers**,
**Shopify products** (products + variants) and **Shopify GraphQL** (any read-only Admin query,
`$cursor` pagination, dotted columns; mutations are refused). Reads are cached per store (5 minutes by
default) to spare the API's rate limit; paged reads halve their page on `MAX_COST_EXCEEDED`, throttled
requests wait for the bucket, and the *Bulk export* mode reads whole catalogs without cost limits.
Templates: Shopify orders → Orders, Shopify customers → Contacts, Shopify sales with stock (join).

## PrestaShop (real connector)

Stores live in `environment_prestashop_connections` (credentials encrypted per environment) and are managed under `/api/connections/prestashop` (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`, `POST /:id/test`, `POST /test` for an unsaved draft, `POST /detect`). Two ways to read a shop, chosen in `PrestashopStoreEditor`:

- **Database** (recommended, fastest): ServerHub runs read-only `SELECT`s on the shop's MySQL tables through a MySQL connection from Databases, without PHP. Settings: connection, table prefix (`ps_`), optional database name, language id (0 = shop default) and shop address (product links, image URLs). **Shop folder**: on this server, `POST /detect` reads `app/config/parameters.php` (1.7+, 8, 9) or `config/settings.inc.php` (1.6), creates the MySQL connection (password kept server-side, TLS off for a local host) and locates `img/p`. Platform administrators only: the folder is on the server itself. A database user with `SELECT` on the shop's tables is enough.
- **Webservice**: any shop on the Internet. Address plus a webservice key (Advanced Parameters → Webservice) with *View (GET)* on addresses, combinations, configurations, countries, currencies, customers, manufacturers, order_states, orders, product_option_values, product_options, products, states, stock_availables. Basic auth, retried with `ws_key` for servers that drop the Authorization header. Capped at 10,000 records per node (100,000 in database mode).

**Editor in two steps**: *Access* (On this server → shop folder, read by `POST /detect`; Another server → MySQL connection or Webservice), then **Next** (*Connecting…* while it runs) tests the draft (`POST /test`, no name needed) and shows *Settings*: what was found, the shop and language pickers (from the `shop` / `lang` tables, or GET on `shops` / `languages`), the name (required, defaults to the shop's) and the address. **Create store** (*Save changes* when editing) saves and tests. A saved store opens on Settings.

**Multistore**: *Shop* (`shopId`, 0 = every shop) limits a store to one shop: its orders (`orders.id_shop`), customers (or its group's when the group shares customers), price / status / names / category / cover from `product_shop`, `product_attribute_shop`, `product_lang`, `image_shop`, its stock (or the group's shared stock) and its settings (shop, then group, then global configuration). Through the Webservice every request carries `id_shop` and orders / customers are filtered on it. Test connection lists the shops (`shop` table, or GET on `shops`) for the selector.

Graph nodes: `source.prestashop` → `prestashop.orders` (orders, lines), `prestashop.customers`, `prestashop.products` (products, combinations as variants). Reads are live: every run asks the shop again (no cache, no copy). *Limit the rows* (on by default, *Keep at most* 1,000) can be unticked to read everything, up to 1,000,000 rows from the database or 100,000 through the Webservice.

### Ready outputs, the same for every shop

`prestashop.orders` and `shopify.orders` give the same columns (reference, status, financial_status, fulfillment_status, customer, addresses, total_price, line_items…) and a typed **Orders (ready)** pin, already bound, which plugs straight into the Orders output. `*.customers` gives **Contacts (ready)** for the Contacts output, and `*.products` gives **Products (ready)** (products with their variants nested) for the Orders output's Products input, the feed's catalog in Orders. The raw rows stay available to filter, join or bind by hand. Line `variant_id` matches the products' variant `id` on both shops (PrestaShop: `product-combination`), so sales can be joined to stock. Templates: `orders-prestashop`, `customers-prestashop`, `sales-prestashop`, `orders-shopify`, `customers-shopify`, `orders-sql`. `?add=prestashop` on Sources opens the editor.

Tests: `backend/tests/prestashop.test.ts` mocks the Webservice. Database mode runs only with `PRESTASHOP_TEST_MYSQL=host:port` (a disposable MySQL reachable as root without a password; the test creates and drops its own database).

## FTP, FTPS and SFTP servers

Real connections, managed under `/api/connections/files` by whoever may change the sources (`GET /`, `POST /`, `PATCH /:id`,
`DELETE /:id`, `POST /:id/test`, `POST /test` for a draft, `POST /host-key`), stored encrypted per environment in `file_sources`.
Everyone with the Files app opens them from its picker, with its read or full access. `?add=sftp|ftps|ftp` opens the editor;
an address pasted in *Server* (`sftp://user@host:2222/folder`) fills the form.

- **SFTP**: password or private key (with passphrase). The SHA256 fingerprint of the host key is required and pinned;
  *Read from server* fetches it, to be compared with the one the host gives.
- **FTPS**: explicit (21) or implicit (990) TLS, certificate checked by default, optional CA certificate. Never falls back to plain FTP.
- **FTP**: not encrypted, for servers with nothing else.
- Passive transfers only, and data connections only go to the server itself.
- Secrets are never sent back. Left empty while editing they are kept, but changing the server requires typing them again.
- Without server access, an environment cannot reach private or local addresses.
- The *Folder* chosen is the top of the source in Files. It is not a jail for the account: limit that on the server.

Files can browse, preview, edit, upload, download, rename, compress, change permissions and delete there. Media are
copied to `storage/cache/source-files` while they are watched. Not on a source: automatic refresh of remote files.
At most 3 connections per source are kept, closed after 60 s without use.

Tests: `backend/tests/file-sources.test.ts` runs the four modes against a real ProFTPD (skipped without it, or when not root).

**Local folders** (folders of the server, read by Graph) are registered by platform administrators in an environment with
server access. Files does not show them.

## REST API (generic)

Any HTTP API, without a dedicated connector: address, authentication (none, bearer token, header, query parameter, basic), other headers,
test path and minimum time between requests. Managed under `/api/connections/api` (`GET /`, `POST /`, `PATCH /:id`, `DELETE /:id`,
`POST /:id/test`, `POST /test` for a draft), stored encrypted per environment in `environment_api_connections`.

- The secret is never sent back (`hasSecret` only). Left empty while editing it is kept, but changing the host or the
  authentication requires typing it again. Secrets are only sent over HTTPS. *Other headers* are not secret: they are shown again.
- Only public addresses are called, and a path cannot leave the base address.
- Requests to one API are queued to respect its interval, and pause when it answers 429.

Used in Graph by the *REST API* and *API request* nodes. `?add=api` opens the editor; presets are in `apiPresets.ts` (adsb.lol, hexdb.io, OpenSky, Digitraffic, Wikidata, Wikimedia Commons).

## Other providers

Other provider configurations and capabilities remain illustrative. Their demo
editors have no real credentials, OAuth flows, network checks, sync jobs or consumers
in other apps. Use fictional values in those explicitly labeled demo forms.
Demo controls use white primary accents for active steps, focus, checkboxes and
capability badges; provider icons retain their individual colors.
Commerce includes a temporary PrestaShop demo with a store URL and illustrative
product, inventory and order capabilities; no API key is collected or store contacted.
Git Source also has an illustrative configuration form.

Demo state lives only in the mounted page. Reloading or leaving the app restores
sample data. Each card identifies temporary demos, saved SQL connections or
environment CSV files. CSV upload/download remains functional; demo integrations
make no API requests.

Legacy global SQL connections retain their IDs and saved queries but are migrated
only into the primary environment. Review their legacy TLS-disabled settings.
Database browser selections and SQL drafts are also environment-scoped.
See the root README for credential-key backup and deployment requirements.
OAuth callbacks/refresh and production transports for the other providers (PrestaShop, Google,
Slack…) remain future work.
