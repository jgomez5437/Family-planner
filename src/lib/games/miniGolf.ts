import type { MemberId } from "@/types/family";
import type { GameDefinition, MoveValidationResult } from "./types";
import { getHoleByIndex, MINI_GOLF_HOLES } from "./miniGolfCourses";
import {
  defaultGolfBallQuat,
  MAX_STROKES_PER_HOLE,
  normalizeLaunchTime,
  simulateMiniGolfPutt,
  type GolfBallState,
} from "./miniGolfPhysics";

export type MiniGolfCourseLength = 3 | 6 | 9;

export const DEFAULT_MINI_GOLF_HOLES: MiniGolfCourseLength = 6;

export const MINI_GOLF_LENGTH_OPTIONS: readonly {
  holes: MiniGolfCourseLength;
  label: string;
  subtitle: string;
}[] = [
  { holes: 3, label: "3 Holes", subtitle: "Quick match" },
  { holes: 6, label: "6 Holes", subtitle: "Classic course" },
  { holes: 9, label: "9 Holes", subtitle: "Full championship" },
];

export interface MiniGolfMove {
  angle: number;
  power: number;
  launchPhase?: number;
}

export interface MiniGolfHoleResult {
  holeNumber: number;
  holeName: string;
  par: number;
  strokes: Record<MemberId, number>;
  winnerId: MemberId | null;
}

export interface MiniGolfLastShot {
  seq: number;
  by: MemberId;
  holeIndex: number;
  holeNumber: number;
  move: { angle: number; power: number; launchPhase: number };
  preBalls: GolfBallState[];
  preHoleStrokes: Record<MemberId, number>;
  preTotalStrokes: Record<MemberId, number>;
  summary: string;
  waterHazard: boolean;
  holed: boolean;
  bumpedOpponent: boolean;
  opponentHoledByBump: boolean;
  opponentWaterByBump: boolean;
  holeEnd: MiniGolfHoleResult | null;
}

export interface MiniGolfState extends Record<string, unknown> {
  totalHoles: MiniGolfCourseLength;
  holeIndex: number;
  balls: GolfBallState[];
  holeStrokes: Record<MemberId, number>;
  totalStrokes: Record<MemberId, number>;
  honorsId: MemberId;
  holeHistory: MiniGolfHoleResult[];
  shotCount: number;
  lastShot: MiniGolfLastShot | null;
}

function makeTeeBalls(players: [MemberId, MemberId], holeIndex: number): GolfBallState[] {
  const hole = getHoleByIndex(holeIndex);
  return [
    {
      owner: players[0],
      x: hole.tee.x,
      y: hole.tee.y,
      onCourse: false,
      holed: false,
      q: defaultGolfBallQuat(0),
    },
    {
      owner: players[1],
      x: hole.tee.x,
      y: hole.tee.y,
      onCourse: false,
      holed: false,
      q: defaultGolfBallQuat(1),
    },
  ];
}

export function formatMiniGolfSettings(state: MiniGolfState): string {
  return `${state.totalHoles} Holes`;
}

export function formatGolfScoreTerm(strokes: number, par: number): string {
  if (strokes === 1) return "Hole-in-One!";
  const diff = strokes - par;
  if (diff <= -3) return "Albatross!";
  if (diff === -2) return "Eagle!";
  if (diff === -1) return "Birdie!";
  if (diff === 0) return "Par";
  if (diff === 1) return "Bogey";
  if (diff === 2) return "Double Bogey";
  return `+${diff}`;
}

export function formatRelativePar(strokes: number, par: number): string {
  const diff = strokes - par;
  if (diff === 0) return "E";
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function getParThroughHoles(holeCount: number): number {
  let sum = 0;
  const count = Math.max(0, Math.min(MINI_GOLF_HOLES.length, holeCount));
  for (let i = 0; i < count; i++) {
    sum += MINI_GOLF_HOLES[i].par;
  }
  return sum;
}

function parseTotalHoles(raw: unknown): MiniGolfCourseLength {
  if (raw === 3 || raw === 6 || raw === 9) return raw;
  return DEFAULT_MINI_GOLF_HOLES;
}

export function createInitialMiniGolfState(
  players: [MemberId, MemberId],
  options?: Record<string, unknown>
): MiniGolfState {
  const [p1, p2] = players;
  const totalHoles = parseTotalHoles(options?.totalHoles);
  return {
    totalHoles,
    holeIndex: 0,
    balls: makeTeeBalls(players, 0),
    holeStrokes: { [p1]: 0, [p2]: 0 },
    totalStrokes: { [p1]: 0, [p2]: 0 },
    honorsId: p1,
    holeHistory: [],
    shotCount: 0,
    lastShot: null,
  };
}

export function isMiniGolfState(
  raw: Record<string, unknown> | null | undefined
): raw is MiniGolfState {
  return Boolean(
    raw &&
      typeof raw.totalHoles === "number" &&
      typeof raw.holeIndex === "number" &&
      Array.isArray(raw.balls) &&
      raw.balls.length === 2 &&
      raw.holeStrokes &&
      raw.totalStrokes
  );
}

export const miniGolfGame: GameDefinition<MiniGolfState, MiniGolfMove> = {
  id: "mini_golf",
  name: "Mini Golf",
  shortDescription: "9-hole resort course with slopes, bumpers, windmills & ball bumps.",
  rulesSummary:
    "Lowest total strokes wins! Pull back like a slingshot to putt — watch for water & bump your rival.",
  emoji: "⛳",
  createInitialState: createInitialMiniGolfState,
  extractRematchOptions: (prevState) => ({
    totalHoles: parseTotalHoles(prevState?.totalHoles),
  }),
  validateAndApplyMove({
    state,
    move,
    playerId,
    players,
  }): MoveValidationResult<MiniGolfState> {
    if (!move || typeof move !== "object") {
      return { ok: false, error: "Invalid putt payload." };
    }
    const { angle, power, launchPhase } = move as MiniGolfMove;
    if (typeof angle !== "number" || !Number.isFinite(angle)) {
      return { ok: false, error: "Invalid aim angle." };
    }
    if (typeof power !== "number" || !Number.isFinite(power)) {
      return { ok: false, error: "Invalid putt power." };
    }

    const normalizedAngle = Math.round(angle * 10000) / 10000;
    const normalizedPower = Math.round(power * 1000) / 1000;
    if (normalizedPower < 0.04 || normalizedPower > 1) {
      return { ok: false, error: "Putt power must be between 4% and 100%." };
    }
    const normalizedPhase = normalizeLaunchTime(
      Math.round((typeof launchPhase === "number" ? launchPhase : 0) * 10000) /
        10000
    );

    const current = isMiniGolfState(state)
      ? state
      : createInitialMiniGolfState(players);

    if (!players.includes(playerId)) {
      return { ok: false, error: "You are not a player in this match." };
    }

    const opponentId = players[0] === playerId ? players[1] : players[0];
    const hole = getHoleByIndex(current.holeIndex);

    const preBalls: GolfBallState[] = current.balls.map((b) => ({
      ...b,
      q: b.q ? [b.q[0], b.q[1], b.q[2], b.q[3]] : undefined,
    }));
    const preHoleStrokes: Record<MemberId, number> = { ...current.holeStrokes };
    const preTotalStrokes: Record<MemberId, number> = { ...current.totalStrokes };

    const shooterBall = preBalls.find((b) => b.owner === playerId);
    if (!shooterBall || shooterBall.holed) {
      return { ok: false, error: "You already finished this hole." };
    }

    const sim = simulateMiniGolfPutt(
      hole,
      preBalls,
      playerId,
      normalizedAngle,
      normalizedPower,
      normalizedPhase,
      { recordFrames: false }
    );

    const nextBalls: GolfBallState[] = sim.finalBalls.map((b) => ({ ...b }));
    const nextHoleStrokes: Record<MemberId, number> = { ...preHoleStrokes };
    const nextTotalStrokes: Record<MemberId, number> = { ...preTotalStrokes };

    const prevShooterStrokes = preHoleStrokes[playerId] ?? 0;
    const rawDelta = 1 + (sim.shooterWaterHazard ? 1 : 0);
    const updatedShooterStrokes = Math.min(
      MAX_STROKES_PER_HOLE,
      prevShooterStrokes + rawDelta
    );
    const appliedDelta = updatedShooterStrokes - prevShooterStrokes;
    nextHoleStrokes[playerId] = updatedShooterStrokes;
    nextTotalStrokes[playerId] = (preTotalStrokes[playerId] ?? 0) + appliedDelta;

    const hitStrokeCap =
      !sim.shooterHoled && updatedShooterStrokes >= MAX_STROKES_PER_HOLE;
    if (sim.shooterHoled || hitStrokeCap) {
      const nb = nextBalls.find((b) => b.owner === playerId);
      if (nb) {
        nb.holed = true;
        nb.onCourse = true;
        if (sim.shooterHoled) {
          nb.x = hole.cup.x;
          nb.y = hole.cup.y;
        }
      }
    }

    if (sim.opponentHoledByBump) {
      const prevOppStrokes = preHoleStrokes[opponentId] ?? 0;
      if (prevOppStrokes === 0) {
        nextHoleStrokes[opponentId] = 1;
        nextTotalStrokes[opponentId] = (preTotalStrokes[opponentId] ?? 0) + 1;
      }
      const ob = nextBalls.find((b) => b.owner === opponentId);
      if (ob) {
        ob.holed = true;
        ob.onCourse = true;
        ob.x = hole.cup.x;
        ob.y = hole.cup.y;
      }
    }

    const shooterAfter = nextBalls.find((b) => b.owner === playerId)!;
    const oppAfter = nextBalls.find((b) => b.owner === opponentId)!;

    let summary = "";
    if (sim.shooterHoled) {
      summary = formatGolfScoreTerm(updatedShooterStrokes, hole.par);
      if (sim.opponentHoledByBump) summary += " & bumped rival in!";
    } else if (sim.opponentHoledByBump) {
      summary = "Bumped rival right into the cup!";
    } else if (sim.shooterWaterHazard) {
      summary = hitStrokeCap
        ? `Splash! Max ${MAX_STROKES_PER_HOLE} strokes`
        : "Splash! +1 water penalty";
    } else if (hitStrokeCap) {
      summary = `Reached max ${MAX_STROKES_PER_HOLE} strokes`;
    } else if (sim.opponentWaterByBump) {
      summary = "Splashed rival back to their lie!";
    } else if (sim.opponentBumped) {
      summary = "Nice bump!";
    } else if (sim.hitBumperCount > 0) {
      summary = "Pinball bounce!";
    } else {
      summary = `Stroke ${updatedShooterStrokes} of ${MAX_STROKES_PER_HOLE}`;
    }

    const nextSeq = (current.shotCount || 0) + 1;
    const normalizedMove = {
      angle: normalizedAngle,
      power: normalizedPower,
      launchPhase: normalizedPhase,
    };

    const holeComplete = shooterAfter.holed && oppAfter.holed;
    if (holeComplete) {
      const s1 = nextHoleStrokes[players[0]] ?? 0;
      const s2 = nextHoleStrokes[players[1]] ?? 0;
      const holeWinner = s1 < s2 ? players[0] : s2 < s1 ? players[1] : null;
      const nextHonorsId = holeWinner ?? current.honorsId;

      const holeEnd: MiniGolfHoleResult = {
        holeNumber: hole.number,
        holeName: hole.name,
        par: hole.par,
        strokes: { [players[0]]: s1, [players[1]]: s2 },
        winnerId: holeWinner,
      };
      const nextHistory = [...(current.holeHistory || []), holeEnd];

      const isMatchOver = current.holeIndex + 1 >= current.totalHoles;
      if (isMatchOver) {
        const t1 = nextTotalStrokes[players[0]] ?? 0;
        const t2 = nextTotalStrokes[players[1]] ?? 0;
        const winnerId = t1 < t2 ? players[0] : t2 < t1 ? players[1] : null;
        const outcome = winnerId ? "win" : "draw";

        return {
          ok: true,
          nextState: {
            totalHoles: current.totalHoles,
            holeIndex: current.holeIndex,
            balls: nextBalls,
            holeStrokes: nextHoleStrokes,
            totalStrokes: nextTotalStrokes,
            honorsId: nextHonorsId,
            holeHistory: nextHistory,
            shotCount: nextSeq,
            lastShot: {
              seq: nextSeq,
              by: playerId,
              holeIndex: current.holeIndex,
              holeNumber: hole.number,
              move: normalizedMove,
              preBalls,
              preHoleStrokes,
              preTotalStrokes,
              summary,
              waterHazard: sim.shooterWaterHazard,
              holed: sim.shooterHoled,
              bumpedOpponent: sim.opponentBumped,
              opponentHoledByBump: sim.opponentHoledByBump,
              opponentWaterByBump: sim.opponentWaterByBump,
              holeEnd,
            },
          },
          nextTurnId: null,
          completed: true,
          winnerId,
          outcome,
        };
      }

      const nextHoleIndex = current.holeIndex + 1;
      return {
        ok: true,
        nextState: {
          totalHoles: current.totalHoles,
          holeIndex: nextHoleIndex,
          balls: makeTeeBalls(players, nextHoleIndex),
          holeStrokes: { [players[0]]: 0, [players[1]]: 0 },
          totalStrokes: nextTotalStrokes,
          honorsId: nextHonorsId,
          holeHistory: nextHistory,
          shotCount: nextSeq,
          lastShot: {
            seq: nextSeq,
            by: playerId,
            holeIndex: current.holeIndex,
            holeNumber: hole.number,
            move: normalizedMove,
            preBalls,
            preHoleStrokes,
            preTotalStrokes,
            summary,
            waterHazard: sim.shooterWaterHazard,
            holed: sim.shooterHoled,
            bumpedOpponent: sim.opponentBumped,
            opponentHoledByBump: sim.opponentHoledByBump,
            opponentWaterByBump: sim.opponentWaterByBump,
            holeEnd,
          },
        },
        nextTurnId: nextHonorsId,
        completed: false,
        winnerId: null,
        outcome: null,
      };
    }

    const nextTurnId = !oppAfter.holed ? opponentId : playerId;
    return {
      ok: true,
      nextState: {
        totalHoles: current.totalHoles,
        holeIndex: current.holeIndex,
        balls: nextBalls,
        holeStrokes: nextHoleStrokes,
        totalStrokes: nextTotalStrokes,
        honorsId: current.honorsId,
        holeHistory: current.holeHistory || [],
        shotCount: nextSeq,
        lastShot: {
          seq: nextSeq,
          by: playerId,
          holeIndex: current.holeIndex,
          holeNumber: hole.number,
          move: normalizedMove,
          preBalls,
          preHoleStrokes,
          preTotalStrokes,
          summary,
          waterHazard: sim.shooterWaterHazard,
          holed: sim.shooterHoled,
          bumpedOpponent: sim.opponentBumped,
          opponentHoledByBump: sim.opponentHoledByBump,
          opponentWaterByBump: sim.opponentWaterByBump,
          holeEnd: null,
        },
      },
      nextTurnId,
      completed: false,
      winnerId: null,
      outcome: null,
    };
  },
};
