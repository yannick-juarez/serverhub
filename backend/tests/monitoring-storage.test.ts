import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  categorize, parseDuOutput, parseFindOutput, getFolderTree, findLargeFiles, deleteFile,
} from '../src/modules/monitoring/storage.service';

test('parses du output, keeping tabs inside paths', () => {
  assert.deepEqual(parseDuOutput('120\t/a\n4096\t/a/b\tc\n\ngarbage\n'), [
    { size: 120, path: '/a' },
    { size: 4096, path: '/a/b\tc' },
  ]);
});

test('parses find output into categorised files', () => {
  const [file] = parseFindOutput('2048\t1700000000.5\troot\t/var/log/app.log.1.gz\n');
  assert.equal(file.size, 2048);
  assert.equal(file.owner, 'root');
  assert.equal(file.name, 'app.log.1.gz');
  assert.equal(file.category, 'log');
  assert.equal(file.modified, new Date(1700000000500).toISOString());
});

test('categorises common extensions', () => {
  assert.equal(categorize('movie.MKV'), 'video');
  assert.equal(categorize('ubuntu.iso'), 'disk-image');
  assert.equal(categorize('backup.tar'), 'archive');
  assert.equal(categorize('data.sqlite'), 'database');
  assert.equal(categorize('README'), 'other');
});

test('measures a folder, finds its large files and deletes one', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-storage-'));
  try {
    mkdirSync(path.join(dir, 'big'));
    writeFileSync(path.join(dir, 'big', 'blob.bin'), Buffer.alloc(2 * 1024 * 1024));
    writeFileSync(path.join(dir, 'small.txt'), 'hi');

    const tree = await getFolderTree(dir, true);
    assert.equal(tree.path, dir);
    assert.equal(tree.entries[0].name, 'big');
    assert.equal(tree.entries[0].kind, 'directory');
    assert.ok(tree.entries.some((e) => e.name === 'small.txt' && e.kind === 'file'));
    assert.ok(tree.size >= 2 * 1024 * 1024);

    const large = await findLargeFiles(dir, 1);
    assert.equal(large.count, 1);
    assert.equal(large.files[0].name, 'blob.bin');

    const deleted = await deleteFile(path.join(dir, 'big', 'blob.bin'));
    assert.equal(deleted.freed, 2 * 1024 * 1024);
    assert.equal(existsSync(path.join(dir, 'big', 'blob.bin')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects relative paths, folders and protected locations', async () => {
  await assert.rejects(getFolderTree('relative/path'), /absolute/);
  // Non-existent paths under protected prefixes: the guard runs before any filesystem access.
  await assert.rejects(deleteFile('/etc/serverhub-test-does-not-exist'), (error: Error & { statusCode?: number }) => error.statusCode === 403);
  await assert.rejects(deleteFile('/usr/serverhub-test-does-not-exist'), /System files/);
  await assert.rejects(deleteFile('/'), /System files/);
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-storage-'));
  try {
    await assert.rejects(deleteFile(dir), /Only regular files/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renames, compresses and deletes entries inside a temporary folder', async () => {
  const { renameEntry, compressEntries, deleteEntries } = await import('../src/modules/monitoring/storage.service');
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-storage-ops-'));
  try {
    mkdirSync(path.join(dir, 'photos'));
    writeFileSync(path.join(dir, 'photos', 'a.jpg'), Buffer.alloc(1024));
    writeFileSync(path.join(dir, 'notes.txt'), 'hello');

    const renamed = await renameEntry(path.join(dir, 'notes.txt'), 'todo.txt');
    assert.equal(renamed.path, path.join(dir, 'todo.txt'));
    await assert.rejects(renameEntry(path.join(dir, 'todo.txt'), 'photos'), /already exists/);
    await assert.rejects(renameEntry(path.join(dir, 'todo.txt'), 'a/b'), /valid name/);

    const archive = await compressEntries([path.join(dir, 'photos'), path.join(dir, 'todo.txt')], 'backup');
    assert.equal(archive.path, path.join(dir, 'backup.tar.gz'));
    assert.ok(archive.size > 0);
    await assert.rejects(compressEntries([path.join(dir, 'photos')], 'backup.tar.gz'), /already exists/);

    const result = await deleteEntries([path.join(dir, 'photos'), path.join(dir, 'todo.txt'), path.join(dir, 'missing')]);
    assert.deepEqual(result.deleted.sort(), [path.join(dir, 'photos'), path.join(dir, 'todo.txt')].sort());
    assert.equal(result.failed.length, 1);
    assert.ok(result.freed >= 1024);
    assert.equal(existsSync(path.join(dir, 'photos')), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('duplicates files and folders next to themselves', async () => {
  const { duplicateEntries } = await import('../src/modules/monitoring/storage.service');
  const dir = mkdtempSync(path.join(tmpdir(), 'serverhub-storage-dup-'));
  try {
    writeFileSync(path.join(dir, 'photo.jpg'), 'x');
    mkdirSync(path.join(dir, 'album'));
    writeFileSync(path.join(dir, 'album', 'a.txt'), 'a');
    const first = await duplicateEntries([path.join(dir, 'photo.jpg'), path.join(dir, 'album')]);
    assert.deepEqual(first.created, [path.join(dir, 'photo copy.jpg'), path.join(dir, 'album copy')]);
    assert.ok(existsSync(path.join(dir, 'album copy', 'a.txt')));
    const second = await duplicateEntries([path.join(dir, 'photo.jpg')]);
    assert.deepEqual(second.created, [path.join(dir, 'photo copy 2.jpg')]);
    const refused = await duplicateEntries(['/etc/serverhub-test-nope']);
    assert.equal(refused.failed.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
