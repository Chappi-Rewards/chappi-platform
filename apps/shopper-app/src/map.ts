export type Point = { lat: number; lng: number };

// Where each point sits on a map of the given size, keeping a margin round the edges.
export function placeOnMap(
  points: Point[],
  width: number,
  height: number,
  margin = 28,
): { x: number; y: number }[] {
  if (!points.length) return [];
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const [minLat, maxLat] = [Math.min(...lats), Math.max(...lats)];
  const [minLng, maxLng] = [Math.min(...lngs), Math.max(...lngs)];
  const spanLat = maxLat - minLat || 0.01;
  const spanLng = maxLng - minLng || 0.01;
  return points.map((p) => ({
    x: margin + ((p.lng - minLng) / spanLng) * (width - 2 * margin),
    y: margin + ((maxLat - p.lat) / spanLat) * (height - 2 * margin),
  }));
}
