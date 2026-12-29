import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleMenuShortcut } from '../src/components/Header/menuShortcuts';
import type { MenuConfig } from '../src/menus/MenuConfig';

function keyEvent(overrides: Partial<Parameters<typeof handleMenuShortcut>[0]> = {}) {
  return {
    key: 'i', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
    isComposing: false, repeat: false, defaultPrevented: false,
    composedPath: () => [],
    preventDefault() { this.defaultPrevented = true; },
    ...overrides,
  };
}
test('Ctrl+I and Cmd+I open the enabled import action once', () => {
  let count = 0;
  const menus: MenuConfig[] = [{ label: 'File', items: [{ name: 'Import', shortcut: 'Ctrl+I', action: () => { count++; } }] }];
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
    const event = keyEvent(modifier);
    handleMenuShortcut(event, menus);
    assert.equal(event.defaultPrevented, true);
  }
  const repeated = keyEvent({ ctrlKey: true, repeat: true });
  handleMenuShortcut(repeated, menus);
  assert.equal(repeated.defaultPrevented, true);
  assert.equal(count, 2);
});
test('disabled or absent imports and other key combinations do not intercept Ctrl+I', () => {
  let count = 0;
  const menus: MenuConfig[] = [{ label: 'File', items: [{ name: 'Import', shortcut: 'Ctrl+I', disabled: true, action: () => { count++; } }] }];
  for (const event of [keyEvent({ ctrlKey: true }), keyEvent({ metaKey: true }), keyEvent({ ctrlKey: true, shiftKey: true }),
    keyEvent(), keyEvent({ ctrlKey: true, altKey: true }), keyEvent({ ctrlKey: true, isComposing: true })]) {
    handleMenuShortcut(event, menus);
    assert.equal(event.defaultPrevented, false);
  }
  const absent = keyEvent({ ctrlKey: true });
  handleMenuShortcut(absent, []);
  assert.equal(absent.defaultPrevented, false);
  assert.equal(count, 0);
});
test('existing New and Refresh shortcuts still dispatch', () => {
  const actions: string[] = [];
  const menus: MenuConfig[] = [{ label: 'File', items: [
    { name: 'New', shortcut: 'Ctrl+N', action: () => actions.push('new') },
    { name: 'New event', shortcut: 'Ctrl+Shift+N', action: () => actions.push('event') },
    { name: 'Refresh', shortcut: 'R', action: () => actions.push('refresh') },
  ] }];
  for (const event of [keyEvent({ key: 'n', metaKey: true }), keyEvent({ key: 'n', ctrlKey: true, shiftKey: true }), keyEvent({ key: 'r' })]) {
    handleMenuShortcut(event, menus);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(actions, ['new', 'event', 'refresh']);
});
test('Planning creation shortcuts dispatch distinct actions, including Shift+N', () => {
  const actions: string[] = [];
  const menus: MenuConfig[] = [{ label: 'File', items: [
    { name: 'Task', shortcut: 'N', action: () => actions.push('task') },
    { name: 'Event', shortcut: 'Ctrl+N', action: () => actions.push('event') },
    { name: 'Calendar', shortcut: 'Shift+N', action: () => actions.push('calendar') },
    { name: 'Mask', shortcut: 'Ctrl+Shift+N', action: () => actions.push('mask') },
  ] }];
  for (const modifiers of [{}, { ctrlKey: true }, { shiftKey: true }, { ctrlKey: true, shiftKey: true },
    { metaKey: true }, { metaKey: true, shiftKey: true }]) {
    const event = keyEvent({ key: 'N', ...modifiers });
    handleMenuShortcut(event, menus);
    assert.equal(event.defaultPrevented, true);
  }
  assert.deepEqual(actions, ['task', 'event', 'calendar', 'mask', 'event', 'mask']);
});
test('Shift+N respects disabled actions, repeat and unmatched menus', () => {
  let count = 0;
  const item = { name: 'Calendar', shortcut: 'Shift+N', action: () => { count++; } };
  for (const [event, items] of [
    [keyEvent({ key: 'N', shiftKey: true }), [{ ...item, disabled: true }]],
    [keyEvent({ key: 'N', shiftKey: true }), []],
    [keyEvent({ key: 'N', shiftKey: true, altKey: true }), [item]],
    [keyEvent({ key: 'N', shiftKey: true, isComposing: true }), [item]],
  ] as const) {
    handleMenuShortcut(event, [{ label: 'File', items: [...items] }]);
    assert.equal(event.defaultPrevented, false);
  }
  const repeated = keyEvent({ key: 'N', shiftKey: true, repeat: true });
  handleMenuShortcut(repeated, [{ label: 'File', items: [item] }]);
  assert.equal(repeated.defaultPrevented, true);
  assert.equal(count, 0);
});
test('G alone runs its menu action, Ctrl+G is left to the browser', () => {
  let count = 0;
  const menus: MenuConfig[] = [{ label: 'Board', items: [{ name: 'Generate to planning', shortcut: 'G', action: () => { count++; } }] }];
  handleMenuShortcut(keyEvent({ key: 'g' }), menus);
  const modified = keyEvent({ key: 'g', ctrlKey: true });
  handleMenuShortcut(modified, menus);
  assert.equal(modified.defaultPrevented, false);
  assert.equal(count, 1);
});
