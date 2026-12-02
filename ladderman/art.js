// The pictures of Ladder Man, drawn square by square in the 16 colours of
// an EGA card, as the original was (its screen 640 by 350, each square 27
// pixels by 21). These are drawn for this page, after the original's look.

export const EGA = {
  black: "#000000", blue: "#0000aa", green: "#00aa00", cyan: "#00aaaa",
  red: "#aa0000", magenta: "#aa00aa", brown: "#aa5500", gray: "#aaaaaa",
  darkGray: "#555555", lightBlue: "#5555ff", lightGreen: "#55ff55", lightCyan: "#55ffff",
  lightRed: "#ff5555", lightMagenta: "#ff55ff", yellow: "#ffff55", white: "#ffffff",
};

export const SQUARE_WIDTH = 27;
export const SQUARE_HEIGHT = 21;

function rect(ctx, color, x, y, w, h) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

// Rows of bricks: mortar, then bricks of the given colours, each course
// shifted half a brick.
function bricks(ctx, x, y, w, h, colors, mortar = EGA.darkGray, course = 5, length = 9) {
  rect(ctx, mortar, x, y, w, h);
  let row = 0;
  for (let top = 0; top < h; top += course, row++) {
    const shift = row % 2 ? Math.floor(length / 2) : 0;
    let n = row;
    for (let left = -shift; left < w; left += length, n++) {
      const x0 = Math.max(left, 0);
      const x1 = Math.min(left + length - 1, w);
      const y1 = Math.min(top + course - 1, h);
      if (x1 > x0) rect(ctx, colors[n % colors.length], x + x0, y + top, x1 - x0, y1 - top);
    }
  }
}

export function drawBrick(ctx, x, y) {
  bricks(ctx, x, y, SQUARE_WIDTH, SQUARE_HEIGHT, [EGA.gray, EGA.cyan, EGA.gray, EGA.gray, EGA.cyan]);
  // A little wear on the bricks.
  rect(ctx, EGA.darkGray, x + 3, y + 2, 3, 1);
  rect(ctx, EGA.darkGray, x + 16, y + 12, 4, 1);
  rect(ctx, EGA.darkGray, x + 9, y + 17, 3, 1);
}

// The room's frame, as the original's: grey stone.
export function drawWall(ctx, x, y, w, h) {
  bricks(ctx, x, y, w, h, [EGA.gray], EGA.darkGray, 4, 12);
}

export function drawPowerBlock(ctx, x, y) {
  bricks(ctx, x, y, SQUARE_WIDTH, SQUARE_HEIGHT, [EGA.lightRed, EGA.yellow, EGA.lightGreen, EGA.yellow, EGA.lightRed, EGA.lightCyan], EGA.cyan);
}

export function drawDiamond(ctx, x, y) {
  const cx = x + 13;
  const cy = y + 10;
  for (let dy = -9; dy <= 9; dy++) {
    const half = Math.round(11 * (1 - Math.abs(dy) / 10));
    if (half <= 0) continue;
    rect(ctx, EGA.lightRed, cx - half, cy + dy, half * 2 + 1, 1);
    if (half > 1) rect(ctx, EGA.yellow, cx - half + 1, cy + dy, half * 2 - 1, 1);
  }
  rect(ctx, EGA.white, cx - 3, cy - 4, 2, 1);
  rect(ctx, EGA.white, cx - 5, cy - 2, 2, 1);
}

// Each ball is dithered light cyan and light blue, the original's.
export function drawBall(ctx, x, y) {
  const cx = x + 13;
  const cy = y + 10;
  for (let dy = -8; dy <= 8; dy++) {
    const half = Math.round(12 * Math.sqrt(1 - (dy / 8.6) ** 2));
    for (let dx = -half; dx <= half; dx++) {
      const edge = Math.abs(dx) >= half - 1 || Math.abs(dy) === 8;
      ctx.fillStyle = edge ? EGA.black : (dx + dy) % 2 === 0 ? EGA.lightCyan : EGA.lightBlue;
      ctx.fillRect(cx + dx, cy + dy, 1, 1);
    }
  }
}

export function drawWater(ctx, x, y, time) {
  rect(ctx, EGA.lightCyan, x, y + 2, SQUARE_WIDTH, 13);
  for (let i = 0; i < SQUARE_WIDTH; i += 2) {
    const wave = Math.round(Math.sin((i + time / 120) * 0.7));
    rect(ctx, EGA.lightCyan, x + i, y + 1 + wave, 2, 1);
  }
  for (let i = 0; i < 9; i++) {
    const px = (i * 7 + Math.floor(time / 300)) % 25;
    const py = (i * 5) % 11;
    rect(ctx, EGA.blue, x + 1 + px, y + 4 + py, 1, 1);
  }
  bricks(ctx, x, y + 15, SQUARE_WIDTH, 6, [EGA.gray, EGA.cyan]);
}

// A fire: a heap of flames, three tongues high, flickering between three
// pictures. within is how many rows of the square it fills, from the
// bottom.
export function drawFire(ctx, x, y, time, within = SQUARE_HEIGHT) {
  const flicker = Math.floor(time / 130) % 3;
  const tongues = [[7, 0.78], [13, 1.0], [20, 0.82]];
  const noise = (a, b) => {
    let n = (a * 374761393 + b * 668265263 + flicker * 2147483647) | 0;
    n = (n ^ (n >>> 13)) * 1274126177;
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  for (let row = 0; row < within; row++) {
    const height = within - row;
    for (let dx = 1; dx < SQUARE_WIDTH - 1; dx++) {
      let reach = 0;
      for (const [center, tall] of tongues) reach = Math.max(reach, within * tall - Math.abs(dx - center) * 1.9);
      reach += (noise(dx, row) - 0.5) * 4;
      if (height > reach) continue;
      const depth = reach - height;
      const speck = noise(row, dx);
      let color;
      if (depth < 1.5) color = speck < 0.5 ? EGA.red : EGA.brown;
      else if (depth < 4) color = speck < 0.7 ? EGA.lightRed : EGA.yellow;
      else color = speck < 0.8 ? EGA.yellow : EGA.white;
      if (speck > 0.93) color = EGA.red;
      ctx.fillStyle = color;
      ctx.fillRect(x + dx, y + SQUARE_HEIGHT - height, 1, 1);
    }
  }
}

// A brick that sets the square above it alight once Ladder Man has walked
// across it: a fire seen through a window in it.
export function drawFireBlock(ctx, x, y, time) {
  drawBrick(ctx, x, y);
  rect(ctx, EGA.yellow, x + 2, y + 2, 23, 3);
  rect(ctx, EGA.lightGreen, x + 10, y + 2, 7, 3);
  rect(ctx, EGA.blue, x + 4, y + 7, 19, 12);
  rect(ctx, EGA.lightRed, x + 4, y + 18, 19, 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x + 4, y + 7, 19, 12);
  ctx.clip();
  drawFire(ctx, x, y + 3, time, 15);
  ctx.restore();
}

export function drawHydrant(ctx, x, y) {
  rect(ctx, EGA.red, x + 8, y + 4, 11, 15);
  rect(ctx, EGA.lightRed, x + 9, y + 4, 3, 15);
  rect(ctx, EGA.red, x + 10, y + 1, 7, 3);
  rect(ctx, EGA.lightRed, x + 12, y, 3, 1);
  rect(ctx, EGA.red, x + 5, y + 8, 3, 4);
  rect(ctx, EGA.red, x + 19, y + 8, 3, 4);
  rect(ctx, EGA.white, x + 6, y + 9, 1, 2);
  rect(ctx, EGA.white, x + 20, y + 9, 1, 2);
  rect(ctx, EGA.white, x + 11, y + 8, 5, 5);
  rect(ctx, EGA.red, x + 13, y + 10, 1, 1);
  rect(ctx, EGA.red, x + 7, y + 19, 13, 2);
  for (const stripe of [6, 15]) rect(ctx, EGA.white, x + 8, y + stripe, 11, 1);
}

// A frame holding four balls, which it lets go of round Ladder Man.
export function drawHolder(ctx, x, y) {
  rect(ctx, EGA.white, x + 8, y + 1, 11, 1);
  rect(ctx, EGA.white, x + 8, y + 19, 11, 1);
  rect(ctx, EGA.lightMagenta, x + 9, y + 2, 2, 17);
  rect(ctx, EGA.lightMagenta, x + 16, y + 2, 2, 17);
  for (const row of [4, 8, 12, 16]) {
    rect(ctx, EGA.magenta, x + 11, y + row, 5, 2);
    rect(ctx, EGA.lightMagenta, x + 12, y + row, 3, 1);
  }
}

export function drawGondola(ctx, x, y) {
  rect(ctx, EGA.lightCyan, x + 7, y, 2, 4);
  rect(ctx, EGA.lightCyan, x + 18, y, 2, 4);
  rect(ctx, EGA.lightCyan, x + 5, y + 3, 17, 1);
  rect(ctx, EGA.red, x + 1, y + 4, 25, 14);
  rect(ctx, EGA.red, x + 3, y + 18, 21, 2);
  rect(ctx, EGA.lightRed, x + 2, y + 5, 23, 1);
  rect(ctx, EGA.white, x + 4, y + 7, 19, 6);
  for (let i = 0; i < 6; i++) rect(ctx, EGA.black, x + 5 + i * 3, y + 8, 2, 4);
}

export function drawLadder(ctx, x, y) {
  rect(ctx, EGA.black, x + 6, y, 15, SQUARE_HEIGHT);
  rect(ctx, EGA.gray, x + 5, y, 2, SQUARE_HEIGHT);
  rect(ctx, EGA.white, x + 5, y, 1, SQUARE_HEIGHT);
  rect(ctx, EGA.gray, x + 20, y, 2, SQUARE_HEIGHT);
  rect(ctx, EGA.white, x + 21, y, 1, SQUARE_HEIGHT);
  for (let row = 1; row < SQUARE_HEIGHT; row += 3) rect(ctx, EGA.darkGray, x + 7, y + row, 13, 2);
}

// Ladder Man: a yellow hard hat, a white shirt, green trousers. Poses as the
// game names them; step alternates his legs as he walks.
export function drawMan(ctx, x, y, pose, facing, step) {
  const cx = x + 13;
  const side = facing === "left" ? -1 : facing === "right" ? 1 : 0;
  if (pose === "burned") {
    rect(ctx, EGA.darkGray, cx - 6, y + 17, 13, 4);
    rect(ctx, EGA.black, cx - 4, y + 15, 9, 3);
    rect(ctx, EGA.darkGray, cx - 2, y + 13, 5, 2);
    rect(ctx, EGA.yellow, cx - 3, y + 11, 7, 2);
    return;
  }
  if (pose === "drowned") {
    rect(ctx, EGA.yellow, cx - 3, y + 8, 7, 3);
    rect(ctx, EGA.brown, cx - 2, y + 11, 5, 3);
    rect(ctx, EGA.white, cx - 7, y + 4, 2, 2);
    rect(ctx, EGA.white, cx + 6, y + 2, 2, 2);
    rect(ctx, EGA.white, cx + 1, y, 1, 1);
    return;
  }
  const back = pose === "climb";
  const armsUp = pose === "reach" || pose === "fall" || pose === "escape" || pose === "climb";
  // Hat and head.
  rect(ctx, EGA.yellow, cx - 3, y, 7, 3);
  rect(ctx, EGA.yellow, cx - 4 + (side > 0 ? 1 : 0), y + 2, 8 + (side ? 1 : 1), 1);
  if (back) rect(ctx, EGA.brown, cx - 2, y + 3, 5, 3);
  else {
    rect(ctx, EGA.brown, cx - 2, y + 3, 5, 4);
    if (side === 0) {
      rect(ctx, EGA.black, cx - 1, y + 4, 1, 1);
      rect(ctx, EGA.black, cx + 1, y + 4, 1, 1);
    } else rect(ctx, EGA.black, cx + side, y + 4, 1, 1);
  }
  // Shirt.
  const shirtWidth = side ? 5 : 7;
  rect(ctx, EGA.white, cx - Math.floor(shirtWidth / 2), y + 7, shirtWidth, 6);
  // Arms.
  if (armsUp) {
    const spread = pose === "fall" ? 6 : 4;
    rect(ctx, EGA.white, cx - spread - 1, y + 2, 2, 6);
    rect(ctx, EGA.white, cx + spread, y + 2, 2, 6);
    rect(ctx, EGA.brown, cx - spread - 1, y, 2, 2);
    rect(ctx, EGA.brown, cx + spread, y, 2, 2);
    rect(ctx, EGA.white, cx - spread, y + 7, spread - 2, 1);
    rect(ctx, EGA.white, cx + 3, y + 7, spread - 2, 1);
  } else if (pose === "push" || pose === "hang") {
    const reach = pose === "hang" ? 4 : 5;
    rect(ctx, EGA.white, cx + side * 2, y + 8, side * reach || 1, 2);
    rect(ctx, EGA.brown, cx + side * (2 + reach), y + (pose === "hang" ? 6 : 8), 2 * side || 1, 2);
    if (pose === "hang") rect(ctx, EGA.white, cx + side * (1 + reach), y + 6, side, 3);
  } else if (side) {
    const swing = pose === "walk" && step % 2 ? 1 : 0;
    rect(ctx, EGA.white, cx - 1 + swing * side, y + 8, 2, 4);
    rect(ctx, EGA.brown, cx - 1 + swing * side * 2, y + 12, 2, 1);
  } else {
    rect(ctx, EGA.white, cx - 5, y + 7, 2, 5);
    rect(ctx, EGA.white, cx + 4, y + 7, 2, 5);
    rect(ctx, EGA.brown, cx - 5, y + 12, 2, 1);
    rect(ctx, EGA.brown, cx + 4, y + 12, 2, 1);
  }
  // Trousers and shoes.
  rect(ctx, EGA.green, cx - 3, y + 13, 7, 2);
  rect(ctx, EGA.lightGreen, cx - 3, y + 13, 7, 1);
  if (side && pose === "walk") {
    const apart = step % 2 ? 3 : 1;
    rect(ctx, EGA.green, cx - apart - 1, y + 15, 2, 4);
    rect(ctx, EGA.green, cx + apart, y + 15, 2, 4);
    rect(ctx, EGA.black, cx - apart - 1 + (side > 0 ? 0 : -1), y + 19, 3, 2);
    rect(ctx, EGA.black, cx + apart + (side > 0 ? 0 : -1), y + 19, 3, 2);
  } else if (pose === "fall") {
    rect(ctx, EGA.green, cx - 4, y + 15, 2, 4);
    rect(ctx, EGA.green, cx + 3, y + 15, 2, 4);
    rect(ctx, EGA.black, cx - 5, y + 19, 3, 2);
    rect(ctx, EGA.black, cx + 3, y + 19, 3, 2);
  } else {
    rect(ctx, EGA.green, cx - 3, y + 15, 3, 4);
    rect(ctx, EGA.green, cx + 1, y + 15, 3, 4);
    rect(ctx, EGA.black, cx - 3 + (side < 0 ? -1 : 0), y + 19, 3 + (side ? 1 : 0), 2);
    rect(ctx, EGA.black, cx + 1 + (side < 0 ? -1 : 0), y + 19, 3 + (side ? 1 : 0), 2);
  }
}

// A room's square, by the character the game names it with.
export function drawSquare(ctx, char, x, y, time) {
  switch (char) {
    case "#": drawBrick(ctx, x, y); break;
    case "*": drawDiamond(ctx, x, y); break;
    case "o": drawBall(ctx, x, y); break;
    case "~": drawWater(ctx, x, y, time); break;
    case "^": drawFire(ctx, x, y, time); break;
    case "P": drawPowerBlock(ctx, x, y); break;
    case "F": drawFireBlock(ctx, x, y, time); break;
    case "h": drawHydrant(ctx, x, y); break;
    case "H": drawHolder(ctx, x, y); break;
    case "G": drawGondola(ctx, x, y); break;
    case "L": drawLadder(ctx, x, y); break;
    default: break;
  }
}
