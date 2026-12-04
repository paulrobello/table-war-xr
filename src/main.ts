import { configureLabelFonts, LABEL_FONT_URL, LABEL_SYMBOL_FONT_URL } from '@par/xr-workspace';
import * as THREE from 'three';
import { configureTextBuilder } from 'troika-three-text';
import { type ActionBus, createActionBus } from './core/actions.ts';
import { createRngStreams, type RngStreams } from './core/rng.ts';
import { createGameStateMachine, type GamePhase, type GameStateMachine } from './core/state.ts';
import { createTableWarSessionManager, type TableWarSessionManager } from './mr/session.ts';
import { type LaunchShellHandle, mountLaunchShell } from './ui/launch-shell.ts';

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
  readonly renderer: THREE.WebGLRenderer;
  readonly rngStreams: RngStreams;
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

  let exitingViaAction = false;
  let launchShell: LaunchShellHandle;

  const sessionManager = createTableWarSessionManager(renderer, {
    xr: options.xr,
    onStart(mode) {
      if (fsm.canTransition('place_base')) {
        fsm.transition('place_base');
      }
      launchShell.setActiveMode(mode);
      launchShell.setPhase(fsm.phase);
    },
    onEnd() {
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

  launchShell = mountLaunchShell(container, {
    statusText: formatBootstrapStatus(isIwerBuild()),
    onEnterXr(mode) {
      actionBus.dispatch({ type: 'enter_xr', mode });
    },
    onSettingChange(key, value) {
      actionBus.dispatch({ type: 'update_setting', key, value });
    },
    onClearError() {
      sessionManager.clearError();
    },
  });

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
    if (action.key === 'fixedFoveation' && typeof action.value === 'number') {
      sessionManager.setFoveation(action.value);
      launchShell.updateSettings({ fixedFoveation: action.value });
    } else if (action.key === 'framebufferScale' && typeof action.value === 'number') {
      sessionManager.setFramebufferScale(action.value);
      launchShell.updateSettings({
        framebufferScale: action.value <= 0.9 ? 0.85 : action.value >= 1.05 ? 1.1 : 1.0,
      });
    }
  });

  const unsubPhase = fsm.onChange((phase) => {
    launchShell.setPhase(phase);
  });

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

  renderer.setAnimationLoop((_time, frame) => {
    sessionManager.update(frame);
    if (renderer.xr.isPresenting) {
      renderer.render(scene, camera);
    }
  });

  const handle: TableWarDebugHandle = {
    get phase() {
      return fsm.phase;
    },
    fsm,
    actionBus,
    sessionManager,
    launchShell,
    renderer,
    rngStreams,
    dispose() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
      }
      renderer.setAnimationLoop(null);
      unsubEnter();
      unsubExit();
      unsubSetting();
      unsubPhase();
      sessionManager.dispose();
      launchShell.dispose();
      if (!options.renderer) {
        renderer.dispose();
        renderer.domElement.remove();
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
