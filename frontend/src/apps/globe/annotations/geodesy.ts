import { Cartographic, EllipsoidGeodesic } from "cesium";

/** Longitude, latitude in degrees (GeoJSON order). */
export type LngLat = [number, number];

const RAD = Math.PI / 180;
/** WGS84. */
const A = 6378137, F = 1 / 298.257223563, B = A * (1 - F);
/** Radius of the sphere with the Earth's area, for areas. */
const AREA_RADIUS = 6371007.18;
const E = Math.sqrt(F * (2 - F));
const authalic = (sin: number) => (1 - E * E) * (sin / (1 - E * E * sin * sin) - Math.log((1 - E * sin) / (1 + E * sin)) / (2 * E));
/** Sine of the latitude that keeps areas when the ellipsoid is drawn on that sphere (authalic latitude). */
const authalicSine = (latitude: number) => Math.max(-1, Math.min(1, authalic(Math.sin(latitude * RAD)) / authalic(1)));

/** Longitude brought back between -180 and 180. */
export const wrapLongitude = (longitude: number): number => {
  // Untouched when already in range: the arithmetic below would add rounding noise to it.
  if (longitude >= -180 && longitude <= 180) return longitude;
  const wrapped = ((longitude + 180) % 360 + 360) % 360 - 180;
  return wrapped;
};

/** Central angle on a sphere: enough for nearly opposite points, where the ellipsoid formula does not converge. */
function centralAngle([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const h = Math.sin((lat2 - lat1) * RAD / 2) ** 2 + Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin((lng2 - lng1) * RAD / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

const geodesic = new EllipsoidGeodesic();
/** Distance in metres and start bearing in degrees of the shortest path on the ellipsoid. */
export function inverse(from: LngLat, to: LngLat): { distance: number; bearing: number } {
  const angle = centralAngle(from, to);
  if (angle === 0) return { distance: 0, bearing: 0 };
  if (angle > Math.PI - 0.02) {
    const [φ1, φ2, Δλ] = [from[1] * RAD, to[1] * RAD, (to[0] - from[0]) * RAD];
    return {
      distance: angle * AREA_RADIUS,
      bearing: Math.atan2(Math.sin(Δλ) * Math.cos(φ2), Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)) / RAD,
    };
  }
  geodesic.setEndPoints(Cartographic.fromDegrees(from[0], from[1]), Cartographic.fromDegrees(to[0], to[1]));
  return { distance: geodesic.surfaceDistance, bearing: geodesic.startHeading / RAD };
}
export const distance = (from: LngLat, to: LngLat): number => inverse(from, to).distance;

/** The point reached from `origin` after `metres` in the direction `bearing` (Vincenty's direct formula). */
export function destination(origin: LngLat, bearing: number, metres: number): LngLat {
  const α1 = bearing * RAD, sinα1 = Math.sin(α1), cosα1 = Math.cos(α1);
  const tanU1 = (1 - F) * Math.tan(origin[1] * RAD), cosU1 = 1 / Math.sqrt(1 + tanU1 ** 2), sinU1 = tanU1 * cosU1;
  const σ1 = Math.atan2(tanU1, cosα1), sinα = cosU1 * sinα1, cos2α = 1 - sinα ** 2;
  const u2 = cos2α * (A ** 2 - B ** 2) / B ** 2;
  const bigA = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const bigB = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  let σ = metres / (B * bigA);
  for (let step = 0; step < 50; step++) {
    const c = Math.cos(2 * σ1 + σ), s = Math.sin(σ);
    const Δσ = bigB * s * (c + bigB / 4 * (Math.cos(σ) * (2 * c * c - 1) - bigB / 6 * c * (4 * s * s - 3) * (4 * c * c - 3)));
    const next = metres / (B * bigA) + Δσ;
    const settled = Math.abs(next - σ) < 1e-12;
    σ = next;
    if (settled) break;
  }
  const sinσ = Math.sin(σ), cosσ = Math.cos(σ), c = Math.cos(2 * σ1 + σ);
  const x = sinU1 * sinσ - cosU1 * cosσ * cosα1;
  const φ = Math.atan2(sinU1 * cosσ + cosU1 * sinσ * cosα1, (1 - F) * Math.sqrt(sinα ** 2 + x ** 2));
  const λ = Math.atan2(sinσ * sinα1, cosU1 * cosσ - sinU1 * sinσ * cosα1);
  const C = F / 16 * cos2α * (4 + F * (4 - 3 * cos2α));
  const L = λ - (1 - C) * F * sinα * (σ + C * sinσ * (c + C * cosσ * (2 * c * c - 1)));
  return [wrapLongitude(origin[0] + L / RAD), φ / RAD];
}

export function midpoint(from: LngLat, to: LngLat): LngLat {
  const { distance: length, bearing } = inverse(from, to);
  return destination(from, bearing, length / 2);
}

export const pathLength = (points: LngLat[]): number =>
  points.slice(1).reduce((total, point, index) => total + distance(points[index], point), 0);

/** Area in m² inside a ring of shortest paths (spherical excess), whichever way it turns and across 180°. */
export function ringArea(ring: LngLat[]): number {
  if (ring.length < 3) return 0;
  let excess = 0, turn = 0;
  ring.forEach(([lng1, lat1], index) => {
    const [lng2, lat2] = ring[(index + 1) % ring.length];
    const Δλ = wrapLongitude(lng2 - lng1) * RAD;
    const t1 = Math.tan(Math.asin(authalicSine(lat1)) / 2), t2 = Math.tan(Math.asin(authalicSine(lat2)) / 2);
    turn += Δλ;
    excess += 2 * Math.atan2(Math.tan(Δλ / 2) * (t1 + t2), 1 + t1 * t2);
  });
  // A ring going around a pole measures down to the equator: what is left of the hemisphere is the inside.
  const angle = Math.abs(turn) > Math.PI ? 2 * Math.PI - Math.abs(excess) : Math.abs(excess);
  return angle * AREA_RADIUS ** 2;
}
export const circleArea = (radius: number): number => 2 * Math.PI * AREA_RADIUS ** 2 * (1 - Math.cos(radius / AREA_RADIUS));
/** Area between two parallels and two meridians. */
export const boxArea = ([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number =>
  AREA_RADIUS ** 2 * Math.abs((lng2 - lng1) * RAD) * Math.abs(authalicSine(lat2) - authalicSine(lat1));
/** Length of a stretch of parallel. */
export const parallelLength = (latitude: number, degrees: number): number => {
  const e2 = F * (2 - F), sin = Math.sin(latitude * RAD);
  return A * Math.cos(latitude * RAD) / Math.sqrt(1 - e2 * sin * sin) * Math.abs(degrees) * RAD;
};
