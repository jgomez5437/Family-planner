"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  Flag,
  Play,
  RotateCcw,
  Trophy,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  Check,
} from "lucide-react";
import {
  CABINET_RAIL,
  classifyPuckZone,
  computeOverhang,
  evaluateBoardScoring,
  FOUL_LINE_Y,
  GUTTER_FAR,
  GUTTER_NEAR,
  GUTTER_SIDE,
  LAUNCH_DEFAULT_Y,
  LAUNCH_LINE_Y,
  LAUNCH_MAX_Y,
  LAUNCH_MIN_Y,
  LINE_2_Y,
  LINE_3_Y,
  MAX_LAUNCH_ANGLE,
  MAX_LAUNCH_SPEED,
  MIN_LAUNCH_SPEED,
  PLANK_LENGTH,
  PLANK_WIDTH,
  PUCK_RADIUS,
  simulateShuffleboardShot,
  TOTAL_TABLE_HEIGHT,
  TOTAL_TABLE_WIDTH,
  type GutterPuck,
  type PuckColor,
  type ShuffleboardFramePuck,
  type ShuffleboardPuck,
  type ShuffleboardSoundEvent,
} from "@/lib/games/shuffleboardPhysics";
import {
  loadShuffleboardMuted,
  playShuffleboardSound,
  primeShuffleboardAudio,
  saveShuffleboardMuted,
  stopWaxSlideAudio,
  updateWaxSlideAudio,
} from "@/lib/games/shuffleboardAudio";
import {
  createInitialShuffleboardState,
  isShuffleboardState,
  PUCKS_PER_PLAYER_PER_ROUND,
  type ShuffleboardLastShot,
  type ShuffleboardMove,
  type ShuffleboardRoundEnd,
  type ShuffleboardState,
} from "@/lib/games/shuffleboard";
import { useMembers } from "@/components/MembersContext";
import { AvatarDot } from "@/components/ui/Primitives";
import type { FamilyGame, MemberId } from "@/types/family";

const PLANK_ORIGIN_X = CABINET_RAIL + GUTTER_SIDE; // 70
const PLANK_ORIGIN_Y = CABINET_RAIL + GUTTER_FAR; // 86
const LAUNCH_RELEASE_Y = 876;

interface TableViewport {
  stageW: number;
  stageH: number;
  scale: number;
  originX: number;
  originY: number;
}

function computeTableViewport(stageW: number, stageH: number): TableViewport {
  const safeW = Math.max(220, stageW);
  const safeH = Math.max(300, stageH);
  const padX = Math.round(Math.max(12, Math.min(28, safeW * 0.04)));
  const padY = Math.round(Math.max(10, Math.min(22, safeH * 0.025)));
  const scale = Math.min(
    (safeW - padX * 2) / TOTAL_TABLE_WIDTH,
    (safeH - padY * 2) / TOTAL_TABLE_HEIGHT
  );
  const originX = (safeW - TOTAL_TABLE_WIDTH * scale) / 2;
  const originY = (safeH - TOTAL_TABLE_HEIGHT * scale) / 2;
  return { stageW: safeW, stageH: safeH, scale, originX, originY };
}

function stageToPlank(sx: number, sy: number, vp: TableViewport) {
  const lx = (sx - vp.originX) / vp.scale;
  const ly = (sy - vp.originY) / vp.scale;
  return { tx: lx - PLANK_ORIGIN_X, ty: ly - PLANK_ORIGIN_Y };
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/* ---- Deterministic Seeded PRNG for Wood Grain & Silicone Wax Flecks ---- */
function makeRng(seedStart: number) {
  let seed = seedStart;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/* ---- Offscreen-Cached Two-Layer Table Renderer (True Recessed Gutter Depth) ---- */
interface CachedTableLayers {
  cabinetAndGutters: HTMLCanvasElement;
  maplePlank: HTMLCanvasElement;
}

const cachedLayers = new Map<number, CachedTableLayers>();

function renderCabinetAndGutters(ctx: CanvasRenderingContext2D) {
  const cw = TOTAL_TABLE_WIDTH;
  const ch = TOTAL_TABLE_HEIGHT;
  const rand = makeRng(4207);

  // 1. Grained Walnut Outer Cabinet Frame
  const woodGrad = ctx.createLinearGradient(0, 0, cw, ch);
  woodGrad.addColorStop(0, "#754322");
  woodGrad.addColorStop(0.28, "#4D2712");
  woodGrad.addColorStop(0.65, "#603318");
  woodGrad.addColorStop(1, "#351A0A");

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(0, 0, cw, ch, 26);
  ctx.fillStyle = woodGrad;
  ctx.fill();
  ctx.clip();

  // Organic walnut wood grain streaks along cabinet
  ctx.strokeStyle = "rgba(22, 9, 3, 0.22)";
  ctx.lineWidth = 1.6;
  for (let x = 6; x < cw; x += 10) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(
      x + (rand() - 0.5) * 9,
      ch * 0.34,
      x + (rand() - 0.5) * 9,
      ch * 0.68,
      x + (rand() - 0.5) * 6,
      ch
    );
    ctx.stroke();
  }

  // Brushed antique-brass corner brackets
  const plate = 42;
  const brassGrad = ctx.createLinearGradient(0, 0, cw, ch);
  brassGrad.addColorStop(0, "#E7BE72");
  brassGrad.addColorStop(0.42, "#AE7C2E");
  brassGrad.addColorStop(0.76, "#DCB05D");
  brassGrad.addColorStop(1, "#8A5F1F");
  ctx.fillStyle = brassGrad;

  const corners: [number, number, number, number, number, number][] = [
    [0, 0, 26, 0, 0, 0],
    [cw - plate, 0, 0, 26, 0, 0],
    [0, ch - plate, 0, 0, 0, 26],
    [cw - plate, ch - plate, 0, 0, 26, 0],
  ];
  for (const [x, y, r1, r2, r3, r4] of corners) {
    ctx.beginPath();
    ctx.roundRect(x, y, plate, plate, [r1, r2, r3, r4]);
    ctx.fill();
  }

  // Subtle brass corner rivets
  const rivets: [number, number][] = [
    [13, 30],
    [30, 13],
    [cw - 13, 30],
    [cw - 30, 13],
    [13, ch - 30],
    [30, ch - 13],
    [cw - 13, ch - 30],
    [cw - 30, ch - 13],
  ];
  for (const [rx, ry] of rivets) {
    ctx.beginPath();
    ctx.arc(rx, ry, 2.1, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(65, 38, 10, 0.55)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(rx - 0.5, ry - 0.5, 1.0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 240, 200, 0.55)";
    ctx.fill();
  }

  // Engraved brass nameplate centered on the far walnut rail
  const plaqueW = 132;
  const plaqueH = 14;
  const plaqueX = (cw - plaqueW) / 2;
  const plaqueY = 6;
  ctx.beginPath();
  ctx.roundRect(plaqueX, plaqueY, plaqueW, plaqueH, 4);
  ctx.fillStyle = "#B88A3C";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 232, 180, 0.38)";
  ctx.lineWidth = 0.9;
  ctx.stroke();
  ctx.fillStyle = "rgba(42, 24, 8, 0.8)";
  ctx.font = "800 8.5px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("SHUFFLEBOARD", cw / 2, plaqueY + plaqueH / 2 + 0.5);

  // Outer warm rim bevel highlight
  ctx.beginPath();
  ctx.roundRect(1, 1, cw - 2, ch - 2, 25);
  ctx.strokeStyle = "rgba(255, 224, 178, 0.24)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 2. Deep Recessed Saddle-Leather Gutter Trough
  const gx = CABINET_RAIL;
  const gy = CABINET_RAIL;
  const gw = cw - CABINET_RAIL * 2;
  const gh = ch - CABINET_RAIL * 2;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(gx, gy, gw, gh, 12);
  const gutterGrad = ctx.createRadialGradient(
    cw / 2,
    PLANK_ORIGIN_Y + 180,
    40,
    cw / 2,
    ch / 2,
    gh * 0.65
  );
  gutterGrad.addColorStop(0, "#2A1912");
  gutterGrad.addColorStop(0.55, "#1C110C");
  gutterGrad.addColorStop(1, "#120A07");
  ctx.fillStyle = gutterGrad;
  ctx.fill();
  ctx.clip();

  // Subtle leather/felt stipple texture
  for (let i = 0; i < 650; i++) {
    const px = gx + rand() * gw;
    const py = gy + rand() * gh;
    ctx.fillStyle =
      rand() > 0.5 ? "rgba(255,214,170,0.035)" : "rgba(0,0,0,0.14)";
    ctx.fillRect(px, py, 2, 2);
  }

  // Subtle stitched saddle-leather perimeter inset line
  ctx.beginPath();
  ctx.roundRect(gx + 5, gy + 5, gw - 10, gh - 10, 9);
  ctx.strokeStyle = "rgba(182, 128, 78, 0.17)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Deep inner shadow cast by walnut cabinet walls onto the gutter floor
  const leftSh = ctx.createLinearGradient(gx, 0, gx + 18, 0);
  leftSh.addColorStop(0, "rgba(0,0,0,0.68)");
  leftSh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = leftSh;
  ctx.fillRect(gx, gy, 18, gh);

  const rightSh = ctx.createLinearGradient(gx + gw, 0, gx + gw - 18, 0);
  rightSh.addColorStop(0, "rgba(0,0,0,0.68)");
  rightSh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = rightSh;
  ctx.fillRect(gx + gw - 18, gy, 18, gh);

  const topSh = ctx.createLinearGradient(0, gy, 0, gy + 20);
  topSh.addColorStop(0, "rgba(0,0,0,0.72)");
  topSh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = topSh;
  ctx.fillRect(gx, gy, gw, 20);

  const botSh = ctx.createLinearGradient(0, gy + gh, 0, gy + gh - 16);
  botSh.addColorStop(0, "rgba(0,0,0,0.65)");
  botSh.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = botSh;
  ctx.fillRect(gx, gy + gh - 16, gw, 16);

  ctx.restore();

  // Inner dark cabinet lip border
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(gx, gy, gw, gh, 12);
  ctx.strokeStyle = "rgba(0, 0, 0, 0.7)";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
}

function renderMaplePlank(ctx: CanvasRenderingContext2D) {
  const px = PLANK_ORIGIN_X;
  const py = PLANK_ORIGIN_Y;
  const pw = PLANK_WIDTH;
  const ph = PLANK_LENGTH;
  const rand = makeRng(8841);

  // 1. Floating Maple Slab overhang shadow cast deep into recessed leather gutters
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.78)";
  ctx.shadowBlur = 22;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 9;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 5);
  ctx.fillStyle = "#5D3B1D";
  ctx.fill();
  ctx.restore();

  // Visible dark chamfered maple slab thickness lip (visible at far hanger end & near edge)
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(px - 1, py - 6, pw + 2, 10, [4, 4, 0, 0]);
  const farLipGrad = ctx.createLinearGradient(0, py - 6, 0, py + 4);
  farLipGrad.addColorStop(0, "#754C26");
  farLipGrad.addColorStop(0.6, "#A6733F");
  farLipGrad.addColorStop(1, "#C59258");
  ctx.fillStyle = farLipGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.roundRect(px - 1, py + ph - 3, pw + 2, 9, [0, 0, 4, 4]);
  const nearLipGrad = ctx.createLinearGradient(0, py + ph - 3, 0, py + ph + 6);
  nearLipGrad.addColorStop(0, "#B8844A");
  nearLipGrad.addColorStop(1, "#5C3919");
  ctx.fillStyle = nearLipGrad;
  ctx.fill();
  ctx.restore();

  // 2. 12-Strip Laminated Butcher-Block Hard-Rock Maple Surface
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 4);
  ctx.clip();

  const stripCount = 12;
  const stripW = pw / stripCount;
  const mapleTones = [
    "#ECD19D",
    "#DFB97C",
    "#F1D9AB",
    "#D7AC6C",
    "#E9C88E",
    "#E2BE82",
    "#F0D7A5",
    "#D9B071",
    "#E7C68B",
    "#DFBA7E",
    "#EED29E",
    "#D8AE6D",
  ];

  for (let i = 0; i < stripCount; i++) {
    const sx = px + i * stripW;
    const baseTone = mapleTones[i % mapleTones.length];
    const stripGrad = ctx.createLinearGradient(sx, 0, sx + stripW, 0);
    stripGrad.addColorStop(0, "rgba(120, 72, 28, 0.08)");
    stripGrad.addColorStop(0.5, "rgba(255, 245, 220, 0.06)");
    stripGrad.addColorStop(1, "rgba(102, 58, 20, 0.11)");

    ctx.fillStyle = baseTone;
    ctx.fillRect(sx, py, stripW + 0.5, ph);

    // Staggered butcher-block end-grain butt joints (subtle tonal variation)
    const numJoints = 2 + (i % 2);
    for (let j = 1; j <= numJoints; j++) {
      const jy = py + Math.round(((j / (numJoints + 1)) + (rand() - 0.5) * 0.14) * ph);
      const segTint =
        rand() > 0.5 ? "rgba(145, 92, 36, 0.07)" : "rgba(255, 244, 212, 0.06)";
      ctx.fillStyle = segTint;
      ctx.fillRect(sx, jy, stripW, ph - (jy - py));
      ctx.strokeStyle = "rgba(92, 54, 20, 0.18)";
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(sx, jy);
      ctx.lineTo(sx + stripW, jy);
      ctx.stroke();
    }

    // Subtle organic longitudinal maple wood-grain curves
    ctx.strokeStyle = "rgba(128, 76, 30, 0.13)";
    ctx.lineWidth = 0.9;
    const grainLines = 4;
    for (let g = 0; g < grainLines; g++) {
      const gx0 = sx + 3 + (g / grainLines) * (stripW - 6) + (rand() - 0.5) * 2;
      ctx.beginPath();
      ctx.moveTo(gx0, py);
      ctx.bezierCurveTo(
        gx0 + (rand() - 0.5) * 5,
        py + ph * 0.33,
        gx0 + (rand() - 0.5) * 5,
        py + ph * 0.67,
        gx0 + (rand() - 0.5) * 4,
        py + ph
      );
      ctx.stroke();
    }

    ctx.fillStyle = stripGrad;
    ctx.fillRect(sx, py, stripW, ph);

    // Crisp laminated glue seam
    if (i > 0) {
      ctx.strokeStyle = "rgba(86, 50, 20, 0.25)";
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(sx, py);
      ctx.lineTo(sx, py + ph);
      ctx.stroke();
    }
  }

  // Subtle side-to-side concave polish sheen (visually hints at the board cradle!)
  const cradleSheen = ctx.createLinearGradient(px, 0, px + pw, 0);
  cradleSheen.addColorStop(0, "rgba(110, 68, 28, 0.16)");
  cradleSheen.addColorStop(0.18, "rgba(255, 245, 220, 0.02)");
  cradleSheen.addColorStop(0.5, "rgba(255, 250, 232, 0.11)");
  cradleSheen.addColorStop(0.82, "rgba(255, 245, 220, 0.02)");
  cradleSheen.addColorStop(1, "rgba(110, 68, 28, 0.16)");
  ctx.fillStyle = cradleSheen;
  ctx.fillRect(px, py, pw, ph);

  // Subtle near-end shading to draw eye toward the illuminated scoring end
  const depthGrad = ctx.createLinearGradient(0, py, 0, py + ph);
  depthGrad.addColorStop(0, "rgba(255, 246, 220, 0.09)");
  depthGrad.addColorStop(0.45, "rgba(255, 240, 200, 0.0)");
  depthGrad.addColorStop(1, "rgba(72, 40, 14, 0.14)");
  ctx.fillStyle = depthGrad;
  ctx.fillRect(px, py, pw, ph);

  // 3. Inlaid Dark-Walnut Scoring Lines & Wood-Burned Graphics
  const inlayColor = "rgba(68, 36, 14, 0.78)";
  const drawScoringLine = (lineY: number, width: number, dashed = false) => {
    ctx.save();
    ctx.beginPath();
    if (dashed) ctx.setLineDash([8, 6]);
    ctx.moveTo(px + 2, py + lineY);
    ctx.lineTo(px + pw - 2, py + lineY);
    ctx.strokeStyle = inlayColor;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.setLineDash([]);
    // Tiny warm bevel highlight immediately beneath inlay
    if (!dashed) {
      ctx.beginPath();
      ctx.moveTo(px + 2, py + lineY + width * 0.75);
      ctx.lineTo(px + pw - 2, py + lineY + width * 0.75);
      ctx.strokeStyle = "rgba(255, 245, 214, 0.25)";
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.restore();
  };

  // Subtle crimson/gold zone tint wash inside 3-pt band
  const z3Tint = ctx.createLinearGradient(0, py, 0, py + LINE_3_Y);
  z3Tint.addColorStop(0, "rgba(180, 120, 32, 0.14)");
  z3Tint.addColorStop(1, "rgba(180, 120, 32, 0.02)");
  ctx.fillStyle = z3Tint;
  ctx.fillRect(px, py, pw, LINE_3_Y);

  // 3-pt & 2-pt lines + small brass diamond edge ticks
  drawScoringLine(LINE_3_Y, 3);
  drawScoringLine(LINE_2_Y, 3);

  // Foul line (regulation double line)
  drawScoringLine(FOUL_LINE_Y - 2, 2.5);
  drawScoringLine(FOUL_LINE_Y + 2.5, 2.5);
  ctx.fillStyle = "rgba(92, 34, 18, 0.56)";
  ctx.font = "800 10px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("FOUL  LINE", px + pw / 2, py + FOUL_LINE_Y + 9);

  // Launch apron subtle boundary
  ctx.save();
  ctx.fillStyle = "rgba(68, 38, 16, 0.055)";
  ctx.fillRect(px, py + LAUNCH_LINE_Y, pw, ph - LAUNCH_LINE_Y);
  ctx.restore();
  drawScoringLine(LAUNCH_LINE_Y, 1.4, true);

  // Subtle wood-burned brass edge ticks at scoring lines
  for (const ly of [LINE_3_Y, LINE_2_Y]) {
    for (const sx of [px + 10, px + pw - 10]) {
      ctx.save();
      ctx.translate(sx, py + ly);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "rgba(185, 134, 52, 0.72)";
      ctx.fillRect(-3, -3, 6, 6);
      ctx.restore();
    }
  }

  // Large translucent wood-burned serif scoring numerals (wood grain shows through!)
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "rgba(72, 38, 14, 0.40)";
  ctx.font = "800 72px Georgia, 'Times New Roman', serif";
  ctx.fillText("3", px + pw / 2, py + 62);
  ctx.font = "800 76px Georgia, 'Times New Roman', serif";
  ctx.fillText("2", px + pw / 2, py + 186);
  ctx.font = "800 84px Georgia, 'Times New Roman', serif";
  ctx.fillText("1", px + pw / 2, py + 336);
  ctx.restore();

  // Subtle centerline sighting chevrons down the runway
  ctx.save();
  ctx.strokeStyle = "rgba(88, 48, 20, 0.22)";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const cy of [520, 620, 720, 820]) {
    ctx.beginPath();
    ctx.moveTo(px + pw / 2 - 11, py + cy + 6);
    ctx.lineTo(px + pw / 2, py + cy - 6);
    ctx.lineTo(px + pw / 2 + 11, py + cy + 6);
    ctx.stroke();

    // Small flank sighting dots
    ctx.fillStyle = "rgba(88, 48, 20, 0.16)";
    ctx.beginPath();
    ctx.arc(px + 68, py + cy, 2.2, 0, Math.PI * 2);
    ctx.arc(px + pw - 68, py + cy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Subtle Hanger zone label at far lip
  ctx.fillStyle = "rgba(120, 72, 20, 0.5)";
  ctx.font = "800 8.5px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("HANGER · 4 PTS", px + pw / 2, py + 6);

  // 4. Dual Overhead Lounge Lamp Warm Specular Pools
  for (const frac of [0.22, 0.64]) {
    const lampY = py + ph * frac;
    const poolGrad = ctx.createRadialGradient(
      px + pw / 2,
      lampY,
      12,
      px + pw / 2,
      lampY,
      240
    );
    poolGrad.addColorStop(0, "rgba(255, 248, 224, 0.20)");
    poolGrad.addColorStop(0.55, "rgba(255, 242, 208, 0.05)");
    poolGrad.addColorStop(1, "rgba(255, 242, 208, 0)");
    ctx.fillStyle = poolGrad;
    ctx.fillRect(px, py, pw, ph);
  }

  // 5. Shimmering Silicone-Wax Powder Micro-Specks across polymer surface
  for (let i = 0; i < 480; i++) {
    const wx = px + 4 + rand() * (pw - 8);
    const wy = py + 4 + rand() * (ph - 8);
    const sz = rand() > 0.85 ? 1.8 : 1.1;
    ctx.fillStyle =
      rand() > 0.35
        ? `rgba(255, 250, 232, ${0.14 + rand() * 0.22})`
        : `rgba(180, 128, 60, ${0.09 + rand() * 0.12})`;
    ctx.beginPath();
    ctx.arc(wx, wy, sz * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // Crisp gold hanger-edge hairline shimmer along y = 0
  ctx.strokeStyle = "rgba(255, 226, 152, 0.58)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px + 2, py + 1);
  ctx.lineTo(px + pw - 2, py + 1);
  ctx.stroke();

  // Subtle perimeter polymer border bevel
  ctx.strokeStyle = "rgba(255, 242, 212, 0.28)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(px + 0.75, py + 0.75, pw - 1.5, ph - 1.5, 4);
  ctx.stroke();

  ctx.restore();
}

function getCachedTableLayers(dpr: number): CachedTableLayers | null {
  if (typeof document === "undefined") return null;
  const cacheScale = Math.min(2, Math.max(1, Math.round(dpr * 2) / 2));
  const existing = cachedLayers.get(cacheScale);
  if (existing) return existing;

  const cab = document.createElement("canvas");
  cab.width = Math.round(TOTAL_TABLE_WIDTH * cacheScale);
  cab.height = Math.round(TOTAL_TABLE_HEIGHT * cacheScale);
  const cCtx = cab.getContext("2d");

  const plank = document.createElement("canvas");
  plank.width = Math.round(TOTAL_TABLE_WIDTH * cacheScale);
  plank.height = Math.round(TOTAL_TABLE_HEIGHT * cacheScale);
  const pCtx = plank.getContext("2d");

  if (!cCtx || !pCtx) return null;

  cCtx.scale(cacheScale, cacheScale);
  renderCabinetAndGutters(cCtx);

  pCtx.scale(cacheScale, cacheScale);
  renderMaplePlank(pCtx);

  const layers = { cabinetAndGutters: cab, maplePlank: plank };
  if (cachedLayers.size >= 4) {
    const firstKey = cachedLayers.keys().next().value;
    if (firstKey !== undefined) cachedLayers.delete(firstKey);
  }
  cachedLayers.set(cacheScale, layers);
  return layers;
}

/* ---- 3D Lathed Chrome-Steel Weighted Puck Renderer ---- */
function drawPuck3D(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    theta: number;
    color: PuckColor;
    falling?: boolean;
    fallProgress?: number;
    tiltAngle?: number;
    overhang?: number;
    inGutter?: boolean;
    highlightGold?: boolean;
    badge?: string | null;
    opacity?: number;
  }
) {
  const {
    x,
    y,
    theta,
    color,
    falling = false,
    fallProgress = 0,
    tiltAngle = -Math.PI / 2,
    overhang = 0,
    inGutter = false,
    highlightGold = false,
    badge = null,
    opacity = 1,
  } = opts;

  const lx = PLANK_ORIGIN_X + x;
  const ly = PLANK_ORIGIN_Y + y;

  const fp = inGutter ? 1 : falling ? clamp(fallProgress, 0, 1) : 0;
  const easedFall = 1 - (1 - fp) * (1 - fp);
  const scale = 1 - 0.16 * easedFall;
  const r = PUCK_RADIUS * scale;

  ctx.save();
  ctx.globalAlpha = opacity;

  // 1. Directional cast shadow (shifts with overhead lamp & deepens on overhang/gutter)
  const txOff = (x - PLANK_WIDTH * 0.5) / (PLANK_WIDTH * 0.5);
  const shX = lx + txOff * 3.5 + (inGutter ? 1.5 : 1.0);
  const shY = ly + (inGutter ? 2.5 : 4.2 + overhang * 4.5);
  const shAlpha = inGutter ? 0.55 : 0.44 - easedFall * 0.12;
  const shGrad = ctx.createRadialGradient(shX, shY, r * 0.35, shX, shY, r * 1.24);
  shGrad.addColorStop(0, `rgba(0, 0, 0, ${shAlpha})`);
  shGrad.addColorStop(0.75, `rgba(0, 0, 0, ${shAlpha * 0.55})`);
  shGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.beginPath();
  ctx.arc(shX, shY, r * 1.24, 0, Math.PI * 2);
  ctx.fillStyle = shGrad;
  ctx.fill();

  // Golden hanger shimmer aura
  if (highlightGold && !inGutter && !falling) {
    const glow = ctx.createRadialGradient(lx, ly, r * 0.85, lx, ly, r * 1.65);
    glow.addColorStop(0, "rgba(252, 211, 77, 0.58)");
    glow.addColorStop(0.55, "rgba(250, 204, 21, 0.18)");
    glow.addColorStop(1, "rgba(250, 204, 21, 0)");
    ctx.beginPath();
    ctx.arc(lx, ly, r * 1.65, 0, Math.PI * 2);
    ctx.fillStyle = glow;
    ctx.fill();
  }

  // Apply gentle tumble foreshortening only mid-fall over the plank edge
  ctx.save();
  ctx.translate(lx, ly);
  if (falling && !inGutter && fp > 0.02 && fp < 0.96) {
    const wobble = Math.sin(fp * Math.PI);
    const squash = 1 - wobble * 0.24;
    ctx.rotate(tiltAngle);
    ctx.scale(squash, 1);
    ctx.rotate(-tiltAngle);
  }

  // 2. Machined Chrome-Steel Skirt / Outer Ring (subtle rotating anisotropic brushed sheen)
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.clip();

  const steelGrad = ctx.createLinearGradient(-r, -r, r, r);
  steelGrad.addColorStop(0, "#F3F4F6");
  steelGrad.addColorStop(0.24, "#9CA3AF");
  steelGrad.addColorStop(0.48, "#FFFFFF");
  steelGrad.addColorStop(0.72, "#6B7280");
  steelGrad.addColorStop(1, "#D1D5DB");
  ctx.fillStyle = steelGrad;
  ctx.fillRect(-r, -r, r * 2, r * 2);

  // Subtle rotating brushed-steel reflection wedges linked to theta
  ctx.save();
  ctx.rotate(theta * 0.85);
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.22)";
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, -0.22, 0.22);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.restore();

  // Outer chamfer dark crisp outline
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.strokeStyle = highlightGold
    ? "rgba(253, 224, 71, 0.92)"
    : "rgba(17, 24, 39, 0.55)";
  ctx.lineWidth = highlightGold ? 2.1 : 1.1;
  ctx.stroke();

  // Inner dark groove bezel separating chrome collar from domed cap
  const capR = r * 0.72;
  ctx.beginPath();
  ctx.arc(0, 0, capR + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(30, 32, 38, 0.65)";
  ctx.fill();

  // 3. Glossy Domed Polymer Cap (Crimson Red / Cobalt Blue)
  const capGrad = ctx.createRadialGradient(
    -capR * 0.28,
    -capR * 0.3,
    capR * 0.1,
    0,
    0,
    capR
  );
  if (color === "red") {
    capGrad.addColorStop(0, "#FF6B6B");
    capGrad.addColorStop(0.35, "#DC2626");
    capGrad.addColorStop(0.82, "#991B1B");
    capGrad.addColorStop(1, "#621212");
  } else {
    capGrad.addColorStop(0, "#60A5FA");
    capGrad.addColorStop(0.35, "#2563EB");
    capGrad.addColorStop(0.82, "#1D4ED8");
    capGrad.addColorStop(1, "#172554");
  }
  ctx.beginPath();
  ctx.arc(0, 0, capR, 0, Math.PI * 2);
  ctx.fillStyle = capGrad;
  ctx.fill();

  // Inner decorative chrome ring + spinning orientation emblem (makes English curl readable!)
  ctx.strokeStyle = "rgba(255, 255, 255, 0.36)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, capR * 0.66, 0, Math.PI * 2);
  ctx.stroke();

  ctx.save();
  ctx.rotate(theta);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.52)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, capR * 0.42, -0.5, 0.5);
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
  ctx.beginPath();
  ctx.arc(capR * 0.42, 0, Math.max(1.5, r * 0.085), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Crisp overhead lamp specular glint
  ctx.beginPath();
  ctx.ellipse(
    -capR * 0.3,
    -capR * 0.32,
    capR * 0.3,
    capR * 0.16,
    -Math.PI / 4,
    0,
    Math.PI * 2
  );
  ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
  ctx.fill();

  // Darken naturally when sitting inside recessed shadowed gutter
  if (easedFall > 0.01) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(10, 6, 4, ${easedFall * 0.44})`;
    ctx.fill();
  }

  ctx.restore();

  // 4. Optional crisp scoring badge pill (+1, +2, +3, ★4)
  if (badge && !inGutter && !falling) {
    ctx.save();
    ctx.font = "800 9.5px Inter, system-ui, sans-serif";
    const textW = ctx.measureText(badge).width;
    const pillW = Math.max(22, textW + 10);
    const pillH = 14;
    const bx = lx - pillW / 2;
    const by = ly - r - pillH - 2;
    ctx.beginPath();
    ctx.roundRect(bx, by, pillW, pillH, 7);
    ctx.fillStyle = badge.includes("4")
      ? "#D97706"
      : "rgba(18, 14, 11, 0.88)";
    ctx.fill();
    ctx.strokeStyle = badge.includes("4")
      ? "rgba(254, 240, 138, 0.9)"
      : "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#FFF8E7";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(badge, lx, by + pillH / 2 + 0.5);
    ctx.restore();
  }

  ctx.restore();
}

function drawFullTableScene(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  plankPucks: Array<{
    id: string;
    x: number;
    y: number;
    theta: number;
    color: PuckColor;
    falling?: boolean;
    fallProgress?: number;
    tiltAngle?: number;
    overhang?: number;
    highlightGold?: boolean;
    badge?: string | null;
    opacity?: number;
  }>,
  gutterPucks: GutterPuck[],
  trails: Map<string, Array<{ x: number; y: number }>>,
  extras?: () => void
) {
  const layers = getCachedTableLayers(dpr);
  if (layers) {
    // Ground shadow beneath the walnut cabinet
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.72)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 12;
    ctx.beginPath();
    ctx.roundRect(2, 2, TOTAL_TABLE_WIDTH - 4, TOTAL_TABLE_HEIGHT - 4, 26);
    ctx.fillStyle = "#140B06";
    ctx.fill();
    ctx.restore();

    ctx.drawImage(
      layers.cabinetAndGutters,
      0,
      0,
      TOTAL_TABLE_WIDTH,
      TOTAL_TABLE_HEIGHT
    );
  } else {
    renderCabinetAndGutters(ctx);
  }

  // Draw settled gutter pucks + deep-falling pucks beneath the overhanging maple slab
  for (const g of gutterPucks) {
    drawPuck3D(ctx, {
      x: g.x,
      y: g.y,
      theta: g.theta,
      color: g.color,
      inGutter: true,
    });
  }
  for (const p of plankPucks) {
    if (p.falling && (p.fallProgress ?? 1) >= 0.32) {
      drawPuck3D(ctx, {
        ...p,
        falling: true,
      });
    }
  }

  // Draw floating maple slab above the gutter floor (true 3D lip overhang!)
  if (layers) {
    ctx.drawImage(
      layers.maplePlank,
      0,
      0,
      TOTAL_TABLE_WIDTH,
      TOTAL_TABLE_HEIGHT
    );
  } else {
    renderMaplePlank(ctx);
  }

  // Ephemeral satin wax wake trails on the maple surface
  if (trails.size > 0) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const pts of trails.values()) {
      if (pts.length < 2) continue;
      for (let i = 1; i < pts.length; i++) {
        const alpha = (i / pts.length) * 0.14;
        ctx.strokeStyle = `rgba(255, 250, 232, ${alpha})`;
        ctx.lineWidth = PUCK_RADIUS * (0.45 + 0.5 * (i / pts.length));
        ctx.beginPath();
        ctx.moveTo(PLANK_ORIGIN_X + pts[i - 1].x, PLANK_ORIGIN_Y + pts[i - 1].y);
        ctx.lineTo(PLANK_ORIGIN_X + pts[i].x, PLANK_ORIGIN_Y + pts[i].y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Draw early-falling pucks tipping over the maple lip cleanly without pop
  for (const p of plankPucks) {
    if (p.falling && (p.fallProgress ?? 1) < 0.32) {
      drawPuck3D(ctx, {
        ...p,
        falling: true,
      });
    }
  }

  // Draw plank-supported pucks cleanly above maple surface
  for (const p of plankPucks) {
    if (!p.falling) {
      drawPuck3D(ctx, p);
    }
  }

  if (extras) extras();
}

function drawScoringCamCanvas(
  canvas: HTMLCanvasElement | null,
  dpr: number,
  plankPucks: Parameters<typeof drawFullTableScene>[2],
  gutterPucks: GutterPuck[],
  trails: Map<string, Array<{ x: number; y: number }>>
) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.round(rect.width);
  const cssH = Math.round(rect.height);
  if (cssW < 40 || cssH < 40) return;

  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Tightly crop the scoring head (x ∈ [-28, PLANK_WIDTH + 28], y ∈ [-52, FOUL_LINE_Y + 12])
  // so every millimeter of line clearance & hanger overhang reads crystal clear
  const srcX = PLANK_ORIGIN_X - 28;
  const srcY = PLANK_ORIGIN_Y - 52;
  const srcW = PLANK_WIDTH + 56;
  const srcH = FOUL_LINE_Y + 64;
  const scale = Math.min(cssW / srcW, cssH / srcH);
  const offsetX = (cssW - srcW * scale) / 2 - srcX * scale;
  const offsetY = (cssH - srcH * scale) / 2 - srcY * scale;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.fillStyle = "#160E09";
  ctx.fillRect(0, 0, cssW, cssH);
  ctx.translate(offsetX, offsetY);
  ctx.scale(scale, scale);

  drawFullTableScene(ctx, dpr, plankPucks, gutterPucks, trails);
  ctx.restore();
}

function PuckPip({
  color,
  filled,
  size = 12,
}: {
  color: PuckColor;
  filled: boolean;
  size?: number;
}) {
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        display: "inline-block",
        flexShrink: 0,
        background: filled
          ? color === "red"
            ? "radial-gradient(circle at 35% 32%, #FCA5A5 0%, #DC2626 48%, #7F1D1D 100%)"
            : "radial-gradient(circle at 35% 32%, #93C5FD 0%, #2563EB 48%, #1E3A8A 100%)"
          : "rgba(255,255,255,0.08)",
        border: filled
          ? "1.5px solid rgba(229, 231, 235, 0.88)"
          : "1px solid rgba(255,255,255,0.16)",
        boxShadow: filled
          ? "0 1px 3px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(0,0,0,0.22)"
          : "none",
        opacity: filled ? 1 : 0.4,
      }}
    />
  );
}

interface PointerSample {
  sx: number;
  sy: number;
  t: number;
}

const SPIN_STEPS = [-1, -0.5, 0, 0.5, 1] as const;

function buildPreShotMeta(
  shot: ShuffleboardLastShot,
  state: ShuffleboardState,
  p1Id: MemberId,
  p2Id: MemberId
) {
  const preRemaining: Record<MemberId, number> = { ...state.pucksRemaining };
  if (!shot.roundEnd) {
    preRemaining[shot.by] = Math.min(
      PUCKS_PER_PLAYER_PER_ROUND,
      (preRemaining[shot.by] ?? 0) + 1
    );
  } else {
    preRemaining[shot.by] = 1;
    const other = shot.by === p1Id ? p2Id : p1Id;
    preRemaining[other] = 0;
  }

  const preScores: Record<MemberId, number> = shot.roundEnd
    ? {
        [p1Id]:
          shot.roundEnd.scorerId === p1Id
            ? shot.roundEnd.scoresAfter[p1Id] - shot.roundEnd.pointsAwarded
            : shot.roundEnd.scoresAfter[p1Id],
        [p2Id]:
          shot.roundEnd.scorerId === p2Id
            ? shot.roundEnd.scoresAfter[p2Id] - shot.roundEnd.pointsAwarded
            : shot.roundEnd.scoresAfter[p2Id],
      }
    : { ...state.scores };

  return {
    seq: shot.seq,
    preScores,
    preRemaining,
    preRound: shot.roundEnd ? shot.roundEnd.roundNumber : state.round,
    preHammerId: shot.roundEnd ? shot.by : state.hammerId,
    roundEnd: shot.roundEnd ?? null,
    summary: shot.summary,
    by: shot.by,
    foulCount: shot.foulPuckIds.length,
  };
}

export function ShuffleboardBoard({
  game,
  currentUser,
  submitting,
  onMakeMove,
  onSyncNow,
  onRespondInvite,
  onForfeit,
  onRematch,
  onBack,
}: {
  game: FamilyGame;
  currentUser: MemberId;
  submitting: boolean;
  onMakeMove: (move: ShuffleboardMove) => void;
  onSyncNow?: () => void;
  onRespondInvite: (decision: "accept" | "decline" | "cancel") => void;
  onForfeit: () => void;
  onRematch: () => void;
  onBack: () => void;
}) {
  const { memberById } = useMembers();
  const state = useMemo(
    () =>
      isShuffleboardState(game.state)
        ? game.state
        : createInitialShuffleboardState(game.players),
    [game.state, game.players]
  );

  const [p1Id, p2Id] = game.players;
  const p1 = memberById(p1Id);
  const p2 = memberById(p2Id);
  const isPassAndPlay = game.mode === "pass_and_play";
  const isActive = game.status === "active";
  const isCompleted = game.status === "completed";
  const isParticipant = game.players.includes(currentUser);
  const isPendingForMe =
    game.status === "pending" && game.opponentId === currentUser;
  const isPendingByMe =
    game.status === "pending" && game.challengerId === currentUser;

  // Lock page scroll completely while inside full-screen Shuffleboard + Escape to exit
  useEffect(() => {
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setConfirmForfeit((open) => {
          if (open) return false;
          onBack();
          return false;
        });
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [onBack]);

  // Measure full arena width (desktop side panels vs mobile compact HUD) and canvas stage
  const rootRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [arenaW, setArenaW] = useState<number>(390);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 390,
    h: 700,
  });

  useEffect(() => {
    const rootEl = rootRef.current;
    const stageEl = stageRef.current;
    if (!rootEl || !stageEl) return;
    const update = () => {
      const rr = rootEl.getBoundingClientRect();
      const sr = stageEl.getBoundingClientRect();
      if (rr.width > 0) setArenaW(rr.width);
      if (sr.width > 0 && sr.height > 0) {
        setStageSize({ w: sr.width, h: sr.height });
      }
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(rootEl);
      ro.observe(stageEl);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const isWide = arenaW >= 780;
  const vp = useMemo(
    () => computeTableViewport(stageSize.w, stageSize.h),
    [stageSize.w, stageSize.h]
  );

  // Local UI, gesture, audio, round-end banner & animation state
  const [draftX, setDraftX] = useState<number>(PLANK_WIDTH / 2);
  const [draftY, setDraftY] = useState<number>(LAUNCH_DEFAULT_Y);
  const [spinTrim, setSpinTrim] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [liveFlickSpeed, setLiveFlickSpeed] = useState<number>(0);
  const [liveFlickVec, setLiveFlickVec] = useState<{
    vx: number;
    vy: number;
  } | null>(null);
  const [isAnimating, setIsAnimating] = useState<boolean>(false);
  const [confirmForfeit, setConfirmForfeit] = useState<boolean>(false);
  const [shotToast, setShotToast] = useState<string | null>(null);
  const [mobileLoupeOpen, setMobileLoupeOpen] = useState<boolean>(false);
  const [pendingRoundEnd, setPendingRoundEnd] =
    useState<ShuffleboardRoundEnd | null>(null);
  const [muted, setMuted] = useState<boolean>(false);

  const mutedRef = useRef<boolean>(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const animFramesRef = useRef<ShuffleboardFramePuck[][]>([]);
  const animSoundEventsRef = useRef<ShuffleboardSoundEvent[]>([]);
  const animNextSoundIdxRef = useRef<number>(0);
  const animStartRef = useRef<number>(0);
  const animRafRef = useRef<number | null>(null);
  const animTrailsRef = useRef<Map<string, Array<{ x: number; y: number }>>>(
    new Map()
  );
  const animMetaRef = useRef<{
    seq: number;
    preScores: Record<MemberId, number>;
    preRemaining: Record<MemberId, number>;
    preRound: number;
    preHammerId: MemberId;
    roundEnd: ShuffleboardRoundEnd | null;
    summary: string;
    by: MemberId;
    foulCount: number;
  } | null>(null);
  const lastAnimatedSeqRef = useRef<number>(state.lastShot?.seq ?? 0);
  const shotToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    offsetX: number;
    offsetY: number;
    samples: PointerSample[];
    startX: number;
    startY: number;
    fired: boolean;
  }>({
    active: false,
    pointerId: -1,
    offsetX: 0,
    offsetY: 0,
    samples: [],
    startX: 0,
    startY: 0,
    fired: false,
  });

  // Hydrate persisted mute preference
  useEffect(() => {
    const saved = loadShuffleboardMuted();
    setMuted(saved);
    mutedRef.current = saved;
  }, []);

  const toggleMuted = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      saveShuffleboardMuted(next);
      if (next) {
        stopWaxSlideAudio();
      } else {
        primeShuffleboardAudio();
      }
      return next;
    });
  }, []);

  // Cleanup audio & RAF on unmount
  useEffect(() => {
    return () => {
      stopWaxSlideAudio();
      if (shotToastTimerRef.current) clearTimeout(shotToastTimerRef.current);
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
      }
    };
  }, []);

  // Keep latest sync callback in a ref so parent re-renders never reset the 2.5s timer
  const onSyncNowRef = useRef(onSyncNow);
  onSyncNowRef.current = onSyncNow;
  const hasSync = Boolean(onSyncNow);

  // Fast 2.5s opponent-turn polling for live cross-device play
  const waitingForRemoteOpponent =
    game.mode === "remote" &&
    isActive &&
    game.currentTurnId !== currentUser &&
    !isAnimating &&
    hasSync;

  useEffect(() => {
    if (!waitingForRemoteOpponent || !hasSync) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        onSyncNowRef.current?.();
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [waitingForRemoteOpponent, hasSync]);

  const activeShooterId = game.currentTurnId || p1Id;
  const activeColor: PuckColor =
    state.colors[activeShooterId] || (activeShooterId === p1Id ? "red" : "blue");

  const canShootNow =
    isActive &&
    isParticipant &&
    !submitting &&
    !isAnimating &&
    !pendingRoundEnd &&
    (isPassAndPlay || game.currentTurnId === currentUser);

  // Cancel any in-flight drag immediately if turn/match state disables shooting
  useEffect(() => {
    if (!canShootNow && dragRef.current.active) {
      dragRef.current.active = false;
      setIsDragging(false);
      setLiveFlickSpeed(0);
      setLiveFlickVec(null);
      setDraftY(LAUNCH_DEFAULT_Y);
    }
  }, [canShootNow]);

  const showToast = useCallback((msg: string, ms = 3200) => {
    setShotToast(msg);
    if (shotToastTimerRef.current) clearTimeout(shotToastTimerRef.current);
    shotToastTimerRef.current = setTimeout(() => setShotToast(null), ms);
  }, []);

  const startShotAnimation = useCallback(
    (
      prePucks: ShuffleboardPuck[],
      preGutterPucks: GutterPuck[],
      newPuck: { id: string; owner: MemberId; color: PuckColor },
      move: ShuffleboardMove,
      meta: Omit<NonNullable<typeof animMetaRef.current>, "roundEnd"> & {
        roundEnd?: ShuffleboardRoundEnd | null;
      }
    ) => {
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      stopWaxSlideAudio();

      const sim = simulateShuffleboardShot(
        prePucks,
        preGutterPucks,
        newPuck,
        move,
        { recordFrames: true }
      );

      animFramesRef.current = sim.frames;
      animSoundEventsRef.current = sim.soundEvents;
      animNextSoundIdxRef.current = 0;
      animStartRef.current = performance.now();
      animTrailsRef.current = new Map();
      animMetaRef.current = {
        ...meta,
        roundEnd: meta.roundEnd ?? null,
      };
      setShotToast(null);
      setPendingRoundEnd(null);
      setIsAnimating(true);
    },
    []
  );

  // Auto-animate incoming remote opponent shots & cleanly unwind optimistic rollbacks
  useEffect(() => {
    const seq = state.lastShot?.seq ?? 0;
    if (seq < lastAnimatedSeqRef.current) {
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      stopWaxSlideAudio();
      setIsAnimating(false);
      setPendingRoundEnd(null);
      lastAnimatedSeqRef.current = seq;
      return;
    }
    if (seq > lastAnimatedSeqRef.current && state.lastShot) {
      lastAnimatedSeqRef.current = seq;
      const shot = state.lastShot;
      startShotAnimation(
        shot.prePucks,
        shot.preGutterPucks,
        { id: shot.puckId, owner: shot.by, color: shot.color },
        shot.move,
        buildPreShotMeta(shot, state, p1Id, p2Id)
      );
    }
  }, [state, p1Id, p2Id, startShotAnimation]);

  // Reset draft puck & spin cleanly to center baseline when turn/round changes
  useEffect(() => {
    setDraftX(PLANK_WIDTH / 2);
    setDraftY(LAUNCH_DEFAULT_Y);
    setSpinTrim(0);
    setLiveFlickSpeed(0);
    setLiveFlickVec(null);
  }, [state.shotCount, state.round, pendingRoundEnd]);

  // Static display pucks (either live round pucks, or frozen roundEnd snapshot while reviewing!)
  const displayedPlankPucks = useMemo(() => {
    if (pendingRoundEnd) return pendingRoundEnd.finalPucks;
    return state.pucks;
  }, [pendingRoundEnd, state.pucks]);

  const displayedGutterPucks = useMemo(() => {
    if (pendingRoundEnd) return pendingRoundEnd.finalGutterPucks;
    return state.gutterPucks;
  }, [pendingRoundEnd, state.gutterPucks]);

  const liveScoring = useMemo(
    () => evaluateBoardScoring(displayedPlankPucks, game.players),
    [displayedPlankPucks, game.players]
  );

  // Convert plank pucks into renderable objects with golden Hanger halos & score pills
  const staticRenderPucks = useMemo(() => {
    const out: Parameters<typeof drawFullTableScene>[2] = displayedPlankPucks.map(
      (p) => {
        const zone = liveScoring.puckZones[p.id];
        const pts = liveScoring.puckPoints[p.id] ?? 0;
        const isScoring = pendingRoundEnd
          ? pendingRoundEnd.scoringPuckIds.includes(p.id)
          : liveScoring.scoringPuckIds.includes(p.id);
        const isHanger = zone === "hanger";
        const badge = isHanger
          ? "★4"
          : isScoring && pts > 0
            ? `+${pts}`
            : null;
        return {
          id: p.id,
          x: p.x,
          y: p.y,
          theta: p.theta,
          color: p.color,
          overhang: computeOverhang(p.x, p.y),
          highlightGold: isHanger || (Boolean(pendingRoundEnd) && isScoring),
          badge,
        };
      }
    );

    if (canShootNow) {
      out.push({
        id: "__draft__",
        x: draftX,
        y: draftY,
        theta: spinTrim * 0.65,
        color: activeColor,
        overhang: 0,
        highlightGold: false,
        badge: null,
      });
    }
    return out;
  }, [
    displayedPlankPucks,
    liveScoring,
    pendingRoundEnd,
    canShootNow,
    draftX,
    draftY,
    spinTrim,
    activeColor,
  ]);

  // Static Canvas Render (main board + scoring-end close-up cam + optional mobile loupe)
  useEffect(() => {
    if (isAnimating) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(vp.stageW * dpr);
    const targetH = Math.round(vp.stageH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const emptyTrails = new Map<string, Array<{ x: number; y: number }>>();

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, vp.stageW, vp.stageH);
    ctx.translate(vp.originX, vp.originY);
    ctx.scale(vp.scale, vp.scale);

    drawFullTableScene(
      ctx,
      dpr,
      staticRenderPucks,
      displayedGutterPucks,
      emptyTrails,
      () => {
        if (!canShootNow) return;

        const px = PLANK_ORIGIN_X + draftX;
        const py = PLANK_ORIGIN_Y + draftY;

        // Subtle flick guide chevrons above the ready puck when idle
        if (!isDragging) {
          ctx.save();
          ctx.strokeStyle = "rgba(255, 250, 232, 0.7)";
          ctx.lineWidth = 2.4;
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          for (const dy of [-34, -46]) {
            ctx.beginPath();
            ctx.moveTo(px - 9, py + dy + 6);
            ctx.lineTo(px, py + dy - 2);
            ctx.lineTo(px + 9, py + dy + 6);
            ctx.stroke();
          }
          ctx.restore();

          // Subtle curved English spin preview indicator arcs if spinTrim != 0
          if (Math.abs(spinTrim) > 0.05) {
            ctx.save();
            ctx.strokeStyle = "rgba(253, 224, 71, 0.85)";
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(px, py - PUCK_RADIUS - 4);
            ctx.quadraticCurveTo(
              px + spinTrim * 10,
              py - 110,
              px + spinTrim * 42,
              py - 200
            );
            ctx.stroke();
            ctx.restore();
          }
        } else if (liveFlickVec && liveFlickSpeed > 180) {
          // Subtle speed-colored momentum ribbon trailing behind the flicked puck
          const ratio = clamp(
            (liveFlickSpeed - MIN_LAUNCH_SPEED) /
              (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED),
            0,
            1
          );
          const ribbonColor =
            ratio < 0.35
              ? "#4ADE80"
              : ratio < 0.68
                ? "#FACC15"
                : "#F87171";
          const mag = Math.hypot(liveFlickVec.vx, liveFlickVec.vy) || 1;
          const dirX = liveFlickVec.vx / mag;
          const dirY = liveFlickVec.vy / mag;
          const len = 28 + ratio * 74;

          ctx.save();
          const grad = ctx.createLinearGradient(
            px,
            py,
            px - dirX * len,
            py - dirY * len
          );
          grad.addColorStop(0, ribbonColor);
          grad.addColorStop(1, "rgba(255,255,255,0)");
          ctx.strokeStyle = grad;
          ctx.lineWidth = 10;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px - dirX * len, py - dirY * len);
          ctx.stroke();

          // Short forward launch trajectory arrow
          ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 5]);
          ctx.beginPath();
          ctx.moveTo(px + dirX * (PUCK_RADIUS + 4), py + dirY * (PUCK_RADIUS + 4));
          ctx.lineTo(
            px + dirX * (PUCK_RADIUS + 68 + ratio * 60),
            py + dirY * (PUCK_RADIUS + 68 + ratio * 60)
          );
          ctx.stroke();
          ctx.restore();
        }
      }
    );

    ctx.restore();

    // Update Scoring-End Close-Up Cam(s) without draft puck
    const camPucks = staticRenderPucks.filter((p) => p.id !== "__draft__");
    drawScoringCamCanvas(
      camCanvasRef.current,
      dpr,
      camPucks,
      displayedGutterPucks,
      emptyTrails
    );
    if (mobileLoupeOpen) {
      drawScoringCamCanvas(
        loupeCanvasRef.current,
        dpr,
        camPucks,
        displayedGutterPucks,
        emptyTrails
      );
    }
  }, [
    isAnimating,
    vp,
    staticRenderPucks,
    displayedGutterPucks,
    canShootNow,
    draftX,
    draftY,
    spinTrim,
    isDragging,
    liveFlickVec,
    liveFlickSpeed,
    mobileLoupeOpen,
    isWide,
    arenaW,
  ]);

  // Sub-Frame Interpolated 60–120Hz Playback Loop + Synced Clack / Gutter / Wax Audio
  useEffect(() => {
    if (!isAnimating) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(vp.stageW * dpr);
    const targetH = Math.round(vp.stageH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const FRAME_MS = 1000 / 60;
    const emptyGutters: GutterPuck[] = [];

    const tick = (now: number) => {
      const elapsed = now - animStartRef.current;
      const frames = animFramesRef.current;
      const maxIdx = Math.max(0, frames.length - 1);
      const frameFloat = elapsed / FRAME_MS;
      const idx = Math.min(maxIdx, Math.floor(frameFloat));
      const nextIdx = Math.min(maxIdx, idx + 1);
      const alpha =
        idx >= maxIdx ? 0 : clamp(frameFloat - idx, 0, 1);

      // Fire synced collision / gutter / hanger audio
      const events = animSoundEventsRef.current;
      while (
        animNextSoundIdxRef.current < events.length &&
        events[animNextSoundIdxRef.current].frame <= idx
      ) {
        const ev = events[animNextSoundIdxRef.current];
        if (idx - ev.frame <= 5) {
          playShuffleboardSound(ev.kind, ev.intensity, mutedRef.current);
        }
        animNextSoundIdxRef.current += 1;
      }

      const frameA = frames[idx] || frames[maxIdx];
      const frameB = frames[nextIdx] || frameA;
      let maxActiveSpeed = 0;

      const renderPucks: Parameters<typeof drawFullTableScene>[2] = [];
      const trails = animTrailsRef.current;

      if (frameA && frameB) {
        const bById = new Map<string, ShuffleboardFramePuck>();
        for (const bp of frameB) bById.set(bp.id, bp);

        for (const a of frameA) {
          const b = bById.get(a.id) || a;
          const x = a.x + (b.x - a.x) * alpha;
          const y = a.y + (b.y - a.y) * alpha;
          const theta = a.theta + (b.theta - a.theta) * alpha;
          const speed = a.speed + (b.speed - a.speed) * alpha;
          const falling = a.falling || (b.falling && alpha > 0.5);
          const fallProgress = a.falling
            ? a.fallProgress + (b.fallProgress - a.fallProgress) * alpha
            : 0;
          const overhang = a.overhang + (b.overhang - a.overhang) * alpha;

          if (!falling && speed > maxActiveSpeed) {
            maxActiveSpeed = speed;
          }

          if (!falling && speed > 40) {
            let arr = trails.get(a.id);
            if (!arr) {
              arr = [];
              trails.set(a.id, arr);
            }
            const last = arr[arr.length - 1];
            if (!last || Math.hypot(x - last.x, y - last.y) > 4) {
              arr.push({ x, y });
              if (arr.length > 14) arr.shift();
            }
          } else {
            const arr = trails.get(a.id);
            if (arr && arr.length > 0 && idx % 2 === 0) {
              arr.shift();
            }
          }

          renderPucks.push({
            id: a.id,
            x,
            y,
            theta,
            color: a.color,
            falling,
            fallProgress,
            tiltAngle: a.tiltAngle,
            overhang,
          });
        }
      }

      updateWaxSlideAudio(maxActiveSpeed, mutedRef.current);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, vp.stageW, vp.stageH);
      ctx.translate(vp.originX, vp.originY);
      ctx.scale(vp.scale, vp.scale);
      drawFullTableScene(ctx, dpr, renderPucks, emptyGutters, trails);
      ctx.restore();

      // Sync close-up scoring cam & optional mobile loupe in the exact same frame
      drawScoringCamCanvas(
        camCanvasRef.current,
        dpr,
        renderPucks,
        emptyGutters,
        trails
      );
      if (mobileLoupeOpen) {
        drawScoringCamCanvas(
          loupeCanvasRef.current,
          dpr,
          renderPucks,
          emptyGutters,
          trails
        );
      }

      if (frameFloat >= maxIdx) {
        stopWaxSlideAudio();
        while (animNextSoundIdxRef.current < events.length) {
          const ev = events[animNextSoundIdxRef.current];
          if (maxIdx - ev.frame <= 3) {
            playShuffleboardSound(ev.kind, ev.intensity, mutedRef.current);
          }
          animNextSoundIdxRef.current += 1;
        }
        const meta = animMetaRef.current;
        animRafRef.current = null;
        setIsAnimating(false);

        if (meta) {
          if (meta.foulCount > 0 && !meta.roundEnd?.matchWon) {
            playShuffleboardSound("foul", 0.7, mutedRef.current);
          }
          if (meta.roundEnd && !meta.roundEnd.matchWon) {
            if (meta.roundEnd.pointsAwarded > 0) {
              playShuffleboardSound("round_score", 0.85, mutedRef.current);
            }
            setPendingRoundEnd(meta.roundEnd);
          } else if (!meta.roundEnd) {
            showToast(`${memberById(meta.by).name}: ${meta.summary}`);
          } else if (meta.roundEnd.pointsAwarded > 0) {
            playShuffleboardSound("round_score", 0.9, mutedRef.current);
          }
        }
        return;
      }

      animRafRef.current = window.requestAnimationFrame(tick);
    };

    animRafRef.current = window.requestAnimationFrame(tick);
    return () => {
      stopWaxSlideAudio();
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
    };
  }, [isAnimating, vp, memberById, showToast, mobileLoupeOpen]);

  const computeVelocityFromSamples = useCallback(
    (samples: PointerSample[], now: number) => {
      if (samples.length < 2) return null;
      const last = samples[samples.length - 1];
      // If finger paused deliberately before lifting, cancel launch safely
      if (now - last.t > 125) return null;

      // Active motion window: [last.t - 95ms, last.t]
      const targetT = last.t - 95;
      let start = samples[0];
      for (let i = samples.length - 1; i >= 0; i--) {
        if (samples[i].t <= targetT) {
          start = samples[i];
          break;
        }
        start = samples[i];
      }
      const dtSec = (last.t - start.t) / 1000;
      if (dtSec < 0.012) return null;

      const rawVx = (last.sx - start.sx) / vp.scale / dtSec;
      const rawVy = (last.sy - start.sy) / vp.scale / dtSec;
      const rawSpeed = Math.hypot(rawVx, rawVy);
      if (rawVy >= -120 || rawSpeed < 160) return null;

      // Scale-calibrated feel curve: comfortable phone/trackpad flicks map smoothly
      // into [340..1090] with generous control across the 520..740 scoring sweet spot
      const normalized = clamp((rawSpeed - 180) / 2900, 0, 1);
      const shaped = Math.pow(normalized, 0.82);
      const mappedSpeed =
        MIN_LAUNCH_SPEED +
        20 +
        shaped * (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED - 30);

      const rawAngle = Math.atan2(rawVx, -rawVy);
      const angle = clamp(rawAngle, -MAX_LAUNCH_ANGLE * 0.92, MAX_LAUNCH_ANGLE * 0.92);
      const vx = Math.sin(angle) * mappedSpeed;
      const vy = -Math.cos(angle) * mappedSpeed;

      // Extract subtle natural curl from early-vs-late swipe curve
      let swipeCurve = 0;
      if (samples.length >= 4) {
        const mid = samples[Math.floor(samples.length / 2)];
        const ang1 = Math.atan2(mid.sx - samples[0].sx, -(mid.sy - samples[0].sy));
        const ang2 = Math.atan2(last.sx - mid.sx, -(last.sy - mid.sy));
        if (Number.isFinite(ang1) && Number.isFinite(ang2)) {
          swipeCurve = clamp((ang2 - ang1) * 1.1, -0.45, 0.45);
        }
      }

      return { vx, vy, speed: mappedSpeed, swipeCurve };
    },
    [vp.scale]
  );

  const fireShot = useCallback(
    (launchX: number, launchY: number, vx: number, vy: number, spin: number) => {
      if (!canShootNow) return;
      const move: ShuffleboardMove = {
        launchX: Math.round(clamp(launchX, PUCK_RADIUS + 4, PLANK_WIDTH - PUCK_RADIUS - 4) * 100) / 100,
        launchY: Math.round(clamp(launchY, LAUNCH_MIN_Y, LAUNCH_MAX_Y) * 100) / 100,
        vx: Math.round(vx * 100) / 100,
        vy: Math.round(vy * 100) / 100,
        spin: Math.round(clamp(spin, -1, 1) * 1000) / 1000,
      };

      const remainingNow = state.pucksRemaining[activeShooterId] ?? 1;
      const puckIdx = PUCKS_PER_PLAYER_PER_ROUND - remainingNow + 1;
      const puckId = `r${state.round}-${activeColor}-${puckIdx}`;
      const nextSeq = (state.shotCount || 0) + 1;

      const simPreview = simulateShuffleboardShot(
        state.pucks,
        state.gutterPucks,
        { id: puckId, owner: activeShooterId, color: activeColor },
        move,
        { recordFrames: false }
      );

      const isRoundEnd =
        (state.pucksRemaining[p1Id] ?? 0) + (state.pucksRemaining[p2Id] ?? 0) === 1;
      let roundEndPreview: ShuffleboardRoundEnd | null = null;
      if (isRoundEnd) {
        const sc = evaluateBoardScoring(simPreview.finalPucks, game.players);
        const scoresAfter = { ...state.scores };
        if (sc.scorerId && sc.points > 0) {
          scoresAfter[sc.scorerId] += sc.points;
        }
        roundEndPreview = {
          roundNumber: state.round,
          scorerId: sc.scorerId,
          pointsAwarded: sc.points,
          scoringPuckIds: sc.scoringPuckIds,
          finalPucks: simPreview.finalPucks,
          finalGutterPucks: simPreview.fallenPucks,
          scoresAfter,
          matchWon: Boolean(
            sc.scorerId && scoresAfter[sc.scorerId] >= state.targetScore
          ),
        };
      }

      const thrownOnPlank = simPreview.finalPucks.find((p) => p.id === puckId);
      const thrownFoul = simPreview.foulPuckIds.includes(puckId);
      const thrownInGutter = simPreview.fallenPucks.find((p) => p.id === puckId);
      let summary = "Nice slide!";
      if (simPreview.newHangerIds.includes(puckId)) {
        summary = simPreview.hadKnockoff
          ? "Knock-off & 4-pt Hanger!"
          : "4-pt Hanger on the edge!";
      } else if (thrownFoul) {
        summary = simPreview.hadKnockoff
          ? "Knock-off, shooter fell short"
          : "Short of foul line — removed";
      } else if (thrownInGutter) {
        summary = simPreview.hadKnockoff ? "Double off into the gutter!" : "Into the gutter";
      } else if (thrownOnPlank) {
        const zone = classifyPuckZone(thrownOnPlank.y);
        summary = simPreview.hadKnockoff
          ? `Clean knock-off into the ${zone}-zone!`
          : `Landed in the ${zone}-zone`;
      } else if (simPreview.hadKnockoff) {
        summary = "Knocked opponent off the board!";
      }

      lastAnimatedSeqRef.current = nextSeq;
      setSpinTrim(0);
      setIsDragging(false);
      setLiveFlickSpeed(0);
      setLiveFlickVec(null);

      startShotAnimation(
        state.pucks,
        state.gutterPucks,
        { id: puckId, owner: activeShooterId, color: activeColor },
        move,
        {
          seq: nextSeq,
          preScores: { ...state.scores },
          preRemaining: { ...state.pucksRemaining },
          preRound: state.round,
          preHammerId: state.hammerId,
          roundEnd: roundEndPreview,
          summary,
          by: activeShooterId,
          foulCount: simPreview.foulPuckIds.length,
        }
      );

      onMakeMove(move);
    },
    [
      canShootNow,
      state,
      activeShooterId,
      activeColor,
      p1Id,
      p2Id,
      game.players,
      startShotAnimation,
      onMakeMove,
    ]
  );

  function pointerToStage(e: React.PointerEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!mutedRef.current) primeShuffleboardAudio();
    if (!canShootNow) return;

    const { sx, sy } = pointerToStage(e);
    const { tx, ty } = stageToPlank(sx, sy, vp);

    const distToPuck = Math.hypot(tx - draftX, ty - draftY);
    const inLaunchApron =
      tx >= -36 &&
      tx <= PLANK_WIDTH + 36 &&
      ty >= LAUNCH_LINE_Y - 35 &&
      ty <= PLANK_LENGTH + 45;

    if (distToPuck > PUCK_RADIUS * 2.6 && !inLaunchApron) {
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    // Smoothly snap puck to finger if tapped in launch apron away from current X
    const nextX = clamp(
      distToPuck <= PUCK_RADIUS * 1.9 ? draftX : tx,
      PUCK_RADIUS + 4,
      PLANK_WIDTH - PUCK_RADIUS - 4
    );
    const nextY = clamp(
      distToPuck <= PUCK_RADIUS * 1.9 ? draftY : Math.max(LAUNCH_MIN_Y + 25, ty),
      LAUNCH_MIN_Y,
      LAUNCH_MAX_Y
    );
    setDraftX(nextX);
    setDraftY(nextY);
    setIsDragging(true);
    setLiveFlickSpeed(0);
    setLiveFlickVec(null);

    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      offsetX: distToPuck <= PUCK_RADIUS * 1.9 ? draftX - tx : 0,
      offsetY: distToPuck <= PUCK_RADIUS * 1.9 ? draftY - ty : 0,
      samples: [{ sx, sy, t: now }],
      startX: nextX,
      startY: nextY,
      fired: false,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag.active || drag.fired || e.pointerId !== drag.pointerId) return;
    if (!canShootNow) return;

    const { sx, sy } = pointerToStage(e);
    const { tx, ty } = stageToPlank(sx, sy, vp);
    const now = performance.now();

    const nextX = clamp(
      tx + drag.offsetX,
      PUCK_RADIUS + 4,
      PLANK_WIDTH - PUCK_RADIUS - 4
    );
    const nextY = clamp(ty + drag.offsetY, LAUNCH_MIN_Y, LAUNCH_MAX_Y);
    setDraftX(nextX);
    setDraftY(nextY);

    drag.samples.push({ sx, sy, t: now });
    const cutoff = now - 140;
    while (drag.samples.length > 2 && drag.samples[0].t < cutoff) {
      drag.samples.shift();
    }

    const vel = computeVelocityFromSamples(drag.samples, now);
    if (vel) {
      setLiveFlickSpeed(vel.speed);
      setLiveFlickVec({ vx: vel.vx, vy: vel.vy });
      // Auto-release right as player pushes across the release line with forward momentum!
      const dragDist = Math.hypot(nextX - drag.startX, nextY - drag.startY);
      if (dragDist > 40 && nextY <= LAUNCH_RELEASE_Y && vel.vy < -320) {
        drag.fired = true;
        drag.active = false;
        fireShot(
          nextX,
          nextY,
          vel.vx,
          vel.vy,
          clamp(spinTrim + vel.swipeCurve, -1, 1)
        );
      }
    } else {
      setLiveFlickSpeed(0);
      setLiveFlickVec(null);
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    drag.active = false;
    if (drag.fired) return;

    const now = performance.now();
    const { sx, sy } = pointerToStage(e);
    const { tx, ty } = stageToPlank(sx, sy, vp);
    const finalX = clamp(
      tx + drag.offsetX,
      PUCK_RADIUS + 4,
      PLANK_WIDTH - PUCK_RADIUS - 4
    );
    const finalY = clamp(ty + drag.offsetY, LAUNCH_MIN_Y, LAUNCH_MAX_Y);

    const vel = computeVelocityFromSamples(drag.samples, now);
    setIsDragging(false);
    setLiveFlickSpeed(0);
    setLiveFlickVec(null);

    if (vel) {
      fireShot(
        finalX,
        finalY,
        vel.vx,
        vel.vy,
        clamp(spinTrim + vel.swipeCurve, -1, 1)
      );
      return;
    }

    // Repositioned gently without flicking: keep lateral X, snap Y back to baseline
    setDraftX(finalX);
    setDraftY(LAUNCH_DEFAULT_Y);
  }

  function handlePointerCancel() {
    dragRef.current.active = false;
    setIsDragging(false);
    setLiveFlickSpeed(0);
    setLiveFlickVec(null);
    setDraftY(LAUNCH_DEFAULT_Y);
  }

  // Spoiler-free HUD values during animation / round-end review
  const hudMeta = isAnimating ? animMetaRef.current : null;
  const hudScores = hudMeta
    ? hudMeta.preScores
    : pendingRoundEnd
      ? pendingRoundEnd.scoresAfter
      : state.scores;
  const hudRemaining = hudMeta
    ? hudMeta.preRemaining
    : pendingRoundEnd
      ? { [p1Id]: 0, [p2Id]: 0 }
      : state.pucksRemaining;
  const hudRound = hudMeta
    ? hudMeta.preRound
    : pendingRoundEnd
      ? pendingRoundEnd.roundNumber
      : state.round;
  const hudHammerId = hudMeta ? hudMeta.preHammerId : state.hammerId;

  const activeTurnMember = game.currentTurnId
    ? memberById(game.currentTurnId)
    : null;
  const winnerMember = game.winnerId ? memberById(game.winnerId) : null;
  const showCompletedOverlay = isCompleted && !isAnimating;

  let centerPillText = `Rd ${hudRound} · To ${state.targetScore}`;
  let centerPillBg = "rgba(255,255,255,0.1)";
  let centerPillColor = "#F4EFE7";

  if (game.status === "pending") {
    centerPillText = "Invite";
    centerPillBg = "rgba(240, 115, 64, 0.25)";
    centerPillColor = "#FCA580";
  } else if (isAnimating) {
    centerPillText = "Sliding…";
  } else if (showCompletedOverlay) {
    centerPillText = "Final";
    centerPillBg = "rgba(61, 168, 141, 0.26)";
    centerPillColor = "#7FD9A8";
  } else if (pendingRoundEnd) {
    centerPillText = `Round ${pendingRoundEnd.roundNumber} Complete`;
    centerPillBg = "rgba(230, 184, 79, 0.25)";
    centerPillColor = "#FDE08A";
  } else if (isActive && activeTurnMember) {
    const isMyShot = isPassAndPlay || game.currentTurnId === currentUser;
    if (isMyShot) {
      centerPillText = isPassAndPlay
        ? `${activeTurnMember.name}'s Turn`
        : "Your Turn";
      centerPillBg = "var(--accent)";
      centerPillColor = "#FFFFFF";
    } else {
      centerPillText = `${activeTurnMember.name}'s Turn`;
    }
  }

  const hudIconBtnStyle = (opts?: {
    activeDanger?: boolean;
    activeGold?: boolean;
    dimmed?: boolean;
  }): React.CSSProperties => ({
    width: 34,
    height: 34,
    borderRadius: 10,
    background: opts?.activeDanger
      ? "rgba(240, 113, 96, 0.25)"
      : opts?.activeGold
        ? "rgba(230, 184, 79, 0.24)"
        : opts?.dimmed
          ? "rgba(255, 255, 255, 0.05)"
          : "rgba(255, 255, 255, 0.09)",
    border: opts?.activeDanger
      ? "1px solid rgba(240, 113, 96, 0.6)"
      : opts?.activeGold
        ? "1px solid rgba(230, 184, 79, 0.55)"
        : "1px solid rgba(255, 255, 255, 0.13)",
    color: opts?.activeDanger
      ? "#FCA396"
      : opts?.activeGold
        ? "#FDE08A"
        : opts?.dimmed
          ? "rgba(244,239,231,0.45)"
          : "#F4EFE7",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    flexShrink: 0,
  });

  const renderPlayerHud = (
    player: typeof p1,
    alignRight: boolean,
    stacked: boolean
  ) => {
    const color: PuckColor =
      state.colors[player.id] || (player.id === p1Id ? "red" : "blue");
    const isTurn =
      !isAnimating &&
      !pendingRoundEnd &&
      isActive &&
      game.currentTurnId === player.id;
    const score = hudScores[player.id] ?? 0;
    const rem = hudRemaining[player.id] ?? 0;
    const hasHammer = hudHammerId === player.id;

    return (
      <div
        key={player.id}
        style={{
          display: "flex",
          alignItems: "center",
          flexDirection: alignRight ? "row-reverse" : "row",
          gap: 8,
          minWidth: 0,
          flex: 1,
          padding: stacked ? "6px 9px" : "4px 10px",
          borderRadius: 12,
          background: stacked
            ? isTurn
              ? "rgba(255, 255, 255, 0.09)"
              : "rgba(255, 255, 255, 0.035)"
            : isTurn
              ? "rgba(255, 255, 255, 0.07)"
              : "transparent",
          border: isTurn
            ? "1px solid rgba(244, 180, 110, 0.42)"
            : stacked
              ? "1px solid rgba(255, 255, 255, 0.07)"
              : "1px solid transparent",
          opacity: isActive && !isAnimating && !pendingRoundEnd && !isTurn ? 0.72 : 1,
          transition: "opacity 0.2s, background 0.2s, border-color 0.2s",
        }}
      >
        <div
          style={{
            borderRadius: "50%",
            boxShadow: isTurn ? "0 0 0 2px var(--accent)" : "none",
            flexShrink: 0,
          }}
        >
          <AvatarDot id={player.id} size={stacked ? 28 : 26} />
        </div>
        <div
          style={{
            minWidth: 0,
            flex: 1,
            textAlign: alignRight ? "right" : "left",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: alignRight ? "flex-end" : "flex-start",
              flexDirection: alignRight ? "row-reverse" : "row",
              gap: 5,
              minWidth: 0,
            }}
          >
            <span
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: "#F4EFE7",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {player.id === currentUser && !isPassAndPlay ? "You" : player.name}
            </span>
            {hasHammer && (
              <span
                title="Has the Hammer (last shot this round)"
                style={{
                  fontSize: 9,
                  fontWeight: 800,
                  padding: "1px 5px",
                  borderRadius: 999,
                  background: "rgba(230, 184, 79, 0.24)",
                  color: "#FDE08A",
                  border: "1px solid rgba(230, 184, 79, 0.45)",
                  flexShrink: 0,
                }}
              >
                🔨
              </span>
            )}
            <span
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: color === "red" ? "#FCA5A5" : "#93C5FD",
                marginLeft: alignRight ? 0 : "auto",
                marginRight: alignRight ? "auto" : 0,
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              {score}
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  color: "rgba(244,239,231,0.45)",
                }}
              >
                /{state.targetScore}
              </span>
            </span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: alignRight ? "flex-end" : "flex-start",
              gap: 4,
              marginTop: 4,
            }}
          >
            {Array.from({ length: PUCKS_PER_PLAYER_PER_ROUND }).map((_, idx) => (
              <PuckPip key={idx} color={color} filled={idx < rem} size={10.5} />
            ))}
          </div>
        </div>
      </div>
    );
  };

  const replayLastShot = () => {
    if (!state.lastShot || isAnimating) return;
    if (!mutedRef.current) primeShuffleboardAudio();
    const shot = state.lastShot;
    startShotAnimation(
      shot.prePucks,
      shot.preGutterPucks,
      { id: shot.puckId, owner: shot.by, color: shot.color },
      shot.move,
      buildPreShotMeta(shot, state, p1Id, p2Id)
    );
  };

  const renderUtilityButtons = () => (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 6,
        flexShrink: 0,
      }}
    >
      {!isWide && (
        <button
          type="button"
          onClick={() => setMobileLoupeOpen((v) => !v)}
          aria-label="Toggle scoring close-up cam"
          title="Scoring-end zoom cam"
          style={hudIconBtnStyle({ activeGold: mobileLoupeOpen })}
        >
          <ZoomIn size={15} />
        </button>
      )}
      <button
        type="button"
        onClick={toggleMuted}
        aria-label={muted ? "Unmute table audio" : "Mute table audio"}
        title={muted ? "Unmute table audio" : "Mute table audio"}
        style={hudIconBtnStyle({ dimmed: muted })}
      >
        {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
      </button>
      {state.lastShot && !isAnimating && (
        <button
          type="button"
          onClick={replayLastShot}
          aria-label="Replay last shot"
          title="Replay last shot"
          style={hudIconBtnStyle()}
        >
          <Play size={14} />
        </button>
      )}
      {isActive && isParticipant && (
        <button
          type="button"
          onClick={() => setConfirmForfeit((v) => !v)}
          aria-label="Forfeit match"
          title="Forfeit match"
          style={hudIconBtnStyle({ activeDanger: confirmForfeit })}
        >
          <Flag size={14} />
        </button>
      )}
    </div>
  );

  const backButton = (
    <button
      type="button"
      onClick={onBack}
      aria-label="Back to Games"
      title="Back to Games"
      style={hudIconBtnStyle()}
    >
      <ChevronLeft size={19} />
    </button>
  );

  const statusPill = (
    <span
      style={{
        fontSize: isWide ? 11.5 : 12,
        fontWeight: 800,
        padding: isWide ? "4px 12px" : "5px 12px",
        borderRadius: 999,
        background: centerPillBg,
        color: centerPillColor,
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
        maxWidth: "100%",
        justifySelf: "center",
        flexShrink: isWide ? 0 : 1,
        letterSpacing: "0.01em",
      }}
    >
      {centerPillText}
    </span>
  );

  const spinLabel =
    spinTrim === 0
      ? "Straight"
      : spinTrim < 0
        ? spinTrim <= -1
          ? "Full L ↶"
          : "Half L ↶"
        : spinTrim >= 1
          ? "↷ Full R"
          : "↷ Half R";

  const recentRounds = (state.roundHistory || [])
    .filter((r) => !(isAnimating && hudMeta?.roundEnd && r.round >= hudMeta.roundEnd.roundNumber))
    .slice(-6)
    .reverse();

  return (
    <div
      ref={rootRef}
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100dvh",
        zIndex: 120,
        background: "#12100E",
        color: "#F4EFE7",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        overscrollBehavior: "none",
      }}
    >
      {/* Top Lounge HUD */}
      <div
        style={{
          padding: isWide
            ? "calc(8px + env(safe-area-inset-top)) 14px 8px"
            : "calc(10px + env(safe-area-inset-top)) 12px 10px",
          background: "rgba(22, 18, 15, 0.96)",
          borderBottom: "1px solid rgba(255, 232, 200, 0.12)",
          boxShadow: "0 4px 16px rgba(0, 0, 0, 0.35)",
          display: "flex",
          flexDirection: isWide ? "row" : "column",
          alignItems: isWide ? "center" : "stretch",
          gap: isWide ? 10 : 8,
          flexShrink: 0,
          zIndex: 10,
        }}
      >
        {isWide ? (
          <>
            {backButton}
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                maxWidth: 740,
                margin: "0 auto",
              }}
            >
              {renderPlayerHud(p1, false, false)}
              {statusPill}
              {renderPlayerHud(p2, true, false)}
            </div>
            {renderUtilityButtons()}
          </>
        ) : (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "auto minmax(0, 1fr) auto",
                alignItems: "center",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center" }}>
                {backButton}
              </div>
              {statusPill}
              {renderUtilityButtons()}
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "stretch",
                gap: 8,
                minWidth: 0,
              }}
            >
              {renderPlayerHud(p1, false, true)}
              {renderPlayerHud(p2, true, true)}
            </div>
          </>
        )}
      </div>

      {/* Main Arena (Flanked Lounge Panels on Desktop / Full-Bleed Table on Mobile) */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          width: "100%",
          position: "relative",
          display: "flex",
          alignItems: "stretch",
          justifyContent: "center",
          background:
            "radial-gradient(ellipse at center, #251C16 0%, #14100D 68%, #0C0A08 100%)",
          overflow: "hidden",
        }}
      >
        {/* LEFT LOUNGE PANEL (Desktop / Landscape) */}
        {isWide && (
          <aside
            style={{
              width: 224,
              padding: "16px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              flexShrink: 0,
              borderRight: "1px solid rgba(255,232,200,0.08)",
              background: "rgba(18, 14, 11, 0.42)",
              overflowY: "auto",
            }}
          >
            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,232,200,0.12)",
                borderRadius: 16,
                padding: "12px 13px",
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  letterSpacing: 0.6,
                  textTransform: "uppercase",
                  color: "rgba(244,239,231,0.52)",
                  marginBottom: 9,
                }}
              >
                Match Status
              </div>
              <div
                style={{
                  fontFamily: "'Baloo 2', sans-serif",
                  fontSize: 18,
                  fontWeight: 700,
                  lineHeight: 1.15,
                  marginBottom: 4,
                }}
              >
                Round {hudRound}
              </div>
              <div style={{ fontSize: 12, color: "rgba(244,239,231,0.68)" }}>
                First to <strong style={{ color: "#FDE08A" }}>{state.targetScore} pts</strong>
              </div>
              <div
                style={{
                  marginTop: 10,
                  paddingTop: 9,
                  borderTop: "1px solid rgba(255,255,255,0.08)",
                  fontSize: 11.5,
                  color: "rgba(244,239,231,0.72)",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <span>🔨 Hammer:</span>
                <strong style={{ color: "#FDE08A" }}>
                  {memberById(hudHammerId).name}
                </strong>
              </div>
            </div>

            {/* Puck Rack */}
            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,232,200,0.12)",
                borderRadius: 16,
                padding: "12px 13px",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  letterSpacing: 0.6,
                  textTransform: "uppercase",
                  color: "rgba(244,239,231,0.52)",
                }}
              >
                Puck Rack
              </div>
              {[p1, p2].map((player) => {
                const c = state.colors[player.id] || (player.id === p1Id ? "red" : "blue");
                const r = hudRemaining[player.id] ?? 0;
                return (
                  <div
                    key={player.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12,
                        fontWeight: 700,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {player.id === currentUser && !isPassAndPlay
                        ? "You"
                        : player.name}
                    </span>
                    <div style={{ display: "flex", gap: 5 }}>
                      {Array.from({ length: PUCKS_PER_PLAYER_PER_ROUND }).map(
                        (_, i) => (
                          <PuckPip key={i} color={c} filled={i < r} size={14} />
                        )
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* English Spin / Curl Control */}
            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,232,200,0.12)",
                borderRadius: 16,
                padding: "12px 13px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 8,
                }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 800,
                    letterSpacing: 0.6,
                    textTransform: "uppercase",
                    color: "rgba(244,239,231,0.52)",
                  }}
                >
                  English Spin
                </span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    color: spinTrim === 0 ? "rgba(244,239,231,0.65)" : "#FDE08A",
                  }}
                >
                  {spinLabel}
                </span>
              </div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(5, 1fr)",
                  gap: 4,
                }}
              >
                {SPIN_STEPS.map((val) => {
                  const selected = spinTrim === val;
                  const txt =
                    val === -1
                      ? "↶"
                      : val === -0.5
                        ? "½"
                        : val === 0
                          ? "0"
                          : val === 0.5
                            ? "½"
                            : "↷";
                  return (
                    <button
                      key={val}
                      type="button"
                      disabled={!canShootNow}
                      onClick={() => setSpinTrim(val)}
                      aria-label={`Set spin ${val}`}
                      style={{
                        padding: "7px 0",
                        borderRadius: 9,
                        border: selected
                          ? "1px solid #FDE08A"
                          : "1px solid rgba(255,255,255,0.12)",
                        background: selected
                          ? "rgba(230, 184, 79, 0.25)"
                          : "rgba(255,255,255,0.05)",
                        color: selected ? "#FDE08A" : "#F4EFE7",
                        fontSize: 12,
                        fontWeight: 800,
                        cursor: canShootNow ? "pointer" : "default",
                        opacity: canShootNow ? 1 : 0.45,
                      }}
                    >
                      {txt}
                    </button>
                  );
                })}
              </div>
              <div
                style={{
                  marginTop: 8,
                  fontSize: 10.5,
                  color: "rgba(244,239,231,0.48)",
                  lineHeight: 1.35,
                }}
              >
                Curving your flick also adds natural late-glide curl around blockers.
              </div>
            </div>

            {/* Subtle Concave Board Cradle Diagram */}
            <div
              style={{
                background: "rgba(255,255,255,0.03)",
                border: "1px solid rgba(255,232,200,0.09)",
                borderRadius: 14,
                padding: "10px 12px",
                fontSize: 11,
                color: "rgba(244,239,231,0.62)",
                lineHeight: 1.38,
              }}
            >
              <div
                style={{
                  fontWeight: 800,
                  fontSize: 10,
                  letterSpacing: 0.5,
                  textTransform: "uppercase",
                  color: "rgba(244,239,231,0.45)",
                  marginBottom: 4,
                }}
              >
                Plank Feel · Silicone Wax
              </div>
              <svg
                width="100%"
                height="20"
                viewBox="0 0 180 20"
                aria-hidden="true"
                style={{ display: "block", marginBottom: 4 }}
              >
                <path
                  d="M6 6 Q90 17 174 6"
                  stroke="#E8C68A"
                  strokeWidth="2.4"
                  fill="none"
                  strokeLinecap="round"
                />
                <circle cx="90" cy="11.5" r="2.2" fill="#FDE08A" />
              </svg>
              Subtle concave dish nudges soft rail shots gently inward toward the scoring end.
            </div>
          </aside>
        )}

        {/* CENTER TABLE CANVAS STAGE */}
        <div
          ref={stageRef}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            position: "relative",
            overflow: "hidden",
          }}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              display: "block",
              touchAction: "none",
              userSelect: "none",
              cursor: isDragging
                ? "grabbing"
                : canShootNow
                  ? "grab"
                  : "default",
            }}
          />

          {/* Mobile Scoring-End Zoom Loupe (toggleable) */}
          {!isWide && mobileLoupeOpen && (
            <div
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                width: 148,
                background: "rgba(20, 15, 11, 0.94)",
                border: "1px solid rgba(253, 224, 71, 0.35)",
                borderRadius: 14,
                padding: 6,
                boxShadow: "0 12px 28px rgba(0,0,0,0.55)",
                zIndex: 16,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 9.5,
                  fontWeight: 800,
                  letterSpacing: 0.4,
                  textTransform: "uppercase",
                  color: "#FDE08A",
                  marginBottom: 4,
                  padding: "0 2px",
                }}
              >
                <span>Scoring Cam</span>
                <button
                  type="button"
                  onClick={() => setMobileLoupeOpen(false)}
                  aria-label="Close scoring cam"
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    color: "rgba(244,239,231,0.7)",
                    cursor: "pointer",
                  }}
                >
                  <X size={12} />
                </button>
              </div>
              <canvas
                ref={loupeCanvasRef}
                style={{
                  width: "100%",
                  height: 158,
                  display: "block",
                  borderRadius: 9,
                }}
              />
            </div>
          )}

          {/* Brief Shot Summary Toast */}
          {shotToast && !isDragging && !pendingRoundEnd && !showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                top: 10,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(18, 15, 12, 0.9)",
                backdropFilter: "blur(8px)",
                border: "1px solid rgba(255, 232, 200, 0.22)",
                color: "#F4EFE7",
                borderRadius: 999,
                padding: "6px 14px",
                fontSize: 12,
                fontWeight: 700,
                whiteSpace: "nowrap",
                maxWidth: "90%",
                overflow: "hidden",
                textOverflow: "ellipsis",
                pointerEvents: "none",
                zIndex: 14,
              }}
            >
              {shotToast}
            </div>
          )}

          {/* Live Flick Power Pill while sliding */}
          {isDragging && liveFlickSpeed > 180 && (
            <div
              style={{
                position: "absolute",
                top: 10,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(18, 15, 12, 0.88)",
                border: "1px solid rgba(255, 232, 200, 0.24)",
                borderRadius: 999,
                padding: "5px 12px",
                fontSize: 11.5,
                fontWeight: 800,
                color: "#FDE08A",
                pointerEvents: "none",
                zIndex: 15,
              }}
            >
              Power{" "}
              {Math.round(
                clamp(
                  ((liveFlickSpeed - MIN_LAUNCH_SPEED) /
                    (MAX_LAUNCH_SPEED - MIN_LAUNCH_SPEED)) *
                    100,
                  5,
                  100
                )
              )}
              %
            </div>
          )}

          {/* Subtle Desktop Control Hint */}
          {isWide && canShootNow && !isDragging && !shotToast && (
            <div
              style={{
                position: "absolute",
                bottom: 10,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(18, 15, 12, 0.72)",
                border: "1px solid rgba(255, 255, 255, 0.12)",
                color: "rgba(244, 239, 231, 0.85)",
                borderRadius: 999,
                padding: "5px 13px",
                fontSize: 11,
                fontWeight: 600,
                whiteSpace: "nowrap",
                pointerEvents: "none",
                zIndex: 11,
              }}
            >
              Slide puck sideways to aim · Flick upward to shoot
            </div>
          )}

          {/* Forfeit Confirm Popover */}
          {confirmForfeit && isActive && (
            <div
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                background: "rgba(28, 23, 19, 0.96)",
                border: "1px solid rgba(240, 113, 96, 0.45)",
                borderRadius: 14,
                padding: "10px 12px",
                boxShadow: "0 10px 28px rgba(0,0,0,0.5)",
                zIndex: 25,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700, color: "#F4EFE7" }}>
                Forfeit match?
              </span>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setConfirmForfeit(false);
                  onForfeit();
                }}
                style={{
                  background: "var(--danger)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "5px 10px",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Forfeit
              </button>
              <button
                type="button"
                onClick={() => setConfirmForfeit(false)}
                style={{
                  background: "rgba(255,255,255,0.1)",
                  color: "#F4EFE7",
                  border: "none",
                  borderRadius: 8,
                  padding: "5px 9px",
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
            </div>
          )}

          {/* Round Complete Summary Banner (pauses cleanly on final resting pucks!) */}
          {pendingRoundEnd && !isAnimating && !showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                bottom: "calc(16px + env(safe-area-inset-bottom))",
                left: "50%",
                transform: "translateX(-50%)",
                width: "min(92%, 340px)",
                background: "rgba(26, 20, 16, 0.96)",
                backdropFilter: "blur(8px)",
                border: "1px solid rgba(253, 224, 71, 0.42)",
                borderRadius: 18,
                padding: "14px 16px",
                textAlign: "center",
                boxShadow: "0 16px 40px rgba(0,0,0,0.6)",
                zIndex: 22,
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  letterSpacing: 0.6,
                  textTransform: "uppercase",
                  color: "#FDE08A",
                  marginBottom: 3,
                }}
              >
                Round {pendingRoundEnd.roundNumber} Complete
              </div>
              <div
                style={{
                  fontFamily: "'Baloo 2', sans-serif",
                  fontSize: 19,
                  fontWeight: 700,
                  marginBottom: 4,
                }}
              >
                {pendingRoundEnd.scorerId && pendingRoundEnd.pointsAwarded > 0
                  ? `${memberById(pendingRoundEnd.scorerId).name} scores +${pendingRoundEnd.pointsAwarded}!`
                  : "Push — No Points"}
              </div>
              <div
                style={{
                  fontSize: 12,
                  color: "rgba(244,239,231,0.7)",
                  marginBottom: 12,
                }}
              >
                {p1.name} {pendingRoundEnd.scoresAfter[p1Id] ?? 0} –{" "}
                {pendingRoundEnd.scoresAfter[p2Id] ?? 0} {p2.name}
              </div>
              <button
                type="button"
                onClick={() => setPendingRoundEnd(null)}
                style={{
                  width: "100%",
                  background: "var(--accent)",
                  color: "#fff",
                  border: "none",
                  borderRadius: 11,
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Start Round {pendingRoundEnd.roundNumber + 1}
              </button>
            </div>
          )}

          {/* Pending / Declined / Cancelled Overlay */}
          {(isPendingForMe ||
            isPendingByMe ||
            game.status === "declined" ||
            game.status === "cancelled") && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(12, 10, 8, 0.48)",
                backdropFilter: "blur(3px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 18,
                zIndex: 20,
              }}
            >
              <div
                style={{
                  width: "100%",
                  maxWidth: 320,
                  background: "rgba(28, 23, 19, 0.96)",
                  border: "1px solid rgba(255, 232, 200, 0.18)",
                  borderRadius: 20,
                  padding: "20px 18px",
                  textAlign: "center",
                  boxShadow: "0 18px 44px rgba(0,0,0,0.55)",
                }}
              >
                <div style={{ fontSize: 30, marginBottom: 6 }}>🥌</div>
                <div
                  style={{
                    fontFamily: "'Baloo 2', sans-serif",
                    fontSize: 18,
                    fontWeight: 700,
                    marginBottom: 4,
                  }}
                >
                  {isPendingForMe
                    ? `${memberById(game.challengerId).name} challenged you!`
                    : isPendingByMe
                      ? `Waiting for ${memberById(game.opponentId).name}…`
                      : game.status === "declined"
                        ? `${memberById(game.opponentId).name} declined`
                        : `${memberById(game.challengerId).name} cancelled`}
                </div>
                <div
                  style={{
                    fontSize: 12.5,
                    color: "rgba(244,239,231,0.7)",
                    marginBottom: 16,
                    lineHeight: 1.4,
                  }}
                >
                  {isPendingForMe
                    ? `First to ${state.targetScore} points wins — accept to slide!`
                    : isPendingByMe
                      ? "They've been notified — your match begins once they accept."
                      : "Start a new match anytime from the Games lobby."}
                </div>

                {isPendingForMe ? (
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => onRespondInvite("accept")}
                      style={{
                        flex: 1,
                        background: "var(--accent)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 11,
                        padding: "10px 12px",
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 5,
                      }}
                    >
                      <Check size={15} strokeWidth={2.8} /> Accept
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => onRespondInvite("decline")}
                      style={{
                        flex: 1,
                        background: "rgba(255,255,255,0.1)",
                        color: "#F4EFE7",
                        border: "1px solid rgba(255,255,255,0.16)",
                        borderRadius: 11,
                        padding: "10px 12px",
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 5,
                      }}
                    >
                      <X size={15} /> Decline
                    </button>
                  </div>
                ) : isPendingByMe ? (
                  <div style={{ display: "flex", gap: 8 }}>
                    <button
                      type="button"
                      onClick={onBack}
                      style={{
                        flex: 1,
                        background: "var(--accent)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 11,
                        padding: "10px 12px",
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Back to Games
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => onRespondInvite("cancel")}
                      style={{
                        background: "rgba(255,255,255,0.1)",
                        color: "rgba(244,239,231,0.85)",
                        border: "1px solid rgba(255,255,255,0.16)",
                        borderRadius: 11,
                        padding: "10px 14px",
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onBack}
                    style={{
                      width: "100%",
                      background: "var(--accent)",
                      color: "#fff",
                      border: "none",
                      borderRadius: 11,
                      padding: "10px 14px",
                      fontSize: 13,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Back to Games
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Victory / Match Complete Overlay */}
          {showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(12, 10, 8, 0.52)",
                backdropFilter: "blur(3px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: 18,
                zIndex: 24,
              }}
            >
              <div
                style={{
                  width: "100%",
                  maxWidth: 320,
                  background: "rgba(28, 23, 19, 0.96)",
                  border: "1px solid rgba(127, 217, 168, 0.35)",
                  borderRadius: 20,
                  padding: "20px 18px",
                  textAlign: "center",
                  boxShadow: "0 18px 44px rgba(0,0,0,0.55)",
                }}
              >
                <div
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 16,
                    background: "rgba(61, 168, 141, 0.2)",
                    color: "#7FD9A8",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    marginBottom: 10,
                  }}
                >
                  <Trophy size={24} />
                </div>
                <div
                  style={{
                    fontFamily: "'Baloo 2', sans-serif",
                    fontSize: 20,
                    fontWeight: 700,
                    marginBottom: 4,
                  }}
                >
                  {game.outcome === "forfeit" && winnerMember
                    ? winnerMember.id === currentUser && !isPassAndPlay
                      ? "You won by forfeit!"
                      : `${winnerMember.name} won by forfeit`
                    : winnerMember
                      ? winnerMember.id === currentUser && !isPassAndPlay
                        ? "You won! 🥌"
                        : `${winnerMember.name} wins! 🥌`
                      : "Match complete"}
                </div>
                <div
                  style={{
                    fontSize: 13.5,
                    fontWeight: 700,
                    color: "#FDE08A",
                    marginBottom: 6,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {p1.name} {state.scores[p1Id] ?? 0} – {state.scores[p2Id] ?? 0}{" "}
                  {p2.name}
                </div>
                {state.lastShot && (
                  <div
                    style={{
                      fontSize: 12,
                      color: "rgba(244,239,231,0.68)",
                      marginBottom: 16,
                    }}
                  >
                    {state.lastShot.summary}
                  </div>
                )}

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {isParticipant && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={onRematch}
                      style={{
                        width: "100%",
                        background: "var(--accent)",
                        color: "#fff",
                        border: "none",
                        borderRadius: 11,
                        padding: "11px 14px",
                        fontSize: 13.5,
                        fontWeight: 700,
                        cursor: submitting ? "wait" : "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 6,
                      }}
                    >
                      <RotateCcw size={15} />
                      {isPassAndPlay ? "Play Again" : "Send Rematch"}
                    </button>
                  )}
                  <div style={{ display: "flex", gap: 8 }}>
                    {state.lastShot && (
                      <button
                        type="button"
                        onClick={replayLastShot}
                        style={{
                          flex: 1,
                          background: "rgba(255,255,255,0.1)",
                          color: "#F4EFE7",
                          border: "1px solid rgba(255,255,255,0.16)",
                          borderRadius: 11,
                          padding: "9px 12px",
                          fontSize: 12.5,
                          fontWeight: 700,
                          cursor: "pointer",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 5,
                        }}
                      >
                        <Play size={13} /> Replay
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onBack}
                      style={{
                        flex: 1,
                        background: "rgba(255,255,255,0.1)",
                        color: "#F4EFE7",
                        border: "1px solid rgba(255,255,255,0.16)",
                        borderRadius: 11,
                        padding: "9px 12px",
                        fontSize: 12.5,
                        fontWeight: 700,
                        cursor: "pointer",
                      }}
                    >
                      Back to Games
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RIGHT LOUNGE PANEL (Live Scoring-End Cam + Round Ledger) */}
        {isWide && (
          <aside
            style={{
              width: arenaW >= 1040 ? 336 : 284,
              padding: "16px 14px",
              display: "flex",
              flexDirection: "column",
              gap: 14,
              flexShrink: 0,
              borderLeft: "1px solid rgba(255,232,200,0.08)",
              background: "rgba(18, 14, 11, 0.42)",
              overflowY: "auto",
            }}
          >
            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(253, 224, 71, 0.22)",
                borderRadius: 16,
                padding: "10px 10px 12px",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 7,
                  padding: "0 2px",
                }}
              >
                <span
                  style={{
                    fontSize: 10.5,
                    fontWeight: 800,
                    letterSpacing: 0.6,
                    textTransform: "uppercase",
                    color: "#FDE08A",
                  }}
                >
                  Scoring-End Cam
                </span>
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    color: isAnimating
                      ? "rgba(244,239,231,0.5)"
                      : liveScoring.scorerId
                        ? "#7FD9A8"
                        : "rgba(244,239,231,0.45)",
                  }}
                >
                  {isAnimating
                    ? "Sliding…"
                    : liveScoring.scorerId && liveScoring.points > 0
                      ? `${memberById(liveScoring.scorerId).name} +${liveScoring.points}`
                      : "No score yet"}
                </span>
              </div>
              <canvas
                ref={camCanvasRef}
                style={{
                  width: "100%",
                  height: arenaW >= 1040 ? 344 : 296,
                  display: "block",
                  borderRadius: 11,
                  border: "1px solid rgba(255,232,200,0.14)",
                  background: "#160E09",
                }}
              />
            </div>

            <div
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,232,200,0.12)",
                borderRadius: 16,
                padding: "12px 13px",
                flex: 1,
                minHeight: 110,
              }}
            >
              <div
                style={{
                  fontSize: 10.5,
                  fontWeight: 800,
                  letterSpacing: 0.6,
                  textTransform: "uppercase",
                  color: "rgba(244,239,231,0.52)",
                  marginBottom: 8,
                }}
              >
                Round Ledger
              </div>
              {recentRounds.length === 0 ? (
                <div
                  style={{
                    fontSize: 11.5,
                    color: "rgba(244,239,231,0.42)",
                    lineHeight: 1.4,
                  }}
                >
                  Round scores appear here after all 8 pucks slide.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {recentRounds.map((r) => (
                    <div
                      key={r.round}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        fontSize: 12,
                        padding: "5px 8px",
                        borderRadius: 9,
                        background: "rgba(255,255,255,0.04)",
                      }}
                    >
                      <span
                        style={{
                          fontWeight: 700,
                          color: "rgba(244,239,231,0.68)",
                        }}
                      >
                        Rd {r.round}
                      </span>
                      <span
                        style={{
                          fontWeight: 700,
                          color: r.scorerId ? "#FDE08A" : "rgba(244,239,231,0.45)",
                        }}
                      >
                        {r.scorerId && r.points > 0
                          ? `${memberById(r.scorerId).name} +${r.points}`
                          : "Push"}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontVariantNumeric: "tabular-nums",
                          color: "rgba(244,239,231,0.55)",
                        }}
                      >
                        {r.scores[p1Id] ?? 0}–{r.scores[p2Id] ?? 0}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      {/* Dedicated Non-Overlapping Mobile Bottom Control Bar */}
      {!isWide && (
        <div
          style={{
            flexShrink: 0,
            background: "rgba(22, 18, 15, 0.96)",
            borderTop: "1px solid rgba(255, 232, 200, 0.12)",
            padding: "7px 12px calc(7px + env(safe-area-inset-bottom))",
            minHeight: 46,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            zIndex: 10,
          }}
        >
          {canShootNow ? (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,232,200,0.12)",
                  borderRadius: 999,
                  padding: 3,
                }}
              >
                {([-1, 0, 1] as const).map((val) => {
                  const active = Math.sign(spinTrim) === val;
                  const label =
                    val === -1 ? "↶ L" : val === 0 ? "Straight" : "R ↷";
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSpinTrim(val)}
                      style={{
                        border: "none",
                        borderRadius: 999,
                        padding: "5px 11px",
                        fontSize: 11.5,
                        fontWeight: 700,
                        background: active
                          ? "rgba(230, 184, 79, 0.28)"
                          : "transparent",
                        color: active ? "#FDE08A" : "rgba(244,239,231,0.74)",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <span
                style={{
                  fontSize: 11,
                  color: "rgba(244,239,231,0.52)",
                  paddingLeft: 4,
                  whiteSpace: "nowrap",
                }}
              >
                Slide &amp; flick ↑
              </span>
            </>
          ) : (
            <span
              style={{
                fontSize: 12,
                fontWeight: 600,
                color: "rgba(244,239,231,0.65)",
                whiteSpace: "nowrap",
              }}
            >
              {isAnimating
                ? "Sliding…"
                : pendingRoundEnd
                  ? "Round complete"
                  : isCompleted
                    ? "Match complete"
                    : activeTurnMember
                      ? `Waiting for ${activeTurnMember.name}…`
                      : "Table Shuffleboard"}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
