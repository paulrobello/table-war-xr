import { describe, expect, it } from 'vitest';
import {
  createLoadTestRunner,
  DEFAULT_LOAD_TEST_MEASURE_SEC,
  DEFAULT_LOAD_TEST_WARMUP_SEC,
  formatLoadTestSummaryTable,
  LOAD_TEST_PRESETS,
  type LoadTestWorkload,
  parseLoadTestQuery,
  summarizeLoadTestTrace,
} from '../src/perf/load-test.ts';
import { createPerfRecorder } from '../src/perf/recorder.ts';

describe('P5-T1 Deterministic Quest 3 Load-Test Scenario Runner', () => {
  it('defines exact PRD/Phase-5 preset entity, ragdoll, limb, droplet, and decal counts', () => {
    expect(LOAD_TEST_PRESETS.tier_low).toEqual({
      id: 'tier_low',
      enemies: 14,
      ragdolls: 6,
      severedLimbs: 12,
      bloodDroplets: 200,
      decals: 40,
    });
    expect(LOAD_TEST_PRESETS.tier_mid).toEqual({
      id: 'tier_mid',
      enemies: 20,
      ragdolls: 8,
      severedLimbs: 16,
      bloodDroplets: 300,
      decals: 60,
    });
    expect(LOAD_TEST_PRESETS.tier_high).toEqual({
      id: 'tier_high',
      enemies: 24,
      ragdolls: 10,
      severedLimbs: 20,
      bloodDroplets: 400,
      decals: 80,
    });
    expect(LOAD_TEST_PRESETS.tier_stress).toEqual({
      id: 'tier_stress',
      enemies: 32,
      ragdolls: 14,
      severedLimbs: 28,
      bloodDroplets: 500,
      decals: 100,
    });
  });

  it('parses ?loadtest=sweep, preset, custom, and inactive query strings deterministically', () => {
    expect(parseLoadTestQuery('')).toBeNull();
    expect(parseLoadTestQuery('?perf=1')).toBeNull();
    expect(parseLoadTestQuery('?loadtest=unknown')).toBeNull();

    const sweep = parseLoadTestQuery('?loadtest=sweep');
    expect(sweep).not.toBeNull();
    expect(sweep?.mode).toBe('sweep');
    expect(sweep?.warmupSec).toBe(DEFAULT_LOAD_TEST_WARMUP_SEC);
    expect(sweep?.measureSec).toBe(DEFAULT_LOAD_TEST_MEASURE_SEC);
    expect(sweep?.steps.map((s) => s.id)).toEqual([
      'tier_low',
      'tier_mid',
      'tier_high',
      'tier_stress',
    ]);

    const preset = parseLoadTestQuery('?loadtest=tier_mid&warmup=1&duration=2');
    expect(preset?.mode).toBe('preset');
    expect(preset?.warmupSec).toBe(1);
    expect(preset?.measureSec).toBe(2);
    expect(preset?.steps).toEqual([LOAD_TEST_PRESETS.tier_mid]);

    const custom = parseLoadTestQuery(
      '?loadtest=custom&enemies=24&ragdolls=10&limbs=20&droplets=400&decals=80&warmup=0&duration=10',
    );
    expect(custom?.mode).toBe('custom');
    expect(custom?.warmupSec).toBe(0);
    expect(custom?.measureSec).toBe(10);
    expect(custom?.steps[0]).toEqual({
      id: 'custom',
      enemies: 24,
      ragdolls: 10,
      severedLimbs: 20,
      bloodDroplets: 400,
      decals: 80,
    });
  });

  it('emits structured recorder markers, excludes warmup bins, and summarizes per-step metrics', () => {
    const plan = parseLoadTestQuery('?loadtest=sweep&warmup=2&duration=3');
    expect(plan).not.toBeNull();
    if (!plan) return;

    let clockMs = 1000;
    const recorder = createPerfRecorder({
      build: 'test-build',
      storage: null,
      now: () => clockMs,
      floorFps: 30,
    });

    const applied: LoadTestWorkload[] = [];
    let completedPlan = false;
    const runner = createLoadTestRunner(plan, recorder, {
      onApplyWorkload: (w) => applied.push(w),
      onComplete: () => {
        completedPlan = true;
      },
    });

    runner.start(clockMs);
    expect(applied).toHaveLength(1);
    expect(applied[0]?.id).toBe('tier_low');

    // Simulate 72 Hz for tier_low/tier_mid/tier_high, and 24 Hz (below 30 FPS floor) for tier_stress.
    while (!runner.isFinished()) {
      const state = runner.getState();
      const stepId = state.activeWorkload?.id ?? 'tier_low';
      const fps = stepId === 'tier_stress' ? 24 : 72;
      const frameMs = 1000 / fps;
      clockMs += frameMs;
      recorder.recordFrame({
        nowMs: clockMs,
        frameMs,
        drawCalls: stepId === 'tier_stress' ? 172 : 118,
        triangles: stepId === 'tier_stress' ? 145000 : 88000,
        activeEnemies: state.activeWorkload?.enemies ?? 0,
        activeRagdolls: state.activeWorkload?.ragdolls ?? 0,
        activeDecals: state.activeWorkload?.decals ?? 0,
        mode: 'mr',
        gameplayPhase: 'wave',
      });
      runner.update(clockMs);
    }

    expect(completedPlan).toBe(true);
    expect(applied.map((w) => w.id)).toEqual(['tier_low', 'tier_mid', 'tier_high', 'tier_stress']);

    const trace = recorder.snapshot();
    const labels = trace.marks.map((m) => m.label);
    expect(labels[0]).toBe('loadtest:start');
    expect(labels.at(-1)).toBe('loadtest:complete');
    expect(labels.filter((l) => l === 'loadtest:step:warmup')).toHaveLength(4);
    expect(labels.filter((l) => l === 'loadtest:step:measure')).toHaveLength(4);
    expect(labels.filter((l) => l === 'loadtest:step:end')).toHaveLength(4);

    const summaries = summarizeLoadTestTrace(trace);
    expect(summaries).toHaveLength(4);
    expect(summaries[0]?.stepId).toBe('tier_low');
    expect(summaries[0]?.passedFloor).toBe(true);
    expect(summaries[0]?.completeSeconds).toBeGreaterThanOrEqual(2);
    expect(summaries[0]?.completeSeconds).toBeLessThanOrEqual(3);
    expect(summaries[3]?.stepId).toBe('tier_stress');
    expect(summaries[3]?.passedFloor).toBe(false);
    expect(summaries[3]?.maxDrawCalls).toBe(172);

    const markdown = formatLoadTestSummaryTable(summaries);
    expect(markdown).toContain('| tier_low | 14 | 6 | 12 | 40 |');
    expect(markdown).toContain('| tier_stress | 32 | 14 | 28 | 100 |');
    expect(markdown).toContain('PASS');
    expect(markdown).toContain('FAIL');
  });
});
