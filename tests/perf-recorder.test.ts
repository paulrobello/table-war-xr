import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('troika-three-text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('troika-three-text')>();
  const THREE = await import('three');
  return {
    ...actual,
    configureTextBuilder: vi.fn(),
    Text: class MockText extends THREE.Mesh {
      text = '';
      font: string | null = null;
      fontSize = 0;
      maxWidth = 0;
      anchorX: number | string = 0;
      anchorY: number | string = 0;
      textAlign = '';
      whiteSpace = '';
      lineHeight: number | string = 'normal';
      overflowWrap = '';
      color: number | string = 0;
      depthOffset = 0;
      constructor() {
        super(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
      }
      sync(callback?: () => void): void {
        queueMicrotask(() => callback?.());
      }
      dispose(): void {
        this.geometry.dispose();
      }
    },
  };
});

import {
  buildPerfReport,
  isMatchingTargetUrl,
  parseVrApiLine,
  summarizeVrApi,
} from '../scripts/perf-quest.ts';
import { createPerfHud, isPerfQueryEnabled, PERF_HUD_UPDATE_INTERVAL_MS } from '../src/perf/hud.ts';
import {
  createPerfRecorder,
  DEFAULT_TARGET_HZ,
  importPerfTrace,
  installGlobalPerfHandle,
  PERF_FLOOR_FPS,
  PERF_RING_CAPACITY,
  PERF_STORAGE_KEY,
  type PerfFrameSample,
  type TableWarPerfHandle,
} from '../src/perf/recorder.ts';
import {
  createSettingsStore,
  DEFAULT_SETTINGS,
  normalizeSettings,
  type SettingsV1,
} from '../src/persist/settings.ts';

function makeSample(overrides: Partial<PerfFrameSample> = {}): PerfFrameSample {
  return {
    drawCalls: 124,
    triangles: 165_000,
    activeEnemies: 14,
    activeRagdolls: 5,
    activeDecals: 22,
    requestedHz: 72,
    reportedHz: 72,
    fbScale: 1.0,
    foveation: 0.5,
    mode: 'mr',
    gameplayPhase: 'wave-2',
    ...overrides,
  };
}

describe('persist/settings', () => {
  let dbSeq = 0;
  const nextDbName = (): string => `table-war-settings-test-${++dbSeq}`;

  it('provides expected v1 defaults and normalizes invalid fields and ranges safely', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      version: 1,
      showFps: false,
      fixedFoveation: 0.5,
      framebufferScale: 1.0,
      seatedMode: false,
      tableDistanceCm: 55,
      tableHeightOffsetCm: 0,
      roomOcclusion: 'auto',
      roomMeshOverlay: false,
      goreIntensity: 'full',
      qualityTier: 'balanced',
      masterVolume: 0.8,
      musicVolume: 0.5,
      sfxVolume: 0.9,
    });

    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('corrupt')).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings({ version: 99, showFps: true })).toEqual(DEFAULT_SETTINGS);

    const normalized = normalizeSettings({
      version: 0,
      showFps: true,
      fixedFoveation: 2.4,
      framebufferScale: 0.5,
      seatedMode: 'nope',
      tableDistanceCm: 120,
      tableHeightOffsetCm: -80,
      roomOcclusion: 'lidar',
      goreIntensity: 'extreme',
      qualityTier: 'ultra',
      masterVolume: -0.5,
      musicVolume: 1.8,
      sfxVolume: Number.NaN,
    });

    expect(normalized).toEqual({
      version: 1,
      showFps: true,
      fixedFoveation: 1,
      framebufferScale: 1.0,
      seatedMode: false,
      tableDistanceCm: 85,
      tableHeightOffsetCm: -25,
      roomOcclusion: 'auto',
      roomMeshOverlay: false,
      goreIntensity: 'full',
      qualityTier: 'balanced',
      masterVolume: 0,
      musicVolume: 1,
      sfxVolume: 0.9,
    });

    expect(normalizeSettings({ tableDistanceCm: 10, fixedFoveation: -1 }).tableDistanceCm).toBe(35);
    expect(normalizeSettings({ fixedFoveation: -1 }).fixedFoveation).toBe(0);
    expect(normalizeSettings({ tableHeightOffsetCm: 99 }).tableHeightOffsetCm).toBe(25);
    expect(normalizeSettings({ framebufferScale: 0.85 }).framebufferScale).toBe(0.85);
    expect(normalizeSettings({ framebufferScale: 1.1 }).framebufferScale).toBe(1.1);
  });

  it('persists and reloads every SettingsV1 field across store re-creation in IndexedDB', async () => {
    const dbName = nextDbName();
    const store1 = createSettingsStore({ dbName });
    const initial = await store1.load();
    expect(initial).toEqual(DEFAULT_SETTINGS);

    const updated: SettingsV1 = {
      version: 1,
      showFps: true,
      fixedFoveation: 0.8,
      framebufferScale: 1.1,
      seatedMode: true,
      tableDistanceCm: 72,
      tableHeightOffsetCm: -12,
      roomOcclusion: 'mesh',
      roomMeshOverlay: true,
      goreIntensity: 'reduced',
      qualityTier: 'high',
      masterVolume: 0.65,
      musicVolume: 0.35,
      sfxVolume: 0.75,
    };
    const saved = await store1.save(updated);
    expect(saved).toEqual(updated);
    expect(store1.getCurrent()).toEqual(updated);

    const store2 = createSettingsStore({ dbName });
    const reloaded = await store2.load();
    expect(reloaded).toEqual(updated);
    expect(store2.getCurrent()).toEqual(updated);

    const patched = await store2.patch({
      roomOcclusion: 'off',
      qualityTier: 'perf',
      tableDistanceCm: 999,
    });
    expect(patched.roomOcclusion).toBe('off');
    expect(patched.qualityTier).toBe('perf');
    expect(patched.tableDistanceCm).toBe(85);

    const store3 = createSettingsStore({ dbName });
    expect(await store3.load()).toEqual(patched);

    const reset = await store3.reset();
    expect(reset).toEqual(DEFAULT_SETTINGS);
    const store4 = createSettingsStore({ dbName });
    expect(await store4.load()).toEqual(DEFAULT_SETTINGS);
  });

  it('notifies subscribers, flushes pending concurrent patches, and handles missing IndexedDB', async () => {
    const dbName = nextDbName();
    const store = createSettingsStore({ dbName });
    const seen: SettingsV1[] = [];
    const unsubscribe = store.subscribe((next) => {
      seen.push(next);
    });

    const p1 = store.patch({ showFps: true });
    const p2 = store.patch({ seatedMode: true, tableHeightOffsetCm: 15 });
    await store.flushPending();
    await Promise.all([p1, p2]);

    expect(seen).toHaveLength(2);
    expect(store.getCurrent().showFps).toBe(true);
    expect(store.getCurrent().seatedMode).toBe(true);
    expect(store.getCurrent().tableHeightOffsetCm).toBe(15);

    unsubscribe();
    await store.patch({ masterVolume: 0.25 });
    expect(seen).toHaveLength(2);

    const reloaded = createSettingsStore({ dbName });
    expect(await reloaded.load()).toMatchObject({
      showFps: true,
      seatedMode: true,
      tableHeightOffsetCm: 15,
      masterVolume: 0.25,
    });

    // Graceful in-memory fallback when indexedDB is unavailable or open() throws
    const fallbackStore = createSettingsStore({
      indexedDB: null as unknown as IDBFactory,
    });
    expect(await fallbackStore.load()).toEqual(DEFAULT_SETTINGS);
    await fallbackStore.patch({ showFps: true, tableDistanceCm: 40 });
    expect(fallbackStore.getCurrent()).toMatchObject({ showFps: true, tableDistanceCm: 40 });
    expect(await fallbackStore.load()).toMatchObject({ showFps: true, tableDistanceCm: 40 });
    await fallbackStore.flushPending();

    const throwingIdb = {
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    const throwingStore = createSettingsStore({ indexedDB: throwingIdb });
    await throwingStore.patch({ goreIntensity: 'reduced' });
    expect(await throwingStore.load()).toMatchObject({ goreIntensity: 'reduced' });
  });

  it('preserves previously-saved keys in IndexedDB when patch() runs concurrently during load()', async () => {
    const dbName = nextDbName();
    const store1 = createSettingsStore({ dbName });
    await store1.save({
      ...DEFAULT_SETTINGS,
      tableDistanceCm: 77,
      qualityTier: 'high',
      goreIntensity: 'reduced',
      showFps: false,
    });

    const store2 = createSettingsStore({ dbName });
    const loadPromise = store2.load();
    const patchPromise = store2.patch({ showFps: true });
    const [loaded, patched] = await Promise.all([loadPromise, patchPromise]);
    await store2.flushPending();

    expect(loaded).toMatchObject({
      tableDistanceCm: 77,
      qualityTier: 'high',
      goreIntensity: 'reduced',
      showFps: true,
    });
    expect(patched).toEqual(loaded);

    const store3 = createSettingsStore({ dbName });
    expect(await store3.load()).toEqual({
      ...DEFAULT_SETTINGS,
      tableDistanceCm: 77,
      qualityTier: 'high',
      goreIntensity: 'reduced',
      showFps: true,
    });
  });
});

describe('perf/recorder', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('records contiguous 1 s monotonic buckets at a known 72 Hz cadence with accurate stats and entity counts', () => {
    const recorder = createPerfRecorder({
      build: 'test-build-1',
      storage: null,
      nowWallMs: () => 1_750_000_000_000,
    });

    const stepMs = 1000 / 72;
    const completed = [];
    for (let i = 0; i <= 216; i += 1) {
      completed.push(
        ...recorder.recordFrame(
          makeSample({
            nowMs: i * stepMs,
            drawCalls: 132,
            triangles: 194_000,
            activeEnemies: 16,
            activeRagdolls: 6,
            activeDecals: 28,
          }),
        ),
      );
    }

    expect(completed).toHaveLength(3);
    for (const bucket of completed) {
      expect(bucket.complete).toBe(true);
      expect(bucket.durationMs).toBe(1000);
      expect(bucket.frames).toBe(72);
      expect(bucket.fps).toBe(72);
      expect(bucket.frameTimeP95Ms).toBeCloseTo(13.89, 1);
      expect(bucket.worstFrameMs).toBeCloseTo(13.89, 1);
      expect(bucket.drawCalls).toBe(132);
      expect(bucket.triangles).toBe(194_000);
      expect(bucket.activeEnemies).toBe(16);
      expect(bucket.activeRagdolls).toBe(6);
      expect(bucket.activeDecals).toBe(28);
      expect(bucket.requestedHz).toBe(DEFAULT_TARGET_HZ);
      expect(bucket.reportedHz).toBe(72);
      expect(bucket.fbScale).toBe(1.0);
      expect(bucket.foveation).toBe(0.5);
      expect(bucket.mode).toBe('mr');
      expect(bucket.gameplayPhase).toBe('wave-2');
    }

    const floor = recorder.evaluateFloor(PERF_FLOOR_FPS);
    expect(floor).toEqual({
      minFps: 30,
      lowestFps: 72,
      belowFloorCount: 0,
      completeSeconds: 3,
      passed: true,
    });
  });

  it('captures an injected 60 ms stall in worstFrameMs, supports injected now(), and handles active freezes', () => {
    let clock = 0;
    const recorder = createPerfRecorder({
      build: 'stall-test',
      storage: null,
      now: () => clock,
    });

    recorder.recordFrame(makeSample());
    clock += 14;
    recorder.recordFrame(makeSample());
    clock += 60; // Injected 60 ms stall
    recorder.recordFrame(makeSample());
    recorder.mark('ragdoll-burst', 'troll-slam', clock);

    while (clock + 14 < 1000) {
      clock += 14;
      recorder.recordFrame(makeSample());
    }

    // Active freeze across [1000, 3000) without visibility loss -> emits 2 explicit 0-fps complete seconds
    clock = 3200;
    recorder.recordFrame(makeSample({ frameMs: 14 }));

    const snap = recorder.snapshot();
    expect(snap.completeBuckets).toHaveLength(3);
    const firstBucket = snap.completeBuckets[0];
    expect(firstBucket?.worstFrameMs).toBe(60);
    expect(firstBucket?.marks).toHaveLength(1);
    expect(firstBucket?.marks[0]).toMatchObject({
      label: 'ragdoll-burst',
      detail: 'troll-slam',
      segmentId: 1,
    });
    expect(snap.completeBuckets[1]?.frames).toBe(0);
    expect(snap.completeBuckets[1]?.fps).toBe(0);
    expect(snap.completeBuckets[2]?.frames).toBe(0);
    expect(snap.marks).toHaveLength(1);
  });

  it('splits partial buckets cleanly on endSegment("visibility-hidden") and increments segmentId', () => {
    const recorder = createPerfRecorder({ build: 'segment-test', storage: null });

    // Record 400 ms in launch mode (partial second)
    for (let i = 0; i < 24; i += 1) {
      recorder.recordFrame(
        makeSample({
          nowMs: i * (1000 / 60),
          mode: 'launch',
          gameplayPhase: 'launch',
          reportedHz: null,
        }),
      );
    }

    const partial = recorder.endSegment('visibility-hidden', 400);
    expect(partial).not.toBeNull();
    expect(partial?.complete).toBe(false);
    expect(partial?.segmentId).toBe(1);
    expect(partial?.endReason).toBe('visibility-hidden');
    expect(partial?.durationMs).toBe(400);

    // Partial bucket must not count toward evaluateFloor completeSeconds
    expect(recorder.evaluateFloor(30)).toEqual({
      minFps: 30,
      lowestFps: null,
      belowFloorCount: 0,
      completeSeconds: 0,
      passed: false,
    });

    // Resume after a 15-second hidden gap -> segmentId incremented, zero bogus 0-fps buckets
    for (let i = 0; i <= 72; i += 1) {
      recorder.recordFrame(
        makeSample({
          nowMs: 15_400 + i * (1000 / 72),
          mode: 'vr',
          gameplayPhase: 'prep',
        }),
      );
    }

    const snap = recorder.snapshot();
    expect(snap.partialBuckets).toHaveLength(1);
    expect(snap.completeBuckets).toHaveLength(1);
    expect(snap.completeBuckets[0]?.segmentId).toBe(2);
    expect(snap.completeBuckets[0]?.mode).toBe('vr');
    expect(snap.completeBuckets[0]?.fps).toBe(72);
  });

  it('evaluates the 30 FPS floor accurately including boundary pass and failure drops', () => {
    const recorder = createPerfRecorder({ build: 'floor-test', storage: null });

    // Second 0: exact 30 FPS (30 frames in 1000 ms) -> passes >= 30 floor
    for (let i = 0; i < 30; i += 1) {
      recorder.recordFrame(makeSample({ nowMs: i * (1000 / 30) }));
    }
    // Second 1 starts at 1000 ms and runs at 24 FPS -> below 30 floor
    for (let i = 0; i < 24; i += 1) {
      recorder.recordFrame(makeSample({ nowMs: 1000 + i * (1000 / 24) }));
    }
    // Close second 1 at 2000 ms
    recorder.recordFrame(makeSample({ nowMs: 2000 }));

    const evalResult = recorder.evaluateFloor(PERF_FLOOR_FPS);
    expect(evalResult).toEqual({
      minFps: 30,
      lowestFps: 24,
      belowFloorCount: 1,
      completeSeconds: 2,
      passed: false,
    });
  });

  it('caps the complete bucket ring buffer at 300 seconds without unbounded growth', () => {
    const recorder = createPerfRecorder({ build: 'ring-cap', storage: null });
    expect(recorder.capacity).toBe(PERF_RING_CAPACITY);
    expect(PERF_RING_CAPACITY).toBe(300);

    // Feed 350 complete seconds at 10 frames/sec (lightweight deterministic cadence)
    for (let sec = 0; sec < 350; sec += 1) {
      for (let f = 0; f < 10; f += 1) {
        recorder.recordFrame(makeSample({ nowMs: sec * 1000 + f * 100 }));
      }
    }
    recorder.recordFrame(makeSample({ nowMs: 350_000 }));

    const snap = recorder.snapshot();
    expect(snap.completeBuckets).toHaveLength(300);
    expect(snap.completeBuckets[0]?.startMs).toBe(50_000);
    expect(snap.completeBuckets[299]?.startMs).toBe(349_000);
    expect(snap.retention.capacity).toBe(300);
    expect(snap.retention.truncated).toBe(true);
    expect(snap.retention.droppedSeconds).toBe(50);
  });

  it('persists only outside the hot frame loop and preserves all fields across JSON roundtrip', () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const recorder = createPerfRecorder({
      build: 'roundtrip-build',
      sessionId: 'sess-42',
      storage: window.localStorage,
      nowWallMs: () => 1_750_000_123_000,
    });

    for (let i = 0; i <= 72; i += 1) {
      recorder.recordFrame(makeSample({ nowMs: i * (1000 / 72), gameplayPhase: 'wave-5' }));
    }
    recorder.mark('wave-start', 'wave-5', 1000);

    // Zero storage writes during recordFrame/mark hot path
    expect(setItemSpy).not.toHaveBeenCalled();

    recorder.endSegment('xr-exit', 1100);
    expect(setItemSpy).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(PERF_STORAGE_KEY)).not.toBeNull();
    setItemSpy.mockRestore();

    const snap = recorder.snapshot();
    const json = recorder.exportJson();
    const reparsed = importPerfTrace(JSON.parse(json) as unknown);
    expect(reparsed).toEqual(snap);

    const hydrated = createPerfRecorder({
      build: 'roundtrip-build',
      storage: window.localStorage,
    });
    expect(hydrated.snapshot().completeBuckets).toEqual(snap.completeBuckets);
    expect(hydrated.snapshot().partialBuckets).toEqual(snap.partialBuckets);

    // Post-reload segmentId advances past hydrated segmentIds
    hydrated.recordFrame(makeSample({ nowMs: 2000 }));
    expect(hydrated.snapshot().currentBucket?.segmentId).toBe(2);

    const mockWindow: { __TABLE_WAR_PERF__?: TableWarPerfHandle } = {};
    const handle = installGlobalPerfHandle(recorder, mockWindow);
    expect(mockWindow.__TABLE_WAR_PERF__).toBe(handle);
    expect(handle.evaluateFloor(30).passed).toBe(true);
    expect(importPerfTrace(JSON.parse(handle.exportJson())).build).toBe('roundtrip-build');

    handle.clear();
    expect(recorder.snapshot().completeBuckets).toHaveLength(0);
    expect(window.localStorage.getItem(PERF_STORAGE_KEY)).toBeNull();

    expect(() => importPerfTrace('{bad json')).toThrow();
    expect(() => importPerfTrace({ version: 2, completeBuckets: [] })).toThrow();
  });
});

describe('perf/hud', () => {
  it('detects ?perf query flags, throttles redraws to 2 Hz, and disposes cleanly', () => {
    expect(isPerfQueryEnabled('')).toBe(false);
    expect(isPerfQueryEnabled('?foo=1')).toBe(false);
    expect(isPerfQueryEnabled('?perf')).toBe(true);
    expect(isPerfQueryEnabled('?foo=1&perf=true')).toBe(true);
    expect(isPerfQueryEnabled('?perf=0')).toBe(false);

    const onClose = vi.fn();
    const hiddenHud = createPerfHud({ showFps: false, search: '' });
    expect(hiddenHud.isVisible()).toBe(false);
    expect(hiddenHud.group.visible).toBe(false);
    expect(
      hiddenHud.update(1000, { fps: 72, worstFrameMs: 13.9, drawCalls: 100, activeEnemies: 5 }),
    ).toBe(false);
    hiddenHud.dispose();

    const hud = createPerfHud({ search: '?perf', onClose });
    expect(PERF_HUD_UPDATE_INTERVAL_MS).toBe(500);
    expect(hud.isVisible()).toBe(true);
    expect(hud.group.visible).toBe(true);

    expect(
      hud.update(1000, { fps: 72, worstFrameMs: 13.9, drawCalls: 140, activeEnemies: 11 }),
    ).toBe(true);
    expect(
      hud.update(1250, { fps: 70, worstFrameMs: 14.3, drawCalls: 145, activeEnemies: 12 }),
    ).toBe(false);
    expect(
      hud.update(1500, { fps: 72, worstFrameMs: 13.8, drawCalls: 138, activeEnemies: 9 }),
    ).toBe(true);

    const statsLabel = hud.group.getObjectByName('perf-hud-stats');
    expect(statsLabel?.userData.labelText).toBe('draws 138 | enemies 9');

    const closeBtn = hud.gauge.root.getObjectByName('perf-gauge-close');
    expect(closeBtn).toBeTruthy();
    if (closeBtn) hud.activate(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(hud.isVisible()).toBe(false);
    expect(hud.group.visible).toBe(false);

    hud.setVisible(true);
    expect(hud.isVisible()).toBe(true);
    expect(
      hud.update(1600, { fps: 68, worstFrameMs: 15.1, drawCalls: 150, activeEnemies: 15 }),
    ).toBe(true);

    hud.dispose();
  });
});

describe('scripts/perf-quest helpers', () => {
  it('matches Table War XR origins and rejects unrelated URLs', () => {
    expect(isMatchingTargetUrl('https://table-war-xr.pardev.net/')).toBe(true);
    expect(isMatchingTargetUrl('https://table-war-xr.pardev.net/?perf')).toBe(true);
    expect(isMatchingTargetUrl('http://localhost:4274/')).toBe(true);
    expect(isMatchingTargetUrl('http://localhost:4274/?perf')).toBe(true);
    expect(isMatchingTargetUrl('http://127.0.0.1:4275/')).toBe(true);
    expect(isMatchingTargetUrl('https://table-war-xr.pardev.net.evil.example/')).toBe(false);
    expect(isMatchingTargetUrl('https://rift-bastion.pardev.net/')).toBe(false);
    expect(isMatchingTargetUrl('http://localhost:4272/')).toBe(false);
    expect(isMatchingTargetUrl('http://192.0.2.42:4274/', '192.0.2.42')).toBe(true);
  });

  it('parses and summarizes Quest VrApi logcat lines using PERF_FLOOR_FPS = 30', () => {
    const sampleLines = [
      'non-vrapi debug log line',
      '12-04 10:00:01.000 I/VrApi (2048): FPS=28/72,Prd=41ms,Stale=14,Fov=2,CPU4/GPU=4/4,Temp=34.0C/0.0C,App=22.40ms,GPU%=0.96,SF=1.00',
      '12-04 10:00:02.000 I/VrApi (2048): FPS=72/72,Prd=41ms,Stale=0,Fov=2,CPU4/GPU=4/4,Temp=35.5C/0.0C,App=10.20ms,GPU%=0.62,DSF=1.00',
      '12-04 10:00:03.000 I/VrApi (2048): FPS=68/72,Prd=41ms,Stale=1,Fov=2,CPU4/GPU=4/4,Temp=36.0C/0.0C,App=11.80ms,GPU%=0.71,DSF=1.00',
      '12-04 10:00:04.000 I/VrApi (2048): FPS=27/72,Prd=41ms,Stale=8,Fov=2,CPU4/GPU=4/4,Temp=36.8C/0.0C,App=24.50ms,GPU%=0.93,DSF=1.00',
    ];

    const parsed = parseVrApiLine(sampleLines[2] ?? '');
    expect(parsed).toMatchObject({
      fpsDelivered: 72,
      fpsTarget: 72,
      appGpuMs: 10.2,
      gpuPercent: 62,
      stale: 0,
      scaleFactor: 1.0,
      foveation: 2,
      cpuGpuLevels: '4/4',
      tempC: 35.5,
    });

    // Drop initial 1 warmup line (the 28 fps entry); remaining 27 fps entry fails 30 FPS floor
    const summary = summarizeVrApi(sampleLines, 1);
    expect(summary.totalLines).toBe(4);
    expect(summary.droppedWarmup).toBe(1);
    expect(summary.samples).toBe(3);
    expect(summary.floorFps).toBe(30);
    expect(summary.fpsMin).toBe(27);
    expect(summary.secondsBelowFloor).toBe(1);
    expect(summary.appGpuMaxMs).toBe(24.5);
    expect(summary.staleTotal).toBe(9);
    expect(summary.scaleFactor).toBe(1.0);
    expect(summary.foveation).toBe(2);
    expect(summary.maxTempC).toBe(36.8);
  });

  it('groups complete 1-second buckets into phase/mode/Hz report rows', () => {
    const recorder = createPerfRecorder({ build: 'report-test', storage: null });
    for (let i = 0; i <= 144; i += 1) {
      recorder.recordFrame(
        makeSample({
          nowMs: i * (1000 / 72),
          mode: 'mr',
          gameplayPhase: 'wave-4',
          drawCalls: 148,
          triangles: 210_000,
          activeEnemies: 18,
          activeRagdolls: 7,
          activeDecals: 30,
        }),
      );
    }

    const report = buildPerfReport(recorder.snapshot().completeBuckets, 'mr');
    expect(report['wave-4 / mr / 72Hz']).toEqual({
      seconds: 2,
      minimumFps: 72,
      meanFps: 72,
      belowFloor: 0,
      worstMs: 13.9,
      maxP95Ms: 13.9,
      avgDraws: 148,
      avgTriangles: 210_000,
      avgEnemies: 18,
      avgRagdolls: 7,
      avgDecals: 30,
    });
  });
});
