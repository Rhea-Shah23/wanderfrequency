// Passport page: shows earned stamps scattered across a two-page spread,
// with a Places / Genres toggle (country stamps vs genre stamps).

(function () {
  const PER_PAGE = 6;
  const PER_SPREAD = PER_PAGE * 2;
  const GENRE_COLORS = ["#c98a12", "#7b4fc9", "#2a9d8f", "#c7352e", "#3a7bd5", "#e8742b", "#1f8f4e"];
  const GENRE_SHAPES = ["circle", "perf", "oval"];

  const $ = (id) => document.getElementById(id);
  let view = "places";
  let spread = 0;

  // Small stable hash so each stamp always lands in the same spot and tilt.
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function genreStamps(stamps) {
    const genres = [...new Set(stamps.map((s) => s.genre).filter(Boolean))];
    return genres.map((g) => {
      const h = hash(g);
      return {
        key: `genre|${g}`,
        label: g,
        shape: GENRE_SHAPES[h % GENRE_SHAPES.length],
        color: GENRE_COLORS[h % GENRE_COLORS.length],
      };
    });
  }

  function render() {
    const all = WF.getStamps();
    const countries = new Set(all.map((s) => s.country)).size;
    const genres = genreStamps(all);
    $("passportStats").textContent =
      `${all.length} place${all.length === 1 ? "" : "s"} · ${countries} countr${countries === 1 ? "y" : "ies"} · ${genres.length} genre${genres.length === 1 ? "" : "s"}`;

    const list = view === "places" ? all : genres;
    const spreads = Math.max(1, Math.ceil(list.length / PER_SPREAD));
    spread = Math.min(spread, spreads - 1);

    $("emptyMsg").hidden = all.length > 0;
    $("book").hidden = all.length === 0;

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
      const h = hash(stamp.key);

      const el = WF.stampEl(stamp);
      el.style.left = `${10 + col * 44 + ((h % 7) - 3)}%`;
      el.style.top = `${7 + row * 30 + ((h >> 4) % 5)}%`;
      el.style.setProperty("--rot", `${((h >> 8) % 17) - 8}deg`);
      el.title = stamp.date
        ? `${stamp.label} · collected ${new Date(stamp.date).toLocaleDateString()}`
        : stamp.label;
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
  $("clearBtn").addEventListener("click", () => {
    WF.clearStamps();
    spread = 0;
    render();
    WF.toast("Passport cleared");
  });

  render();
})();
