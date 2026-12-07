import {
  CachedTextBatch,
  createMenuPanel,
  keepAbove,
  type MenuPanel,
  type MenuRow,
  OVERLAY_RENDER_ORDER,
} from '@par/xr-workspace';
import * as THREE from 'three';
import type { Text, TroikaTextMaterial } from 'troika-three-text';
import type { ArenaPlacementMode, CalibrationPreviewState } from '../mr/table-calibrator.ts';
import type { InputSourceKind } from './input-rig.ts';

export interface PlacementGuideState {
  readonly mode?: 'mr' | 'vr';
  readonly preview: CalibrationPreviewState;
  readonly inputKind: InputSourceKind;
  readonly hasScannedSurface: boolean;
  readonly tableHeightMeters?: number;
  readonly tableDistanceMeters?: number;
}

export interface PlacementGuideOptions {
  readonly onToggleCornersMode?: () => void;
  readonly onResetCorners?: () => void;
  readonly onQuickConfirm?: () => void;
  readonly onAdjustHeight?: (deltaMeters: number) => void;
  readonly onAdjustDistance?: (deltaMeters: number) => void;
  readonly onSnapToFloor?: () => void;
  readonly renderOrder?: number;
  readonly name?: string;
}

export interface PlacementGuide {
  readonly root: THREE.Group;
  readonly panel: MenuPanel;
  setState(next: PlacementGuideState): void;
  setPose(
    position: THREE.Vector3 | { readonly x: number; readonly y: number; readonly z: number },
    quaternion?:
      | THREE.Quaternion
      | { readonly x: number; readonly y: number; readonly z: number; readonly w: number },
  ): void;
  setVisible(visible: boolean): void;
  checkFingertipPoke(tipWorld: THREE.Vector3, timeSeconds: number): boolean;
  pressControl(controlId: string): boolean;
  dispose(): void;
}

const HIDDEN_TEXT_LAYER = 31;
const ZERO_MATRIX = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
const POKE_COOLDOWN_SEC = 0.55;
const POKE_DEPTH_M = 0.032;

class PlacementTextBatch extends CachedTextBatch {
  readonly memberMatrices = new Map<Text, THREE.Matrix4>();
  private readonly savedMatrices = new Map<Text, THREE.Matrix4>();

  constructor() {
    super();
    this.name = 'placement-guide-text-batch';
    this.depthOffset = -1;
    this.raycast = () => undefined;
    this.userData.excludeFromBounds = true;
  }

  protected override rebuildMemberData(material: TroikaTextMaterial): void {
    this.savedMatrices.clear();
    for (const [text, matrix] of this.memberMatrices) {
      this.savedMatrices.set(text, text.matrix);
      text.matrix = matrix;
    }
    try {
      super.rebuildMemberData(material);
    } finally {
      for (const [text, original] of this.savedMatrices) {
        text.matrix = original;
      }
      this.savedMatrices.clear();
    }
  }
}

export function formatPlacementStatusText(state: PlacementGuideState): string {
  const { preview, inputKind, hasScannedSurface } = state;
  const mode = state.mode ?? 'mr';
  if (mode === 'vr') {
    const hStr =
      state.tableHeightMeters !== undefined ? `H ${state.tableHeightMeters.toFixed(2)} m` : '';
    const dStr =
      state.tableDistanceMeters !== undefined ? `D ${state.tableDistanceMeters.toFixed(2)} m` : '';
    const metrics = [hStr, dStr].filter(Boolean).join(' · ');
    const prefix = metrics ? `VR Table · ${metrics}` : 'VR Table';
    return inputKind === 'hand' ? `${prefix} · Pinch-drag to move` : `${prefix} · Grab/Stick move`;
  }
  if (preview.statusMessage) {
    return preview.statusMessage;
  }
  if (preview.phase === 'dragging') {
    const dims = `${preview.rawWidth.toFixed(2)} × ${preview.rawDepth.toFixed(2)} m`;
    return preview.valid
      ? `Release to lock play space (${dims})`
      : `Drag wider — min 0.45 × 0.40 m (${dims})`;
  }
  if (preview.phase === 'corner_1') {
    const edgeStr = preview.edgeLength > 0.05 ? ` (${preview.edgeLength.toFixed(2)} m)` : '';
    return inputKind === 'hand'
      ? `Corner 2/3 · Tap or pinch front-right corner${edgeStr}`
      : `Corner 2/3 · Click front-right corner${edgeStr}`;
  }
  if (preview.phase === 'corner_2') {
    const dims = `${preview.rawWidth.toFixed(2)} × ${preview.rawDepth.toFixed(2)} m`;
    return inputKind === 'hand'
      ? `Corner 3/3 · Tap or pinch back edge (${dims})`
      : `Corner 3/3 · Click back edge (${dims})`;
  }
  if (preview.mode === 'corners') {
    return inputKind === 'hand'
      ? 'Corner 1/3 · Tap or pinch front-left table corner'
      : 'Corner 1/3 · Click front-left table corner';
  }
  if (inputKind === 'hand') {
    return hasScannedSurface
      ? 'Tap 3 table corners with hand, drag pinch, or pinch table'
      : 'Tap 3 table corners with hand, or pinch & drag square';
  }
  if (inputKind === 'controller') {
    const hVal = state.tableHeightMeters;
    const hHint =
      hVal !== undefined ? (hVal <= 0.03 ? ' (Floor)' : ` (H ${hVal.toFixed(2)} m)`) : '';
    return hasScannedSurface
      ? `Hold Trigger & drag square, or click surface${hHint}`
      : `Hold Trigger & drag square · Stick adjusts height${hHint}`;
  }
  return 'Define table: tap 3 corners with hands or drag with controller';
}

function formatCornersButtonLabel(mode: ArenaPlacementMode): string {
  return mode === 'corners' ? '3-Corner Mode ✓' : 'Tap 3 Corners';
}

function formatQuickButtonLabel(hasScannedSurface: boolean, mode: 'mr' | 'vr'): string {
  if (mode === 'vr') return 'Confirm Table';
  return hasScannedSurface ? 'Auto-Fit Table' : 'Default Table';
}

/**
 * Floating MR spatial bar shown only during `place_base` (`scanning`/`repositioning`).
 * Surfaces live corner-tap / controller-drag guidance and one-click actions without
 * blocking the physical tabletop below.
 */
export function createPlacementGuide(options: PlacementGuideOptions = {}): PlacementGuide {
  const panelName = options.name ?? 'placement-guide';
  const width = 0.62;
  const rowHeight = 0.056;
  const rowGap = 0.012;
  const cellGap = 0.014;
  const renderOrder = options.renderOrder ?? OVERLAY_RENDER_ORDER + 15;

  const root = new THREE.Group();
  root.name = 'table-war-placement-guide';
  root.visible = false;

  let disposed = false;
  let lastStatusLabel = 'Define table: tap 3 corners with hands or drag with controller';
  let lastCornersLabel = 'Tap 3 Corners';
  let lastQuickLabel = 'Default Table';
  let lastCornersVisible = true;
  let lastResetVisible = false;
  let lastDistVisible = false;
  let lastPokeTime = -Infinity;

  const rows: MenuRow[] = [
    { id: 'status', label: lastStatusLabel, backplate: true },
    [
      {
        id: 'toggle_corners',
        label: lastCornersLabel,
        weight: 1.15,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onToggleCornersMode?.();
        },
      },
      {
        id: 'reset_corners',
        label: 'Reset',
        weight: 0.7,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onResetCorners?.();
        },
      },
      {
        id: 'quick_confirm',
        label: lastQuickLabel,
        weight: 1.15,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onQuickConfirm?.();
        },
      },
    ],
    [
      {
        id: 'height_down',
        label: 'Height -',
        weight: 1,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onAdjustHeight?.(-0.05);
        },
      },
      {
        id: 'height_up',
        label: 'Height +',
        weight: 1,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onAdjustHeight?.(0.05);
        },
      },
      {
        id: 'snap_floor',
        label: 'On Floor',
        weight: 1,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onSnapToFloor?.();
        },
      },
      {
        id: 'dist_closer',
        label: 'Closer -',
        weight: 1,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onAdjustDistance?.(-0.08);
        },
      },
      {
        id: 'dist_further',
        label: 'Further +',
        weight: 1,
        backplate: true,
        onSelect: () => {
          if (!disposed) options.onAdjustDistance?.(0.08);
        },
      },
    ],
  ];

  const panel = createMenuPanel({
    name: panelName,
    width,
    rowHeight,
    rowGap,
    cellGap,
    rows,
  });
  root.add(panel.root);

  const padX = 0.024;
  const padY = 0.02;
  const backdropWidth = width + padX * 2;
  const backdropHeight = panel.height + padY * 2;
  const backdropGeo = new THREE.PlaneGeometry(backdropWidth, backdropHeight);
  const backdropMat = new THREE.MeshBasicMaterial({
    color: 0x120e16,
    transparent: true,
    opacity: 0.9,
    depthTest: false,
    depthWrite: false,
  });
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.name = `${panelName}-backdrop`;
  backdrop.position.set(0, -panel.height / 2, -0.004);
  backdrop.raycast = () => undefined;

  const trimGeo = new THREE.PlaneGeometry(backdropWidth + 0.008, backdropHeight + 0.008);
  const trimMat = new THREE.MeshBasicMaterial({
    color: 0xb88b3a,
    transparent: true,
    opacity: 0.82,
    depthTest: false,
    depthWrite: false,
  });
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.name = `${panelName}-trim`;
  trim.position.set(0, -panel.height / 2, -0.005);
  trim.raycast = () => undefined;
  root.add(trim, backdrop);

  const textBatch = new PlacementTextBatch();
  textBatch.renderOrder = renderOrder + 3;
  root.add(textBatch);

  const trackedTexts = new Map<Text, number>();
  const observedSyncPromises = new WeakSet<Promise<unknown>>();
  const invBatch = new THREE.Matrix4();
  const relMatrix = new THREE.Matrix4();
  const invCellMat = new THREE.Matrix4();
  const localTip = new THREE.Vector3();

  const syncTextBatchMatrices = (): void => {
    root.updateMatrixWorld(true);
    const det = textBatch.matrixWorld.determinant();
    const invertible = Math.abs(det) >= 1e-12;
    if (invertible) {
      invBatch.copy(textBatch.matrixWorld).invert();
    }
    for (const text of trackedTexts.keys()) {
      const stored = textBatch.memberMatrices.get(text);
      if (!stored) continue;
      let visible = invertible;
      if (visible) {
        for (let node: THREE.Object3D | null = text; node; node = node.parent) {
          if (!node.visible) {
            visible = false;
            break;
          }
          if (node === root) break;
        }
      }
      if (visible) {
        relMatrix.multiplyMatrices(invBatch, text.matrixWorld);
        stored.copy(relMatrix);
      } else {
        stored.copy(ZERO_MATRIX);
      }
    }
    textBatch.revision += 1;
  };

  const onTextSynced = (): void => {
    if (!disposed) syncTextBatchMatrices();
  };

  const enforceTextBatchOverlayMaterial = (): void => {
    const mat = textBatch.material;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (let i = 0; i < mats.length; i += 1) {
      const m = mats[i];
      if (m) {
        m.depthTest = false;
        m.depthWrite = false;
      }
    }
  };

  const onBatchSynced = (): void => {
    if (disposed) return;
    enforceTextBatchOverlayMaterial();
    for (const text of trackedTexts.keys()) {
      if (text.textRenderInfo && text.layers) {
        text.layers.set(HIDDEN_TEXT_LAYER);
      }
    }
    syncTextBatchMatrices();
  };

  const watchLabelSyncPromises = (): void => {
    panel.root.traverse((obj) => {
      const promise = obj.userData.labelSyncPromise as Promise<unknown> | undefined;
      if (!promise || observedSyncPromises.has(promise)) return;
      observedSyncPromises.add(promise);
      void promise.then(() => {
        if (!disposed) syncTextBatchMatrices();
      });
    });
  };

  const registerTextMembers = (): void => {
    if (typeof textBatch.addText !== 'function') return;
    panel.root.traverse((obj) => {
      const text = obj.userData.labelTextObject as Text | undefined;
      if (!text || trackedTexts.has(text)) return;
      trackedTexts.set(text, text.layers?.mask ?? 1);
      textBatch.addText(text);
      text.addEventListener('synccomplete', onTextSynced);
      textBatch.memberMatrices.set(text, new THREE.Matrix4().copy(ZERO_MATRIX));
    });
    textBatch.addEventListener('synccomplete', onBatchSynced);
    watchLabelSyncPromises();
  };

  const setCellVisible = (cellId: string, visible: boolean): void => {
    const cell = panel.root.getObjectByName(`${panelName}-${cellId}`);
    if (cell) {
      cell.visible = visible;
    }
  };

  const quickConfirmCell = panel.root.getObjectByName(`${panelName}-quick_confirm`);
  const quickConfirmMrX = quickConfirmCell?.position.x ?? 0;

  registerTextMembers();
  setCellVisible('reset_corners', false);
  setCellVisible('dist_closer', false);
  setCellVisible('dist_further', false);
  const stopKeepAbove = keepAbove(root, renderOrder);
  trim.renderOrder = renderOrder;
  backdrop.renderOrder = renderOrder + 1;
  textBatch.renderOrder = renderOrder + 3;
  panel.root.traverse((node) => {
    if ((node as THREE.Mesh).isMesh) {
      const isLabelText = node.parent?.userData.labelTextObject === node;
      node.renderOrder = isLabelText ? renderOrder + 3 : renderOrder + 2;
      const mat = (node as THREE.Mesh).material;
      const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
      for (let i = 0; i < mats.length; i += 1) {
        const m = mats[i];
        if (m) {
          m.transparent = true;
          m.depthTest = false;
          m.depthWrite = false;
        }
      }
    }
  });
  syncTextBatchMatrices();

  const POKE_CELL_IDS = [
    'toggle_corners',
    'reset_corners',
    'quick_confirm',
    'height_down',
    'height_up',
    'snap_floor',
    'dist_closer',
    'dist_further',
  ] as const;

  return {
    root,
    panel,

    setState(next) {
      if (disposed) return;
      const mode = next.mode ?? 'mr';
      const nextStatus = formatPlacementStatusText(next);
      const nextCorners = formatCornersButtonLabel(next.preview.mode);
      const nextQuick = formatQuickButtonLabel(next.hasScannedSurface, mode);
      const nextCornersVisible = mode === 'mr';
      const nextResetVisible =
        mode === 'mr' && (next.preview.corners.length > 0 || next.preview.dragActive);
      const nextDistVisible = mode === 'vr';

      let changed = false;
      if (nextStatus !== lastStatusLabel) {
        lastStatusLabel = nextStatus;
        panel.setLabel('status', nextStatus);
        changed = true;
      }
      if (nextCorners !== lastCornersLabel) {
        lastCornersLabel = nextCorners;
        panel.setLabel('toggle_corners', nextCorners);
        changed = true;
      }
      if (nextQuick !== lastQuickLabel) {
        lastQuickLabel = nextQuick;
        panel.setLabel('quick_confirm', nextQuick);
        changed = true;
      }
      if (nextCornersVisible !== lastCornersVisible) {
        lastCornersVisible = nextCornersVisible;
        setCellVisible('toggle_corners', nextCornersVisible);
        changed = true;
      }
      if (nextResetVisible !== lastResetVisible) {
        lastResetVisible = nextResetVisible;
        setCellVisible('reset_corners', nextResetVisible);
        changed = true;
      }
      if (nextDistVisible !== lastDistVisible) {
        lastDistVisible = nextDistVisible;
        setCellVisible('dist_closer', nextDistVisible);
        setCellVisible('dist_further', nextDistVisible);
        if (quickConfirmCell) {
          quickConfirmCell.position.x = mode === 'vr' ? 0 : quickConfirmMrX;
        }
        changed = true;
      }
      if (changed) {
        watchLabelSyncPromises();
        syncTextBatchMatrices();
      }
    },

    setPose(position, quaternion) {
      if (disposed) return;
      root.position.set(position.x, position.y, position.z);
      if (quaternion) {
        root.quaternion.set(quaternion.x, quaternion.y, quaternion.z, quaternion.w).normalize();
      }
      syncTextBatchMatrices();
    },

    setVisible(visible) {
      if (disposed || root.visible === visible) return;
      root.visible = visible;
      syncTextBatchMatrices();
    },

    checkFingertipPoke(tipWorld, timeSeconds) {
      if (disposed || !root.visible || timeSeconds - lastPokeTime < POKE_COOLDOWN_SEC) {
        return false;
      }
      root.updateMatrixWorld(true);
      for (let i = 0; i < POKE_CELL_IDS.length; i += 1) {
        const cellId = POKE_CELL_IDS[i];
        const cellMesh = panel.root.getObjectByName(`${panelName}-${cellId}`) as
          | THREE.Mesh
          | undefined;
        if (!cellMesh?.visible) continue;
        const geo = cellMesh.geometry as THREE.PlaneGeometry | undefined;
        const params = geo?.parameters;
        const halfW = (params?.width ?? 0.16) * 0.5;
        const halfH = (params?.height ?? rowHeight) * 0.5;
        invCellMat.copy(cellMesh.matrixWorld).invert();
        localTip.copy(tipWorld).applyMatrix4(invCellMat);
        if (
          Math.abs(localTip.x) <= halfW &&
          Math.abs(localTip.y) <= halfH &&
          Math.abs(localTip.z) <= POKE_DEPTH_M
        ) {
          lastPokeTime = timeSeconds;
          return panel.activate(cellId);
        }
      }
      return false;
    },

    pressControl(controlId) {
      if (disposed) return false;
      const prefix = `${panelName}-`;
      const cellId = controlId.startsWith(prefix) ? controlId.slice(prefix.length) : controlId;
      if (cellId === 'reset_corners' && !lastResetVisible) return false;
      if (cellId === 'toggle_corners' && !lastCornersVisible) return false;
      if ((cellId === 'dist_closer' || cellId === 'dist_further') && !lastDistVisible) return false;
      return panel.activate(cellId);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      stopKeepAbove();
      textBatch.removeEventListener('synccomplete', onBatchSynced);
      for (const [text, layerMask] of trackedTexts) {
        text.removeEventListener('synccomplete', onTextSynced);
        if (typeof textBatch.removeText === 'function') {
          textBatch.removeText(text);
        }
        if (text.layers) {
          text.layers.mask = layerMask;
        }
      }
      trackedTexts.clear();
      textBatch.memberMatrices.clear();
      textBatch.dispose();
      panel.dispose();
      backdropGeo.dispose();
      backdropMat.dispose();
      trimGeo.dispose();
      trimMat.dispose();
      root.clear();
      root.removeFromParent();
    },
  };
}
