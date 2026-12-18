export const COURSE_WIDTH = 600;
export const COURSE_HEIGHT = 960;

export interface Vec2 {
  x: number;
  y: number;
}

export interface WallSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  kind?: "wood" | "stone" | "bouncy";
}

export interface BumperDef {
  x: number;
  y: number;
  r: number;
  restitution?: number;
  color?: string;
}

export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SlopeZone extends ZoneRect {
  /** Gravity acceleration vector (units/sec^2) applied to balls inside this zone. */
  ax: number;
  ay: number;
}

export type MovingObstacle =
  | {
      kind: "windmill";
      cx: number;
      cy: number;
      bladeLength: number;
      bladeHalfWidth: number;
      blades: number;
      /** Cycles per second. */
      speed: number;
    }
  | {
      kind: "slider";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      halfW: number;
      halfH: number;
      /** Cycles per second. */
      speed: number;
    };

export interface DecorTree {
  x: number;
  y: number;
  r: number;
  tone: number;
}

export interface HoleDef {
  number: number;
  name: string;
  par: number;
  tip: string;
  tee: Vec2;
  cup: Vec2;
  fairwayPolygons: Vec2[][];
  outerLoop: Vec2[];
  /** Closed interior obstacle loops (for visual wood cap rendering). */
  islandLoops?: Vec2[][];
  walls: WallSegment[];
  roughZones: ZoneRect[];
  sandZones: ZoneRect[];
  waterZones: ZoneRect[];
  bridgeZones: ZoneRect[];
  slopeZones: SlopeZone[];
  bumpers: BumperDef[];
  movingObstacles: MovingObstacle[];
  decorTrees: DecorTree[];
}

export function polyFromCoords(pts: readonly [number, number][]): Vec2[] {
  return pts.map(([x, y]) => ({ x, y }));
}

export function wallsFromLoop(
  pts: readonly [number, number][],
  kind: "wood" | "stone" | "bouncy" = "wood"
): WallSegment[] {
  const out: WallSegment[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], kind });
  }
  return out;
}

export function beveledRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  c: number
): [number, number][] {
  return [
    [x1 + c, y1],
    [x2 - c, y1],
    [x2, y1 + c],
    [x2, y2 - c],
    [x2 - c, y2],
    [x1 + c, y2],
    [x1, y2 - c],
    [x1, y1 + c],
  ];
}

export function pointInRect(x: number, y: number, r: ZoneRect): boolean {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

/** Ray-casting point-in-polygon check (works for convex & concave simple loops). */
export function pointInPolygon(x: number, y: number, poly: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isPointInFairway(x: number, y: number, hole: HoleDef): boolean {
  for (let i = 0; i < hole.fairwayPolygons.length; i++) {
    if (pointInPolygon(x, y, hole.fairwayPolygons[i])) {
      // Exclude interior closed islands
      if (hole.islandLoops) {
        for (let k = 0; k < hole.islandLoops.length; k++) {
          if (pointInPolygon(x, y, hole.islandLoops[k])) return false;
        }
      }
      return true;
    }
  }
  return false;
}

/* ---- Handcrafted 9-Hole Sunlit Resort Course ---- */

const HOLE_1_LOOP = beveledRect(130, 110, 470, 860, 28);

const HOLE_2_LOOP: [number, number][] = [
  [105, 225],
  [210, 120],
  [480, 120],
  [505, 145],
  [505, 315],
  [480, 340],
  [305, 340],
  [280, 365],
  [280, 835],
  [255, 860],
  [130, 860],
  [105, 835],
];

const HOLE_3_LOOP = beveledRect(95, 110, 505, 860, 42);

const HOLE_4_LOOP = beveledRect(135, 105, 465, 865, 26);

const HOLE_5_LOOP = beveledRect(95, 110, 505, 865, 28);
const HOLE_5_LEFT_BLOCK: [number, number][] = [
  [95, 415],
  [192, 415],
  [208, 431],
  [208, 519],
  [192, 535],
  [95, 535],
];
const HOLE_5_DIVIDER: [number, number][] = [
  [392, 426],
  [405, 413],
  [418, 426],
  [418, 524],
  [405, 537],
  [392, 524],
];

const HOLE_6_LOOP = beveledRect(90, 105, 510, 865, 30);

const HOLE_7_LOOP: [number, number][] = [
  [95, 820],
  [125, 850],
  [475, 850],
  [505, 820],
  [505, 695],
  [475, 665],
  [275, 665],
  [255, 645],
  [255, 575],
  [275, 555],
  [475, 555],
  [505, 525],
  [505, 145],
  [475, 115],
  [235, 115],
  [205, 145],
  [205, 265],
  [235, 295],
  [325, 295],
  [345, 315],
  [345, 380],
  [325, 400],
  [125, 400],
  [95, 430],
];

const HOLE_8_LOOP = beveledRect(115, 105, 485, 865, 28);

const HOLE_9_LOOP = beveledRect(85, 95, 515, 875, 32);

export const MINI_GOLF_HOLES: readonly HoleDef[] = [
  /* Hole 1 — Welcome Green (Par 2) */
  {
    number: 1,
    name: "Welcome Green",
    par: 2,
    tip: "Smooth center putt past the twin sand traps.",
    tee: { x: 300, y: 775 },
    cup: { x: 300, y: 195 },
    fairwayPolygons: [polyFromCoords(HOLE_1_LOOP)],
    outerLoop: polyFromCoords(HOLE_1_LOOP),
    walls: wallsFromLoop(HOLE_1_LOOP, "wood"),
    roughZones: [
      { x: 132, y: 310, w: 34, h: 360 },
      { x: 434, y: 310, w: 34, h: 360 },
    ],
    sandZones: [
      { x: 148, y: 405, w: 68, h: 120 },
      { x: 384, y: 405, w: 68, h: 120 },
    ],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [],
    bumpers: [],
    movingObstacles: [],
    decorTrees: [
      { x: 56, y: 150, r: 42, tone: 0 },
      { x: 60, y: 360, r: 34, tone: 1 },
      { x: 54, y: 650, r: 46, tone: 2 },
      { x: 546, y: 190, r: 40, tone: 1 },
      { x: 548, y: 495, r: 44, tone: 0 },
      { x: 542, y: 790, r: 38, tone: 2 },
    ],
  },

  /* Hole 2 — Dogleg Right (Par 3) */
  {
    number: 2,
    name: "Dogleg Right",
    par: 3,
    tip: "Aim at the 45° corner wall to bank straight toward the flag!",
    tee: { x: 192, y: 780 },
    cup: { x: 425, y: 225 },
    fairwayPolygons: [polyFromCoords(HOLE_2_LOOP)],
    outerLoop: polyFromCoords(HOLE_2_LOOP),
    walls: wallsFromLoop(HOLE_2_LOOP, "wood"),
    roughZones: [
      { x: 245, y: 500, w: 34, h: 210 },
      { x: 325, y: 122, w: 120, h: 32 },
    ],
    sandZones: [{ x: 210, y: 300, w: 68, h: 88 }],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [],
    bumpers: [{ x: 195, y: 240, r: 16, restitution: 1.15, color: "#F59E0B" }],
    movingObstacles: [],
    decorTrees: [
      { x: 40, y: 135, r: 46, tone: 2 },
      { x: 44, y: 480, r: 38, tone: 0 },
      { x: 42, y: 820, r: 42, tone: 1 },
      { x: 410, y: 485, r: 58, tone: 0 },
      { x: 490, y: 635, r: 46, tone: 2 },
      { x: 395, y: 785, r: 50, tone: 1 },
    ],
  },

  /* Hole 3 — Twin Bumpers (Par 2) */
  {
    number: 3,
    name: "Twin Bumpers",
    par: 2,
    tip: "Thread the gap or ricochet off the angled side banks.",
    tee: { x: 300, y: 780 },
    cup: { x: 300, y: 200 },
    fairwayPolygons: [polyFromCoords(HOLE_3_LOOP)],
    outerLoop: polyFromCoords(HOLE_3_LOOP),
    walls: wallsFromLoop(HOLE_3_LOOP, "wood"),
    roughZones: [
      { x: 98, y: 590, w: 46, h: 155 },
      { x: 456, y: 590, w: 46, h: 155 },
    ],
    sandZones: [],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [],
    bumpers: [
      { x: 215, y: 480, r: 26, restitution: 1.25, color: "#EF4444" },
      { x: 385, y: 480, r: 26, restitution: 1.25, color: "#EF4444" },
      { x: 300, y: 345, r: 22, restitution: 1.22, color: "#F59E0B" },
    ],
    movingObstacles: [],
    decorTrees: [
      { x: 38, y: 120, r: 42, tone: 0 },
      { x: 36, y: 450, r: 34, tone: 2 },
      { x: 40, y: 840, r: 44, tone: 1 },
      { x: 562, y: 140, r: 40, tone: 2 },
      { x: 566, y: 520, r: 34, tone: 0 },
      { x: 558, y: 830, r: 42, tone: 1 },
    ],
  },

  /* Hole 4 — The Ridge (Par 3) */
  {
    number: 4,
    name: "The Ridge",
    par: 3,
    tip: "Hit firmly up the ridge — soft putts roll right back down!",
    tee: { x: 300, y: 785 },
    cup: { x: 300, y: 215 },
    fairwayPolygons: [polyFromCoords(HOLE_4_LOOP)],
    outerLoop: polyFromCoords(HOLE_4_LOOP),
    walls: wallsFromLoop(HOLE_4_LOOP, "wood"),
    roughZones: [
      { x: 138, y: 260, w: 38, h: 420 },
      { x: 424, y: 260, w: 38, h: 420 },
    ],
    sandZones: [{ x: 148, y: 165, w: 56, h: 78 }],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [
      // Uphill ramp pushing ball back toward tee (+y)
      { x: 138, y: 500, w: 324, h: 155, ax: 0, ay: 205 },
      // Downhill slope behind crest carrying ball toward cup (-y)
      { x: 138, y: 275, w: 324, h: 145, ax: 0, ay: -135 },
      // Gentle backstop bowl behind the cup
      { x: 138, y: 108, w: 324, h: 52, ax: 0, ay: 115 },
    ],
    bumpers: [],
    movingObstacles: [],
    decorTrees: [
      { x: 58, y: 180, r: 44, tone: 1 },
      { x: 54, y: 470, r: 40, tone: 0 },
      { x: 58, y: 760, r: 46, tone: 2 },
      { x: 542, y: 165, r: 42, tone: 2 },
      { x: 544, y: 490, r: 48, tone: 1 },
      { x: 538, y: 790, r: 40, tone: 0 },
    ],
  },

  /* Hole 5 — Old Mill Crossing (Par 3) */
  {
    number: 5,
    name: "Old Mill Crossing",
    par: 3,
    tip: "Time the spinning windmill straight through, or take the safe right lane.",
    tee: { x: 300, y: 785 },
    cup: { x: 300, y: 200 },
    fairwayPolygons: [polyFromCoords(HOLE_5_LOOP)],
    outerLoop: polyFromCoords(HOLE_5_LOOP),
    islandLoops: [
      polyFromCoords(HOLE_5_LEFT_BLOCK),
      polyFromCoords(HOLE_5_DIVIDER),
    ],
    walls: [
      ...wallsFromLoop(HOLE_5_LOOP, "wood"),
      ...wallsFromLoop(HOLE_5_LEFT_BLOCK, "stone"),
      ...wallsFromLoop(HOLE_5_DIVIDER, "stone"),
    ],
    roughZones: [{ x: 424, y: 420, w: 76, h: 110 }],
    sandZones: [{ x: 118, y: 175, w: 68, h: 90 }],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [],
    bumpers: [{ x: 300, y: 315, r: 16, restitution: 1.18, color: "#F59E0B" }],
    movingObstacles: [
      {
        kind: "windmill",
        cx: 300,
        cy: 475,
        bladeLength: 60,
        bladeHalfWidth: 8,
        blades: 2,
        speed: 0.22,
      },
    ],
    decorTrees: [
      { x: 36, y: 145, r: 42, tone: 0 },
      { x: 38, y: 475, r: 38, tone: 2 },
      { x: 42, y: 825, r: 44, tone: 1 },
      { x: 562, y: 165, r: 40, tone: 1 },
      { x: 566, y: 475, r: 34, tone: 0 },
      { x: 560, y: 810, r: 42, tone: 2 },
    ],
  },

  /* Hole 6 — Lagoon Island (Par 3) */
  {
    number: 6,
    name: "Lagoon Island",
    par: 3,
    tip: "Cross the narrow timber bridge for Birdie, or bank around the right shore!",
    tee: { x: 300, y: 785 },
    cup: { x: 225, y: 205 },
    fairwayPolygons: [polyFromCoords(HOLE_6_LOOP)],
    outerLoop: polyFromCoords(HOLE_6_LOOP),
    walls: wallsFromLoop(HOLE_6_LOOP, "wood"),
    roughZones: [{ x: 405, y: 415, w: 100, h: 130 }],
    sandZones: [{ x: 105, y: 205, w: 58, h: 92 }],
    waterZones: [{ x: 92, y: 400, w: 304, h: 165 }],
    bridgeZones: [{ x: 252, y: 390, w: 96, h: 185 }],
    slopeZones: [],
    bumpers: [{ x: 380, y: 270, r: 18, restitution: 1.2, color: "#0EA5E9" }],
    movingObstacles: [],
    decorTrees: [
      { x: 36, y: 140, r: 40, tone: 2 },
      { x: 36, y: 500, r: 34, tone: 0 },
      { x: 38, y: 820, r: 44, tone: 1 },
      { x: 562, y: 150, r: 40, tone: 0 },
      { x: 566, y: 480, r: 34, tone: 2 },
      { x: 560, y: 830, r: 44, tone: 1 },
    ],
  },

  /* Hole 7 — S-Curve Canyon (Par 3) */
  {
    number: 7,
    name: "S-Curve Canyon",
    par: 3,
    tip: "Follow the banked corners — the center slope drifts right into the upper lane.",
    tee: { x: 425, y: 760 },
    cup: { x: 300, y: 200 },
    fairwayPolygons: [polyFromCoords(HOLE_7_LOOP)],
    outerLoop: polyFromCoords(HOLE_7_LOOP),
    walls: wallsFromLoop(HOLE_7_LOOP, "stone"),
    roughZones: [{ x: 112, y: 565, w: 38, h: 115 }],
    sandZones: [{ x: 390, y: 455, w: 82, h: 68 }],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [{ x: 150, y: 410, w: 225, h: 135, ax: 75, ay: 0 }],
    bumpers: [{ x: 425, y: 280, r: 17, restitution: 1.2, color: "#F59E0B" }],
    movingObstacles: [],
    decorTrees: [
      { x: 58, y: 200, r: 52, tone: 1 },
      { x: 145, y: 185, r: 38, tone: 0 },
      { x: 42, y: 560, r: 36, tone: 2 },
      { x: 430, y: 610, r: 42, tone: 0 },
      { x: 558, y: 215, r: 38, tone: 2 },
      { x: 562, y: 760, r: 40, tone: 1 },
    ],
  },

  /* Hole 8 — The Drawbridge (Par 3) */
  {
    number: 8,
    name: "The Drawbridge",
    par: 3,
    tip: "Wait for the sliding gate to open — watch the subtle green tilt left!",
    tee: { x: 300, y: 785 },
    cup: { x: 315, y: 200 },
    fairwayPolygons: [polyFromCoords(HOLE_8_LOOP)],
    outerLoop: polyFromCoords(HOLE_8_LOOP),
    walls: wallsFromLoop(HOLE_8_LOOP, "wood"),
    roughZones: [{ x: 118, y: 435, w: 36, h: 100 }],
    sandZones: [
      { x: 128, y: 185, w: 66, h: 86 },
      { x: 406, y: 185, w: 66, h: 86 },
    ],
    waterZones: [],
    bridgeZones: [],
    slopeZones: [{ x: 205, y: 135, w: 190, h: 145, ax: -65, ay: 0 }],
    bumpers: [
      { x: 215, y: 615, r: 17, restitution: 1.2, color: "#EF4444" },
      { x: 385, y: 615, r: 17, restitution: 1.2, color: "#EF4444" },
    ],
    movingObstacles: [
      {
        kind: "slider",
        x1: 190,
        y1: 485,
        x2: 410,
        y2: 485,
        halfW: 62,
        halfH: 13,
        speed: 0.28,
      },
    ],
    decorTrees: [
      { x: 50, y: 165, r: 44, tone: 0 },
      { x: 48, y: 485, r: 40, tone: 1 },
      { x: 50, y: 810, r: 44, tone: 2 },
      { x: 552, y: 175, r: 42, tone: 2 },
      { x: 554, y: 485, r: 38, tone: 0 },
      { x: 550, y: 800, r: 44, tone: 1 },
    ],
  },

  /* Hole 9 — Lighthouse Finale (Par 4) */
  {
    number: 9,
    name: "Lighthouse Finale",
    par: 4,
    tip: "Play the cross-slope through the bumpers, cross the bridge, and climb to the cup!",
    tee: { x: 295, y: 800 },
    cup: { x: 300, y: 170 },
    fairwayPolygons: [polyFromCoords(HOLE_9_LOOP)],
    outerLoop: polyFromCoords(HOLE_9_LOOP),
    walls: [
      ...wallsFromLoop(HOLE_9_LOOP, "wood"),
      // Mid-course angled wooden deflector baffle
      { x1: 155, y1: 685, x2: 230, y2: 650, kind: "stone" },
    ],
    roughZones: [
      { x: 88, y: 540, w: 34, h: 170 },
      { x: 478, y: 540, w: 34, h: 170 },
    ],
    sandZones: [
      { x: 112, y: 150, w: 68, h: 78 },
      { x: 420, y: 150, w: 68, h: 78 },
    ],
    waterZones: [{ x: 87, y: 400, w: 426, h: 86 }],
    bridgeZones: [{ x: 242, y: 388, w: 116, h: 110 }],
    slopeZones: [
      { x: 120, y: 695, w: 360, h: 65, ax: 70, ay: 0 },
      { x: 120, y: 275, w: 360, h: 110, ax: 0, ay: 155 },
    ],
    bumpers: [
      { x: 220, y: 575, r: 22, restitution: 1.24, color: "#EF4444" },
      { x: 385, y: 575, r: 22, restitution: 1.24, color: "#EF4444" },
      { x: 300, y: 250, r: 15, restitution: 1.18, color: "#F59E0B" },
    ],
    movingObstacles: [],
    decorTrees: [
      { x: 34, y: 135, r: 40, tone: 1 },
      { x: 30, y: 465, r: 34, tone: 2 },
      { x: 34, y: 830, r: 42, tone: 0 },
      { x: 566, y: 145, r: 40, tone: 0 },
      { x: 570, y: 470, r: 34, tone: 1 },
      { x: 566, y: 825, r: 44, tone: 2 },
    ],
  },
];

export function getHoleByIndex(index: number): HoleDef {
  const clamped = Math.max(0, Math.min(MINI_GOLF_HOLES.length - 1, Math.floor(index)));
  return MINI_GOLF_HOLES[clamped];
}
