import {
  createPerfGaugeWidget,
  createScalableLabel,
  disposeScalableLabel,
  keepAbove,
  OVERLAY_RENDER_ORDER,
  PERF_GAUGE_HEIGHT,
  PERF_GAUGE_WIDTH,
  type PerfGaugeWidget,
  updateScalableLabel,
} from '@par/xr-workspace';
import * as THREE from 'three';
import { DEFAULT_TARGET_HZ } from './recorder';

export const PERF_HUD_UPDATE_INTERVAL_MS = 500;

export interface PerfHudSample {
  readonly fps: number;
  readonly worstFrameMs: number;
  readonly drawCalls: number;
  readonly activeEnemies?: number;
  readonly targetHz?: number;
}

export interface PerfHudOptions {
  readonly showFps?: boolean;
  readonly search?: string;
  readonly envMap?: THREE.Texture | null;
  readonly targetHz?: number;
  readonly updateIntervalMs?: number;
  readonly renderOrder?: number;
  readonly onClose?: () => void;
}

export interface PerfHud {
  readonly group: THREE.Group;
  readonly gauge: PerfGaugeWidget;
  isVisible(): boolean;
  setVisible(enabled: boolean): void;
  update(nowMs: number, sample: PerfHudSample): boolean;
  reset(): void;
  activate(target: THREE.Object3D): void;
  dispose(): void;
}

/**
 * Returns `true` when `?perf` (or `?perf=1|true|on|yes`) is present in the URL search string.
 */
export function isPerfQueryEnabled(search?: string): boolean {
  const query =
    search !== undefined ? search : typeof window !== 'undefined' ? window.location.search : '';
  if (!query) return false;
  const params = new URLSearchParams(query);
  if (!params.has('perf')) return false;
  const raw = (params.get('perf') ?? '').trim().toLowerCase();
  return raw === '' || raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes';
}

function formatStatsLine(drawCalls: number, activeEnemies?: number): string {
  const cleanDraws = Number.isFinite(drawCalls) ? Math.max(0, Math.round(drawCalls)) : 0;
  const cleanEnemies =
    activeEnemies !== undefined && Number.isFinite(activeEnemies)
      ? Math.max(0, Math.round(activeEnemies))
      : 0;
  return `draws ${cleanDraws} | enemies ${cleanEnemies}`;
}

/**
 * Creates the spatial `@par/xr-workspace` performance gauge HUD, toggled by `showFps` or `?perf`
 * and throttled to 2 Hz (every 500 ms) so HUD updates stay negligible in XR.
 */
export function createPerfHud(options: PerfHudOptions = {}): PerfHud {
  const updateIntervalMs =
    options.updateIntervalMs !== undefined &&
    Number.isFinite(options.updateIntervalMs) &&
    options.updateIntervalMs > 0
      ? options.updateIntervalMs
      : PERF_HUD_UPDATE_INTERVAL_MS;
  const defaultTargetHz =
    options.targetHz !== undefined && Number.isFinite(options.targetHz) && options.targetHz > 0
      ? options.targetHz
      : DEFAULT_TARGET_HZ;
  const renderOrder = options.renderOrder ?? OVERLAY_RENDER_ORDER;

  let visible = options.showFps === true || isPerfQueryEnabled(options.search);
  let lastUpdateMs = -Infinity;
  let disposed = false;

  const group = new THREE.Group();
  group.name = 'table-war-perf-hud';
  group.visible = visible;

  const setVisible = (enabled: boolean): void => {
    if (disposed) return;
    visible = enabled;
    group.visible = enabled;
    if (enabled) {
      lastUpdateMs = -Infinity;
    }
  };

  const gauge = createPerfGaugeWidget(options.envMap ?? null, {
    onClose: () => {
      setVisible(false);
      options.onClose?.();
    },
  });

  const detailHeight = 0.052;
  const detailLabel = createScalableLabel(formatStatsLine(0, 0), PERF_GAUGE_WIDTH, detailHeight, {
    align: 'left',
    background: '#101820',
    border: '#223946',
    fontSize: 0.018,
    name: 'perf-hud-stats',
  });
  detailLabel.position.set(0, -(PERF_GAUGE_HEIGHT / 2 + detailHeight / 2 + 0.01), 0.01);

  group.add(gauge.root, detailLabel);
  const stopKeepAbove = keepAbove(group, renderOrder);

  return {
    group,
    gauge,

    isVisible(): boolean {
      return visible;
    },

    setVisible,

    update(nowMs: number, sample: PerfHudSample): boolean {
      if (disposed || !visible || !Number.isFinite(nowMs)) return false;
      if (nowMs - lastUpdateMs < updateIntervalMs) return false;

      lastUpdateMs = nowMs;
      const targetHz =
        sample.targetHz !== undefined && Number.isFinite(sample.targetHz) && sample.targetHz > 0
          ? sample.targetHz
          : defaultTargetHz;

      gauge.setPerfSample({
        fps: Number.isFinite(sample.fps) ? sample.fps : null,
        worstFrameMs: Number.isFinite(sample.worstFrameMs) ? sample.worstFrameMs : 0,
        targetHz,
      });

      const statsText = formatStatsLine(sample.drawCalls, sample.activeEnemies);
      if (detailLabel.userData.labelText !== statsText) {
        updateScalableLabel(detailLabel, statsText);
      }

      return true;
    },

    reset(): void {
      if (disposed) return;
      gauge.resetPerf();
      lastUpdateMs = -Infinity;
    },

    activate(target: THREE.Object3D): void {
      if (!disposed) {
        gauge.activate?.(target);
      }
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      stopKeepAbove();
      disposeScalableLabel(detailLabel);
      gauge.dispose();
      group.clear();
      group.removeFromParent();
    },
  };
}
