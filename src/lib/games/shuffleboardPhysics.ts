import type { MemberId } from "@/types/family";

/* ---- Canonical Board Geometry (Regulation Proportions) ---- */
// Origin (0, 0) is top-left corner of the playable maple plank.
// Players shoot upward toward y = 0 (scoring end).
export const PLANK_WIDTH = 360;
export const PLANK_LENGTH = 1080;
export const PUCK_RADIUS = 22; // 44 / 360 = 12.2% of plank width

export const LINE_3_Y = 120; // puck.y + R < 120 -> 3 pts
export const LINE_2_Y = 250; // puck.y + R < 250 -> 2 pts
export const FOUL_LINE_Y = 420; // puck.y + R < 420 -> 1 pt (else foul/short)
export const LAUNCH_LINE_Y = 920;
export const LAUNCH_DEFAULT_Y = 985;
export const LAUNCH_MIN_Y = 865;
export const LAUNCH_MAX_Y = 1045;

// Recessed gutter & walnut cabinet dimensions (shared by solver + renderer)
export const GUTTER_SIDE = 44;
export const GUTTER_FAR = 60;
export const GUTTER_NEAR = 28;
export const CABINET_RAIL = 26;

export const TOTAL_TABLE_WIDTH =
  PLANK_WIDTH + GUTTER_SIDE * 2 + CABINET_RAIL * 2;
export const TOTAL_TABLE_HEIGHT =
  PLANK_LENGTH + GUTTER_FAR + GUTTER_NEAR + CABINET_RAIL * 2;

// Launch validation bounds
export const MIN_LAUNCH_SPEED = 320;
export const MAX_LAUNCH_SPEED = 1120;
export const MAX_LAUNCH_ANGLE = 0.72; // ~41 degrees off vertical

export type PuckColor = "red" | "blue";
export type PuckZone = "hanger" | "3" | "2" | "1" | "foul";
export type GutterSide = "left" | "right" | "far";

export interface ShuffleboardPuck {
  id: string;
  owner: MemberId;
  color: PuckColor;
  x: number;
  y: number;
  theta: number;
}

export interface GutterPuck {
  id: string;
  owner: MemberId;
  color: PuckColor;
  x: number;
  y: number;
  theta: number;
  side: GutterSide;
}

export interface ShuffleboardLaunchInput {
  launchX: number;
  launchY: number;
  vx: number;
  vy: number;
  /** Normalized English spin in [-1, 1]; positive = clockwise / right curl. */
  spin: number;
}

export interface ShuffleboardFramePuck {
  id: string;
  owner: MemberId;
  color: PuckColor;
  x: number;
  y: number;
  theta: number;
  speed: number;
  falling: boolean;
  fallProgress: number; // 0 on plank -> 1 settled in gutter
  tiltAngle: number; // exit direction angle (radians) for 3D gutter foreshortening
  overhang: number; // 0..1 fraction of puck radius extending off far hanger edge
}

export type ShuffleboardSoundKind = "clack" | "gutter" | "hanger";

export interface ShuffleboardSoundEvent {
  frame: number;
  kind: ShuffleboardSoundKind;
  intensity: number; // 0.05..1
}

export interface ShuffleboardBoardScoring {
  scorerId: MemberId | null;
  points: number;
  scoringPuckIds: string[];
  puckPoints: Record<string, number>;
  puckZones: Record<string, PuckZone>;
  hangerIds: string[];
  bestYByPlayer: Record<MemberId, number | null>;
}

export interface ShuffleboardSimulationResult {
  finalPucks: ShuffleboardPuck[];
  foulPuckIds: string[];
  fallenPucks: GutterPuck[];
  newHangerIds: string[];
  frames: ShuffleboardFramePuck[][];
  soundEvents: ShuffleboardSoundEvent[];
  maxCollisionSpeed: number;
  hadKnockoff: boolean;
}

/* ---- Deterministic 240Hz Physics Constants ---- */
const DT = 1 / 240;
const MAX_STEPS = 2880; // 12 seconds max simulated time
const FRAME_STRIDE = 4; // 60 fps recorded frames
const STOP_SPEED = 2.2;
const FALL_SUBSTEPS = 56; // ~233ms gutter tumble & settle

// Silicone-wax glide deceleration (Stribeck low-speed bite + subtle viscous drag)
// Calibrated from launchY = 890: ~460 foul, ~540 Z1, ~620 Z2, ~680 Z3, ~720 Hanger, ~820+ gutter
const MU_GLIDE = 224;
const STRIBECK_BOOST = 0.32;
const STRIBECK_SPEED = 120;
const VISCOUS_DRAG = 0.14;

// Subtle tournament concave board cradle (inward dish)
const CROWN_STRENGTH = 16;

// Spin / English curl
const MAX_OMEGA = 9.5; // rad/s at |spin| = 1
const SPIN_DECAY_RATE = 0.55; // 1/s
const CURL_COEFF = 7.2;

// Chamfered plank edge tipping lip (dramatic hanger teeters)
const EDGE_BEVEL = 2.5;
const EDGE_TIP_ACCEL = 260;

// Heavy chrome-steel puck collisions
const PUCK_RESTITUTION = 0.91;
const MU_COLLISION = 0.14;
// Effective I / (m R^2) for a weighted solid disc/ring hybrid
const INERTIA_FACTOR = 0.58;

// Gutter physics damping & bounce (Math.exp(-9.5 * DT) ≈ 0.961)
const GUTTER_DAMP = 0.961;
const GUTTER_WALL_RESTITUTION = 0.38;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Canonical rounding applied identically on server and client before simulation. */
export function normalizeShuffleboardMove(
  move: ShuffleboardLaunchInput
): ShuffleboardLaunchInput {
  return {
    launchX: round2(move.launchX),
    launchY: round2(move.launchY),
    vx: round2(move.vx),
    vy: round2(move.vy),
    spin: round3(clamp(move.spin, -1, 1)),
  };
}

export function classifyPuckZone(y: number): PuckZone {
  if (y >= 0 && y < PUCK_RADIUS) return "hanger";
  if (y + PUCK_RADIUS < LINE_3_Y) return "3";
  if (y + PUCK_RADIUS < LINE_2_Y) return "2";
  if (y + PUCK_RADIUS < FOUL_LINE_Y) return "1";
  return "foul";
}

export function zonePoints(zone: PuckZone): number {
  switch (zone) {
    case "hanger":
      return 4;
    case "3":
      return 3;
    case "2":
      return 2;
    case "1":
      return 1;
    default:
      return 0;
  }
}

export function computeOverhang(x: number, y: number): number {
  const farOver = y < PUCK_RADIUS ? (PUCK_RADIUS - y) / PUCK_RADIUS : 0;
  const leftOver = x < PUCK_RADIUS ? (PUCK_RADIUS - x) / PUCK_RADIUS : 0;
  const rightOver =
    x > PLANK_WIDTH - PUCK_RADIUS
      ? (x - (PLANK_WIDTH - PUCK_RADIUS)) / PUCK_RADIUS
      : 0;
  return clamp(Math.max(farOver, leftOver, rightOver), 0, 1);
}

export function evaluateBoardScoring(
  pucks: ShuffleboardPuck[],
  players: [MemberId, MemberId]
): ShuffleboardBoardScoring {
  const [p1, p2] = players;
  const puckPoints: Record<string, number> = {};
  const puckZones: Record<string, PuckZone> = {};
  const hangerIds: string[] = [];

  let best1: number | null = null;
  let best2: number | null = null;

  for (const p of pucks) {
    const zone = classifyPuckZone(p.y);
    const pts = zonePoints(zone);
    puckZones[p.id] = zone;
    puckPoints[p.id] = pts;
    if (zone === "hanger") hangerIds.push(p.id);
    if (zone === "foul") continue;

    if (p.owner === p1) {
      if (best1 === null || p.y < best1) best1 = p.y;
    } else if (p.owner === p2) {
      if (best2 === null || p.y < best2) best2 = p.y;
    }
  }

  let scorerId: MemberId | null = null;
  let opponentBestY: number | null = null;

  if (best1 !== null && best2 === null) {
    scorerId = p1;
    opponentBestY = null;
  } else if (best2 !== null && best1 === null) {
    scorerId = p2;
    opponentBestY = null;
  } else if (best1 !== null && best2 !== null) {
    if (Math.abs(best1 - best2) < 0.01) {
      scorerId = null;
    } else if (best1 < best2) {
      scorerId = p1;
      opponentBestY = best2;
    } else {
      scorerId = p2;
      opponentBestY = best1;
    }
  }

  const scoringPuckIds: string[] = [];
  let points = 0;

  if (scorerId) {
    for (const p of pucks) {
      if (p.owner !== scorerId) continue;
      if (puckZones[p.id] === "foul") continue;
      if (opponentBestY === null || p.y < opponentBestY - 0.01) {
        scoringPuckIds.push(p.id);
        points += puckPoints[p.id];
      }
    }
  }

  return {
    scorerId,
    points,
    scoringPuckIds,
    puckPoints,
    puckZones,
    hangerIds,
    bestYByPlayer: {
      [p1]: best1,
      [p2]: best2,
    },
  };
}

interface SimPuck {
  id: string;
  owner: MemberId;
  color: PuckColor;
  x: number;
  y: number;
  vx: number;
  vy: number;
  theta: number;
  omega: number;
  falling: boolean;
  fallStep: number;
  gutterSide: GutterSide;
  tiltAngle: number;
  /** Gutter pucks already resting before this shot (fixed obstacles inside trough). */
  preSettledGutter: boolean;
}

function getGutterBounds(side: GutterSide): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const gutterR = PUCK_RADIUS * 0.72;
  if (side === "left") {
    return {
      minX: -GUTTER_SIDE + gutterR,
      maxX: -PUCK_RADIUS * 0.48,
      minY: -GUTTER_FAR + gutterR,
      maxY: PLANK_LENGTH + GUTTER_NEAR - gutterR,
    };
  }
  if (side === "right") {
    return {
      minX: PLANK_WIDTH + PUCK_RADIUS * 0.48,
      maxX: PLANK_WIDTH + GUTTER_SIDE - gutterR,
      minY: -GUTTER_FAR + gutterR,
      maxY: PLANK_LENGTH + GUTTER_NEAR - gutterR,
    };
  }
  // Far end gutter (spans full width including corners)
  return {
    minX: -GUTTER_SIDE + gutterR,
    maxX: PLANK_WIDTH + GUTTER_SIDE - gutterR,
    minY: -GUTTER_FAR + gutterR,
    maxY: -PUCK_RADIUS * 0.56,
  };
}

/** Deterministic 240Hz silicone-wax, cradle, curl, collision, hanger & gutter simulation. */
export function simulateShuffleboardShot(
  existingPucks: ShuffleboardPuck[],
  existingGutterPucks: GutterPuck[],
  newPuck: { id: string; owner: MemberId; color: PuckColor },
  rawMove: ShuffleboardLaunchInput,
  options?: { recordFrames?: boolean }
): ShuffleboardSimulationResult {
  const recordFrames = Boolean(options?.recordFrames);
  const move = normalizeShuffleboardMove(rawMove);

  const prevHangerIds = new Set<string>();
  for (const p of existingPucks) {
    if (p.y >= 0 && p.y < PUCK_RADIUS) {
      prevHangerIds.add(p.id);
    }
  }

  const sim: SimPuck[] = [];

  for (const p of existingPucks) {
    sim.push({
      id: p.id,
      owner: p.owner,
      color: p.color,
      x: p.x,
      y: p.y,
      vx: 0,
      vy: 0,
      theta: p.theta,
      omega: 0,
      falling: false,
      fallStep: 0,
      gutterSide: "far",
      tiltAngle: -Math.PI / 2,
      preSettledGutter: false,
    });
  }

  for (const g of existingGutterPucks) {
    sim.push({
      id: g.id,
      owner: g.owner,
      color: g.color,
      x: g.x,
      y: g.y,
      vx: 0,
      vy: 0,
      theta: g.theta,
      omega: 0,
      falling: true,
      fallStep: FALL_SUBSTEPS,
      gutterSide: g.side,
      tiltAngle:
        g.side === "left" ? Math.PI : g.side === "right" ? 0 : -Math.PI / 2,
      preSettledGutter: true,
    });
  }

  sim.push({
    id: newPuck.id,
    owner: newPuck.owner,
    color: newPuck.color,
    x: move.launchX,
    y: move.launchY,
    vx: move.vx,
    vy: move.vy,
    theta: 0,
    omega: move.spin * MAX_OMEGA,
    falling: false,
    fallStep: 0,
    gutterSide: "far",
    tiltAngle: -Math.PI / 2,
    preSettledGutter: false,
  });

  const frames: ShuffleboardFramePuck[][] = [];
  const soundEvents: ShuffleboardSoundEvent[] = [];
  let frameIndex = 0;
  let maxCollisionSpeed = 0;
  let hadKnockoff = false;

  const pushSound = (kind: ShuffleboardSoundKind, intensity: number) => {
    if (!recordFrames) return;
    const clampedInt = clamp(intensity, 0.05, 1);
    const existing = soundEvents.find(
      (e) => e.frame === frameIndex && e.kind === kind
    );
    if (existing) {
      if (clampedInt > existing.intensity) existing.intensity = clampedInt;
    } else {
      soundEvents.push({ frame: frameIndex, kind, intensity: clampedInt });
    }
  };

  const snapshot = (): ShuffleboardFramePuck[] =>
    sim.map((p) => {
      const fallProgress = p.falling
        ? round3(clamp(p.fallStep / FALL_SUBSTEPS, 0, 1))
        : 0;
      const speed = p.falling ? 0 : Math.hypot(p.vx, p.vy);
      return {
        id: p.id,
        owner: p.owner,
        color: p.color,
        x: round2(p.x),
        y: round2(p.y),
        theta: round4(p.theta),
        speed: round2(speed),
        falling: p.falling,
        fallProgress,
        tiltAngle: round3(p.tiltAngle),
        overhang: p.falling ? 0 : round3(computeOverhang(p.x, p.y)),
      };
    });

  if (recordFrames) {
    frames.push(snapshot());
  }

  const diameter = PUCK_RADIUS * 2;
  const diameterSq = diameter * diameter;
  const gutterMinDist = PUCK_RADIUS * 1.56;
  const gutterMinDistSq = gutterMinDist * gutterMinDist;
  const spinDecayStep = Math.exp(-SPIN_DECAY_RATE * DT);

  for (let step = 1; step <= MAX_STEPS; step++) {
    frameIndex = Math.ceil(step / FRAME_STRIDE);
    let anyActive = false;

    // 1. Integrate forces & positions for all plank pucks and falling gutter pucks
    for (let i = 0; i < sim.length; i++) {
      const p = sim[i];

      if (p.falling) {
        if (p.preSettledGutter || p.fallStep >= FALL_SUBSTEPS) continue;

        anyActive = true;
        p.fallStep += 1;

        // Strong padded-leather trough damping
        p.vx *= GUTTER_DAMP;
        p.vy *= GUTTER_DAMP;
        p.omega *= 0.86;
        p.x += p.vx * DT;
        p.y += p.vy * DT;
        p.theta += p.omega * DT;

        // Enforce outer cabinet walls immediately; enforce inner plank-edge lip
        // only after puck clears the chamfer (fallStep >= 18), then clamp on settle.
        const bounds = getGutterBounds(p.gutterSide);
        const enforceInner = p.fallStep >= 18;
        if (p.gutterSide === "left") {
          if (p.x < bounds.minX) {
            p.x = bounds.minX;
            if (p.vx < 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          } else if (enforceInner && p.x > bounds.maxX) {
            p.x = bounds.maxX;
            if (p.vx > 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          }
          if (p.y < bounds.minY) {
            p.y = bounds.minY;
            if (p.vy < 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          } else if (p.y > bounds.maxY) {
            p.y = bounds.maxY;
            if (p.vy > 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          }
        } else if (p.gutterSide === "right") {
          if (enforceInner && p.x < bounds.minX) {
            p.x = bounds.minX;
            if (p.vx < 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          } else if (p.x > bounds.maxX) {
            p.x = bounds.maxX;
            if (p.vx > 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          }
          if (p.y < bounds.minY) {
            p.y = bounds.minY;
            if (p.vy < 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          } else if (p.y > bounds.maxY) {
            p.y = bounds.maxY;
            if (p.vy > 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          }
        } else {
          if (p.x < bounds.minX) {
            p.x = bounds.minX;
            if (p.vx < 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          } else if (p.x > bounds.maxX) {
            p.x = bounds.maxX;
            if (p.vx > 0) p.vx = -p.vx * GUTTER_WALL_RESTITUTION;
          }
          if (p.y < bounds.minY) {
            p.y = bounds.minY;
            if (p.vy < 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          } else if (enforceInner && p.y > bounds.maxY) {
            p.y = bounds.maxY;
            if (p.vy > 0) p.vy = -p.vy * GUTTER_WALL_RESTITUTION;
          }
        }

        // Soft separation from other fallen pucks inside the gutter so they rest naturally
        for (let j = 0; j < sim.length; j++) {
          if (i === j || !sim[j].falling) continue;
          const q = sim[j];
          const dx = p.x - q.x;
          const dy = p.y - q.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < gutterMinDistSq && dSq > 1e-6) {
            const d = Math.sqrt(dSq);
            const push = (gutterMinDist - d) * (q.preSettledGutter ? 0.5 : 0.35);
            const nx = dx / d;
            const ny = dy / d;
            p.x = clamp(
              p.x + nx * push,
              enforceInner ? bounds.minX : Math.min(bounds.minX, p.x),
              enforceInner ? bounds.maxX : Math.max(bounds.maxX, p.x)
            );
            p.y = clamp(
              p.y + ny * push,
              enforceInner ? bounds.minY : Math.min(bounds.minY, p.y),
              enforceInner ? bounds.maxY : Math.max(bounds.maxY, p.y)
            );
            const vn = p.vx * nx + p.vy * ny;
            if (vn < 0) {
              p.vx -= 1.2 * vn * nx;
              p.vy -= 1.2 * vn * ny;
            }
          }
        }

        if (p.fallStep === FALL_SUBSTEPS) {
          p.x = clamp(p.x, bounds.minX, bounds.maxX);
          p.y = clamp(p.y, bounds.minY, bounds.maxY);
        }

        // Subtle secondary trough settle sound mid-fall
        if (p.fallStep === 20) {
          pushSound("gutter", 0.32);
        }
        continue;
      }

      // Plank-supported puck dynamics
      const speed = Math.hypot(p.vx, p.vy);
      let ax = 0;
      let ay = 0;

      // (a) Silicone-wax glide friction (Stribeck low-speed bite + viscous drag)
      if (speed > 0.01) {
        const dragAccel =
          MU_GLIDE * (1 + STRIBECK_BOOST * Math.exp(-speed / STRIBECK_SPEED)) +
          VISCOUS_DRAG * speed;
        const ux = p.vx / speed;
        const uy = p.vy / speed;
        ax -= ux * dragAccel;
        ay -= uy * dragAccel;

        // (b) Subtle tournament concave board cradle (stronger near scoring end)
        const cradleFade = clamp((speed - 18) / 80, 0, 1);
        const u = (p.x - PLANK_WIDTH * 0.5) / (PLANK_WIDTH * 0.5);
        const farWeight =
          0.85 + 0.35 * clamp((PLANK_LENGTH - p.y) / PLANK_LENGTH, 0, 1);
        ax += -CROWN_STRENGTH * farWeight * u * (1 + 0.35 * u * u) * cradleFade;

        // (c) Spin / English curl (perpendicular to motion, bites strongest late-glide)
        // Right vector of (ux, uy) is (-uy, ux): for up (0, -1), gives (+1, 0) = RIGHT!
        const curlAccel =
          CURL_COEFF *
          p.omega *
          Math.min(1, speed / 240) *
          (1 - 0.32 * Math.min(1, speed / 900));
        ax += -uy * curlAccel;
        ay += ux * curlAccel;
      }

      // (d) Chamfered edge-lip tipping (dramatic hanger teeters)
      let onEdgeLip = false;
      if (p.y < EDGE_BEVEL) {
        onEdgeLip = true;
        ay -= EDGE_TIP_ACCEL * (1 - Math.max(0, p.y) / EDGE_BEVEL);
      }
      if (p.x < EDGE_BEVEL) {
        onEdgeLip = true;
        ax -= EDGE_TIP_ACCEL * (1 - Math.max(0, p.x) / EDGE_BEVEL);
      } else if (p.x > PLANK_WIDTH - EDGE_BEVEL) {
        onEdgeLip = true;
        ax +=
          EDGE_TIP_ACCEL *
          (1 - Math.max(0, PLANK_WIDTH - p.x) / EDGE_BEVEL);
      }

      const prevVx = p.vx;
      const prevVy = p.vy;
      p.vx += ax * DT;
      p.vy += ay * DT;

      // Prevent friction from reversing velocity past zero when not on tipping lip
      const nextSpeed = Math.hypot(p.vx, p.vy);
      if (!onEdgeLip) {
        const dotPrev = p.vx * prevVx + p.vy * prevVy;
        if (nextSpeed <= STOP_SPEED || (speed > 0.01 && dotPrev <= 0)) {
          p.vx = 0;
          p.vy = 0;
          p.omega = 0;
        }
      }

      p.x += p.vx * DT;
      p.y += p.vy * DT;
      p.theta += p.omega * DT;
      p.omega *= spinDecayStep;

      if (Math.hypot(p.vx, p.vy) > 0.01 || onEdgeLip) {
        anyActive = true;
      }

      // (e) Check if center of mass crossed plank boundary -> tumble into recessed gutter!
      if (p.x < 0 || p.x > PLANK_WIDTH || p.y < 0 || p.y > PLANK_LENGTH) {
        p.falling = true;
        p.fallStep = 0;
        if (p.owner !== newPuck.owner) hadKnockoff = true;

        const exitSpeed = Math.hypot(p.vx, p.vy);
        if (p.y < 0) {
          p.gutterSide = "far";
          p.tiltAngle = Math.atan2(p.vy || -1, p.vx);
          p.vy = Math.min(-210, Math.max(-420, p.vy * 0.65));
          p.vx = clamp(p.vx * 0.5, -180, 180);
        } else if (p.x < 0) {
          p.gutterSide = "left";
          p.tiltAngle = Math.atan2(p.vy, p.vx || -1);
          p.vx = Math.min(-180, Math.max(-320, p.vx * 0.6));
          p.vy = clamp(p.vy * 0.48, -260, 260);
        } else if (p.x > PLANK_WIDTH) {
          p.gutterSide = "right";
          p.tiltAngle = Math.atan2(p.vy, p.vx || 1);
          p.vx = Math.max(180, Math.min(320, p.vx * 0.6));
          p.vy = clamp(p.vy * 0.48, -260, 260);
        } else {
          // Rare near-edge rebound back past baseline -> drop to nearest side gutter
          p.gutterSide = p.x < PLANK_WIDTH / 2 ? "left" : "right";
          p.tiltAngle = p.gutterSide === "left" ? Math.PI : 0;
          p.x =
            p.gutterSide === "left"
              ? -PUCK_RADIUS * 0.6
              : PLANK_WIDTH + PUCK_RADIUS * 0.6;
          p.y = PLANK_LENGTH - PUCK_RADIUS;
          p.vx = 0;
          p.vy = 0;
        }

        pushSound("gutter", clamp(exitSpeed / 520, 0.28, 1));
        anyActive = true;
      }
    }

    // 2. Pairwise chrome-steel collisions (2 solver passes for crisp clusters & takeouts)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < sim.length; i++) {
        const a = sim[i];
        if (a.falling) continue;
        for (let j = i + 1; j < sim.length; j++) {
          const b = sim[j];
          if (b.falling) continue;

          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const distSq = dx * dx + dy * dy;
          if (distSq >= diameterSq || distSq < 1e-10) continue;

          const dist = Math.sqrt(distSq);
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (diameter - dist) * 0.505;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          // Tangent vector (rotated +90 deg from normal)
          const tx = -ny;
          const ty = nx;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const impact = -vn;
            const jn = ((1 + PUCK_RESTITUTION) * impact) / 2;
            a.vx -= jn * nx;
            a.vy -= jn * ny;
            b.vx += jn * nx;
            b.vy += jn * ny;

            // Relative tangential velocity at contact point (includes angular spin!)
            const vt =
              rvx * tx + rvy * ty - PUCK_RADIUS * (a.omega + b.omega);
            const effMassInv = 2 + 2 / INERTIA_FACTOR;
            const maxJt = MU_COLLISION * jn;
            const jt = clamp(-vt / effMassInv, -maxJt, maxJt);

            a.vx -= jt * tx;
            a.vy -= jt * ty;
            b.vx += jt * tx;
            b.vy += jt * ty;

            const dOmega = (jt / (PUCK_RADIUS * INERTIA_FACTOR));
            a.omega -= dOmega;
            b.omega -= dOmega;

            anyActive = true;
            if (pass === 0) {
              if (impact > maxCollisionSpeed) maxCollisionSpeed = impact;
              if (impact > 16) {
                pushSound("clack", clamp(impact / 620, 0.12, 1));
              }
            }
          }
        }
      }
    }

    if (recordFrames && (step % FRAME_STRIDE === 0 || !anyActive)) {
      frames.push(snapshot());
    }

    if (!anyActive) {
      break;
    }
  }

  // Classify resting plank pucks vs short/foul pucks
  const finalPucks: ShuffleboardPuck[] = [];
  const foulPuckIds: string[] = [];
  const fallenPucks: GutterPuck[] = [];
  const newHangerIds: string[] = [];

  for (const p of sim) {
    if (p.falling) {
      fallenPucks.push({
        id: p.id,
        owner: p.owner,
        color: p.color,
        x: round2(p.x),
        y: round2(p.y),
        theta: round4(p.theta),
        side: p.gutterSide,
      });
      continue;
    }

    if (p.y + PUCK_RADIUS >= FOUL_LINE_Y) {
      foulPuckIds.push(p.id);
      continue;
    }

    if (p.y >= 0 && p.y < PUCK_RADIUS && !prevHangerIds.has(p.id)) {
      newHangerIds.push(p.id);
    }

    finalPucks.push({
      id: p.id,
      owner: p.owner,
      color: p.color,
      x: round2(p.x),
      y: round2(p.y),
      theta: round4(p.theta),
    });
  }

  if (recordFrames && newHangerIds.length > 0) {
    frameIndex = Math.max(0, frames.length - 1);
    pushSound("hanger", 0.9);
  }

  return {
    finalPucks,
    foulPuckIds,
    fallenPucks,
    newHangerIds,
    frames,
    soundEvents,
    maxCollisionSpeed: round2(maxCollisionSpeed),
    hadKnockoff,
  };
}
