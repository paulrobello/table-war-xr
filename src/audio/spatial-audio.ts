export const SFX_CUE_IDS = [
  'hand-grab',
  'hand-throw-whoosh',
  'fist-smash-crunch',
  'enemy-splat',
  'limb-sever-01',
  'limb-sever-02',
  'blood-splat-01',
  'blood-splat-02',
  'spear-thrust-impale',
  'spear-throw-whoosh',
  'spear-recall-chime',
  'bow-draw-creak',
  'bow-twang-release',
  'arrow-impact',
  'handgun-shot',
  'handgun-reload',
  'wood-fence-splinter',
  'wood-wall-breach',
  'wall-repair-hammer',
  'keep-stone-impact',
  'keep-alarm-horn',
  'goblin-vocal',
  'orc-roar',
  'skeleton-rattle-fuse',
  'sapper-explosion',
  'troll-bellow-stomp',
  'rift-portal-tear',
  'rift-portal-ambient',
  'gold-coin-clink',
  'war-chest-open',
  'ui-radial-confirm',
  'wave-horn',
] as const;

export type SfxCueId = (typeof SFX_CUE_IDS)[number];

/**
 * Phase 6 arsenal, defense and dark-magic cues. Kept separate from `SFX_CUE_IDS` so the MVP
 * preload set (32 SFX + 2 stingers) stays pinned; load these with their own `loadCue` pass.
 */
export const P6_SFX_CUE_IDS = [
  'mg-burst-chatter',
  'mg-barrel-overheat-hiss',
  'mg-belt-reload',
  'blade-heavy-whoosh',
  'blade-cleave-sever',
  'blade-armor-clang',
  'blunderbuss-boom',
  'blunderbuss-pump-reload',
  'grenade-ignite-hiss',
  'grenade-fuse-sizzle',
  'grenade-shrapnel-blast',
  'chainlink-rattle-snap',
  'stone-wall-impact',
  'stone-wall-crumble',
  'spike-trap-impale',
  'barbed-wire-snare',
  'ballista-crank-fire',
  'fireball-conjure-explode',
  'chain-lightning-crackle',
  'frost-nova-freeze-shatter',
] as const;

export type P6SfxCueId = (typeof P6_SFX_CUE_IDS)[number];

export type AnySfxCueId = SfxCueId | P6SfxCueId;

export const MUSIC_LAYER_IDS = [
  'tavern-war-room',
  'goblin-skirmish',
  'breach-at-the-palisade',
  'troll-onslaught',
] as const;

export type MusicLayerId = (typeof MUSIC_LAYER_IDS)[number];

export const MUSIC_STINGER_IDS = ['keep-holds', 'the-keep-has-fallen'] as const;

export type MusicStingerId = (typeof MUSIC_STINGER_IDS)[number];

export type MusicTrackId = MusicLayerId | MusicStingerId;

export type SfxVoiceClass =
  | 'alarm'
  | 'weapon'
  | 'hands'
  | 'gore'
  | 'wood'
  | 'enemy'
  | 'ui'
  | 'portal_ambient';

export interface SfxCueMetadata {
  readonly id: AnySfxCueId;
  readonly voiceClass: SfxVoiceClass;
  readonly priority: number;
  readonly spatial: boolean;
  readonly loop: boolean;
  readonly duckMusicGain: number | null;
  readonly duckSfxGain: number | null;
  readonly duckHoldSec: number;
  readonly duckReleaseSec: number;
}

export const VOICE_CLASS_CAPS: Readonly<Record<SfxVoiceClass, number>> = Object.freeze({
  alarm: 2,
  weapon: 5,
  hands: 4,
  gore: 4,
  wood: 3,
  enemy: 4,
  ui: 4,
  portal_ambient: 2,
});

export const DEFAULT_MAX_GLOBAL_VOICES = 18;
export const DEFAULT_MUSIC_CROSSFADE_SEC = 2.0;

export const SFX_CUE_TABLE: Readonly<Record<SfxCueId, SfxCueMetadata>> = Object.freeze({
  'hand-grab': {
    id: 'hand-grab',
    voiceClass: 'hands',
    priority: 65,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'hand-throw-whoosh': {
    id: 'hand-throw-whoosh',
    voiceClass: 'hands',
    priority: 65,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'fist-smash-crunch': {
    id: 'fist-smash-crunch',
    voiceClass: 'hands',
    priority: 72,
    spatial: true,
    loop: false,
    duckMusicGain: 0.78,
    duckSfxGain: null,
    duckHoldSec: 0.12,
    duckReleaseSec: 0.35,
  },
  'enemy-splat': {
    id: 'enemy-splat',
    voiceClass: 'gore',
    priority: 60,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'limb-sever-01': {
    id: 'limb-sever-01',
    voiceClass: 'gore',
    priority: 64,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'limb-sever-02': {
    id: 'limb-sever-02',
    voiceClass: 'gore',
    priority: 64,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'blood-splat-01': {
    id: 'blood-splat-01',
    voiceClass: 'gore',
    priority: 58,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'blood-splat-02': {
    id: 'blood-splat-02',
    voiceClass: 'gore',
    priority: 58,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'spear-thrust-impale': {
    id: 'spear-thrust-impale',
    voiceClass: 'weapon',
    priority: 70,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'spear-throw-whoosh': {
    id: 'spear-throw-whoosh',
    voiceClass: 'weapon',
    priority: 68,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'spear-recall-chime': {
    id: 'spear-recall-chime',
    voiceClass: 'weapon',
    priority: 66,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'bow-draw-creak': {
    id: 'bow-draw-creak',
    voiceClass: 'weapon',
    priority: 62,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'bow-twang-release': {
    id: 'bow-twang-release',
    voiceClass: 'weapon',
    priority: 70,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'arrow-impact': {
    id: 'arrow-impact',
    voiceClass: 'weapon',
    priority: 68,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'handgun-shot': {
    id: 'handgun-shot',
    voiceClass: 'weapon',
    priority: 76,
    spatial: true,
    loop: false,
    duckMusicGain: 0.75,
    duckSfxGain: null,
    duckHoldSec: 0.1,
    duckReleaseSec: 0.3,
  },
  'handgun-reload': {
    id: 'handgun-reload',
    voiceClass: 'weapon',
    priority: 66,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'wood-fence-splinter': {
    id: 'wood-fence-splinter',
    voiceClass: 'wood',
    priority: 55,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'wood-wall-breach': {
    id: 'wood-wall-breach',
    voiceClass: 'wood',
    priority: 74,
    spatial: true,
    loop: false,
    duckMusicGain: 0.72,
    duckSfxGain: null,
    duckHoldSec: 0.25,
    duckReleaseSec: 0.45,
  },
  'wall-repair-hammer': {
    id: 'wall-repair-hammer',
    voiceClass: 'wood',
    priority: 60,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'keep-stone-impact': {
    id: 'keep-stone-impact',
    voiceClass: 'alarm',
    priority: 85,
    spatial: true,
    loop: false,
    duckMusicGain: 0.65,
    duckSfxGain: 0.85,
    duckHoldSec: 0.2,
    duckReleaseSec: 0.4,
  },
  'keep-alarm-horn': {
    id: 'keep-alarm-horn',
    voiceClass: 'alarm',
    priority: 100,
    spatial: false,
    loop: false,
    duckMusicGain: 0.35,
    duckSfxGain: 0.6,
    duckHoldSec: 0.75,
    duckReleaseSec: 0.8,
  },
  'goblin-vocal': {
    id: 'goblin-vocal',
    voiceClass: 'enemy',
    priority: 48,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'orc-roar': {
    id: 'orc-roar',
    voiceClass: 'enemy',
    priority: 52,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'skeleton-rattle-fuse': {
    id: 'skeleton-rattle-fuse',
    voiceClass: 'enemy',
    priority: 56,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'sapper-explosion': {
    id: 'sapper-explosion',
    voiceClass: 'alarm',
    priority: 98,
    spatial: true,
    loop: false,
    duckMusicGain: 0.35,
    duckSfxGain: 0.6,
    duckHoldSec: 0.5,
    duckReleaseSec: 0.75,
  },
  'troll-bellow-stomp': {
    id: 'troll-bellow-stomp',
    voiceClass: 'enemy',
    priority: 72,
    spatial: true,
    loop: false,
    duckMusicGain: 0.7,
    duckSfxGain: null,
    duckHoldSec: 0.35,
    duckReleaseSec: 0.5,
  },
  'rift-portal-tear': {
    id: 'rift-portal-tear',
    voiceClass: 'enemy',
    priority: 62,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'rift-portal-ambient': {
    id: 'rift-portal-ambient',
    voiceClass: 'portal_ambient',
    priority: 20,
    spatial: true,
    loop: true,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'gold-coin-clink': {
    id: 'gold-coin-clink',
    voiceClass: 'ui',
    priority: 45,
    spatial: false,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'war-chest-open': {
    id: 'war-chest-open',
    voiceClass: 'ui',
    priority: 52,
    spatial: true,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'ui-radial-confirm': {
    id: 'ui-radial-confirm',
    voiceClass: 'ui',
    priority: 48,
    spatial: false,
    loop: false,
    duckMusicGain: null,
    duckSfxGain: null,
    duckHoldSec: 0,
    duckReleaseSec: 0,
  },
  'wave-horn': {
    id: 'wave-horn',
    voiceClass: 'alarm',
    priority: 90,
    spatial: false,
    loop: false,
    duckMusicGain: 0.45,
    duckSfxGain: 0.8,
    duckHoldSec: 0.6,
    duckReleaseSec: 0.7,
  },
});

function p6Cue(
  id: P6SfxCueId,
  voiceClass: SfxVoiceClass,
  priority: number,
  duck: {
    readonly music: number | null;
    readonly sfx: number | null;
    readonly hold: number;
    readonly release: number;
  } | null = null,
): SfxCueMetadata {
  return {
    id,
    voiceClass,
    priority,
    spatial: true,
    loop: false,
    duckMusicGain: duck?.music ?? null,
    duckSfxGain: duck?.sfx ?? null,
    duckHoldSec: duck?.hold ?? 0,
    duckReleaseSec: duck?.release ?? 0,
  };
}

/**
 * Phase 6 cue metadata reusing the MVP voice classes. `mg-burst-chatter` is the lowest-priority
 * weapon cue: sustained fire re-triggers every ~0.18 s on a 1.2 s clip, so bursts must only
 * steal each other and never starve overheat, reload, or swing cues out of the weapon cap.
 * Player explosions stay in `weapon` so the 2-voice `alarm` class remains reserved for keep cues.
 */
export const P6_SFX_CUE_TABLE: Readonly<Record<P6SfxCueId, SfxCueMetadata>> = Object.freeze({
  'mg-burst-chatter': p6Cue('mg-burst-chatter', 'weapon', 60),
  'mg-barrel-overheat-hiss': p6Cue('mg-barrel-overheat-hiss', 'weapon', 70),
  'mg-belt-reload': p6Cue('mg-belt-reload', 'weapon', 66),
  'blade-heavy-whoosh': p6Cue('blade-heavy-whoosh', 'weapon', 64),
  'blade-cleave-sever': p6Cue('blade-cleave-sever', 'gore', 64),
  'blade-armor-clang': p6Cue('blade-armor-clang', 'weapon', 68),
  'blunderbuss-boom': p6Cue('blunderbuss-boom', 'weapon', 78, {
    music: 0.7,
    sfx: null,
    hold: 0.12,
    release: 0.35,
  }),
  'blunderbuss-pump-reload': p6Cue('blunderbuss-pump-reload', 'weapon', 66),
  'grenade-ignite-hiss': p6Cue('grenade-ignite-hiss', 'weapon', 64),
  'grenade-fuse-sizzle': p6Cue('grenade-fuse-sizzle', 'weapon', 62),
  'grenade-shrapnel-blast': p6Cue('grenade-shrapnel-blast', 'weapon', 82, {
    music: 0.5,
    sfx: 0.8,
    hold: 0.35,
    release: 0.6,
  }),
  'chainlink-rattle-snap': p6Cue('chainlink-rattle-snap', 'wood', 58),
  'stone-wall-impact': p6Cue('stone-wall-impact', 'wood', 56),
  'stone-wall-crumble': p6Cue('stone-wall-crumble', 'wood', 74, {
    music: 0.72,
    sfx: null,
    hold: 0.25,
    release: 0.45,
  }),
  'spike-trap-impale': p6Cue('spike-trap-impale', 'gore', 62),
  'barbed-wire-snare': p6Cue('barbed-wire-snare', 'wood', 57),
  'ballista-crank-fire': p6Cue('ballista-crank-fire', 'weapon', 58),
  'fireball-conjure-explode': p6Cue('fireball-conjure-explode', 'weapon', 80, {
    music: 0.6,
    sfx: null,
    hold: 0.3,
    release: 0.5,
  }),
  'chain-lightning-crackle': p6Cue('chain-lightning-crackle', 'weapon', 72),
  'frost-nova-freeze-shatter': p6Cue('frost-nova-freeze-shatter', 'weapon', 74, {
    music: 0.7,
    sfx: null,
    hold: 0.2,
    release: 0.45,
  }),
});

/** Every playable SFX cue (MVP + Phase 6), the lookup `playSfx` resolves metadata from. */
export const ALL_SFX_CUE_TABLE: Readonly<Record<AnySfxCueId, SfxCueMetadata>> = Object.freeze({
  ...SFX_CUE_TABLE,
  ...P6_SFX_CUE_TABLE,
});

export interface AudioVolumeSettings {
  readonly masterVolume: number;
  readonly musicVolume: number;
  readonly sfxVolume: number;
}

export interface SpatialVec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface PlaySfxOptions {
  readonly position?: SpatialVec3;
  readonly gain?: number;
  readonly playbackRate?: number;
  readonly loop?: boolean;
  readonly priorityOverride?: number;
}

export interface PlaySfxHandle {
  readonly voiceId: number;
  readonly cueId: AnySfxCueId;
  readonly voiceClass: SfxVoiceClass;
  readonly priority: number;
  stop(): void;
}

export interface MusicCrossfadeOptions {
  readonly fadeSeconds?: number;
}

export interface MusicTransitionSnapshot {
  readonly currentLayer: MusicLayerId | null;
  readonly targetLayer: MusicLayerId | null;
  readonly crossfading: boolean;
  readonly fadeSeconds: number;
  readonly transitionStartedAt: number;
  readonly transitionEndsAt: number;
  readonly silentFallback: boolean;
}

export interface DuckingSnapshot {
  readonly musicDuckGain: number;
  readonly sfxDuckGain: number;
  readonly musicReleaseAt: number;
  readonly sfxReleaseAt: number;
}

export interface SpatialAudioStats {
  readonly activeVoices: number;
  readonly activeByClass: Readonly<Record<SfxVoiceClass, number>>;
  readonly playedCount: number;
  readonly stolenCount: number;
  readonly droppedByCap: number;
  readonly droppedMissingBuffer: number;
}

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): AudioParamLike | undefined;
  linearRampToValueAtTime(value: number, endTime: number): AudioParamLike | undefined;
  setTargetAtTime(
    target: number,
    startTime: number,
    timeConstant: number,
  ): AudioParamLike | undefined;
  setValueCurveAtTime?(
    values: Float32Array | number[],
    startTime: number,
    duration: number,
  ): AudioParamLike | undefined;
  cancelScheduledValues(cancelTime: number): AudioParamLike | undefined;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike | undefined;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface PannerNodeLike extends AudioNodeLike {
  panningModel: PanningModelType;
  distanceModel: DistanceModelType;
  refDistance: number;
  maxDistance: number;
  rolloffFactor: number;
  readonly positionX?: AudioParamLike;
  readonly positionY?: AudioParamLike;
  readonly positionZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBuffer | null;
  loop: boolean;
  readonly playbackRate: AudioParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface AudioListenerLike {
  readonly positionX?: AudioParamLike;
  readonly positionY?: AudioParamLike;
  readonly positionZ?: AudioParamLike;
  readonly forwardX?: AudioParamLike;
  readonly forwardY?: AudioParamLike;
  readonly forwardZ?: AudioParamLike;
  readonly upX?: AudioParamLike;
  readonly upY?: AudioParamLike;
  readonly upZ?: AudioParamLike;
  setPosition?(x: number, y: number, z: number): void;
  setOrientation?(
    forwardX: number,
    forwardY: number,
    forwardZ: number,
    upX: number,
    upY: number,
    upZ: number,
  ): void;
}

export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly destination: AudioNodeLike;
  readonly listener: AudioListenerLike;
  createGain(): GainNodeLike;
  createPanner(): PannerNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  decodeAudioData(audioData: ArrayBuffer): Promise<AudioBuffer>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

export interface SpatialAudioEngineOptions {
  readonly context?: AudioContextLike | null;
  readonly createContext?: () => AudioContextLike | null;
  readonly basePath?: string;
  readonly preferOpus?: boolean;
  readonly classCaps?: Partial<Readonly<Record<SfxVoiceClass, number>>>;
  readonly maxGlobalVoices?: number;
  readonly initialVolumes?: Partial<AudioVolumeSettings>;
  readonly fetchImpl?: typeof fetch;
}

export interface SpatialAudioEngine {
  unlock(): Promise<boolean>;
  setBuffer(id: AnySfxCueId | MusicTrackId, buffer: AudioBuffer): void;
  hasBuffer(id: AnySfxCueId | MusicTrackId): boolean;
  loadCue(id: AnySfxCueId): Promise<boolean>;
  loadMusicTrack(id: MusicTrackId): Promise<boolean>;
  playSfx(cueId: AnySfxCueId, options?: PlaySfxOptions): PlaySfxHandle | null;
  setMusicLayer(
    layerId: MusicLayerId | null,
    options?: MusicCrossfadeOptions,
  ): MusicTransitionSnapshot;
  playStinger(stingerId: MusicStingerId, options?: { readonly gain?: number }): boolean;
  syncListenerPose(position: SpatialVec3, forward: SpatialVec3, up: SpatialVec3): void;
  applyVolumeSettings(volumes: Partial<AudioVolumeSettings>): void;
  getVolumes(): AudioVolumeSettings;
  getMusicState(): MusicTransitionSnapshot;
  getDuckingState(): DuckingSnapshot;
  getStats(): SpatialAudioStats;
  /** Monotonic count of SFX voices and music stingers actually started (allocation-free). */
  playbackCount(): number;
  stopAllSfx(): void;
  dispose(): void;
}

interface ActiveVoice {
  readonly voiceId: number;
  readonly cueId: AnySfxCueId;
  readonly voiceClass: SfxVoiceClass;
  readonly priority: number;
  readonly startedAt: number;
  readonly source: AudioBufferSourceNodeLike;
  readonly gainNode: GainNodeLike;
  readonly pannerNode: PannerNodeLike | null;
  stopped: boolean;
}

interface ActiveMusicDeck {
  readonly layerId: MusicLayerId;
  readonly source: AudioBufferSourceNodeLike;
  readonly gainNode: GainNodeLike;
  stopped: boolean;
}

const DEFAULT_VOLUMES: AudioVolumeSettings = {
  masterVolume: 0.8,
  musicVolume: 0.5,
  sfxVolume: 0.9,
};

const EQUAL_POWER_SAMPLES = 33;
const DUCK_ATTACK_SEC = 0.04;

function clampUnit(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function sanitizeFinite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function buildEqualPowerFadeIn(samples = EQUAL_POWER_SAMPLES): Float32Array {
  const curve = new Float32Array(samples);
  const denom = Math.max(1, samples - 1);
  for (let i = 0; i < samples; i += 1) {
    curve[i] = Math.sin((i / denom) * Math.PI * 0.5);
  }
  return curve;
}

function buildEqualPowerFadeOut(fromGain: number, samples = EQUAL_POWER_SAMPLES): Float32Array {
  const start = clampUnit(fromGain, 1);
  const curve = new Float32Array(samples);
  const denom = Math.max(1, samples - 1);
  for (let i = 0; i < samples; i += 1) {
    curve[i] = start * Math.cos((i / denom) * Math.PI * 0.5);
  }
  return curve;
}

const FADE_IN_CURVE = buildEqualPowerFadeIn();

function setParamSmooth(param: AudioParamLike, target: number, now: number, rampSec = 0.02): void {
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  if (rampSec <= 0) {
    param.setValueAtTime(target, now);
    param.value = target;
    return;
  }
  param.linearRampToValueAtTime(target, now + rampSec);
  param.value = target;
}

function setParamImmediate(param: AudioParamLike | undefined, value: number, now: number): void {
  if (!param) return;
  const safe = sanitizeFinite(value, 0);
  param.setValueAtTime(safe, now);
  param.value = safe;
}

function detectOpusSupport(): boolean {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return true;
  }
  try {
    const audio = document.createElement('audio');
    return (
      typeof audio.canPlayType === 'function' &&
      audio.canPlayType('audio/ogg; codecs="opus"') !== ''
    );
  } catch {
    return true;
  }
}

function defaultCreateAudioContext(): AudioContextLike | null {
  const globalObj = globalThis as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = globalObj.AudioContext ?? globalObj.webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

export function resolveMusicLayerForWave(
  phase: 'launch' | 'place_base' | 'prep' | 'wave' | 'intermission' | 'game_over',
  waveNumber: number,
  hasTrollBoss: boolean,
): MusicLayerId | null {
  if (phase === 'game_over') return null;
  if (
    phase === 'launch' ||
    phase === 'place_base' ||
    phase === 'prep' ||
    phase === 'intermission'
  ) {
    return 'tavern-war-room';
  }
  if (hasTrollBoss || waveNumber >= 8) {
    return 'troll-onslaught';
  }
  if (waveNumber >= 4) {
    return 'breach-at-the-palisade';
  }
  return 'goblin-skirmish';
}

export function createSpatialAudioEngine(
  options: SpatialAudioEngineOptions = {},
): SpatialAudioEngine {
  const basePath = (options.basePath ?? './assets/audio').replace(/\/+$/, '');
  const preferOpus = options.preferOpus ?? detectOpusSupport();
  const maxGlobalVoices = Math.max(
    1,
    Math.floor(options.maxGlobalVoices ?? DEFAULT_MAX_GLOBAL_VOICES),
  );
  const classCaps: Record<SfxVoiceClass, number> = {
    ...VOICE_CLASS_CAPS,
    ...(options.classCaps ?? {}),
  };

  let volumes: AudioVolumeSettings = {
    masterVolume: clampUnit(options.initialVolumes?.masterVolume, DEFAULT_VOLUMES.masterVolume),
    musicVolume: clampUnit(options.initialVolumes?.musicVolume, DEFAULT_VOLUMES.musicVolume),
    sfxVolume: clampUnit(options.initialVolumes?.sfxVolume, DEFAULT_VOLUMES.sfxVolume),
  };

  let ctx: AudioContextLike | null = options.context ?? null;
  const createCtx = options.createContext ?? defaultCreateAudioContext;
  let masterGain: GainNodeLike | null = null;
  let musicBusGain: GainNodeLike | null = null;
  let musicDuckGain: GainNodeLike | null = null;
  let sfxBusGain: GainNodeLike | null = null;
  let sfxDuckGain: GainNodeLike | null = null;
  let alarmBusGain: GainNodeLike | null = null;

  let disposed = false;
  let nextVoiceId = 1;
  const buffers = new Map<AnySfxCueId | MusicTrackId, AudioBuffer>();
  const inflightLoads = new Map<string, Promise<boolean>>();
  const activeVoices: ActiveVoice[] = [];
  const activeStingers = new Set<AudioBufferSourceNodeLike>();

  let activeDeck: ActiveMusicDeck | null = null;
  let fadingDecks: ActiveMusicDeck[] = [];
  let currentLayer: MusicLayerId | null = null;
  let targetLayer: MusicLayerId | null = null;
  let lastFadeSeconds = DEFAULT_MUSIC_CROSSFADE_SEC;
  let transitionStartedAt = 0;
  let transitionEndsAt = 0;

  let musicDuckLevel = 1;
  let sfxDuckLevel = 1;
  let musicDuckReleaseAt = 0;
  let sfxDuckReleaseAt = 0;

  let playedCount = 0;
  let stingersPlayed = 0;
  let stolenCount = 0;
  let droppedByCap = 0;
  let droppedMissingBuffer = 0;

  function ensureGraph(): AudioContextLike | null {
    if (disposed) return null;
    if (!ctx) {
      ctx = createCtx();
    }
    if (!ctx) return null;
    if (!masterGain) {
      masterGain = ctx.createGain();
      musicBusGain = ctx.createGain();
      musicDuckGain = ctx.createGain();
      sfxBusGain = ctx.createGain();
      sfxDuckGain = ctx.createGain();
      alarmBusGain = ctx.createGain();

      musicBusGain.connect(musicDuckGain);
      musicDuckGain.connect(masterGain);

      sfxBusGain.connect(sfxDuckGain);
      sfxDuckGain.connect(masterGain);

      alarmBusGain.connect(masterGain);
      masterGain.connect(ctx.destination);

      const now = ctx.currentTime;
      setParamImmediate(masterGain.gain, volumes.masterVolume, now);
      setParamImmediate(musicBusGain.gain, volumes.musicVolume, now);
      setParamImmediate(musicDuckGain.gain, 1, now);
      setParamImmediate(sfxBusGain.gain, volumes.sfxVolume, now);
      setParamImmediate(sfxDuckGain.gain, 1, now);
      setParamImmediate(alarmBusGain.gain, volumes.sfxVolume, now);
    }
    return ctx;
  }

  function removeVoice(voice: ActiveVoice): void {
    const idx = activeVoices.indexOf(voice);
    if (idx >= 0) {
      activeVoices.splice(idx, 1);
    }
  }

  function stopVoice(voice: ActiveVoice): void {
    if (voice.stopped) return;
    voice.stopped = true;
    removeVoice(voice);
    voice.source.onended = null;
    try {
      voice.source.stop();
    } catch {
      // Source may have already finished playback.
    }
    try {
      voice.source.disconnect();
      voice.gainNode.disconnect();
      voice.pannerNode?.disconnect();
    } catch {
      // Ignore already-disconnected nodes during teardown.
    }
  }

  function stopDeck(deck: ActiveMusicDeck): void {
    if (deck.stopped) return;
    deck.stopped = true;
    deck.source.onended = null;
    try {
      deck.source.stop();
    } catch {
      // Ignore already-stopped loop source.
    }
    try {
      deck.source.disconnect();
      deck.gainNode.disconnect();
    } catch {
      // Ignore already-disconnected nodes.
    }
    if (activeDeck === deck) {
      activeDeck = null;
    }
    fadingDecks = fadingDecks.filter((entry) => entry !== deck);
  }

  function triggerDucking(
    targetMusicGain: number | null,
    targetSfxGain: number | null,
    holdSec: number,
    releaseSec: number,
  ): void {
    const audioCtx = ensureGraph();
    const now = audioCtx ? audioCtx.currentTime : 0;
    const hold = Math.max(0, holdSec);
    const release = Math.max(0.05, releaseSec);
    const releaseStart = now + DUCK_ATTACK_SEC + hold;
    const releaseEnd = releaseStart + release;

    if (targetMusicGain !== null && musicDuckGain) {
      const clamped = clampUnit(targetMusicGain, 1);
      const nextGain = now < musicDuckReleaseAt ? Math.min(musicDuckLevel, clamped) : clamped;
      musicDuckLevel = nextGain;
      musicDuckReleaseAt = Math.max(musicDuckReleaseAt, releaseEnd);

      const param = musicDuckGain.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(nextGain, now + DUCK_ATTACK_SEC);
      param.setValueAtTime(nextGain, releaseStart);
      param.linearRampToValueAtTime(1, musicDuckReleaseAt);
      param.value = nextGain;
    }

    if (targetSfxGain !== null && sfxDuckGain) {
      const clamped = clampUnit(targetSfxGain, 1);
      const nextGain = now < sfxDuckReleaseAt ? Math.min(sfxDuckLevel, clamped) : clamped;
      sfxDuckLevel = nextGain;
      sfxDuckReleaseAt = Math.max(sfxDuckReleaseAt, releaseEnd);

      const param = sfxDuckGain.gain;
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(nextGain, now + DUCK_ATTACK_SEC);
      param.setValueAtTime(nextGain, releaseStart);
      param.linearRampToValueAtTime(1, sfxDuckReleaseAt);
      param.value = nextGain;
    }
  }

  function findStealCandidate(
    pool: readonly ActiveVoice[],
    incomingPriority: number,
  ): ActiveVoice | null {
    let candidate: ActiveVoice | null = null;
    for (const voice of pool) {
      if (voice.priority > incomingPriority) continue;
      if (
        candidate === null ||
        voice.priority < candidate.priority ||
        (voice.priority === candidate.priority && voice.startedAt < candidate.startedAt)
      ) {
        candidate = voice;
      }
    }
    return candidate;
  }

  function countClassVoices(voiceClass: SfxVoiceClass): ActiveVoice[] {
    return activeVoices.filter((voice) => voice.voiceClass === voiceClass);
  }

  async function loadAssetBuffer(
    id: AnySfxCueId | MusicTrackId,
    subdir: 'sfx' | 'music',
  ): Promise<boolean> {
    if (disposed) return false;
    if (buffers.has(id)) return true;
    const key = `${subdir}/${id}`;
    const existing = inflightLoads.get(key);
    if (existing) return existing;

    const fetcher = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetcher !== 'function') return false;

    const task = (async (): Promise<boolean> => {
      const audioCtx = ensureGraph();
      if (!audioCtx) return false;
      const extensions = preferOpus ? (['ogg', 'mp3'] as const) : (['mp3', 'ogg'] as const);
      for (const ext of extensions) {
        const url = `${basePath}/${subdir}/${id}.${ext}`;
        try {
          const response = await fetcher(url);
          if (!response.ok) continue;
          const bytes = await response.arrayBuffer();
          const decoded = await audioCtx.decodeAudioData(bytes);
          if (!disposed) {
            buffers.set(id, decoded);
          }
          return !disposed;
        } catch {
          // Try fallback codec extension.
        }
      }
      return false;
    })().finally(() => {
      inflightLoads.delete(key);
    });

    inflightLoads.set(key, task);
    return task;
  }

  function playSfx(cueId: AnySfxCueId, playOptions: PlaySfxOptions = {}): PlaySfxHandle | null {
    if (disposed) return null;
    const meta = ALL_SFX_CUE_TABLE[cueId];
    const audioCtx = ensureGraph();
    if (!audioCtx || !sfxBusGain || !alarmBusGain) return null;

    const buffer = buffers.get(cueId);
    if (!buffer) {
      droppedMissingBuffer += 1;
      return null;
    }

    const incomingPriority = playOptions.priorityOverride ?? meta.priority;
    const classCap = Math.max(1, classCaps[meta.voiceClass]);
    const sameClass = countClassVoices(meta.voiceClass);

    if (sameClass.length >= classCap) {
      const victim = findStealCandidate(sameClass, incomingPriority);
      if (!victim) {
        droppedByCap += 1;
        return null;
      }
      stopVoice(victim);
      stolenCount += 1;
    }

    if (activeVoices.length >= maxGlobalVoices) {
      const victim = findStealCandidate(activeVoices, incomingPriority);
      if (!victim) {
        droppedByCap += 1;
        return null;
      }
      stopVoice(victim);
      stolenCount += 1;
    }

    const now = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = playOptions.loop ?? meta.loop;
    const rate =
      typeof playOptions.playbackRate === 'number' &&
      Number.isFinite(playOptions.playbackRate) &&
      playOptions.playbackRate > 0
        ? playOptions.playbackRate
        : 1;
    setParamImmediate(source.playbackRate, rate, now);

    const gainNode = audioCtx.createGain();
    const clipGain = clampUnit(playOptions.gain, 1);
    setParamImmediate(gainNode.gain, clipGain, now);

    const destinationBus = meta.voiceClass === 'alarm' ? alarmBusGain : sfxBusGain;
    let pannerNode: PannerNodeLike | null = null;

    if (meta.spatial && playOptions.position) {
      pannerNode = audioCtx.createPanner();
      pannerNode.panningModel = 'HRTF';
      pannerNode.distanceModel = 'inverse';
      pannerNode.refDistance = 0.6;
      pannerNode.maxDistance = 12;
      pannerNode.rolloffFactor = 1.4;
      const { x, y, z } = playOptions.position;
      if (pannerNode.positionX && pannerNode.positionY && pannerNode.positionZ) {
        setParamImmediate(pannerNode.positionX, x, now);
        setParamImmediate(pannerNode.positionY, y, now);
        setParamImmediate(pannerNode.positionZ, z, now);
      } else {
        pannerNode.setPosition?.(sanitizeFinite(x), sanitizeFinite(y), sanitizeFinite(z));
      }
      source.connect(gainNode);
      gainNode.connect(pannerNode);
      pannerNode.connect(destinationBus);
    } else {
      source.connect(gainNode);
      gainNode.connect(destinationBus);
    }

    const voice: ActiveVoice = {
      voiceId: nextVoiceId++,
      cueId,
      voiceClass: meta.voiceClass,
      priority: incomingPriority,
      startedAt: now,
      source,
      gainNode,
      pannerNode,
      stopped: false,
    };

    source.onended = () => {
      stopVoice(voice);
    };

    activeVoices.push(voice);
    playedCount += 1;

    if (meta.duckMusicGain !== null || meta.duckSfxGain !== null) {
      triggerDucking(meta.duckMusicGain, meta.duckSfxGain, meta.duckHoldSec, meta.duckReleaseSec);
    }

    source.start(now);

    return {
      voiceId: voice.voiceId,
      cueId: voice.cueId,
      voiceClass: voice.voiceClass,
      priority: voice.priority,
      stop: () => stopVoice(voice),
    };
  }

  function getMusicState(): MusicTransitionSnapshot {
    const now = ctx ? ctx.currentTime : 0;
    const crossfading = transitionEndsAt > now && (activeDeck !== null || fadingDecks.length > 0);
    if (!crossfading && targetLayer !== null && activeDeck?.layerId === targetLayer) {
      currentLayer = targetLayer;
    }
    return {
      currentLayer,
      targetLayer,
      crossfading,
      fadeSeconds: lastFadeSeconds,
      transitionStartedAt,
      transitionEndsAt,
      silentFallback: targetLayer !== null && activeDeck === null,
    };
  }

  function fadeOutDeck(deck: ActiveMusicDeck, now: number, fadeSeconds: number): void {
    const param = deck.gainNode.gain;
    const currentGain = clampUnit(param.value, 1);
    param.cancelScheduledValues(now);
    if (fadeSeconds <= 0.001) {
      param.setValueAtTime(0, now);
      param.value = 0;
      stopDeck(deck);
      return;
    }
    if (typeof param.setValueCurveAtTime === 'function') {
      param.setValueCurveAtTime(buildEqualPowerFadeOut(currentGain), now, fadeSeconds);
    } else {
      param.setValueAtTime(currentGain, now);
      param.linearRampToValueAtTime(0, now + fadeSeconds);
    }
    param.value = 0;
    deck.source.onended = () => {
      stopDeck(deck);
    };
    try {
      deck.source.stop(now + fadeSeconds + 0.02);
    } catch {
      stopDeck(deck);
    }
    if (!fadingDecks.includes(deck)) {
      fadingDecks.push(deck);
    }
  }

  function setMusicLayer(
    layerId: MusicLayerId | null,
    fadeOptions: MusicCrossfadeOptions = {},
  ): MusicTransitionSnapshot {
    if (disposed) return getMusicState();
    const fadeSeconds = Math.max(
      0,
      typeof fadeOptions.fadeSeconds === 'number' && Number.isFinite(fadeOptions.fadeSeconds)
        ? fadeOptions.fadeSeconds
        : DEFAULT_MUSIC_CROSSFADE_SEC,
    );

    if (layerId === targetLayer && (layerId === null || activeDeck?.layerId === layerId)) {
      return getMusicState();
    }

    const audioCtx = ensureGraph();
    const now = audioCtx ? audioCtx.currentTime : 0;
    lastFadeSeconds = fadeSeconds;
    transitionStartedAt = now;
    transitionEndsAt = now + fadeSeconds;
    targetLayer = layerId;

    // Abort any older decks that are already mid-fade to avoid piling up concurrent music loops.
    for (const stale of [...fadingDecks]) {
      stopDeck(stale);
    }

    if (activeDeck) {
      const outgoing = activeDeck;
      activeDeck = null;
      fadeOutDeck(outgoing, now, fadeSeconds);
    }

    if (layerId === null) {
      currentLayer = null;
      return getMusicState();
    }

    if (!audioCtx || !musicBusGain) {
      return getMusicState();
    }

    const buffer = buffers.get(layerId);
    if (!buffer) {
      // Graceful silence fallback until the Suno track buffer is loaded.
      return getMusicState();
    }

    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const gainNode = audioCtx.createGain();
    source.connect(gainNode);
    gainNode.connect(musicBusGain);

    const param = gainNode.gain;
    param.cancelScheduledValues(now);
    if (fadeSeconds <= 0.001) {
      param.setValueAtTime(1, now);
      param.value = 1;
      currentLayer = layerId;
    } else if (typeof param.setValueCurveAtTime === 'function') {
      param.setValueCurveAtTime(FADE_IN_CURVE, now, fadeSeconds);
      param.value = 1;
    } else {
      param.setValueAtTime(0, now);
      param.linearRampToValueAtTime(1, now + fadeSeconds);
      param.value = 1;
    }

    const nextDeck: ActiveMusicDeck = {
      layerId,
      source,
      gainNode,
      stopped: false,
    };

    source.onended = () => {
      stopDeck(nextDeck);
    };

    activeDeck = nextDeck;
    source.start(now);

    return getMusicState();
  }

  function playStinger(
    stingerId: MusicStingerId,
    stingerOptions: { readonly gain?: number } = {},
  ): boolean {
    if (disposed) return false;
    const audioCtx = ensureGraph();
    if (!audioCtx || !masterGain) return false;
    const buffer = buffers.get(stingerId);
    if (!buffer) {
      droppedMissingBuffer += 1;
      return false;
    }

    const now = audioCtx.currentTime;
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.loop = false;

    const gainNode = audioCtx.createGain();
    const stingerGain = clampUnit(stingerOptions.gain, 1) * volumes.musicVolume;
    setParamImmediate(gainNode.gain, stingerGain, now);
    source.connect(gainNode);
    gainNode.connect(masterGain);

    activeStingers.add(source);
    source.onended = () => {
      activeStingers.delete(source);
      try {
        source.disconnect();
        gainNode.disconnect();
      } catch {
        // Ignore teardown disconnects.
      }
    };

    // Temporarily duck the active music bed so victory/defeat stingers read cleanly.
    const duration = Math.max(1.0, Number.isFinite(buffer.duration) ? buffer.duration : 2.5);
    triggerDucking(0.25, null, Math.max(0.5, duration - 0.5), 0.75);
    source.start(now);
    stingersPlayed += 1;
    return true;
  }

  function syncListenerPose(position: SpatialVec3, forward: SpatialVec3, up: SpatialVec3): void {
    if (disposed) return;
    const audioCtx = ensureGraph();
    if (!audioCtx) return;
    const listener = audioCtx.listener;
    const now = audioCtx.currentTime;

    if (
      listener.positionX &&
      listener.positionY &&
      listener.positionZ &&
      listener.forwardX &&
      listener.forwardY &&
      listener.forwardZ &&
      listener.upX &&
      listener.upY &&
      listener.upZ
    ) {
      setParamImmediate(listener.positionX, position.x, now);
      setParamImmediate(listener.positionY, position.y, now);
      setParamImmediate(listener.positionZ, position.z, now);
      setParamImmediate(listener.forwardX, forward.x, now);
      setParamImmediate(listener.forwardY, forward.y, now);
      setParamImmediate(listener.forwardZ, forward.z, now);
      setParamImmediate(listener.upX, up.x, now);
      setParamImmediate(listener.upY, up.y, now);
      setParamImmediate(listener.upZ, up.z, now);
    } else {
      listener.setPosition?.(
        sanitizeFinite(position.x),
        sanitizeFinite(position.y),
        sanitizeFinite(position.z),
      );
      listener.setOrientation?.(
        sanitizeFinite(forward.x, 0),
        sanitizeFinite(forward.y, 0),
        sanitizeFinite(forward.z, -1),
        sanitizeFinite(up.x, 0),
        sanitizeFinite(up.y, 1),
        sanitizeFinite(up.z, 0),
      );
    }
  }

  function applyVolumeSettings(patch: Partial<AudioVolumeSettings>): void {
    volumes = {
      masterVolume: clampUnit(patch.masterVolume, volumes.masterVolume),
      musicVolume: clampUnit(patch.musicVolume, volumes.musicVolume),
      sfxVolume: clampUnit(patch.sfxVolume, volumes.sfxVolume),
    };
    const audioCtx = ensureGraph();
    if (!audioCtx || !masterGain || !musicBusGain || !sfxBusGain || !alarmBusGain) return;
    const now = audioCtx.currentTime;
    setParamSmooth(masterGain.gain, volumes.masterVolume, now);
    setParamSmooth(musicBusGain.gain, volumes.musicVolume, now);
    setParamSmooth(sfxBusGain.gain, volumes.sfxVolume, now);
    setParamSmooth(alarmBusGain.gain, volumes.sfxVolume, now);
  }

  function getDuckingState(): DuckingSnapshot {
    const now = ctx ? ctx.currentTime : 0;
    const musicActive = now < musicDuckReleaseAt;
    const sfxActive = now < sfxDuckReleaseAt;
    return {
      musicDuckGain: musicActive ? musicDuckLevel : 1,
      sfxDuckGain: sfxActive ? sfxDuckLevel : 1,
      musicReleaseAt: musicActive ? musicDuckReleaseAt : 0,
      sfxReleaseAt: sfxActive ? sfxDuckReleaseAt : 0,
    };
  }

  function getStats(): SpatialAudioStats {
    const activeByClass: Record<SfxVoiceClass, number> = {
      alarm: 0,
      weapon: 0,
      hands: 0,
      gore: 0,
      wood: 0,
      enemy: 0,
      ui: 0,
      portal_ambient: 0,
    };
    for (const voice of activeVoices) {
      activeByClass[voice.voiceClass] += 1;
    }
    return {
      activeVoices: activeVoices.length,
      activeByClass,
      playedCount,
      stolenCount,
      droppedByCap,
      droppedMissingBuffer,
    };
  }

  function stopAllSfx(): void {
    for (const voice of [...activeVoices]) {
      stopVoice(voice);
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    stopAllSfx();
    if (activeDeck) stopDeck(activeDeck);
    for (const deck of [...fadingDecks]) {
      stopDeck(deck);
    }
    for (const stinger of [...activeStingers]) {
      stinger.onended = null;
      try {
        stinger.stop();
        stinger.disconnect();
      } catch {
        // Ignore teardown errors.
      }
    }
    activeStingers.clear();
    buffers.clear();
    inflightLoads.clear();

    try {
      masterGain?.disconnect();
      musicBusGain?.disconnect();
      musicDuckGain?.disconnect();
      sfxBusGain?.disconnect();
      sfxDuckGain?.disconnect();
      alarmBusGain?.disconnect();
    } catch {
      // Ignore teardown disconnects.
    }

    if (ctx && !options.context) {
      void ctx.close().catch(() => {});
    }
    ctx = null;
    masterGain = null;
    musicBusGain = null;
    musicDuckGain = null;
    sfxBusGain = null;
    sfxDuckGain = null;
    alarmBusGain = null;
  }

  return {
    async unlock(): Promise<boolean> {
      const audioCtx = ensureGraph();
      if (!audioCtx) return false;
      if (audioCtx.state === 'suspended') {
        try {
          await audioCtx.resume();
        } catch {
          return false;
        }
      }
      return true;
    },
    setBuffer(id: AnySfxCueId | MusicTrackId, buffer: AudioBuffer): void {
      if (disposed) return;
      buffers.set(id, buffer);
      // If a music layer was previously requested while silent, start it once its buffer arrives.
      if (targetLayer !== null && id === targetLayer && activeDeck === null) {
        const pendingTarget = targetLayer;
        targetLayer = null;
        setMusicLayer(pendingTarget, { fadeSeconds: lastFadeSeconds });
      }
    },
    hasBuffer(id: AnySfxCueId | MusicTrackId): boolean {
      return buffers.has(id);
    },
    loadCue: (id: AnySfxCueId) => loadAssetBuffer(id, 'sfx'),
    loadMusicTrack: (id: MusicTrackId) => loadAssetBuffer(id, 'music'),
    playSfx,
    setMusicLayer,
    playStinger,
    syncListenerPose,
    applyVolumeSettings,
    getVolumes: () => ({ ...volumes }),
    getMusicState,
    getDuckingState,
    getStats,
    playbackCount: () => playedCount + stingersPlayed,
    stopAllSfx,
    dispose,
  };
}
