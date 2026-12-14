// Pure game logic. Runs only on the host's device; everyone else gets views.
import { BUILTIN_PACKS } from "./words.js?v=7";

export const HINT_ROUNDS = 3;
export const MIN_PLAYERS = 3;
export const TWO_IMPOSTERS_MIN = 6;
export const GUESS_SECS = 30;
export const MAX_HINT_LEN = 40;
export const MAX_NAME_LEN = 14;

export function normalize(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// Forgiving match for the imposter's guess: case, spaces, accents and plurals don't matter.
export function sameWord(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const strip = (s) => s.replace(/(es|s)$/, "");
  return strip(x) === strip(y);
}

function shuffle(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Turns "word" or "word | hint" lines into entries. Missing hints fall back to the first letter.
export function parseCustomWords(text) {
  return String(text || "")
    .split(/\n|,/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [w, ...rest] = line.split("|");
      return { w: w.trim().slice(0, 30), h: rest.join("|").trim().slice(0, 40) };
    })
    .filter((e) => e.w);
}

export class Game {
  constructor({ now = () => Date.now(), rand = Math.random, onChange = () => {} } = {}) {
    this.now = now;
    this.rand = rand;
    this.onChange = onChange;
    this.players = []; // {id, name, score, connected, host}
    this.settings = {
      imposters: 1,
      winScore: 10,
      turnSecs: 30,
      categories: Object.keys(BUILTIN_PACKS),
      custom: [], // [{name, words:[{w,h}]}]
    };
    this.phase = "lobby";
    this.round = null;
    this.roundNum = 0;
    this.used = new Set();
    this.gameOver = false;
  }

  // ---------- players ----------
  addPlayer(id, rawName, { host = false } = {}) {
    const name = String(rawName || "").trim().slice(0, MAX_NAME_LEN);
    if (!name) return { error: "Pick a name first." };
    const existing = this.players.find((p) => p.id === id);
    if (existing) {
      existing.connected = true;
      existing.name = name;
      this.changed();
      return { ok: true };
    }
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.connected))
      return { error: "Someone already has that name." };
    if (this.phase !== "lobby") {
      // Rejoining by name after losing the connection.
      const old = this.players.find((p) => p.name.toLowerCase() === name.toLowerCase() && !p.connected);
      if (old) {
        this.renameId(old.id, id);
        old.connected = true;
        this.changed();
        return { ok: true };
      }
      return { error: "That game already started. Wait for the next one." };
    }
    if (this.players.length >= 12) return { error: "Room is full." };
    this.players.push({ id, name, score: 0, connected: true, host });
    this.changed();
    return { ok: true };
  }

  renameId(oldId, newId) {
    const p = this.player(oldId);
    p.id = newId;
    const r = this.round;
    if (!r) return;
    const swap = (arr) => arr.map((x) => (x === oldId ? newId : x));
    r.imposters = swap(r.imposters);
    r.order = swap(r.order);
    r.hints.forEach((h) => h.pid === oldId && (h.pid = newId));
    r.ready = new Set(swap([...r.ready]));
    const votes = {};
    for (const [k, v] of Object.entries(r.votes)) votes[k === oldId ? newId : k] = v === oldId ? newId : v;
    r.votes = votes;
    if (r.out === oldId) r.out = newId;
  }

  setConnected(id, connected) {
    const p = this.player(id);
    if (!p) return;
    if (this.phase === "lobby" && !connected) {
      this.players = this.players.filter((x) => x.id !== id);
    } else {
      p.connected = connected;
    }
    this.checkProgress();
    this.changed();
  }

  player(id) {
    return this.players.find((p) => p.id === id);
  }

  active() {
    return this.players.filter((p) => p.connected);
  }

  // ---------- content ----------
  pool() {
    const cats = [];
    for (const c of this.settings.categories) if (BUILTIN_PACKS[c]) cats.push({ name: c, words: BUILTIN_PACKS[c] });
    for (const c of this.settings.custom) if (c.enabled !== false && c.words.length) cats.push(c);
    return cats;
  }

  pickSecret() {
    const cats = this.pool();
    if (!cats.length) return null;
    // Prefer words that haven't come up yet this session.
    const fresh = cats
      .map((c) => ({ ...c, words: c.words.filter((e) => !this.used.has(c.name + "/" + e.w)) }))
      .filter((c) => c.words.length);
    const from = fresh.length ? fresh : cats;
    const cat = from[Math.floor(this.rand() * from.length)];
    const entry = cat.words[Math.floor(this.rand() * cat.words.length)];
    this.used.add(cat.name + "/" + entry.w);
    const hint = entry.h || `Starts with "${entry.w[0].toUpperCase()}"`;
    return { category: cat.name, word: entry.w, impHint: hint };
  }

  // ---------- actions ----------
  action(id, msg) {
    const p = this.player(id);
    if (!p || !msg) return { error: "Unknown player." };
    const fn = {
      settings: () => this.updateSettings(p, msg.settings),
      start: () => this.startGame(p),
      hint: () => this.submitHint(p, msg.text),
      ready: () => this.setReady(p, !!msg.on),
      vote: () => this.castVote(p, msg.target),
      guess: () => this.submitGuess(p, msg.text),
      next: () => this.nextRound(p),
      lobby: () => this.backToLobby(p),
    }[msg.t];
    if (!fn) return { error: "Unknown action." };
    const res = fn() || { ok: true };
    if (!res.error) this.changed();
    return res;
  }

  updateSettings(p, s) {
    if (!p.host) return { error: "Only the host can change settings." };
    if (this.phase !== "lobby") return { error: "Settings are locked during a game." };
    if (!s) return;
    if ([1, 2].includes(s.imposters)) this.settings.imposters = s.imposters;
    if (Number.isInteger(s.winScore) && s.winScore >= 3 && s.winScore <= 50) this.settings.winScore = s.winScore;
    if (Number.isInteger(s.turnSecs) && s.turnSecs >= 10 && s.turnSecs <= 120) this.settings.turnSecs = s.turnSecs;
    if (Array.isArray(s.categories)) this.settings.categories = s.categories.filter((c) => BUILTIN_PACKS[c]);
    if (Array.isArray(s.custom))
      this.settings.custom = s.custom
        .slice(0, 30)
        .map((c) => ({
          name: String(c.name || "").trim().slice(0, 24),
          enabled: c.enabled !== false,
          words: (c.words || []).slice(0, 200).map((e) => ({ w: String(e.w).slice(0, 30), h: String(e.h || "").slice(0, 40) })),
        }))
        .filter((c) => c.name && c.words.length);
  }

  startGame(p) {
    if (!p.host) return { error: "Only the host can start." };
    if (this.active().length < MIN_PLAYERS) return { error: `Need at least ${MIN_PLAYERS} players.` };
    if (!this.pool().length) return { error: "Pick at least one category." };
    this.players = this.active();
    this.players.forEach((x) => (x.score = 0));
    this.roundNum = 0;
    this.gameOver = false;
    this.startRound();
  }

  imposterCount() {
    return this.settings.imposters === 2 && this.active().length >= TWO_IMPOSTERS_MIN ? 2 : 1;
  }

  startRound() {
    const secret = this.pickSecret();
    const ids = this.active().map((p) => p.id);
    const imposters = shuffle(ids, this.rand).slice(0, this.imposterCount());
    let order = shuffle(ids, this.rand);
    // Don't make an imposter go first; they'd have nothing to go on.
    const firstCrew = order.findIndex((id) => !imposters.includes(id));
    if (firstCrew > 0) order = [order[firstCrew], ...order.filter((_, i) => i !== firstCrew)];
    this.roundNum++;
    this.round = {
      ...secret,
      imposters,
      order,
      hintRound: 1,
      turnIdx: 0,
      deadline: 0,
      hints: [],
      ready: new Set(),
      votes: {},
      out: null,
      caught: false,
      guess: null,
      guessCorrect: false,
      deltas: {},
    };
    this.phase = "hints";
    this.skipToLiveTurn();
  }

  currentTurn() {
    const r = this.round;
    return r && this.phase === "hints" ? r.order[r.turnIdx] : null;
  }

  // Moves forward past players who've disconnected and sets the timer.
  skipToLiveTurn() {
    const r = this.round;
    while (this.phase === "hints") {
      if (r.turnIdx >= r.order.length) {
        r.turnIdx = 0;
        r.hintRound++;
        if (r.hintRound > HINT_ROUNDS) return this.startVote();
      }
      const p = this.player(r.order[r.turnIdx]);
      if (p && p.connected) break;
      r.turnIdx++;
    }
    r.deadline = this.now() + this.settings.turnSecs * 1000;
  }

  advanceTurn() {
    this.round.turnIdx++;
    this.skipToLiveTurn();
  }

  submitHint(p, raw) {
    if (this.phase !== "hints") return { error: "Not the hint phase." };
    if (this.currentTurn() !== p.id) return { error: "Not your turn." };
    const text = String(raw || "").trim().replace(/\s+/g, " ").slice(0, MAX_HINT_LEN);
    if (!text) return { error: "Type a hint first." };
    const r = this.round;
    if (!r.imposters.includes(p.id) && normalize(text).includes(normalize(r.word)))
      return { error: "You can't say the word itself!" };
    r.hints.push({ pid: p.id, text, round: r.hintRound });
    this.advanceTurn();
  }

  setReady(p, on) {
    if (this.phase !== "hints") return { error: "Can't call a vote now." };
    const r = this.round;
    if (on) r.ready.add(p.id);
    else r.ready.delete(p.id);
    this.checkProgress();
  }

  startVote() {
    this.phase = "vote";
    this.round.votes = {};
    this.round.deadline = 0;
  }

  castVote(p, target) {
    if (this.phase !== "vote") return { error: "Not voting right now." };
    if (target === p.id) return { error: "You can't vote for yourself." };
    if (!this.player(target)) return { error: "Unknown player." };
    this.round.votes[p.id] = target;
    this.checkProgress();
  }

  // Called after anything that might complete a phase (votes, ready-ups, disconnects).
  checkProgress() {
    const r = this.round;
    if (!r) return;
    const live = this.active();
    if (this.phase === "hints") {
      if (live.length && live.every((p) => r.ready.has(p.id))) this.startVote();
      else if (!this.player(this.currentTurn())?.connected) this.advanceTurn();
    } else if (this.phase === "vote") {
      if (live.length && live.every((p) => r.votes[p.id])) this.resolveVote();
    } else if (this.phase === "guess") {
      if (!this.player(r.out)?.connected) this.finishRound();
    }
  }

  resolveVote() {
    const r = this.round;
    const tally = {};
    for (const t of Object.values(r.votes)) tally[t] = (tally[t] || 0) + 1;
    const max = Math.max(0, ...Object.values(tally));
    const top = Object.keys(tally).filter((k) => tally[k] === max);
    r.out = top.length === 1 ? top[0] : null; // a tie means nobody is voted out
    r.caught = !!r.out && r.imposters.includes(r.out);
    if (r.caught) {
      this.phase = "guess";
      r.deadline = this.now() + GUESS_SECS * 1000;
    } else {
      this.finishRound();
    }
  }

  submitGuess(p, raw) {
    const r = this.round;
    if (this.phase !== "guess" || r.out !== p.id) return { error: "You can't guess right now." };
    r.guess = String(raw || "").trim().slice(0, 30);
    r.guessCorrect = sameWord(r.guess, r.word);
    this.finishRound();
  }

  finishRound() {
    const r = this.round;
    const d = {};
    const add = (id, n) => (d[id] = (d[id] || 0) + n);
    for (const [voter, target] of Object.entries(r.votes))
      if (!r.imposters.includes(voter) && r.imposters.includes(target)) add(voter, 1);
    for (const imp of r.imposters) {
      if (imp !== r.out) add(imp, 2);
      else if (r.guessCorrect) add(imp, 1);
    }
    r.deltas = d;
    for (const [id, n] of Object.entries(d)) {
      const p = this.player(id);
      if (p) p.score += n;
    }
    r.deadline = 0;
    this.phase = "reveal";
    this.gameOver = this.players.some((p) => p.score >= this.settings.winScore);
  }

  nextRound(p) {
    if (!p.host) return { error: "Only the host can continue." };
    if (this.phase !== "reveal") return { error: "Not yet." };
    if (this.gameOver) return this.backToLobby(p);
    if (this.active().length < MIN_PLAYERS) return { error: `Need at least ${MIN_PLAYERS} players.` };
    this.startRound();
  }

  backToLobby(p) {
    if (!p.host) return { error: "Only the host can do that." };
    this.players = this.active();
    this.players.forEach((x) => (x.score = 0));
    this.phase = "lobby";
    this.round = null;
    this.gameOver = false;
  }

  // Timers. The host calls this a couple of times a second.
  tick() {
    const r = this.round;
    if (!r || !r.deadline || this.now() < r.deadline) return;
    if (this.phase === "hints") {
      r.hints.push({ pid: this.currentTurn(), text: null, round: r.hintRound }); // ran out of time
      this.advanceTurn();
      this.changed();
    } else if (this.phase === "guess") {
      r.guess = null;
      r.guessCorrect = false;
      this.finishRound();
      this.changed();
    }
  }

  changed() {
    this.onChange();
  }

  // ---------- what each player is allowed to see ----------
  view(id) {
    const me = this.player(id);
    const r = this.round;
    const v = {
      me: id,
      isHost: !!me?.host,
      phase: this.phase,
      roundNum: this.roundNum,
      players: this.players.map(({ id, name, score, connected, host }) => ({ id, name, score, connected, host })),
      settings: this.settings,
      builtinCategories: Object.keys(BUILTIN_PACKS),
      hintRounds: HINT_ROUNDS,
      imposterCount: this.imposterCount(),
    };
    if (!r) return v;
    const amImp = r.imposters.includes(id);
    Object.assign(v, {
      category: r.category,
      role: amImp ? "imposter" : "crew",
      word: amImp ? null : r.word,
      impHint: amImp ? r.impHint : null,
      partners: amImp ? r.imposters.filter((x) => x !== id) : [],
      numImposters: r.imposters.length,
      hintRound: Math.min(r.hintRound, HINT_ROUNDS),
      order: r.order,
      turn: this.currentTurn(),
      remainingMs: r.deadline ? Math.max(0, r.deadline - this.now()) : 0,
      hints: r.hints,
      ready: [...r.ready],
      voted: Object.keys(r.votes),
      myVote: r.votes[id] || null,
      // The guess happens quietly: only the caught imposter knows it's their turn to guess.
      guessing: this.phase === "guess" && r.out === id,
    });
    if (this.phase === "reveal") {
      Object.assign(v, {
        word: r.word,
        imposters: r.imposters,
        votes: r.votes,
        out: r.out,
        caught: r.caught,
        guessCorrect: r.guessCorrect,
        deltas: r.deltas,
        gameOver: this.gameOver,
      });
    }
    return v;
  }
}
