import type { MemberId } from "@/types/family";
import {
  COURSE_HEIGHT,
  COURSE_WIDTH,
  isPointInFairway,
  pointInRect,
  type HoleDef,
  type MovingObstacle,
  type Vec2,
} from "./miniGolfCourses";

export const BALL_RADIUS = 11;
export const CUP_RADIUS = 18;
export const MAX_STROKES_PER_HOLE = 6;

export const MIN_PUTT_SPEED = 65;
export const PUTT_SPEED_SPAN = 960;
export const POWER_EXPONENT = 1.45;
export const MAX_BALL_SPEED = 1180;
export const CUP_MAX_CAPTURE_SPEED = 420;

const DT = 1 / 240;
const MAX_STEPS = 3360; // 14s max simulated roll
const FRAME_STRIDE = 4; // 60fps recorded frames

const FAIRWAY_DECEL = 115;
const BRIDGE_DECEL = 135;
const ROUGH_DECEL = 265;
const SAND_DECEL = 490;
const STOP_SPEED = 5.0;
const LOW_SPEED_SETTLE_THRESHOLD = 26;
const LOW_SPEED_EXTRA_ACCEL = 115;

const RAIL_RESTITUTION = 0.78;
const MOVING_RESTITUTION = 0.86;
const BALL_RESTITUTION = 0.92;
const CUP_RIM_GRAVITY = 380;

const DROP_SUBSTEPS = 40; // ~167ms smooth spiral cup drop
const SPLASH_SUBSTEPS = 56; // ~233ms expanding water splash

/** Unit quaternion [w, x, y, z] storing a golf ball's 3D orientation. */
export type Quat = [number, number, number, number];

export const IDENTITY_QUAT: Quat = [1, 0, 0, 0];

export function normalizeQuat(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len < 1e-8) return [1, 0, 0, 0];
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function roundQuat(q: Quat): Quat {
  const n = normalizeQuat(q);
  return [
    Math.round(n[0] * 10000) / 10000,
    Math.round(n[1] * 10000) / 10000,
    Math.round(n[2] * 10000) / 10000,
    Math.round(n[3] * 10000) / 10000,
  ];
}

export function nlerpQuat(a: Quat, b: Quat, t: number): Quat {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  return normalizeQuat([
    a[0] + (sign * b[0] - a[0]) * t,
    a[1] + (sign * b[1] - a[1]) * t,
    a[2] + (sign * b[2] - a[2]) * t,
    a[3] + (sign * b[3] - a[3]) * t,
  ]);
}

export function rotateVecByQuat(
  q: Quat,
  vx: number,
  vy: number,
  vz: number
): [number, number, number] {
  const [w, qx, qy, qz] = q;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + w * tx + (qy * tz - qz * ty),
    vy + w * ty + (qz * tx - qx * tz),
    vz + w * tz + (qx * ty - qy * tx),
  ];
}

export function defaultGolfBallQuat(playerIndex: number): Quat {
  const angle = playerIndex === 0 ? 0.35 : -0.45;
  const half = angle * 0.5;
  return roundQuat([Math.cos(half), Math.sin(half), 0.15, 0]);
}

export function getGolfBallQuat(ball: { q?: Quat }, playerIndex = 0): Quat {
  if (
    ball.q &&
    Array.isArray(ball.q) &&
    ball.q.length === 4 &&
    ball.q.every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    return normalizeQuat(ball.q);
  }
  return defaultGolfBallQuat(playerIndex);
}

function integrateQuatInPlace(
  q: Quat,
  vx: number,
  vy: number,
  dt: number
): void {
  const speedSq = vx * vx + vy * vy;
  if (speedSq < 1e-8) return;
  const spd = Math.sqrt(speedSq);
  const half = (spd * dt) / (2 * BALL_RADIUS);
  const s = Math.sin(half);
  const dw = Math.cos(half);
  // Rolling axis perpendicular to velocity: ω = (-vy/R, vx/R, 0)
  const dx = (-vy / spd) * s;
  const dy = (vx / spd) * s;

  const qw = q[0];
  const qx = q[1];
  const qy = q[2];
  const qz = q[3];

  const nw = dw * qw - dx * qx - dy * qy;
  const nx = dw * qx + dx * qw + dy * qz;
  const ny = dw * qy - dx * qz + dy * qw;
  const nz = dw * qz + dx * qy - dy * qx;
  const len = Math.sqrt(nw * nw + nx * nx + ny * ny + nz * nz);
  if (len < 1e-8) {
    q[0] = 1;
    q[1] = 0;
    q[2] = 0;
    q[3] = 0;
    return;
  }
  const inv = 1 / len;
  q[0] = nw * inv;
  q[1] = nx * inv;
  q[2] = ny * inv;
  q[3] = nz * inv;
}

export interface GolfBallState {
  owner: MemberId;
  x: number;
  y: number;
  onCourse: boolean;
  holed: boolean;
  q?: Quat;
}

export interface GolfFrameBall {
  owner: MemberId;
  x: number;
  y: number;
  onCourse: boolean;
  holed: boolean;
  q: Quat;
  /** 0..1 while smoothly spiraling down into the cup well. */
  dropProgress?: number;
  /** 0..1 while splashing in a water hazard. */
  splashProgress?: number;
  speed: number;
}

export interface MiniGolfFrame {
  balls: GolfFrameBall[];
  /** Elapsed simulation seconds since launch (0 while aiming). */
  simTime: number;
}

export type MiniGolfSoundKind =
  | "putt"
  | "wall"
  | "bumper"
  | "ball"
  | "sand"
  | "water"
  | "cup";

export interface MiniGolfSoundEvent {
  frame: number;
  kind: MiniGolfSoundKind;
  intensity: number;
  x?: number;
  y?: number;
}

export interface MiniGolfSimResult {
  finalBalls: GolfBallState[];
  frames: MiniGolfFrame[];
  soundEvents: MiniGolfSoundEvent[];
  shooterHoled: boolean;
  shooterWaterHazard: boolean;
  opponentBumped: boolean;
  opponentHoledByBump: boolean;
  opponentWaterByBump: boolean;
  hitBumperCount: number;
}

export interface MiniGolfAimPreview {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  hitKind: "wall" | "bumper" | "ball" | "none";
  bounceEndX: number | null;
  bounceEndY: number | null;
  targetBallX: number | null;
  targetBallY: number | null;
  targetDeflectX: number | null;
  targetDeflectY: number | null;
}

export interface MovingSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  halfWidth: number;
  vx: number;
  vy: number;
  kind: "windmill" | "slider";
  cx?: number;
  cy?: number;
  omega?: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizePhase(phase: number): number {
  if (!Number.isFinite(phase)) return 0;
  return ((phase % 1) + 1) % 1;
}

export function normalizeLaunchTime(timeSec: number): number {
  if (!Number.isFinite(timeSec)) return 0;
  return ((timeSec % 1000) + 1000) % 1000;
}

export function evalObstaclePhase(
  launchTimeSec: number,
  speed: number,
  simTime: number
): number {
  return normalizePhase(speed * (launchTimeSec + simTime));
}

export function puttSpeedFromPower(power: number): number {
  const clamped = Math.max(0.04, Math.min(1, power));
  return MIN_PUTT_SPEED + PUTT_SPEED_SPAN * Math.pow(clamped, POWER_EXPONENT);
}

/**
 * Shared moving-obstacle capsule geometry used by BOTH 240Hz physics and Canvas renderer
 * so visual obstacles and hitboxes always match 100%.
 */
export function getMovingObstacleCapsules(
  obs: MovingObstacle,
  obsPhase: number
): MovingSegment[] {
  const p = normalizePhase(obsPhase);
  if (obs.kind === "windmill") {
    const baseAngle = p * Math.PI * 2;
    const omega = obs.speed * Math.PI * 2;
    const segs: MovingSegment[] = [];
    const count = Math.max(1, obs.blades);
    for (let i = 0; i < count; i++) {
      const a = baseAngle + (i * Math.PI) / count;
      const dx = Math.cos(a) * obs.bladeLength;
      const dy = Math.sin(a) * obs.bladeLength;
      segs.push({
        x1: obs.cx - dx,
        y1: obs.cy - dy,
        x2: obs.cx + dx,
        y2: obs.cy + dy,
        halfWidth: obs.bladeHalfWidth,
        vx: 0,
        vy: 0,
        kind: "windmill",
        cx: obs.cx,
        cy: obs.cy,
        omega,
      });
    }
    return segs;
  }

  // Sliding timber gate moving smoothly sinusoidally between (x1, y1) and (x2, y2)
  const angle = p * Math.PI * 2;
  const u = 0.5 - 0.5 * Math.cos(angle);
  const duDt = 0.5 * Math.sin(angle) * obs.speed * Math.PI * 2;
  const cx = obs.x1 + (obs.x2 - obs.x1) * u;
  const cy = obs.y1 + (obs.y2 - obs.y1) * u;
  const vx = (obs.x2 - obs.x1) * duDt;
  const vy = (obs.y2 - obs.y1) * duDt;
  const segHalf = Math.max(4, obs.halfW - obs.halfH);
  return [
    {
      x1: cx - segHalf,
      y1: cy,
      x2: cx + segHalf,
      y2: cy,
      halfWidth: obs.halfH,
      vx,
      vy,
      kind: "slider",
    },
  ];
}

function closestPointOnSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { x: number; y: number } {
  const sx = x2 - x1;
  const sy = y2 - y1;
  const lenSq = sx * sx + sy * sy;
  if (lenSq < 1e-8) return { x: x1, y: y1 };
  const t = Math.max(0, Math.min(1, ((px - x1) * sx + (py - y1) * sy) / lenSq));
  return { x: x1 + sx * t, y: y1 + sy * t };
}

function distToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const cp = closestPointOnSegment(px, py, x1, y1, x2, y2);
  return Math.hypot(px - cp.x, py - cp.y);
}

/** Finds a clear tee-mat spot for a ball that has not teed off yet on this hole. */
export function findFreeTeeSpot(
  hole: HoleDef,
  balls: readonly GolfBallState[],
  shooterId: MemberId
): Vec2 {
  const minBallDistSq = (BALL_RADIUS * 2 + 2) ** 2;
  const isClear = (cx: number, cy: number) => {
    if (!isPointInFairway(cx, cy, hole)) return false;
    for (const w of hole.walls) {
      if (distToSegment(cx, cy, w.x1, w.y1, w.x2, w.y2) < BALL_RADIUS + 4) {
        return false;
      }
    }
    for (const b of balls) {
      if (b.owner === shooterId || !b.onCourse || b.holed) continue;
      const dx = cx - b.x;
      const dy = cy - b.y;
      if (dx * dx + dy * dy < minBallDistSq) return false;
    }
    return true;
  };

  if (isClear(hole.tee.x, hole.tee.y)) {
    return { x: round2(hole.tee.x), y: round2(hole.tee.y) };
  }

  const offsets: [number, number][] = [];
  for (const dy of [0, 12, -12, 22, -22]) {
    for (const dx of [-26, 26, -16, 16, -36, 36, 0]) {
      offsets.push([dx, dy]);
    }
  }
  for (const [dx, dy] of offsets) {
    const cx = hole.tee.x + dx;
    const cy = hole.tee.y + dy;
    if (isClear(cx, cy)) return { x: round2(cx), y: round2(cy) };
  }
  return { x: round2(hole.tee.x), y: round2(hole.tee.y) };
}

function isPointInWater(x: number, y: number, hole: HoleDef): boolean {
  for (let i = 0; i < hole.bridgeZones.length; i++) {
    if (pointInRect(x, y, hole.bridgeZones[i])) return false;
  }
  for (let i = 0; i < hole.waterZones.length; i++) {
    if (pointInRect(x, y, hole.waterZones[i])) return true;
  }
  return false;
}

/** Finds a clear dry fairway spot near (targetX, targetY) for water respawn without overlapping other balls. */
function findFreeRespawnSpot(
  hole: HoleDef,
  targetX: number,
  targetY: number,
  occupiedBalls: readonly GolfBallState[]
): Vec2 {
  const minBallDistSq = (BALL_RADIUS * 2 + 2) ** 2;
  const isClearOfBalls = (cx: number, cy: number) => {
    for (let i = 0; i < occupiedBalls.length; i++) {
      const b = occupiedBalls[i];
      if (!b.onCourse || b.holed) continue;
      const dx = cx - b.x;
      const dy = cy - b.y;
      if (dx * dx + dy * dy < minBallDistSq) return false;
    }
    return true;
  };

  if (isClearOfBalls(targetX, targetY)) {
    return { x: round2(targetX), y: round2(targetY) };
  }

  const isValidSpot = (cx: number, cy: number) => {
    if (!isClearOfBalls(cx, cy)) return false;
    if (!isPointInFairway(cx, cy, hole)) return false;
    if (isPointInWater(cx, cy, hole)) return false;
    for (let i = 0; i < hole.walls.length; i++) {
      const w = hole.walls[i];
      if (distToSegment(cx, cy, w.x1, w.y1, w.x2, w.y2) < BALL_RADIUS + 1) {
        return false;
      }
    }
    for (let i = 0; i < hole.bumpers.length; i++) {
      const bmp = hole.bumpers[i];
      const dx = cx - bmp.x;
      const dy = cy - bmp.y;
      const minR = BALL_RADIUS + bmp.r + 1;
      if (dx * dx + dy * dy < minR * minR) return false;
    }
    return true;
  };

  const radii = [24, 32, 42, 54, 68];
  const angles = 16;
  for (let rIdx = 0; rIdx < radii.length; rIdx++) {
    const r = radii[rIdx];
    for (let aIdx = 0; aIdx < angles; aIdx++) {
      const a = (aIdx / angles) * Math.PI * 2;
      const cx = targetX + Math.cos(a) * r;
      const cy = targetY + Math.sin(a) * r;
      if (isValidSpot(cx, cy)) {
        return { x: round2(cx), y: round2(cy) };
      }
    }
  }

  return findFreeTeeSpot(hole, occupiedBalls, "");
}

interface SimGolfBall {
  owner: MemberId;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  q: Quat;
  onCourse: boolean;
  holed: boolean;
  wasOnCourse: boolean;
  preShotX: number;
  preShotY: number;
  preShotQ: Quat;
  inWater: boolean;
  inSandPrev: boolean;
  stuckSteps: number;
  dropStep: number;
  dropStartX: number;
  dropStartY: number;
  dropQ: Quat;
  splashStep: number;
  splashX: number;
  splashY: number;
}

export function simulateMiniGolfPutt(
  hole: HoleDef,
  initialBalls: readonly GolfBallState[],
  shooterId: MemberId,
  angle: number,
  power: number,
  launchPhase: number,
  options?: { recordFrames?: boolean }
): MiniGolfSimResult {
  const recordFrames = Boolean(options?.recordFrames);
  const clampedPower = Math.max(0.04, Math.min(1, power));
  const speed = puttSpeedFromPower(clampedPower);
  const basePhase = normalizeLaunchTime(launchPhase);

  const sim: SimGolfBall[] = initialBalls.map((b, idx) => {
    const startQ = getGolfBallQuat(b, idx);
    return {
      owner: b.owner,
      x: b.x,
      y: b.y,
      prevX: b.x,
      prevY: b.y,
      vx: 0,
      vy: 0,
      q: [startQ[0], startQ[1], startQ[2], startQ[3]],
      onCourse: b.onCourse,
      holed: b.holed,
      wasOnCourse: b.onCourse,
      preShotX: b.x,
      preShotY: b.y,
      preShotQ: [startQ[0], startQ[1], startQ[2], startQ[3]],
      inWater: false,
      inSandPrev: false,
      stuckSteps: 0,
      dropStep: b.holed ? DROP_SUBSTEPS : 0,
      dropStartX: b.x,
      dropStartY: b.y,
      dropQ: [startQ[0], startQ[1], startQ[2], startQ[3]],
      splashStep: SPLASH_SUBSTEPS,
      splashX: b.x,
      splashY: b.y,
    };
  });

  const shooter = sim.find((b) => b.owner === shooterId);
  if (shooter && !shooter.holed) {
    if (!shooter.onCourse) {
      const teeSpot = findFreeTeeSpot(hole, initialBalls, shooterId);
      shooter.x = teeSpot.x;
      shooter.y = teeSpot.y;
      shooter.onCourse = true;
      shooter.preShotX = teeSpot.x;
      shooter.preShotY = teeSpot.y;
      shooter.wasOnCourse = true;
    }
    shooter.vx = Math.cos(angle) * speed;
    shooter.vy = Math.sin(angle) * speed;
  }

  const frames: MiniGolfFrame[] = [];
  const soundEvents: MiniGolfSoundEvent[] = [];
  let frameIndex = 0;
  let shooterHoled = false;
  let shooterWaterHazard = false;
  let opponentBumped = false;
  let opponentHoledByBump = false;
  let opponentWaterByBump = false;
  let hitBumperCount = 0;

  if (recordFrames) {
    soundEvents.push({
      frame: 0,
      kind: "putt",
      intensity: Math.max(0.15, clampedPower),
      x: shooter?.x,
      y: shooter?.y,
    });
  }

  const pushSound = (
    kind: MiniGolfSoundKind,
    intensity: number,
    x?: number,
    y?: number
  ) => {
    if (!recordFrames) return;
    const clampedInt = Math.max(0.05, Math.min(1, intensity));
    const existing = soundEvents.find(
      (e) => e.frame === frameIndex && e.kind === kind
    );
    if (existing) {
      if (clampedInt > existing.intensity) existing.intensity = clampedInt;
    } else {
      soundEvents.push({ frame: frameIndex, kind, intensity: clampedInt, x, y });
    }
  };

  const snapshot = (simTime: number): MiniGolfFrame => ({
    simTime: Math.round(simTime * 10000) / 10000,
    balls: sim.map((b) => {
      if (b.inWater && b.splashStep < SPLASH_SUBSTEPS) {
        return {
          owner: b.owner,
          x: round2(b.splashX),
          y: round2(b.splashY),
          onCourse: true,
          holed: false,
          q: roundQuat(b.q),
          splashProgress: Math.round((b.splashStep / SPLASH_SUBSTEPS) * 1000) / 1000,
          speed: 0,
        };
      }
      if (b.holed && b.dropStep < DROP_SUBSTEPS) {
        const prog = b.dropStep / DROP_SUBSTEPS;
        const ease = 1 - (1 - prog) * (1 - prog);
        return {
          owner: b.owner,
          x: round2(b.dropStartX + (hole.cup.x - b.dropStartX) * ease),
          y: round2(b.dropStartY + (hole.cup.y - b.dropStartY) * ease),
          onCourse: true,
          holed: false,
          q: roundQuat(b.dropQ),
          dropProgress: Math.round(prog * 1000) / 1000,
          speed: 0,
        };
      }
      return {
        owner: b.owner,
        x: round2(b.x),
        y: round2(b.y),
        onCourse: b.onCourse,
        holed: b.holed || b.inWater,
        q: roundQuat(b.q),
        speed: Math.round(Math.hypot(b.vx, b.vy)),
      };
    }),
  });

  if (recordFrames) {
    frames.push(snapshot(0));
  }

  const diameter = BALL_RADIUS * 2;
  const diameterSq = diameter * diameter;
  const cupOuterR = CUP_RADIUS + BALL_RADIUS * 0.25;

  const isInWaterAt = (x: number, y: number): boolean => isPointInWater(x, y, hole);

  for (let step = 1; step <= MAX_STEPS; step++) {
    const simTime = step * DT;
    frameIndex = Math.ceil(step / FRAME_STRIDE);
    let anyActive = false;

    // 1. Precompute moving obstacle capsules once per substep
    const movingSegs: MovingSegment[] = [];
    for (let m = 0; m < hole.movingObstacles.length; m++) {
      const obs = hole.movingObstacles[m];
      const obsPhase = evalObstaclePhase(basePhase, obs.speed, simTime);
      const segs = getMovingObstacleCapsules(obs, obsPhase);
      for (let s = 0; s < segs.length; s++) movingSegs.push(segs[s]);
    }

    // 2. Advance positions, water & cup checks
    for (let i = 0; i < sim.length; i++) {
      const b = sim[i];
      if (!b.onCourse) continue;
      if (b.holed) {
        if (recordFrames && b.dropStep < DROP_SUBSTEPS) {
          b.dropStep += 1;
          integrateQuatInPlace(b.dropQ, b.vx * 0.45, b.vy * 0.45, DT);
          anyActive = true;
        }
        continue;
      }
      if (b.inWater) {
        if (recordFrames && b.splashStep < SPLASH_SUBSTEPS) {
          b.splashStep += 1;
          anyActive = true;
        }
        continue;
      }

      b.prevX = b.x;
      b.prevY = b.y;
      b.x += b.vx * DT;
      b.y += b.vy * DT;

      // Water hazard or out-of-bounds safety catch
      const escaped =
        b.x < -12 ||
        b.x > COURSE_WIDTH + 12 ||
        b.y < -12 ||
        b.y > COURSE_HEIGHT + 12;
      if (escaped || isInWaterAt(b.x, b.y)) {
        b.inWater = true;
        b.splashStep = 0;
        b.splashX = b.x;
        b.splashY = b.y;
        b.vx = 0;
        b.vy = 0;
        if (b.owner === shooterId) shooterWaterHazard = true;
        else opponentWaterByBump = true;
        pushSound("water", 0.9, b.x, b.y);
        if (recordFrames) anyActive = true;
        continue;
      }

      // Cup rim gravity & lip-out capture physics
      const cdx = hole.cup.x - b.x;
      const cdy = hole.cup.y - b.y;
      const cDist = Math.hypot(cdx, cdy);
      if (cDist < cupOuterR && cDist > 1e-4) {
        const pull = CUP_RIM_GRAVITY * (1 - cDist / cupOuterR) * DT;
        b.vx += (cdx / cDist) * pull;
        b.vy += (cdy / cDist) * pull;
      }
      const curSpeed = Math.hypot(b.vx, b.vy);
      const inEdgeCapture =
        cDist < CUP_RADIUS * 0.78 && curSpeed <= CUP_MAX_CAPTURE_SPEED;
      const inDeadCenterCapture =
        cDist < CUP_RADIUS * 0.55 && curSpeed <= CUP_MAX_CAPTURE_SPEED * 1.15;
      if (inEdgeCapture || inDeadCenterCapture) {
        b.holed = true;
        b.dropStep = 0;
        b.dropStartX = b.x;
        b.dropStartY = b.y;
        b.dropQ = [b.q[0], b.q[1], b.q[2], b.q[3]];
        b.x = hole.cup.x;
        b.y = hole.cup.y;
        if (b.owner === shooterId) shooterHoled = true;
        else opponentHoledByBump = true;
        pushSound("cup", 1.0, hole.cup.x, hole.cup.y);
        if (recordFrames) anyActive = true;
        continue;
      }
    }

    // 3. 2-pass wall, bumper, moving obstacle, and ball-to-ball collision resolution
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < sim.length; i++) {
        const b = sim[i];
        if (!b.onCourse || b.holed || b.inWater) continue;

        // Static walls
        for (let wIdx = 0; wIdx < hole.walls.length; wIdx++) {
          const w = hole.walls[wIdx];
          const cp = closestPointOnSegment(b.x, b.y, w.x1, w.y1, w.x2, w.y2);
          const dx = b.x - cp.x;
          const dy = b.y - cp.y;
          const dSq = dx * dx + dy * dy;
          if (dSq >= BALL_RADIUS * BALL_RADIUS || dSq < 1e-10) continue;
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          b.x = cp.x + nx * BALL_RADIUS;
          b.y = cp.y + ny * BALL_RADIUS;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            const impact = -vn;
            const e = w.kind === "bouncy" ? 1.12 : RAIL_RESTITUTION;
            b.vx -= (1 + e) * vn * nx;
            b.vy -= (1 + e) * vn * ny;
            if (pass === 0 && impact > 35) {
              pushSound("wall", Math.min(1, impact / 650), cp.x, cp.y);
            }
          }
        }

        // Rubber mushroom bumpers
        for (let bIdx = 0; bIdx < hole.bumpers.length; bIdx++) {
          const bmp = hole.bumpers[bIdx];
          const minR = BALL_RADIUS + bmp.r;
          const dx = b.x - bmp.x;
          const dy = b.y - bmp.y;
          const dSq = dx * dx + dy * dy;
          if (dSq >= minR * minR || dSq < 1e-10) continue;
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          b.x = bmp.x + nx * minR;
          b.y = bmp.y + ny * minR;
          const vn = b.vx * nx + b.vy * ny;
          if (vn < 0) {
            const impact = -vn;
            const e = bmp.restitution ?? 1.22;
            b.vx -= (1 + e) * vn * nx;
            b.vy -= (1 + e) * vn * ny;
            const spd = Math.hypot(b.vx, b.vy);
            if (spd > MAX_BALL_SPEED) {
              const scale = MAX_BALL_SPEED / spd;
              b.vx *= scale;
              b.vy *= scale;
            }
            if (pass === 0) {
              hitBumperCount += 1;
              pushSound("bumper", Math.min(1, Math.max(0.25, impact / 550)), bmp.x, bmp.y);
            }
          }
        }

        // Moving obstacles (windmill blades / sliding gate)
        for (let mIdx = 0; mIdx < movingSegs.length; mIdx++) {
          const seg = movingSegs[mIdx];
          const cp = closestPointOnSegment(b.x, b.y, seg.x1, seg.y1, seg.x2, seg.y2);
          const minR = BALL_RADIUS + seg.halfWidth;
          const dx = b.x - cp.x;
          const dy = b.y - cp.y;
          const dSq = dx * dx + dy * dy;
          if (dSq >= minR * minR || dSq < 1e-10) continue;
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          b.x = cp.x + nx * minR;
          b.y = cp.y + ny * minR;

          // Surface velocity at contact point
          let svx = seg.vx;
          let svy = seg.vy;
          if (seg.kind === "windmill" && seg.cx !== undefined && seg.cy !== undefined && seg.omega !== undefined) {
            const rx = cp.x - seg.cx;
            const ry = cp.y - seg.cy;
            svx = -seg.omega * ry;
            svy = seg.omega * rx;
          }

          const rvx = b.vx - svx;
          const rvy = b.vy - svy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const impact = -vn;
            b.vx -= (1 + MOVING_RESTITUTION) * vn * nx;
            b.vy -= (1 + MOVING_RESTITUTION) * vn * ny;
            const spd = Math.hypot(b.vx, b.vy);
            if (spd > MAX_BALL_SPEED) {
              const scale = MAX_BALL_SPEED / spd;
              b.vx *= scale;
              b.vy *= scale;
            }
            if (pass === 0 && impact > 35) {
              pushSound("wall", Math.min(1, impact / 600), cp.x, cp.y);
            }
          }
        }
      }

      // Pairwise elastic ball-to-ball bumping
      for (let i = 0; i < sim.length; i++) {
        const a = sim[i];
        if (!a.onCourse || a.holed || a.inWater) continue;
        for (let j = i + 1; j < sim.length; j++) {
          const b = sim[j];
          if (!b.onCourse || b.holed || b.inWater) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dSq = dx * dx + dy * dy;
          if (dSq >= diameterSq || dSq < 1e-10) continue;
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (diameter - d) * 0.505;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const vn = rvx * nx + rvy * ny;
          if (vn < 0) {
            const impact = -vn;
            const impulse = ((1 + BALL_RESTITUTION) * impact) / 2;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
            if (pass === 0) {
              opponentBumped = true;
              if (impact > 18) {
                pushSound("ball", Math.min(1, impact / 550), (a.x + b.x) / 2, (a.y + b.y) / 2);
              }
            }
          }
        }
      }
    }

    // 4. Multi-surface friction, slopes & 3D ball roll
    for (let i = 0; i < sim.length; i++) {
      const b = sim[i];
      if (!b.onCourse || b.holed || b.inWater) continue;

      let slopeAx = 0;
      let slopeAy = 0;
      for (let z = 0; z < hole.slopeZones.length; z++) {
        const sz = hole.slopeZones[z];
        if (pointInRect(b.x, b.y, sz)) {
          slopeAx += sz.ax;
          slopeAy += sz.ay;
        }
      }
      const slopeMag = Math.hypot(slopeAx, slopeAy);

      let inBridge = false;
      for (let z = 0; z < hole.bridgeZones.length; z++) {
        if (pointInRect(b.x, b.y, hole.bridgeZones[z])) {
          inBridge = true;
          break;
        }
      }
      let inSand = false;
      if (!inBridge) {
        for (let z = 0; z < hole.sandZones.length; z++) {
          if (pointInRect(b.x, b.y, hole.sandZones[z])) {
            inSand = true;
            break;
          }
        }
      }
      let inRough = false;
      if (!inBridge && !inSand) {
        for (let z = 0; z < hole.roughZones.length; z++) {
          if (pointInRect(b.x, b.y, hole.roughZones[z])) {
            inRough = true;
            break;
          }
        }
      }

      const surfaceDecel = inBridge
        ? BRIDGE_DECEL
        : inSand
          ? SAND_DECEL
          : inRough
            ? ROUGH_DECEL
            : FAIRWAY_DECEL;
      const slopeOvercomesFriction = slopeMag > surfaceDecel;

      // Skip already-stationary balls when static surface friction holds the slope
      if (b.vx === 0 && b.vy === 0 && !slopeOvercomesFriction) {
        continue;
      }

      b.vx += slopeAx * DT;
      b.vy += slopeAy * DT;

      const preSpd = Math.hypot(b.vx, b.vy);
      if (inSand && !b.inSandPrev && preSpd > 65) {
        pushSound("sand", Math.min(1, preSpd / 450), b.x, b.y);
      }
      b.inSandPrev = inSand;

      let decel = surfaceDecel;
      if (!slopeOvercomesFriction && preSpd < LOW_SPEED_SETTLE_THRESHOLD) {
        decel += LOW_SPEED_EXTRA_ACCEL * (1 - preSpd / LOW_SPEED_SETTLE_THRESHOLD);
      }

      if (preSpd <= STOP_SPEED && !slopeOvercomesFriction) {
        b.vx = 0;
        b.vy = 0;
      } else if (preSpd > 0) {
        const nextSpd = Math.max(0, preSpd - decel * DT);
        const ratio = nextSpd / preSpd;
        b.vx *= ratio;
        b.vy *= ratio;
      }

      if (slopeOvercomesFriction && Math.hypot(b.x - b.prevX, b.y - b.prevY) < 0.015) {
        b.stuckSteps += 1;
      } else {
        b.stuckSteps = 0;
      }

      // Hard clamp after steep-slope/decel ticks
      const postSpd = Math.hypot(b.vx, b.vy);
      if (postSpd > STOP_SPEED || (slopeOvercomesFriction && b.stuckSteps < 48)) {
        integrateQuatInPlace(b.q, b.vx, b.vy, DT);
        anyActive = true;
      } else {
        b.vx = 0;
        b.vy = 0;
      }
    }

    if (recordFrames && (step % FRAME_STRIDE === 0 || !anyActive)) {
      frames.push(snapshot(simTime));
    }

    if (!anyActive) break;
  }

  const finalBalls: GolfBallState[] = new Array(sim.length);
  const placedBalls: GolfBallState[] = [];
  for (let i = 0; i < sim.length; i++) {
    const b = sim[i];
    if (b.inWater) continue;
    const placed: GolfBallState = b.holed
      ? {
          owner: b.owner,
          x: hole.cup.x,
          y: hole.cup.y,
          onCourse: true,
          holed: true,
          q: roundQuat(b.q),
        }
      : {
          owner: b.owner,
          x: round2(b.x),
          y: round2(b.y),
          onCourse: b.onCourse,
          holed: false,
          q: roundQuat(b.q),
        };
    finalBalls[i] = placed;
    placedBalls.push(placed);
  }
  for (let i = 0; i < sim.length; i++) {
    const b = sim[i];
    if (!b.inWater) continue;
    const spot = b.wasOnCourse
      ? findFreeRespawnSpot(hole, b.preShotX, b.preShotY, placedBalls)
      : { x: round2(b.preShotX), y: round2(b.preShotY) };
    const placed: GolfBallState = {
      owner: b.owner,
      x: spot.x,
      y: spot.y,
      onCourse: b.wasOnCourse,
      holed: false,
      q: roundQuat(b.preShotQ),
    };
    finalBalls[i] = placed;
    placedBalls.push(placed);
  }

  return {
    finalBalls,
    frames,
    soundEvents,
    shooterHoled,
    shooterWaterHazard,
    opponentBumped,
    opponentHoledByBump,
    opponentWaterByBump,
    hitBumperCount,
  };
}

/* ---- Aim Preview Raycast (1st hit + bank reflection / bump direction) ---- */

export function computeMiniGolfAimPreview(
  hole: HoleDef,
  balls: readonly GolfBallState[],
  shooterId: MemberId,
  angle: number
): MiniGolfAimPreview {
  const shooter = balls.find((b) => b.owner === shooterId);
  const start =
    shooter && shooter.onCourse && !shooter.holed
      ? { x: shooter.x, y: shooter.y }
      : findFreeTeeSpot(hole, balls, shooterId);

  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const maxDist = 360;
  const stepSize = 3;

  let hitKind: MiniGolfAimPreview["hitKind"] = "none";
  let endX = start.x + dx * maxDist;
  let endY = start.y + dy * maxDist;
  let hitNx = 0;
  let hitNy = 0;
  let targetBallX: number | null = null;
  let targetBallY: number | null = null;
  let targetDeflectX: number | null = null;
  let targetDeflectY: number | null = null;

  const opponent = balls.find(
    (b) => b.owner !== shooterId && b.onCourse && !b.holed
  );

  for (let dist = stepSize; dist <= maxDist; dist += stepSize) {
    const px = start.x + dx * dist;
    const py = start.y + dy * dist;

    // 1. Check opponent ball hit
    if (opponent) {
      const bdx = opponent.x - px;
      const bdy = opponent.y - py;
      const bDist = Math.hypot(bdx, bdy);
      if (bDist <= BALL_RADIUS * 2) {
        const nx = bdx / (bDist || 1);
        const ny = bdy / (bDist || 1);
        hitKind = "ball";
        endX = px;
        endY = py;
        targetBallX = opponent.x;
        targetBallY = opponent.y;
        targetDeflectX = nx;
        targetDeflectY = ny;
        // Cue ball tangent deflection
        const dot = dx * nx + dy * ny;
        const tx = dx - dot * nx;
        const ty = dy - dot * ny;
        const tLen = Math.hypot(tx, ty);
        hitNx = tLen > 0.08 ? tx / tLen : 0;
        hitNy = tLen > 0.08 ? ty / tLen : 0;
        break;
      }
    }

    // 2. Check bumpers
    let hit = false;
    for (let i = 0; i < hole.bumpers.length; i++) {
      const bmp = hole.bumpers[i];
      const bdx = px - bmp.x;
      const bdy = py - bmp.y;
      const minR = BALL_RADIUS + bmp.r;
      if (bdx * bdx + bdy * bdy <= minR * minR) {
        const len = Math.hypot(bdx, bdy) || 1;
        hitKind = "bumper";
        endX = px;
        endY = py;
        hitNx = bdx / len;
        hitNy = bdy / len;
        hit = true;
        break;
      }
    }
    if (hit) break;

    // 3. Check static walls
    for (let i = 0; i < hole.walls.length; i++) {
      const w = hole.walls[i];
      const cp = closestPointOnSegment(px, py, w.x1, w.y1, w.x2, w.y2);
      const wdx = px - cp.x;
      const wdy = py - cp.y;
      const dSq = wdx * wdx + wdy * wdy;
      if (dSq <= BALL_RADIUS * BALL_RADIUS) {
        const len = Math.hypot(wdx, wdy) || 1;
        hitKind = "wall";
        endX = px;
        endY = py;
        hitNx = wdx / len;
        hitNy = wdy / len;
        hit = true;
        break;
      }
    }
    if (hit) break;
  }

  let bounceEndX: number | null = null;
  let bounceEndY: number | null = null;
  if (hitKind === "wall" || hitKind === "bumper") {
    const dot = dx * hitNx + dy * hitNy;
    const rx = dx - 2 * dot * hitNx;
    const ry = dy - 2 * dot * hitNy;
    const rLen = Math.hypot(rx, ry) || 1;
    bounceEndX = endX + (rx / rLen) * 115;
    bounceEndY = endY + (ry / rLen) * 115;
  } else if (hitKind === "ball" && (hitNx !== 0 || hitNy !== 0)) {
    bounceEndX = endX + hitNx * 52;
    bounceEndY = endY + hitNy * 52;
  }

  return {
    startX: start.x,
    startY: start.y,
    endX,
    endY,
    hitKind,
    bounceEndX,
    bounceEndY,
    targetBallX,
    targetBallY,
    targetDeflectX,
    targetDeflectY,
  };
}
