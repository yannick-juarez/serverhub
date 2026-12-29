
import { useNavigate, useSearchParams } from "react-router-dom";
import { useCallback, useMemo, useState, useRef, useEffect } from "react";
import { Entity, ImageryLayer, Viewer, type CesiumComponentRef } from "resium";
import {
  Cartesian2,
  BoundingSphere,
  Cartesian3,
  Color,
  JulianDate,
  Quaternion,
  type PositionProperty,
  UrlTemplateImageryProvider,
  VelocityOrientationProperty,
  CallbackProperty,
  HeadingPitchRange,
  HeadingPitchRoll,
  Matrix4,
  type PerspectiveFrustum,
  SceneMode,
  Transforms,
  Math as CesiumMath,
  Cartographic,
  Viewer as CesiumViewer,
  Entity as CesiumEntity,
} from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { globeImagery, placeLabels, toggleLayer, type ImageryKind } from "./imagery";
import { applyGlobeViewMode, centerOnEarth, type ViewMode } from "./view-mode";
import { useEarthCentered } from "./useEarthCentered";
import { useSavedCamera } from "./useSavedCamera";
import { getGlobeShortcut } from "./shortcuts";
import ToolbarButton from "./components/ToolbarButton";
import SatelliteTimeline from "../map-view/Timeline";
import { searchMapLocations, type MapSearchResult } from "../../api/geocoding";
import { fetchGraphLayerSources, fetchGraphLocationSources, fetchGraphOrbitSources, type GraphLayerSource, type GraphLocationSource, type GraphOrbitSource, type Row } from "../../api/graphs";
import { useTracks, useTrackSources } from "./useTracks";
import TrackObjects from "./components/TrackObjects";
import TrackList from "./components/TrackList";
import TrackWindow from "./components/TrackWindow";
import type { FoundWay } from "./components/GraphDetails";
import { joinTrail, trackMatcher, trackPositionAt, trackSourceKey, type TrackItem } from "./tracks";
import { useTrajectories } from "./useTrajectories";
import { trajectoryColor, trajectoryEvents, trajectorySourceKey, trajectorySummary } from "./trajectories";
import { trajectoryPathPositions, trajectoryPositionProperty } from "./trajectory-position";
import { attitudeAt, type Attitude } from "./attitude";
import TrajectoryPath from "./components/TrajectoryPath";
import { useOrbitObjects } from "./useOrbitObjects";
import OrbitObjects, { type OrbitItem, type TrackedOrbit } from "./components/OrbitObjects";
import OrbitList from "./components/OrbitList";
import OrbitWindow from "./components/OrbitWindow";
import { ORBIT_PATH_LIMITS, orbitColor, emptyOrbitFilters, locationMatcher, orbitMatcher, orbitRowKey, orbitSourceKey, positionAt, readOrbitFrame, readOrbitPathLimit, readOrbitPathMode, saveOrbitFrame, saveOrbitPathLimit, saveOrbitPathMode, type OrbitFilters, type OrbitFrame, type OrbitPathMode } from "./orbits";
import { LOCATION_POINT_LIMIT, LOCATION_POINT_LIMIT_MORE, useLocationPoints } from "./useLocationPoints";
import { useEnvironments } from "../../core/environments/context";
import { FaMagnifyingGlass } from "react-icons/fa6";
import { FaFolder, FaLayerGroup, FaLocationArrow } from "react-icons/fa";
import { MdFilterCenterFocus } from "react-icons/md";
import { LuNavigation, LuSun, LuScan, LuLayers, LuOrbit, LuRoute, LuGrid2X2, LuEyeOff, LuCrosshair, LuList, LuMap, LuPlus, LuX, LuTag, LuWorkflow } from "react-icons/lu";
import DisplaySwitch from "./components/DisplaySwitch";
import AttachedAssets from "./components/AttachedAssets";
import { dismissWarnings, useDismissedWarnings } from "./dismissed";
import { orbitPositionProperty } from "./orbit-position";
import { limitedMessage, orbitAttachments, orbitBinding } from "./attachments";
import { assetHref, fetchAssetBindings, type AssetBinding } from "../../api/assets";
import { useToaster } from "../../ui/toaster-context";
import OrbitPathPicker from "./components/OrbitPathPicker";
import LocationDisplayPicker from "./components/LocationDisplayPicker";
import { useAppHeader, type AppHeaderConfig } from "../../components/Header/appHeader";
import type { ContextMenuItems } from "../../ui/ContextMenu";
import type { FilePickerProps } from "../../ui/FilePicker";
import LocationList from "./components/LocationList";
import TrajectoryList from "./components/TrajectoryList";
import SourcesPanel, { type SourceEntry, type SourceKind } from "./components/SourcesPanel";
import { Notice } from "./components/SourceWarnings";
import LocationPoints from "./components/LocationPoints";
import LocationImages from "./components/LocationImages";
import LocationImagePanel from "./components/LocationImagePanel";
import AnnotationLayer, { type AnnotationMenuRequest, type DrawingControls } from "./components/AnnotationLayer";
import AnnotationOverlay, { type AnnotationOverlayHandle } from "./components/AnnotationOverlay";
import SaveMapDialog from "./components/SaveMapDialog";
import { useMapAnnotations } from "./annotations/useMapAnnotations";
import { mapName, serializeMap } from "./annotations/model";
import { triggerBlobDownload } from "../../api/files";
import LayerLegend from "./components/LayerLegend";
import LayerOnGlobe from "./components/LayerOnGlobe";
import LayerDisplayPicker from "./components/LayerDisplayPicker";
import { layerDisplay, readLayerDisplays, saveLayerDisplays, type LayerDisplay } from "./layer-display";
import { layerEvent } from "./layers";
import { layerSourceKey, useGlobeLayers } from "./useGlobeLayers";
import LocationHeatmap from "./components/LocationHeatmap";
import LocationLoadingPanel from "./components/LocationLoadingPanel";
import { readFilterByTime, readLocationDisplay, readShowMoreLocations, saveFilterByTime, saveLocationDisplay, saveShowMoreLocations, type LocationDisplay } from "./location-display";
import ObjectDetailsPanel from "./components/ObjectDetailsPanel";
import { buildEventTimeline, isNearLive, locationsAt, locationsDuring, periodOfRow, stretchOf, stretchOfPeriod, type Period } from "./event-timeline";
import TimelineControls from "./components/TimelineControls";
import { Scrollbar } from "smooth-scrollbar-react";
import SearchBar from "../../ui/SearchBar";
import ShortcutKey from "../../ui/ShortcutKey";
import { mapGridUrl } from "../map-view/providers";
import PanelWindow from "../../ui/PanelWindow";
import CollapsibleSection from "../../ui/CollapsibleSection";
import { TbPolygon, TbTimelineEventFilled } from "react-icons/tb";
import { environmentStorage } from "../../core/environments/storage";


type FocusAltitudeConfig = {
  mode: "add" | "multiply";
  value: number;
};

const locationSourceKey = (source: GraphLocationSource) => `${source.graphId}:${source.nodeId}`;

type TrackedModel = {
  id: string;
  name: string;
  subtitle: string;
  entityLabel: string;
  modelUri?: string;
  previewAlt?: string;
  /** At any time: interpolated (Trajectories outputs) or computed (objects of an Orbits output, SGP4). */
  position: PositionProperty;
  orientationHeading: number;
  minimumPixelSize: number;
  modelScale: number;
  maximumScale: number;
  pointPixelSize: number;
  pointColor: Color;
  /** The whole path of a trajectory; an orbit is drawn by OrbitObjects. */
  path?: { positions: Cartesian3[]; color: Color };
  focusAltitude: FocusAltitudeConfig;
  noradId?: string;
};

/** The Sources window, and the details of an object beside it or in its place (px). */
const DETAILS_WIDTH = 328;
const SOURCES_WIDTH = 368;

/** Items grouped by the output they come from: their ids start with "graphId:nodeId|". */
function byOutput<T extends { id: string }>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = item.id.slice(0, item.id.indexOf("|"));
    const group = groups.get(key);
    if (group) group.push(item); else groups.set(key, [item]);
  }
  return groups;
}
/** Parameters of the address naming graph outputs to show. */
const sourceParams = ["locations", "orbits", "tracks", "trajectories", "layers"] as const;
const graphIdOf = (key: string) => key.slice(0, key.lastIndexOf(":"));
const NO_TRACKS: TrackItem[] = [];
const NO_ORBITS: OrbitItem[] = [];
const NO_FILTERS = emptyOrbitFilters();


/** While annotating, clicks belong to the annotation tools. */
const ignoreClick = () => {};
const NO_ROWS: Row[] = [];

const GlobePage = () => {
  const navigate = useNavigate();
  const { isAppEnabled } = useEnvironments();
  const graphEnabled = isAppEnabled("graph");
  const [graphLocationSources, setGraphLocationSources] = useState<GraphLocationSource[]>([]);
  // Folders shown on the globe: kept, so the app reopens on the same folders.
  const [visibleLocationSources, setVisibleLocationSources] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem("globeVisibleLocationSources") ?? "[]");
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
  });
  useEffect(() => { environmentStorage.setItem("globeVisibleLocationSources", JSON.stringify(visibleLocationSources)); }, [visibleLocationSources]);
  const [showMoreLocations, setShowMoreLocations] = useState(() => readShowMoreLocations(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveShowMoreLocations(window.localStorage, showMoreLocations); }, [showMoreLocations]);
  // What the toolbar's search bar sent through the graphs having a Searchable locations node.
  const [graphSearch, setGraphSearch] = useState("");
  const { points: graphLocations, messages: graphLocationMessages, warnings: graphLocationWarnings, progress: graphLocationProgress, large: largeLocationLoad } = useLocationPoints(graphLocationSources, visibleLocationSources, showMoreLocations, graphSearch);
  // Dated locations (Start / End): bars on the timeline, drawn on the globe only while the cursor is within them, unless that filter is off.
  // Layers (Graph Globe layer outputs: rain, wind…), drawn whole at the time of the timeline; each is one event there, the period it covers.
  const [graphLayerSources, setGraphLayerSources] = useState<GraphLayerSource[]>([]);
  const [layerSourcesLoading, setLayerSourcesLoading] = useState(false);
  const [graphLayerError, setGraphLayerError] = useState("");
  const [visibleLayerSources, setVisibleLayerSources] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem("globeVisibleLayerSources") ?? "[]");
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
  });
  useEffect(() => { environmentStorage.setItem("globeVisibleLayerSources", JSON.stringify(visibleLayerSources)); }, [visibleLayerSources]);
  const layerStates = useGlobeLayers(graphLayerSources, visibleLayerSources);
  const shownLayers = useMemo(() => graphLayerSources.filter((source) => visibleLayerSources.includes(layerSourceKey(source)))
    .map((source) => ({ key: layerSourceKey(source), name: source.name, state: layerStates[layerSourceKey(source)] })), [graphLayerSources, visibleLayerSources, layerStates]);
  const [layerDisplays, setLayerDisplays] = useState<Record<string, LayerDisplay>>(() => readLayerDisplays(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveLayerDisplays(window.localStorage, layerDisplays); }, [layerDisplays]);
  // Dots or Gather mean nothing to a layer: offered with locations on the globe, or while nothing is open.
  const showLocationDisplay = graphEnabled && (!shownLayers.length || graphLocationSources.some((source) => visibleLocationSources.includes(locationSourceKey(source))));
  const layerEvents = useMemo(() => shownLayers.flatMap(({ key, name, state }) => (state?.layer && layerEvent(key, name, state.layer)) || []), [shownLayers]);
  // Trajectories (Graph Trajectories outputs: recorded flights…), played by the timeline; those with dates are events there.
  const trajectories = useTrajectories(graphEnabled);
  const { sources: graphTrajectorySources, visible: visibleTrajectorySources, setVisible: setVisibleTrajectorySources, load: loadTrajectorySources } = trajectories;
  const flightEvents = useMemo(() => trajectoryEvents(trajectories.items), [trajectories.items]);
  const eventTimeline = useMemo(() => buildEventTimeline(graphLocations, visibleLocationSources, [...layerEvents, ...flightEvents]), [graphLocations, visibleLocationSources, layerEvents, flightEvents]);
  const hasEvents = eventTimeline.total > 0;
  const [filterByTime, setFilterByTime] = useState(() => readFilterByTime(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveFilterByTime(window.localStorage, filterByTime); }, [filterByTime]);
  /** Period picked on the timeline: its events show instead of those at the cursor. Null: the cursor. */
  const [period, setPeriod] = useState<Period | null>(null);
  const [graphLocationError, setGraphLocationError] = useState("");
  // Objects in orbit (Graph Orbits outputs): their own sources, loading and drawing, apart from locations,
  // so gathering and the heat map only ever see fixed ground points.
  const [graphOrbitSources, setGraphOrbitSources] = useState<GraphOrbitSource[]>([]);
  const [visibleOrbitSources, setVisibleOrbitSources] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(environmentStorage.getItem("globeVisibleOrbitSources") ?? "[]");
      return Array.isArray(saved) ? saved.filter((item): item is string => typeof item === "string") : [];
    } catch { return []; }
  });
  useEffect(() => { environmentStorage.setItem("globeVisibleOrbitSources", JSON.stringify(visibleOrbitSources)); }, [visibleOrbitSources]);
  const [orbitSourcesLoading, setOrbitSourcesLoading] = useState(false);
  const [graphOrbitError, setGraphOrbitError] = useState("");
  /** Filters of each Orbits output, by source key. */
  const [orbitFilters, setOrbitFilters] = useState<Record<string, OrbitFilters>>({});
  // The Sources window: everything the graphs give, by graph. Its search narrows the lists and the map together, even once closed.
  const [isSourcesPanelOpen, setIsSourcesPanelOpen] = useState(false);
  const [expandedGraphs, setExpandedGraphs] = useState<Record<string, boolean>>({});
  const [sourceSearch, setSourceSearch] = useState("");
  /** The own search of a graph's section, by graph: it replaces the common one there. */
  const [graphSearches, setGraphSearches] = useState<Record<string, string>>({});
  const searchOf = useCallback((key: string) => graphSearches[graphIdOf(key)]?.trim() || sourceSearch.trim(), [graphSearches, sourceSearch]);
  const clearSourceSearches = useCallback(() => { setSourceSearch(""); setGraphSearches({}); }, []);
  const openSource = useCallback((key: string) => {
    setIsSourcesPanelOpen(true);
    setExpandedGraphs((previous) => ({ ...previous, [graphIdOf(key)]: true }));
  }, []);
  const [locationTotals, setLocationTotals] = useState<Record<string, number>>({});
  const onLocationTotal = useCallback((key: string, total: number | null) => setLocationTotals((previous) => total !== null ? { ...previous, [key]: total }
    : Object.fromEntries(Object.entries(previous).filter(([other]) => other !== key))), []);
  const [selectedOrbitId, setSelectedOrbitId] = useState<string | null>(null);
  const [orbitPathMode, setOrbitPathMode] = useState<OrbitPathMode>(() => readOrbitPathMode(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveOrbitPathMode(window.localStorage, orbitPathMode); }, [orbitPathMode]);
  const [orbitPathLimit, setOrbitPathLimit] = useState(() => readOrbitPathLimit(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveOrbitPathLimit(window.localStorage, orbitPathLimit); }, [orbitPathLimit]);
  const [orbitFrame, setOrbitFrame] = useState<OrbitFrame>(() => readOrbitFrame(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveOrbitFrame(window.localStorage, orbitFrame); }, [orbitFrame]);
  /** None hides every orbit and trajectory (tracked models, moving objects, catalogue objects). */
  const showOrbits = orbitPathMode !== "none";
  const { objects: orbitObjects, messages: orbitMessages, warnings: orbitWarnings, load: orbitLoad } = useOrbitObjects(graphOrbitSources, visibleOrbitSources);
  // Moving objects (Graph Moving objects outputs: aircraft, ships…): live, refreshed while shown, moved in between.
  const { sources: graphTrackSources, loading: trackSourcesLoading, error: graphTrackError, visible: visibleTrackSources, setVisible: setVisibleTrackSources, load: loadTrackSources } = useTrackSources(graphEnabled);
  const { states: trackStates, items: trackItemsAll, trails: trackTrails, messages: trackMessages, loading: trackLoading } = useTracks(graphTrackSources, visibleTrackSources, graphSearch);
  // The path and the destination the graph found for the object opened (On details → … → Details output), by section.
  const [foundWays, setFoundWays] = useState<Record<string, FoundWay>>({});
  const onWayFound = useCallback((section: string, found: FoundWay | null) => {
    setFoundWays((previous) => found ? { ...previous, [section]: found } : Object.fromEntries(Object.entries(previous).filter(([id]) => id !== section)));
  }, []);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const trackItems = useMemo(() => [...byOutput(trackItemsAll)].flatMap(([key, items]) => items.filter(trackMatcher(searchOf(key)))), [trackItemsAll, searchOf]);
  const foundPath = Object.values(foundWays).find((way) => way.path.length)?.path;
  const destination = Object.values(foundWays).find((way) => way.to)?.to ?? null;
  const shownTrails = useMemo(() => foundPath && selectedTrackId
    ? new Map(trackTrails).set(selectedTrackId, joinTrail(foundPath, trackTrails.get(selectedTrackId))) : trackTrails, [foundPath, selectedTrackId, trackTrails]);
  const trackWarnings = useMemo(() => Object.fromEntries(Object.entries(trackStates).map(([key, state]) => [key, state.page.warnings])), [trackStates]);
  // One details window: a moving object or an object in orbit.
  const selectTrack = useCallback((id: string | null) => { setSelectedTrackId(id); if (id) setSelectedOrbitId(null); }, []);
  const [locationSourcesLoading, setLocationSourcesLoading] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  /** Source (or one trajectory) just opened: the camera goes to its trajectories, and the timeline to their start, once they are loaded. */
  const [arrivingTrajectory, setArrivingTrajectory] = useState<string | null>(null);
  // "Open in Globe" from a Graph output: /globe?locations=<graphId>:<nodeId> (or orbits, tracks, trajectories) shows that source only
  // and lists it; layers=… adds a layer and opens the timeline. A graph opened from Desktop gives all of its outputs together:
  // several of these, each with one or more sources separated by commas.
  const requestedSources = sourceParams.map((kind) => searchParams.get(kind) ?? "").join("|");
  useEffect(() => {
    if (!/[^|]/.test(requestedSources) || !graphEnabled) return;
    const [locations, orbits, tracks, paths, layers] = requestedSources.split("|").map((list) => list.split(",").filter(Boolean));
    if (locations.length || orbits.length || tracks.length || paths.length) {
      setVisibleLocationSources(locations);
      setVisibleOrbitSources(orbits);
      setSelectedOrbitId(null);
      setVisibleTrackSources(tracks);
      setSelectedTrackId(null);
      setVisibleTrajectorySources(paths);
    }
    const listed = [...locations, ...orbits, ...tracks];
    if (listed.length) openSource(listed[0]);
    if (paths.length) {
      setArrivingTrajectory(paths[0]);
      setIsTrackedModelsPanelOpen(true);
    }
    if (layers.length) {
      setVisibleLayerSources((previous) => [...new Set([...previous, ...layers])]);
      setIsTimelineOpen(true);
    }
    setSearchParams((previous) => { const next = new URLSearchParams(previous); for (const kind of sourceParams) next.delete(kind); return next; }, { replace: true });
  }, [requestedSources, graphEnabled, openSource, setSearchParams, setVisibleTrackSources, setVisibleTrajectorySources]);
  // Annotated maps (*.map.json files of Files). /globe?map=<path> opens one.
  const clearRequestedMap = useCallback(() => {
    setSearchParams((previous) => { const next = new URLSearchParams(previous); next.delete("map"); return next; }, { replace: true });
  }, [setSearchParams]);
  const map = useMapAnnotations({ filesEnabled: isAppEnabled("folders"), requestedPath: searchParams.get("map"), onRequestHandled: clearRequestedMap });
  const [mapDialog, setMapDialog] = useState<"new" | "save" | null>(null);
  const drawingControls = useRef<DrawingControls | null>(null);
  const annotationOverlay = useRef<AnnotationOverlayHandle>(null);
  const [drawingCount, setDrawingCount] = useState(0);
  const [rightPanels, setRightPanels] = useState<HTMLDivElement | null>(null);
  const openAnnotationMenu = useCallback((request: AnnotationMenuRequest) => annotationOverlay.current?.openMenu(request), []);
  const releaseCamera = useCallback(() => setLockedModelId(null), []);
  const saveMap = useCallback(() => setMapDialog("save"), []);
  const start = useMemo(() => JulianDate.now(), []);
  const startEpochMs = useMemo(() => Date.now(), []);

  /** Objects of Orbits outputs added to Tracked objects (item ids: sourceKey|rowKey), kept in this browser. */
  const [trackedOrbitIds, setTrackedOrbitIds] = useState<string[]>(() => {
    try {
      const stored = JSON.parse(environmentStorage.getItem("globeTrackedOrbits") ?? "[]");
      return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, 50) : [];
    } catch { return []; }
  });
  useEffect(() => { environmentStorage.setItem("globeTrackedOrbits", JSON.stringify(trackedOrbitIds)); }, [trackedOrbitIds]);

  /** The timeline's unit: one low-orbit revolution (it no longer depends on the first tracked object). */
  const orbitalPeriodSeconds = 92.6 * 60;

  const providers = useMemo(
    () =>
      globeImagery.map(({ name, url, attribution, maxZoom, type }) => ({
        name,
        label: name,
        type,
        scheme: name === "GEOPT" || name === "OSM" ? "light" : "dark",
        provider: new UrlTemplateImageryProvider({
          url: url.replace("{r}", ""),
          credit: attribution,
          maximumLevel: maxZoom,
        }),
      })),
    []
  );
  const labelsProvider = useMemo(
    () => new UrlTemplateImageryProvider({
      url: placeLabels.url,
      credit: placeLabels.attribution,
      maximumLevel: placeLabels.maxZoom,
    }),
    []
  );
  const gridProvider = useMemo(
    () => new UrlTemplateImageryProvider({ url: mapGridUrl, maximumLevel: 23 }),
    []
  );
  const [viewMode, setViewMode] = useState<ViewMode>("3d");
  const is3D = viewMode === "3d";
  const [showGrid, setShowGrid] = useState(true);

  const [activeProviderName, setActiveProviderName] = useState(
    providers[0]?.name ?? ""
  );
  const [activeLayers, setActiveLayers] = useState<string[]>([]);
  const [objectVisibility, setObjectVisibility] = useState<Record<string, boolean>>({});
  const [orbitVisibility, setOrbitVisibility] = useState<Record<string, boolean>>({});
  const [showPlaceLabels, setShowPlaceLabels] = useState(false);
  const [locationDisplay, setLocationDisplay] = useState<LocationDisplay>(() => readLocationDisplay(typeof window === "undefined" ? undefined : window.localStorage));
  useEffect(() => { saveLocationDisplay(window.localStorage, locationDisplay); }, [locationDisplay]);
  const [satelliteMode, setSatelliteMode] = useState(false);
  const [areaLocked, setAreaLocked] = useState(false);
  const [showLocationSearch, setShowLocationSearch] = useState(false);
  const [locationQuery, setLocationQuery] = useState("");
  const [locationResults, setLocationResults] = useState<MapSearchResult[]>([]);
  const [locationError, setLocationError] = useState("");
  const [locationSearching, setLocationSearching] = useState(false);
  const [locationActionError, setLocationActionError] = useState("");
  const locationSearchInput = useRef<HTMLInputElement>(null);
  const locationRequest = useRef<AbortController | null>(null);
  const isAreaLocked = satelliteMode && areaLocked;
  const areaLockedRef = useRef(isAreaLocked);
  areaLockedRef.current = isAreaLocked;
  const [isDisplayOpen, setIsDisplayOpen] = useState(true);
  const displayShortcuts = useRef<Record<string, () => void>>({});
  const [isLayerPanelOpen, setIsLayerPanelOpen] = useState(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage?.getItem("globeIsLayerPanelOpen") === "1";
  });

  // Location folders (Graph Locations outputs): loaded with the page, refreshed each time the file picker opens.
  const locationSourcesRequest = useRef(0);
  const loadLocationSources = useCallback(() => {
    if (!graphEnabled) return;
    const request = ++locationSourcesRequest.current;
    setLocationSourcesLoading(true);
    fetchGraphLocationSources().then((sources) => {
      if (request !== locationSourcesRequest.current) return;
      // A refresh returning the same folders keeps the loaded points.
      setGraphLocationSources((previous) => JSON.stringify(previous) === JSON.stringify(sources) ? previous : sources);
      setGraphLocationError("");
    }).catch((error: unknown) => {
      if (request === locationSourcesRequest.current) setGraphLocationError(error instanceof Error ? error.message : "Unable to load location sources.");
    }).finally(() => {
      if (request === locationSourcesRequest.current) setLocationSourcesLoading(false);
    });
  }, [graphEnabled]);
  useEffect(() => {
    loadLocationSources();
    // A counter, not a DOM node: bumping it on unmount drops any answer still on its way.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { locationSourcesRequest.current++; };
  }, [loadLocationSources]);
  const orbitSourcesRequest = useRef(0);
  const loadOrbitSources = useCallback(() => {
    if (!graphEnabled) return;
    const request = ++orbitSourcesRequest.current;
    setOrbitSourcesLoading(true);
    fetchGraphOrbitSources().then((sources) => {
      if (request !== orbitSourcesRequest.current) return;
      setGraphOrbitSources((previous) => JSON.stringify(previous) === JSON.stringify(sources) ? previous : sources);
      setGraphOrbitError("");
    }).catch((error: unknown) => {
      if (request === orbitSourcesRequest.current) setGraphOrbitError(error instanceof Error ? error.message : "Unable to load orbit sources.");
    }).finally(() => {
      if (request === orbitSourcesRequest.current) setOrbitSourcesLoading(false);
    });
  }, [graphEnabled]);
  useEffect(() => {
    loadOrbitSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { orbitSourcesRequest.current++; };
  }, [loadOrbitSources]);
  const layerSourcesRequest = useRef(0);
  const loadLayerSources = useCallback(() => {
    if (!graphEnabled) return;
    const request = ++layerSourcesRequest.current;
    setLayerSourcesLoading(true);
    fetchGraphLayerSources().then((sources) => {
      if (request !== layerSourcesRequest.current) return;
      setGraphLayerSources((previous) => JSON.stringify(previous) === JSON.stringify(sources) ? previous : sources);
      setGraphLayerError("");
    }).catch((error: unknown) => {
      if (request === layerSourcesRequest.current) setGraphLayerError(error instanceof Error ? error.message : "Unable to load layers.");
    }).finally(() => {
      if (request === layerSourcesRequest.current) setLayerSourcesLoading(false);
    });
  }, [graphEnabled]);
  useEffect(() => {
    loadLayerSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { layerSourcesRequest.current++; };
  }, [loadLayerSources]);
  const visibleSourceKeys = useMemo(() => new Set([...visibleLocationSources, ...visibleOrbitSources, ...visibleTrackSources, ...visibleTrajectorySources, ...visibleLayerSources]),
    [visibleLocationSources, visibleOrbitSources, visibleTrackSources, visibleTrajectorySources, visibleLayerSources]);
  const sourceEntries = useMemo(() => {
    const entries = (kind: SourceKind, sources: GraphLocationSource[]): SourceEntry[] => sources.map((source) => ({ kind, key: locationSourceKey(source), source }));
    return [...entries("locations", graphLocationSources), ...entries("tracks", graphTrackSources), ...entries("orbits", graphOrbitSources),
      ...entries("trajectories", graphTrajectorySources), ...entries("layers", graphLayerSources)];
  }, [graphLocationSources, graphTrackSources, graphOrbitSources, graphTrajectorySources, graphLayerSources]);
  /** What the file picker has selected: the only sources the window lists. */
  const shownEntries = useMemo(() => sourceEntries.filter(({ key }) => visibleSourceKeys.has(key)), [sourceEntries, visibleSourceKeys]);
  const removeSources = useCallback((entries: SourceEntry[]) => {
    const setters = { locations: setVisibleLocationSources, tracks: setVisibleTrackSources, orbits: setVisibleOrbitSources, trajectories: setVisibleTrajectorySources, layers: setVisibleLayerSources };
    for (const { kind, key } of entries) setters[kind]((previous) => previous.filter((other) => other !== key));
  }, [setVisibleTrackSources, setVisibleTrajectorySources]);
  /** The searches narrowing the map now. */
  const activeSearches = useMemo(() => [...new Set(shownEntries.filter(({ kind }) => kind !== "layers").map(({ key }) => searchOf(key)).filter(Boolean))], [shownEntries, searchOf]);
  // Sources shown on the globe, picked in the file picker of the top bar by category (Locations, Orbits, Layers);
  // ⌘/Ctrl-click shows several, of any category.
  const { filesEnabled, files: mapFiles, filePath: mapPath, filesLoading: mapsLoading, loadFiles: loadMaps, openFile: openMap, closeFile: closeMap } = map;
  const hasDraft = !mapPath && map.annotations.length > 0;
  const locationPicker = useMemo((): FilePickerProps | undefined => {
    if (!graphEnabled && !filesEnabled) return undefined;
    const orbitKeys = new Set(graphOrbitSources.map(orbitSourceKey));
    const trackKeys = new Set(graphTrackSources.map(trackSourceKey));
    const trajectoryKeys = new Set(graphTrajectorySources.map(trajectorySourceKey));
    const layerKeys = new Set(graphLayerSources.map(layerSourceKey));
    const graphMenu = (graphId: string): ContextMenuItems => [{ label: "Open in Graph", icon: <LuWorkflow />, onSelect: () => navigate(`/graph/${encodeURIComponent(graphId)}`) }];
    return {
      label: "Globe sources", multiple: true, recentKey: "globeRecentLocationSources",
      sections: [
        ...(filesEnabled ? [{ id: "maps", label: "Maps", icon: <LuMap /> }] : []),
        ...(graphEnabled ? [{ id: "locations", label: "Locations", icon: <FaFolder /> }, { id: "orbits", label: "Orbits", icon: <LuOrbit /> }, { id: "tracks", label: "Moving objects", icon: <LuNavigation /> }, { id: "trajectories", label: "Trajectories", icon: <LuRoute /> }, { id: "layers", label: "Layers", icon: <LuLayers /> }] : []),
      ],
      items: [
        ...(hasDraft ? [{ id: "map:", name: "Untitled map", section: "maps", icon: <LuMap />, color: "#fb923c", detail: "Not saved to a file yet: kept in this browser" }] : []),
        // The open map may come from another folder.
        ...[...mapFiles.map((file) => ({ path: file.path, updatedAt: file.modified })),
          ...(mapPath && !mapFiles.some((file) => file.path === mapPath) ? [{ path: mapPath, updatedAt: undefined }] : [])]
          .map(({ path, updatedAt }) => ({ id: `map:${path}`, name: mapName(path), section: "maps", icon: <LuMap />, color: "#fb923c", detail: path, updatedAt })),
        ...graphLocationSources.map((source) => ({
          id: locationSourceKey(source), name: source.name, section: "locations", menu: graphMenu(source.graphId), icon: <FaFolder />, color: "#60a5fa",
          detail: "Locations output of a graph",
          actions: [{ label: "Browse locations", icon: <LuList />, onSelect: () => {
            setVisibleLocationSources((previous) => previous.includes(locationSourceKey(source)) ? previous : [...previous, locationSourceKey(source)]);
            openSource(locationSourceKey(source));
          } }],
        })),
        ...graphOrbitSources.map((source) => ({
          id: orbitSourceKey(source), name: source.name, section: "orbits", menu: graphMenu(source.graphId), icon: <LuOrbit />, color: "#a78bfa",
          detail: "Orbits output of a graph",
          actions: [{ label: "Browse objects", icon: <LuList />, onSelect: () => {
            setVisibleOrbitSources((previous) => previous.includes(orbitSourceKey(source)) ? previous : [...previous, orbitSourceKey(source)]);
            openSource(orbitSourceKey(source));
          } }],
        })),
        ...graphTrackSources.map((source) => ({
          id: trackSourceKey(source), name: source.name, section: "tracks", menu: graphMenu(source.graphId), icon: <LuNavigation />, color: "#5eead4",
          detail: source.search ? "Moving objects output of a graph · searchable" : "Moving objects output of a graph",
        })),
        ...graphTrajectorySources.map((source) => ({
          id: trajectorySourceKey(source), name: source.name, section: "trajectories", menu: graphMenu(source.graphId), icon: <LuRoute />, color: "#fb923c",
          detail: "Trajectories output of a graph",
        })),
        ...graphLayerSources.map((source) => ({
          id: layerSourceKey(source), name: source.name, section: "layers", menu: graphMenu(source.graphId), icon: <LuLayers />, color: "#7dd3fc",
          detail: "Globe layer output of a graph",
        })),
      ],
      selected: [
        ...(mapPath ? [`map:${mapPath}`] : hasDraft ? ["map:"] : []),
        ...visibleLocationSources.filter((key) => graphLocationSources.some((source) => locationSourceKey(source) === key)),
        ...visibleOrbitSources.filter((key) => orbitKeys.has(key)),
        ...visibleTrackSources.filter((key) => trackKeys.has(key)),
        ...visibleTrajectorySources.filter((key) => trajectoryKeys.has(key)),
        ...visibleLayerSources.filter((key) => layerKeys.has(key)),
      ],
      loading: locationSourcesLoading || orbitSourcesLoading || trackSourcesLoading || trajectories.loading || layerSourcesLoading || mapsLoading, error: graphLocationError || graphOrbitError || graphTrackError || trajectories.error || graphLayerError || undefined,
      emptyText: "No source yet. Create a map, or save a graph with a Locations, Orbits, Moving objects, Trajectories or Globe layer output.",
      onOpen: () => { loadLocationSources(); loadOrbitSources(); loadTrackSources(); loadTrajectorySources(); loadLayerSources(); void loadMaps(); },
      onSelect: (key, { additive }) => {
        // One map at a time, drawn over whichever sources are shown.
        if (key.startsWith("map:")) {
          const path = key.slice("map:".length);
          if (path && path !== mapPath) void openMap(path);
          else if (path && additive) closeMap();
          return;
        }
        const orbit = orbitKeys.has(key);
        const layer = layerKeys.has(key);
        const track = trackKeys.has(key);
        const trajectory = trajectoryKeys.has(key);
        if (trajectory) {
          setIsTrackedModelsPanelOpen(true);
          if (!additive || !visibleTrajectorySources.includes(key)) setArrivingTrajectory(key);
        }
        if (additive) {
          if (track) setVisibleTrackSources((previous) => toggleLayer(previous, key));
          else if (trajectory) setVisibleTrajectorySources((previous) => toggleLayer(previous, key));
          else if (layer) setVisibleLayerSources((previous) => toggleLayer(previous, key));
          else if (orbit) setVisibleOrbitSources((previous) => toggleLayer(previous, key));
          else setVisibleLocationSources((previous) => toggleLayer(previous, key));
          return;
        }
        // Opened alone: this source only, whatever its category.
        setVisibleOrbitSources(orbit ? [key] : []);
        setVisibleLayerSources(layer ? [key] : []);
        setVisibleTrackSources(track ? [key] : []);
        setVisibleTrajectorySources(trajectory ? [key] : []);
        setVisibleLocationSources(orbit || layer || track || trajectory ? [] : [key]);
        if (track) { setSelectedTrackId(null); openSource(key); }
        else if (orbit) setSelectedOrbitId(null);
        else if (layer) setIsTimelineOpen(true);
      },
      actions: [
        ...(filesEnabled ? [{ label: "New map", icon: <LuPlus />, onSelect: () => setMapDialog("new") }] : []),
        ...(mapPath ? [{ label: "Close map", icon: <LuX />, onSelect: closeMap }] : []),
        ...(graphEnabled ? [
          { label: "Browse sources", icon: <LuList />, onSelect: () => setIsSourcesPanelOpen(true) },
        ] : []),
        ...(visibleLocationSources.length || visibleOrbitSources.length || visibleTrackSources.length || visibleTrajectorySources.length || visibleLayerSources.length ? [{ label: "Hide all sources", icon: <LuEyeOff />, onSelect: () => {
          setVisibleLocationSources([]); setVisibleOrbitSources([]); setSelectedOrbitId(null); setVisibleTrackSources([]); setVisibleTrajectorySources([]); setVisibleLayerSources([]);
        } }] : []),
      ],
    };
  }, [graphEnabled, graphLocationSources, graphOrbitSources, graphLayerSources, visibleLocationSources, visibleOrbitSources, visibleLayerSources,
    graphTrackSources, visibleTrackSources, setVisibleTrackSources, trackSourcesLoading, graphTrackError, loadTrackSources,
    graphTrajectorySources, visibleTrajectorySources, setVisibleTrajectorySources, trajectories.loading, trajectories.error, loadTrajectorySources,
    locationSourcesLoading, orbitSourcesLoading, layerSourcesLoading, graphLayerError, loadLayerSources,
    graphLocationError, graphOrbitError, loadLocationSources, loadOrbitSources, openSource,
    hasDraft, filesEnabled, mapFiles, mapPath, mapsLoading, loadMaps, openMap, closeMap, navigate]);
  // Graphs behind the sources on screen (locations, orbits and layers); one entry per graph.
  const openGraphs = useMemo(() => {
    const shown = [
      ...graphLocationSources.filter((source) => visibleLocationSources.includes(locationSourceKey(source))),
      ...graphOrbitSources.filter((source) => visibleOrbitSources.includes(orbitSourceKey(source))),
      ...graphTrackSources.filter((source) => visibleTrackSources.includes(trackSourceKey(source))),
      ...graphTrajectorySources.filter((source) => visibleTrajectorySources.includes(trajectorySourceKey(source))),
      ...graphLayerSources.filter((source) => visibleLayerSources.includes(layerSourceKey(source))),
    ];
    return shown.filter((source, index) => shown.findIndex((item) => item.graphId === source.graphId) === index);
  }, [graphLocationSources, graphOrbitSources, graphTrackSources, visibleTrackSources, graphTrajectorySources, visibleTrajectorySources, graphLayerSources, visibleLocationSources, visibleOrbitSources, visibleLayerSources]);
  const fileMenu = useMemo(() => ({ label: "File", items: [
    { name: "New map…", action: () => setMapDialog("new"), disabled: !map.filesEnabled },
    { name: map.filePath ? "Save map as…" : "Save map…", action: () => setMapDialog("save"), disabled: !map.filesEnabled || !map.annotations.length },
    { name: "Download map (GeoJSON)", disabled: !map.annotations.length, action: () =>
      triggerBlobDownload(new Blob([serializeMap(map.document)], { type: "application/geo+json" }), `${map.filePath ? mapName(map.filePath) : "map"}.geojson`) },
    ...(map.filePath ? [{ name: "Close map", action: map.closeFile }] : []),
    ...(!graphEnabled ? [] : openGraphs.length ? openGraphs.map((source, index) => ({
      // Graphs may share a name (a copy, for instance): numbered then.
      name: openGraphs.length === 1 ? "Open in Graph" : `Open "${source.name}"${openGraphs.some((other) => other !== source && other.name === source.name) ? ` (${index + 1})` : ""} in Graph`,
      action: () => { navigate(`/graph/${encodeURIComponent(source.graphId)}`); },
    })) : [{ name: "Open in Graph", disabled: true }]),
  ] }), [graphEnabled, openGraphs, navigate, map.filesEnabled, map.filePath, map.annotations, map.document, map.closeFile]);
  const fileStatus = useMemo((): AppHeaderConfig["fileStatus"] => {
    const { state, message } = map.status;
    if (state === "loading") return { tone: "pending", text: "Loading map…" };
    if (!map.filePath) return hasDraft ? { tone: "warning", text: "Not saved to a file" } : undefined;
    if (state === "saving") return { tone: "pending", text: "Saving…" };
    if (state === "conflict") return { tone: "warning", text: "Changed elsewhere" };
    if (state === "error") return { tone: "error", text: `Not saved: ${message}` };
    return { tone: "success", text: "Saved" };
  }, [map.status, map.filePath, hasDraft]);
  useAppHeader(useMemo(() => ({ menus: [fileMenu], picker: locationPicker, fileStatus }), [fileMenu, locationPicker, fileStatus]));

  const [isTrackedModelsPanelOpen, setIsTrackedModelsPanelOpen] = useState(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage?.getItem("globeIsTrackedModelsPanelOpen") === "1";
  });

  // Height of the timeline bar when shown: panels stop above it.
  // The element is a state, so the measure follows it when React replaces it.
  const [timelineBar, setTimelineBar] = useState<HTMLDivElement | null>(null);
  const [timelineHeight, setTimelineHeight] = useState(0);
  const [isTimelineOpen, setIsTimelineOpen] = useState(() => {
    if (typeof window === "undefined") {
      return true;
    }
    return window.localStorage?.getItem("globeIsTimelineOpen") === "1";
  });

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage?.setItem("globeIsTimelineOpen", isTimelineOpen ? "1" : "0");
  }, [isTimelineOpen]);
  // The flat map gets the timeline too when events need it; it opens by itself, or their absence would be a mystery.
  const timelineAvailable = is3D || hasEvents;
  useEffect(() => { if (hasEvents) setIsTimelineOpen(true); }, [hasEvents]);
  useEffect(() => {
    if (!timelineBar) { setTimelineHeight(0); return; }
    const observer = new ResizeObserver(() => setTimelineHeight(Math.ceil(timelineBar.getBoundingClientRect().height) + 8));
    observer.observe(timelineBar, { box: "border-box" });
    return () => observer.disconnect();
  }, [timelineBar]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage?.setItem("globeIsLayerPanelOpen", isLayerPanelOpen ? "1" : "0");
  }, [isLayerPanelOpen]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage?.setItem("globeIsTrackedModelsPanelOpen", isTrackedModelsPanelOpen ? "1" : "0");
  }, [isTrackedModelsPanelOpen]);
  const imageryProvider = useMemo(() => {
    const match = providers.find((item) => item.name === activeProviderName);
    return match ?? providers[0];
  }, [activeProviderName, providers]);


  const [timelineOrbits, setTimelineOrbits] = useState(0);
  /** The value playback set while following the wall clock; a seek changes timelineOrbits, which stops the following. */
  const liveOrbitsRef = useRef<number | null>(0);
  /** The wall clock at the last animation frame, in timelineOrbits' unit. */
  const wallOrbitsRef = useRef(0);
  const timelineTime = useMemo(() => {
    if (!start) {
      return JulianDate.now();
    }
    const seconds = orbitalPeriodSeconds * timelineOrbits;
    return JulianDate.addSeconds(start, seconds, new JulianDate());
  }, [start, orbitalPeriodSeconds, timelineOrbits]);
  const orbitDate = useMemo(() => JulianDate.toDate(timelineTime), [timelineTime]);

  // Objects in orbit of the visible catalogues; the filters decide what the list shows and the globe draws.
  const orbitItemsAll = useMemo<OrbitItem[]>(() => Object.entries(orbitObjects)
    .filter(([key]) => visibleOrbitSources.includes(key))
    .flatMap(([key, rows]) => rows.map((row) => ({ id: `${key}|${orbitRowKey(row)}`, row }))), [orbitObjects, visibleOrbitSources]);
  const orbitItems = useMemo(() => [...byOutput(orbitItemsAll)].flatMap(([key, items]) => {
    const matches = orbitMatcher({ ...(orbitFilters[key] ?? NO_FILTERS), search: searchOf(key) });
    return items.filter((item) => matches(item.row));
  }), [orbitItemsAll, orbitFilters, searchOf]);
  const orbitsByOutput = useMemo(() => ({ all: byOutput(orbitItemsAll), shown: byOutput(orbitItems) }), [orbitItemsAll, orbitItems]);
  const tracksByOutput = useMemo(() => ({ all: byOutput(trackItemsAll), shown: byOutput(trackItems) }), [trackItemsAll, trackItems]);
  const trajectoriesByOutput = useMemo(() => {
    return new Map([...byOutput(trajectories.items)].map(([key, items]) => {
      const words = searchOf(key).toLocaleLowerCase().split(/\s+/).filter(Boolean);
      return [key, items.filter(({ row }) => words.every((word) => `${row.label} ${row.category} ${row.description}`.toLocaleLowerCase().includes(word)))];
    }));
  }, [trajectories.items, searchOf]);
  // A selection filtered out or hidden is dropped.
  useEffect(() => {
    if (selectedOrbitId && !orbitItems.some((item) => item.id === selectedOrbitId)) setSelectedOrbitId(null);
  }, [orbitItems, selectedOrbitId]);
  // The search of the Sources window: the lists and the map agree.
  const searchedLocations = useMemo(() => {
    if (!Object.keys(graphLocations).some(searchOf)) return graphLocations;
    return Object.fromEntries(Object.entries(graphLocations).map(([key, rows]) => { const search = searchOf(key); return [key, search ? rows.filter(locationMatcher(search)) : rows]; }));
  }, [graphLocations, searchOf]);
  // Dated locations follow the timeline, unless its filter is off. Recomputed only when the cursor crosses a start or an end, not on every frame.
  const cursorMs = startEpochMs + timelineOrbits * orbitalPeriodSeconds * 1000;
  const seekTo = useCallback((ms: number) => setTimelineOrbits((ms - startEpochMs) / 1000 / orbitalPeriodSeconds), [startEpochMs, orbitalPeriodSeconds]);
  const stretch = stretchOf(eventTimeline, cursorMs);
  const { start: shownFrom, end: shownTo } = period ? stretchOfPeriod(eventTimeline, period) : { start: stretch, end: null };
  const filtersEvents = hasEvents && filterByTime;
  const mapLocations = useMemo(() => !filtersEvents ? searchedLocations
    : shownTo === null ? locationsAt(searchedLocations, shownFrom)
    : locationsDuring(searchedLocations, shownFrom, shownTo), [searchedLocations, filtersEvents, shownFrom, shownTo]);
  // Sources whose output is set to Images are drawn apart from the points.
  const imageSources = useMemo(() => graphLocationSources.filter((source) => source.images && visibleLocationSources.includes(locationSourceKey(source))), [graphLocationSources, visibleLocationSources]);
  const pointSources = useMemo(() => {
    const pictured = new Set(imageSources.map(locationSourceKey));
    return pictured.size ? visibleLocationSources.filter((key) => !pictured.has(key)) : visibleLocationSources;
  }, [imageSources, visibleLocationSources]);
  const [selectedImages, setSelectedImages] = useState<Row[] | null>(null);
  // The details go with their source.
  useEffect(() => { setSelectedImages(null); }, [imageSources]);
  // Models and images joined to data in Files → Assets (those attached in Graph come with the objects); reloaded when the window comes back (after an edit in Files).
  const [assetBindings, setAssetBindings] = useState<AssetBinding[]>([]);
  useEffect(() => {
    if (!graphEnabled) return;
    let cancelled = false;
    const load = () => { void fetchAssetBindings().then((loaded) => { if (!cancelled) setAssetBindings(loaded); }).catch(() => undefined); };
    load();
    window.addEventListener("focus", load);
    return () => { cancelled = true; window.removeEventListener("focus", load); };
  }, [graphEnabled]);
  const orbitItemById = useMemo(() => new Map(orbitItemsAll.map((item) => [item.id, item])), [orbitItemsAll]);
  // Tracked objects of the catalogues: positions computed with SGP4 at any time (lock, path and telemetry follow), and
  // the 3D model joined to them in Graph or in Files → Assets, if any.
  const trackedOrbitModels = useMemo<TrackedModel[]>(() => trackedOrbitIds.flatMap((itemId) => {
    const item = orbitItemById.get(itemId);
    if (!item) return [];
    const { row } = item;
    const model = orbitBinding(assetBindings, item, "model");
    const css = orbitColor(row);
    const position = orbitPositionProperty(row);
    return [{
      id: `orbit:${itemId}`, name: row.name, subtitle: [row.noradId && `NORAD ${row.noradId}`, row.cosparId].filter(Boolean).join(" · "),
      entityLabel: row.name, modelUri: model?.href, previewAlt: `${row.name} 3D model`, position,
      orientationHeading: 0, minimumPixelSize: model?.size ?? 64, modelScale: model?.scale ?? 1, maximumScale: 20000, pointPixelSize: 7,
      pointColor: Color.fromCssColorString(css),
      focusAltitude: { mode: "add", value: 1_000_000 }, noradId: row.noradId,
    }];
  }), [trackedOrbitIds, orbitItemById, assetBindings]);
  /** Drawn by their entity in 3D only; on the flat maps the catalogue draws them like the others. */
  const trackedOrbits = useMemo<TrackedOrbit[]>(() => is3D ? trackedOrbitIds.flatMap((id) => {
    const item = orbitItemById.get(id);
    return item ? [{ ...item, showPath: orbitVisibility[`orbit:${id}`] ?? true }] : [];
  }) : [], [is3D, trackedOrbitIds, orbitItemById, orbitVisibility]);
  const trackedOrbitSet = useMemo(() => new Set(trackedOrbitIds), [trackedOrbitIds]);
  // Models on the objects shown; one on too many objects (11,000 Starlink) is kept for the active and tracked ones, and said.
  const attached = useMemo(() => orbitAttachments(assetBindings, orbitItems, selectedOrbitId, trackedOrbitSet), [assetBindings, orbitItems, selectedOrbitId, trackedOrbitSet]);
  const toaster = useToaster();
  const dismissedWarnings = useDismissedWarnings();
  const limitedModels = attached.limited.filter((model) => !dismissedWarnings.has(model.id));
  const limitedKey = limitedModels.map((model) => model.id).join("|");
  const limitedRef = useRef(limitedModels);
  limitedRef.current = limitedModels;
  useEffect(() => {
    if (!limitedKey) { toaster.dismiss("globe-model-limit"); return; }
    toaster.warning("Too many 3D models: only active and tracked objects shown in 3D", { id: "globe-model-limit", duration: 8000,
      description: limitedRef.current.map((model) => `${model.name} × ${model.count.toLocaleString("en")}`).join(" · ") });
  }, [limitedKey, toaster]);
  const missingTrackedOrbits = trackedOrbitIds.length - trackedOrbitModels.length;
  const toggleTrackedOrbit = useCallback((itemId: string) => {
    setTrackedOrbitIds((previous) => previous.includes(itemId) ? previous.filter((id) => id !== itemId) : [...previous, itemId].slice(-50));
    setLockedModelId((locked) => locked === `orbit:${itemId}` ? null : locked);
  }, []);
  const lockOrbit = useCallback((itemId: string) => {
    setTrackedOrbitIds((previous) => previous.includes(itemId) ? previous : [...previous, itemId].slice(-50));
    setLockedModelId((locked) => locked === `orbit:${itemId}` ? null : `orbit:${itemId}`);
  }, []);
  const trajectoryModels = useMemo<TrackedModel[]>(() => trajectories.items.map(({ id, row }) => {
    const color = Color.fromCssColorString(trajectoryColor(row)) ?? Color.ORANGE;
    return {
      id: `trajectory:${id}`, name: row.label, subtitle: trajectorySummary(row), entityLabel: row.label,
      modelUri: row.modelUrl && assetHref({ url: row.modelUrl }), previewAlt: `${row.label} 3D model`, position: trajectoryPositionProperty(row),
      orientationHeading: row.modelHeading ?? 0, minimumPixelSize: row.modelSize ?? 64, modelScale: row.modelScale ?? 1, maximumScale: 20000,
      pointPixelSize: 6, pointColor: color, path: { positions: trajectoryPathPositions(row), color },
      // Half as high again as it flies, 500 m above at least.
      focusAltitude: { mode: "add", value: Math.max(500, row.maxAltitudeM / 2) },
    };
  }), [trajectories.items]);
  /** The trajectories shown and the catalogue objects added by the user: one list for the panel, the lock and the scene. */
  const trackedModels = useMemo(() => [...trajectoryModels, ...trackedOrbitModels], [trajectoryModels, trackedOrbitModels]);
  const selectOrbit = useCallback((id: string | null) => {
    setSelectedOrbitId(id);
    if (id) setSelectedTrackId(null);
  }, []);

  const providerGroups = useMemo(() => {
    const groups = new Map<
      ImageryKind,
      typeof providers
    >();
    providers.forEach((provider) => {
      const key = provider.type;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)?.push(provider);
    });
    return groups;
  }, [providers]);

  const telemetryByModel = useMemo(() => {
    return trackedModels.reduce<
      Record<string, { coordinates: string; altitude: string; speed: string; attitude: Attitude | null }>
    >((acc, trackedModel) => {
      const point = trackedModel.position.getValue(timelineTime);
      const nextPoint = trackedModel.position.getValue(
        JulianDate.addSeconds(timelineTime, 1, new JulianDate())
      );

      if (!point) {
        acc[trackedModel.id] = {
          coordinates: "--",
          altitude: "--",
          speed: "--",
          attitude: null,
        };
        return acc;
      }

      const cartographic = Cartographic.fromCartesian(point);
      const latitude = CesiumMath.toDegrees(cartographic.latitude);
      const longitude = CesiumMath.toDegrees(cartographic.longitude);
      const altitudeKm = cartographic.height / 1000;
      const speedMs = nextPoint ? Cartesian3.distance(point, nextPoint) : 0;

      acc[trackedModel.id] = {
        coordinates: `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}°`,
        altitude: `${altitudeKm.toFixed(1)} km`,
        speed: `${Math.round(speedMs)} m/s`,
        attitude: attitudeAt(trackedModel.position, timelineTime),
      };

      return acc;
    }, {});
  }, [trackedModels, timelineTime]);

  const currentSeconds = useMemo(
    () => Math.round(timelineOrbits * orbitalPeriodSeconds),
    [timelineOrbits, orbitalPeriodSeconds]
  );
  const timelineOffsetMs = useMemo(() => {
    const elapsedWallMs = Date.now() - startEpochMs;
    const simulatedMs = timelineOrbits * orbitalPeriodSeconds * 1000;
    return simulatedMs - elapsedWallMs;
  }, [startEpochMs, timelineOrbits, orbitalPeriodSeconds]);
  const wasLiveRef = useRef(true);
  // Compared with the clock of the last frame, not of this render: a slow render is not a gap.
  const isLive = isNearLive((timelineOrbits - wallOrbitsRef.current) * orbitalPeriodSeconds * 1000, wasLiveRef.current);
  useEffect(() => { wasLiveRef.current = isLive; }, [isLive]);
  const goLive = () => {
    const elapsedWallMs = Date.now() - startEpochMs;
    const liveOrbits = elapsedWallMs / (orbitalPeriodSeconds * 1000);
    liveOrbitsRef.current = liveOrbits;
    wallOrbitsRef.current = liveOrbits;
    setTimelineOrbits(liveOrbits);
  };
    const [timeDisplayMode, setTimeDisplayMode] = useState<"seconds" | "clock">(() => {
        if (typeof window === "undefined") {
            return "clock";
        }
        return (window.localStorage?.getItem("globeTimeDisplayMode") as "seconds" | "clock") || "clock";
    });

    useEffect(() => {
        if (typeof window === "undefined") {
            return;
        }
        window.localStorage?.setItem("globeTimeDisplayMode", timeDisplayMode);
    }, [timeDisplayMode]);

const formatSeconds = (seconds: number) => {
    const absSeconds = Math.abs(seconds);
    const days = Math.floor(absSeconds / 86400);
    const hours = Math.floor((absSeconds % 86400) / 3600);
    const minutes = Math.floor((absSeconds % 3600) / 60);
    const secs = absSeconds % 60;
    const sign = seconds >= 0 ? "" : "-";
    
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
    
    return `${sign}${parts.join("")}`;
};

const timeLabel = useMemo(() => {
    if (timeDisplayMode === "seconds") {
        return formatSeconds(currentSeconds);
    }
  const timeDate = new Date(Date.now() + timelineOffsetMs);
    return timeDate.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
}, [currentSeconds, timeDisplayMode, timelineOffsetMs]);
/** The day shown, above the time, when it is not today. */
const dateLabel = useMemo(() => {
    if (timeDisplayMode === "seconds") return null;
    const timeDate = new Date(Date.now() + timelineOffsetMs);
    return timeDate.toDateString() === new Date().toDateString() ? null
        : timeDate.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}, [timeDisplayMode, timelineOffsetMs]);

  const [isPlaying, setIsPlaying] = useState(true);
  const [timeWarp, setTimeWarp] = useState(1);
  // The hour-per-second speed is only offered along with a dated layer.
  const fastPlayback = layerEvents.length > 0;
  useEffect(() => { if (!fastPlayback) setTimeWarp((previous) => previous > 20 ? 1 : previous); }, [fastPlayback]);

  const viewerRef = useRef<CesiumComponentRef<CesiumViewer>>(null);
  useSavedCamera(viewerRef);
  const toolbarRef = useRef<HTMLDivElement>(null);
  // The toolbar wraps on narrow screens (phones): panels start under it, whatever its height (--globe-top).
  const [toolbarHeight, setToolbarHeight] = useState(44);
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(() => setToolbarHeight(Math.ceil(bar.getBoundingClientRect().height)));
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  const entityElementsRef = useRef<Record<string, CesiumEntity>>({});
  const [lockedModelId, setLockedModelId] = useState<string | null>(null);
  const earthCentered = useEarthCentered(viewerRef);
  const [expandedPanels, setExpandedPanels] = useState<Record<string, boolean>>(
    {}
  );

  useEffect(() => {
    let frameId = 0;
    const applyViewMode = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer) {
        frameId = window.requestAnimationFrame(applyViewMode);
        return;
      }
      applyGlobeViewMode(viewer, viewMode);
    };
    applyViewMode();
    return () => window.cancelAnimationFrame(frameId);
  }, [viewMode]);

  useEffect(() => () => locationRequest.current?.abort(), []);
  useEffect(() => {
    if (showLocationSearch) locationSearchInput.current?.focus();
  }, [showLocationSearch]);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing
        || document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (event.key === "Escape" && showLocationSearch) {
        setShowLocationSearch(false);
        return;
      }
      if (event.composedPath().some((target) => target instanceof HTMLElement
        && (target.isContentEditable || target.matches('input:not([type="checkbox"]), textarea, select, [role="textbox"], [role="combobox"], [role="menu"], [role="menuitem"]')))) return;
      const shortcut = getGlobeShortcut(event);
      if (shortcut === "Space" && event.target instanceof HTMLElement && event.target.closest("button, input")) return;
      const button = shortcut && toolbarRef.current?.querySelector<HTMLButtonElement>(`button[aria-keyshortcuts~="${shortcut}"]`);
      if (button && !button.disabled) {
        event.preventDefault();
        if (shortcut === "Space") setShowLocationSearch(true);
        else button.click();
      } else if (shortcut && displayShortcuts.current[shortcut]) {
        event.preventDefault();
        displayShortcuts.current[shortcut]();
      } else if (satelliteMode && event.key === "Enter" && !event.repeat
        && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey
        && !(event.target instanceof HTMLElement && event.target.closest("button"))) {
        event.preventDefault();
        setAreaLocked((previous) => !previous);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [satelliteMode, showLocationSearch]);

  useEffect(() => {
    let frameId = 0;
    let restore: (() => void) | undefined;
    const applyLock = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer) {
        frameId = window.requestAnimationFrame(applyLock);
        return;
      }
      const controller = viewer.scene.screenSpaceCameraController;
      const previous = controller.enableInputs;
      if (satelliteMode && areaLocked) {
        viewer.camera.cancelFlight();
        viewer.trackedEntity = undefined;
        setLockedModelId(null);
        locationRequest.current?.abort();
        setLocationSearching(false);
      }
      controller.enableInputs = !(satelliteMode && areaLocked);
      restore = () => { controller.enableInputs = previous; };
    };
    applyLock();
    return () => {
      window.cancelAnimationFrame(frameId);
      restore?.();
    };
  }, [satelliteMode, areaLocked]);

  // The search bar belongs to the open graph when it is searchable (Searchable locations node), for its objects or its locations.
  const searchableSource = useMemo(() => [
    ...graphTrackSources.filter((source) => visibleTrackSources.includes(trackSourceKey(source))),
    ...graphLocationSources.filter((source) => visibleLocationSources.includes(locationSourceKey(source))),
  ].find((source) => source.search), [graphTrackSources, visibleTrackSources, graphLocationSources, visibleLocationSources]);
  const sourcesOpenRef = useRef(isSourcesPanelOpen);
  sourcesOpenRef.current = isSourcesPanelOpen;
  const flyToTracks = useCallback((shown: TrackItem[]) => {
    const points = shown.flatMap((item) => {
      const position = trackPositionAt(item.row, Date.now() - item.clockOffset);
      return position ? [Cartesian3.fromDegrees(position.longitude, position.latitude, position.altitude)] : [];
    });
    if (!points.length || areaLockedRef.current) return;
    setLockedModelId(null);
    const sphere = BoundingSphere.fromPoints(points);
    // Far enough to see where it is, not only what it flies over.
    sphere.radius = Math.max(sphere.radius * 1.3, 60_000);
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer) return;
    const { camera, canvas, scene } = viewer;
    const width = canvas.clientWidth;
    const panelsWidth = DETAILS_WIDTH + (sourcesOpenRef.current ? SOURCES_WIDTH : 0);
    // One object comes with its details, which may cover the middle of the screen: it is placed in what they leave free.
    if (shown.length === 1 && scene.mode === SceneMode.SCENE3D && width >= 900 && width / 2 < panelsWidth + 40) {
      const range = sphere.radius * 4;
      const heading = camera.heading;
      const fov = (camera.frustum as PerspectiveFrustum).fov ?? Math.PI / 3;
      const shift = panelsWidth / 2 * (2 * range * Math.tan(fov / 2) / width);
      const local = new Cartesian3(-shift * Math.cos(heading), shift * Math.sin(heading), 0);
      const center = Matrix4.multiplyByPoint(Transforms.eastNorthUpToFixedFrame(sphere.center), local, new Cartesian3());
      camera.flyToBoundingSphere(new BoundingSphere(center, sphere.radius), { duration: 1.2, offset: new HeadingPitchRange(heading, Math.min(camera.pitch, -Math.PI / 4), range) });
      return;
    }
    camera.flyToBoundingSphere(sphere, { duration: 1.2 });
  }, []);
  const cursorRef = useRef(cursorMs);
  cursorRef.current = cursorMs;
  useEffect(() => {
    const found = arrivingTrajectory ? trajectories.items.filter((item) => item.id === arrivingTrajectory || item.id.startsWith(`${arrivingTrajectory}|`)) : [];
    if (!found.length) return;
    const events = trajectoryEvents(found);
    // Recorded at another time: nothing would move here.
    if (events.length === found.length && !events.some((event) => event.start <= cursorRef.current && cursorRef.current < event.end)) seekTo(Math.min(...events.map((event) => event.start)));
    const sphere = BoundingSphere.fromPoints(found.flatMap((item) => trajectoryPathPositions(item.row)));
    sphere.radius = Math.max(sphere.radius * 1.2, 300);
    // Arriving from Graph, the globe only exists a few frames later.
    let frameId = 0;
    const fly = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer) { frameId = window.requestAnimationFrame(fly); return; }
      setArrivingTrajectory(null);
      if (areaLockedRef.current) return;
      setLockedModelId(null);
      viewer.camera.flyToBoundingSphere(sphere, { duration: 1.2 });
    };
    fly();
    return () => window.cancelAnimationFrame(frameId);
  }, [arrivingTrajectory, trajectories.items, seekTo]);
  const searchGraph = useCallback((query: string) => {
    setLocationQuery(query);
    setLocationError("");
    setGraphSearch(query);
    clearSourceSearches();
    setSelectedTrackId(null);
    if (visibleTrackSources.length) setIsSourcesPanelOpen(true);
  }, [visibleTrackSources, clearSourceSearches]);
  // No searchable graph on screen any more: the bar searches places again.
  const hasSearchable = !!searchableSource;
  useEffect(() => { if (!hasSearchable) setGraphSearch((previous) => { if (previous) setLocationQuery(""); return ""; }); }, [hasSearchable]);
  // The first answer to a search: go to what it found (a single object opens its details).
  const answeredSearch = useRef("");
  useEffect(() => {
    if (!graphSearch) { answeredSearch.current = ""; return; }
    if (answeredSearch.current === graphSearch) return;
    const keys = Object.keys(trackStates).filter((key) => graphTrackSources.some((source) => source.search && trackSourceKey(source) === key));
    if (!keys.length || keys.some((key) => trackStates[key].query !== graphSearch)) return;
    answeredSearch.current = graphSearch;
    const found = trackItemsAll.filter((item) => keys.some((key) => item.id.startsWith(`${key}|`)));
    if (found.length === 1) selectTrack(found[0].id);
    flyToTracks(found);
  }, [graphSearch, trackStates, trackItemsAll, graphTrackSources, flyToTracks, selectTrack]);

  const searchLocation = async () => {
    const query = locationQuery.trim();
    if (searchableSource && !showLocationSearch) { searchGraph(query); return; }
    if (!query || (satelliteMode && areaLocked)) return;
    locationRequest.current?.abort();
    const controller = new AbortController();
    locationRequest.current = controller;
    setLocationSearching(true);
    setLocationError("");
    try {
      const locations = await searchMapLocations(query, controller.signal);
      if (controller.signal.aborted || areaLockedRef.current) return;
      if (!locations.length) {
        setLocationError("No locations found.");
        return;
      }
      const result = locations[0];
      setLocationResults((previous) => [...previous, result]);
      setLocationActionError("");
      setLockedModelId(null);
      viewerRef.current?.cesiumElement?.camera.flyTo({
        destination: Cartesian3.fromDegrees(result.lng, result.lat, 15000),
      });
      setLocationQuery("");
      setShowLocationSearch(false);
    } catch (error) {
      if (!controller.signal.aborted) setLocationError(error instanceof Error ? error.message : "Location search failed.");
    } finally {
      if (locationRequest.current === controller) setLocationSearching(false);
    }
  };

  /** Goes to a location of the Sources window, and to its date when it has one. */
  const focusLocation = (row: Row) => {
    if (typeof row.latitude !== "number" || typeof row.longitude !== "number") return;
    setLockedModelId(null);
    const dates = periodOfRow(row);
    // Outside the picked period it would stay hidden: back to the cursor, on its start.
    if (dates && period && filterByTime) {
      if (!(dates.start < period.end && dates.end > period.start)) { setPeriod(null); seekTo(dates.start); }
    } else if (dates && !(dates.start <= cursorMs && cursorMs < dates.end)) seekTo(dates.start);
    viewerRef.current?.cesiumElement?.camera.flyTo({
      destination: Cartesian3.fromDegrees(row.longitude, row.latitude, (typeof row.altitude === "number" ? row.altitude : 0) + 1500),
    });
  };
  const selectedTrack = selectedTrackId ? trackItems.find((item) => item.id === selectedTrackId) : undefined;
  const selectedOrbit = selectedOrbitId ? orbitItems.find((item) => item.id === selectedOrbitId) : undefined;

  const [sunlightEnabled, setSunlightEnabled] = useState(() => {
    if (typeof window === "undefined") {
      return true;
    }
    return window.localStorage?.getItem("globeSunlight") === "1";
  });

  const switchView = (mode: ViewMode) => {
    if (mode === viewMode) return;
    setAreaLocked(false);
    setSatelliteMode(false);
    setLockedModelId(null);
    setViewMode(mode);
  };
  const toggleLabels = () => setShowPlaceLabels((previous) => !previous);
  const toggleSunlight = () => setSunlightEnabled((previous) => !previous);
  const toggleGrid = () => setShowGrid((previous) => !previous);
  /** Opens the Layers panel on its Display section; closes the panel when that section already shows. */
  const toggleDisplayOptions = () => {
    setIsLayerPanelOpen(!(isLayerPanelOpen && isDisplayOpen));
    setIsDisplayOpen(true);
  };
  // The controls of the Layers panel have no button in the toolbar: their shortcuts work whether the panel is open or not.
  displayShortcuts.current = {
    D: () => switchView(is3D ? "2d" : "3d"),
    L: toggleLabels,
    H: toggleSunlight,
    ...(is3D ? {} : { G: toggleGrid }),
    P: toggleDisplayOptions,
    O: toggleDisplayOptions,
  };

  const playStateRef = useRef({
    isPlaying: false,
    timeWarp: 20,
  });

  useEffect(() => {
    if (viewerRef.current?.cesiumElement) {
      viewerRef.current.cesiumElement.clock.currentTime = timelineTime;
    }
  }, [timelineTime]);

  useEffect(() => {
    const viewer = viewerRef.current?.cesiumElement;
    if (!viewer) {
      return;
    }

    if (!is3D || !lockedModelId) {
      viewer.trackedEntity = undefined;
      return;
    }

    // Locked and tracked in one click: its entity only exists a few frames later.
    let frameId = 0;
    const follow = () => {
      const entity = entityElementsRef.current[lockedModelId];
      viewer.trackedEntity = entity;
      if (!entity) frameId = window.requestAnimationFrame(follow);
    };
    follow();
    return () => window.cancelAnimationFrame(frameId);
  }, [is3D, lockedModelId, trackedModels]);

  useEffect(() => {
    playStateRef.current = { isPlaying, timeWarp };
  }, [isPlaying, timeWarp]);

  useEffect(() => {
    if (!timelineAvailable) return;
    let frameId = 0;
    let lastTime = performance.now();
    const tick = (now: number) => {
      const delta = (now - lastTime) / 1000;
      const safeDelta = Math.min(Math.max(delta, 0), 0.25);
      lastTime = now;
      const { isPlaying: playing, timeWarp: warp } = playStateRef.current;
      // Live at x1, the time is read from the wall clock: summed frame durations fall behind on slow frames and in hidden tabs.
      const followed = playing && warp === 1 ? liveOrbitsRef.current : null;
      const live = (Date.now() - startEpochMs) / 1000 / orbitalPeriodSeconds;
      liveOrbitsRef.current = followed === null ? null : live;
      wallOrbitsRef.current = live;
      if (playing) {
        const step = (safeDelta * warp) / orbitalPeriodSeconds;
        setTimelineOrbits((prev) => prev === followed ? live : prev + step);
      }
      frameId = window.requestAnimationFrame(tick);
    };
    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [timelineAvailable, orbitalPeriodSeconds, startEpochMs]);

  useEffect(() => {
    let frameId = 0;

    const applyLighting = () => {
      const viewer = viewerRef.current?.cesiumElement;
      if (!viewer) {
        frameId = window.requestAnimationFrame(applyLighting);
        return;
      }
      viewer.scene.globe.enableLighting = sunlightEnabled;
    };

    applyLighting();

    return () => {
      if (frameId) {
        window.cancelAnimationFrame(frameId);
      }
    };
  }, [sunlightEnabled]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage?.setItem("globeSunlight", sunlightEnabled ? "1" : "0");
  }, [sunlightEnabled]);


  const offsetRotationFromTrajectory = (
    positionProperty: PositionProperty,
    headingDegrees: number
  ) => {
    const velocityOrientation = new VelocityOrientationProperty(positionProperty);
    const offsetQuat = Quaternion.fromHeadingPitchRoll(
      new HeadingPitchRoll(CesiumMath.toRadians(headingDegrees), 0, 0)
    );

    return new CallbackProperty((time) => {
      const base = velocityOrientation.getValue(time);
      if (!base) return base;
      return Quaternion.multiply(base, offsetQuat, new Quaternion());
    }, false);
  };

  return (
    <div className="relative h-full w-full overflow-hidden bg-gray-950 text-white"
      style={{ "--globe-bottom": `${timelineHeight}px`, "--globe-top": `${toolbarHeight}px`, "--globe-left": map.annotating ? "3.25rem" : "0px" } as React.CSSProperties}>
      <Viewer
        ref={viewerRef}
        className="absolute h-full w-full"
        baseLayerPicker={false}
        baseLayer={false}
        geocoder={false}
        homeButton={false}
        navigationHelpButton={false}
        sceneModePicker={false}
        timeline={false}
        animation={false}
        infoBox={false}
        selectionIndicator={false}
        fullscreenButton={false}
        shouldAnimate={false}
    >
      <ImageryLayer
        key={activeProviderName}
        index={0}
        imageryProvider={imageryProvider.provider}
      />
      {providers.filter((item) => item.type === "layer" && activeLayers.includes(item.name)).map((item) => (
        <ImageryLayer key={item.name} imageryProvider={item.provider} />
      ))}
      {shownLayers.map(({ key, state }) => state?.layer && <LayerOnGlobe key={key} layer={state.layer} cursorMs={cursorMs} chosen={layerDisplays[key]} />)}
      {showPlaceLabels && <ImageryLayer imageryProvider={labelsProvider} />}
      {!is3D && showGrid && <ImageryLayer imageryProvider={gridProvider} />}
      {locationResults.map((item, index) => (
        <Entity key={`location-${index}`} position={Cartesian3.fromDegrees(item.lng, item.lat)} name={item.name}
          point={{ pixelSize: 10, color: Color.ORANGE, outlineColor: Color.WHITE, outlineWidth: 2 }}
          label={{ text: item.name, font: "12px sans-serif", fillColor: Color.WHITE, showBackground: true, backgroundColor: Color.fromCssColorString("rgba(0,0,0,0.7)"), pixelOffset: new Cartesian2(12, -18) }} />
      ))}
      {locationDisplay === "heatmap"
        ? <LocationHeatmap locations={mapLocations} visibleSources={visibleLocationSources} />
        : <>
          <LocationPoints locations={mapLocations} visibleSources={pointSources} showLabels={showPlaceLabels} grouped={locationDisplay === "gather"} interactive={!map.annotating} />
          {imageSources.map((source) => <LocationImages key={locationSourceKey(source)} rows={mapLocations[locationSourceKey(source)] ?? NO_ROWS} style={source.images!}
            grouped={locationDisplay === "gather"} interactive={!map.annotating} onSelect={setSelectedImages} />)}
        </>}
      {graphEnabled && (orbitItems.length > 0 || trackedOrbits.length > 0) && <OrbitObjects items={orbitItems} tracked={trackedOrbits} date={orbitDate} selectedId={selectedOrbitId}
        showLabels={showPlaceLabels} pathMode={orbitPathMode} pathLimit={orbitPathLimit} frame={is3D ? orbitFrame : "relative"} onSelect={map.annotating ? ignoreClick : selectOrbit} />}
      {graphEnabled && visibleTrackSources.length > 0 && <TrackObjects items={trackItems} trails={shownTrails} destination={destination} selectedId={selectedTrackId}
        showLabels={showPlaceLabels} trailMode={orbitPathMode} trailLimit={orbitPathLimit} onSelect={map.annotating ? ignoreClick : selectTrack} />}
      {graphEnabled && <AttachedAssets bindings={assetBindings} orbits={attached.shown} locations={mapLocations}
        visibleLocationSources={visibleLocationSources} date={orbitDate} showLabels={showPlaceLabels} />}
      {is3D && trackedModels.map((trackedModel) => (
        <Entity
          key={trackedModel.id}
          id={trackedModel.id}
          ref={(entity) => {
            if (entity?.cesiumElement) {
              entityElementsRef.current[trackedModel.id] = entity.cesiumElement;
              return;
            }
            delete entityElementsRef.current[trackedModel.id];
          }}
          name={trackedModel.name}
          position={trackedModel.position}
          orientation={offsetRotationFromTrajectory(
            trackedModel.position,
            trackedModel.orientationHeading
          )}
          model={
            trackedModel.modelUri
              ? {
                  uri: trackedModel.modelUri,
                  show: objectVisibility[trackedModel.id] ?? true,
                  minimumPixelSize: trackedModel.minimumPixelSize,
                  maximumScale: trackedModel.maximumScale,
                  scale: trackedModel.modelScale,
                }
              : undefined
          }
          point={{
            show: objectVisibility[trackedModel.id] ?? true,
            pixelSize: trackedModel.pointPixelSize,
            color: trackedModel.pointColor,
            outlineColor: Color.WHITE,
            outlineWidth: 1,
          }}
          label={{
            show: objectVisibility[trackedModel.id] ?? true,
            text: trackedModel.entityLabel,
            font: "12px sans-serif",
            fillColor: Color.WHITE,
            showBackground: true,
            backgroundColor: Color.fromCssColorString("rgba(0,0,0,0.55)"),
            pixelOffset: new Cartesian2(12, -18),
          }}
        />
      ))}
      {is3D && trackedModels.map(({ id, path }) => path && <TrajectoryPath key={`path-${id}`} positions={path.positions} color={path.color}
        show={showOrbits && (orbitVisibility[id] ?? true)} />)}
      <AnnotationLayer map={map} controls={drawingControls} menuEnabled={!satelliteMode || map.annotating} onMenu={openAnnotationMenu} onDrawing={setDrawingCount} />
    </Viewer>
      <div className="pointer-events-none absolute inset-0">
        {satelliteMode && (
          <div className="absolute inset-0">
            <div className={`absolute inset-x-0 top-0 h-[15%] bg-black/30 ${areaLocked ? "backdrop-blur-sm" : ""}`} />
            <div className={`absolute inset-x-0 bottom-0 h-[15%] bg-black/30 ${areaLocked ? "backdrop-blur-sm" : ""}`} />
            <div className={`absolute left-0 top-[15%] h-[70%] w-[12.5%] bg-black/30 ${areaLocked ? "backdrop-blur-sm" : ""}`} />
            <div className={`absolute right-0 top-[15%] h-[70%] w-[12.5%] bg-black/30 ${areaLocked ? "backdrop-blur-sm" : ""}`} />
            <div className="absolute left-[12.5%] top-[15%] h-6 w-6 border-l-2 border-t-2 border-white" />
            <div className="absolute right-[12.5%] top-[15%] h-6 w-6 border-r-2 border-t-2 border-white" />
            <div className="absolute bottom-[15%] left-[12.5%] h-6 w-6 border-b-2 border-l-2 border-white" />
            <div className="absolute bottom-[15%] right-[12.5%] h-6 w-6 border-b-2 border-r-2 border-white" />
            <div className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 transition-all ${areaLocked ? "h-[70%] w-[75%]" : "h-32 w-32"}`}>
              <div className="absolute left-0 top-1/2 h-1 w-6 -translate-y-1/2 border border-black bg-white/90" />
              <div className="absolute right-0 top-1/2 h-1 w-6 -translate-y-1/2 border border-black bg-white/90" />
              <div className="absolute left-1/2 top-0 h-6 w-1 -translate-x-1/2 border border-black bg-white/90" />
              <div className="absolute bottom-0 left-1/2 h-6 w-1 -translate-x-1/2 border border-black bg-white/90" />
            </div>
            <div className="absolute left-1/2 top-[16%] -translate-x-1/2 text-xl font-semibold">{areaLocked ? "AREA LOCKED" : "Select an area"}</div>
            <div className="absolute bottom-[15%] right-[12.5%] translate-y-6 text-xs">Enter to {areaLocked ? "unlock" : "lock"} area</div>
            <button type="button" onClick={() => setAreaLocked((previous) => !previous)} className="pointer-events-auto absolute bottom-20 left-1/2 z-10 -translate-x-1/2 rounded border border-white/20 bg-black/70 px-3 py-1 text-xs">{areaLocked ? "Unlock area" : "Lock area"}</button>
            <div className="pointer-events-auto"><SatelliteTimeline /></div>
          </div>
        )}
        <AnnotationOverlay ref={annotationOverlay} map={map} viewerRef={viewerRef} controls={drawingControls} drawingCount={drawingCount} panelSlot={rightPanels}
          cameraLocked={isAreaLocked} onMoveCamera={releaseCamera} onSave={saveMap} />
        {mapDialog && <SaveMapDialog title={mapDialog === "new" ? "New map" : "Save map"} folder={map.folder ?? ""}
          initialName={mapDialog === "save" && map.filePath ? `${mapName(map.filePath)} copy` : ""} onClose={() => setMapDialog(null)}
          onSave={async (name, folder) => {
            await map.createFile(name, folder, mapDialog === "new" ? "empty" : "current");
            if (mapDialog === "new") map.setAnnotating(true);
          }} />}
        <div ref={toolbarRef} className="pointer-events-auto absolute left-0 right-0 top-0 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-white/10 bg-black/60 px-4 py-1 text-xs backdrop-blur-sm max-sm:px-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div role="group" aria-label="Location search" className="flex w-[22rem] max-w-full items-center gap-1.5">
            <form onSubmit={(event) => { event.preventDefault(); void searchLocation(); }} className="min-w-0 flex-1">
              <SearchBar
                label={searchableSource ? `Search ${searchableSource.name}` : "Search locations"}
                title={searchableSource ? `Searches through the graph “${searchableSource.name}”. Places: Space.` : undefined}
                placeholder={searchableSource?.search ? searchableSource.search.placeholder : isAreaLocked ? "Unlock the area to search" : "Search locations..."}
                value={locationQuery}
                maxLength={200}
                onChange={(event) => { setLocationQuery(event.target.value); setLocationError(""); }}
                disabled={isAreaLocked && !searchableSource}
                aria-describedby={locationError && !showLocationSearch ? "toolbar-location-error" : undefined}
              />
            </form>
          </div>
          <div role="group" aria-label="Sources" className="flex items-center gap-1.5 border-l border-white/20 pl-2">
            {graphEnabled && <ToolbarButton
              shortcut="R"
              icon={<FaFolder />}
              active={isSourcesPanelOpen}
              onClick={() => setIsSourcesPanelOpen((previous) => !previous)}
              activeClassName="border-blue-300/60 bg-blue-300/30 text-blue-100"
              inactiveClassName="border-white/10 bg-blue-300/10 text-blue-200 hover:bg-white/10"
              aria-label="Sources"
              aria-pressed={isSourcesPanelOpen}
              title={activeSearches.length ? `Sources: the map only shows ${activeSearches.map((search) => `“${search}”`).join(", ")}` : "Sources: what is on the map"}
            />}
            {activeSearches.length > 0 && !isSourcesPanelOpen && <button type="button" onClick={clearSourceSearches} title="Clear the search of the sources" className="flex max-w-40 items-center gap-1 rounded-md border border-blue-300/30 bg-blue-300/10 px-1.5 py-1 text-[11px] text-blue-100 hover:bg-white/10"><span className="truncate">{activeSearches.join(", ")}</span><LuX className="h-3 w-3 shrink-0" /></button>}
          </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <div role="group" aria-label="Search and location tools" className="flex items-center gap-1.5">
            {/* First of its group: the other buttons stay in place when it comes and goes. */}
            {!earthCentered && <ToolbarButton
              shortcut="W Escape"
              icon={<LuCrosshair />}
              onClick={() => {
                const viewer = viewerRef.current?.cesiumElement;
                if (!viewer) return;
                releaseCamera();
                centerOnEarth(viewer);
              }}
              inactiveClassName="border-white/10 bg-sky-400/10 text-gray-100 hover:bg-white/10"
              aria-label="Center on the Earth"
              title="Center on the Earth: stop following, stay over the same place"
            />}
            <ToolbarButton
              shortcut="F Space"
              icon={<FaMagnifyingGlass />}
              active={showLocationSearch}
              onClick={() => setShowLocationSearch((previous) => !previous)}
              activeClassName="border-sky-300/60 bg-sky-300/30 text-sky-100"
              inactiveClassName="border-white/10 bg-sky-300/10 text-gray-200 hover:bg-white/10"
              aria-label="Search locations"
              aria-pressed={showLocationSearch}
              title="Search locations"
            />
            <ToolbarButton
              shortcut="M"
              icon={<FaLocationArrow />}
              iconClassName="h-3 w-3"
              onClick={() => {
                if (areaLockedRef.current) return;
                if (!navigator.geolocation) {
                  toaster.error("Geolocation is unavailable");
                  return;
                }
                navigator.geolocation.getCurrentPosition((position) => {
                  if (areaLockedRef.current) return;
                  const { latitude, longitude } = position.coords;
                  viewerRef.current?.cesiumElement?.camera.flyTo({
                    destination: Cartesian3.fromDegrees(longitude, latitude, 1500),
                  });
                }, (error) => toaster.error("Unable to locate you", { description: error.message }));
              }}
              inactiveClassName="border-white/10 bg-sky-400/10 text-gray-100 hover:bg-white/10"
              aria-label="Go to location"
              title="Go to my location"
              disabled={isAreaLocked}
            />
          </div>
          <div role="group" aria-label="Annotations" className="flex items-center gap-1.5 border-l border-white/20 pl-2">
            <ToolbarButton
              shortcut="N"
              icon={<TbPolygon />}
              active={map.annotating}
              onClick={() => map.setAnnotating(!map.annotating)}
              activeClassName="border-orange-300/60 bg-orange-300/30 text-orange-100"
              inactiveClassName="border-white/10 bg-orange-300/10 text-orange-200 hover:bg-white/10"
              aria-label="Annotate"
              aria-pressed={map.annotating}
              title="Annotate: draw zones, place points, measure"
            />
          </div>
          <div role="group" aria-label="Panels" className="flex items-center gap-1.5 border-l border-white/20 pl-2">
            {is3D && <ToolbarButton
              shortcut="T"
              icon={<MdFilterCenterFocus />}
              iconClassName="h-5 w-5"
              active={isTrackedModelsPanelOpen}
              onClick={() => {
                setIsTrackedModelsPanelOpen((prev) => !prev);
              }}
              activeClassName="border-rose-400/50 bg-rose-400/30 text-rose-100"
              inactiveClassName="border-white/10 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 hover:border-rose-500/20"
              className="text-[10px] uppercase"
              aria-label="Tracked objects"
              aria-pressed={isTrackedModelsPanelOpen}
              title="Tracked objects"
            />}
            {timelineAvailable && <ToolbarButton
              shortcut="Y"
              icon={<TbTimelineEventFilled />}
              active={isTimelineOpen}
              onClick={() => setIsTimelineOpen((previous) => !previous)}
              activeClassName="border-sky-300/60 bg-sky-300/30 text-sky-100"
              inactiveClassName="border-white/10 bg-sky-300/10 text-gray-200 hover:bg-white/10"
              aria-label="Toggle Timeline"
              aria-pressed={isTimelineOpen}
              title="Timeline"
            />}
            {!is3D && <ToolbarButton
              shortcut="V"
              icon={<LuScan />}
              active={satelliteMode}
              onClick={() => {
                setSatelliteMode((previous) => !previous);
                setAreaLocked(false);
              }}
              activeClassName="border-blue-300/60 bg-blue-300/30 text-blue-100"
              inactiveClassName="border-white/10 bg-blue-300/10 text-gray-200 hover:bg-white/10"
              aria-label="Satellite imagery mode"
              aria-pressed={satelliteMode}
              title="Satellite area selection"
            />}
            <ToolbarButton
              shortcut="K"
              icon={<FaLayerGroup />}
              active={isLayerPanelOpen}
              onClick={() => setIsLayerPanelOpen((prev) => !prev)}
              activeClassName="border-emerald-300/60 bg-emerald-300/30 text-emerald-100"
              inactiveClassName="border-white/10 bg-emerald-300/10 text-gray-200 hover:bg-white/10"
              aria-label="Layers and display"
              aria-pressed={isLayerPanelOpen}
              title="Layers and display"
            />
          </div>
          </div>
        </div>
        {!showLocationSearch && (locationError || locationSearching) && (
          <div id="toolbar-location-error" role={locationError ? "alert" : "status"} className="absolute left-[calc(var(--globe-left,0px)+0.5rem)] top-[calc(var(--globe-top,2.75rem)+0.5rem)] z-50 rounded border border-white/15 bg-black/90 px-3 py-2 text-xs">
            {locationError || "Searching..."}
          </div>
        )}
        {showLocationSearch && (
          <form onSubmit={(event) => { event.preventDefault(); void searchLocation(); }} className="pointer-events-auto absolute left-1/2 top-1/3 z-[60] w-[min(90%,32rem)] -translate-x-1/2 rounded-xl border border-white/10 bg-black/90 p-3 shadow-xl">
            <input ref={locationSearchInput} aria-label="Search for a location or address" value={locationQuery} onChange={(event) => { setLocationQuery(event.target.value); setLocationError(""); }} placeholder="Search for a location or address" className="w-full bg-transparent text-lg text-white outline-none" />
            <div className="mt-2 flex justify-between text-xs text-white/60"><span>{isAreaLocked ? "Unlock the area to search" : "Enter to search, Esc to close"}</span><button type="submit" disabled={locationSearching || isAreaLocked}>{locationSearching ? "Searching..." : "Search"}</button></div>
            {locationError && <p role="alert" className="mt-2 text-sm text-rose-300">{locationError}</p>}
          </form>
        )}
        {locationResults.length > 0 && !showLocationSearch && (
          <div className="pointer-events-auto absolute bottom-20 left-[calc(var(--globe-left,0px)+0.5rem)] z-40 max-w-72 rounded-lg border border-white/15 bg-black/85 p-3 text-xs">
            <p className="font-semibold">{locationResults[locationResults.length - 1].name}</p>
            <p className="mt-1 text-orange-300">{locationResults[locationResults.length - 1].lat.toFixed(5)}, {locationResults[locationResults.length - 1].lng.toFixed(5)}</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="rounded border border-white/15 px-2 py-1" onClick={() => {
                const result = locationResults[locationResults.length - 1];
                if (!navigator.clipboard) {
                  setLocationActionError("Clipboard is unavailable.");
                  return;
                }
                void navigator.clipboard.writeText(`${result.lat}, ${result.lng}`)
                  .then(() => setLocationActionError(""))
                  .catch(() => setLocationActionError("Unable to copy coordinates."));
              }}>Copy</button>
              <button type="button" disabled={isAreaLocked} className="rounded border border-white/15 px-2 py-1 disabled:opacity-40" onClick={() => {
                const result = locationResults[locationResults.length - 1];
                setLockedModelId(null);
                viewerRef.current?.cesiumElement?.camera.flyTo({ destination: Cartesian3.fromDegrees(result.lng, result.lat, 1500) });
              }}>Zoom</button>
              <button type="button" className="rounded border border-white/15 px-2 py-1" onClick={() => setLocationResults([])}>Close</button>
            </div>
            {locationActionError && <p role="alert" className="mt-2 text-rose-300">{locationActionError}</p>}
          </div>
        )}
        {graphEnabled && largeLocationLoad && <LocationLoadingPanel progress={graphLocationProgress} />}
        {graphEnabled && isSourcesPanelOpen && <SourcesPanel
          entries={shownEntries} available={sourceEntries.length > 0} onRemove={removeSources}
          expanded={expandedGraphs} onExpand={(graphId, open) => setExpandedGraphs((previous) => ({ ...previous, [graphId]: open }))}
          search={sourceSearch} onSearch={setSourceSearch}
          graphSearches={graphSearches} onGraphSearch={(graphId, search) => setGraphSearches((previous) => ({ ...previous, [graphId]: search }))}
          countOf={({ kind, key }) => {
            if (kind === "locations") return locationTotals[key];
            if (kind === "layers") return undefined;
            if (kind === "trajectories") return trajectoriesByOutput.get(key)?.length ?? 0;
            const { all, shown } = kind === "tracks" ? tracksByOutput : orbitsByOutput;
            return all.has(key) ? shown.get(key)?.length ?? 0 : undefined;
          }}
          messageOf={({ kind, key }) => kind === "locations" ? graphLocationMessages[key] : kind === "tracks" ? trackMessages[key] : kind === "orbits" ? orbitMessages[key]
            : kind === "layers" ? layerStates[key]?.error || undefined : undefined}
          warningsOf={({ kind, key }) => kind === "locations" ? graphLocationWarnings[key] : kind === "tracks" ? trackWarnings[key] : kind === "orbits" ? orbitWarnings[key] : undefined}
          renderList={({ kind, key, source }) => {
            if (kind === "locations") return <LocationList source={source} sourceKey={key} search={searchOf(key)} query={graphSearch}
              onTotal={onLocationTotal} onFocus={focusLocation} />;
            if (kind === "tracks") return <TrackList items={tracksByOutput.shown.get(key) ?? NO_TRACKS} total={tracksByOutput.all.get(key)?.length ?? 0} loading={!!trackLoading[key]}
              search={source.search ? graphSearch : ""} onClearSearch={() => searchGraph("")} selectedId={selectedTrackId} onSelect={selectTrack} />;
            if (kind === "orbits") return <OrbitList items={orbitsByOutput.shown.get(key) ?? NO_ORBITS} all={orbitsByOutput.all.get(key) ?? NO_ORBITS} load={orbitLoad}
              filters={orbitFilters[key] ?? NO_FILTERS} onFiltersChange={(filters) => setOrbitFilters((previous) => ({ ...previous, [key]: filters }))}
              selectedId={selectedOrbitId} onSelect={selectOrbit} />;
            if (kind === "trajectories") return trajectories.loading ? null : <TrajectoryList items={trajectoriesByOutput.get(key) ?? []}
              onOpen={(id) => { setIsTrackedModelsPanelOpen(true); setArrivingTrajectory(id); }} />;
            return <p className="text-[11px] text-gray-400">{layerStates[key]?.layer ? "On the map, at the time of the timeline. Its look is in Layers → Display." : layerStates[key]?.error ? "" : "Loading…"}</p>;
          }}
          loading={locationSourcesLoading || orbitSourcesLoading || trackSourcesLoading || trajectories.loading || layerSourcesLoading}
          error={[...new Set([graphLocationError, graphOrbitError, graphTrackError, trajectories.error, graphLayerError].filter(Boolean))].join(" ")}
          notices={limitedModels.map((model) => <Notice key={model.id} onDismiss={() => dismissWarnings([model.id])}>{limitedMessage(model)}</Notice>)}
          onClose={() => setIsSourcesPanelOpen(false)}
        />}
        {graphEnabled && selectedTrack && <TrackWindow key={selectedTrack.id} item={selectedTrack} sources={graphTrackSources} search={graphSearch} beside={isSourcesPanelOpen}
          trailPoints={shownTrails.get(selectedTrack.id)?.length ?? 0} onFound={onWayFound} onFlyTo={() => flyToTracks([selectedTrack])} onClose={() => setSelectedTrackId(null)}
        />}
        {graphEnabled && selectedOrbit && <OrbitWindow key={selectedOrbit.id} item={selectedOrbit} sources={graphOrbitSources} beside={isSourcesPanelOpen}
          tracked={trackedOrbitSet.has(selectedOrbit.id)} onToggleTrack={() => toggleTrackedOrbit(selectedOrbit.id)}
          locked={lockedModelId === `orbit:${selectedOrbit.id}`} onLock={() => lockOrbit(selectedOrbit.id)}
          model={orbitBinding(assetBindings, selectedOrbit, "model")?.href ?? null}
          onFlyTo={() => {
            const point = positionAt(selectedOrbit.row, orbitDate);
            if (!point) return;
            setLockedModelId(null);
            const position = new Cartesian3(point.x, point.y, point.z);
            const outward = Cartesian3.multiplyByScalar(Cartesian3.normalize(position, new Cartesian3()), 2_500_000, new Cartesian3());
            viewerRef.current?.cesiumElement?.camera.flyTo({ destination: Cartesian3.add(position, outward, new Cartesian3()), duration: 1.2 });
          }}
          date={orbitDate}
          onClose={() => setSelectedOrbitId(null)}
        />}
        <div ref={setRightPanels} className="absolute right-2 top-[calc(var(--globe-top,2.75rem)+0.5rem)] flex flex-row items-start justify-end gap-2 max-sm:left-2 max-sm:flex-col max-sm:items-stretch">
          {graphEnabled && selectedImages && <LocationImagePanel rows={selectedImages} onClose={() => setSelectedImages(null)}
            onFocus={(row) => {
              setLockedModelId(null);
              viewerRef.current?.cesiumElement?.camera.flyTo({
                destination: Cartesian3.fromDegrees(row.longitude as number, row.latitude as number, (typeof row.altitude === "number" ? row.altitude : 0) + 1500),
              });
            }} />}
          {/* Tracked models */}
          { isTrackedModelsPanelOpen && is3D && (
            <PanelWindow
              title="Tracked Objects"
              onClose={() => setIsTrackedModelsPanelOpen(false)}
              className={`pointer-events-auto w-80 flex flex-col items-stretch gap-1 border border-white/10 bg-black/50 backdrop-blur-md rounded-lg p-1 max-sm:w-full`}
              headerClassName="px-2 py-1"
              titleClassName="text-md font-semibold normal-case"
              bodyClassName="pt-1"
            >
              <Scrollbar className="pr-1 space-y-2 max-h-[calc(100vh-116px-var(--globe-top,2.75rem)-var(--globe-bottom,0px))]">
                {missingTrackedOrbits > 0 && <p className="px-1 text-[11px] text-gray-400">
                  {missingTrackedOrbits} tracked object{missingTrackedOrbits > 1 ? "s are" : " is"} in a catalogue not shown: turn it on in Sources (R).
                </p>}
                {trajectories.messages.map((message) => <p key={message} role="status" className="px-1 text-[11px] text-amber-300">{message}</p>)}
                {trackedModels.length === 0 && <p className="px-1 text-xs text-gray-400">Nothing tracked: open an object in Sources (R) and choose Track, or show the Trajectories output of a graph.</p>}
                {trackedModels.map((trackedModel) => (
                  <ObjectDetailsPanel
                    key={`panel-${trackedModel.id}`}
                    name={trackedModel.name}
                    subtitle={trackedModel.subtitle}
                    onRemove={trackedModel.id.startsWith("orbit:") ? () => toggleTrackedOrbit(trackedModel.id.slice("orbit:".length)) : undefined}
                    modelUri={trackedModel.modelUri}
                    previewAlt={trackedModel.previewAlt}
                    modelHeading={trackedModel.orientationHeading}
                    position={trackedModel.position}
                    focusAltitude={trackedModel.focusAltitude}
                    timelineTime={timelineTime}
                    telemetry={telemetryByModel[trackedModel.id]}
                    isExpanded={expandedPanels[trackedModel.id] ?? true}
                    isLocked={lockedModelId === trackedModel.id}
                    isVisible={objectVisibility[trackedModel.id] ?? true}
                    isOrbitVisible={orbitVisibility[trackedModel.id] ?? true}
                    showOrbits={showOrbits}
                    onToggleVisibility={() => {
                      const isVisible = objectVisibility[trackedModel.id] ?? true;
                      setObjectVisibility((previous) => ({ ...previous, [trackedModel.id]: !isVisible }));
                      if (isVisible && lockedModelId === trackedModel.id) setLockedModelId(null);
                    }}
                    onToggleOrbit={() => setOrbitVisibility((previous) => ({
                      ...previous,
                      [trackedModel.id]: !(previous[trackedModel.id] ?? true),
                    }))}
                    onToggleExpanded={() =>
                      setExpandedPanels((prev) => ({
                        ...prev,
                        [trackedModel.id]: !(prev[trackedModel.id] ?? true),
                      }))
                    }
                    onToggleLock={() =>
                      setLockedModelId((prev) =>
                        prev === trackedModel.id ? null : trackedModel.id
                      )
                    }
                    onFocus={(destination) => {
                      viewerRef.current?.cesiumElement?.camera.flyTo({
                        destination,
                      });
                      setLockedModelId(null);
                    }}
                  />
                ))}
              </Scrollbar>
            </PanelWindow>
          )}
          { isLayerPanelOpen && (
            <PanelWindow
              title="Layers"
              onClose={() => setIsLayerPanelOpen(false)}
              className="pointer-events-auto w-72 overflow-hidden rounded-lg border border-white/15 bg-black/50 backdrop-blur-md z-50 max-sm:w-full"
              headerClassName="px-3 py-2"
              titleClassName="normal-case"
            >
              <Scrollbar className="max-h-[calc(100vh-111px-var(--globe-top,2.75rem)-var(--globe-bottom,0px))] space-y-3 p-1">
                <CollapsibleSection title="Display" isOpen={isDisplayOpen} onToggle={setIsDisplayOpen}
                  headerRight={<ShortcutKey>P / O</ShortcutKey>} bodyClassName="px-2 pb-2">
                    <div role="group" aria-label="View" className="-mx-1 space-y-0.5">
                      <div className="flex items-center gap-2 px-2 py-1 text-xs text-gray-200">
                        <span className="mr-auto">View</span>
                        <ShortcutKey>D</ShortcutKey>
                        <div role="radiogroup" aria-label="View" className="flex gap-1 rounded-md border border-white/10 bg-black/40 p-0.5">
                          {(["2d", "3d"] as const).map((mode) => <button key={mode} type="button" role="radio" aria-checked={viewMode === mode} aria-keyshortcuts="D"
                            title={mode === "3d" ? "Globe (D)" : "Flat map (D)"} onClick={() => switchView(mode)}
                            className={`rounded px-2.5 py-0.5 text-[11px] font-semibold transition ${viewMode === mode ? "bg-white/20 text-white" : "text-gray-300 hover:bg-white/10"}`}>{mode.toUpperCase()}</button>)}
                        </div>
                      </div>
                      <DisplaySwitch icon={<LuTag />} label="Place labels" shortcut="L" checked={showPlaceLabels} onToggle={toggleLabels} />
                      <DisplaySwitch icon={<LuSun />} label="Lighting" shortcut="H" checked={sunlightEnabled} onToggle={toggleSunlight} />
                      {!is3D && <DisplaySwitch icon={<LuGrid2X2 />} label="Map grid" shortcut="G" checked={showGrid} onToggle={toggleGrid} />}
                    </div>
                    {showLocationDisplay && <section aria-label="Locations" className="mt-3 border-t border-white/10 pt-2.5">
                      <h3 className="mb-1.5 text-[11px] font-medium text-gray-300">Locations</h3>
                      <LocationDisplayPicker value={locationDisplay} onChange={setLocationDisplay} />
                      <label className="mt-2 flex cursor-pointer items-start gap-2 text-xs text-gray-200"
                        title={`Loads up to ${LOCATION_POINT_LIMIT_MORE.toLocaleString("en")} points per folder instead of ${LOCATION_POINT_LIMIT.toLocaleString("en")}. Dots and Gather get slower with that many points: Heatmap stays fast.`}>
                        <input type="checkbox" checked={showMoreLocations} onChange={(event) => setShowMoreLocations(event.target.checked)} className="mt-0.5 accent-green-500" />
                        <span>
                          Show more than {LOCATION_POINT_LIMIT.toLocaleString("en")} points
                          {showMoreLocations && <span className="block text-[11px] text-gray-400">Up to {LOCATION_POINT_LIMIT_MORE.toLocaleString("en")} per folder: Heatmap stays fastest.</span>}
                        </span>
                      </label>
                    </section>}
                    {is3D && <section aria-label="Orbits" className="mt-3 border-t border-white/10 pt-2.5">
                      <h3 className="mb-1.5 text-[11px] font-medium text-gray-300">Orbits</h3>
                      <OrbitPathPicker value={orbitPathMode} onChange={setOrbitPathMode} />
                      <div role="radiogroup" aria-label="Orbit frame" className={`mt-2 grid grid-cols-2 gap-1 rounded-md border border-white/10 bg-black/40 p-0.5 ${orbitPathMode === "none" ? "opacity-40" : ""}`}>
                        {([["absolute", "Absolute", "Closed ellipses, as seen from space (not turning with the Earth)"], ["relative", "Relative", "Tracks over the turning Earth: each revolution drifts west (zigzag)"]] as const).map(([value, label, hint]) =>
                          <button key={value} type="button" role="radio" aria-checked={orbitFrame === value} title={hint} disabled={orbitPathMode === "none"} onClick={() => setOrbitFrame(value)}
                            className={`rounded px-2 py-1 text-[11px] font-semibold transition ${orbitFrame === value ? "bg-violet-500/30 text-white" : "text-gray-300 hover:bg-white/10"}`}>{label}</button>)}
                      </div>
                      {orbitPathMode === "all" && <div role="radiogroup" aria-label="Orbits drawn at most" className="mt-2 flex items-center gap-1 text-[11px]">
                        <span className="mr-auto text-gray-300">Orbits drawn at most</span>
                        {ORBIT_PATH_LIMITS.map((limit) =>
                          <button key={limit} type="button" role="radio" aria-checked={orbitPathLimit === limit} onClick={() => setOrbitPathLimit(limit)}
                            className={`rounded px-2 py-1 font-semibold transition ${orbitPathLimit === limit ? "bg-violet-500/30 text-white" : "text-gray-300 hover:bg-white/10"}`}>{limit.toLocaleString("en")}</button>)}
                      </div>}
                      {orbitPathMode === "all" && orbitItems.length > orbitPathLimit && <p className="mt-1 text-[11px] text-amber-300">
                        {orbitItems.length.toLocaleString("en")} objects: only the {orbitPathLimit.toLocaleString("en")} nearest to the centre of the view, on this side of the Earth, get their orbit. The others are dimmed.
                      </p>}
                    </section>}
                    {shownLayers.length > 0 && <section aria-label="Layers" className="mt-3 border-t border-white/10 pt-2.5">
                      <h3 className="mb-1.5 text-[11px] font-medium text-gray-300">Data layers</h3>
                      <div className="space-y-2">
                        {shownLayers.map(({ key, name, state }) => <div key={key}>
                          {shownLayers.length > 1 && <p className="mb-1 truncate text-[11px] text-gray-400" title={name}>{name}</p>}
                          {state?.layer?.vectors
                            ? <LayerDisplayPicker name={name} value={layerDisplay(state.layer, layerDisplays[key])} onChange={(value) => setLayerDisplays((previous) => ({ ...previous, [key]: value }))} />
                            : <p className="text-[11px] text-gray-400">{state?.layer ? "Heat map only: this layer has no direction." : state?.error ? "This layer could not be loaded." : "Loading…"}</p>}
                        </div>)}
                      </div>
                    </section>}
                </CollapsibleSection>
                {(["satellite", "map", "layer"] as const)
                  .filter((type) => providerGroups.get(type)?.length)
                  .map((type) => (
                    <CollapsibleSection
                      key={type}
                      title={type}
                      headerRight={providerGroups.get(type)?.length ?? 0}
                      bodyClassName="space-y-1 px-1"
                    >
                      {providerGroups.get(type)?.map((item) => {
                        const isActive = item.type === "layer" ? activeLayers.includes(item.name) : item.name === activeProviderName;

                        return (
                          <button
                            key={item.name}
                            type="button"
                            onClick={() => {
                              if (item.type === "layer") {
                                setActiveLayers((previous) => toggleLayer(previous, item.name));
                              } else {
                                setActiveProviderName(item.name);
                              }
                            }}
                            aria-pressed={isActive}
                            className={`group flex w-full items-center justify-between rounded-lg text-left transition ${isActive ? "border-2 border-green-500" : "border-2 border-gray-700"}`}
                            style={{
                              background: `url(${item.provider.url.replace("{s}", "a").replace("{z}", "2").replace("{x}", "2").replace("{y}", "1")})`,
                              backgroundSize: "cover",
                              backgroundPosition: "center",
                            }}
                          >
                            <div
                              className={`rounded-md bg-gradient-to-r ${
                                item.scheme === "light"
                                  ? "from-white/60 via-white/60 to-white/0"
                                  : "from-black/60 via-black/50 to-black/0"
                              } w-full px-1 pl-2 pt-5 pb-1`}
                            >
                              <div
                                className={`text-sm font-semibold ${
                                  item.scheme === "light" ? "text-black" : "text-white"
                                }`}
                              >
                                {item.name}
                              </div>
                              <div
                                className={`text-xs uppercase tracking-wide ${
                                  item.scheme === "light"
                                    ? "text-gray-800"
                                    : "text-gray-200"
                                }`}
                              >
                                {item.label}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </CollapsibleSection>
                  ))}
              </Scrollbar>
            </PanelWindow>
          )}
        </div>
        <LayerLegend layers={shownLayers} cursorMs={cursorMs} onSeek={seekTo} onHide={(key) => setVisibleLayerSources((previous) => previous.filter((item) => item !== key))} />
        {/* Measured, so panels end above the timeline (--globe-bottom) instead of covering it. */}
        { timelineAvailable && isTimelineOpen && <div ref={setTimelineBar} className="pointer-events-none absolute bottom-0 left-0 right-0"><TimelineControls
          setTimelineOrbits={setTimelineOrbits}
          isLive={isLive}
          onGoLive={goLive}
          isPlaying={isPlaying}
          setIsPlaying={setIsPlaying}
          timeLabel={timeLabel}
          dateLabel={dateLabel}
          timeDisplayMode={timeDisplayMode}
          setTimeDisplayMode={setTimeDisplayMode}
          timeWarp={timeWarp}
          setTimeWarp={setTimeWarp}
          fastPlayback={fastPlayback}
          orbitalPeriodSeconds={orbitalPeriodSeconds}
          timelineOffsetMs={timelineOffsetMs}
          cursorMs={cursorMs}
          startMs={startEpochMs}
          events={eventTimeline}
          filterByTime={filterByTime}
          setFilterByTime={setFilterByTime}
          period={period}
          setPeriod={setPeriod}
          onSeek={seekTo}
          formatSeconds={formatSeconds}
        /></div>}
      </div>
    </div>
  );
};

export default GlobePage;