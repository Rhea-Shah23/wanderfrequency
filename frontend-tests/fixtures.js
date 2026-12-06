// Small controlled station set, shaped like frontend/js/data.js.
// Stations are spread across continents and chosen so each passport rule has a case:
//   1 Tokyo/Jazz       first listen: new region + new genre
//   2 Berlin/Techno    unrelated station
//   3 Lagos/Afrobeats  far from the others (nearest-station clicks)
//   4 Chicago/Jazz     new region, genre already earned via 1
//   5 Tokyo/City Pop   region already earned via 1, new genre
//   6 Tokyo/Jazz       region and genre both already earned via 1
// Stream URLs use the reserved .test TLD so nothing can resolve.

const stamp = (color) => ({ shape: "circle", color });

export const STATIONS = [
  { id: 1, name: "Tokyo Jazz Line", city: "Tokyo", country: "Japan", label: "Tokyo, Japan",
    lat: 35.68, lng: 139.69, genre: "Jazz", streamUrl: "https://streams.test/tokyo-jazz", stamp: stamp("#a83a3a") },
  { id: 2, name: "Spree Techno Funk", city: "Berlin", country: "Germany", label: "Berlin, Germany",
    lat: 52.52, lng: 13.40, genre: "Techno", streamUrl: "https://streams.test/berlin-techno", stamp: stamp("#b6ffb0") },
  { id: 3, name: "Lagos Groove", city: "Lagos", country: "Nigeria", label: "Lagos, Nigeria",
    lat: 6.52, lng: 3.38, genre: "Afrobeats", streamUrl: "https://streams.test/lagos", stamp: stamp("#e0a400") },
  { id: 4, name: "Lakefront Jazz", city: "Chicago", country: "USA", label: "Chicago, USA",
    lat: 41.88, lng: -87.63, genre: "Jazz", streamUrl: "https://streams.test/chicago-jazz", stamp: stamp("#c98a12") },
  { id: 5, name: "Shibuya City Pop", city: "Tokyo", country: "Japan", label: "Tokyo, Japan",
    lat: 35.66, lng: 139.70, genre: "City Pop", streamUrl: "https://streams.test/tokyo-citypop", stamp: stamp("#f9b6d8") },
  { id: 6, name: "Ginza Jazz Two", city: "Tokyo", country: "Japan", label: "Tokyo, Japan",
    lat: 35.67, lng: 139.77, genre: "Jazz", streamUrl: "https://streams.test/tokyo-jazz-2", stamp: stamp("#7b4fc9") },
];

export const byId = (id) => STATIONS.find((s) => s.id === id);

/** A copy of one fixture station with some fields changed or removed (undefined = removed). */
export function variant(id, overrides) {
  const out = { ...byId(id), ...overrides };
  for (const [k, v] of Object.entries(out)) if (v === undefined) delete out[k];
  return out;
}
