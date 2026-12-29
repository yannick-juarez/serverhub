import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Cartesian3, Cartographic, Math as CesiumMath, SceneMode } from 'cesium';

let server;
let globeImagery;
let toggleLayer;
let ObjectDetailsPanel;
let applyGlobeViewMode;
let isEarthCentered;
let centerOnEarth;
let getGlobeShortcut;
let ToolbarButton;
let DisplaySettingsContext;
let SourcesPanel;
let LocationPoints;
let loadLocationPoints;
let setFetchLocations;

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'test-model-preview',
      enforce: 'pre',
      resolveId(id, importer) {
        if (id === './ModelPreview' && importer?.endsWith('/ObjectDetailsPanel.tsx')) return '\0test-model-preview';
        if (id === '../../../ui/ScrollArea' && importer?.endsWith('/SourcesPanel.tsx')) return '\0test-location-scroll';
        if (id === 'virtual:test-router') return '\0test-router';
        if (id === 'virtual:test-location-entity') return '\0test-location-entity';
        if (id === 'virtual:test-location-api') return '\0test-location-api';
      },
      transform(code, id) {
        if (id.endsWith('/LocationPoints.tsx')) return code.replace('"resium"', '"virtual:test-location-entity"');
        if (id.endsWith('/SourcesPanel.tsx')) return code.replace('"react-router-dom"', '"virtual:test-router"');
        if (id.endsWith('/useLocationPoints.ts')) return code.replace('"../../api/graphs"', '"virtual:test-location-api"');
      },
      load(id) {
        if (id === '\0test-model-preview') return 'export default function ModelPreview() { return null; }';
        if (id === '\0test-router') return `import { createElement } from 'react';
          export function Link({ to, children }) { return createElement('a', { href: to }, children); }`;
        if (id === '\0test-location-scroll') return `import { createElement } from 'react';
          export default function ScrollArea({ children, contentClassName }) { return createElement('div', { className: contentClassName }, children); }`;
        if (id === '\0test-location-entity') return `import { createElement } from 'react';
          export function Entity(props) { return createElement('div', { 'data-label': props.label.show, 'data-name': props.name }); }
          export function CustomDataSource({ children }) { return createElement('div', null, children); }
          export function useCesium() { return {}; }`;
        if (id === '\0test-location-api') return `let fetchLocations;
          export function setFetchLocations(value) { fetchLocations = value; }
          export function fetchGraphLocations(...args) { return fetchLocations(...args); }`;
      },
    }],
  });
  ({ globeImagery, toggleLayer } = await server.ssrLoadModule('/src/apps/globe/imagery.ts'));
  ({ default: ObjectDetailsPanel } = await server.ssrLoadModule('/src/apps/globe/components/ObjectDetailsPanel.tsx'));
  ({ applyGlobeViewMode, isEarthCentered, centerOnEarth } = await server.ssrLoadModule('/src/apps/globe/view-mode.ts'));
  ({ getGlobeShortcut } = await server.ssrLoadModule('/src/apps/globe/shortcuts.ts'));
  ({ default: ToolbarButton } = await server.ssrLoadModule('/src/apps/globe/components/ToolbarButton.tsx'));
  ({ DisplaySettingsContext } = await server.ssrLoadModule('/src/core/displaySettingsContext.ts'));
  ({ default: SourcesPanel } = await server.ssrLoadModule('/src/apps/globe/components/SourcesPanel.tsx'));
  ({ default: LocationPoints } = await server.ssrLoadModule('/src/apps/globe/components/LocationPoints.tsx'));
  ({ loadLocationPoints } = await server.ssrLoadModule('/src/apps/globe/useLocationPoints.ts'));
  ({ setFetchLocations } = await server.ssrLoadModule('virtual:test-location-api'));
});

after(async () => { await server?.close(); });

test('Globe has usable base providers and classifies trails as overlays', () => {
  assert.ok(globeImagery.some((item) => item.type === 'satellite'));
  assert.ok(globeImagery.some((item) => item.type === 'map'));
  assert.ok(globeImagery.filter((item) => item.name.startsWith('WMT:')).every((item) => item.type === 'layer'));
  assert.equal(globeImagery.some((item) => item.name === 'Place labels'), false);
  assert.equal(globeImagery.some((item) => item.name === 'DARK' || item.name === 'LGHT'), false);
});

test('overlays toggle independently without replacing other overlays', () => {
  const first = toggleLayer([], 'WMT:HIK');
  const both = toggleLayer(first, 'WMT:RID');
  assert.deepEqual(both, ['WMT:HIK', 'WMT:RID']);
  assert.deepEqual(toggleLayer(both, 'WMT:HIK'), ['WMT:RID']);
  assert.deepEqual(first, ['WMT:HIK']);
});

function renderObjectControls(overrides) {
  return renderToStaticMarkup(createElement(ObjectDetailsPanel, {
    name: 'ISS',
    isExpanded: true,
    isLocked: false,
    isVisible: true,
    isOrbitVisible: true,
    showOrbits: true,
    onToggleVisibility() {},
    onToggleOrbit() {},
    onToggleExpanded() {},
    onToggleLock() {},
    onFocus() {},
    ...overrides,
  }));
}

test('hidden objects cannot be followed while their trajectory remains independently enabled', () => {
  const html = renderObjectControls({ isVisible: false });
  assert.match(html, /aria-label="Object visibility: ISS" aria-pressed="false"/);
  assert.match(html, /aria-label="Orbit \/ trajectory: ISS" aria-pressed="true"/);
  assert.match(html, /aria-label="Follow ISS"[^>]*disabled/);
});

test('global orbit hiding preserves the individual setting and explains why the trajectory is hidden', () => {
  const html = renderObjectControls({ showOrbits: false });
  assert.match(html, /aria-label="Object visibility: ISS" aria-pressed="true"/);
  assert.match(html, /aria-label="Orbit \/ trajectory: ISS" aria-pressed="true"/);
  assert.match(html, /Trajectories are hidden by the toolbar control/);
  assert.doesNotMatch(renderObjectControls({ isOrbitVisible: false }), /Trajectories are hidden by the toolbar control/);
});

test('switching views releases flight, tracking and locked inputs before morphing', () => {
  const calls = [];
  const viewer = {
    camera: { cancelFlight() { calls.push('cancel'); } },
    trackedEntity: {},
    scene: {
      mode: SceneMode.SCENE3D,
      screenSpaceCameraController: { enableInputs: false },
      morphTo2D(duration) {
        assert.equal(duration, 0);
        assert.equal(viewer.trackedEntity, undefined);
        assert.equal(this.screenSpaceCameraController.enableInputs, true);
        this.mode = SceneMode.SCENE2D;
        calls.push('2d');
      },
      morphTo3D(duration) {
        assert.equal(duration, 0);
        this.mode = SceneMode.SCENE3D;
        calls.push('3d');
      },
    },
  };
  applyGlobeViewMode(viewer, '2d');
  applyGlobeViewMode(viewer, '3d');
  applyGlobeViewMode(viewer, '3d');
  assert.deepEqual(calls, ['cancel', '2d', 'cancel', '3d', 'cancel']);
});

test('centering on the Earth stops following and stays over the object, from as far', () => {
  const object = Cartesian3.fromDegrees(2, 48, 400_000);
  const from = Cartesian3.fromDegrees(2, 47, 500_000);
  let flight;
  const viewer = {
    trackedEntity: { position: { getValue: () => object } },
    clock: {},
    scene: { mode: SceneMode.SCENE3D, canvas: { clientWidth: 100, clientHeight: 100 } },
    camera: {
      heading: 1, positionWC: from,
      directionWC: Cartesian3.normalize(Cartesian3.subtract(object, from, new Cartesian3()), new Cartesian3()),
      cancelFlight() {}, pickEllipsoid() {},
      flyTo(options) { assert.equal(viewer.trackedEntity, undefined); flight = options; },
    },
  };
  assert.equal(isEarthCentered(viewer), false);
  centerOnEarth(viewer);
  const place = Cartographic.fromCartesian(flight.destination);
  assert.ok(Math.abs(CesiumMath.toDegrees(place.longitude) - 2) < 1e-6);
  assert.ok(Math.abs(CesiumMath.toDegrees(place.latitude) - 48) < 1e-6);
  assert.ok(Math.abs(place.height - 400_000 - Cartesian3.distance(from, object)) < 1);
  assert.equal(flight.orientation.heading, 1);
  assert.equal(isEarthCentered(viewer), false, 'still looking sideways');
  viewer.camera.directionWC = Cartesian3.normalize(Cartesian3.negate(from, new Cartesian3()), new Cartesian3());
  assert.equal(isEarthCentered(viewer), true);
  viewer.trackedEntity = {};
  assert.equal(isEarthCentered(viewer), false, 'following an object');
  viewer.scene.mode = SceneMode.SCENE2D;
  assert.equal(isEarthCentered(viewer), true, 'the flat map has no centre to go back to');
});

test('an unfinished morph is completed before switching to the requested view', () => {
  const calls = [];
  const viewer = {
    camera: { cancelFlight() {} },
    scene: {
      mode: SceneMode.MORPHING,
      screenSpaceCameraController: {},
      completeMorph() { this.mode = SceneMode.SCENE2D; calls.push('complete'); },
      morphTo3D() { calls.push('3d'); },
    },
  };
  applyGlobeViewMode(viewer, '3d');
  assert.deepEqual(calls, ['complete', '3d']);
});

test('Globe shortcut keys reject modifiers, repetition, composition and handled events', () => {
  const event = { key: 'l', code: 'KeyL', defaultPrevented: false, isComposing: false,
    repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  assert.equal(getGlobeShortcut(event), 'L');
  assert.equal(getGlobeShortcut({ ...event, key: 'g' }), 'G');
  assert.equal(getGlobeShortcut({ ...event, key: 'd' }), 'D');
  assert.equal(getGlobeShortcut({ ...event, key: 'r' }), 'R');
  assert.equal(getGlobeShortcut({ ...event, key: ' ', code: 'Space' }), 'Space');
  assert.equal(getGlobeShortcut({ ...event, key: 'n' }), 'N');
  assert.equal(getGlobeShortcut({ ...event, key: 'w' }), 'W');
  assert.equal(getGlobeShortcut({ ...event, key: 'Escape', code: 'Escape' }), 'Escape');
  assert.equal(getGlobeShortcut({ ...event, key: 'z' }), null);
  for (const flag of ['defaultPrevented', 'isComposing', 'repeat', 'ctrlKey', 'metaKey', 'altKey', 'shiftKey']) {
    assert.equal(getGlobeShortcut({ ...event, [flag]: true }), null);
  }
});

const sourceEntry = (kind, graphId, name, nodeId = 'out') => ({ kind, key: `${graphId}:${nodeId}`, source: { graphId, nodeId, name } });
const renderSources = (overrides) => renderToStaticMarkup(createElement(SourcesPanel, {
  entries: [], available: true, onRemove() {}, graphSearches: {}, onGraphSearch() {}, expanded: {}, onExpand() {}, search: '', onSearch() {},
  countOf: () => undefined, messageOf: () => undefined, warningsOf: () => undefined, renderList: ({ key }) => `list of ${key}`,
  loading: false, error: '', onClose() {}, ...overrides,
}));

test('sources: one section per graph on the map, with its own search', () => {
  const html = renderSources({
    entries: [sourceEntry('orbits', 'z', 'Satellites'), sourceEntry('locations', 'a', 'Airports'), sourceEntry('tracks', 'z', 'Satellites', 'planes'), sourceEntry('layers', 'w', 'Wind')],
    messageOf: ({ key }) => key === 'z:out' ? 'Query failed' : undefined, expanded: { a: false }, graphSearches: { z: 'iss' },
  });
  assert.equal(html.match(/<section/g).length, 3);
  assert.ok(html.indexOf('Airports') < html.indexOf('Satellites'));
  assert.match(html, /aria-label="Search in all sources"/);
  assert.match(html, /aria-label="Search in Satellites"[^>]*value="iss"/);
  assert.doesNotMatch(html, /aria-label="Search in Wind"/);
  assert.match(html, /aria-label="Remove Satellites from the map"/);
  assert.match(html, /list of z:out/);
  assert.match(html, /list of z:planes/);
  assert.doesNotMatch(html, /list of a:out/);
  assert.match(html, /role="alert"[^>]*>Query failed/);
});

test('sources: the common search leaves the graphs having a match or their own search', () => {
  const entries = [sourceEntry('locations', 'a', 'Airports'), sourceEntry('orbits', 'z', 'Satellites'), sourceEntry('layers', 'w', 'Wind')];
  const countOf = ({ key }) => ({ 'z:out': 1, 'a:out': 0 })[key];
  const hidden = (html) => (html.match(/<section class="hidden/g) ?? []).length;
  assert.equal(hidden(renderSources({ entries, search: 'iss', countOf })), 2);
  assert.equal(hidden(renderSources({ entries, search: 'iss', countOf, graphSearches: { a: 'paris' } })), 1);
  assert.match(renderSources({ entries, search: 'nothing', countOf: () => 0 }), /Nothing matches this search/);
});

test('sources distinguish loading, failed and empty lists', () => {
  assert.match(renderSources({}), /Pick sources in the file picker/);
  assert.match(renderSources({ available: false }), /No source yet/);
  assert.match(renderSources({ available: false, loading: true }), /role="status"[^>]*>Loading sources/);
  assert.doesNotMatch(renderSources({ available: false, loading: true }), /No source yet/);
  assert.match(renderSources({ available: false, error: 'Access denied' }), /role="alert"[^>]*>Access denied/);
  assert.doesNotMatch(renderSources({ available: false, error: 'Access denied' }), /No source yet/);
});
test('toolbar hints appear while Alt is held without changing button geometry', () => {
  const render = (altPressed) => renderToStaticMarkup(createElement(DisplaySettingsContext.Provider, {
    value: { settings: { shortcutVisibility: 'alt' }, altPressed },
  }, createElement(ToolbarButton, {
    icon: createElement('span', null, 'L'), shortcut: 'L', 'aria-label': 'Place labels',
  })));
  const normal = render(false);
  const hints = render(true);
  assert.doesNotMatch(normal, /<kbd/);
  assert.match(hints, /<kbd[^>]*absolute[^>]*>L<\/kbd>/);
  assert.match(normal, /aria-keyshortcuts="L"/);
  assert.match(hints, /h-8 w-8/);
});

test('location labels follow the global toggle without hiding points or showing disabled sources', () => {
  const render = (showLabels) => renderToStaticMarkup(createElement(LocationPoints, {
    locations: {
      places: [{ label: 'Paris', latitude: 48.85, longitude: 2.35 }],
      hidden: [{ label: 'Hidden', latitude: 0, longitude: 0 }],
    },
    visibleSources: ['places'], showLabels,
  }));
  assert.match(render(false), /data-label="false" data-name="Paris"/);
  assert.match(render(true), /data-label="true" data-name="Paris"/);
  assert.doesNotMatch(render(true), /Hidden/);
});

test('location pages stream incrementally, whole, and stop on cancellation', async () => {
  const calls = [];
  const updates = [];
  const controller = new AbortController();
  setFetchLocations(async (graph, node, options) => {
    calls.push([graph, node, options.offset, options.bounds, options.limit]);
    assert.equal(options.signal, controller.signal);
    return { rows: [{ label: String(options.offset) }], total: 2, nextOffset: options.offset === 0 ? 1 : null, warnings: [] };
  });
  await loadLocationPoints({ graphId: 'places', nodeId: 'out' }, controller.signal,
    (page, first) => updates.push([page.rows[0].label, first]));
  assert.deepEqual(calls, [['places', 'out', 0, undefined, 1000], ['places', 'out', 1, undefined, 1000]], 'pages of 1,000 over the whole source, never a viewport');
  assert.deepEqual(updates, [['0', true], ['1', false]]);

  calls.length = 0;
  await loadLocationPoints({ graphId: 'places', nodeId: 'out' }, controller.signal,
    () => controller.abort());
  assert.equal(calls.length, 1, 'a cancelled load must not fetch the next page');

  // A load interrupted (hidden source) resumes where it stopped; publish returning false stops it.
  calls.length = 0;
  const resumed = new AbortController();
  setFetchLocations(async (graph, node, options) => {
    calls.push(options.offset);
    return { rows: [], total: 3, nextOffset: options.offset < 2 ? options.offset + 1 : null, warnings: [] };
  });
  const firsts = [];
  await loadLocationPoints({ graphId: 'places', nodeId: 'out' }, resumed.signal, (page, first) => { firsts.push(first); }, 1);
  assert.deepEqual(calls, [1, 2]);
  assert.deepEqual(firsts, [true, false]);
  calls.length = 0;
  await loadLocationPoints({ graphId: 'places', nodeId: 'out' }, resumed.signal, () => false);
  assert.deepEqual(calls, [0], 'publish returning false loads no further page');
});

test('a stale location response is discarded before publishing points', async () => {
  const controller = new AbortController();
  setFetchLocations(async () => {
    controller.abort();
    return { rows: [{ label: 'Stale' }], total: 1, nextOffset: null, warnings: [] };
  });
  await loadLocationPoints({ graphId: 'places', nodeId: 'out' }, controller.signal,
    () => assert.fail('must not publish a cancelled response'));
});
