import { describe, expect, it } from 'vitest';
import {
  getQualityTierSpec,
  QUALITY_TIER_IDS,
  QUALITY_TIERS,
  resolveGoreBudgets,
} from '../src/content/quality-tiers.ts';

describe('P5-T2 Quality Tiers Registry', () => {
  it('defines monotonically increasing entity, ragdoll, and gore budgets from perf -> balanced -> high', () => {
    expect(QUALITY_TIER_IDS).toEqual(['perf', 'balanced', 'high']);
    const { perf, balanced, high } = QUALITY_TIERS;

    expect(perf.maxLiveEnemies).toBeLessThan(balanced.maxLiveEnemies);
    expect(balanced.maxLiveEnemies).toBeLessThan(high.maxLiveEnemies);
    expect(perf.maxActiveRagdolls).toBeLessThan(balanced.maxActiveRagdolls);
    expect(balanced.maxActiveRagdolls).toBeLessThan(high.maxActiveRagdolls);
    expect(perf.maxBloodDecals).toBeLessThan(balanced.maxBloodDecals);
    expect(balanced.maxBloodDecals).toBeLessThan(high.maxBloodDecals);
    expect(perf.framebufferScale).toBeLessThan(balanced.framebufferScale);
    expect(balanced.framebufferScale).toBeLessThan(high.framebufferScale);

    for (const id of QUALITY_TIER_IDS) {
      const spec = QUALITY_TIERS[id];
      expect(spec.floorFps).toBe(30);
      expect(spec.targetFps).toBe(72);
      expect(spec.maxDrawCallsBudget).toBeLessThanOrEqual(180);
    }
  });

  it('falls back safely to balanced for unknown tier names and scales gore caps for reduced intensity', () => {
    expect(getQualityTierSpec('unknown').id).toBe('balanced');
    expect(getQualityTierSpec(undefined).id).toBe('balanced');
    expect(getQualityTierSpec('perf')).toBe(QUALITY_TIERS.perf);

    const full = resolveGoreBudgets(QUALITY_TIERS.balanced, 'full');
    const reduced = resolveGoreBudgets(QUALITY_TIERS.balanced, 'reduced');
    expect(full).toEqual({ maxBloodDroplets: 300, maxBloodDecals: 60 });
    expect(reduced.maxBloodDroplets).toBeLessThan(full.maxBloodDroplets);
    expect(reduced.maxBloodDecals).toBeLessThan(full.maxBloodDecals);
  });
});
