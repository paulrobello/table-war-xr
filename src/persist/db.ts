import type { AnchorStorage } from '@par/xr-workspace';
import { DEFAULT_SETTINGS, normalizeSettings, type SettingsV1 } from './settings.ts';

export type { AnchorStorage };

export const DB_NAME = 'table-war-xr-db';
export const DB_VERSION = 1;

export const STORE_SETTINGS = 'settings';
export const STORE_PROFILE = 'profile';
export const STORE_HIGH_SCORES = 'highScores';
export const STORE_ANCHORS = 'anchors';

export const KEY_SETTINGS = 'v1';
export const KEY_PROFILE = 'main';
export const KEY_HIGH_SCORES = 'list';
export const KEY_ANCHORS = 'uuids';

export const PROFILE_VERSION = 1 as const;
export const HIGH_SCORES_LIMIT = 20;

export const BACKUP_SCHEMA = 'table-war-xr-backup' as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;

export type RunMode = 'mr' | 'vr';

export interface PlayerProfileV1 {
  version: typeof PROFILE_VERSION;
  metaSouls: number;
  unlockedNodes: string[];
  upgradeLevels: Record<string, number>;
  lifetimeKills: number;
  lifetimeDismemberments: number;
  lifetimeRuns: number;
  highestWave: number;
}

export interface HighScoreEntry {
  id: string;
  wave: number;
  score: number;
  kills: number;
  dismemberments: number;
  mode: RunMode;
  timestampMs: number;
}

export interface TableWarBackupV1 {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_SCHEMA_VERSION;
  exportedAt: string;
  settings: SettingsV1;
  profile: PlayerProfileV1;
  highScores: HighScoreEntry[];
  anchors: string[];
}

export interface AwardRunRewardsInput {
  wave: number;
  score: number;
  kills: number;
  dismemberments: number;
  metaSoulsEarned: number;
  mode: RunMode;
  timestampMs?: number;
}

export interface AwardRunRewardsResult {
  profile: PlayerProfileV1;
  highScores: HighScoreEntry[];
  rank: number | null;
}

export interface SpendMetaSoulsResult {
  ok: boolean;
  profile: PlayerProfileV1;
  reason?: string;
}

export interface TableWarDbOptions {
  dbName?: string;
  indexedDB?: IDBFactory | null;
}

export interface TableWarDb {
  getSettings(): Promise<SettingsV1>;
  saveSettings(next: SettingsV1): Promise<SettingsV1>;
  getProfile(): Promise<PlayerProfileV1>;
  saveProfile(next: PlayerProfileV1): Promise<PlayerProfileV1>;
  awardRunRewards(input: AwardRunRewardsInput): Promise<AwardRunRewardsResult>;
  spendMetaSouls(
    cost: number,
    unlockNodeId?: string,
    upgradeKey?: string,
  ): Promise<SpendMetaSoulsResult>;
  getHighScores(): Promise<HighScoreEntry[]>;
  getAnchorUuids(): Promise<string[]>;
  saveAnchorUuids(uuids: readonly string[]): Promise<void>;
  createAnchorStorage(): AnchorStorage;
  exportSnapshot(): Promise<TableWarBackupV1>;
  replaceAll(snapshot: TableWarBackupV1): Promise<void>;
  ready(): Promise<void>;
  flushPending(): Promise<void>;
  close(): void;
}

type StoreName =
  | typeof STORE_SETTINGS
  | typeof STORE_PROFILE
  | typeof STORE_HIGH_SCORES
  | typeof STORE_ANCHORS;

interface MemoryState {
  settings: SettingsV1;
  profile: PlayerProfileV1;
  highScores: HighScoreEntry[];
  anchors: string[];
}

interface AnchorSyncHandle {
  getCached(): string[];
  saveSync(uuids: readonly string[]): void;
}

const anchorSyncHandles = new WeakMap<TableWarDb, AnchorSyncHandle>();

export const DEFAULT_PROFILE: Readonly<PlayerProfileV1> = Object.freeze({
  version: PROFILE_VERSION,
  metaSouls: 0,
  unlockedNodes: Object.freeze([]) as unknown as string[],
  upgradeLevels: Object.freeze({}) as Record<string, number>,
  lifetimeKills: 0,
  lifetimeDismemberments: 0,
  lifetimeRuns: 0,
  highestWave: 0,
});

let globalRunSeq = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUnsafePropertyKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

function toNonNegInt(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.floor(value));
}

function toNonNegFinite(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

function normalizeMode(value: unknown): RunMode {
  return value === 'vr' ? 'vr' : 'mr';
}

export function cloneProfile(profile: PlayerProfileV1): PlayerProfileV1 {
  return {
    version: PROFILE_VERSION,
    metaSouls: profile.metaSouls,
    unlockedNodes: [...profile.unlockedNodes],
    upgradeLevels: { ...profile.upgradeLevels },
    lifetimeKills: profile.lifetimeKills,
    lifetimeDismemberments: profile.lifetimeDismemberments,
    lifetimeRuns: profile.lifetimeRuns,
    highestWave: profile.highestWave,
  };
}

export function cloneHighScores(entries: readonly HighScoreEntry[]): HighScoreEntry[] {
  return entries.map((entry) => ({ ...entry }));
}

export function normalizeProfile(raw: unknown): PlayerProfileV1 {
  if (!isRecord(raw)) {
    return cloneProfile(DEFAULT_PROFILE);
  }
  if (raw.version !== undefined && raw.version !== PROFILE_VERSION) {
    return cloneProfile(DEFAULT_PROFILE);
  }

  const unlockedNodes: string[] = [];
  if (Array.isArray(raw.unlockedNodes)) {
    const seen = new Set<string>();
    for (const item of raw.unlockedNodes) {
      if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
        seen.add(item);
        unlockedNodes.push(item);
      }
    }
  }

  const upgradeLevels: Record<string, number> = {};
  if (isRecord(raw.upgradeLevels)) {
    for (const [key, level] of Object.entries(raw.upgradeLevels)) {
      if (
        key.length > 0 &&
        !isUnsafePropertyKey(key) &&
        typeof level === 'number' &&
        Number.isFinite(level) &&
        level >= 0
      ) {
        upgradeLevels[key] = Math.floor(level);
      }
    }
  }

  return {
    version: PROFILE_VERSION,
    metaSouls: toNonNegInt(raw.metaSouls, 0),
    unlockedNodes,
    upgradeLevels,
    lifetimeKills: toNonNegInt(raw.lifetimeKills, 0),
    lifetimeDismemberments: toNonNegInt(raw.lifetimeDismemberments, 0),
    lifetimeRuns: toNonNegInt(raw.lifetimeRuns, 0),
    highestWave: toNonNegInt(raw.highestWave, 0),
  };
}

export function compareHighScores(a: HighScoreEntry, b: HighScoreEntry): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.wave !== a.wave) return b.wave - a.wave;
  if (b.kills !== a.kills) return b.kills - a.kills;
  if (b.dismemberments !== a.dismemberments) return b.dismemberments - a.dismemberments;
  if (a.timestampMs !== b.timestampMs) return a.timestampMs - b.timestampMs;
  return a.id.localeCompare(b.id);
}

export function normalizeHighScores(raw: unknown): HighScoreEntry[] {
  if (!Array.isArray(raw)) return [];
  const valid: HighScoreEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== 'string' || item.id.length === 0) continue;
    valid.push({
      id: item.id,
      wave: toNonNegInt(item.wave, 0),
      score: toNonNegInt(item.score, 0),
      kills: toNonNegInt(item.kills, 0),
      dismemberments: toNonNegInt(item.dismemberments, 0),
      mode: normalizeMode(item.mode),
      timestampMs: toNonNegFinite(item.timestampMs, 0),
    });
  }
  valid.sort(compareHighScores);
  return valid.slice(0, HIGH_SCORES_LIMIT);
}

export function normalizeAnchorUuids(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function createRunId(timestampMs: number): string {
  globalRunSeq += 1;
  const suffix =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `run-${timestampMs}-${globalRunSeq}-${suffix}`;
}

function resolveIndexedDB(override?: IDBFactory | null): IDBFactory | null {
  if (override !== undefined) return override;
  try {
    return typeof globalThis !== 'undefined' && globalThis.indexedDB ? globalThis.indexedDB : null;
  } catch {
    return null;
  }
}

function openTableWarDatabase(factory: IDBFactory, dbName: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = factory.open(dbName, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS);
        }
        if (!db.objectStoreNames.contains(STORE_PROFILE)) {
          db.createObjectStore(STORE_PROFILE);
        }
        if (!db.objectStoreNames.contains(STORE_HIGH_SCORES)) {
          db.createObjectStore(STORE_HIGH_SCORES);
        }
        if (!db.objectStoreNames.contains(STORE_ANCHORS)) {
          db.createObjectStore(STORE_ANCHORS);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readStoreValue(
  db: IDBDatabase,
  storeName: StoreName,
  key: IDBValidKey,
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve({ ok: true, value: req.result });
      req.onerror = () => resolve({ ok: false });
      tx.onabort = () => resolve({ ok: false });
    } catch {
      resolve({ ok: false });
    }
  });
}

function readMultiStoreValues(
  db: IDBDatabase,
  requests: ReadonlyArray<{ store: StoreName; key: IDBValidKey }>,
): Promise<{ ok: true; values: unknown[] } | { ok: false }> {
  return new Promise((resolve) => {
    try {
      const storeNames = [...new Set(requests.map((entry) => entry.store))];
      const tx = db.transaction(storeNames, 'readonly');
      const values: unknown[] = new Array(requests.length);
      let settled = false;

      const fail = (): void => {
        if (!settled) {
          settled = true;
          resolve({ ok: false });
        }
      };

      for (let i = 0; i < requests.length; i++) {
        const { store, key } = requests[i];
        const req = tx.objectStore(store).get(key);
        req.onsuccess = () => {
          values[i] = req.result;
        };
        req.onerror = fail;
      }

      tx.oncomplete = () => {
        if (!settled) {
          settled = true;
          resolve({ ok: true, values });
        }
      };
      tx.onerror = fail;
      tx.onabort = fail;
    } catch {
      resolve({ ok: false });
    }
  });
}

function writeStoreEntries(
  db: IDBDatabase,
  entries: ReadonlyArray<{ store: StoreName; key: IDBValidKey; value: unknown }>,
): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const storeNames = [...new Set(entries.map((entry) => entry.store))];
      const tx = db.transaction(storeNames, 'readwrite');
      let settled = false;

      const finish = (ok: boolean): void => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      for (const entry of entries) {
        tx.objectStore(entry.store).put(entry.value, entry.key);
      }

      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Adapts a `TableWarDb` instance to `@par/xr-workspace`'s synchronous `AnchorStorage`
 * contract (`load(): string[]`, `save(uuids: string[]): void`) via an in-memory sync cache
 * backed by serialized IndexedDB writes.
 */
export function createIndexedDbAnchorStorage(db: TableWarDb): AnchorStorage {
  const syncHandle = anchorSyncHandles.get(db);
  if (syncHandle) {
    return {
      load(): string[] {
        return syncHandle.getCached();
      },
      save(uuids: string[]): void {
        syncHandle.saveSync(uuids);
      },
    };
  }

  let localCache: string[] = [];
  let localDirty = false;
  void db
    .getAnchorUuids()
    .then((uuids) => {
      if (!localDirty) {
        localCache = [...uuids];
      }
    })
    .catch(() => {});

  return {
    load(): string[] {
      return [...localCache];
    },
    save(uuids: string[]): void {
      localDirty = true;
      localCache = normalizeAnchorUuids(uuids);
      void db.saveAnchorUuids(localCache);
    },
  };
}

/**
 * Creates the unified versioned IndexedDB persistence store (`table-war-xr-db`, v1)
 * covering settings, player profile / meta-progression, top-20 high scores, and
 * persistent MR spatial anchor UUIDs, with graceful in-memory fallback.
 */
export function createTableWarDb(options: TableWarDbOptions = {}): TableWarDb {
  const dbName = options.dbName ?? DB_NAME;
  const idbFactory = resolveIndexedDB(options.indexedDB);

  let memoryState: MemoryState = {
    settings: { ...DEFAULT_SETTINGS },
    profile: cloneProfile(DEFAULT_PROFILE),
    highScores: [],
    anchors: [],
  };

  let cachedAnchors: string[] = [];
  let anchorSyncEpoch = 0;

  let closed = false;
  let idbDisabled = false;
  let openConnection: IDBDatabase | null = null;
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  let opChain: Promise<void> = Promise.resolve();
  let pendingCount = 0;

  const closeConnectionNow = (): void => {
    if (openConnection) {
      try {
        openConnection.close();
      } catch {
        // Ignore close errors during teardown.
      }
      openConnection = null;
    }
    dbPromise = null;
  };

  const disableIdb = (): void => {
    idbDisabled = true;
    closeConnectionNow();
  };

  const getDatabase = (allowIfQueuedBeforeClose = false): Promise<IDBDatabase | null> => {
    if ((closed && !allowIfQueuedBeforeClose) || idbDisabled || !idbFactory) {
      return Promise.resolve(null);
    }
    if (!dbPromise) {
      dbPromise = openTableWarDatabase(idbFactory, dbName).then((db) => {
        if (!db) {
          idbDisabled = true;
          return null;
        }
        if (closed && pendingCount === 0) {
          try {
            db.close();
          } catch {
            // Ignore close errors.
          }
          dbPromise = null;
          return null;
        }
        openConnection = db;
        db.onversionchange = () => {
          if (openConnection === db) {
            openConnection = null;
          }
          dbPromise = null;
          try {
            db.close();
          } catch {
            // Ignore close errors.
          }
        };
        return db;
      });
    }
    return dbPromise;
  };

  const enqueueOp = <T>(fn: (allowPreCloseDb: boolean) => Promise<T>): Promise<T> => {
    const allowPreCloseDb = !closed;
    pendingCount += 1;
    const next = opChain.then(
      () => fn(allowPreCloseDb),
      () => fn(allowPreCloseDb),
    );
    opChain = next.then(
      () => {
        pendingCount -= 1;
        if (closed && pendingCount === 0) {
          closeConnectionNow();
        }
      },
      () => {
        pendingCount -= 1;
        if (closed && pendingCount === 0) {
          closeConnectionNow();
        }
      },
    );
    return next;
  };

  const readSingle = async (
    store: StoreName,
    key: IDBValidKey,
    allowPreCloseDb: boolean,
  ): Promise<{ fromIdb: boolean; value: unknown }> => {
    const db = await getDatabase(allowPreCloseDb);
    if (!db) {
      return { fromIdb: false, value: undefined };
    }
    const res = await readStoreValue(db, store, key);
    if (!res.ok) {
      disableIdb();
      return { fromIdb: false, value: undefined };
    }
    return { fromIdb: true, value: res.value };
  };

  const readAllRaw = async (
    allowPreCloseDb: boolean,
  ): Promise<{
    settings: SettingsV1;
    profile: PlayerProfileV1;
    highScores: HighScoreEntry[];
    anchors: string[];
  }> => {
    const db = await getDatabase(allowPreCloseDb);
    if (!db) {
      return {
        settings: { ...memoryState.settings },
        profile: cloneProfile(memoryState.profile),
        highScores: cloneHighScores(memoryState.highScores),
        anchors: [...memoryState.anchors],
      };
    }

    const res = await readMultiStoreValues(db, [
      { store: STORE_SETTINGS, key: KEY_SETTINGS },
      { store: STORE_PROFILE, key: KEY_PROFILE },
      { store: STORE_HIGH_SCORES, key: KEY_HIGH_SCORES },
      { store: STORE_ANCHORS, key: KEY_ANCHORS },
    ]);

    if (!res.ok) {
      disableIdb();
      return {
        settings: { ...memoryState.settings },
        profile: cloneProfile(memoryState.profile),
        highScores: cloneHighScores(memoryState.highScores),
        anchors: [...memoryState.anchors],
      };
    }

    const [rawSettings, rawProfile, rawHighScores, rawAnchors] = res.values;
    return {
      settings:
        rawSettings !== undefined ? normalizeSettings(rawSettings) : { ...DEFAULT_SETTINGS },
      profile:
        rawProfile !== undefined ? normalizeProfile(rawProfile) : cloneProfile(DEFAULT_PROFILE),
      highScores: normalizeHighScores(rawHighScores),
      anchors: normalizeAnchorUuids(rawAnchors),
    };
  };

  const persistAnchorsNormalized = (normalized: string[], opEpoch: number): Promise<void> =>
    enqueueOp(async (allowPreCloseDb) => {
      if (anchorSyncEpoch === opEpoch) {
        cachedAnchors = [...normalized];
      }
      memoryState.anchors = [...normalized];
      const db = await getDatabase(allowPreCloseDb);
      if (!db) return;
      const ok = await writeStoreEntries(db, [
        { store: STORE_ANCHORS, key: KEY_ANCHORS, value: [...normalized] },
      ]);
      if (!ok) {
        disableIdb();
      }
    });

  // Hydrate initial anchor cache on startup so synchronous AnchorStorage.load() is ready.
  const initialReadyPromise = enqueueOp(async (allowPreCloseDb) => {
    if (closed) return;
    const startEpoch = anchorSyncEpoch;
    const { fromIdb, value } = await readSingle(STORE_ANCHORS, KEY_ANCHORS, allowPreCloseDb);
    if (!fromIdb || anchorSyncEpoch !== startEpoch) return;
    const normalized = normalizeAnchorUuids(value);
    cachedAnchors = [...normalized];
    memoryState.anchors = [...normalized];
  });

  const api: TableWarDb = {
    ready(): Promise<void> {
      return initialReadyPromise;
    },

    getSettings(): Promise<SettingsV1> {
      return enqueueOp(async (allowPreCloseDb) => {
        const { fromIdb, value } = await readSingle(STORE_SETTINGS, KEY_SETTINGS, allowPreCloseDb);
        if (!fromIdb) {
          return { ...memoryState.settings };
        }
        const normalized = value !== undefined ? normalizeSettings(value) : { ...DEFAULT_SETTINGS };
        memoryState.settings = { ...normalized };
        return { ...normalized };
      });
    },

    saveSettings(next: SettingsV1): Promise<SettingsV1> {
      const normalized = normalizeSettings(next);
      return enqueueOp(async (allowPreCloseDb) => {
        memoryState.settings = { ...normalized };
        const db = await getDatabase(allowPreCloseDb);
        if (db) {
          const ok = await writeStoreEntries(db, [
            { store: STORE_SETTINGS, key: KEY_SETTINGS, value: { ...normalized } },
          ]);
          if (!ok) {
            disableIdb();
          }
        }
        return { ...normalized };
      });
    },

    getProfile(): Promise<PlayerProfileV1> {
      return enqueueOp(async (allowPreCloseDb) => {
        const { fromIdb, value } = await readSingle(STORE_PROFILE, KEY_PROFILE, allowPreCloseDb);
        if (!fromIdb) {
          return cloneProfile(memoryState.profile);
        }
        const normalized =
          value !== undefined ? normalizeProfile(value) : cloneProfile(DEFAULT_PROFILE);
        memoryState.profile = cloneProfile(normalized);
        return cloneProfile(normalized);
      });
    },

    saveProfile(next: PlayerProfileV1): Promise<PlayerProfileV1> {
      const normalized = normalizeProfile(next);
      return enqueueOp(async (allowPreCloseDb) => {
        memoryState.profile = cloneProfile(normalized);
        const db = await getDatabase(allowPreCloseDb);
        if (db) {
          const ok = await writeStoreEntries(db, [
            { store: STORE_PROFILE, key: KEY_PROFILE, value: cloneProfile(normalized) },
          ]);
          if (!ok) {
            disableIdb();
          }
        }
        return cloneProfile(normalized);
      });
    },

    awardRunRewards(input: AwardRunRewardsInput): Promise<AwardRunRewardsResult> {
      const wave = toNonNegInt(input.wave, 0);
      const score = toNonNegInt(input.score, 0);
      const kills = toNonNegInt(input.kills, 0);
      const dismemberments = toNonNegInt(input.dismemberments, 0);
      const metaSoulsEarned = toNonNegInt(input.metaSoulsEarned, 0);
      const mode = normalizeMode(input.mode);
      const timestampMs =
        input.timestampMs !== undefined && Number.isFinite(input.timestampMs)
          ? Math.max(0, Math.floor(input.timestampMs))
          : Date.now();

      return enqueueOp(async (allowPreCloseDb) => {
        const db = await getDatabase(allowPreCloseDb);
        let currentProfile: PlayerProfileV1;
        let currentHighScores: HighScoreEntry[];

        if (!db) {
          currentProfile = cloneProfile(memoryState.profile);
          currentHighScores = cloneHighScores(memoryState.highScores);
        } else {
          const res = await readMultiStoreValues(db, [
            { store: STORE_PROFILE, key: KEY_PROFILE },
            { store: STORE_HIGH_SCORES, key: KEY_HIGH_SCORES },
          ]);
          if (!res.ok) {
            disableIdb();
            currentProfile = cloneProfile(memoryState.profile);
            currentHighScores = cloneHighScores(memoryState.highScores);
          } else {
            currentProfile =
              res.values[0] !== undefined
                ? normalizeProfile(res.values[0])
                : cloneProfile(DEFAULT_PROFILE);
            currentHighScores = normalizeHighScores(res.values[1]);
          }
        }

        const updatedProfile: PlayerProfileV1 = {
          version: PROFILE_VERSION,
          metaSouls: currentProfile.metaSouls + metaSoulsEarned,
          unlockedNodes: [...currentProfile.unlockedNodes],
          upgradeLevels: { ...currentProfile.upgradeLevels },
          lifetimeKills: currentProfile.lifetimeKills + kills,
          lifetimeDismemberments: currentProfile.lifetimeDismemberments + dismemberments,
          lifetimeRuns: currentProfile.lifetimeRuns + 1,
          highestWave: Math.max(currentProfile.highestWave, wave),
        };

        const entry: HighScoreEntry = {
          id: createRunId(timestampMs),
          wave,
          score,
          kills,
          dismemberments,
          mode,
          timestampMs,
        };

        const combined = [...currentHighScores, entry];
        combined.sort(compareHighScores);
        const topScores = combined.slice(0, HIGH_SCORES_LIMIT);
        const rankIndex = topScores.findIndex((item) => item.id === entry.id);
        const rank = rankIndex >= 0 ? rankIndex + 1 : null;

        memoryState.profile = cloneProfile(updatedProfile);
        memoryState.highScores = cloneHighScores(topScores);

        const activeDb = await getDatabase(allowPreCloseDb);
        if (activeDb) {
          const ok = await writeStoreEntries(activeDb, [
            { store: STORE_PROFILE, key: KEY_PROFILE, value: cloneProfile(updatedProfile) },
            { store: STORE_HIGH_SCORES, key: KEY_HIGH_SCORES, value: cloneHighScores(topScores) },
          ]);
          if (!ok) {
            disableIdb();
          }
        }

        return {
          profile: cloneProfile(updatedProfile),
          highScores: cloneHighScores(topScores),
          rank,
        };
      });
    },

    spendMetaSouls(
      cost: number,
      unlockNodeId?: string,
      upgradeKey?: string,
    ): Promise<SpendMetaSoulsResult> {
      return enqueueOp(async (allowPreCloseDb) => {
        const { fromIdb, value } = await readSingle(STORE_PROFILE, KEY_PROFILE, allowPreCloseDb);
        const currentProfile = fromIdb
          ? value !== undefined
            ? normalizeProfile(value)
            : cloneProfile(DEFAULT_PROFILE)
          : cloneProfile(memoryState.profile);
        memoryState.profile = cloneProfile(currentProfile);

        if (typeof cost !== 'number' || !Number.isFinite(cost)) {
          return {
            ok: false,
            profile: cloneProfile(currentProfile),
            reason: 'Invalid cost: must be a finite non-negative number',
          };
        }
        if (cost < 0) {
          return {
            ok: false,
            profile: cloneProfile(currentProfile),
            reason: 'Invalid cost: must be non-negative',
          };
        }
        if (!Number.isInteger(cost)) {
          return {
            ok: false,
            profile: cloneProfile(currentProfile),
            reason: 'Invalid cost: must be an integer',
          };
        }
        if (typeof upgradeKey === 'string' && isUnsafePropertyKey(upgradeKey)) {
          return {
            ok: false,
            profile: cloneProfile(currentProfile),
            reason: 'Invalid upgrade key',
          };
        }
        if (currentProfile.metaSouls < cost) {
          return {
            ok: false,
            profile: cloneProfile(currentProfile),
            reason: 'Insufficient Meta Souls',
          };
        }

        const nextUnlockedNodes = [...currentProfile.unlockedNodes];
        if (
          typeof unlockNodeId === 'string' &&
          unlockNodeId.length > 0 &&
          !nextUnlockedNodes.includes(unlockNodeId)
        ) {
          nextUnlockedNodes.push(unlockNodeId);
        }

        const nextUpgradeLevels = { ...currentProfile.upgradeLevels };
        if (typeof upgradeKey === 'string' && upgradeKey.length > 0) {
          const prevLevel = Object.hasOwn(nextUpgradeLevels, upgradeKey)
            ? nextUpgradeLevels[upgradeKey]
            : 0;
          nextUpgradeLevels[upgradeKey] = prevLevel + 1;
        }

        const updatedProfile: PlayerProfileV1 = {
          ...currentProfile,
          metaSouls: currentProfile.metaSouls - cost,
          unlockedNodes: nextUnlockedNodes,
          upgradeLevels: nextUpgradeLevels,
        };

        memoryState.profile = cloneProfile(updatedProfile);
        const db = await getDatabase(allowPreCloseDb);
        if (db) {
          const ok = await writeStoreEntries(db, [
            { store: STORE_PROFILE, key: KEY_PROFILE, value: cloneProfile(updatedProfile) },
          ]);
          if (!ok) {
            disableIdb();
          }
        }

        return {
          ok: true,
          profile: cloneProfile(updatedProfile),
        };
      });
    },

    getHighScores(): Promise<HighScoreEntry[]> {
      return enqueueOp(async (allowPreCloseDb) => {
        const { fromIdb, value } = await readSingle(
          STORE_HIGH_SCORES,
          KEY_HIGH_SCORES,
          allowPreCloseDb,
        );
        if (!fromIdb) {
          return cloneHighScores(memoryState.highScores);
        }
        const normalized = normalizeHighScores(value);
        memoryState.highScores = cloneHighScores(normalized);
        return cloneHighScores(normalized);
      });
    },

    getAnchorUuids(): Promise<string[]> {
      return enqueueOp(async (allowPreCloseDb) => {
        const readEpoch = anchorSyncEpoch;
        const { fromIdb, value } = await readSingle(STORE_ANCHORS, KEY_ANCHORS, allowPreCloseDb);
        if (!fromIdb) {
          if (anchorSyncEpoch === readEpoch) {
            cachedAnchors = [...memoryState.anchors];
          }
          return [...memoryState.anchors];
        }
        const normalized = normalizeAnchorUuids(value);
        memoryState.anchors = [...normalized];
        if (anchorSyncEpoch === readEpoch) {
          cachedAnchors = [...normalized];
        }
        return [...normalized];
      });
    },

    saveAnchorUuids(uuids: readonly string[]): Promise<void> {
      const normalized = normalizeAnchorUuids(uuids);
      anchorSyncEpoch += 1;
      const opEpoch = anchorSyncEpoch;
      cachedAnchors = [...normalized];
      return persistAnchorsNormalized(normalized, opEpoch);
    },

    createAnchorStorage(): AnchorStorage {
      return createIndexedDbAnchorStorage(api);
    },

    exportSnapshot(): Promise<TableWarBackupV1> {
      return enqueueOp(async (allowPreCloseDb) => {
        const state = await readAllRaw(allowPreCloseDb);
        memoryState = {
          settings: { ...state.settings },
          profile: cloneProfile(state.profile),
          highScores: cloneHighScores(state.highScores),
          anchors: [...state.anchors],
        };
        return {
          schema: BACKUP_SCHEMA,
          version: BACKUP_SCHEMA_VERSION,
          exportedAt: new Date().toISOString(),
          settings: { ...state.settings },
          profile: cloneProfile(state.profile),
          highScores: cloneHighScores(state.highScores),
          anchors: [...state.anchors],
        };
      });
    },

    replaceAll(snapshot: TableWarBackupV1): Promise<void> {
      const nextSettings = normalizeSettings(snapshot.settings);
      const nextProfile = normalizeProfile(snapshot.profile);
      const nextHighScores = normalizeHighScores(snapshot.highScores);
      const nextAnchors = normalizeAnchorUuids(snapshot.anchors);

      anchorSyncEpoch += 1;
      const opEpoch = anchorSyncEpoch;
      cachedAnchors = [...nextAnchors];

      return enqueueOp(async (allowPreCloseDb) => {
        if (anchorSyncEpoch === opEpoch) {
          cachedAnchors = [...nextAnchors];
        }
        memoryState = {
          settings: { ...nextSettings },
          profile: cloneProfile(nextProfile),
          highScores: cloneHighScores(nextHighScores),
          anchors: [...nextAnchors],
        };

        const db = await getDatabase(allowPreCloseDb);
        if (!db) return;

        const ok = await writeStoreEntries(db, [
          { store: STORE_SETTINGS, key: KEY_SETTINGS, value: { ...nextSettings } },
          { store: STORE_PROFILE, key: KEY_PROFILE, value: cloneProfile(nextProfile) },
          {
            store: STORE_HIGH_SCORES,
            key: KEY_HIGH_SCORES,
            value: cloneHighScores(nextHighScores),
          },
          { store: STORE_ANCHORS, key: KEY_ANCHORS, value: [...nextAnchors] },
        ]);
        if (!ok) {
          disableIdb();
        }
      });
    },

    async flushPending(): Promise<void> {
      while (pendingCount > 0) {
        await opChain;
      }
    },

    close(): void {
      if (closed) return;
      closed = true;
      if (pendingCount === 0) {
        closeConnectionNow();
      }
    },
  };

  anchorSyncHandles.set(api, {
    getCached(): string[] {
      return [...cachedAnchors];
    },
    saveSync(uuids: readonly string[]): void {
      const normalized = normalizeAnchorUuids(uuids);
      anchorSyncEpoch += 1;
      const opEpoch = anchorSyncEpoch;
      cachedAnchors = [...normalized];
      void persistAnchorsNormalized(normalized, opEpoch);
    },
  });

  return api;
}
