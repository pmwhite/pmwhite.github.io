// Qwixx at a table online (programs/qwixx, web/qwixx-api). Everyone plays
// by their link (see ../people/people.js) at the one table: sit down for
// the next game, choose how many bots play in it, and start it. The dice
// are rolled, and the seats shuffled, by the game on the server; this page
// keeps a WebSocket open to it (see Room, in web/qwixx-api/worker.js),
// draws what it says to show (its lines are described in
// programs/qwixx/README.md), and sends what is tapped.
//
// The page holds only what is being chosen: the squares tapped on this
// roll, not yet sent.
//
// (?api= points a page on localhost at a Worker run there, as ?people=
// does for the people's: see web/qwixx-api/worker.js.)
import { me, check, linked } from "../people/people.js";
import { showAppRecovery } from "./app-recovery.js";

const local = location.hostname === "localhost" && new URLSearchParams(location.search).get("api");
const API = local || (location.hostname.endsWith("trailingwhite.space") ? `${location.origin}/qwixx/api` : "https://trailingwhite.space/qwixx/api");
const ROOM = API.replace(/^http/, "ws") + "/room";
const COLORS = ["red", "yellow", "green", "blue"];
const DIE_COLORS = ["white", "white", ...COLORS];
const MAX_SEATS = 5;
// A die face's pips, as places on a 3 by 3 grid (row-major).
const PIPS = [[], [4], [2, 6], [2, 4, 6], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
// (A ping this often keeps the socket from being taken as gone; with no
// answer for a while, it is opened again.)
const PING = 25000;

const $ = (id) => document.getElementById(id);

// Who this page plays as ({id, name}), the table as the server last said
// it, and the squares tapped on this roll ([color, number] each).
let you = null;
let table = null;
let chosen = [];
let chosenOn = null;
let socket = null;
let connected = false;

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

const cellNumber = (color, cell) => (color === "red" || color === "yellow" ? cell + 2 : 12 - cell);

// What the game says to show, as an object.
function parseView(text) {
  const v = { stage: "none", seats: [], rolls: 0, roller: -1, dice: [], rows: [], sheets: [], last: null, did: [], can: new Map(), abandoned: false, winners: [] };
  for (const line of text.split("\n")) {
    const [word, ...parts] = line.split(" ");
    if (word === "stage") v.stage = parts[0];
    else if (word === "seat")
      v.seats.push({ seat: Number(parts[0]), person: parts[1] === "person" ? Number(parts[2]) : -1, bot: parts[1] === "bot" ? Number(parts[2]) : 0, left: parts.includes("left"), chose: parts.includes("chose") });
    else if (word === "rolls") v.rolls = Number(parts[0]);
    else if (word === "roller") v.roller = Number(parts[0]);
    else if (word === "dice") v.dice = parts.map(Number);
    else if (word === "rows") v.rows = parts;
    else if (word === "sheet") v.sheets[Number(parts[0])] = { score: Number(parts[1]), penalties: Number(parts[2]), rows: [] };
    else if (word === "row") v.sheets[Number(parts[0])].rows.push({ color: parts[1], cells: parts[2], score: Number(parts[3]) });
    else if (word === "last") v.last = { roller: Number(parts[0]), dice: parts.slice(1).map(Number) };
    else if (word === "did") v.did[Number(parts[0])] = parts.slice(1);
    else if (word === "can") {
      const picks = parts.slice(1).join(" ").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
        const w = s.split(" ");
        const marks = [];
        for (let i = 0; i < w.length; i += 2) marks.push([w[i], Number(w[i + 1])]);
        return marks;
      });
      v.can.set(Number(parts[0]), picks);
    } else if (word === "abandoned") v.abandoned = true;
    else if (word === "winners") v.winners = parts.map(Number);
  }
  return v;
}

// ---- the connection ----
function say(message) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

function connect() {
  const person = me();
  const ws = new WebSocket(ROOM);
  socket = ws;
  let pinger = null;
  let answered = Date.now();
  ws.onopen = () => {
    ws.send(JSON.stringify({ t: "hi", secret: person.secret }));
    pinger = setInterval(() => {
      if (Date.now() - answered > 3 * PING) ws.close();
      else ws.send("ping");
    }, PING);
  };
  ws.onmessage = (e) => {
    answered = Date.now();
    if (e.data === "pong") return;
    const m = JSON.parse(e.data);
    if (m.t === "you") {
      you = { id: m.id, name: m.name };
      connected = true;
    } else if (m.t === "no") {
      you = null;
      ws.onclose = null;
      ws.close();
      showNobody();
      return;
    } else if (m.t === "table") {
      table = { ...m, view: m.game ? parseView(m.game.view) : null };
      const roll = table.view ? `${table.game.people.map((p) => p.id).join()} ${table.view.rolls}` : null;
      if (roll !== chosenOn) {
        chosen = [];
        chosenOn = roll;
      }
    } else if (m.t === "problem") toast(m.text);
    document.body.classList.remove("booting");
    render();
  };
  ws.onclose = () => {
    clearInterval(pinger);
    connected = false;
    render();
    setTimeout(connect, 2000);
  };
}

// ---- drawing ----
function face(value, color, attrs = {}) {
  const node = el("span", { class: `face ${color}`, ...attrs });
  for (let i = 0; i < 9; i++) node.append(PIPS[value]?.includes(i) ? el("i") : el("span"));
  return node;
}

const LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

// The game's seats, each with the name to show.
function seatsNamed(view) {
  return view.seats.map((s) => {
    const person = s.person >= 0 ? table.game.people[s.person] : null;
    const name = person ? (person.id === you?.id ? "You" : person.name) : `Bot ${s.bot}`;
    return { ...s, name, mine: person?.id === you?.id };
  });
}

function mySeat(view) {
  return seatsNamed(view).find((s) => s.mine && !s.left) ?? null;
}

// The picks this seat may make with what is chosen so far.
const sameMarks = (a, b) => a.length === b.length && a.every(([c, n]) => b.some(([d, m]) => c === d && n === m));
const hasMark = (marks, color, number) => marks.some(([c, n]) => c === color && n === number);
function picksWith(options, marks) {
  return options.filter((o) => marks.every(([c, n]) => hasMark(o, c, n)));
}

function sheetCard(view, seat, { mine = false, options = null } = {}) {
  const sheet = view.sheets[seat.seat];
  const rows = sheet.rows.map((row, r) => {
    const closed = view.rows[r] === "closed";
    const cells = [...row.cells].map((code, cell) => {
      const number = cellNumber(row.color, cell);
      const picked = options && hasMark(chosen, row.color, number);
      const can = options && !picked && picksWith(options, [...chosen, [row.color, number]]).length > 0 && chosen.length < 2;
      const cls = ["cell", code === "x" || code === "n" ? "marked" : "", code === "n" ? "new" : "", code === "-" ? "passed" : "", can ? "can" : "", picked ? "picked" : ""].filter(Boolean).join(" ");
      if (!can && !picked) return el("span", { class: cls }, String(number));
      return el("button", { class: cls, type: "button", onclick: () => tap(row.color, number) }, String(number));
    });
    const locked = row.cells[10] === "x" || row.cells[10] === "n";
    const lock = el("span", { class: `lock${locked ? " locked" : closed ? " closed" : ""}` });
    lock.innerHTML = LOCK;
    return el("div", { class: `row ${row.color}${closed ? " closed" : ""}` }, cells, lock, el("span", { class: "row-score" }, String(row.score)));
  });
  const penalties = el("div", { class: "penalties" }, "Penalties", [0, 1, 2, 3].map((i) => el("span", { class: `penalty${i < sheet.penalties ? " taken" : ""}` })));
  const on = view.stage === "playing";
  const note = seat.left ? "left" : on && !seat.chose && seat.person >= 0 ? "choosing" : on && view.roller === seat.seat ? "rolled" : null;
  return el(
    "section",
    { class: `card sheet${mine ? "" : " small"}` },
    el("div", { class: "sheet-head" }, el("span", { class: "name" }, seat.name), note && el("span", { class: "note" }, note), el("span", { class: "score" }, String(sheet.score))),
    rows,
    penalties
  );
}

function diceCard(view) {
  const seats = seatsNamed(view);
  const roller = seats[view.roller];
  const white = view.dice[0] + view.dice[1];
  return el(
    "section",
    { class: "card dice" },
    el("div", { class: "hint" }, roller.mine ? "Your roll" : `${roller.name} rolled`),
    el("div", { class: "rolled" }, view.dice.map((value, i) => (value ? face(value, DIE_COLORS[i]) : null)), el("span", { class: "sum-shown" }, `white ${white}`))
  );
}

// What everyone did on the roll before.
function lastCard(view) {
  const seats = seatsNamed(view);
  const lines = seats.map((s) => {
    const did = view.did[s.seat] ?? [];
    const what = did[0] === "marks" ? `marked ${did.slice(1).join(" ").replace(/(\d+) /g, "$1 and ")}` : did[0] === "penalty" ? "took a penalty" : "passed";
    return el("li", {}, el("b", {}, s.name), ` ${what}`);
  });
  return el("section", { class: "card last" }, el("div", { class: "hint" }, `Last roll, by ${seats[view.last.roller].name}`), el("ul", {}, lines));
}

function playing(view) {
  const seat = mySeat(view);
  const seats = seatsNamed(view);
  const options = seat ? view.can.get(seat.seat) ?? null : null;
  const out = [diceCard(view)];
  const waiting = seats.filter((s) => s.person >= 0 && !s.left && !s.chose && !s.mine).map((s) => s.name);
  let status;
  if (options) {
    const roller = view.roller === seat.seat;
    status = roller ? "Mark the white sum, a color, both, or take a penalty." : `Mark the white ${view.dice[0] + view.dice[1]}, or pass.`;
  } else if (seat) status = waiting.length ? `Waiting for ${waiting.join(" and ")}.` : "";
  else status = "You're watching this game.";
  out.push(el("div", { class: "status" }, status));
  if (seat) out.push(sheetCard(view, seat, { mine: true, options }));
  if (view.last) out.push(lastCard(view));
  for (const s of seats) if (!seat || s.seat !== seat.seat) out.push(sheetCard(view, s));
  return out;
}

function over(view) {
  const seats = seatsNamed(view);
  const ranked = [...seats].sort((a, b) => view.sheets[b.seat].score - view.sheets[a.seat].score);
  const winners = view.winners.map((i) => seats[i].name);
  const head = view.abandoned
    ? "Everyone left, so that game was dropped."
    : winners.length > 1
      ? `${winners.join(" and ")} tie.`
      : winners[0] === "You"
        ? "You win."
        : `${winners[0]} wins.`;
  return [
    el("section", { class: "card over" }, el("div", { class: "big" }, head), el("ol", { class: "scores" }, ranked.map((s) => el("li", {}, el("span", {}, s.name), el("b", {}, String(view.sheets[s.seat].score)))))),
    ...seats.map((s) => sheetCard(view, s)),
  ];
}

// Who plays in the next game, and how many bots.
function nextGame() {
  const sitting = table.sitting;
  const seated = sitting.some((p) => p.id === you.id);
  const room = MAX_SEATS - Math.max(1, sitting.length);
  const watching = table.here.filter((p) => !sitting.some((s) => s.id === p.id));
  return el(
    "section",
    { class: "card next" },
    el("div", { class: "hint" }, "Next game"),
    el(
      "div",
      { class: "players" },
      sitting.map((p) => el("span", { class: "chip" }, p.id === you.id ? "You" : p.name)),
      Array.from({ length: table.bots }, (_, i) => el("span", { class: "chip bot" }, `Bot ${i + 1}`)),
      sitting.length + table.bots === 0 ? el("span", { class: "hint" }, "No one yet.") : null
    ),
    el(
      "div",
      { class: "controls" },
      el("button", { class: "quiet", type: "button", onclick: () => say({ t: seated ? "stand" : "sit" }), disabled: !seated && sitting.length >= MAX_SEATS }, seated ? "Stand up" : "Sit down"),
      el(
        "span",
        { class: "stepper" },
        el("button", { class: "quiet", type: "button", "aria-label": "One bot fewer", disabled: table.bots === 0, onclick: () => say({ t: "bots", count: table.bots - 1 }) }, "−"),
        el("span", {}, table.bots === 1 ? "1 bot" : `${table.bots} bots`),
        el("button", { class: "quiet", type: "button", "aria-label": "One bot more", disabled: table.bots >= room, onclick: () => say({ t: "bots", count: table.bots + 1 }) }, "+")
      )
    ),
    watching.length ? el("div", { class: "hint here" }, `Also here: ${watching.map((p) => (p.id === you.id ? "you" : p.name)).join(", ")}`) : null
  );
}

// The latest games, and how the bots have done in them.
function latest() {
  const won = table.games.filter((g) => {
    const best = Math.max(...g.seats.map((s) => s.score));
    return g.seats.some((s) => s.bot && s.score === best);
  }).length;
  const withBots = table.games.filter((g) => g.seats.some((s) => s.bot)).length;
  return el(
    "section",
    { class: "card games" },
    el("div", { class: "hint" }, withBots ? `Latest games: bots won ${won} of the ${withBots} they played` : "Latest games"),
    el(
      "ul",
      {},
      table.games.map((g) => {
        const best = Math.max(...g.seats.map((s) => s.score));
        const ranked = [...g.seats].sort((a, b) => b.score - a.score);
        return el(
          "li",
          {},
          ranked.map((s, i) => [i ? " · " : "", s.score === best ? el("b", {}, `${s.name} ${s.score}`) : `${s.name} ${s.score}`]),
          el("span", { class: "when" }, ` ${when(g.at)}`)
        );
      })
    )
  );
}

function when(at) {
  const d = new Date(at);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function render() {
  const app = $("app");
  const bar = $("bar-inner");
  app.replaceChildren();
  bar.replaceChildren();
  $("bar").hidden = true;
  const view = table && you ? table.view : null;
  const on = view?.stage === "playing";
  const seat = on ? mySeat(view) : null;
  app.append(
    el(
      "header",
      {},
      el("h1", {}, "Qwixx"),
      !connected ? el("span", { class: "hint" }, "Connecting…") : null,
      seat ? el("button", { class: "quiet", type: "button", onclick: leave }, "Leave game") : null
    )
  );
  if (!table || !you) return;
  if (on) app.append(...playing(view));
  else {
    if (view?.stage === "over") app.append(...over(view).slice(0, 1));
    app.append(nextGame());
    if (view?.stage === "over") app.append(...over(view).slice(1));
    if (table.games.length) app.append(latest());
  }
  // The bar: what can be done now.
  const options = seat ? view.can.get(seat.seat) : null;
  if (options) {
    const roller = view.roller === seat.seat;
    const complete = options.some((o) => sameMarks(o, chosen));
    if (chosen.length) {
      bar.append(el("button", { class: "quiet", type: "button", onclick: () => ((chosen = []), render()) }, "Clear"));
      bar.append(el("button", { class: "primary", type: "button", disabled: !complete, onclick: () => say({ t: "pick", marks: chosen }) }, `Mark ${chosen.map(([c, n]) => `${c} ${n}`).join(" and ")}`));
    } else bar.append(el("button", { class: "primary", type: "button", onclick: () => say({ t: "pick", marks: [] }) }, roller ? "Take a penalty" : "Pass"));
  } else if (!on) {
    const seated = table.sitting.some((p) => p.id === you.id);
    const enough = table.sitting.length + table.bots >= 2;
    bar.append(el("button", { class: "primary", type: "button", disabled: !seated || !enough, onclick: () => say({ t: "start" }) }, seated ? (enough ? "Start" : "Add a bot to start") : "Sit down to play"));
  }
  $("bar").hidden = !bar.children.length;
}

function tap(color, number) {
  chosen = hasMark(chosen, color, number) ? chosen.filter(([c, n]) => c !== color || n !== number) : [...chosen, [color, number]];
  render();
}

function leave() {
  if (confirm("Leave this game? The computer will play your sheet for the rest of it.")) say({ t: "leave" });
}

let toastTimer = null;
function toast(text) {
  const node = $("toast");
  node.textContent = text;
  node.classList.add("shown");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("shown"), 2600);
}

function showNobody() {
  document.body.classList.remove("booting");
  $("bar").hidden = true;
  $("app").replaceChildren(
    el("header", {}, el("h1", {}, "Qwixx")),
    el("section", { class: "card" }, el("p", {}, "Qwixx here is played with your own link, the one you play the other games with."), el("p", { class: "hint" }, "Open it on this device, and you'll be at the table."))
  );
}

try {
  if (!me()) showNobody();
  else {
    connect();
    // (Their name, for the people's other games; and a link that no longer
    // works is forgotten.)
    if (!linked) check().then((ok) => ok === false && showNobody());
  }
} catch (e) {
  console.error("Qwixx stopped", e);
  showAppRecovery({ title: "Qwixx stopped", explanation: ["Something went wrong. Restart to go back to the table."] });
}
