// DEMO STATIONS: only used when GET /api/stations/points isn't available or is
// empty (e.g. before the station import has run, or with py -m http.server).
// Same shape as the API's StationPoint. stream_url is null, so playback is simulated.

const DEMO_STATIONS = [
  { id: -1, name: "Shibuya Night Waves", country: "Japan", genres: ["j-pop"], latitude: 35.68, longitude: 139.69 },
  { id: -2, name: "Hakata Bay Radio", country: "Japan", genres: ["city pop"], latitude: 33.59, longitude: 130.40 },
  { id: -3, name: "Spree Frequenz", country: "Germany", genres: ["techno"], latitude: 52.52, longitude: 13.40 },
  { id: -4, name: "Mendenhall Public Radio", country: "The United States Of America", genres: ["folk"], latitude: 58.30, longitude: -134.42 },
  { id: -5, name: "Radio Caribe Azul", country: "Mexico", genres: ["reggaeton"], latitude: 21.16, longitude: -86.85 },
  { id: -6, name: "Lakefront Jazz 88", country: "The United States Of America", genres: ["jazz"], latitude: 41.88, longitude: -87.63 },
  { id: -7, name: "Lagos Groove FM", country: "Nigeria", genres: ["afrobeats"], latitude: 6.52, longitude: 3.38 },
  { id: -8, name: "Marine Drive Melodies", country: "India", genres: ["bollywood"], latitude: 19.08, longitude: 72.88 },
  { id: -9, name: "Samba Sol", country: "Brazil", genres: ["samba"], latitude: -23.55, longitude: -46.63 },
  { id: -10, name: "Harbour Lights Radio", country: "Australia", genres: ["rock"], latitude: -33.87, longitude: 151.21 },
  { id: -11, name: "Aurora Bylgjan", country: "Iceland", genres: ["ambient"], latitude: 64.15, longitude: -21.94 },
  { id: -12, name: "Han River Hits", country: "South Korea", genres: ["k-pop"], latitude: 37.57, longitude: 126.98 },
].map((s) => ({ ...s, stream_url: null }));
