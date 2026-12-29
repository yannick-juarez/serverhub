import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampDragOffset, dropTargetIndex, moveById, reorderWithin, slideOffset } from '../src/core/applications/dockOrder';
import {
  clearDockOpenRequest,
  getDockOpenRequest,
  pickerRecentFiles,
  readDockRecents,
  requestDockOpen,
  saveDockRecents,
} from '../src/core/applications/dockRecents';
import { pushRecentFile } from '../src/ui/filePickerRecent';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
};

// Four 36px items, 2px apart.
const slots = [0, 38, 76, 114].map((top) => ({ top, height: 36 }));
const ids = (items: Array<{ id: string }>) => items.map((item) => item.id);
const items = ['a', 'b', 'c', 'd'].map((id) => ({ id }));

test('dock order: dragging down past an item centre moves after it, never flickers back', () => {
  assert.equal(dropTargetIndex(slots, 0, 0), 0);
  assert.equal(dropTargetIndex(slots, 0, 15), 0);
  assert.equal(dropTargetIndex(slots, 0, 40), 1);
  assert.equal(dropTargetIndex(slots, 0, 77), 2);
  assert.equal(dropTargetIndex(slots, 0, 500), 3);
  assert.equal(dropTargetIndex(slots, 3, -114), 0);
});

test('dock order: dropping at the very end or start of the list is allowed', () => {
  assert.deepEqual(ids(moveById(items, 'a', dropTargetIndex(slots, 0, clampDragOffset(slots, 0, 9999)))), ['b', 'c', 'd', 'a']);
  assert.deepEqual(ids(moveById(items, 'd', dropTargetIndex(slots, 3, clampDragOffset(slots, 3, -9999)))), ['d', 'a', 'b', 'c']);
  assert.deepEqual(ids(moveById(items, 'b', 1)), ['a', 'b', 'c', 'd']);
});

test('dock order: reordering a group leaves the other apps where they were', () => {
  const [a, b, c, d] = items;
  assert.deepEqual(ids(reorderWithin([a, b, c, d], [d, a, c])), ['d', 'b', 'a', 'c']);
  assert.deepEqual(ids(reorderWithin([a, b, c, d], [b])), ['a', 'b', 'c', 'd']);
});

test('dock order: the items between source and target slide by one slot', () => {
  assert.deepEqual(slots.map((_, index) => slideOffset(slots, index, 0, 2)), [0, -38, -38, 0]);
  assert.deepEqual(slots.map((_, index) => slideOffset(slots, index, 3, 1)), [0, 38, 38, 0]);
  assert.deepEqual(slots.map((_, index) => slideOffset(slots, index, 1, 1)), [0, 0, 0, 0]);
});

test('dock recents: picker history with names, deleted files dropped, capped', () => {
  const store = memory();
  for (const id of ['x', 'gone', 'b', 'a']) pushRecentFile('k', id, store);
  const picker = {
    recentKey: 'k',
    selected: ['c'],
    items: ['a', 'b', 'c', 'd', 'e', 'f', 'x'].map((id) => ({ id, name: id.toUpperCase(), section: 's', color: id === 'a' ? '#f00' : undefined })),
  };
  assert.deepEqual(pickerRecentFiles(picker, store), [
    { id: 'a', name: 'A', color: '#f00' }, { id: 'b', name: 'B' }, { id: 'x', name: 'X' }, { id: 'c', name: 'C' },
  ]);
});

test('dock recents: without history, the latest changed files', () => {
  const picker = {
    selected: [],
    items: [
      { id: 'old', name: 'Old', section: 's', updatedAt: '2026-01-01' },
      { id: 'new', name: 'New', section: 's', updatedAt: '2026-06-01' },
    ],
  };
  assert.deepEqual(pickerRecentFiles(picker, memory()).map((file) => file.id), ['new', 'old']);
});

test('dock recents: kept per environment and app', () => {
  const store = memory();
  saveDockRecents('env-1', 'graph', [{ id: 'g', name: 'G' }], store);
  assert.deepEqual(readDockRecents('env-1', 'graph', store), [{ id: 'g', name: 'G' }]);
  assert.deepEqual(readDockRecents('env-2', 'graph', store), []);
  assert.deepEqual(readDockRecents('env-1', 'notes', store), []);
});

test('dock open request: expires when the app never lists the file', () => {
  requestDockOpen('graph', 'g', 1000);
  assert.deepEqual(getDockOpenRequest(2000), { appId: 'graph', fileId: 'g', at: 1000 });
  assert.equal(getDockOpenRequest(1000 + 60_000), null);
  requestDockOpen('graph', 'g');
  clearDockOpenRequest();
  assert.equal(getDockOpenRequest(), null);
});
