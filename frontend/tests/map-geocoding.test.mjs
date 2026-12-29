import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

let server;
let searchMapLocations;
let searchAddresses;
let locateAddresses;
let AddressField;
const originalFetch = globalThis.fetch;

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  ({ searchMapLocations, searchAddresses } = await server.ssrLoadModule('/src/api/geocoding.ts'));
  ({ locateAddresses } = await server.ssrLoadModule('/src/apps/contacts/geocode.ts'));
  ({ default: AddressField } = await server.ssrLoadModule('/src/ui/AddressField.tsx'));
});

after(async () => {
  globalThis.fetch = originalFetch;
  await server?.close();
});

test('address search is available without enabling a checkbox', () => {
  const value = { street: '', postalCode: '', city: '', country: '' };
  const markup = renderToStaticMarkup(createElement(AddressField, { value, onChange: () => {} }));
  assert.match(markup, /Search for a city or address/);
  assert.doesNotMatch(markup, /type="checkbox"/);
});

test('address suggestions include structured city and coordinates', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ features: [
    { geometry: { coordinates: [2.35, 48.85] }, properties: { type: 'city', name: 'Paris', state: 'Île-de-France', country: 'France' } },
    { geometry: { coordinates: [0, 0] }, properties: { type: 'house', housenumber: '1', street: 'Main Street', city: 'Paris', postcode: '75001', country: 'France' } },
  ] }));
  const [city, address] = await searchAddresses('Paris', new AbortController().signal);
  assert.deepEqual(city, { street: '', postalCode: '', city: 'Paris', region: 'Île-de-France', country: 'France',
    display: 'Paris, Île-de-France, France', coordinates: { lat: 48.85, lng: 2.35 } });
  assert.equal(address.street, '1 Main Street');
  assert.deepEqual(address.coordinates, { lat: 0, lng: 0 });
});

test('manual locations are geocoded on save and failures remain explicitly missing', async () => {
  const existing = { label: '', street: '', postalCode: '', city: 'Paris', country: 'France', coordinates: { lat: 0, lng: 0 } };
  const manual = { ...existing, city: 'Lyon', coordinates: undefined };
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ features: [{ geometry: { coordinates: [4.84, 45.76] }, properties: { name: 'Lyon' } }] }));
  };
  const resolved = await locateAddresses([existing, manual]);
  assert.equal(calls, 1);
  assert.deepEqual(resolved.addresses[0], existing);
  assert.deepEqual(resolved.addresses[1].coordinates, { lat: 45.76, lng: 4.84 });
  assert.equal(resolved.missing, 0);
  globalThis.fetch = async () => new Response('', { status: 503 });
  assert.deepEqual(await locateAddresses([manual]), { addresses: [manual], missing: 1 });
  globalThis.fetch = async () => new Response(JSON.stringify({ features: [] }));
  assert.deepEqual(await locateAddresses([manual]), { addresses: [manual], missing: 1 });
});

test('location search sends no credentials and returns coordinates', async () => {
  const signal = new AbortController().signal;
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).searchParams.get('q'), 'Paris');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.equal(options.signal, signal);
    return new Response(JSON.stringify({
      features: [{ geometry: { coordinates: [2.35, 48.85] }, properties: { name: 'Paris', city: 'Paris', country: 'France' } }],
    }));
  };
  assert.deepEqual(await searchMapLocations('Paris', signal), [{ lat: 48.85, lng: 2.35, name: 'Paris, France' }]);
});

test('location search surfaces invalid responses and service errors', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    features: [{ geometry: { coordinates: [200, 48] }, properties: { name: 'Invalid' } }],
  }));
  await assert.rejects(searchMapLocations('invalid', new AbortController().signal), /Invalid location coordinates/);
  globalThis.fetch = async () => new Response('', { status: 503 });
  await assert.rejects(searchMapLocations('invalid', new AbortController().signal), /HTTP 503/);
});
