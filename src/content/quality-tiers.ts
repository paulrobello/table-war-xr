export const QUALITY_TIER_IDS = ['perf', 'balanced', 'high'] as const;
export type QualityTierId = (typeof QUALITY_TIER_IDS)[number];

export type GoreIntensitySetting = 'full' | 'reduced';

export interface QualityTierSpec {
  readonly id: QualityTierId;
  readonly label: string;
  readonly targetFps: number;
  readonly floorFps: number;
  readonly framebufferScale: 0.85 | 1.0 | 1.1;
  readonly fixedFoveation: number;
  readonly shadowMapSize: 512 | 1024;
  readonly maxLiveEnemies: number;
  readonly maxActiveRagdolls: number;
  readonly maxSeveredLimbs: number;
  readonly maxBloodDroplets: number;
  readonly maxBloodDecals: number;
  readonly maxDrawCallsBudget: number;
  readonly skinningThrottleDistanceMeters: number;
}

/**
 * Initial Quest 3 quality-tier budgets derived from PRD §Quest 3 Initial Performance Budgets
 * and Phase 5 load-test presets. Empirically tuned and locked on physical Quest 3 in P5-T2.
 */
export const QUALITY_TIERS: Readonly<Record<QualityTierId, QualityTierSpec>> = Object.freeze({
  perf: Object.freeze({
    id: 'perf',
    label: 'Performance',
    targetFps: 72,
    floorFps: 30,
    framebufferScale: 0.85,
    fixedFoveation: 0.75,
    shadowMapSize: 512,
    maxLiveEnemies: 14,
    maxActiveRagdolls: 6,
    maxSeveredLimbs: 12,
    maxBloodDroplets: 200,
    maxBloodDecals: 40,
    maxDrawCallsBudget: 150,
    skinningThrottleDistanceMeters: 2.0,
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    targetFps: 72,
    floorFps: 30,
    framebufferScale: 1.0,
    fixedFoveation: 0.5,
    shadowMapSize: 1024,
    maxLiveEnemies: 20,
    maxActiveRagdolls: 8,
    maxSeveredLimbs: 16,
    maxBloodDroplets: 300,
    maxBloodDecals: 60,
    maxDrawCallsBudget: 170,
    skinningThrottleDistanceMeters: 2.5,
  }),
  high: Object.freeze({
    id: 'high',
    label: 'High',
    targetFps: 72,
    floorFps: 30,
    framebufferScale: 1.1,
    fixedFoveation: 0.25,
    shadowMapSize: 1024,
    maxLiveEnemies: 24,
    maxActiveRagdolls: 10,
    maxSeveredLimbs: 20,
    maxBloodDroplets: 400,
    maxBloodDecals: 80,
    maxDrawCallsBudget: 180,
    skinningThrottleDistanceMeters: 3.5,
  }),
});

export function getQualityTierSpec(tier: QualityTierId | string | undefined): QualityTierSpec {
  if (tier === 'perf' || tier === 'balanced' || tier === 'high') {
    return QUALITY_TIERS[tier];
  }
  return QUALITY_TIERS.balanced;
}

export interface EffectiveGoreBudgets {
  readonly maxBloodDroplets: number;
  readonly maxBloodDecals: number;
}

export function resolveGoreBudgets(
  spec: QualityTierSpec,
  goreIntensity: GoreIntensitySetting,
): EffectiveGoreBudgets {
  if (goreIntensity === 'reduced') {
    return {
      maxBloodDroplets: Math.max(40, Math.floor(spec.maxBloodDroplets * 0.4)),
      maxBloodDecals: Math.max(12, Math.floor(spec.maxBloodDecals * 0.4)),
    };
  }
  return {
    maxBloodDroplets: spec.maxBloodDroplets,
    maxBloodDecals: spec.maxBloodDecals,
  };
}
