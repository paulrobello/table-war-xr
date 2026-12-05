import type { Vec3 } from './nav-grid.ts';

export interface NavClimbEdgeInput {
  readonly id: string;
  readonly start: Vec3;
  readonly end: Vec3;
  readonly outwardNormal: Vec3;
  readonly length: number;
  readonly dropHeight: number;
}

export interface NavArenaInput {
  readonly width: number;
  readonly depth: number;
  readonly elevated: boolean;
  readonly climbEdges: readonly NavClimbEdgeInput[];
}

export interface ClimbSpline {
  readonly edgeId: string;
  readonly start: Vec3;
  readonly crest: Vec3;
  readonly landing: Vec3;
  readonly outwardNormal: Vec3;
  readonly durationSec: number;
}

export interface ClimbSplineSample {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
}

export interface PortalAnchor {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly facingYawRadians: number;
}

export interface ComputeSpawnPointsOptions {
  readonly keepCenterX?: number;
  readonly keepCenterZ?: number;
  readonly seatedMode?: boolean;
  readonly portalCount?: number;
  readonly climbSamplesPerEdge?: number;
}

export interface SpawnPointsResult {
  readonly climbSplines: readonly ClimbSpline[];
  readonly portals: readonly PortalAnchor[];
}

const CLIMB_DURATION_SEC = 0.8;
const CLIMB_START_DROP_METERS = 0.18;
const CLIMB_START_OUTWARD_METERS = 0.06;
const CLIMB_CREST_HEIGHT_METERS = 0.02;
const CLIMB_LANDING_INWARD_METERS = 0.08;
const CLIMB_CREST_T = 0.55;
const MIN_CLIMB_EDGE_LENGTH = 1e-4;

const MIN_PORTAL_KEEP_DISTANCE_METERS = 0.55;
const DEFAULT_CLIMB_SAMPLES_PER_EDGE = 3;
const SEATED_MAX_Z_FRACTION = 0.15;

function clamp(value: number, min: number, max: number): number {
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

function sanitizeFinite(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value;
}

function hermite1D(p0: number, m0: number, p1: number, m1: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  return h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1;
}

function resolveOutwardNormalXZ(edge: NavClimbEdgeInput): {
  readonly nx: number;
  readonly nz: number;
} {
  const rawX = sanitizeFinite(edge.outwardNormal.x, 0);
  const rawZ = sanitizeFinite(edge.outwardNormal.z, 0);
  const len = Math.hypot(rawX, rawZ);
  if (len > 1e-6) {
    return { nx: rawX / len, nz: rawZ / len };
  }

  const dx = sanitizeFinite(edge.end.x, 0) - sanitizeFinite(edge.start.x, 0);
  const dz = sanitizeFinite(edge.end.z, 0) - sanitizeFinite(edge.start.z, 0);
  const edgeLen = Math.hypot(dx, dz);
  if (edgeLen > 1e-6) {
    return { nx: dz / edgeLen, nz: -dx / edgeLen };
  }

  return { nx: 0, nz: 1 };
}

function rayToBoxExitDistance(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
): number {
  let maxT = Infinity;

  if (dx > 1e-8) {
    maxT = Math.min(maxT, (maxX - ox) / dx);
  } else if (dx < -1e-8) {
    maxT = Math.min(maxT, (minX - ox) / dx);
  }

  if (dz > 1e-8) {
    maxT = Math.min(maxT, (maxZ - oz) / dz);
  } else if (dz < -1e-8) {
    maxT = Math.min(maxT, (minZ - oz) / dz);
  }

  if (!Number.isFinite(maxT) || maxT < 0) return 0;
  return maxT;
}

export function evaluateClimbSpline(spline: ClimbSpline, tNormalized: number): ClimbSplineSample {
  const t = Number.isFinite(tNormalized) ? clamp(tNormalized, 0, 1) : 0;

  const p0 = spline.start;
  const p1 = spline.crest;
  const p2 = spline.landing;

  const d1 = CLIMB_CREST_T;
  const d2 = 1 - CLIMB_CREST_T;

  const vStartX = (0.5 * (p1.x - p0.x)) / d1;
  const vStartY = (1.2 * (p1.y - p0.y)) / d1;
  const vStartZ = (0.5 * (p1.z - p0.z)) / d1;

  const vCrestX = 0.5 * ((p1.x - p0.x) / d1 + (p2.x - p1.x) / d2);
  const vCrestY = 0.5 * ((p1.y - p0.y) / d1 + (p2.y - p1.y) / d2);
  const vCrestZ = 0.5 * ((p1.z - p0.z) / d1 + (p2.z - p1.z) / d2);

  const vLandX = (p2.x - p1.x) / d2;
  const vLandY = 0;
  const vLandZ = (p2.z - p1.z) / d2;

  let x: number;
  let y: number;
  let z: number;

  if (t <= d1) {
    const u = t / d1;
    x = hermite1D(p0.x, vStartX * d1, p1.x, vCrestX * d1, u);
    y = hermite1D(p0.y, vStartY * d1, p1.y, vCrestY * d1, u);
    z = hermite1D(p0.z, vStartZ * d1, p1.z, vCrestZ * d1, u);
  } else {
    const u = (t - d1) / d2;
    x = hermite1D(p1.x, vCrestX * d2, p2.x, vLandX * d2, u);
    y = hermite1D(p1.y, vCrestY * d2, p2.y, vLandY * d2, u);
    z = hermite1D(p1.z, vCrestZ * d2, p2.z, vLandZ * d2, u);
  }

  const nx = sanitizeFinite(spline.outwardNormal.x, 0);
  const nz = sanitizeFinite(spline.outwardNormal.z, 0);
  const nLen = Math.hypot(nx, nz);
  const yawRadians =
    nLen > 1e-6 ? Math.atan2(-nx / nLen, -nz / nLen) : Math.atan2(p2.x - p0.x, p2.z - p0.z);

  return { x, y, z, yawRadians };
}

export function computeSpawnPoints(
  arena: NavArenaInput,
  options: ComputeSpawnPointsOptions = {},
): SpawnPointsResult {
  const width = Math.max(0.2, sanitizeFinite(arena.width, 1.0));
  const depth = Math.max(0.2, sanitizeFinite(arena.depth, 1.0));
  const keepCenterX = sanitizeFinite(options.keepCenterX, 0);
  const keepCenterZ = sanitizeFinite(options.keepCenterZ, 0);
  const seatedMode = options.seatedMode ?? false;

  const defaultPortalCount = seatedMode ? 3 : 4;
  const portalCount = clamp(Math.round(options.portalCount ?? defaultPortalCount), 2, 4);
  const climbSamplesPerEdge = Math.max(
    1,
    Math.floor(options.climbSamplesPerEdge ?? DEFAULT_CLIMB_SAMPLES_PER_EDGE),
  );

  // Build perimeter climb splines only when the arena is elevated above the floor.
  const climbSplines: ClimbSpline[] = [];
  if (arena.elevated) {
    for (const edge of arena.climbEdges) {
      const sx = sanitizeFinite(edge.start.x, 0);
      const sz = sanitizeFinite(edge.start.z, 0);
      const ex = sanitizeFinite(edge.end.x, 0);
      const ez = sanitizeFinite(edge.end.z, 0);
      const segLen = Math.hypot(ex - sx, ez - sz);
      if (segLen < MIN_CLIMB_EDGE_LENGTH) continue;

      const { nx, nz } = resolveOutwardNormalXZ(edge);

      for (let i = 0; i < climbSamplesPerEdge; i += 1) {
        const u = (i + 0.5) / climbSamplesPerEdge;
        const edgeX = sx + (ex - sx) * u;
        const edgeZ = sz + (ez - sz) * u;

        climbSplines.push({
          edgeId: edge.id,
          start: {
            x: edgeX + nx * CLIMB_START_OUTWARD_METERS,
            y: -CLIMB_START_DROP_METERS,
            z: edgeZ + nz * CLIMB_START_OUTWARD_METERS,
          },
          crest: {
            x: edgeX,
            y: CLIMB_CREST_HEIGHT_METERS,
            z: edgeZ,
          },
          landing: {
            x: edgeX - nx * CLIMB_LANDING_INWARD_METERS,
            y: 0,
            z: edgeZ - nz * CLIMB_LANDING_INWARD_METERS,
          },
          outwardNormal: { x: nx, y: 0, z: nz },
          durationSec: CLIMB_DURATION_SEC,
        });
      }
    }
  }

  // Compute 2-4 perimeter portal anchors inside the arena bounds.
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const edgeMargin = Math.min(0.04, Math.min(halfW, halfD) * 0.1);
  const usableHalfW = Math.max(0.05, halfW - edgeMargin);
  const usableHalfD = Math.max(0.05, halfD - edgeMargin);

  const minX = -usableHalfW;
  const maxX = usableHalfW;
  const minZ = -usableHalfD;
  const maxZ = seatedMode
    ? Math.max(minZ, Math.min(usableHalfD, SEATED_MAX_Z_FRACTION * depth))
    : usableHalfD;

  const originX = clamp(keepCenterX, minX, maxX);
  const originZ = clamp(keepCenterZ, minZ, maxZ);

  const portals: PortalAnchor[] = [];
  for (let i = 0; i < portalCount; i += 1) {
    let dirX: number;
    let dirZ: number;

    if (seatedMode) {
      // Spread across the front-180° arc (-Z side, facing seated player at +Z).
      const pad = portalCount === 2 ? 0.2 * Math.PI : 0.12 * Math.PI;
      const t = portalCount > 1 ? i / (portalCount - 1) : 0.5;
      const angle = Math.PI - pad - t * (Math.PI - 2 * pad);
      dirX = Math.cos(angle);
      dirZ = -Math.sin(angle);
    } else {
      const angle = ((i + 0.5) / portalCount) * Math.PI * 2;
      dirX = Math.cos(angle);
      dirZ = Math.sin(angle);
    }

    const maxT = rayToBoxExitDistance(originX, originZ, dirX, dirZ, minX, maxX, minZ, maxZ);
    const desiredT =
      maxT >= MIN_PORTAL_KEEP_DISTANCE_METERS
        ? Math.max(MIN_PORTAL_KEEP_DISTANCE_METERS, maxT * 0.9)
        : maxT;
    const t = Math.min(maxT, desiredT);

    const px = clamp(originX + dirX * t, minX, maxX);
    const pz = clamp(originZ + dirZ * t, minZ, maxZ);

    const facingYawRadians = Math.atan2(keepCenterX - px, keepCenterZ - pz);

    portals.push({
      id: `portal-${i}`,
      x: px,
      y: 0,
      z: pz,
      facingYawRadians,
    });
  }

  return { climbSplines, portals };
}
