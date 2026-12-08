// Passport page: the logged-in user's stamps (GET /api/stamps) scattered across a
// two-page spread. "Places" shows country stamps, "Genres" shows genre stamps.

(function () {
  const PER_PAGE = 6;
  const PER_SPREAD = PER_PAGE * 2;

  const $ = (id) => document.getElementById(id);
  let view = "places";
  let spread = 0;
  let ready = false; // true once we know who's logged in and have their stamps

  // Stamps earned since your last visit get the "stamp pressed" animation once.
  // Display only: the newest earned_at seen is remembered in this browser.
  const SEEN_KEY = "wf_passport_seen";
  let seenBefore = null;
  function lastSeen() {
    try { return localStorage.getItem(SEEN_KEY) || ""; } catch (e) { return ""; }
  }
  function markSeen(stamps) {
    const newest = stamps.reduce((max, s) => (s.earned_at > max ? s.earned_at : max), "");
    try { if (newest) localStorage.setItem(SEEN_KEY, newest); } catch (e) { /* ignore */ }
  }

  function showEmpty(parts) {
    const el = $("emptyMsg");
    el.replaceChildren(...parts);
    el.hidden = false;
    $("book").hidden = true;
    $("pager").hidden = true;
  }

  function link(text, href) {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = text;
    return a;
  }

  function render() {
    if (!ready) return;
    const user = WF.currentUser();
    const all = WF.getStamps();
    const countries = all.filter((s) => s.kind === "country");
    const genres = all.filter((s) => s.kind === "genre");

    if (!user) {
      $("passportStats").textContent = "";
      showEmpty([link("Log in", WF.loginUrl()), " to open your passport and start collecting."]);
      return;
    }

    $("passportStats").textContent =
      `${countries.length} countr${countries.length === 1 ? "y" : "ies"} · ${genres.length} genre${genres.length === 1 ? "" : "s"}`;

    if (seenBefore === null) seenBefore = lastSeen();
    markSeen(all);

    const list = view === "places" ? countries : genres;
    if (!all.length) {
      showEmpty(["Your passport's still blank. ", link("Go wander", "index.html"),
        " and listen to a station for 30 seconds to earn your first stamp."]);
      return;
    }
    if (!list.length) {
      showEmpty([view === "places" ? "No places yet. Every country you tune into lands here." : "No genres yet. Every sound you tune into lands here."]);
      return;
    }

    $("emptyMsg").hidden = true;
    $("book").hidden = false;
    $("pager").hidden = false;

    const spreads = Math.max(1, Math.ceil(list.length / PER_SPREAD));
    spread = Math.min(spread, spreads - 1);

    const left = $("pageLeft");
    const right = $("pageRight");
    left.replaceChildren();
    right.replaceChildren();

    list.slice(spread * PER_SPREAD, (spread + 1) * PER_SPREAD).forEach((stamp, i) => {
      // Alternate left/right so both pages fill in, like the sketch.
      const page = i % 2 === 0 ? left : right;
      const slot = Math.floor(i / 2);
      const row = slot % 3;
      const col = (Math.floor(slot / 3) + row) % 2; // zig-zag down the page
      const h = WF.hash(`${stamp.kind}|${stamp.value}`);

      const el = WF.stampEl(WF.stampLook(stamp.kind, stamp.value), stamp.earned_at);
      if (stamp.earned_at > seenBefore) {
        el.classList.add("pressed");
        el.style.setProperty("--delay", `${0.25 + i * 0.12}s`);
      }
      // >>> keeps these unsigned so the jitter never pushes a stamp off the page.
      el.style.left = `${10 + col * 44 + ((h % 7) - 3)}%`;
      el.style.top = `${9 + row * 29 + ((h >>> 4) % 5)}%`;
      el.style.setProperty("--rot", `${((h >>> 8) % 17) - 8}deg`);
      const date = new Date(stamp.earned_at).toLocaleDateString();
      const name = stamp.kind === "country" ? WF.countryName(stamp.value) : stamp.value;
      el.title = stamp.station_name ? `${name} · from ${stamp.station_name} · ${date}` : `${name} · ${date}`;
      page.append(el);
    });

    $("pageLabel").textContent = `Pages ${spread * 2 + 1}–${spread * 2 + 2} of ${spreads * 2}`;
    $("prevBtn").disabled = spread === 0;
    $("nextBtn").disabled = spread >= spreads - 1;
  }

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      view = tab.dataset.view;
      spread = 0;
      document.querySelectorAll(".tab").forEach((t) => t.setAttribute("aria-pressed", String(t === tab)));
      render();
    });
  });

  $("prevBtn").addEventListener("click", () => { spread--; render(); });
  $("nextBtn").addEventListener("click", () => { spread++; render(); });

  // common.js announces stamps once it knows who's logged in (and again on login/logout).
  window.addEventListener("wf:stamps", () => { ready = true; render(); });
})();
