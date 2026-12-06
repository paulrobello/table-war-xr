import type { ArenaSurfaceSpec } from '@par/xr-workspace';
import * as THREE from 'three';

export type ArenaPlacementMode = 'auto' | 'corners';
export type CalibrationPhase = 'idle' | 'corner_1' | 'corner_2' | 'dragging';

export const MIN_CUSTOM_TABLE_WIDTH = 0.45;
export const MIN_CUSTOM_TABLE_DEPTH = 0.4;
export const MAX_CUSTOM_TABLE_WIDTH = 2.6;
export const MAX_CUSTOM_TABLE_DEPTH = 2.6;
export const MIN_CORNER_SEPARATION = 0.2;
export const DRAG_ACTIVATE_DISTANCE = 0.14;
export const CUSTOM_ELEVATED_THRESHOLD_METERS = 0.25;

export interface Vec3Like {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Vec2XZLike {
  readonly x: number;
  readonly z: number;
}

export interface CustomTableResult {
  readonly spec: ArenaSurfaceSpec;
  readonly rawWidth: number;
  readonly rawDepth: number;
  readonly valid: boolean;
  readonly reason: 'too_small' | null;
}

export interface CalibrationPreviewState {
  readonly mode: ArenaPlacementMode;
  readonly phase: CalibrationPhase;
  readonly corners: readonly THREE.Vector3[];
  readonly hasRectangle: boolean;
  readonly center: THREE.Vector3;
  readonly yawRadians: number;
  readonly width: number;
  readonly depth: number;
  readonly rawWidth: number;
  readonly rawDepth: number;
  readonly valid: boolean;
  readonly edgeLength: number;
  readonly dragActive: boolean;
  readonly dragStart: THREE.Vector3 | null;
  readonly statusMessage: string | null;
}

export interface AddCornerOutcome {
  readonly accepted: boolean;
  readonly completed: boolean;
  readonly cornerCount: number;
  readonly spec: ArenaSurfaceSpec | null;
  readonly reason: 'too_close' | 'too_small' | null;
}

export interface EndDragOutcome {
  readonly wasDrag: boolean;
  readonly completed: boolean;
  readonly spec: ArenaSurfaceSpec | null;
  readonly reason: 'too_small' | null;
}

export interface FingertipTapSample {
  readonly tipPosition: Vec3Like;
  readonly palmNormal: Vec3Like;
  readonly pinchActive: boolean;
  readonly fistActive: boolean;
  readonly timeSeconds: number;
  readonly nearestSurfaceY: number | null;
  readonly lastCorner?: Vec3Like | null;
}

export interface FingertipTapDetector {
  reset(): void;
  sample(input: FingertipTapSample): THREE.Vector3 | null;
}

export interface TableCalibrator {
  readonly mode: ArenaPlacementMode;
  readonly phase: CalibrationPhase;
  readonly cornerCount: number;
  readonly dragPending: boolean;
  readonly dragActive: boolean;
  readonly anchorPlaneY: number | null;
  setMode(mode: ArenaPlacementMode): void;
  reset(): void;
  undoCorner(): boolean;
  addCorner(point: Vec3Like, floorY: number, viewerPosition?: Vec2XZLike | null): AddCornerOutcome;
  beginDrag(point: Vec3Like, yawRadians: number): void;
  updateDrag(point: Vec3Like, yawDeltaRadians?: number): void;
  endDrag(floorY: number): EndDragOutcome;
  updateHover(
    cursor: Vec3Like | null,
    floorY: number,
    viewerPosition?: Vec2XZLike | null,
  ): CalibrationPreviewState;
  getPreview(): CalibrationPreviewState;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildRectangularArenaSpec(
  centerX: number,
  surfaceY: number,
  centerZ: number,
  yawRadians: number,
  rawWidth: number,
  rawDepth: number,
  floorY: number,
): CustomTableResult {
  const safeRawWidth = Number.isFinite(rawWidth) ? Math.max(0, rawWidth) : 0;
  const safeRawDepth = Number.isFinite(rawDepth) ? Math.max(0, rawDepth) : 0;
  const valid = safeRawWidth >= MIN_CUSTOM_TABLE_WIDTH && safeRawDepth >= MIN_CUSTOM_TABLE_DEPTH;
  const width = clamp(safeRawWidth, MIN_CUSTOM_TABLE_WIDTH, MAX_CUSTOM_TABLE_WIDTH);
  const depth = clamp(safeRawDepth, MIN_CUSTOM_TABLE_DEPTH, MAX_CUSTOM_TABLE_DEPTH);

  const hw = width * 0.5;
  const hd = depth * 0.5;
  const polygonXZ = [
    { x: -hw, z: -hd },
    { x: hw, z: -hd },
    { x: hw, z: hd },
    { x: -hw, z: hd },
  ];

  const elevationAboveFloor = Math.max(0, surfaceY - floorY);
  const elevated = elevationAboveFloor > CUSTOM_ELEVATED_THRESHOLD_METERS;
  const climbEdges: ArenaSurfaceSpec['climbEdges'][number][] = elevated
    ? polygonXZ.map((a, idx) => {
        const b = polygonXZ[(idx + 1) % polygonXZ.length];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const length = Math.hypot(dx, dz);
        return {
          id: `edge-${idx}`,
          start: new THREE.Vector3(a.x, 0, a.z),
          end: new THREE.Vector3(b.x, 0, b.z),
          outwardNormal: new THREE.Vector3(dz / length, 0, -dx / length),
          length,
          dropHeight: elevationAboveFloor,
        };
      })
    : [];

  const worldMatrix = new THREE.Matrix4()
    .makeRotationY(yawRadians)
    .setPosition(centerX, surfaceY, centerZ);

  return {
    spec: {
      surfaceKind: elevated ? 'table' : 'floor',
      worldMatrix,
      width,
      depth,
      polygonXZ,
      elevated,
      elevationAboveFloor,
      climbEdges,
    },
    rawWidth: safeRawWidth,
    rawDepth: safeRawDepth,
    valid,
    reason: valid ? null : 'too_small',
  };
}

/**
 * Builds an exact oriented rectangular arena surface from 3 tapped world corners:
 * `c1 -> c2` defines the first edge (width + yaw), and `c3` projects perpendicularly
 * from that edge to establish depth. The surface height averages all 3 corners.
 */
export function buildArenaSpecFromThreeCorners(
  c1: Vec3Like,
  c2: Vec3Like,
  c3: Vec3Like,
  floorY: number,
  viewerPosition?: Vec2XZLike | null,
): CustomTableResult {
  const edgeX = c2.x - c1.x;
  const edgeZ = c2.z - c1.z;
  const rawWidth = Math.hypot(edgeX, edgeZ);
  let ux = rawWidth > 1e-5 ? edgeX / rawWidth : 1;
  let uz = rawWidth > 1e-5 ? edgeZ / rawWidth : 0;

  // In Three.js right-handed Y-up space, makeRotationY(yaw) maps +X -> (ux, 0, uz)
  // and +Z -> (-uz, 0, ux).
  let zx = -uz;
  let zz = ux;

  const rel3X = c3.x - c1.x;
  const rel3Z = c3.z - c1.z;
  const signedDepth = rel3X * zx + rel3Z * zz;
  const rawDepth = Math.abs(signedDepth);

  const centerX = c1.x + ux * (rawWidth * 0.5) + zx * (signedDepth * 0.5);
  const centerZ = c1.z + uz * (rawWidth * 0.5) + zz * (signedDepth * 0.5);
  const surfaceY = (c1.y + c2.y + c3.y) / 3;

  // Orient +Z (player side for Seated Mode and forward portals) toward the player.
  if (viewerPosition) {
    const toViewerX = viewerPosition.x - centerX;
    const toViewerZ = viewerPosition.z - centerZ;
    if (toViewerX * zx + toViewerZ * zz < 0) {
      ux = -ux;
      uz = -uz;
      zx = -zx;
      zz = -zz;
    }
  } else if (signedDepth > 0) {
    // Default convention: c1 -> c2 is the player's front edge (+Z), c3 extends into -Z.
    ux = -ux;
    uz = -uz;
    zx = -zx;
    zz = -zz;
  }

  const yawRadians = Math.atan2(-uz, ux);
  return buildRectangularArenaSpec(
    centerX,
    surfaceY,
    centerZ,
    yawRadians,
    rawWidth,
    rawDepth,
    floorY,
  );
}

/**
 * Builds an oriented rectangular arena surface from two diagonally dragged corners
 * (`startCorner` and `endCorner`) aligned to `yawRadians`.
 */
export function buildArenaSpecFromDragCorners(
  startCorner: Vec3Like,
  endCorner: Vec3Like,
  yawRadians: number,
  floorY: number,
): CustomTableResult {
  const ux = Math.cos(yawRadians);
  const uz = -Math.sin(yawRadians);
  const zx = Math.sin(yawRadians);
  const zz = Math.cos(yawRadians);

  const dx = endCorner.x - startCorner.x;
  const dz = endCorner.z - startCorner.z;
  const rawWidth = Math.abs(dx * ux + dz * uz);
  const rawDepth = Math.abs(dx * zx + dz * zz);

  const centerX = (startCorner.x + endCorner.x) * 0.5;
  const centerZ = (startCorner.z + endCorner.z) * 0.5;
  const surfaceY = startCorner.y;

  return buildRectangularArenaSpec(
    centerX,
    surfaceY,
    centerZ,
    yawRadians,
    rawWidth,
    rawDepth,
    floorY,
  );
}

/**
 * Detects intentional physical fingertip taps on a table surface using optical hand
 * tracking alone (no pinch required): triggers on a downward poke + abrupt stop/rebound
 * against a real table, or a crisp downward contact with a scanned horizontal surface.
 */
export function createFingertipTapDetector(): FingertipTapDetector {
  const TAP_COOLDOWN_SEC = 0.42;
  const PEAK_WINDOW_SEC = 0.2;
  const MIN_DOWN_SPEED = 0.22;
  const STOP_VY_THRESHOLD = -0.05;
  const MAX_HORIZ_SPEED_AT_TAP = 0.42;
  const SURFACE_SNAP_BAND_M = 0.035;

  let hasPrev = false;
  let prevX = 0;
  let prevY = 0;
  let prevZ = 0;
  let prevTime = 0;
  let peakDownSpeed = 0;
  let peakDownTime = -Infinity;
  let lastTapTime = -Infinity;
  const outTapPoint = new THREE.Vector3();

  return {
    reset(): void {
      hasPrev = false;
      peakDownSpeed = 0;
      peakDownTime = -Infinity;
      lastTapTime = -Infinity;
    },

    sample(input: FingertipTapSample): THREE.Vector3 | null {
      const { tipPosition, palmNormal, pinchActive, fistActive, timeSeconds, nearestSurfaceY } =
        input;
      if (
        !Number.isFinite(tipPosition.x) ||
        !Number.isFinite(tipPosition.y) ||
        !Number.isFinite(tipPosition.z) ||
        !Number.isFinite(timeSeconds)
      ) {
        return null;
      }

      if (!hasPrev) {
        prevX = tipPosition.x;
        prevY = tipPosition.y;
        prevZ = tipPosition.z;
        prevTime = timeSeconds;
        hasPrev = true;
        return null;
      }

      const dt = timeSeconds - prevTime;
      if (dt <= 1e-4) {
        return null;
      }
      if (dt > 0.25) {
        prevX = tipPosition.x;
        prevY = tipPosition.y;
        prevZ = tipPosition.z;
        prevTime = timeSeconds;
        peakDownSpeed = 0;
        return null;
      }

      const vx = (tipPosition.x - prevX) / dt;
      const vy = (tipPosition.y - prevY) / dt;
      const vz = (tipPosition.z - prevZ) / dt;
      const horizSpeed = Math.hypot(vx, vz);

      const prevYBeforeUpdate = prevY;
      prevX = tipPosition.x;
      prevY = tipPosition.y;
      prevZ = tipPosition.z;
      prevTime = timeSeconds;

      // Require an open palm-down tapping posture so gestures like pinch/fist never misfire.
      const tappingPosture = !pinchActive && !fistActive && palmNormal.y < -0.2;
      if (!tappingPosture) {
        peakDownSpeed = 0;
        return null;
      }

      if (-vy > peakDownSpeed || timeSeconds - peakDownTime > PEAK_WINDOW_SEC) {
        if (-vy >= MIN_DOWN_SPEED) {
          peakDownSpeed = -vy;
          peakDownTime = timeSeconds;
        } else if (timeSeconds - peakDownTime > PEAK_WINDOW_SEC) {
          peakDownSpeed = 0;
        }
      }

      if (timeSeconds - lastTapTime < TAP_COOLDOWN_SEC) {
        return null;
      }

      const decelTap =
        peakDownSpeed >= MIN_DOWN_SPEED &&
        timeSeconds - peakDownTime <= PEAK_WINDOW_SEC &&
        vy >= STOP_VY_THRESHOLD &&
        horizSpeed <= MAX_HORIZ_SPEED_AT_TAP;

      const scannedTouchTap =
        nearestSurfaceY !== null &&
        prevYBeforeUpdate > nearestSurfaceY + 0.012 &&
        tipPosition.y <= nearestSurfaceY + 0.018 &&
        vy < -0.06 &&
        horizSpeed <= MAX_HORIZ_SPEED_AT_TAP;

      if (!decelTap && !scannedTouchTap) {
        return null;
      }

      if (input.lastCorner) {
        const sep = Math.hypot(
          tipPosition.x - input.lastCorner.x,
          tipPosition.z - input.lastCorner.z,
        );
        if (sep < MIN_CORNER_SEPARATION) {
          return null;
        }
      }

      const tapY =
        nearestSurfaceY !== null && Math.abs(tipPosition.y - nearestSurfaceY) <= SURFACE_SNAP_BAND_M
          ? nearestSurfaceY
          : tipPosition.y;

      peakDownSpeed = 0;
      lastTapTime = timeSeconds;
      outTapPoint.set(tipPosition.x, tapY, tipPosition.z);
      return outTapPoint;
    },
  };
}

export function createTableCalibrator(): TableCalibrator {
  let mode: ArenaPlacementMode = 'auto';
  const corners: THREE.Vector3[] = [];
  let dragPending = false;
  let dragActive = false;
  const dragStart = new THREE.Vector3();
  const dragEnd = new THREE.Vector3();
  let dragYaw = 0;
  let transientMessage: string | null = null;

  const previewCenter = new THREE.Vector3();
  let previewHasRect = false;
  let previewYaw = 0;
  let previewWidth = 0;
  let previewDepth = 0;
  let previewRawWidth = 0;
  let previewRawDepth = 0;
  let previewValid = false;
  let previewEdgeLength = 0;

  function computePhase(): CalibrationPhase {
    if (dragActive) return 'dragging';
    if (corners.length === 1) return 'corner_1';
    if (corners.length >= 2) return 'corner_2';
    return 'idle';
  }

  function clearPreviewGeometry(): void {
    previewHasRect = false;
    previewWidth = 0;
    previewDepth = 0;
    previewRawWidth = 0;
    previewRawDepth = 0;
    previewValid = false;
    previewEdgeLength = 0;
  }

  function snapshot(): CalibrationPreviewState {
    return {
      mode,
      phase: computePhase(),
      corners,
      hasRectangle: previewHasRect,
      center: previewCenter,
      yawRadians: previewYaw,
      width: previewWidth,
      depth: previewDepth,
      rawWidth: previewRawWidth,
      rawDepth: previewRawDepth,
      valid: previewValid,
      edgeLength: previewEdgeLength,
      dragActive,
      dragStart: dragActive ? dragStart : null,
      statusMessage: transientMessage,
    };
  }

  return {
    get mode(): ArenaPlacementMode {
      return mode;
    },
    get phase(): CalibrationPhase {
      return computePhase();
    },
    get cornerCount(): number {
      return corners.length;
    },
    get dragPending(): boolean {
      return dragPending;
    },
    get dragActive(): boolean {
      return dragActive;
    },
    get anchorPlaneY(): number | null {
      if (dragPending || dragActive) return dragStart.y;
      if (corners.length === 1) return corners[0].y;
      if (corners.length >= 2) return (corners[0].y + corners[1].y) * 0.5;
      return null;
    },

    setMode(nextMode: ArenaPlacementMode): void {
      if (mode === nextMode) return;
      mode = nextMode;
      dragPending = false;
      dragActive = false;
      transientMessage = null;
      if (nextMode === 'auto' && corners.length === 0) {
        clearPreviewGeometry();
      }
    },

    reset(): void {
      corners.length = 0;
      dragPending = false;
      dragActive = false;
      transientMessage = null;
      clearPreviewGeometry();
    },

    undoCorner(): boolean {
      transientMessage = null;
      if (dragActive || dragPending) {
        dragActive = false;
        dragPending = false;
        clearPreviewGeometry();
        return true;
      }
      if (corners.length > 0) {
        corners.pop();
        clearPreviewGeometry();
        return true;
      }
      return false;
    },

    addCorner(
      point: Vec3Like,
      floorY: number,
      viewerPosition?: Vec2XZLike | null,
    ): AddCornerOutcome {
      dragPending = false;
      dragActive = false;
      transientMessage = null;

      if (corners.length === 0) {
        corners.push(new THREE.Vector3(point.x, point.y, point.z));
        clearPreviewGeometry();
        return { accepted: true, completed: false, cornerCount: 1, spec: null, reason: null };
      }

      if (corners.length === 1) {
        const dist = Math.hypot(point.x - corners[0].x, point.z - corners[0].z);
        if (dist < MIN_CORNER_SEPARATION) {
          transientMessage = 'Tap Corner 2 further away';
          return {
            accepted: false,
            completed: false,
            cornerCount: 1,
            spec: null,
            reason: 'too_close',
          };
        }
        if (dist < MIN_CUSTOM_TABLE_WIDTH) {
          transientMessage = `Edge too short (${dist.toFixed(2)} m, min ${MIN_CUSTOM_TABLE_WIDTH.toFixed(2)} m)`;
          return {
            accepted: false,
            completed: false,
            cornerCount: 1,
            spec: null,
            reason: 'too_small',
          };
        }
        corners.push(new THREE.Vector3(point.x, point.y, point.z));
        previewEdgeLength = dist;
        return { accepted: true, completed: false, cornerCount: 2, spec: null, reason: null };
      }

      const result = buildArenaSpecFromThreeCorners(
        corners[0],
        corners[1],
        point,
        floorY,
        viewerPosition,
      );
      if (!result.valid) {
        transientMessage = `Tap further back (${result.rawDepth.toFixed(2)} m, min ${MIN_CUSTOM_TABLE_DEPTH.toFixed(2)} m)`;
        return {
          accepted: false,
          completed: false,
          cornerCount: corners.length,
          spec: null,
          reason: 'too_small',
        };
      }

      corners.length = 0;
      clearPreviewGeometry();
      return {
        accepted: true,
        completed: true,
        cornerCount: 0,
        spec: result.spec,
        reason: null,
      };
    },

    beginDrag(point: Vec3Like, yawRadians: number): void {
      dragStart.set(point.x, point.y, point.z);
      dragEnd.copy(dragStart);
      dragYaw = Number.isFinite(yawRadians) ? yawRadians : 0;
      dragPending = true;
      dragActive = false;
      transientMessage = null;
    },

    updateDrag(point: Vec3Like, yawDeltaRadians = 0): void {
      if (!dragPending) return;
      if (Number.isFinite(yawDeltaRadians) && yawDeltaRadians !== 0) {
        dragYaw += yawDeltaRadians;
      }
      dragEnd.set(point.x, dragStart.y, point.z);
      const dist = Math.hypot(dragEnd.x - dragStart.x, dragEnd.z - dragStart.z);
      if (!dragActive && dist >= DRAG_ACTIVATE_DISTANCE) {
        dragActive = true;
      }
      if (dragActive) {
        const result = buildArenaSpecFromDragCorners(dragStart, dragEnd, dragYaw, 0);
        previewHasRect = true;
        previewCenter.set(
          (dragStart.x + dragEnd.x) * 0.5,
          dragStart.y,
          (dragStart.z + dragEnd.z) * 0.5,
        );
        previewYaw = dragYaw;
        previewWidth = Math.min(MAX_CUSTOM_TABLE_WIDTH, Math.max(0.04, result.rawWidth));
        previewDepth = Math.min(MAX_CUSTOM_TABLE_DEPTH, Math.max(0.04, result.rawDepth));
        previewRawWidth = result.rawWidth;
        previewRawDepth = result.rawDepth;
        previewValid = result.valid;
        previewEdgeLength = dist;
      }
    },

    endDrag(floorY: number): EndDragOutcome {
      const wasActive = dragActive;
      dragPending = false;
      dragActive = false;

      if (!wasActive) {
        clearPreviewGeometry();
        return { wasDrag: false, completed: false, spec: null, reason: null };
      }

      const result = buildArenaSpecFromDragCorners(dragStart, dragEnd, dragYaw, floorY);
      clearPreviewGeometry();
      if (!result.valid) {
        transientMessage = `Drag wider (${result.rawWidth.toFixed(2)} × ${result.rawDepth.toFixed(2)} m, min ${MIN_CUSTOM_TABLE_WIDTH.toFixed(2)} × ${MIN_CUSTOM_TABLE_DEPTH.toFixed(2)} m)`;
        return { wasDrag: true, completed: false, spec: null, reason: 'too_small' };
      }

      transientMessage = null;
      return { wasDrag: true, completed: true, spec: result.spec, reason: null };
    },

    updateHover(
      cursor: Vec3Like | null,
      floorY: number,
      viewerPosition?: Vec2XZLike | null,
    ): CalibrationPreviewState {
      if (dragActive) {
        return snapshot();
      }
      if (!cursor) {
        if (corners.length < 2) {
          previewHasRect = false;
        }
        return snapshot();
      }

      if (corners.length === 1) {
        previewHasRect = false;
        previewEdgeLength = Math.hypot(cursor.x - corners[0].x, cursor.z - corners[0].z);
        previewValid = previewEdgeLength >= MIN_CUSTOM_TABLE_WIDTH;
        return snapshot();
      }

      if (corners.length >= 2) {
        const result = buildArenaSpecFromThreeCorners(
          corners[0],
          corners[1],
          cursor,
          floorY,
          viewerPosition,
        );
        previewHasRect = true;
        result.spec.worldMatrix.decompose(previewCenter, _tmpQuat, _tmpScale);
        _tmpEuler.setFromQuaternion(_tmpQuat, 'YXZ');
        previewYaw = _tmpEuler.y;
        previewWidth = Math.min(MAX_CUSTOM_TABLE_WIDTH, Math.max(0.05, result.rawWidth));
        previewDepth = Math.min(MAX_CUSTOM_TABLE_DEPTH, Math.max(0.05, result.rawDepth));
        previewRawWidth = result.rawWidth;
        previewRawDepth = result.rawDepth;
        previewValid = result.valid;
        previewEdgeLength = Math.hypot(corners[1].x - corners[0].x, corners[1].z - corners[0].z);
        return snapshot();
      }

      clearPreviewGeometry();
      return snapshot();
    },

    getPreview(): CalibrationPreviewState {
      return snapshot();
    },
  };
}

const _tmpQuat = new THREE.Quaternion();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
