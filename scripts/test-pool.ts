/* eslint-disable no-console */
/**
 * 8-Ball Pool physics, determinism, and rules test suite.
 * Run: npx tsx scripts/test-pool.ts
 */
import {
  BALL_RADIUS,
  computeAimPreview,
  createInitialPoolBalls,
  findFreeSpot,
  FOOT_SPOT,
  HEAD_SPOT,
  HEAD_STRING_X,
  isCueBallPlacementValid,
  POCKETS,
  simulatePoolShot,
  TABLE_HEIGHT,
  TABLE_WIDTH,
  type PoolBall,
} from "../src/lib/games/poolPhysics";
import {
  createInitialPoolState,
  poolGame,
  type PoolState,
} from "../src/lib/games/pool";

let failures = 0;
let passes = 0;

function check(cond: unknown, msg: string) {
  if (cond) {
    passes += 1;
  } else {
    failures += 1;
    console.error("  ✗", msg);
  }
}

function makeEmptyTable(overrides: PoolBall[]): PoolBall[] {
  const byId = new Map<number, PoolBall>(overrides.map((b) => [b.id, { ...b }]));
  const balls: PoolBall[] = [];
  for (let id = 0; id <= 15; id++) {
    balls.push(
      byId.get(id) ?? {
        id,
        x: 500,
        y: 250,
        pocketed: true,
        q: [1, 0, 0, 0],
      }
    );
  }
  return balls;
}

const A = "alice";
const B = "bob";
const players: [string, string] = [A, B];

/* ---------- 1. Bit-for-Bit Determinism & Immutability ---------- */
console.log("Determinism (server vs client) & immutability…");
{
  const scenarios: { name: string; balls: PoolBall[]; angle: number; power: number }[] = [
    { name: "head-on break", balls: createInitialPoolBalls(), angle: 0, power: 1.0 },
    { name: "angled break", balls: createInitialPoolBalls(), angle: 0.0245, power: 0.85 },
    {
      name: "corner pocket cut & drop",
      balls: makeEmptyTable([
        { id: 0, x: 760, y: 120, pocketed: false, q: [1, 0, 0, 0] },
        { id: 1, x: 920, y: 40, pocketed: false, q: [1, 0, 0, 0] },
        { id: 9, x: 820, y: 200, pocketed: false, q: [1, 0, 0, 0] },
      ]),
      angle: Math.atan2(40 - 120, 920 - 760),
      power: 0.62,
    },
    {
      name: "multi-ball carom & rail",
      balls: makeEmptyTable([
        { id: 0, x: 200, y: 250, pocketed: false, q: [1, 0, 0, 0] },
        { id: 2, x: 350, y: 250, pocketed: false, q: [1, 0, 0, 0] },
        { id: 10, x: 379, y: 266, pocketed: false, q: [1, 0, 0, 0] },
        { id: 8, x: 500, y: 380, pocketed: false, q: [1, 0, 0, 0] },
      ]),
      angle: 0.03,
      power: 0.9,
    },
  ];

  for (const s of scenarios) {
    const beforeJson = JSON.stringify(s.balls);
    const server = simulatePoolShot(s.balls, s.angle, s.power, { recordFrames: false });
    const client = simulatePoolShot(s.balls, s.angle, s.power, { recordFrames: true });
    check(JSON.stringify(s.balls) === beforeJson, `${s.name}: input balls not mutated`);
    check(
      JSON.stringify(server.finalBalls) === JSON.stringify(client.finalBalls),
      `${s.name}: finalBalls match between recordFrames false/true`
    );
    check(
      server.firstContactBallId === client.firstContactBallId,
      `${s.name}: firstContactBallId matches`
    );
    check(
      JSON.stringify(server.pocketedBallIds) === JSON.stringify(client.pocketedBallIds),
      `${s.name}: pocketedBallIds match`
    );
  }
}

/* ---------- 2. Pocket Jaw Knuckle Rail Roll ---------- */
console.log("Pocket jaw knuckle rail roll…");
{
  // Roll cue ball flat along top rail toward top-right corner mouth
  const topCorner = makeEmptyTable([
    { id: 0, x: 760, y: BALL_RADIUS, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const resTopCorner = simulatePoolShot(topCorner, 0, 0.45, { recordFrames: true });
  const cueAfterTopCorner = resTopCorner.finalBalls[0];
  check(
    resTopCorner.pocketedBallIds.includes(0) ||
      resTopCorner.frames.every((f) => f[0].pocketed || f[0].y <= BALL_RADIUS + 0.5),
    `top-rail roll toward corner not deflected outward (final y=${cueAfterTopCorner.y}, pocketed=${cueAfterTopCorner.pocketed})`
  );

  // Roll cue ball flat along top rail toward top-middle side pocket mouth
  const topSide = makeEmptyTable([
    { id: 0, x: 260, y: BALL_RADIUS, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const resTopSide = simulatePoolShot(topSide, 0, 0.35, { recordFrames: true });
  const maxYDuringSideRoll = Math.max(
    ...resTopSide.frames.filter((f) => !f[0].pocketed).map((f) => f[0].y)
  );
  check(
    resTopSide.pocketedBallIds.includes(0) || maxYDuringSideRoll <= BALL_RADIUS + 0.5,
    `top-rail roll toward side pocket not deflected outward (max y=${maxYDuringSideRoll.toFixed(2)})`
  );

  // Roll cue ball flat along bottom rail toward bottom-left corner mouth
  const botCorner = makeEmptyTable([
    { id: 0, x: 240, y: TABLE_HEIGHT - BALL_RADIUS, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const resBotCorner = simulatePoolShot(botCorner, Math.PI, 0.45, { recordFrames: true });
  const minYDuringBotRoll = Math.min(
    ...resBotCorner.frames.filter((f) => !f[0].pocketed).map((f) => f[0].y)
  );
  check(
    resBotCorner.pocketedBallIds.includes(0) || minYDuringBotRoll >= TABLE_HEIGHT - BALL_RADIUS - 0.5,
    `bottom-rail roll toward corner not deflected outward (min y=${minYDuringBotRoll.toFixed(2)})`
  );

  // Roll cue ball flat along left rail toward top-left corner mouth
  const leftCorner = makeEmptyTable([
    { id: 0, x: BALL_RADIUS, y: 200, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const resLeftCorner = simulatePoolShot(leftCorner, -Math.PI / 2, 0.4, { recordFrames: true });
  const maxXDuringLeftRoll = Math.max(
    ...resLeftCorner.frames.filter((f) => !f[0].pocketed).map((f) => f[0].x)
  );
  check(
    resLeftCorner.pocketedBallIds.includes(0) || maxXDuringLeftRoll <= BALL_RADIUS + 0.5,
    `left-rail roll toward corner not deflected outward (max x=${maxXDuringLeftRoll.toFixed(2)})`
  );
}

/* ---------- 3. Frozen-Ball Aim Preview ---------- */
console.log("Frozen-ball aim preview…");
{
  const gap = 0.15;
  const balls = makeEmptyTable([
    { id: 0, x: 300, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    { id: 3, x: 300 + BALL_RADIUS * 2 + gap, y: 250, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const preview = computeAimPreview(balls[0], 0, balls);
  check(
    preview.targetBallId === 3,
    `aim preview detects frozen ball 0.15u away (got targetBallId=${preview.targetBallId})`
  );
  check(
    Math.abs(preview.endX - (300 + gap)) < 0.25,
    `aim preview stops right at contact point (got endX=${preview.endX.toFixed(2)})`
  );

  // Directly touching (gap = 0)
  const touchingBalls = makeEmptyTable([
    { id: 0, x: 300, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    { id: 4, x: 300 + BALL_RADIUS * 2, y: 250, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const touchingPreview = computeAimPreview(touchingBalls[0], 0, touchingBalls);
  check(
    touchingPreview.targetBallId === 4,
    `aim preview detects touching ball (gap=0, got ${touchingPreview.targetBallId})`
  );
}

/* ---------- 4. findFreeSpot Fallback ---------- */
console.log("findFreeSpot fallback…");
{
  // Fill most of the kitchen near HEAD_SPOT so simple radial rays are congested
  const crowdedKitchen: PoolBall[] = [
    { id: 0, x: HEAD_SPOT.x, y: HEAD_SPOT.y, pocketed: true, q: [1, 0, 0, 0] },
  ];
  let id = 1;
  for (let gx = 40; gx <= HEAD_STRING_X; gx += 46) {
    for (let gy = 60; gy <= TABLE_HEIGHT - 60; gy += 46) {
      if (id <= 15) {
        crowdedKitchen.push({ id, x: gx, y: gy, pocketed: false, q: [1, 0, 0, 0] });
        id += 1;
      }
    }
  }
  while (id <= 15) {
    crowdedKitchen.push({ id, x: 500, y: 250, pocketed: true, q: [1, 0, 0, 0] });
    id += 1;
  }

  const spotKitchen = findFreeSpot(HEAD_SPOT.x, HEAD_SPOT.y, crowdedKitchen, 0, true);
  check(
    isCueBallPlacementValid(spotKitchen.x, spotKitchen.y, crowdedKitchen, true),
    `findFreeSpot in crowded kitchen returns valid spot (${spotKitchen.x}, ${spotKitchen.y})`
  );

  // Preferred coordinate directly inside a corner pocket
  const spotPocket = findFreeSpot(POCKETS[0].x, POCKETS[0].y, makeEmptyTable([
    { id: 0, x: 500, y: 250, pocketed: true, q: [1, 0, 0, 0] },
    { id: 1, x: 40, y: 40, pocketed: false, q: [1, 0, 0, 0] },
  ]), 0, false);
  check(
    isCueBallPlacementValid(spotPocket.x, spotPocket.y, makeEmptyTable([
      { id: 0, x: 500, y: 250, pocketed: true, q: [1, 0, 0, 0] },
      { id: 1, x: 40, y: 40, pocketed: false, q: [1, 0, 0, 0] },
    ]), false),
    `findFreeSpot near corner pocket returns valid spot (${spotPocket.x}, ${spotPocket.y})`
  );

  // Preferred coordinate outside table bounds
  const emptyRack = makeEmptyTable([{ id: 0, x: 500, y: 250, pocketed: true, q: [1, 0, 0, 0] }]);
  const spotOob = findFreeSpot(TABLE_WIDTH + 40, -30, emptyRack, 0, false);
  check(
    isCueBallPlacementValid(spotOob.x, spotOob.y, emptyRack, false),
    `findFreeSpot out of bounds returns valid spot (${spotOob.x}, ${spotOob.y})`
  );
}

/* ---------- 5. Performance & Settle Duration ---------- */
console.log("Performance & settle duration…");
{
  const rack = createInitialPoolBalls();
  // Warmup JIT
  simulatePoolShot(rack, 0, 0.7, { recordFrames: true });

  const t0 = performance.now();
  const breakSim = simulatePoolShot(rack, 0, 1.0, { recordFrames: true });
  const breakMs = performance.now() - t0;
  const breakSecs = (breakSim.frames.length - 1) / 60;

  const openBalls = makeEmptyTable([
    { id: 0, x: 250, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    { id: 8, x: 550, y: 250, pocketed: false, q: [1, 0, 0, 0] },
  ]);
  const t1 = performance.now();
  const openSim = simulatePoolShot(openBalls, 0.25, 0.65, { recordFrames: true });
  const openMs = performance.now() - t1;
  const openSecs = (openSim.frames.length - 1) / 60;

  let slowFrame = openSim.frames.length - 1;
  for (let f = openSim.frames.length - 1; f >= 1; f--) {
    let maxD = 0;
    for (let i = 0; i < openSim.frames[f].length; i++) {
      const prev = openSim.frames[f - 1][i];
      const curr = openSim.frames[f][i];
      if (!prev.pocketed && !curr.pocketed) {
        maxD = Math.max(maxD, Math.hypot(curr.x - prev.x, curr.y - prev.y));
      }
    }
    if (maxD > 0.5) {
      slowFrame = f;
      break;
    }
  }
  const openCreepSecs = (openSim.frames.length - 1 - slowFrame) / 60;

  console.log(
    `  break: ${breakMs.toFixed(2)}ms, ${breakSim.frames.length} frames (${breakSecs.toFixed(2)}s); open: ${openMs.toFixed(2)}ms, ${openSim.frames.length} frames (${openSecs.toFixed(2)}s, creep ${openCreepSecs.toFixed(2)}s)`
  );
  check(breakMs < 50, `break simulation computes in <50ms after warmup (got ${breakMs.toFixed(2)}ms)`);
  check(openMs < 25, `open simulation computes in <25ms after warmup (got ${openMs.toFixed(2)}ms)`);
  check(breakSecs < 6.0, `break shot settles promptly (<6s, got ${breakSecs.toFixed(2)}s)`);
  check(openSecs < 8.0, `open shot settles cleanly (<8s, got ${openSecs.toFixed(2)}s)`);
  check(openCreepSecs < 0.4, `open shot creep tail trimmed (<0.4s, got ${openCreepSecs.toFixed(2)}s)`);
}

/* ---------- 6. Full 8-Ball Rules Coverage ---------- */
console.log("8-Ball rules & move normalization…");
{
  // 6a. Break shot pocketing an object ball keeps table open and keeps turn
  const initBreak = createInitialPoolState(players);
  const breakRes = poolGame.validateAndApplyMove({
    state: initBreak,
    move: { angle: 0, power: 1.0, cueBallPos: null },
    playerId: A,
    players,
  });
  check(breakRes.ok, "standard break move succeeds");
  if (breakRes.ok) {
    check(
      breakRes.nextState.groups[A] === null && breakRes.nextState.groups[B] === null,
      "table remains open after break shot"
    );
    check(!breakRes.nextState.isBreakShot, "isBreakShot flips false after break");
    if (breakRes.nextState.lastShot?.pocketedBallIds.some((id) => id >= 1 && id <= 15 && id !== 8)) {
      if (!breakRes.nextState.lastShot.pocketedBallIds.includes(0)) {
        check(breakRes.nextTurnId === A, "breaker keeps turn when object ball pocketed without scratch");
      }
    }
  }

  // 6b. 8-ball pocketed on break re-spots on FOOT_SPOT
  const break8State: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 700, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 960, y: 40, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 500, y: 400, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: null, [B]: null },
    isBreakShot: true,
    ballInHand: true,
    shotCount: 0,
    lastShot: null,
  };
  const break8Angle = Math.atan2(40 - 250, 960 - 700);
  const break8Res = poolGame.validateAndApplyMove({
    state: break8State,
    move: { angle: break8Angle, power: 0.7, cueBallPos: null },
    playerId: A,
    players,
  });
  check(break8Res.ok, "8-ball on break move succeeds");
  if (break8Res.ok) {
    const eight = break8Res.nextState.balls.find((b) => b.id === 8);
    check(!break8Res.completed, "pocketing 8-ball on break does NOT end game");
    check(
      eight && !eight.pocketed && Math.hypot(eight.x - FOOT_SPOT.x, eight.y - FOOT_SPOT.y) < 1,
      `8-ball re-spots on FOOT_SPOT after break pot (got ${eight?.x}, ${eight?.y}, pocketed=${eight?.pocketed})`
    );
  }

  // 6c. Break scratch gives opponent Ball-in-Hand
  const breakScratchState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 180, y: 120, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 750, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: null, [B]: null },
    isBreakShot: true,
    ballInHand: true,
    shotCount: 0,
    lastShot: null,
  };
  const scratchRes = poolGame.validateAndApplyMove({
    state: breakScratchState,
    move: { angle: Math.atan2(4 - 120, 4 - 180), power: 0.55, cueBallPos: null },
    playerId: A,
    players,
  });
  check(scratchRes.ok, "break scratch move succeeds");
  if (scratchRes.ok) {
    const nextCue = scratchRes.nextState.balls.find((b) => b.id === 0);
    check(scratchRes.nextState.ballInHand, "break scratch gives Ball-in-Hand");
    check(scratchRes.nextTurnId === B, "break scratch passes turn to opponent");
    check(nextCue && !nextCue.pocketed, "scratched cue ball is respawned on cloth");
  }

  // 6d. Non-scratch foul resting near rail (x=15) or near another ball (dist=28.5):
  // opponent can shoot with cueBallPos: null OR cueBallPos equal to resting spot
  const railBihState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 15, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 200, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 700, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: true,
    shotCount: 3,
    lastShot: null,
  };
  const bihNull = poolGame.validateAndApplyMove({
    state: railBihState,
    move: { angle: 0, power: 0.3, cueBallPos: null },
    playerId: B,
    players,
  });
  check(bihNull.ok, "Ball-in-Hand near rail accepts cueBallPos: null");
  const bihSame = poolGame.validateAndApplyMove({
    state: railBihState,
    move: { angle: 0, power: 0.3, cueBallPos: { x: 15, y: 250 } },
    playerId: B,
    players,
  });
  check(bihSame.ok, "Ball-in-Hand near rail accepts resting cueBallPos { x: 15, y: 250 }");

  const tightBallBihState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 300, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 328.5, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 700, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: true,
    shotCount: 4,
    lastShot: null,
  };
  const tightSame = poolGame.validateAndApplyMove({
    state: tightBallBihState,
    move: { angle: 0, power: 0.25, cueBallPos: { x: 300, y: 250 } },
    playerId: B,
    players,
  });
  check(tightSame.ok, "Ball-in-Hand close to object ball accepts resting cueBallPos");

  // 6e. Open table: hitting 8-ball first is a foul
  const open8FoulState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 300, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 450, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 700, y: 200, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 700, y: 300, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: null, [B]: null },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 1,
    lastShot: null,
  };
  const open8FoulRes = poolGame.validateAndApplyMove({
    state: open8FoulState,
    move: { angle: 0, power: 0.3, cueBallPos: null },
    playerId: A,
    players,
  });
  check(
    open8FoulRes.ok &&
      open8FoulRes.nextState.lastShot?.foul &&
      open8FoulRes.nextState.ballInHand &&
      open8FoulRes.nextTurnId === B,
    "hitting 8-ball first on open table is a foul giving opponent Ball-in-Hand"
  );

  // 6f. Open table: foul-free object pot assigns Solids/Stripes and populates preGroups as null/null
  const openPotState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 860, y: 140, pocketed: false, q: [1, 0, 0, 0] },
      { id: 10, x: 930, y: 70, pocketed: false, q: [1, 0, 0, 0] },
      { id: 2, x: 300, y: 350, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 500, y: 250, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: null, [B]: null },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 1,
    lastShot: null,
  };
  const openPotRes = poolGame.validateAndApplyMove({
    state: openPotState,
    move: { angle: Math.atan2(70 - 140, 930 - 860), power: 0.35, cueBallPos: null },
    playerId: A,
    players,
  });
  check(openPotRes.ok, "open table pot shot succeeds");
  if (openPotRes.ok) {
    check(
      openPotRes.nextState.groups[A] === "stripes" && openPotRes.nextState.groups[B] === "solids",
      `pocketing stripe 10 assigns stripes to A and solids to B (got A=${openPotRes.nextState.groups[A]})`
    );
    check(
      openPotRes.nextState.lastShot?.preGroups?.[A] === null &&
        openPotRes.nextState.lastShot?.preGroups?.[B] === null,
      "lastShot.preGroups records { A: null, B: null } before group assignment"
    );
    check(openPotRes.nextTurnId === A, "shooter keeps turn after claiming group");
  }

  // 6g. Group play: hitting opponent's ball first is foul
  const wrongBallState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 300, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 450, y: 250, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 700, y: 300, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 600, y: 150, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 4,
    lastShot: null,
  };
  const wrongBallRes = poolGame.validateAndApplyMove({
    state: wrongBallState,
    move: { angle: 0, power: 0.3, cueBallPos: null },
    playerId: A,
    players,
  });
  check(
    wrongBallRes.ok &&
      wrongBallRes.nextState.lastShot?.foul &&
      wrongBallRes.nextState.ballInHand &&
      wrongBallRes.nextTurnId === B,
    "hitting opponent ball first is foul giving Ball-in-Hand"
  );

  // 6h. Pocketing last group ball + 8-ball simultaneously loses the rack
  const combo8LossState: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 700, y: 300, pocketed: false, q: [1, 0, 0, 0] },
      { id: 1, x: 915, y: 85, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 965, y: 35, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 300, y: 400, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 10,
    lastShot: null,
  };
  const combo8Res = poolGame.validateAndApplyMove({
    state: combo8LossState,
    move: { angle: Math.atan2(85 - 300, 915 - 700), power: 0.75, cueBallPos: null },
    playerId: A,
    players,
  });
  check(combo8Res.ok, "combo 8-ball shot applies");
  if (combo8Res.ok) {
    check(
      combo8Res.nextState.lastShot?.pocketedBallIds.includes(1) &&
        combo8Res.nextState.lastShot?.pocketedBallIds.includes(8),
      `both 1-ball and 8-ball pocketed (got ${JSON.stringify(combo8Res.nextState.lastShot?.pocketedBallIds)})`
    );
    check(
      combo8Res.completed && combo8Res.winnerId === B,
      `pocketing last group ball + 8-ball simultaneously loses rack (winner=${combo8Res.winnerId})`
    );
  }

  // 6i. Scratching while on the 8-ball without pocketing the 8-ball is Ball-in-Hand (not loss)
  const scratchOn8State: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 200, y: 100, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 600, y: 300, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 750, y: 350, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 14,
    lastShot: null,
  };
  const scratchOn8Res = poolGame.validateAndApplyMove({
    state: scratchOn8State,
    move: { angle: Math.atan2(4 - 100, 4 - 200), power: 0.5, cueBallPos: null },
    playerId: A,
    players,
  });
  check(
    scratchOn8Res.ok &&
      !scratchOn8Res.completed &&
      scratchOn8Res.nextState.ballInHand &&
      scratchOn8Res.nextTurnId === B,
    "scratching on the 8-ball without pocketing it gives Ball-in-Hand (not loss)"
  );

  // 6j. Clean 8-ball win after clearing group completes match
  const win8State: PoolState = {
    balls: makeEmptyTable([
      { id: 0, x: 860, y: 140, pocketed: false, q: [1, 0, 0, 0] },
      { id: 8, x: 930, y: 70, pocketed: false, q: [1, 0, 0, 0] },
      { id: 9, x: 250, y: 400, pocketed: false, q: [1, 0, 0, 0] },
    ]),
    groups: { [A]: "solids", [B]: "stripes" },
    isBreakShot: false,
    ballInHand: false,
    shotCount: 15,
    lastShot: null,
  };
  const win8Res = poolGame.validateAndApplyMove({
    state: win8State,
    move: { angle: Math.atan2(70 - 140, 930 - 860), power: 0.35, cueBallPos: null },
    playerId: A,
    players,
  });
  check(
    win8Res.ok &&
      win8Res.completed &&
      win8Res.winnerId === A &&
      win8Res.outcome === "win",
    "cleanly pocketing 8-ball after clearing group wins the match"
  );

  // 6k. Move-rounding determinism: unrounded inputs match re-simulating saved lastShot.move
  const rawAngle = 0.0041234;
  const rawPower = 0.8849123;
  const roundingState = createInitialPoolState(players);
  const roundRes = poolGame.validateAndApplyMove({
    state: roundingState,
    move: { angle: rawAngle, power: rawPower, cueBallPos: null },
    playerId: A,
    players,
  });
  check(roundRes.ok && Boolean(roundRes.nextState.lastShot), "unrounded shot move succeeds");
  if (roundRes.ok && roundRes.nextState.lastShot) {
    const shot = roundRes.nextState.lastShot;
    const replay = simulatePoolShot(shot.preBalls, shot.move.angle, shot.move.power, {
      recordFrames: true,
    });
    check(
      JSON.stringify(roundRes.nextState.balls) === JSON.stringify(replay.finalBalls),
      "unrounded move matches replay of saved normalizedMove bit-for-bit"
    );
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
