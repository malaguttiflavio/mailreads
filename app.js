"use strict";
// mailreads web reader. The issues and your reading state live in the PRIVATE
// repo below; this public app holds no content. Each device connects once with
// a fine-grained token scoped to that repo, stored only in this browser.

const REPO = "malaguttiflavio/mailreads-data";
const API = "https://api.github.com/repos/" + REPO;
const KEY = { token: "mailreads.token", state: "mailreads.state", ui: "mailreads.ui" };
const CACHE = "mailreads-data-v1";
const VIEWS = [
  ["queue", "Up next"], ["reading", "In progress"], ["starred", "Starred"], ["archive", "Finished"],
];

// ------------------------------------------------------------------ helpers
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, fallback) { try { const v = localStorage.getItem(k); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const token = () => { try { return localStorage.getItem(KEY.token) || ""; } catch { return ""; } };
const b64enc = (s) => btoa(unescape(encodeURIComponent(s)));
const b64dec = (s) => decodeURIComponent(escape(atob(String(s).replace(/\s/g, ""))));
const icon = {
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  starOn: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
};

function relative(iso) {
  if (!iso) return "";
  const when = new Date(iso);
  if (isNaN(when)) return "";
  const days = Math.floor((Date.now() - when) / 86400000);
  if (days < 0) return when.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (days === 0) {
    const h = Math.floor((Date.now() - when) / 3600000);
    return h < 1 ? "just now" : `${h}h ago`;
  }
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  const sameYear = when.getFullYear() === new Date().getFullYear();
  return when.toLocaleDateString(undefined, sameYear ? { day: "numeric", month: "short" }
                                                     : { day: "numeric", month: "short", year: "numeric" });
}

let toastTimer = null;
function toast(text, action) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(text)}</span>` + (action ? `<button type="button">${esc(action.label)}</button>` : "");
  if (action) el.querySelector("button").onclick = () => { el.classList.remove("show"); action.run(); };
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), action ? 5000 : 2200);
}

// --------------------------------------------------------------- GitHub API
class GitHubError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function gh(path, { method = "GET", raw = false, body } = {}) {
  const headers = {
    Authorization: "Bearer " + token(),
    Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
  };
  if (body) headers["Content-Type"] = "application/json";
  return fetch(API + path, { method, headers, cache: "no-store", body: body ? JSON.stringify(body) : undefined });
}

function explain(res) {
  if (res.status === 401) return new GitHubError(401, "Your access token is invalid or has expired. Reconnect in Settings.");
  if (res.status === 403) return new GitHubError(403, "GitHub refused the request: the token is missing a permission, or you hit the rate limit.");
  if (res.status === 404) return new GitHubError(404, `Not found. Check the token can access ${REPO}.`);
  return new GitHubError(res.status, `GitHub error ${res.status}.`);
}

async function cachePut(path, text) {
  try { const c = await caches.open(CACHE); await c.put("https://mailreads.cache/" + path, new Response(text)); } catch { /* no cache API */ }
}
async function cacheGet(path) {
  try { const c = await caches.open(CACHE); const r = await c.match("https://mailreads.cache/" + path); return r ? r.text() : null; } catch { return null; }
}

/** JSON from the private repo, falling back to the last copy when offline. */
async function loadJSON(path) {
  try {
    const res = await gh(`/contents/${path}?ref=main&_=${Date.now()}`, { raw: true });
    if (res.status === 404) return { missing: true };
    if (!res.ok) throw explain(res);
    const text = await res.text();
    cachePut(path, text);
    return { data: JSON.parse(text) };
  } catch (err) {
    if (err instanceof GitHubError && err.status === 401) throw err;
    const cached = await cacheGet(path);
    if (cached) return { data: JSON.parse(cached), offline: true };
    throw err;
  }
}

// -------------------------------------------------- reading state + device sync
// user-state.json: { version, articles: { id: { s: status, p: progress, st: starred, u: updatedMs } } }
let state = store.get(KEY.state, { version: 1, articles: {} });
const sync = { sha: null, timer: null, busy: false, again: false, edits: 0, text: "" };

const entry = (id) => state.articles[id] || { s: "unread", p: 0, st: false, u: 0 };
const statusOf = (id) => entry(id).s || "unread";

function update(id, patch, { pushIn = 1500 } = {}) {
  state.articles[id] = { ...entry(id), ...patch, u: Date.now() };
  store.set(KEY.state, state);
  sync.edits++;
  pushSoon(pushIn);
}

function mergeStates(remote, local) {
  const out = { version: 1, articles: { ...((remote && remote.articles) || {}) } };
  let localNewer = false;
  for (const [id, e] of Object.entries(local.articles || {})) {
    const r = out.articles[id];
    if (!r || (r.u || 0) < (e.u || 0)) { out.articles[id] = e; localNewer = true; }
  }
  return { merged: out, localNewer };
}

function setSyncText(t) { sync.text = t; const el = $("#sync-status"); if (el) el.textContent = t; }

async function pull({ allowPush = true } = {}) {
  if (!token()) return;
  const res = await gh(`/contents/user-state.json?ref=main&_=${Date.now()}`);
  if (res.status === 404) { sync.sha = null; if (allowPush && Object.keys(state.articles).length) pushSoon(500); return; }
  if (!res.ok) throw explain(res);
  const js = await res.json();
  sync.sha = js.sha;
  let remote = null;
  try { remote = JSON.parse(b64dec(js.content)); } catch { remote = null; }
  const { merged, localNewer } = mergeStates(remote, state);
  state = merged;
  store.set(KEY.state, state);
  if (localNewer && allowPush) pushSoon(500);
}

function pushSoon(ms) {
  if (!token()) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(push, ms);
}

async function push() {
  if (!token()) return;
  if (sync.busy) { sync.again = true; return; }
  sync.busy = true;
  const editsAtStart = sync.edits;
  try {
    for (let attempt = 0; attempt < 4; attempt++) {
      const body = { message: "mailreads: reading progress", content: b64enc(JSON.stringify(state)) };
      if (sync.sha) body.sha = sync.sha;
      const res = await gh("/contents/user-state.json", { method: "PUT", body });
      if (res.ok) { sync.sha = (await res.json()).content.sha; setSyncText(""); break; }
      if ([409, 412, 422].includes(res.status)) { await pull({ allowPush: false }); continue; } // another device saved first
      throw explain(res);
    }
  } catch (err) {
    setSyncText(navigator.onLine === false ? "Offline: changes saved on this device" : "Couldn't sync: " + err.message);
  } finally {
    sync.busy = false;
    if (sync.again || sync.edits !== editsAtStart) { sync.again = false; pushSoon(1500); }
  }
}

function pushNow() {
  if (!token()) return;
  clearTimeout(sync.timer);
  push();
}

// ---------------------------------------------------------------- app state
const ui = Object.assign({ view: "queue", category: "", source: "" }, store.get(KEY.ui, {}));
const app = { index: null, generated: null, offline: false, missing: false, error: "", search: null, loading: false, fetching: false };

function saveUi() { store.set(KEY.ui, { view: ui.view, category: ui.category, source: ui.source }); }

function inView(a, view) {
  const e = entry(a.id);
  if (view === "queue") return e.s === "unread" || !e.s;
  if (view === "reading") return e.s === "reading";
  if (view === "starred") return !!e.st;
  if (view === "archive") return e.s === "archived";
  return true;
}

function filtered(view = ui.view) {
  return (app.index || []).filter((a) =>
    inView(a, view) && (!ui.category || a.category === ui.category) && (!ui.source || a.source === ui.source));
}

async function refresh({ quiet = false } = {}) {
  if (!token()) return;
  app.loading = true;
  const inArticle = () => route().name === "article";
  if (!quiet && !inArticle()) render();
  try {
    await pull().catch((err) => {
      if (err.status === 401) throw err;
      setSyncText(err instanceof GitHubError ? "Couldn't sync: " + err.message : "");  // network down: shown as Offline
    });
    const res = await loadJSON("site/index.json");
    app.missing = !!res.missing;
    app.offline = !!res.offline;
    if (res.data) { app.index = res.data.articles || []; app.generated = res.data.generated_at; }
    app.error = "";
  } catch (err) {
    app.error = err.message;
  } finally {
    app.loading = false;
    // Never redraw an open article: that would lose your place while reading.
    if (!inArticle()) render();
  }
}

// --------------------------------------------------------------- rendering
function route() {
  const h = location.hash.replace(/^#/, "");
  if (h.startsWith("a-")) return { name: "article", id: h.slice(2) };
  if (h === "search") return { name: "search" };
  return { name: "list" };
}

function render() {
  const root = $("#app");
  if (!token()) { root.innerHTML = welcomeHtml(); $("#connect").onclick = openConnect; return; }
  const r = route();
  if (r.name === "article") return renderArticle(r.id);
  if (r.name === "search") return renderSearch();
  renderList();
}

function welcomeHtml() {
  return `<div class="wrap"><div class="welcome">
    <h1>mailreads</h1>
    <p>Your newsletter long reads, on every device. Issues are fetched from your mail by
       GitHub every few hours and kept in your private <code>${esc(REPO.split("/")[1])}</code> repository.</p>
    <p>Connect this device once with a GitHub access token. It stays on this device and is only
       ever sent to GitHub.</p>
    <div><button class="primary" id="connect" type="button">Connect this device</button></div>
  </div></div>`;
}

function headerHtml() {
  const counts = Object.fromEntries(VIEWS.map(([k]) => [k, filtered(k).length]));
  const cats = [...new Set((app.index || []).map((a) => a.category).filter(Boolean))].sort();
  const sources = [...new Map((app.index || [])
    .filter((a) => !ui.category || a.category === ui.category)
    .map((a) => [a.source, a.sourceTitle])).entries()].sort((x, y) => x[1].localeCompare(y[1]));
  const updated = app.generated ? `Updated ${relative(app.generated)}` : "";
  return `<header class="bar"><div class="wrap">
    <div class="bar-row">
      <span class="brand">mailreads</span>
      <span class="status" id="sync-status">${esc(app.fetching ? "Fetching new mail…" : app.offline ? "Offline · saved copy" : (sync.text || updated))}</span>
      <button class="icon-btn" id="b-search" type="button" aria-label="Search">${icon.search}</button>
      <button class="icon-btn ${app.loading || app.fetching ? "spin" : ""}" id="b-refresh" type="button" aria-label="Fetch new issues" title="Fetch new issues">${icon.refresh}</button>
      <button class="icon-btn" id="b-settings" type="button" aria-label="Settings">${icon.gear}</button>
    </div>
    <nav class="tabs" aria-label="Views">${VIEWS.map(([k, label]) =>
      `<button class="tab" type="button" data-view="${k}" aria-pressed="${ui.view === k}">${label}<span class="count">${counts[k]}</span></button>`).join("")}
    </nav>
    ${cats.length ? `<div class="chips" aria-label="Categories">
      <button class="chip" type="button" data-cat="" aria-pressed="${!ui.category}">All</button>
      ${cats.map((c) => `<button class="chip" type="button" data-cat="${esc(c)}" aria-pressed="${ui.category === c}">${esc(c[0].toUpperCase() + c.slice(1))}</button>`).join("")}
    </div>` : ""}
    ${sources.length > 1 ? `<div class="chips" aria-label="Subscriptions">
      <button class="chip" type="button" data-src="" aria-pressed="${!ui.source}">All subscriptions</button>
      ${sources.map(([k, t]) => `<button class="chip" type="button" data-src="${esc(k)}" aria-pressed="${ui.source === k}">${esc(t)}</button>`).join("")}
    </div>` : ""}
  </div></header>`;
}

function cardHtml(a, extra = "") {
  const e = entry(a.id);
  const prog = e.p > 0.02 && e.s !== "archived" ? `<div class="bar-progress" aria-label="${Math.round(e.p * 100)}% read"><span style="width:${Math.round(e.p * 100)}%"></span></div>` : "";
  const doneBtn = e.s === "archived"
    ? `<button class="done" type="button" data-unread="${a.id}" aria-label="Put back in the queue">Unread</button>`
    : `<button class="done" type="button" data-done="${a.id}" aria-label="Mark as read">Done</button>`;
  return `<li class="card">
    <a href="#a-${a.id}">
      <span class="meta"><span class="src">${esc(a.sourceTitle)}</span>
        ${a.category && !ui.category ? `<span class="tag">${esc(a.category)}</span>` : ""}
        <span class="dot">·</span><span>${esc(relative(a.sent))}</span>
        ${a.minutes ? `<span class="dot">·</span><span>${a.minutes} min</span>` : ""}
        ${e.st ? `<span class="src" aria-label="Starred">★</span>` : ""}</span>
      <h2 class="title">${esc(a.title)}</h2>
      ${extra || (a.excerpt ? `<p class="excerpt">${esc(a.excerpt)}</p>` : "")}
      ${prog}
    </a>
    <div class="card-side">${doneBtn}</div>
  </li>`;
}

function emptyHtml() {
  if (app.error) return `<div class="empty"><p>${esc(app.error)}</p><p><button class="secondary" id="b-retry" type="button">Try again</button></p></div>`;
  if (app.loading && !app.index) return `<p class="loading">Loading your issues…</p>`;
  if (app.missing) return `<div class="empty"><p>No issues yet.</p><p>The first sync runs on GitHub within 3 hours,
    or start it now from <b>Settings → Fetch new issues now</b>.</p></div>`;
  const msg = { queue: "Nothing waiting. You're all caught up.", reading: "Nothing in progress.",
                starred: "Nothing starred yet.", archive: "Nothing finished yet." }[ui.view];
  return `<div class="empty"><p>${msg}</p></div>`;
}

function renderList() {
  const items = filtered();
  $("#app").innerHTML = headerHtml() + `<main class="wrap">
    ${items.length ? `<ul class="list" id="list">${items.map((a) => cardHtml(a)).join("")}</ul>` : emptyHtml()}
  </main>`;
  wireHeader();
  const retry = $("#b-retry"); if (retry) retry.onclick = () => refresh();
  wireCards();
}

function wireHeader() {
  $("#b-refresh").onclick = () => fetchNewIssues();
  $("#b-settings").onclick = openSettings;
  $("#b-search").onclick = () => { location.hash = "search"; };
  document.querySelectorAll("[data-view]").forEach((b) => b.onclick = () => { ui.view = b.dataset.view; saveUi(); render(); });
  document.querySelectorAll("[data-cat]").forEach((b) => b.onclick = () => { ui.category = b.dataset.cat; ui.source = ""; saveUi(); render(); });
  document.querySelectorAll("[data-src]").forEach((b) => b.onclick = () => { ui.source = b.dataset.src; saveUi(); render(); });
}

function wireCards() {
  document.querySelectorAll("[data-done]").forEach((b) => b.onclick = () => markRead(b.dataset.done));
  document.querySelectorAll("[data-unread]").forEach((b) => b.onclick = () => {
    update(b.dataset.unread, { s: "unread", p: 0 }); render(); toast("Back in the queue");
  });
}

function markRead(id, { goBack: leave = false } = {}) {
  const before = { ...entry(id) };
  update(id, { s: "archived" });
  if (leave) goBack(); else render();
  toast("Marked as read", { label: "Undo", run: () => { update(id, { s: before.s, p: before.p }); render(); } });
}

// ----- article view
const ALLOWED = new Set("P BR HR H1 H2 H3 H4 H5 H6 UL OL LI BLOCKQUOTE PRE CODE STRONG B EM I U S SUP SUB A IMG FIGURE FIGCAPTION DIV".split(" "));
const DROP = new Set("SCRIPT STYLE IFRAME OBJECT EMBED FORM INPUT BUTTON SELECT TEXTAREA SVG MATH TEMPLATE NOSCRIPT LINK META BASE".split(" "));

/** Second line of defence after the server-side cleaner: an allowlist sanitiser. */
function sanitize(html) {
  // A <template> parses into an inert fragment: nothing in it loads, runs, or is
  // treated as a live handler while we clean it.
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const root = tpl.content;
  for (const el of [...root.querySelectorAll("*")]) {
    const tag = el.tagName.toUpperCase();
    if (!ALLOWED.has(tag)) { if (DROP.has(tag)) el.remove(); else el.replaceWith(...el.childNodes); continue; }
    for (const attr of [...el.attributes]) {
      const n = attr.name.toLowerCase();
      if (!((tag === "A" && n === "href") || (tag === "IMG" && (n === "src" || n === "alt")))) el.removeAttribute(attr.name);
    }
    if (tag === "A") {
      const href = el.getAttribute("href") || "";
      if (/^(https?:|mailto:)/i.test(href)) { el.target = "_blank"; el.rel = "noopener noreferrer"; }
      else el.removeAttribute("href");
    }
    if (tag === "IMG") {
      if (!/^https:/i.test(el.getAttribute("src") || "")) { el.remove(); continue; }
      el.loading = "lazy"; el.decoding = "async"; el.referrerPolicy = "no-referrer";
    }
  }
  return document.importNode(root, true);   // a cleaned DocumentFragment
}

let reading = null; // { id, last, timer, onScroll }
let inAppNav = false; // true once we've navigated inside the app, so Back can use history
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
const goBack = () => (inAppNav ? history.back() : (location.hash = ""));

function stopReading() {
  if (!reading) return;
  window.removeEventListener("scroll", reading.onScroll);
  clearInterval(reading.timer);
  saveProgress(true);
  reading = null;
  $("#progress")?.remove();
}

function scrollFraction() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
}

function saveProgress(final) {
  if (!reading) return;
  const p = reading.current;   // measured while reading, not at the moment of leaving
  if (Math.abs(p - reading.last) < 0.02 && !final) return;
  reading.last = p;
  const e = entry(reading.id);
  const patch = { p };
  if ((e.s === "unread" || !e.s) && p > 0.02) patch.s = "reading";
  // Progress travels to other devices less eagerly than taps do.
  update(reading.id, patch, { pushIn: final ? 800 : 20000 });
}

async function renderArticle(id) {
  stopReading();
  const meta = (app.index || []).find((a) => a.id === id);
  const list = filtered().length && filtered().some((a) => a.id === id) ? filtered() : (app.index || []);
  const i = list.findIndex((a) => a.id === id);
  const prev = i > 0 ? list[i - 1] : null, next = i >= 0 && i + 1 < list.length ? list[i + 1] : null;
  const e = entry(id);
  $("#app").innerHTML = `<div class="wrap">
    <div class="reader-bar">
      <button class="back" id="b-back" type="button">← Back</button>
      <button class="icon-btn" id="b-star" type="button" aria-pressed="${!!e.st}" aria-label="${e.st ? "Unstar" : "Star"}">${e.st ? icon.starOn : icon.star}</button>
      <button class="primary" id="b-done" type="button">${e.s === "archived" ? "Put back" : "Mark read"}</button>
    </div>
    <article class="article" id="article"><p class="loading">Loading…</p></article>
  </div>`;
  $("#b-back").onclick = goBack;
  $("#b-star").onclick = () => { update(id, { st: !entry(id).st }); toast(entry(id).st ? "Starred" : "Unstarred"); renderStar(id); };
  $("#b-done").onclick = () => {
    if (entry(id).s === "archived") { update(id, { s: "unread", p: 0 }); toast("Back in the queue"); goBack(); }
    else markRead(id, { goBack: true });
  };
  window.scrollTo(0, 0);

  let art;
  try {
    const res = await loadJSON(`site/articles/${id}.json`);
    if (res.missing) throw new Error("This issue is no longer in your library.");
    art = res.data;
  } catch (err) {
    $("#article").innerHTML = `<div class="empty"><p>${esc(err.message || "Couldn't load this issue.")}</p></div>`;
    return;
  }
  if (route().id !== id) return; // navigated away meanwhile
  const m = meta || art;
  const box = $("#article");
  box.innerHTML = `<p class="eyebrow">${esc(m.sourceTitle)}${m.category ? ` <span class="tag">${esc(m.category)}</span>` : ""}</p>
    <h1>${esc(m.title)}</h1>
    <p class="byline">${esc(m.from || "")} · ${esc(relative(m.sent))}${m.minutes ? ` · ${m.minutes} min read` : ""}</p>
    <div class="prose" id="prose"></div>
    <nav class="reader-nav">
      ${prev ? `<button type="button" id="b-prev">← Previous</button>` : "<span></span>"}
      ${next ? `<button type="button" id="b-next">Next →</button>` : "<span></span>"}
    </nav>`;
  const body = sanitize(art.html || "");
  // Most newsletters repeat their headline as the first heading; we already show it.
  const first = body.firstElementChild;
  const norm = (t) => (t || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (first && /^H[1-3]$/.test(first.tagName)) {
    const h = norm(first.textContent), t = norm(m.title);
    if (h && h.length <= 160 && (t.startsWith(h) || h.startsWith(t))) first.remove();
  }
  $("#prose").append(body);
  if (prev) $("#b-prev").onclick = () => { location.replace("#a-" + prev.id); };
  if (next) $("#b-next").onclick = () => { location.replace("#a-" + next.id); };

  const bar = document.createElement("div"); bar.id = "progress"; document.body.append(bar);
  reading = { id, last: entry(id).p || 0, current: entry(id).p || 0, timer: null, onScroll: null };
  let ticking = false;
  reading.onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      if (reading && route().id === id) { reading.current = scrollFraction(); bar.style.width = reading.current * 100 + "%"; }
      ticking = false;
    });
  };
  window.addEventListener("scroll", reading.onScroll, { passive: true });
  reading.timer = setInterval(() => saveProgress(false), 3000);
  const saved = entry(id).p || 0;
  if (saved > 0.02 && saved < 0.98) {
    requestAnimationFrame(() => {
      window.scrollTo(0, saved * (document.documentElement.scrollHeight - innerHeight));
      if (reading) reading.current = saved;
      toast("Picked up where you left off");
    });
  } else {
    reading.onScroll();
  }
}

function renderStar(id) {
  const b = $("#b-star"); if (!b) return;
  const on = !!entry(id).st;
  b.innerHTML = on ? icon.starOn : icon.star;
  b.setAttribute("aria-pressed", on); b.setAttribute("aria-label", on ? "Unstar" : "Star");
}

// ----- search
async function renderSearch() {
  $("#app").innerHTML = `<div class="wrap">
    <div class="search-row">
      <button class="icon-btn" id="b-back" type="button" aria-label="Back">←</button>
      <input id="q" type="search" placeholder="Search everything you've saved" aria-label="Search" autocomplete="off">
    </div>
    <div id="results"></div></div>`;
  $("#b-back").onclick = goBack;
  const input = $("#q");
  input.value = app.lastQuery || "";
  input.focus();
  if (!app.search) {
    $("#results").innerHTML = `<p class="loading">Loading search…</p>`;
    try {
      const res = await loadJSON("site/search.json");
      app.search = new Map((res.data || []).map((s) => [s.id, s.t]));
    } catch (err) {
      $("#results").innerHTML = `<div class="empty"><p>${esc(err.message)}</p></div>`; return;
    }
  }
  let t = null;
  input.oninput = () => { clearTimeout(t); t = setTimeout(() => runSearch(input.value), 150); };
  runSearch(input.value);
}

function runSearch(q) {
  app.lastQuery = q;
  const out = $("#results"); if (!out) return;
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) { out.innerHTML = ""; return; }
  const hits = [];
  for (const a of app.index || []) {
    const text = app.search.get(a.id) || "";
    const hay = (a.title + " " + a.sourceTitle + " " + text).toLowerCase();
    if (terms.every((term) => hay.includes(term))) hits.push([a, text]);
    if (hits.length >= 100) break;
  }
  if (!hits.length) { out.innerHTML = `<div class="empty"><p>No matches.</p></div>`; return; }
  out.innerHTML = `<ul class="list">${hits.map(([a, text]) => cardHtml(a, snippetHtml(text, terms[0]))).join("")}</ul>`;
  wireCards();
}

function snippetHtml(text, term) {
  const flat = text.replace(/\s+/g, " ");
  const at = flat.toLowerCase().indexOf(term);
  if (at < 0) return "";
  const start = Math.max(0, at - 70);
  const piece = flat.slice(start, at + term.length + 110);
  const hi = esc(piece).replace(new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), (m) => `<mark>${m}</mark>`);
  return `<p class="snippet">${start ? "…" : ""}${hi}…</p>`;
}

// ------------------------------------------------- fetch new mail on demand
const POLL_MS = 8000;
const FETCH_TIMEOUT_MS = 6 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function latestRunId() {
  const r = await gh("/actions/workflows/sync.yml/runs?per_page=1").catch(() => null);
  if (!r || !r.ok) return null;
  const js = await r.json();
  return (js.workflow_runs && js.workflow_runs[0] && js.workflow_runs[0].id) || 0;
}

/** Start the GitHub job that reads Gmail, wait for it, then show what arrived. */
async function fetchNewIssues() {
  if (!token() || app.fetching) return;
  const before = new Set((app.index || []).map((a) => a.id));
  const lastId = await latestRunId();
  const res = await gh("/actions/workflows/sync.yml/dispatches", { method: "POST", body: { ref: "main" } }).catch(() => null);
  if (!res || res.status !== 204) {
    await refresh();
    toast(!res ? "You're offline. Showing your saved copy."
      : res.status === 403 || res.status === 404
        ? "Reloaded. To fetch new mail from here, give your token Actions: Read and write."
        : `Reloaded, but couldn't start a fetch (GitHub ${res.status}).`);
    return;
  }
  app.fetching = true;
  setSyncText("Fetching new mail…");
  render();
  let run = null;
  const deadline = Date.now() + FETCH_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const r = await gh("/actions/workflows/sync.yml/runs?per_page=5").catch(() => null);
    if (!r || !r.ok) continue;
    const runs = (await r.json()).workflow_runs || [];
    run = runs.find((x) => lastId === null || x.id > lastId) || null;
    if (run && run.status === "completed") break;
  }
  app.fetching = false;
  setSyncText("");
  await refresh({ quiet: true });
  const added = (app.index || []).filter((a) => !before.has(a.id)).length;
  if (!run || run.status !== "completed") toast("Still working on GitHub. New issues will appear shortly.");
  else if (run.conclusion !== "success") toast("The fetch on GitHub failed.", { label: "Details", run: () => window.open(run.html_url, "_blank", "noopener") });
  else toast(added ? `${added} new issue${added === 1 ? "" : "s"}` : "No new issues");
}

// ------------------------------------------------------------------ sheets
function openSheet(html) {
  const wrap = $("#sheet-wrap"), sheet = $("#sheet");
  sheet.innerHTML = html;
  wrap.hidden = false;
  wrap.onclick = (ev) => { if (ev.target === wrap) closeSheet(); };
  setTimeout(() => sheet.querySelector("input, button")?.focus(), 30);
}
function closeSheet() { $("#sheet-wrap").hidden = true; $("#sheet").innerHTML = ""; }

function openConnect() {
  openSheet(`<h2 id="sheet-title">Connect this device</h2>
    <p class="lbl">1 · Create an access token (once)</p>
    <ol class="steps">
      <li>Open <b>github.com/settings/personal-access-tokens/new</b></li>
      <li>Name it <b>mailreads</b>, expiration <b>1 year</b></li>
      <li>Repository access: <b>Only select repositories → mailreads-data</b></li>
      <li>Permissions: <b>Contents → Read and write</b></li>
      <li>Optional, to fetch new issues and add newsletters from the app: <b>Actions → Read and write</b></li>
      <li>Generate it and copy it. Keep it in your password manager to connect other devices.</li>
    </ol>
    <p class="lbl">2 · Paste it here</p>
    <input type="password" id="tok" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Access token">
    <p class="hint">Stored only on this device, and only ever sent to api.github.com.</p>
    <div class="row"><button class="primary" id="tok-go" type="button">Connect</button>
      <button class="secondary" id="tok-cancel" type="button">Cancel</button></div>
    <p class="msg" id="tok-msg" role="status"></p>`);
  $("#tok-cancel").onclick = closeSheet;
  $("#tok-go").onclick = async () => {
    const t = $("#tok").value.trim(), msg = $("#tok-msg");
    if (!t) { msg.textContent = "Paste the token first."; msg.className = "msg err"; return; }
    msg.textContent = "Checking…"; msg.className = "msg";
    try { localStorage.setItem(KEY.token, t); } catch { msg.textContent = "This browser won't store the token (private browsing?)."; msg.className = "msg err"; return; }
    const res = await gh("").catch(() => null);
    if (!res || !res.ok) {
      store.del(KEY.token);
      msg.className = "msg err";
      msg.textContent = !res ? "Couldn't reach GitHub. Check your connection."
        : res.status === 401 ? "That token isn't valid. Copy it again."
        : `This token can't see ${REPO}. Give it access to mailreads-data with Contents: Read and write.`;
      return;
    }
    closeSheet();
    toast("Connected");
    await refresh();
  };
}

function openSettings() {
  const updated = app.generated ? new Date(app.generated).toLocaleString() : "not yet";
  openSheet(`<h2 id="sheet-title">Settings</h2>
    <p class="hint">Issues last updated: <b>${esc(updated)}</b>. GitHub fetches new ones every 3 hours, or right away with the ⟳ button.</p>
    <div class="row"><button class="primary" id="s-fetch" type="button">Fetch new issues now</button></div>
    <hr class="sep">
    <p class="lbl">Add a newsletter</p>
    <input type="text" id="n-title" placeholder="Name, e.g. The Diff" aria-label="Newsletter name">
    <input type="email" id="n-addr" placeholder="Sender address, e.g. byrne@thediff.co" aria-label="Sender address" autocapitalize="off">
    <select id="n-cat" aria-label="Category"><option value="work">Work</option><option value="leisure">Leisure</option></select>
    <label class="check"><input type="checkbox" id="n-nohead"> Include its mail even without newsletter headers (only if a first try finds nothing)</label>
    <div class="row"><button class="secondary" id="n-add" type="button">Add newsletter</button></div>
    <p class="msg" id="n-msg" role="status"></p>
    <hr class="sep">
    <p class="hint">Results of fetches and additions appear on
      <a href="https://github.com/${REPO}/actions" target="_blank" rel="noopener">GitHub → Actions</a>.</p>
    <div class="row"><button class="secondary danger" id="s-out" type="button">Disconnect this device</button>
      <button class="secondary" id="s-close" type="button">Close</button></div>`);
  $("#s-close").onclick = closeSheet;
  $("#s-out").onclick = () => {
    store.del(KEY.token); store.del(KEY.state); state = { version: 1, articles: {} };
    app.index = null; closeSheet(); location.hash = ""; render();
  };
  $("#s-fetch").onclick = () => { closeSheet(); fetchNewIssues(); };
  $("#n-add").onclick = async () => {
    const title = $("#n-title").value.trim(), addr = $("#n-addr").value.trim(), msg = $("#n-msg");
    if (!title || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) {
      msg.textContent = "Give it a name and the sender's full email address."; msg.className = "msg err"; return;
    }
    msg.textContent = "Adding…"; msg.className = "msg";
    const inputs = { action: "add", title, address: addr, category: $("#n-cat").value,
                     include_without_headers: $("#n-nohead").checked ? "true" : "false" };
    const res = await gh("/actions/workflows/manage.yml/dispatches", { method: "POST", body: { ref: "main", inputs } }).catch(() => null);
    if (res && res.status === 204) {
      msg.textContent = `Adding ${title}. Its issues appear in a couple of minutes; GitHub → Actions shows what it found.`;
      msg.className = "msg ok";
      [90, 180].forEach((s) => setTimeout(() => refresh({ quiet: true }), s * 1000));
    } else {
      msg.className = "msg err";
      msg.textContent = res && res.status === 403
        ? "Your token needs Actions: Read and write for this. Edit it on GitHub, then try again."
        : "Couldn't start it" + (res ? ` (GitHub ${res.status}).` : ". Check your connection.");
    }
  };
}

// --------------------------------------------------------------- lifecycle
let lastRoute = route().name;
window.addEventListener("hashchange", () => {
  inAppNav = true;
  const next = route().name;
  if (lastRoute === "list" && next !== "list") app.listScroll = scrollY;
  if (next !== "article") stopReading();
  closeSheet();
  render();
  if (next === "list" && lastRoute !== "list") window.scrollTo(0, app.listScroll || 0);
  lastRoute = next;
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") { saveProgress(true); pushNow(); }
  else if (token()) refresh({ quiet: true });
});
window.addEventListener("pagehide", () => { saveProgress(true); pushNow(); });
window.addEventListener("online", () => { if (token()) refresh({ quiet: true }); });

document.addEventListener("keydown", (ev) => {
  const tag = (ev.target.tagName || "").toLowerCase();
  if (tag === "input" || tag === "textarea" || tag === "select" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (!$("#sheet-wrap").hidden) { if (ev.key === "Escape") closeSheet(); return; }
  const r = route();
  if (r.name === "article") {
    if (ev.key === "Escape") goBack();
    else if (ev.key === "s") $("#b-star")?.click();
    else if (ev.key === "a") $("#b-done")?.click();
    else if (ev.key === "n") $("#b-next")?.click();
    else if (ev.key === "p") $("#b-prev")?.click();
    return;
  }
  if (ev.key === "/") { ev.preventDefault(); location.hash = "search"; return; }
  if (ev.key === "j" || ev.key === "k") {
    const links = [...document.querySelectorAll(".card a")];
    if (!links.length) return;
    const i = links.indexOf(document.activeElement);
    const nextI = ev.key === "j" ? Math.min(links.length - 1, i + 1) : Math.max(0, i - 1);
    links[nextI].focus(); links[nextI].scrollIntoView({ block: "nearest" });
  }
});

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

render();
if (token()) refresh();
