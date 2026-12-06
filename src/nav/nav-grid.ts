export interface Vec2XZ {
  readonly x: number;
  readonly z: number;
}

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface NavDefenseSegment {
  readonly id: string;
  readonly startX: number;
  readonly startZ: number;
  readonly endX: number;
  readonly endZ: number;
  readonly thicknessMeters: number;
  readonly traversalCost: number;
  readonly breached: boolean;
}

export interface NavSampleResult {
  readonly dirX: number;
  readonly dirZ: number;
  readonly distanceToGoal: number;
  readonly blockingSegmentId: string | null;
  readonly inGoal: boolean;
}

export interface NavGridConfig {
  readonly width: number;
  readonly depth: number;
  readonly cellSizeMeters?: number;
  readonly maxResolution?: number;
  readonly keepCenterX?: number;
  readonly keepCenterZ?: number;
  readonly keepHalfWidth?: number;
  readonly keepHalfDepth?: number;
}

export interface NavCellCoord {
  readonly col: number;
  readonly row: number;
}

export interface ArenaNavGrid {
  readonly cols: number;
  readonly rows: number;
  readonly width: number;
  readonly depth: number;
  readonly cellSizeX: number;
  readonly cellSizeZ: number;
  readonly revision: number;
  setDefenseSegments(segments: readonly NavDefenseSegment[]): void;
  rebuildFlowField(): void;
  sampleDirection(x: number, z: number): NavSampleResult;
  worldToCell(x: number, z: number): NavCellCoord;
  cellToWorld(col: number, row: number): Vec2XZ;
  isBlockedAt(x: number, z: number): boolean;
}

const DEFAULT_CELL_SIZE_METERS = 0.04;
const DEFAULT_MAX_RESOLUTION = 64;
const MIN_RESOLUTION = 8;
const DEFAULT_KEEP_HALF_EXTENT = 0.14;
const GOAL_BOUNDARY_EPSILON = 1e-6;
const DIST_TIE_EPSILON = 1e-6;

function clampInt(value: number, min: number, max: number): number {
  if (value <= min) return min;
  if (value >= max) return max;
  return value | 0;
}

function sanitizePositive(value: number | undefined, fallback: number, minValue: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minValue) {
    return fallback;
  }
  return value;
}

function sanitizeCoord(value: number | undefined, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return value;
}

export function createArenaNavGrid(config: NavGridConfig): ArenaNavGrid {
  const width = sanitizePositive(config.width, 1.0, 0.1);
  const depth = sanitizePositive(config.depth, 1.0, 0.1);
  const requestedCellSize = sanitizePositive(
    config.cellSizeMeters,
    DEFAULT_CELL_SIZE_METERS,
    0.005,
  );
  const maxResolution = Math.max(
    MIN_RESOLUTION,
    Math.floor(sanitizePositive(config.maxResolution, DEFAULT_MAX_RESOLUTION, MIN_RESOLUTION)),
  );

  const cols = Math.min(
    maxResolution,
    Math.max(MIN_RESOLUTION, Math.ceil(width / requestedCellSize)),
  );
  const rows = Math.min(
    maxResolution,
    Math.max(MIN_RESOLUTION, Math.ceil(depth / requestedCellSize)),
  );
  const totalCells = cols * rows;

  const cellSizeX = width / cols;
  const cellSizeZ = depth / rows;
  const originX = -width * 0.5;
  const originZ = -depth * 0.5;

  const stepX = cellSizeX;
  const stepZ = cellSizeZ;
  const stepDiag = Math.hypot(cellSizeX, cellSizeZ);
  const diagDirX = stepX / stepDiag;
  const diagDirZ = stepZ / stepDiag;

  const keepCenterX = sanitizeCoord(config.keepCenterX, 0);
  const keepCenterZ = sanitizeCoord(config.keepCenterZ, 0);
  const keepHalfWidth = sanitizePositive(config.keepHalfWidth, DEFAULT_KEEP_HALF_EXTENT, 0.01);
  const keepHalfDepth = sanitizePositive(config.keepHalfDepth, DEFAULT_KEEP_HALF_EXTENT, 0.01);

  const cellCost = new Float32Array(totalCells);
  const distField = new Float32Array(totalCells);
  const dirX = new Float32Array(totalCells);
  const dirZ = new Float32Array(totalCells);
  const nextCellGrid = new Int32Array(totalCells);
  const segmentIndexGrid = new Int32Array(totalCells);
  const segmentDistSq = new Float32Array(totalCells);
  const isGoalGrid = new Uint8Array(totalCells);
  const isWallGrid = new Uint8Array(totalCells);

  const heapCell = new Int32Array(totalCells);
  const heapDist = new Float32Array(totalCells);
  const heapPos = new Int32Array(totalCells);

  cellCost.fill(1);
  segmentIndexGrid.fill(-1);
  nextCellGrid.fill(-1);

  const activeSegmentIds: string[] = [];
  let revisionCount = 0;

  function worldToCell(x: number, z: number): NavCellCoord {
    const safeX = Number.isFinite(x) ? x : 0;
    const safeZ = Number.isFinite(z) ? z : 0;
    const col = clampInt(Math.floor((safeX - originX) / cellSizeX), 0, cols - 1);
    const row = clampInt(Math.floor((safeZ - originZ) / cellSizeZ), 0, rows - 1);
    return { col, row };
  }

  function cellToWorld(col: number, row: number): Vec2XZ {
    const safeCol = clampInt(Math.floor(col), 0, cols - 1);
    const safeRow = clampInt(Math.floor(row), 0, rows - 1);
    return {
      x: originX + (safeCol + 0.5) * cellSizeX,
      z: originZ + (safeRow + 0.5) * cellSizeZ,
    };
  }

  // Stamp Keep footprint cells as multi-source Dijkstra goals.
  let hasGoalCell = false;
  for (let r = 0; r < rows; r += 1) {
    const wz = originZ + (r + 0.5) * cellSizeZ;
    if (Math.abs(wz - keepCenterZ) > keepHalfDepth + GOAL_BOUNDARY_EPSILON) continue;
    const rowOffset = r * cols;
    for (let c = 0; c < cols; c += 1) {
      const wx = originX + (c + 0.5) * cellSizeX;
      if (Math.abs(wx - keepCenterX) <= keepHalfWidth + GOAL_BOUNDARY_EPSILON) {
        isGoalGrid[rowOffset + c] = 1;
        hasGoalCell = true;
      }
    }
  }
  if (!hasGoalCell) {
    const centerCell = worldToCell(keepCenterX, keepCenterZ);
    isGoalGrid[centerCell.row * cols + centerCell.col] = 1;
  }

  let heapSize = 0;

  function siftUp(startIdx: number, cell: number, dist: number): void {
    let idx = startIdx;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      const pDist = heapDist[parent] as number;
      if (dist >= pDist) break;
      const pCell = heapCell[parent] as number;
      heapCell[idx] = pCell;
      heapDist[idx] = pDist;
      heapPos[pCell] = idx;
      idx = parent;
    }
    heapCell[idx] = cell;
    heapDist[idx] = dist;
    heapPos[cell] = idx;
  }

  function siftDown(startIdx: number, cell: number, dist: number): void {
    let idx = startIdx;
    const half = heapSize >> 1;
    while (idx < half) {
      let child = (idx << 1) + 1;
      let cDist = heapDist[child] as number;
      const right = child + 1;
      if (right < heapSize) {
        const rDist = heapDist[right] as number;
        if (rDist < cDist) {
          child = right;
          cDist = rDist;
        }
      }
      if (dist <= cDist) break;
      const cCell = heapCell[child] as number;
      heapCell[idx] = cCell;
      heapDist[idx] = cDist;
      heapPos[cCell] = idx;
      idx = child;
    }
    heapCell[idx] = cell;
    heapDist[idx] = dist;
    heapPos[cell] = idx;
  }

  function relax(neighborIdx: number, currDist: number, stepLength: number): void {
    const candidateDist = currDist + stepLength * (cellCost[neighborIdx] as number);
    if (candidateDist >= (distField[neighborIdx] as number)) return;
    distField[neighborIdx] = candidateDist;
    const pos = heapPos[neighborIdx] as number;
    if (pos >= 0) {
      siftUp(pos, neighborIdx, candidateDist);
    } else {
      siftUp(heapSize, neighborIdx, candidateDist);
      heapSize += 1;
    }
  }

  function rebuildFlowField(): void {
    distField.fill(Infinity);
    heapPos.fill(-1);
    heapSize = 0;

    for (let i = 0; i < totalCells; i += 1) {
      if ((isGoalGrid[i] as number) === 1) {
        distField[i] = 0;
        heapCell[heapSize] = i;
        heapDist[heapSize] = 0;
        heapPos[i] = heapSize;
        heapSize += 1;
      }
    }

    const lastCol = cols - 1;
    const lastRow = rows - 1;

    while (heapSize > 0) {
      const curr = heapCell[0] as number;
      const currDist = heapDist[0] as number;
      heapPos[curr] = -1;
      heapSize -= 1;
      if (heapSize > 0) {
        siftDown(0, heapCell[heapSize] as number, heapDist[heapSize] as number);
      }

      const col = curr % cols;
      const row = (curr - col) / cols;

      const eastIdx = curr + 1;
      const westIdx = curr - 1;
      const southIdx = curr + cols;
      const northIdx = curr - cols;

      if (col > 0 && col < lastCol && row > 0 && row < lastRow) {
        const eastWall = (isWallGrid[eastIdx] as number) !== 0;
        const westWall = (isWallGrid[westIdx] as number) !== 0;
        const southWall = (isWallGrid[southIdx] as number) !== 0;
        const northWall = (isWallGrid[northIdx] as number) !== 0;

        relax(eastIdx, currDist, stepX);
        relax(westIdx, currDist, stepX);
        relax(southIdx, currDist, stepZ);
        relax(northIdx, currDist, stepZ);

        if (!(eastWall && southWall)) relax(southIdx + 1, currDist, stepDiag);
        if (!(eastWall && northWall)) relax(northIdx + 1, currDist, stepDiag);
        if (!(westWall && southWall)) relax(southIdx - 1, currDist, stepDiag);
        if (!(westWall && northWall)) relax(northIdx - 1, currDist, stepDiag);
        continue;
      }

      const hasEast = col < lastCol;
      const hasWest = col > 0;
      const hasSouth = row < lastRow;
      const hasNorth = row > 0;

      const eastWall = hasEast && (isWallGrid[eastIdx] as number) !== 0;
      const westWall = hasWest && (isWallGrid[westIdx] as number) !== 0;
      const southWall = hasSouth && (isWallGrid[southIdx] as number) !== 0;
      const northWall = hasNorth && (isWallGrid[northIdx] as number) !== 0;

      if (hasEast) relax(eastIdx, currDist, stepX);
      if (hasWest) relax(westIdx, currDist, stepX);
      if (hasSouth) relax(southIdx, currDist, stepZ);
      if (hasNorth) relax(northIdx, currDist, stepZ);

      // Diagonal transitions are blocked whenever both orthogonally adjacent cells are wall cells
      // so enemies cannot slip diagonally through corners or 8-connected diagonal walls.
      if (hasEast && hasSouth && !(eastWall && southWall)) {
        relax(southIdx + 1, currDist, stepDiag);
      }
      if (hasEast && hasNorth && !(eastWall && northWall)) {
        relax(northIdx + 1, currDist, stepDiag);
      }
      if (hasWest && hasSouth && !(westWall && southWall)) {
        relax(southIdx - 1, currDist, stepDiag);
      }
      if (hasWest && hasNorth && !(westWall && northWall)) {
        relax(northIdx - 1, currDist, stepDiag);
      }
    }

    // Pass 2: compute normalized flow vector pointing to each cell's lowest-distance valid neighbor.
    for (let row = 0; row < rows; row += 1) {
      const rowOffset = row * cols;
      const hasSouth = row < lastRow;
      const hasNorth = row > 0;
      const interiorRow = hasNorth && hasSouth;
      for (let col = 0; col < cols; col += 1) {
        const idx = rowOffset + col;
        if ((isGoalGrid[idx] as number) === 1) {
          dirX[idx] = 0;
          dirZ[idx] = 0;
          nextCellGrid[idx] = -1;
          continue;
        }

        let bestDist = (distField[idx] as number) - DIST_TIE_EPSILON;
        let bestNeighbor = -1;
        let bestDirX = 0;
        let bestDirZ = 0;

        const eastIdx = idx + 1;
        const westIdx = idx - 1;
        const southIdx = idx + cols;
        const northIdx = idx - cols;

        if (interiorRow && col > 0 && col < lastCol) {
          let d = distField[eastIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = eastIdx;
            bestDirX = 1;
            bestDirZ = 0;
          }
          d = distField[westIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = westIdx;
            bestDirX = -1;
            bestDirZ = 0;
          }
          d = distField[southIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = southIdx;
            bestDirX = 0;
            bestDirZ = 1;
          }
          d = distField[northIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = northIdx;
            bestDirX = 0;
            bestDirZ = -1;
          }

          const eastWall = (isWallGrid[eastIdx] as number) !== 0;
          const westWall = (isWallGrid[westIdx] as number) !== 0;
          const southWall = (isWallGrid[southIdx] as number) !== 0;
          const northWall = (isWallGrid[northIdx] as number) !== 0;

          if (!(eastWall && southWall)) {
            const nIdx = southIdx + 1;
            d = distField[nIdx] as number;
            if (d < bestDist) {
              bestDist = d - DIST_TIE_EPSILON;
              bestNeighbor = nIdx;
              bestDirX = diagDirX;
              bestDirZ = diagDirZ;
            }
          }
          if (!(eastWall && northWall)) {
            const nIdx = northIdx + 1;
            d = distField[nIdx] as number;
            if (d < bestDist) {
              bestDist = d - DIST_TIE_EPSILON;
              bestNeighbor = nIdx;
              bestDirX = diagDirX;
              bestDirZ = -diagDirZ;
            }
          }
          if (!(westWall && southWall)) {
            const nIdx = southIdx - 1;
            d = distField[nIdx] as number;
            if (d < bestDist) {
              bestDist = d - DIST_TIE_EPSILON;
              bestNeighbor = nIdx;
              bestDirX = -diagDirX;
              bestDirZ = diagDirZ;
            }
          }
          if (!(westWall && northWall)) {
            const nIdx = northIdx - 1;
            d = distField[nIdx] as number;
            if (d < bestDist) {
              bestDist = d - DIST_TIE_EPSILON;
              bestNeighbor = nIdx;
              bestDirX = -diagDirX;
              bestDirZ = -diagDirZ;
            }
          }

          dirX[idx] = bestDirX;
          dirZ[idx] = bestDirZ;
          nextCellGrid[idx] = bestNeighbor;
          continue;
        }

        const hasEast = col < lastCol;
        const hasWest = col > 0;

        const eastWall = hasEast && (isWallGrid[eastIdx] as number) !== 0;
        const westWall = hasWest && (isWallGrid[westIdx] as number) !== 0;
        const southWall = hasSouth && (isWallGrid[southIdx] as number) !== 0;
        const northWall = hasNorth && (isWallGrid[northIdx] as number) !== 0;

        if (hasEast) {
          const d = distField[eastIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = eastIdx;
            bestDirX = 1;
            bestDirZ = 0;
          }
        }
        if (hasWest) {
          const d = distField[westIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = westIdx;
            bestDirX = -1;
            bestDirZ = 0;
          }
        }
        if (hasSouth) {
          const d = distField[southIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = southIdx;
            bestDirX = 0;
            bestDirZ = 1;
          }
        }
        if (hasNorth) {
          const d = distField[northIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = northIdx;
            bestDirX = 0;
            bestDirZ = -1;
          }
        }

        if (hasEast && hasSouth && !(eastWall && southWall)) {
          const nIdx = southIdx + 1;
          const d = distField[nIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = nIdx;
            bestDirX = diagDirX;
            bestDirZ = diagDirZ;
          }
        }
        if (hasEast && hasNorth && !(eastWall && northWall)) {
          const nIdx = northIdx + 1;
          const d = distField[nIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = nIdx;
            bestDirX = diagDirX;
            bestDirZ = -diagDirZ;
          }
        }
        if (hasWest && hasSouth && !(westWall && southWall)) {
          const nIdx = southIdx - 1;
          const d = distField[nIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = nIdx;
            bestDirX = -diagDirX;
            bestDirZ = diagDirZ;
          }
        }
        if (hasWest && hasNorth && !(westWall && northWall)) {
          const nIdx = northIdx - 1;
          const d = distField[nIdx] as number;
          if (d < bestDist) {
            bestDist = d - DIST_TIE_EPSILON;
            bestNeighbor = nIdx;
            bestDirX = -diagDirX;
            bestDirZ = -diagDirZ;
          }
        }

        dirX[idx] = bestDirX;
        dirZ[idx] = bestDirZ;
        nextCellGrid[idx] = bestNeighbor;
      }
    }

    revisionCount += 1;
  }

  function stampSegmentCell(idx: number, segIdx: number, cost: number, distSq: number): void {
    if ((isGoalGrid[idx] ?? 0) === 1) return;
    const existingSeg = segmentIndexGrid[idx] ?? -1;
    if (existingSeg === -1) {
      cellCost[idx] = cost;
      segmentIndexGrid[idx] = segIdx;
      segmentDistSq[idx] = distSq;
      isWallGrid[idx] = 1;
      return;
    }
    const existingCost = cellCost[idx] ?? 1;
    const existingDistSq = segmentDistSq[idx] ?? Infinity;
    if (cost > existingCost || (cost === existingCost && distSq < existingDistSq)) {
      cellCost[idx] = cost;
      segmentIndexGrid[idx] = segIdx;
      segmentDistSq[idx] = distSq;
      isWallGrid[idx] = 1;
    }
  }

  function pointToSegmentDistSq(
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

  function clipSegmentToGrid(
    gx0: number,
    gz0: number,
    gx1: number,
    gz1: number,
  ): { readonly x0: number; readonly z0: number; readonly x1: number; readonly z1: number } | null {
    const maxGx = cols - 1e-6;
    const maxGz = rows - 1e-6;
    const dx = gx1 - gx0;
    const dz = gz1 - gz0;
    let t0 = 0;
    let t1 = 1;

    const clipEdge = (p: number, q: number): boolean => {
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

    if (
      !clipEdge(-dx, gx0) ||
      !clipEdge(dx, maxGx - gx0) ||
      !clipEdge(-dz, gz0) ||
      !clipEdge(dz, maxGz - gz0)
    ) {
      return null;
    }

    return {
      x0: gx0 + t0 * dx,
      z0: gz0 + t0 * dz,
      x1: gx0 + t1 * dx,
      z1: gz0 + t1 * dz,
    };
  }

  function setDefenseSegments(segments: readonly NavDefenseSegment[]): void {
    cellCost.fill(1);
    segmentIndexGrid.fill(-1);
    segmentDistSq.fill(Infinity);
    isWallGrid.fill(0);
    activeSegmentIds.length = 0;

    const minCellExtent = Math.min(cellSizeX, cellSizeZ);
    const maxCellExtent = Math.max(cellSizeX, cellSizeZ);
    const avgCellExtent = 0.5 * (cellSizeX + cellSizeZ);

    for (const segment of segments) {
      if (segment.breached) continue;

      const segIdx = activeSegmentIds.length;
      activeSegmentIds.push(segment.id);

      const cost = sanitizePositive(segment.traversalCost, 1, 1);
      const thickness = Math.max(
        0,
        Number.isFinite(segment.thicknessMeters) ? segment.thicknessMeters : 0,
      );

      const ax = sanitizeCoord(segment.startX, 0);
      const az = sanitizeCoord(segment.startZ, 0);
      const bx = sanitizeCoord(segment.endX, 0);
      const bz = sanitizeCoord(segment.endZ, 0);

      // Thin segments (<= 1.6x cell size, e.g. 0.04-0.06 m walls/fences) rasterize via a strict
      // 4-connected DDA centerline so traversal cost is invariant to sub-cell phase alignment.
      if (thickness <= 1.6 * minCellExtent) {
        const clipped = clipSegmentToGrid(
          (ax - originX) / cellSizeX,
          (az - originZ) / cellSizeZ,
          (bx - originX) / cellSizeX,
          (bz - originZ) / cellSizeZ,
        );
        if (!clipped) continue;

        let col = clampInt(Math.floor(clipped.x0), 0, cols - 1);
        let row = clampInt(Math.floor(clipped.z0), 0, rows - 1);
        const endCol = clampInt(Math.floor(clipped.x1), 0, cols - 1);
        const endRow = clampInt(Math.floor(clipped.z1), 0, rows - 1);

        const stepCol = endCol > col ? 1 : endCol < col ? -1 : 0;
        const stepRow = endRow > row ? 1 : endRow < row ? -1 : 0;

        const gdx = clipped.x1 - clipped.x0;
        const gdz = clipped.z1 - clipped.z0;
        const tDeltaX = stepCol !== 0 && Math.abs(gdx) > 1e-12 ? Math.abs(1 / gdx) : Infinity;
        const tDeltaZ = stepRow !== 0 && Math.abs(gdz) > 1e-12 ? Math.abs(1 / gdz) : Infinity;

        let tMaxX =
          stepCol > 0
            ? (col + 1 - clipped.x0) * tDeltaX
            : stepCol < 0
              ? (clipped.x0 - col) * tDeltaX
              : Infinity;
        let tMaxZ =
          stepRow > 0
            ? (row + 1 - clipped.z0) * tDeltaZ
            : stepRow < 0
              ? (clipped.z0 - row) * tDeltaZ
              : Infinity;

        const stampAt = (c: number, r: number): void => {
          const cx = originX + (c + 0.5) * cellSizeX;
          const cz = originZ + (r + 0.5) * cellSizeZ;
          stampSegmentCell(
            r * cols + c,
            segIdx,
            cost,
            pointToSegmentDistSq(cx, cz, ax, az, bx, bz),
          );
        };

        stampAt(col, row);
        const maxSteps = cols + rows + 4;
        for (let iter = 0; iter < maxSteps && (col !== endCol || row !== endRow); iter += 1) {
          if (Math.abs(tMaxX - tMaxZ) <= 1e-9 && col !== endCol && row !== endRow) {
            stampAt(col + stepCol, row);
            stampAt(col, row + stepRow);
            tMaxX += tDeltaX;
            tMaxZ += tDeltaZ;
            col += stepCol;
            row += stepRow;
            stampAt(col, row);
          } else if (tMaxX <= tMaxZ && col !== endCol) {
            tMaxX += tDeltaX;
            col += stepCol;
            stampAt(col, row);
          } else if (row !== endRow) {
            tMaxZ += tDeltaZ;
            row += stepRow;
            stampAt(col, row);
          } else if (col !== endCol) {
            tMaxX += tDeltaX;
            col += stepCol;
            stampAt(col, row);
          }
        }
        continue;
      }

      // Thick fortifications (> 1.6x cell size) cover their physical OBB thickness while scaling
      // per-cell cost by layer count so total crossing resistance remains ~traversalCost.
      const halfThick = thickness * 0.5;
      const approxLayers = Math.max(1, thickness / avgCellExtent);
      const perCellCost = Math.max(2, cost / approxLayers);
      const endOverhang = 0.25 * maxCellExtent;
      const padBound = halfThick + endOverhang;

      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);

      const minCol = clampInt(
        Math.floor((Math.min(ax, bx) - padBound - originX) / cellSizeX),
        0,
        cols - 1,
      );
      const maxCol = clampInt(
        Math.floor((Math.max(ax, bx) + padBound - originX) / cellSizeX),
        0,
        cols - 1,
      );
      const minRow = clampInt(
        Math.floor((Math.min(az, bz) - padBound - originZ) / cellSizeZ),
        0,
        rows - 1,
      );
      const maxRow = clampInt(
        Math.floor((Math.max(az, bz) + padBound - originZ) / cellSizeZ),
        0,
        rows - 1,
      );

      const ux = segLen > 1e-6 ? dx / segLen : 1;
      const uz = segLen > 1e-6 ? dz / segLen : 0;

      for (let r = minRow; r <= maxRow; r += 1) {
        const cz = originZ + (r + 0.5) * cellSizeZ;
        const rowOffset = r * cols;
        for (let c = minCol; c <= maxCol; c += 1) {
          const idx = rowOffset + c;
          const cx = originX + (c + 0.5) * cellSizeX;
          const relX = cx - ax;
          const relZ = cz - az;

          let distSq: number;
          if (segLen <= 1e-6) {
            distSq = relX * relX + relZ * relZ;
            if (distSq > halfThick * halfThick) continue;
          } else {
            const along = relX * ux + relZ * uz;
            const perp = Math.abs(-relX * uz + relZ * ux);
            if (perp > halfThick) continue;
            if (along < -endOverhang || along > segLen + endOverhang) continue;
            const clampedAlong = Math.min(segLen, Math.max(0, along));
            const ex = cx - (ax + ux * clampedAlong);
            const ez = cz - (az + uz * clampedAlong);
            distSq = ex * ex + ez * ez;
          }

          stampSegmentCell(idx, segIdx, perCellCost, distSq);
        }
      }
    }

    rebuildFlowField();
  }

  function sampleDirection(x: number, z: number): NavSampleResult {
    const { col, row } = worldToCell(x, z);
    const idx = row * cols + col;
    const inGoal = (isGoalGrid[idx] ?? 0) === 1;
    if (inGoal) {
      return {
        dirX: 0,
        dirZ: 0,
        distanceToGoal: 0,
        blockingSegmentId: null,
        inGoal: true,
      };
    }

    const currSegIdx = segmentIndexGrid[idx] ?? -1;
    let blockingSegmentId: string | null = null;
    if (currSegIdx >= 0) {
      blockingSegmentId = activeSegmentIds[currSegIdx] ?? null;
    } else {
      const nextIdx = nextCellGrid[idx] ?? -1;
      if (nextIdx >= 0) {
        const nextSegIdx = segmentIndexGrid[nextIdx] ?? -1;
        if (nextSegIdx >= 0) {
          blockingSegmentId = activeSegmentIds[nextSegIdx] ?? null;
        }
      }
    }

    return {
      dirX: dirX[idx] ?? 0,
      dirZ: dirZ[idx] ?? 0,
      distanceToGoal: distField[idx] ?? Infinity,
      blockingSegmentId,
      inGoal: false,
    };
  }

  function isBlockedAt(x: number, z: number): boolean {
    const { col, row } = worldToCell(x, z);
    const idx = row * cols + col;
    return (segmentIndexGrid[idx] ?? -1) >= 0;
  }

  // Build initial open flow field so callers can sample before placing defenses.
  rebuildFlowField();

  return {
    cols,
    rows,
    width,
    depth,
    cellSizeX,
    cellSizeZ,
    get revision() {
      return revisionCount;
    },
    setDefenseSegments,
    rebuildFlowField,
    sampleDirection,
    worldToCell,
    cellToWorld,
    isBlockedAt,
  };
}
