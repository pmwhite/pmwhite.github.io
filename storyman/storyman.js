// Storyman (programs/storyman) on a page. The game runs as WebAssembly: it
// keeps the topics, the words, the rules and the score. This page owns the
// clock and the drawing. It sends the game commands, one a line (`choose`,
// `play`, `guess`, `leave`, `clock`, `topics`), and draws what the game
// says to show after each batch (its lines are described in
// programs/storyman/README.md). The game also says the best scores and the
// words used as lines to send again; the page keeps those in localStorage
// and sends them when it opens.
//
// Storyman himself is drawn here: a figure that walks left a stretch for
// each wrong guess and, on the sixth, off the board.
import { instantiate, runResumable, pausing } from "./l8-runtime.js?v=202611282215";
import { showAppRecovery } from "./app-recovery.js?v=202611282215";
import { createFigure } from "./figure.js?v=202611282215";

// (Named when it kept only the best scores.)
const STORE = "storyman:best";
const WASM = "storyman.wasm?v=202611282215";
const TOPICS = "words.txt?v=202611282215";
const WRONG_GUESSES_ALLOWED = 6;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
// How often the clock is sent during a game.
const CLOCK_MS = 200;

const $ = (id) => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();

let inbox = "";
let wakeUp = null;
let view = null;
let shownScreen = null;
let topicsBytes = null;
// The lines last kept in localStorage.
let kept = null;

const now = () => Math.round(performance.now());

function send(...lines) {
  inbox += lines.map((line) => line + "\n").join("");
  const wake = wakeUp;
  wakeUp = null;
  wake?.();
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child != null && child !== false) node.append(child);
  return node;
}

function parseView(text) {
  const v = { screen: "", broken: null, problem: null, sections: [], name: "", best: 0, last: null, time: 0, score: 0, walked: 0, word: "", keys: "" };
  for (const line of text.split("\n")) {
    const space = line.indexOf(" ");
    const word = space < 0 ? line : line.slice(0, space);
    const rest = space < 0 ? "" : line.slice(space + 1);
    if (word === "screen") v.screen = rest;
    else if (word === "broken") v.broken = rest;
    else if (word === "problem") v.problem = rest;
    else if (word === "section") v.sections.push({ name: rest, topics: [] });
    else if (word === "topic") {
      const [index, best, ...name] = rest.split(" ");
      if (!v.sections.length) v.sections.push({ name: "", topics: [] });
      v.sections.at(-1).topics.push({ index: Number(index), best: Number(best), name: name.join(" ") });
    } else if (word === "name") v.name = rest;
    else if (word === "best") v.best = Number(rest);
    else if (word === "last") v.last = Number(rest);
    else if (word === "time") v.time = Number(rest);
    else if (word === "score") v.score = Number(rest);
    else if (word === "walked") v.walked = Number(rest);
    else if (word === "word") v.word = rest;
    else if (word === "keys") v.keys = rest;
  }
  return v;
}

// ---- Screens ----
function render() {
  if (!view) return;
  if (view.screen !== shownScreen) {
    for (const id of ["topics", "ready", "playing"]) $(id).hidden = id !== view.screen;
    shownScreen = view.screen;
    if (view.screen === "playing") $("board").dataset.word = "";
  }
  if (view.screen === "topics") renderTopics();
  else if (view.screen === "ready") renderReady();
  else if (view.screen === "playing") renderPlaying();
  placeMan();
}

function renderTopics() {
  const list = $("topic-list");
  list.replaceChildren(...view.sections.map((section) =>
    el("div", { class: "section" },
      section.name ? el("h2", {}, section.name) : null,
      section.topics.map((topic) =>
        el("button", { type: "button", onclick: () => send(`choose ${topic.index}`) },
          el("span", { class: "topic-name" }, topic.name),
          topic.best > 0 ? el("span", { class: "topic-best", title: "Your best score" }, String(topic.best)) : null)))));
}

function renderReady() {
  $("ready-topic").textContent = view.name;
  $("best").textContent = `YOUR BEST SCORE: ${view.best}`;
  $("last").textContent = view.last == null ? "" : `YOUR SCORE: ${view.last}`;
  $("last").hidden = view.last == null;
}

function clockText(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function renderPlaying() {
  $("time").textContent = clockText(view.time);
  $("score").textContent = `SCORE: ${view.score}`;
  renderBoard();
  renderKeys();
}

// The word's squares. Words of the title stay whole on a line; squares
// are as big as lets the title fit in at most three lines.
function renderBoard() {
  const board = $("board");
  const key = `${view.word}|${board.clientWidth}|${board.clientHeight}`;
  if (board.dataset.word !== key) {
    board.dataset.word = key;
    const words = view.word.split(" ");
    board.replaceChildren(...words.map((word) => el("div", { class: "word" }, [...word].map(() => el("div", { class: "square" })))));
    sizeSquares(board, words);
  }
  let at = 0;
  for (const wordNode of board.children) {
    for (const square of wordNode.children) {
      const shown = view.word[at++];
      const hidden = shown === "_";
      const isLetter = /[A-Za-z]/.test(shown);
      square.className = "square" + (!hidden && !isLetter ? " mark" : "") + (isLetter && shown !== shown.toUpperCase() ? " missed" : "");
      square.textContent = hidden ? "" : shown.toUpperCase();
    }
    at++;
  }
}

function sizeSquares(board, words) {
  const width = board.clientWidth;
  const height = board.clientHeight - 16;
  for (let size = 60; size >= 14; size -= 2) {
    const gap = Math.max(2, Math.round(size * 0.1));
    const wordGap = Math.round(size * 0.55);
    const rowGap = Math.round(size * 0.3);
    let lines = 1;
    let lineWidth = 0;
    let fits = true;
    for (const word of words) {
      const wordWidth = word.length * size + (word.length - 1) * gap;
      if (wordWidth > width) { fits = false; break; }
      if (lineWidth && lineWidth + wordGap + wordWidth > width) { lines++; lineWidth = wordWidth; }
      else lineWidth += (lineWidth ? wordGap : 0) + wordWidth;
    }
    if (fits && lines <= 3 && lines * size + (lines - 1) * rowGap <= height) {
      board.style.setProperty("--size", `${size}px`);
      board.style.setProperty("--gap", `${gap}px`);
      board.style.setProperty("--word-gap", `${wordGap}px`);
      board.style.setProperty("--row-gap", `${rowGap}px`);
      return;
    }
  }
  board.style.setProperty("--size", "14px");
}

function buildKeys() {
  const keys = $("keys");
  keys.replaceChildren(...[...ALPHABET].map((letter) =>
    el("button", { type: "button", class: "key", "data-letter": letter, "aria-label": letter, onclick: () => guess(letter) }, letter)));
  layoutKeys();
}

// Two rows of 13, as the original, where they fit; three rows on a narrow
// screen, so each key is big enough to tap.
function layoutKeys() {
  $("keys").classList.toggle("three-rows", $("stage").clientWidth < 560);
}

// Letters can be guessed until he strolls off, even while a word is shown
// as the time runs out (as in the original: see programs/storyman).
function canGuess() {
  return view?.screen === "playing" && view.walked < WRONG_GUESSES_ALLOWED;
}

function renderKeys() {
  const keys = $("keys").children;
  for (let i = 0; i < keys.length; i++) {
    const tried = view.keys[i] !== ".";
    keys[i].classList.toggle("used", tried);
    keys[i].disabled = tried || !canGuess();
  }
}

function guess(letter) {
  if (canGuess()) send(`guess ${letter} ${now()}`);
}

function randomSeed() {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return 1 + (value[0] % 2147483645);
}

$("quit").addEventListener("click", () => send("topics"));
$("play").addEventListener("click", () => send(`play ${randomSeed()} ${now()}`));
$("exit").addEventListener("click", () => send(`leave ${now()}`));

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !view) return;
  if (view.screen === "playing") {
    if (/^[a-z]$/i.test(e.key)) {
      e.preventDefault();
      guess(e.key.toUpperCase());
    } else if (e.key === "Escape") send(`leave ${now()}`);
  } else if (view.screen === "ready") {
    if (e.key === "Enter" && document.activeElement === document.body) send(`play ${randomSeed()} ${now()}`);
    else if (e.key === "Escape") send("topics");
  }
});

setInterval(() => {
  if (view?.screen === "playing") send(`clock ${now()}`);
}, CLOCK_MS);

addEventListener("resize", () => {
  layoutKeys();
  if (view) render();
});

// ---- Storyman ----
// A whole stride (two steps) is this many heights of him.
const STRIDE_HEIGHTS = 0.8;
// He walks a stretch in this long, as the game reckons (its STRETCH_MS),
// so that he has gone when it shows the word.
const STRETCH_SECONDS = 1;
// He finishes a step, once he is where he is going, at this many heights a
// second.
const WALK_HEIGHTS_PER_SECOND = 0.75;
// Where in a stride he stands still: feet apart (this or half a stride on).
const REST_PHASE = 0.25;

const man = {
  node: $("man"),
  figure: null,
  x: 0,
  target: 0,
  // How far a stretch is, in pixels.
  stretch: 0,
  phase: 0,
  // How much he is walking, 0 (standing) to 1: eases in and out.
  stride: 0,
  facing: -1,
  walked: 0,
  screen: null,
  lastFrame: 0,
};

// Where he stands for a number of wrong guesses: at the right, a stretch
// further left for each, and off the board's left edge on the last.
function manSpot(walked) {
  const stage = $("stage");
  const width = man.node.offsetWidth || 60;
  const start = stage.clientWidth - width - 6;
  const gone = -width - 20;
  return start + (gone - start) * (walked / WRONG_GUESSES_ALLOWED);
}

function placeMan() {
  const screen = view.screen;
  // On a narrow screen a topic's page has no room beside the title for him.
  man.node.hidden = screen === "topics" || (screen === "ready" && $("stage").clientWidth < 560);
  if (man.node.hidden) return;
  const top = screen === "playing" ? $("top") : $("ready");
  man.node.style.top = `${top.offsetTop + (screen === "ready" ? 10 : 0)}px`;
  const walked = screen === "playing" ? view.walked : 0;
  const target = manSpot(walked);
  if (screen !== man.screen || walked < man.walked) {
    // A new word, or another screen: he is back where he starts.
    man.x = target;
    man.stride = 0;
    man.phase = REST_PHASE;
  }
  if (walked === man.walked && man.x === man.target) man.x = target;
  man.screen = screen;
  man.walked = walked;
  man.target = target;
  man.stretch = Math.abs(manSpot(1) - manSpot(0));
  if (!man.lastFrame) requestAnimationFrame(stepMan);
}

function stepMan(time) {
  const seconds = man.lastFrame ? Math.min(0.05, (time - man.lastFrame) / 1000) : 0;
  man.lastFrame = time;
  const height = man.node.offsetHeight || 150;
  const distance = man.target - man.x;
  const walking = Math.abs(distance) > 0.5;
  man.stride = Math.max(0, Math.min(1, man.stride + (walking ? 4 : -4) * seconds));
  if (walking) {
    const speed = man.stretch / STRETCH_SECONDS * (0.35 + 0.65 * man.stride);
    const move = Math.sign(distance) * Math.min(Math.abs(distance), speed * seconds);
    man.x += move;
    man.facing = Math.sign(distance) || man.facing;
    man.phase = (man.phase + Math.abs(move) / (STRIDE_HEIGHTS * height)) % 1;
  } else if (Math.abs(((man.phase - REST_PHASE) % 0.5 + 0.5) % 0.5) > 0.02) {
    // Arrived: finish the step he is in, feet apart, rather than freeze.
    man.phase = (man.phase + seconds / (STRIDE_HEIGHTS / WALK_HEIGHTS_PER_SECOND)) % 1;
  }
  man.figure.pose(man.phase, man.stride, man.facing);
  man.node.style.transform = `translateX(${man.x.toFixed(1)}px)`;
  requestAnimationFrame(stepMan);
}

// ---- The game ----
const imports = {
  sm_topics_size: () => BigInt(topicsBytes.length),
  sm_topics(buf, cap) {
    this.bytes().set(topicsBytes.subarray(0, Number(cap)), Number(buf));
    return BigInt(Math.min(topicsBytes.length, Number(cap)));
  },
  sm_wait: pausing(),
  sm_take(buf, cap) {
    const lines = [];
    let total = 0;
    while (inbox) {
      const end = inbox.indexOf("\n");
      const line = enc.encode(inbox.slice(0, end + 1));
      if (total + line.length > Number(cap)) break;
      lines.push(line);
      total += line.length;
      inbox = inbox.slice(end + 1);
    }
    let at = Number(buf);
    const bytes = this.bytes();
    for (const line of lines) {
      bytes.set(line, at);
      at += line.length;
    }
    return BigInt(total);
  },
  sm_show(text, count) {
    const p = Number(text);
    view = parseView(dec.decode(this.bytes().slice(p, p + Number(count))));
    if (view.broken) console.error(`storyman: ${TOPICS} line ${view.broken}`);
    if (view.problem) console.warn(`storyman: ${view.problem}`);
    render();
    $("overlay").hidden = true;
    return 0n;
  },
  sm_keep(text, count) {
    const p = Number(text);
    const lines = dec.decode(this.bytes().slice(p, p + Number(count)));
    if (lines === kept) return 0n;
    try {
      localStorage.setItem(STORE, lines);
      kept = lines;
    } catch (e) {
      // (Storage can be full or refused; the scores and words used are then
      // kept only until the page closes.)
      console.warn("storyman: the best scores and words used could not be kept", e);
    }
    return 0n;
  },
};

const sys = {
  args: ["storyman"],
  env: [],
  write(fd, data) {
    (fd === 2 ? console.error : console.log)(dec.decode(data));
    return data.length;
  },
  read: () => -9,
  open: () => -2,
  close: () => -9,
};

function failed(error) {
  console.error("Storyman stopped", error);
  $("overlay").hidden = false;
  showAppRecovery({
    title: "Storyman stopped",
    explanation: ["Your best scores are kept in this browser. Restart to play again."],
  });
}

try {
  man.figure = createFigure(man.node);
  buildKeys();
  const [module, topics] = await Promise.all([
    WebAssembly.compileStreaming(fetch(WASM)),
    fetch(TOPICS).then((response) => {
      if (!response.ok) throw new Error(`${TOPICS}: ${response.status}`);
      return response.arrayBuffer();
    }),
  ]);
  topicsBytes = new Uint8Array(topics);
  const { instance } = await instantiate(module, sys, imports);
  let saved = null;
  try {
    saved = localStorage.getItem(STORE);
    kept = saved;
  } catch {}
  send(...(saved ? saved.split("\n").filter((line) => line) : []), "topics");
  runResumable(instance, () => new Promise((resolve) => {
    if (inbox) resolve();
    else wakeUp = resolve;
  })).then((status) => failed(new Error(`exit ${status}`)), failed);
} catch (e) {
  failed(e);
}
