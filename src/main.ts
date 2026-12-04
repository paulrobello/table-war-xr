import { configureLabelFonts, LABEL_FONT_URL, LABEL_SYMBOL_FONT_URL } from '@par/xr-workspace';
import * as THREE from 'three';
import { configureTextBuilder } from 'troika-three-text';
import { type ActionBus, createActionBus } from './core/actions.ts';
import { createRngStreams, type RngStreams } from './core/rng.ts';
import { createGameStateMachine, type GamePhase, type GameStateMachine } from './core/state.ts';
import { createTableWarSessionManager, type TableWarSessionManager } from './mr/session.ts';
import { createPerfHud, isPerfQueryEnabled, type PerfHud } from './perf/hud.ts';
import { createPerfRecorder, installGlobalPerfHandle, type PerfRecorder } from './perf/recorder.ts';
import { createSettingsStore, type SettingsPatch, type SettingsStore } from './persist/settings.ts';
import { type LaunchShellHandle, mountLaunchShell } from './ui/launch-shell.ts';
import {
  createPwaInstallController,
  type PwaInstallController,
  registerServiceWorker,
} from './ui/pwa-install.ts';
import {
  createUpdateController,
  getCurrentBuildId,
  type UpdateController,
} from './ui/version-check.ts';

export const BOOTSTRAP_TITLE = 'Table War XR';

export function formatBootstrapStatus(isIwer: boolean): string {
  return isIwer ? `${BOOTSTRAP_TITLE} — IWER Emulation Ready` : `${BOOTSTRAP_TITLE} — Shell Ready`;
}

export interface TableWarDebugHandle {
  readonly phase: GamePhase;
  readonly fsm: GameStateMachine;
  readonly actionBus: ActionBus;
  readonly sessionManager: TableWarSessionManager;
  readonly launchShell: LaunchShellHandle;
  readonly settingsStore: SettingsStore;
  readonly perfRecorder: PerfRecorder;
  readonly perfHud: PerfHud | null;
  readonly pwaInstall: PwaInstallController;
  readonly updateController: UpdateController;
  readonly updateNoticeId: string | null;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly rngStreams: RngStreams;
  triggerXrReload(): Promise<boolean>;
  dispose(): void;
}

declare global {
  interface Window {
    __TABLE_WAR__?: TableWarDebugHandle;
  }
}

function isIwerBuild(): boolean {
  return typeof __TABLE_WAR_IWER__ !== 'undefined' ? __TABLE_WAR_IWER__ : false;
}

export function configureTableWarFonts(): void {
  configureTextBuilder({ defaultFontURL: LABEL_FONT_URL, useWorker: false });
  configureLabelFonts({ main: LABEL_FONT_URL, symbols: LABEL_SYMBOL_FONT_URL });
}

export interface BootTableWarOptions {
  seed?: number;
  renderer?: THREE.WebGLRenderer;
  xr?: XRSystem;
  settingsStore?: SettingsStore;
  enablePerfHud?: boolean;
  enableServiceWorker?: boolean;
  enableVersionCheck?: boolean;
}

export function bootTableWarApp(
  container: HTMLElement,
  options: BootTableWarOptions = {},
): TableWarDebugHandle {
  configureTableWarFonts();

  const renderer =
    options.renderer ??
    new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });
  renderer.xr.enabled = true;

  if (typeof window !== 'undefined' && !options.renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.classList.add('tw-xr-canvas');
    renderer.domElement.setAttribute('aria-hidden', 'true');
    if (!renderer.domElement.isConnected) {
      container.ownerDocument.body.appendChild(renderer.domElement);
    }
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    70,
    typeof window !== 'undefined' && window.innerHeight > 0
      ? window.innerWidth / window.innerHeight
      : 1,
    0.05,
    100,
  );

  const fsm = createGameStateMachine('launch');
  const actionBus = createActionBus();
  const rngStreams = createRngStreams(options.seed ?? 0x5441424c);
  const settingsStore = options.settingsStore ?? createSettingsStore();
  const currentBuildId = getCurrentBuildId();

  const perfRecorder = createPerfRecorder({ build: currentBuildId });
  if (typeof window !== 'undefined') {
    installGlobalPerfHandle(perfRecorder, window);
  }

  const search = typeof location !== 'undefined' ? location.search : '';
  const perfHud: PerfHud | null =
    options.enablePerfHud === false
      ? null
      : createPerfHud({
          showFps: settingsStore.getCurrent().showFps,
          search,
        });
  if (perfHud) {
    perfHud.group.position.set(0, 1.55, -1.2);
    scene.add(perfHud.group);
  }

  let exitingViaAction = false;
  let launchShell: LaunchShellHandle;
  let updateNoticeId: string | null = null;
  let swRegistration: ServiceWorkerRegistration | null = null;

  const sessionManager = createTableWarSessionManager(renderer, {
    xr: options.xr,
    framebufferScale: settingsStore.getCurrent().framebufferScale,
    foveation: settingsStore.getCurrent().fixedFoveation,
    onStart(mode) {
      perfRecorder.endSegment(`enter-${mode}`);
      perfRecorder.mark('xr-enter', mode);
      if (fsm.canTransition('place_base')) {
        fsm.transition('place_base');
      }
      launchShell.setActiveMode(mode);
      launchShell.setPhase(fsm.phase);
    },
    onEnd() {
      perfRecorder.endSegment('exit-xr');
      perfRecorder.mark('xr-exit');
      if (fsm.canTransition('launch')) {
        fsm.transition('launch');
      }
      launchShell.setActiveMode(null);
      launchShell.setPhase(fsm.phase);
      if (!exitingViaAction) {
        actionBus.dispatch({ type: 'exit_xr', reason: 'session_ended' });
      }
    },
    onReset() {
      actionBus.dispatch({ type: 'recenter' });
    },
    onErrorChange(message) {
      launchShell.setError(message);
    },
  });

  const pwaInstall = createPwaInstallController();

  launchShell = mountLaunchShell(container, {
    statusText: formatBootstrapStatus(isIwerBuild()),
    initialSettings: settingsStore.getCurrent(),
    buildVersion: currentBuildId,
    onEnterXr(mode) {
      actionBus.dispatch({ type: 'enter_xr', mode });
    },
    onSettingChange(key, value) {
      actionBus.dispatch({ type: 'update_setting', key, value });
    },
    onClearError() {
      sessionManager.clearError();
    },
    onPwaInstall() {
      return pwaInstall.promptInstall();
    },
  });

  launchShell.setInstallState({
    canInstallPrompt: pwaInstall.canPromptInstall,
    installed: pwaInstall.isStandalone,
  });
  const unsubInstall = pwaInstall.subscribe((state) => {
    launchShell.setInstallState({
      canInstallPrompt: state.canPromptInstall,
      installed: state.isStandalone,
    });
  });

  const unsubSettings = settingsStore.subscribe((next) => {
    launchShell.updateSettings(next);
    sessionManager.setFoveation(next.fixedFoveation);
    sessionManager.setFramebufferScale(next.framebufferScale);
    perfHud?.setVisible(next.showFps || isPerfQueryEnabled(search));
  });

  void settingsStore.load().then((loaded) => {
    launchShell.updateSettings(loaded);
    sessionManager.setFoveation(loaded.fixedFoveation);
    sessionManager.setFramebufferScale(loaded.framebufferScale);
    perfHud?.setVisible(loaded.showFps || isPerfQueryEnabled(search));
  });

  const updateController = createUpdateController({
    currentBuildId,
    isPresenting: () => sessionManager.presenting,
    endSession: () => sessionManager.exit(),
    flushStorage: async () => {
      await settingsStore.flushPending();
      perfRecorder.flush();
    },
    updateServiceWorker: async () => {
      if (swRegistration) {
        await swRegistration.update();
      }
    },
    onNoticeChange(newId) {
      updateNoticeId = newId;
      if (newId) {
        perfRecorder.mark('update-available', newId);
      }
    },
  });

  if (options.enableServiceWorker !== false) {
    void registerServiceWorker().then((reg) => {
      swRegistration = reg;
    });
  }
  if (options.enableVersionCheck !== false) {
    updateController.start();
  }

  const unsubEnter = actionBus.subscribeType('enter_xr', (action) => {
    void sessionManager.enter(action.mode);
  });

  const unsubExit = actionBus.subscribeType('exit_xr', () => {
    if (sessionManager.presenting) {
      exitingViaAction = true;
      void sessionManager.exit().finally(() => {
        exitingViaAction = false;
      });
    }
  });

  const unsubSetting = actionBus.subscribeType('update_setting', (action) => {
    const patch = { [action.key]: action.value } as SettingsPatch;
    void settingsStore.patch(patch);
  });

  const unsubPhase = fsm.onChange((phase) => {
    launchShell.setPhase(phase);
  });

  const onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      perfRecorder.endSegment('visibility-hidden');
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const onResize = (): void => {
    if (typeof window === 'undefined' || renderer.xr.isPresenting) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onResize);
  }

  let lastFrameMs = 0;
  renderer.setAnimationLoop((time, frame) => {
    const nowMs = Number.isFinite(time) && time > 0 ? time : performance.now();
    const frameMs = lastFrameMs > 0 && nowMs > lastFrameMs ? nowMs - lastFrameMs : undefined;
    lastFrameMs = nowMs;

    sessionManager.update(frame);
    if (renderer.xr.isPresenting) {
      renderer.render(scene, camera);
    }

    const activeSettings = settingsStore.getCurrent();
    const mode = sessionManager.activeMode ?? 'launch';
    perfRecorder.recordFrame({
      nowMs,
      frameMs,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      activeEnemies: 0,
      activeRagdolls: 0,
      activeDecals: 0,
      requestedHz: 72,
      reportedHz: sessionManager.xrSession?.frameRate ?? null,
      fbScale: activeSettings.framebufferScale,
      foveation: activeSettings.fixedFoveation,
      mode,
      gameplayPhase: fsm.phase,
    });

    if (perfHud?.isVisible()) {
      const snap = perfRecorder.snapshot();
      const latest =
        snap.completeBuckets[snap.completeBuckets.length - 1] ?? snap.currentBucket ?? null;
      perfHud.update(nowMs, {
        fps: latest?.fps ?? 0,
        worstFrameMs: latest?.worstFrameMs ?? frameMs ?? 0,
        drawCalls: renderer.info.render.calls,
        activeEnemies: 0,
      });
    }
  });

  const handle: TableWarDebugHandle = {
    get phase() {
      return fsm.phase;
    },
    get updateNoticeId() {
      return updateNoticeId;
    },
    fsm,
    actionBus,
    sessionManager,
    launchShell,
    settingsStore,
    perfRecorder,
    perfHud,
    pwaInstall,
    updateController,
    renderer,
    scene,
    camera,
    rngStreams,
    triggerXrReload() {
      return updateController.triggerXrReload();
    },
    dispose() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      renderer.setAnimationLoop(null);
      updateController.dispose();
      pwaInstall.dispose();
      unsubInstall();
      unsubSettings();
      unsubEnter();
      unsubExit();
      unsubSetting();
      unsubPhase();
      perfHud?.dispose();
      sessionManager.dispose();
      launchShell.dispose();
      if (!options.renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
      if (typeof window !== 'undefined' && window.__TABLE_WAR__ === handle) {
        delete window.__TABLE_WAR__;
      }
    },
  };

  if (typeof window !== 'undefined') {
    window.__TABLE_WAR__ = handle;
  }

  return handle;
}

const root = typeof document !== 'undefined' ? document.getElementById('app') : null;
if (root) {
  bootTableWarApp(root);
}
