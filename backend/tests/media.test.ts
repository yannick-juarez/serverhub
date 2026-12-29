import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { createTicket, readTicket, mediaKind } from '../src/modules/media/media.service';
import { config } from '../src/config/env';

test('detects media kinds from extensions', () => {
  assert.equal(mediaKind('photo.JPG'), 'image');
  assert.equal(mediaKind('clip.webm'), 'video');
  assert.equal(mediaKind('song.flac'), 'audio');
  assert.equal(mediaKind('doc.pdf'), 'pdf');
  assert.equal(mediaKind('notes.md'), 'text');
  assert.equal(mediaKind('archive.zip'), null);
});

test('storage tickets open media files and round-trip to the resolved path', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-media-'));
  try {
    const image = path.join(dir, 'photo.png');
    writeFileSync(image, 'png');
    const ticket = await createTicket('storage', image, 'admin');
    assert.equal(ticket.kind, 'image');
    assert.equal(ticket.size, 3);
    const token = ticket.ticket;
    assert.equal(readTicket(token), image);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('storage tickets refuse text and unknown files', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-media-'));
  try {
    writeFileSync(path.join(dir, 'secrets.txt'), 'x');
    writeFileSync(path.join(dir, 'blob.bin'), 'x');
    await assert.rejects(createTicket('storage', path.join(dir, 'secrets.txt'), 'admin'), /Only images/);
    await assert.rejects(createTicket('storage', path.join(dir, 'blob.bin'), 'admin'), /Only images/);
    await assert.rejects(createTicket('storage', 'relative.png', 'admin'), /absolute/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('session tokens and media tickets are not interchangeable', async () => {
  const session = jwt.sign({ username: 'admin', is_admin: true }, config.jwt.secret);
  assert.throws(() => readTicket(session), /expired|Invalid/);
  const forged = jwt.sign({ purpose: 'media', path: '/etc/shadow', sub: 'x' }, config.jwt.secret);
  assert.throws(() => readTicket(forged), /expired|Invalid/);

  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-media-'));
  try {
    writeFileSync(path.join(dir, 'a.png'), 'x');
    const ticket = await createTicket('storage', path.join(dir, 'a.png'), 'admin');
    const token = ticket.ticket;
    assert.throws(() => jwt.verify(token, config.jwt.secret));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
