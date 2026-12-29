/**
 * Storage service — public API for all modules.
 *
 * All persistent data is kept in a SQLite database (storage/app.db).
 * The JSON file (storage/app-storage.json) from previous versions is
 * automatically imported on first run and renamed to *.migrated.
 *
 * Exported API is unchanged so every consumer module continues to work
 * without modification.
 */

import fs from 'fs';
import path from 'path';
import { newId } from './ids';
import bcrypt from 'bcryptjs';
import { config } from '../../config/env';
import {
  getDb,
  isDbEmpty,
  readStorageSync,
  writeStorageSync,
  STORAGE_DIR,
} from './db';

// ── Types (re-exported for all consumer modules) ─────────────────────────────

export type StoredDbConnection = {
  db_id: string;
  name: string;
  engine: 'mysql' | 'postgresql';
  host: string;
  port: number;
  username: string;
  password: string;
  default_database: string;
  created_at: string;
  updated_at: string;
};

export type StoredSshConnection = {
  ssh_id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth_type: 'password' | 'key';
  created_at: string;
  updated_at: string;
};

export type RequestFolderRecord = {
  request_folder_id: string;
  db_id: string;
  folder_name: string;
  folder_description: string | null;
  created_at: string;
  updated_at: string;
};

export type SqlRequestRecord = {
  request_id: string;
  db_id: string;
  request_folder_id: string | null;
  request_name: string;
  request_description: string | null;
  sql_text: string;
  created_at: string;
  updated_at: string;
};

export type PlatformPreferences = {
  [key: string]: string | number | boolean | null | PlatformPreferences | Array<string | number | boolean | null>;
};

export type StoredUser = {
  user_id: string;
  workspace_id: string;
  username: string;
  password_hash: string;
  is_active: boolean;
  is_admin: boolean;
  created_at: string;
  updated_at: string;
};

export type StoredConversationReadState = {
  user_id: string;
  last_read_at: string | null;
};

export type StoredWorkspaceChannel = {
  channel_id: string;
  workspace_id: string;
  name: string;
  description: string;
  color?: string | null;
  visibility?: 'public' | 'private';
  member_user_ids?: string[];
  read_state: StoredConversationReadState[];
  created_at: string;
  updated_at: string;
};

export type StoredDirectConversation = {
  direct_id: string;
  workspace_id: string;
  participant_user_ids: [string, string];
  read_state: StoredConversationReadState[];
  created_at: string;
  updated_at: string;
};

export type StoredGroupConversation = {
  group_id: string;
  workspace_id: string;
  name: string;
  description: string;
  color?: string | null;
  member_user_ids: string[];
  created_by_user_id: string;
  read_state: StoredConversationReadState[];
  created_at: string;
  updated_at: string;
};

export type StoredWorkspaceMessage = {
  message_id: string;
  workspace_id: string;
  conversation_type: 'channel' | 'direct' | 'group';
  conversation_id: string;
  author_user_id: string;
  content: string;
  created_at: string;
  updated_at: string;
};

export type StoredCalendar = {
  calendar_id: string;
  environment_id?: string | null;
  name: string;
  color: string;
  description: string | null;
  created_at: string;
  updated_at: string;
};

export type StoredCalendarTag = {
  tag_id: string;
  environment_id?: string | null;
  name: string;
  color: string;
  created_at: string;
  updated_at: string;
};

export type StoredCalendarEvent = {
  event_id: string;
  calendar_id: string;
  tag_ids: string[];
  color: string | null;
  title: string;
  description: string | null;
  location: string | null;
  location_lat: number | null;
  location_lon: number | null;
  all_day: boolean;
  allows_overlap: boolean;
  start_at: string;
  end_at: string;
  recurrence_days: number[];
  recurrence_start: string | null;
  recurrence_end: string | null;
  recurrence_timezone: string | null;
  /** Task this event was generated from (Planning, Generate from tasks). */
  task_id?: string | null;
  created_at: string;
  updated_at: string;
};

// ─── Intelligent Scheduling Types ────────────────────────────────────────────

/** A time slot within a day: e.g. { day: 1, start: "09:00", end: "12:00" } (day 0=Sun … 6=Sat) */
export type MaskSlot = {
  day: number; // 0 = Sunday … 6 = Saturday
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
};

/** Set operation applied on top of this mask's own slots */
export type MaskOperation = {
  op: 'add' | 'subtract';
  mask_id: string;
};

export type MaskDateRange = {
  start_date: string;
  end_date: string;
  start: string;
  end: string;
};

export type StoredMask = {
  mask_id: string;
  /** Owning environment for custom masks; native masks are shared by every environment. */
  environment_id?: string | null;
  name: string;
  /** 'native' = built-in preset, 'custom' = user-defined */
  type: 'native' | 'custom';
  slots: MaskSlot[];
  date_ranges?: MaskDateRange[];
  /** Optional set operations composing this mask from other masks */
  operations: MaskOperation[];
  created_at: string;
  updated_at: string;
};

export type TaskStatus = 'todo' | 'in_progress' | 'done' | 'failed';
export type TaskType = 'fixed' | 'dynamic';

export type TaskChecklist = {
  id: string;
  name: string;
  items: { id: string; text: string; done: boolean }[];
};

export type StoredTask = {
  task_id: string;
  environment_id?: string | null;
  calendar_id: string | null;
  color: string | null;
  title: string;
  notes: string | null;
  location: string | null;
  location_lat: number | null;
  location_lon: number | null;
  type: TaskType;
  status: TaskStatus;
  started_at: string | null;
  completed_at: string | null;

  // Fixed-event fields (used when type === 'fixed')
  start_at: string | null;
  end_at: string | null;
  all_day: boolean;
  allows_overlap: boolean;

  // Dynamic-task fields (used when type === 'dynamic')
  duration_minutes: number | null;
  deadline: string | null;              // ISO datetime — soft deadline (manual)
  deadline_event_id: string | null;     // link deadline to a calendar event's start
  mask_id: string | null;               // availability mask to respect
  dependencies: string[];               // task_ids that must be 'done' first
  dependency_event_ids: string[];       // event_ids that must have started/passed first
  priority: number;                     // 0 = normal, higher = more urgent
  target_count: number | null;           // null = no numeric goal
  current_count: number | null;          // progress toward target_count
  recurrence_days: number[];            // 0 = Sunday … 6 = Saturday; empty = one-off task
  recurrence_time: string | null;       // local time, "HH:MM"
  recurrence_start: string | null;      // local date, "YYYY-MM-DD"
  recurrence_end: string | null;        // local date, "YYYY-MM-DD"
  recurrence_timezone: string | null;   // IANA timezone, e.g. "Europe/Paris"

  // Card fields, managed by the Tasks app. Without a board, the task is not on any board yet.
  board_id?: string | null;
  list_id?: string | null;
  /** Order inside its list, ascending. */
  position?: number;
  label_ids?: string[];
  assignee_ids?: string[];
  checklists?: TaskChecklist[];
  /** Archived cards leave the board and Planning, and can be restored. */
  archived_at?: string | null;

  created_at: string;
  updated_at: string;
};

export type StorageData = {
  connections: {
    db: StoredDbConnection[];
    ssh: StoredSshConnection[];
  };
  requests: {
    folders: RequestFolderRecord[];
    items: SqlRequestRecord[];
  };
  preferences: PlatformPreferences;
  users: StoredUser[];
  messages: {
    channels: StoredWorkspaceChannel[];
    directs: StoredDirectConversation[];
    groups: StoredGroupConversation[];
    items: StoredWorkspaceMessage[];
  };
  calendar: {
    calendars: StoredCalendar[];
    tags: StoredCalendarTag[];
    events: StoredCalendarEvent[];
    tasks: StoredTask[];
    masks: StoredMask[];
  };
};

// ── Seed data (first run) ─────────────────────────────────────────────────────

function nowIso(): string {
  return new Date().toISOString();
}

const NATIVE_MASKS: StoredMask[] = (() => {
  const now = new Date().toISOString();
  return [
    { mask_id: 'native-morning',   name: 'Matin',      type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '06:00', end: '12:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-noon',      name: 'Midi',       type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '12:00', end: '14:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-afternoon', name: 'Après-midi', type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '14:00', end: '19:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-dinner',    name: 'Dîner',      type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '19:00', end: '21:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-evening',   name: 'Soirée',     type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '21:00', end: '23:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-night',     name: 'Nuit',       type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '00:00', end: '06:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-day',       name: 'Journée',    type: 'native', slots: [0,1,2,3,4,5,6].map(day => ({ day, start: '08:00', end: '20:00' })), operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-week',      name: 'Semaine',    type: 'native', slots: [1,2,3,4,5].map(day => ({ day, start: '08:00', end: '20:00' })),     operations: [], created_at: now, updated_at: now },
    { mask_id: 'native-weekend',   name: 'Week-end',   type: 'native', slots: [0,6].map(day => ({ day, start: '08:00', end: '22:00' })),           operations: [], created_at: now, updated_at: now },
  ];
})();

export const DEFAULT_ENVIRONMENT_ID = 'default';

function defaultStorage(): StorageData {
  const now = nowIso();
  const workspaceId = DEFAULT_ENVIRONMENT_ID;
  const adminPasswordHash = config.admin.password.startsWith('$2')
    ? config.admin.password
    : bcrypt.hashSync(config.admin.password, 10);
  const adminUserId = newId();
  const generalChannelId = newId();
  const incidentsChannelId = newId();

  return {
    connections: {
      db: [
        {
          db_id: newId(),
          name: 'MySQL Local',
          engine: 'mysql',
          host: config.mysql.host,
          port: config.mysql.port,
          username: config.mysql.user,
          password: config.mysql.password,
          default_database: 'mysql',
          created_at: now,
          updated_at: now,
        },
        {
          db_id: newId(),
          name: 'PostgreSQL Local',
          engine: 'postgresql',
          host: config.pg.host,
          port: config.pg.port,
          username: config.pg.user,
          password: config.pg.password,
          default_database: 'postgres',
          created_at: now,
          updated_at: now,
        },
      ],
      ssh: [],
    },
    requests: { folders: [], items: [] },
    preferences: {
      theme: 'dark',
      locale: 'fr',
      databasePage: { leftPanelTab: 'tables' },
    },
    users: [
      {
        user_id: adminUserId,
        workspace_id: workspaceId,
        username: config.admin.username.trim().toLowerCase(),
        password_hash: adminPasswordHash,
        is_active: true,
        is_admin: true,
        created_at: now,
        updated_at: now,
      },
    ],
    messages: {
      channels: [
        {
          channel_id: generalChannelId,
          workspace_id: workspaceId,
          name: 'general',
          description: 'General team communication',
          read_state: [
            { user_id: adminUserId, last_read_at: now },
          ],
          created_at: now,
          updated_at: now,
        },
        {
          channel_id: incidentsChannelId,
          workspace_id: workspaceId,
          name: 'incidents',
          description: 'Live incident coordination channel',
          read_state: [
            { user_id: adminUserId, last_read_at: now },
          ],
          created_at: now,
          updated_at: now,
        },
      ],
      directs: [],
      groups: [],
      items: [
        {
          message_id: newId(),
          workspace_id: workspaceId,
          conversation_type: 'channel',
          conversation_id: generalChannelId,
          author_user_id: adminUserId,
          content: 'Welcome to the workspace messaging backend seed.',
          created_at: now,
          updated_at: now,
        },
        {
          message_id: newId(),
          workspace_id: workspaceId,
          conversation_type: 'channel',
          conversation_id: incidentsChannelId,
          author_user_id: adminUserId,
          content: 'Incident room initialized. Use this channel for active events.',
          created_at: now,
          updated_at: now,
        },
      ],
    },
    calendar: {
      calendars: [
        {
          calendar_id: newId(),
          environment_id: workspaceId,
          name: 'Personnel',
          color: '#3b82f6',
          description: null,
          created_at: now,
          updated_at: now,
        },
        {
          calendar_id: newId(),
          environment_id: workspaceId,
          name: 'Travail',
          color: '#22c55e',
          description: null,
          created_at: now,
          updated_at: now,
        },
      ],
      tags: [],
      events: [],
      tasks: [],
      masks: NATIVE_MASKS,
    },
  };
}

// ── JSON migration (v1 → SQLite) ─────────────────────────────────────────────

const JSON_FILE = path.join(STORAGE_DIR, 'app-storage.json');

function tryMigrateJson(): StorageData | null {
  if (!fs.existsSync(JSON_FILE)) return null;

  try {
    const raw = fs.readFileSync(JSON_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    // Minimal validity check
    if (!parsed.connections || !parsed.preferences) return null;

    const data = parsed as unknown as Partial<StorageData>;

    // Normalise read_state entries
    const normalizeRS = (arr: unknown): StoredConversationReadState[] => {
      if (!Array.isArray(arr)) return [];
      return arr.flatMap((e) => {
        if (!e || typeof e !== 'object') return [];
        const entry = e as Partial<StoredConversationReadState>;
        if (!entry.user_id) return [];
        return [{ user_id: entry.user_id, last_read_at: entry.last_read_at ?? null }];
      });
    };

    const raw_messages = data.messages;
    const messages: StorageData['messages'] = {
      channels: (raw_messages?.channels ?? []).map((ch) => ({
        ...ch,
        read_state: normalizeRS(ch.read_state),
      })),
      directs: (raw_messages?.directs ?? []).map((d) => ({
        ...d,
        read_state: normalizeRS(d.read_state),
      })),
      groups: (raw_messages?.groups ?? []).map((g) => ({
        ...g,
        read_state: normalizeRS(g.read_state),
      })),
      items: (raw_messages?.items ?? []).flatMap((item) => {
        const m = item as Partial<StoredWorkspaceMessage> & { channel_id?: string };
        const conversationId = m.conversation_id ?? m.channel_id;
        if (!m.message_id || !m.workspace_id || !m.author_user_id || !m.content || !conversationId) return [];
        return [{
          message_id: m.message_id,
          workspace_id: m.workspace_id,
          conversation_type: m.conversation_type ?? 'channel',
          conversation_id: conversationId,
          author_user_id: m.author_user_id,
          content: m.content,
          created_at: m.created_at ?? nowIso(),
          updated_at: m.updated_at ?? nowIso(),
        }];
      }),
    };

    const normalized: StorageData = {
      connections: data.connections ?? { db: [], ssh: [] },
      requests: data.requests ?? { folders: [], items: [] },
      preferences: {
        ...(data.preferences as PlatformPreferences),
      },
      users: (data.users ?? []).map((u) => ({
        ...u,
        workspace_id: u.workspace_id || 'demo',
        is_admin:
          typeof u.is_admin === 'boolean'
            ? u.is_admin
            : (u.username ?? '').toString().trim().toLowerCase() === config.admin.username.trim().toLowerCase(),
      })),
      messages,
      calendar: {
        calendars: data.calendar?.calendars ?? [],
        tags: data.calendar?.tags ?? [],
        events: (data.calendar?.events ?? []).map((event) => ({ ...event, tag_ids: event.tag_ids ?? [] })),
        tasks: data.calendar?.tasks ?? [],
        masks: data.calendar?.masks ?? [],
      },
    };

    // Archive the JSON file so it's never imported again
    fs.renameSync(JSON_FILE, JSON_FILE + '.migrated');
    console.log('[storage] Migrated app-storage.json → SQLite (storage/app.db)');

    return normalized;
  } catch (err) {
    console.warn('[storage] JSON migration failed, using fresh seed:', err);
    return null;
  }
}

// ── Ensure DB is seeded ───────────────────────────────────────────────────────

function ensureSeed(): void {
  const db = getDb();
  if (!isDbEmpty(db)) {
    // Even on existing DBs, upsert native masks so they always appear
    const data = readStorageSync(db);
    const existingIds = new Set(data.calendar.masks.map(m => m.mask_id));
    const missing = NATIVE_MASKS.filter(m => !existingIds.has(m.mask_id));
    const nativeNight = NATIVE_MASKS.find(m => m.mask_id === 'native-night');
    let nightUpdated = false;
    const masks = data.calendar.masks.map(mask => {
      if (mask.mask_id !== 'native-night' || !nativeNight
        || JSON.stringify(mask.slots) === JSON.stringify(nativeNight.slots)) return mask;
      nightUpdated = true;
      return { ...mask, slots: nativeNight.slots, updated_at: nowIso() };
    });
    if (missing.length > 0 || nightUpdated) {
      writeStorageSync(db, {
        ...data,
        calendar: { ...data.calendar, masks: [...missing, ...masks] },
      });
      console.log(`[storage] Synchronized native masks (${missing.length} added${nightUpdated ? ', night hours updated' : ''})`);
    }
    return;
  }

  const migrated = tryMigrateJson();
  writeStorageSync(db, migrated ?? defaultStorage());
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Synchronously makes sure the core tables are seeded (used by modules that query SQLite directly). */
export function ensureStorageReady(): void {
  ensureSeed();
}

export async function readStorage(): Promise<StorageData> {
  ensureSeed();
  return readStorageSync(getDb());
}

export async function writeStorage(next: StorageData): Promise<void> {
  writeStorageSync(getDb(), next);
}

/** Each update reads everything and writes it back: they take turns, or the slower one would undo the other. */
let updates: Promise<unknown> = Promise.resolve();

export function updateStorage(
  updater: (current: StorageData) => StorageData | Promise<StorageData>,
  afterWrite?: (db: ReturnType<typeof getDb>) => void,
): Promise<StorageData> {
  const update = updates.then(() => applyUpdate(updater, afterWrite));
  updates = update.catch(() => undefined);
  return update;
}

async function applyUpdate(
  updater: (current: StorageData) => StorageData | Promise<StorageData>,
  afterWrite?: (db: ReturnType<typeof getDb>) => void,
): Promise<StorageData> {
  const current = await readStorage();
  const next = await updater(current);
  writeStorageSync(getDb(), next, afterWrite);
  return next;
}
