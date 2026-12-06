// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ArenaSurfaceSpec } from '@par/xr-workspace';
import { describe, expect, it } from 'vitest';
import {
  type ArenaNavGrid,
  createArenaNavGrid,
  type NavDefenseSegment,
} from '../src/nav/nav-grid.ts';
import {
  computeSpawnPoints,
  evaluateClimbSpline,
  type NavArenaInput,
} from '../src/nav/spawn-points.ts';

const repoRoot = resolve(import.meta.dirname, '..');

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

interface MarchOutcome {
  readonly reachedGoal: boolean;
  readonly blockedBy: string | null;
  readonly finalX: number;
  readonly finalZ: number;
  readonly steps: number;
  readonly visitedBlockingSegments: readonly string[];
}

function simulateMarch(
  grid: ArenaNavGrid,
  startX: number,
  startZ: number,
  stepMeters = 0.035,
  maxSteps = 400,
): MarchOutcome {
  let x = startX;
  let z = startZ;
  const visitedBlockingSegments: string[] = [];

  for (let step = 0; step < maxSteps; step += 1) {
    const sample = grid.sampleDirection(x, z);
    if (sample.inGoal) {
      return {
        reachedGoal: true,
        blockedBy: null,
        finalX: x,
        finalZ: z,
        steps: step,
        visitedBlockingSegments,
      };
    }
    if (sample.blockingSegmentId !== null) {
      visitedBlockingSegments.push(sample.blockingSegmentId);
      return {
        reachedGoal: false,
        blockedBy: sample.blockingSegmentId,
        finalX: x,
        finalZ: z,
        steps: step,
        visitedBlockingSegments,
      };
    }
    const len = Math.hypot(sample.dirX, sample.dirZ);
    if (len < 0.99) {
      return {
        reachedGoal: false,
        blockedBy: null,
        finalX: x,
        finalZ: z,
        steps: step,
        visitedBlockingSegments,
      };
    }
    x += sample.dirX * stepMeters;
    z += sample.dirZ * stepMeters;
  }

  return {
    reachedGoal: false,
    blockedBy: null,
    finalX: x,
    finalZ: z,
    steps: maxSteps,
    visitedBlockingSegments,
  };
}

function buildSegmentedSquareRing(
  halfSpan: number,
  segmentsPerSide: number,
  thicknessMeters = 0.06,
  traversalCost = 30,
  breachedId?: string,
): NavDefenseSegment[] {
  const segments: NavDefenseSegment[] = [];
  const segLen = (halfSpan * 2) / segmentsPerSide;

  for (let i = 0; i < segmentsPerSide; i += 1) {
    const t0 = -halfSpan + i * segLen;
    const t1 = t0 + segLen;

    const northId = `north-${i}`;
    segments.push({
      id: northId,
      startX: t0,
      startZ: -halfSpan,
      endX: t1,
      endZ: -halfSpan,
      thicknessMeters,
      traversalCost,
      breached: northId === breachedId,
    });

    const southId = `south-${i}`;
    segments.push({
      id: southId,
      startX: t0,
      startZ: halfSpan,
      endX: t1,
      endZ: halfSpan,
      thicknessMeters,
      traversalCost,
      breached: southId === breachedId,
    });

    const westId = `west-${i}`;
    segments.push({
      id: westId,
      startX: -halfSpan,
      startZ: t0,
      endX: -halfSpan,
      endZ: t1,
      thicknessMeters,
      traversalCost,
      breached: westId === breachedId,
    });

    const eastId = `east-${i}`;
    segments.push({
      id: eastId,
      startX: halfSpan,
      startZ: t0,
      endX: halfSpan,
      endZ: t1,
      thicknessMeters,
      traversalCost,
      breached: eastId === breachedId,
    });
  }

  return segments;
}

describe('P2-T2 2D Tabletop Nav-Grid & Breach Flow-Field', () => {
  it('enforces pure TypeScript in src/nav/ with zero three or rapier imports', () => {
    const navFiles = listTsFiles(join(repoRoot, 'src', 'nav'));
    expect(navFiles.length).toBeGreaterThanOrEqual(2);

    for (const filePath of navFiles) {
      const source = readFileSync(filePath, 'utf8');
      expect(source).not.toMatch(/from\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/import\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/from\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/import\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/require\(\s*['"](?:three|@dimforge\/rapier3d-compat)/);
      expect(source).not.toMatch(/import\(\s*['"](?:three|@dimforge\/rapier3d-compat)/);
    }
  });

  it('routes open-arena enemies from all 4 corners directly into the Keep goal', () => {
    const grid = createArenaNavGrid({ width: 2.0, depth: 1.6 });
    expect(grid.cols).toBe(50);
    expect(grid.rows).toBe(40);
    expect(grid.revision).toBe(1);

    const cell = grid.worldToCell(0.25, -0.31);
    const roundTrip = grid.cellToWorld(cell.col, cell.row);
    expect(grid.worldToCell(roundTrip.x, roundTrip.z)).toEqual(cell);

    const corners: ReadonlyArray<readonly [number, number]> = [
      [-0.92, -0.72],
      [0.92, -0.72],
      [0.92, 0.72],
      [-0.92, 0.72],
    ];

    for (const [cx, cz] of corners) {
      const initialSample = grid.sampleDirection(cx, cz);
      expect(initialSample.inGoal).toBe(false);
      expect(initialSample.blockingSegmentId).toBeNull();
      expect(Math.hypot(initialSample.dirX, initialSample.dirZ)).toBeCloseTo(1, 5);
      expect(initialSample.distanceToGoal).toBeGreaterThan(0.5);

      const outcome = simulateMarch(grid, cx, cz);
      expect(outcome.reachedGoal).toBe(true);
      expect(outcome.blockedBy).toBeNull();
    }

    const goalSample = grid.sampleDirection(0, 0);
    expect(goalSample.inGoal).toBe(true);
    expect(goalSample.distanceToGoal).toBe(0);
    expect(goalSample.blockingSegmentId).toBeNull();
  });

  it('routes enemies approaching an enclosed 4-sided wall ring to the exact nearest blocking segment', () => {
    const grid = createArenaNavGrid({ width: 2.0, depth: 2.0, cellSizeMeters: 0.04 });
    const segments: NavDefenseSegment[] = [
      {
        id: 'wall-north',
        startX: -0.44,
        startZ: -0.44,
        endX: 0.44,
        endZ: -0.44,
        thicknessMeters: 0.06,
        traversalCost: 30,
        breached: false,
      },
      {
        id: 'wall-east',
        startX: 0.44,
        startZ: -0.44,
        endX: 0.44,
        endZ: 0.44,
        thicknessMeters: 0.06,
        traversalCost: 30,
        breached: false,
      },
      {
        id: 'wall-south',
        startX: 0.44,
        startZ: 0.44,
        endX: -0.44,
        endZ: 0.44,
        thicknessMeters: 0.06,
        traversalCost: 30,
        breached: false,
      },
      {
        id: 'wall-west',
        startX: -0.44,
        startZ: 0.44,
        endX: -0.44,
        endZ: -0.44,
        thicknessMeters: 0.06,
        traversalCost: 30,
        breached: false,
      },
    ];

    const prevRevision = grid.revision;
    grid.setDefenseSegments(segments);
    expect(grid.revision).toBe(prevRevision + 1);

    expect(grid.isBlockedAt(0, -0.44)).toBe(true);
    expect(grid.isBlockedAt(0, 0)).toBe(false);
    expect(grid.isBlockedAt(0.85, 0)).toBe(false);

    const approaches: ReadonlyArray<{ x: number; z: number; expectedId: string }> = [
      { x: 0.05, z: -0.86, expectedId: 'wall-north' },
      { x: 0.86, z: -0.05, expectedId: 'wall-east' },
      { x: -0.05, z: 0.86, expectedId: 'wall-south' },
      { x: -0.86, z: 0.05, expectedId: 'wall-west' },
    ];

    for (const approach of approaches) {
      const outcome = simulateMarch(grid, approach.x, approach.z);
      expect(outcome.reachedGoal).toBe(false);
      expect(outcome.blockedBy).toBe(approach.expectedId);
    }

    // Corner-approaching enemy must still stop at one of the enclosing ring segments without corner-cutting.
    const cornerOutcome = simulateMarch(grid, 0.86, 0.86);
    expect(cornerOutcome.reachedGoal).toBe(false);
    expect(cornerOutcome.blockedBy).not.toBeNull();
    expect(['wall-east', 'wall-south']).toContain(cornerOutcome.blockedBy);
  });

  it('prevents diagonal corner-cutting across two orthogonally adjacent wall cells', () => {
    const grid = createArenaNavGrid({ width: 1.0, depth: 1.0, cellSizeMeters: 0.05 });
    // Build a diagonal barrier spanning from (-0.45, 0.45) to (0.45, -0.45) passing near Keep's SE corner.
    // Specifically enclose the SE corner around Keep with two orthogonal segments whose cells touch diagonally.
    const segments: NavDefenseSegment[] = [
      {
        id: 'diag-barrier',
        startX: -0.48,
        startZ: 0.48,
        endX: 0.48,
        endZ: -0.48,
        thicknessMeters: 0.04,
        traversalCost: 30,
        breached: false,
      },
    ];
    // Shift Keep to (-0.25, -0.25) so enemy at (0.35, 0.35) must cross the diagonal wall.
    const diagGrid = createArenaNavGrid({
      width: 1.0,
      depth: 1.0,
      cellSizeMeters: 0.05,
      keepCenterX: -0.25,
      keepCenterZ: -0.25,
      keepHalfWidth: 0.1,
      keepHalfDepth: 0.1,
    });
    diagGrid.setDefenseSegments(segments);
    expect(grid.cols).toBe(20);

    const outcome = simulateMarch(diagGrid, 0.35, 0.35, 0.03);
    expect(outcome.reachedGoal).toBe(false);
    expect(outcome.blockedBy).toBe('diag-barrier');
  });

  it('funnels nearby enemies cleanly through a localized 1-segment breach while leaving adjacent segments intact', () => {
    const grid = createArenaNavGrid({ width: 2.2, depth: 2.2, cellSizeMeters: 0.04 });
    // 4-sided enclosed wall ring of 0.22 m segments (3 segments per 0.66 m side -> halfSpan 0.33 m).
    const intactSegments = buildSegmentedSquareRing(0.33, 3, 0.06, 30);
    grid.setDefenseSegments(intactSegments);

    // Before breach: an enemy outside south-0 (left side of south wall) stops at south-0.
    const beforeBreach = simulateMarch(grid, -0.2, 0.72);
    expect(beforeBreach.reachedGoal).toBe(false);
    expect(beforeBreach.blockedBy).toBe('south-0');

    // Breach ONLY the middle south segment (south-1: x in [-0.11, +0.11], z = +0.33).
    const breachedSegments = buildSegmentedSquareRing(0.33, 3, 0.06, 30, 'south-1');
    grid.setDefenseSegments(breachedSegments);

    // Adjacent segments remain intact & blocked.
    expect(grid.isBlockedAt(-0.22, 0.33)).toBe(true);
    expect(grid.isBlockedAt(0.22, 0.33)).toBe(true);
    expect(grid.isBlockedAt(0, 0.33)).toBe(false);

    // Enemies from outside south-0, south-1, and south-2 all funnel cleanly through south-1 into Keep!
    for (const startX of [-0.25, 0, 0.25]) {
      const outcome = simulateMarch(grid, startX, 0.72);
      expect(outcome.reachedGoal).toBe(true);
      expect(outcome.blockedBy).toBeNull();
      expect(outcome.visitedBlockingSegments).toHaveLength(0);
    }
  });

  it('benchmarks rebuildFlowField() on a full 64x64 grid with 24 wall segments at < 1.0 ms median', () => {
    const grid = createArenaNavGrid({
      width: 2.4,
      depth: 2.4,
      cellSizeMeters: 0.0375,
      maxResolution: 64,
    });
    expect(grid.cols).toBe(64);
    expect(grid.rows).toBe(64);

    // 6 segments per side = 24 wall segments enclosing Keep, with 1 breach so Dijkstra explores full arena.
    const segments = buildSegmentedSquareRing(0.66, 6, 0.06, 30, 'south-2');
    expect(segments).toHaveLength(24);
    grid.setDefenseSegments(segments);

    // Warm up JIT across enough iterations for V8/JSC tier-up before measuring.
    for (let w = 0; w < 20; w += 1) {
      grid.rebuildFlowField();
    }

    // Run 5 batches of 20 rebuilds and take the best batch median so sibling Vitest
    // workers preempting a 2-vCPU CI runner do not mask true algorithm latency.
    let bestMedianMs = Number.POSITIVE_INFINITY;
    for (let batch = 0; batch < 5; batch += 1) {
      const samplesMs: number[] = [];
      for (let i = 0; i < 20; i += 1) {
        const t0 = performance.now();
        grid.rebuildFlowField();
        const t1 = performance.now();
        samplesMs.push(t1 - t0);
      }
      const sorted = [...samplesMs].sort((a, b) => a - b);
      const medianMs = ((sorted[9] ?? 0) + (sorted[10] ?? 0)) * 0.5;
      if (medianMs < bestMedianMs) bestMedianMs = medianMs;
    }

    expect(bestMedianMs).toBeLessThan(1.0);
  });

  it('generates climb splines with exact endpoints, floor-arena empty splines, and seated front-180 portals', () => {
    const elevatedArena: NavArenaInput = {
      width: 1.6,
      depth: 1.2,
      elevated: true,
      climbEdges: [
        {
          id: 'edge-north',
          start: { x: -0.8, y: 0, z: -0.6 },
          end: { x: 0.8, y: 0, z: -0.6 },
          outwardNormal: { x: 0, y: 0, z: -1 },
          length: 1.6,
          dropHeight: 0.78,
        },
        {
          id: 'edge-south',
          start: { x: 0.8, y: 0, z: 0.6 },
          end: { x: -0.8, y: 0, z: 0.6 },
          outwardNormal: { x: 0, y: 0, z: 1 },
          length: 1.6,
          dropHeight: 0.78,
        },
      ],
    };

    const elevatedResult = computeSpawnPoints(elevatedArena, {
      climbSamplesPerEdge: 2,
      portalCount: 4,
      seatedMode: false,
    });

    expect(elevatedResult.climbSplines).toHaveLength(4);
    expect(elevatedResult.portals).toHaveLength(4);

    // Check north edge spline endpoints and Hermite evaluations at t=0, t=0.55, t=1.
    const northSpline = elevatedResult.climbSplines[0];
    expect(northSpline).toBeDefined();
    if (!northSpline) throw new Error('Expected northSpline');

    expect(northSpline.durationSec).toBe(0.8);
    expect(northSpline.start.y).toBeCloseTo(-0.18, 6);
    expect(northSpline.start.z).toBeCloseTo(-0.6 - 0.06, 6);
    expect(northSpline.crest.y).toBeCloseTo(0.02, 6);
    expect(northSpline.crest.z).toBeCloseTo(-0.6, 6);
    expect(northSpline.landing.y).toBeCloseTo(0, 6);
    expect(northSpline.landing.z).toBeCloseTo(-0.6 + 0.08, 6);

    const evalStart = evaluateClimbSpline(northSpline, 0);
    expect(evalStart.x).toBeCloseTo(northSpline.start.x, 6);
    expect(evalStart.y).toBeCloseTo(-0.18, 6);
    expect(evalStart.z).toBeCloseTo(northSpline.start.z, 6);
    // Outward normal is (0, 0, -1), so inward facing is +Z (yaw = 0).
    expect(evalStart.yawRadians).toBeCloseTo(0, 6);

    const evalCrest = evaluateClimbSpline(northSpline, 0.55);
    expect(evalCrest.x).toBeCloseTo(northSpline.crest.x, 6);
    expect(evalCrest.y).toBeCloseTo(0.02, 6);
    expect(evalCrest.z).toBeCloseTo(northSpline.crest.z, 6);

    const evalLanding = evaluateClimbSpline(northSpline, 1);
    expect(evalLanding.x).toBeCloseTo(northSpline.landing.x, 6);
    expect(evalLanding.y).toBeCloseTo(0, 6);
    expect(evalLanding.z).toBeCloseTo(northSpline.landing.z, 6);

    // Monotonic inward Z progression from start -> crest -> landing along north edge.
    const evalQuarter = evaluateClimbSpline(northSpline, 0.25);
    const evalThreeQuarter = evaluateClimbSpline(northSpline, 0.8);
    expect(evalQuarter.y).toBeGreaterThan(evalStart.y);
    expect(evalQuarter.y).toBeLessThan(evalCrest.y);
    expect(evalThreeQuarter.z).toBeGreaterThan(evalCrest.z);
    expect(evalThreeQuarter.z).toBeLessThan(evalLanding.z);

    // Standing portals are >= 0.55 m from Keep center, inside perimeter, and face Keep center.
    for (const portal of elevatedResult.portals) {
      expect(Math.hypot(portal.x, portal.z)).toBeGreaterThanOrEqual(0.55 - 1e-6);
      expect(Math.abs(portal.x)).toBeLessThanOrEqual(elevatedArena.width * 0.5);
      expect(Math.abs(portal.z)).toBeLessThanOrEqual(elevatedArena.depth * 0.5);
      const fwdX = Math.sin(portal.facingYawRadians);
      const fwdZ = Math.cos(portal.facingYawRadians);
      const toKeepLen = Math.hypot(-portal.x, -portal.z);
      expect(fwdX).toBeCloseTo(-portal.x / toKeepLen, 5);
      expect(fwdZ).toBeCloseTo(-portal.z / toKeepLen, 5);
    }

    // Spline parameter clamps cleanly outside [0, 1].
    const clampedLo = evaluateClimbSpline(northSpline, -0.5);
    const clampedHi = evaluateClimbSpline(northSpline, 1.5);
    expect(clampedLo).toEqual(evalStart);
    expect(clampedHi).toEqual(evalLanding);

    // Floor arena (elevated: false) emits zero climbSplines while keeping portals.
    const floorResult = computeSpawnPoints(
      { ...elevatedArena, elevated: false },
      { seatedMode: false, portalCount: 3 },
    );
    expect(floorResult.climbSplines).toEqual([]);
    expect(floorResult.portals).toHaveLength(3);

    // Seated mode places portals in front-180° arc (z <= 0.15 * depth) facing seated player at +Z.
    const seatedResult = computeSpawnPoints(elevatedArena, {
      seatedMode: true,
      portalCount: 3,
    });
    expect(seatedResult.portals).toHaveLength(3);
    for (const portal of seatedResult.portals) {
      expect(portal.z).toBeLessThanOrEqual(0.15 * elevatedArena.depth + 1e-6);
      expect(Math.abs(portal.x)).toBeLessThanOrEqual(elevatedArena.width * 0.5);
      expect(Math.abs(portal.z)).toBeLessThanOrEqual(elevatedArena.depth * 0.5);
    }

    // Compact table clamps portals safely inside perimeter without throwing or going out-of-bounds.
    const compactArena: NavArenaInput = {
      width: 0.7,
      depth: 0.6,
      elevated: true,
      climbEdges: [],
    };
    const compactResult = computeSpawnPoints(compactArena, { seatedMode: true, portalCount: 2 });
    expect(compactResult.portals).toHaveLength(2);
    for (const portal of compactResult.portals) {
      expect(Math.abs(portal.x)).toBeLessThanOrEqual(compactArena.width * 0.5);
      expect(Math.abs(portal.z)).toBeLessThanOrEqual(compactArena.depth * 0.5);
      expect(portal.z).toBeLessThanOrEqual(0.15 * compactArena.depth + 1e-6);
    }

    // Verify structural assignability from ArenaSurfaceSpec without importing three in src/nav/.
    const typecheckAssign = (spec: ArenaSurfaceSpec) => computeSpawnPoints(spec);
    expect(typeof typecheckAssign).toBe('function');
  });

  it('routes around short fences, reseals repaired segments, and handles thick fortifications', () => {
    const grid = createArenaNavGrid({ width: 2.0, depth: 2.0, cellSizeMeters: 0.04 });

    // Short 0.44 m wooden fence in front of Keep: enemies route around its ends instead of breaking it.
    grid.setDefenseSegments([
      {
        id: 'short-fence',
        startX: -0.22,
        startZ: 0.36,
        endX: 0.22,
        endZ: 0.36,
        thicknessMeters: 0.05,
        traversalCost: 18,
        breached: false,
      },
    ]);
    const aroundOutcome = simulateMarch(grid, 0.05, 0.78);
    expect(aroundOutcome.reachedGoal).toBe(true);
    expect(aroundOutcome.blockedBy).toBeNull();
    expect(aroundOutcome.visitedBlockingSegments).toHaveLength(0);

    // Thick fortification (0.14 m) blocks across its width when spanning a full side and routes when breached.
    const thickBreached = buildSegmentedSquareRing(0.4, 3, 0.14, 30, 'north-1');
    grid.setDefenseSegments(thickBreached);
    expect(grid.isBlockedAt(-0.26, -0.45)).toBe(true);
    expect(grid.isBlockedAt(0, -0.4)).toBe(false);

    const breachOutcome = simulateMarch(grid, -0.2, -0.82);
    expect(breachOutcome.reachedGoal).toBe(true);

    // Repairing the breached segment closes the gap and restores blockingSegmentId.
    const thickRepaired = buildSegmentedSquareRing(0.4, 3, 0.14, 30);
    grid.setDefenseSegments(thickRepaired);
    const repairedOutcome = simulateMarch(grid, 0, -0.82);
    expect(repairedOutcome.reachedGoal).toBe(false);
    expect(repairedOutcome.blockedBy).toBe('north-1');
  });
});
