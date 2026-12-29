import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { UserAvatar, UserRow } from '../src/ui/Users';
import { UserAvatarShapeContext } from '../src/ui/userAvatarContext';

test('contact avatar shape is scoped and applies to rows and large photos', () => {
  const row = createElement(UserRow, { name: 'Test', kind: 'person', onClick: () => {} });
  const avatar = createElement(UserAvatar, { name: 'Test', photo: 'data:image/png;base64,abc', size: 'xl' });
  const round = renderToStaticMarkup(createElement(UserAvatarShapeContext.Provider, { value: 'round' }, row, avatar));
  assert.equal((round.match(/rounded-full/g) ?? []).length, 2);
  assert.ok(round.includes('object-cover'));
  const square = renderToStaticMarkup(row);
  assert.ok(!square.includes('rounded-full'));
});

test('graph photos wait for their row to be in view in lists; the details ask a larger one', () => {
  const photo = '/api/graph-photos/a.b';
  const list = renderToStaticMarkup(createElement(UserRow, { name: 'Test', photo, kind: 'person', onClick: () => {} }));
  assert.ok(!list.includes('<img'));
  assert.ok(renderToStaticMarkup(createElement(UserAvatar, { name: 'Test', photo, size: 'xl' })).includes(`src="${photo}?w=512"`));
});
