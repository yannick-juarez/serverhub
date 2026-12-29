import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import SegmentedControl from '../src/ui/SegmentedControl';
import { getSegmentedShortcutIndex } from '../src/ui/segmented-shortcuts';

const event = {
  code: 'Digit2', defaultPrevented: false, isComposing: false, repeat: false,
  ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
};

test('selects by physical key position rather than the character or option value', () => {
  for (const [code, key, index] of [['Digit1', '&', 0], ['Digit2', 'é', 1], ['Digit6', '-', 5], ['Numpad3', '3', 2]] as const) {
    assert.equal(getSegmentedShortcutIndex({ ...event, code, ...{ key } }), index);
  }
  for (const code of ['Digit0', 'Digit7', 'KeyA', 'ArrowRight']) {
    assert.equal(getSegmentedShortcutIndex({ ...event, code }), null);
  }
});

test('does not intercept modifiers, composing text, repeats or handled events', () => {
  for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey', 'isComposing', 'repeat', 'defaultPrevented']) {
    assert.equal(getSegmentedShortcutIndex({ ...event, [flag]: true }), null, flag);
  }
});

test('number hints and shortcut metadata require explicit opt-in and keep disabled option positions', () => {
  const props = {
    label: 'Filter', value: 'all', onChange: () => {},
    options: [{ value: 'all', label: 'All' }, { value: 'paused', label: 'Paused', disabled: true }, { value: 'active', label: 'Active' }],
  };
  const defaultMarkup = renderToStaticMarkup(createElement(SegmentedControl, props));
  assert.ok(!defaultMarkup.includes('<kbd'));
  assert.ok(!defaultMarkup.includes('aria-keyshortcuts'));
  const markup = renderToStaticMarkup(createElement(SegmentedControl, { ...props, keyboardShortcuts: true }));
  assert.ok(markup.includes('aria-keyshortcuts="1"'));
  assert.ok(!markup.includes('aria-keyshortcuts="2"'));
  assert.ok(markup.includes('aria-keyshortcuts="3"'));
});
