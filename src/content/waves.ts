import type { SeededRng } from '../core/rng.ts';
import type { EnemyArchetypeId } from './enemies.ts';

export const DEFAULT_MAX_CONCURRENT_ENEMIES = 24;

export type SpawnChannel = 'climb' | 'portal';

export interface WaveSpawnEntry {
  readonly archetype: EnemyArchetypeId;
  readonly delaySec: number;
  readonly preferredChannel: SpawnChannel;
  readonly hpScale: number;
}

export interface WavePlan {
  readonly waveNumber: number;
  readonly entries: readonly WaveSpawnEntry[];
  readonly maxConcurrent: number;
  readonly prepDurationSec: number;
  readonly earlyStartBonusGold: number;
  readonly milestoneMetaSouls: number;
  readonly isBossWave: boolean;
}

const CLIMB_PROBABILITY: Record<EnemyArchetypeId, number> = {
  goblin_raider: 0.65,
  orc_marauder: 0.45,
  skeleton_sapper: 0.45,
  troll_brute: 0.25,
};

function roundMillis(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function isBossWaveNumber(waveNumber: number): boolean {
  return waveNumber >= 5 && (waveNumber - 5) % 3 === 0;
}

function computeHpScale(waveNumber: number): number {
  const raw = 1 + 0.1 * (waveNumber - 1) + 0.012 * Math.max(0, waveNumber - 3) ** 1.35;
  return roundMillis(raw);
}

function shuffleWithRng<T>(items: T[], rng: SeededRng): void {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = rng.int(0, i);
    const a = items[i];
    const b = items[j];
    if (a !== undefined && b !== undefined) {
      items[i] = b;
      items[j] = a;
    }
  }
}

function buildArchetypePool(
  waveNumber: number,
  totalCount: number,
  isBossWave: boolean,
  rng: SeededRng,
): EnemyArchetypeId[] {
  if (waveNumber === 1) {
    return Array.from({ length: totalCount }, () => 'goblin_raider');
  }

  const pool: EnemyArchetypeId[] = [];
  const bossCount = isBossWave ? Math.min(4, 1 + Math.floor((waveNumber - 5) / 12)) : 0;

  if (waveNumber === 2) {
    const orcCount = Math.max(2, Math.round(totalCount * 0.25));
    const goblinCount = Math.max(0, totalCount - orcCount);
    for (let i = 0; i < orcCount; i += 1) pool.push('orc_marauder');
    for (let i = 0; i < goblinCount; i += 1) pool.push('goblin_raider');
    shuffleWithRng(pool, rng);
    return pool;
  }

  // Wave 3+: guarantee presence of Orcs and Skeleton Sappers, plus Troll Brute(s) on boss waves.
  const guaranteedNonBoss: EnemyArchetypeId[] = [
    'goblin_raider',
    'orc_marauder',
    'orc_marauder',
    'skeleton_sapper',
  ];
  const remainingSlots = Math.max(0, totalCount - bossCount - guaranteedNonBoss.length);
  pool.push(...guaranteedNonBoss);

  const progression = Math.min(1, (waveNumber - 3) / 30);
  const orcWeight = 0.22 + 0.16 * progression;
  const sapperWeight = 0.14 + 0.16 * progression;

  for (let i = 0; i < remainingSlots; i += 1) {
    const roll = rng.next();
    if (roll < sapperWeight) {
      pool.push('skeleton_sapper');
    } else if (roll < sapperWeight + orcWeight) {
      pool.push('orc_marauder');
    } else {
      pool.push('goblin_raider');
    }
  }

  shuffleWithRng(pool, rng);

  // Insert boss Troll Brutes into the middle-to-late wave slots so vanguard arrives first.
  for (let i = 0; i < bossCount; i += 1) {
    const minIdx = Math.floor(pool.length * 0.35);
    const insertIdx = rng.int(minIdx, pool.length);
    pool.splice(insertIdx, 0, 'troll_brute');
  }

  return pool;
}

export function generateWavePlan(
  waveNumber: number,
  rng: SeededRng,
  maxConcurrent: number = DEFAULT_MAX_CONCURRENT_ENEMIES,
): WavePlan {
  if (!Number.isInteger(waveNumber) || waveNumber < 1) {
    throw new RangeError(`waveNumber must be a positive integer, got ${String(waveNumber)}`);
  }
  if (!Number.isFinite(maxConcurrent) || maxConcurrent < 1) {
    throw new RangeError(`maxConcurrent must be >= 1, got ${String(maxConcurrent)}`);
  }

  const concurrentLimit = Math.floor(maxConcurrent);
  const isBossWave = isBossWaveNumber(waveNumber);
  const hpScale = computeHpScale(waveNumber);

  const totalCount =
    waveNumber === 1
      ? 8 + rng.int(0, 2)
      : Math.round(8 + 40 * ((waveNumber - 1) / (waveNumber + 11))) + rng.int(0, 2);

  const archetypes = buildArchetypePool(waveNumber, totalCount, isBossWave, rng);
  const waveDurationSec = 10 + Math.min(22, totalCount * 0.45);
  const stepSec = totalCount > 1 ? waveDurationSec / (totalCount - 1) : 0;

  const rawEntries: WaveSpawnEntry[] = [];
  for (let i = 0; i < archetypes.length; i += 1) {
    const archetype = archetypes[i];
    if (!archetype) continue;
    const baseDelay = 0.25 + i * stepSec;
    const jitter = totalCount > 1 ? rng.range(-0.2, 0.2) : 0;
    const delaySec = roundMillis(Math.max(0.2, baseDelay + jitter));
    const preferredChannel: SpawnChannel =
      rng.next() < CLIMB_PROBABILITY[archetype] ? 'climb' : 'portal';

    rawEntries.push(
      Object.freeze({
        archetype,
        delaySec,
        preferredChannel,
        hpScale,
      }),
    );
  }

  rawEntries.sort((a, b) => a.delaySec - b.delaySec);

  const prepDurationSec = waveNumber === 1 ? 20 : isBossWave ? 16 : 14;
  const earlyStartBonusGold = 15 + Math.min(35, (waveNumber - 1) * 2);
  const milestoneMetaSouls = waveNumber % 5 === 0 ? 10 * (waveNumber / 5) : 0;

  return Object.freeze({
    waveNumber,
    entries: Object.freeze(rawEntries),
    maxConcurrent: concurrentLimit,
    prepDurationSec,
    earlyStartBonusGold,
    milestoneMetaSouls,
    isBossWave,
  });
}
