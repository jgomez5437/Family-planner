/* eslint-disable no-console */
/**
 * Mini Golf physics, 9-hole course integrity, determinism & rules test suite.
 * Run: npx tsx scripts/test-mini-golf.ts
 */
import {
  COURSE_HEIGHT,
  COURSE_WIDTH,
  isPointInFairway,
  MINI_GOLF_HOLES,
  pointInRect,
} from "../src/lib/games/miniGolfCourses";
import {
  BALL_RADIUS,
  computeMiniGolfAimPreview,
  CUP_RADIUS,
  MAX_STROKES_PER_HOLE,
  simulateMiniGolfPutt,
  type GolfBallState,
} from "../src/lib/games/miniGolfPhysics";
import {
  createInitialMiniGolfState,
  formatGolfScoreTerm,
  miniGolfGame,
  type MiniGolfState,
} from "../src/lib/games/miniGolf";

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

const A = "alice";
const B = "bob";
const players: [string, string] = [A, B];

function makePair(
  a: Partial<GolfBallState>,
  b: Partial<GolfBallState>
): GolfBallState[] {
  return [
    { owner: A, x: 300, y: 780, onCourse: true, holed: false, q: [1, 0, 0, 0], ...a },
    { owner: B, x: 300, y: 780, onCourse: false, holed: false, q: [1, 0, 0, 0], ...b },
  ];
}

/* ---------- 1. All 9 Holes Geometry & Watertight Integrity ---------- */
console.log("Course geometry & watertight containment (9 holes)…");
{
  check(MINI_GOLF_HOLES.length === 9, "course defines exactly 9 holes");
  for (const hole of MINI_GOLF_HOLES) {
    check(
      isPointInFairway(hole.tee.x, hole.tee.y, hole),
      `Hole ${hole.number} tee is strictly inside fairway`
    );
    check(
      isPointInFairway(hole.cup.x, hole.cup.y, hole),
      `Hole ${hole.number} cup is strictly inside fairway`
    );
    const cupInWater =
      hole.waterZones.some((z) => pointInRect(hole.cup.x, hole.cup.y, z)) &&
      !hole.bridgeZones.some((z) => pointInRect(hole.cup.x, hole.cup.y, z));
    check(!cupInWater, `Hole ${hole.number} cup is dry (not in water)`);
    for (const bmp of hole.bumpers) {
      check(
        Math.hypot(bmp.x - hole.tee.x, bmp.y - hole.tee.y) > bmp.r + BALL_RADIUS + 8,
        `Hole ${hole.number} bumper clear of tee`
      );
      check(
        Math.hypot(bmp.x - hole.cup.x, bmp.y - hole.cup.y) > bmp.r + CUP_RADIUS + 8,
        `Hole ${hole.number} bumper clear of cup`
      );
    }

    // Fire 12-direction full-power putts from tee to verify watertight walls & finite outputs
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2;
      const res = simulateMiniGolfPutt(
        hole,
        makePair({ x: hole.tee.x, y: hole.tee.y, onCourse: false }, { onCourse: false }),
        A,
        ang,
        1.0,
        0.15,
        { recordFrames: false }
      );
      const ba = res.finalBalls.find((b) => b.owner === A)!;
      check(
        Number.isFinite(ba.x) && Number.isFinite(ba.y),
        `Hole ${hole.number} dir ${k}: finite position`
      );
      check(
        ba.x >= 0 && ba.x <= COURSE_WIDTH && ba.y >= 0 && ba.y <= COURSE_HEIGHT,
        `Hole ${hole.number} dir ${k}: stayed inside course bounds (${ba.x}, ${ba.y})`
      );
      check(
        ba.holed || res.shooterWaterHazard || isPointInFairway(ba.x, ba.y, hole),
        `Hole ${hole.number} dir ${k}: resting ball inside fairway or holed/water (${ba.x}, ${ba.y})`
      );
    }
  }
}

/* ---------- 2. Bit-for-Bit Determinism & Immutability ---------- */
console.log("Determinism (server vs client) & immutability…");
{
  const scenarios: { name: string; holeIdx: number; balls: GolfBallState[]; angle: number; power: number; phase: number }[] = [
    { name: "Hole 1 bank shot", holeIdx: 0, balls: makePair({ x: 300, y: 775 }, {}), angle: -Math.PI / 2 + 0.35, power: 0.72, phase: 0 },
    { name: "Hole 3 bumpers", holeIdx: 2, balls: makePair({ x: 300, y: 780 }, { x: 280, y: 600, onCourse: true }), angle: -Math.PI / 2 - 0.14, power: 0.85, phase: 0 },
    { name: "Hole 4 ridge slope", holeIdx: 3, balls: makePair({ x: 300, y: 785 }, {}), angle: -Math.PI / 2, power: 0.62, phase: 0 },
    { name: "Hole 5 windmill", holeIdx: 4, balls: makePair({ x: 300, y: 785 }, {}), angle: -Math.PI / 2, power: 0.78, phase: 0.18 },
    { name: "Hole 6 water & bridge", holeIdx: 5, balls: makePair({ x: 300, y: 785 }, {}), angle: -Math.PI / 2 - 0.25, power: 0.7, phase: 0 },
    { name: "Hole 8 drawbridge", holeIdx: 7, balls: makePair({ x: 300, y: 785 }, {}), angle: -Math.PI / 2, power: 0.75, phase: 0.42 },
  ];

  for (const s of scenarios) {
    const hole = MINI_GOLF_HOLES[s.holeIdx];
    const before = JSON.stringify(s.balls);
    const server = simulateMiniGolfPutt(hole, s.balls, A, s.angle, s.power, s.phase, { recordFrames: false });
    const client = simulateMiniGolfPutt(hole, s.balls, A, s.angle, s.power, s.phase, { recordFrames: true });
    check(JSON.stringify(s.balls) === before, `${s.name}: input balls not mutated`);
    check(
      JSON.stringify(server.finalBalls) === JSON.stringify(client.finalBalls),
      `${s.name}: finalBalls identical between recordFrames false/true`
    );
    check(
      server.shooterHoled === client.shooterHoled &&
        server.shooterWaterHazard === client.shooterWaterHazard &&
        server.opponentBumped === client.opponentBumped &&
        server.opponentHoledByBump === client.opponentHoledByBump &&
        server.opponentWaterByBump === client.opponentWaterByBump,
      `${s.name}: outcome flags identical`
    );
  }
}

/* ---------- 3. Physics Calibration ---------- */
console.log("Physics calibration (slopes, sand, water, cup lip-out, bumping, moving obstacles)…");
{
  const h1 = MINI_GOLF_HOLES[0];
  const h4 = MINI_GOLF_HOLES[3];
  const h5 = MINI_GOLF_HOLES[4];
  const h6 = MINI_GOLF_HOLES[5];
  const h8 = MINI_GOLF_HOLES[7];

  // Sand bunker decelerates faster than fairway turf
  const fairwayRoll = simulateMiniGolfPutt(
    h1,
    makePair({ x: 300, y: 600 }, {}),
    A,
    -Math.PI / 2,
    0.35,
    0,
    { recordFrames: false }
  );
  const sandRoll = simulateMiniGolfPutt(
    h1,
    makePair({ x: 180, y: 520 }, {}),
    A,
    -Math.PI / 2,
    0.35,
    0,
    { recordFrames: false }
  );
  const fwDist = 600 - fairwayRoll.finalBalls[0].y;
  const sandDist = 520 - sandRoll.finalBalls[0].y;
  check(
    sandDist < fwDist * 0.6,
    `sand slows ball sharply vs fairway (sand=${sandDist.toFixed(1)}, fairway=${fwDist.toFixed(1)})`
  );

  // Uphill slope pushes soft putt back down
  const uphill = simulateMiniGolfPutt(
    h4,
    makePair({ x: 300, y: 670 }, {}),
    A,
    -Math.PI / 2,
    0.26,
    0,
    { recordFrames: false }
  );
  check(
    uphill.finalBalls[0].y > 600,
    `under-hit uphill putt rolls back down off ridge (final y=${uphill.finalBalls[0].y})`
  );

  // Gentle center putt drops cleanly into cup
  const softDrop = simulateMiniGolfPutt(
    h1,
    makePair({ x: 300, y: 290 }, {}),
    A,
    -Math.PI / 2,
    0.22,
    0,
    { recordFrames: false }
  );
  check(softDrop.shooterHoled, "gentle center putt captures cleanly in cup");

  // High-speed rocket putt skips/lips out past cup on the fast pass instead of getting vacuumed in
  const rocketLipOut = simulateMiniGolfPutt(
    h1,
    makePair({ x: 300 + 13, y: 280 }, {}),
    A,
    -Math.PI / 2,
    1.0,
    0,
    { recordFrames: true }
  );
  const passedCupOnFastPass = rocketLipOut.frames.some(
    (f) => f.balls[0].y < 185 && !f.balls[0].holed
  );
  check(
    passedCupOnFastPass,
    "off-center rocket putt at 100% power skips/lips out past cup on fast pass"
  );

  // Water hazard resets shooter to pre-shot lie
  const splash = simulateMiniGolfPutt(
    h6,
    makePair({ x: 180, y: 640 }, {}),
    A,
    -Math.PI / 2,
    0.45,
    0,
    { recordFrames: false }
  );
  check(
    splash.shooterWaterHazard &&
      splash.finalBalls[0].x === 180 &&
      splash.finalBalls[0].y === 640 &&
      !splash.finalBalls[0].holed,
    "water hazard triggers splash and resets ball to pre-shot lie"
  );

  // Ball-to-ball bump transfers momentum elastically
  const bump = simulateMiniGolfPutt(
    h1,
    makePair({ x: 300, y: 640 }, { x: 300, y: 540, onCourse: true }),
    A,
    -Math.PI / 2,
    0.35,
    0,
    { recordFrames: false }
  );
  check(
    bump.opponentBumped && bump.finalBalls[1].y < 520,
    `ball-to-ball bump moves opponent ball forward (opp y=${bump.finalBalls[1].y})`
  );

  // Bumping opponent right into the cup holes them out!
  const bumpCup = simulateMiniGolfPutt(
    h1,
    makePair({ x: 300, y: 310 }, { x: 300, y: 255, onCourse: true }),
    A,
    -Math.PI / 2,
    0.25,
    0,
    { recordFrames: false }
  );
  check(
    bumpCup.opponentBumped && bumpCup.opponentHoledByBump && bumpCup.finalBalls[1].holed,
    "bumping opponent into cup holes them out"
  );

  // Bumping opponent into water resets opponent with zero shooter penalty
  const bumpWater = simulateMiniGolfPutt(
    h6,
    makePair({ x: 180, y: 675 }, { x: 180, y: 600, onCourse: true }),
    A,
    -Math.PI / 2,
    0.35,
    0,
    { recordFrames: false }
  );
  const bumpSep = Math.hypot(
    bumpWater.finalBalls[0].x - bumpWater.finalBalls[1].x,
    bumpWater.finalBalls[0].y - bumpWater.finalBalls[1].y
  );
  check(
    bumpWater.opponentBumped &&
      bumpWater.opponentWaterByBump &&
      !bumpWater.shooterWaterHazard &&
      isPointInFairway(bumpWater.finalBalls[1].x, bumpWater.finalBalls[1].y, h6) &&
      Math.hypot(bumpWater.finalBalls[1].x - 180, bumpWater.finalBalls[1].y - 600) <= 32 &&
      bumpSep >= BALL_RADIUS * 2,
    `bumping opponent into water resets opponent near lie without overlap (sep=${bumpSep.toFixed(1)}, b=(${bumpWater.finalBalls[1].x},${bumpWater.finalBalls[1].y}))`
  );

  // Moving obstacles: different launch times produce distinct outcomes on Hole 5 & 8
  const wmPhaseA = simulateMiniGolfPutt(h5, makePair({ x: 300, y: 600 }, {}), A, -Math.PI / 2, 0.55, 0.0, { recordFrames: false });
  const wmPhaseB = simulateMiniGolfPutt(h5, makePair({ x: 300, y: 600 }, {}), A, -Math.PI / 2, 0.55, 0.55, { recordFrames: false });
  check(
    JSON.stringify(wmPhaseA.finalBalls) !== JSON.stringify(wmPhaseB.finalBalls),
    "Hole 5 windmill outcome depends deterministically on launchTime"
  );

  const slOpen = simulateMiniGolfPutt(h8, makePair({ x: 300, y: 620 }, {}), A, -Math.PI / 2, 0.55, 0.0, { recordFrames: false });
  const slClosed = simulateMiniGolfPutt(h8, makePair({ x: 300, y: 620 }, {}), A, -Math.PI / 2, 0.55, 0.9, { recordFrames: false });
  check(
    JSON.stringify(slOpen.finalBalls) !== JSON.stringify(slClosed.finalBalls),
    "Hole 8 sliding gate outcome depends deterministically on launchTime"
  );

  // Aim preview detects wall bounce & opponent ball bump
  const wallPreview = computeMiniGolfAimPreview(h1, makePair({ x: 300, y: 500 }, {}), A, -Math.PI / 4);
  check(
    wallPreview.hitKind === "wall" && wallPreview.bounceEndX !== null,
    "aim preview computes wall bank reflection"
  );
  const ballPreview = computeMiniGolfAimPreview(
    h1,
    makePair({ x: 300, y: 550 }, { x: 300, y: 450, onCourse: true }),
    A,
    -Math.PI / 2
  );
  check(
    ballPreview.hitKind === "ball" && ballPreview.targetDeflectY !== null,
    "aim preview detects opponent ball for bump shots"
  );

  // Performance check
  simulateMiniGolfPutt(h5, makePair({ x: 300, y: 785 }, {}), A, -Math.PI / 2, 0.9, 0.1, { recordFrames: true });
  const t0 = performance.now();
  simulateMiniGolfPutt(MINI_GOLF_HOLES[8], makePair({ x: 295, y: 800 }, { x: 300, y: 520, onCourse: true }), A, -Math.PI / 2, 0.95, 0.0, { recordFrames: true });
  const ms = performance.now() - t0;
  console.log(`  Hole 9 complex putt: ${ms.toFixed(2)}ms`);
  check(ms < 25, `Hole 9 simulation computes in <25ms (got ${ms.toFixed(2)}ms)`);
}

/* ---------- 4. Match Lifecycle, Honors, Stroke Cap & Scoring ---------- */
console.log("Match lifecycle, honors, stroke cap, water penalty & rounding…");
{
  check(formatGolfScoreTerm(1, 3) === "Hole-in-One!", "term for 1 stroke is Hole-in-One!");
  check(formatGolfScoreTerm(2, 3) === "Birdie!", "term for -1 is Birdie!");
  check(formatGolfScoreTerm(3, 3) === "Par", "term for E is Par");

  const s3 = createInitialMiniGolfState(players, { totalHoles: 3 });
  check(s3.totalHoles === 3 && s3.holeIndex === 0, "3-hole initialization");
  check(miniGolfGame.extractRematchOptions?.(s3)?.totalHoles === 3, "extractRematchOptions preserves totalHoles");

  const s9 = createInitialMiniGolfState(players, { totalHoles: 9 });
  check(s9.totalHoles === 9, "9-hole initialization");

  // Water penalty adds +2 strokes total on Hole 6
  const waterState: MiniGolfState = {
    ...createInitialMiniGolfState(players, { totalHoles: 3 }),
    holeIndex: 5,
    balls: makePair({ x: 180, y: 640 }, { x: 440, y: 640, onCourse: true }),
  };
  const waterRes = miniGolfGame.validateAndApplyMove({
    state: waterState,
    move: { angle: -Math.PI / 2, power: 0.45, launchPhase: 0 },
    playerId: A,
    players,
  });
  check(
    waterRes.ok &&
      waterRes.nextState.holeStrokes[A] === 2 &&
      waterRes.nextState.totalStrokes[A] === 2 &&
      waterRes.nextState.lastShot?.waterHazard,
    "water hazard charges 1 stroke + 1 penalty = 2 strokes"
  );

  // Max-6 stroke cap ends player's hole cleanly
  const capState: MiniGolfState = {
    ...createInitialMiniGolfState(players, { totalHoles: 3 }),
    holeStrokes: { [A]: MAX_STROKES_PER_HOLE - 1, [B]: 0 },
    totalStrokes: { [A]: MAX_STROKES_PER_HOLE - 1, [B]: 0 },
    balls: makePair({ x: 300, y: 760 }, { x: 300, y: 760, onCourse: false }),
  };
  const capRes = miniGolfGame.validateAndApplyMove({
    state: capState,
    move: { angle: 0, power: 0.1 },
    playerId: A,
    players,
  });
  check(
    capRes.ok &&
      capRes.nextState.holeStrokes[A] === MAX_STROKES_PER_HOLE &&
      capRes.nextState.balls.find((b) => b.owner === A)?.holed &&
      capRes.nextTurnId === B,
    "max-6 stroke cap marks player holed and passes turn"
  );

  // Full 3-hole completion & exact-tie draw
  let tieState = createInitialMiniGolfState(players, { totalHoles: 3 });
  for (let h = 0; h < 3; h++) {
    const hole = MINI_GOLF_HOLES[h];
    // Put both players close to cup so each sinks in 1 putt (tie on every hole!)
    tieState = {
      ...tieState,
      holeIndex: h,
      balls: makePair(
        { x: hole.cup.x, y: hole.cup.y + 42, onCourse: true },
        { x: hole.cup.x, y: hole.cup.y + 82, onCourse: true }
      ),
    };
    const rA = miniGolfGame.validateAndApplyMove({
      state: tieState,
      move: { angle: -Math.PI / 2, power: 0.18 },
      playerId: A,
      players,
    });
    check(rA.ok, `tie hole ${h + 1} A putt valid`);
    if (!rA.ok) break;
    tieState = rA.nextState;

    const rB = miniGolfGame.validateAndApplyMove({
      state: tieState,
      move: { angle: -Math.PI / 2, power: 0.2 },
      playerId: B,
      players,
    });
    check(rB.ok, `tie hole ${h + 1} B putt valid`);
    if (!rB.ok) break;
    tieState = rB.nextState;

    if (h === 2) {
      check(rB.completed && rB.outcome === "draw" && rB.winnerId === null, "exact tie completes match as draw");
    } else {
      check(!rB.completed && rB.nextState.holeIndex === h + 1, `advances cleanly to hole ${h + 2}`);
    }
  }

  // Unrounded move normalization matches replay of saved lastShot.move bit-for-bit
  const rawState = createInitialMiniGolfState(players, { totalHoles: 3 });
  const rawRes = miniGolfGame.validateAndApplyMove({
    state: rawState,
    move: { angle: -1.48273619, power: 0.6738492, launchPhase: 0.3141592 },
    playerId: A,
    players,
  });
  check(rawRes.ok && Boolean(rawRes.nextState.lastShot), "unrounded putt succeeds");
  if (rawRes.ok && rawRes.nextState.lastShot) {
    const ls = rawRes.nextState.lastShot;
    const replay = simulateMiniGolfPutt(
      MINI_GOLF_HOLES[ls.holeIndex],
      ls.preBalls,
      ls.by,
      ls.move.angle,
      ls.move.power,
      ls.move.launchPhase,
      { recordFrames: true }
    );
    check(
      JSON.stringify(rawRes.nextState.balls) === JSON.stringify(replay.finalBalls),
      "unrounded putt matches replay of normalizedMove bit-for-bit"
    );
  }

  /* ---------- 5. Regression Tests (Slope Hang, Water Respawn Overlap, Honors) ---------- */
  console.log("Regression checks (gentle slope settlement, respawn overlap, honors)…");
  {
    const gentleSlopes: { label: string; holeIdx: number; x: number; y: number }[] = [
      { label: "Hole 8 green slope (ax=-65)", holeIdx: 7, x: 300, y: 210 },
      { label: "Hole 7 canyon slope (ax=75)", holeIdx: 6, x: 260, y: 475 },
      { label: "Hole 9 lower slope (ax=70)", holeIdx: 8, x: 280, y: 725 },
      { label: "Hole 4 backstop slope (ay=115)", holeIdx: 3, x: 300, y: 135 },
    ];
    for (const s of gentleSlopes) {
      const hole = MINI_GOLF_HOLES[s.holeIdx];
      const res = simulateMiniGolfPutt(
        hole,
        makePair({ x: s.x, y: s.y, onCourse: true }, { onCourse: false }),
        A,
        0,
        0.08,
        0,
        { recordFrames: true }
      );
      check(
        res.frames.length < 300,
        `${s.label}: settles quickly without 14s hang (frames=${res.frames.length})`
      );
    }

    // Water respawn when opponent ends on shooter's pre-shot spot
    const h6 = MINI_GOLF_HOLES[5];
    const bumpAndSplash = simulateMiniGolfPutt(
      h6,
      makePair({ x: 180, y: 650, onCourse: true }, { x: 180, y: 590, onCourse: true }),
      A,
      -Math.PI / 2,
      0.45,
      0,
      { recordFrames: false }
    );
    // Direct test: shooter starts at (180, 620) aimed into water, opponent sits right on (180, 620) after bump?
    // Even cleaner: simulate bumping opponent from (180, 580) into water while A rests, or force exact preShot overlap:
    const overlapTest = simulateMiniGolfPutt(
      h6,
      makePair({ x: 180, y: 620, onCourse: true }, { x: 180, y: 620, onCourse: true }),
      A,
      -Math.PI / 2,
      0.45,
      0,
      { recordFrames: false }
    );
    const oa = overlapTest.finalBalls.find((b) => b.owner === A)!;
    const ob = overlapTest.finalBalls.find((b) => b.owner === B)!;
    const sep = Math.hypot(oa.x - ob.x, oa.y - ob.y);
    check(
      overlapTest.shooterWaterHazard &&
        !ob.holed &&
        isPointInFairway(oa.x, oa.y, h6) &&
        !(h6.waterZones.some((z) => pointInRect(oa.x, oa.y, z)) &&
          !h6.bridgeZones.some((z) => pointInRect(oa.x, oa.y, z))) &&
        sep >= BALL_RADIUS * 2,
      `water respawn avoids overlapping opponent ball (sep=${sep.toFixed(1)}, a=(${oa.x},${oa.y}), b=(${ob.x},${ob.y}))`
    );
    // Keep unused warning away by asserting sanity on bumpAndSplash too
    check(
      bumpAndSplash.opponentWaterByBump || bumpAndSplash.shooterWaterHazard,
      "Hole 6 Lagoon water hazard triggers cleanly"
    );

    // Honors transfer to hole winner (B beats A on Hole 1), then persist on tie (Hole 2)
    const h1 = MINI_GOLF_HOLES[0];
    let honorsState: MiniGolfState = {
      ...createInitialMiniGolfState(players, { totalHoles: 3 }),
      honorsId: A,
      balls: makePair(
        { x: h1.cup.x, y: h1.cup.y + 180, onCourse: true },
        { x: h1.cup.x, y: h1.cup.y + 42, onCourse: true }
      ),
    };
    // A misses (1 stroke), B sinks (1 stroke), A sinks (2 strokes) -> B wins Hole 1
    const m1 = miniGolfGame.validateAndApplyMove({
      state: honorsState,
      move: { angle: Math.PI / 2, power: 0.1 },
      playerId: A,
      players,
    });
    check(m1.ok, "honors test move 1 valid");
    if (m1.ok) {
      honorsState = m1.nextState;
      const m2 = miniGolfGame.validateAndApplyMove({
        state: honorsState,
        move: { angle: -Math.PI / 2, power: 0.18 },
        playerId: B,
        players,
      });
      check(m2.ok, "honors test move 2 valid");
      if (m2.ok) {
        honorsState = {
          ...m2.nextState,
          balls: m2.nextState.balls.map((b) =>
            b.owner === A ? { ...b, x: h1.cup.x, y: h1.cup.y + 42 } : b
          ),
        };
        const m3 = miniGolfGame.validateAndApplyMove({
          state: honorsState,
          move: { angle: -Math.PI / 2, power: 0.18 },
          playerId: A,
          players,
        });
        check(
          m3.ok && m3.nextState.honorsId === B && m3.nextTurnId === B,
          "hole winner (B) receives honors on next hole"
        );
        if (m3.ok) {
          // Now tie Hole 2 -> honors stay with B
          const h2 = MINI_GOLF_HOLES[1];
          let tieH2: MiniGolfState = {
            ...m3.nextState,
            balls: makePair(
              { x: h2.cup.x, y: h2.cup.y + 42, onCourse: true },
              { x: h2.cup.x, y: h2.cup.y + 42, onCourse: true }
            ),
          };
          const t1 = miniGolfGame.validateAndApplyMove({
            state: tieH2,
            move: { angle: -Math.PI / 2, power: 0.18 },
            playerId: B,
            players,
          });
          if (t1.ok) {
            tieH2 = t1.nextState;
            const t2 = miniGolfGame.validateAndApplyMove({
              state: tieH2,
              move: { angle: -Math.PI / 2, power: 0.18 },
              playerId: A,
              players,
            });
            check(
              t2.ok && t2.nextState.honorsId === B && t2.nextTurnId === B,
              "honors persist with B after tied hole"
            );
          }
        }
      }
    }
  }
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
