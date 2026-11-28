// Storyman himself: a white figure seen from the side, walking. He is
// drawn in a box 90 wide and 160 tall with the ground at its bottom,
// facing right (flipped to face left); lengths below are in the box's
// units. A pose is a point in his stride (phase, 0 to 1 for two steps) and
// how much he is walking (0, standing at ease, to 1, a full stride).

const SVG = "http://www.w3.org/2000/svg";
const NEAR = "#f6f6f6";
// The far arm and leg, a shade darker so they read behind him.
const FAR = "#e6e6e6";

const BODY = {
  width: 90,
  height: 160,
  ground: 158,
  thigh: 37,
  shin: 36,
  // The ankle's height over the sole.
  ankle: 4,
  heel: 4,
  toe: 11,
  // Hip to the base of the neck.
  back: 46,
  neck: 5,
  head: 10,
  upperArm: 26,
  forearm: 23,
};

// Standing at ease is a short pause in a stride, not legs together.
const AT_EASE = 0.5;

function svg(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

const point = (p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
const add = (p, x, y) => ({ x: p.x + x, y: p.y + y });
// A point length along a direction angle from straight down (positive
// turns toward his front).
const along = (p, angle, length) => add(p, length * Math.sin(angle), length * Math.cos(angle));

// One leg's joints for a gait angle (radians round the stride), from the
// hip at (0, 0).
function leg(angle, amount) {
  const thigh = 0.4 * amount * Math.sin(angle);
  // The knee bends as the leg swings through, most just after the toe
  // leaves the ground, and is near straight as the heel comes down.
  const swing = Math.max(0, Math.cos(angle + 0.3));
  const bend = 0.07 + amount * 0.7 * swing * swing;
  const knee = along({ x: 0, y: 0 }, thigh, BODY.thigh);
  const ankle = along(knee, thigh - bend, BODY.shin);
  // The foot is level on the ground, its toes dropping a little in the
  // swing and lifting as the heel strikes.
  const tilt = amount * (0.3 * swing * swing - 0.15 * Math.max(0, Math.sin(angle)));
  return { knee, ankle, tilt };
}

function arm(angle, amount) {
  // Arms swing against the leg on the same side.
  const upper = 0.05 - 0.3 * amount * Math.sin(angle);
  const forearm = upper + 0.15 + 0.2 * amount * Math.max(0, -Math.sin(angle));
  const elbow = along({ x: 0, y: 0 }, upper, BODY.upperArm);
  const hand = along(elbow, forearm, BODY.forearm);
  return { elbow, hand };
}

// A closed smooth outline through points (quadratic curves between their
// midpoints).
function outline(points) {
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  let d = `M${point(mid(points.at(-1), points[0]))}`;
  for (let i = 0; i < points.length; i++) d += ` Q${point(points[i])} ${point(mid(points[i], points[(i + 1) % points.length]))}`;
  return d + "Z";
}

// Make a figure in container (an element); returns how to pose it.
export function createFigure(container) {
  const box = svg("svg", { viewBox: `${-BODY.width / 2} 0 ${BODY.width} ${BODY.height}` });
  const body = svg("g", { "stroke-linecap": "round", "stroke-linejoin": "round" });
  const stroke = (color, width) => body.appendChild(svg("path", { fill: "none", stroke: color, "stroke-width": width }));
  const fill = (color) => body.appendChild(svg("path", { fill: color }));
  const parts = {
    farArm: stroke(FAR, 8),
    farHand: fill(FAR),
    farThigh: stroke(FAR, 15),
    farShin: stroke(FAR, 10.5),
    farFoot: stroke(FAR, 6),
    nearThigh: stroke(NEAR, 15),
    nearShin: stroke(NEAR, 10.5),
    nearFoot: stroke(NEAR, 6),
    torso: fill(NEAR),
    neck: stroke(NEAR, 8),
    head: body.appendChild(svg("ellipse", { fill: NEAR, rx: BODY.head * 0.88, ry: BODY.head * 1.05 })),
    nearArm: stroke(NEAR, 8),
    nearHand: fill(NEAR),
  };
  box.append(body);
  container.append(box);

  function pose(phase, amount, facing) {
    const ease = AT_EASE + (1 - AT_EASE) * amount;
    const angle = phase * Math.PI * 2;
    const near = leg(angle, ease);
    const far = leg(angle + Math.PI, ease);
    // The hip rides as high as the lower foot lets it.
    const hip = { x: 0, y: BODY.ground - BODY.ankle - Math.max(near.ankle.y, far.ankle.y) };
    const lean = 0.04 + 0.05 * amount;
    const across = (t, offset) => {
      // A point t of the way up his back, offset toward his front.
      const spine = along(hip, Math.PI - lean, BODY.back * t);
      return add(spine, offset * Math.cos(lean), offset * Math.sin(lean));
    };
    const shoulder = across(0.9, -1.5);
    const neckBase = across(1, 1.5);
    const head = along(neckBase, Math.PI - lean * 1.5, BODY.neck + BODY.head);

    const limb = (part, from, to) => part.setAttribute("d", `M${point(from)} L${point(to)}`);
    for (const [side, l] of [["near", near], ["far", far]]) {
      const knee = add(hip, l.knee.x, l.knee.y);
      const ankle = add(hip, l.ankle.x, l.ankle.y);
      limb(parts[`${side}Thigh`], hip, knee);
      limb(parts[`${side}Shin`], knee, ankle);
      const sole = add(ankle, 0, BODY.ankle * 0.6);
      limb(parts[`${side}Foot`], add(sole, -BODY.heel * Math.cos(l.tilt), -BODY.heel * Math.sin(l.tilt)), add(sole, BODY.toe * Math.cos(l.tilt), BODY.toe * Math.sin(l.tilt)));
    }
    // Back and front, from the seat up to the shoulders.
    parts.torso.setAttribute("d", outline([
      across(-0.14, -6), across(0.06, -11), across(0.4, -8), across(0.72, -9.5), across(0.95, -7), across(1.02, -2),
      across(1.0, 5), across(0.8, 11.5), across(0.6, 10), across(0.38, 7.5), across(0.12, 9), across(-0.1, 7),
    ]));
    limb(parts.neck, neckBase, along(neckBase, Math.PI - lean * 1.5, BODY.neck + 2));
    parts.head.setAttribute("cx", (head.x + 1).toFixed(1));
    parts.head.setAttribute("cy", head.y.toFixed(1));
    for (const [side, a] of [["near", arm(angle, ease)], ["far", arm(angle + Math.PI, ease)]]) {
      const elbow = add(shoulder, a.elbow.x, a.elbow.y);
      const hand = add(shoulder, a.hand.x, a.hand.y);
      parts[`${side}Arm`].setAttribute("d", `M${point(shoulder)} L${point(elbow)} L${point(hand)}`);
      parts[`${side}Hand`].setAttribute("d", outline([add(hand, -3, -2), add(hand, 3, -2), add(hand, 3.5, 4), add(hand, 0, 6), add(hand, -3, 3)]));
    }
    body.setAttribute("transform", facing < 0 ? "scale(-1 1)" : "");
  }

  return { pose };
}
