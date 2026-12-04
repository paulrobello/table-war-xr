export const PERF_TRACE_VERSION = 1 as const;
export const PERF_FLOOR_FPS = 30;
export const DEFAULT_TARGET_HZ = 72;
export const PERF_RING_CAPACITY = 300;
export const PERF_PARTIAL_CAPACITY = 120;
export const PERF_MARKS_CAPACITY = 500;
export const PERF_STORAGE_KEY = 'table-war-xr:perf-trace';

const BOUNDARY_EPSILON_MS = 1e-6;
const INITIAL_INTERVAL_CAPACITY = 512;
const MAX_MARKS_PER_BUCKET = 64;

export type PerfMode = 'mr' | 'vr' | 'launch';

export interface PerfMark {
  readonly label: string;
  readonly detail?: string;
  readonly nowMs: number;
  readonly segmentId: number;
}

export interface FrameBucket {
  readonly complete: boolean;
  readonly segmentId: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly frames: number;
  readonly fps: number;
  readonly frameTimeP95Ms: number;
  readonly worstFrameMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly activeEnemies: number;
  readonly activeRagdolls: number;
  readonly activeDecals: number;
  readonly requestedHz: number;
  readonly reportedHz: number | null;
  readonly fbScale: number;
  readonly foveation: number;
  readonly mode: PerfMode;
  readonly gameplayPhase: string;
  readonly marks: readonly PerfMark[];
  readonly endReason?: string;
}

export interface PerfFrameSample {
  readonly nowMs?: number;
  readonly frameMs?: number;
  readonly drawCalls?: number;
  readonly triangles?: number;
  readonly activeEnemies?: number;
  readonly activeRagdolls?: number;
  readonly activeDecals?: number;
  readonly requestedHz?: number;
  readonly reportedHz?: number | null;
  readonly fbScale?: number;
  readonly foveation?: number;
  readonly mode?: PerfMode;
  readonly gameplayPhase?: string;
}

export interface PerfFloorEvaluation {
  readonly minFps: number;
  readonly lowestFps: number | null;
  readonly belowFloorCount: number;
  readonly completeSeconds: number;
  readonly passed: boolean;
}

export interface PerfRetentionInfo {
  readonly capacity: number;
  readonly partialCapacity: number;
  readonly marksCapacity: number;
  readonly truncated: boolean;
  readonly droppedSeconds: number;
  readonly droppedPartialSeconds: number;
  readonly droppedMarks: number;
}

export interface PerfTraceExport {
  readonly version: typeof PERF_TRACE_VERSION;
  readonly storageKey: string;
  readonly build: string;
  readonly sessionId: string;
  readonly exportedAt: string;
  readonly floorFps: number;
  readonly retention: PerfRetentionInfo;
  readonly evaluation: PerfFloorEvaluation;
  readonly completeBuckets: readonly FrameBucket[];
  readonly partialBuckets: readonly FrameBucket[];
  readonly currentBucket: FrameBucket | null;
  readonly marks: readonly PerfMark[];
}

export interface PerfRecorderOptions {
  readonly build?: string;
  readonly sessionId?: string;
  readonly storage?: Storage | null;
  readonly storageKey?: string;
  readonly capacity?: number;
  readonly partialCapacity?: number;
  readonly marksCapacity?: number;
  readonly floorFps?: number;
  readonly now?: () => number;
  readonly nowWallMs?: () => number;
  readonly hydrate?: boolean;
}

export interface PerfRecorder {
  readonly build: string;
  readonly sessionId: string;
  readonly storageKey: string;
  readonly capacity: number;
  recordFrame(sample?: PerfFrameSample): readonly FrameBucket[];
  endSegment(reason: string, nowMs?: number): FrameBucket | null;
  mark(label: string, detail?: string, nowMs?: number): PerfMark;
  evaluateFloor(minFps?: number): PerfFloorEvaluation;
  persistToStorage(): void;
  flush(): void;
  snapshot(): PerfTraceExport;
  exportJson(): string;
  clear(): void;
}

export interface TableWarPerfHandle {
  exportJson(): string;
  snapshot(): PerfTraceExport;
  evaluateFloor(minFps?: number): PerfFloorEvaluation;
  clear(): void;
  mark(label: string, detail?: string, nowMs?: number): PerfMark;
}

declare global {
  interface Window {
    __TABLE_WAR_PERF__?: TableWarPerfHandle;
  }
}

const EMPTY_BUCKETS: readonly FrameBucket[] = Object.freeze([]);
const EMPTY_MARKS: readonly PerfMark[] = Object.freeze([]);

class BoundedRing<T> {
  readonly capacity: number;
  private readonly items: Array<T | undefined>;
  private head = 0;
  private size = 0;
  private droppedCount = 0;

  constructor(capacity: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.items = new Array<T | undefined>(this.capacity);
  }

  get count(): number {
    return this.size;
  }

  get dropped(): number {
    return this.droppedCount;
  }

  setDropped(value: number): void {
    this.droppedCount = Math.max(0, Math.floor(value));
  }

  addDropped(delta: number): void {
    if (delta > 0) this.droppedCount += Math.floor(delta);
  }

  push(item: T): void {
    const writeIndex = (this.head + this.size) % this.capacity;
    if (this.size < this.capacity) {
      this.items[writeIndex] = item;
      this.size += 1;
      return;
    }
    this.items[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    this.droppedCount += 1;
  }

  forEach(visitor: (item: T) => void): void {
    for (let i = 0; i < this.size; i += 1) {
      const item = this.items[(this.head + i) % this.capacity];
      if (item !== undefined) visitor(item);
    }
  }

  toArray(): T[] {
    const out: T[] = [];
    this.forEach((item) => {
      out.push(item);
    });
    return out;
  }

  clear(): void {
    this.items.fill(undefined);
    this.head = 0;
    this.size = 0;
    this.droppedCount = 0;
  }
}

interface ActiveBucketState {
  segmentId: number;
  startMs: number;
  lastMs: number;
  frames: number;
  drawCallsSum: number;
  trianglesSum: number;
  enemiesSum: number;
  ragdollsSum: number;
  decalsSum: number;
  requestedHz: number;
  reportedHz: number | null;
  fbScale: number;
  foveation: number;
  mode: PerfMode;
  gameplayPhase: string;
  worstFrameMs: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function roundMs(value: number): number {
  return Math.round(value * 100) / 100;
}

function sanitizeCount(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return 0;
  return Math.round(value);
}

function sanitizeHz(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

function sanitizeReportedHz(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function sanitizeUnitScale(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback;
  return value;
}

function sanitizeMode(value: unknown): PerfMode {
  return value === 'mr' || value === 'vr' || value === 'launch' ? value : 'launch';
}

function isValidPerfMark(value: unknown): value is PerfMark {
  if (!isRecord(value)) return false;
  return (
    typeof value.label === 'string' &&
    (value.detail === undefined || typeof value.detail === 'string') &&
    typeof value.nowMs === 'number' &&
    Number.isFinite(value.nowMs) &&
    typeof value.segmentId === 'number' &&
    Number.isFinite(value.segmentId)
  );
}

function isValidFrameBucket(value: unknown): value is FrameBucket {
  if (!isRecord(value)) return false;
  return (
    typeof value.complete === 'boolean' &&
    typeof value.segmentId === 'number' &&
    Number.isFinite(value.segmentId) &&
    typeof value.startMs === 'number' &&
    Number.isFinite(value.startMs) &&
    typeof value.endMs === 'number' &&
    Number.isFinite(value.endMs) &&
    typeof value.durationMs === 'number' &&
    Number.isFinite(value.durationMs) &&
    typeof value.frames === 'number' &&
    Number.isFinite(value.frames) &&
    typeof value.fps === 'number' &&
    Number.isFinite(value.fps) &&
    typeof value.frameTimeP95Ms === 'number' &&
    Number.isFinite(value.frameTimeP95Ms) &&
    typeof value.worstFrameMs === 'number' &&
    Number.isFinite(value.worstFrameMs) &&
    typeof value.drawCalls === 'number' &&
    typeof value.triangles === 'number' &&
    typeof value.activeEnemies === 'number' &&
    typeof value.activeRagdolls === 'number' &&
    typeof value.activeDecals === 'number' &&
    typeof value.requestedHz === 'number' &&
    (value.reportedHz === null ||
      (typeof value.reportedHz === 'number' && Number.isFinite(value.reportedHz))) &&
    typeof value.fbScale === 'number' &&
    typeof value.foveation === 'number' &&
    (value.mode === 'mr' || value.mode === 'vr' || value.mode === 'launch') &&
    typeof value.gameplayPhase === 'string' &&
    Array.isArray(value.marks) &&
    value.marks.every(isValidPerfMark) &&
    (value.endReason === undefined || typeof value.endReason === 'string')
  );
}

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function defaultMonotonicNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Evaluates a set of buckets against a minimum FPS floor using complete 1-second buckets only.
 */
export function evaluateFloorBuckets(
  buckets: readonly FrameBucket[],
  minFps = PERF_FLOOR_FPS,
): PerfFloorEvaluation {
  const safeMin = Number.isFinite(minFps) && minFps > 0 ? minFps : PERF_FLOOR_FPS;
  let completeSeconds = 0;
  let lowestFps: number | null = null;
  let belowFloorCount = 0;

  for (const bucket of buckets) {
    if (!bucket.complete || bucket.durationMs !== 1000) continue;
    completeSeconds += 1;
    if (lowestFps === null || bucket.fps < lowestFps) {
      lowestFps = bucket.fps;
    }
    if (bucket.fps < safeMin) {
      belowFloorCount += 1;
    }
  }

  return {
    minFps: safeMin,
    lowestFps,
    belowFloorCount,
    completeSeconds,
    passed: completeSeconds > 0 && belowFloorCount === 0,
  };
}

/**
 * Validates and imports a perf trace from either a serialized JSON string or parsed object.
 * Throws an `Error` if the payload is malformed or has an unsupported trace version.
 */
export function importPerfTrace(raw: unknown): PerfTraceExport {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(
        `Invalid perf trace JSON: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (!isRecord(parsed)) {
    throw new Error('Perf trace payload must be a JSON object.');
  }
  if (parsed.version !== PERF_TRACE_VERSION) {
    throw new Error(`Unsupported perf trace version: ${String(parsed.version)}`);
  }
  if (!Array.isArray(parsed.completeBuckets)) {
    throw new Error('Perf trace payload is missing "completeBuckets" array.');
  }

  const floorFps =
    typeof parsed.floorFps === 'number' && Number.isFinite(parsed.floorFps) && parsed.floorFps > 0
      ? parsed.floorFps
      : PERF_FLOOR_FPS;

  const completeBuckets = parsed.completeBuckets.filter(
    (bucket): bucket is FrameBucket =>
      isValidFrameBucket(bucket) && bucket.complete && bucket.durationMs === 1000,
  );

  const partialBuckets = Array.isArray(parsed.partialBuckets)
    ? parsed.partialBuckets.filter(
        (bucket): bucket is FrameBucket => isValidFrameBucket(bucket) && !bucket.complete,
      )
    : [];

  const currentBucket =
    parsed.currentBucket !== null &&
    parsed.currentBucket !== undefined &&
    isValidFrameBucket(parsed.currentBucket)
      ? parsed.currentBucket
      : null;

  const marks = Array.isArray(parsed.marks) ? parsed.marks.filter(isValidPerfMark) : [];

  const rawRetention = isRecord(parsed.retention) ? parsed.retention : {};
  const positiveInt = (val: unknown, fallback: number): number =>
    typeof val === 'number' && Number.isSafeInteger(val) && val > 0 ? val : fallback;
  const nonNegInt = (val: unknown): number =>
    typeof val === 'number' && Number.isSafeInteger(val) && val >= 0 ? val : 0;

  const droppedSeconds = nonNegInt(rawRetention.droppedSeconds);
  const droppedPartialSeconds = nonNegInt(rawRetention.droppedPartialSeconds);
  const droppedMarks = nonNegInt(rawRetention.droppedMarks);
  const retention: PerfRetentionInfo = {
    capacity: positiveInt(rawRetention.capacity, PERF_RING_CAPACITY),
    partialCapacity: positiveInt(rawRetention.partialCapacity, PERF_PARTIAL_CAPACITY),
    marksCapacity: positiveInt(rawRetention.marksCapacity, PERF_MARKS_CAPACITY),
    truncated:
      rawRetention.truncated === true ||
      droppedSeconds > 0 ||
      droppedPartialSeconds > 0 ||
      droppedMarks > 0,
    droppedSeconds,
    droppedPartialSeconds,
    droppedMarks,
  };

  return {
    version: PERF_TRACE_VERSION,
    storageKey: typeof parsed.storageKey === 'string' ? parsed.storageKey : PERF_STORAGE_KEY,
    build: typeof parsed.build === 'string' ? parsed.build : 'unknown',
    sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : 'imported',
    exportedAt:
      typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    floorFps,
    retention,
    evaluation: evaluateFloorBuckets(completeBuckets, floorFps),
    completeBuckets,
    partialBuckets,
    currentBucket,
    marks,
  };
}

/**
 * Creates a monotonic 1-second frame-bucket performance recorder conforming to `webxr.md`.
 * Keeps `recordFrame(...)` free of storage writes and unbounded allocations.
 */
export function createPerfRecorder(options: PerfRecorderOptions = {}): PerfRecorder {
  const build = options.build ?? 'dev';
  const now = options.now ?? defaultMonotonicNow;
  const nowWallMs = options.nowWallMs ?? (() => Date.now());
  const storage = options.storage !== undefined ? options.storage : defaultStorage();
  const storageKey = options.storageKey ?? PERF_STORAGE_KEY;
  const defaultFloorFps =
    options.floorFps !== undefined && Number.isFinite(options.floorFps) && options.floorFps > 0
      ? options.floorFps
      : PERF_FLOOR_FPS;
  const capacity = Math.max(1, Math.floor(options.capacity ?? PERF_RING_CAPACITY));
  const partialCapacity = Math.max(1, Math.floor(options.partialCapacity ?? PERF_PARTIAL_CAPACITY));
  const marksCapacity = Math.max(1, Math.floor(options.marksCapacity ?? PERF_MARKS_CAPACITY));
  const sessionId = options.sessionId ?? `${nowWallMs()}-${Math.random().toString(36).slice(2, 8)}`;

  const completeRing = new BoundedRing<FrameBucket>(capacity);
  const partialRing = new BoundedRing<FrameBucket>(partialCapacity);
  const marksRing = new BoundedRing<PerfMark>(marksCapacity);

  // Pre-allocated scratch buffers reused across every 1-second bucket to prevent per-frame GC.
  let intervalsBuf = new Float64Array(INITIAL_INTERVAL_CAPACITY);
  let sortScratchBuf = new Float64Array(INITIAL_INTERVAL_CAPACITY);
  let intervalCount = 0;
  const activeMarks: PerfMark[] = [];

  let segmentId = 1;
  let active: ActiveBucketState | null = null;
  let previousNowMs: number | null = null;

  const ensureIntervalCapacity = (needed: number): void => {
    if (needed <= intervalsBuf.length) return;
    const nextCap = Math.max(intervalsBuf.length * 2, needed);
    const nextIntervals = new Float64Array(nextCap);
    nextIntervals.set(intervalsBuf.subarray(0, intervalCount));
    intervalsBuf = nextIntervals;
    sortScratchBuf = new Float64Array(nextCap);
  };

  const pushInterval = (ms: number): void => {
    if (!Number.isFinite(ms) || ms < 0) return;
    ensureIntervalCapacity(intervalCount + 1);
    intervalsBuf[intervalCount] = ms;
    intervalCount += 1;
    if (active && ms > active.worstFrameMs) {
      active.worstFrameMs = ms;
    }
  };

  const computeP95Ms = (): number => {
    if (intervalCount === 0) return 0;
    const slice = sortScratchBuf.subarray(0, intervalCount);
    slice.set(intervalsBuf.subarray(0, intervalCount));
    slice.sort();
    const index = Math.min(intervalCount - 1, Math.max(0, Math.ceil(intervalCount * 0.95) - 1));
    return roundMs(slice[index] ?? 0);
  };

  const summarizeActive = (
    state: ActiveBucketState,
    complete: boolean,
    endReason?: string,
  ): FrameBucket => {
    const durationMs = complete ? 1000 : Math.max(0, roundMs(state.lastMs - state.startMs));
    const endMs = complete ? state.startMs + 1000 : state.lastMs;
    const fps = complete
      ? state.frames
      : durationMs > 0
        ? roundMs((state.frames * 1000) / durationMs)
        : 0;
    const count = state.frames;
    const bucketMarks = activeMarks.length > 0 ? activeMarks.slice() : EMPTY_MARKS;

    return {
      complete,
      segmentId: state.segmentId,
      startMs: roundMs(state.startMs),
      endMs: roundMs(endMs),
      durationMs,
      frames: count,
      fps,
      frameTimeP95Ms: computeP95Ms(),
      worstFrameMs: roundMs(state.worstFrameMs),
      drawCalls: count > 0 ? Math.round(state.drawCallsSum / count) : 0,
      triangles: count > 0 ? Math.round(state.trianglesSum / count) : 0,
      activeEnemies: count > 0 ? Math.round(state.enemiesSum / count) : 0,
      activeRagdolls: count > 0 ? Math.round(state.ragdollsSum / count) : 0,
      activeDecals: count > 0 ? Math.round(state.decalsSum / count) : 0,
      requestedHz: state.requestedHz,
      reportedHz: state.reportedHz,
      fbScale: state.fbScale,
      foveation: state.foveation,
      mode: state.mode,
      gameplayPhase: state.gameplayPhase,
      marks: bucketMarks,
      ...(endReason !== undefined ? { endReason } : {}),
    };
  };

  const resetActiveScratch = (): void => {
    intervalCount = 0;
    activeMarks.length = 0;
  };

  const startBucket = (startMs: number, sample: PerfFrameSample): ActiveBucketState => {
    resetActiveScratch();
    return {
      segmentId,
      startMs,
      lastMs: startMs,
      frames: 0,
      drawCallsSum: 0,
      trianglesSum: 0,
      enemiesSum: 0,
      ragdollsSum: 0,
      decalsSum: 0,
      requestedHz: sanitizeHz(sample.requestedHz, DEFAULT_TARGET_HZ),
      reportedHz: sanitizeReportedHz(sample.reportedHz),
      fbScale: sanitizeUnitScale(sample.fbScale, 1.0),
      foveation: sanitizeUnitScale(sample.foveation, 0.5),
      mode: sanitizeMode(sample.mode),
      gameplayPhase: sample.gameplayPhase ?? 'launch',
      worstFrameMs: 0,
    };
  };

  const applySampleToActive = (state: ActiveBucketState, sample: PerfFrameSample): void => {
    state.frames += 1;
    state.drawCallsSum += sanitizeCount(sample.drawCalls);
    state.trianglesSum += sanitizeCount(sample.triangles);
    state.enemiesSum += sanitizeCount(sample.activeEnemies);
    state.ragdollsSum += sanitizeCount(sample.activeRagdolls);
    state.decalsSum += sanitizeCount(sample.activeDecals);
    if (sample.requestedHz !== undefined) {
      state.requestedHz = sanitizeHz(sample.requestedHz, state.requestedHz);
    }
    if (sample.reportedHz !== undefined) {
      state.reportedHz = sanitizeReportedHz(sample.reportedHz);
    }
    if (sample.fbScale !== undefined) {
      state.fbScale = sanitizeUnitScale(sample.fbScale, state.fbScale);
    }
    if (sample.foveation !== undefined) {
      state.foveation = sanitizeUnitScale(sample.foveation, state.foveation);
    }
    if (sample.mode !== undefined) {
      state.mode = sanitizeMode(sample.mode);
    }
    if (sample.gameplayPhase !== undefined) {
      state.gameplayPhase = sample.gameplayPhase;
    }
  };

  const evaluateFloor = (minFps = defaultFloorFps): PerfFloorEvaluation => {
    const safeMin = Number.isFinite(minFps) && minFps > 0 ? minFps : defaultFloorFps;
    let completeSeconds = 0;
    let lowestFps: number | null = null;
    let belowFloorCount = 0;

    completeRing.forEach((bucket) => {
      if (!bucket.complete || bucket.durationMs !== 1000) return;
      completeSeconds += 1;
      if (lowestFps === null || bucket.fps < lowestFps) {
        lowestFps = bucket.fps;
      }
      if (bucket.fps < safeMin) {
        belowFloorCount += 1;
      }
    });

    return {
      minFps: safeMin,
      lowestFps,
      belowFloorCount,
      completeSeconds,
      passed: completeSeconds > 0 && belowFloorCount === 0,
    };
  };

  const snapshot = (): PerfTraceExport => {
    const completeBuckets = completeRing.toArray();
    const partialBuckets = partialRing.toArray();
    const currentBucket = active && active.frames > 0 ? summarizeActive(active, false) : null;
    const droppedSeconds = completeRing.dropped;
    const droppedPartialSeconds = partialRing.dropped;
    const droppedMarks = marksRing.dropped;

    return {
      version: PERF_TRACE_VERSION,
      storageKey,
      build,
      sessionId,
      exportedAt: new Date(nowWallMs()).toISOString(),
      floorFps: defaultFloorFps,
      retention: {
        capacity,
        partialCapacity,
        marksCapacity,
        truncated: droppedSeconds > 0 || droppedPartialSeconds > 0 || droppedMarks > 0,
        droppedSeconds,
        droppedPartialSeconds,
        droppedMarks,
      },
      evaluation: evaluateFloor(defaultFloorFps),
      completeBuckets,
      partialBuckets,
      currentBucket,
      marks: marksRing.toArray(),
    };
  };

  const persistToStorage = (): void => {
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify(snapshot()));
    } catch {
      // Storage may be unavailable or full; in-memory ring buffers remain authoritative.
    }
  };

  const hydrateFromStorage = (): void => {
    if (!storage || options.hydrate === false) return;
    try {
      const raw = storage.getItem(storageKey);
      if (!raw) return;
      const imported = importPerfTrace(raw);
      let maxHydratedSegmentId = 0;

      for (const bucket of imported.completeBuckets) {
        completeRing.push(bucket);
        if (bucket.segmentId > maxHydratedSegmentId) maxHydratedSegmentId = bucket.segmentId;
      }
      completeRing.setDropped(imported.retention.droppedSeconds);

      for (const partial of imported.partialBuckets) {
        partialRing.push(partial);
        if (partial.segmentId > maxHydratedSegmentId) maxHydratedSegmentId = partial.segmentId;
      }
      partialRing.setDropped(imported.retention.droppedPartialSeconds);

      if (imported.currentBucket && imported.currentBucket.segmentId > maxHydratedSegmentId) {
        maxHydratedSegmentId = imported.currentBucket.segmentId;
      }

      for (const item of imported.marks) {
        marksRing.push(item);
        if (item.segmentId > maxHydratedSegmentId) maxHydratedSegmentId = item.segmentId;
      }
      marksRing.setDropped(imported.retention.droppedMarks);

      if (maxHydratedSegmentId >= segmentId) {
        segmentId = maxHydratedSegmentId + 1;
      }
    } catch {
      // Ignore corrupt or legacy storage entries.
    }
  };

  hydrateFromStorage();

  return {
    build,
    sessionId,
    storageKey,
    capacity,

    recordFrame(sample: PerfFrameSample = {}): readonly FrameBucket[] {
      const rawNow = sample.nowMs !== undefined ? sample.nowMs : now();
      if (!Number.isFinite(rawNow)) return EMPTY_BUCKETS;

      const explicitFrameMs =
        sample.frameMs !== undefined && Number.isFinite(sample.frameMs) && sample.frameMs >= 0
          ? sample.frameMs
          : null;

      if (active === null || previousNowMs === null) {
        previousNowMs = rawNow;
        active = startBucket(rawNow, sample);
        applySampleToActive(active, sample);
        if (explicitFrameMs !== null) {
          pushInterval(explicitFrameMs);
        }
        return EMPTY_BUCKETS;
      }

      const effectiveNowMs = rawNow < previousNowMs ? previousNowMs : rawNow;
      const dt = explicitFrameMs ?? Math.max(0, effectiveNowMs - previousNowMs);
      previousNowMs = effectiveNowMs;

      let completed: FrameBucket[] | null = null;
      let emittedBins = 0;

      while (
        active &&
        effectiveNowMs - active.startMs >= 1000 - BOUNDARY_EPSILON_MS &&
        emittedBins < capacity
      ) {
        const closed = summarizeActive(active, true);
        completeRing.push(closed);
        if (completed === null) completed = [closed];
        else completed.push(closed);

        const nextStart = active.startMs + 1000;
        active = startBucket(nextStart, sample);
        emittedBins += 1;
      }

      if (active && effectiveNowMs - active.startMs >= 1000 - BOUNDARY_EPSILON_MS) {
        const excessSeconds = Math.floor((effectiveNowMs - active.startMs) / 1000);
        if (excessSeconds > 0) {
          active.startMs += excessSeconds * 1000;
          active.lastMs = active.startMs;
          completeRing.addDropped(excessSeconds);
        }
      }

      if (!active) {
        active = startBucket(effectiveNowMs, sample);
      }

      active.lastMs = effectiveNowMs > active.startMs ? effectiveNowMs : active.startMs;
      applySampleToActive(active, sample);
      pushInterval(dt);

      return completed ?? EMPTY_BUCKETS;
    },

    endSegment(reason: string, nowMs?: number): FrameBucket | null {
      const stamp =
        nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : (previousNowMs ?? now());
      let partial: FrameBucket | null = null;

      if (active && active.frames > 0) {
        if (stamp > active.lastMs) {
          active.lastMs = stamp;
        }
        partial = summarizeActive(active, false, reason);
        partialRing.push(partial);
      }

      active = null;
      previousNowMs = null;
      resetActiveScratch();
      segmentId += 1;
      persistToStorage();
      return partial;
    },

    mark(label: string, detail?: string, nowMs?: number): PerfMark {
      const stamp =
        nowMs !== undefined && Number.isFinite(nowMs) ? nowMs : (previousNowMs ?? now());
      const entry: PerfMark = {
        label: String(label).slice(0, 64),
        ...(detail !== undefined ? { detail: String(detail).slice(0, 128) } : {}),
        nowMs: roundMs(stamp),
        segmentId,
      };
      marksRing.push(entry);
      if (active) {
        if (activeMarks.length >= MAX_MARKS_PER_BUCKET) {
          activeMarks.shift();
        }
        activeMarks.push(entry);
      }
      return entry;
    },

    evaluateFloor,
    persistToStorage,
    flush: persistToStorage,
    snapshot,

    exportJson(): string {
      return JSON.stringify(snapshot());
    },

    clear(): void {
      completeRing.clear();
      partialRing.clear();
      marksRing.clear();
      active = null;
      previousNowMs = null;
      resetActiveScratch();
      segmentId = 1;
      if (storage) {
        try {
          storage.removeItem(storageKey);
        } catch {
          // Ignore storage access errors.
        }
      }
    },
  };
}

/**
 * Installs `window.__TABLE_WAR_PERF__` exposing the global trace handle for Quest CDP capture
 * and interactive debugging.
 */
export function installGlobalPerfHandle(
  recorder: PerfRecorder,
  targetWindow: { __TABLE_WAR_PERF__?: TableWarPerfHandle } | null = typeof window !== 'undefined'
    ? window
    : null,
): TableWarPerfHandle {
  const handle: TableWarPerfHandle = {
    exportJson: () => recorder.exportJson(),
    snapshot: () => recorder.snapshot(),
    evaluateFloor: (minFps) => recorder.evaluateFloor(minFps),
    clear: () => recorder.clear(),
    mark: (label, detail, nowMs) => recorder.mark(label, detail, nowMs),
  };

  if (targetWindow) {
    targetWindow.__TABLE_WAR_PERF__ = handle;
  }

  return handle;
}
