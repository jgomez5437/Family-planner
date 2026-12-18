import type { MemberId } from "@/types/family";
import type { GameDefinition, MoveValidationResult } from "./types";
import {
  classifyPuckZone,
  evaluateBoardScoring,
  LAUNCH_MAX_Y,
  LAUNCH_MIN_Y,
  MAX_LAUNCH_ANGLE,
  MAX_LAUNCH_SPEED,
  MIN_LAUNCH_SPEED,
  normalizeShuffleboardMove,
  PLANK_WIDTH,
  PUCK_RADIUS,
  simulateShuffleboardShot,
  type GutterPuck,
  type PuckColor,
  type ShuffleboardLaunchInput,
  type ShuffleboardPuck,
} from "./shuffleboardPhysics";

export type ShuffleboardTargetScore = 11 | 15 | 21;

export const DEFAULT_SHUFFLEBOARD_TARGET: ShuffleboardTargetScore = 15;

export const PUCKS_PER_PLAYER_PER_ROUND = 4;

export const SHUFFLEBOARD_TARGET_OPTIONS: ReadonlyArray<{
  score: ShuffleboardTargetScore;
  label: string;
  subtitle: string;
}> = [
  { score: 11, label: "11 pts", subtitle: "Quick match" },
  { score: 15, label: "15 pts", subtitle: "Classic" },
  { score: 21, label: "21 pts", subtitle: "Full game" },
];

export type ShuffleboardMove = ShuffleboardLaunchInput;

export interface ShuffleboardRoundRecord {
  round: number;
  scorerId: MemberId | null;
  points: number;
  scores: Record<MemberId, number>;
}

export interface ShuffleboardRoundEnd {
  roundNumber: number;
  scorerId: MemberId | null;
  pointsAwarded: number;
  scoringPuckIds: string[];
  finalPucks: ShuffleboardPuck[];
  finalGutterPucks: GutterPuck[];
  scoresAfter: Record<MemberId, number>;
  matchWon: boolean;
}

export interface ShuffleboardLastShot {
  seq: number;
  by: MemberId;
  color: PuckColor;
  puckId: string;
  move: ShuffleboardMove;
  prePucks: ShuffleboardPuck[];
  preGutterPucks: GutterPuck[];
  foulPuckIds: string[];
  hangerIds: string[];
  summary: string;
  roundEnd?: ShuffleboardRoundEnd | null;
}

export interface ShuffleboardState extends Record<string, unknown> {
  targetScore: ShuffleboardTargetScore;
  round: number;
  pucks: ShuffleboardPuck[];
  gutterPucks: GutterPuck[];
  colors: Record<MemberId, PuckColor>;
  scores: Record<MemberId, number>;
  pucksRemaining: Record<MemberId, number>;
  hammerId: MemberId;
  shotCount: number;
  roundHistory: ShuffleboardRoundRecord[];
  lastShot: ShuffleboardLastShot | null;
}

export function normalizeShuffleboardTargetScore(
  raw: unknown
): ShuffleboardTargetScore {
  const num = typeof raw === "string" ? Number(raw) : raw;
  if (num === 11 || num === 15 || num === 21) return num;
  return DEFAULT_SHUFFLEBOARD_TARGET;
}

export function formatShuffleboardSettings(state: ShuffleboardState): string {
  return `To ${state.targetScore}`;
}

export function createInitialShuffleboardState(
  players: [MemberId, MemberId],
  options?: Record<string, unknown>
): ShuffleboardState {
  const [p1, p2] = players;
  const targetScore = normalizeShuffleboardTargetScore(options?.targetScore);
  return {
    targetScore,
    round: 1,
    pucks: [],
    gutterPucks: [],
    colors: {
      [p1]: "red",
      [p2]: "blue",
    },
    scores: {
      [p1]: 0,
      [p2]: 0,
    },
    pucksRemaining: {
      [p1]: PUCKS_PER_PLAYER_PER_ROUND,
      [p2]: PUCKS_PER_PLAYER_PER_ROUND,
    },
    hammerId: p2, // Second mover holds the Hammer in Round 1
    shotCount: 0,
    roundHistory: [],
    lastShot: null,
  };
}

export function isShuffleboardState(
  raw: Record<string, unknown> | null | undefined
): raw is ShuffleboardState {
  if (!raw || typeof raw !== "object") return false;
  return Boolean(
    (raw.targetScore === 11 ||
      raw.targetScore === 15 ||
      raw.targetScore === 21) &&
      typeof raw.round === "number" &&
      Array.isArray(raw.pucks) &&
      Array.isArray(raw.gutterPucks) &&
      raw.colors &&
      typeof raw.colors === "object" &&
      raw.scores &&
      typeof raw.scores === "object" &&
      raw.pucksRemaining &&
      typeof raw.pucksRemaining === "object"
  );
}

export const shuffleboardGame: GameDefinition<
  ShuffleboardState,
  ShuffleboardMove
> = {
  id: "shuffleboard",
  name: "Shuffleboard",
  shortDescription:
    "Slide weighted chrome pucks on waxed maple — aim for 3s & hangers!",
  rulesSummary:
    "4 pucks per round. Furthest puck wins the round and scores all its pucks ahead of the opponent's best.",
  emoji: "🥌",
  createInitialState: createInitialShuffleboardState,
  extractRematchOptions(prevState) {
    if (isShuffleboardState(prevState)) {
      return { targetScore: prevState.targetScore };
    }
    return undefined;
  },
  validateAndApplyMove({
    state,
    move,
    playerId,
    players,
  }): MoveValidationResult<ShuffleboardState> {
    if (!move || typeof move !== "object") {
      return { ok: false, error: "Invalid shot payload." };
    }
    if (!players.includes(playerId)) {
      return { ok: false, error: "You are not a player in this match." };
    }

    const current = isShuffleboardState(state)
      ? state
      : createInitialShuffleboardState(players);

    const myRemaining = current.pucksRemaining[playerId] ?? 0;
    if (myRemaining <= 0) {
      return { ok: false, error: "You have no pucks left this round." };
    }

    const raw = move as ShuffleboardMove;
    const { launchX, launchY, vx, vy, spin } = raw;
    if (
      typeof launchX !== "number" ||
      !Number.isFinite(launchX) ||
      typeof launchY !== "number" ||
      !Number.isFinite(launchY) ||
      typeof vx !== "number" ||
      !Number.isFinite(vx) ||
      typeof vy !== "number" ||
      !Number.isFinite(vy) ||
      typeof spin !== "number" ||
      !Number.isFinite(spin)
    ) {
      return { ok: false, error: "Invalid launch parameters." };
    }

    const minX = PUCK_RADIUS + 4;
    const maxX = PLANK_WIDTH - PUCK_RADIUS - 4;
    if (launchX < minX || launchX > maxX) {
      return { ok: false, error: "Launch position is outside the plank." };
    }
    if (launchY < LAUNCH_MIN_Y || launchY > LAUNCH_MAX_Y) {
      return { ok: false, error: "Launch puck from inside the launch zone." };
    }
    if (vy >= 0) {
      return { ok: false, error: "Flick the puck forward down the plank." };
    }

    const speed = Math.hypot(vx, vy);
    if (speed < MIN_LAUNCH_SPEED || speed > MAX_LAUNCH_SPEED) {
      return {
        ok: false,
        error: `Shot speed must be between ${MIN_LAUNCH_SPEED} and ${MAX_LAUNCH_SPEED}.`,
      };
    }

    const angleFromForward = Math.abs(Math.atan2(vx, -vy));
    if (angleFromForward > MAX_LAUNCH_ANGLE) {
      return { ok: false, error: "Shot angle is too wide off the plank." };
    }

    if (spin < -1 || spin > 1) {
      return { ok: false, error: "Spin must be between -1 and 1." };
    }

    const normalizedMove = normalizeShuffleboardMove(raw);
    const [p1, p2] = players;
    const opponentId = playerId === p1 ? p2 : p1;
    const color: PuckColor =
      current.colors[playerId] || (playerId === p1 ? "red" : "blue");
    const puckIndex = PUCKS_PER_PLAYER_PER_ROUND - myRemaining + 1;
    const puckId = `r${current.round}-${color}-${puckIndex}`;

    const prePucks: ShuffleboardPuck[] = current.pucks.map((p) => ({ ...p }));
    const preGutterPucks: GutterPuck[] = current.gutterPucks.map((g) => ({
      ...g,
    }));

    const sim = simulateShuffleboardShot(
      prePucks,
      preGutterPucks,
      { id: puckId, owner: playerId, color },
      normalizedMove,
      { recordFrames: false }
    );

    const nextRemaining: Record<MemberId, number> = {
      [p1]: current.pucksRemaining[p1] ?? 0,
      [p2]: current.pucksRemaining[p2] ?? 0,
    };
    nextRemaining[playerId] = Math.max(0, myRemaining - 1);

    const nextSeq = (current.shotCount || 0) + 1;
    const thrownOnPlank = sim.finalPucks.find((p) => p.id === puckId);
    const thrownInGutter = sim.fallenPucks.find((p) => p.id === puckId);
    const thrownFoul = sim.foulPuckIds.includes(puckId);
    const scoringAfterShot = evaluateBoardScoring(sim.finalPucks, players);

    let summary = "Nice slide!";
    if (sim.newHangerIds.includes(puckId)) {
      summary = sim.hadKnockoff
        ? "Knock-off & 4-pt Hanger!"
        : "4-pt Hanger on the edge!";
    } else if (thrownFoul) {
      summary = sim.hadKnockoff
        ? "Knock-off, shooter fell short"
        : "Short of foul line — removed";
    } else if (thrownInGutter) {
      summary = sim.hadKnockoff ? "Double off into the gutter!" : "Into the gutter";
    } else if (thrownOnPlank) {
      const zone = classifyPuckZone(thrownOnPlank.y);
      if (sim.hadKnockoff) {
        summary =
          zone === "hanger"
            ? "Clean knock-off & Hanger!"
            : `Clean knock-off into the ${zone}-zone!`;
      } else if (sim.maxCollisionSpeed > 180) {
        summary = `Solid bump into the ${zone}-zone!`;
      } else {
        summary = `Landed in the ${zone}-zone`;
      }
    } else if (sim.hadKnockoff) {
      summary = "Knocked opponent off the board!";
    }

    const roundComplete =
      nextRemaining[p1] === 0 && nextRemaining[p2] === 0;

    if (!roundComplete) {
      const nextTurnId =
        nextRemaining[opponentId] > 0 ? opponentId : playerId;
      return {
        ok: true,
        nextState: {
          ...current,
          pucks: sim.finalPucks,
          gutterPucks: sim.fallenPucks,
          pucksRemaining: nextRemaining,
          shotCount: nextSeq,
          lastShot: {
            seq: nextSeq,
            by: playerId,
            color,
            puckId,
            move: normalizedMove,
            prePucks,
            preGutterPucks,
            foulPuckIds: sim.foulPuckIds,
            hangerIds: scoringAfterShot.hangerIds,
            summary,
            roundEnd: null,
          },
        },
        nextTurnId,
        completed: false,
        winnerId: null,
        outcome: null,
      };
    }

    // Round complete: apply official knock-off scoring
    const nextScores: Record<MemberId, number> = {
      [p1]: current.scores[p1] ?? 0,
      [p2]: current.scores[p2] ?? 0,
    };
    if (scoringAfterShot.scorerId && scoringAfterShot.points > 0) {
      nextScores[scoringAfterShot.scorerId] += scoringAfterShot.points;
    }

    const roundRecord: ShuffleboardRoundRecord = {
      round: current.round,
      scorerId: scoringAfterShot.scorerId,
      points: scoringAfterShot.points,
      scores: { ...nextScores },
    };
    const nextHistory = [...(current.roundHistory || []), roundRecord];

    const matchWinner =
      scoringAfterShot.scorerId &&
      nextScores[scoringAfterShot.scorerId] >= current.targetScore
        ? scoringAfterShot.scorerId
        : null;

    const roundEnd: ShuffleboardRoundEnd = {
      roundNumber: current.round,
      scorerId: scoringAfterShot.scorerId,
      pointsAwarded: scoringAfterShot.points,
      scoringPuckIds: scoringAfterShot.scoringPuckIds,
      finalPucks: sim.finalPucks,
      finalGutterPucks: sim.fallenPucks,
      scoresAfter: { ...nextScores },
      matchWon: Boolean(matchWinner),
    };

    if (matchWinner) {
      return {
        ok: true,
        nextState: {
          ...current,
          pucks: sim.finalPucks,
          gutterPucks: sim.fallenPucks,
          scores: nextScores,
          pucksRemaining: nextRemaining,
          shotCount: nextSeq,
          roundHistory: nextHistory,
          lastShot: {
            seq: nextSeq,
            by: playerId,
            color,
            puckId,
            move: normalizedMove,
            prePucks,
            preGutterPucks,
            foulPuckIds: sim.foulPuckIds,
            hangerIds: scoringAfterShot.hangerIds,
            summary: `${summary} (+${scoringAfterShot.points} to win!)`,
            roundEnd,
          },
        },
        nextTurnId: null,
        completed: true,
        winnerId: matchWinner,
        outcome: "win",
      };
    }

    // Start next round: scorer throws first so opponent gets Hammer;
    // on a 0–0 tie, previous Hammer holder throws first (alternates Hammer).
    const nextFirstThrower = scoringAfterShot.scorerId ?? current.hammerId;
    const nextHammerId = nextFirstThrower === p1 ? p2 : p1;

    return {
      ok: true,
      nextState: {
        ...current,
        round: current.round + 1,
        pucks: [],
        gutterPucks: [],
        scores: nextScores,
        pucksRemaining: {
          [p1]: PUCKS_PER_PLAYER_PER_ROUND,
          [p2]: PUCKS_PER_PLAYER_PER_ROUND,
        },
        hammerId: nextHammerId,
        shotCount: nextSeq,
        roundHistory: nextHistory,
        lastShot: {
          seq: nextSeq,
          by: playerId,
          color,
          puckId,
          move: normalizedMove,
          prePucks,
          preGutterPucks,
          foulPuckIds: sim.foulPuckIds,
          hangerIds: scoringAfterShot.hangerIds,
          summary:
            scoringAfterShot.scorerId && scoringAfterShot.points > 0
              ? `Round ${current.round}: +${scoringAfterShot.points} pts`
              : `Round ${current.round}: Push (0–0)`,
          roundEnd,
        },
      },
      nextTurnId: nextFirstThrower,
      completed: false,
      winnerId: null,
      outcome: null,
    };
  },
};
