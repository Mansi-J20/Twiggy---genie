export const TRAVEL_SPEED_KMH = 25;

type Point = { lat: number; lng: number };

export function distanceKm(a: Point, b: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** The dataset has no user locations, so every address in a city uses this point for ETA. */
export function averagePoint(points: Point[]): Point {
  return {
    lat: points.reduce((sum, p) => sum + p.lat, 0) / points.length,
    lng: points.reduce((sum, p) => sum + p.lng, 0) / points.length,
  };
}

export function travelMinutes(from: Point, to: Point): number {
  return (distanceKm(from, to) / TRAVEL_SPEED_KMH) * 60;
}

/** Delivery ETA = longest preparation time + travel time, rounded up to a whole minute. */
export function etaMinutes(prepMinutes: number, travel: number): number {
  return Math.ceil(prepMinutes + travel);
}
