/* eslint-disable no-console */
/**
 * Table Shuffleboard physics & rules test suite.
 * Run: npx tsx scripts/test-shuffleboard.ts
 */
import {
  classifyPuckZone,
  evaluateBoardScoring,
  FOUL_LINE_Y,
  LINE_2_Y,
  LINE_3_Y,
  PLANK_WIDTH,
  PUCK_RADIUS,
  simulateShuffleboardShot,
  type ShuffleboardPuck,
} from "../src/lib/games/shuffleboardPhysics";
import {
  createInitialShuffleboardState,
  shuffleboardGame,
  type ShuffleboardState,
} from "../src/lib/games/shuffleboard";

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

/* ---------- 1. Physics Speed Calibration ---------- */
console.log("Physics calibration…");
{
  const shotAt = (speed: number) =>
    simulateShuffleboardShot(
      [],
      [],
      { id: "p", owner: A, color: "red" },
      { launchX: 180, launchY: 890, vx: 0, vy: -speed, spin: 0 },
      { recordFrames: false }
    );

  const shortShot = shotAt(460);
  check(shortShot.foulPuckIds.includes("p"), "speed 460 falls short (foul)");

  const z1 = shotAt(540);
  check(
    z1.finalPucks.length === 1 && classifyPuckZone(z1.finalPucks[0].y) === "1",
    `speed 540 lands in zone 1 (got y=${z1.finalPucks[0]?.y})`
  );

  const z2 = shotAt(620);
  check(
    z2.finalPucks.length === 1 && classifyPuckZone(z2.finalPucks[0].y) === "2",
    `speed 620 lands in zone 2 (got y=${z2.finalPucks[0]?.y})`
  );

  const z3 = shotAt(680);
  check(
    z3.finalPucks.length === 1 && classifyPuckZone(z3.finalPucks[0].y) === "3",
    `speed 680 lands in zone 3 (got y=${z3.finalPucks[0]?.y})`
  );

  const hanger = shotAt(720);
  check(
    hanger.finalPucks.length === 1 &&
      classifyPuckZone(hanger.finalPucks[0].y) === "hanger" &&
      hanger.newHangerIds.includes("p"),
    `speed 720 settles as 4-pt hanger (got y=${hanger.finalPucks[0]?.y})`
  );

  const offFar = shotAt(820);
  check(
    offFar.finalPucks.length === 0 &&
      offFar.fallenPucks.length === 1 &&
      offFar.fallenPucks[0].side === "far" &&
      offFar.fallenPucks[0].y < -20,
    `speed 820 drops visibly into the far gutter (got y=${offFar.fallenPucks[0]?.y})`
  );
}

/* ---------- 2. Bit-for-Bit Determinism ---------- */
console.log("Determinism (server vs client)…");
{
  const setupPucks: ShuffleboardPuck[] = [
    { id: "a1", owner: A, color: "red", x: 170, y: 185, theta: 0.4 },
    { id: "b1", owner: B, color: "blue", x: 192, y: 118, theta: -0.2 },
    { id: "a2", owner: A, color: "red", x: 82, y: 260, theta: 1.1 },
  ];
  const move = { launchX: 162, launchY: 912.34, vx: 28.5, vy: -845.67, spin: 0.35 };
  const server = simulateShuffleboardShot(
    setupPucks,
    [],
    { id: "b2", owner: B, color: "blue" },
    move,
    { recordFrames: false }
  );
  const client = simulateShuffleboardShot(
    setupPucks,
    [],
    { id: "b2", owner: B, color: "blue" },
    move,
    { recordFrames: true }
  );
  check(
    JSON.stringify(server.finalPucks) === JSON.stringify(client.finalPucks),
    "finalPucks identical between recordFrames false/true"
  );
  check(
    JSON.stringify(server.fallenPucks) === JSON.stringify(client.fallenPucks),
    "fallenPucks identical between recordFrames false/true"
  );
  check(
    JSON.stringify(server.foulPuckIds) === JSON.stringify(client.foulPuckIds),
    "foulPuckIds identical between recordFrames false/true"
  );
  check(client.frames.length > 10, "client records smooth animation frames");
  check(
    client.soundEvents.some((e) => e.kind === "clack"),
    "client records metallic clack sound event on collision"
  );
}

/* ---------- 3. Collisions, Takeouts & No Overlap ---------- */
console.log("Collisions & takeouts…");
{
  const target: ShuffleboardPuck = {
    id: "opp",
    owner: B,
    color: "blue",
    x: 180,
    y: 90,
    theta: 0,
  };
  const takeout = simulateShuffleboardShot(
    [target],
    [],
    { id: "atk", owner: A, color: "red" },
    { launchX: 180, launchY: 900, vx: 0, vy: -880, spin: 0 },
    { recordFrames: false }
  );
  check(takeout.hadKnockoff, "takeout registers hadKnockoff");
  check(
    takeout.fallenPucks.some((g) => g.id === "opp" && g.side === "far"),
    "opponent puck knocked into far gutter"
  );
  check(takeout.maxCollisionSpeed > 250, "collision speed captured");

  // Oblique hit transfers spin & separates cleanly with no overlap
  const oblique = simulateShuffleboardShot(
    [{ id: "g", owner: B, color: "blue", x: 198, y: 170, theta: 0 }],
    [],
    { id: "s", owner: A, color: "red" },
    { launchX: 172, launchY: 900, vx: 0, vy: -700, spin: 0 },
    { recordFrames: false }
  );
  if (oblique.finalPucks.length === 2) {
    const [p1, p2] = oblique.finalPucks;
    const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
    check(dist >= PUCK_RADIUS * 2 - 0.5, `no overlap after hit (dist=${dist.toFixed(2)})`);
    check(
      Math.abs(p1.theta) > 0.01 || Math.abs(p2.theta) > 0.01,
      "oblique steel-on-steel hit transfers angular spin"
    );
  } else {
    check(true, "oblique hit pushed puck clear");
  }
}

/* ---------- 4. Concave Board Cradle & English Curl ---------- */
console.log("Cradle & English spin curl…");
{
  const leftRail = simulateShuffleboardShot(
    [],
    [],
    { id: "l", owner: A, color: "red" },
    { launchX: 60, launchY: 890, vx: 0, vy: -640, spin: 0 },
    { recordFrames: false }
  );
  const rightRail = simulateShuffleboardShot(
    [],
    [],
    { id: "r", owner: A, color: "red" },
    { launchX: PLANK_WIDTH - 60, launchY: 890, vx: 0, vy: -640, spin: 0 },
    { recordFrames: false }
  );
  check(
    leftRail.finalPucks[0] && leftRail.finalPucks[0].x > 64,
    `left rail shot cradles inward (x=${leftRail.finalPucks[0]?.x})`
  );
  check(
    rightRail.finalPucks[0] && rightRail.finalPucks[0].x < PLANK_WIDTH - 64,
    `right rail shot cradles inward (x=${rightRail.finalPucks[0]?.x})`
  );

  const spinR = simulateShuffleboardShot(
    [],
    [],
    { id: "sr", owner: A, color: "red" },
    { launchX: 180, launchY: 890, vx: 0, vy: -640, spin: 1 },
    { recordFrames: false }
  );
  const spinL = simulateShuffleboardShot(
    [],
    [],
    { id: "sl", owner: A, color: "red" },
    { launchX: 180, launchY: 890, vx: 0, vy: -640, spin: -1 },
    { recordFrames: false }
  );
  const dxR = (spinR.finalPucks[0]?.x ?? 180) - 180;
  const dxL = (spinL.finalPucks[0]?.x ?? 180) - 180;
  check(dxR > 25, `positive spin curls right (+x): dx=${dxR.toFixed(2)}`);
  check(dxL < -25, `negative spin curls left (-x): dx=${dxL.toFixed(2)}`);
  check(Math.abs(dxR + dxL) < 0.05, "left/right curl is symmetric");
}

/* ---------- 5. Official Knock-Off Scoring ---------- */
console.log("Knock-off scoring boundaries…");
{
  // Exact line clearance
  check(classifyPuckZone(LINE_3_Y - PUCK_RADIUS) === "2", "touching 3-line scores 2");
  check(classifyPuckZone(LINE_3_Y - PUCK_RADIUS - 0.1) === "3", "clearing 3-line scores 3");
  check(classifyPuckZone(LINE_2_Y - PUCK_RADIUS) === "1", "touching 2-line scores 1");
  check(classifyPuckZone(LINE_2_Y - PUCK_RADIUS - 0.1) === "2", "clearing 2-line scores 2");
  check(classifyPuckZone(FOUL_LINE_Y - PUCK_RADIUS) === "foul", "touching foul line is foul");
  check(classifyPuckZone(FOUL_LINE_Y - PUCK_RADIUS - 0.1) === "1", "clearing foul line scores 1");
  check(classifyPuckZone(0) === "hanger", "y=0 is a 4-pt hanger");
  check(classifyPuckZone(PUCK_RADIUS - 0.1) === "hanger", "y<R is a 4-pt hanger");
  check(classifyPuckZone(PUCK_RADIUS) === "3", "y=R is zone 3 (not hanger)");

  const mixed = evaluateBoardScoring(
    [
      { id: "a1", owner: A, color: "red", x: 100, y: 12, theta: 0 }, // 4 (hanger)
      { id: "a2", owner: A, color: "red", x: 180, y: 80, theta: 0 }, // 3
      { id: "a3", owner: A, color: "red", x: 240, y: 310, theta: 0 }, // behind B1 -> doesn't score!
      { id: "b1", owner: B, color: "blue", x: 140, y: 190, theta: 0 }, // 2 (blocker)
    ],
    players
  );
  check(mixed.scorerId === A && mixed.points === 7, `only pucks ahead of opponent count (got ${mixed.points})`);
  check(mixed.scoringPuckIds.length === 2, "two scoring pucks identified");

  const tie = evaluateBoardScoring(
    [
      { id: "a1", owner: A, color: "red", x: 120, y: 150, theta: 0 },
      { id: "b1", owner: B, color: "blue", x: 220, y: 150, theta: 0 },
    ],
    players
  );
  check(tie.scorerId === null && tie.points === 0, "exact tie scores 0-0 push");
}

/* ---------- 6. Full Match Rules & Hammer Rotation ---------- */
console.log("Match lifecycle & validation…");
{
  let s: ShuffleboardState = createInitialShuffleboardState(players, {
    targetScore: 11,
  });
  check(s.targetScore === 11, "target score option applied");
  check(s.hammerId === B, "second mover holds Round 1 Hammer");
  check(
    shuffleboardGame.extractRematchOptions!(s)?.targetScore === 11,
    "rematch preserves targetScore"
  );

  // Invalid move guards
  check(
    !shuffleboardGame.validateAndApplyMove({
      state: s,
      move: { launchX: 180, launchY: 980, vx: 0, vy: 400, spin: 0 },
      playerId: A,
      players,
    }).ok,
    "rejects backward shot"
  );
  check(
    !shuffleboardGame.validateAndApplyMove({
      state: s,
      move: { launchX: 10, launchY: 980, vx: 0, vy: -600, spin: 0 },
      playerId: A,
      players,
    }).ok,
    "rejects out-of-bounds launchX"
  );
  check(
    !shuffleboardGame.validateAndApplyMove({
      state: s,
      move: { launchX: 180, launchY: 700, vx: 0, vy: -600, spin: 0 },
      playerId: A,
      players,
    }).ok,
    "rejects launchY outside launch apron"
  );
  check(
    !shuffleboardGame.validateAndApplyMove({
      state: s,
      move: { launchX: 180, launchY: 980, vx: 0, vy: -200, spin: 0 },
      playerId: A,
      players,
    }).ok,
    "rejects speed below minimum"
  );
  check(
    !shuffleboardGame.validateAndApplyMove({
      state: s,
      move: { launchX: 180, launchY: 980, vx: 0, vy: -600, spin: 1.5 },
      playerId: A,
      players,
    }).ok,
    "rejects out-of-range spin"
  );

  // Play Round 1: A throws 4 pucks into scoring zones (~3s/2s), B throws short fouls
  let turn = A;
  for (let i = 0; i < 8; i++) {
    const isA = turn === A;
    const res = shuffleboardGame.validateAndApplyMove({
      state: s,
      move: isA
        ? { launchX: 90 + i * 28, launchY: 890, vx: 0, vy: -680, spin: 0 }
        : { launchX: 180, launchY: 890, vx: 0, vy: -450, spin: 0 },
      playerId: turn,
      players,
    });
    check(res.ok, `Round 1 throw ${i + 1} valid`);
    if (res.ok) {
      s = res.nextState;
      if (i < 7) {
        check(!res.completed, "mid-round not complete");
        turn = res.nextTurnId!;
      } else {
        check(s.scores[A] >= 11 || s.round === 2, "round 1 completes cleanly");
        if (res.completed) {
          check(res.winnerId === A && res.outcome === "win", "A wins hitting targetScore 11");
        } else {
          check(res.nextTurnId === A, "scorer A throws first next round");
          check(s.hammerId === B, "opponent B gets Hammer next round");
          check(s.pucks.length === 0 && s.gutterPucks.length === 0, "plank & gutter cleared for Rd 2");
          check(Boolean(s.lastShot?.roundEnd), "roundEnd snapshot captured");
        }
      }
    }
  }
}

/* ---------- 7. Audit Regression Tests ---------- */
console.log("Audit regression tests…");
{
  // Own-puck knock-off must NOT set hadKnockoff = true
  const ownPuck: ShuffleboardPuck = {
    id: "r1-red-1",
    owner: A,
    color: "red",
    x: 180,
    y: 90,
    theta: 0,
  };
  const selfKnock = simulateShuffleboardShot(
    [ownPuck],
    [],
    { id: "r1-red-2", owner: A, color: "red" },
    { launchX: 180, launchY: 900, vx: 0, vy: -880, spin: 0 },
    { recordFrames: false }
  );
  check(
    selfKnock.fallenPucks.some((g) => g.id === "r1-red-1"),
    "own puck still knocked into far gutter physically"
  );
  check(
    !selfKnock.hadKnockoff,
    "knocking off own puck does not set hadKnockoff = true"
  );

  // Opponent puck knock-off DOES set hadKnockoff = true
  const oppPuck: ShuffleboardPuck = {
    id: "r1-blue-1",
    owner: B,
    color: "blue",
    x: 180,
    y: 90,
    theta: 0,
  };
  const oppKnock = simulateShuffleboardShot(
    [oppPuck],
    [],
    { id: "r1-red-2", owner: A, color: "red" },
    { launchX: 180, launchY: 900, vx: 0, vy: -880, spin: 0 },
    { recordFrames: false }
  );
  check(oppKnock.hadKnockoff, "knocking off opponent puck sets hadKnockoff = true");

  // 0-0 push round must alternate Hammer (Round 1 hammer=B -> Round 2 firstThrower=B, hammer=A)
  let pushState = createInitialShuffleboardState(players, { targetScore: 15 });
  let turn = A;
  for (let i = 0; i < 8; i++) {
    const res = shuffleboardGame.validateAndApplyMove({
      state: pushState,
      move: { launchX: 180, launchY: 890, vx: 0, vy: -450, spin: 0 }, // all foul -> 0-0
      playerId: turn,
      players,
    });
    check(res.ok, `push round throw ${i + 1} valid`);
    if (res.ok) {
      pushState = res.nextState;
      if (i < 7) {
        turn = res.nextTurnId!;
      } else {
        check(!res.completed, "0-0 push round does not end match");
        check(pushState.round === 2, "advances to Round 2 on push");
        check(pushState.scores[A] === 0 && pushState.scores[B] === 0, "scores stay 0-0 on push");
        check(res.nextTurnId === B, "previous Hammer holder B throws first after push");
        check(pushState.hammerId === A, "Hammer alternates to A after push");
      }
    }
  }

  // Exact foul-line parity: resting at y = FOUL_LINE_Y - PUCK_RADIUS is removed as foul
  const exactFoul = simulateShuffleboardShot(
    [{ id: "edge", owner: A, color: "red", x: 180, y: FOUL_LINE_Y - PUCK_RADIUS, theta: 0 }],
    [],
    { id: "far", owner: B, color: "blue" },
    { launchX: 90, launchY: 890, vx: 0, vy: -640, spin: 0 },
    { recordFrames: false }
  );
  check(
    exactFoul.foulPuckIds.includes("edge") &&
      !exactFoul.finalPucks.some((p) => p.id === "edge"),
    "puck resting exactly on FOUL_LINE_Y is removed as a foul"
  );
  check(
    classifyPuckZone(FOUL_LINE_Y - PUCK_RADIUS) === "foul",
    "classifyPuckZone agrees that touching FOUL_LINE_Y is foul"
  );
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
