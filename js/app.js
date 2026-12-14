// Networking (MQTT relay, host-authoritative) and UI.
import { Game, parseCustomWords, MAX_HINT_LEN, MAX_NAME_LEN, TWO_IMPOSTERS_MIN, MIN_PLAYERS } from "./game.js?v=7";

// Everyone talks through a public MQTT relay over a secure WebSocket. Unlike
// direct phone-to-phone links, this works on any Wi-Fi or cell network.
// The host's browser runs the game; guests only send actions and get views.
const BROKER = "wss://broker.emqx.io:8084/mqtt";
const NS = "hintposter/v1/";
const PING_MS = 5000;
const STALE_MS = 16000;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const $app = document.getElementById("app");
const $toast = document.getElementById("toast");

const store = {
  get: (k, d) => {
    try {
      const v = localStorage.getItem("hp-" + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem("hp-" + k, JSON.stringify(v));
    } catch {}
  },
};

// One player id per browser tab (kept across reloads of that tab), so two tabs
// on one device count as two different players.
let myId = null;
try {
  myId = sessionStorage.getItem("hp-id");
} catch {}
if (!myId) {
  myId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  try {
    sessionStorage.setItem("hp-id", myId);
  } catch {}
}

const state = {
  screen: "home", // home | connecting | game | lost
  view: null,
  code: null,
  hosting: false,
  roleShown: false,
  lostMsg: "",
  editing: null, // custom category being edited (host lobby)
};

let client = null; // MQTT connection
let game = null; // host only
const guests = new Map(); // host: playerId -> {cid, lastSeen}
const connId = Math.random().toString(36).slice(2, 10); // this page load's connection id

// ---------- helpers ----------
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $toast.classList.remove("show"), 2600);
}

function newCode() {
  let c = "";
  for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return c;
}

// Pulls a 4-letter code out of whatever got pasted or shared ("ZLGJ", "zlgj", "ZLGJ Join my room: ZLGJ").
function cleanCode(raw) {
  const all = [...String(raw || "").toUpperCase().matchAll(/(?:^|[^A-Z])([A-Z]{4})(?![A-Z])/g)];
  return all.length ? all[all.length - 1][1] : "";
}

function nameOf(id) {
  return state.view?.players.find((p) => p.id === id)?.name ?? "?";
}

let wakeLock = null;
async function keepAwake() {
  try {
    if ("wakeLock" in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => (wakeLock = null));
    }
  } catch {}
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.screen === "game") keepAwake();
});

// ---------- hosting ----------
function host(name) {
  state.hosting = true;
  state.screen = "connecting";
  render();
  game = new Game({ onChange: scheduleBroadcast });
  game.settings.custom = store.get("custom", []);
  const saved = store.get("settings", null);
  if (saved) game.updateSettings({ host: true }, saved);
  game.addPlayer(myId, name, { host: true });
  startHost();
  setInterval(() => game.tick(), 300);
}

const topic = (...parts) => NS + state.code + "/" + parts.join("/");
const pub = (t, obj, opts = {}) => client?.connected && client.publish(t, obj == null ? "" : JSON.stringify(obj), { qos: 1, ...opts });
function parse(buf) {
  try {
    const s = buf.toString();
    return s ? JSON.parse(s) : null;
  } catch {
    return undefined;
  }
}

function startHost() {
  state.code = newCode();
  client = mqtt.connect(BROKER, {
    clientId: "hp_" + myId + "_" + connId,
    keepalive: 20,
    reconnectPeriod: 2000,
    connectTimeout: 10000,
    // If the host vanishes, the broker clears the room so guests see it's gone.
    will: { topic: topic("room"), payload: "", retain: true, qos: 1 },
  });
  client.on("connect", () => {
    client.subscribe(topic("host"), { qos: 1 });
    pub(topic("room"), { host: myId, at: Date.now() }, { retain: true });
    if (state.screen !== "game") {
      state.screen = "game";
      history.replaceState(null, "", "?room=" + state.code);
      keepAwake();
    }
    broadcast();
  });
  client.on("message", (t, buf) => {
    const m = parse(buf);
    if (!m || typeof m !== "object" || !m.msg) return;
    hostReceive(String(m.from || "").slice(0, 40), String(m.cid || ""), m.msg);
  });
  client.on("offline", () => toast("Reconnecting…"));
  // Notice guests whose phones went quiet without saying goodbye.
  setInterval(() => {
    const now = Date.now();
    for (const [pid, g] of guests)
      if (now - g.lastSeen > STALE_MS) {
        guests.delete(pid);
        game.setConnected(pid, false);
      }
  }, 3000);
}

function hostReceive(pid, cid, msg) {
  if (!pid || pid === myId) return;
  const toGuest = (obj) => pub(topic("p", pid), obj);
  const g = guests.get(pid);
  if (msg.t === "bye") {
    if (g && g.cid === cid) {
      guests.delete(pid);
      game.setConnected(pid, false);
    }
    return;
  }
  if (msg.t === "join" || (msg.t === "ping" && !(g && game.player(pid)?.connected))) {
    const res = game.addPlayer(pid, msg.name);
    if (res.error) return toGuest({ t: "error", msg: res.error, fatal: true });
    guests.set(pid, { cid, lastSeen: Date.now() });
    return broadcast();
  }
  if (!g) return;
  g.cid = cid;
  g.lastSeen = Date.now();
  if (msg.t === "ping") return;
  const res = game.action(pid, msg);
  if (res?.error) toGuest({ t: "error", msg: res.error });
}

window.addEventListener("pagehide", () => {
  if (state.hosting) pub(topic("room"), null, { retain: true });
  else if (client) pub(topic("host"), { from: myId, cid: connId, msg: { t: "bye" } });
});

let broadcastQueued = false;
function scheduleBroadcast() {
  if (broadcastQueued) return;
  broadcastQueued = true;
  queueMicrotask(() => {
    broadcastQueued = false;
    broadcast();
  });
}

function broadcast() {
  if (!game) return;
  for (const pid of guests.keys()) pub(topic("p", pid), { t: "view", view: game.view(pid) });
  receiveView(game.view(myId));
  if (game.phase === "lobby") store.set("settings", { ...game.settings, custom: undefined });
}

// ---------- joining ----------
function join(code, name) {
  code = cleanCode(code);
  if (!code) return toast("Room codes are 4 letters.");
  store.set("last", { code, name });
  state.code = code;
  state.hosting = false;
  state.screen = "connecting";
  render();
  connectToHost(name);
}

function connectToHost(name) {
  let roomSeen = false;
  let joinedOnce = false;
  const sendHost = (msg) => pub(topic("host"), { from: myId, cid: connId, msg });
  client = mqtt.connect(BROKER, {
    clientId: "hp_" + myId + "_" + connId,
    keepalive: 20,
    reconnectPeriod: 2000,
    connectTimeout: 10000,
    will: { topic: topic("host"), payload: JSON.stringify({ from: myId, cid: connId, msg: { t: "bye" } }), qos: 1 },
  });
  let noRoomTimer = null;
  client.on("connect", () => {
    client.subscribe([topic("room"), topic("p", myId)], { qos: 1 }, () => {
      sendHost({ t: "join", name });
      clearTimeout(noRoomTimer);
      // The room announces itself with a retained message. No answer means no room.
      noRoomTimer = setTimeout(() => {
        if (!roomSeen && !joinedOnce) lose(`Couldn't find room ${state.code}. Check the code, and make sure the host has the game open.`);
      }, 6000);
    });
  });
  client.on("message", (t, buf) => {
    const m = parse(buf);
    if (t === topic("room")) {
      if (m) roomSeen = true;
      else if (m === null && joinedOnce) lose("The host closed the room.");
      return;
    }
    if (!m) return;
    if (m.t === "view") {
      joinedOnce = true;
      state.screen = "game";
      history.replaceState(null, "", "?room=" + state.code);
      keepAwake();
      receiveView(m.view);
    } else if (m.t === "error") {
      if (m.fatal) lose(m.msg);
      else toast(m.msg);
    }
  });
  client.on("offline", () => {
    if (state.screen === "game") toast("Reconnecting…");
  });
  // Let the host know we're still here, so dropped phones get noticed.
  setInterval(() => client.connected && sendHost({ t: "ping", name }), PING_MS);
  // If nothing comes back at all (very locked-down network), say so instead of spinning forever.
  setTimeout(() => {
    if (!joinedOnce && state.screen === "connecting")
      lose("Couldn't reach the game server from this network. Try switching between Wi-Fi and cell data.");
  }, 20000);
  guestSend = sendHost;
}

let guestSend = null;
function lose(msg) {
  if (state.screen === "lost") return;
  state.screen = "lost";
  state.lostMsg = msg;
  client?.end(true);
  render();
}

function send(msg) {
  if (state.hosting) {
    const res = game.action(myId, msg);
    if (res?.error) toast(res.error);
  } else if (client?.connected && guestSend) {
    guestSend(msg);
  } else toast("Reconnecting…");
}

let lastPhaseKey = "";
function receiveView(view) {
  const key = view.phase + view.roundNum;
  if (key !== lastPhaseKey) {
    if (view.phase === "hints" && !lastPhaseKey.startsWith("hints")) state.roleShown = false;
    lastPhaseKey = key;
    window.scrollTo(0, 0);
  }
  if (view.remainingMs) view.deadline = Date.now() + view.remainingMs;
  state.view = view;
  render();
}

// ---------- rendering ----------
function render() {
  // Keep typed text and focus across re-renders.
  const keep = {};
  $app.querySelectorAll("[data-keep]").forEach((el) => (keep[el.dataset.keep] = el.value));
  const focused = document.activeElement?.dataset?.keep;
  const sel = focused ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;

  $app.innerHTML = screenHtml();

  $app.querySelectorAll("[data-keep]").forEach((el) => {
    if (keep[el.dataset.keep] != null) el.value = keep[el.dataset.keep];
  });
  if (focused) {
    const el = $app.querySelector(`[data-keep="${focused}"]`);
    if (el) {
      el.focus();
      try {
        el.setSelectionRange(...sel);
      } catch {}
    }
  }
  updateTimers();
}

function screenHtml() {
  if (state.screen === "home") return homeHtml();
  if (state.screen === "connecting")
    return `<div class="center"><div class="spinner"></div><p class="muted">${state.hosting ? "Opening a room…" : "Connecting to room " + esc(state.code || "") + "…"}</p></div>`;
  if (state.screen === "lost")
    return `<div class="center"><h2>Oops</h2><p>${esc(state.lostMsg)}</p><button class="btn" data-act="home">Back</button></div>`;
  const v = state.view;
  if (!v) return "";
  return {
    lobby: lobbyHtml,
    hints: hintsHtml,
    vote: voteHtml,
    guess: guessHtml,
    reveal: revealHtml,
  }[v.phase](v);
}

function homeHtml() {
  const last = store.get("last", {});
  const urlCode = cleanCode(new URLSearchParams(location.search).get("room"));
  const name = store.get("name", "");
  return `
  <div class="home">
    <h1 class="logo">Hint<span>poster</span></h1>
    <p class="muted tag">Everyone knows the secret word except the imposter.<br>Give hints. Find the faker.</p>
    <label class="field"><span>Your name</span>
      <input data-keep="name" id="name" maxlength="${MAX_NAME_LEN}" placeholder="Name" value="${esc(name)}" autocomplete="off"></label>
    <div class="card">
      <label class="field"><span>Room code</span>
        <input data-keep="code" id="code" maxlength="4" placeholder="ABCD" class="code-input" value="${esc(urlCode || cleanCode(last.code))}" autocomplete="off" autocapitalize="characters"></label>
      <button class="btn" data-act="join">Join room</button>
    </div>
    <div class="or">or</div>
    <button class="btn ghost" data-act="host">Create a room</button>
    <details class="rules"><summary>How to play</summary>
      <ol>
        <li>Everyone sees the category and secret word, except the imposter, who only gets the category and a vague hint.</li>
        <li>Take turns typing a short hint about the word. Too obvious helps the imposter. Too vague looks suspicious.</li>
        <li>After 3 rounds of hints (or earlier if everyone agrees), vote for who you think the imposter is.</li>
        <li>Crew who vote for the imposter get +1. An imposter who survives gets +2. A caught imposter gets one secret guess at the word for +1.</li>
      </ol>
    </details>
  </div>`;
}

function playersHtml(v, extra = () => "") {
  return `<ul class="players">${v.players
    .map(
      (p) => `<li class="${p.connected ? "" : "off"} ${p.id === v.me ? "me" : ""}">
        <span class="pname">${esc(p.name)}${p.host ? ' <span class="badge">host</span>' : ""}${p.connected ? "" : ' <span class="badge">away</span>'}</span>
        ${extra(p)}</li>`
    )
    .join("")}</ul>`;
}

function lobbyHtml(v) {
  const s = v.settings;
  const n = v.players.filter((p) => p.connected).length;
  const link = location.origin + location.pathname + "?room=" + state.code;
  let settings;
  if (v.isHost) {
    const opt = (vals, cur, key, fmt = (x) => x) =>
      vals.map((x) => `<button class="seg ${x === cur ? "on" : ""}" data-set="${key}" data-val="${x}">${fmt(x)}</button>`).join("");
    const cats = v.builtinCategories
      .map((c) => `<button class="chip ${s.categories.includes(c) ? "on" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`)
      .join("");
    const custom = s.custom
      .map(
        (c, i) => `<span class="chip-wrap"><button class="chip custom ${c.enabled !== false ? "on" : ""}" data-ccat="${i}">${esc(c.name)} <small>${c.words.length}</small></button><button class="chip-edit" data-cedit="${i}" aria-label="Edit">✎</button></span>`
      )
      .join("");
    settings = `
    <div class="card">
      <h3>Settings</h3>
      <div class="row"><span>Imposters</span><div class="segs">${opt([1, 2], s.imposters, "imposters")}</div></div>
      ${s.imposters === 2 && n < TWO_IMPOSTERS_MIN ? `<p class="note">2 imposters kicks in at ${TWO_IMPOSTERS_MIN}+ players. With ${n}, there'll be 1.</p>` : ""}
      <div class="row"><span>Points to win</span><div class="segs">${opt([5, 7, 10, 15], s.winScore, "winScore")}</div></div>
      <div class="row"><span>Time per hint</span><div class="segs">${opt([20, 30, 45, 60], s.turnSecs, "turnSecs", (x) => x + "s")}</div></div>
      <h4>Categories</h4>
      <div class="chips">${cats}</div>
      <h4>Your categories</h4>
      <div class="chips">${custom || '<span class="muted small">None yet.</span>'}</div>
      ${state.editing ? editorHtml() : `<button class="btn small ghost" data-act="newcat">+ Make a category</button>`}
    </div>
    <button class="btn big" data-act="start" ${n < MIN_PLAYERS ? "disabled" : ""}>${n < MIN_PLAYERS ? `Need ${MIN_PLAYERS - n} more player${MIN_PLAYERS - n > 1 ? "s" : ""}` : "Start game"}</button>`;
  } else {
    const enabled = [...s.categories, ...s.custom.filter((c) => c.enabled !== false).map((c) => c.name)];
    settings = `
    <div class="card">
      <h3>Settings</h3>
      <p class="small">${v.imposterCount} imposter${v.imposterCount > 1 ? "s" : ""} · first to ${s.winScore} points · ${s.turnSecs}s per hint</p>
      <p class="small muted">${enabled.map(esc).join(", ") || "No categories picked"}</p>
    </div>
    <p class="muted center-text">Waiting for the host to start…</p>`;
  }
  return `
  <div class="screen">
    <div class="room">
      <div class="muted small">Room code</div>
      <div class="room-code">${esc(state.code)}</div>
      <button class="btn small ghost" data-act="share" data-link="${esc(link)}">Share link</button>
    </div>
    <div class="card"><h3>Players <span class="muted">${n}</span></h3>${playersHtml(v)}</div>
    ${settings}
  </div>`;
}

function editorHtml() {
  const e = state.editing;
  return `
  <div class="editor">
    <input data-keep="cname" id="cname" maxlength="24" placeholder="Category name (e.g. Our friends)" value="${esc(e.name)}">
    <textarea data-keep="cwords" id="cwords" rows="6" placeholder="One word per line.&#10;Add a hint for the imposter with a bar:&#10;Pizza | often shared&#10;Taylor Swift | sings">${esc(e.text)}</textarea>
    <p class="note">Words without a hint give the imposter the first letter instead.</p>
    <div class="btns">
      <button class="btn small" data-act="savecat">Save</button>
      <button class="btn small ghost" data-act="cancelcat">Cancel</button>
      ${e.index != null ? `<button class="btn small danger" data-act="delcat">Delete</button>` : ""}
    </div>
  </div>`;
}

function roleCardHtml(v) {
  const imp = v.role === "imposter";
  const partners = v.partners.length ? `<div class="small">Your partner: ${v.partners.map((id) => esc(nameOf(id))).join(", ")}</div>` : "";
  const inner = state.roleShown
    ? imp
      ? `<div class="role-label">You are the imposter</div><div class="secret">???</div><div class="imp-hint">Hint: ${esc(v.impHint)}</div>${partners}`
      : `<div class="role-label">The secret word is</div><div class="secret">${esc(v.word)}</div>`
    : `<div class="role-label">Tap to see your role</div><div class="secret dim">• • •</div>`;
  return `<button class="role ${state.roleShown && imp ? "imp" : ""}" data-act="role">
    <div class="cat">${esc(v.category)}</div>${inner}
    ${state.roleShown ? '<div class="tiny muted">tap to hide</div>' : ""}</button>`;
}

function hintBoardHtml(v, voteMode = false) {
  const rows = v.order
    .map((pid) => {
      const p = v.players.find((x) => x.id === pid);
      const cells = [];
      for (let r = 1; r <= v.hintRounds; r++) {
        const h = v.hints.find((x) => x.pid === pid && x.round === r);
        const isTurn = !voteMode && v.turn === pid && v.hintRound === r;
        cells.push(
          `<span class="hint ${h ? (h.text == null ? "skip" : "") : "empty"} ${isTurn ? "now" : ""}">${h ? (h.text == null ? "(no hint)" : esc(h.text)) : isTurn ? "typing…" : ""}</span>`
        );
      }
      const voteBtn = voteMode && pid !== v.me
        ? `<button class="vote-btn ${v.myVote === pid ? "on" : ""}" data-vote="${esc(pid)}">${v.myVote === pid ? "Voted" : "Vote"}</button>`
        : "";
      const votedMark = voteMode && v.voted.includes(pid) ? '<span class="tick" title="voted">✓</span>' : "";
      return `<div class="hrow ${!voteMode && v.turn === pid ? "turn" : ""} ${p?.connected === false ? "off" : ""}">
        <div class="hname">${esc(p?.name ?? "?")}${pid === v.me ? ' <span class="badge">you</span>' : ""}${votedMark}</div>
        <div class="hcells">${cells.join("")}</div>${voteBtn}</div>`;
    })
    .join("");
  return `<div class="board">${rows}</div>`;
}

function hintsHtml(v) {
  const myTurn = v.turn === v.me;
  const n = v.players.filter((p) => p.connected).length;
  const iReady = v.ready.includes(v.me);
  const turnBox = myTurn
    ? `<div class="turn-box mine">
        <div class="turn-top"><b>Your turn!</b><span class="timer" data-timer></span></div>
        <form class="hint-form" data-form="hint">
          <input data-keep="hint" id="hint" maxlength="${MAX_HINT_LEN}" placeholder="${v.role === "imposter" ? "Blend in…" : "A hint, not the word"}" autocomplete="off" enterkeyhint="send">
          <button class="btn">Send</button>
        </form></div>`
    : `<div class="turn-box"><div class="turn-top"><span>Waiting for <b>${esc(nameOf(v.turn))}</b></span><span class="timer" data-timer></span></div></div>`;
  return `
  <div class="screen">
    <div class="topbar"><span>Round ${v.roundNum}</span><span>Hints ${v.hintRound} of ${v.hintRounds}</span></div>
    ${roleCardHtml(v)}
    ${turnBox}
    ${hintBoardHtml(v)}
    <button class="btn ghost ready ${iReady ? "on" : ""}" data-act="ready">${iReady ? "✓ Ready to vote" : "Vote now?"} <span class="muted">${v.ready.length}/${n}</span></button>
    <p class="tiny muted center-text">Voting starts early only if everyone taps this.</p>
  </div>`;
}

function voteHtml(v) {
  const n = v.players.filter((p) => p.connected).length;
  return `
  <div class="screen">
    <div class="topbar"><span>Round ${v.roundNum}</span><span>Vote</span></div>
    <h2 class="center-text">Who's the imposter?</h2>
    <p class="muted center-text small">${v.voted.length} of ${n} voted. You can change your vote until everyone's in.${v.numImposters > 1 ? " There are 2 imposters this round." : ""}</p>
    ${hintBoardHtml(v, true)}
    ${roleCardHtml(v)}
  </div>`;
}

function guessHtml(v) {
  if (v.guessing)
    return `
    <div class="screen">
      <div class="caught-box">
        <h2>You got caught!</h2>
        <p>Guess the secret word for +1. Nobody else sees this.</p>
        <p class="small">Category: <b>${esc(v.category)}</b> · Your hint: <b>${esc(v.impHint)}</b></p>
        <form class="hint-form" data-form="guess">
          <input data-keep="guess" id="guess" maxlength="30" placeholder="The word is…" autocomplete="off" enterkeyhint="send">
          <button class="btn">Guess</button>
        </form>
        <div class="timer big-timer" data-timer></div>
      </div>
      ${hintBoardHtml(v, false)}
    </div>`;
  return `<div class="center"><div class="spinner"></div><p class="muted">Counting the votes…</p></div>`;
}

function revealHtml(v) {
  const impNames = v.imposters.map((id) => esc(nameOf(id))).join(" & ");
  const plural = v.imposters.length > 1;
  let headline;
  if (v.caught) headline = `<h2 class="good">Caught!</h2><p><b>${esc(nameOf(v.out))}</b> was ${plural ? "an" : "the"} imposter.</p>`;
  else if (v.out) headline = `<h2 class="bad">Wrong person!</h2><p><b>${esc(nameOf(v.out))}</b> was innocent. ${plural ? "The imposters were" : "The imposter was"} <b>${impNames}</b>.</p>`;
  else headline = `<h2 class="bad">It's a tie!</h2><p>Nobody was voted out. ${plural ? "The imposters were" : "The imposter was"} <b>${impNames}</b>.</p>`;
  if (v.caught && plural) headline += `<p class="small">Both imposters: <b>${impNames}</b></p>`;

  const votes = Object.entries(v.votes)
    .map(([from, to]) => `<li>${esc(nameOf(from))} → <b class="${v.imposters.includes(to) ? "imp-text" : ""}">${esc(nameOf(to))}</b></li>`)
    .join("");
  const sorted = [...v.players].sort((a, b) => b.score - a.score);
  const top = sorted[0]?.score;
  const board = sorted
    .map(
      (p) => `<li class="${p.id === v.me ? "me" : ""}"><span>${v.gameOver && p.score === top ? "🏆 " : ""}${esc(p.name)}${v.imposters.includes(p.id) ? ' <span class="badge imp">imposter</span>' : ""}</span>
      <span>${v.deltas[p.id] ? `<span class="plus">+${v.deltas[p.id]}</span>` : ""}<b>${p.score}</b></span></li>`
    )
    .join("");
  const winners = sorted.filter((p) => p.score === top).map((p) => esc(p.name)).join(" & ");
  return `
  <div class="screen">
    <div class="topbar"><span>Round ${v.roundNum}</span><span>Results</span></div>
    <div class="result">${headline}
      <div class="word-reveal"><span class="muted small">${esc(v.category)}</span><div class="secret">${esc(v.word)}</div></div>
    </div>
    ${v.gameOver ? `<div class="winner">${winners} win${sorted.filter((p) => p.score === top).length > 1 ? "" : "s"}!</div>` : ""}
    <div class="card"><h3>Scores <span class="muted small">first to ${v.settings.winScore}</span></h3><ul class="scores">${board}</ul></div>
    <details class="card"><summary>Who voted for who</summary><ul class="votes">${votes}</ul></details>
    ${hintBoardHtml(v, false)}
    ${v.isHost ? `<button class="btn big" data-act="next">${v.gameOver ? "Back to lobby" : "Next round"}</button>` : `<p class="muted center-text">Waiting for the host…</p>`}
  </div>`;
}

function updateTimers() {
  const v = state.view;
  document.querySelectorAll("[data-timer]").forEach((el) => {
    if (!v?.deadline) return (el.textContent = "");
    const s = Math.max(0, Math.ceil((v.deadline - Date.now()) / 1000));
    el.textContent = s + "s";
    el.classList.toggle("low", s <= 5);
  });
}
setInterval(updateTimers, 250);

// ---------- events ----------
function customFromHost() {
  return game.settings.custom.map((c) => ({ ...c, words: c.words.map((e) => ({ ...e })) }));
}
function saveCustom(custom) {
  send({ t: "settings", settings: { custom } });
  store.set("custom", game.settings.custom);
}

$app.addEventListener("click", (ev) => {
  const el = ev.target.closest("button, [data-act]");
  if (!el) return;
  const v = state.view;
  const act = el.dataset.act;
  if (act === "host" || act === "join") {
    const name = document.getElementById("name").value.trim();
    if (!name) return toast("Type your name first.");
    store.set("name", name);
    if (act === "host") host(name);
    else join(document.getElementById("code").value, name);
  } else if (act === "home") {
    location.href = location.pathname;
  } else if (act === "share") {
    const link = el.dataset.link;
    if (navigator.share) navigator.share({ url: link }).catch(() => {});
    else navigator.clipboard?.writeText(link).then(() => toast("Link copied!"), () => toast(link));
  } else if (act === "start") send({ t: "start" });
  else if (act === "role") {
    state.roleShown = !state.roleShown;
    render();
  } else if (act === "ready") send({ t: "ready", on: !v.ready.includes(v.me) });
  else if (act === "next") send({ t: "next" });
  else if (act === "newcat") {
    state.editing = { index: null, name: "", text: "" };
    render();
  } else if (act === "cancelcat") {
    state.editing = null;
    clearEditorKeep();
  } else if (act === "savecat") {
    const name = document.getElementById("cname").value.trim();
    const words = parseCustomWords(document.getElementById("cwords").value);
    if (!name) return toast("Give the category a name.");
    if (words.length < 2) return toast("Add at least 2 words.");
    const custom = customFromHost();
    const entry = { name, enabled: true, words };
    if (state.editing.index != null) custom[state.editing.index] = entry;
    else custom.push(entry);
    state.editing = null;
    clearEditorKeep();
    saveCustom(custom);
  } else if (act === "delcat") {
    const custom = customFromHost();
    custom.splice(state.editing.index, 1);
    state.editing = null;
    clearEditorKeep();
    saveCustom(custom);
  } else if (el.dataset.set) {
    send({ t: "settings", settings: { [el.dataset.set]: Number(el.dataset.val) } });
  } else if (el.dataset.cat) {
    const c = el.dataset.cat;
    const cats = v.settings.categories.includes(c) ? v.settings.categories.filter((x) => x !== c) : [...v.settings.categories, c];
    send({ t: "settings", settings: { categories: cats } });
  } else if (el.dataset.ccat) {
    const custom = customFromHost();
    const c = custom[Number(el.dataset.ccat)];
    c.enabled = c.enabled === false;
    saveCustom(custom);
  } else if (el.dataset.cedit) {
    const i = Number(el.dataset.cedit);
    const c = game.settings.custom[i];
    state.editing = { index: i, name: c.name, text: c.words.map((e) => (e.h ? `${e.w} | ${e.h}` : e.w)).join("\n") };
    clearEditorKeep();
  } else if (el.dataset.vote) {
    send({ t: "vote", target: el.dataset.vote });
  }
});

// Editor fields are kept across re-renders; reset them when opening or closing the editor.
function clearEditorKeep() {
  $app.querySelectorAll('[data-keep="cname"], [data-keep="cwords"]').forEach((el) => el.remove());
  render();
}

$app.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = ev.target.dataset.form;
  const input = ev.target.querySelector("input");
  const text = input.value.trim();
  if (!text) return;
  send({ t: form, text });
});

$app.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && (ev.target.id === "code" || ev.target.id === "name")) {
    ev.preventDefault();
    $app.querySelector('[data-act="join"]')?.click();
  }
});

window.addEventListener("beforeunload", (ev) => {
  if (state.hosting && game && game.phase !== "lobby") {
    ev.preventDefault();
    ev.returnValue = "";
  }
});

render();
