/**
 * Graph node catalogue: the single source of truth for node kinds, their pins and settings.
 * The frontend renders nodes and their inspector from this catalogue (GET /api/graphs/catalog).
 */

/** What travels along a wire. Row sets (`table`, `files`, `contacts`, `events`, `orders`…) can all feed a `table` input. */
export type PinType = 'database' | 'shopify' | 'prestashop' | 'mailaccount' | 'api' | 'folder' | 'table' | 'files' | 'contacts' | 'events' | 'locations' | 'orbits' | 'tracks' | 'trajectories' | 'layers' | 'orders' | 'products' | 'mails' | 'tasks';
export const ROW_TYPES: readonly PinType[] = ['table', 'files', 'contacts', 'events', 'locations', 'orbits', 'tracks', 'trajectories', 'layers', 'orders', 'products', 'mails', 'tasks'];
export type RowPinType = 'table' | 'files' | 'contacts' | 'events' | 'locations' | 'orbits' | 'tracks' | 'trajectories' | 'layers' | 'orders' | 'products' | 'mails' | 'tasks';

export type FieldType =
  | 'text' | 'textarea' | 'sql' | 'number' | 'duration' | 'boolean' | 'select'
  | 'connection' | 'shopifyConnection' | 'prestashopConnection' | 'mailAccount' | 'apiConnection' | 'graphql' | 'localFolder' | 'path' | 'csvFile' | 'modelAsset' | 'where' | 'calendar' | 'contactBook' | 'taskBoard' | 'taskList' | 'taskLabel' | 'taskMember'
  | 'column' | 'columns' | 'table' | 'tableColumn' | 'tableColumns' | 'bindings'
  /** Text with {column} holes, filled for each row. */
  | 'template' | 'agent' | 'agentModel';

export type ConfigField = {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  default?: unknown;
  options?: { value: string; label: string }[];
  /** For `column`, `columns` and `bindings` fields: the input pin whose columns are offered. */
  columnsFrom?: string;
  /** For `table` and `tableColumns` fields: the input pin carrying the database connection whose tables are offered. */
  databaseFrom?: string;
  /** For `tableColumn` and `tableColumns` fields: the field of the same node naming the table whose columns are offered. */
  tableFrom?: string;
  /** For `taskList` fields: the field of the same node naming the board whose columns are offered (every board without it). */
  boardFrom?: string;
  /** For `bindings` fields: the target schema. */
  schema?: SchemaId;
  /** Value assumed for nodes saved before this field existed (new nodes get `default`). */
  legacyDefault?: unknown;
  /** For `template` fields: lines shown; 1 (the default) is a single-line field. */
  lines?: number;
  /** For `agentModel` fields: the field of the same node naming the agent. */
  agentFrom?: string;
  /** Shown (and used) only while another field of the node has one of these values. */
  showWhen?: ShowWhen;
};

/** A field shown only while another field of the node has one of `values`, or (with `notEmpty`) any value. */
export type ShowWhen = { key: string; values?: string[]; notEmpty?: boolean };

export type PinDefinition = { id: string; label: string; type: PinType; optional?: boolean };
export type NodeCategory = 'trigger' | 'flow' | 'action' | 'input' | 'source' | 'query' | 'transform' | 'bind' | 'output';
export type NodeDefinition = {
  kind: string;
  label: string;
  category: NodeCategory;
  description: string;
  inputs: PinDefinition[];
  /** `inherit` outputs carry the type of the node's `rows` input (filters keep a contact list a contact list). */
  outputs: (Omit<PinDefinition, 'type'> & { type: PinType | 'inherit' })[];
  fields: ConfigField[];
  /** Output nodes that can push their data into another app. */
  action?: { label: string; app: string; description: string; when?: { key: string; values: string[] } };
};

export type SchemaId = 'contact' | 'event' | 'file' | 'location' | 'orbit' | 'track' | 'trajectory' | 'layer' | 'order' | 'mail' | 'detail' | 'task';
export type SchemaField = {
  key: string;
  label: string;
  /** `json` keeps the bound value as it is (an array of line items, an address object). */
  kind: 'text' | 'number' | 'date' | 'datetime' | 'boolean' | 'path' | 'image' | 'json';
  list?: boolean;
  required?: boolean;
  hint?: string;
  /** Column names that are bound to this field automatically. */
  aliases?: string[];
  /** Never bound automatically: binding it changes how the rows behave (a dated location shows only at its time). */
  manual?: boolean;
  /** Several columns may be bound: the first with a value counts (a callsign, else a registration). */
  fallback?: boolean;
  /** An end that can also be given as a duration column added to the record's start. */
  duration?: boolean;
};
export type Schema = { id: SchemaId; label: string; pin: RowPinType; fields: SchemaField[] };

export const schemas: Record<SchemaId, Schema> = {
  contact: {
    id: 'contact', label: 'Contact', pin: 'contacts', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Identifies the record between runs so a sync updates it instead of duplicating it. Defaults to the id column.', aliases: ['id', 'uuid', 'contact_id', 'user_id'] },
      { key: 'name', label: 'Name', kind: 'text', required: true, aliases: ['name', 'full_name', 'fullname', 'display_name', 'nom'] },
      { key: 'givenName', label: 'First name', kind: 'text', aliases: ['first_name', 'firstname', 'given_name', 'givenname', 'prenom', 'prénom'] },
      { key: 'familyName', label: 'Last name', kind: 'text', aliases: ['last_name', 'lastname', 'family_name', 'surname', 'familyname'] },
      { key: 'company', label: 'Company', kind: 'text', aliases: ['company', 'organization', 'organisation', 'societe', 'société', 'entreprise'] },
      { key: 'jobTitle', label: 'Job title', kind: 'text', aliases: ['job_title', 'jobtitle', 'title', 'position', 'role', 'poste'] },
      { key: 'birthday', label: 'Date of birth', kind: 'date', aliases: ['birthday', 'birthdate', 'birth_date', 'date_of_birth', 'dob'] },
      { key: 'emails', label: 'Emails', kind: 'text', list: true, aliases: ['email', 'emails', 'mail', 'email_address'] },
      { key: 'phones', label: 'Phone numbers', kind: 'text', list: true, aliases: ['phone', 'phones', 'phone_number', 'phone_numbers', 'mobile', 'telephone', 'tel'] },
      { key: 'socials', label: 'Profile URLs', kind: 'text', list: true, aliases: ['website', 'url', 'linkedin', 'socials'] },
      { key: 'tags', label: 'Tags', kind: 'text', list: true, aliases: ['tags', 'labels', 'groups'] },
      { key: 'notes', label: 'Notes', kind: 'text', aliases: ['notes', 'note', 'comment', 'comments', 'bio'] },
      { key: 'photo', label: 'Photo', kind: 'image', hint: 'Image mode: a URL prefix (https://cdn.app.com/) or a local folder, plus the column holding the file name. A column or template giving a full http(s) URL works too.',
        aliases: ['photo', 'avatar', 'avatar_url', 'photo_url', 'picture', 'image', 'image_url', 'image_name', 'avatar_name'] },
    ],
  },
  event: {
    id: 'event', label: 'Event', pin: 'events', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Identifies the event between runs so a sync updates it instead of duplicating it. Defaults to the id column.', aliases: ['id', 'uuid', 'event_id'] },
      { key: 'title', label: 'Title', kind: 'text', required: true, aliases: ['title', 'name', 'summary', 'subject', 'titre'] },
      { key: 'start', label: 'Start', kind: 'datetime', required: true, aliases: ['start', 'start_at', 'starts_at', 'start_date', 'date', 'begin', 'debut', 'début'] },
      { key: 'end', label: 'End', kind: 'datetime', duration: true, hint: 'A date, or a duration added to the start. Defaults to one hour after the start, or the end of the day for all-day events.', aliases: ['end', 'end_at', 'ends_at', 'end_date', 'fin'] },
      { key: 'allDay', label: 'All day', kind: 'boolean', aliases: ['all_day', 'allday'] },
      { key: 'location', label: 'Location', kind: 'text', aliases: ['location', 'place', 'address', 'lieu'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['description', 'details', 'notes', 'body'] },
    ],
  },
  file: {
    id: 'file', label: 'File', pin: 'files', fields: [
      { key: 'path', label: 'Path', kind: 'path', required: true, hint: 'In Assets, or the full path of a file in a local folder of Sources.', aliases: ['path', 'file', 'file_path', 'filepath', 'avatar', 'image', 'photo', 'picture'] },
    ],
  },
  location: {
    id: 'location', label: 'Location', pin: 'locations', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', aliases: ['id', 'uuid', 'location_id', 'place_id'] },
      { key: 'label', label: 'Label', kind: 'text', required: true, aliases: ['name', 'title', 'nom', 'libelle', 'libellé', 'place', 'city', 'ville'] },
      { key: 'latitude', label: 'Latitude', kind: 'text', required: true, hint: 'Decimal degrees from -90 to 90.', aliases: ['lat', 'y', 'lat_deg'] },
      { key: 'longitude', label: 'Longitude', kind: 'text', required: true, hint: 'Decimal degrees from -180 to 180.', aliases: ['lon', 'lng', 'long', 'x', 'lon_deg'] },
      { key: 'altitude', label: 'Altitude (m)', kind: 'text', aliases: ['alt', 'elevation', 'height'] },
      { key: 'image', label: 'Image', kind: 'image', hint: 'A URL, or an image mode URL prefix or local folder and column.', aliases: ['image_url', 'photo', 'photo_url', 'picture', 'thumbnail', 'icon', 'logo'] },
      { key: 'color', label: 'Color', kind: 'text', aliases: ['colour', 'couleur', 'marker_color'] },
      { key: 'category', label: 'Category', kind: 'text', aliases: ['type', 'kind', 'group', 'categorie', 'catégorie'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['details', 'notes', 'address', 'adresse', 'comment'] },
      { key: 'url', label: 'Link', kind: 'text', hint: 'Page of the source, opened from the details of an image.', aliases: ['url', 'link', 'website', 'permalink', 'site_web'] },
      { key: 'credit', label: 'Credit', kind: 'text', hint: 'Author or provider, shown under the image.', aliases: ['credit', 'credits', 'attribution', 'author', 'photographer', 'copyright'] },
      { key: 'start', label: 'Start', kind: 'datetime', manual: true, hint: 'Makes the location appear in Globe only while the timeline is between Start and End. Unbound, or empty on a row: always shown.' },
      { key: 'end', label: 'End', kind: 'datetime', manual: true, duration: true, hint: 'A date, or a duration added to the start. Defaults to one hour after the start, or the end of the day for a date without a time.' },
    ],
  },
  detail: {
    id: 'detail', label: 'Details', pin: 'table', fields: [
      { key: 'image', label: 'Image', kind: 'image', hint: 'The address of a picture, or an image mode URL prefix or local folder and column.',
        aliases: ['image_url', 'photo', 'photo_url', 'picture', 'images_full', 'thumbnail', 'images_thumbnail', 'thumb', 'img'] },
      { key: 'title', label: 'Title', kind: 'text', aliases: ['title', 'name', 'headline'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['description', 'summary', 'extract', 'details'] },
      { key: 'url', label: 'Link', kind: 'text', hint: 'Page of the source, opened from the image.', aliases: ['url', 'link', 'images_link', 'website', 'permalink'] },
      { key: 'credit', label: 'Credit', kind: 'text', hint: 'Author of the image, shown under it.', aliases: ['credit', 'credits', 'photographer', 'images_photographer', 'author', 'attribution', 'copyright'] },
      { key: 'toLatitude', label: 'Destination latitude', kind: 'number', hint: 'Where the object is going: with the longitude, Globe draws the shortest way there, see-through.', aliases: ['destination_latitude', 'destination_lat', 'dest_lat', 'to_latitude'] },
      { key: 'toLongitude', label: 'Destination longitude', kind: 'number', aliases: ['destination_longitude', 'destination_lon', 'destination_lng', 'dest_lon', 'to_longitude'] },
    ],
  },
  orbit: {
    // Mean orbital elements as CelesTrak / Space-Track publish them (OMM, CSV or JSON), or the two lines of a TLE:
    // either is enough, the TLE fills the elements left unbound. The names of CelesTrak's columns bind automatically.
    id: 'orbit', label: 'Object in orbit', pin: 'orbits', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Identifies the object between runs. Defaults to the NORAD id.', aliases: ['norad_cat_id', 'norad_id', 'catnr', 'sat_id'] },
      { key: 'name', label: 'Name', kind: 'text', required: true, aliases: ['object_name', 'satname', 'satellite', 'nom'] },
      { key: 'noradId', label: 'NORAD id', kind: 'text', hint: 'Satellite catalog number.', aliases: ['norad_cat_id', 'norad_id', 'norad', 'catnr', 'sat_id'] },
      { key: 'cosparId', label: 'COSPAR id', kind: 'text', hint: 'International designator, e.g. 1998-067A.', aliases: ['object_id', 'cospar', 'cospar_id', 'intldes', 'international_designator'] },
      { key: 'epoch', label: 'Epoch', kind: 'datetime', hint: 'When the elements were measured. A time without an offset counts as UTC.', aliases: ['epoch'] },
      { key: 'meanMotion', label: 'Mean motion (rev/day)', kind: 'number', aliases: ['mean_motion'] },
      { key: 'eccentricity', label: 'Eccentricity', kind: 'number', aliases: ['eccentricity', 'ecc'] },
      { key: 'inclination', label: 'Inclination (°)', kind: 'number', aliases: ['inclination', 'incl'] },
      { key: 'raan', label: 'Right ascension of the ascending node (°)', kind: 'number', aliases: ['ra_of_asc_node', 'raan'] },
      { key: 'argOfPericenter', label: 'Argument of pericenter (°)', kind: 'number', aliases: ['arg_of_pericenter', 'arg_of_perigee', 'argp'] },
      { key: 'meanAnomaly', label: 'Mean anomaly (°)', kind: 'number', aliases: ['mean_anomaly'] },
      { key: 'bstar', label: 'B* drag term', kind: 'number', hint: 'Defaults to 0.', aliases: ['bstar', 'b_star'] },
      { key: 'meanMotionDot', label: 'Mean motion, 1st derivative', kind: 'number', aliases: ['mean_motion_dot', 'ndot'] },
      { key: 'meanMotionDdot', label: 'Mean motion, 2nd derivative', kind: 'number', aliases: ['mean_motion_ddot', 'nddot'] },
      { key: 'tleLine1', label: 'TLE line 1', kind: 'text', hint: 'With line 2, replaces the elements above (those bound keep their value).', aliases: ['tle_line1', 'tle_line_1', 'line1', 'tle1'] },
      { key: 'tleLine2', label: 'TLE line 2', kind: 'text', aliases: ['tle_line2', 'tle_line_2', 'line2', 'tle2'] },
      { key: 'category', label: 'Category', kind: 'text', aliases: ['object_type', 'type', 'group', 'category'] },
      { key: 'color', label: 'Color', kind: 'text', aliases: ['colour', 'couleur'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['details', 'notes', 'comment'] },
    ],
  },
  track: {
    // Something that moves, where it is now. ADS-B (readsb, tar1090) and AIS columns bind automatically.
    id: 'track', label: 'Moving object', pin: 'tracks', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', fallback: true, hint: 'Identifies the object from one refresh to the next: its trail follows it. Defaults to the label.', aliases: ['hex', 'icao24', 'mmsi', 'imo', 'id'] },
      { key: 'label', label: 'Label', kind: 'text', required: true, fallback: true, aliases: ['flight', 'callsign', 'shipname', 'vessel_name', 'name', 'r', 'registration', 'hex', 'icao24', 'mmsi'] },
      { key: 'latitude', label: 'Latitude', kind: 'number', required: true, hint: 'Objects without a position are listed, not drawn.', aliases: ['lat'] },
      { key: 'longitude', label: 'Longitude', kind: 'number', required: true, aliases: ['lon', 'lng', 'long'] },
      { key: 'altitude', label: 'Altitude', kind: 'number', fallback: true, hint: 'The text "ground" means on the ground.', aliases: ['alt_geom', 'alt_baro', 'geo_altitude', 'baro_altitude', 'alt'] },
      { key: 'heading', label: 'Heading', kind: 'number', fallback: true, hint: 'Direction of travel in degrees, clockwise from north.', aliases: ['track', 'cog', 'course', 'true_track', 'true_heading', 'mag_heading', 'bearing'] },
      { key: 'speed', label: 'Speed', kind: 'number', fallback: true, hint: 'With the heading, Globe moves the object between two refreshes.', aliases: ['gs', 'sog', 'ground_speed', 'velocity', 'tas'] },
      { key: 'verticalRate', label: 'Vertical rate', kind: 'number', fallback: true, aliases: ['geom_rate', 'baro_rate', 'vertical_rate'] },
      { key: 'time', label: 'Time', kind: 'datetime', hint: 'When the position was measured. Defaults to now.', aliases: ['fetched_at', 'time', 'timestamp', 'time_position', 'last_seen'] },
      { key: 'age', label: 'Age (seconds)', kind: 'number', fallback: true, hint: 'For feeds giving how old a position is: taken off the time.', aliases: ['seen_pos', 'seen'] },
      { key: 'reference', label: 'Reference', kind: 'text', fallback: true, hint: 'A registration, a flag, a fleet number…', aliases: ['r', 'registration', 'reg', 'imo'] },
      { key: 'category', label: 'Category', kind: 'text', hint: 'Globe filters by it.', aliases: ['t', 'aircraft_type', 'ship_type', 'shiptype', 'type'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['desc', 'details', 'destination'] },
      { key: 'status', label: 'Status', kind: 'text', hint: 'At anchor, moored, on a mission…', aliases: ['navstat', 'nav_status', 'navigational_status'] },
      { key: 'color', label: 'Color', kind: 'text', hint: 'A CSS color (#38bdf8). Unbound: by altitude, or by type of ship with AIS codes.', aliases: ['colour'] },
    ],
  },
  trajectory: {
    // A recorded movement, one row per position: a drone log, a GPS track. A bare `id` numbers the positions more often
    // than the flights: it never binds to the key by itself.
    id: 'trajectory', label: 'Trajectory', pin: 'trajectories', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Which flight or trip a position belongs to. Defaults to the label; without either, every row is one trajectory.', aliases: ['flight_id', 'trajectory_id', 'track_id', 'trip_id', 'mission_id', 'vehicle_id'] },
      { key: 'label', label: 'Label', kind: 'text', aliases: ['label', 'name', 'flight', 'callsign', 'vehicle', 'drone', 'nom'] },
      { key: 'time', label: 'Time', kind: 'datetime', required: true, hint: 'A date (UTC without an offset), a Unix time, or the seconds elapsed since the departure.', aliases: ['time', 'timestamp', 'datetime', 'date', 'time_(utc)', 'datetime(utc)', 'elapsed', 'seconds'] },
      { key: 'latitude', label: 'Latitude', kind: 'number', required: true, hint: 'Decimal degrees.', aliases: ['lat'] },
      { key: 'longitude', label: 'Longitude', kind: 'number', required: true, hint: 'Decimal degrees.', aliases: ['lon', 'lng', 'long'] },
      { key: 'altitude', label: 'Altitude', kind: 'number', hint: 'Above sea level. Unbound: on the ground.', aliases: ['altitude_m', 'alt', 'elevation', 'ele', 'height'] },
      { key: 'category', label: 'Category', kind: 'text', aliases: ['type', 'kind', 'model'] },
      { key: 'description', label: 'Description', kind: 'text', aliases: ['desc', 'details', 'notes'] },
      { key: 'color', label: 'Color', kind: 'text', hint: 'A CSS color for the path (#38bdf8). Unbound: orange.', aliases: ['colour'] },
    ],
  },
  layer: {
    // Values on a regular grid, over time: weather models, sea state, pollution…
    id: 'layer', label: 'Globe layer', pin: 'layers', fields: [
      { key: 'latitude', label: 'Latitude', kind: 'number', required: true, hint: 'Decimal degrees. The points must form a regular grid.', aliases: ['lat', 'latitude_(degrees_north)'] },
      { key: 'longitude', label: 'Longitude', kind: 'number', required: true, hint: 'Decimal degrees, from -180 to 180 or from 0 to 360.', aliases: ['lon', 'lng', 'long', 'longitude_(degrees_east)'] },
      { key: 'time', label: 'Time', kind: 'datetime', hint: 'When the value holds (UTC without an offset): Globe shows the layer at the time of its timeline. Unbound: always shown.', aliases: ['time', 'date', 'datetime', 'timestamp', 'valid_time', 'time_(utc)'] },
      { key: 'value', label: 'Value', kind: 'number', hint: 'What a heat map shows: rain, temperature…', aliases: ['value', 'precipitation', 'rain', 'temperature', 'intensity'] },
      { key: 'u', label: 'East component (u)', kind: 'number', hint: 'For arrows: the eastward part of the wind or current, with North.', aliases: ['u', 'u10', 'u_wind', 'ugrd10m', 'ugrd10m_(m_s_1)'] },
      { key: 'v', label: 'North component (v)', kind: 'number', aliases: ['v', 'v10', 'v_wind', 'vgrd10m', 'vgrd10m_(m_s_1)'] },
      { key: 'speed', label: 'Speed', kind: 'number', hint: 'For arrows, with Direction, when the source has no components.', aliases: ['speed', 'wind_speed', 'windspeed', 'wind_speed_10m'] },
      { key: 'direction', label: 'Direction (°)', kind: 'number', hint: 'Where it comes from, clockwise from north (weather convention).', aliases: ['direction', 'wind_direction', 'winddirection', 'wind_direction_10m'] },
    ],
  },
  order: {
    // Column names of PrestaShop (ps_orders), Shopify and WooCommerce orders bind automatically.
    id: 'order', label: 'Order', pin: 'orders', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Identifies the order between runs so a sync updates it instead of duplicating it. Defaults to the id column.', aliases: ['id', 'id_order', 'order_id', 'uuid'] },
      { key: 'reference', label: 'Reference', kind: 'text', hint: 'Shown as the order number. Defaults to the unique key.', aliases: ['reference', 'order_number', 'number', 'order_reference', 'ref', 'numero', 'numéro', 'name'] },
      { key: 'placedAt', label: 'Order date', kind: 'datetime', aliases: ['date_add', 'created_at', 'date_created', 'order_date', 'placed_at', 'date', 'processed_at'] },
      { key: 'status', label: 'Status', kind: 'text', hint: 'Free text from the shop ("Payment accepted", "Expédié", "completed"…), understood in French and English, or a default PrestaShop state id (1–13).', aliases: ['status', 'state', 'order_state', 'current_state_name', 'state_name', 'etat', 'état', 'statut', 'current_state'] },
      { key: 'paymentStatus', label: 'Payment status', kind: 'text', aliases: ['financial_status', 'payment_status', 'paid', 'is_paid'] },
      { key: 'fulfillmentStatus', label: 'Fulfillment status', kind: 'text', aliases: ['fulfillment_status', 'shipping_status', 'delivery_status'] },
      { key: 'channel', label: 'Channel', kind: 'text', hint: 'Shop or marketplace. Defaults to the Channel of the Orders output.', aliases: ['channel', 'source_name', 'shop', 'store', 'created_via'] },
      { key: 'currency', label: 'Currency', kind: 'text', hint: 'Three-letter code. Defaults to the currency of the Orders output.', aliases: ['currency', 'currency_code', 'iso_code', 'devise'] },
      { key: 'customerName', label: 'Customer name', kind: 'text', hint: 'Defaults to the name on the shipping address.', aliases: ['customer_name', 'client', 'client_name', 'full_name', 'billing_name'] },
      { key: 'customerEmail', label: 'Customer email', kind: 'text', aliases: ['email', 'customer_email', 'contact_email', 'billing_email', 'mail'] },
      { key: 'customerPhone', label: 'Customer phone', kind: 'text', aliases: ['phone', 'customer_phone', 'billing_phone', 'telephone', 'phone_mobile'] },
      { key: 'customerCompany', label: 'Company', kind: 'text', aliases: ['company', 'customer_company', 'societe', 'société'] },
      { key: 'customerSince', label: 'Customer since', kind: 'datetime', hint: 'When the customer signed up at the shop.', aliases: ['customer_created_at', 'customer_since', 'customer_date_add', 'registered_at', 'date_registered', 'signup_date', 'date_inscription'] },
      { key: 'shippingAddress', label: 'Shipping address', kind: 'json', hint: 'Text, or an address object (Shopify, WooCommerce).', aliases: ['shipping_address', 'shipping', 'delivery_address', 'address_delivery', 'adresse_livraison'] },
      { key: 'billingAddress', label: 'Billing address', kind: 'json', aliases: ['billing_address', 'billing', 'invoice_address', 'address_invoice', 'adresse_facturation'] },
      { key: 'subtotal', label: 'Subtotal', kind: 'number', hint: 'Defaults to the sum of the lines.', aliases: ['subtotal', 'subtotal_price', 'total_products_wt', 'total_products', 'sous_total'] },
      { key: 'shippingTotal', label: 'Shipping', kind: 'number', aliases: ['total_shipping_tax_incl', 'total_shipping', 'shipping_total', 'shipping_price', 'frais_de_port'] },
      { key: 'taxTotal', label: 'Tax', kind: 'number', aliases: ['total_tax', 'tax_total', 'tax', 'tva', 'vat'] },
      { key: 'discountTotal', label: 'Discount', kind: 'number', aliases: ['total_discounts_tax_incl', 'total_discounts', 'discount_total', 'discount', 'remise'] },
      { key: 'total', label: 'Total', kind: 'number', hint: 'Defaults to subtotal + shipping + tax − discount.', aliases: ['total_paid_tax_incl', 'total_paid', 'total_price', 'total', 'amount', 'grand_total', 'montant'] },
      { key: 'notes', label: 'Notes', kind: 'text', aliases: ['note', 'notes', 'customer_note', 'comment', 'message'] },
      { key: 'paymentMethod', label: 'Payment method', kind: 'text', hint: 'How the customer paid: "Credit card", "PayPal"…', aliases: ['payment_method', 'payment', 'payment_gateway', 'payment_gateway_names', 'gateway', 'payment_method_title', 'moyen_de_paiement', 'mode_de_paiement'] },
      { key: 'shippingMethod', label: 'Shipping method', kind: 'text', hint: 'Carrier or delivery option: "Colissimo", "Standard shipping"…', aliases: ['shipping_method', 'carrier', 'carrier_name', 'shipping_title', 'shipping_method_title', 'delivery_method', 'transporteur', 'mode_de_livraison'] },
      { key: 'lines', label: 'Lines (JSON)', kind: 'json', hint: 'An array of line items: name / title, sku, quantity, price, total, and when known image and cost (unit purchase price) (Shopify and WooCommerce line_items).', aliases: ['line_items', 'lines', 'items', 'products', 'order_lines', 'order_rows'] },
      { key: 'lineNames', label: 'Line names (list)', kind: 'text', list: true, hint: 'Or parallel lists, from a Join that gathers order_detail rows into lists.', aliases: ['product_name'] },
      { key: 'lineSkus', label: 'Line SKUs (list)', kind: 'text', list: true, aliases: ['product_reference', 'product_sku'] },
      { key: 'lineQuantities', label: 'Line quantities (list)', kind: 'text', list: true, aliases: ['product_quantity'] },
      { key: 'linePrices', label: 'Line unit prices (list)', kind: 'text', list: true, aliases: ['unit_price_tax_incl', 'product_price'] },
    ],
  },
  task: {
    // The columns of "Mail messages" and the usual names of ticket and to-do tables bind automatically.
    id: 'task', label: 'Task', pin: 'tasks', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Ties the row to its task from one sync to the next, so it is not added twice. Defaults to the id column, else the title.', aliases: ['key', 'id', 'uuid', 'task_id', 'ticket_id'] },
      { key: 'title', label: 'Title', kind: 'text', required: true, hint: 'A template can add words: Reply to {fromName}: {subject}', aliases: ['title', 'subject', 'name', 'task', 'summary', 'titre', 'sujet', 'objet'] },
      { key: 'notes', label: 'Notes', kind: 'text', aliases: ['notes', 'description', 'text', 'message', 'body', 'content', 'details', 'comment'] },
      { key: 'column', label: 'Column', kind: 'text', manual: true, hint: 'The name of a column of the board, for new tasks. Unbound: the column chosen above.' },
      { key: 'deadline', label: 'Deadline', kind: 'datetime', aliases: ['deadline', 'due', 'due_date', 'due_at', 'echeance', 'échéance'] },
      { key: 'priority', label: 'Priority (0-10)', kind: 'number', aliases: ['priority', 'priorite', 'priorité'] },
      { key: 'duration', label: 'Duration (minutes)', kind: 'number', hint: 'Needed for Planning to schedule the task.', aliases: ['duration', 'duration_minutes', 'estimate', 'minutes'] },
      { key: 'location', label: 'Location', kind: 'text', aliases: ['location', 'place', 'address', 'lieu'] },
      { key: 'labels', label: 'Labels', kind: 'text', list: true, hint: 'Names of labels of the board; others are ignored.', aliases: ['labels', 'tags'] },
      { key: 'members', label: 'Members', kind: 'text', list: true, hint: 'Usernames of members of this environment.', aliases: ['assignee', 'assignees', 'members', 'assigned_to'] },
      { key: 'requires', label: 'Requirements', kind: 'text', list: true, hint: 'Unique keys of the rows to finish first.', aliases: ['requires', 'depends_on', 'dependencies', 'blocked_by'] },
    ],
  },
  mail: {
    // Messages read by "Mail messages" bind automatically; any table (support requests, contact forms…) binds by hand
    // or by column names: email → From (and the reply address), message → Text, created_at → Date.
    id: 'mail', label: 'Mail message', pin: 'mails', fields: [
      { key: 'key', label: 'Unique key', kind: 'text', hint: 'Identifies the message between runs, so Mail remembers it as read, flagged or replied to. Defaults to the id column.', aliases: ['id', 'uuid', 'message_id', 'ticket_id', 'request_id'] },
      { key: 'from', label: 'From (address)', kind: 'text', required: true, hint: 'The sender\'s address.', aliases: ['from', 'email', 'sender', 'from_email', 'sender_email', 'author_email', 'customer_email', 'mail', 'email_address', 'courriel'] },
      { key: 'fromName', label: 'From (name)', kind: 'text', aliases: ['from_name', 'sender_name', 'name', 'full_name', 'author', 'customer_name', 'nom'] },
      { key: 'replyTo', label: 'Reply to', kind: 'text', hint: 'Where replies go. Defaults to the From address.', aliases: ['reply_to', 'replyto', 'reply_email', 'contact_email'] },
      { key: 'to', label: 'To', kind: 'text', list: true, aliases: ['to', 'recipient', 'recipients', 'to_email'] },
      { key: 'cc', label: 'Cc', kind: 'text', list: true, aliases: ['cc'] },
      { key: 'subject', label: 'Subject', kind: 'text', hint: 'Shown as "(no subject)" when empty.', aliases: ['subject', 'title', 'topic', 'sujet', 'objet', 'titre'] },
      { key: 'date', label: 'Date', kind: 'datetime', aliases: ['date', 'created_at', 'sent_at', 'received_at', 'submitted_at', 'timestamp', 'date_add'] },
      { key: 'text', label: 'Text', kind: 'text', aliases: ['text', 'message', 'body', 'content', 'description', 'contenu', 'texte'] },
      { key: 'html', label: 'HTML', kind: 'text', hint: 'Shown instead of the text when bound (scripts never run, remote images load on demand).', aliases: ['html', 'body_html', 'html_body', 'content_html'] },
      { key: 'read', label: 'Read', kind: 'boolean', hint: 'Starting state; reading the message in Mail marks it read.', aliases: ['read', 'is_read', 'seen', 'lu'] },
      { key: 'flagged', label: 'Flagged', kind: 'boolean', aliases: ['flagged', 'starred', 'important', 'is_flagged'] },
      { key: 'answered', label: 'Replied to', kind: 'boolean', aliases: ['answered', 'replied', 'is_replied', 'is_answered'] },
      { key: 'tags', label: 'Tags', kind: 'text', list: true, aliases: ['tags', 'labels', 'category', 'status', 'priority'] },
      { key: 'attachments', label: 'Attachment names', kind: 'text', list: true, aliases: ['attachments', 'files'] },
      { key: 'accountId', label: 'Mail account id', kind: 'text', hint: 'Set by Mail messages: Mail then opens the original message (attachments, flags on the server).', aliases: ['accountid', 'account_id'] },
      { key: 'folder', label: 'Folder', kind: 'text', aliases: ['folder', 'mailbox'] },
      { key: 'uid', label: 'Message UID', kind: 'number', aliases: ['uid'] },
      { key: 'messageId', label: 'Message-ID', kind: 'text', hint: 'Set by Mail messages: a reply then stays in the same conversation.', aliases: ['messageid'] },
    ],
  },
};

/** Reading options shared by the Shopify resource nodes. */
/**
 * Shop nodes give their rows (to filter, join, bind by hand) and the same records already bound: "Orders" plugs straight
 * into the Orders output, "Products" into its catalog input and "Contacts" into the Contacts output, whatever the shop (Shopify, PrestaShop…).
 */
const SHOP_ORDER_OUTPUTS: PinDefinition[] = [
  { id: 'orders', label: 'Order rows', type: 'table' }, { id: 'ready', label: 'Orders (ready)', type: 'orders' }, { id: 'lines', label: 'Line items', type: 'table' },
];
/** "Products (ready)": one row per product, its variants nested (a `variants` list), for the Orders output's catalog. */
const SHOP_PRODUCT_OUTPUTS: PinDefinition[] = [
  { id: 'products', label: 'Products', type: 'table' }, { id: 'ready', label: 'Products (ready)', type: 'products' }, { id: 'variants', label: 'Variants', type: 'table' },
];
const SHOP_CUSTOMER_OUTPUTS: PinDefinition[] = [{ id: 'customers', label: 'Customer rows', type: 'table' }, { id: 'contacts', label: 'Contacts (ready)', type: 'contacts' }];

/** Order of the records read from a store before "Keep at most": the rows kept are the first ones in it. */
export type ReadOrder = 'newest' | 'oldest' | 'updated' | 'id_desc' | 'id_asc';
export const READ_ORDERS: ReadOrder[] = ['newest', 'oldest', 'updated', 'id_desc', 'id_asc'];
export const readOrder = (value: unknown, fallback: ReadOrder = 'newest'): ReadOrder => READ_ORDERS.includes(value as ReadOrder) ? value as ReadOrder : fallback;
function orderField(fallback: ReadOrder = 'newest', help = 'Applied before "Keep at most": the rows kept are the first ones in this order.'): ConfigField {
  return {
    key: 'order', label: 'Order', type: 'select', default: fallback, help, options: [
      { value: 'newest', label: 'Newest first (creation date)' }, { value: 'oldest', label: 'Oldest first (creation date)' },
      { value: 'updated', label: 'Recently updated first' }, { value: 'id_desc', label: 'Highest id first' }, { value: 'id_asc', label: 'Lowest id first' },
    ],
  };
}

function prestashopReadFields(limit: number, dateLabel = 'Created in the last (days)', days = 0, order: ReadOrder = 'newest'): ConfigField[] {
  return [
    { key: 'search', label: 'Search', type: 'text', placeholder: 'Reference, email, name…', help: 'Contains this text. Empty: everything.' },
    { key: 'days', label: dateLabel, type: 'number', default: days, help: '0: no date limit.' },
    orderField(order),
    // Live reads: every run asks the shop (no copy, no cache). The row limit is optional.
    { key: 'limited', label: 'Limit the rows', type: 'boolean', default: true, legacyDefault: true },
    { key: 'limit', label: 'Keep at most', type: 'number', default: limit, showWhen: { key: 'limited', values: ['true'] },
      help: 'The first ones in the order above. Unticked: everything (up to 1,000,000 rows from the database, 100,000 through the Webservice).' },
  ];
}

function shopifyReadFields(limit: number, order: ReadOrder = 'newest'): ConfigField[] {
  return [
    orderField(order, 'Applied before "Keep at most": the rows kept are the first ones in this order. A bulk export is read whole, then sorted.'),
    { key: 'limit', label: 'Keep at most', type: 'number', default: limit, help: 'Up to 10,000 page by page, 1,000,000 with a bulk export.' },
    {
      key: 'mode', label: 'Read', type: 'select', default: 'paged',
      options: [{ value: 'paged', label: 'Page by page (fast for recent data)' }, { value: 'bulk', label: 'Bulk export (large stores, every line)' }],
      help: 'Bulk: Shopify prepares an export in the background (no cost limit, every line and variant); the run waits for it, up to 10 minutes.',
    },
    { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 300,
      help: 'How long Shopify\'s answer is reused by the next runs, so editing the graph does not query the store each time (0: always ask Shopify).' },
  ];
}

const rowsInput = (label = 'Rows'): PinDefinition => ({ id: 'rows', label, type: 'table' });
const bindings = (schema: SchemaId): ConfigField => ({ key: 'bindings', label: 'Bindings', type: 'bindings', schema, columnsFrom: 'rows' });

const TASKS_INPUT: PinDefinition[] = [{ id: 'rows', label: 'Tasks', type: 'tasks' }];
const TASKS_OUTPUT: PinDefinition[] = [{ id: 'rows', label: 'Tasks', type: 'tasks' }];
const TEMPLATE_HELP = '{title}, {list}, {previous_list}, {board}, {by}… take the value of the task.';
const ROW_HELP = '{column} takes the value of the row, {row} the whole row.';
/** Text filled for each row: the inspector offers the columns to insert. */
const template = (key: string, label: string, lines = 1, more: Partial<ConfigField> = {}): ConfigField => ({ key, label, type: 'template', lines, columnsFrom: 'rows', help: ROW_HELP, ...more });
const ACCOUNT: ConfigField = { key: 'accountId', label: 'Send from', type: 'mailAccount', required: true };
const DELIVERY: ConfigField = {
  key: 'delivery', label: 'Sending', type: 'select', default: 'review',
  options: [{ value: 'review', label: 'Ask for approval (Mail → To review)' }, { value: 'send', label: 'Send without asking' }],
  help: 'With approval, each message waits in Mail, where it can be changed, sent or discarded.',
};
const FILES_INPUT: PinDefinition[] = [{ id: 'rows', label: 'Files', type: 'files' }];
const FILES_OUTPUT: PinDefinition[] = [{ id: 'rows', label: 'Files', type: 'files' }];
const EVENTS_PINS: PinDefinition[] = [{ id: 'rows', label: 'Events', type: 'events' }];
/** Off by default: graphs save as they are edited, and a half-built one must not touch tasks. */
const ACTIVE: ConfigField = { key: 'active', label: 'Active', type: 'boolean', default: false };
const TRIGGER_BOARD: ConfigField = { key: 'boardId', label: 'Board', type: 'taskBoard', placeholder: 'Every board' };
const EXAMPLE: ConfigField = { key: 'example', label: 'Example', type: 'text', placeholder: 'Last updated task', help: 'The task (part of its title) this editor previews the next nodes with.' };

export const nodeDefinitions: NodeDefinition[] = [
  // ── Tasks ───────────────────────────────────────────────────────────────────
  {
    kind: 'tasks.on-create', label: 'When a task is created', category: 'trigger',
    description: 'Runs the nodes wired after it for each new task, by hand or by another automation.',
    inputs: [], outputs: TASKS_OUTPUT,
    fields: [ACTIVE, TRIGGER_BOARD, { key: 'listId', label: 'In column', type: 'taskList', boardFrom: 'boardId', placeholder: 'Any column' }, EXAMPLE],
  },
  {
    kind: 'tasks.on-move', label: 'When a task changes column', category: 'trigger',
    description: 'Runs when a task goes to another column, dragged or because its status changed. The row also has previous_list.',
    inputs: [], outputs: TASKS_OUTPUT,
    fields: [ACTIVE, TRIGGER_BOARD,
      { key: 'fromListId', label: 'From column', type: 'taskList', boardFrom: 'boardId', placeholder: 'Any column' },
      { key: 'toListId', label: 'To column', type: 'taskList', boardFrom: 'boardId', placeholder: 'Any column' }, EXAMPLE],
  },
  {
    kind: 'tasks.on-update', label: 'When a task is updated', category: 'trigger',
    description: 'Runs when a field of a task changes. The row also has changed, the names of the fields that did.',
    inputs: [], outputs: TASKS_OUTPUT,
    fields: [ACTIVE, TRIGGER_BOARD, { key: 'field', label: 'Field', type: 'select', default: 'any', options: [
      { value: 'any', label: 'Any field' }, { value: 'title', label: 'Title' }, { value: 'notes', label: 'Notes' }, { value: 'status', label: 'Status' },
      { value: 'priority', label: 'Priority' }, { value: 'deadline', label: 'Deadline' }, { value: 'labels', label: 'Labels' }, { value: 'members', label: 'Members' },
      { value: 'checklist', label: 'Checklists' }, { value: 'requirements', label: 'Requirements' }, { value: 'duration', label: 'Duration' },
    ] }, EXAMPLE],
  },
  {
    kind: 'tasks.on-ready', label: 'When requirements are met', category: 'trigger',
    description: 'Runs for a task to do once everything it waits for is over: its required tasks are done and its required events have started.',
    inputs: [], outputs: TASKS_OUTPUT, fields: [ACTIVE, TRIGGER_BOARD, EXAMPLE],
  },
  {
    kind: 'tasks.on-deadline', label: 'When a deadline comes', category: 'trigger',
    description: 'Runs once per open task when its deadline is close, whether it is a date or an event of Planning. Checked every minute.',
    inputs: [], outputs: TASKS_OUTPUT,
    fields: [ACTIVE, TRIGGER_BOARD, { key: 'before', label: 'How long before', type: 'duration', default: 86400, help: '0: at the deadline itself.' }, EXAMPLE],
  },
  {
    kind: 'tasks.list', label: 'Tasks', category: 'source',
    description: 'The tasks of a board, one row each.',
    inputs: [], outputs: TASKS_OUTPUT,
    fields: [{ key: 'boardId', label: 'Board', type: 'taskBoard', placeholder: 'Every board' }, { key: 'status', label: 'Show', type: 'select', default: 'open', options: [
      { value: 'open', label: 'To do and in progress' }, { value: 'todo', label: 'To do' }, { value: 'in_progress', label: 'In progress' },
      { value: 'done', label: 'Completed' }, { value: 'failed', label: 'Failed' }, { value: 'all', label: 'All' },
    ] }],
  },
  {
    kind: 'tasks.move', label: 'Change column', category: 'action',
    description: 'Puts the tasks in another column; their status follows it.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [{ key: 'listId', label: 'Column', type: 'taskList', required: true, placeholder: 'Choose a column' },
      { key: 'position', label: 'Place', type: 'select', default: 'bottom', options: [{ value: 'top', label: 'At the top' }, { value: 'bottom', label: 'At the bottom' }] }],
  },
  {
    kind: 'tasks.update', label: 'Update task', category: 'action',
    description: 'Changes the fields filled in below; the others stay as they are.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [
      template('title', 'Title', 1, { placeholder: '[{board}] {title}', help: TEMPLATE_HELP }),
      { key: 'priority', label: 'Priority (0-10)', type: 'number' },
      { key: 'duration', label: 'Duration (minutes)', type: 'number', help: '5 minutes at least.' },
      template('notes', 'Add to the notes', 4, { help: TEMPLATE_HELP }),
    ],
  },
  {
    kind: 'tasks.deadline', label: 'Set deadline', category: 'action',
    description: 'Gives the tasks a deadline counted from now, or removes it.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [{ key: 'mode', label: 'Deadline', type: 'select', default: 'in', options: [{ value: 'in', label: 'In…' }, { value: 'clear', label: 'None' }] },
      { key: 'delay', label: 'After', type: 'duration', default: 604800, showWhen: { key: 'mode', values: ['in'] } }],
  },
  {
    kind: 'tasks.label', label: 'Change labels', category: 'action',
    description: 'Adds a label of the board to the tasks, or takes it off.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [{ key: 'mode', label: 'Action', type: 'select', default: 'add', options: [{ value: 'add', label: 'Add' }, { value: 'remove', label: 'Remove' }] },
      { key: 'labelId', label: 'Label', type: 'taskLabel', required: true }],
  },
  {
    kind: 'tasks.assign', label: 'Change members', category: 'action',
    description: 'Assigns a member of the environment to the tasks, or unassigns them.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [{ key: 'mode', label: 'Action', type: 'select', default: 'add', options: [{ value: 'add', label: 'Add' }, { value: 'replace', label: 'Replace the others by' },
      { value: 'remove', label: 'Remove' }, { value: 'clear', label: 'Remove everyone' }] },
    { key: 'memberId', label: 'Member', type: 'taskMember', showWhen: { key: 'mode', values: ['add', 'replace', 'remove'] } }],
  },
  {
    kind: 'tasks.comment', label: 'Add comment', category: 'action',
    description: 'Writes a comment on the tasks.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT,
    fields: [template('text', 'Comment', 4, { required: true, placeholder: 'Moved from {previous_list} to {list}', help: TEMPLATE_HELP })],
  },
  {
    kind: 'tasks.create', label: 'Create task', category: 'action',
    description: 'Creates one task per row received: from a trigger, or any rows joined to it.',
    inputs: [rowsInput()], outputs: TASKS_OUTPUT,
    fields: [
      { key: 'listId', label: 'Column', type: 'taskList', required: true, placeholder: 'Choose a column' },
      template('title', 'Title', 1, { required: true, placeholder: 'Follow up: {title}' }),
      template('notes', 'Notes', 5),
      { key: 'duration', label: 'Duration (minutes)', type: 'number', help: 'Needed for Planning to schedule it.' },
      { key: 'link', label: 'Requirement', type: 'select', default: 'none', options: [
        { value: 'none', label: 'None' }, { value: 'after', label: 'The new task waits for the received one' }, { value: 'before', label: 'The received task waits for the new one' },
      ] },
    ],
  },
  {
    kind: 'tasks.archive', label: 'Archive task', category: 'action',
    description: 'Takes the tasks off the board. They can be restored from its settings.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT, fields: [],
  },
  {
    kind: 'tasks.delete', label: 'Delete task', category: 'action',
    description: 'Deletes the tasks for good, with their comments. "Archive task" can be undone.',
    inputs: TASKS_INPUT, outputs: TASKS_OUTPUT, fields: [],
  },
  // ── Flow ────────────────────────────────────────────────────────────────────
  {
    kind: 'flow.foreach', label: 'For each row', category: 'flow',
    description: 'Runs the nodes wired after it once per row, one row at a time: a row is finished before the next one starts. "Collect rows" closes the loop.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Current row', type: 'inherit' }],
    fields: [
      { key: 'limit', label: 'Rows per run', type: 'number', default: 100, help: 'At most 1,000. The rows left are handled by the next run.' },
      { key: 'once', label: 'Handle each row only once', type: 'boolean', default: true,
        help: 'Real runs remember the rows they finished and skip them next time. Off: every run starts again from the first row.' },
      { key: 'key', label: 'Recognize rows by', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: key, id, else the whole row', showWhen: { key: 'once', values: ['true'] } },
      { key: 'onError', label: 'When a row fails', type: 'select', default: 'continue', options: [{ value: 'continue', label: 'Go on with the next row' }, { value: 'stop', label: 'Stop the loop' }],
        help: 'The loop always stops after 5 failures in a row.' },
      { key: 'active', label: 'Run by itself', type: 'boolean', default: false, help: 'For real, with the saved graph, even when nobody has it open.' },
      { key: 'every', label: 'Every', type: 'duration', default: 900, showWhen: { key: 'active', values: ['true'] }, help: 'One minute at least.' },
    ],
  },
  {
    kind: 'flow.collect', label: 'Collect rows', category: 'flow',
    description: 'Closes a loop: gathers what every row gave into one list. The nodes after it run once, on all the rows.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'All rows', type: 'inherit' }], fields: [],
  },
  // ── Agent ───────────────────────────────────────────────────────────────────
  {
    kind: 'agent.prompt', label: 'Ask an agent', category: 'action',
    description: 'Sends a prompt to an agent of Copilot for each row, and adds its answer to the row. The agent only answers: what is done with it is up to the nodes after this one.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows + answer', type: 'inherit' }],
    fields: [
      { key: 'agentId', label: 'Agent', type: 'agent', required: true },
      { key: 'model', label: 'Model', type: 'agentModel', agentFrom: 'agentId' },
      template('prompt', 'Prompt', 9, { required: true, placeholder: 'Write a ticket for this bug: what happens, how to reproduce it, what is expected.\n\n{row}' }),
      { key: 'format', label: 'Answer', type: 'select', default: 'text', options: [{ value: 'text', label: 'One text' }, { value: 'fields', label: 'Several fields' }] },
      { key: 'fields', label: 'Fields', type: 'text', placeholder: 'title, notes', showWhen: { key: 'format', values: ['fields'] },
        help: 'Names separated by commas. Each one becomes a column: {answer_title}, {answer_notes}…' },
      { key: 'column', label: 'Answer column', type: 'text', default: 'answer', help: 'The next nodes insert it with {answer}.' },
    ],
  },
  // ── Planning, Files, Contacts, Notes ────────────────────────────────────────
  {
    kind: 'calendar.events', label: 'Events', category: 'source',
    description: 'The events of Planning around today, one row each.',
    inputs: [], outputs: EVENTS_PINS,
    fields: [
      { key: 'calendarId', label: 'Calendar', type: 'calendar', help: 'Empty: every calendar.' },
      { key: 'before', label: 'Days before today', type: 'number', default: 0 },
      { key: 'after', label: 'Days after today', type: 'number', default: 30 },
    ],
  },
  {
    kind: 'calendar.create', label: 'Create event', category: 'action',
    description: 'Creates one event of Planning per row.',
    inputs: [rowsInput()], outputs: EVENTS_PINS,
    fields: [
      { key: 'calendarId', label: 'Calendar', type: 'calendar', required: true },
      template('title', 'Title', 1, { required: true, placeholder: '{title}' }),
      template('start', 'Start', 1, { required: true, placeholder: '{start}', help: 'A date, with or without a time.' }),
      template('end', 'End', 1, { placeholder: '{end}', help: 'Empty: the start plus the duration below.' }),
      { key: 'duration', label: 'Duration', type: 'duration', default: 3600 },
      { key: 'allDay', label: 'All day', type: 'boolean', default: false },
      template('location', 'Location'), template('description', 'Description', 4),
    ],
  },
  {
    kind: 'calendar.update', label: 'Update event', category: 'action',
    description: 'Changes the fields filled in below on events read by "Events" or made by "Create event"; the others stay as they are.',
    inputs: EVENTS_PINS, outputs: EVENTS_PINS,
    fields: [
      template('title', 'Title', 1, { placeholder: '{title}' }),
      template('start', 'Start', 1, { help: 'Without an end, the event keeps its length.' }), template('end', 'End'),
      template('location', 'Location'), template('description', 'Description', 4),
    ],
  },
  {
    kind: 'calendar.delete', label: 'Delete event', category: 'action',
    description: 'Deletes events read by "Events" or made by "Create event".',
    inputs: EVENTS_PINS, outputs: EVENTS_PINS, fields: [],
  },
  {
    kind: 'files.write', label: 'Write file', category: 'action',
    description: 'Writes one text file per row: a report, an answer, a page.',
    inputs: [rowsInput()], outputs: FILES_OUTPUT,
    fields: [
      { key: 'folder', label: 'Folder', type: 'path', required: true, placeholder: 'reports', help: 'In Assets; created if needed.' },
      template('name', 'File name', 1, { required: true, placeholder: '{id}.md' }),
      template('content', 'Content', 8, { required: true, placeholder: '{answer}' }),
      { key: 'exists', label: 'If the file exists', type: 'select', default: 'rename', options: [
        { value: 'rename', label: 'Write another one ("-2")' }, { value: 'append', label: 'Add at the end' }, { value: 'replace', label: 'Replace it' },
      ] },
    ],
  },
  {
    kind: 'files.move', label: 'Move file', category: 'action',
    description: 'Moves the original files to a folder. A name already taken gets "-2".',
    inputs: FILES_INPUT, outputs: FILES_OUTPUT,
    fields: [{ key: 'folder', label: 'Destination folder', type: 'path', required: true, placeholder: 'archives', help: 'In Assets; created if needed.' },
      { key: 'groupBy', label: 'Group into subfolders by', type: 'column', columnsFrom: 'rows', placeholder: 'No grouping' }],
  },
  {
    kind: 'files.copy', label: 'Copy file', category: 'action',
    description: 'Copies the files to a folder. A name already taken gets "-2".',
    inputs: FILES_INPUT, outputs: FILES_OUTPUT,
    fields: [{ key: 'folder', label: 'Destination folder', type: 'path', required: true, placeholder: 'backups', help: 'In Assets; created if needed.' },
      { key: 'groupBy', label: 'Group into subfolders by', type: 'column', columnsFrom: 'rows', placeholder: 'No grouping' }],
  },
  {
    kind: 'files.delete', label: 'Delete file', category: 'action',
    description: 'Deletes the original files for good. Folders are never deleted.',
    inputs: FILES_INPUT, outputs: FILES_OUTPUT, fields: [],
  },
  {
    kind: 'contacts.create', label: 'Create contact', category: 'action',
    description: 'Creates one contact per row. To keep a book up to date from a source, use the Contacts output.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'bookId', label: 'Address book', type: 'contactBook' },
      template('name', 'Name', 1, { required: true, placeholder: '{name}' }),
      template('email', 'Email', 1, { placeholder: '{email}' }), template('phone', 'Phone', 1, { placeholder: '{phone}' }),
      template('company', 'Company'), template('notes', 'Notes', 4),
    ],
  },
  {
    kind: 'notes.create', label: 'Create note', category: 'action',
    description: 'Writes one note per row, among those of whoever runs the graph (its author when it runs by itself).',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [template('body', 'Text', 8, { required: true, placeholder: '{title}\n\n{answer}' })],
  },
  // ── Mail ────────────────────────────────────────────────────────────────────
  {
    kind: 'mail.reply', label: 'Reply to mail', category: 'action',
    description: 'Answers each message received, in the same conversation. By default the answers wait for approval in Mail.',
    inputs: [{ id: 'rows', label: 'Messages', type: 'mails' }], outputs: [{ id: 'rows', label: 'Messages', type: 'mails' }],
    fields: [
      DELIVERY,
      template('text', 'Answer', 8, { required: true, placeholder: '{answer}' }),
      { key: 'accountId', label: 'Send from', type: 'mailAccount', help: 'Empty: the account that received the message.' },
      { key: 'quote', label: 'Quote the message below', type: 'boolean', default: true },
      { key: 'skipAnswered', label: 'Skip messages already answered', type: 'boolean', default: true },
    ],
  },
  {
    kind: 'mail.send', label: 'Send mail', category: 'action',
    description: 'Writes one new message per row. By default they wait for approval in Mail.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      DELIVERY, ACCOUNT,
      template('to', 'To', 1, { required: true, placeholder: '{email}', help: 'Several addresses are separated by commas.' }),
      template('cc', 'Cc'),
      template('subject', 'Subject', 1, { required: true }),
      template('text', 'Text', 8, { required: true, placeholder: '{answer}' }),
    ],
  },
  {
    kind: 'mail.mark', label: 'Mark mail', category: 'action',
    description: 'Marks messages of a mail account as read, unread or flagged.',
    inputs: [{ id: 'rows', label: 'Messages', type: 'mails' }], outputs: [{ id: 'rows', label: 'Messages', type: 'mails' }],
    fields: [{ key: 'as', label: 'Mark as', type: 'select', default: 'read', options: [
      { value: 'read', label: 'Read' }, { value: 'unread', label: 'Unread' }, { value: 'flagged', label: 'Flagged' }, { value: 'unflagged', label: 'Not flagged' },
    ] }],
  },
  // ── App inputs ─────────────────────────────────────────────────────────────
  {
    kind: 'input.search', label: 'Searchable locations', category: 'input',
    description: 'What is typed in Globe\'s search bar while this graph is open there: the graph runs again with it, and its Moving objects or Locations output shows the results.',
    inputs: [], outputs: [{ id: 'rows', label: 'Search', type: 'table' }],
    fields: [
      { key: 'placeholder', label: 'Search bar hint', type: 'text', placeholder: 'Callsign, registration…', help: 'Shown in Globe\'s search bar.' },
      { key: 'default', label: 'Default search', type: 'text', placeholder: 'Empty', help: 'Runs while nothing is typed, and in this editor: type an example here to preview the graph.' },
      { key: 'rules', label: 'Kinds of search', type: 'textarea', placeholder: 'reg: ^[a-z]-[a-z]{4}$\ncallsign: ^[a-z0-9]{2,8}$',
        help: 'One “name: regular expression” per line. The search gives one row (query, kind) per pattern it matches, in this order. Empty: always one row.' },
      { key: 'letters', label: 'Letters', type: 'select', default: 'keep', options: [
        { value: 'keep', label: 'As typed' }, { value: 'upper', label: 'Upper case' }, { value: 'lower', label: 'Lower case' },
      ] },
    ],
  },
  {
    kind: 'input.details', label: 'On details', category: 'input',
    description: 'Lets through only the object whose details are opened in Globe, at that moment. What follows (an API, a query…) then runs for that object, never for all of them. End it with a Details output.',
    inputs: [{ id: 'rows', label: 'Objects', type: 'table' }], outputs: [{ id: 'object', label: 'Opened object', type: 'table' }],
    fields: [
      { key: 'example', label: 'Example', type: 'text', placeholder: 'First object', help: 'The object (name, key or reference) this editor runs the next nodes with. Empty: the first one.' },
    ],
  },
  // ── Sources ────────────────────────────────────────────────────────────────
  {
    kind: 'source.database', label: 'Database', category: 'source',
    description: 'A PostgreSQL or MySQL connection saved in Sources.',
    inputs: [], outputs: [{ id: 'db', label: 'Connection', type: 'database' }],
    fields: [
      { key: 'connectionId', label: 'Connection', type: 'connection', required: true },
      { key: 'database', label: 'Database', type: 'text', placeholder: 'Default database of the connection' },
    ],
  },
  {
    kind: 'source.folder', label: 'Local folder', category: 'source',
    description: 'A local folder registered in Sources, or a folder of Assets.',
    inputs: [], outputs: [{ id: 'folder', label: 'Folder', type: 'folder' }],
    fields: [
      { key: 'folderId', label: 'Saved folder', type: 'localFolder', help: 'A Local folder source; or leave empty and give a path.' },
      { key: 'path', label: 'Path', type: 'path', placeholder: '/srv/images' },
    ],
  },
  {
    kind: 'source.csv', label: 'Table file', category: 'source',
    description: 'A CSV file uploaded in Sources.',
    inputs: [], outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'fileId', label: 'CSV file', type: 'csvFile', required: true },
      { key: 'allowMore', label: 'Allow more than 10,000 rows', type: 'boolean', default: false,
        help: 'Raises the maximum to 1,000,000 rows. Every row is held in memory by the graph: large files make runs slower.' },
    ],
  },
  {
    kind: 'source.api', label: 'REST API', category: 'source',
    description: 'An API saved in Sources, with its address, key and rate limit. Follow it with API request nodes.',
    inputs: [], outputs: [{ id: 'api', label: 'API', type: 'api' }],
    fields: [{ key: 'connectionId', label: 'API', type: 'apiConnection', required: true }],
  },
  {
    kind: 'source.http', label: 'HTTP request', category: 'source',
    description: 'Downloads a public HTTP response and exposes status, headers and body as a row.',
    inputs: [], outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'url', label: 'URL', type: 'text', required: true, placeholder: 'https://example.com/api/items',
        help: 'Public HTTP(S) URL. Credentials embedded in the URL are not accepted.' },
      { key: 'method', label: 'Method', type: 'select', default: 'GET', options: [
        { value: 'GET', label: 'GET' }, { value: 'POST', label: 'POST' },
      ] },
      { key: 'headers', label: 'Headers (JSON)', type: 'textarea', placeholder: '{"Accept":"application/json"}',
        help: 'Optional JSON object of request headers.' },
      { key: 'body', label: 'Request body', type: 'textarea', placeholder: '{"name":"value"}',
        showWhen: { key: 'method', values: ['POST'] } },
      { key: 'timeout', label: 'Timeout (milliseconds)', type: 'number', default: 12000 },
      { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 300,
        help: 'How long a download is reused before the next run downloads again. The cache is a file on disk shared by every graph making the same request (URL, method, headers, body).' },
      { key: 'expectStatus', label: 'Expected status', type: 'text', default: '2xx', placeholder: '200 or 2xx or 200-299',
        help: 'Any other status is a failed refresh: the cached data is kept and reported as stale.' },
      { key: 'expectFormat', label: 'Expected format', type: 'select', default: 'any', options: [
        { value: 'any', label: 'Any' }, { value: 'csv', label: 'CSV table' }, { value: 'json', label: 'JSON' }, { value: 'xml', label: 'XML' },
      ], help: 'A response in another format (an error page, a throttling message) never replaces the cached data.' },
      { key: 'expectColumns', label: 'Required columns', type: 'text', placeholder: 'OBJECT_NAME, NORAD_CAT_ID',
        showWhen: { key: 'expectFormat', values: ['csv', 'json'] },
        help: 'Optional, comma-separated: columns the CSV header (or the first JSON object) must have.' },
      { key: 'lazy', label: 'Lazy access', type: 'boolean', default: true,
        help: 'Downloads only when reached by a graph run or live output. The refresh interval still controls reuse.' },
    ],
  },
  {
    kind: 'source.remote-file', label: 'Remote file', category: 'source',
    description: 'Downloads a public file, caches it, and returns it as a file list.',
    inputs: [], outputs: [{ id: 'files', label: 'Files', type: 'files' }],
    fields: [
      { key: 'url', label: 'URL', type: 'text', required: true, placeholder: 'https://example.com/data.csv',
        help: 'Public HTTP(S) URL. Credentials embedded in the URL are not accepted.' },
      { key: 'fileName', label: 'Cached file name', type: 'text', placeholder: 'data.csv',
        help: 'Optional override. The URL file name is used by default.' },
      { key: 'timeout', label: 'Timeout (milliseconds)', type: 'number', default: 12000 },
      { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 3600,
        help: 'How long the file is reused before the next run downloads it again. A failed download keeps the cached file. Shared by every graph using the same URL.' },
      { key: 'lazy', label: 'Lazy access', type: 'boolean', default: true },
    ],
  },
  {
    kind: 'source.shopify', label: 'Shopify store', category: 'source',
    description: 'A Shopify store connected in Sources (access token, client credentials or OAuth).',
    inputs: [], outputs: [{ id: 'shop', label: 'Store', type: 'shopify' }],
    fields: [{ key: 'connectionId', label: 'Store', type: 'shopifyConnection', required: true }],
  },
  {
    kind: 'source.prestashop', label: 'PrestaShop store', category: 'source',
    description: 'A PrestaShop store connected in Sources, read through its Webservice or straight from its database.',
    inputs: [], outputs: [{ id: 'shop', label: 'Store', type: 'prestashop' }],
    fields: [{ key: 'connectionId', label: 'Store', type: 'prestashopConnection', required: true }],
  },
  {
    kind: 'source.mail', label: 'Mail account', category: 'source',
    description: 'An IMAP / SMTP mail account connected in Sources.',
    inputs: [], outputs: [{ id: 'account', label: 'Account', type: 'mailaccount' }],
    fields: [{ key: 'accountId', label: 'Account', type: 'mailAccount', required: true }],
  },
  // ── Queries ────────────────────────────────────────────────────────────────
  {
    kind: 'mail.messages', label: 'Mail messages', category: 'query',
    description: 'Messages of a folder, newest first: all, unread, read or flagged, searched and limited in time. "Messages" plugs straight into the Mail output.',
    inputs: [{ id: 'account', label: 'Account', type: 'mailaccount' }],
    outputs: [{ id: 'rows', label: 'Message rows', type: 'table' }, { id: 'ready', label: 'Messages (ready)', type: 'mails' }],
    fields: [
      { key: 'folder', label: 'Folder', type: 'text', default: 'INBOX', placeholder: 'INBOX', help: 'The folder path on the server (INBOX, Sent, Archive, Support…).' },
      { key: 'filter', label: 'Show', type: 'select', default: 'all', options: [
        { value: 'all', label: 'All messages' }, { value: 'unread', label: 'Unread only' }, { value: 'read', label: 'Read only' }, { value: 'flagged', label: 'Flagged only' },
      ] },
      { key: 'search', label: 'Search', type: 'text', placeholder: 'Sender, subject or text', help: 'Searched by the mail server. Empty: everything.' },
      { key: 'days', label: 'Received in the last (days)', type: 'number', default: 30, help: '0: no date limit.' },
      { key: 'order', label: 'Order', type: 'select', default: 'newest', options: [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }],
        help: 'By arrival in the folder, before "Keep at most": the messages kept are the first ones in this order.' },
      { key: 'limit', label: 'Keep at most', type: 'number', default: 100, help: 'Up to 2,000.' },
      { key: 'bodies', label: 'Read whole messages', type: 'boolean', default: true,
        help: 'Text, HTML, reply address and attachment names of each message (slower). Off: a short preview of the text only.' },
      { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 120,
        help: 'How long the server\'s answer is reused by the next runs, so editing the graph does not read the mailbox each time (0: always ask).' },
    ],
  },
  {
    kind: 'prestashop.orders', label: 'PrestaShop orders', category: 'query',
    description: 'Orders of the store with state, customer, addresses, amounts and lines; "Orders" plugs straight into the Orders output.',
    inputs: [{ id: 'shop', label: 'Store', type: 'prestashop' }],
    outputs: SHOP_ORDER_OUTPUTS,
    fields: prestashopReadFields(1000, 'Placed in the last (days)', 90),
  },
  {
    kind: 'prestashop.customers', label: 'PrestaShop customers', category: 'query',
    description: 'Customers with their latest address, order count and amount spent; "Contacts" plugs straight into the Contacts output.',
    inputs: [{ id: 'shop', label: 'Store', type: 'prestashop' }],
    outputs: SHOP_CUSTOMER_OUTPUTS,
    fields: prestashopReadFields(2500),
  },
  {
    kind: 'prestashop.products', label: 'PrestaShop products', category: 'query',
    description: 'Products (name, brand, category, price excluding tax, stock, image) and their combinations as variants, to join with order lines (variant_id). "Products (ready)" plugs into the Orders output as its catalog.',
    inputs: [{ id: 'shop', label: 'Store', type: 'prestashop' }],
    outputs: SHOP_PRODUCT_OUTPUTS,
    fields: prestashopReadFields(1000, 'Updated in the last (days)', 0, 'updated'),
  },
  {
    kind: 'shopify.orders', label: 'Shopify orders', category: 'query',
    description: 'Orders of the store with customer, addresses, amounts and statuses, plus one row per line item. Bind → Order needs no manual binding.',
    inputs: [{ id: 'shop', label: 'Store', type: 'shopify' }],
    outputs: SHOP_ORDER_OUTPUTS,
    fields: [
      { key: 'search', label: 'Search', type: 'text', placeholder: 'financial_status:paid fulfillment_status:unfulfilled',
        help: 'Shopify search syntax: status:open, financial_status:paid, tag:VIP, email:ann@example.com… Empty: every order.' },
      { key: 'days', label: 'Created in the last (days)', type: 'number', default: 90,
        help: '0: no date limit. Without the read_all_orders scope Shopify only returns the last 60 days.' },
      ...shopifyReadFields(1000),
    ],
  },
  {
    kind: 'shopify.customers', label: 'Shopify customers', category: 'query',
    description: 'Customers of the store with email, phone, default address, order count and amount spent. Bind → Contact needs no manual binding.',
    inputs: [{ id: 'shop', label: 'Store', type: 'shopify' }],
    outputs: SHOP_CUSTOMER_OUTPUTS,
    fields: [
      { key: 'search', label: 'Search', type: 'text', placeholder: 'orders_count:>2 tag:VIP',
        help: 'Shopify search syntax: country:France, email_marketing_state:SUBSCRIBED, tag:VIP… Empty: every customer.' },
      { key: 'days', label: 'Created in the last (days)', type: 'number', default: 0, help: '0: no date limit.' },
      ...shopifyReadFields(2500),
    ],
  },
  {
    kind: 'shopify.products', label: 'Shopify products', category: 'query',
    description: 'Products of the store, and their variants (SKU, barcode, price, stock) to join with line items or Inventary. "Products (ready)" plugs into the Orders output as its catalog.',
    inputs: [{ id: 'shop', label: 'Store', type: 'shopify' }],
    outputs: SHOP_PRODUCT_OUTPUTS,
    fields: [
      { key: 'search', label: 'Search', type: 'text', placeholder: 'status:active vendor:Acme',
        help: 'Shopify search syntax: status:active, product_type:Shirts, inventory_total:<5, tag:new… Empty: every product.' },
      ...shopifyReadFields(1000, 'updated'),
    ],
  },
  {
    kind: 'shopify.graphql', label: 'Shopify GraphQL', category: 'query',
    description: 'Any read-only query of the Shopify Admin GraphQL API (inventory levels, locations, collections, discounts…), turned into rows.',
    inputs: [{ id: 'shop', label: 'Store', type: 'shopify' }],
    outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'query', label: 'Query', type: 'graphql', required: true,
        default: 'query ($cursor: String) {\n  locations(first: 50, after: $cursor) {\n    pageInfo { hasNextPage endCursor }\n    nodes { id name isActive address { city country } }\n  }\n}',
        help: 'Read-only: mutations are refused. Declare $cursor and select pageInfo { hasNextPage endCursor } to read every page.' },
      { key: 'variables', label: 'Variables (JSON)', type: 'textarea', placeholder: '{"query": "status:active"}' },
      { key: 'path', label: 'Rows path', type: 'text', placeholder: 'locations', default: '',
        help: 'Dot path to the list in the response (a connection gives its nodes). Empty: the whole response as one row.' },
      { key: 'paginate', label: 'Follow pages ($cursor)', type: 'boolean', default: true },
      { key: 'maxPages', label: 'Maximum pages', type: 'number', default: 10, showWhen: { key: 'paginate', values: ['true'] } },
      { key: 'flatten', label: 'Nested objects as columns (address.city)', type: 'boolean', default: true },
      { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 60, help: 'How long a result is reused by the next runs (0: always ask Shopify).' },
    ],
  },
  {
    kind: 'api.request', label: 'API request', category: 'query',
    description: 'Reads rows from a REST API (GET, JSON). Plugged into rows, it sends one request per row, with their columns in the path and the parameters.',
    inputs: [{ id: 'api', label: 'API', type: 'api' }, { id: 'rows', label: 'Values', type: 'table', optional: true }],
    outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'path', label: 'Path', type: 'text', placeholder: '/v2/{kind}/{query}', help: 'Added to the API\'s address. A {column} takes the value of the row; when it is empty, its part of the path is left out.' },
      { key: 'parameters', label: 'Parameters', type: 'textarea', placeholder: 'q={query}\nlimit=100', help: 'One name=value per line. A parameter whose {column} is empty is left out.' },
      { key: 'root', label: 'Rows at', type: 'text', placeholder: 'data.items', help: 'Where the list is in the JSON answer. Empty: the answer itself.' },
      { key: 'mode', label: 'With several rows', type: 'select', default: 'all', options: [
        { value: 'all', label: 'Send every request' }, { value: 'first', label: 'Stop at the first that finds something' },
      ] },
      { key: 'names', label: 'Columns of unnamed values', type: 'text', placeholder: 'time, latitude, longitude', help: 'For answers whose rows are plain lists ([12, 48.8, 2.3]): the names of their values, in order.' },
      { key: 'flatten', label: 'Nested objects as columns (address.city)', type: 'boolean', default: true, legacyDefault: false, help: 'A GeoJSON point also gets latitude and longitude columns.' },
      { key: 'emptyStatus', label: 'Statuses meaning "nothing found"', type: 'text', default: '404', placeholder: '404 or 400, 404' },
      { key: 'cacheTtl', label: 'Refresh interval', type: 'duration', default: 15,
        help: 'How long an answer is reused, by every graph asking the same thing. If the API then fails, its last answer (up to an hour old) is kept.' },
    ],
  },
  {
    kind: 'query.sql', label: 'SQL query', category: 'query',
    description: 'Runs a read-only SQL query (SELECT, WITH, SHOW…) on a database.',
    inputs: [{ id: 'db', label: 'Connection', type: 'database' }],
    outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'sql', label: 'Query', type: 'sql', required: true, placeholder: 'SELECT * FROM contacts' },
      { key: 'allowMore', label: 'Allow more than 10,000 rows', type: 'boolean', default: false,
        help: 'Raises the maximum to 1,000,000 rows. Every row is held in memory by the graph: large results make runs slower.' },
    ],
  },
  {
    kind: 'query.table', label: 'Table', category: 'query',
    description: 'Reads the rows of a table or view, without writing SQL.',
    inputs: [{ id: 'db', label: 'Connection', type: 'database' }],
    outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'table', label: 'Table', type: 'table', databaseFrom: 'db', required: true, placeholder: 'contacts or schema.contacts' },
      { key: 'columns', label: 'Columns', type: 'tableColumns', databaseFrom: 'db', tableFrom: 'table', placeholder: 'All columns', help: 'Every column by default; uncheck the ones you do not need.' },
      { key: 'orderBy', label: 'Sort by', type: 'tableColumn', databaseFrom: 'db', tableFrom: 'table', placeholder: 'Automatic: newest first (a date column, else id)',
        help: 'Sorted by the database, before "Keep at most": the first rows kept are the first in this order. Empty: a date column (created_at, date…) or else the id, descending.' },
      { key: 'direction', label: 'Order', type: 'select', default: 'desc', legacyDefault: 'asc', showWhen: { key: 'orderBy', notEmpty: true }, options: [
        { value: 'asc', label: 'Ascending (A → Z, 0 → 9, oldest first)' },
        { value: 'desc', label: 'Descending (Z → A, 9 → 0, newest first)' },
      ] },
      { key: 'limit', label: 'Keep at most', type: 'number', placeholder: 'All rows, up to the maximum below' },
      { key: 'allowMore', label: 'Allow more than 10,000 rows', type: 'boolean', default: false,
        help: 'Raises the maximum to 1,000,000 rows. Every row is held in memory by the graph: large tables make runs slower.' },
    ],
  },
  {
    kind: 'files.list', label: 'List files', category: 'query',
    description: 'Lists the files of a folder.',
    inputs: [{ id: 'folder', label: 'Folder', type: 'folder' }],
    outputs: [{ id: 'files', label: 'Files', type: 'files' }],
    fields: [
      { key: 'recursive', label: 'Include subfolders', type: 'boolean', default: false },
      { key: 'extensions', label: 'Extensions', type: 'text', placeholder: 'jpg, png, webp', help: 'Comma-separated; empty keeps every file.' },
      { key: 'hidden', label: 'Include hidden files', type: 'boolean', default: false },
      { key: 'allowMore', label: 'Allow more than 5,000 files', type: 'boolean', default: false,
        help: 'Raises the maximum to 1,000,000 files. Every file is held in memory by the graph: large folders make runs slower.' },
    ],
  },
  {
    kind: 'files.match', label: 'Find files', category: 'query',
    description: 'Finds, for each row, the file named in a column (e.g. an avatar column) inside a folder.',
    inputs: [rowsInput(), { id: 'folder', label: 'Folder', type: 'folder' }],
    outputs: [{ id: 'files', label: 'Files', type: 'files' }],
    fields: [
      { key: 'column', label: 'File column', type: 'column', columnsFrom: 'rows', required: true },
      { key: 'match', label: 'Match by', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'Path, then file name, then name without extension' },
        { value: 'path', label: 'Path relative to the folder' },
        { value: 'name', label: 'File name' },
        { value: 'stem', label: 'File name without extension' },
      ] },
      { key: 'allowMore', label: 'Allow more than 20,000 files', type: 'boolean', default: false,
        help: 'Searches folders of up to 1,000,000 files and returns up to 1,000,000 matches (5,000 otherwise). Large folders make runs slower.' },
    ],
  },
  {
    kind: 'files.photo', label: 'Photo metadata', category: 'transform',
    description: 'Reads where and when each photo was taken (EXIF), and gives a link to show it. Bind → Location recognises the position and the image by themselves.',
    inputs: [{ id: 'files', label: 'Files', type: 'files' }],
    outputs: [{ id: 'files', label: 'Photos', type: 'files' }],
    fields: [
      { key: 'located', label: 'Only photos with a GPS position', type: 'boolean', default: true,
        help: 'Adds latitude, longitude, altitude, takenAt, camera and image. Bind takenAt to Start to make photos follow the timeline of Globe.' },
    ],
  },
  // ── Transforms ─────────────────────────────────────────────────────────────
  {
    kind: 'transform.filter', label: 'Filter', category: 'transform',
    description: 'Keeps the rows whose column matches a condition.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'column', label: 'Column', type: 'column', columnsFrom: 'rows', required: true },
      { key: 'operator', label: 'Condition', type: 'select', default: 'equals', options: [
        { value: 'equals', label: 'equals' }, { value: 'not_equals', label: 'does not equal' },
        { value: 'contains', label: 'contains' }, { value: 'not_contains', label: 'does not contain' },
        { value: 'starts_with', label: 'starts with' }, { value: 'ends_with', label: 'ends with' },
        { value: 'gt', label: 'is greater than' }, { value: 'lt', label: 'is less than' },
        { value: 'empty', label: 'is empty' }, { value: 'not_empty', label: 'is not empty' },
        { value: 'regex', label: 'matches the regular expression' },
      ] },
      { key: 'value', label: 'Value', type: 'text' },
      { key: 'caseSensitive', label: 'Case sensitive', type: 'boolean', default: false },
    ],
  },
  {
    kind: 'transform.sort', label: 'Sort & limit', category: 'transform',
    description: 'Orders rows by a column and keeps the first ones.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'column', label: 'Sort by', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: newest first (a date column, else id)',
        help: 'Empty: a date column (created_at, date…) or else the id, newest first.' },
      { key: 'direction', label: 'Direction', type: 'select', default: 'desc', legacyDefault: 'asc', showWhen: { key: 'column', notEmpty: true },
        options: [{ value: 'asc', label: 'Ascending (A → Z, 0 → 9, oldest first)' }, { value: 'desc', label: 'Descending (Z → A, 9 → 0, newest first)' }] },
      { key: 'limit', label: 'Keep at most', type: 'number', placeholder: 'All rows' },
    ],
  },
  {
    kind: 'transform.parse-json', label: 'Parse JSON', category: 'transform',
    description: 'Parses a JSON string or document and expands an array or object into rows.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'column', label: 'JSON column', type: 'column', columnsFrom: 'rows', required: true },
      { key: 'path', label: 'Root path', type: 'text', placeholder: 'items or data.results',
        help: 'Optional dot-separated path inside the JSON document.' },
    ],
  },
  {
    kind: 'transform.parse-csv', label: 'Parse CSV', category: 'transform',
    description: 'Parses CSV text (an HTTP body, a column) into rows: the header names the columns.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'column', label: 'CSV column', type: 'column', columnsFrom: 'rows', required: true, default: 'body' },
      { key: 'convertNumbers', label: 'Convert numbers', type: 'boolean', default: true,
        help: 'Cells that read as numbers (12, .0027, 3.6E-4) become numbers; codes with a leading zero stay text.' },
      { key: 'allowMore', label: 'Allow more than 10,000 rows', type: 'boolean', default: false,
        help: 'Raises the maximum to 1,000,000 rows. Every row is held in memory by the graph: large files make runs slower.' },
    ],
  },
  {
    kind: 'transform.date', label: 'Build date', category: 'transform',
    description: 'Combines separate year, month and day columns (and hour, minute, second) into one date column, added to the rows.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'year', label: 'Year column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: year, annee…' },
      { key: 'month', label: 'Month column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: month, mois…',
        help: 'A number, or an English or French name (March, mars, sept.).' },
      { key: 'day', label: 'Day column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: day, jour…', help: 'Without one, the first of the month.' },
      { key: 'time', label: 'Include the time', type: 'boolean', default: true, help: 'Applies when the rows have an hour column.' },
      { key: 'hour', label: 'Hour column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: hour, heure…', showWhen: { key: 'time', values: ['true'] },
        help: 'May also hold the whole time: 14:30, 2:30 PM.' },
      { key: 'minute', label: 'Minute column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: minute', showWhen: { key: 'time', values: ['true'] } },
      { key: 'second', label: 'Second column', type: 'column', columnsFrom: 'rows', placeholder: 'Automatic: second, seconde…', showWhen: { key: 'time', values: ['true'] } },
      { key: 'timezone', label: 'Times are in', type: 'select', default: 'local', showWhen: { key: 'time', values: ['true'] },
        options: [{ value: 'local', label: 'Server time zone' }, { value: 'utc', label: 'UTC' }] },
      { key: 'target', label: 'New column', type: 'text', default: 'date', placeholder: 'date' },
      { key: 'removeParts', label: 'Remove the original columns', type: 'boolean', default: false },
    ],
  },
  {
    kind: 'transform.key', label: 'Unique key', category: 'transform',
    description: 'Gives every row a unique key, from one of its columns or generated. Place it before the Bind nodes: they all recognise an "id" column as their Unique key, so Locations by time can match them.',
    inputs: [rowsInput()], outputs: [{ id: 'rows', label: 'Rows', type: 'inherit' }],
    fields: [
      { key: 'mode', label: 'Key', type: 'select', default: 'content', options: [
        { value: 'content', label: 'Generate from the content of the row' },
        { value: 'number', label: 'Number the rows (1, 2, 3…)' },
        { value: 'column', label: 'Use a column' },
      ], help: 'From the content: the key stays the same when rows are added or reordered, and changes when the row does. Numbers follow the order of the rows.' },
      { key: 'column', label: 'Key column', type: 'column', columnsFrom: 'rows', placeholder: 'reference', showWhen: { key: 'mode', values: ['column'] },
        help: 'Empty values get a generated key, repeated ones a suffix (-2, -3…).' },
      { key: 'target', label: 'New column', type: 'text', default: 'id', placeholder: 'id',
        help: 'Bind nodes recognise id by themselves. With another name, choose it as their Unique key.' },
    ],
  },
  {
    kind: 'contacts.link', label: 'Link contacts', category: 'transform',
    description: 'Gives each contact a browsable dimension (Friends, Followers, Contacts…) from a table of links. Chain several for several dimensions.',
    inputs: [
      { id: 'contacts', label: 'Contacts', type: 'contacts' },
      { id: 'links', label: 'Links', type: 'table' },
      { id: 'related', label: 'Related (optional)', type: 'contacts', optional: true },
    ],
    outputs: [{ id: 'contacts', label: 'Contacts', type: 'contacts' }],
    fields: [
      { key: 'label', label: 'Dimension name', type: 'text', required: true, placeholder: 'Friends, Followers, Contacts…' },
      { key: 'fromColumn', label: 'Link column → contact key', type: 'column', columnsFrom: 'links', required: true, placeholder: 'user_id',
        help: 'Column of the links holding the unique key of the contact owning the dimension.' },
      { key: 'toColumn', label: 'Link column → related key', type: 'column', columnsFrom: 'links', required: true, placeholder: 'friend_id',
        help: 'Column of the links holding the key of the related contact. Without Related, they are the same contacts (friends of friends can be browsed endlessly).' },
    ],
  },
  {
    kind: 'transform.join', label: 'Join', category: 'transform',
    description: 'Combines two row sets on matching key columns, like a SQL join (e.g. contacts.phone_number_id = phone_numbers.id).',
    inputs: [{ id: 'left', label: 'Left', type: 'table' }, { id: 'right', label: 'Right', type: 'table' }],
    outputs: [{ id: 'rows', label: 'Rows', type: 'table' }],
    fields: [
      { key: 'joinType', label: 'Join', type: 'select', default: 'left', options: [
        { value: 'left', label: 'Left — keep every left row' },
        { value: 'inner', label: 'Inner — only rows with a match' },
        { value: 'right', label: 'Right — keep every right row' },
        { value: 'full', label: 'Full — keep every row of both sides' },
      ] },
      { key: 'leftKey', label: 'Left key', type: 'column', columnsFrom: 'left', required: true, placeholder: 'phone_number_id' },
      { key: 'rightKey', label: 'Right key', type: 'column', columnsFrom: 'right', required: true, placeholder: 'id' },
      { key: 'columns', label: 'Joined columns', type: 'columns', columnsFrom: 'right',
        help: 'Right columns brought by the join (e.g. number). Empty takes every right column except its key.' },
      { key: 'keyMode', label: 'Left key column', type: 'select', default: 'keep', options: [
        { value: 'keep', label: 'Keep it and add the joined columns' },
        { value: 'replace', label: 'Replace it by the joined columns' },
      ], help: 'Replace: phone_number_id disappears and number takes its place. Names already on the left get a "right_" prefix.' },
      { key: 'prefix', label: 'Prefix added columns', type: 'text', placeholder: 'e.g. phone_' },
      { key: 'multiple', label: 'When several right rows match', type: 'select', default: 'rows', options: [
        { value: 'rows', label: 'One row per match (SQL)' },
        { value: 'list', label: 'Gather their values into lists' },
        { value: 'first', label: 'Keep the first match only' },
        { value: 'latest', label: 'Keep the most recent match' },
        { value: 'earliest', label: 'Keep the oldest match' },
      ] },
      { key: 'orderBy', label: 'Date column', type: 'column', columnsFrom: 'right', placeholder: 'updated_at',
        showWhen: { key: 'multiple', values: ['latest', 'earliest'] },
        help: 'Right column that dates each match (created_at, updated_at…). Timestamps and numbers work too. Matches without a value are kept only when none has one.' },
    ],
  },
  {
    kind: 'orbits.model', label: 'Attach 3D model', category: 'transform',
    description: 'Gives a 3D model of Files → Assets to the objects that pass the condition; the others pass unchanged. Put several in series, one per model: when two match an object, the last one wins.',
    inputs: [{ id: 'orbits', label: 'Orbits', type: 'orbits' }], outputs: [{ id: 'orbits', label: 'Orbits', type: 'orbits' }],
    fields: [
      { key: 'asset', label: '3D model', type: 'modelAsset', required: true },
      { key: 'where', label: 'If', type: 'where', columnsFrom: 'orbits', default: { match: 'all', conditions: [{ column: 'name', operator: 'like', value: '' }] } },
      { key: 'size', label: 'Minimum size (px)', type: 'number', default: 64, help: 'Drawn at least this big, however far the camera is (4 to 512).' },
      { key: 'scale', label: 'Scale', type: 'number', default: 1, help: 'Multiplies the size of the model itself, seen up close.' },
      { key: 'maxInstances', label: 'Max instances', type: 'number', default: 64, help: 'Above this many objects shown (1 to 200), or 2 million triangles in all, Globe draws the model only on the active and tracked ones.' },
    ],
  },
  {
    kind: 'trajectories.model', label: 'Attach 3D model (trajectory)', category: 'transform',
    description: 'Gives a 3D model of Files → Assets to the trajectories that pass the condition; the others pass unchanged and move as points. Put several in series, one per model: when two match, the last one wins.',
    inputs: [{ id: 'trajectories', label: 'Trajectories', type: 'trajectories' }], outputs: [{ id: 'trajectories', label: 'Trajectories', type: 'trajectories' }],
    fields: [
      { key: 'asset', label: '3D model', type: 'modelAsset', required: true },
      { key: 'where', label: 'If', type: 'where', columnsFrom: 'trajectories', default: { match: 'all', conditions: [] } },
      { key: 'size', label: 'Minimum size (px)', type: 'number', default: 96, help: 'Drawn at least this big, however far the camera is (4 to 512).' },
      { key: 'scale', label: 'Scale', type: 'number', default: 1, help: 'Multiplies the size of the model itself, seen up close.' },
      { key: 'heading', label: 'Turn (°)', type: 'number', default: 0, help: 'The model faces where it goes. If it flies backwards or sideways, turn it: 180, 90 or -90.' },
    ],
  },
  {
    kind: 'locations.timeline', label: 'Locations by time', category: 'transform',
    description: 'Places dated events (concerts, visits…) on their location: Globe then shows each one while its timeline is between the start and the end. When one table already holds coordinates and dates, bind Start and End in Bind → Location instead.',
    inputs: [{ id: 'events', label: 'Events', type: 'table' }, { id: 'locations', label: 'Locations', type: 'locations' }],
    outputs: [{ id: 'locations', label: 'Locations by time', type: 'locations' }],
    fields: [
      { key: 'eventKey', label: 'Event column → location', type: 'column', columnsFrom: 'events', required: true, placeholder: 'venue_id',
        help: 'Column of the events naming their location.' },
      { key: 'locationKey', label: 'Location key', type: 'column', columnsFrom: 'locations', required: true, default: 'key',
        help: 'Location column it matches: key (the id bound in Bind → Location) or label.' },
      { key: 'title', label: 'Title', type: 'column', columnsFrom: 'events', placeholder: 'Automatic: title, name…' },
      { key: 'start', label: 'Start', type: 'column', columnsFrom: 'events', placeholder: 'Automatic: start, starts_at, date…' },
      { key: 'end', label: 'End', type: 'column', columnsFrom: 'events', placeholder: 'Automatic: end, ends_at…' },
      { key: 'durationMinutes', label: 'Duration without an end (minutes)', type: 'number', default: 60,
        help: 'For events with a start time but no end. A date without a time lasts the whole day.' },
    ],
  },
  // ── Bindings ───────────────────────────────────────────────────────────────
  {
    kind: 'bind.contact', label: 'Bind → Contact', category: 'bind',
    description: 'Maps the columns of rows onto contact fields.',
    inputs: [rowsInput()], outputs: [{ id: 'contacts', label: 'Contacts', type: 'contacts' }],
    fields: [bindings('contact')],
  },
  {
    kind: 'bind.event', label: 'Bind → Event', category: 'bind',
    description: 'Maps the columns of rows onto calendar event fields.',
    inputs: [rowsInput()], outputs: [{ id: 'events', label: 'Events', type: 'events' }],
    fields: [bindings('event')],
  },
  {
    kind: 'bind.file', label: 'Bind → File', category: 'bind',
    description: 'Turns a column holding file paths into files of the server.',
    inputs: [rowsInput()], outputs: [{ id: 'files', label: 'Files', type: 'files' }],
    fields: [bindings('file')],
  },
  {
    kind: 'bind.location', label: 'Bind → Location', category: 'bind',
    description: 'Maps columns onto location fields and validates coordinates.',
    inputs: [rowsInput()], outputs: [{ id: 'locations', label: 'Locations', type: 'locations' }],
    fields: [bindings('location')],
  },
  {
    kind: 'bind.orbit', label: 'Bind → Orbit', category: 'bind',
    description: 'Maps columns onto orbital elements (OMM fields or a TLE) and adds period, apogee, perigee and orbit class. CelesTrak columns bind automatically.',
    inputs: [rowsInput()], outputs: [{ id: 'orbits', label: 'Orbits', type: 'orbits' }],
    fields: [bindings('orbit')],
  },
  {
    kind: 'bind.track', label: 'Bind → Moving object', category: 'bind',
    description: 'Maps columns onto the position, speed and heading of aircraft, ships or vehicles. ADS-B and AIS columns bind automatically.',
    inputs: [rowsInput()], outputs: [{ id: 'tracks', label: 'Objects', type: 'tracks' }],
    fields: [
      bindings('track'),
      { key: 'altitudeUnit', label: 'Altitude unit', type: 'select', default: 'ft', options: [{ value: 'ft', label: 'Feet' }, { value: 'm', label: 'Metres' }] },
      { key: 'speedUnit', label: 'Speed unit', type: 'select', default: 'kt', options: [
        { value: 'kt', label: 'Knots' }, { value: 'kmh', label: 'km/h' }, { value: 'ms', label: 'm/s' }, { value: 'mph', label: 'mph' },
      ] },
      { key: 'verticalUnit', label: 'Vertical rate unit', type: 'select', default: 'ftmin', options: [{ value: 'ftmin', label: 'Feet per minute' }, { value: 'ms', label: 'm/s' }] },
      { key: 'codes', label: 'Codes', type: 'select', default: 'none', options: [{ value: 'none', label: 'None: values as they are' }, { value: 'ais', label: 'AIS (ships)' }],
        help: 'AIS: names the type (70 → Cargo) and the status (5 → Moored), colors ships by type, and drops the values meaning “not available” (heading 511, speed 102.3). At rest, the last direction bound counts first.' },
    ],
  },
  {
    kind: 'bind.trajectory', label: 'Bind → Trajectory', category: 'bind',
    description: 'Gathers dated positions (a drone log, a GPS track), one per row, into the trajectory of each object.',
    inputs: [rowsInput()], outputs: [{ id: 'trajectories', label: 'Trajectories', type: 'trajectories' }],
    fields: [
      bindings('trajectory'),
      { key: 'altitudeUnit', label: 'Altitude unit', type: 'select', default: 'm', options: [{ value: 'm', label: 'Metres' }, { value: 'ft', label: 'Feet' }] },
    ],
  },
  {
    kind: 'bind.layer', label: 'Bind → Layer', category: 'bind',
    description: 'Maps columns onto a grid of values over time (rain, temperature…) or of vectors (wind, currents), one row per point and time.',
    inputs: [rowsInput()], outputs: [{ id: 'layers', label: 'Layer', type: 'layers' }],
    fields: [
      bindings('layer'),
      { key: 'multiply', label: 'Multiply values by', type: 'number', default: 1, help: 'Changes the unit: 3600 turns mm/s into mm/h, 3.6 turns m/s into km/h.' },
    ],
  },
  {
    kind: 'bind.order', label: 'Bind → Order', category: 'bind',
    description: 'Maps the columns of rows onto order fields: reference, statuses, customer, amounts and lines. PrestaShop, Shopify and WooCommerce columns bind automatically.',
    inputs: [rowsInput()], outputs: [{ id: 'orders', label: 'Orders', type: 'orders' }],
    fields: [bindings('order')],
  },
  {
    kind: 'bind.mail', label: 'Bind → Mail', category: 'bind',
    description: 'Turns rows into mail messages (support requests, contact forms, notifications…): sender, subject, text, date.',
    inputs: [rowsInput()], outputs: [{ id: 'mails', label: 'Messages', type: 'mails' }],
    fields: [bindings('mail')],
  },
  // ── Outputs ────────────────────────────────────────────────────────────────
  {
    kind: 'output.contacts', label: 'Contacts output', category: 'output',
    description: 'The contact list produced by this graph.',
    inputs: [{ id: 'contacts', label: 'Contacts', type: 'contacts' }], outputs: [],
    fields: [
      {
        key: 'mode', label: 'Destination', type: 'select', default: 'sync', legacyDefault: 'live',
        options: [{ value: 'sync', label: 'Sync into an address book' }, { value: 'live', label: 'Live book in Contacts' }],
        help: 'Sync: a button copies the contacts into the address book you choose; they are then ordinary contacts. Live: Contacts shows this list as a book computed when opened; it is not listed in Contacts otherwise.',
      },
      { key: 'bookId', label: 'Address book', type: 'contactBook', showWhen: { key: 'mode', values: ['sync'] }, help: 'Empty: the default book. Changing it moves the contacts already synced.' },
      { key: 'tag', label: 'Tag synced contacts', type: 'text', placeholder: 'e.g. CRM', showWhen: { key: 'mode', values: ['sync'] } },
      {
        key: 'readOnly', label: 'Read-only', type: 'boolean', default: true, showWhen: { key: 'mode', values: ['live'] },
        help: 'Off: contacts of this book can be edited or removed in Contacts. Changes are kept as local overrides of the graph\'s rows (matched by unique key); the source is never written.',
      },
    ],
    action: { label: 'Sync to Contacts', app: 'contacts', description: 'Creates or updates these contacts in an address book of the Contacts app.', when: { key: 'mode', values: ['sync'] } },
  },
  {
    kind: 'output.events', label: 'Events output', category: 'output',
    description: 'The events produced by this graph.',
    inputs: [{ id: 'events', label: 'Events', type: 'events' }], outputs: [],
    fields: [
      {
        key: 'mode', label: 'Destination', type: 'select', default: 'sync',
        options: [{ value: 'sync', label: 'Sync into a calendar' }, { value: 'live', label: 'Live calendar in Planning' }],
        help: 'Sync: a button copies the events into the calendar you choose; they are then ordinary events. Live: Planning shows these events as a calendar computed when shown.',
      },
      { key: 'calendarId', label: 'Calendar', type: 'calendar', required: true, showWhen: { key: 'mode', values: ['sync'] } },
      {
        key: 'readOnly', label: 'Read-only', type: 'boolean', default: true, showWhen: { key: 'mode', values: ['live'] },
        help: 'Off: events of this calendar can be edited or removed in Planning. Changes are kept as local overrides of the graph\'s rows (matched by unique key); the source is never written.',
      },
    ],
    action: { label: 'Sync to Calendar', app: 'calendar', description: 'Creates or updates these events in a calendar.', when: { key: 'mode', values: ['sync'] } },
  },
  {
    kind: 'output.files', label: 'Files output', category: 'output',
    description: 'The files produced by this graph, collected (optionally grouped) into a folder you can open in Files to review, edit or delete them.',
    inputs: [{ id: 'files', label: 'Files', type: 'files' }], outputs: [],
    fields: [
      { key: 'folder', label: 'Collect into folder', type: 'path', required: true, placeholder: 'graph-exports/avatars', help: 'In Assets; created if needed.' },
      { key: 'mode', label: 'Mode', type: 'select', default: 'link', options: [{ value: 'link', label: 'Symbolic links (no copy)' }, { value: 'copy', label: 'Copies' }],
        help: 'Links: editing a file in Files edits the original, and deleting can remove the original too (Files asks). Copies are independent.' },
      { key: 'groupBy', label: 'Group into subfolders by', type: 'column', columnsFrom: 'files', placeholder: 'No grouping',
        help: 'One subfolder per value of this column (e.g. the activity name). Files without a value go into "(none)".' },
      { key: 'prune', label: 'Remove links from earlier runs', type: 'boolean', default: true, legacyDefault: false, showWhen: { key: 'mode', values: ['link'] },
        help: 'Keeps the folder in step with the graph: links no longer produced are removed. Regular files put there are never touched.' },
    ],
    action: { label: 'Collect in Files', app: 'folders', description: 'Gathers these files into one folder of the Files app.' },
  },
  {
    kind: 'output.orders', label: 'Orders output', category: 'output',
    description: 'A live order feed of the Orders app: opened there, read from the source each time (no copy). Plug a products node\'s "Products (ready)" into Products to browse that catalog in Orders, with its sales.',
    inputs: [{ id: 'orders', label: 'Orders', type: 'orders' }, { id: 'products', label: 'Products', type: 'products', optional: true }], outputs: [],
    fields: [
      { key: 'channel', label: 'Channel', type: 'text', placeholder: 'e.g. PrestaShop, Shopify', help: 'Given to orders whose rows name no channel. Empty: the name of the graph.' },
      { key: 'currency', label: 'Default currency', type: 'text', default: 'EUR', placeholder: 'EUR', help: 'For rows without a currency column.' },
    ],
  },
  {
    kind: 'output.mail', label: 'Mail output', category: 'output',
    description: 'A live mailbox in the Mail app, computed when opened: read, flag and reply to these messages there.',
    inputs: [{ id: 'mails', label: 'Messages', type: 'mails' }], outputs: [],
    fields: [
      { key: 'name', label: 'Mailbox name', type: 'text', placeholder: 'Support requests', help: 'Shown in Mail. Empty: the name of the graph.' },
      { key: 'replyAccountId', label: 'Reply from', type: 'mailAccount',
        help: 'The account replies are sent from (it can be changed when writing). Replies go to each message\'s Reply to address, or its From address.' },
    ],
  },
  {
    kind: 'output.tasks', label: 'Tasks output', category: 'output',
    description: 'Turns rows into tasks of a board: mail messages, a table, a CSV file, an API… Each row stays tied to its task, so syncing again adds only what is new.',
    inputs: [rowsInput()], outputs: [],
    fields: [
      { key: 'boardId', label: 'Board', type: 'taskBoard', required: true, placeholder: 'Choose a board' },
      { key: 'listId', label: 'Column of new tasks', type: 'taskList', boardFrom: 'boardId', placeholder: 'First column' },
      { key: 'existing', label: 'Rows already added', type: 'select', default: 'update', options: [{ value: 'update', label: 'Update their task' }, { value: 'keep', label: 'Leave their task as it is' }],
        help: 'Updating replaces what the bindings below give, even if it was edited in Tasks. The column, the status and everything else stay as they are.' },
      { key: 'auto', label: 'Sync automatically', type: 'boolean', default: false, help: 'Off: tasks are added with the Sync to Tasks button only.' },
      { key: 'every', label: 'Every', type: 'duration', default: 900, showWhen: { key: 'auto', values: ['true'] }, help: '5 minutes at least.' },
      bindings('task'),
    ],
    action: { label: 'Sync to Tasks', app: 'tasks', description: 'Adds these rows to the board as tasks, and updates those already added.' },
  },
  {
    kind: 'output.table', label: 'Table output', category: 'output',
    description: 'A generic dataset, viewable and exportable as CSV.',
    inputs: [{ id: 'rows', label: 'Rows', type: 'table' }], outputs: [], fields: [],
  },
  {
    kind: 'output.orbits', label: 'Orbits output', category: 'output',
    description: 'A live catalogue of objects in orbit (satellites, debris…) with their orbital elements, available to Globe. Attach 3D model nodes before it choose what Globe draws.',
    inputs: [{ id: 'orbits', label: 'Orbits', type: 'orbits' }], outputs: [], fields: [],
  },
  {
    kind: 'output.tracks', label: 'Moving objects output', category: 'output',
    description: 'Live moving objects (aircraft, ships, vehicles…) in Globe: refreshed while shown, moved in between, with the trail they leave.',
    inputs: [{ id: 'tracks', label: 'Objects', type: 'tracks' }], outputs: [],
    fields: [
      { key: 'refresh', label: 'Refresh every', type: 'duration', default: 20, help: 'While Globe shows them (5 seconds at least). An API cannot give more than its own refresh interval.' },
      { key: 'trail', label: 'Trail (minutes)', type: 'number', default: 30, help: 'How far back the path goes, up to 180. Positions are remembered from the moment Globe first shows them, in memory. 0: no trail.' },
      { key: 'maxAge', label: 'Hide after (minutes)', type: 'number', placeholder: 'Never', help: 'Leaves out objects whose last position is older, for sources that keep listing what they no longer hear.' },
      { key: 'symbol', label: 'Symbol', type: 'select', default: 'plane', options: [
        { value: 'plane', label: 'Aircraft' }, { value: 'ship', label: 'Ship' }, { value: 'arrow', label: 'Arrow' },
      ] },
      { key: 'unlocated', label: 'Keep objects without a position', type: 'boolean', default: false, help: 'Objects heard but not located (some aircraft send no position): Globe can only list them, not draw them.' },
    ],
  },
  {
    kind: 'output.details', label: 'Details output', category: 'output',
    description: 'Adds a picture, a text and values to the details of an object in Globe. Start from an On details node, so that it runs for the opened object only. Plugged into Bind → Trajectory, it draws the path of the object; with a destination, the way left to it. A graph can have several: the name of each node titles its section.',
    inputs: [{ id: 'rows', label: 'Rows', type: 'table' }], outputs: [],
    fields: [
      { key: 'bindings', label: 'Bindings', type: 'bindings', schema: 'detail', columnsFrom: 'rows' },
      { key: 'facts', label: 'Values to list', type: 'columns', columnsFrom: 'rows' },
      { key: 'load', label: 'Load the image', type: 'select', default: 'direct', options: [
        { value: 'direct', label: 'From its site' }, { value: 'server', label: 'Through ServerHub' },
      ], help: 'From its site: as photo providers usually require (no copy is made). Through ServerHub: the site does not see who looks at it.' },
      { key: 'empty', label: 'When nothing is found', type: 'text', placeholder: 'Nothing shown', help: 'E.g. No photo of this aircraft.' },
    ],
  },
  {
    kind: 'output.trajectories', label: 'Trajectories output', category: 'output',
    description: 'Recorded movements (flights, voyages, hikes…) played by Globe on its timeline, with their path and 3D model.',
    inputs: [{ id: 'trajectories', label: 'Trajectories', type: 'trajectories' }], outputs: [],
    fields: [
      { key: 'playback', label: 'Playback', type: 'select', default: 'recorded', options: [
        { value: 'recorded', label: 'When it was recorded' }, { value: 'loop', label: 'Repeat without end' },
      ], help: 'When it was recorded: each object moves only while the timeline is within its dates. Repeat: always moving, whatever the date.' },
    ],
  },
  {
    kind: 'output.locations', label: 'Locations output', category: 'output',
    description: 'A live list of locations available as a layer in Globe.',
    inputs: [{ id: 'locations', label: 'Locations', type: 'locations' }], outputs: [],
    fields: [
      { key: 'display', label: 'Display as', type: 'select', default: 'points', options: [
        { value: 'points', label: 'Points' }, { value: 'images', label: 'Images' },
      ], help: 'Images shows the Image bound in Bind → Location on the globe: webcams, places, photos…' },
      { key: 'shape', label: 'Shape', type: 'select', default: 'card', showWhen: { key: 'display', values: ['images'] }, options: [
        { value: 'card', label: 'Thumbnail (4:3)' }, { value: 'square', label: 'Square' }, { value: 'circle', label: 'Circle' },
      ] },
      { key: 'size', label: 'Size', type: 'select', default: 'medium', showWhen: { key: 'display', values: ['images'] }, options: [
        { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
      ] },
      { key: 'caption', label: 'Label', type: 'select', default: 'below', showWhen: { key: 'display', values: ['images'] }, options: [
        { value: 'none', label: 'None' }, { value: 'below', label: 'Below the image' }, { value: 'hover', label: 'When hovered' },
      ] },
      { key: 'withoutImage', label: 'Without an image', type: 'select', default: 'point', showWhen: { key: 'display', values: ['images'] }, options: [
        { value: 'point', label: 'Show a point' }, { value: 'hide', label: 'Hide' },
      ] },
    ],
  },
  {
    kind: 'output.layers', label: 'Globe layer output', category: 'output',
    description: 'A layer drawn over the whole Globe (rain, wind, temperature…), following its timeline over the period the data covers.',
    inputs: [{ id: 'layers', label: 'Layer', type: 'layers' }], outputs: [],
    fields: [
      { key: 'display', label: 'Display', type: 'select', default: 'heatmap', options: [
        { value: 'heatmap', label: 'Heat map' }, { value: 'vectors', label: 'Arrows (vectors)' },
      ], help: 'Arrows need East and North, or Speed and Direction, in Bind → Layer. A heat map of vectors shows their speed.' },
      { key: 'density', label: 'Density', type: 'select', default: '2', showWhen: { key: 'display', values: ['vectors'] }, options: [
        { value: '1', label: 'Normal' }, { value: '2', label: 'Dense (twice the arrows)' }, { value: '4', label: 'Very dense (four times)' },
      ], help: 'How many arrows fill the screen, at any zoom.' },
      { key: 'gradient', label: 'Gradient', type: 'select', default: 'blue', options: [
        { value: 'blue', label: 'Blue (rain)' }, { value: 'radar', label: 'Radar (green → red → purple)' }, { value: 'wind', label: 'Wind (blue → green → red)' },
        { value: 'heat', label: 'Heat (blue → yellow → red)' }, { value: 'mono', label: 'Gray → white' }, { value: 'custom', label: 'Custom colors' },
      ] },
      { key: 'colors', label: 'Colors', type: 'text', placeholder: '#1e40af, #38bdf8, #e0f2fe', showWhen: { key: 'gradient', values: ['custom'] }, help: '2 to 12 colors, from the lowest value to the highest.' },
      { key: 'min', label: 'Lowest value', type: 'number', placeholder: 'Automatic', help: 'Values below it are not drawn on a heat map that fades.' },
      { key: 'max', label: 'Highest value', type: 'number', placeholder: 'Automatic', help: 'Values above it take the last color.' },
      { key: 'fade', label: 'Fade low values', type: 'boolean', default: true, showWhen: { key: 'display', values: ['heatmap'] }, help: 'On for rain (nothing where it is dry). Off for temperature: every value is drawn.' },
      { key: 'unit', label: 'Unit', type: 'text', placeholder: 'mm/h, km/h, °C…', help: 'Shown in the legend.' },
      { key: 'opacity', label: 'Opacity (%)', type: 'number', default: 80 },
    ],
  },
];

export const definitionsByKind = new Map(nodeDefinitions.map((definition) => [definition.kind, definition]));

/** Whether a wire carrying `from` may plug into an input expecting `to`. */
export function pinAccepts(to: PinType, from: PinType): boolean {
  return to === from || (to === 'table' && ROW_TYPES.includes(from));
}

/** A node's setting, falling back to the value assumed for older nodes, then to the field's default. */
export function configValue(node: { kind: string; config: Record<string, unknown> }, key: string): unknown {
  if (node.config[key] !== undefined) return node.config[key];
  const field = definitionsByKind.get(node.kind)?.fields.find((item) => item.key === key);
  return field?.legacyDefault !== undefined ? field.legacyDefault : field?.default;
}
