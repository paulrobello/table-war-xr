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
import type { GamePhase } from '../core/state.ts';

export interface HudStats {
  readonly wave: number;
  readonly phase: GamePhase | string;
  readonly gold: number;
  readonly keepHp: number;
  readonly keepMaxHp: number;
  readonly metaSouls: number;
}

export interface HudPanelOptions {
  readonly initialStats?: Partial<HudStats>;
  readonly onReloadRequested?: (buildId: string) => unknown;
  readonly onRestartRequested?: () => unknown;
  readonly onDefineTableRequested?: () => unknown;
  readonly renderOrder?: number;
  readonly width?: number;
  readonly name?: string;
}

export interface HudPanel {
  readonly root: THREE.Group;
  readonly panel: MenuPanel;
  readonly textBatch: CachedTextBatch;
  readonly updateAvailable: boolean;
  readonly pendingBuildId: string | null;
  setStats(stats: HudStats): void;
  getStats(): HudStats;
  setUpdateAvailable(buildId: string | null): void;
  pressControl(controlId: string): boolean;
  setPose(
    position: THREE.Vector3 | { readonly x: number; readonly y: number; readonly z: number },
    quaternion?:
      | THREE.Quaternion
      | { readonly x: number; readonly y: number; readonly z: number; readonly w: number },
  ): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const DEFAULT_HUD_STATS: HudStats = {
  wave: 1,
  phase: 'prep',
  gold: 0,
  keepHp: 100,
  keepMaxHp: 100,
  metaSouls: 0,
};

const PHASE_LABELS: Record<string, string> = {
  launch: 'Launch',
  place_base: 'Place Base',
  prep: 'Prep',
  wave: 'Wave',
  intermission: 'Intermission',
  practice: 'Practice',
  game_over: 'Game Over',
};

const HIDDEN_TEXT_LAYER = 31;
const ZERO_MATRIX = new THREE.Matrix4().set(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);

class HudTextBatch extends CachedTextBatch {
  readonly memberMatrices = new Map<Text, THREE.Matrix4>();
  private readonly savedMatrices = new Map<Text, THREE.Matrix4>();

  constructor() {
    super();
    this.name = 'hud-text-batch';
    this.depthOffset = -1;
    this.raycast = () => undefined;
    this.userData.excludeFromBounds = true;
    this.userData.hudTextBatch = true;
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

function formatPhase(phase: string): string {
  const mapped = PHASE_LABELS[phase];
  if (mapped) return mapped;
  const trimmed = phase.trim();
  if (trimmed.length === 0) return 'Prep';
  return trimmed
    .split(/[_\s-]+/)
    .filter((part) => part.length > 0)
    .map((part) => `${part[0].toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

function sanitizeStats(raw: Partial<HudStats>, fallback: HudStats): HudStats {
  const keepMaxHp =
    typeof raw.keepMaxHp === 'number' && Number.isFinite(raw.keepMaxHp)
      ? Math.max(1, Math.round(raw.keepMaxHp))
      : fallback.keepMaxHp;
  const keepHpRaw =
    typeof raw.keepHp === 'number' && Number.isFinite(raw.keepHp)
      ? Math.round(raw.keepHp)
      : fallback.keepHp;
  return {
    wave:
      typeof raw.wave === 'number' && Number.isFinite(raw.wave)
        ? Math.max(0, Math.floor(raw.wave))
        : fallback.wave,
    phase: typeof raw.phase === 'string' ? raw.phase : fallback.phase,
    gold:
      typeof raw.gold === 'number' && Number.isFinite(raw.gold)
        ? Math.max(0, Math.floor(raw.gold))
        : fallback.gold,
    keepMaxHp,
    keepHp: Math.max(0, Math.min(keepMaxHp, keepHpRaw)),
    metaSouls:
      typeof raw.metaSouls === 'number' && Number.isFinite(raw.metaSouls)
        ? Math.max(0, Math.floor(raw.metaSouls))
        : fallback.metaSouls,
  };
}

function formatWaveLabel(stats: HudStats): string {
  return `Wave ${stats.wave} · ${formatPhase(stats.phase)}`;
}

function formatGoldLabel(stats: HudStats): string {
  return `${stats.gold}g`;
}

function formatKeepHpLabel(stats: HudStats): string {
  return `Keep ${stats.keepHp} / ${stats.keepMaxHp}`;
}

function formatSoulsLabel(stats: HudStats): string {
  return `${stats.metaSouls} Souls`;
}

function hpBarColorHex(ratio: number): number {
  if (ratio > 0.55) return 0x3da35d;
  if (ratio > 0.25) return 0xd49b35;
  return 0xc93b3b;
}

/**
 * Creates the compact movable dark-fantasy spatial HUD displaying Wave #, In-Run Gold,
 * numeric + visual Keep HP bar, Meta Souls, and a hidden-by-default `Update: Reload` action button.
 */
export function createHudPanel(options: HudPanelOptions = {}): HudPanel {
  const panelName = options.name ?? 'hud';
  const width = options.width ?? 0.44;
  const rowHeight = 0.056;
  const rowGap = 0.01;
  const cellGap = 0.016;
  const renderOrder = options.renderOrder ?? OVERLAY_RENDER_ORDER;

  const root = new THREE.Group();
  root.name = 'table-war-hud';
  root.userData.rootUIgrabbable = true;
  root.userData.inputAction = 'grabHud';
  root.userData.controlId = 'table-war-hud';

  let stats: HudStats = sanitizeStats(options.initialStats ?? {}, DEFAULT_HUD_STATS);
  let pendingBuildId: string | null = null;
  let disposed = false;

  const triggerReload = (): void => {
    if (disposed || pendingBuildId === null) return;
    options.onReloadRequested?.(pendingBuildId);
  };

  const triggerRestart = (): void => {
    if (disposed) return;
    options.onRestartRequested?.();
  };

  const triggerDefineTable = (): void => {
    if (disposed) return;
    options.onDefineTableRequested?.();
  };

  const rows: MenuRow[] = [
    [
      { id: 'wave', label: formatWaveLabel(stats), weight: 1.45, backplate: true },
      { id: 'gold', label: formatGoldLabel(stats), weight: 0.75, backplate: true },
    ],
    [
      { id: 'keep_hp', label: formatKeepHpLabel(stats), weight: 1.25, backplate: true },
      { id: 'meta_souls', label: formatSoulsLabel(stats), weight: 0.95, backplate: true },
    ],
    { id: 'keep_hp_bar_slot', label: ' ', backplate: false },
    [
      {
        id: 'restart_match',
        label: 'Restart Match',
        weight: 1.0,
        backplate: true,
        onSelect: triggerRestart,
      },
      {
        id: 'define_table',
        label: 'Define Table',
        weight: 1.0,
        backplate: true,
        onSelect: triggerDefineTable,
      },
      {
        id: 'update_reload',
        label: 'Update: Reload',
        weight: 1.0,
        backplate: true,
        onSelect: triggerReload,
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

  // Dark-fantasy obsidian frame backing the HUD cells.
  const padX = 0.024;
  const padY = 0.022;
  const backdropWidth = width + padX * 2;
  const backdropHeight = panel.height + padY * 2;
  const backdropGeo = new THREE.PlaneGeometry(backdropWidth, backdropHeight);
  const backdropMat = new THREE.MeshBasicMaterial({
    color: 0x120e16,
    transparent: true,
    opacity: 0.88,
    depthTest: false,
    depthWrite: false,
  });
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.name = `${panelName}-backdrop`;
  backdrop.position.set(0, -panel.height / 2, -0.004);
  backdrop.raycast = () => undefined;

  const trimGeo = new THREE.PlaneGeometry(backdropWidth + 0.008, backdropHeight + 0.008);
  const trimMat = new THREE.MeshBasicMaterial({
    color: 0x6e5128,
    transparent: true,
    opacity: 0.75,
    depthTest: false,
    depthWrite: false,
  });
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.name = `${panelName}-trim`;
  trim.position.set(0, -panel.height / 2, -0.005);
  trim.raycast = () => undefined;
  root.add(trim, backdrop);

  // Visual Keep HP bar positioned cleanly inside the dedicated spacer row.
  const barSlotY = -(rowHeight / 2 + 2 * (rowHeight + rowGap));
  const barWidth = width - 0.03;
  const barHeight = 0.016;
  const barGroup = new THREE.Group();
  barGroup.name = `${panelName}-keep-hp-bar`;
  barGroup.userData.controlId = `${panelName}-keep-hp-bar`;
  barGroup.position.set(0, barSlotY, 0.002);

  const barBgGeo = new THREE.PlaneGeometry(barWidth, barHeight);
  const barBgMat = new THREE.MeshBasicMaterial({
    color: 0x241a24,
    transparent: true,
    opacity: 0.96,
    depthTest: false,
    depthWrite: false,
  });
  const barBg = new THREE.Mesh(barBgGeo, barBgMat);
  barBg.name = `${panelName}-keep-hp-bar-bg`;
  barBg.raycast = () => undefined;

  const barFillGeo = new THREE.PlaneGeometry(barWidth, barHeight - 0.004);
  const barFillMat = new THREE.MeshBasicMaterial({
    color: hpBarColorHex(stats.keepHp / stats.keepMaxHp),
    transparent: true,
    opacity: 0.98,
    depthTest: false,
    depthWrite: false,
  });
  const barFill = new THREE.Mesh(barFillGeo, barFillMat);
  barFill.name = `${panelName}-keep-hp-bar-fill`;
  barFill.userData.controlId = `${panelName}-keep-hp-bar-fill`;
  barFill.position.z = 0.001;
  barFill.raycast = () => undefined;

  barGroup.add(barBg, barFill);
  root.add(barGroup);

  const textBatch = new HudTextBatch();
  textBatch.renderOrder = renderOrder + 4;
  root.add(textBatch);

  const trackedTexts = new Map<Text, number>();
  const observedSyncPromises = new WeakSet<Promise<unknown>>();
  const invBatch = new THREE.Matrix4();
  const relMatrix = new THREE.Matrix4();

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
    if (!disposed) {
      syncTextBatchMatrices();
    }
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
        if (!disposed) {
          syncTextBatchMatrices();
        }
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

  const updateHpBar = (): void => {
    const ratio = THREE.MathUtils.clamp(stats.keepHp / Math.max(1, stats.keepMaxHp), 0, 1);
    const fillScale = Math.max(0.0001, ratio);
    barFill.scale.x = fillScale;
    barFill.position.x = -barWidth / 2 + (barWidth * fillScale) / 2;
    barFillMat.color.setHex(hpBarColorHex(ratio));
  };

  const updateReloadVisibility = (): void => {
    const reloadCell = panel.root.getObjectByName(`${panelName}-update_reload`);
    if (reloadCell) {
      reloadCell.visible = pendingBuildId !== null;
      reloadCell.userData.buildId = pendingBuildId;
    }
  };

  const updateDefineTableVisibility = (): void => {
    const defineCell = panel.root.getObjectByName(`${panelName}-define_table`);
    if (defineCell) {
      defineCell.visible = stats.phase !== 'place_base' && stats.phase !== 'wave';
    }
  };

  registerTextMembers();
  updateHpBar();
  updateReloadVisibility();
  updateDefineTableVisibility();
  const stopKeepAbove = keepAbove(root, renderOrder);
  const applyTieredOverlayOrder = (): void => {
    trim.renderOrder = renderOrder;
    backdrop.renderOrder = renderOrder + 1;
    barBg.renderOrder = renderOrder + 2;
    barFill.renderOrder = renderOrder + 3;
    textBatch.renderOrder = renderOrder + 4;
    panel.root.traverse((node) => {
      if ((node as THREE.Mesh).isMesh) {
        const isLabelText = node.parent?.userData.labelTextObject === node;
        node.renderOrder = isLabelText ? renderOrder + 4 : renderOrder + 2;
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
  };
  applyTieredOverlayOrder();
  syncTextBatchMatrices();

  return {
    root,
    panel,
    textBatch,

    get updateAvailable() {
      return pendingBuildId !== null;
    },

    get pendingBuildId() {
      return pendingBuildId;
    },

    setStats(next) {
      if (disposed) return;
      const sanitized = sanitizeStats(next, stats);
      if (
        sanitized.wave === stats.wave &&
        sanitized.phase === stats.phase &&
        sanitized.gold === stats.gold &&
        sanitized.keepHp === stats.keepHp &&
        sanitized.keepMaxHp === stats.keepMaxHp &&
        sanitized.metaSouls === stats.metaSouls
      ) {
        return;
      }
      stats = sanitized;
      panel.setLabel('wave', formatWaveLabel(stats));
      panel.setLabel('gold', formatGoldLabel(stats));
      panel.setLabel('keep_hp', formatKeepHpLabel(stats));
      panel.setLabel('meta_souls', formatSoulsLabel(stats));
      panel.setLabel(
        'restart_match',
        stats.phase === 'game_over' ? 'Play Again (Restart)' : 'Restart Match',
      );
      updateHpBar();
      updateDefineTableVisibility();
      watchLabelSyncPromises();
      syncTextBatchMatrices();
    },

    getStats() {
      return { ...stats };
    },

    setUpdateAvailable(buildId) {
      if (disposed) return;
      const normalized =
        typeof buildId === 'string' && buildId.trim().length > 0 ? buildId.trim() : null;
      if (pendingBuildId === normalized) return;
      pendingBuildId = normalized;
      updateReloadVisibility();
      syncTextBatchMatrices();
    },

    pressControl(controlId) {
      if (disposed) return false;
      const prefix = `${panelName}-`;
      const cellId = controlId.startsWith(prefix) ? controlId.slice(prefix.length) : controlId;
      if (cellId === 'update_reload' && pendingBuildId === null) {
        return false;
      }
      if (cellId === 'define_table' && (stats.phase === 'place_base' || stats.phase === 'wave')) {
        return false;
      }
      return panel.activate(cellId);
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
      if (disposed) return;
      root.visible = visible;
      syncTextBatchMatrices();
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
      barBgGeo.dispose();
      barBgMat.dispose();
      barFillGeo.dispose();
      barFillMat.dispose();
      root.clear();
      root.removeFromParent();
    },
  };
}
