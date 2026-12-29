/**
 * Short platform ids: 5 random alphanumeric characters (62^5 ≈ 916 million values).
 *
 * Randomness comes from crypto.randomInt (CSPRNG, no modulo bias). Uniqueness is
 * guaranteed, not just probable: every id handed out is first claimed in the
 * `short_ids` registry, whose PRIMARY KEY rejects a duplicate, in which case a new
 * candidate is drawn. The registry is shared by every table, so an id is unique
 * across the whole platform.
 */

import { randomInt } from 'crypto';
import type Database from 'better-sqlite3';
import { getDb } from './db';

export const SHORT_ID_LENGTH = 5;
const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const MAX_ATTEMPTS = 100;

export const SHORT_ID_PATTERN = /^[0-9a-zA-Z]{5}$/;

export function ensureShortIdRegistry(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS short_ids (id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID');
}

function randomShortId(): string {
  let id = '';
  for (let index = 0; index < SHORT_ID_LENGTH; index += 1) id += ALPHABET[randomInt(ALPHABET.length)];
  return id;
}

/** Records ids that already exist so they are never handed out again. */
export function reserveShortIds(db: Database.Database, ids: Iterable<string>): void {
  const insert = db.prepare('INSERT OR IGNORE INTO short_ids (id) VALUES (?)');
  for (const id of ids) insert.run(id);
}

/** Draws a new id and claims it in the registry of the given database. */
export function claimShortId(db: Database.Database): string {
  const insert = db.prepare('INSERT OR IGNORE INTO short_ids (id) VALUES (?)');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const id = randomShortId();
    if (insert.run(id).changes === 1) return id;
  }
  throw new Error('Unable to allocate a unique short id');
}

/** New unique short id for any platform object. */
export function newId(): string {
  return claimShortId(getDb());
}
