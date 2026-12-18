"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Flag,
  Play,
  RotateCcw,
  SkipForward,
  Table2,
  Trophy,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  COURSE_HEIGHT,
  COURSE_WIDTH,
  getHoleByIndex,
  MINI_GOLF_HOLES,
  pointInRect,
  type HoleDef,
  type Vec2,
} from "@/lib/games/miniGolfCourses";
import {
  BALL_RADIUS,
  computeMiniGolfAimPreview,
  CUP_RADIUS,
  evalObstaclePhase,
  findFreeTeeSpot,
  getGolfBallQuat,
  getMovingObstacleCapsules,
  MAX_STROKES_PER_HOLE,
  nlerpQuat,
  rotateVecByQuat,
  simulateMiniGolfPutt,
  type GolfBallState,
  type GolfFrameBall,
  type MiniGolfFrame,
  type MiniGolfSoundEvent,
} from "@/lib/games/miniGolfPhysics";
import {
  loadMiniGolfMuted,
  playMiniGolfSound,
  primeMiniGolfAudio,
  saveMiniGolfMuted,
} from "@/lib/games/miniGolfAudio";
import {
  createInitialMiniGolfState,
  formatGolfScoreTerm,
  formatRelativePar,
  getParThroughHoles,
  isMiniGolfState,
  miniGolfGame,
  type MiniGolfHoleResult,
  type MiniGolfMove,
} from "@/lib/games/miniGolf";
import { useMembers } from "@/components/MembersContext";
import { AvatarDot } from "@/components/ui/Primitives";
import type { FamilyGame, MemberId } from "@/types/family";

const P1_COLOR = "#F26444";
const P2_COLOR = "#38BDF8";

const STAGE_PAD_X = 16;
const STAGE_PAD_Y = 14;

interface StageViewport {
  stageW: number;
  stageH: number;
  scale: number;
  originX: number;
  originY: number;
}

function computeViewport(stageW: number, stageH: number): StageViewport {
  const safeW = Math.max(220, stageW);
  const safeH = Math.max(240, stageH);
  const scale = Math.min(
    (safeW - STAGE_PAD_X * 2) / COURSE_WIDTH,
    (safeH - STAGE_PAD_Y * 2) / COURSE_HEIGHT
  );
  const originX = (safeW - COURSE_WIDTH * scale) / 2;
  const originY = (safeH - COURSE_HEIGHT * scale) / 2;
  return { stageW: safeW, stageH: safeH, scale, originX, originY };
}

/* ---- Offscreen-Cached Sunlit Botanical Resort Course Renderer ---- */

let cachedTurfTile: HTMLCanvasElement | null = null;
const cachedCourseCanvases = new Map<string, HTMLCanvasElement>();

function getTurfTile(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  if (cachedTurfTile) return cachedTurfTile;
  const tile = document.createElement("canvas");
  tile.width = 48;
  tile.height = 48;
  const tctx = tile.getContext("2d");
  if (!tctx) return null;
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < 48; y += 2) {
    for (let x = 0; x < 48; x += 2) {
      const v = rand();
      if (v > 0.56) {
        tctx.fillStyle = `rgba(255, 255, 220, ${(v - 0.56) * 0.075})`;
        tctx.fillRect(x, y, 1, 2);
      } else if (v < 0.42) {
        tctx.fillStyle = `rgba(8, 38, 18, ${(0.42 - v) * 0.085})`;
        tctx.fillRect(x, y, 2, 1);
      }
    }
  }
  cachedTurfTile = tile;
  return tile;
}

function tracePoly(ctx: CanvasRenderingContext2D, pts: readonly Vec2[]) {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

function drawTreeCluster(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  tone: number
) {
  const palettes = [
    ["#174528", "#226138", "#35854D"],
    ["#194D2B", "#266D3E", "#3B9255"],
    ["#1E4D24", "#2D6B33", "#468F4A"],
  ];
  const pal = palettes[tone % palettes.length];

  // Ground cast shadow
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + 6, y + 9, r * 1.02, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(4, 18, 10, 0.42)";
  ctx.fill();

  // Outer canopy
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = pal[0];
  ctx.fill();

  // Mid scalloped lobes
  for (let i = 0; i < 5; i++) {
    const a = i * ((Math.PI * 2) / 5) + tone * 0.7;
    ctx.beginPath();
    ctx.arc(x + Math.cos(a) * r * 0.34, y + Math.sin(a) * r * 0.34, r * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = pal[1];
    ctx.fill();
  }

  // Sunlit top-left leaf crown
  ctx.beginPath();
  ctx.arc(x - r * 0.22, y - r * 0.24, r * 0.46, 0, Math.PI * 2);
  ctx.fillStyle = pal[2];
  ctx.fill();
  ctx.restore();
}

function drawExtrudedWallSegment(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  kind: "wood" | "stone" | "bouncy" = "wood"
) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  ctx.save();
  ctx.lineCap = "round";

  // 1. Soft shadow cast onto turf
  ctx.beginPath();
  ctx.moveTo(x1 + 3, y1 + 5);
  ctx.lineTo(x2 + 3, y2 + 5);
  ctx.strokeStyle = "rgba(0, 18, 8, 0.36)";
  ctx.lineWidth = 18;
  ctx.stroke();

  // 2. Dark lower timber/stone extrusion base
  ctx.beginPath();
  ctx.moveTo(x1, y1 + 3);
  ctx.lineTo(x2, y2 + 3);
  ctx.strokeStyle = kind === "stone" ? "#3B3934" : "#3E200B";
  ctx.lineWidth = 16;
  ctx.stroke();

  // 3. Main beveled top cap
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle =
    kind === "stone"
      ? "#8E8A80"
      : kind === "bouncy"
        ? "#DC2626"
        : "#8F5429";
  ctx.lineWidth = 13;
  ctx.stroke();

  // 4. Warm sunlit inner crest highlight
  ctx.beginPath();
  ctx.moveTo(x1, y1 - 1.5);
  ctx.lineTo(x2, y2 - 1.5);
  ctx.strokeStyle =
    kind === "stone"
      ? "rgba(245, 240, 228, 0.38)"
      : kind === "bouncy"
        ? "rgba(255, 190, 190, 0.55)"
        : "rgba(255, 226, 178, 0.38)";
  ctx.lineWidth = 3.2;
  ctx.stroke();

  ctx.restore();
}

function renderStaticCourseScene(ctx: CanvasRenderingContext2D, hole: HoleDef) {
  // 1. Subtle sunlit botanical lawn surround
  const lawnGrad = ctx.createRadialGradient(
    COURSE_WIDTH * 0.45,
    COURSE_HEIGHT * 0.32,
    40,
    COURSE_WIDTH * 0.5,
    COURSE_HEIGHT * 0.5,
    COURSE_HEIGHT * 0.72
  );
  lawnGrad.addColorStop(0, "rgba(74, 148, 92, 0.22)");
  lawnGrad.addColorStop(0.55, "rgba(28, 72, 44, 0.14)");
  lawnGrad.addColorStop(1, "rgba(6, 20, 12, 0.35)");
  ctx.fillStyle = lawnGrad;
  ctx.fillRect(0, 0, COURSE_WIDTH, COURSE_HEIGHT);

  // Soft decorative stone pebbles around surround
  let seed = hole.number * 97 + 13;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 26; i++) {
    const px = 22 + rand() * (COURSE_WIDTH - 44);
    const py = 22 + rand() * (COURSE_HEIGHT - 44);
    const pr = 2 + rand() * 3.5;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(180, 215, 170, ${0.06 + rand() * 0.08})`;
    ctx.fill();
  }

  // 2. Elevated outer shadow beneath fairway frame
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.58)";
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 12;
  tracePoly(ctx, hole.outerLoop);
  ctx.fillStyle = "#183D22";
  ctx.fill();
  ctx.restore();

  // 3. Clipped Fairway Turf Surface
  ctx.save();
  tracePoly(ctx, hole.outerLoop);
  ctx.clip();

  // Base emerald lawn gradient
  const turfGrad = ctx.createLinearGradient(0, 90, 0, COURSE_HEIGHT - 80);
  turfGrad.addColorStop(0, "#37AD60");
  turfGrad.addColorStop(0.5, "#2F9953");
  turfGrad.addColorStop(1, "#258044");
  ctx.fillStyle = turfGrad;
  ctx.fillRect(0, 0, COURSE_WIDTH, COURSE_HEIGHT);

  // Classic alternating mowed fairway stripes
  ctx.fillStyle = "rgba(255, 255, 225, 0.055)";
  const stripeH = 38;
  for (let y = 0; y < COURSE_HEIGHT; y += stripeH * 2) {
    ctx.fillRect(0, y, COURSE_WIDTH, stripeH);
  }

  // Procedural turf micro-grain texture
  const tile = getTurfTile();
  if (tile) {
    const pat = ctx.createPattern(tile, "repeat");
    if (pat) {
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, COURSE_WIDTH, COURSE_HEIGHT);
    }
  }

  // 4. Rough fringe patches
  for (const r of hole.roughZones) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, 14);
    ctx.fillStyle = "rgba(19, 86, 44, 0.62)";
    ctx.fill();
    ctx.strokeStyle = "rgba(10, 52, 26, 0.36)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // 5. Elevation slope shading bands
  for (const sz of hole.slopeZones) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(sz.x, sz.y, sz.w, sz.h, 10);
    const len = Math.hypot(sz.ax, sz.ay) || 1;
    const gx = (sz.ax / len) * (sz.w * 0.5);
    const gy = (sz.ay / len) * (sz.h * 0.5);
    const cx = sz.x + sz.w / 2;
    const cy = sz.y + sz.h / 2;
    const sg = ctx.createLinearGradient(cx - gx, cy - gy, cx + gx, cy + gy);
    sg.addColorStop(0, "rgba(255, 255, 220, 0.14)");
    sg.addColorStop(0.5, "rgba(255, 255, 220, 0.0)");
    sg.addColorStop(1, "rgba(0, 32, 16, 0.2)");
    ctx.fillStyle = sg;
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 230, 0.14)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // 6. Recessed golden sand bunkers with curved rake grooves
  for (const sb of hole.sandZones) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(sb.x, sb.y, sb.w, sb.h, Math.min(26, sb.w * 0.42, sb.h * 0.42));
    const sandGrad = ctx.createLinearGradient(sb.x, sb.y, sb.x + sb.w, sb.y + sb.h);
    sandGrad.addColorStop(0, "#D3B474");
    sandGrad.addColorStop(0.35, "#EFE0AB");
    sandGrad.addColorStop(1, "#C9A660");
    ctx.fillStyle = sandGrad;
    ctx.fill();
    ctx.clip();

    // Inner recessed lip shadow
    ctx.strokeStyle = "rgba(92, 62, 22, 0.34)";
    ctx.lineWidth = 8;
    ctx.stroke();

    // Delicate curved rake grooves
    ctx.strokeStyle = "rgba(148, 108, 42, 0.26)";
    ctx.lineWidth = 1.6;
    for (let gy = sb.y + 10; gy < sb.y + sb.h; gy += 11) {
      ctx.beginPath();
      ctx.moveTo(sb.x - 4, gy);
      ctx.quadraticCurveTo(sb.x + sb.w * 0.5, gy + 5, sb.x + sb.w + 4, gy);
      ctx.stroke();
    }
    ctx.restore();

    // Crisp turf lip edge
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(sb.x, sb.y, sb.w, sb.h, Math.min(26, sb.w * 0.42, sb.h * 0.42));
    ctx.strokeStyle = "rgba(255, 244, 210, 0.28)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // 7. Turquoise water hazard basins with stone coping
  for (const wz of hole.waterZones) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(wz.x, wz.y, wz.w, wz.h, 12);
    const wg = ctx.createLinearGradient(wz.x, wz.y, wz.x, wz.y + wz.h);
    wg.addColorStop(0, "#0F5B78");
    wg.addColorStop(0.5, "#1E92B5");
    wg.addColorStop(1, "#0E526D");
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.strokeStyle = "#8C8476";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = "rgba(200, 245, 255, 0.32)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(wz.x + 4, wz.y + 4, wz.w - 8, wz.h - 8);
    ctx.restore();
  }

  // 8. Timber plank bridges over water hazards
  for (const br of hole.bridgeZones) {
    ctx.save();
    // Cast shadow on water
    ctx.fillStyle = "rgba(4, 26, 38, 0.42)";
    ctx.fillRect(br.x + 5, br.y + 6, br.w, br.h);

    const woodG = ctx.createLinearGradient(br.x, br.y, br.x + br.w, br.y);
    woodG.addColorStop(0, "#9E6738");
    woodG.addColorStop(0.5, "#B97D49");
    woodG.addColorStop(1, "#8A562B");
    ctx.fillStyle = woodG;
    ctx.beginPath();
    ctx.roundRect(br.x, br.y, br.w, br.h, 6);
    ctx.fill();

    // Plank seams
    ctx.strokeStyle = "rgba(52, 26, 10, 0.48)";
    ctx.lineWidth = 1.5;
    for (let py = br.y + 14; py < br.y + br.h; py += 14) {
      ctx.beginPath();
      ctx.moveTo(br.x + 2, py);
      ctx.lineTo(br.x + br.w - 2, py);
      ctx.stroke();
    }

    // Side edge trim beams + brass rivets
    ctx.strokeStyle = "#623819";
    ctx.lineWidth = 4;
    ctx.strokeRect(br.x + 2, br.y + 2, br.w - 4, br.h - 4);
    ctx.fillStyle = "#E7C16D";
    for (const [rx, ry] of [
      [br.x + 8, br.y + 8],
      [br.x + br.w - 8, br.y + 8],
      [br.x + 8, br.y + br.h - 8],
      [br.x + br.w - 8, br.y + br.h - 8],
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 9. Recessed Tee Mat with brass tee markers
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(hole.tee.x - 42, hole.tee.y - 24, 84, 48, 12);
  ctx.fillStyle = "rgba(19, 98, 50, 0.72)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 250, 224, 0.45)";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  for (const dx of [-24, 24]) {
    ctx.beginPath();
    ctx.arc(hole.tee.x + dx, hole.tee.y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = "#E8C168";
    ctx.fill();
    ctx.strokeStyle = "rgba(50, 30, 8, 0.5)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();

  // 10. Putting Cup Liner & Recessed Dark Well
  ctx.save();
  // Outer trimmed collar
  ctx.beginPath();
  ctx.arc(hole.cup.x, hole.cup.y, CUP_RADIUS + 4, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(10, 48, 22, 0.45)";
  ctx.fill();

  // White cup ring
  ctx.beginPath();
  ctx.arc(hole.cup.x, hole.cup.y, CUP_RADIUS + 1.5, 0, Math.PI * 2);
  ctx.fillStyle = "#F5F2EA";
  ctx.fill();

  // Deep hole interior
  const cupGrad = ctx.createRadialGradient(
    hole.cup.x,
    hole.cup.y + 3,
    2,
    hole.cup.x,
    hole.cup.y,
    CUP_RADIUS
  );
  cupGrad.addColorStop(0, "#050706");
  cupGrad.addColorStop(0.75, "#151918");
  cupGrad.addColorStop(1, "#3B3F3D");
  ctx.beginPath();
  ctx.arc(hole.cup.x, hole.cup.y, CUP_RADIUS - 1, 0, Math.PI * 2);
  ctx.fillStyle = cupGrad;
  ctx.fill();
  ctx.restore();

  // 11. Interior closed stone island caps (e.g. Hole 5)
  if (hole.islandLoops) {
    for (const isl of hole.islandLoops) {
      tracePoly(ctx, isl);
      ctx.fillStyle = "#6E6A61";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 248, 228, 0.2)";
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  ctx.restore(); // end fairway clip

  // 12. 3D-Extruded Cedar & Stone Walls
  for (const w of hole.walls) {
    drawExtrudedWallSegment(ctx, w.x1, w.y1, w.x2, w.y2, w.kind);
  }

  // 13. Surrounding Botanical Trees
  for (const t of hole.decorTrees) {
    drawTreeCluster(ctx, t.x, t.y, t.r, t.tone);
  }
}

function drawCachedCourse(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  dpr: number
) {
  if (typeof document === "undefined") {
    renderStaticCourseScene(ctx, hole);
    return;
  }
  const cacheScale = Math.min(2, Math.max(1, Math.round(dpr * 2) / 2));
  const key = `${hole.number}-${cacheScale}`;
  let cached = cachedCourseCanvases.get(key);
  if (!cached) {
    cached = document.createElement("canvas");
    cached.width = Math.round(COURSE_WIDTH * cacheScale);
    cached.height = Math.round(COURSE_HEIGHT * cacheScale);
    const offCtx = cached.getContext("2d");
    if (offCtx) {
      offCtx.scale(cacheScale, cacheScale);
      renderStaticCourseScene(offCtx, hole);
      if (cachedCourseCanvases.size >= 4) {
        const firstKey = cachedCourseCanvases.keys().next().value;
        if (firstKey) cachedCourseCanvases.delete(firstKey);
      }
      cachedCourseCanvases.set(key, cached);
    } else {
      renderStaticCourseScene(ctx, hole);
      return;
    }
  }
  ctx.drawImage(cached, 0, 0, COURSE_WIDTH, COURSE_HEIGHT);
}

/* ---- Dynamic Element Renderers ---- */

function drawWaterShimmer(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  timeSec: number
) {
  if (hole.waterZones.length === 0) return;
  ctx.save();
  ctx.strokeStyle = "rgba(215, 250, 255, 0.28)";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  for (const wz of hole.waterZones) {
    for (let i = 0; i < 6; i++) {
      const rx = wz.x + 28 + ((i * 63 + timeSec * 14) % Math.max(40, wz.w - 56));
      const ry = wz.y + 22 + ((i * 41) % Math.max(20, wz.h - 40));
      let onBridge = false;
      for (const br of hole.bridgeZones) {
        if (pointInRect(rx, ry, br)) {
          onBridge = true;
          break;
        }
      }
      if (onBridge) continue;
      const waveW = 14 + Math.sin(timeSec * 2.2 + i) * 4;
      ctx.beginPath();
      ctx.moveTo(rx - waveW / 2, ry);
      ctx.quadraticCurveTo(rx, ry - 3, rx + waveW / 2, ry);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawSlopeChevrons(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  timeSec: number
) {
  if (hole.slopeZones.length === 0) return;
  ctx.save();
  ctx.strokeStyle = "rgba(255, 252, 224, 0.34)";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  for (const sz of hole.slopeZones) {
    const len = Math.hypot(sz.ax, sz.ay);
    if (len < 1) continue;
    const angle = Math.atan2(sz.ay, sz.ax);
    ctx.save();
    ctx.beginPath();
    ctx.rect(sz.x + 4, sz.y + 4, sz.w - 8, sz.h - 8);
    ctx.clip();

    const cols = Math.max(1, Math.floor(sz.w / 105));
    const rows = Math.max(1, Math.floor(sz.h / 56));
    const pulse = (timeSec * 1.1) % 1;

    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const cx = sz.x + ((c + 0.5) / cols) * sz.w;
        const cy = sz.y + ((r + 0.5) / rows) * sz.h;
        const shift = (pulse - 0.5) * 14;
        ctx.save();
        ctx.translate(cx + Math.cos(angle) * shift, cy + Math.sin(angle) * shift);
        ctx.rotate(angle);
        ctx.globalAlpha = 0.25 + 0.45 * Math.sin(pulse * Math.PI);
        ctx.beginPath();
        ctx.moveTo(-6, -8);
        ctx.lineTo(4, 0);
        ctx.lineTo(-6, 8);
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }
  ctx.restore();
}

function drawBumpers(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  pulseMap: Map<number, number>
) {
  for (let i = 0; i < hole.bumpers.length; i++) {
    const b = hole.bumpers[i];
    const pulse = pulseMap.get(i) ?? 0;
    const r = b.r * (1 + pulse * 0.16);
    const baseColor = b.color || "#EF4444";

    ctx.save();
    // Cast shadow
    ctx.beginPath();
    ctx.arc(b.x + 2, b.y + 4, r + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(0, 18, 8, 0.38)";
    ctx.fill();

    // Outer white rubber ring
    ctx.beginPath();
    ctx.arc(b.x, b.y, r, 0, Math.PI * 2);
    ctx.fillStyle = "#F7F3EA";
    ctx.fill();

    // Glossy dome cap
    const grad = ctx.createRadialGradient(
      b.x - r * 0.28,
      b.y - r * 0.28,
      r * 0.1,
      b.x,
      b.y,
      r * 0.85
    );
    grad.addColorStop(0, "#FFFFFF");
    grad.addColorStop(0.26, baseColor);
    grad.addColorStop(1, "#450A0A");
    ctx.beginPath();
    ctx.arc(b.x, b.y, r * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Brass center bolt
    ctx.beginPath();
    ctx.arc(b.x, b.y, r * 0.24, 0, Math.PI * 2);
    ctx.fillStyle = "#F3D37A";
    ctx.fill();

    if (pulse > 0.02) {
      ctx.beginPath();
      ctx.arc(b.x, b.y, r + (1 - pulse) * 14, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 240, 180, ${pulse * 0.7})`;
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawMovingObstacles(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  launchPhase: number,
  simTime: number
) {
  for (const obs of hole.movingObstacles) {
    const obsPhase = evalObstaclePhase(launchPhase, obs.speed, simTime);
    const segs = getMovingObstacleCapsules(obs, obsPhase);

    if (obs.kind === "slider") {
      // Recessed brass rail slot along travel path
      ctx.save();
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(obs.x1 - obs.halfW * 0.35, obs.y1);
      ctx.lineTo(obs.x2 + obs.halfW * 0.35, obs.y2);
      ctx.strokeStyle = "rgba(18, 38, 22, 0.55)";
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = "rgba(232, 193, 104, 0.38)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    for (const seg of segs) {
      ctx.save();
      ctx.lineCap = "round";
      // Cast shadow
      ctx.beginPath();
      ctx.moveTo(seg.x1 + 3, seg.y1 + 6);
      ctx.lineTo(seg.x2 + 3, seg.y2 + 6);
      ctx.strokeStyle = "rgba(0, 16, 8, 0.42)";
      ctx.lineWidth = seg.halfWidth * 2 + 2;
      ctx.stroke();

      // Main timber blade / gate body
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.strokeStyle = obs.kind === "windmill" ? "#9C5B2B" : "#7E4822";
      ctx.lineWidth = seg.halfWidth * 2;
      ctx.stroke();

      // Warm cream/brass top accent stripe
      ctx.beginPath();
      ctx.moveTo(seg.x1, seg.y1);
      ctx.lineTo(seg.x2, seg.y2);
      ctx.strokeStyle =
        obs.kind === "windmill" ? "#F7E7C6" : "#E8B95C";
      ctx.lineWidth = Math.max(3, seg.halfWidth * 0.72);
      ctx.stroke();
      ctx.restore();
    }

    if (obs.kind === "windmill") {
      // Ornate brass center hub dome
      ctx.save();
      ctx.beginPath();
      ctx.arc(obs.cx, obs.cy, 13, 0, Math.PI * 2);
      const hubG = ctx.createRadialGradient(
        obs.cx - 4,
        obs.cy - 4,
        2,
        obs.cx,
        obs.cy,
        13
      );
      hubG.addColorStop(0, "#FCE69E");
      hubG.addColorStop(0.55, "#C78E2E");
      hubG.addColorStop(1, "#69440F");
      ctx.fillStyle = hubG;
      ctx.fill();
      ctx.strokeStyle = "rgba(50, 26, 6, 0.6)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }
  }
}

const DIMPLE_AXES: readonly [number, number, number][] = [
  [0, 0, 1],
  [0, 0, -1],
  [0.72, 0.35, 0.59],
  [-0.72, 0.35, 0.59],
  [0.72, -0.35, 0.59],
  [-0.72, -0.35, 0.59],
  [0, 0.85, 0.52],
  [0, -0.85, 0.52],
  [0.85, 0, -0.52],
  [-0.85, 0, -0.52],
];

function drawGolfBall3D(
  ctx: CanvasRenderingContext2D,
  ball: {
    x: number;
    y: number;
    q: [number, number, number, number];
    dropProgress?: number;
    splashProgress?: number;
  },
  accentColor: string,
  highlightTurn: boolean
) {
  // Water splash rings
  if (typeof ball.splashProgress === "number") {
    const sp = Math.max(0, Math.min(1, ball.splashProgress));
    ctx.save();
    for (let k = 0; k < 2; k++) {
      const p = Math.max(0, Math.min(1, sp * 1.25 - k * 0.25));
      if (p <= 0) continue;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, 8 + p * 34, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(220, 252, 255, ${(1 - p) * 0.85})`;
      ctx.lineWidth = 3.2 * (1 - p * 0.5);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  const drop =
    typeof ball.dropProgress === "number"
      ? Math.max(0, Math.min(1, ball.dropProgress))
      : 0;
  const r = BALL_RADIUS * (1 - 0.55 * drop);
  if (r < 1.2) return;

  // Soft active-turn halo
  if (highlightTurn && drop < 0.05) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x, ball.y, r + 5, 0, Math.PI * 2);
    ctx.strokeStyle = accentColor;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  // Directional cast shadow
  if (drop < 0.8) {
    const a = 1 - drop / 0.8;
    ctx.save();
    ctx.beginPath();
    ctx.arc(ball.x + 2.2, ball.y + 3.4, r * 1.06, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(0, 16, 8, ${0.38 * a})`;
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  ctx.arc(ball.x, ball.y, r, 0, Math.PI * 2);
  ctx.clip();

  // Base ivory shell
  ctx.fillStyle = "#FCFBF7";
  ctx.fillRect(ball.x - r - 1, ball.y - r - 1, r * 2 + 2, r * 2 + 2);

  // Subtle 3D dimples
  for (let i = 0; i < DIMPLE_AXES.length; i++) {
    const d = DIMPLE_AXES[i];
    const [sx, sy, sz] = rotateVecByQuat(ball.q, d[0], d[1], d[2]);
    if (sz <= 0.1) continue;
    ctx.beginPath();
    ctx.arc(ball.x + sx * r * 0.88, ball.y + sy * r * 0.88, r * 0.11, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(110, 118, 128, ${0.18 * sz})`;
    ctx.fill();
  }

  // Player-color alignment stripe rotating cleanly with quaternion
  const stripeNormal = rotateVecByQuat(ball.q, 0, 1, 0);
  if (Math.abs(stripeNormal[2]) < 0.92) {
    ctx.save();
    ctx.translate(ball.x, ball.y);
    ctx.rotate(Math.atan2(stripeNormal[1], stripeNormal[0]) + Math.PI / 2);
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = 0.88;
    ctx.fillRect(-r, -r * 0.14, r * 2, r * 0.28);
    ctx.restore();
  }

  // Spherical lamp shading + specular glint
  const shade = ctx.createRadialGradient(
    ball.x - r * 0.3,
    ball.y - r * 0.32,
    r * 0.08,
    ball.x,
    ball.y,
    r * 1.05
  );
  shade.addColorStop(0, "rgba(255,255,255,0.45)");
  shade.addColorStop(0.45, "rgba(255,255,255,0.0)");
  shade.addColorStop(1, "rgba(18, 28, 22, 0.36)");
  ctx.fillStyle = shade;
  ctx.fillRect(ball.x - r - 1, ball.y - r - 1, r * 2 + 2, r * 2 + 2);

  if (drop > 0.01) {
    ctx.fillStyle = `rgba(4, 12, 8, ${drop * 0.84})`;
    ctx.fillRect(ball.x - r - 1, ball.y - r - 1, r * 2 + 2, r * 2 + 2);
  }
  ctx.restore();
}

function drawFlagstick(
  ctx: CanvasRenderingContext2D,
  hole: HoleDef,
  timeSec: number,
  proximityBalls: readonly { x: number; y: number; visible: boolean }[]
) {
  let nearest = Infinity;
  for (const b of proximityBalls) {
    if (!b.visible) continue;
    const d = Math.hypot(b.x - hole.cup.x, b.y - hole.cup.y);
    if (d < nearest) nearest = d;
  }
  const fade = Math.max(0, Math.min(1, (nearest - 34) / 62));
  if (fade <= 0.02) return;

  const lift = (1 - fade) * 26;
  const cx = hole.cup.x;
  const cy = hole.cup.y - lift;

  ctx.save();
  ctx.globalAlpha = fade;

  // Cast shadow on green
  ctx.beginPath();
  ctx.moveTo(hole.cup.x, hole.cup.y);
  ctx.lineTo(hole.cup.x + 28, hole.cup.y + 18);
  ctx.strokeStyle = "rgba(0, 18, 8, 0.25)";
  ctx.lineWidth = 3;
  ctx.stroke();

  // Waving coral pennant flag
  const wave = Math.sin(timeSec * 3.8) * 4;
  ctx.beginPath();
  ctx.moveTo(cx, cy - 72);
  ctx.quadraticCurveTo(cx + 22, cy - 68 + wave, cx + 44, cy - 58 + wave * 0.6);
  ctx.quadraticCurveTo(cx + 22, cy - 48 + wave * 0.5, cx, cy - 44);
  ctx.closePath();
  const fg = ctx.createLinearGradient(cx, cy - 72, cx + 44, cy - 44);
  fg.addColorStop(0, "#F97352");
  fg.addColorStop(1, "#DC3F28");
  ctx.fillStyle = fg;
  ctx.fill();

  // Hole number on pennant
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "800 13px Inter, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(hole.number), cx + 14, cy - 58 + wave * 0.35);

  // Steel flagpole shaft
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx, cy - 74);
  ctx.strokeStyle = "#F5F2EA";
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.stroke();

  // Brass finial
  ctx.beginPath();
  ctx.arc(cx, cy - 75, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = "#F3C969";
  ctx.fill();

  ctx.restore();
}

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
}

interface QueuedPutt {
  holeIndex: number;
  preBalls: GolfBallState[];
  preHoleStrokes: Record<MemberId, number>;
  preTotalStrokes: Record<MemberId, number>;
  move: { angle: number; power: number; launchPhase: number };
  by: MemberId;
  summary: string;
  holeEnd: MiniGolfHoleResult | null;
  seq: number;
  isReplay: boolean;
  returnToHoleEnd?: boolean;
}

export function MiniGolfBoard({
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
  onMakeMove: (
    move: MiniGolfMove
  ) => Promise<{ ok: boolean; error?: string } | void> | void;
  onSyncNow?: () => void;
  onRespondInvite: (decision: "accept" | "decline" | "cancel") => void;
  onForfeit: () => void;
  onRematch: () => void;
  onBack: () => void;
}) {
  const { memberById } = useMembers();
  const state = useMemo(
    () =>
      isMiniGolfState(game.state)
        ? game.state
        : createInitialMiniGolfState(game.players),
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

  const colorForPlayer = useCallback(
    (id: MemberId) => (id === p1Id ? P1_COLOR : P2_COLOR),
    [p1Id]
  );

  // Lock page scroll completely while in full-screen Mini Golf
  useEffect(() => {
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);

  // Measure viewport & stage
  const [windowW, setWindowW] = useState<number>(1024);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({
    w: 390,
    h: 700,
  });

  useEffect(() => {
    const onWin = () => setWindowW(window.innerWidth);
    onWin();
    window.addEventListener("resize", onWin);
    return () => window.removeEventListener("resize", onWin);
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const isWide = windowW >= 920;
  const vp = useMemo(
    () => computeViewport(stageSize.w, stageSize.h),
    [stageSize.w, stageSize.h]
  );

  // Interactive UI state
  const [muted, setMuted] = useState<boolean>(false);
  const mutedRef = useRef<boolean>(false);
  const [confirmForfeit, setConfirmForfeit] = useState<boolean>(false);
  const [scorecardOpen, setScorecardOpen] = useState<boolean>(false);
  const confirmForfeitRef = useRef<boolean>(false);
  confirmForfeitRef.current = confirmForfeit;
  const scorecardOpenRef = useRef<boolean>(false);
  scorecardOpenRef.current = scorecardOpen;

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (scorecardOpenRef.current) {
        setScorecardOpen(false);
        return;
      }
      if (confirmForfeitRef.current) {
        setConfirmForfeit(false);
        return;
      }
      onBack();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onBack]);

  const [shotToast, setShotToast] = useState<string | null>(null);
  const [isAnimating, setIsAnimating] = useState<boolean>(false);
  const [animRunId, setAnimRunId] = useState<number>(0);
  const [pendingHoleEnd, setPendingHoleEnd] =
    useState<MiniGolfHoleResult | null>(null);
  const [pendingHoleBalls, setPendingHoleBalls] = useState<
    GolfBallState[] | null
  >(null);
  const [pendingHoleIndex, setPendingHoleIndex] = useState<number | null>(null);

  const [isPulling, setIsPulling] = useState<boolean>(false);
  const [pullAngle, setPullAngle] = useState<number>(-Math.PI / 2);
  const [pullPower, setPullPower] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFramesRef = useRef<MiniGolfFrame[]>([]);
  const animSoundEventsRef = useRef<MiniGolfSoundEvent[]>([]);
  const animNextSoundIdxRef = useRef<number>(0);
  const animStartRef = useRef<number>(0);
  const animRafRef = useRef<number | null>(null);
  const idleRafRef = useRef<number | null>(null);
  const liveClockStartRef = useRef<number>(0);
  const livePhaseRef = useRef<number>(0);
  const isAnimatingRef = useRef<boolean>(false);
  isAnimatingRef.current = isAnimating;
  const pendingShotsRef = useRef<QueuedPutt[]>([]);
  const suppressNextToastRef = useRef<boolean>(false);
  const shotToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bumperPulseRef = useRef<Map<number, number>>(new Map());
  const confettiRef = useRef<ConfettiParticle[]>([]);
  const trailRef = useRef<Map<MemberId, Vec2[]>>(new Map());

  const animMetaRef = useRef<{
    seq: number;
    holeIndex: number;
    launchPhase: number;
    preHoleStrokes: Record<MemberId, number>;
    preTotalStrokes: Record<MemberId, number>;
    by: MemberId;
    summary: string;
    holeEnd: MiniGolfHoleResult | null;
    isReplay: boolean;
    returnToHoleEnd?: boolean;
    finalBalls: GolfBallState[];
  } | null>(null);

  const lastAnimatedSeqRef = useRef<number>(state.lastShot?.seq ?? 0);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    startY: number;
  }>({ active: false, pointerId: -1, startX: 0, startY: 0 });

  // Hydrate persisted mute setting
  useEffect(() => {
    const saved = loadMiniGolfMuted();
    setMuted(saved);
    mutedRef.current = saved;
  }, []);

  const toggleMuted = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      saveMiniGolfMuted(next);
      if (!next) primeMiniGolfAudio();
      return next;
    });
  }, []);

  // Fast single-game remote sync (stays active during rolling so consecutive shots enqueue smoothly)
  const onSyncNowRef = useRef(onSyncNow);
  onSyncNowRef.current = onSyncNow;
  const hasSync = Boolean(onSyncNow);

  useEffect(() => {
    if (game.mode === "remote" && (isActive || game.status === "pending")) {
      onSyncNowRef.current?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game.id]);

  const waitingForRemoteOpponent =
    game.mode === "remote" &&
    hasSync &&
    (game.status === "pending" ||
      (isActive && game.currentTurnId !== currentUser));

  useEffect(() => {
    if (!waitingForRemoteOpponent || !hasSync) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        onSyncNowRef.current?.();
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [waitingForRemoteOpponent, hasSync]);

  useEffect(() => {
    if (!isActive) setConfirmForfeit(false);
  }, [isActive]);

  useEffect(() => {
    return () => {
      pendingShotsRef.current = [];
      if (shotToastTimerRef.current) clearTimeout(shotToastTimerRef.current);
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
      }
      if (idleRafRef.current !== null) {
        window.cancelAnimationFrame(idleRafRef.current);
      }
    };
  }, []);

  const canInteractNow =
    isActive &&
    isParticipant &&
    !isAnimating &&
    !pendingHoleEnd &&
    (isPassAndPlay || game.currentTurnId === currentUser);
  const canFireNow = canInteractNow && !submitting;

  useEffect(() => {
    if (!canInteractNow && dragRef.current.active) {
      dragRef.current.active = false;
      setIsPulling(false);
      setPullPower(0);
    }
  }, [canInteractNow]);

  const spawnConfetti = useCallback((cx: number, cy: number) => {
    const colors = ["#FDE047", "#F26444", "#38BDF8", "#4ADE80", "#FAF7F0"];
    const next: ConfettiParticle[] = [];
    for (let i = 0; i < 32; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 75 + Math.random() * 195;
      next.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 65,
        size: 3.5 + Math.random() * 3.5,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 0.75 + Math.random() * 0.55,
      });
    }
    confettiRef.current = next;
  }, []);

  const showToast = useCallback((msg: string, ms = 3200) => {
    setShotToast(msg);
    if (shotToastTimerRef.current) clearTimeout(shotToastTimerRef.current);
    shotToastTimerRef.current = setTimeout(() => setShotToast(null), ms);
  }, []);

  const startShotAnimation = useCallback((shot: QueuedPutt) => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    const hole = getHoleByIndex(shot.holeIndex);
    const sim = simulateMiniGolfPutt(
      hole,
      shot.preBalls,
      shot.by,
      shot.move.angle,
      shot.move.power,
      shot.move.launchPhase,
      { recordFrames: true }
    );
    if (sim.frames.length === 0) {
      animMetaRef.current = null;
      setIsAnimating(false);
      return;
    }
    animFramesRef.current = sim.frames;
    animSoundEventsRef.current = sim.soundEvents;
    animNextSoundIdxRef.current = 0;
    animStartRef.current = 0;
    trailRef.current = new Map();
    animMetaRef.current = {
      seq: shot.seq,
      holeIndex: shot.holeIndex,
      launchPhase: shot.move.launchPhase,
      preHoleStrokes: { ...shot.preHoleStrokes },
      preTotalStrokes: { ...shot.preTotalStrokes },
      by: shot.by,
      summary: shot.summary,
      holeEnd: shot.holeEnd,
      isReplay: shot.isReplay,
      returnToHoleEnd: shot.returnToHoleEnd,
      finalBalls: sim.finalBalls,
    };
    suppressNextToastRef.current = false;
    setPendingHoleEnd(null);
    setPendingHoleBalls(null);
    setPendingHoleIndex(null);
    setShotToast(null);
    setIsAnimating(true);
    setAnimRunId((n) => n + 1);
  }, []);

  const finishCurrentAnimation = useCallback(() => {
    const meta = animMetaRef.current;
    if (meta) {
      const hole = getHoleByIndex(meta.holeIndex);
      if (
        !meta.isReplay &&
        (meta.summary.includes("Hole-in-One") ||
          meta.summary.includes("Eagle") ||
          meta.summary.includes("Birdie") ||
          meta.summary.includes("Albatross"))
      ) {
        spawnConfetti(hole.cup.x, hole.cup.y);
        playMiniGolfSound("celebrate", 0.9, mutedRef.current);
      }
      if (meta.holeEnd && !isCompleted && (!meta.isReplay || meta.returnToHoleEnd)) {
        setPendingHoleEnd(meta.holeEnd);
        setPendingHoleBalls(meta.finalBalls);
        setPendingHoleIndex(meta.holeIndex);
      } else if (meta.summary && !isCompleted && !suppressNextToastRef.current) {
        showToast(`${memberById(meta.by).name}: ${meta.summary}`);
      }
    }
    suppressNextToastRef.current = false;
    const nextShot = pendingShotsRef.current.shift();
    if (nextShot) {
      startShotAnimation(nextShot);
      return;
    }
    setIsAnimating(false);
  }, [isCompleted, memberById, showToast, spawnConfetti, startShotAnimation]);

  const skipAnimation = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    pendingShotsRef.current = [];
    const meta = animMetaRef.current;
    if (meta?.holeEnd && !isCompleted && (!meta.isReplay || meta.returnToHoleEnd)) {
      setPendingHoleEnd(meta.holeEnd);
      setPendingHoleBalls(meta.finalBalls);
      setPendingHoleIndex(meta.holeIndex);
    }
    setIsAnimating(false);
  }, [isCompleted]);

  // Auto-animate incoming remote shots & cleanly unwind rollbacks
  useEffect(() => {
    const seq = state.lastShot?.seq ?? 0;
    if (seq < lastAnimatedSeqRef.current) {
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
      pendingShotsRef.current = [];
      suppressNextToastRef.current = true;
      animMetaRef.current = null;
      setPendingHoleEnd(null);
      setPendingHoleBalls(null);
      setPendingHoleIndex(null);
      setIsAnimating(false);
      lastAnimatedSeqRef.current = seq;
      return;
    }
    if (
      seq === lastAnimatedSeqRef.current &&
      state.lastShot &&
      animMetaRef.current &&
      animMetaRef.current.seq === seq
    ) {
      animMetaRef.current.summary = state.lastShot.summary;
      animMetaRef.current.holeEnd = state.lastShot.holeEnd;
      return;
    }
    if (seq > lastAnimatedSeqRef.current && state.lastShot) {
      lastAnimatedSeqRef.current = seq;
      const ls = state.lastShot;
      const queued: QueuedPutt = {
        holeIndex: ls.holeIndex,
        preBalls: ls.preBalls,
        preHoleStrokes: ls.preHoleStrokes,
        preTotalStrokes: ls.preTotalStrokes,
        move: ls.move,
        by: ls.by,
        summary: ls.summary,
        holeEnd: ls.holeEnd,
        seq: ls.seq,
        isReplay: false,
      };
      if (isAnimatingRef.current) {
        if (animMetaRef.current?.isReplay) {
          startShotAnimation(queued);
        } else {
          if (pendingShotsRef.current.length >= 2) {
            pendingShotsRef.current.shift();
          }
          pendingShotsRef.current.push(queued);
        }
      } else {
        startShotAnimation(queued);
      }
    }
  }, [game.id, state.lastShot, startShotAnimation]);

  // Determine which hole & balls are currently displayed (spoiler-free during roll & holeEnd review!)
  const displayHoleIndex = isAnimating
    ? animMetaRef.current?.holeIndex ?? state.holeIndex
    : pendingHoleIndex !== null
      ? pendingHoleIndex
      : state.holeIndex;
  const displayHole: HoleDef = useMemo(
    () => getHoleByIndex(displayHoleIndex),
    [displayHoleIndex]
  );

  const staticDisplayBalls = useMemo<GolfBallState[]>(() => {
    if (pendingHoleBalls) return pendingHoleBalls;
    return state.balls;
  }, [pendingHoleBalls, state.balls]);

  const activeShooterId = game.currentTurnId || currentUser;

  useEffect(() => {
    if (isPulling) return;
    const hole = getHoleByIndex(state.holeIndex);
    const shooterBall = state.balls.find((b) => b.owner === activeShooterId);
    const start =
      shooterBall && shooterBall.onCourse && !shooterBall.holed
        ? { x: shooterBall.x, y: shooterBall.y }
        : findFreeTeeSpot(hole, state.balls, activeShooterId);
    const dx = hole.cup.x - start.x;
    const dy = hole.cup.y - start.y;
    if (Math.hypot(dx, dy) > 1) {
      setPullAngle(Math.atan2(dy, dx));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.holeIndex, activeShooterId]);

  // Helper to paint a single static/ambient frame
  const paintFrame = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      dpr: number,
      hole: HoleDef,
      balls: readonly {
        owner: MemberId;
        x: number;
        y: number;
        onCourse: boolean;
        holed: boolean;
        q: [number, number, number, number];
        dropProgress?: number;
        splashProgress?: number;
      }[],
      launchPhase: number,
      simTime: number,
      wallTimeSec: number,
      showAim: boolean
    ) => {
      const targetW = Math.round(vp.stageW * dpr);
      const targetH = Math.round(vp.stageH * dpr);
      const canvas = ctx.canvas;
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, vp.stageW, vp.stageH);
      ctx.translate(vp.originX, vp.originY);
      ctx.scale(vp.scale, vp.scale);

      drawCachedCourse(ctx, hole, dpr);
      drawWaterShimmer(ctx, hole, wallTimeSec);
      drawSlopeChevrons(ctx, hole, wallTimeSec);
      drawBumpers(ctx, hole, bumperPulseRef.current);
      drawMovingObstacles(ctx, hole, launchPhase, simTime);

      // Slingshot aim preview & pull tension ring
      if (showAim && canInteractNow) {
        const preview = computeMiniGolfAimPreview(
          hole,
          staticDisplayBalls,
          activeShooterId,
          pullAngle
        );

        if (isPulling && pullPower > 0.02) {
          // Tension power glow behind the ball
          const powerColor =
            pullPower < 0.4
              ? "#4ADE80"
              : pullPower < 0.75
                ? "#FACC15"
                : "#F87171";
          const pullBackLen = 14 + pullPower * 76;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(preview.startX, preview.startY);
          ctx.lineTo(
            preview.startX - Math.cos(pullAngle) * pullBackLen,
            preview.startY - Math.sin(pullAngle) * pullBackLen
          );
          ctx.strokeStyle = powerColor;
          ctx.lineWidth = 4.5;
          ctx.lineCap = "round";
          ctx.shadowColor = powerColor;
          ctx.shadowBlur = 10;
          ctx.stroke();
          ctx.restore();

          // Power halo ring around shooter's ball
          ctx.save();
          ctx.beginPath();
          ctx.arc(
            preview.startX,
            preview.startY,
            BALL_RADIUS + 6 + pullPower * 12,
            0,
            Math.PI * 2
          );
          ctx.strokeStyle = powerColor;
          ctx.globalAlpha = 0.65;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();
        }

        // Dotted aim line to first contact
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(preview.startX, preview.startY);
        ctx.lineTo(preview.endX, preview.endY);
        ctx.strokeStyle = isPulling
          ? "rgba(255, 255, 255, 0.9)"
          : "rgba(255, 255, 255, 0.45)";
        ctx.lineWidth = isPulling ? 2.6 : 1.8;
        ctx.setLineDash([7, 7]);
        ctx.stroke();
        ctx.restore();

        // Ghost contact circle & 1st bounce / opponent bump preview
        if (preview.hitKind !== "none") {
          ctx.save();
          ctx.beginPath();
          ctx.arc(preview.endX, preview.endY, BALL_RADIUS, 0, Math.PI * 2);
          ctx.strokeStyle =
            preview.hitKind === "ball"
              ? "#FDE047"
              : "rgba(255, 255, 255, 0.72)";
          ctx.lineWidth = 1.8;
          ctx.fillStyle =
            preview.hitKind === "ball"
              ? "rgba(253, 224, 71, 0.18)"
              : "rgba(255, 255, 255, 0.1)";
          ctx.fill();
          ctx.stroke();
          ctx.restore();

          if (preview.bounceEndX !== null && preview.bounceEndY !== null) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(preview.endX, preview.endY);
            ctx.lineTo(preview.bounceEndX, preview.bounceEndY);
            ctx.strokeStyle =
              preview.hitKind === "ball"
                ? "rgba(255, 255, 255, 0.55)"
                : "rgba(134, 239, 172, 0.85)";
            ctx.lineWidth = 2.2;
            ctx.setLineDash([5, 5]);
            ctx.stroke();
            ctx.restore();
          }

          if (
            preview.hitKind === "ball" &&
            preview.targetBallX !== null &&
            preview.targetBallY !== null &&
            preview.targetDeflectX !== null &&
            preview.targetDeflectY !== null
          ) {
            ctx.save();
            ctx.beginPath();
            ctx.moveTo(preview.targetBallX, preview.targetBallY);
            ctx.lineTo(
              preview.targetBallX + preview.targetDeflectX * 84,
              preview.targetBallY + preview.targetDeflectY * 84
            );
            ctx.strokeStyle = "#FDE047";
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      // Fast-shot trail ribbons
      const trails = trailRef.current;
      for (const [owner, pts] of trails.entries()) {
        if (pts.length < 2) continue;
        ctx.save();
        ctx.lineCap = "round";
        ctx.strokeStyle = colorForPlayer(owner);
        for (let i = 1; i < pts.length; i++) {
          const frac = i / pts.length;
          ctx.globalAlpha = frac * 0.42;
          ctx.lineWidth = frac * BALL_RADIUS * 1.1;
          ctx.beginPath();
          ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
          ctx.lineTo(pts[i].x, pts[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Render balls (opponent first, shooter on top so active lie stays prominent)
      const ordered = [...balls].sort((a, b) =>
        a.owner === activeShooterId ? 1 : b.owner === activeShooterId ? -1 : 0
      );
      const proximityList: { x: number; y: number; visible: boolean }[] = [];

      for (const b of ordered) {
        if (b.holed) continue;
        const showActiveTeeBall =
          showAim &&
          isActive &&
          !pendingHoleEnd &&
          !isCompleted &&
          b.owner === activeShooterId;
        const visibleOnCourse = b.onCourse || showActiveTeeBall;
        if (!visibleOnCourse) continue;
        let bx = b.x;
        let by = b.y;
        if (!b.onCourse && b.owner === activeShooterId) {
          const spot = findFreeTeeSpot(hole, staticDisplayBalls, b.owner);
          bx = spot.x;
          by = spot.y;
        }
        drawGolfBall3D(
          ctx,
          { ...b, x: bx, y: by },
          colorForPlayer(b.owner),
          showAim && canInteractNow && b.owner === activeShooterId
        );
        proximityList.push({
          x: bx,
          y: by,
          visible: typeof b.splashProgress !== "number",
        });
      }

      // Dynamic waving flagstick (fades up when any ball nears the cup)
      drawFlagstick(ctx, hole, wallTimeSec, proximityList);

      // Confetti burst particles
      const conf = confettiRef.current;
      if (conf.length > 0) {
        ctx.save();
        for (const p of conf) {
          const a = Math.max(0, 1 - p.life / p.maxLife);
          ctx.globalAlpha = a;
          ctx.fillStyle = p.color;
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        }
        ctx.restore();
      }

      ctx.restore();
    },
    [
      vp,
      isActive,
      pendingHoleEnd,
      isCompleted,
      canInteractNow,
      staticDisplayBalls,
      activeShooterId,
      pullAngle,
      isPulling,
      pullPower,
      colorForPlayer,
    ]
  );

  const paintFrameRef = useRef(paintFrame);
  paintFrameRef.current = paintFrame;
  const finishCurrentAnimationRef = useRef(finishCurrentAnimation);
  finishCurrentAnimationRef.current = finishCurrentAnimation;

  // Static & Live Ambient Loop (smoothly animates moving obstacles, water shimmer, slopes & confetti)
  useEffect(() => {
    if (isAnimating) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const hasContinuousAmbient =
      displayHole.movingObstacles.length > 0 ||
      displayHole.waterZones.length > 0 ||
      displayHole.slopeZones.length > 0;
    const hasAmbient =
      hasContinuousAmbient ||
      confettiRef.current.length > 0 ||
      bumperPulseRef.current.size > 0;

    const renderBalls = staticDisplayBalls.map((b, idx) => ({
      ...b,
      q: getGolfBallQuat(b, idx),
    }));

    if (liveClockStartRef.current === 0) {
      liveClockStartRef.current = performance.now();
    }

    const drawNow = (now: number) => {
      const wallSec = Math.max(0, (now - liveClockStartRef.current) / 1000);
      livePhaseRef.current = wallSec;

      // Step confetti & bumper pulses
      const nextConf: ConfettiParticle[] = [];
      for (const p of confettiRef.current) {
        p.life += 1 / 60;
        if (p.life < p.maxLife) {
          p.x += p.vx * (1 / 60);
          p.y += p.vy * (1 / 60);
          p.vy += 260 * (1 / 60);
          nextConf.push(p);
        }
      }
      confettiRef.current = nextConf;

      for (const [k, v] of bumperPulseRef.current.entries()) {
        if (v <= 0.04) bumperPulseRef.current.delete(k);
        else bumperPulseRef.current.set(k, v * 0.88);
      }

      paintFrame(
        ctx,
        dpr,
        displayHole,
        renderBalls,
        0,
        wallSec,
        wallSec,
        !pendingHoleEnd && !isCompleted
      );
    };

    drawNow(performance.now());
    if (!hasAmbient) return;

    const loop = (now: number) => {
      drawNow(now);
      if (
        hasContinuousAmbient ||
        confettiRef.current.length > 0 ||
        bumperPulseRef.current.size > 0
      ) {
        idleRafRef.current = window.requestAnimationFrame(loop);
      } else {
        idleRafRef.current = null;
      }
    };
    idleRafRef.current = window.requestAnimationFrame(loop);
    return () => {
      if (idleRafRef.current !== null) {
        window.cancelAnimationFrame(idleRafRef.current);
        idleRafRef.current = null;
      }
    };
  }, [
    isAnimating,
    displayHole,
    staticDisplayBalls,
    paintFrame,
    pendingHoleEnd,
    isCompleted,
  ]);

  // Isolated Sub-Frame Interpolated 60–120Hz Shot Playback Loop
  useEffect(() => {
    if (!isAnimating) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const FRAME_MS = 1000 / 60;

    const tick = (now: number) => {
      if (liveClockStartRef.current === 0) liveClockStartRef.current = now;
      if (animStartRef.current === 0) animStartRef.current = now;
      const elapsed = Math.max(0, now - animStartRef.current);
      const frames = animFramesRef.current;
      const meta = animMetaRef.current;
      if (!meta || frames.length === 0) {
        setIsAnimating(false);
        return;
      }

      const hole = getHoleByIndex(meta.holeIndex);
      const maxIdx = Math.max(0, frames.length - 1);
      const frameFloat = elapsed / FRAME_MS;
      const idx = Math.min(maxIdx, Math.floor(frameFloat));
      const nextIdx = Math.min(maxIdx, idx + 1);
      const alpha =
        idx >= maxIdx ? 0 : Math.max(0, Math.min(1, frameFloat - idx));

      // Fire synchronized Web Audio impact SFX
      const events = animSoundEventsRef.current;
      while (
        animNextSoundIdxRef.current < events.length &&
        events[animNextSoundIdxRef.current].frame <= idx
      ) {
        const ev = events[animNextSoundIdxRef.current];
        if (idx - ev.frame <= 5) {
          playMiniGolfSound(ev.kind, ev.intensity, mutedRef.current);
          if (ev.kind === "bumper" && ev.x !== undefined && ev.y !== undefined) {
            const hitIdx = hole.bumpers.findIndex(
              (b) => Math.hypot(b.x - ev.x!, b.y - ev.y!) < 4
            );
            if (hitIdx >= 0) bumperPulseRef.current.set(hitIdx, 1);
          }
        }
        animNextSoundIdxRef.current += 1;
      }

      const frameA = frames[idx] || frames[maxIdx];
      const frameB = frames[nextIdx] || frameA;
      const simTime = frameA.simTime + (frameB.simTime - frameA.simTime) * alpha;
      const wallSec = Math.max(0, (now - liveClockStartRef.current) / 1000);

      for (const [k, v] of bumperPulseRef.current.entries()) {
        if (v <= 0.04) bumperPulseRef.current.delete(k);
        else bumperPulseRef.current.set(k, v * 0.88);
      }

      const interpBalls: GolfFrameBall[] = frameA.balls.map((a, i) => {
        const b = frameB.balls[i] || a;
        const x = a.x + (b.x - a.x) * alpha;
        const y = a.y + (b.y - a.y) * alpha;
        const speed = a.speed + (b.speed - a.speed) * alpha;
        const q = alpha > 0.001 ? nlerpQuat(a.q, b.q, alpha) : a.q;

        if (
          !a.holed &&
          a.onCourse &&
          speed > 90 &&
          typeof a.dropProgress !== "number" &&
          typeof a.splashProgress !== "number"
        ) {
          let tr = trailRef.current.get(a.owner);
          if (!tr) {
            tr = [];
            trailRef.current.set(a.owner, tr);
          }
          const last = tr[tr.length - 1];
          if (!last || Math.hypot(x - last.x, y - last.y) > 4) {
            tr.push({ x, y });
            if (tr.length > 14) tr.shift();
          }
        } else {
          const tr = trailRef.current.get(a.owner);
          if (tr && tr.length > 0 && idx % 2 === 0) tr.shift();
        }

        return {
          owner: a.owner,
          x,
          y,
          onCourse: a.onCourse,
          holed: a.holed && b.holed,
          q,
          speed,
          dropProgress:
            typeof a.dropProgress === "number"
              ? a.dropProgress +
                ((b.dropProgress ?? 1) - a.dropProgress) * alpha
              : undefined,
          splashProgress:
            typeof a.splashProgress === "number"
              ? a.splashProgress +
                ((b.splashProgress ?? 1) - a.splashProgress) * alpha
              : undefined,
        };
      });

      paintFrameRef.current(
        ctx,
        dpr,
        hole,
        interpBalls,
        meta.launchPhase,
        simTime,
        wallSec,
        false
      );

      if (frameFloat >= maxIdx) {
        animRafRef.current = null;
        finishCurrentAnimationRef.current();
        return;
      }
      animRafRef.current = window.requestAnimationFrame(tick);
    };

    animRafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (animRafRef.current !== null) {
        window.cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
    };
  }, [isAnimating, animRunId, vp]);

  // Slingshot Drag-Anywhere Pointer Handlers
  const maxPullPx = useMemo(
    () => Math.min(185, Math.max(105, Math.min(vp.stageW, vp.stageH) * 0.34)),
    [vp.stageW, vp.stageH]
  );

  function firePutt(angle: number, power: number) {
    if (!canFireNow || power < 0.04) return;
    const move: MiniGolfMove = {
      angle: Math.round(angle * 10000) / 10000,
      power: Math.round(Math.min(1, power) * 1000) / 1000,
      launchPhase: Math.round((((livePhaseRef.current % 1000) + 1000) % 1000) * 10000) / 10000,
    };

    const shooterId = game.currentTurnId || currentUser;
    const previewRes = miniGolfGame.validateAndApplyMove({
      state,
      move,
      playerId: shooterId,
      players: game.players,
    });
    const localLastShot = previewRes.ok ? previewRes.nextState.lastShot : null;

    const prevSeq = state.lastShot?.seq ?? 0;
    const expectedSeq = (state.shotCount || 0) + 1;
    lastAnimatedSeqRef.current = expectedSeq;
    startShotAnimation({
      holeIndex: state.holeIndex,
      preBalls: state.balls,
      preHoleStrokes: { ...state.holeStrokes },
      preTotalStrokes: { ...state.totalStrokes },
      move: {
        angle: move.angle,
        power: move.power,
        launchPhase: move.launchPhase ?? 0,
      },
      by: shooterId,
      summary: localLastShot?.summary ?? "",
      holeEnd: localLastShot?.holeEnd ?? null,
      seq: expectedSeq,
      isReplay: false,
    });

    void Promise.resolve(onMakeMove(move)).then((res) => {
      if (
        res &&
        res.ok === false &&
        lastAnimatedSeqRef.current === expectedSeq
      ) {
        if (animRafRef.current !== null) {
          window.cancelAnimationFrame(animRafRef.current);
          animRafRef.current = null;
        }
        pendingShotsRef.current = [];
        suppressNextToastRef.current = true;
        animMetaRef.current = null;
        setPendingHoleEnd(null);
        setPendingHoleBalls(null);
        setPendingHoleIndex(null);
        lastAnimatedSeqRef.current = prevSeq;
        setIsAnimating(false);
      }
    });
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!mutedRef.current) primeMiniGolfAudio();
    if (!canFireNow) return;
    if (dragRef.current.active) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore capture errors */
    }
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startX: sx,
      startY: sy,
    };
    setIsPulling(true);
    setPullPower(0);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    // Slingshot: pull opposite direction to aim forward
    const dx = drag.startX - sx;
    const dy = drag.startY - sy;
    const dist = Math.hypot(dx, dy);
    if (dist > 6) {
      setPullAngle(Math.atan2(dy, dx));
    }
    setPullPower(Math.max(0, Math.min(1, dist / maxPullPx)));
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current.active = false;
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const dx = drag.startX - sx;
    const dy = drag.startY - sy;
    const dist = Math.hypot(dx, dy);
    const finalPower = Math.max(0, Math.min(1, dist / maxPullPx));
    const finalAngle = dist > 6 ? Math.atan2(dy, dx) : pullAngle;
    setIsPulling(false);
    setPullPower(0);
    if (finalPower >= 0.04) {
      firePutt(finalAngle, finalPower);
    }
  }

  function handlePointerCancel(e: React.PointerEvent<HTMLCanvasElement>) {
    const drag = dragRef.current;
    if (!drag.active || e.pointerId !== drag.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current.active = false;
    setIsPulling(false);
    setPullPower(0);
  }

  // Spoiler-free HUD values
  const hudHoleStrokes =
    isAnimating && animMetaRef.current
      ? animMetaRef.current.preHoleStrokes
      : pendingHoleEnd
        ? pendingHoleEnd.strokes
        : state.holeStrokes;
  const hudTotalStrokes =
    isAnimating && animMetaRef.current
      ? animMetaRef.current.preTotalStrokes
      : state.totalStrokes;
  const completedHistory = (state.holeHistory || []).filter(
    (h) => !(isAnimating && animMetaRef.current?.holeEnd?.holeNumber === h.holeNumber)
  );
  const parCompleted = completedHistory.reduce((acc, h) => acc + h.par, 0);

  const activeTurnMember = game.currentTurnId
    ? memberById(game.currentTurnId)
    : null;
  const winnerMember = game.winnerId ? memberById(game.winnerId) : null;
  const showCompletedOverlay = isCompleted && !isAnimating;

  let centerPillText = `Hole ${displayHole.number}/${state.totalHoles} · Par ${displayHole.par}`;
  let centerPillBg = "rgba(255,255,255,0.1)";
  let centerPillColor = "#F4EFE7";

  if (game.status === "pending") {
    centerPillText = "Invite";
    centerPillBg = "rgba(240, 115, 64, 0.25)";
    centerPillColor = "#FCA580";
  } else if (isAnimating) {
    centerPillText = "Rolling…";
  } else if (showCompletedOverlay) {
    centerPillText = "Final";
    centerPillBg = "rgba(61, 168, 141, 0.28)";
    centerPillColor = "#86EFAC";
  } else if (pendingHoleEnd) {
    centerPillText = `Hole ${pendingHoleEnd.holeNumber} Done`;
    centerPillBg = "rgba(61, 168, 141, 0.25)";
    centerPillColor = "#86EFAC";
  } else if (isActive && activeTurnMember) {
    const isMyShot = isPassAndPlay || game.currentTurnId === currentUser;
    if (isMyShot && submitting) {
      centerPillText = "Saving…";
      centerPillBg = "rgba(230, 184, 79, 0.24)";
      centerPillColor = "#FDE08A";
    } else if (isMyShot) {
      centerPillText = isPassAndPlay
        ? `${activeTurnMember.name}'s Putt`
        : "Your Putt";
      centerPillBg = "var(--accent)";
      centerPillColor = "#FFFFFF";
    } else {
      centerPillText = `${activeTurnMember.name}'s Turn`;
    }
  }

  const powerPct = Math.round(pullPower * 100);
  const powerColor =
    pullPower < 0.4 ? "#4ADE80" : pullPower < 0.75 ? "#FACC15" : "#F87171";

  const hudBtn = (opts?: { activeDanger?: boolean; dimmed?: boolean }): React.CSSProperties => ({
    width: 34,
    height: 34,
    borderRadius: 10,
    background: opts?.activeDanger
      ? "rgba(240, 113, 96, 0.26)"
      : opts?.dimmed
        ? "rgba(255,255,255,0.05)"
        : "rgba(255,255,255,0.1)",
    border: opts?.activeDanger
      ? "1px solid rgba(240, 113, 96, 0.6)"
      : "1px solid rgba(255,255,255,0.14)",
    color: opts?.activeDanger
      ? "#FCA396"
      : opts?.dimmed
        ? "rgba(244,239,231,0.45)"
        : "#F4EFE7",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    flexShrink: 0,
  });

  const renderPlayerBadge = (player: typeof p1, alignRight: boolean) => {
    const color = colorForPlayer(player.id);
    const hStrokes = hudHoleStrokes[player.id] ?? 0;
    const tStrokes = hudTotalStrokes[player.id] ?? 0;
    const completedStrokes = completedHistory.reduce(
      (sum, h) => sum + (h.strokes[player.id] ?? 0),
      0
    );
    const isTurn = !isAnimating && !pendingHoleEnd && isActive && game.currentTurnId === player.id;
    const rel =
      parCompleted > 0 ? formatRelativePar(completedStrokes, parCompleted) : null;

    return (
      <div
        key={player.id}
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          flexDirection: alignRight ? "row-reverse" : "row",
          gap: 7,
          padding: "5px 8px",
          borderRadius: 12,
          background: isTurn ? "rgba(255,255,255,0.09)" : "rgba(255,255,255,0.035)",
          border: isTurn
            ? `1px solid ${color}`
            : "1px solid rgba(255,255,255,0.08)",
        }}
      >
        <div style={{ position: "relative", flexShrink: 0 }}>
          <AvatarDot id={player.id} size={26} />
          <span
            style={{
              position: "absolute",
              bottom: -2,
              right: -2,
              width: 10,
              height: 10,
              borderRadius: "50%",
              background: color,
              border: "1.5px solid #13251B",
            }}
          />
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
              fontSize: 12,
              fontWeight: 700,
              color: "#F4EFE7",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              lineHeight: 1.15,
            }}
          >
            {player.id === currentUser && !isPassAndPlay ? "You" : player.name}
          </div>
          <div
            style={{
              fontSize: 10.5,
              fontWeight: 600,
              color: "rgba(244,239,231,0.68)",
              fontVariantNumeric: "tabular-nums",
              whiteSpace: "nowrap",
              marginTop: 1,
            }}
          >
            Hole {hStrokes}/{MAX_STROKES_PER_HOLE} · Tot {tStrokes}
            {rel ? ` (${rel})` : ""}
          </div>
        </div>
      </div>
    );
  };

  const renderScorecardTable = () => {
    const history = completedHistory;
    const totalPar = getParThroughHoles(state.totalHoles);
    const t1 = hudTotalStrokes[p1Id] ?? 0;
    const t2 = hudTotalStrokes[p2Id] ?? 0;

    return (
      <div
        style={{
          background: "rgba(255,255,255,0.04)",
          border: "1px solid rgba(255,255,255,0.1)",
          borderRadius: 14,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 40px 44px 44px",
            padding: "7px 10px",
            background: "rgba(255,255,255,0.06)",
            fontSize: 10.5,
            fontWeight: 700,
            color: "rgba(244,239,231,0.6)",
            textTransform: "uppercase",
            letterSpacing: "0.04em",
          }}
        >
          <span>Hole</span>
          <span style={{ textAlign: "center" }}>Par</span>
          <span style={{ textAlign: "center", color: P1_COLOR }}>
            {p1.name.slice(0, 4)}
          </span>
          <span style={{ textAlign: "center", color: P2_COLOR }}>
            {p2.name.slice(0, 4)}
          </span>
        </div>
        {Array.from({ length: state.totalHoles }).map((_, idx) => {
          const h = MINI_GOLF_HOLES[idx];
          const done = history.find((r) => r.holeNumber === h.number);
          const isCur = !isCompleted && displayHole.number === h.number;
          return (
            <div
              key={h.number}
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 40px 44px 44px",
                padding: "6px 10px",
                fontSize: 12,
                borderTop: "1px solid rgba(255,255,255,0.06)",
                background: isCur ? "rgba(74, 222, 128, 0.1)" : "transparent",
                fontVariantNumeric: "tabular-nums",
              }}
            >
              <span
                style={{
                  fontWeight: isCur ? 800 : 600,
                  color: isCur ? "#86EFAC" : "rgba(244,239,231,0.85)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {h.number}. {h.name}
              </span>
              <span style={{ textAlign: "center", color: "rgba(244,239,231,0.55)" }}>
                {h.par}
              </span>
              <span
                style={{
                  textAlign: "center",
                  fontWeight: done ? 800 : 500,
                  color: done
                    ? done.strokes[p1Id] < h.par
                      ? "#4ADE80"
                      : "#F4EFE7"
                    : "rgba(244,239,231,0.35)",
                }}
              >
                {done ? done.strokes[p1Id] : isCur ? hudHoleStrokes[p1Id] || "–" : "–"}
              </span>
              <span
                style={{
                  textAlign: "center",
                  fontWeight: done ? 800 : 500,
                  color: done
                    ? done.strokes[p2Id] < h.par
                      ? "#4ADE80"
                      : "#F4EFE7"
                    : "rgba(244,239,231,0.35)",
                }}
              >
                {done ? done.strokes[p2Id] : isCur ? hudHoleStrokes[p2Id] || "–" : "–"}
              </span>
            </div>
          );
        })}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 40px 44px 44px",
            padding: "8px 10px",
            background: "rgba(255,255,255,0.08)",
            borderTop: "1px solid rgba(255,255,255,0.14)",
            fontSize: 12.5,
            fontWeight: 800,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          <span>Total</span>
          <span style={{ textAlign: "center", color: "rgba(244,239,231,0.7)" }}>
            {totalPar}
          </span>
          <span style={{ textAlign: "center", color: P1_COLOR }}>{t1}</span>
          <span style={{ textAlign: "center", color: P2_COLOR }}>{t2}</span>
        </div>
      </div>
    );
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        width: "100vw",
        height: "100dvh",
        zIndex: 120,
        background: "#0E1F16",
        color: "#F4EFE7",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        overscrollBehavior: "none",
      }}
    >
      {/* Top HUD */}
      <div
        style={{
          padding: isWide
            ? "calc(8px + env(safe-area-inset-top)) 14px 8px"
            : "calc(9px + env(safe-area-inset-top)) 12px 9px",
          background: "rgba(14, 30, 22, 0.96)",
          borderBottom: "1px solid rgba(180, 240, 195, 0.14)",
          boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          display: "flex",
          flexDirection: isWide ? "row" : "column",
          alignItems: isWide ? "center" : "stretch",
          gap: 8,
          flexShrink: 0,
          zIndex: 10,
        }}
      >
        {isWide ? (
          <>
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Games"
              style={hudBtn()}
            >
              <ChevronLeft size={19} />
            </button>
            <div
              style={{
                flex: 1,
                minWidth: 0,
                display: "flex",
                alignItems: "center",
                gap: 10,
                maxWidth: 680,
                margin: "0 auto",
              }}
            >
              {renderPlayerBadge(p1, false)}
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 800,
                  padding: "5px 12px",
                  borderRadius: 999,
                  background: centerPillBg,
                  color: centerPillColor,
                  whiteSpace: "nowrap",
                  flexShrink: 0,
                }}
              >
                {centerPillText}
              </span>
              {renderPlayerBadge(p2, true)}
            </div>
            <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
              <button
                type="button"
                onClick={toggleMuted}
                aria-label={muted ? "Unmute audio" : "Mute audio"}
                style={hudBtn({ dimmed: muted })}
              >
                {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
              </button>
              {state.lastShot && !isAnimating && (
                <button
                  type="button"
                  onClick={() => {
                    if (!mutedRef.current) primeMiniGolfAudio();
                    if (state.lastShot) {
                      startShotAnimation({
                        holeIndex: state.lastShot.holeIndex,
                        preBalls: state.lastShot.preBalls,
                        preHoleStrokes: state.lastShot.preHoleStrokes,
                        preTotalStrokes: state.lastShot.preTotalStrokes,
                        move: state.lastShot.move,
                        by: state.lastShot.by,
                        summary: state.lastShot.summary,
                        holeEnd: state.lastShot.holeEnd,
                        seq: state.lastShot.seq,
                        isReplay: true,
                      });
                    }
                  }}
                  aria-label="Replay last putt"
                  style={hudBtn()}
                >
                  <Play size={14} />
                </button>
              )}
              {isActive && isParticipant && (
                <button
                  type="button"
                  onClick={() => setConfirmForfeit((v) => !v)}
                  aria-label="Forfeit match"
                  style={hudBtn({ activeDanger: confirmForfeit })}
                >
                  <Flag size={14} />
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "auto minmax(0,1fr) auto",
                alignItems: "center",
                gap: 8,
              }}
            >
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to Games"
                style={hudBtn()}
              >
                <ChevronLeft size={19} />
              </button>
              <span
                style={{
                  justifySelf: "center",
                  fontSize: 12,
                  fontWeight: 800,
                  padding: "5px 12px",
                  borderRadius: 999,
                  background: centerPillBg,
                  color: centerPillColor,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  maxWidth: "100%",
                }}
              >
                {centerPillText}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setScorecardOpen(true)}
                  aria-label="Open scorecard"
                  style={hudBtn()}
                >
                  <Table2 size={15} />
                </button>
                <button
                  type="button"
                  onClick={toggleMuted}
                  aria-label={muted ? "Unmute audio" : "Mute audio"}
                  style={hudBtn({ dimmed: muted })}
                >
                  {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                {state.lastShot && !isAnimating && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!mutedRef.current) primeMiniGolfAudio();
                      if (state.lastShot) {
                        startShotAnimation({
                          holeIndex: state.lastShot.holeIndex,
                          preBalls: state.lastShot.preBalls,
                          preHoleStrokes: state.lastShot.preHoleStrokes,
                          preTotalStrokes: state.lastShot.preTotalStrokes,
                          move: state.lastShot.move,
                          by: state.lastShot.by,
                          summary: state.lastShot.summary,
                          holeEnd: state.lastShot.holeEnd,
                          seq: state.lastShot.seq,
                          isReplay: true,
                        });
                      }
                    }}
                    aria-label="Replay last putt"
                    style={hudBtn()}
                  >
                    <Play size={14} />
                  </button>
                )}
                {isActive && isParticipant && (
                  <button
                    type="button"
                    onClick={() => setConfirmForfeit((v) => !v)}
                    aria-label="Forfeit match"
                    style={hudBtn({ activeDanger: confirmForfeit })}
                  >
                    <Flag size={14} />
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {renderPlayerBadge(p1, false)}
              {renderPlayerBadge(p2, true)}
            </div>
          </>
        )}
      </div>

      {/* Main Content Row */}
      <div style={{ flex: 1, minHeight: 0, display: "flex", overflow: "hidden" }}>
        {/* Canvas Stage */}
        <div
          ref={stageRef}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            position: "relative",
            overflow: "hidden",
            background:
              "radial-gradient(ellipse at 50% 35%, #234935 0%, #163022 62%, #0E1F16 100%)",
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
              cursor: isPulling
                ? "grabbing"
                : canFireNow
                  ? "grab"
                  : "default",
            }}
          />

          {/* Hole badge overlay (top-left of stage) */}
          {!isPulling && (
            <div
              style={{
                position: "absolute",
                top: 10,
                left: 10,
                background: "rgba(12, 28, 19, 0.8)",
                backdropFilter: "blur(6px)",
                border: "1px solid rgba(180, 240, 195, 0.18)",
                borderRadius: 12,
                padding: "5px 10px",
                pointerEvents: "none",
                zIndex: 8,
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 800, color: "#86EFAC" }}>
                Hole {displayHole.number}/{state.totalHoles} · Par {displayHole.par}
              </div>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: "rgba(244,239,231,0.78)" }}>
                {displayHole.name}
              </div>
            </div>
          )}

          {/* Live Slingshot Power Pill */}
          {isPulling && (
            <div
              style={{
                position: "absolute",
                top: 10,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(12, 26, 18, 0.9)",
                backdropFilter: "blur(8px)",
                border: `1.5px solid ${pullPower < 0.04 ? "rgba(255,255,255,0.22)" : powerColor}`,
                borderRadius: 999,
                padding: "6px 14px",
                display: "flex",
                alignItems: "center",
                gap: 10,
                pointerEvents: "none",
                zIndex: 15,
              }}
            >
              <div
                style={{
                  width: 68,
                  height: 7,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.16)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${powerPct}%`,
                    height: "100%",
                    borderRadius: 999,
                    background: powerColor,
                  }}
                />
              </div>
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 800,
                  color: pullPower < 0.04 ? "#C6D2C9" : powerColor,
                  whiteSpace: "nowrap",
                }}
              >
                {pullPower < 0.04 ? "Release to cancel" : `${powerPct}% · Release!`}
              </span>
            </div>
          )}

          {/* Skip Rolling Pill */}
          {isAnimating && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                skipAnimation();
              }}
              style={{
                position: "absolute",
                bottom: 12,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(14, 30, 22, 0.9)",
                border: "1px solid rgba(180, 240, 195, 0.28)",
                color: "#F4EFE7",
                borderRadius: 999,
                padding: "6px 14px",
                fontSize: 12,
                fontWeight: 700,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                cursor: "pointer",
                zIndex: 15,
              }}
            >
              <SkipForward size={13} /> Skip
            </button>
          )}

          {/* Shot Summary Toast */}
          {shotToast && !isPulling && !pendingHoleEnd && !showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                bottom: 12,
                left: "50%",
                transform: "translateX(-50%)",
                background: "rgba(12, 26, 18, 0.9)",
                backdropFilter: "blur(8px)",
                border: "1px solid rgba(180, 240, 195, 0.25)",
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
                zIndex: 12,
              }}
            >
              {shotToast}
            </div>
          )}

          {/* Forfeit Confirm Popover */}
          {confirmForfeit && isActive && (
            <div
              style={{
                position: "absolute",
                top: 10,
                right: 10,
                background: "rgba(18, 32, 24, 0.96)",
                border: "1px solid rgba(240, 113, 96, 0.45)",
                borderRadius: 14,
                padding: "10px 12px",
                zIndex: 25,
                display: "flex",
                alignItems: "center",
                gap: 8,
                boxShadow: "0 10px 28px rgba(0,0,0,0.48)",
              }}
            >
              <span style={{ fontSize: 12, fontWeight: 700 }}>Forfeit match?</span>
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

          {/* Pending / Declined / Cancelled Overlay */}
          {(isPendingForMe ||
            isPendingByMe ||
            game.status === "declined" ||
            game.status === "cancelled") && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(8, 18, 12, 0.56)",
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
                  background: "rgba(18, 34, 24, 0.96)",
                  border: "1px solid rgba(180, 240, 195, 0.22)",
                  borderRadius: 20,
                  padding: "20px 18px",
                  textAlign: "center",
                  boxShadow: "0 18px 44px rgba(0,0,0,0.55)",
                }}
              >
                <div style={{ fontSize: 30, marginBottom: 6 }}>⛳</div>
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
                    color: "rgba(244,239,231,0.72)",
                    marginBottom: 16,
                  }}
                >
                  {state.totalHoles}-Hole Resort Course · Lowest total strokes wins!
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
                        color: "#F4EFE7",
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

          {/* Hole Complete Card */}
          {pendingHoleEnd && !isAnimating && !showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(8, 18, 12, 0.54)",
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
                  maxWidth: 330,
                  background: "rgba(18, 34, 24, 0.96)",
                  border: "1px solid rgba(134, 239, 172, 0.35)",
                  borderRadius: 20,
                  padding: "20px 18px",
                  textAlign: "center",
                  boxShadow: "0 18px 44px rgba(0,0,0,0.55)",
                }}
              >
                <div style={{ fontSize: 12, fontWeight: 800, color: "#86EFAC" }}>
                  Hole {pendingHoleEnd.holeNumber} Complete · Par {pendingHoleEnd.par}
                </div>
                <div
                  style={{
                    fontFamily: "'Baloo 2', sans-serif",
                    fontSize: 20,
                    fontWeight: 700,
                    marginBottom: 12,
                  }}
                >
                  {pendingHoleEnd.holeName}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 8,
                    marginBottom: 14,
                  }}
                >
                  {[p1, p2].map((pl) => {
                    const sc = pendingHoleEnd.strokes[pl.id] ?? 0;
                    const color = colorForPlayer(pl.id);
                    return (
                      <div
                        key={pl.id}
                        style={{
                          padding: "10px 8px",
                          borderRadius: 12,
                          background: "rgba(255,255,255,0.06)",
                          border: `1px solid ${pendingHoleEnd.winnerId === pl.id ? color : "rgba(255,255,255,0.12)"}`,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 700, color }}>
                          {pl.name}
                        </div>
                        <div style={{ fontSize: 24, fontWeight: 800, margin: "2px 0" }}>
                          {sc}
                        </div>
                        <div style={{ fontSize: 11, color: "rgba(244,239,231,0.72)" }}>
                          {formatGolfScoreTerm(sc, pendingHoleEnd.par)}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  {state.lastShot && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!mutedRef.current) primeMiniGolfAudio();
                        if (state.lastShot) {
                          startShotAnimation({
                            holeIndex: state.lastShot.holeIndex,
                            preBalls: state.lastShot.preBalls,
                            preHoleStrokes: state.lastShot.preHoleStrokes,
                            preTotalStrokes: state.lastShot.preTotalStrokes,
                            move: state.lastShot.move,
                            by: state.lastShot.by,
                            summary: state.lastShot.summary,
                            holeEnd: state.lastShot.holeEnd,
                            seq: state.lastShot.seq,
                            isReplay: true,
                            returnToHoleEnd: true,
                          });
                        }
                      }}
                      style={{
                        background: "rgba(255,255,255,0.1)",
                        color: "#F4EFE7",
                        border: "1px solid rgba(255,255,255,0.16)",
                        borderRadius: 11,
                        padding: "10px 14px",
                        fontSize: 13,
                        fontWeight: 700,
                        cursor: "pointer",
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                      }}
                    >
                      <Play size={13} /> Replay
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingHoleEnd(null);
                      setPendingHoleBalls(null);
                      setPendingHoleIndex(null);
                    }}
                    style={{
                      flex: 1,
                      background: "var(--accent)",
                      color: "#fff",
                      border: "none",
                      borderRadius: 11,
                      padding: "10px 14px",
                      fontSize: 13.5,
                      fontWeight: 700,
                      cursor: "pointer",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 4,
                    }}
                  >
                    Next Hole <ChevronRight size={16} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Match Complete Overlay */}
          {showCompletedOverlay && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: "rgba(8, 18, 12, 0.58)",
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
                  maxWidth: 340,
                  background: "rgba(18, 34, 24, 0.96)",
                  border: "1px solid rgba(134, 239, 172, 0.35)",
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
                    background: "rgba(74, 222, 128, 0.18)",
                    color: "#86EFAC",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    marginBottom: 8,
                  }}
                >
                  <Trophy size={24} />
                </div>
                <div
                  style={{
                    fontFamily: "'Baloo 2', sans-serif",
                    fontSize: 20,
                    fontWeight: 700,
                    marginBottom: 6,
                  }}
                >
                  {game.outcome === "draw"
                    ? "It's a tie! 🤝"
                    : game.outcome === "forfeit" && winnerMember
                      ? winnerMember.id === currentUser && !isPassAndPlay
                        ? "You won by forfeit!"
                        : `${winnerMember.name} won by forfeit`
                      : winnerMember
                        ? winnerMember.id === currentUser && !isPassAndPlay
                          ? "You won Mini Golf! ⛳"
                          : `${winnerMember.name} wins! ⛳`
                        : "Round Complete"}
                </div>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 8,
                    marginBottom: 14,
                  }}
                >
                  {[p1, p2].map((pl) => {
                    const tot = state.totalStrokes[pl.id] ?? 0;
                    const totPar = getParThroughHoles(state.totalHoles);
                    return (
                      <div
                        key={pl.id}
                        style={{
                          padding: "8px",
                          borderRadius: 12,
                          background: "rgba(255,255,255,0.06)",
                          border: `1px solid ${game.winnerId === pl.id ? colorForPlayer(pl.id) : "rgba(255,255,255,0.12)"}`,
                        }}
                      >
                        <div style={{ fontSize: 12, fontWeight: 700, color: colorForPlayer(pl.id) }}>
                          {pl.name}
                        </div>
                        <div style={{ fontSize: 22, fontWeight: 800 }}>
                          {tot}
                        </div>
                        <div style={{ fontSize: 11, color: "rgba(244,239,231,0.68)" }}>
                          {game.outcome === "forfeit"
                            ? `${(state.holeHistory || []).length}/${state.totalHoles} holes finished`
                            : `${formatRelativePar(tot, totPar)} (Par ${totPar})`}
                        </div>
                      </div>
                    );
                  })}
                </div>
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
                        onClick={() => {
                          if (!mutedRef.current) primeMiniGolfAudio();
                          if (state.lastShot) {
                            startShotAnimation({
                              holeIndex: state.lastShot.holeIndex,
                              preBalls: state.lastShot.preBalls,
                              preHoleStrokes: state.lastShot.preHoleStrokes,
                              preTotalStrokes: state.lastShot.preTotalStrokes,
                              move: state.lastShot.move,
                              by: state.lastShot.by,
                              summary: state.lastShot.summary,
                              holeEnd: state.lastShot.holeEnd,
                              seq: state.lastShot.seq,
                              isReplay: true,
                            });
                          }
                        }}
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

        {/* Desktop Clubhouse Scorecard Sidebar */}
        {isWide && (
          <aside
            style={{
              width: 280,
              flexShrink: 0,
              background: "rgba(12, 26, 18, 0.96)",
              borderLeft: "1px solid rgba(180, 240, 195, 0.14)",
              padding: 14,
              display: "flex",
              flexDirection: "column",
              gap: 12,
              overflowY: "auto",
            }}
          >
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#86EFAC", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Hole {displayHole.number} of {state.totalHoles} · Par {displayHole.par}
              </div>
              <div style={{ fontFamily: "'Baloo 2', sans-serif", fontSize: 19, fontWeight: 700, lineHeight: 1.15 }}>
                {displayHole.name}
              </div>
              <div style={{ fontSize: 12, color: "rgba(244,239,231,0.7)", marginTop: 4, lineHeight: 1.4 }}>
                {displayHole.tip}
              </div>
            </div>

            {renderScorecardTable()}

            {state.lastShot && !isAnimating && (
              <div
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  borderRadius: 12,
                  padding: "9px 11px",
                  fontSize: 12,
                }}
              >
                <div style={{ fontSize: 10.5, fontWeight: 700, color: "rgba(244,239,231,0.5)", marginBottom: 2 }}>
                  Last Putt
                </div>
                <div style={{ fontWeight: 700, color: "#F4EFE7" }}>
                  {memberById(state.lastShot.by).name}: {state.lastShot.summary}
                </div>
              </div>
            )}

            <div style={{ marginTop: "auto", fontSize: 11.5, color: "rgba(244,239,231,0.5)", lineHeight: 1.4 }}>
              Drag anywhere opposite your target to aim &amp; set power. Release to putt!
            </div>
          </aside>
        )}
      </div>

      {/* Dedicated Mobile Bottom Hint / Status Bar */}
      {!isWide && (
        <div
          style={{
            flexShrink: 0,
            background: "rgba(14, 30, 22, 0.96)",
            borderTop: "1px solid rgba(180, 240, 195, 0.14)",
            padding: "8px 12px calc(8px + env(safe-area-inset-bottom))",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 11.5,
            fontWeight: 600,
            color: submitting
              ? "#FDE08A"
              : canInteractNow
                ? "rgba(244,239,231,0.88)"
                : "rgba(244,239,231,0.58)",
          }}
        >
          {isAnimating
            ? "Ball rolling…"
            : pendingHoleEnd
              ? `Hole ${pendingHoleEnd.holeNumber} complete`
              : isCompleted
                ? "Match complete"
                : submitting
                  ? "Saving previous putt…"
                  : canInteractNow
                    ? "Drag anywhere & pull back to putt · Bump rival!"
                    : activeTurnMember
                      ? `Waiting for ${activeTurnMember.name}…`
                      : displayHole.tip}
        </div>
      )}

      {/* Mobile Scorecard Modal Sheet */}
      {!isWide && scorecardOpen && (
        <div
          onClick={() => setScorecardOpen(false)}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(6, 14, 10, 0.65)",
            backdropFilter: "blur(3px)",
            zIndex: 140,
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "center",
            padding: 12,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              width: "100%",
              maxWidth: 420,
              maxHeight: "82dvh",
              overflowY: "auto",
              background: "#13281D",
              border: "1px solid rgba(180, 240, 195, 0.22)",
              borderRadius: 20,
              padding: 16,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, color: "#86EFAC" }}>
                  Clubhouse Scorecard
                </div>
                <div style={{ fontSize: 16, fontWeight: 800 }}>
                  {displayHole.name} (Par {displayHole.par})
                </div>
              </div>
              <button
                type="button"
                onClick={() => setScorecardOpen(false)}
                aria-label="Close scorecard"
                style={hudBtn()}
              >
                <X size={16} />
              </button>
            </div>
            <div style={{ fontSize: 12, color: "rgba(244,239,231,0.7)", marginBottom: 12 }}>
              {displayHole.tip}
            </div>
            {renderScorecardTable()}
          </div>
        </div>
      )}
    </div>
  );
}
