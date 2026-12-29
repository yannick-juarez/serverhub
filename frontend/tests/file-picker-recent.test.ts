import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pushRecentFile, readRecentFiles, RECENT_FILES_MAX } from '../src/ui/filePickerRecent';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
};

test('recent files: most recent first, without duplicates', () => {
  const store = memory();
  pushRecentFile('k', 'a', store); pushRecentFile('k', 'b', store); pushRecentFile('k', 'a', store);
  assert.deepEqual(readRecentFiles('k', store), ['a', 'b']);
});

test('recent files: capped, and kept apart per picker', () => {
  const store = memory();
  for (let index = 0; index < RECENT_FILES_MAX + 5; index++) pushRecentFile('k', `f${index}`, store);
  assert.equal(readRecentFiles('k', store).length, RECENT_FILES_MAX);
  assert.equal(readRecentFiles('k', store)[0], `f${RECENT_FILES_MAX + 4}`);
  assert.deepEqual(readRecentFiles('other', store), []);
});

test('recent files: unreadable or missing storage gives an empty list', () => {
  const store = memory();
  store.setItem('k', '{not json');
  assert.deepEqual(readRecentFiles('k', store), []);
  store.setItem('k', JSON.stringify(['a', 3, null, 'b']));
  assert.deepEqual(readRecentFiles('k', store), ['a', 'b']);
  assert.deepEqual(readRecentFiles(undefined, store), []);
  assert.doesNotThrow(() => pushRecentFile('k', 'x', undefined));
});
