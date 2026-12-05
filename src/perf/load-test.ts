import type { FrameBucket, PerfRecorder, PerfTraceExport } from './recorder.ts';

export const LOAD_TEST_PRESET_IDS = ['tier_low', 'tier_mid', 'tier_high', 'tier_stress'] as const;
export type LoadTestPresetId = (typeof LOAD_TEST_PRESET_IDS)[number];

export interface LoadTestWorkload {
  readonly id: string;
  readonly enemies: number;
  readonly ragdolls: number;
  readonly severedLimbs: number;
  readonly bloodDroplets: number;
  readonly decals: number;
}

export const LOAD_TEST_PRESETS: Readonly<Record<LoadTestPresetId, LoadTestWorkload>> =
  Object.freeze({
    tier_low: Object.freeze({
      id: 'tier_low',
      enemies: 14,
      ragdolls: 6,
      severedLimbs: 12,
      bloodDroplets: 200,
      decals: 40,
    }),
    tier_mid: Object.freeze({
      id: 'tier_mid',
      enemies: 20,
      ragdolls: 8,
      severedLimbs: 16,
      bloodDroplets: 300,
      decals: 60,
    }),
    tier_high: Object.freeze({
      id: 'tier_high',
      enemies: 24,
      ragdolls: 10,
      severedLimbs: 20,
      bloodDroplets: 400,
      decals: 80,
    }),
    tier_stress: Object.freeze({
      id: 'tier_stress',
      enemies: 32,
      ragdolls: 14,
      severedLimbs: 28,
      bloodDroplets: 500,
      decals: 100,
    }),
  });

export const DEFAULT_LOAD_TEST_WARMUP_SEC = 5;
export const DEFAULT_LOAD_TEST_MEASURE_SEC = 15;
export const LOAD_TEST_MARK_PREFIX = 'loadtest:';

export interface LoadTestPlan {
  readonly mode: 'sweep' | 'preset' | 'custom';
  readonly warmupSec: number;
  readonly measureSec: number;
  readonly steps: readonly LoadTestWorkload[];
}

export type LoadTestPhase = 'idle' | 'warmup' | 'measure' | 'complete';

export interface LoadTestStepState {
  readonly phase: LoadTestPhase;
  readonly stepIndex: number;
  readonly totalSteps: number;
  readonly activeWorkload: LoadTestWorkload | null;
  readonly phaseElapsedSec: number;
  readonly phaseDurationSec: number;
}

export interface LoadTestApplyCallbacks {
  readonly onApplyWorkload?: (workload: LoadTestWorkload, stepIndex: number) => void;
  readonly onComplete?: (plan: LoadTestPlan) => void;
}

export interface LoadTestRunner {
  readonly plan: LoadTestPlan;
  start(nowMs: number): LoadTestStepState;
  update(nowMs: number): LoadTestStepState;
  stop(nowMs: number): void;
  getState(): LoadTestStepState;
  isFinished(): boolean;
}

export interface LoadTestStepSummary {
  readonly stepId: string;
  readonly workload: LoadTestWorkload;
  readonly completeSeconds: number;
  readonly meanFps: number | null;
  readonly lowestFps: number | null;
  readonly p95FrameMs: number | null;
  readonly worstFrameMs: number | null;
  readonly maxDrawCalls: number;
  readonly maxTriangles: number;
  readonly passedFloor: boolean;
}

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseBoundedNumber(
  raw: string | null,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function isPresetId(value: string): value is LoadTestPresetId {
  return (LOAD_TEST_PRESET_IDS as readonly string[]).includes(value);
}

/**
 * Parses URL search parameters (`?loadtest=sweep`, `?loadtest=tier_mid`, or
 * `?loadtest=custom&enemies=24&ragdolls=10&limbs=20&droplets=400&decals=80`)
 * into a deterministic load-test execution plan. Returns null when inactive.
 */
export function parseLoadTestQuery(search: string): LoadTestPlan | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const rawMode = params.get('loadtest')?.trim().toLowerCase();
  if (!rawMode) return null;

  const warmupSec = parseBoundedNumber(params.get('warmup'), DEFAULT_LOAD_TEST_WARMUP_SEC, 0, 30);
  const measureSec = parseBoundedNumber(
    params.get('duration'),
    DEFAULT_LOAD_TEST_MEASURE_SEC,
    1,
    120,
  );

  if (rawMode === 'sweep') {
    return {
      mode: 'sweep',
      warmupSec,
      measureSec,
      steps: LOAD_TEST_PRESET_IDS.map((id) => LOAD_TEST_PRESETS[id]),
    };
  }

  if (isPresetId(rawMode)) {
    return {
      mode: 'preset',
      warmupSec,
      measureSec,
      steps: [LOAD_TEST_PRESETS[rawMode]],
    };
  }

  if (rawMode === 'custom') {
    const customStep: LoadTestWorkload = Object.freeze({
      id: 'custom',
      enemies: parseBoundedInt(params.get('enemies'), LOAD_TEST_PRESETS.tier_high.enemies, 0, 64),
      ragdolls: parseBoundedInt(
        params.get('ragdolls'),
        LOAD_TEST_PRESETS.tier_high.ragdolls,
        0,
        32,
      ),
      severedLimbs: parseBoundedInt(
        params.get('limbs'),
        LOAD_TEST_PRESETS.tier_high.severedLimbs,
        0,
        64,
      ),
      bloodDroplets: parseBoundedInt(
        params.get('droplets'),
        LOAD_TEST_PRESETS.tier_high.bloodDroplets,
        0,
        1000,
      ),
      decals: parseBoundedInt(params.get('decals'), LOAD_TEST_PRESETS.tier_high.decals, 0, 200),
    });
    return {
      mode: 'custom',
      warmupSec,
      measureSec,
      steps: [customStep],
    };
  }

  return null;
}

export function formatLoadTestMarkerDetail(
  workload: LoadTestWorkload,
  stepIndex: number,
  totalSteps: number,
  extra?: Readonly<Record<string, number | string>>,
): string {
  const parts = [
    `step=${workload.id}`,
    `i=${stepIndex}/${totalSteps}`,
    `e=${workload.enemies}`,
    `r=${workload.ragdolls}`,
    `l=${workload.severedLimbs}`,
    `b=${workload.bloodDroplets}`,
    `d=${workload.decals}`,
  ];
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      parts.push(`${key}=${value}`);
    }
  }
  return parts.join(' ');
}

export function createLoadTestRunner(
  plan: LoadTestPlan,
  recorder: PerfRecorder,
  callbacks: LoadTestApplyCallbacks = {},
): LoadTestRunner {
  let phase: LoadTestPhase = 'idle';
  let stepIndex = -1;
  let phaseStartMs = 0;
  let lastNowMs = 0;

  function activeWorkload(): LoadTestWorkload | null {
    if (stepIndex < 0 || stepIndex >= plan.steps.length) return null;
    return plan.steps[stepIndex] ?? null;
  }

  function currentDurationSec(): number {
    if (phase === 'warmup') return plan.warmupSec;
    if (phase === 'measure') return plan.measureSec;
    return 0;
  }

  function snapshotState(nowMs: number): LoadTestStepState {
    const durationSec = currentDurationSec();
    const elapsedSec =
      phase === 'warmup' || phase === 'measure' ? Math.max(0, (nowMs - phaseStartMs) / 1000) : 0;
    return {
      phase,
      stepIndex,
      totalSteps: plan.steps.length,
      activeWorkload: activeWorkload(),
      phaseElapsedSec: elapsedSec,
      phaseDurationSec: durationSec,
    };
  }

  function enterStep(index: number, nowMs: number): void {
    stepIndex = index;
    const step = activeWorkload();
    if (!step) {
      phase = 'complete';
      phaseStartMs = nowMs;
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}complete`,
        JSON.stringify({ mode: plan.mode, totalSteps: plan.steps.length }),
        nowMs,
      );
      callbacks.onComplete?.(plan);
      return;
    }

    callbacks.onApplyWorkload?.(step, stepIndex);
    phaseStartMs = nowMs;

    if (plan.warmupSec > 0) {
      phase = 'warmup';
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}step:warmup`,
        formatLoadTestMarkerDetail(step, stepIndex, plan.steps.length, {
          warmupSec: plan.warmupSec,
        }),
        nowMs,
      );
    } else {
      phase = 'measure';
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}step:measure`,
        formatLoadTestMarkerDetail(step, stepIndex, plan.steps.length, {
          measureSec: plan.measureSec,
        }),
        nowMs,
      );
    }
  }

  function start(nowMs: number): LoadTestStepState {
    lastNowMs = nowMs;
    recorder.mark(
      `${LOAD_TEST_MARK_PREFIX}start`,
      JSON.stringify({
        mode: plan.mode,
        warmupSec: plan.warmupSec,
        measureSec: plan.measureSec,
        steps: plan.steps.map((s) => s.id),
      }),
      nowMs,
    );
    enterStep(0, nowMs);
    return snapshotState(nowMs);
  }

  function update(nowMs: number): LoadTestStepState {
    lastNowMs = nowMs;
    if (phase === 'idle' || phase === 'complete') {
      return snapshotState(nowMs);
    }

    const elapsedSec = Math.max(0, (nowMs - phaseStartMs) / 1000);
    const step = activeWorkload();
    if (!step) {
      phase = 'complete';
      return snapshotState(nowMs);
    }

    if (phase === 'warmup' && elapsedSec >= plan.warmupSec) {
      phase = 'measure';
      phaseStartMs = nowMs;
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}step:measure`,
        formatLoadTestMarkerDetail(step, stepIndex, plan.steps.length, {
          measureSec: plan.measureSec,
        }),
        nowMs,
      );
      return snapshotState(nowMs);
    }

    if (phase === 'measure' && elapsedSec >= plan.measureSec) {
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}step:end`,
        formatLoadTestMarkerDetail(step, stepIndex, plan.steps.length),
        nowMs,
      );
      enterStep(stepIndex + 1, nowMs);
    }

    return snapshotState(nowMs);
  }

  function stop(nowMs: number): void {
    if (phase === 'complete' || phase === 'idle') return;
    lastNowMs = nowMs;
    const step = activeWorkload();
    if (step) {
      recorder.mark(
        `${LOAD_TEST_MARK_PREFIX}step:aborted`,
        formatLoadTestMarkerDetail(step, stepIndex, plan.steps.length),
        nowMs,
      );
    }
    phase = 'complete';
    phaseStartMs = nowMs;
  }

  return {
    plan,
    start,
    update,
    stop,
    getState: () => snapshotState(lastNowMs),
    isFinished: () => phase === 'complete',
  };
}

interface ParsedStepWindow {
  readonly workload: LoadTestWorkload;
  readonly measureStartMs: number;
  readonly measureEndMs: number;
}

function parseStepDetail(raw: string | undefined): LoadTestWorkload | null {
  if (!raw) return null;
  const fields: Record<string, string> = {};
  for (const token of raw.trim().split(/\s+/)) {
    const eq = token.indexOf('=');
    if (eq > 0) {
      fields[token.slice(0, eq)] = token.slice(eq + 1);
    }
  }
  const id = fields.step;
  if (!id) return null;
  const intField = (key: string): number => {
    const parsed = Number.parseInt(fields[key] ?? '', 10);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    id,
    enemies: intField('e'),
    ragdolls: intField('r'),
    severedLimbs: intField('l'),
    bloodDroplets: intField('b'),
    decals: intField('d'),
  };
}

function extractMeasureWindows(trace: PerfTraceExport): ParsedStepWindow[] {
  const windows: ParsedStepWindow[] = [];
  let activeWorkload: LoadTestWorkload | null = null;
  let activeStartMs: number | null = null;

  for (const mark of trace.marks) {
    if (mark.label === `${LOAD_TEST_MARK_PREFIX}step:measure`) {
      activeWorkload = parseStepDetail(mark.detail);
      activeStartMs = mark.nowMs;
    } else if (
      (mark.label === `${LOAD_TEST_MARK_PREFIX}step:end` ||
        mark.label === `${LOAD_TEST_MARK_PREFIX}step:aborted`) &&
      activeWorkload !== null &&
      activeStartMs !== null
    ) {
      windows.push({
        workload: activeWorkload,
        measureStartMs: activeStartMs,
        measureEndMs: mark.nowMs,
      });
      activeWorkload = null;
      activeStartMs = null;
    }
  }
  return windows;
}

function summarizeBuckets(
  workload: LoadTestWorkload,
  buckets: readonly FrameBucket[],
  floorFps: number,
): LoadTestStepSummary {
  if (buckets.length === 0) {
    return {
      stepId: workload.id,
      workload,
      completeSeconds: 0,
      meanFps: null,
      lowestFps: null,
      p95FrameMs: null,
      worstFrameMs: null,
      maxDrawCalls: 0,
      maxTriangles: 0,
      passedFloor: false,
    };
  }

  let fpsSum = 0;
  let lowestFps = Number.POSITIVE_INFINITY;
  let worstP95 = 0;
  let worstFrame = 0;
  let maxDrawCalls = 0;
  let maxTriangles = 0;

  for (const bucket of buckets) {
    fpsSum += bucket.fps;
    if (bucket.fps < lowestFps) lowestFps = bucket.fps;
    if (bucket.frameTimeP95Ms > worstP95) worstP95 = bucket.frameTimeP95Ms;
    if (bucket.worstFrameMs > worstFrame) worstFrame = bucket.worstFrameMs;
    if (bucket.drawCalls > maxDrawCalls) maxDrawCalls = bucket.drawCalls;
    if (bucket.triangles > maxTriangles) maxTriangles = bucket.triangles;
  }

  const meanFps = Math.round((fpsSum / buckets.length) * 100) / 100;
  const roundedLow = Math.round(lowestFps * 100) / 100;

  return {
    stepId: workload.id,
    workload,
    completeSeconds: buckets.length,
    meanFps,
    lowestFps: roundedLow,
    p95FrameMs: Math.round(worstP95 * 100) / 100,
    worstFrameMs: Math.round(worstFrame * 100) / 100,
    maxDrawCalls,
    maxTriangles,
    passedFloor: lowestFps >= floorFps,
  };
}

/**
 * Extracts per-step measurement summaries strictly over each step's post-warmup
 * measurement window (`step:measure` -> `step:end`), ignoring warmup seconds.
 */
export function summarizeLoadTestTrace(
  trace: PerfTraceExport,
  floorFps = trace.floorFps,
): LoadTestStepSummary[] {
  const windows = extractMeasureWindows(trace);
  return windows.map((win) => {
    const stepBuckets = trace.completeBuckets.filter(
      (b) => b.startMs >= win.measureStartMs && b.endMs <= win.measureEndMs,
    );
    return summarizeBuckets(win.workload, stepBuckets, floorFps);
  });
}

export function formatLoadTestSummaryTable(summaries: readonly LoadTestStepSummary[]): string {
  const header =
    '| Step | Enemies | Ragdolls | Limbs | Decals | Bins | Mean FPS | Low FPS | P95 ms | Worst ms | Draws | Floor |';
  const sep = '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |';
  const rows = summaries.map((s) =>
    [
      `| ${s.stepId}`,
      s.workload.enemies,
      s.workload.ragdolls,
      s.workload.severedLimbs,
      s.workload.decals,
      s.completeSeconds,
      s.meanFps === null ? '-' : s.meanFps.toFixed(1),
      s.lowestFps === null ? '-' : s.lowestFps.toFixed(1),
      s.p95FrameMs === null ? '-' : s.p95FrameMs.toFixed(2),
      s.worstFrameMs === null ? '-' : s.worstFrameMs.toFixed(2),
      s.maxDrawCalls,
      `${s.passedFloor ? 'PASS' : 'FAIL'} |`,
    ].join(' | '),
  );
  return [header, sep, ...rows].join('\n');
}
