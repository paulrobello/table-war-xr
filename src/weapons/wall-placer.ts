import type { Handedness } from '@par/xr-workspace';
import { DEFENSE_BY_ID, type DefenseId, getDefenseSpec } from '../content/defenses.ts';
import type { Vec2XZ } from '../nav/nav-grid.ts';
import {
  DEFAULT_ENDPOINT_SNAP_RADIUS_METERS,
  type DefenseSegment,
  KEEP_FOOTPRINT_HALF_EXTENT_METERS,
  pointToSegmentDistSq,
  type SubdividedSegment,
  subdividePolylineToSegments,
} from '../sim/defense-store.ts';
import type { HandInputFrame, InputRigState } from '../xr/input-rig.ts';
import {
  type BuildToolId,
  EMPTY_WEAPON_EVENTS,
  type WeaponCombatEvent,
  type WeaponStepContext,
} from './types.ts';

export const WALL_PLACER_MIN_STROKE_STEP_METERS = 0.02;
export const WALL_PLACER_MAX_STROKE_POINTS = 128;
export const REPAIR_TOOL_SNAP_RADIUS_METERS = 0.18;
export const NEAR_TABLE_DIRECT_Y_METERS = 0.12;

const DEFAULT_ARENA_WIDTH = 1.6;
const DEFAULT_ARENA_DEPTH = 1.2;
const BOUNDS_EPSILON = 1e-4;
const MIN_SPACING_FLOOR_METERS = 0.03;

export interface PreviewDefenseSegment extends SubdividedSegment {
  readonly defenseId: DefenseId;
  readonly valid: boolean;
  readonly goldCost: number;
  readonly reason?: string;
}

export type RepairHoverAction = 'none' | 'repair' | 'rebuild';

export interface WallPlacerState {
  readonly activeTool: BuildToolId;
  readonly hand: Handedness;
  readonly isDragging: boolean;
  readonly hasCursor: boolean;
  readonly cursorX: number;
  readonly cursorZ: number;
  readonly previewSegments: readonly PreviewDefenseSegment[];
  readonly totalGoldCost: number;
  readonly allValid: boolean;
  readonly hoveredSegmentId: string | null;
  readonly hoveredAction: RepairHoverAction;
  readonly hoveredGoldCost: number;
}

export interface WallPlacerController {
  readonly state: WallPlacerState;
  step(
    tool: BuildToolId,
    input: InputRigState,
    dt: number,
    context: WeaponStepContext,
  ): readonly WeaponCombatEvent[];
  cancelStroke(): void;
  reset(): void;
}

function segmentIntersectsAabbXZ(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (Math.abs(p) <= 1e-12) {
      return q >= 0;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, ax - minX) &&
    clip(dx, maxX - ax) &&
    clip(-dz, az - minZ) &&
    clip(dz, maxZ - az) &&
    t0 <= t1
  );
}

function segmentsCrossInteriorXZ(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const abx = bx - ax;
  const abz = bz - az;
  const cdx = dx - cx;
  const cdz = dz - cz;
  const denom = abx * cdz - abz * cdx;
  if (Math.abs(denom) <= 1e-9) return false;

  const acx = cx - ax;
  const acz = cz - az;
  const t = (acx * cdz - acz * cdx) / denom;
  const u = (acx * abz - acz * abx) / denom;
  const margin = 0.05;
  return t > margin && t < 1 - margin && u > margin && u < 1 - margin;
}

function overlapsExistingOrCandidate(
  cand: SubdividedSegment,
  candThickness: number,
  otherStartX: number,
  otherStartZ: number,
  otherEndX: number,
  otherEndZ: number,
  otherCenterX: number,
  otherCenterZ: number,
  otherThickness: number,
): boolean {
  const minSpacing = Math.max(MIN_SPACING_FLOOR_METERS, (candThickness + otherThickness) * 0.5);
  const minSpacingSq = minSpacing * minSpacing;
  if (
    pointToSegmentDistSq(
      cand.centerX,
      cand.centerZ,
      otherStartX,
      otherStartZ,
      otherEndX,
      otherEndZ,
    ) < minSpacingSq
  ) {
    return true;
  }
  if (
    pointToSegmentDistSq(
      otherCenterX,
      otherCenterZ,
      cand.startX,
      cand.startZ,
      cand.endX,
      cand.endZ,
    ) < minSpacingSq
  ) {
    return true;
  }
  return segmentsCrossInteriorXZ(
    cand.startX,
    cand.startZ,
    cand.endX,
    cand.endZ,
    otherStartX,
    otherStartZ,
    otherEndX,
    otherEndZ,
  );
}

function projectToTabletopXZ(frame: HandInputFrame, out: { x: number; z: number }): boolean {
  const g = frame.gesture;
  if (Math.abs(g.pinchMidpoint.y) <= NEAR_TABLE_DIRECT_Y_METERS) {
    out.x = g.pinchMidpoint.x;
    out.z = g.pinchMidpoint.z;
    return Number.isFinite(out.x) && Number.isFinite(out.z);
  }
  if (g.aimOrigin.y > 0 && g.aimDirection.y < -0.05) {
    const t = -g.aimOrigin.y / g.aimDirection.y;
    if (t > 0 && t < 5.0) {
      out.x = g.aimOrigin.x + g.aimDirection.x * t;
      out.z = g.aimOrigin.z + g.aimDirection.z * t;
      return Number.isFinite(out.x) && Number.isFinite(out.z);
    }
  }
  out.x = g.pinchMidpoint.x;
  out.z = g.pinchMidpoint.z;
  return Number.isFinite(out.x) && Number.isFinite(out.z);
}

/**
 * Creates the live snapped polyline fortification placer
 * and pinch-tap segment repair/rebuild controller (`repair_tool`).
 */
export function createWallPlacer(): WallPlacerController {
  const strokePoints: Vec2XZ[] = [];
  const existingEndpoints: Vec2XZ[] = [];
  const previewSegments: PreviewDefenseSegment[] = [];

  const mutableState = {
    activeTool: 'none' as BuildToolId,
    hand: 'right' as Handedness,
    isDragging: false,
    hasCursor: false,
    cursorX: 0,
    cursorZ: 0,
    previewSegments: previewSegments as readonly PreviewDefenseSegment[],
    totalGoldCost: 0,
    allValid: false,
    hoveredSegmentId: null as string | null,
    hoveredAction: 'none' as RepairHoverAction,
    hoveredGoldCost: 0,
  };

  let prevPinchActive = false;
  let lastTool: BuildToolId = 'none';
  const scratchCursor = { x: 0, z: 0 };

  function clearPlacementPreview(): void {
    strokePoints.length = 0;
    previewSegments.length = 0;
    mutableState.isDragging = false;
    mutableState.totalGoldCost = 0;
    mutableState.allValid = false;
  }

  function clearRepairHover(): void {
    mutableState.hoveredSegmentId = null;
    mutableState.hoveredAction = 'none';
    mutableState.hoveredGoldCost = 0;
  }

  function buildSingleSegmentPoints(
    cx: number,
    cz: number,
    defenseId: DefenseId,
    context: WeaponStepContext,
  ): [Vec2XZ, Vec2XZ] {
    const spec = DEFENSE_BY_ID[defenseId];
    const halfLen = spec.segmentWidthMeters * 0.5;
    const keepX = Number.isFinite(context.keepCenterX) ? (context.keepCenterX as number) : 0;
    const keepZ = Number.isFinite(context.keepCenterZ) ? (context.keepCenterZ as number) : 0;
    const dx = cx - keepX;
    const dz = cz - keepZ;
    const dist = Math.hypot(dx, dz);
    // Orient wall perpendicular to the vector from Keep to cursor so it naturally rings the Keep.
    const tx = dist > 1e-4 ? -dz / dist : 1;
    const tz = dist > 1e-4 ? dx / dist : 0;
    return [
      { x: cx - tx * halfLen, z: cz - tz * halfLen },
      { x: cx + tx * halfLen, z: cz + tz * halfLen },
    ];
  }

  function rebuildPreview(defenseId: DefenseId, context: WeaponStepContext): void {
    previewSegments.length = 0;
    mutableState.totalGoldCost = 0;
    mutableState.allValid = false;

    if (strokePoints.length < 2) return;

    const spec = DEFENSE_BY_ID[defenseId];
    const defenses = context.defenses ?? [];
    existingEndpoints.length = 0;
    for (let i = 0; i < defenses.length; i += 1) {
      const seg = defenses[i];
      existingEndpoints.push({ x: seg.startX, z: seg.startZ });
      existingEndpoints.push({ x: seg.endX, z: seg.endZ });
    }

    const candidates = subdividePolylineToSegments(strokePoints, {
      segmentWidthMeters: spec.segmentWidthMeters,
      existingEndpoints,
      snapRadiusMeters: DEFAULT_ENDPOINT_SNAP_RADIUS_METERS,
    });
    if (candidates.length === 0) return;

    const halfWidth =
      (Number.isFinite(context.arenaWidth) && (context.arenaWidth as number) > 0
        ? (context.arenaWidth as number)
        : DEFAULT_ARENA_WIDTH) * 0.5;
    const halfDepth =
      (Number.isFinite(context.arenaDepth) && (context.arenaDepth as number) > 0
        ? (context.arenaDepth as number)
        : DEFAULT_ARENA_DEPTH) * 0.5;
    const keepCenterX = Number.isFinite(context.keepCenterX) ? (context.keepCenterX as number) : 0;
    const keepCenterZ = Number.isFinite(context.keepCenterZ) ? (context.keepCenterZ as number) : 0;
    const keepHalfExtent =
      Number.isFinite(context.keepHalfExtent) && (context.keepHalfExtent as number) >= 0
        ? (context.keepHalfExtent as number)
        : KEEP_FOOTPRINT_HALF_EXTENT_METERS;
    const keepClearanceRadius =
      context.keepClearanceRadius !== undefined && Number.isFinite(context.keepClearanceRadius)
        ? Math.max(0, context.keepClearanceRadius)
        : null;
    const availableGold =
      context.availableGold !== undefined && Number.isFinite(context.availableGold)
        ? context.availableGold
        : Number.POSITIVE_INFINITY;

    const halfThick = spec.thicknessMeters * 0.5;
    const keepMinX = keepCenterX - keepHalfExtent - halfThick;
    const keepMaxX = keepCenterX + keepHalfExtent + halfThick;
    const keepMinZ = keepCenterZ - keepHalfExtent - halfThick;
    const keepMaxZ = keepCenterZ + keepHalfExtent + halfThick;

    let allValid = true;
    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i];
      let valid = true;
      let reason: string | undefined;

      if (
        Math.abs(cand.startX) > halfWidth + BOUNDS_EPSILON ||
        Math.abs(cand.endX) > halfWidth + BOUNDS_EPSILON ||
        Math.abs(cand.startZ) > halfDepth + BOUNDS_EPSILON ||
        Math.abs(cand.endZ) > halfDepth + BOUNDS_EPSILON
      ) {
        valid = false;
        reason = 'Segment outside arena bounds';
      } else if (
        segmentIntersectsAabbXZ(
          cand.startX,
          cand.startZ,
          cand.endX,
          cand.endZ,
          keepMinX,
          keepMaxX,
          keepMinZ,
          keepMaxZ,
        ) ||
        (keepClearanceRadius !== null &&
          keepClearanceRadius > 0 &&
          pointToSegmentDistSq(
            keepCenterX,
            keepCenterZ,
            cand.startX,
            cand.startZ,
            cand.endX,
            cand.endZ,
          ) <
            keepClearanceRadius * keepClearanceRadius)
      ) {
        valid = false;
        reason = 'Segment overlaps Keep footprint';
      }

      if (valid) {
        for (let d = 0; d < defenses.length; d += 1) {
          const existing = defenses[d];
          if (existing.state === 'breached') continue;
          if (
            overlapsExistingOrCandidate(
              cand,
              spec.thicknessMeters,
              existing.startX,
              existing.startZ,
              existing.endX,
              existing.endZ,
              existing.centerX,
              existing.centerZ,
              existing.thicknessMeters,
            )
          ) {
            valid = false;
            reason = 'Segment overlaps existing non-breached defense';
            break;
          }
        }
      }

      if (valid) {
        for (let j = 0; j < i; j += 1) {
          const prevCand = candidates[j];
          if (
            overlapsExistingOrCandidate(
              cand,
              spec.thicknessMeters,
              prevCand.startX,
              prevCand.startZ,
              prevCand.endX,
              prevCand.endZ,
              prevCand.centerX,
              prevCand.centerZ,
              spec.thicknessMeters,
            )
          ) {
            valid = false;
            reason = 'Polyline overlaps itself';
            break;
          }
        }
      }

      const cumulativeGoldCost = (i + 1) * spec.goldCost;
      if (valid && availableGold < cumulativeGoldCost) {
        valid = false;
        reason = 'Insufficient gold';
      }

      if (!valid) {
        allValid = false;
      }

      previewSegments.push({
        ...cand,
        defenseId,
        valid,
        goldCost: spec.goldCost,
        reason,
      });
    }

    mutableState.totalGoldCost = candidates.length * spec.goldCost;
    mutableState.allValid = allValid && previewSegments.length > 0;
  }

  function updateRepairHover(px: number, pz: number, defenses: readonly DefenseSegment[]): void {
    const maxDistSq = REPAIR_TOOL_SNAP_RADIUS_METERS * REPAIR_TOOL_SNAP_RADIUS_METERS;
    let best: DefenseSegment | null = null;
    let bestDistSq = maxDistSq;

    for (let i = 0; i < defenses.length; i += 1) {
      const seg = defenses[i];
      const repairable = seg.state !== 'breached' && seg.hp < seg.maxHp;
      const rebuildable = seg.state === 'breached';
      if (!repairable && !rebuildable) continue;

      const distSq = pointToSegmentDistSq(px, pz, seg.startX, seg.startZ, seg.endX, seg.endZ);
      if (
        distSq < bestDistSq - 1e-12 ||
        (Math.abs(distSq - bestDistSq) <= 1e-12 &&
          best !== null &&
          best.state === 'breached' &&
          seg.state !== 'breached')
      ) {
        bestDistSq = distSq;
        best = seg;
      }
    }

    if (!best) {
      clearRepairHover();
      return;
    }

    const spec = getDefenseSpec(best.defenseId);
    mutableState.hoveredSegmentId = best.id;
    if (best.state === 'breached') {
      mutableState.hoveredAction = 'rebuild';
      mutableState.hoveredGoldCost = spec?.goldCost ?? 0;
    } else {
      const missingHp = Math.max(0, best.maxHp - best.hp);
      const perHp = spec?.repairCostPerHp ?? 0.14;
      mutableState.hoveredAction = 'repair';
      mutableState.hoveredGoldCost = Math.ceil(missingHp * perHp);
    }
  }

  return {
    state: mutableState,

    cancelStroke() {
      clearPlacementPreview();
      clearRepairHover();
      prevPinchActive = false;
    },

    reset() {
      mutableState.activeTool = 'none';
      mutableState.hasCursor = false;
      mutableState.cursorX = 0;
      mutableState.cursorZ = 0;
      clearPlacementPreview();
      clearRepairHover();
      prevPinchActive = false;
      lastTool = 'none';
    },

    step(tool, input, _dt, context) {
      mutableState.activeTool = tool;
      const domHand = input.dominantHand;
      mutableState.hand = domHand;
      const dom = input[domHand];
      const tracked = dom.tracked && dom.gesture.tracked;

      if (tool !== lastTool) {
        clearPlacementPreview();
        clearRepairHover();
        prevPinchActive = false;
        lastTool = tool;
      }

      if (tool === 'none' || !tracked) {
        mutableState.hasCursor = false;
        clearPlacementPreview();
        clearRepairHover();
        prevPinchActive = false;
        return EMPTY_WEAPON_EVENTS;
      }

      const hasProj = projectToTabletopXZ(dom, scratchCursor);
      mutableState.hasCursor = hasProj;
      if (!hasProj) {
        return EMPTY_WEAPON_EVENTS;
      }
      mutableState.cursorX = scratchCursor.x;
      mutableState.cursorZ = scratchCursor.z;

      const pinchActive = dom.gesture.pinchActive;
      const pinchRising = !prevPinchActive && pinchActive;
      const pinchFalling = prevPinchActive && !pinchActive;
      prevPinchActive = pinchActive;

      const events: WeaponCombatEvent[] = [];

      if (tool === 'repair_tool') {
        clearPlacementPreview();
        updateRepairHover(scratchCursor.x, scratchCursor.z, context.defenses ?? []);

        if (pinchRising && mutableState.hoveredSegmentId !== null) {
          const availableGold =
            context.availableGold !== undefined && Number.isFinite(context.availableGold)
              ? context.availableGold
              : Number.POSITIVE_INFINITY;

          if (availableGold >= mutableState.hoveredGoldCost) {
            if (mutableState.hoveredAction === 'repair') {
              events.push({
                type: 'repair_segment',
                segmentId: mutableState.hoveredSegmentId,
              });
              events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
            } else if (mutableState.hoveredAction === 'rebuild') {
              events.push({
                type: 'rebuild_segment',
                segmentId: mutableState.hoveredSegmentId,
              });
              events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
            }
          } else {
            events.push({ type: 'haptic', hand: domHand, preset: 'error' });
          }
        }

        return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
      }

      // Fortification placement (single-segment hover preview + tap-to-place OR pinch-and-drag line)
      clearRepairHover();
      const defenseId: DefenseId = tool;

      if (pinchRising) {
        strokePoints.length = 0;
        strokePoints.push({ x: scratchCursor.x, z: scratchCursor.z });
        mutableState.isDragging = true;
        rebuildPreview(defenseId, context);
      } else if (pinchActive && mutableState.isDragging) {
        const lastPt = strokePoints[strokePoints.length - 1];
        if (
          lastPt &&
          strokePoints.length < WALL_PLACER_MAX_STROKE_POINTS &&
          Math.hypot(scratchCursor.x - lastPt.x, scratchCursor.z - lastPt.z) >=
            WALL_PLACER_MIN_STROKE_STEP_METERS
        ) {
          strokePoints.push({ x: scratchCursor.x, z: scratchCursor.z });
        }
        rebuildPreview(defenseId, context);
      } else if (pinchFalling && mutableState.isDragging) {
        const lastPt = strokePoints[strokePoints.length - 1];
        if (
          lastPt &&
          strokePoints.length < WALL_PLACER_MAX_STROKE_POINTS &&
          Math.hypot(scratchCursor.x - lastPt.x, scratchCursor.z - lastPt.z) >=
            WALL_PLACER_MIN_STROKE_STEP_METERS
        ) {
          strokePoints.push({ x: scratchCursor.x, z: scratchCursor.z });
        }
        // Quick tap (no drag): convert into a single snapped segment centered at the cursor.
        if (strokePoints.length < 2) {
          const [p0, p1] = buildSingleSegmentPoints(
            scratchCursor.x,
            scratchCursor.z,
            defenseId,
            context,
          );
          strokePoints.length = 0;
          strokePoints.push(p0, p1);
        }
        rebuildPreview(defenseId, context);

        if (mutableState.allValid && previewSegments.length > 0) {
          const committedPoints = strokePoints.map((pt) => ({ x: pt.x, z: pt.z }));
          events.push({
            type: 'commit_defense_polyline',
            defenseId,
            points: committedPoints,
          });
          events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
        } else {
          // If some segments in a dragged line are valid and others clipped the Keep/edge,
          // commit the first valid contiguous run instead of discarding the whole stroke.
          const firstValid = previewSegments.find((s) => s.valid);
          if (firstValid) {
            events.push({
              type: 'commit_defense_polyline',
              defenseId,
              points: [
                { x: firstValid.startX, z: firstValid.startZ },
                { x: firstValid.endX, z: firstValid.endZ },
              ],
            });
            events.push({ type: 'haptic', hand: domHand, preset: 'confirm' });
          } else if (previewSegments.length > 0) {
            events.push({ type: 'haptic', hand: domHand, preset: 'error' });
          }
        }

        clearPlacementPreview();
      } else if (!pinchActive && !mutableState.isDragging) {
        // Show a live single-segment ghost at the cursor BEFORE pinching so wall placement is immediately intuitive.
        const [p0, p1] = buildSingleSegmentPoints(
          scratchCursor.x,
          scratchCursor.z,
          defenseId,
          context,
        );
        strokePoints.length = 0;
        strokePoints.push(p0, p1);
        rebuildPreview(defenseId, context);
        strokePoints.length = 0;
      }

      return events.length > 0 ? events : EMPTY_WEAPON_EVENTS;
    },
  };
}
