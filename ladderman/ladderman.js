// Ladder Man (programs/ladderman) on a page. The game runs as WebAssembly:
// it keeps the rooms, the rules, the moves made and the records. This page
// owns the drawing and the keys. It sends the game commands, one a line
// (`play N`, `left`, `ladder`, `undo`, ...), and plays the frames the game
// says each move took, one after another (their lines are described in
// programs/ladderman/README.md). The game also says the records to keep;
// the page keeps them in localStorage and sends them when it opens. For
// someone who plays by their link, they are kept online too (online.js),
// and the page shows who of their groups solved each room, and how.
//
// Everything is drawn on one canvas the size of the original's EGA screen,
// 640 by 350, shown at 4:3 as a monitor of the time showed it.
import { instantiate, runResumable, pausing } from "./l8-runtime.js?v=202612021111";
import { showAppRecovery } from "./app-recovery.js?v=202612021111";
import * as online from "./online.js?v=202612021111";
import { EGA, SQUARE_WIDTH, SQUARE_HEIGHT, drawSquare, drawMan, drawWall, drawBall, drawDiamond, drawFire, drawLadder, drawHolder, drawGondola, drawHydrant, drawPowerBlock, drawFireBlock, drawWater } from "./art.js?v=202612021111";

// Where this device keeps the records: those of someone who plays by
// their link under their secret, others' (played without one) on their
// own. The first to play by a link here takes those over, once (once the
// Worker has had them).
const playing = online.player();
const UNLINKED_STORE = "ladderman:records";
const STORE = playing ? `${UNLINKED_STORE}@${playing.secret}` : UNLINKED_STORE;
const ADOPTED = "ladderman:adopted";
const WASM = "ladderman.wasm?v=202612021111";
const ROWS = 15;
const COLUMNS = 22;
const LAST_ROOM = 30;
const SCREEN_WIDTH = 640;
const SCREEN_HEIGHT = 350;
// Where the room's squares begin on the screen, as in the original.
const FIELD_X = 20;
const FIELD_Y = 10;
// The canvas is drawn at this many pixels a screen pixel, for clear text.
const SHARPNESS = 3;
// How long each pose is shown, in milliseconds.
const POSE_MS = { stand: 70, walk: 85, push: 115, climb: 85, reach: 170, fall: 42, hang: 75, escape: 450, burned: 700, drowned: 700 };
// Moves pressed while he is still moving wait their turn, this many at most.
const QUEUED_MOVES = 2;
// A move a step while a best solution is shown.
const WATCH_PAUSE_MS = 120;
// Records changed are sent online this long after the last change.
const SYNC_DELAY_MS = 1500;
// The most solvers listed at once.
const SOLVER_ROWS = 10;

const $ = (id) => document.getElementById(id);
const enc = new TextEncoder();
const dec = new TextDecoder();
const canvas = $("screen");
const ctx = canvas.getContext("2d");

let inbox = "";
let wakeUp = null;
// The records the game last said to keep.
let kept = null;
// The game's latest view.
let view = null;
// Frames waiting to be shown, and the one showing since when.
const frames = [];
let frame = null;
let frameSince = 0;
let walkStep = 0;
// Moves pressed, waiting to be sent.
const queued = [];
// A command sent whose view hasn't come.
let awaiting = false;
// The room list's cursor (0 is the demo's room).
let cursor = 1;
// Over the room: null, "help", "quit", "solvers"; on the room list, "help"
// and "solvers" too.
let overlay = null;
// A solution being shown: its moves, the next to send, and whose it is
// (null: the player's own best).
let watching = null;
// The records, by room: { attempts, best, solution }.
const records = new Map();
// Online: what came of the last exchange of records (null before one),
// the records the Worker sent back then, how many of those the player
// sees solved each room, records from it waiting for the room list, and
// the exchange waiting for changes to settle.
let onlineStatus = null;
let synced = null;
const solvedBy = new Map();
let pendingRecords = [];
let syncTimer = null;
// The solvers list: its room, what came of asking (null while asking),
// and its cursor.
let solvers = null;

function send(...lines) {
  inbox += lines.map((line) => line + "\n").join("");
  awaiting = true;
  const wake = wakeUp;
  wakeUp = null;
  wake?.();
}

function parseView(text) {
  const v = { screen: "", broken: null, rooms: [], room: 0, moves: 0, attempts: 0, best: 0, diamonds: 0, outcome: "in", frames: [] };
  for (const line of text.split("\n")) {
    const words = line.split(" ");
    const [word] = words;
    if (word === "screen") v.screen = words[1];
    else if (word === "broken") v.broken = line.slice(7);
    else if (word === "room" && words.length === 4) v.rooms.push({ number: Number(words[1]), attempts: Number(words[2]), best: Number(words[3]) });
    else if (word === "room") v.room = Number(words[1]);
    else if (word === "moves") v.moves = Number(words[1]);
    else if (word === "attempts") v.attempts = Number(words[1]);
    else if (word === "best") v.best = Number(words[1]);
    else if (word === "diamonds") v.diamonds = Number(words[1]);
    else if (word === "outcome") v.outcome = words[1];
    else if (word === "frame") v.frames.push({ pose: words[1], row: Number(words[2]), column: Number(words[3]), facing: words[4], squares: words[5] });
  }
  return v;
}

const recordLines = (text) => (text ?? "").split("\n").filter((line) => line.startsWith("record "));

function readRecords(lines) {
  records.clear();
  for (const line of lines.split("\n")) {
    const [word, number, attempts, best, solution] = line.split(" ");
    if (word === "record") records.set(Number(number), { attempts: Number(attempts), best: Number(best), solution: solution === "-" ? "" : solution });
  }
}

function received(v) {
  awaiting = false;
  const sameRoom = view && view.screen !== "menu" && v.screen !== "menu" && view.room === v.room;
  view = v;
  if (v.screen === "menu") {
    frames.length = 0;
    frame = null;
  } else if (sameRoom) frames.push(...v.frames);
  else {
    frames.length = 0;
    frame = v.frames.at(-1);
    frameSince = performance.now();
  }
}

// ---- Drawing ----
function text(string, x, y, color, size = 13, align = "left") {
  ctx.font = `bold ${size}px "Courier New", Courier, monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.fillText(string, x, y);
}

// Text with one letter picked out, as the original's menus: (D)emo.
function keyedText(before, key, after, x, y, color, keyColor = EGA.red, size = 13) {
  ctx.font = `bold ${size}px "Courier New", Courier, monospace`;
  const width = (s) => ctx.measureText(s).width;
  text(before, x, y, color, size);
  text(key, x + width(before), y, keyColor, size);
  text(after, x + width(before + key), y, color, size);
}

function box(x, y, w, h) {
  ctx.fillStyle = EGA.black;
  ctx.fillRect(x + 8, y + 8, w, h);
  ctx.fillStyle = EGA.gray;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = EGA.lightBlue;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 3.5, y + 3.5, w - 7, h - 7);
  ctx.strokeRect(x + 5.5, y + 5.5, w - 11, h - 11);
}

function draw(time) {
  ctx.setTransform(SHARPNESS, 0, 0, SHARPNESS, 0, 0);
  ctx.imageSmoothingEnabled = false;
  drawWall(ctx, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
  ctx.fillStyle = EGA.blue;
  ctx.fillRect(FIELD_X, FIELD_Y, COLUMNS * SQUARE_WIDTH, ROWS * SQUARE_HEIGHT);
  if (!view) text("Loading...", 320, 175, EGA.yellow, 16, "center");
  else if (view.broken) text(view.broken, 320, 175, EGA.yellow, 12, "center");
  else if (view.screen === "menu") drawMenu(time);
  else drawRoom(time);
  if (overlay === "help") drawHelp(time);
  else if (overlay === "solvers") drawSolvers();
}

function drawRoom(time) {
  const shown = frame || view.frames.at(-1);
  if (!shown) return;
  for (let row = 0; row < ROWS; row++) {
    for (let column = 0; column < COLUMNS; column++) {
      const char = shown.squares[row * COLUMNS + column];
      if (char !== ".") drawSquare(ctx, char, FIELD_X + column * SQUARE_WIDTH, FIELD_Y + row * SQUARE_HEIGHT, time);
    }
  }
  const diamondsLeft = shown.squares.split("*").length - 1;
  // With every diamond taken, the yellow bar shows across the top.
  if (diamondsLeft === 0) {
    ctx.fillStyle = EGA.yellow;
    ctx.fillRect(FIELD_X, 3, COLUMNS * SQUARE_WIDTH, 5);
  }
  let manY = FIELD_Y + shown.row * SQUARE_HEIGHT;
  if (shown.pose === "escape") manY -= Math.min(1, (time - frameSince) / POSE_MS.escape) * SQUARE_HEIGHT;
  if (!(shown.pose === "escape" && !frames.length && time - frameSince > POSE_MS.escape)) {
    const pose = shown.pose === "stand" && shown.facing !== "front" ? "walk" : shown.pose;
    ctx.save();
    ctx.beginPath();
    ctx.rect(FIELD_X, 0, COLUMNS * SQUARE_WIDTH, FIELD_Y + ROWS * SQUARE_HEIGHT);
    ctx.clip();
    drawMan(ctx, FIELD_X + shown.column * SQUARE_WIDTH, manY, pose, shown.facing, pose === "walk" && shown.pose !== "stand" ? walkStep : 0);
    ctx.restore();
  }
  drawStatus();
  // Messages wait until his last frame has been shown its time.
  const still = !frames.length && (!frame || time - frameSince >= POSE_MS[frame.pose]);
  if (still && view.outcome === "burned") message(["Ladder Man got burned!"], ["(U)ndo the move", "(G)ive up and try again", "(Q)uit to the room list"]);
  else if (still && view.outcome === "drowned") message(["Ladder Man can't swim!"], ["(U)ndo the move", "(G)ive up and try again", "(Q)uit to the room list"]);
  else if (still && view.outcome === "escaped" && !watching) {
    const record = view.best === view.moves ? "A new best!" : `Your best: ${view.best} moves`;
    const choices = [view.room < LAST_ROOM ? "(Enter) the next floor" : "(Enter) the room list", "(U)ndo the last move", "(Q)uit to the room list"];
    if (playing) choices.push("(W)ho else solved it");
    if (!overlay) message([`${roomName(view.room)} solved in ${view.moves} moves.`, record], choices);
  } else if (overlay === "quit") message(["Quit Floor?"], ["(Y)es   (N)o"]);
  if (watching && still && view.outcome !== "in" && !overlay) {
    const whose = watching.whose ? `${watching.whose}'s solution` : "your best";
    message([view.outcome === "escaped" ? `That was ${whose}: ${view.moves} moves.` : `That solution no longer works.`], ["(Enter) play it yourself", "(Q)uit to the room list"]);
  }
}

function roomName(number) {
  return number === 0 ? "The demo's room" : `Floor ${number}`;
}

function message(lines, choices) {
  ctx.font = `bold 14px "Courier New", Courier, monospace`;
  const w = Math.max(330, ...lines.map((line) => ctx.measureText(line).width + 40));
  const h = 34 + lines.length * 18 + choices.length * 16;
  const x = (SCREEN_WIDTH - w) / 2;
  const y = 120 - h / 2 + 40;
  box(x, y, w, h);
  lines.forEach((line, i) => text(line, 320, y + 26 + i * 18, EGA.red, 14, "center"));
  choices.forEach((choice, i) => {
    const at = y + 34 + lines.length * 18 + i * 16;
    const open = choice.indexOf("(");
    const close = choice.indexOf(")");
    ctx.font = `bold 12px "Courier New", Courier, monospace`;
    const left = 320 - ctx.measureText(choice).width / 2;
    keyedText(choice.slice(0, open + 1), choice.slice(open + 1, close), choice.slice(close), left, at, EGA.blue, EGA.red, 12);
  });
}

function drawStatus() {
  ctx.fillStyle = EGA.black;
  ctx.fillRect(FIELD_X, 326, COLUMNS * SQUARE_WIDTH, 22);
  text("LADDER", FIELD_X + 4, 336, EGA.white, 10);
  text("MAN", FIELD_X + 10, 346, EGA.white, 10);
  keyedText("<", "K", ">eys", FIELD_X + 62, 342, EGA.lightRed, EGA.yellow, 13);
  text("MOVES:", FIELD_X + 130, 343, EGA.gray, 17);
  const moves = String(view.moves);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = EGA.gray;
    ctx.fillRect(FIELD_X + 206 + i * 17, 328, 15, 19);
    const digit = moves[moves.length - 4 + i];
    if (digit !== undefined) text(digit, FIELD_X + 213.5 + i * 17, 343, EGA.black, 17, "center");
  }
  if (watching) {
    text(`${watching.whose ? `${watching.whose}'S` : "YOUR"} BEST: ${watching.next}/${watching.moves.length}`, FIELD_X + 290, 336, EGA.yellow, 10);
    text("ANY KEY STOPS IT", FIELD_X + 290, 346, EGA.yellow, 10);
  }
  else {
    text(`ATTEMPTS: ${view.attempts}`, FIELD_X + 290, 342, EGA.lightGreen, 13);
    text(view.best ? `BEST: ${view.best}` : "BEST: -", FIELD_X + 410, 342, EGA.lightCyan, 13);
  }
  text(view.room === 0 ? "ROOM: DEMO" : `ROOM: ${view.room}`, FIELD_X + 590, 342, EGA.yellow, 13, "right");
}

// The room list, as the original's "Select puzzle room".
const LIST_ROWS = 16;

function listPlace(number) {
  const column = number < LIST_ROWS ? 0 : 1;
  const row = number < LIST_ROWS ? number : number - LIST_ROWS + 1;
  return { x: column ? 335 : 45, y: 90 + row * 13.4 };
}

function drawMenu(time) {
  text("LADDER MAN", 320, 40, EGA.yellow, 30, "center");
  drawLadder(ctx, 102, 16);
  drawLadder(ctx, 512, 16);
  drawManAt(102, 16, "reach", time);
  drawManAt(512, 16, "climb", time);
  text("Collect every yellow diamond, then climb out of the top.", 320, 56, EGA.white, 11, "center");
  ctx.fillStyle = EGA.black;
  ctx.fillRect(30, 62, 580, 254);
  ctx.strokeStyle = EGA.gray;
  ctx.strokeRect(30.5, 62.5, 579, 253);
  text("SELECT PUZZLE ROOM", 320, 77, EGA.lightCyan, 13, "center");
  for (const record of view.rooms) {
    const { x, y } = listPlace(record.number);
    const selected = record.number === cursor;
    if (selected) {
      ctx.fillStyle = EGA.blue;
      ctx.fillRect(x - 6, y - 10, 270, 13);
      text("→", x - 4, y, EGA.yellow, 12);
    }
    const name = record.number === 0 ? "DEMO ROOM" : `FLOOR # ${String(record.number).padStart(2)}`;
    text(name, x + 12, y, selected ? EGA.yellow : EGA.white, 12);
    if (record.best) text(`* best ${record.best}`, x + 120, y, EGA.lightGreen, 12);
    else if (record.attempts) text(`${record.attempts} ${record.attempts === 1 ? "try" : "tries"}`, x + 120, y, EGA.gray, 12);
    // How many of those the player sees solved it, if any but them.
    const solvedHere = solvedBy.get(record.number) ?? 0;
    if (solvedHere > (record.best ? 1 : 0)) text(`${solvedHere} solved`, x + 258, y, EGA.lightCyan, 12, "right");
  }
  const solved = view.rooms.filter((r) => r.number > 0 && r.best).length;
  text(`${playing?.name ? `${playing.name}: ` : ""}${solved} of 30 floors solved${onlineNote()}`, 320, 306, EGA.lightGreen, 11, "center");
  ctx.fillStyle = EGA.black;
  ctx.fillRect(FIELD_X, 326, COLUMNS * SQUARE_WIDTH, 22);
  const choices = ["(Enter) play", "(O)bserve your best", "(W)ho solved it", "(K)eys"];
  if (online.players().length > 1) choices.push("(P)layer");
  keyedLine(choices, 34, 337, 12);
  text("after Soleau Software's Ladder Man, 1992", 606, 346, EGA.gray, 8, "right");
}

// How the records stand online, after the room list's count of floors.
function onlineNote() {
  if (!playing) return " on this device";
  if (onlineStatus === online.NoLink) return ". This device's link no longer works.";
  if (onlineStatus === online.Unreachable) return ". Not kept online yet: the site can't be reached.";
  return "";
}

// Choices in a row, each with its key in brackets, as "(W)ho solved it".
function keyedLine(choices, x, y, size, color = EGA.white, keyColor = EGA.yellow) {
  ctx.font = `bold ${size}px "Courier New", Courier, monospace`;
  const gap = ctx.measureText("   ").width;
  let at = x;
  for (const choice of choices) {
    const open = choice.indexOf("(");
    const close = choice.indexOf(")");
    keyedText(choice.slice(0, open + 1), choice.slice(open + 1, close), choice.slice(close), at, y, color, keyColor, size);
    ctx.font = `bold ${size}px "Courier New", Courier, monospace`;
    at += ctx.measureText(choice).width + gap;
  }
}

// Who of those the player sees solved a room, over the room or the list.
const SOLVERS_BOX = { x: 120, y: 66, w: 400, h: 250 };
const solverY = (row) => SOLVERS_BOX.y + 62 + row * 16;

function solverWindow() {
  const list = solvers.asked?.answer?.solvers ?? [];
  const first = Math.max(0, Math.min(solvers.cursor - Math.floor(SOLVER_ROWS / 2), list.length - SOLVER_ROWS));
  return { list, first, shown: list.slice(first, first + SOLVER_ROWS) };
}

function drawSolvers() {
  const { x, y, w, h } = SOLVERS_BOX;
  box(x, y, w, h);
  text(solvers.room === 0 ? "WHO SOLVED THE DEMO'S ROOM" : `WHO SOLVED FLOOR ${solvers.room}`, 320, y + 28, EGA.red, 14, "center");
  const { asked } = solvers;
  const note = (line) => text(line, 320, y + 110, EGA.blue, 12, "center");
  if (!playing || asked?.status === online.NoLink) {
    note("Who solved each room shows to those");
    text("who play by their link.", 320, y + 126, EGA.blue, 12, "center");
  } else if (!asked) note("Asking...");
  else if (asked.status === online.Unreachable) note("The site can't be reached just now.");
  else {
    const { list, first, shown } = solverWindow();
    if (!list.length) note("No one you play with has solved it yet.");
    text("MOVES  TRIES", x + w - 30, y + 46, EGA.darkGray, 11, "right");
    shown.forEach((solver, i) => {
      const at = solverY(i);
      const selected = first + i === solvers.cursor;
      if (selected) {
        ctx.fillStyle = EGA.blue;
        ctx.fillRect(x + 20, at - 11, w - 40, 15);
      }
      const color = selected ? EGA.yellow : EGA.black;
      text(solver.me ? `${solver.name} (you)` : solver.name, x + 30, at, color, 12);
      text(String(solver.best), x + w - 112, at, color, 12, "right");
      text(String(solver.attempts), x + w - 30, at, color, 12, "right");
    });
    if (list.length > SOLVER_ROWS) text(`${solvers.cursor + 1} of ${list.length}`, x + w - 30, y + h - 32, EGA.darkGray, 10, "right");
    if (list.length) {
      keyedLine(["(Enter) watch how", "(Esc) back"], x + 30, y + h - 16, 12, EGA.blue, EGA.red);
      return;
    }
  }
  keyedLine(["(Esc) back"], x + 30, y + h - 16, 12, EGA.blue, EGA.red);
}


function drawManAt(x, y, pose, time) {
  drawMan(ctx, x, y, pose, "front", Math.floor(time / 300));
}

// The keys, and what is in the rooms, as the original's demo told them.
function drawHelp(time) {
  box(40, 20, 560, 300);
  text("KEYS", 70, 44, EGA.red, 14);
  const keys = [
    ["← →", "walk; walk into a ball to push it"],
    ["↑", "climb up, or reach what is above"],
    ["↓", "climb down, or push down the ball under him"],
    ["Space", "put up his ladder (two squares high)"],
    ["U", "undo a move        G  give up, start again"],
    ["Q", "quit to the room list   K  this help"],
    ["W", "who solved the room, and how"],
  ];
  keys.forEach(([key, what], i) => {
    text(key, 70, 62 + i * 14, EGA.blue, 12);
    text(what, 130, 62 + i * 14, EGA.black, 12);
  });
  text("WHAT IS IN THE ROOMS", 70, 158, EGA.red, 14);
  const things = [
    [drawDiamond, "Take every one; then reach for the bar at the top."],
    [drawBall, "Balls stay where pushed: steps, bridges, floors."],
    [(c, x, y) => drawFire(c, x, y, time), "Fire burns him, and balls pushed into it."],
    [(c, x, y) => drawWater(c, x, y, time), "Water: he can't swim."],
    [drawHydrant, "A fire hydrant puts every fire out."],
    [drawPowerBlock, "On a power block his ladder reaches much higher."],
    [drawHolder, "A four-ball holder lets go of a ball round him."],
    [drawGondola, "A gondola carries him to the end of its track."],
    [(c, x, y) => drawFireBlock(c, x, y, time), "Cross a fire block and a fire starts behind him."],
  ];
  things.forEach(([drawThing, what], i) => {
    const column = i < 5 ? 0 : 1;
    const row = column ? i - 5 : i;
    const x = 60 + column * 270;
    const y = 166 + row * 27;
    ctx.fillStyle = EGA.blue;
    ctx.fillRect(x, y, SQUARE_WIDTH, SQUARE_HEIGHT);
    drawThing(ctx, x, y);
    wrapText(what, x + 33, y + 9, 225, EGA.black);
  });
  text("Any key to go on", 320, 312, EGA.blue, 11, "center");
}

function wrapText(string, x, y, width, color) {
  ctx.font = `bold 10px "Courier New", Courier, monospace`;
  const words = string.split(" ");
  let line = "";
  let at = y;
  for (const word of words) {
    const tried = line ? `${line} ${word}` : word;
    if (ctx.measureText(tried).width > width && line) {
      text(line, x, at, color, 10);
      line = word;
      at += 11;
    } else line = tried;
  }
  if (line) text(line, x, at, color, 10);
}

// ---- Playing the frames ----
function tick(time) {
  if (frame && time - frameSince >= POSE_MS[frame.pose] && frames.length) {
    frame = frames.shift();
    frameSince = time;
    if (frame.pose === "walk" || frame.pose === "push") walkStep++;
  } else if (!frame && frames.length) {
    frame = frames.shift();
    frameSince = time;
  } else if (frame && !frames.length && time - frameSince >= POSE_MS[frame.pose] && frame.pose !== "escape" && frame.pose !== "burned" && frame.pose !== "drowned") {
    // He stands where the last frame left him.
    frame = null;
  }
  const idle = !awaiting && !frames.length && (!frame || time - frameSince >= POSE_MS[frame.pose]);
  if (idle && view && view.screen !== "menu") {
    if (watching) {
      if (time - frameSince >= WATCH_PAUSE_MS && watching.next < watching.moves.length) {
        send(MOVE_COMMANDS[watching.moves[watching.next]]);
        watching.next++;
      }
    } else if (queued.length) send(queued.shift());
  }
  draw(time);
  requestAnimationFrame(tick);
}

const MOVE_COMMANDS = { l: "left", r: "right", u: "up", d: "down", s: "ladder" };

function move(command) {
  if (view.outcome !== "in" || overlay) return;
  if (queued.length < QUEUED_MOVES) queued.push(command);
}

function play(number) {
  overlay = null;
  watching = null;
  queued.length = 0;
  send(`play ${number}`);
}

// Show a solution of a room, a move at a time: the player's best, or
// someone else's (whose: their name).
function watch(number, moves, whose = null) {
  overlay = null;
  queued.length = 0;
  watching = { moves, next: 0, whose };
  send(`watch ${number}`);
}

function watchBest(number) {
  const record = records.get(number);
  if (record?.best) watch(number, record.solution);
}

async function showSolvers(room) {
  const shown = { room, asked: null, cursor: 0 };
  solvers = shown;
  overlay = "solvers";
  if (!playing) return;
  const asked = await online.solvers(room);
  if (asked.status !== online.Unreachable) onlineStatus = asked.status;
  if (solvers === shown) shown.asked = asked;
}

function watchSolver(index) {
  const solver = solvers.asked?.answer?.solvers[index];
  if (!solver) return;
  if (view.screen === "menu") cursor = solvers.room;
  watch(solvers.room, solver.solution, solver.me ? null : solver.name);
}

function solversKey(key) {
  const count = solvers.asked?.answer?.solvers.length ?? 0;
  if (key === "ArrowDown") solvers.cursor = Math.min(count - 1, solvers.cursor + 1);
  else if (key === "ArrowUp") solvers.cursor = Math.max(0, solvers.cursor - 1);
  else if ((key === "Enter" || key === " ") && count) watchSolver(solvers.cursor);
  else overlay = null;
}

function toMenu() {
  overlay = null;
  watching = null;
  queued.length = 0;
  cursor = view.screen === "menu" ? cursor : view.room;
  send(...pendingRecords, "menu");
  pendingRecords = [];
}

// ---- Keys ----
function onKey(event) {
  if (!view || view.broken || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const handled = view.screen === "menu" ? menuKey(key) : roomKey(key);
  if (handled) event.preventDefault();
}

function menuKey(key) {
  if (overlay === "help") {
    overlay = null;
    return true;
  }
  if (overlay === "solvers") {
    solversKey(key);
    return true;
  }
  const at = (n) => Math.max(0, Math.min(LAST_ROOM, n));
  if (key === "ArrowDown") cursor = at(cursor + 1);
  else if (key === "ArrowUp") cursor = at(cursor - 1);
  else if (key === "ArrowRight") cursor = at(cursor < LIST_ROWS ? cursor + LIST_ROWS - 1 : cursor);
  else if (key === "ArrowLeft") cursor = at(cursor >= LIST_ROWS ? cursor - LIST_ROWS + 1 : cursor);
  else if (key === "Enter" || key === " " || key === "s") play(cursor);
  else if (key === "o") watchBest(cursor);
  else if (key === "w") showSolvers(cursor);
  else if (key === "p") nextPlayer();
  else if (key === "k" || key === "?") overlay = "help";
  else return false;
  return true;
}

// Have the next of this device's people play: the page opens afresh, with
// their records.
function nextPlayer() {
  const everyone = online.players();
  if (everyone.length < 2) return;
  online.usePlayer(everyone[1].secret);
  location.reload();
}

function roomKey(key) {
  if (overlay === "help") {
    overlay = null;
    return true;
  }
  if (overlay === "solvers") {
    solversKey(key);
    return true;
  }
  if (watching) {
    // Any key stops a solution being shown; Q goes back to the list, and
    // any other starts the room afresh.
    if (key === "q" || key === "Escape") toMenu();
    else play(view.room);
    return true;
  }
  if (overlay === "quit") {
    if (key === "y" || key === "Enter") toMenu();
    else overlay = null;
    return true;
  }
  if (view.outcome === "escaped" && (key === "Enter" || key === " ")) {
    if (view.room < LAST_ROOM) {
      cursor = view.room + 1;
      play(view.room + 1);
    } else toMenu();
    return true;
  }
  switch (key) {
    case "ArrowLeft": move("left"); break;
    case "ArrowRight": move("right"); break;
    case "ArrowUp": move("up"); break;
    case "ArrowDown": move("down"); break;
    case " ": move("ladder"); break;
    case "u": case "z": case "Backspace":
      if (!awaiting) {
        queued.length = 0;
        frames.length = 0;
        frame = null;
        send("undo");
      }
      break;
    case "g": play(view.room); break;
    case "q": case "Escape":
      if (view.outcome === "in" && view.moves > 0) overlay = "quit";
      else toMenu();
      break;
    case "o": watchBest(view.room); break;
    case "w": showSolvers(view.room); break;
    case "k": case "?": overlay = "help"; break;
    default: return false;
  }
  return true;
}

// ---- Pointer: the room list, and the buttons for a phone ----
canvas.addEventListener("click", (event) => {
  if (!view) return;
  const bounds = canvas.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width * SCREEN_WIDTH;
  const y = (event.clientY - bounds.top) / bounds.height * SCREEN_HEIGHT;
  if (overlay === "solvers") {
    // A solver's row shows how they did it; anywhere else closes the list.
    const { first, shown } = solverWindow();
    const row = shown.findIndex((_, i) => y >= solverY(i) - 11 && y <= solverY(i) + 4);
    if (row >= 0 && x >= SOLVERS_BOX.x + 20 && x <= SOLVERS_BOX.x + SOLVERS_BOX.w - 20) watchSolver(first + row);
    else overlay = null;
    return;
  }
  if (view.screen !== "menu") return;
  if (overlay) {
    overlay = null;
    return;
  }
  for (let number = 0; number <= LAST_ROOM; number++) {
    const place = listPlace(number);
    if (x >= place.x - 6 && x <= place.x + 264 && y >= place.y - 11 && y <= place.y + 3) {
      cursor = number;
      // The count of solvers shows who they are; the rest plays the room.
      if (x >= place.x + 196 && (solvedBy.get(number) ?? 0) > 0) showSolvers(number);
      else play(number);
      return;
    }
  }
});

const BUTTON_KEYS = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown", ladder: " ", undo: "u", restart: "g", menu: "q", help: "k", solvers: "w" };

for (const button of document.querySelectorAll("[data-key]")) {
  const press = (event) => {
    event.preventDefault();
    onKey({ key: BUTTON_KEYS[button.dataset.key], preventDefault() {} });
  };
  button.addEventListener("pointerdown", press);
}

document.addEventListener("keydown", onKey);

// ---- The module ----
const imports = {
  lm_wait: pausing(),
  lm_take(buf, cap) {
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
  lm_show(text, count) {
    const p = Number(text);
    const v = parseView(dec.decode(this.bytes().slice(p, p + Number(count))));
    if (v.broken) console.error(`ladderman: ${v.broken}`);
    received(v);
    $("overlay").hidden = true;
    return 0n;
  },
  lm_keep(text, count) {
    const p = Number(text);
    const lines = dec.decode(this.bytes().slice(p, p + Number(count)));
    if (lines === kept) return 0n;
    kept = lines;
    readRecords(lines);
    try {
      localStorage.setItem(STORE, lines);
    } catch (e) {
      // (Storage can be full or refused; the records are then kept only
      // until the page closes, and online.)
      console.warn("ladderman: the records could not be kept", e);
    }
    syncSoon(synced === null ? 0 : SYNC_DELAY_MS);
    return 0n;
  },
};

// ---- Online ----
const sameRecords = (a, b) => recordLines(a).sort().join("\n") === recordLines(b).sort().join("\n");

function syncSoon(delay) {
  if (!playing || (synced !== null && sameRecords(kept, synced))) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, delay);
}

// Send the records online and have back what is kept there, merged, for
// the game: at once on the room list, or when the player is next there.
// (Merged in a room, the game would add a frame to his moves.)
async function sync() {
  syncTimer = null;
  const sent = kept;
  const asked = await online.exchange(sent);
  onlineStatus = asked.status;
  if (asked.status !== online.Reached) return;
  try {
    localStorage.setItem(ADOPTED, "1");
  } catch {
    // (Storage refused: there is nothing kept to take over.)
  }
  const { records: merged, solved } = asked.answer;
  synced = merged;
  solvedBy.clear();
  for (const { room, count } of solved) solvedBy.set(room, count);
  if (sameRecords(merged, kept)) return;
  if (view?.screen === "menu") send(...recordLines(merged));
  else pendingRecords = recordLines(merged);
}

// Records changed on another device show when the page is looked at again.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && playing && kept !== null && !syncTimer) sync();
});

const sys = {
  args: ["ladderman"],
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
  console.error("Ladder Man stopped", error);
  $("overlay").hidden = false;
  showAppRecovery({
    title: "Ladder Man stopped",
    explanation: ["The floors you have solved are kept in this browser. Restart to play again."],
  });
}

canvas.width = SCREEN_WIDTH * SHARPNESS;
canvas.height = SCREEN_HEIGHT * SHARPNESS;
requestAnimationFrame(tick);

try {
  const module = await WebAssembly.compileStreaming(fetch(WASM));
  const { instance } = await instantiate(module, sys, imports);
  let saved = null;
  let unlinked = null;
  try {
    saved = localStorage.getItem(STORE);
    if (playing && !localStorage.getItem(ADOPTED)) unlinked = localStorage.getItem(UNLINKED_STORE);
  } catch {
    // (Storage refused: nothing was kept on this device.)
  }
  send(...recordLines(saved), ...recordLines(unlinked), "menu");
  runResumable(instance, () => new Promise((resolve) => {
    if (inbox) resolve();
    else wakeUp = resolve;
  })).then((status) => failed(new Error(`exit ${status}`)), failed);
} catch (e) {
  failed(e);
}
