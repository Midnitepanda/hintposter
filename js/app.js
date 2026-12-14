// Networking (PeerJS, host-authoritative) and UI.
import { Game, parseCustomWords, MAX_HINT_LEN, MAX_NAME_LEN, TWO_IMPOSTERS_MIN, MIN_PLAYERS } from "./game.js?v=5";

const PREFIX = "hintposter-room-";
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

let myId = store.get("id", null);
if (!myId) {
  myId = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  store.set("id", myId);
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

let peer = null;
let hostConn = null; // client: connection to the host
let game = null; // host only
const conns = new Map(); // host: playerId -> connection
let retryTimer = null;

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
  openHostPeer();
  setInterval(() => game.tick(), 300);
}

function openHostPeer(attempt = 0) {
  const code = newCode();
  peer = new Peer(PREFIX + code);
  peer.on("open", () => {
    state.code = code;
    state.screen = "game";
    history.replaceState(null, "", "?room=" + code);
    keepAwake();
    broadcast();
  });
  peer.on("error", (e) => {
    if (e.type === "unavailable-id" && attempt < 5) {
      peer.destroy();
      openHostPeer(attempt + 1);
    } else if (e.type !== "peer-unavailable") {
      toast("Connection problem: " + e.type);
    }
  });
  peer.on("disconnected", () => setTimeout(() => !peer.destroyed && peer.reconnect(), 1000));
  peer.on("connection", (conn) => {
    let pid = null;
    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.t === "join") {
        const id = String(msg.id || "").slice(0, 40);
        const res = game.addPlayer(id, msg.name);
        if (res.error) {
          conn.send({ t: "error", msg: res.error, fatal: true });
          setTimeout(() => conn.close(), 500);
          return;
        }
        pid = id;
        const old = conns.get(pid);
        if (old && old !== conn) old.close();
        conns.set(pid, conn);
        broadcast();
        return;
      }
      if (!pid) return;
      const res = game.action(pid, msg);
      if (res?.error) conn.send({ t: "error", msg: res.error });
    });
    conn.on("close", () => {
      if (pid && conns.get(pid) === conn) {
        conns.delete(pid);
        game.setConnected(pid, false);
      }
    });
  });
}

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
  for (const [pid, conn] of conns) if (conn.open) conn.send({ t: "view", view: game.view(pid), code: state.code });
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
  connectToHost(name, 0);
}

function connectToHost(name, tries) {
  clearTimeout(retryTimer);
  const go = () => {
    hostConn = peer.connect(PREFIX + state.code, { reliable: true });
    hostConn.on("open", () => {
      hostConn.send({ t: "join", id: myId, name });
    });
    hostConn.on("data", (msg) => {
      if (msg.t === "view") {
        tries = 0;
        state.screen = "game";
        history.replaceState(null, "", "?room=" + state.code);
        keepAwake();
        receiveView(msg.view);
      } else if (msg.t === "error") {
        if (msg.fatal) {
          state.screen = "lost";
          state.lostMsg = msg.msg;
          hostConn = null;
          render();
        } else toast(msg.msg);
      }
    });
    hostConn.on("close", () => {
      if (state.screen !== "game") return;
      // Phones drop connections when they sleep, so quietly try to get back in.
      state.screen = "connecting";
      render();
      retryTimer = setTimeout(() => connectToHost(name, tries + 1), 1500);
    });
  };
  if (tries > 8) {
    state.screen = "lost";
    state.lostMsg = "Lost the connection to the host.";
    return render();
  }
  if (peer && !peer.destroyed && peer.open) return go();
  if (peer) peer.destroy();
  peer = new Peer();
  peer.on("open", go);
  peer.on("error", (e) => {
    if (e.type === "peer-unavailable") {
      if (state.screen === "connecting" && tries > 0) {
        retryTimer = setTimeout(() => connectToHost(name, tries + 1), 2000);
      } else {
        state.screen = "lost";
        state.lostMsg = `No room called ${state.code}. Check the code with the host.`;
        render();
      }
    } else {
      retryTimer = setTimeout(() => connectToHost(name, tries + 1), 2000);
    }
  });
}

function send(msg) {
  if (state.hosting) {
    const res = game.action(myId, msg);
    if (res?.error) toast(res.error);
  } else if (hostConn?.open) {
    hostConn.send(msg);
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
