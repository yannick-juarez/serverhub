import { memo, useEffect, useMemo, useRef } from "react";
import { CustomDataSource, useCesium } from "resium";
import { Cartesian3, Color, ConstantProperty, Entity as CesiumEntity, EntityCluster, ScreenSpaceEventHandler, ScreenSpaceEventType, VerticalOrigin } from "cesium";
import type { Row } from "../../../api/graphs";
import { locationRowKey } from "../useLocationPoints";
import ManyLocationPoints from "./ManyLocationPoints";
import { CLUSTER_PIXEL_RANGE, IMAGE_OFFSET, LABEL_BACKGROUND, POINT_OFFSET, bubble, locationColor } from "./location-style";

/** Past this many points, they are drawn without an entity each, which would fill the memory and freeze the camera. */
const MAX_ENTITIES = 2000;

/** The Cesium entity of one point. */
function createEntity(row: Row, showLabels: boolean): CesiumEntity {
  const name = typeof row.label === "string" ? row.label : "";
  const color = locationColor(row.color);
  return new CesiumEntity({
    name,
    position: Cartesian3.fromDegrees(row.longitude as number, row.latitude as number, typeof row.altitude === "number" ? row.altitude : 0),
    point: { pixelSize: 10, color, outlineColor: Color.WHITE, outlineWidth: 2 },
    billboard: typeof row.image === "string" && row.image ? { image: row.image, width: 32, height: 32, pixelOffset: IMAGE_OFFSET } : undefined,
    label: { show: showLabels, text: name, font: "12px sans-serif", fillColor: color, showBackground: true, backgroundColor: LABEL_BACKGROUND, pixelOffset: POINT_OFFSET },
  });
}

/**
 * Keeps the data source's entities equal to the points: only what changed is added or removed, so points already
 * on the globe are left alone when a page arrives. Done here in one synchronous step rather than with one resium
 * <Entity> per point: those mount and unmount asynchronously, and points stayed behind when the timeline moved fast.
 */
function LocationEntities({ points, showLabels }: { points: Map<string, Row>; showLabels: boolean }) {
  const { entityCollection } = useCesium();
  const drawn = useRef(new Map<string, { row: Row; entity: CesiumEntity }>());
  const labelsShown = useRef(showLabels);

  useEffect(() => {
    if (!entityCollection) return;
    const current = drawn.current;
    entityCollection.suspendEvents();
    for (const [key, { row, entity }] of current) {
      if (points.get(key) === row) continue;
      entityCollection.remove(entity);
      current.delete(key);
    }
    if (labelsShown.current !== showLabels) {
      labelsShown.current = showLabels;
      for (const { entity } of current.values()) if (entity.label) entity.label.show = new ConstantProperty(showLabels);
    }
    for (const [key, row] of points) {
      if (!current.has(key)) current.set(key, { row, entity: entityCollection.add(createEntity(row, showLabels)) });
    }
    entityCollection.resumeEvents();
  }, [entityCollection, points, showLabels]);

  useEffect(() => {
    const current = drawn.current;
    return () => {
      for (const { entity } of current.values()) entityCollection?.remove(entity);
      current.clear();
    };
  }, [entityCollection]);
  return null;
}

/** The colour most of a cluster's points share (sampled), so a bubble reads as its source. */
function dominantColor(entities: CesiumEntity[]): Color {
  const votes = new Map<string, { color: Color; count: number }>();
  for (const entity of entities.slice(0, 64)) {
    const color = entity.point?.color?.getValue(undefined) as Color | undefined;
    if (!color) continue;
    const key = color.toCssColorString();
    const vote = votes.get(key) ?? { color, count: 0 };
    vote.count += 1;
    votes.set(key, vote);
  }
  return [...votes.values()].sort((a, b) => b.count - a.count)[0]?.color ?? Color.ORANGE;
}

/** Clicking a bubble zooms onto the points it gathers. */
function ClusterZoom() {
  const { viewer } = useCesium();
  useEffect(() => {
    if (!viewer) return;
    const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((event: ScreenSpaceEventHandler.PositionedEvent) => {
      const picked = viewer.scene.pick(event.position) as { id?: unknown } | undefined;
      if (Array.isArray(picked?.id) && picked.id.length) void viewer.flyTo(picked.id as CesiumEntity[], { duration: 0.8 });
    }, ScreenSpaceEventType.LEFT_CLICK);
    return () => handler.destroy();
  }, [viewer]);
  return null;
}

type LocationPointsProps = {
  locations: Record<string, Row[]>;
  visibleSources: string[];
  showLabels: boolean;
  /** Gathers overlapping points into count bubbles that split apart as you zoom in. */
  grouped?: boolean;
  /** Clicking a bubble zooms onto it: off while clicks draw annotations. */
  interactive?: boolean;
};

export default memo(function LocationPoints({ locations, visibleSources, showLabels, grouped = true, interactive = true }: LocationPointsProps) {
  const sources = useMemo(() => Object.entries(locations).filter(([source]) => visibleSources.includes(source))
    .map(([source, rows]) => [source, rows.filter((row) => Number.isFinite(row.latitude) && Number.isFinite(row.longitude))] as const), [locations, visibleSources]);
  const isLarge = sources.reduce((sum, [, rows]) => sum + rows.length, 0) > MAX_ENTITIES;
  const all = useMemo(() => isLarge ? sources.flatMap(([, rows]) => rows) : [], [isLarge, sources]);
  return isLarge ? <ManyLocationPoints rows={all} showLabels={showLabels} grouped={grouped} interactive={interactive} />
    : <FewLocationPoints sources={sources} showLabels={showLabels} grouped={grouped} interactive={interactive} />;
});

function FewLocationPoints({ sources, showLabels, grouped, interactive }: {
  sources: (readonly [string, Row[]])[]; showLabels: boolean; grouped: boolean; interactive: boolean;
}) {
  const clustering = useMemo(() => {
    const cluster = new EntityCluster({ enabled: false, pixelRange: CLUSTER_PIXEL_RANGE, minimumClusterSize: 2, clusterPoints: true, clusterBillboards: true, clusterLabels: true });
    cluster.clusterEvent.addEventListener((entities: CesiumEntity[], item: { billboard: { show: boolean; image: string; id: unknown; verticalOrigin: VerticalOrigin; disableDepthTestDistance: number }; label: { show: boolean; id: unknown }; point: { show: boolean } }) => {
      item.label.show = false;
      item.point.show = false;
      item.billboard.show = true;
      item.billboard.id = item.label.id;
      item.billboard.verticalOrigin = VerticalOrigin.CENTER;
      item.billboard.disableDepthTestDistance = Number.POSITIVE_INFINITY;
      item.billboard.image = bubble(entities.length, dominantColor(entities));
    });
    return cluster;
  }, []);
  useEffect(() => { clustering.enabled = grouped; }, [clustering, grouped]);

  const points = useMemo(() => new Map(sources.flatMap(([source, rows]) => rows.map((row) => [`${source}-${locationRowKey(row)}`, row] as const))), [sources]);

  return <CustomDataSource name="graph-locations" clustering={clustering}>
    {grouped && interactive && <ClusterZoom />}
    <LocationEntities points={points} showLabels={showLabels} />
  </CustomDataSource>;
}
