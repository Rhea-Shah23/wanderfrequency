// FAKE DATA — stands in for the backend until the API exists.
// Each station is shaped like what GET /api/stations/points should return,
// plus a `stamp` style so the frontend knows how to draw its passport stamp.
// Swap STATIONS for a fetch() call once the endpoint is ready.

const STATIONS = [
  { id: 101, name: "Shibuya Night Waves", city: "Tokyo", country: "Japan", label: "Tokyo, Japan",
    lat: 35.68, lng: 139.69, genre: "J-Pop", streamUrl: "https://example.com/stream/101",
    stamp: { shape: "circle", color: "#a83a3a" } },
  { id: 102, name: "Hakata Bay Radio", city: "Kyushu", country: "Japan", label: "Kyushu, Japan",
    lat: 33.59, lng: 130.40, genre: "City Pop", streamUrl: "https://example.com/stream/102",
    stamp: { shape: "perf", color: "#f9b6d8", pattern: "blossom" } },
  { id: 103, name: "Spree Frequenz", city: "Berlin", country: "Germany", label: "Berlin, Germany",
    lat: 52.52, lng: 13.40, genre: "Techno", streamUrl: "https://example.com/stream/103",
    stamp: { shape: "perf", color: "#b6ffb0", pattern: "band" } },
  { id: 104, name: "Mendenhall Public Radio", city: "Juneau", country: "USA", label: "Juneau, Alaska",
    lat: 58.30, lng: -134.42, genre: "Folk", streamUrl: "https://example.com/stream/104",
    stamp: { shape: "oval", color: "#1a5a8c" } },
  { id: 105, name: "Radio Caribe Azul", city: "Cancún", country: "Mexico", label: "Cancún, Mexico",
    lat: 21.16, lng: -86.85, genre: "Reggaeton", streamUrl: "https://example.com/stream/105",
    stamp: { shape: "tall", color: "#1a8a2a" } },
  { id: 106, name: "Lakefront Jazz 88", city: "Chicago", country: "USA", label: "Chicago, USA",
    lat: 41.88, lng: -87.63, genre: "Jazz", streamUrl: "https://example.com/stream/106",
    stamp: { shape: "circle", color: "#c98a12" } },
  { id: 107, name: "Prairie Campus FM", city: "Champaign", country: "USA", label: "Champaign, Illinois",
    lat: 40.11, lng: -88.24, genre: "Indie", streamUrl: "https://example.com/stream/107",
    stamp: { shape: "perf", color: "#e8742b" } },
  { id: 108, name: "Thames Drift", city: "London", country: "UK", label: "London, UK",
    lat: 51.51, lng: -0.13, genre: "Britpop", streamUrl: "https://example.com/stream/108",
    stamp: { shape: "perf", color: "#c7352e" } },
  { id: 109, name: "Lagos Groove FM", city: "Lagos", country: "Nigeria", label: "Lagos, Nigeria",
    lat: 6.52, lng: 3.38, genre: "Afrobeats", streamUrl: "https://example.com/stream/109",
    stamp: { shape: "tall", color: "#e0a400" } },
  { id: 110, name: "Marine Drive Melodies", city: "Mumbai", country: "India", label: "Mumbai, India",
    lat: 19.08, lng: 72.88, genre: "Bollywood", streamUrl: "https://example.com/stream/110",
    stamp: { shape: "circle", color: "#d9561b" } },
  { id: 111, name: "Samba Sol", city: "São Paulo", country: "Brazil", label: "São Paulo, Brazil",
    lat: -23.55, lng: -46.63, genre: "Samba", streamUrl: "https://example.com/stream/111",
    stamp: { shape: "oval", color: "#1f8f4e" } },
  { id: 112, name: "Harbour Lights Radio", city: "Sydney", country: "Australia", label: "Sydney, Australia",
    lat: -33.87, lng: 151.21, genre: "Rock", streamUrl: "https://example.com/stream/112",
    stamp: { shape: "perf", color: "#3a7bd5" } },
  { id: 113, name: "Aurora Bylgjan", city: "Reykjavík", country: "Iceland", label: "Reykjavík, Iceland",
    lat: 64.15, lng: -21.94, genre: "Ambient", streamUrl: "https://example.com/stream/113",
    stamp: { shape: "circle", color: "#2a9d8f" } },
  { id: 114, name: "Nile Nights", city: "Cairo", country: "Egypt", label: "Cairo, Egypt",
    lat: 30.04, lng: 31.24, genre: "Arabic Pop", streamUrl: "https://example.com/stream/114",
    stamp: { shape: "oval", color: "#b5832b" } },
  { id: 115, name: "Han River Hits", city: "Seoul", country: "South Korea", label: "Seoul, South Korea",
    lat: 37.57, lng: 126.98, genre: "K-Pop", streamUrl: "https://example.com/stream/115",
    stamp: { shape: "tall", color: "#7b4fc9" } },
];

// Stamps shown the first time someone opens the app, matching the sketch.
// Remove this (or use an empty array) once real passports come from the API.
const DEMO_STAMPS = [101, 102, 103, 104, 105].map((id) => {
  const s = STATIONS.find((st) => st.id === id);
  return { key: `${s.city}|${s.country}`, label: s.label, country: s.country, genre: s.genre,
           ...s.stamp, date: "2026-10-01T12:00:00Z" };
});
