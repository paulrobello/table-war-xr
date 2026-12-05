import {
  type ArenaSurfaceSpec,
  configureLabelFonts,
  disposeObjectTree,
  LABEL_FONT_URL,
  LABEL_SYMBOL_FONT_URL,
} from '@par/xr-workspace';
import * as THREE from 'three';
import { configureTextBuilder } from 'troika-three-text';
import { type ActionBus, createActionBus } from './core/actions.ts';
import { createRngStreams, type RngStreams } from './core/rng.ts';
import { createGameStateMachine, type GamePhase, type GameStateMachine } from './core/state.ts';
import { type ArenaManager, createArenaManager } from './mr/arena-manager.ts';
import { type ArenaOcclusion, createArenaOcclusion } from './mr/occlusion.ts';
import { createTableWarSessionManager, type TableWarSessionManager } from './mr/session.ts';
import { createPerfHud, isPerfQueryEnabled, type PerfHud } from './perf/hud.ts';
import { createPerfRecorder, installGlobalPerfHandle, type PerfRecorder } from './perf/recorder.ts';
import { createTableWarDb, type TableWarDb } from './persist/db.ts';
import {
  createSettingsStore,
  type SettingsPatch,
  type SettingsStore,
  type SettingsV1,
} from './persist/settings.ts';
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
import { createHudPanel, type HudPanel } from './xr/hud-panel.ts';
import { createInputRig, type InputRig } from './xr/input-rig.ts';
import { createWarChestMenu, type WarChestMenu } from './xr/war-chest-menu.ts';

export const BOOTSTRAP_TITLE = 'Table War XR';

const INITIAL_PREP_GOLD = 150;
const INITIAL_KEEP_HP = 100;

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
  readonly arenaManager: ArenaManager;
  readonly arenaOcclusion: ArenaOcclusion;
  readonly inputRig: InputRig;
  readonly warChestMenu: WarChestMenu | null;
  readonly hudPanel: HudPanel | null;
  readonly db: TableWarDb;
  readonly equippedWeapon: string;
  readonly activeDefense: string | null;
  confirmArenaPlacement(): Promise<ArenaSurfaceSpec | null>;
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

function createKeepBlockoutVisual(): THREE.Group {
  const keepGroup = new THREE.Group();
  keepGroup.name = 'table-war-keep-blockout';
  keepGroup.visible = false;

  const stoneMat = new THREE.MeshStandardMaterial({
    color: 0x525866,
    roughness: 0.85,
    metalness: 0.14,
  });
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x353942,
    roughness: 0.68,
    metalness: 0.35,
  });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xe6a832,
    roughness: 0.35,
    metalness: 0.72,
    emissive: new THREE.Color(0x3a2204),
  });

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.04, 0.28), trimMat);
  plinth.name = 'keep-plinth';
  plinth.position.set(0, 0.02, 0);
  plinth.castShadow = true;
  plinth.receiveShadow = true;

  const tower = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 0.2), stoneMat);
  tower.name = 'keep-tower';
  tower.position.set(0, 0.15, 0);
  tower.castShadow = true;
  tower.receiveShadow = true;

  const crown = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.04, 0.23), trimMat);
  crown.name = 'keep-parapet';
  crown.position.set(0, 0.27, 0);
  crown.castShadow = true;

  const spire = new THREE.Mesh(new THREE.OctahedronGeometry(0.045, 0), goldMat);
  spire.name = 'keep-banner-crest';
  spire.position.set(0, 0.335, 0);
  spire.castShadow = true;

  keepGroup.add(plinth, tower, crown, spire);
  return keepGroup;
}

function createMrLightRig(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'table-war-mr-lights';
  group.visible = false;

  const hemi = new THREE.HemisphereLight(0xcdd8f0, 0x3a2e25, 0.95);
  hemi.name = 'mr-ambient';

  const dir = new THREE.DirectionalLight(0xffe6c7, 1.45);
  dir.name = 'mr-key-light';
  dir.position.set(1.4, 2.8, 0.9);
  dir.target.position.set(0, 0.75, -0.85);
  dir.castShadow = true;
  dir.shadow.mapSize.set(1024, 1024);
  dir.shadow.camera.near = 0.2;
  dir.shadow.camera.far = 6;
  dir.shadow.camera.left = -1.4;
  dir.shadow.camera.right = 1.4;
  dir.shadow.camera.top = 1.4;
  dir.shadow.camera.bottom = -1.4;

  group.add(hemi, dir, dir.target);
  return group;
}

export interface BootTableWarOptions {
  seed?: number;
  renderer?: THREE.WebGLRenderer;
  xr?: XRSystem;
  settingsStore?: SettingsStore;
  db?: TableWarDb;
  enablePerfHud?: boolean;
  enableXrUi?: boolean;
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
  if (!options.renderer && renderer.shadowMap) {
    renderer.shadowMap.enabled = true;
  }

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
  const db = options.db ?? createTableWarDb();
  const currentBuildId = getCurrentBuildId();
  const mountXrUi = options.enableXrUi ?? options.enablePerfHud !== false;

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
    perfHud.group.position.set(0.44, 1.55, -0.9);
    scene.add(perfHud.group);
  }

  const initialSettings = settingsStore.getCurrent();
  const arenaManager = createArenaManager(scene, {
    anchorStorage: db.createAnchorStorage(),
    initialSeatedSettings: {
      seatedMode: initialSettings.seatedMode,
      tableDistanceCm: initialSettings.tableDistanceCm,
      tableHeightOffsetCm: initialSettings.tableHeightOffsetCm,
    },
  });
  const arenaOcclusion = createArenaOcclusion(renderer, {
    mode: initialSettings.roomOcclusion,
    arenaRoot: arenaManager.root,
    occluderParent: scene,
  });

  const keepVisual = createKeepBlockoutVisual();
  arenaManager.arenaRoot.add(keepVisual);
  arenaOcclusion.maskRoot(arenaManager.arenaRoot);

  const mrLightGroup = createMrLightRig();
  scene.add(mrLightGroup);

  const inputRig = createInputRig({
    mountVisuals: mountXrUi,
    camera,
  });
  scene.add(inputRig.root);

  let exitingViaAction = false;
  let launchShell: LaunchShellHandle;
  let updateNoticeId: string | null = null;
  let swRegistration: ServiceWorkerRegistration | null = null;
  let activeXrSession: XRSession | null = null;
  let equippedWeapon = 'bare_hands';
  let activeDefense: string | null = null;
  let profileMetaSouls = 0;
  let dbReady = false;
  let disposed = false;

  const pendingConfirmResolvers: Array<(spec: ArenaSurfaceSpec | null) => void> = [];
  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  const syncKeepVisual = (): void => {
    keepVisual.visible = !disposed && sessionManager.presenting && arenaManager.state === 'placed';
  };

  let hudPanel: HudPanel | null = null;
  let warChestMenu: WarChestMenu | null = null;

  const syncHudStats = (): void => {
    if (!hudPanel || disposed) return;
    hudPanel.setStats({
      wave: 1,
      phase: fsm.phase,
      gold: INITIAL_PREP_GOLD,
      keepHp: INITIAL_KEEP_HP,
      keepMaxHp: INITIAL_KEEP_HP,
      metaSouls: profileMetaSouls,
    });
  };

  const resetHudPose = (): void => {
    if (!hudPanel || disposed) return;
    scratchEuler.set(0, 0.28, 0);
    scratchQuat.setFromEuler(scratchEuler);
    hudPanel.setPose({ x: -0.35, y: 1.81, z: -0.96 }, scratchQuat);
  };

  const onPlacementConfirmed = (spec: ArenaSurfaceSpec | null): void => {
    if (disposed || !spec) return;
    arenaOcclusion.maskRoot(arenaManager.arenaRoot);
    spec.worldMatrix.decompose(scratchPos, scratchQuat, scratchScale);
    scratchEuler.setFromQuaternion(scratchQuat, 'YXZ');
    actionBus.dispatch({
      type: 'place_base',
      position: [scratchPos.x, scratchPos.y, scratchPos.z],
      yawRadians: scratchEuler.y,
      surfaceKind: spec.surfaceKind,
    });
  };

  const resolvePendingConfirmations = (spec: ArenaSurfaceSpec | null): void => {
    if (pendingConfirmResolvers.length === 0) return;
    const resolvers = pendingConfirmResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve(spec);
    }
  };

  const confirmArenaPlacement = (): Promise<ArenaSurfaceSpec | null> => {
    if (disposed || !sessionManager.presenting) {
      return Promise.resolve(null);
    }
    if (arenaManager.mode === 'vr') {
      const vrSpec = arenaManager.spec;
      onPlacementConfirmed(vrSpec);
      return Promise.resolve(vrSpec);
    }
    if (arenaManager.mode === 'mr' && arenaManager.state === 'placed' && arenaManager.spec) {
      onPlacementConfirmed(arenaManager.spec);
      return Promise.resolve(arenaManager.spec);
    }
    return new Promise((resolve) => {
      pendingConfirmResolvers.push(resolve);
    });
  };

  const onXrSelectStart = (event: XRInputSourceEvent): void => {
    if (disposed) return;
    warChestMenu?.handleSelectStart(event.inputSource);
  };

  const onXrSelect = (event: XRInputSourceEvent): void => {
    if (disposed) return;
    const handled = warChestMenu?.handleSelect(event.inputSource) ?? false;
    if (
      !handled &&
      fsm.phase === 'place_base' &&
      ((arenaManager.mode === 'mr' &&
        (arenaManager.state === 'scanning' || arenaManager.state === 'repositioning')) ||
        (arenaManager.mode === 'vr' && arenaManager.state === 'placed'))
    ) {
      void confirmArenaPlacement();
    }
  };

  const detachXrSessionListeners = (): void => {
    if (!activeXrSession) return;
    activeXrSession.removeEventListener('selectstart', onXrSelectStart as EventListener);
    activeXrSession.removeEventListener('select', onXrSelect as EventListener);
    activeXrSession = null;
  };

  const runRepositionBase = async (): Promise<void> => {
    if (disposed || (fsm.phase !== 'place_base' && !fsm.canTransition('place_base'))) return;
    arenaOcclusion.setArenaFootprint(null);
    keepVisual.visible = false;
    await arenaManager.repositionBase();
    if (disposed) return;
    if (fsm.canTransition('place_base')) {
      fsm.transition('place_base');
    }
    syncKeepVisual();
    syncHudStats();
  };

  const sessionManager = createTableWarSessionManager(renderer, {
    xr: options.xr,
    framebufferScale: initialSettings.framebufferScale,
    foveation: initialSettings.fixedFoveation,
    onStart(mode, xrSession) {
      perfRecorder.endSegment(`enter-${mode}`);
      perfRecorder.mark('xr-enter', mode);
      if (fsm.canTransition('place_base')) {
        fsm.transition('place_base');
      }
      launchShell.setActiveMode(mode);
      launchShell.setPhase(fsm.phase);

      detachXrSessionListeners();
      activeXrSession = xrSession;
      xrSession.addEventListener('selectstart', onXrSelectStart as EventListener);
      xrSession.addEventListener('select', onXrSelect as EventListener);

      mrLightGroup.visible = mode === 'mr';
      if (mode === 'mr') {
        arenaOcclusion.setMode(settingsStore.getCurrent().roomOcclusion);
      } else {
        arenaOcclusion.resetSession();
      }

      resetHudPose();
      hudPanel?.setVisible(true);
      syncHudStats();

      const startArena = (): void => {
        if (disposed || activeXrSession !== xrSession) return;
        void arenaManager.enterMode(mode, xrSession).then(() => {
          if (disposed || activeXrSession !== xrSession) return;
          arenaOcclusion.setArenaFootprint(arenaManager.spec);
          arenaOcclusion.maskRoot(arenaManager.arenaRoot);
          if (mode === 'mr' && arenaManager.state === 'placed' && fsm.canTransition('prep')) {
            fsm.transition('prep');
          }
          syncKeepVisual();
          syncHudStats();
        });
      };

      if (mode === 'mr' && !dbReady) {
        void dbReadyPromise.then(startArena);
      } else {
        startArena();
      }
    },
    onEnd() {
      perfRecorder.endSegment('exit-xr');
      perfRecorder.mark('xr-exit');
      detachXrSessionListeners();
      resolvePendingConfirmations(null);
      mrLightGroup.visible = false;
      keepVisual.visible = false;
      hudPanel?.setVisible(false);
      warChestMenu?.close();
      arenaOcclusion.resetSession();
      void arenaManager.exitMode();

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
    initialSettings,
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

  const updateController = createUpdateController({
    currentBuildId,
    isPresenting: () => sessionManager.presenting,
    endSession: () => sessionManager.exit(),
    flushStorage: async () => {
      await settingsStore.flushPending();
      await db.flushPending();
      perfRecorder.flush();
    },
    updateServiceWorker: async () => {
      if (swRegistration) {
        await swRegistration.update();
      }
    },
    onNoticeChange(newId) {
      updateNoticeId = newId;
      hudPanel?.setUpdateAvailable(newId);
      warChestMenu?.setUpdateAvailable(newId !== null);
      if (newId) {
        perfRecorder.mark('update-available', newId);
      }
    },
  });

  if (mountXrUi) {
    warChestMenu = createWarChestMenu({
      actionBus,
      inputRig,
      initialGold: INITIAL_PREP_GOLD,
      initialSettings,
      isCombatBusy: () => false,
      onRepositionBase: () => {
        actionBus.dispatch({ type: 'reposition_base' });
      },
      onRecenter: () => {
        resetHudPose();
      },
    });
    scene.add(warChestMenu.root);

    hudPanel = createHudPanel({
      initialStats: {
        wave: 1,
        phase: fsm.phase,
        gold: INITIAL_PREP_GOLD,
        keepHp: INITIAL_KEEP_HP,
        keepMaxHp: INITIAL_KEEP_HP,
        metaSouls: profileMetaSouls,
      },
      onReloadRequested: () => {
        void updateController.triggerXrReload();
      },
    });
    hudPanel.setVisible(false);
    resetHudPose();
    scene.add(hudPanel.root);
  }

  const dbReadyPromise = db
    .ready()
    .then(() => {
      dbReady = true;
      return db.getProfile();
    })
    .then((profile) => {
      if (disposed) return;
      profileMetaSouls = profile.metaSouls;
      warChestMenu?.setUnlockedWeapons(['bare_hands', ...profile.unlockedNodes]);
      syncHudStats();
    })
    .catch(() => {
      dbReady = true;
    });

  const syncSettings = (next: SettingsV1): void => {
    launchShell.updateSettings(next);
    sessionManager.setFoveation(next.fixedFoveation);
    sessionManager.setFramebufferScale(next.framebufferScale);
    perfHud?.setVisible(next.showFps || isPerfQueryEnabled(search));
    arenaManager.applySeatedSettings({
      seatedMode: next.seatedMode,
      tableDistanceCm: next.tableDistanceCm,
      tableHeightOffsetCm: next.tableHeightOffsetCm,
    });
    arenaOcclusion.setMode(next.roomOcclusion);
    warChestMenu?.setSettings(next);
  };

  const unsubSettings = settingsStore.subscribe((next) => {
    syncSettings(next);
  });

  void settingsStore.load().then((loaded) => {
    if (!disposed) {
      syncSettings(loaded);
    }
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

  const unsubPlaceBase = actionBus.subscribeType('place_base', () => {
    if (fsm.canTransition('prep')) {
      fsm.transition('prep');
    }
    arenaOcclusion.setArenaFootprint(arenaManager.spec);
    syncKeepVisual();
    syncHudStats();
  });

  const unsubReposition = actionBus.subscribeType('reposition_base', () => {
    void runRepositionBase();
  });

  const unsubStartWave = actionBus.subscribeType('start_wave', () => {
    if (fsm.canTransition('wave')) {
      fsm.transition('wave');
    }
    syncHudStats();
  });

  const unsubEquipWeapon = actionBus.subscribeType('equip_weapon', (action) => {
    equippedWeapon = action.weaponId;
  });

  const unsubPlaceDefense = actionBus.subscribeType('place_defense', (action) => {
    activeDefense = action.defenseId;
  });

  const unsubRecenter = actionBus.subscribeType('recenter', () => {
    const current = settingsStore.getCurrent();
    arenaManager.applySeatedSettings({
      seatedMode: current.seatedMode,
      tableDistanceCm: current.tableDistanceCm,
      tableHeightOffsetCm: current.tableHeightOffsetCm,
    });
    resetHudPose();
  });

  const unsubPhase = fsm.onChange((phase) => {
    launchShell.setPhase(phase);
    syncHudStats();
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
    const dt = frameMs !== undefined ? Math.min(frameMs * 0.001, 0.1) : 1 / 72;
    const timeSeconds = nowMs * 0.001;

    sessionManager.update(frame);

    const xrSession = sessionManager.session;
    const referenceSpace =
      sessionManager.xrSession?.reference ?? renderer.xr.getReferenceSpace?.() ?? null;

    if (xrSession && frame && referenceSpace) {
      arenaManager.update(frame, referenceSpace, dt);
      if (arenaManager.mode === 'mr') {
        arenaOcclusion.update(frame, referenceSpace, arenaManager.roomScan);
      }
      const inputState = inputRig.update(xrSession, frame, referenceSpace, timeSeconds);
      warChestMenu?.update(inputState, frame, referenceSpace, dt);
      syncKeepVisual();

      if (pendingConfirmResolvers.length > 0) {
        const resolvers = pendingConfirmResolvers.splice(0);
        if (arenaManager.mode === 'mr') {
          void arenaManager.confirmPlacement(frame, referenceSpace).then(
            (spec) => {
              onPlacementConfirmed(spec);
              for (const resolve of resolvers) resolve(spec);
            },
            () => {
              for (const resolve of resolvers) resolve(null);
            },
          );
        } else if (arenaManager.mode === 'vr') {
          const vrSpec = arenaManager.spec;
          onPlacementConfirmed(vrSpec);
          for (const resolve of resolvers) resolve(vrSpec);
        } else {
          for (const resolve of resolvers) resolve(null);
        }
      }
    } else if (arenaManager.mode === 'vr') {
      arenaManager.update(null, null, dt);
      syncKeepVisual();
    }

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
    get equippedWeapon() {
      return equippedWeapon;
    },
    get activeDefense() {
      return activeDefense;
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
    arenaManager,
    arenaOcclusion,
    inputRig,
    warChestMenu,
    hudPanel,
    db,
    confirmArenaPlacement,
    triggerXrReload() {
      return updateController.triggerXrReload();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resolvePendingConfirmations(null);
      detachXrSessionListeners();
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
      unsubPlaceBase();
      unsubReposition();
      unsubStartWave();
      unsubEquipWeapon();
      unsubPlaceDefense();
      unsubRecenter();
      unsubPhase();
      warChestMenu?.dispose();
      hudPanel?.dispose();
      inputRig.dispose();
      perfHud?.dispose();
      sessionManager.dispose();
      arenaOcclusion.dispose();
      arenaManager.dispose();
      disposeObjectTree(keepVisual);
      keepVisual.removeFromParent();
      for (const child of mrLightGroup.children) {
        if (child instanceof THREE.Light) {
          child.dispose();
        }
      }
      mrLightGroup.clear();
      mrLightGroup.removeFromParent();
      launchShell.dispose();
      if (!options.db) {
        db.close();
      }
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
