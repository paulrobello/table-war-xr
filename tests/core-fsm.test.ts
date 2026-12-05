import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createActionBus, type GameAction } from '../src/core/actions.ts';
import { createRng, createRngStreams } from '../src/core/rng.ts';
import {
  allowedTransitions,
  canTransition,
  createGameStateMachine,
  GAME_PHASES,
  type GamePhase,
} from '../src/core/state.ts';
import { bootTableWarApp } from '../src/main.ts';
import {
  createTableWarSessionManager,
  DEFAULT_FOVEATION,
  DEFAULT_FRAMEBUFFER_SCALE,
  MR_OPTIONAL_FEATURES,
  VR_OPTIONAL_FEATURES,
} from '../src/mr/session.ts';
import { DEFAULT_LAUNCH_SETTINGS, mountLaunchShell } from '../src/ui/launch-shell.ts';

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

function createMockRenderer() {
  let referenceSpace: XRReferenceSpace | null = null;
  const setReferenceSpaceType = vi.fn();
  const setFramebufferScaleFactor = vi.fn();
  const setFoveation = vi.fn();
  const setSession = vi.fn(async () => {
    referenceSpace = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
      getOffsetReferenceSpace: vi.fn(),
      onreset: null,
    } as unknown as XRReferenceSpace;
  });
  const getReferenceSpace = vi.fn(() => referenceSpace);

  const renderer = {
    xr: {
      enabled: false,
      isPresenting: false,
      setReferenceSpaceType,
      setFramebufferScaleFactor,
      setFoveation,
      setSession,
      getReferenceSpace,
    },
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    setAnimationLoop: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
    domElement: document.createElement('canvas'),
  };

  return {
    renderer: renderer as unknown as THREE.WebGLRenderer,
    spies: {
      setReferenceSpaceType,
      setFramebufferScaleFactor,
      setFoveation,
      setSession,
      getReferenceSpace,
      setAnimationLoop: renderer.setAnimationLoop,
      render: renderer.render,
    },
  };
}

function createFakeXrSession(mode: XRSessionMode) {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const updateTargetFrameRate = vi.fn(async () => {});
  const emit = (type: string, event?: unknown) => {
    const set = listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) {
      listener(event);
    }
  };
  const end = vi.fn(async () => {
    emit('end');
    listeners.get('end')?.clear();
  });

  const session = {
    mode,
    environmentBlendMode: mode === 'immersive-ar' ? 'alpha-blend' : 'opaque',
    enabledFeatures:
      mode === 'immersive-ar'
        ? ['local-floor', 'hand-tracking', 'plane-detection']
        : ['local-floor', 'hand-tracking'],
    supportedFrameRates: new Float32Array([72, 80, 90, 120]),
    frameRate: 90,
    requestReferenceSpace: vi.fn(async () => ({}) as XRReferenceSpace),
    updateTargetFrameRate,
    addEventListener: vi.fn((type: string, cb: (event?: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(cb);
    }),
    removeEventListener: vi.fn((type: string, cb: (event?: unknown) => void) => {
      listeners.get(type)?.delete(cb);
    }),
    end,
  } as unknown as XRSession;

  return { session, updateTargetFrameRate, end, emit };
}

describe('P0-T2 pure core boundary', () => {
  it('contains zero three or rapier imports in src/core/', () => {
    const coreFiles = listTsFiles(join(repoRoot, 'src', 'core'));
    expect(coreFiles.length).toBeGreaterThanOrEqual(3);

    for (const file of coreFiles) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/from\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/import\s+['"]three(?:\/|['"])/);
      expect(source).not.toMatch(/from\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/import\s+['"]@dimforge\/rapier3d-compat['"]/);
      expect(source).not.toMatch(/require\(['"](?:three|@dimforge\/rapier3d-compat)/);
    }
  });
});

describe('src/core/rng.ts', () => {
  it('produces identical deterministic sequences for the same seed', () => {
    const a = createRng(1337);
    const b = createRng(1337);
    const c = createRng(1338);

    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    const seqC = Array.from({ length: 20 }, () => c.next());

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const val of seqA) {
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });

  it('supports int, range, and pick within bounds', () => {
    const rng = createRng(42);
    const items = ['goblin', 'orc', 'skeleton', 'troll'] as const;

    for (let i = 0; i < 100; i += 1) {
      const n = rng.int(3, 7);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(7);

      const f = rng.range(-2.5, 4.5);
      expect(f).toBeGreaterThanOrEqual(-2.5);
      expect(f).toBeLessThan(4.5);

      const picked = rng.pick(items);
      expect(items).toContain(picked);
    }

    expect(() => rng.pick([])).toThrow(RangeError);
    expect(() => rng.int(5, 2)).toThrow(RangeError);
    expect(() => rng.range(5, 2)).toThrow(RangeError);
  });

  it('keeps { waves, ai, gore, loot } streams completely independent', () => {
    const baseline = createRngStreams(9001);
    const perturbed = createRngStreams(9001);

    // Consume heavily from waves and gore in perturbed
    for (let i = 0; i < 500; i += 1) {
      perturbed.waves.next();
      perturbed.gore.int(0, 100);
    }

    // ai and loot must remain untouched and identical to baseline
    expect(Array.from({ length: 12 }, () => perturbed.ai.next())).toEqual(
      Array.from({ length: 12 }, () => baseline.ai.next()),
    );
    expect(Array.from({ length: 12 }, () => perturbed.loot.next())).toEqual(
      Array.from({ length: 12 }, () => baseline.loot.next()),
    );
    // All four streams must be distinct from one another
    const fresh = createRngStreams(9001);
    const heads = new Set([
      fresh.waves.next(),
      fresh.ai.next(),
      fresh.gore.next(),
      fresh.loot.next(),
    ]);
    expect(heads.size).toBe(4);
  });

  it('provides stable fork() streams without mutating the parent stream', () => {
    const a = createRng(777);
    const b = createRng(777);

    const childA1 = a.fork(10);
    const childB1 = b.fork(10);
    const childA2 = a.fork(20);

    expect(Array.from({ length: 10 }, () => childA1.next())).toEqual(
      Array.from({ length: 10 }, () => childB1.next()),
    );
    expect(Array.from({ length: 10 }, () => a.fork(10).next())).not.toEqual(
      Array.from({ length: 10 }, () => childA2.next()),
    );

    // Parent stream was not shifted by fork() calls
    const unseededForkParent = createRng(777);
    expect(a.next()).toBe(unseededForkParent.next());
    expect(a.next()).toBe(unseededForkParent.next());
  });
});

describe('src/core/state.ts', () => {
  const expectedLegal: Record<GamePhase, readonly GamePhase[]> = {
    launch: ['place_base'],
    place_base: ['prep', 'launch'],
    prep: ['wave', 'place_base', 'launch'],
    wave: ['intermission', 'game_over', 'launch'],
    intermission: ['wave', 'place_base', 'launch'],
    game_over: ['prep', 'place_base', 'launch'],
  };

  it('enforces every valid and invalid edge across all 6 phases', () => {
    for (const from of GAME_PHASES) {
      const legal = new Set(expectedLegal[from]);
      expect(new Set(allowedTransitions(from))).toEqual(legal);
      for (const to of GAME_PHASES) {
        expect(canTransition(from, to)).toBe(legal.has(to));
      }
    }
  });

  it('transitions, notifies listeners, rejects illegal moves, and resets cleanly', () => {
    const fsm = createGameStateMachine();
    expect(fsm.phase).toBe('launch');

    const transitions: Array<[GamePhase, GamePhase]> = [];
    const unsubscribe = fsm.onChange((next, prev) => {
      transitions.push([prev, next]);
    });

    // Invalid jump straight from launch -> wave
    expect(fsm.transition('wave')).toBe(false);
    expect(fsm.phase).toBe('launch');
    expect(() => fsm.assertTransition('wave')).toThrow(/Invalid game phase transition/);

    expect(fsm.transition('place_base')).toBe(true);
    expect(fsm.transition('prep')).toBe(true);
    expect(fsm.transition('wave')).toBe(true);
    expect(fsm.transition('intermission')).toBe(true);
    expect(fsm.transition('wave')).toBe(true);
    expect(fsm.transition('game_over')).toBe(true);
    expect(fsm.transition('prep')).toBe(true);

    unsubscribe();
    fsm.reset();
    expect(fsm.phase).toBe('launch');

    expect(transitions).toEqual([
      ['launch', 'place_base'],
      ['place_base', 'prep'],
      ['prep', 'wave'],
      ['wave', 'intermission'],
      ['intermission', 'wave'],
      ['wave', 'game_over'],
      ['game_over', 'prep'],
    ]);
  });
});

describe('src/core/actions.ts', () => {
  it('dispatches actions, supports typed subscriptions, unsubscribe, and bounded history', () => {
    const bus = createActionBus({ maxHistory: 3 });
    const allActions: GameAction[] = [];
    const weaponActions: Array<Extract<GameAction, { type: 'equip_weapon' }>> = [];

    const unsubAll = bus.subscribe((action) => allActions.push(action));
    const unsubWeapon = bus.subscribeType('equip_weapon', (action) => weaponActions.push(action));

    bus.dispatch({ type: 'enter_xr', mode: 'mr' });
    bus.dispatch({
      type: 'place_base',
      position: [0, 0.78, -0.5],
      yawRadians: 0.25,
      surfaceKind: 'table',
    });
    bus.dispatch({ type: 'equip_weapon', weaponId: 'spear', hand: 'right' });
    bus.dispatch({ type: 'start_wave', early: true });

    expect(allActions).toHaveLength(4);
    expect(weaponActions).toEqual([{ type: 'equip_weapon', weaponId: 'spear', hand: 'right' }]);

    // Unsubscribe stops future deliveries
    unsubWeapon();
    unsubAll();
    bus.dispatch({ type: 'equip_weapon', weaponId: 'bow', hand: 'left' });
    expect(allActions).toHaveLength(4);
    expect(weaponActions).toHaveLength(1);

    // maxHistory capped at 3
    expect(bus.history().map((a) => a.type)).toEqual([
      'equip_weapon',
      'start_wave',
      'equip_weapon',
    ]);
  });
});

describe('src/mr/session.ts', () => {
  it('deduplicates concurrent enter() calls so requestSession runs only once', async () => {
    const { renderer, spies } = createMockRenderer();
    const fakeAr = createFakeXrSession('immersive-ar');
    let resolveSession!: (session: XRSession) => void;
    const pendingSessionPromise = new Promise<XRSession>((resolve) => {
      resolveSession = resolve;
    });

    const requestSession = vi.fn(() => pendingSessionPromise);
    const xr = {
      isSessionSupported: vi.fn(async () => true),
      requestSession,
    } as unknown as XRSystem;

    const installBatched = vi.fn();
    const manager = createTableWarSessionManager(renderer, {
      xr,
      installBatchedHandPoses: installBatched,
    });

    expect(installBatched).toHaveBeenCalledTimes(1);
    expect(manager.framebufferScale).toBe(DEFAULT_FRAMEBUFFER_SCALE);
    expect(manager.foveation).toBe(DEFAULT_FOVEATION);

    const p1 = manager.enter('mr');
    const p2 = manager.enter('mr');
    expect(p1).toBe(p2);
    expect(requestSession).toHaveBeenCalledTimes(1);
    expect(requestSession).toHaveBeenCalledWith(
      'immersive-ar',
      expect.objectContaining({
        optionalFeatures: expect.arrayContaining([...MR_OPTIONAL_FEATURES]),
      }),
    );

    resolveSession(fakeAr.session);
    const [ok1, ok2] = await Promise.all([p1, p2]);
    expect(ok1).toBe(true);
    expect(ok2).toBe(true);
    expect(manager.presenting).toBe(true);
    expect(manager.activeMode).toBe('mr');
    expect(spies.setFramebufferScaleFactor).toHaveBeenCalledWith(1.0);
    expect(spies.setFoveation).toHaveBeenCalledWith(0.5);
    expect(fakeAr.updateTargetFrameRate).toHaveBeenCalledWith(72);

    // Calling enter('vr') while already presenting is ignored cleanly
    const duplicateWhileActive = await manager.enter('vr');
    expect(duplicateWhileActive).toBe(false);
    expect(requestSession).toHaveBeenCalledTimes(1);

    // Per-frame update re-asserts fixedFoveation
    spies.setFoveation.mockClear();
    manager.setFoveation(0.75);
    expect(spies.setFoveation).toHaveBeenCalledWith(0.75);
    spies.setFoveation.mockClear();
    manager.update();
    expect(spies.setFoveation).toHaveBeenCalledWith(0.75);

    await manager.exit();
    expect(manager.presenting).toBe(false);
    expect(manager.activeMode).toBeNull();
  });

  it('reports XR refusal errors and clears the error banner on the next attempt', async () => {
    const { renderer, spies } = createMockRenderer();
    const fakeVr = createFakeXrSession('immersive-vr');
    let attempt = 0;

    const requestSession = vi.fn(async (mode: XRSessionMode) => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error('Permission denied by user');
      }
      expect(mode).toBe('immersive-vr');
      return fakeVr.session;
    });

    const xr = {
      isSessionSupported: vi.fn(async () => true),
      requestSession,
    } as unknown as XRSystem;

    const errors: Array<string | null> = [];
    const onError = vi.fn();
    const manager = createTableWarSessionManager(renderer, {
      xr,
      installBatchedHandPoses: vi.fn(),
      onError,
      onErrorChange: (msg) => errors.push(msg),
    });

    const firstOk = await manager.enter('mr');
    expect(firstOk).toBe(false);
    expect(manager.presenting).toBe(false);
    expect(manager.lastError).toContain('Permission denied by user');
    expect(onError).toHaveBeenCalledWith(expect.stringContaining('Permission denied by user'));

    // Next attempt clears previous error immediately before requesting VR
    manager.setFramebufferScale(0.85);
    const secondOk = await manager.enter('vr');
    expect(secondOk).toBe(true);
    expect(manager.lastError).toBeNull();
    expect(manager.activeMode).toBe('vr');
    expect(spies.setFramebufferScaleFactor).toHaveBeenLastCalledWith(0.85);
    expect(requestSession).toHaveBeenLastCalledWith(
      'immersive-vr',
      expect.objectContaining({
        optionalFeatures: expect.arrayContaining([...VR_OPTIONAL_FEATURES]),
      }),
    );
    expect(errors[0]).toContain('Permission denied by user');
    expect(errors[1]).toBeNull();

    manager.dispose();
  });
});

describe('src/ui/launch-shell.ts & src/main.ts wiring', () => {
  afterEach(() => {
    delete (globalThis as { __APP_BUILD?: string }).__APP_BUILD;
    delete window.__TABLE_WAR__;
    document.body.replaceChildren();
  });

  it('renders launch shell controls, settings drawer, install panel, error banner, and build version', () => {
    (globalThis as { __APP_BUILD?: string }).__APP_BUILD = 'abc1234';
    const host = document.createElement('main');
    document.body.appendChild(host);

    const settingEvents: Array<[string, unknown]> = [];
    const enterModes: string[] = [];
    const clearCalls = vi.fn();

    const shell = mountLaunchShell(host, {
      onEnterXr: (mode) => enterModes.push(mode),
      onSettingChange: (key, value) => settingEvents.push([key, value]),
      onClearError: clearCalls,
    });

    const enterMr = host.querySelector('[data-testid="enter-mr"]') as HTMLButtonElement;
    const enterVr = host.querySelector('[data-testid="enter-vr"]') as HTMLButtonElement;
    const toggleSettings = host.querySelector(
      '[data-testid="toggle-settings"]',
    ) as HTMLButtonElement;
    const drawer = host.querySelector('[data-testid="settings-drawer"]') as HTMLElement;
    const errorBanner = host.querySelector('[data-testid="xr-error"]') as HTMLElement;
    const errorDismiss = host.querySelector(
      '[data-testid="xr-error-dismiss"]',
    ) as HTMLButtonElement;
    const installPanel = host.querySelector('[data-testid="install-library"]') as HTMLElement;
    const installBtn = host.querySelector('[data-testid="pwa-install-btn"]') as HTMLButtonElement;
    const buildVersion = host.querySelector('[data-testid="build-version"]') as HTMLElement;

    expect(enterMr).toBeTruthy();
    expect(enterVr).toBeTruthy();
    expect(installPanel.textContent).toContain('Add shortcut to Library');
    expect(installBtn.disabled).toBe(true);
    expect(buildVersion.textContent).toContain('abc1234');
    expect(drawer.hidden).toBe(true);
    expect(errorBanner.hidden).toBe(true);

    // Toggle settings drawer open and change settings
    toggleSettings.click();
    expect(drawer.hidden).toBe(false);
    expect(shell.getSettings()).toEqual(DEFAULT_LAUNCH_SETTINGS);

    const showFpsInput = host.querySelector('[data-testid="setting-showFps"]') as HTMLInputElement;
    showFpsInput.checked = true;
    showFpsInput.dispatchEvent(new Event('change'));

    const tableDist = host.querySelector(
      '[data-testid="setting-tableDistanceCm"]',
    ) as HTMLInputElement;
    tableDist.value = '70';
    tableDist.dispatchEvent(new Event('input'));

    expect(settingEvents).toEqual([
      ['showFps', true],
      ['tableDistanceCm', 70],
    ]);
    expect(shell.getSettings().tableDistanceCm).toBe(70);

    // Error banner displays and dismisses cleanly
    shell.setError('No XR headset found');
    expect(errorBanner.hidden).toBe(false);
    expect(errorBanner.textContent).toContain('No XR headset found');
    errorDismiss.click();
    expect(errorBanner.hidden).toBe(true);
    expect(clearCalls).toHaveBeenCalledTimes(1);

    enterMr.click();
    enterVr.click();
    expect(enterModes).toEqual(['mr', 'vr']);

    shell.dispose();
  });

  it('wires main debug handle, actionBus, FSM, and sessionManager cleanly', async () => {
    const host = document.createElement('main');
    host.id = 'app';
    document.body.appendChild(host);

    const { renderer } = createMockRenderer();
    const fakeAr = createFakeXrSession('immersive-ar');
    const xr = {
      isSessionSupported: vi.fn(async () => true),
      requestSession: vi.fn(async () => fakeAr.session),
    } as unknown as XRSystem;

    const app = bootTableWarApp(host, {
      renderer,
      xr,
      enablePerfHud: false,
      enableServiceWorker: false,
      enableVersionCheck: false,
    });
    expect(window.__TABLE_WAR__).toBe(app);
    expect(app.phase).toBe('launch');
    expect(app.arenaManager).toBeDefined();
    expect(app.arenaOcclusion).toBeDefined();
    expect(app.inputRig).toBeDefined();
    expect(app.db).toBeDefined();
    expect(app.equippedWeapon).toBe('bare_hands');
    expect(app.activeDefense).toBeNull();

    const enterMr = host.querySelector('[data-testid="enter-mr"]') as HTMLButtonElement;
    enterMr.click();
    await vi.waitFor(() => {
      expect(app.phase).toBe('place_base');
    });

    expect(app.sessionManager.presenting).toBe(true);
    expect(app.actionBus.history().some((a) => a.type === 'enter_xr')).toBe(true);

    // P1-T7 ActionBus & Settings wiring checks
    app.actionBus.dispatch({
      type: 'place_base',
      position: [0, 0.78, -0.85],
      yawRadians: 0,
      surfaceKind: 'table',
    });
    expect(app.phase).toBe('prep');

    app.actionBus.dispatch({ type: 'equip_weapon', weaponId: 'spear', hand: 'right' });
    expect(app.equippedWeapon).toBe('spear');

    app.actionBus.dispatch({ type: 'place_defense', defenseId: 'wooden_fence', points: [] });
    expect(app.activeDefense).toBe('wooden_fence');

    app.actionBus.dispatch({ type: 'start_wave', early: true });
    expect(app.phase).toBe('wave');

    // Repositioning is ignored during combat wave (cannot transition wave -> place_base).
    const repositionSpy = vi.spyOn(app.arenaManager, 'repositionBase');
    app.actionBus.dispatch({ type: 'reposition_base' });
    expect(app.phase).toBe('wave');
    expect(repositionSpy).not.toHaveBeenCalled();
    repositionSpy.mockRestore();

    app.actionBus.dispatch({ type: 'update_setting', key: 'seatedMode', value: true });
    app.actionBus.dispatch({ type: 'update_setting', key: 'tableDistanceCm', value: 40 });
    app.actionBus.dispatch({ type: 'update_setting', key: 'roomOcclusion', value: 'mesh' });
    expect(app.arenaManager.seatedSettings.seatedMode).toBe(true);
    expect(app.arenaManager.seatedSettings.tableDistanceCm).toBe(40);
    expect(app.arenaOcclusion.mode).toBe('mesh');

    const resetSessionSpy = vi.spyOn(app.arenaOcclusion, 'resetSession');
    await app.sessionManager.exit();
    expect(resetSessionSpy).toHaveBeenCalledTimes(1);
    expect(app.arenaOcclusion.shadowCatcher.visible).toBe(false);
    expect(app.arenaOcclusion.meshOccluderGroup.visible).toBe(false);
    expect(app.arenaOcclusion.activeDepthSource).toBe('none');
    expect(app.phase).toBe('launch');
    resetSessionSpy.mockRestore();

    // VR session entry accepts XR select in place_base to confirm the virtual table into prep.
    const fakeVr = createFakeXrSession('immersive-vr');
    (xr.requestSession as ReturnType<typeof vi.fn>).mockResolvedValueOnce(fakeVr.session);
    const enterVr = host.querySelector('[data-testid="enter-vr"]') as HTMLButtonElement;
    enterVr.click();
    await vi.waitFor(() => {
      expect(app.phase).toBe('place_base');
      expect(app.arenaManager.mode).toBe('vr');
      expect(app.arenaManager.state).toBe('placed');
    });

    fakeVr.emit('select', { inputSource: {} as XRInputSource });
    await vi.waitFor(() => {
      expect(app.phase).toBe('prep');
    });

    await app.sessionManager.exit();
    expect(app.phase).toBe('launch');
    app.dispose();
  });
});
