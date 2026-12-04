import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type AnchorStorage, createAnchors } from '@par/xr-workspace';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createIndexedDbAnchorStorage,
  createTableWarDb,
  DB_NAME,
  DB_VERSION,
  DEFAULT_PROFILE,
  HIGH_SCORES_LIMIT,
  type PlayerProfileV1,
  type TableWarDb,
} from '../src/persist/db.ts';
import {
  BACKUP_SCHEMA,
  BACKUP_SCHEMA_VERSION,
  exportBackupJson,
  importBackupJson,
  validateBackupPayload,
} from '../src/persist/export-import.ts';
import { DEFAULT_SETTINGS, type SettingsV1 } from '../src/persist/settings.ts';

const root = resolve(import.meta.dirname, '..');

let dbSeq = 0;
function nextDbName(): string {
  dbSeq += 1;
  return `table-war-xr-db-test-${dbSeq}-${Date.now()}`;
}

class FakeRigidTransform {
  constructor(
    readonly position: DOMPointInit,
    readonly orientation: DOMPointInit,
  ) {}
}

class FakeAnchor {
  readonly anchorSpace = {} as XRSpace;
  delete = vi.fn();
  requestPersistentHandle?: ReturnType<typeof vi.fn>;
  constructor(uuid?: string) {
    if (uuid) {
      this.requestPersistentHandle = vi.fn(async () => uuid);
    }
  }
}

class FakeXrSession extends EventTarget {
  persistentAnchors: string[];
  restorePersistentAnchor = vi.fn(async (uuid: string) => {
    if (!this.persistentAnchors.includes(uuid)) {
      throw new DOMException('unknown anchor', 'InvalidStateError');
    }
    return new FakeAnchor();
  });
  deletePersistentAnchor = vi.fn(async () => {});

  constructor(persistentAnchors: string[]) {
    super();
    this.persistentAnchors = persistentAnchors;
  }
}

describe('persist/db & export-import', () => {
  beforeEach(() => {
    vi.stubGlobal('XRRigidTransform', FakeRigidTransform);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has zero three or @dimforge/rapier3d-compat imports in persist modules', () => {
    for (const relPath of ['src/persist/db.ts', 'src/persist/export-import.ts']) {
      const source = readFileSync(join(root, relPath), 'utf8');
      expect(source).not.toMatch(/from\s+['"]three['"]/);
      expect(source).not.toMatch(/from\s+['"]@dimforge\/rapier3d-compat['"]/);
    }
    expect(DB_NAME).toBe('table-war-xr-db');
    expect(DB_VERSION).toBe(1);
  });

  it('persists settings, profile, high scores, and anchor UUIDs across close and re-open', async () => {
    const dbName = nextDbName();
    const db1 = createTableWarDb({ dbName });

    expect(await db1.getSettings()).toEqual(DEFAULT_SETTINGS);
    expect(await db1.getProfile()).toEqual(DEFAULT_PROFILE);
    expect(await db1.getHighScores()).toEqual([]);
    expect(await db1.getAnchorUuids()).toEqual([]);

    const nextSettings: SettingsV1 = {
      ...DEFAULT_SETTINGS,
      showFps: true,
      fixedFoveation: 0.75,
      framebufferScale: 1.1,
      seatedMode: true,
      tableDistanceCm: 68,
      tableHeightOffsetCm: -10,
      roomOcclusion: 'mesh',
      goreIntensity: 'reduced',
      qualityTier: 'high',
      masterVolume: 0.7,
      musicVolume: 0.4,
      sfxVolume: 0.95,
    };
    await db1.saveSettings(nextSettings);

    const runResult = await db1.awardRunRewards({
      wave: 7,
      score: 4250,
      kills: 84,
      dismemberments: 31,
      metaSoulsEarned: 120,
      mode: 'mr',
      timestampMs: 1_700_000_000_000,
    });
    expect(runResult.rank).toBe(1);
    expect(runResult.profile).toEqual({
      version: 1,
      metaSouls: 120,
      unlockedNodes: [],
      upgradeLevels: {},
      lifetimeKills: 84,
      lifetimeDismemberments: 31,
      lifetimeRuns: 1,
      highestWave: 7,
    });

    const spend = await db1.spendMetaSouls(45, 'keep_max_hp', 'keep_max_hp');
    expect(spend.ok).toBe(true);
    expect(spend.profile.metaSouls).toBe(75);
    expect(spend.profile.unlockedNodes).toEqual(['keep_max_hp']);
    expect(spend.profile.upgradeLevels).toEqual({ keep_max_hp: 1 });

    await db1.saveAnchorUuids(['anchor-table-1', 'anchor-floor-2']);
    db1.close();

    // Re-open with a fresh DB instance against the same IndexedDB database name.
    const db2 = createTableWarDb({ dbName });
    await db2.ready();

    expect(await db2.getSettings()).toEqual(nextSettings);
    expect(await db2.getProfile()).toEqual({
      version: 1,
      metaSouls: 75,
      unlockedNodes: ['keep_max_hp'],
      upgradeLevels: { keep_max_hp: 1 },
      lifetimeKills: 84,
      lifetimeDismemberments: 31,
      lifetimeRuns: 1,
      highestWave: 7,
    });
    const scores2 = await db2.getHighScores();
    expect(scores2).toHaveLength(1);
    expect(scores2[0]).toMatchObject({
      wave: 7,
      score: 4250,
      kills: 84,
      dismemberments: 31,
      mode: 'mr',
      timestampMs: 1_700_000_000_000,
    });
    expect(await db2.getAnchorUuids()).toEqual(['anchor-table-1', 'anchor-floor-2']);
    db2.close();
  });

  it('sorts high scores descending by score, wave, kills and caps at top 20', async () => {
    const dbName = nextDbName();
    const db = createTableWarDb({ dbName });

    // Insert 25 runs with varied scores plus explicit tie-breakers on score and wave.
    const inputs = [
      // Lowest scores that should be evicted when capped at 20
      { wave: 1, score: 100, kills: 5, dismemberments: 1, metaSoulsEarned: 5, mode: 'mr' as const },
      { wave: 1, score: 150, kills: 6, dismemberments: 2, metaSoulsEarned: 5, mode: 'vr' as const },
      { wave: 2, score: 200, kills: 8, dismemberments: 2, metaSoulsEarned: 5, mode: 'mr' as const },
      { wave: 2, score: 250, kills: 9, dismemberments: 3, metaSoulsEarned: 5, mode: 'vr' as const },
      {
        wave: 3,
        score: 300,
        kills: 10,
        dismemberments: 3,
        metaSoulsEarned: 5,
        mode: 'mr' as const,
      },
      // Top 20 range (scores 400..2200) plus tie-break entries at score = 5000
      {
        wave: 4,
        score: 400,
        kills: 12,
        dismemberments: 4,
        metaSoulsEarned: 10,
        mode: 'mr' as const,
      },
      {
        wave: 4,
        score: 500,
        kills: 15,
        dismemberments: 4,
        metaSoulsEarned: 10,
        mode: 'vr' as const,
      },
      {
        wave: 5,
        score: 600,
        kills: 18,
        dismemberments: 5,
        metaSoulsEarned: 10,
        mode: 'mr' as const,
      },
      {
        wave: 5,
        score: 700,
        kills: 20,
        dismemberments: 6,
        metaSoulsEarned: 10,
        mode: 'vr' as const,
      },
      {
        wave: 6,
        score: 800,
        kills: 22,
        dismemberments: 7,
        metaSoulsEarned: 10,
        mode: 'mr' as const,
      },
      {
        wave: 6,
        score: 900,
        kills: 24,
        dismemberments: 8,
        metaSoulsEarned: 10,
        mode: 'vr' as const,
      },
      {
        wave: 7,
        score: 1000,
        kills: 26,
        dismemberments: 9,
        metaSoulsEarned: 15,
        mode: 'mr' as const,
      },
      {
        wave: 7,
        score: 1100,
        kills: 28,
        dismemberments: 10,
        metaSoulsEarned: 15,
        mode: 'vr' as const,
      },
      {
        wave: 8,
        score: 1200,
        kills: 30,
        dismemberments: 11,
        metaSoulsEarned: 15,
        mode: 'mr' as const,
      },
      {
        wave: 8,
        score: 1300,
        kills: 32,
        dismemberments: 12,
        metaSoulsEarned: 15,
        mode: 'vr' as const,
      },
      {
        wave: 9,
        score: 1400,
        kills: 34,
        dismemberments: 13,
        metaSoulsEarned: 15,
        mode: 'mr' as const,
      },
      {
        wave: 9,
        score: 1500,
        kills: 36,
        dismemberments: 14,
        metaSoulsEarned: 20,
        mode: 'vr' as const,
      },
      {
        wave: 10,
        score: 1600,
        kills: 38,
        dismemberments: 15,
        metaSoulsEarned: 20,
        mode: 'mr' as const,
      },
      {
        wave: 10,
        score: 1700,
        kills: 40,
        dismemberments: 16,
        metaSoulsEarned: 20,
        mode: 'vr' as const,
      },
      {
        wave: 11,
        score: 1800,
        kills: 42,
        dismemberments: 17,
        metaSoulsEarned: 20,
        mode: 'mr' as const,
      },
      {
        wave: 11,
        score: 1900,
        kills: 44,
        dismemberments: 18,
        metaSoulsEarned: 20,
        mode: 'vr' as const,
      },
      // Exact score/wave tie-breakers at top (score 5000):
      {
        wave: 12,
        score: 5000,
        kills: 50,
        dismemberments: 20,
        metaSoulsEarned: 30,
        mode: 'mr' as const,
      },
      {
        wave: 13,
        score: 5000,
        kills: 45,
        dismemberments: 20,
        metaSoulsEarned: 30,
        mode: 'vr' as const,
      },
      {
        wave: 13,
        score: 5000,
        kills: 65,
        dismemberments: 25,
        metaSoulsEarned: 30,
        mode: 'mr' as const,
      },
      {
        wave: 14,
        score: 5000,
        kills: 40,
        dismemberments: 18,
        metaSoulsEarned: 30,
        mode: 'vr' as const,
      },
    ];

    for (let i = 0; i < inputs.length; i++) {
      await db.awardRunRewards({ ...inputs[i], timestampMs: 10_000 + i });
    }

    // Verify middle-of-board rank calculation (new score 1550 should land between 1600 and 1500)
    const rankedRun = await db.awardRunRewards({
      wave: 9,
      score: 1550,
      kills: 35,
      dismemberments: 10,
      metaSoulsEarned: 20,
      mode: 'mr',
      timestampMs: 19_999,
    });
    expect(rankedRun.rank).toBe(9);

    // Run outside top 20 returns rank = null while still incrementing lifetime stats.
    const outsideTop20 = await db.awardRunRewards({
      wave: 1,
      score: 50,
      kills: 3,
      dismemberments: 1,
      metaSoulsEarned: -999, // negative metaSoulsEarned is clamped to 0
      mode: 'mr',
      timestampMs: 20_000,
    });
    expect(outsideTop20.rank).toBeNull();
    expect(outsideTop20.highScores).toHaveLength(HIGH_SCORES_LIMIT);

    // Check top 4 tie-break order:
    // #1: score 5000, wave 14, kills 40
    // #2: score 5000, wave 13, kills 65
    // #3: score 5000, wave 13, kills 45
    // #4: score 5000, wave 12, kills 50
    expect(outsideTop20.highScores.slice(0, 4).map((e) => [e.score, e.wave, e.kills])).toEqual([
      [5000, 14, 40],
      [5000, 13, 65],
      [5000, 13, 45],
      [5000, 12, 50],
    ]);
    // 20th entry should be score 500 (scores 50, 100, 150, 200, 250, 300, 400 truncated)
    expect(outsideTop20.highScores[19].score).toBe(500);

    // Check profile lifetime stats accumulated across all 27 runs
    const expectedMetaSouls = inputs.reduce((sum, item) => sum + item.metaSoulsEarned, 0) + 20;
    expect(expectedMetaSouls).toBe(400);
    expect(outsideTop20.profile.lifetimeRuns).toBe(27);
    expect(outsideTop20.profile.highestWave).toBe(14);
    expect(outsideTop20.profile.metaSouls).toBe(expectedMetaSouls);

    db.close();
  });

  it('spendMetaSouls prevents negative balances, rejects invalid costs, and persists unlocks/upgrades', async () => {
    const dbName = nextDbName();
    const db1 = createTableWarDb({ dbName });

    await db1.awardRunRewards({
      wave: 4,
      score: 1000,
      kills: 20,
      dismemberments: 5,
      metaSoulsEarned: 100,
      mode: 'vr',
      timestampMs: 5000,
    });

    // Reject negative, NaN, Infinity, non-integer, and over-budget costs
    const negRes = await db1.spendMetaSouls(-10, 'cheat_node');
    expect(negRes.ok).toBe(false);
    expect(negRes.profile.metaSouls).toBe(100);
    expect(negRes.reason).toBeTruthy();

    const nanRes = await db1.spendMetaSouls(Number.NaN, 'nan_node');
    expect(nanRes.ok).toBe(false);
    expect(nanRes.profile.metaSouls).toBe(100);

    const infRes = await db1.spendMetaSouls(Number.POSITIVE_INFINITY, 'inf_node');
    expect(infRes.ok).toBe(false);
    expect(infRes.profile.metaSouls).toBe(100);

    const fracRes = await db1.spendMetaSouls(12.5, 'frac_node');
    expect(fracRes.ok).toBe(false);
    expect(fracRes.profile.metaSouls).toBe(100);

    const overRes = await db1.spendMetaSouls(101, 'too_expensive');
    expect(overRes.ok).toBe(false);
    expect(overRes.profile.metaSouls).toBe(100);
    expect(overRes.profile.unlockedNodes).toEqual([]);

    for (const unsafeKey of ['__proto__', 'constructor', 'prototype']) {
      const unsafeRes = await db1.spendMetaSouls(25, 'blocked_unlock', unsafeKey);
      expect(unsafeRes.ok).toBe(false);
      expect(unsafeRes.reason).toBe('Invalid upgrade key');
      expect(unsafeRes.profile.metaSouls).toBe(100);
      expect(unsafeRes.profile.unlockedNodes).toEqual([]);
      expect(Object.hasOwn(unsafeRes.profile.upgradeLevels, unsafeKey)).toBe(false);
    }

    // Valid purchases (including upgrade increments + deduplicated unlockNodeId + cost 0)
    const freeRes = await db1.spendMetaSouls(0, 'bare_hands');
    expect(freeRes.ok).toBe(true);
    expect(freeRes.profile.metaSouls).toBe(100);
    expect(freeRes.profile.unlockedNodes).toEqual(['bare_hands']);

    const p1 = await db1.spendMetaSouls(40, 'wall_durability', 'wall_durability');
    expect(p1.ok).toBe(true);
    expect(p1.profile.metaSouls).toBe(60);
    expect(p1.profile.unlockedNodes).toEqual(['bare_hands', 'wall_durability']);
    expect(p1.profile.upgradeLevels).toEqual({ wall_durability: 1 });

    const p2 = await db1.spendMetaSouls(60, 'wall_durability', 'wall_durability');
    expect(p2.ok).toBe(true);
    expect(p2.profile.metaSouls).toBe(0);
    expect(p2.profile.unlockedNodes).toEqual(['bare_hands', 'wall_durability']);
    expect(p2.profile.upgradeLevels).toEqual({ wall_durability: 2 });

    // Further spend must fail cleanly at 0 balance
    const emptyRes = await db1.spendMetaSouls(1, 'starting_gold', 'starting_gold');
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.profile.metaSouls).toBe(0);

    db1.close();

    const db2 = createTableWarDb({ dbName });
    const reloadedProfile = await db2.getProfile();
    expect(reloadedProfile.metaSouls).toBe(0);
    expect(reloadedProfile.unlockedNodes).toEqual(['bare_hands', 'wall_durability']);
    expect(reloadedProfile.upgradeLevels).toEqual({ wall_durability: 2 });
    db2.close();
  });

  it('serializes concurrent mutations without clobbering rewards or spends', async () => {
    const dbName = nextDbName();
    const db = createTableWarDb({ dbName });

    const [r1, r2, s1] = await Promise.all([
      db.awardRunRewards({
        wave: 2,
        score: 300,
        kills: 10,
        dismemberments: 3,
        metaSoulsEarned: 30,
        mode: 'mr',
        timestampMs: 1000,
      }),
      db.awardRunRewards({
        wave: 5,
        score: 900,
        kills: 25,
        dismemberments: 8,
        metaSoulsEarned: 50,
        mode: 'vr',
        timestampMs: 2000,
      }),
      db.spendMetaSouls(45, 'starting_gold', 'starting_gold'),
    ]);

    expect(r1.profile.lifetimeRuns).toBe(1);
    expect(r2.profile.lifetimeRuns).toBe(2);
    expect(s1.ok).toBe(true);
    expect(s1.profile.metaSouls).toBe(35);

    const finalProfile = await db.getProfile();
    expect(finalProfile.metaSouls).toBe(35);
    expect(finalProfile.lifetimeKills).toBe(35);
    expect(finalProfile.lifetimeDismemberments).toBe(11);
    expect(finalProfile.lifetimeRuns).toBe(2);
    expect(finalProfile.highestWave).toBe(5);
    expect(await db.getHighScores()).toHaveLength(2);

    db.close();
  });

  it('createAnchorStorage and createIndexedDbAnchorStorage satisfy @par/xr-workspace AnchorStorage contract', async () => {
    const dbName = nextDbName();
    const db1 = createTableWarDb({ dbName });
    const storage1: AnchorStorage = db1.createAnchorStorage();

    // Wire directly into @par/xr-workspace createAnchors({ storage })
    const session = new FakeXrSession(['anchor-keep-1', 'anchor-keep-2']);
    const anchors1 = createAnchors({ storage: storage1 });
    const frame = {
      session,
      createAnchor: vi.fn(async () => new FakeAnchor('anchor-keep-1')),
      getPose: vi.fn(),
    } as unknown as XRFrame;

    const keepObj = new THREE.Object3D();
    const handle = await anchors1.attach(
      keepObj,
      frame,
      { matrix: new THREE.Matrix4() },
      {} as XRSpace,
      { persist: true },
    );
    expect(handle?.uuid).toBe('anchor-keep-1');
    expect(storage1.load()).toEqual(['anchor-keep-1']);

    // Additional save via standalone adapter updates DB + cache
    const adapter = createIndexedDbAnchorStorage(db1);
    adapter.save(['anchor-keep-1', 'anchor-keep-2']);
    expect(storage1.load()).toEqual(['anchor-keep-1', 'anchor-keep-2']);

    await db1.flushPending();
    db1.close();

    // Reopen and hydrate cache for synchronous AnchorStorage.load()
    const db2 = createTableWarDb({ dbName });
    await db2.ready();
    const storage2: AnchorStorage = createIndexedDbAnchorStorage(db2);
    expect(storage2.load()).toEqual(['anchor-keep-1', 'anchor-keep-2']);

    const anchors2 = createAnchors({ storage: storage2 });
    const restoredKeep = new THREE.Object3D();
    const restoredCount = await anchors2.restoreAll(session as unknown as XRSession, (uuid) =>
      uuid === 'anchor-keep-1' ? restoredKeep : null,
    );
    expect(restoredCount).toBe(1);
    expect(anchors2.handle(restoredKeep)?.uuid).toBe('anchor-keep-1');

    // Detach with forget removes persistent uuid and persists across reopen
    await anchors2.detach(restoredKeep, { forget: true });
    expect(storage2.load()).toEqual(['anchor-keep-2']);
    await db2.flushPending();
    db2.close();

    const db3 = createTableWarDb({ dbName });
    expect(await db3.getAnchorUuids()).toEqual(['anchor-keep-2']);
    db3.close();

    // Unawaited sync AnchorStorage.save() immediately before close() still flushes to IndexedDB
    const db4Name = nextDbName();
    const db4 = createTableWarDb({ dbName: db4Name });
    db4.createAnchorStorage().save(['flush-on-close-uuid']);
    db4.close();
    const db5 = createTableWarDb({ dbName: db4Name });
    await db5.ready();
    expect(await db5.getAnchorUuids()).toEqual(['flush-on-close-uuid']);
    expect(db5.createAnchorStorage().load()).toEqual(['flush-on-close-uuid']);
    db5.close();
  });

  it('exportBackupJson / importBackupJson roundtrips full DB state and rejects invalid payloads without clobbering existing data', async () => {
    const dbName1 = nextDbName();
    const db1 = createTableWarDb({ dbName: dbName1 });

    const customSettings: SettingsV1 = {
      ...DEFAULT_SETTINGS,
      showFps: true,
      seatedMode: true,
      tableDistanceCm: 70,
      qualityTier: 'high',
    };
    await db1.saveSettings(customSettings);
    await db1.awardRunRewards({
      wave: 9,
      score: 6400,
      kills: 112,
      dismemberments: 44,
      metaSoulsEarned: 250,
      mode: 'mr',
      timestampMs: 1_700_000_123_456,
    });
    await db1.spendMetaSouls(75, 'spear_mastery', 'spear_mastery');
    await db1.saveAnchorUuids(['anchor-a', 'anchor-b']);

    const exportedJson = await exportBackupJson(db1);
    const parsedExport = JSON.parse(exportedJson) as Record<string, unknown>;
    expect(parsedExport.schema).toBe(BACKUP_SCHEMA);
    expect(parsedExport.version).toBe(BACKUP_SCHEMA_VERSION);

    // Import into a brand new database and verify exact restoration across reopen
    const dbName2 = nextDbName();
    const db2 = createTableWarDb({ dbName: dbName2 });
    const importOk = await importBackupJson(db2, exportedJson);
    expect(importOk.ok).toBe(true);
    db2.close();

    const db2Reopened = createTableWarDb({ dbName: dbName2 });
    await db2Reopened.ready();
    expect(await db2Reopened.getSettings()).toEqual(customSettings);
    expect(await db2Reopened.getProfile()).toEqual(await db1.getProfile());
    expect(await db2Reopened.getHighScores()).toEqual(await db1.getHighScores());
    expect(await db2Reopened.getAnchorUuids()).toEqual(['anchor-a', 'anchor-b']);
    expect(db2Reopened.createAnchorStorage().load()).toEqual(['anchor-a', 'anchor-b']);

    // Snapshot pre-existing DB1 state to prove failed imports leave everything intact
    const expectedBefore = await db1.exportSnapshot();

    const invalidInputs: string[] = [
      '{corrupt json!!!',
      JSON.stringify({ ...parsedExport, version: 99 }),
      JSON.stringify({ ...parsedExport, schema: 'wrong-schema' }),
      JSON.stringify({
        ...parsedExport,
        profile: { ...(parsedExport.profile as PlayerProfileV1), metaSouls: -5 },
      }),
      JSON.stringify({
        ...parsedExport,
        profile: { ...(parsedExport.profile as PlayerProfileV1), lifetimeKills: -1 },
      }),
      JSON.stringify({
        ...parsedExport,
        highScores: [
          {
            id: 'bad-run',
            wave: 3,
            score: 100,
            kills: 10,
            dismemberments: 2,
            mode: 'ar',
            timestampMs: 1000,
          },
        ],
      }),
      JSON.stringify({ ...parsedExport, anchors: ['ok', 42] }),
      JSON.stringify({ ...parsedExport, settings: { version: 99 } }),
    ];

    for (const badJson of invalidInputs) {
      const result = await importBackupJson(db1, badJson);
      expect(result.ok).toBe(false);
    }

    // Re-open db1 to confirm nothing in IndexedDB was modified or clobbered
    db1.close();
    const db1Reopened = createTableWarDb({ dbName: dbName1 });
    expect(await db1Reopened.getSettings()).toEqual(expectedBefore.settings);
    expect(await db1Reopened.getProfile()).toEqual(expectedBefore.profile);
    expect(await db1Reopened.getHighScores()).toEqual(expectedBefore.highScores);
    expect(await db1Reopened.getAnchorUuids()).toEqual(expectedBefore.anchors);

    db1Reopened.close();
    db2Reopened.close();
  });

  it('validateBackupPayload normalizes valid settings and rejects malformed payloads directly', () => {
    expect(validateBackupPayload(null).ok).toBe(false);
    expect(validateBackupPayload([]).ok).toBe(false);

    const valid = validateBackupPayload({
      schema: BACKUP_SCHEMA,
      version: 1,
      exportedAt: '2026-12-04T00:00:00.000Z',
      settings: {
        version: 1,
        fixedFoveation: 3.5, // clamped to 1
        tableDistanceCm: 10, // clamped to 35
      },
      profile: {
        version: 1,
        metaSouls: 10,
        unlockedNodes: ['n1', 'n1'],
        upgradeLevels: { n1: 2 },
        lifetimeKills: 5,
        lifetimeDismemberments: 1,
        lifetimeRuns: 1,
        highestWave: 2,
      },
      highScores: [],
      anchors: ['a1', 'a1'],
    });

    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.settings.fixedFoveation).toBe(1);
      expect(valid.data.settings.tableDistanceCm).toBe(35);
      expect(valid.data.profile.unlockedNodes).toEqual(['n1']);
      expect(valid.data.anchors).toEqual(['a1']);
    }

    // Rejects fractional metaSouls and invalid upgradeLevels
    expect(
      validateBackupPayload({
        schema: BACKUP_SCHEMA,
        version: 1,
        exportedAt: '2026-12-04T00:00:00.000Z',
        settings: DEFAULT_SETTINGS,
        profile: { ...DEFAULT_PROFILE, metaSouls: 2.5 },
        highScores: [],
        anchors: [],
      }).ok,
    ).toBe(false);

    expect(
      validateBackupPayload({
        schema: BACKUP_SCHEMA,
        version: 1,
        exportedAt: '2026-12-04T00:00:00.000Z',
        settings: DEFAULT_SETTINGS,
        profile: { ...DEFAULT_PROFILE, upgradeLevels: { hp: -1 } },
        highScores: [],
        anchors: [],
      }).ok,
    ).toBe(false);

    const protoPayload = JSON.parse(
      JSON.stringify({
        schema: BACKUP_SCHEMA,
        version: 1,
        exportedAt: '2026-12-04T00:00:00.000Z',
        settings: DEFAULT_SETTINGS,
        profile: { ...DEFAULT_PROFILE, upgradeLevels: { ['__proto__']: 2 } },
        highScores: [],
        anchors: [],
      }),
    ) as unknown;
    expect(validateBackupPayload(protoPayload).ok).toBe(false);
  });

  it('falls back gracefully in memory when IndexedDB is unavailable or open throws', async () => {
    const nullDb: TableWarDb = createTableWarDb({ indexedDB: null });
    await nullDb.ready();
    await nullDb.saveSettings({ ...DEFAULT_SETTINGS, showFps: true });
    expect((await nullDb.getSettings()).showFps).toBe(true);

    const reward = await nullDb.awardRunRewards({
      wave: 3,
      score: 500,
      kills: 15,
      dismemberments: 4,
      metaSoulsEarned: 25,
      mode: 'mr',
    });
    expect(reward.rank).toBe(1);
    expect((await nullDb.spendMetaSouls(10, 'node_x')).ok).toBe(true);
    expect((await nullDb.getProfile()).metaSouls).toBe(15);

    const storage = nullDb.createAnchorStorage();
    storage.save(['mem-anchor-1']);
    expect(storage.load()).toEqual(['mem-anchor-1']);
    await nullDb.flushPending();
    expect(await nullDb.getAnchorUuids()).toEqual(['mem-anchor-1']);
    nullDb.close();

    const throwingIdb = {
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    const errDb = createTableWarDb({ indexedDB: throwingIdb });
    await errDb.saveAnchorUuids(['fallback-anchor']);
    expect(await errDb.getAnchorUuids()).toEqual(['fallback-anchor']);
    errDb.close();
  });
});
