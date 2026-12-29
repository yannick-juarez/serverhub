import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_DISPLAY_SETTINGS, formatDisplayClock, getDisplaySettings, type ClockFormat, type ShortcutVisibility } from '../src/core/displaySettings.ts';
import { DisplaySettingsContext } from '../src/core/displaySettingsContext';
import ShortcutKey from '../src/ui/ShortcutKey';

test('formats each date style with and without seconds', () => {
  const now = new Date(2026, 11, 4, 18, 18, 40);
  const cases: [ClockFormat, string][] = [
    ['compact', 'Fri. 4 dec. 18:18:40'],
    ['compact-no-seconds', 'Fri. 4 dec. 18:18'],
    ['numeric', '04/12/2026 18:18:40'],
    ['numeric-no-seconds', '04/12/2026 18:18'],
    ['long', 'Friday 4 December 2026 18:18:40'],
    ['long-no-seconds', 'Friday 4 December 2026 18:18'],
  ];

  for (const [format, expected] of cases) {
    assert.equal(formatDisplayClock(now, format), expected);
    assert.equal(getDisplaySettings({ displaySettings: { clockFormat: format } }).clockFormat, format);
  }
});

test('omits seconds at midnight without losing the minute padding', () => {
  assert.equal(formatDisplayClock(new Date(2027, 0, 1, 0, 0, 0), 'numeric-no-seconds'), '01/01/2027 00:00');
});

test('normalizes shortcut visibility while preserving existing clock preferences', () => {
  for (const shortcutVisibility of ['always', 'never', 'alt']) {
    const settings = getDisplaySettings({
      displaySettings: { shortcutVisibility, clockVisibility: 'fullscreen', clockFormat: 'numeric' },
    });
    assert.equal(settings.shortcutVisibility, shortcutVisibility);
    assert.equal(settings.clockVisibility, 'fullscreen');
    assert.equal(settings.clockFormat, 'numeric');
  }
});

test('keeps shortcut hints visible for legacy or invalid display preferences', () => {
  for (const preferences of [null, {}, { displaySettings: { clockFormat: 'long' } },
    { displaySettings: { shortcutVisibility: 'invalid' } }]) {
    assert.equal(getDisplaySettings(preferences).shortcutVisibility, 'always');
  }
});

test('shared shortcut hints follow visibility and Alt without hiding the button label', () => {
  const cases: [ShortcutVisibility, boolean, boolean][] = [
    ['always', false, true], ['always', true, true],
    ['never', false, false], ['never', true, false],
    ['alt', false, false], ['alt', true, true],
  ];
  for (const [shortcutVisibility, altPressed, visible] of cases) {
    const markup = renderToStaticMarkup(createElement(DisplaySettingsContext.Provider, {
      value: { settings: { ...DEFAULT_DISPLAY_SETTINGS, shortcutVisibility }, altPressed },
    }, createElement('button', { 'aria-keyshortcuts': 'Enter' }, 'Save',
      createElement(ShortcutKey, null, 'Enter'))));
    assert.equal(markup.includes('<kbd'), visible, `${shortcutVisibility}, Alt=${altPressed}`);
    assert.ok(markup.includes('Save'));
    assert.ok(markup.includes('aria-keyshortcuts="Enter"'));
  }
});
