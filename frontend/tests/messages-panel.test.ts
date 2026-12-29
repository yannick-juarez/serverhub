import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import RightPanel from '../src/apps/messages/components/RightPanel';

const props = {
  show: true,
  onClose: () => {},
  activeMode: 'group' as const,
  activeTitle: 'Team',
  activeUnread: 0,
  members: [],
  conversationMembers: [],
  selectedProfile: null,
  avatarTones: [],
  onOpenProfile: () => {},
  onStartDirectMessage: () => {},
  onEditConversation: () => {},
  editForm: createElement('form', { 'aria-label': 'Edit group' }, 'Editor fields'),
};

test('conversation details do not include the edit form', () => {
  const html = renderToStaticMarkup(createElement(RightPanel, { ...props, tab: 'conversation' }));
  assert.match(html, /Conversation Details/);
  assert.match(html, /Quick actions/);
  assert.match(html, /Edit group/);
  assert.doesNotMatch(html, /<form/);
});

test('editing replaces details instead of mixing both panels', () => {
  const html = renderToStaticMarkup(createElement(RightPanel, { ...props, tab: 'edit' }));
  assert.match(html, /Edit Group/);
  assert.match(html, /<form/);
  assert.doesNotMatch(html, /Conversation Details|Quick actions|Participants/);
});
