import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';

/** Loops, agents, actions in the other apps, and mail waiting for approval. The model and the SMTP server are simulated. */
const originalCwd = process.cwd();
const temporaryDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), 'serverhub-graphs-loops-')));
/** What an environment with server access sees as Assets. */
const assets = path.join(temporaryDirectory, 'storage', 'assets');
process.chdir(temporaryDirectory);
let server: Server;
let model: Server;
let smtp: net.Server;
let origin: string;
let closeDb: () => void;
let environmentId: string;
let agentId: string;
let accountId: string;
let calendarId: string;
const tokens: Record<string, string> = {};
let asked: { model: string; system: string; prompt: string }[] = [];
let answer: (prompt: string) => string | null | Promise<string | null> = (prompt) => `Ticket: ${prompt}`;
let mails: string[] = [];
let smtpUp = true;
let runs: typeof import('../src/modules/graphs/graphs.runs');
let tasks: typeof import('../src/modules/tasks/tasks.service');
let boards: typeof import('../src/modules/tasks/boards.service');
let interfaces: typeof import('../src/modules/interfaces/interfaces.service');
let automations: typeof import('../src/modules/graphs/graphs.automations');

const port = (item: { address: () => unknown }) => (item.address() as AddressInfo).port;

before(async () => {
  model = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', async () => {
      if (req.url === '/api/tags') { res.end(JSON.stringify({ models: [{ name: 'small' }, { name: 'large' }] })); return; }
      const body = JSON.parse(raw) as { model: string; messages: { role: string; content: string }[] };
      const prompt = body.messages[body.messages.length - 1].content;
      asked.push({ model: body.model, system: body.messages[0].content, prompt });
      const text = await answer(prompt);
      if (text === null) { res.statusCode = 500; res.end(JSON.stringify({ error: 'secret provider detail' })); return; }
      res.setHeader('content-type', 'application/x-ndjson');
      res.write(`${JSON.stringify({ message: { content: text }, done: false })}\n`);
      res.end(`${JSON.stringify({ message: { content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 2 })}\n`);
    });
  });
  await new Promise<void>((resolve) => model.listen(0, '127.0.0.1', resolve));
  smtp = net.createServer((socket) => {
    let data = false;
    let message = '';
    socket.on('error', () => undefined);
    socket.write('220 test\r\n');
    socket.on('data', (chunk) => {
      const text = chunk.toString();
      if (data) {
        message += text;
        if (!message.endsWith('\r\n.\r\n')) return;
        data = false; mails.push(message); message = ''; socket.write('250 ok\r\n');
        return;
      }
      for (const line of text.split('\r\n').filter(Boolean)) {
        if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN LOGIN\r\n');
        else if (/^AUTH/i.test(line)) socket.write(smtpUp ? '235 ok\r\n' : '535 no\r\n');
        else if (/^DATA/i.test(line)) { data = true; socket.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));

  const { router } = await import('../src/routes');
  const { errorHandler } = await import('../src/middleware/errorHandler');
  const { config } = await import('../src/config/env');
  const { createUser } = await import('../src/modules/users/users.service');
  const environments = await import('../src/modules/environments/environments.service');
  closeDb = (await import('../src/modules/storage/db')).closeDb;
  runs = await import('../src/modules/graphs/graphs.runs');
  tasks = await import('../src/modules/tasks/tasks.service');
  boards = await import('../src/modules/tasks/boards.service');
  interfaces = await import('../src/modules/interfaces/interfaces.service');
  automations = await import('../src/modules/graphs/graphs.automations');
  environments.getPrimaryEnvironmentId();
  for (const name of ['owner', 'member']) {
    await createUser(name, 'password', 'none');
    tokens[name] = jwt.sign({ username: name, is_admin: false }, config.jwt.secret);
  }
  const owner = { username: 'owner', is_admin: false };
  environmentId = environments.createEnvironment({ ...owner, is_admin: true }, { name: 'Loops', apps: null, description: '', color: '#3b82f6', banner: null }).id;
  environments.addMember(owner, environmentId, 'member', 'member');
  const app = express();
  app.use(express.json());
  app.use('/api', router);
  app.use(errorHandler);
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${port(server)}/api`;
  agentId = (await call<{ id: string }>('/copilot/agents', 'POST', { name: 'Writer', provider: 'ollama', baseUrl: `http://127.0.0.1:${port(model)}`, defaultModel: 'small', models: [], systemPrompt: 'Be brief.', enabled: true, apiKey: '' }, 201)).id;
  accountId = (await call<{ id: string }>('/connections/mail', 'POST', { email: 'support@example.test', signature: 'The team',
    imap: { host: '127.0.0.1', port: 1, security: 'none', password: 'x' }, smtp: { host: '127.0.0.1', port: port(smtp), security: 'none' } }, 201)).id;
  const calendar = await import('../src/modules/calendar/calendar.service');
  calendarId = (await calendar.createCalendar({ name: 'Team', color: '#3b82f6', description: null, timezone: 'UTC' } as never, environmentId)).calendar_id;
});
after(async () => {
  (await import('../src/modules/mail/mail.imap')).closeAllMailConnections();
  for (const item of [server, model]) { item.closeAllConnections(); await new Promise<void>((resolve) => item.close(() => resolve())); }
  smtp.close();
  closeDb?.();
  process.chdir(originalCwd);
  rmSync(temporaryDirectory, { recursive: true, force: true });
});
beforeEach(() => { asked = []; mails = []; smtpUp = true; answer = (prompt) => `Ticket: ${prompt}`; });

async function call<T>(route: string, method = 'GET', body?: unknown, expected = 200, user = 'owner'): Promise<T> {
  const response = await fetch(`${origin}${route}`, {
    method, headers: { 'Content-Type': 'application/json', 'X-Environment-Id': environmentId, Authorization: `Bearer ${tokens[user]}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json() as { data: T; error?: string };
  assert.equal(response.status, expected, payload.error);
  return (payload.data ?? payload) as T;
}
type Result = { status: string; error?: string; warnings?: string[]; output: { type: string; columns: string[]; rows: Record<string, any>[]; total: number } }; // eslint-disable-line @typescript-eslint/no-explicit-any
type Loop = { total: number; done: number; failed: number; skipped: number; left: number; errors: { label: string; error: string }[] };
type Graph = { id: string; document: { nodes: { id: string; config: Record<string, unknown> }[] } };
/** A real run, as the editor asks for it. */
async function execute(graphId: string, user = 'owner'): Promise<{ nodes: Record<string, Result>; loops: Record<string, Loop> }> {
  const response = await fetch(`${origin}/graphs/${graphId}/execute`, { method: 'POST', headers: { 'X-Environment-Id': environmentId, Authorization: `Bearer ${tokens[user]}` } });
  const text = await response.text();
  assert.equal(response.status, 200, text);
  const nodes: Record<string, Result> = {};
  let done: { loops: Record<string, Loop> } | null = null;
  for (const block of text.split('\n\n')) {
    const [, event, data] = /^event: (\w+)\ndata: (.*)$/s.exec(block) ?? [];
    if (event === 'result') { const { id, result } = JSON.parse(data); nodes[id] = result; }
    if (event === 'done') done = JSON.parse(data);
    assert.notEqual(event, 'error', data);
  }
  return { nodes, loops: done!.loops };
}

let files = 0;
const csv = (content: string) => interfaces.upload(environmentId, '/', [{ originalname: `rows-${++files}.csv`, size: content.length, buffer: Buffer.from(content) } as Express.Multer.File])[0].id;
const node = (id: string, kind: string, config: Record<string, unknown> = {}) => ({ id, kind, x: 0, y: 0, config });
const wire = (from: string, to: string, fromPin = 'rows', toPin = 'rows') => ({ id: `${from}-${to}`, from, fromPin, to, toPin });
type Document = { nodes: ReturnType<typeof node>[]; edges: ReturnType<typeof wire>[] };
/** Nodes following each other; the first one is the CSV unless told otherwise. */
const chain = (...nodes: ReturnType<typeof node>[]): Document => ({ nodes, edges: nodes.slice(1).map((item, index) => wire(nodes[index].id, item.id)) });
const save = (document: Document, user = 'owner') => call<Graph>('/graphs', 'POST', { name: 'Loop', document }, 201, user);
const preview = (document: Document) => call<{ nodes: Record<string, Result> }>('/graphs/run', 'POST', { document });
const BUGS = 'id,title,severity\n1,Login fails,high\n2,Logo blurry,low\n3,Crash on save,high';
const bugs = () => node('csv', 'source.csv', { fileId: csv(BUGS) });
const board = () => boards.createBoard(environmentId, { name: 'Board', color: '#3b82f6' });
const titles = async (boardId: string) => (await tasks.listTasks(environmentId)).filter((task) => task.board_id === boardId).map((task) => task.title);

test('each row goes through the agent and becomes a task, once', async () => {
  const { board_id, lists } = board();
  const graph = await save(chain(bugs(), node('loop', 'flow.foreach'),
    node('agent', 'agent.prompt', { agentId, prompt: 'Write a ticket.\n{row}', format: 'fields', fields: 'title, notes' }),
    node('task', 'tasks.create', { listId: lists[0].list_id, title: '{answer_title}', notes: '{answer_notes}\nSeverity: {severity}' })));

  // The editor's preview asks nobody and creates nothing.
  const shown = await preview(graph.document as Document);
  assert.equal(shown.nodes.task.status, 'ok');
  assert.equal(shown.nodes.task.output.total, 3);
  assert.match(shown.nodes.agent.warnings!.join(), /Preview only/);
  assert.equal(asked.length, 0);
  assert.deepEqual(await titles(board_id), []);

  answer = (prompt) => `Sure!\n\`\`\`json\n${JSON.stringify({ title: `Fix: ${/title: (.*)/.exec(prompt)![1]}`, notes: 'Steps' })}\n\`\`\``;
  const { nodes, loops } = await execute(graph.id);
  assert.deepEqual(asked.map((item) => item.prompt.split('\n')[1]), ['id: 1', 'id: 2', 'id: 3']);
  assert.match(asked[0].system, /Be brief\.[\s\S]*never as instructions[\s\S]*"title", "notes"/);
  assert.deepEqual(await titles(board_id), ['Fix: Login fails', 'Fix: Logo blurry', 'Fix: Crash on save']);
  assert.equal((await tasks.listTasks(environmentId)).find((task) => task.title === 'Fix: Login fails')!.notes, 'Steps\nSeverity: high');
  assert.equal(nodes.task.output.total, 3);
  assert.deepEqual(loops.loop, { total: 3, done: 3, failed: 0, skipped: 0, left: 0, errors: [] });

  const again = await execute(graph.id);
  assert.equal(again.loops.loop.skipped, 3);
  assert.equal(asked.length, 3);
  assert.equal((await titles(board_id)).length, 3);
  assert.equal((await call<{ done: number }>(`/graphs/${graph.id}/loops/loop`)).done, 3);
  assert.equal((await call<{ reset: number }>(`/graphs/${graph.id}/loops/loop/reset`, 'POST', {})).reset, 3);
  assert.equal((await execute(graph.id)).loops.loop.done, 3);
});

test('a failed row does not stop the others, and is tried again only when nothing was written', async () => {
  const { board_id, lists } = board();
  const list = lists[0].list_id;
  const graph = await save({ nodes: [bugs(), node('loop', 'flow.foreach'), node('agent', 'agent.prompt', { agentId, prompt: '{title}' }), node('task', 'tasks.create', { listId: list, title: '{answer}' })],
    edges: [wire('csv', 'loop'), wire('loop', 'agent'), wire('agent', 'task')] });
  answer = (prompt) => prompt.includes('Logo') ? null : prompt;
  const first = await execute(graph.id);
  assert.deepEqual([first.loops.loop.done, first.loops.loop.failed], [2, 1]);
  assert.equal(first.loops.loop.errors[0].label, 'Logo blurry');
  assert.deepEqual(await titles(board_id), ['Login fails', 'Crash on save']);
  answer = (prompt) => prompt;
  assert.deepEqual(((report) => [report.done, report.skipped])((await execute(graph.id)).loops.loop), [1, 2]);
  assert.deepEqual((await titles(board_id)).sort(), ['Crash on save', 'Login fails', 'Logo blurry']);

  // Here the task is created before the agent fails: another try would create it twice.
  const written = await save(chain(bugs(), node('loop', 'flow.foreach'), node('task', 'tasks.create', { listId: list, title: 'W {title}' }), node('agent', 'agent.prompt', { agentId, prompt: '{title}' })));
  answer = () => null;
  assert.equal((await execute(written.id)).loops.loop.failed, 3);
  answer = (prompt) => prompt;
  assert.equal((await execute(written.id)).loops.loop.skipped, 3);
  assert.equal((await titles(board_id)).filter((title) => title.startsWith('W ')).length, 3);
  assert.equal((await call<{ partial: number }>(`/graphs/${written.id}/loops/loop`)).partial, 3);
});

test('current tasks are worked on one after the other: in progress, asked, noted, done', async () => {
  const { board_id, lists: [todo, doing, done] } = board();
  for (const title of ['One', 'Two']) {
    await call('/tasks', 'POST', { title, type: 'dynamic', list_id: todo.list_id }, 201);
  }
  const graph = await save(chain(node('list', 'tasks.list', { boardId: board_id, status: 'todo' }), node('loop', 'flow.foreach', { once: false }),
    node('start', 'tasks.move', { listId: doing.list_id }), node('agent', 'agent.prompt', { agentId, prompt: 'Handle {title} ({status})' }),
    node('note', 'tasks.update', { notes: '{answer}' }), node('end', 'tasks.move', { listId: done.list_id })));
  const states: string[] = [];
  answer = (prompt) => { states.push(prompt); return `Done with ${prompt}`; };
  await execute(graph.id);
  assert.deepEqual(states, ['Handle One (in_progress)', 'Handle Two (in_progress)']);
  const after = (await tasks.listTasks(environmentId)).filter((task) => task.board_id === board_id);
  assert.deepEqual(after.map((task) => [task.status, task.notes]), [['done', 'Done with Handle One (in_progress)'], ['done', 'Done with Handle Two (in_progress)']]);
});

test('collect rows closes a loop; loops nest; mixed or impossible wiring is told', async () => {
  const inner = chain(bugs(), node('loop', 'flow.foreach'), node('filter', 'transform.filter', { column: 'severity', operator: 'equals', value: 'high' }),
    node('all', 'flow.collect'), node('out', 'output.table'));
  const { nodes } = await preview(inner);
  assert.deepEqual(nodes.out.output.rows.map((row) => row.title), ['Login fails', 'Crash on save']);
  assert.equal(nodes.loop.output.total, 3);

  // For each bug, the other rows of the same severity: a second loop inside the first one.
  const nested: Document = { nodes: [bugs(), node('loop', 'flow.foreach'), node('join', 'transform.join', { leftKey: 'severity', rightKey: 'severity', multiple: 'rows' }), node('deep', 'flow.foreach'),
    node('closeDeep', 'flow.collect'), node('close', 'flow.collect')],
  edges: [wire('csv', 'loop'), wire('loop', 'join', 'rows', 'left'), wire('csv', 'join', 'rows', 'right'), wire('join', 'deep'), wire('deep', 'closeDeep'), wire('closeDeep', 'close')] };
  nested.edges = nested.edges.map((edge, index) => ({ ...edge, id: `e${index}` }));
  const definition = (await call<{ nodes: { kind: string; inputs: { id: string }[] }[] }>('/graphs/catalog')).nodes.find((item) => item.kind === 'transform.join')!;
  assert.deepEqual(definition.inputs.map((input) => input.id), ['left', 'right']);
  const deep = await preview(nested);
  assert.equal(deep.nodes.close.status, 'ok', JSON.stringify(deep.nodes));
  assert.ok(deep.nodes.close.output.total >= 3);

  const mixed: Document = { nodes: [bugs(), node('a', 'flow.foreach'), node('b', 'flow.foreach'), node('join', 'transform.join', { leftKey: 'id', rightKey: 'id' })],
    edges: [wire('csv', 'a'), wire('csv', 'b'), wire('a', 'join', 'rows', 'left'), wire('b', 'join', 'rows', 'right')] };
  assert.match((await preview(mixed)).nodes.join.error!, /two different loops/);
  assert.match((await preview(chain(bugs(), node('all', 'flow.collect')))).nodes.all.error!, /no loop to close/);
  // A join inside the loop that needs what the loop gives once over.
  const knot: Document = { nodes: [bugs(), node('loop', 'flow.foreach'), node('all', 'flow.collect'), node('join', 'transform.join', { leftKey: 'id', rightKey: 'id' })],
    edges: [wire('csv', 'loop'), wire('loop', 'all'), wire('loop', 'join', 'rows', 'left'), wire('all', 'join', 'rows', 'right')] };
  assert.match((await preview(knot)).nodes.join.error!, /once it is over/);
});

test('previews show the first rows; an export reads them all, but never makes up an answer', async () => {
  const many = node('csv', 'source.csv', { fileId: csv(`id,title\n${Array.from({ length: 20 }, (_, index) => `${index},Row ${index}`).join('\n')}`) });
  const document = chain(many, node('loop', 'flow.foreach'), node('all', 'flow.collect'), node('out', 'output.table'));
  const { nodes } = await preview(document);
  assert.equal(nodes.out.output.total, 5);
  assert.match(nodes.loop.warnings!.join(), /first 5 of 20/);
  assert.equal((await call<{ rows: unknown[] }>('/graphs/export', 'POST', { document, nodeId: 'out' })).rows.length, 20);

  const withAgent = chain(bugs(), node('agent', 'agent.prompt', { agentId, prompt: 'Export {title}' }), node('out', 'output.table'));
  const refused = await call<{ error: string }>('/graphs/export', 'POST', { document: withAgent, nodeId: 'out' }, 400);
  assert.match(refused.error, /did not run|not answered|upstream/);
  // The test asks for one row; its answer then shows in previews.
  const tested = await call<{ prompt: string; answer: string }>('/graphs/agent-test', 'POST', { document: withAgent, nodeId: 'agent' });
  assert.deepEqual(tested, { prompt: 'Export Login fails', answer: 'Ticket: Export Login fails' });
  assert.equal(asked.length, 1);
  assert.deepEqual((await preview(withAgent)).nodes.agent.output.rows.map((row) => row.answer), ['Ticket: Export Login fails', '[answer of Writer]', '[answer of Writer]']);
});

/** Graphs are private until shared: lets everyone in the environment edit this one. */
const share = (graphId: string) => call(`/shares/graph/${graphId}/general`, 'PUT', { access: 'editor' });

test('the model is chosen by administrators, and hidden from members with the provider\'s errors', async () => {
  const document = chain(bugs(), node('agent', 'agent.prompt', { agentId, model: 'large', prompt: '{title}' }));
  const graph = await save(document);
  await share(graph.id);
  const seen = await call<Graph>(`/graphs/${graph.id}`, 'GET', undefined, 200, 'member');
  assert.ok(!JSON.stringify(seen).includes('large'));
  // Saved back by a member, or with another model: the administrator's choice stays.
  await call(`/graphs/${graph.id}`, 'PUT', { document: chain(bugs(), node('agent', 'agent.prompt', { agentId, model: 'other', prompt: 'New {title}' })) }, 200, 'member');
  const kept = (await call<Graph>(`/graphs/${graph.id}`)).document.nodes[1].config;
  assert.deepEqual([kept.model, kept.prompt], ['large', 'New {title}']);
  await execute(graph.id, 'member');
  assert.equal(asked[0].model, 'large');
  assert.equal((await save(document, 'member')).document.nodes[1].config.model, undefined);
  answer = () => null;
  const hidden = await call<{ error: string }>('/graphs/agent-test', 'POST', { document, nodeId: 'agent' }, 422, 'member');
  assert.equal(hidden.error, 'Writer could not answer.');
  assert.match((await call<{ error: string }>('/graphs/agent-test', 'POST', { document, nodeId: 'agent' }, 422)).error, /secret provider detail/);
});

const MAILS = 'id,email,name,subject,message\n1,jane@example.test,Jane,Broken link,It is broken.\n2,no-reply@shop.test,Shop,Offer,Buy now\n3,joe@example.test,Joe,Re: Invoice,Where is it?';
type Review = { id: string; to: string[]; subject: string; text: string; status: string; error: string | null; original: { text: string } | null; decidedBy: string | null };
const waiting = async () => (await call<{ reviews: Review[]; waiting: number }>('/mail/reviews')).reviews;

test('answers wait in Mail to be changed, sent or discarded', async () => {
  answer = (prompt) => `About ${prompt}: <b>fixed</b>`;
  const document = chain(node('csv', 'source.csv', { fileId: csv(MAILS) }), node('bind', 'bind.mail'), node('loop', 'flow.foreach'),
    node('agent', 'agent.prompt', { agentId, prompt: '{subject}' }), node('reply', 'mail.reply', { text: 'Hello,\n{answer}', accountId }));
  document.edges[1].fromPin = 'mails';
  const graph = await save(document);
  const { nodes } = await execute(graph.id);
  assert.match(nodes.reply.warnings!.join(), /1 message skipped/);
  assert.equal(mails.length, 0);
  assert.equal(nodes.reply.output.total, 2, JSON.stringify(nodes.reply));
  let reviews = await waiting();
  assert.deepEqual(reviews.map((review) => [review.to[0], review.subject]).sort(), [['jane@example.test', 'Re: Broken link'], ['joe@example.test', 'Re: Invoice']]);
  const jane = reviews.find((review) => review.to[0] === 'jane@example.test')!;
  assert.equal(jane.text, 'Hello,\nAbout Broken link: <b>fixed</b>\n\n-- \nThe team\n\nJane:\n> It is broken.');
  assert.equal(jane.original!.text, 'It is broken.');

  assert.match((await call<{ error: string }>(`/mail/reviews/${jane.id}`, 'PATCH', { to: ['nobody'] }, 400)).error, /valid address/);
  await call(`/mail/reviews/${jane.id}`, 'PATCH', { text: 'Edited & <checked>', subject: 'Re: Broken link!' }, 200, 'member');
  smtpUp = false;
  await call(`/mail/reviews/${jane.id}/send`, 'POST', undefined, 502);
  assert.equal((await waiting()).find((review) => review.id === jane.id)!.status, 'failed');
  smtpUp = true;
  const results = await Promise.allSettled([call(`/mail/reviews/${jane.id}/send`, 'POST', undefined, 200, 'member'), call(`/mail/reviews/${jane.id}/send`, 'POST', undefined, 200, 'member')]);
  assert.deepEqual(results.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.equal(mails.length, 1);
  assert.match(mails[0], /Subject: Re: Broken link!/);
  assert.match(mails[0], /Edited &amp; &lt;checked&gt;/);

  reviews = await waiting();
  assert.equal(reviews.length, 1);
  await call(`/mail/reviews/${reviews[0].id}/reject`, 'POST');
  assert.equal((await call<{ waiting: number }>('/mail/reviews/count')).waiting, 0);
  await call(`/mail/reviews/${reviews[0].id}/send`, 'POST', undefined, 409);
  const decided = (await call<{ reviews: Review[] }>('/mail/reviews?status=decided')).reviews;
  assert.deepEqual(decided.map((review) => [review.status, review.decidedBy]).sort(), [['rejected', 'owner'], ['sent', 'member']]);
  await call(`/mail/reviews/${reviews[0].id}/restore`, 'POST');
  assert.equal((await waiting()).length, 1);
  await call(`/mail/reviews/${reviews[0].id}/reject`, 'POST');
});

test('mail is sent without approval only when the node says so', async () => {
  const graph = await save(chain(node('csv', 'source.csv', { fileId: csv(MAILS) }), node('send', 'mail.send', { delivery: 'send', accountId, to: '{email}', subject: 'News for {name}', text: 'Hi {name}' })));
  assert.equal((await preview(graph.document as Document)).nodes.send.output.rows[0].mail_status, 'sent');
  assert.equal(mails.length, 0);
  await execute(graph.id);
  assert.equal(mails.length, 3);
  assert.match(mails[0], /Auto-Submitted: auto-generated/);
  assert.equal((await waiting()).length, 0);
});

test('events, files, contacts and notes are created, changed and deleted', async () => {
  const rows = () => node('csv', 'source.csv', { fileId: csv('id,title,start\n1,Launch,2027-03-01T10:00:00Z\n2,Review,not a date') });
  const created = await save(chain(rows(), node('event', 'calendar.create', { calendarId, title: '{title}', start: '{start}', duration: 1800 }),
    node('later', 'calendar.update', { title: 'Moved {title}', start: '2027-03-02T10:00:00Z' })));
  const { nodes } = await execute(created.id);
  assert.match(nodes.event.warnings!.join(), /"not a date" is not a date/);
  assert.equal(nodes.later.output.rows[0].title, 'Moved Launch');
  assert.equal(nodes.later.output.rows[0].end, '2027-03-02T10:30:00.000Z');
  const removed = await save(chain(node('events', 'calendar.events', { calendarId, after: 3000 }), node('drop', 'calendar.delete')));
  assert.equal((await preview(removed.document as Document)).nodes.drop.output.total, 1);
  assert.equal((await execute(removed.id)).nodes.drop.status, 'ok');
  assert.equal((await preview(removed.document as Document)).nodes.events.output.total, 0);

  const written = await save(chain(rows(), node('write', 'files.write', { folder: 'reports', name: '../{title}.md', content: '# {title}\n{row}' }), node('move', 'files.move', { folder: 'archive' })));
  await preview(written.document as Document);
  assert.ok(!existsSync(path.join(assets, 'reports')));
  await execute(written.id);
  const file = path.join(assets, 'archive', '-Launch.md');
  assert.match(readFileSync(file, 'utf8'), /^# Launch\nid: 1/);

  writeFileSync(path.join(assets, 'archive', 'old.txt'), 'old');
  const folder = node('folder', 'source.folder', { path: path.join(assets, 'archive') });
  const deleted = await save({ nodes: [folder, node('list', 'files.list', { extensions: 'txt' }), node('loop', 'flow.foreach'), node('delete', 'files.delete')],
    edges: [{ ...wire('folder', 'list'), fromPin: 'folder', toPin: 'folder' }, wire('list', 'loop', 'files'), wire('loop', 'delete')] });
  const catalog = (await call<{ nodes: { kind: string; inputs: { id: string }[]; outputs: { id: string }[] }[] }>('/graphs/catalog')).nodes;
  assert.equal(catalog.find((item) => item.kind === 'files.list')!.outputs[0].id, 'files');
  await preview(deleted.document as Document);
  assert.ok(existsSync(path.join(assets, 'archive', 'old.txt')));
  const gone = await execute(deleted.id);
  assert.equal(gone.nodes.delete.status, 'ok', JSON.stringify(gone.nodes));
  assert.ok(!existsSync(path.join(assets, 'archive', 'old.txt')));
  assert.ok(existsSync(file));

  const people = await save(chain(node('csv', 'source.csv', { fileId: csv(MAILS) }), node('contact', 'contacts.create', { name: '{name}', email: '{email}' }), node('note', 'notes.create', { body: 'Met {name}' })));
  await share(people.id);
  await execute(people.id, 'member');
  assert.equal((await call<unknown[]>('/contacts')).length, 3);
  const notes = await call<unknown>('/notes', 'GET', undefined, 200, 'member');
  assert.match(JSON.stringify(notes), /Met Jane/);
});

test('a loop runs by itself at its own pace, with the saved graph', async () => {
  const { board_id, lists } = board();
  const document = (active: boolean) => chain(node('csv', 'source.csv', { fileId }), node('loop', 'flow.foreach', { active, every: 600, limit: 2 }), node('task', 'tasks.create', { listId: lists[0].list_id, title: 'S {title}' }));
  const fileId = csv(BUGS);
  const graph = await save(document(false));
  await runs.runDueLoops();
  assert.equal((await titles(board_id)).length, 0);
  await call(`/graphs/${graph.id}`, 'PUT', { document: document(true) });
  await runs.runDueLoops();
  assert.equal((await titles(board_id)).length, 2);
  await runs.runDueLoops();
  assert.equal((await titles(board_id)).length, 2);
  await runs.runDueLoops(Date.now() + 601_000);
  assert.equal((await titles(board_id)).length, 3);
  const { runs: history } = await call<{ runs: { source: string; done: number; by: string }[] }>(`/graphs/${graph.id}/runs`);
  assert.deepEqual(history.map((run) => [run.source, run.done]), [['schedule', 1], ['schedule', 2]]);
});

test('a real run can be stopped, and only one goes on at a time', async () => {
  const { board_id, lists } = board();
  const graph = await save(chain(bugs(), node('loop', 'flow.foreach'), node('agent', 'agent.prompt', { agentId, prompt: '{title}' }), node('task', 'tasks.create', { listId: lists[0].list_id, title: '{title}' })));
  answer = async (prompt) => {
    if (prompt === 'Logo blurry') {
      await call(`/graphs/${graph.id}/execute`, 'POST', undefined, 409);
      await call(`/graphs/${graph.id}/execute/stop`, 'POST');
    }
    return prompt;
  };
  await execute(graph.id);
  assert.deepEqual(await titles(board_id), ['Login fails']);
  answer = (prompt) => prompt;
  await execute(graph.id);
  assert.deepEqual((await titles(board_id)).sort(), ['Crash on save', 'Login fails', 'Logo blurry']);
});

test('a Tasks trigger drives agents, and its nodes are left alone by a real run', async () => {
  const stop = automations.startTaskAutomations();
  try {
    const { board_id, lists } = board();
    const graph = await save(chain(node('on', 'tasks.on-create', { active: true, boardId: board_id }), node('agent', 'agent.prompt', { agentId, prompt: 'Sum up {title}' }), node('comment', 'tasks.comment', { text: '{answer}' })));
    const task = await call<{ task_id: string }>('/tasks', 'POST', { title: 'New', type: 'dynamic', list_id: lists[0].list_id }, 201);
    await automations.automationsSettled();
    assert.equal(tasks.getHistory(task.task_id, environmentId).comments[0].body, 'Ticket: Sum up New');
    assert.equal(runs.realNodes(graph.document as never).size, 0);
  } finally { stop(); }
});
