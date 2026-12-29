import { memo, useMemo } from "react";
import { Entity } from "resium";
import { ArcType, Color, type Cartesian3 } from "cesium";

/**
 * The whole path of a trajectory. Apart from its moving object and memoized: the page renders at each tick of the
 * timeline, and a line given anew each time would never finish building.
 */
export default memo(function TrajectoryPath({ positions, color, show }: { positions: Cartesian3[]; color: Color; show: boolean }) {
  const polyline = useMemo(() => ({
    positions, show, width: 2, arcType: ArcType.NONE,
    // Opaque but dimmed: translucent lines are not drawn on this globe.
    material: Color.lerp(color, Color.BLACK, 0.25, new Color()),
  }), [positions, color, show]);
  return <Entity polyline={polyline} />;
});
