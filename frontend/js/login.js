// Login / sign-up page. Talks to the FastAPI routes in server/app/auth.py.

(function () {
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  let mode = params.get("mode") === "signup" ? "signup" : "login";

  // Where to go after logging in. The browser parses the link the same way it would
  // follow it, and we only accept pages on this same site (so tricks like
  // "//evil.com" or "/\evil.com" can't send people elsewhere).
  function safeNext(raw) {
    if (!raw) return "/";
    try {
      const url = new URL(raw, location.origin);
      if (url.origin !== location.origin) return "/";
      if (url.pathname.startsWith("/login")) return "/";
      return url.pathname + url.search + url.hash;
    } catch (e) {
      return "/";
    }
  }
  const next = safeNext(params.get("next"));

  const TEXT = {
    login: {
      title: "Welcome back",
      sub: "Log in to keep your passport stamps.",
      button: "Log in",
      busy: "Logging in…",
      switchText: "New here? ",
      switchLink: "Make an account",
    },
    signup: {
      title: "Get your passport",
      sub: "Make an account to save every station you collect.",
      button: "Sign up",
      busy: "Making your account…",
      switchText: "Already have an account? ",
      switchLink: "Log in",
    },
  };

  const form = $("authForm");
  const submit = $("submitBtn");
  const errorEl = $("formError");

  function setMode(m) {
    mode = m;
    const t = TEXT[mode];
    $("authTitle").textContent = t.title;
    $("authSub").textContent = t.sub;
    submit.textContent = t.button;
    $("pwHint").hidden = mode !== "signup";
    $("password").autocomplete = mode === "signup" ? "new-password" : "current-password";
    document.querySelectorAll(".auth-tab").forEach((tab) =>
      tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode)));

    const sw = $("authSwitch");
    const link = document.createElement("button");
    link.type = "button";
    link.className = "link-btn";
    link.textContent = t.switchLink;
    link.addEventListener("click", () => setMode(mode === "login" ? "signup" : "login"));
    sw.replaceChildren(document.createTextNode(t.switchText), link);

    hideError();
    document.title = `${t.button} · Wander Frequency`;
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }
  function hideError() {
    errorEl.hidden = true;
  }

  // Turn the server's answer into a sentence a person can act on.
  async function errorMessage(res) {
    let detail = null;
    try { detail = (await res.json()).detail; } catch (e) { /* not JSON */ }

    if (res.status === 401) return "Wrong email or password.";
    if (res.status === 429) return "Too many failed attempts. Wait a few minutes and try again.";
    if (res.status === 409) return "There's already an account with that email. Try logging in instead.";
    if (res.status === 422) {
      if (typeof detail === "string") return detail.endsWith(".") ? detail : detail + ".";
      return mode === "signup"
        ? "Check your email, and use a password with at least 8 characters."
        : "Wrong email or password.";
    }
    if (res.status === 404 || res.status === 405 || res.status === 501) {
      return "Login only works when the site runs through the FastAPI server (see frontend/README.md).";
    }
    return "Something went wrong on the server. Try again in a moment.";
  }

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideError();

    const email = $("email").value.trim();
    const password = $("password").value;
    if (!email || !password) return showError("Enter your email and password.");
    if (mode === "signup" && password.length < 8) return showError("Use a password with at least 8 characters.");

    submit.disabled = true;
    submit.textContent = TEXT[mode].busy;
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });
      if (res.ok) {
        const user = await res.json();
        WF.flashWelcome(mode === "signup" ? `Welcome, ${user.email}!` : `Logged in as ${user.email}`);
        location.href = next;
        return;
      }
      showError(await errorMessage(res));
    } catch (err) {
      showError("Can't reach the server. Is uvicorn running?");
    } finally {
      submit.disabled = false;
      submit.textContent = TEXT[mode].button;
    }
  });

  document.querySelectorAll(".auth-tab").forEach((tab) =>
    tab.addEventListener("click", () => setMode(tab.dataset.mode)));

  setMode(mode);
  $("email").focus();

  // Already logged in? Skip the form.
  WF.loadUser().then((user) => { if (user) location.replace(next); });
})();
