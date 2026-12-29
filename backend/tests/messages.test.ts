import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import type { WorkspaceChannel, WorkspaceDirectConversation, WorkspaceGroupConversation, WorkspaceMessage, WorkspaceMessagingState } from '../src/modules/messages/messages.service';

const originalCwd = process.cwd();
const directory = mkdtempSync(path.join(tmpdir(), 'serverhub-messages-test-'));
process.chdir(directory);
let server: Server;
let origin: string;
let secret: string;
let environmentId: string;
let ownerId: string;
let aliceId: string;
let outsiderId: string;
let closeDb: () => void;
let getDb: typeof import('../src/modules/storage/db').getDb;

const token = (username: string) => jwt.sign({ username, is_admin: false }, secret);

before(async () => {
  const { messagesRouter } = await import('../src/modules/messages/messages.routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  ({ closeDb, getDb } = await import('../src/modules/storage/db'));
  secret = config.jwt.secret;
  environments.getPrimaryEnvironmentId();
  ownerId = (await createUser('owner', 'password', 'none')).user_id;
  aliceId = (await createUser('alice', 'password', 'none')).user_id;
  await createUser('bob', 'password', 'none');
  outsiderId = (await createUser('outsider', 'password', 'none')).user_id;
  const actor = { username: 'owner', is_admin: false };
  environmentId = environments.createEnvironment(actor, {
    name: 'Messages test', description: '', color: '#000000', banner: null, apps: null,
  }).id;
  environments.addMember(actor, environmentId, 'alice', 'member');
  environments.addMember(actor, environmentId, 'bob', 'member');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api/messages', messagesRouter);
  app.use(errorHandler);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/messages/workspaces/${environmentId}`;
  (await import('../src/middleware/websocket')).setupWebSocketServer(server);
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(directory, { recursive: true, force: true });
});

async function request<T>(username: string, route: string, method = 'GET', body?: unknown, expected = 200): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token(username)}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { success: boolean; data: T; error?: string };
  assert.equal(response.status, expected, JSON.stringify(payload));
  return payload.data;
}

test('self direct messages and single-member groups survive reads and reloads', async () => {
  const direct = await request<WorkspaceDirectConversation>('owner', '/direct-conversations', 'POST', { participant_user_id: ownerId }, 201);
  const duplicate = await request<WorkspaceDirectConversation>('owner', '/direct-conversations', 'POST', { participant_user_id: ownerId }, 201);
  assert.equal(duplicate.direct_id, direct.direct_id);
  assert.equal(direct.other_user_id, ownerId);
  const group = await request<WorkspaceGroupConversation>('owner', '/groups', 'POST', { name: 'Solo', member_user_ids: [] }, 201);
  assert.deepEqual(group.member_user_ids, [ownerId]);
  await request('owner', `/conversations/direct/${direct.direct_id}/messages`, 'POST', { content: 'Note to self' }, 201);
  await request('owner', `/conversations/direct/${direct.direct_id}/read`, 'POST');
  await request('owner', `/conversations/group/${group.group_id}/messages`, 'POST', { content: 'Group note' }, 201);
  closeDb();
  const state = await request<WorkspaceMessagingState>('owner', '/state');
  assert.equal(state.messages_by_conversation[`direct:${direct.direct_id}`][0].content, 'Note to self');
  assert.equal(state.messages_by_conversation[`group:${group.group_id}`][0].content, 'Group note');
  const otherState = await request<WorkspaceMessagingState>('bob', '/state');
  assert.ok(!otherState.direct_conversations.some((item) => item.direct_id === direct.direct_id));
  assert.ok(!otherState.group_conversations.some((item) => item.group_id === group.group_id));
});

test('attachments persist, remain private, and are deleted with their conversation', async () => {
  const direct = await request<WorkspaceDirectConversation>('owner', '/direct-conversations', 'POST', { participant_user_id: aliceId }, 201);
  const route = `/conversations/direct/${direct.direct_id}/messages`;
  const message = await request<WorkspaceMessage>('owner', route, 'POST', {
    content: '',
    attachments: [
      { name: 'test.txt', content_type: 'text/plain', data: Buffer.from('Hello').toString('base64') },
      { name: 'image.png', content_type: 'image/png', data: Buffer.from('image bytes').toString('base64') },
      { name: 'empty.txt', content_type: 'text/plain', data: '' },
    ],
  }, 201);
  assert.equal(message.attachments.length, 3);
  assert.equal(message.content, '');
  const attachmentId = message.attachments[0].attachment_id;
  closeDb();
  const state = await request<WorkspaceMessagingState>('alice', '/state');
  assert.deepEqual(state.messages_by_conversation[`direct:${direct.direct_id}`][0].attachments, message.attachments);
  const response = await fetch(`${origin}/attachments/${attachmentId}`, { headers: { Authorization: `Bearer ${token('alice')}` } });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'Hello');
  assert.match(response.headers.get('content-disposition') ?? '', /attachment/);
  const empty = await fetch(`${origin}/attachments/${message.attachments[2].attachment_id}`, { headers: { Authorization: `Bearer ${token('alice')}` } });
  assert.equal(empty.status, 200);
  assert.equal((await empty.arrayBuffer()).byteLength, 0);
  await request('bob', `/attachments/${attachmentId}`, 'GET', undefined, 404);
  await request('outsider', `/attachments/${attachmentId}`, 'GET', undefined, 403);
  await request('bob', route, 'POST', { content: 'not allowed' }, 400);
  await request('bob', route, 'POST', { content: '', attachments: [{ name: 'private.txt', content_type: 'text/plain', data: 'eA==' }] }, 400);
  assert.equal((getDb().prepare('SELECT COUNT(*) AS count FROM message_attachments').get() as { count: number }).count, 3);
  await request('owner', route, 'POST', { content: '', attachments: [{ name: 'bad', content_type: 'text/plain', data: 'invalid!' }] }, 400);
  await request('owner', route, 'POST', { content: '', attachments: [{ name: 'big', content_type: 'text/plain', data: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64') }] }, 400);
  await request('owner', `/direct-conversations/${direct.direct_id}`, 'DELETE');
  await request('alice', `/attachments/${attachmentId}`, 'GET', undefined, 404);
  assert.equal((getDb().prepare('SELECT COUNT(*) AS count FROM message_attachments WHERE attachment_id = ?').get(attachmentId) as { count: number }).count, 0);
});

test('private message events reach only conversation participants', async () => {
  const direct = await request<WorkspaceDirectConversation>('owner', '/direct-conversations', 'POST', { participant_user_id: aliceId }, 201);
  const wsOrigin = origin.replace('http:', 'ws:').replace(`/workspaces/${environmentId}`, '/ws');
  const clients = ['owner', 'alice', 'bob'].map((username) => new WebSocket(`${wsOrigin}?workspace=${environmentId}&token=${token(username)}`));
  try {
    await Promise.all(clients.map((client) => new Promise<void>((resolve, reject) => {
      client.once('open', resolve);
      client.once('error', reject);
    })));
    const messages: string[][] = clients.map(() => []);
    clients.forEach((client, index) => client.on('message', (data) => messages[index].push(data.toString())));
    await request('owner', `/conversations/direct/${direct.direct_id}/messages`, 'POST', { content: 'Private' }, 201);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(messages[0].length, 1);
    assert.equal(messages[1].length, 1);
    assert.equal(messages[2].length, 0);
  } finally {
    await Promise.all(clients.map((client) => new Promise<void>((resolve) => {
      if (client.readyState === WebSocket.CLOSED) return resolve();
      client.once('close', () => resolve());
      client.close();
    })));
  }
});

test('channel names preserve case, spaces and optional leading hashes across creation and edits', async () => {
  const channel = await request<WorkspaceChannel>('owner', '/channels', 'POST', { name: '  Équipe Projet  ' }, 201);
  assert.equal(channel.name, 'Équipe Projet');
  await request('owner', '/channels', 'POST', { name: 'équipe projet' }, 400);
  const hashChannel = await request<WorkspaceChannel>('owner', '/channels', 'POST', { name: '#Équipe Projet' }, 201);
  assert.equal(hashChannel.name, '#Équipe Projet');
  await request('owner', `/channels/${channel.channel_id}`, 'PATCH', { name: ' #équipe projet ' }, 400);
  const updated = await request<WorkspaceChannel>('owner', `/channels/${channel.channel_id}`, 'PATCH', { name: '  #Projet Principal  ' });
  assert.equal(updated.name, '#Projet Principal');
  await request('owner', '/channels', 'POST', { name: '   ' }, 400);
  await request('owner', `/channels/${channel.channel_id}`, 'PATCH', { name: '   ' }, 400);
  closeDb();
  const state = await request<WorkspaceMessagingState>('owner', '/state');
  assert.equal(state.channels.find((item) => item.channel_id === channel.channel_id)?.name, '#Projet Principal');
  assert.equal(state.channels.find((item) => item.channel_id === hashChannel.channel_id)?.name, '#Équipe Projet');
});

test('private channels restrict access and allow adding environment members with shared color', async () => {
  const channel = await request<WorkspaceChannel>('owner', '/channels', 'POST', {
    name: 'private-test', visibility: 'private', color: '#123456', member_user_ids: [aliceId],
  }, 201);
  assert.equal(channel.visibility, 'private');
  assert.equal(channel.color, '#123456');
  assert.deepEqual(new Set(channel.member_user_ids), new Set([ownerId, aliceId]));
  const message = await request<WorkspaceMessage>('owner', `/conversations/channel/${channel.channel_id}/messages`, 'POST', {
    content: 'secret', attachments: [{ name: 'secret.txt', content_type: 'text/plain', data: 'eA==' }],
  }, 201);
  let state = await request<WorkspaceMessagingState>('bob', '/state');
  assert.ok(!state.channels.some((item) => item.channel_id === channel.channel_id));
  assert.equal(state.messages_by_conversation[`channel:${channel.channel_id}`], undefined);
  await request('bob', `/attachments/${message.attachments[0].attachment_id}`, 'GET', undefined, 404);
  await request('bob', `/conversations/channel/${channel.channel_id}/messages`, 'POST', { content: 'forbidden' }, 400);
  await request('bob', `/channels/${channel.channel_id}/messages`, 'POST', { content: 'forbidden' }, 400);
  await request('bob', `/conversations/channel/${channel.channel_id}/read`, 'POST', undefined, 400);
  await request('bob', `/channels/${channel.channel_id}`, 'PATCH', { name: 'private-test', color: '#ffffff' }, 400);
  await request('bob', `/channels/${channel.channel_id}`, 'DELETE', undefined, 400);
  await request('owner', `/channels/${channel.channel_id}`, 'PATCH', {
    name: 'private-test', color: '#abcdef', member_user_ids: [outsiderId],
  }, 400);
  state = await request<WorkspaceMessagingState>('bob', '/state');
  assert.ok(!state.channels.some((item) => item.channel_id === channel.channel_id));
  const bob = state.users.find((user) => user.username === 'bob');
  assert.ok(bob);
  await request('alice', `/channels/${channel.channel_id}`, 'PATCH', {
    name: 'private-test', description: 'Updated', color: '#abcdef', member_user_ids: [bob.user_id],
  });
  closeDb();
  state = await request<WorkspaceMessagingState>('bob', '/state');
  const restored = state.channels.find((item) => item.channel_id === channel.channel_id);
  assert.equal(restored?.color, '#abcdef');
  assert.equal(restored?.visibility, 'private');
  assert.equal(state.messages_by_conversation[`channel:${channel.channel_id}`][0].content, 'secret');
});

test('group additions and colors persist and reject users outside the environment', async () => {
  const group = await request<WorkspaceGroupConversation>('owner', '/groups', 'POST', { name: 'Team', member_user_ids: [], color: '#123abc' }, 201);
  await request('owner', `/groups/${group.group_id}`, 'PATCH', {
    name: 'Team', description: '', color: '#123abc', member_user_ids: [outsiderId],
  }, 400);
  await request('owner', `/groups/${group.group_id}`, 'PATCH', {
    name: 'Team', description: '', color: '#aabbcc', member_user_ids: [aliceId],
  });
  closeDb();
  const state = await request<WorkspaceMessagingState>('alice', '/state');
  const restored = state.group_conversations.find((item) => item.group_id === group.group_id);
  assert.equal(restored?.color, '#aabbcc');
  assert.deepEqual(new Set(restored?.member_user_ids), new Set([ownerId, aliceId]));
  await request('bob', `/groups/${group.group_id}`, 'PATCH', { name: 'Team', description: '' }, 400);
});

test('private channel websocket events do not reach nonmembers', async () => {
  const channel = await request<WorkspaceChannel>('owner', '/channels', 'POST', {
    name: 'private-ws', visibility: 'private', member_user_ids: [aliceId],
  }, 201);
  const wsOrigin = origin.replace('http:', 'ws:').replace(`/workspaces/${environmentId}`, '/ws');
  const clients = ['owner', 'alice', 'bob'].map((username) => new WebSocket(`${wsOrigin}?workspace=${environmentId}&token=${token(username)}`));
  try {
    await Promise.all(clients.map((client) => new Promise<void>((resolve, reject) => {
      client.once('open', resolve); client.once('error', reject);
    })));
    const events: string[][] = clients.map(() => []);
    clients.forEach((client, index) => client.on('message', (data) => events[index].push(data.toString())));
    await request('owner', `/conversations/channel/${channel.channel_id}/messages`, 'POST', { content: 'secret event' }, 201);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(events[0].length, 1);
    assert.equal(events[1].length, 1);
    assert.equal(events[2].length, 0);
    const state = await request<WorkspaceMessagingState>('owner', '/state');
    const bob = state.users.find((user) => user.username === 'bob');
    assert.ok(bob);
    await request('owner', `/channels/${channel.channel_id}`, 'PATCH', {
      name: channel.name, description: channel.description, member_user_ids: [bob.user_id],
    });
    await request('owner', `/conversations/channel/${channel.channel_id}/messages`, 'POST', { content: 'Now for Bob' }, 201);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const bobEvents = events[2].map((event) => JSON.parse(event) as { type: string; payload: { kind?: string; content?: string } });
    assert.ok(bobEvents.some((event) => event.type === 'notification' && event.payload.kind === 'conversations_changed'));
    assert.ok(bobEvents.some((event) => event.type === 'message' && event.payload.content === 'Now for Bob'));
  } finally {
    await Promise.all(clients.map((client) => new Promise<void>((resolve) => {
      if (client.readyState === WebSocket.CLOSED) return resolve();
      client.once('close', () => resolve()); client.close();
    })));
  }
});

test('a connected user loses channel events when removed from the environment', async () => {
  const channel = await request<WorkspaceChannel>('owner', '/channels', 'POST', { name: 'public-ws' }, 201);
  const wsOrigin = origin.replace('http:', 'ws:').replace(`/workspaces/${environmentId}`, '/ws');
  // Before the socket: waiting in between would miss its "open" event.
  const environments = await import('../src/modules/environments/environments.service');
  const client = new WebSocket(`${wsOrigin}?workspace=${environmentId}&token=${token('alice')}`);
  const actor = { username: 'owner', is_admin: false };
  try {
    await new Promise<void>((resolve, reject) => { client.once('open', resolve); client.once('error', reject); });
    const messages: string[] = [];
    client.on('message', (data) => messages.push(data.toString()));
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('initial message not delivered')), 2000);
      client.once('message', () => { clearTimeout(timer); resolve(); });
    });
    await request('owner', `/conversations/channel/${channel.channel_id}/messages`, 'POST', { content: 'Before removal' }, 201);
    await ready;
    messages.length = 0;
    const closed = new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('revoked socket not closed')), 2000);
      client.once('close', (code) => { clearTimeout(timer); resolve(code); });
    });
    environments.removeMember(actor, environmentId, aliceId);
    await request('owner', `/conversations/channel/${channel.channel_id}/messages`, 'POST', { content: 'Not for Alice' }, 201);
    assert.equal(await closed, 1008);
    assert.deepEqual(messages, []);
  } finally {
    if (client.readyState !== WebSocket.CLOSED) client.close();
    const { getMemberUserIds } = environments;
    if (!getMemberUserIds(environmentId).has(aliceId)) environments.addMember(actor, environmentId, 'alice', 'member');
  }
});

test('deleting an environment removes its attachment data', async () => {
  const direct = await request<WorkspaceDirectConversation>('owner', '/direct-conversations', 'POST', { participant_user_id: ownerId }, 201);
  const message = await request<WorkspaceMessage>('owner', `/conversations/direct/${direct.direct_id}/messages`, 'POST', {
    content: '', attachments: [{ name: 'note.txt', content_type: 'text/plain', data: 'eA==' }],
  }, 201);
  const { deleteEnvironment } = await import('../src/modules/environments/environments.service');
  deleteEnvironment({ username: 'owner', is_admin: false }, environmentId);
  assert.equal((getDb().prepare('SELECT COUNT(*) AS count FROM message_attachments WHERE attachment_id = ?')
    .get(message.attachments[0].attachment_id) as { count: number }).count, 0);
});
