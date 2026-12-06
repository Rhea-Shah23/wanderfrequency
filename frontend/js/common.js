// Shared helpers for both pages: stamp storage, stamp drawing,
// the user menu, light/dark theme, and toast messages.
//
// Stamps are saved in localStorage for now. When the backend is ready,
// getStamps() becomes GET /api/stamps and awardStamp() becomes POST /api/stamps.

const WF = (() => {
  const STAMP_KEY = "wf_stamps";
  const THEME_KEY = "wf_theme";
  let cache = null;

  // ---------- stamp storage ----------
  function getStamps() {
    if (cache) return cache;
    let saved = null;
    try {
      const raw = localStorage.getItem(STAMP_KEY);
      if (raw !== null) saved = JSON.parse(raw);
    } catch (e) { /* storage blocked or bad JSON: fall back to demo stamps */ }
    cache = Array.isArray(saved) ? saved : DEMO_STAMPS.slice();
    return cache;
  }

  function setStamps(list) {
    cache = list;
    try { localStorage.setItem(STAMP_KEY, JSON.stringify(list)); } catch (e) { /* keep in memory only */ }
  }

  const stampKey = (station) => `${station.city}|${station.country}`;
  const hasStamp = (key) => getStamps().some((s) => s.key === key);

  // Mirrors what POST /api/stamps will do: returns the new stamp, or null if already owned.
  function awardStamp(station) {
    const key = stampKey(station);
    if (hasStamp(key)) return null;
    const stamp = {
      key,
      label: station.label,
      country: station.country,
      genre: station.genre,
      ...station.stamp,
      date: new Date().toISOString(),
    };
    setStamps([...getStamps(), stamp]);
    return stamp;
  }

  const clearStamps = () => setStamps([]);

  // ---------- drawing a stamp ----------
  function inkFor(hex) {
    const n = parseInt(hex.replace("#", ""), 16);
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum < 0.42 ? "#ffffff" : "#111111";
  }

  // Builds <div class="stamp-wrap"><div class="stamp shape"><div class="face"><span class="label">…
  function stampEl(stamp) {
    const wrap = document.createElement("div");
    wrap.className = "stamp-wrap";

    const el = document.createElement("div");
    el.className = `stamp ${stamp.shape}` + (stamp.pattern ? ` pat-${stamp.pattern}` : "");
    el.style.setProperty("--c", stamp.color);
    // Text sits on white for the banded stamp, and on the stamp color for the rest.
    el.style.setProperty("--ink", stamp.pattern === "band" ? "#111111" : inkFor(stamp.color));

    const face = document.createElement("div");
    face.className = "face";

    const label = document.createElement("span");
    label.className = "label";
    const parts = stamp.label.split(", ");
    parts.forEach((part, i) => {
      const line = document.createElement("span");
      line.textContent = i < parts.length - 1 ? part + "," : part;
      label.append(line);
    });

    face.append(label);
    el.append(face);
    wrap.append(el);
    return wrap;
  }

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  // ---------- theme ----------
  function getTheme() {
    const set = document.documentElement.dataset.theme;
    if (set) return set;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function toggleTheme() {
    const next = getTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
    window.dispatchEvent(new CustomEvent("wf:theme", { detail: next }));
  }

  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // ---------- user menu (sketch 3) ----------
  const ICONS = {
    profile: '<circle cx="12" cy="7" r="3.5" class="solid"/><path d="M5 20c0-4 3-6.5 7-6.5s7 2.5 7 6.5z" class="solid"/>',
    security: '<rect x="5" y="10" width="14" height="11" rx="2" class="solid"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    notifications: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" class="solid"/><path d="M10 21h4"/>',
    privacy: '<path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
    language: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
    logout: '<path d="M14 4H5v16h9"/><path d="M10 12h10M16 8l4 4-4 4"/>',
  };

  const MENU = [
    { id: "profile", label: "Profile", icon: "profile" },
    { id: "security", label: "Security & Info", icon: "security" },
    { id: "notifications", label: "Notifications", icon: "notifications" },
    { id: "privacy", label: "Account & Privacy", icon: "privacy" },
    { id: "language", label: "Language & Region", icon: "language" },
    { id: "appearance", label: "Appearance", icon: null },
    { id: "logout", label: "Logout", icon: "logout" },
  ];

  function svg(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  }

  function initUserMenu() {
    const btn = document.getElementById("userBtn");
    const menu = document.getElementById("userMenu");
    if (!btn || !menu) return;

    function render() {
      menu.replaceChildren();
      MENU.forEach((item) => {
        const b = document.createElement("button");
        b.className = "menu-item" + (item.id === "logout" ? " logout" : "");
        const text = document.createElement("span");
        text.textContent = item.id === "appearance"
          ? `Appearance: ${getTheme() === "dark" ? "Dark" : "Light"}`
          : item.label;
        b.append(text);
        // Icons are fixed strings defined above, never user data.
        b.insertAdjacentHTML("beforeend", svg(item.icon || (getTheme() === "dark" ? "moon" : "sun")));

        b.addEventListener("click", () => {
          if (item.id === "appearance") {
            toggleTheme();
            render();
            return;
          }
          close();
          toast(item.id === "logout" ? "Logged out (demo only)" : `${item.label} — coming soon`);
        });
        menu.append(b);
      });
    }

    function open() { render(); menu.hidden = false; btn.setAttribute("aria-expanded", "true"); }
    function close() { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.hidden ? open() : close();
    });
    document.addEventListener("click", (e) => { if (!menu.contains(e.target)) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }

  document.addEventListener("DOMContentLoaded", initUserMenu);

  return { getStamps, awardStamp, hasStamp, stampKey, clearStamps, stampEl, toast, getTheme, cssVar };
})();
