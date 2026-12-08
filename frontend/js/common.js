// Shared helpers for every page: stamps (saved per account on the server),
// stamp drawing, the user menu, light/dark theme, and toast messages.

const WF = (() => {
  const THEME_KEY = "wf_theme";

  // ---------- stamps (GET / POST /api/stamps, see server/app/stamps.py) ----------
  // Each stamp: { id, kind: "country" | "genre", value, station_id, station_name, earned_at }
  let stamps = [];

  function announceStamps() {
    window.dispatchEvent(new CustomEvent("wf:stamps", { detail: stamps }));
  }

  // Loads the logged-in user's stamps (empty list when logged out or offline).
  async function loadStamps() {
    try {
      const res = await fetch("/api/stamps", { credentials: "same-origin" });
      stamps = res.ok ? await res.json() : [];
    } catch (e) {
      stamps = [];
    }
    announceStamps();
    return stamps;
  }

  const getStamps = () => stamps;
  const hasStamp = (kind, value) => stamps.some((s) => s.kind === kind && s.value === value);

  // Called after 30s of listening. Resolves to { ok, newStamps } or { ok: false, reason }.
  async function earnStamps(stationId) {
    try {
      const res = await fetch("/api/stamps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ station_id: stationId }),
      });
      if (res.status === 401) return { ok: false, reason: "login" };
      if (!res.ok) return { ok: false, reason: "error" };
      const data = await res.json();
      stamps = stamps.concat(data.new_stamps);
      announceStamps();
      return { ok: true, newStamps: data.new_stamps };
    } catch (e) {
      return { ok: false, reason: "offline" };
    }
  }

  // ---------- how a stamp looks ----------
  // The countries from the original sketch keep their hand-picked look;
  // everything else gets a shape and color picked from its name, so it's
  // always the same for the same country or genre.
  const SKETCH_LOOKS = {
    Japan: { shape: "circle", color: "#a83a3a" },
    Germany: { shape: "perf", color: "#b6ffb0", pattern: "band" },
    Mexico: { shape: "tall", color: "#1a8a2a" },
    "The United States Of America": { shape: "oval", color: "#1a5a8c" },
  };
  const COLORS = ["#a83a3a", "#c98a12", "#2a9d8f", "#c7352e", "#3a7bd5", "#e8742b",
                  "#1f8f4e", "#7b4fc9", "#1a5a8c", "#d9561b", "#f9b6d8", "#b5832b"];

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // Radio Browser uses long official names; stamps and the card use short ones.
  const SHORT_NAMES = {
    "The United States Of America": "USA",
    "The United Kingdom Of Great Britain And Northern Ireland": "United Kingdom",
    "The Russian Federation": "Russia",
    "Republic Of Korea": "South Korea",
    "The Democratic People's Republic Of Korea": "North Korea",
    "The Netherlands": "Netherlands",
    "The Philippines": "Philippines",
    "Viet Nam": "Vietnam",
    "Iran (Islamic Republic Of)": "Iran",
    "Bolivia (Plurinational State Of)": "Bolivia",
    "Venezuela (Bolivarian Republic Of)": "Venezuela",
    "Taiwan, Republic Of China": "Taiwan",
    "The United Republic Of Tanzania": "Tanzania",
    "Türkiye": "Turkey",
  };
  function countryName(value) {
    const v = (value || "").trim();
    if (SHORT_NAMES[v]) return SHORT_NAMES[v];
    return v.replace(/^The /, "").replace(/\s*\(.*\)$/, "");
  }

  const titleCase = (str) => str.replace(/\b\p{L}/gu, (c) => c.toUpperCase());

  function stampLook(kind, value) {
    const label = kind === "genre" ? titleCase(value) : countryName(value);
    if (kind === "country" && SKETCH_LOOKS[value]) return { label, ...SKETCH_LOOKS[value] };

    const h = hash(`${kind}|${value}`);
    const color = COLORS[(h >>> 3) % COLORS.length];
    // Long names get the wide banded stamp so the text fits.
    if (label.length > 16) return { label, shape: "perf", color, pattern: "band" };
    const shapes = kind === "genre" ? ["circle", "perf", "oval"] : ["circle", "perf", "oval", "tall"];
    let shape = shapes[h % shapes.length];
    if (shape === "tall" && label.length > 11) shape = "oval";
    return { label, shape, color };
  }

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
    label.className = "label" + (stamp.label.length > 28 ? " xlong" : stamp.label.length > 14 ? " long" : "");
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

  // Switches theme. If `fromEl` is given, the new theme grows out of it in a circle.
  function setTheme(next, fromEl) {
    if (next === getTheme()) return;
    const root = document.documentElement;
    const apply = () => {
      root.dataset.theme = next;
      try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
      window.dispatchEvent(new CustomEvent("wf:theme", { detail: next }));
    };

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduceMotion) { apply(); return; }

    if (fromEl) {
      const r = fromEl.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
      root.style.setProperty("--vt-x", `${x}px`);
      root.style.setProperty("--vt-y", `${y}px`);
      root.style.setProperty("--vt-r", `${radius}px`);
    }
    document.startViewTransition(apply);
  }

  const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  // A CSS variable as a plain "rgba(r, g, b, a)" color. MapLibre can't parse
  // color-mix() or var(), so paint one pixel and read it back.
  const colorCanvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  function cssColor(name) {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    colorCanvas.clearRect(0, 0, 1, 1);
    colorCanvas.fillStyle = resolved;
    colorCanvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = colorCanvas.getImageData(0, 0, 1, 1).data;
    return `rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(3)})`;
  }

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
    login: '<path d="M10 4h9v16h-9"/><path d="M3 12h11M10 8l4 4-4 4"/>',
  };

  // ---------- account (FastAPI routes in server/app/auth.py) ----------
  let currentUser = null;

  // Asks the server who's logged in. Resolves to {id, email} or null.
  // Also null when the page isn't served by FastAPI (e.g. py -m http.server).
  async function loadUser() {
    try {
      const res = await fetch("/api/auth/me", { credentials: "same-origin" });
      currentUser = res.ok ? await res.json() : null;
    } catch (e) {
      currentUser = null;
    }
    window.dispatchEvent(new CustomEvent("wf:user", { detail: currentUser }));
    if (currentUser) loadStamps();
    else { stamps = []; announceStamps(); }
    return currentUser;
  }

  // Resolves to true if the server ended the session, false if it couldn't be reached.
  async function logout() {
    let ok = false;
    try {
      const res = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
      ok = res.ok;
    } catch (e) { /* network error: ok stays false */ }
    if (!ok) return false; // keep showing the account; the session may still be active

    currentUser = null;
    window.dispatchEvent(new CustomEvent("wf:user", { detail: null }));
    stamps = [];
    announceStamps();
    return true;
  }

  // A message to show once on the next page (used after logging in).
  function flashWelcome(msg) {
    try { sessionStorage.setItem("wf_flash", msg); } catch (e) { /* ignore */ }
  }
  function showFlash() {
    let msg = null;
    try {
      msg = sessionStorage.getItem("wf_flash");
      sessionStorage.removeItem("wf_flash");
    } catch (e) { /* ignore */ }
    if (msg) toast(msg);
  }

  const loginUrl = () =>
    "login.html?next=" + encodeURIComponent(location.pathname + location.search);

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

    // Appearance row: label + sun/moon switch, like the sketch.
    function appearanceRow() {
      const row = document.createElement("div");
      row.className = "menu-item appearance";
      const text = document.createElement("span");
      text.textContent = "Appearance";
      const sw = document.createElement("div");
      sw.className = "theme-switch";
      sw.setAttribute("role", "group");
      sw.setAttribute("aria-label", "Appearance");

      [["light", "sun", "Light mode"], ["dark", "moon", "Dark mode"]].forEach(([theme, icon, name]) => {
        const b = document.createElement("button");
        b.dataset.theme = theme;
        b.setAttribute("aria-label", name);
        b.insertAdjacentHTML("beforeend", svg(icon)); // fixed icon string, not user data
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          setTheme(theme, b);
        });
        sw.append(b);
      });

      const sync = () => sw.querySelectorAll("button").forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.theme === getTheme())));
      sync();
      window.addEventListener("wf:theme", sync);

      row.append(text, sw);
      return row;
    }

    function menuButton(label, icon, extraClass, onClick) {
      const b = document.createElement("button");
      b.className = "menu-item" + (extraClass ? ` ${extraClass}` : "");
      const text = document.createElement("span");
      text.textContent = label;
      b.append(text);
      b.insertAdjacentHTML("beforeend", svg(icon)); // fixed icon string, not user data
      b.addEventListener("click", onClick);
      return b;
    }

    // Header at the top of the menu: who's logged in, or a way to log in.
    function accountRow() {
      if (!currentUser) {
        return menuButton("Log in / Sign up", "login", "account-login", () => {
          location.href = loginUrl();
        });
      }
      const row = document.createElement("div");
      row.className = "menu-account";
      const small = document.createElement("span");
      small.className = "menu-account-label";
      small.textContent = "Signed in as";
      const email = document.createElement("span");
      email.className = "menu-account-email";
      email.textContent = currentUser.email; // textContent: never treated as HTML
      email.title = currentUser.email;
      row.append(small, email);
      return row;
    }

    function render() {
      menu.replaceChildren(accountRow());
      MENU.forEach((item) => {
        if (item.id === "appearance") { menu.append(appearanceRow()); return; }

        if (item.id === "logout") {
          if (!currentUser) return; // nothing to log out of
          menu.append(menuButton(item.label, item.icon, "logout", async () => {
            close();
            const ok = await logout();
            toast(ok ? "Logged out" : "Couldn't log out. Check your connection and try again.");
          }));
          return;
        }

        menu.append(menuButton(item.label, item.icon, "", () => {
          close();
          toast(`${item.label} — coming soon`);
        }));
      });
    }

    // The top-bar button shows the start of the email when logged in.
    const btnLabel = btn.querySelector("span");
    function renderButton() {
      btnLabel.textContent = currentUser ? currentUser.email.split("@")[0] : "User";
      btn.title = currentUser ? currentUser.email : "Not logged in";
    }

    window.addEventListener("wf:user", () => { render(); renderButton(); });
    render();
    renderButton();
    loadUser();
    showFlash();
    function open() { menu.hidden = false; btn.setAttribute("aria-expanded", "true"); }
    function close() { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); }

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      menu.hidden ? open() : close();
    });
    document.addEventListener("click", (e) => { if (!menu.contains(e.target)) close(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  }

  document.addEventListener("DOMContentLoaded", initUserMenu);

  return {
    getStamps, loadStamps, hasStamp, earnStamps, stampLook, stampEl, hash, countryName, cssColor,
    toast, getTheme, cssVar,
    loadUser, logout, flashWelcome, loginUrl, currentUser: () => currentUser,
  };
})();
