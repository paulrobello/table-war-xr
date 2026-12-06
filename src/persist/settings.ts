export const SETTINGS_VERSION = 1 as const;
export const SETTINGS_DB_NAME = 'table-war-xr-settings';
export const SETTINGS_STORE_NAME = 'settings';
export const SETTINGS_KEY = 'v1';

export const FRAMEBUFFER_SCALE_OPTIONS = [0.85, 1.0, 1.1] as const;
export type FramebufferScale = (typeof FRAMEBUFFER_SCALE_OPTIONS)[number];

export const ROOM_OCCLUSION_OPTIONS = ['auto', 'mesh', 'off'] as const;
export type RoomOcclusionMode = (typeof ROOM_OCCLUSION_OPTIONS)[number];

export const GORE_INTENSITY_OPTIONS = ['full', 'reduced'] as const;
export type GoreIntensity = (typeof GORE_INTENSITY_OPTIONS)[number];

export const QUALITY_TIER_OPTIONS = ['balanced', 'high', 'perf'] as const;
export type QualityTier = (typeof QUALITY_TIER_OPTIONS)[number];

export const FIXED_FOVEATION_RANGE = { min: 0, max: 1 } as const;
export const TABLE_DISTANCE_CM_RANGE = { min: 35, max: 85 } as const;
export const TABLE_HEIGHT_OFFSET_CM_RANGE = { min: -25, max: 25 } as const;
export const VOLUME_RANGE = { min: 0, max: 1 } as const;

export interface SettingsV1 {
  version: typeof SETTINGS_VERSION;
  showFps: boolean;
  fixedFoveation: number;
  framebufferScale: FramebufferScale;
  seatedMode: boolean;
  tableDistanceCm: number;
  tableHeightOffsetCm: number;
  roomOcclusion: RoomOcclusionMode;
  roomMeshOverlay: boolean;
  goreIntensity: GoreIntensity;
  qualityTier: QualityTier;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

export type SettingsPatch = Partial<Omit<SettingsV1, 'version'>>;
export type SettingsListener = (settings: SettingsV1) => void;

export const DEFAULT_SETTINGS: Readonly<SettingsV1> = Object.freeze({
  version: SETTINGS_VERSION,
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

export interface SettingsStoreOptions {
  dbName?: string;
  indexedDB?: IDBFactory;
}

export interface SettingsStore {
  load(): Promise<SettingsV1>;
  save(next: SettingsV1): Promise<SettingsV1>;
  patch(partial: SettingsPatch): Promise<SettingsV1>;
  reset(): Promise<SettingsV1>;
  getCurrent(): SettingsV1;
  subscribe(listener: SettingsListener): () => void;
  flushPending(): Promise<void>;
}

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as ReadonlyArray<keyof SettingsV1>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampFiniteNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(max, Math.max(min, value));
  return Math.round(clamped * 1000) / 1000;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function pickFramebufferScale(value: unknown, fallback: FramebufferScale): FramebufferScale {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  for (const option of FRAMEBUFFER_SCALE_OPTIONS) {
    if (Math.abs(option - value) < 1e-6) return option;
  }
  return fallback;
}

function pickStringOption<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  if (typeof value !== 'string') return fallback;
  for (const option of options) {
    if (option === value) return option;
  }
  return fallback;
}

function normalizeWithFallback(raw: unknown, fallback: SettingsV1): SettingsV1 {
  if (!isRecord(raw)) {
    return { ...fallback, version: SETTINGS_VERSION };
  }

  // Reject incompatible future or corrupt versions while migrating v0/unversioned payloads.
  if (raw.version !== undefined && raw.version !== SETTINGS_VERSION && raw.version !== 0) {
    return { ...DEFAULT_SETTINGS };
  }

  return {
    version: SETTINGS_VERSION,
    showFps: pickBoolean(raw.showFps, fallback.showFps),
    fixedFoveation: clampFiniteNumber(
      raw.fixedFoveation,
      FIXED_FOVEATION_RANGE.min,
      FIXED_FOVEATION_RANGE.max,
      fallback.fixedFoveation,
    ),
    framebufferScale: pickFramebufferScale(raw.framebufferScale, fallback.framebufferScale),
    seatedMode: pickBoolean(raw.seatedMode, fallback.seatedMode),
    tableDistanceCm: clampFiniteNumber(
      raw.tableDistanceCm,
      TABLE_DISTANCE_CM_RANGE.min,
      TABLE_DISTANCE_CM_RANGE.max,
      fallback.tableDistanceCm,
    ),
    tableHeightOffsetCm: clampFiniteNumber(
      raw.tableHeightOffsetCm,
      TABLE_HEIGHT_OFFSET_CM_RANGE.min,
      TABLE_HEIGHT_OFFSET_CM_RANGE.max,
      fallback.tableHeightOffsetCm,
    ),
    roomOcclusion: pickStringOption(
      raw.roomOcclusion,
      ROOM_OCCLUSION_OPTIONS,
      fallback.roomOcclusion,
    ),
    roomMeshOverlay: pickBoolean(raw.roomMeshOverlay, fallback.roomMeshOverlay),
    goreIntensity: pickStringOption(
      raw.goreIntensity,
      GORE_INTENSITY_OPTIONS,
      fallback.goreIntensity,
    ),
    qualityTier: pickStringOption(raw.qualityTier, QUALITY_TIER_OPTIONS, fallback.qualityTier),
    masterVolume: clampFiniteNumber(
      raw.masterVolume,
      VOLUME_RANGE.min,
      VOLUME_RANGE.max,
      fallback.masterVolume,
    ),
    musicVolume: clampFiniteNumber(
      raw.musicVolume,
      VOLUME_RANGE.min,
      VOLUME_RANGE.max,
      fallback.musicVolume,
    ),
    sfxVolume: clampFiniteNumber(
      raw.sfxVolume,
      VOLUME_RANGE.min,
      VOLUME_RANGE.max,
      fallback.sfxVolume,
    ),
  };
}

/**
 * Normalizes arbitrary persisted or untrusted input into a valid `SettingsV1` object,
 * clamping numeric bounds and filling defaults for invalid or missing fields.
 */
export function normalizeSettings(raw: unknown): SettingsV1 {
  return normalizeWithFallback(raw, DEFAULT_SETTINGS);
}

function settingsEqual(a: SettingsV1, b: SettingsV1): boolean {
  for (const key of SETTING_KEYS) {
    if (a[key] !== b[key]) return false;
  }
  return true;
}

function resolveIndexedDB(override?: IDBFactory): IDBFactory | null {
  if (override !== undefined) return override;
  try {
    return typeof globalThis !== 'undefined' && globalThis.indexedDB ? globalThis.indexedDB : null;
  } catch {
    return null;
  }
}

function openSettingsDatabase(factory: IDBFactory, dbName: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const request = factory.open(dbName, SETTINGS_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(SETTINGS_STORE_NAME)) {
          db.createObjectStore(SETTINGS_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
        };
        resolve(db);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readFromDatabase(db: IDBDatabase): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SETTINGS_STORE_NAME, 'readonly');
      const req = tx.objectStore(SETTINGS_STORE_NAME).get(SETTINGS_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
      tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

function writeToDatabase(db: IDBDatabase, value: SettingsV1): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SETTINGS_STORE_NAME, 'readwrite');
      tx.objectStore(SETTINGS_STORE_NAME).put(value, SETTINGS_KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Creates a versioned IndexedDB-backed settings store (`table-war-xr-settings`, store
 * `'settings'`, key `'v1'`) with safe in-memory fallback when IndexedDB is unavailable.
 */
export function createSettingsStore(options: SettingsStoreOptions = {}): SettingsStore {
  const dbName = options.dbName ?? SETTINGS_DB_NAME;
  const idbFactory = resolveIndexedDB(options.indexedDB);

  let current: SettingsV1 = { ...DEFAULT_SETTINGS };
  let memoryFallbackRecord: SettingsV1 | null = null;
  const listeners = new Set<SettingsListener>();

  let dbPromise: Promise<IDBDatabase | null> | null = null;
  let opChain: Promise<void> = Promise.resolve();
  let inFlightLoad: Promise<SettingsV1> | null = null;
  let dirtyKeysDuringLoad = new Set<keyof SettingsV1>();
  let pendingCount = 0;

  const getDatabase = (): Promise<IDBDatabase | null> => {
    if (!idbFactory) return Promise.resolve(null);
    if (!dbPromise) {
      dbPromise = openSettingsDatabase(idbFactory, dbName).then((db) => {
        if (!db) return null;
        const previousHandler = db.onversionchange;
        db.onversionchange = (event) => {
          previousHandler?.call(db, event);
          dbPromise = null;
        };
        return db;
      });
    }
    return dbPromise;
  };

  const notify = (snapshot: SettingsV1): void => {
    const copy = { ...snapshot };
    for (const listener of [...listeners]) {
      listener(copy);
    }
  };

  const enqueueOp = <T>(fn: () => Promise<T>): Promise<T> => {
    pendingCount += 1;
    const next = opChain.then(fn, fn);
    opChain = next.then(
      () => {
        pendingCount -= 1;
      },
      () => {
        pendingCount -= 1;
      },
    );
    return next;
  };

  const persistSnapshot = async (snapshot: SettingsV1): Promise<void> => {
    const db = await getDatabase();
    if (!db) {
      memoryFallbackRecord = { ...snapshot };
      return;
    }
    const ok = await writeToDatabase(db, snapshot);
    if (!ok) {
      memoryFallbackRecord = { ...snapshot };
    }
  };

  const commitLocal = (
    next: SettingsV1,
    touchedKeys: ReadonlyArray<keyof SettingsV1>,
  ): SettingsV1 => {
    const prev = current;
    current = { ...next };
    if (inFlightLoad) {
      for (const key of touchedKeys) {
        dirtyKeysDuringLoad.add(key);
      }
    }
    if (!settingsEqual(prev, current)) {
      notify(current);
    }
    const snapshot = { ...current };
    return snapshot;
  };

  return {
    async load(): Promise<SettingsV1> {
      if (inFlightLoad) return inFlightLoad;
      dirtyKeysDuringLoad = new Set();

      const loadPromise = enqueueOp(async () => {
        const db = await getDatabase();
        const raw = db ? await readFromDatabase(db) : (memoryFallbackRecord ?? undefined);
        const loaded = raw !== undefined ? normalizeSettings(raw) : { ...DEFAULT_SETTINGS };

        const prev = current;
        if (dirtyKeysDuringLoad.size === 0) {
          current = loaded;
        } else {
          const merged = { ...loaded };
          for (const key of dirtyKeysDuringLoad) {
            (merged as Record<keyof SettingsV1, SettingsV1[keyof SettingsV1]>)[key] = current[key];
          }
          current = merged;
          await persistSnapshot({ ...current });
        }

        if (!settingsEqual(prev, current)) {
          notify(current);
        }
        return { ...current };
      }).finally(() => {
        if (inFlightLoad === loadPromise) {
          inFlightLoad = null;
          dirtyKeysDuringLoad.clear();
        }
      });

      inFlightLoad = loadPromise;
      return loadPromise;
    },

    async save(next: SettingsV1): Promise<SettingsV1> {
      const normalized = normalizeSettings(next);
      commitLocal(normalized, SETTING_KEYS);
      await enqueueOp(() => persistSnapshot({ ...current }));
      return { ...current };
    },

    async patch(partial: SettingsPatch): Promise<SettingsV1> {
      const touched = Object.keys(partial).filter(
        (key): key is keyof SettingsV1 => key !== 'version' && key in DEFAULT_SETTINGS,
      );
      const normalized = normalizeWithFallback({ ...current, ...partial, version: 1 }, current);
      commitLocal(normalized, touched);
      await enqueueOp(() => persistSnapshot({ ...current }));
      return { ...current };
    },

    async reset(): Promise<SettingsV1> {
      commitLocal({ ...DEFAULT_SETTINGS }, SETTING_KEYS);
      await enqueueOp(() => persistSnapshot({ ...current }));
      return { ...current };
    },

    getCurrent(): SettingsV1 {
      return { ...current };
    },

    subscribe(listener: SettingsListener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async flushPending(): Promise<void> {
      while (pendingCount > 0) {
        await opChain;
      }
    },
  };
}
