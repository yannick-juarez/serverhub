import assert from 'node:assert/strict';
import test from 'node:test';
import links from '../dist/app/links.js';

const ORIGIN = 'https://polarstar.eu.com';

test('deep links only open pages of the platform', () => {
  assert.equal(links.deepLinkToUrl('polarstar://files?path=a%20b', ORIGIN), `${ORIGIN}/files?path=a%20b`);
  assert.equal(links.deepLinkToUrl('polarstar:///table/1#x', ORIGIN), `${ORIGIN}/table/1#x`);
  assert.equal(links.deepLinkToUrl('polarstar:////evil.com/x', ORIGIN), `${ORIGIN}/evil.com/x`);
  assert.equal(links.deepLinkToUrl('polarstar://\\\\evil.com', ORIGIN), `${ORIGIN}/evil.com`);
  assert.equal(links.deepLinkToUrl('polarstar://x/../api/auth/logout', ORIGIN), null);
  assert.equal(links.deepLinkToUrl('https://evil.com', ORIGIN), null);
});

test('only safe addresses leave the app', () => {
  for (const url of ['https://a.b', 'http://a.b', 'mailto:a@b.c', 'tel:123']) assert.equal(links.isExternalUrl(url), true, url);
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'smb://x', 'ms-msdt:/id', '', 'nope']) assert.equal(links.isExternalUrl(url), false, url);
  assert.equal(links.isPlatformUrl(`${ORIGIN}.evil.com/`, ORIGIN), false);
  assert.equal(links.isPlatformUrl(`blob:${ORIGIN}/123`, ORIGIN), true);
});

test('the last page is reopened, except the ones that make no sense', () => {
  assert.equal(links.resumablePath(`${ORIGIN}/globe?map=x#y`, ORIGIN), '/globe?map=x#y');
  assert.equal(links.resumablePath(`${ORIGIN}/invites`, ORIGIN), '/invites');
  for (const path of ['/login', '/landing', '/invite/abc', '/signup', '/open-app/abc', '/updating?returnTo=/']) assert.equal(links.resumablePath(ORIGIN + path, ORIGIN), null, path);
  assert.equal(links.resumablePath('https://evil.com/files', ORIGIN), null);
});

test('token expiry', () => {
  const token = `x.${Buffer.from(JSON.stringify({ exp: 1234 })).toString('base64url')}.y`;
  assert.equal(links.tokenExpiry(token), 1234);
  assert.equal(links.tokenExpiry('garbage'), null);
});

test('only pages of the platform are opened in the browser', () => {
  assert.equal(links.browserUrl('/signup?app=abc', ORIGIN), `${ORIGIN}/signup?app=abc`);
  for (const path of ['.evil.com/', '@evil.com/', 'https://evil.com', '/api/auth/login', '/x/../api/files', null, 3]) assert.equal(links.browserUrl(path, ORIGIN), null, String(path));
});

test('banners', () => {
  const banner = { label: 'PRODUCTION', background: '#fb2c36', foreground: '#ffffff' };
  assert.deepEqual(links.parseBanner({ ...banner, extra: 1 }), banner);
  for (const wrong of [null, 'x', {}, { ...banner, label: 1 }, { ...banner, background: 'url(x)' }]) assert.equal(links.parseBanner(wrong), null);
});
