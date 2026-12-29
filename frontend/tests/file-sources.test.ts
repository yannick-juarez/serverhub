import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FileSource } from '../src/api/connections';
import { displayPath, fullPath, innerPath, spaceOf, type FileSpace } from '../src/apps/folders/spaces';
import { fileSourceDraft, fileSourcePayload, groupConnections, readFileAddress, withFileProtocol } from '../src/apps/sources/model';

const saved: FileSource = { id: 'abc', name: 'Prod', protocol: 'sftp', host: 'files.example.test', port: 22, username: 'reader', path: '', implicit: false,
  verifyCertificate: true, ca: '', hostFingerprint: 'SHA256:x', hasPassword: false, hasPrivateKey: true, hasPassphrase: true, createdAt: '', updatedAt: '', lastCheck: null };

test('paths stay inside a space, and are shown with its name', () => {
  const spaces: FileSpace[] = [{ path: '/assets', name: 'Assets' }, { path: '/sources/ab', name: 'Old', protocol: 'ftp' }, { path: '/sources/abc', name: 'Prod', protocol: 'sftp' }];
  assert.equal(spaceOf(spaces, '/sources/abc/www')?.name, 'Prod');
  assert.equal(spaceOf(spaces, '/var/www'), null);
  assert.equal(displayPath(spaces, '/sources/abc/www/a.txt'), 'Prod/www/a.txt');
  assert.equal(innerPath(spaces[2], '/sources/abc'), '/');
  assert.equal(fullPath(spaces[2], '/www//logs/'), '/sources/abc/www/logs');
  assert.equal(fullPath(spaces[2], '/'), '/sources/abc');
});

test('the port follows the protocol unless it was changed', () => {
  const draft = fileSourceDraft('sftp');
  assert.equal(draft.port, '22');
  const ftps = withFileProtocol(draft, { protocol: 'ftps' });
  assert.equal(ftps.port, '21');
  assert.equal(withFileProtocol(ftps, { implicit: true }).port, '990');
  assert.equal(withFileProtocol({ ...draft, port: '2222' }, { protocol: 'ftp' }).port, '2222');
});

test('a pasted address fills the form', () => {
  const read = readFileAddress(fileSourceDraft('ftp'), 'sftp://me%40site:p%3Aw@files.example.test:2222/my%20exports')!;
  assert.deepEqual([read.protocol, read.host, read.port, read.username, read.password, read.path], ['sftp', 'files.example.test', '2222', 'me@site', 'p:w', '/my exports']);
  assert.equal(readFileAddress(fileSourceDraft('ftp'), 'files.example.test'), null);
});

test('empty secrets keep the saved ones while editing', () => {
  const kept = fileSourcePayload(fileSourceDraft('sftp', saved), true);
  assert.deepEqual([kept.password, 'privateKey' in kept, 'passphrase' in kept], ['', false, false]);
  const byPassword = fileSourcePayload({ ...fileSourceDraft('sftp', saved), auth: 'password', password: 'new' }, true);
  assert.deepEqual([byPassword.password, byPassword.privateKey, byPassword.passphrase], ['new', '', '']);
});

test('file servers are listed in Files & Storage and found by host', () => {
  const groups = groupConnections(['Files & Storage', 'Databases'], { demos: [], databases: [], files: [], fileSources: [saved] }, 'files.example');
  assert.deepEqual(groups.map((group) => [group.name, group.fileSources?.length]), [['Files & Storage', 1]]);
});
