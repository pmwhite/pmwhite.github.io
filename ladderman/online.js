// Ladder Man's records online (../ladderman-api): whoever plays, by the
// link every game here shares (../people), has their records kept there,
// so that they follow them to any device, and sees who of their groups
// solved each room, and how.
//
// Records travel as the game keeps them, `record N ATTEMPTS BEST SOLUTION`
// lines; the Worker merges what a page sends into what it has and sends
// the lot back, for the page to give the game.
//
// (?api= points a page on localhost at a Worker run there, as ?people=
// does for the people's.)
import * as people from "../people/people.js";

const local = location.hostname === "localhost" && new URLSearchParams(location.search).get("api");
const API = local || (location.hostname.endsWith("trailingwhite.space") ? "/ladderman/api" : "https://trailingwhite.space/ladderman/api");

// Who plays: {secret, id, name} (id and name null until the Worker has
// said them), or null; and everyone who has played on this device.
export const player = () => people.me();
export const players = () => people.everyone();
// Have another of them play.
export const usePlayer = (secret) => people.use(secret);

// What came of asking the Worker: the answer, or why there is none.
export const Reached = "reached";
export const Unreachable = "unreachable";
// The player's link works no longer (they are taken off this device).
export const NoLink = "no link";

async function ask(path, init = {}) {
  const person = player();
  if (!person) return { status: NoLink };
  try {
    const r = await fetch(`${API}${path}`, { cache: "no-store", ...init, headers: { ...init.headers, ...people.authorization(person) } });
    if (r.status === 401) {
      people.forget(person.secret);
      return { status: NoLink };
    }
    if (!r.ok) return { status: Unreachable };
    return { status: Reached, answer: await r.json() };
  } catch {
    return { status: Unreachable };
  }
}

// Send the player's records (the game's kept lines) and have theirs back,
// merged: {status, answer: {records, solved: [{room, count}]}}. (Who they
// are, as the Worker says, is kept.)
export async function exchange(lines) {
  const asked = await ask("/records", {
    method: "POST",
    keepalive: lines.length < 60000,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ records: lines }),
  });
  if (asked.status === Reached) people.said(asked.answer.me.id, asked.answer.me.name);
  return asked;
}

// Who of those the player sees solved a room, the fewest moves first:
// {status, answer: {solvers: [{name, me, attempts, best, solution}]}}.
export const solvers = (room) => ask(`/room?n=${room}`);
