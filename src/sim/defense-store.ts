import {
  DEFENSE_SEGMENT_WIDTH_METERS,
  type DefenseId,
  getDefenseSpec,
} from '../content/defenses.ts';
import type { NavDefenseSegment, Vec2XZ } from '../nav/nav-grid.ts';

export type DefenseDamageState = 'intact' | 'splintered' | 'breached';

export interface DefenseSegment {
  readonly id: string;
  readonly defenseId: DefenseId;
  readonly startX: number;
  readonly startZ: number;
  readonly endX: number;
  readonly endZ: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly yawRadians: number;
  readonly widthMeters: number;
  readonly heightMeters: number;
  readonly thicknessMeters: number;
  hp: number;
  maxHp: number;
  state: DefenseDamageState;
}

export type DefenseEvent =
  | {
      readonly type: 'segment_placed';
      readonly segment: DefenseSegment;
      readonly goldSpent: number;
    }
  | {
      readonly type: 'segment_damaged';
      readonly segmentId: string;
      readonly damage: number;
      readonly hp: number;
      readonly maxHp: number;
      readonly state: DefenseDamageState;
      readonly sourceEnemyId?: string;
    }
  | {
      readonly type: 'segment_breached';
      readonly segmentId: string;
      readonly x: number;
      readonly z: number;
      readonly sourceEnemyId?: string;
    }
  | {
      readonly type: 'segment_repaired';
      readonly segmentId: string;
      readonly hpRestored: number;
      readonly goldSpent: number;
      readonly state: DefenseDamageState;
    }
  | {
      readonly type: 'segment_rebuilt';
      readonly segmentId: string;
      readonly goldSpent: number;
      readonly state: DefenseDamageState;
    };

export interface SubdividedSegment {
  readonly startX: number;
  readonly startZ: number;
  readonly endX: number;
  readonly endZ: number;
  readonly centerX: number;
  readonly centerZ: number;
  readonly yawRadians: number;
  readonly widthMeters: number;
}

export interface SubdividePolylineOptions {
  readonly segmentWidthMeters?: number;
  readonly existingEndpoints?: readonly Vec2XZ[];
  readonly snapRadiusMeters?: number;
}

export interface DefenseStoreOptions {
  readonly arenaWidth: number;
  readonly arenaDepth: number;
  readonly keepCenterX?: number;
  readonly keepCenterZ?: number;
  readonly keepClearanceRadius?: number;
  readonly wallHpMultiplier?: number;
}

export interface PlacePolylineResult {
  readonly ok: boolean;
  readonly placedSegments: readonly DefenseSegment[];
  readonly goldCost: number;
  readonly events: readonly DefenseEvent[];
  readonly reason?: string;
}

export interface DamageSegmentResult {
  readonly events: readonly DefenseEvent[];
  readonly navDirty: boolean;
  readonly segment: DefenseSegment | null;
}

export interface RepairSegmentResult {
  readonly ok: boolean;
  readonly goldCost: number;
  readonly hpRestored: number;
  readonly events: readonly DefenseEvent[];
  readonly segment?: DefenseSegment;
  readonly reason?: string;
}

export interface RebuildSegmentResult {
  readonly ok: boolean;
  readonly goldCost: number;
  readonly navDirty: boolean;
  readonly events: readonly DefenseEvent[];
  readonly segment?: DefenseSegment;
  readonly reason?: string;
}

export interface FindNearestSegmentOptions {
  readonly includeBreached?: boolean;
}

export interface DefenseStore {
  placePolyline(
    defenseId: DefenseId | string,
    points: readonly Vec2XZ[],
    availableGold: number,
  ): PlacePolylineResult;
  damageSegment(segmentId: string, damage: number, sourceEnemyId?: string): DamageSegmentResult;
  repairSegment(segmentId: string, availableGold: number): RepairSegmentResult;
  rebuildBreachedSegment(segmentId: string, availableGold: number): RebuildSegmentResult;
  toNavSegments(): NavDefenseSegment[];
  getSegment(id: string): DefenseSegment | undefined;
  getAllSegments(): readonly DefenseSegment[];
  findNearestSegment(
    x: number,
    z: number,
    maxDist?: number,
    options?: FindNearestSegmentOptions,
  ): DefenseSegment | undefined;
  reset(): void;
}

export const DEFAULT_ENDPOINT_SNAP_RADIUS_METERS = 0.06;
export const KEEP_FOOTPRINT_HALF_EXTENT_METERS = 0.14;

const CORNER_COS_THRESHOLD = 0.82;
const BOUNDS_EPSILON = 1e-4;
const MIN_SPACING_FLOOR_METERS = 0.03;
const DEFAULT_SPLINTERED_RATIO = 0.55;

function normalizeZero(value: number): number {
  return Math.abs(value) < 1e-12 ? 0 : value;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value;
}

function sanitizePositive(value: number | undefined, fallback: number, minValue: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minValue) {
    return fallback;
  }
  return value;
}

function computeYawRadians(dx: number, dz: number): number {
  if (Math.hypot(dx, dz) < 1e-9) return 0;
  return normalizeZero(Math.atan2(-dz, dx));
}

export function pointToSegmentDistSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq <= 1e-12) {
    const ex = px - ax;
    const ez = pz - az;
    return ex * ex + ez * ez;
  }
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + t * dx;
  const cz = az + t * dz;
  const ex = px - cx;
  const ez = pz - cz;
  return ex * ex + ez * ez;
}

function segmentIntersectsAabb(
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

function segmentsCrossInterior(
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

function snapPointToNearest(
  point: Vec2XZ,
  endpoints: readonly Vec2XZ[],
  snapRadiusSq: number,
): Vec2XZ {
  let best = point;
  let bestDistSq = snapRadiusSq;
  for (const candidate of endpoints) {
    const dx = candidate.x - point.x;
    const dz = candidate.z - point.z;
    const distSq = dx * dx + dz * dz;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = { x: candidate.x, z: candidate.z };
    }
  }
  return best;
}

function computeDamageState(
  hp: number,
  maxHp: number,
  splinteredRatio = DEFAULT_SPLINTERED_RATIO,
): DefenseDamageState {
  if (hp <= 0) return 'breached';
  const ratio = maxHp > 0 ? hp / maxHp : 0;
  if (ratio <= splinteredRatio) return 'splintered';
  return 'intact';
}

function cloneSegment(seg: DefenseSegment): DefenseSegment {
  return { ...seg };
}

function subdivideSmoothRun(
  run: readonly Vec2XZ[],
  segmentWidthMeters: number,
  minSegmentLength: number,
): SubdividedSegment[] {
  if (run.length < 2) return [];

  const cumDist: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i < run.length; i += 1) {
    const prev = run[i - 1];
    const curr = run[i];
    if (!prev || !curr) continue;
    totalLen += Math.hypot(curr.x - prev.x, curr.z - prev.z);
    cumDist.push(totalLen);
  }

  if (totalLen < minSegmentLength) return [];

  const count = Math.max(1, Math.round(totalLen / segmentWidthMeters));
  const sampleAt = (targetDist: number): Vec2XZ => {
    if (targetDist <= 0) {
      const first = run[0];
      return first ? { x: first.x, z: first.z } : { x: 0, z: 0 };
    }
    if (targetDist >= totalLen) {
      const last = run[run.length - 1];
      return last ? { x: last.x, z: last.z } : { x: 0, z: 0 };
    }
    for (let i = 1; i < run.length; i += 1) {
      const d1 = cumDist[i] ?? totalLen;
      if (d1 >= targetDist || i === run.length - 1) {
        const d0 = cumDist[i - 1] ?? 0;
        const span = d1 - d0;
        const p0 = run[i - 1];
        const p1 = run[i];
        if (!p0 || !p1) break;
        const alpha = span > 1e-12 ? Math.min(1, Math.max(0, (targetDist - d0) / span)) : 0;
        return {
          x: p0.x + (p1.x - p0.x) * alpha,
          z: p0.z + (p1.z - p0.z) * alpha,
        };
      }
    }
    const last = run[run.length - 1];
    return last ? { x: last.x, z: last.z } : { x: 0, z: 0 };
  };

  const segments: SubdividedSegment[] = [];
  let prevSample = sampleAt(0);
  for (let k = 1; k <= count; k += 1) {
    const nextSample = sampleAt((k / count) * totalLen);
    const dx = nextSample.x - prevSample.x;
    const dz = nextSample.z - prevSample.z;
    const widthMeters = Math.hypot(dx, dz);
    if (widthMeters >= minSegmentLength * 0.5) {
      segments.push({
        startX: prevSample.x,
        startZ: prevSample.z,
        endX: nextSample.x,
        endZ: nextSample.z,
        centerX: (prevSample.x + nextSample.x) * 0.5,
        centerZ: (prevSample.z + nextSample.z) * 0.5,
        yawRadians: computeYawRadians(dx, dz),
        widthMeters,
      });
      prevSample = nextSample;
    }
  }
  return segments;
}

/**
 * Subdivides a polyline into snapped defense segments (~0.22 m default),
 * snapping start/end endpoints to nearby existing segment endpoints within 0.06 m.
 */
export function subdividePolylineToSegments(
  points: readonly Vec2XZ[],
  segmentWidthMetersOrOptions?: number | SubdividePolylineOptions,
  existingEndpointsArg?: readonly Vec2XZ[],
  snapRadiusMetersArg?: number,
): SubdividedSegment[] {
  const options: SubdividePolylineOptions =
    typeof segmentWidthMetersOrOptions === 'object' && segmentWidthMetersOrOptions !== null
      ? segmentWidthMetersOrOptions
      : {
          segmentWidthMeters: segmentWidthMetersOrOptions,
          existingEndpoints: existingEndpointsArg,
          snapRadiusMeters: snapRadiusMetersArg,
        };

  const segmentWidthMeters = sanitizePositive(
    options.segmentWidthMeters,
    DEFENSE_SEGMENT_WIDTH_METERS,
    0.04,
  );
  const snapRadiusMeters = sanitizePositive(
    options.snapRadiusMeters,
    DEFAULT_ENDPOINT_SNAP_RADIUS_METERS,
    0,
  );
  const existingEndpoints = options.existingEndpoints ?? [];

  const sanitized: Vec2XZ[] = [];
  for (const pt of points) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue;
    const prev = sanitized[sanitized.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.z - prev.z) < 1e-6) continue;
    sanitized.push({ x: pt.x, z: pt.z });
  }
  if (sanitized.length < 2) return [];

  const snapRadiusSq = snapRadiusMeters * snapRadiusMeters;
  if (existingEndpoints.length > 0 && snapRadiusMeters > 0) {
    const first = sanitized[0];
    const last = sanitized[sanitized.length - 1];
    if (first) {
      sanitized[0] = snapPointToNearest(first, existingEndpoints, snapRadiusSq);
    }
    if (last) {
      sanitized[sanitized.length - 1] = snapPointToNearest(last, existingEndpoints, snapRadiusSq);
    }
  }

  // Close a loop stroke back onto its snapped start point when within snap radius.
  if (sanitized.length >= 3 && snapRadiusMeters > 0) {
    const first = sanitized[0];
    const last = sanitized[sanitized.length - 1];
    if (first && last) {
      const closeDist = Math.hypot(last.x - first.x, last.z - first.z);
      if (closeDist > 1e-6 && closeDist <= snapRadiusMeters) {
        sanitized[sanitized.length - 1] = { x: first.x, z: first.z };
      }
    }
  }

  // Deduplicate consecutive points after snapping.
  const cleaned: Vec2XZ[] = [];
  for (const pt of sanitized) {
    const prev = cleaned[cleaned.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.z - prev.z) < 1e-6) continue;
    cleaned.push(pt);
  }
  if (cleaned.length < 2) return [];

  // Partition at sharp corners (> ~35 deg) so square/polygonal layouts preserve exact corners.
  const runs: Vec2XZ[][] = [];
  const firstPoint = cleaned[0];
  if (!firstPoint) return [];
  let currentRun: Vec2XZ[] = [firstPoint];

  for (let i = 1; i < cleaned.length - 1; i += 1) {
    const prev = cleaned[i - 1];
    const curr = cleaned[i];
    const next = cleaned[i + 1];
    if (!prev || !curr || !next) continue;
    currentRun.push(curr);

    const v1x = curr.x - prev.x;
    const v1z = curr.z - prev.z;
    const v2x = next.x - curr.x;
    const v2z = next.z - curr.z;
    const len1 = Math.hypot(v1x, v1z);
    const len2 = Math.hypot(v2x, v2z);
    if (len1 > 1e-6 && len2 > 1e-6) {
      const cosAngle = (v1x * v2x + v1z * v2z) / (len1 * len2);
      if (cosAngle < CORNER_COS_THRESHOLD) {
        runs.push(currentRun);
        currentRun = [curr];
      }
    }
  }

  const lastPoint = cleaned[cleaned.length - 1];
  if (lastPoint) {
    currentRun.push(lastPoint);
  }
  runs.push(currentRun);

  const minSegmentLength = Math.min(0.04, segmentWidthMeters * 0.25);
  const result: SubdividedSegment[] = [];
  for (const run of runs) {
    result.push(...subdivideSmoothRun(run, segmentWidthMeters, minSegmentLength));
  }
  return result;
}

export function createDefenseStore(options: DefenseStoreOptions): DefenseStore {
  const arenaWidth = sanitizePositive(options.arenaWidth, 1.6, 0.2);
  const arenaDepth = sanitizePositive(options.arenaDepth, 1.2, 0.2);
  const halfWidth = arenaWidth * 0.5;
  const halfDepth = arenaDepth * 0.5;
  const keepCenterX = sanitizeFinite(options.keepCenterX, 0);
  const keepCenterZ = sanitizeFinite(options.keepCenterZ, 0);
  const explicitClearanceRadius =
    options.keepClearanceRadius !== undefined && Number.isFinite(options.keepClearanceRadius)
      ? Math.max(0, options.keepClearanceRadius)
      : null;
  const wallHpMultiplier = sanitizePositive(options.wallHpMultiplier, 1, 0.1);

  const segments: DefenseSegment[] = [];
  const segmentById = new Map<string, DefenseSegment>();
  let nextSegmentSeq = 1;

  function collectExistingEndpoints(): Vec2XZ[] {
    const endpoints: Vec2XZ[] = [];
    for (const seg of segments) {
      endpoints.push({ x: seg.startX, z: seg.startZ });
      endpoints.push({ x: seg.endX, z: seg.endZ });
    }
    return endpoints;
  }

  function isWithinArenaBounds(seg: SubdividedSegment): boolean {
    return (
      Math.abs(seg.startX) <= halfWidth + BOUNDS_EPSILON &&
      Math.abs(seg.endX) <= halfWidth + BOUNDS_EPSILON &&
      Math.abs(seg.startZ) <= halfDepth + BOUNDS_EPSILON &&
      Math.abs(seg.endZ) <= halfDepth + BOUNDS_EPSILON
    );
  }

  function overlapsKeepFootprint(seg: SubdividedSegment, thicknessMeters: number): boolean {
    const halfThick = thicknessMeters * 0.5;
    const minX = keepCenterX - KEEP_FOOTPRINT_HALF_EXTENT_METERS - halfThick;
    const maxX = keepCenterX + KEEP_FOOTPRINT_HALF_EXTENT_METERS + halfThick;
    const minZ = keepCenterZ - KEEP_FOOTPRINT_HALF_EXTENT_METERS - halfThick;
    const maxZ = keepCenterZ + KEEP_FOOTPRINT_HALF_EXTENT_METERS + halfThick;

    if (segmentIntersectsAabb(seg.startX, seg.startZ, seg.endX, seg.endZ, minX, maxX, minZ, maxZ)) {
      return true;
    }

    if (explicitClearanceRadius !== null && explicitClearanceRadius > 0) {
      const distSq = pointToSegmentDistSq(
        keepCenterX,
        keepCenterZ,
        seg.startX,
        seg.startZ,
        seg.endX,
        seg.endZ,
      );
      if (distSq < explicitClearanceRadius * explicitClearanceRadius) {
        return true;
      }
    }

    return false;
  }

  function overlapsSegment(
    aStartX: number,
    aStartZ: number,
    aEndX: number,
    aEndZ: number,
    aCenterX: number,
    aCenterZ: number,
    aThickness: number,
    b: DefenseSegment | (SubdividedSegment & { readonly thicknessMeters: number }),
  ): boolean {
    const minSpacing = Math.max(MIN_SPACING_FLOOR_METERS, (aThickness + b.thicknessMeters) * 0.5);
    const minSpacingSq = minSpacing * minSpacing;

    if (
      pointToSegmentDistSq(aCenterX, aCenterZ, b.startX, b.startZ, b.endX, b.endZ) < minSpacingSq
    ) {
      return true;
    }
    if (pointToSegmentDistSq(b.centerX, b.centerZ, aStartX, aStartZ, aEndX, aEndZ) < minSpacingSq) {
      return true;
    }
    return segmentsCrossInterior(
      aStartX,
      aStartZ,
      aEndX,
      aEndZ,
      b.startX,
      b.startZ,
      b.endX,
      b.endZ,
    );
  }

  function placePolyline(
    defenseId: DefenseId | string,
    points: readonly Vec2XZ[],
    availableGold: number,
  ): PlacePolylineResult {
    const spec = getDefenseSpec(defenseId);
    if (!spec) {
      return {
        ok: false,
        placedSegments: [],
        goldCost: 0,
        events: [],
        reason: `Unknown defenseId: ${defenseId}`,
      };
    }

    const candidates = subdividePolylineToSegments(points, {
      segmentWidthMeters: spec.segmentWidthMeters,
      existingEndpoints: collectExistingEndpoints(),
      snapRadiusMeters: DEFAULT_ENDPOINT_SNAP_RADIUS_METERS,
    });

    if (candidates.length === 0) {
      return {
        ok: false,
        placedSegments: [],
        goldCost: 0,
        events: [],
        reason: 'Polyline too short to create defense segment',
      };
    }

    if (spec.category === 'turret') {
      const existingTurretCount = segments.filter(
        (s) => s.defenseId === spec.id && s.state !== 'breached',
      ).length;
      if (existingTurretCount + candidates.length > spec.maxActiveCount) {
        return {
          ok: false,
          placedSegments: [],
          goldCost: 0,
          events: [],
          reason: `Active ${spec.id} cap (${spec.maxActiveCount}) exceeded`,
        };
      }
    }

    for (let i = 0; i < candidates.length; i += 1) {
      const cand = candidates[i];
      if (!cand) continue;

      if (!isWithinArenaBounds(cand)) {
        return {
          ok: false,
          placedSegments: [],
          goldCost: 0,
          events: [],
          reason: 'Segment outside arena bounds',
        };
      }

      if (overlapsKeepFootprint(cand, spec.thicknessMeters)) {
        return {
          ok: false,
          placedSegments: [],
          goldCost: 0,
          events: [],
          reason: 'Segment overlaps Keep footprint',
        };
      }

      for (const existing of segments) {
        if (existing.state === 'breached') continue;
        if (
          overlapsSegment(
            cand.startX,
            cand.startZ,
            cand.endX,
            cand.endZ,
            cand.centerX,
            cand.centerZ,
            spec.thicknessMeters,
            existing,
          )
        ) {
          return {
            ok: false,
            placedSegments: [],
            goldCost: 0,
            events: [],
            reason: 'Segment overlaps existing non-breached defense',
          };
        }
      }

      for (let j = 0; j < i; j += 1) {
        const prevCand = candidates[j];
        if (!prevCand) continue;
        if (
          overlapsSegment(
            cand.startX,
            cand.startZ,
            cand.endX,
            cand.endZ,
            cand.centerX,
            cand.centerZ,
            spec.thicknessMeters,
            { ...prevCand, thicknessMeters: spec.thicknessMeters },
          )
        ) {
          return {
            ok: false,
            placedSegments: [],
            goldCost: 0,
            events: [],
            reason: 'Polyline overlaps itself',
          };
        }
      }
    }

    const goldCost = candidates.length * spec.goldCost;
    const safeGold = Number.isFinite(availableGold) ? availableGold : 0;
    if (safeGold < goldCost) {
      return {
        ok: false,
        placedSegments: [],
        goldCost,
        events: [],
        reason: 'Insufficient gold',
      };
    }

    const maxHp = Math.max(1, Math.round(spec.maxHp * wallHpMultiplier));
    const placedSegments: DefenseSegment[] = [];
    const events: DefenseEvent[] = [];

    for (const cand of candidates) {
      const id = `seg-${nextSegmentSeq}`;
      nextSegmentSeq += 1;

      const seg: DefenseSegment = {
        id,
        defenseId: spec.id as DefenseId,
        startX: cand.startX,
        startZ: cand.startZ,
        endX: cand.endX,
        endZ: cand.endZ,
        centerX: cand.centerX,
        centerZ: cand.centerZ,
        yawRadians: cand.yawRadians,
        widthMeters: cand.widthMeters,
        heightMeters: spec.heightMeters,
        thicknessMeters: spec.thicknessMeters,
        hp: maxHp,
        maxHp,
        state: 'intact',
      };

      segments.push(seg);
      segmentById.set(id, seg);
      placedSegments.push(seg);
      events.push({
        type: 'segment_placed',
        segment: cloneSegment(seg),
        goldSpent: spec.goldCost,
      });
    }

    return {
      ok: true,
      placedSegments,
      goldCost,
      events,
    };
  }

  function damageSegment(
    segmentId: string,
    damage: number,
    sourceEnemyId?: string,
  ): DamageSegmentResult {
    const seg = segmentById.get(segmentId);
    if (!seg) {
      return { events: [], navDirty: false, segment: null };
    }
    if (seg.state === 'breached' || !Number.isFinite(damage) || damage <= 0) {
      return { events: [], navDirty: false, segment: seg };
    }

    const spec = getDefenseSpec(seg.defenseId);
    const splinteredRatio = spec?.splinteredHpRatio ?? DEFAULT_SPLINTERED_RATIO;
    const nextHp = Math.max(0, seg.hp - damage);
    const nextState = computeDamageState(nextHp, seg.maxHp, splinteredRatio);

    seg.hp = nextHp;
    seg.state = nextState;

    const events: DefenseEvent[] = [
      {
        type: 'segment_damaged',
        segmentId: seg.id,
        damage,
        hp: seg.hp,
        maxHp: seg.maxHp,
        state: seg.state,
        sourceEnemyId,
      },
    ];

    let navDirty = false;
    if (seg.state === 'breached') {
      navDirty = true;
      events.push({
        type: 'segment_breached',
        segmentId: seg.id,
        x: seg.centerX,
        z: seg.centerZ,
        sourceEnemyId,
      });
    }

    return { events, navDirty, segment: seg };
  }

  function repairSegment(segmentId: string, availableGold: number): RepairSegmentResult {
    const seg = segmentById.get(segmentId);
    if (!seg) {
      return {
        ok: false,
        goldCost: 0,
        hpRestored: 0,
        events: [],
        reason: 'Segment not found',
      };
    }

    if (seg.state === 'breached' || seg.hp <= 0) {
      return {
        ok: false,
        goldCost: 0,
        hpRestored: 0,
        events: [],
        reason: 'Breached segments cannot be repaired; rebuild instead',
      };
    }

    if (seg.hp >= seg.maxHp) {
      return {
        ok: false,
        goldCost: 0,
        hpRestored: 0,
        events: [],
        reason: 'Segment is already at full HP',
      };
    }

    const spec = getDefenseSpec(seg.defenseId);
    const repairCostPerHp = spec?.repairCostPerHp ?? 0.14;
    const missingHp = seg.maxHp - seg.hp;
    const goldCost = Math.ceil(missingHp * repairCostPerHp);
    const safeGold = Number.isFinite(availableGold) ? availableGold : 0;

    if (safeGold < goldCost) {
      return {
        ok: false,
        goldCost,
        hpRestored: 0,
        events: [],
        reason: 'Insufficient gold',
      };
    }

    seg.hp = seg.maxHp;
    seg.state = 'intact';

    const events: DefenseEvent[] = [
      {
        type: 'segment_repaired',
        segmentId: seg.id,
        hpRestored: missingHp,
        goldSpent: goldCost,
        state: seg.state,
      },
    ];

    return {
      ok: true,
      goldCost,
      hpRestored: missingHp,
      events,
      segment: seg,
    };
  }

  function rebuildBreachedSegment(segmentId: string, availableGold: number): RebuildSegmentResult {
    const seg = segmentById.get(segmentId);
    if (!seg) {
      return {
        ok: false,
        goldCost: 0,
        navDirty: false,
        events: [],
        reason: 'Segment not found',
      };
    }

    if (seg.state !== 'breached') {
      return {
        ok: false,
        goldCost: 0,
        navDirty: false,
        events: [],
        reason: 'Only breached segments can be rebuilt',
      };
    }

    const spec = getDefenseSpec(seg.defenseId);
    if (!spec) {
      return {
        ok: false,
        goldCost: 0,
        navDirty: false,
        events: [],
        reason: `Unknown defenseId: ${seg.defenseId}`,
      };
    }

    if (spec.category === 'turret') {
      const activeTurretCount = segments.filter(
        (s) => s.defenseId === spec.id && s.state !== 'breached',
      ).length;
      if (activeTurretCount >= spec.maxActiveCount) {
        return {
          ok: false,
          goldCost: spec.goldCost,
          navDirty: false,
          events: [],
          reason: `Active ${spec.id} cap (${spec.maxActiveCount}) exceeded`,
        };
      }
    }

    for (const existing of segments) {
      if (existing.id === seg.id || existing.state === 'breached') continue;
      if (
        overlapsSegment(
          seg.startX,
          seg.startZ,
          seg.endX,
          seg.endZ,
          seg.centerX,
          seg.centerZ,
          seg.thicknessMeters,
          existing,
        )
      ) {
        return {
          ok: false,
          goldCost: spec.goldCost,
          navDirty: false,
          events: [],
          reason: 'Breached slot is blocked by another active segment',
        };
      }
    }

    const goldCost = spec.goldCost;
    const safeGold = Number.isFinite(availableGold) ? availableGold : 0;
    if (safeGold < goldCost) {
      return {
        ok: false,
        goldCost,
        navDirty: false,
        events: [],
        reason: 'Insufficient gold',
      };
    }

    seg.hp = seg.maxHp;
    seg.state = 'intact';

    const events: DefenseEvent[] = [
      {
        type: 'segment_rebuilt',
        segmentId: seg.id,
        goldSpent: goldCost,
        state: seg.state,
      },
    ];

    return {
      ok: true,
      goldCost,
      navDirty: true,
      events,
      segment: seg,
    };
  }

  function toNavSegments(): NavDefenseSegment[] {
    const navSegments: NavDefenseSegment[] = [];
    for (const seg of segments) {
      const spec = getDefenseSpec(seg.defenseId);
      if (spec && !spec.blocksMovement) continue;
      navSegments.push({
        id: seg.id,
        startX: seg.startX,
        startZ: seg.startZ,
        endX: seg.endX,
        endZ: seg.endZ,
        thicknessMeters: seg.thicknessMeters,
        traversalCost: spec?.navTraversalCost ?? 25,
        breached: seg.state === 'breached',
      });
    }
    return navSegments;
  }

  function getSegment(id: string): DefenseSegment | undefined {
    return segmentById.get(id);
  }

  function getAllSegments(): readonly DefenseSegment[] {
    return segments;
  }

  function findNearestSegment(
    x: number,
    z: number,
    maxDist = Infinity,
    findOptions: FindNearestSegmentOptions = {},
  ): DefenseSegment | undefined {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return undefined;
    const includeBreached = findOptions.includeBreached ?? true;
    const maxDistSq = Number.isFinite(maxDist) ? Math.max(0, maxDist) ** 2 : Infinity;

    let best: DefenseSegment | undefined;
    let bestDistSq = maxDistSq;

    for (const seg of segments) {
      if (!includeBreached && seg.state === 'breached') continue;
      const distSq = pointToSegmentDistSq(x, z, seg.startX, seg.startZ, seg.endX, seg.endZ);
      if (
        distSq < bestDistSq - 1e-12 ||
        (Math.abs(distSq - bestDistSq) <= 1e-12 &&
          best !== undefined &&
          best.state === 'breached' &&
          seg.state !== 'breached')
      ) {
        bestDistSq = distSq;
        best = seg;
      }
    }

    return best;
  }

  function reset(): void {
    segments.length = 0;
    segmentById.clear();
    nextSegmentSeq = 1;
  }

  return {
    placePolyline,
    damageSegment,
    repairSegment,
    rebuildBreachedSegment,
    toNavSegments,
    getSegment,
    getAllSegments,
    findNearestSegment,
    reset,
  };
}
