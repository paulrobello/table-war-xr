import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createArenaManager } from '../src/mr/arena-manager.ts';
import {
  buildArenaSpecFromDragCorners,
  buildArenaSpecFromThreeCorners,
  createFingertipTapDetector,
  createTableCalibrator,
  MAX_CUSTOM_TABLE_DEPTH,
  MAX_CUSTOM_TABLE_WIDTH,
} from '../src/mr/table-calibrator.ts';
import { createHudPanel } from '../src/xr/hud-panel.ts';
import { createPlacementGuide, formatPlacementStatusText } from '../src/xr/placement-guide.ts';

describe('MR Table Calibrator: 3-corner hand tap & controller drag square', () => {
  it('builds an exact elevated rectangular ArenaSurfaceSpec from 3 axis-aligned corners', () => {
    const c1 = new THREE.Vector3(-0.6, 0.78, -0.4);
    const c2 = new THREE.Vector3(0.6, 0.78, -0.4);
    const c3 = new THREE.Vector3(0.6, 0.78, -1.2);
    const viewer = { x: 0, z: 0.4 };

    const result = buildArenaSpecFromThreeCorners(c1, c2, c3, 0, viewer);
    expect(result.valid).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.spec.surfaceKind).toBe('table');
    expect(result.spec.elevated).toBe(true);
    expect(result.spec.elevationAboveFloor).toBeCloseTo(0.78, 4);
    expect(result.spec.width).toBeCloseTo(1.2, 4);
    expect(result.spec.depth).toBeCloseTo(0.8, 4);
    expect(result.spec.climbEdges).toHaveLength(4);

    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    result.spec.worldMatrix.decompose(pos, quat, scale);
    expect(pos.x).toBeCloseTo(0, 4);
    expect(pos.y).toBeCloseTo(0.78, 4);
    expect(pos.z).toBeCloseTo(-0.8, 4);

    // Every climb edge normal must point strictly outward from center
    for (const edge of result.spec.climbEdges) {
      const midX = (edge.start.x + edge.end.x) * 0.5;
      const midZ = (edge.start.z + edge.end.z) * 0.5;
      const dot = midX * edge.outwardNormal.x + midZ * edge.outwardNormal.z;
      expect(dot).toBeGreaterThan(0);
      expect(edge.dropHeight).toBeCloseTo(0.78, 4);
    }
  });

  it('aligns rotated tables at arbitrary yaw and faces +Z toward viewer regardless of tap order', () => {
    const yaw = (37 * Math.PI) / 180;
    const center = new THREE.Vector3(0.3, 0.82, -0.9);
    const mat = new THREE.Matrix4().makeRotationY(yaw).setPosition(center);
    const frontLeft = new THREE.Vector3(-0.55, 0, 0.35).applyMatrix4(mat);
    const frontRight = new THREE.Vector3(0.55, 0, 0.35).applyMatrix4(mat);
    const backRight = new THREE.Vector3(0.55, 0, -0.35).applyMatrix4(mat);
    const backLeft = new THREE.Vector3(-0.55, 0, -0.35).applyMatrix4(mat);
    const viewer = { x: 0.3, z: 0.5 };

    // Left -> Right -> Back
    const lr = buildArenaSpecFromThreeCorners(frontLeft, frontRight, backRight, 0, viewer);
    // Right -> Left -> Back (reverse order)
    const rl = buildArenaSpecFromThreeCorners(frontRight, frontLeft, backLeft, 0, viewer);

    for (const res of [lr, rl]) {
      expect(res.valid).toBe(true);
      expect(res.spec.width).toBeCloseTo(1.1, 3);
      expect(res.spec.depth).toBeCloseTo(0.7, 3);

      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      const scl = new THREE.Vector3();
      res.spec.worldMatrix.decompose(pos, quat, scl);
      expect(pos.distanceTo(center)).toBeLessThan(1e-3);

      // Local +Z world axis must point toward viewer
      const localZ = new THREE.Vector3(0, 0, 1).applyQuaternion(quat);
      const toViewer = new THREE.Vector3(viewer.x - pos.x, 0, viewer.z - pos.z).normalize();
      expect(localZ.dot(toViewer)).toBeGreaterThan(0.5);
    }
  });

  it('classifies floor-level corners as non-elevated floor and clamps oversized footprints', () => {
    const floorRes = buildArenaSpecFromThreeCorners(
      { x: -2.0, y: 0.04, z: 0 },
      { x: 2.0, y: 0.04, z: 0 },
      { x: 2.0, y: 0.04, z: -3.5 },
      0,
    );
    expect(floorRes.valid).toBe(true);
    expect(floorRes.spec.surfaceKind).toBe('floor');
    expect(floorRes.spec.elevated).toBe(false);
    expect(floorRes.spec.climbEdges).toHaveLength(0);
    expect(floorRes.spec.width).toBe(MAX_CUSTOM_TABLE_WIDTH);
    expect(floorRes.spec.depth).toBe(MAX_CUSTOM_TABLE_DEPTH);
  });

  it('builds a dragged square/rectangle aligned to yaw and flags undersized drags', () => {
    const yaw = Math.PI / 4;
    const ux = Math.cos(yaw);
    const uz = -Math.sin(yaw);
    const zx = Math.sin(yaw);
    const zz = Math.cos(yaw);

    const start = { x: 0, y: 0.75, z: -0.5 };
    const end = {
      x: start.x + ux * 1.0 - zx * 0.7,
      y: 0.75,
      z: start.z + uz * 1.0 - zz * 0.7,
    };

    const validRes = buildArenaSpecFromDragCorners(start, end, yaw, 0);
    expect(validRes.valid).toBe(true);
    expect(validRes.spec.width).toBeCloseTo(1.0, 4);
    expect(validRes.spec.depth).toBeCloseTo(0.7, 4);
    expect(validRes.spec.elevated).toBe(true);

    const smallRes = buildArenaSpecFromDragCorners(start, { x: 0.2, y: 0.75, z: -0.6 }, 0, 0);
    expect(smallRes.valid).toBe(false);
    expect(smallRes.reason).toBe('too_small');
  });

  it('detects physical fingertip taps on unscanned tables and suppresses false triggers', () => {
    const detector = createFingertipTapDetector();
    const palmDown = new THREE.Vector3(0, -0.92, 0);
    const palmUp = new THREE.Vector3(0, 0.9, 0);

    // Move finger briskly down toward table at y=0.76 then abruptly stop at y=0.76
    expect(
      detector.sample({
        tipPosition: { x: -0.4, y: 0.88, z: -0.5 },
        palmNormal: palmDown,
        pinchActive: false,
        fistActive: false,
        timeSeconds: 1.0,
        nearestSurfaceY: null,
      }),
    ).toBeNull();
    expect(
      detector.sample({
        tipPosition: { x: -0.4, y: 0.81, z: -0.5 },
        palmNormal: palmDown,
        pinchActive: false,
        fistActive: false,
        timeSeconds: 1.08,
        nearestSurfaceY: null,
      }),
    ).toBeNull();
    expect(
      detector.sample({
        tipPosition: { x: -0.4, y: 0.76, z: -0.5 },
        palmNormal: palmDown,
        pinchActive: false,
        fistActive: false,
        timeSeconds: 1.14,
        nearestSurfaceY: null,
      }),
    ).toBeNull();
    // Finger hits physical table and stops / rebounds slightly
    const tap1 = detector.sample({
      tipPosition: { x: -0.4, y: 0.764, z: -0.5 },
      palmNormal: palmDown,
      pinchActive: false,
      fistActive: false,
      timeSeconds: 1.2,
      nearestSurfaceY: null,
    });
    expect(tap1).not.toBeNull();
    expect(tap1?.x).toBeCloseTo(-0.4, 3);
    expect(tap1?.y).toBeCloseTo(0.764, 3);

    // Immediate bounce during cooldown must NOT double-trigger
    expect(
      detector.sample({
        tipPosition: { x: -0.4, y: 0.765, z: -0.5 },
        palmNormal: palmDown,
        pinchActive: false,
        fistActive: false,
        timeSeconds: 1.3,
        nearestSurfaceY: null,
      }),
    ).toBeNull();

    // Palm-up motion must NOT trigger
    detector.reset();
    detector.sample({
      tipPosition: { x: 0.4, y: 0.9, z: -0.5 },
      palmNormal: palmUp,
      pinchActive: false,
      fistActive: false,
      timeSeconds: 2.0,
      nearestSurfaceY: null,
    });
    detector.sample({
      tipPosition: { x: 0.4, y: 0.75, z: -0.5 },
      palmNormal: palmUp,
      pinchActive: false,
      fistActive: false,
      timeSeconds: 2.1,
      nearestSurfaceY: null,
    });
    expect(
      detector.sample({
        tipPosition: { x: 0.4, y: 0.755, z: -0.5 },
        palmNormal: palmUp,
        pinchActive: false,
        fistActive: false,
        timeSeconds: 2.16,
        nearestSurfaceY: null,
      }),
    ).toBeNull();
  });

  it('steps TableCalibrator through 3 corners, undo, and controller drag cleanly', () => {
    const cal = createTableCalibrator();
    expect(cal.phase).toBe('idle');

    // Corner 1
    const c1 = cal.addCorner({ x: -0.5, y: 0.8, z: -0.3 }, 0);
    expect(c1.accepted).toBe(true);
    expect(c1.cornerCount).toBe(1);
    expect(cal.phase).toBe('corner_1');

    // Too close Corner 2 rejected without losing Corner 1
    const badC2 = cal.addCorner({ x: -0.45, y: 0.8, z: -0.3 }, 0);
    expect(badC2.accepted).toBe(false);
    expect(badC2.reason).toBe('too_close');
    expect(cal.cornerCount).toBe(1);

    // Valid Corner 2
    const c2 = cal.addCorner({ x: 0.5, y: 0.8, z: -0.3 }, 0);
    expect(c2.accepted).toBe(true);
    expect(c2.cornerCount).toBe(2);
    expect(cal.phase).toBe('corner_2');

    // Undo drops back to 1 corner
    expect(cal.undoCorner()).toBe(true);
    expect(cal.cornerCount).toBe(1);
    cal.addCorner({ x: 0.5, y: 0.8, z: -0.3 }, 0);

    // Hover updates live preview rectangle before Corner 3
    const hover = cal.updateHover({ x: 0.5, y: 0.8, z: -1.0 }, 0);
    expect(hover.hasRectangle).toBe(true);
    expect(hover.valid).toBe(true);
    expect(hover.rawWidth).toBeCloseTo(1.0, 3);
    expect(hover.rawDepth).toBeCloseTo(0.7, 3);

    // Corner 3 completes and produces final spec
    const c3 = cal.addCorner({ x: 0.5, y: 0.8, z: -1.0 }, 0);
    expect(c3.completed).toBe(true);
    expect(c3.spec?.width).toBeCloseTo(1.0, 3);
    expect(c3.spec?.depth).toBeCloseTo(0.7, 3);
    expect(cal.phase).toBe('idle');

    // Quick click (< 14cm movement) is NOT treated as drag
    cal.beginDrag({ x: -0.4, y: 0.78, z: -0.4 }, 0);
    cal.updateDrag({ x: -0.36, y: 0.78, z: -0.42 });
    const clickOut = cal.endDrag(0);
    expect(clickOut.wasDrag).toBe(false);
    expect(clickOut.completed).toBe(false);

    // Full controller drag (>= 45x40cm) completes with custom spec
    cal.beginDrag({ x: -0.5, y: 0.78, z: -0.3 }, 0);
    cal.updateDrag({ x: 0.5, y: 0.78, z: -1.1 }, 0.1);
    expect(cal.phase).toBe('dragging');
    const dragOut = cal.endDrag(0);
    expect(dragOut.wasDrag).toBe(true);
    expect(dragOut.completed).toBe(true);
    expect(dragOut.spec).not.toBeNull();
  });

  it('integrates custom calibration visuals and persistent spec locking in ArenaManager', async () => {
    const scene = new THREE.Scene();
    const savedSpecs = new Map<string, ReturnType<typeof buildArenaSpecFromThreeCorners>['spec']>();
    const manager = createArenaManager(scene, {
      specStorage: {
        load: (uuid) => savedSpecs.get(uuid) ?? null,
        save: (uuid, spec) => {
          savedSpecs.set(uuid, spec);
        },
      },
    });

    await manager.enterMode('mr', null);
    expect(manager.state).toBe('scanning');

    manager.setPlacementMode('corners');
    expect(manager.placementMode).toBe('corners');

    const r1 = manager.addCalibrationCorner(new THREE.Vector3(-0.6, 0.8, -0.35));
    expect(r1.accepted).toBe(true);
    const r2 = manager.addCalibrationCorner(new THREE.Vector3(0.6, 0.8, -0.35));
    expect(r2.accepted).toBe(true);

    // Preview custom rectangle becomes visible while aiming Corner 3
    manager.setDirectCursor(new THREE.Vector3(0.6, 0.8, -1.15));
    const r3 = manager.addCalibrationCorner(new THREE.Vector3(0.6, 0.8, -1.15));
    expect(r3.completed).toBe(true);
    expect(r3.spec).not.toBeNull();

    const locked = await manager.confirmPlacement(null, null, r3.spec ?? undefined);
    expect(locked).not.toBeNull();
    expect(manager.state).toBe('placed');
    expect(locked?.width).toBeCloseTo(1.2, 3);
    expect(locked?.depth).toBeCloseTo(0.8, 3);
    expect(locked?.elevated).toBe(true);

    manager.dispose();
  });

  it('formats PlacementGuide prompts and handles button press + HUD Define Table trigger', () => {
    const onToggle = vi.fn();
    const onReset = vi.fn();
    const onConfirm = vi.fn();
    const guide = createPlacementGuide({
      onToggleCornersMode: onToggle,
      onResetCorners: onReset,
      onQuickConfirm: onConfirm,
    });

    const cal = createTableCalibrator();
    expect(
      formatPlacementStatusText({
        preview: cal.getPreview(),
        inputKind: 'hand',
        hasScannedSurface: true,
      }),
    ).toContain('Tap 3 table corners');

    expect(
      formatPlacementStatusText({
        preview: cal.getPreview(),
        inputKind: 'controller',
        hasScannedSurface: false,
      }),
    ).toContain('Hold Trigger & drag square');

    guide.setVisible(true);
    guide.setState({
      preview: cal.getPreview(),
      inputKind: 'controller',
      hasScannedSurface: false,
    });
    expect(guide.pressControl('placement-guide-toggle_corners')).toBe(true);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // Reset hidden while 0 corners placed
    expect(guide.pressControl('placement-guide-reset_corners')).toBe(false);
    expect(guide.pressControl('placement-guide-quick_confirm')).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    cal.addCorner({ x: 0, y: 0.8, z: -0.5 }, 0);
    guide.setState({
      preview: cal.getPreview(),
      inputKind: 'hand',
      hasScannedSurface: false,
    });
    expect(guide.pressControl('placement-guide-reset_corners')).toBe(true);
    expect(onReset).toHaveBeenCalledTimes(1);

    // Direct fingertip poke activates quick_confirm cell
    guide.setPose({ x: 0, y: 1.3, z: -0.8 });
    const confirmCell = guide.panel.root.getObjectByName(
      'placement-guide-quick_confirm',
    ) as THREE.Mesh;
    const cellWorld = new THREE.Vector3();
    confirmCell.getWorldPosition(cellWorld);
    expect(guide.checkFingertipPoke(cellWorld, 10.0)).toBe(true);
    expect(onConfirm).toHaveBeenCalledTimes(2);

    guide.dispose();

    const onDefineTable = vi.fn();
    const hud = createHudPanel({ onDefineTableRequested: onDefineTable });
    expect(hud.pressControl('hud-define_table')).toBe(true);
    expect(onDefineTable).toHaveBeenCalledTimes(1);
    hud.dispose();
  });
});
