import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TrackRow } from '../src/api/graphs';
import { atSea, compareTracks, extendTrails, joinTrail, trackColor, trackMatcher, trackPositionAt, wayAhead, type TrackItem } from '../src/apps/globe/tracks';
import { chooseApis, templates } from '../src/apps/graph/model';
import { headersFromText, headersToText } from '../src/apps/sources/apiPresets';

const T0 = Date.parse('2026-01-01T00:00:00Z');
const row = (patch: Partial<TrackRow> = {}): TrackRow => ({
  key: 'a', label: 'DLH123', latitude: 0, longitude: 0, altitudeM: 10_000, onGround: false, heading: 90, speedMps: 250, verticalMps: 0,
  time: new Date(T0).toISOString(), reference: 'D-AIBD', category: 'A319', description: '', color: '', ...patch,
});
const item = (patch: Partial<TrackRow> = {}): TrackItem => ({ id: `s|${patch.key ?? 'a'}`, row: row(patch), symbol: 'plane', clockOffset: 0 });

test('an object moves along its heading between two refreshes, then waits', () => {
  const after = trackPositionAt(row(), T0 + 60_000)!;
  assert.ok(Math.abs(after.latitude) < 1e-6 && Math.abs(after.longitude - 0.1349) < 0.001);
  assert.deepEqual(trackPositionAt(row(), T0 + 3_600_000), trackPositionAt(row(), T0 + 90_000));
  assert.ok(trackPositionAt(row({ longitude: 179.99 }), T0 + 60_000)!.longitude < -179.8, 'crosses the antimeridian');
  assert.equal(trackPositionAt(row({ verticalMps: -500 }), T0 + 60_000)!.altitude, 0);
  assert.equal(trackPositionAt(row({ latitude: null }), T0), null);
});

test('trails start from the server\'s, grow with new positions and lose the old ones', () => {
  const page = (time: number, latitude: number, trails = {}) => ({ now: time, trailMinutes: 30, trails, rows: [row({ latitude, time: new Date(time).toISOString() })] });
  const first = extendTrails({}, page(T0, 2, { a: [[T0 - 60_000, 1, 0, 0]] }));
  assert.deepEqual(first.a.map((point) => point[1]), [1, 2]);
  assert.equal(extendTrails(first, page(T0 + 20_000, 2)).a.length, 2, 'the same position again');
  assert.deepEqual(extendTrails(first, page(T0 + 29.5 * 60_000, 3)).a.map((point) => point[1]), [2, 3]);
  assert.deepEqual(extendTrails(first, { ...page(T0, 3), trailMinutes: 0 }), {});
});

test('lists filter on every text, and sort unknown values last', () => {
  assert.equal(trackMatcher('a319 aibd')(item()), true);
  assert.equal(trackMatcher('a320')(item()), false);
  const sorted = [item({ key: 'x', altitudeM: null }), item({ key: 'y', altitudeM: 10 }), item({ key: 'z', altitudeM: 20 })].sort(compareTracks('altitude'));
  assert.deepEqual(sorted.map((entry) => entry.row.key), ['z', 'y', 'x']);
  assert.equal(trackColor(row({ color: '#ff0000' })), '#ff0000');
  assert.notEqual(trackColor(row({ altitudeM: 0 })), trackColor(row({ altitudeM: 12_000 })));
});

test('the Aircraft template routes each search to its adsb.lol endpoint and picks the saved API', () => {
  const document = templates.find((template) => template.id === 'aircraft')!.build();
  const rules = String(document.nodes.find((node) => node.kind === 'input.search')!.config.rules).split('\n').map((line) => [line.slice(0, line.indexOf(':')), new RegExp(line.slice(line.indexOf(':') + 1).trim(), 'i')] as const);
  const kinds = (query: string) => rules.filter(([, pattern]) => pattern.test(query)).map(([kind]) => kind);
  assert.deepEqual(kinds(''), ['mil']);
  assert.deepEqual(kinds('F-GKXS'), ['reg']);
  assert.deepEqual(kinds('N123AB'), ['reg', 'callsign']);
  assert.deepEqual(kinds('A320'), ['type', 'callsign']);
  assert.deepEqual(kinds('7700'), ['squawk', 'callsign']);
  assert.deepEqual(kinds('3c6444'), ['hex', 'callsign']);
  assert.deepEqual(kinds('AFR1234'), ['callsign']);
  const api = (apis: { id: string; baseUrl: string }[]) => chooseApis(document, apis).nodes.find((node) => node.kind === 'source.api')!.config;
  assert.deepEqual(api([{ id: 'w', baseUrl: 'https://weather.example' }, { id: 'p', baseUrl: 'https://api.adsb.lol' }]), { connectionId: 'p' });
  assert.deepEqual(api([]), {});
});

test('API headers round-trip as text', () => {
  assert.deepEqual(headersFromText('X-A: 1\n\nX-Url: https://a.b'), { 'X-A': '1', 'X-Url': 'https://a.b' });
  assert.equal(headersToText({ 'X-A': '1' }), 'X-A: 1');
  assert.throws(() => headersFromText('nope'));
});

test('a path found by the graph is continued by the positions seen here', () => {
  const joined = joinTrail([[0, 48, 2, 0], [1000, 48, 2.5, 5000], [5000, 48, 3, 9000]], [[3000, 48, 2.8, 8000], [4000, 48, 2.9, 8500]]);
  assert.deepEqual(joined.map((point) => point[0]), [0, 1000, 3000, 4000]);
  assert.equal(joinTrail([[0, 48, 2, 0]], undefined).length, 1);
  // A gap over the ocean follows the great circle.
  const ocean = joinTrail([[0, 50, -60, 10_000], [1000, 50, -10, 10_000]], undefined);
  assert.ok(ocean.length > 30 && Math.max(...ocean.map((point) => point[1])) > 52);
  assert.ok(ocean.every((point) => point[3] === 10_000));
});

test('the way left goes straight to the destination and comes down at the end', () => {
  const way = wayAhead({ latitude: 48, longitude: 2, altitude: 10_000 }, [60, 11]);
  assert.deepEqual(way[0].slice(1), [48, 2, 10_000]);
  assert.deepEqual(way.at(-1), [0, 60, 11, 0]);
  assert.ok(way.length > 10 && way.filter((point) => point[0] > 200).every((point) => Math.abs(point[3] - 10_000) < 1));
  assert.deepEqual(wayAhead({ latitude: 60, longitude: 11, altitude: 0 }, [60, 11.01]), []);
});

test('the Ships template picks Digitraffic for all its requests, and ships show no altitude', () => {
  const document = chooseApis(templates.find((template) => template.id === 'ships')!.build(), [{ id: 'p', baseUrl: 'https://api.adsb.lol' }, { id: 'd', baseUrl: 'https://meri.digitraffic.fi' },
    { id: 'w', baseUrl: 'https://query.wikidata.org' }, { id: 'c', baseUrl: 'https://commons.wikimedia.org' }]);
  assert.deepEqual(document.nodes.filter((node) => node.kind === 'source.api').map((node) => node.config.connectionId), ['d', 'w', 'c']);
  // Only the names of columns may stand alone in braces: the API request would take the rest for one.
  const holes = document.nodes.flatMap((node) => [...String(node.config.parameters ?? '').matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]));
  assert.deepEqual(holes.sort(), ['destination', 'file.value', 'imo', 'imo', 'mmsi']);
  const way = wayAhead({ latitude: 60, longitude: 25, altitude: 0 }, [54, 11]);
  assert.ok(way.length > 150 && way.length <= 2000, 'short steps at sea level, not under the water');
  const ids = new Set(document.nodes.map((node) => node.id));
  assert.ok(document.edges.every((edge) => ids.has(edge.from) && ids.has(edge.to)));
  assert.equal(atSea({ ...item({ altitudeM: null }), symbol: 'ship' }), true);
  assert.equal(atSea(item({ altitudeM: null })), false);
  assert.equal(trackMatcher('moored')(item({ status: 'Moored' })), true);
});
