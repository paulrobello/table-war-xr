export interface SeededRng {
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in inclusive [min, max]. */
  int(min: number, max: number): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Picks a uniform random element from a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** Creates a deterministic independent child stream without advancing this stream. */
  fork(salt: number): SeededRng;
}

export interface RngStreams {
  waves: SeededRng;
  ai: SeededRng;
  gore: SeededRng;
  loot: SeededRng;
}

const STREAM_SALTS = {
  waves: 0x77617665,
  ai: 0x61695f5f,
  gore: 0x676f7265,
  loot: 0x6c6f6f74,
} as const;

/** SplitMix32 bit-avalanche mixer producing an unsigned 32-bit seed. */
export function mixSeed(seed: number, salt = 0): number {
  let z = ((seed | 0) ^ Math.imul((salt | 0) ^ 0x9e3779b9, 0x85ebca6b)) >>> 0;
  z = (z + 0x9e3779b9) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}

export function createRng(seed: number): SeededRng {
  let state = mixSeed(seed, 0);

  function nextUint32(): number {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  function next(): number {
    return nextUint32() / 0x100000000;
  }

  function int(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError('int bounds must be finite numbers');
    }
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) {
      throw new RangeError(`Invalid int range [${min}, ${max}]`);
    }
    return lo + Math.floor(next() * (hi - lo + 1));
  }

  function range(min: number, max: number): number {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError('range bounds must be finite numbers');
    }
    if (max < min) {
      throw new RangeError(`Invalid range [${min}, ${max}]`);
    }
    if (max === min) return min;
    return min + next() * (max - min);
  }

  function pick<T>(items: readonly T[]): T {
    if (items.length === 0) {
      throw new RangeError('Cannot pick from an empty array');
    }
    const index = Math.floor(next() * items.length);
    return items[index] as T;
  }

  function fork(salt: number): SeededRng {
    return createRng(mixSeed(state, salt));
  }

  return { next, int, range, pick, fork };
}

export function createRngStreams(seed: number): RngStreams {
  return {
    waves: createRng(mixSeed(seed, STREAM_SALTS.waves)),
    ai: createRng(mixSeed(seed, STREAM_SALTS.ai)),
    gore: createRng(mixSeed(seed, STREAM_SALTS.gore)),
    loot: createRng(mixSeed(seed, STREAM_SALTS.loot)),
  };
}
