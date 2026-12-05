import { describe, expect, it } from 'vitest';
import {
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioListenerLike,
  type AudioNodeLike,
  type AudioParamLike,
  createSpatialAudioEngine,
  type GainNodeLike,
  MUSIC_LAYER_IDS,
  MUSIC_STINGER_IDS,
  type PannerNodeLike,
  resolveMusicLayerForWave,
  SFX_CUE_IDS,
  SFX_CUE_TABLE,
  VOICE_CLASS_CAPS,
} from '../src/audio/spatial-audio.ts';

interface ParamEvent {
  readonly kind: 'set' | 'linear' | 'target' | 'curve' | 'cancel';
  readonly value?: number;
  readonly startTime: number;
  readonly endTime?: number;
  readonly curve?: number[];
}

class MockAudioParam implements AudioParamLike {
  value: number;
  readonly events: ParamEvent[] = [];

  constructor(initial = 1) {
    this.value = initial;
  }

  setValueAtTime(value: number, startTime: number): AudioParamLike {
    this.events.push({ kind: 'set', value, startTime });
    return this;
  }

  linearRampToValueAtTime(value: number, endTime: number): AudioParamLike {
    this.events.push({ kind: 'linear', value, startTime: endTime, endTime });
    return this;
  }

  setTargetAtTime(target: number, startTime: number, _timeConstant: number): AudioParamLike {
    this.events.push({ kind: 'target', value: target, startTime });
    return this;
  }

  setValueCurveAtTime(
    values: Float32Array | number[],
    startTime: number,
    duration: number,
  ): AudioParamLike {
    this.events.push({
      kind: 'curve',
      startTime,
      endTime: startTime + duration,
      curve: Array.from(values),
    });
    return this;
  }

  cancelScheduledValues(cancelTime: number): AudioParamLike {
    this.events.push({ kind: 'cancel', startTime: cancelTime });
    return this;
  }
}

class MockNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnected = false;

  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }

  disconnect(): void {
    this.disconnected = true;
    this.connections.length = 0;
  }
}

class MockGainNode extends MockNode implements GainNodeLike {
  readonly gain = new MockAudioParam(1);
}

class MockPannerNode extends MockNode implements PannerNodeLike {
  panningModel: PanningModelType = 'equalpower';
  distanceModel: DistanceModelType = 'inverse';
  refDistance = 1;
  maxDistance = 10000;
  rolloffFactor = 1;
  readonly positionX = new MockAudioParam(0);
  readonly positionY = new MockAudioParam(0);
  readonly positionZ = new MockAudioParam(0);
}

class MockSourceNode extends MockNode implements AudioBufferSourceNodeLike {
  buffer: AudioBuffer | null = null;
  loop = false;
  readonly playbackRate = new MockAudioParam(1);
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }

  triggerEnded(): void {
    this.onended?.();
  }
}

class MockListener implements AudioListenerLike {
  readonly positionX = new MockAudioParam(0);
  readonly positionY = new MockAudioParam(0);
  readonly positionZ = new MockAudioParam(0);
  readonly forwardX = new MockAudioParam(0);
  readonly forwardY = new MockAudioParam(0);
  readonly forwardZ = new MockAudioParam(-1);
  readonly upX = new MockAudioParam(0);
  readonly upY = new MockAudioParam(1);
  readonly upZ = new MockAudioParam(0);
}

class MockAudioContext implements AudioContextLike {
  state: AudioContextState = 'running';
  currentTime = 0;
  readonly destination = new MockNode();
  readonly listener = new MockListener();
  readonly gains: MockGainNode[] = [];
  readonly panners: MockPannerNode[] = [];
  readonly sources: MockSourceNode[] = [];
  resumedCount = 0;
  closed = false;

  createGain(): GainNodeLike {
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  createPanner(): PannerNodeLike {
    const node = new MockPannerNode();
    this.panners.push(node);
    return node;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new MockSourceNode();
    this.sources.push(node);
    return node;
  }

  async decodeAudioData(_audioData: ArrayBuffer): Promise<AudioBuffer> {
    return makeMockBuffer(1.2);
  }

  async resume(): Promise<void> {
    this.resumedCount += 1;
    this.state = 'running';
  }

  async close(): Promise<void> {
    this.closed = true;
    this.state = 'closed';
  }
}

function makeMockBuffer(duration = 1.0): AudioBuffer {
  return { duration } as unknown as AudioBuffer;
}

describe('P4-T3 Spatial Audio & Adaptive Music Crossfade Engine', () => {
  it('registers all 32 SFX cues and 6 Suno music tracks with valid voice classes', () => {
    expect(SFX_CUE_IDS).toHaveLength(32);
    expect(MUSIC_LAYER_IDS).toHaveLength(4);
    expect(MUSIC_STINGER_IDS).toHaveLength(2);
    for (const cueId of SFX_CUE_IDS) {
      const meta = SFX_CUE_TABLE[cueId];
      expect(meta.id).toBe(cueId);
      expect(VOICE_CLASS_CAPS[meta.voiceClass]).toBeGreaterThan(0);
      expect(meta.priority).toBeGreaterThan(0);
    }
  });

  it('enforces per-class voice caps with oldest-voice stealing and lower-priority dropping', () => {
    const ctx = new MockAudioContext();
    const engine = createSpatialAudioEngine({ context: ctx });
    engine.setBuffer('blood-splat-01', makeMockBuffer(0.6));
    engine.setBuffer('limb-sever-01', makeMockBuffer(0.5));
    engine.setBuffer('wood-fence-splinter', makeMockBuffer(0.4));

    // Gore cap is 4 simultaneous voices.
    for (let i = 0; i < 4; i += 1) {
      ctx.currentTime = i * 0.05;
      const handle = engine.playSfx('limb-sever-01', { position: { x: i * 0.1, y: 0.8, z: -0.5 } });
      expect(handle).not.toBeNull();
    }
    expect(engine.getStats().activeByClass.gore).toBe(4);
    expect(ctx.panners).toHaveLength(4);
    expect(ctx.panners[0]?.panningModel).toBe('HRTF');

    // Lower-priority gore cue (blood-splat-01 prio 58 < limb-sever-01 prio 64) is dropped cleanly.
    ctx.currentTime = 0.25;
    expect(engine.playSfx('blood-splat-01', { position: { x: 0, y: 0.8, z: -0.5 } })).toBeNull();
    expect(engine.getStats().droppedByCap).toBe(1);
    expect(engine.getStats().activeByClass.gore).toBe(4);

    // Equal-or-higher priority gore cue steals the oldest active voice (source[0]).
    ctx.currentTime = 0.3;
    const stolenHandle = engine.playSfx('limb-sever-01', {
      position: { x: 0.2, y: 0.8, z: -0.4 },
    });
    expect(stolenHandle).not.toBeNull();
    expect(ctx.sources[0]?.stoppedAt).not.toBeNull();
    expect(engine.getStats().stolenCount).toBe(1);
    expect(engine.getStats().activeByClass.gore).toBe(4);

    // Wood cap is 3 simultaneous voices.
    for (let i = 0; i < 5; i += 1) {
      ctx.currentTime = 1.0 + i * 0.05;
      expect(
        engine.playSfx('wood-fence-splinter', { position: { x: 0, y: 0.8, z: -0.3 } }),
      ).not.toBeNull();
    }
    expect(engine.getStats().activeByClass.wood).toBe(3);
    expect(engine.getStats().stolenCount).toBe(3);
  });

  it('applies priority ducking for Keep alarm and Sapper explosion and recovers after release', () => {
    const ctx = new MockAudioContext();
    const engine = createSpatialAudioEngine({ context: ctx });
    engine.setBuffer('keep-alarm-horn', makeMockBuffer(1.5));
    engine.setBuffer('sapper-explosion', makeMockBuffer(1.4));

    ctx.currentTime = 1.0;
    const alarm = engine.playSfx('keep-alarm-horn');
    expect(alarm).not.toBeNull();

    // Gains created in order: master(0), musicBus(1), musicDuck(2), sfxBus(3), sfxDuck(4), alarmBus(5)
    const musicDuck = ctx.gains[2];
    const sfxDuck = ctx.gains[4];
    expect(musicDuck).toBeDefined();
    expect(sfxDuck).toBeDefined();

    const duringDuck = engine.getDuckingState();
    expect(duringDuck.musicDuckGain).toBeCloseTo(0.35, 3);
    expect(duringDuck.sfxDuckGain).toBeCloseTo(0.6, 3);
    expect(duringDuck.musicReleaseAt).toBeGreaterThan(2.5);
    expect(
      musicDuck?.gain.events.some(
        (e) => e.kind === 'linear' && Math.abs((e.value ?? 0) - 1) < 1e-6,
      ),
    ).toBe(true);
    expect(
      sfxDuck?.gain.events.some(
        (e) => e.kind === 'linear' && Math.abs((e.value ?? 0) - 0.6) < 1e-6,
      ),
    ).toBe(true);

    // After release window elapses, ducking state reports full recovery (1.0).
    ctx.currentTime = duringDuck.musicReleaseAt + 0.1;
    const recovered = engine.getDuckingState();
    expect(recovered.musicDuckGain).toBe(1);
    expect(recovered.sfxDuckGain).toBe(1);
  });

  it('crossfades smoothly over 2.0 s between music intensity layers and handles silent fallback', () => {
    const ctx = new MockAudioContext();
    const engine = createSpatialAudioEngine({ context: ctx });

    // Requesting a layer before buffers load stays in graceful silence fallback without throwing.
    ctx.currentTime = 0;
    const silentSnap = engine.setMusicLayer('tavern-war-room');
    expect(silentSnap.targetLayer).toBe('tavern-war-room');
    expect(silentSnap.silentFallback).toBe(true);

    // Once the buffer is loaded, the pending layer starts automatically.
    engine.setBuffer('tavern-war-room', makeMockBuffer(113.9));
    engine.setBuffer('goblin-skirmish', makeMockBuffer(112.1));
    engine.setBuffer('troll-onslaught', makeMockBuffer(113.8));
    engine.setBuffer('keep-holds', makeMockBuffer(2.4));

    expect(engine.getMusicState().silentFallback).toBe(false);
    expect(ctx.sources).toHaveLength(1);
    expect(ctx.sources[0]?.loop).toBe(true);

    // Transition to goblin-skirmish with default 2.0 s equal-power crossfade.
    ctx.currentTime = 10.0;
    const fadeSnap = engine.setMusicLayer('goblin-skirmish');
    expect(fadeSnap.targetLayer).toBe('goblin-skirmish');
    expect(fadeSnap.crossfading).toBe(true);
    expect(fadeSnap.fadeSeconds).toBe(2.0);
    expect(fadeSnap.transitionStartedAt).toBe(10.0);
    expect(fadeSnap.transitionEndsAt).toBe(12.0);

    // Outgoing deck scheduled stop at t = 12.02 and equal-power curve from 1 -> 0.
    const outgoingSource = ctx.sources[0];
    const incomingSource = ctx.sources[1];
    expect(outgoingSource?.stoppedAt).toBeCloseTo(12.02, 2);
    expect(incomingSource?.startedAt).toBe(10.0);

    const outgoingGain = ctx.gains[6];
    const incomingGain = ctx.gains[7];
    const outCurve = outgoingGain?.gain.events.find(
      (e) => e.kind === 'curve' && e.startTime === 10.0,
    );
    const inCurve = incomingGain?.gain.events.find(
      (e) => e.kind === 'curve' && e.startTime === 10.0,
    );
    expect(outCurve?.endTime).toBeCloseTo(12.0, 4);
    expect(outCurve?.curve?.[0]).toBeCloseTo(1, 3);
    expect(outCurve?.curve?.at(-1)).toBeCloseTo(0, 3);
    expect(inCurve?.endTime).toBeCloseTo(12.0, 4);
    expect(inCurve?.curve?.[0]).toBeCloseTo(0, 3);
    expect(inCurve?.curve?.at(-1)).toBeCloseTo(1, 3);

    // After 2.0 s, crossfade completes and currentLayer reflects goblin-skirmish.
    ctx.currentTime = 12.5;
    expect(engine.getMusicState().crossfading).toBe(false);
    expect(engine.getMusicState().currentLayer).toBe('goblin-skirmish');

    // Stinger plays as one-shot and ducks the music bed.
    expect(engine.playStinger('keep-holds')).toBe(true);
    expect(engine.getDuckingState().musicDuckGain).toBeCloseTo(0.25, 3);
  });

  it('wires master/music/sfx volume settings, syncs XR listener pose, and resolves wave music', () => {
    const ctx = new MockAudioContext();
    const engine = createSpatialAudioEngine({
      context: ctx,
      initialVolumes: { masterVolume: 0.7, musicVolume: 0.4, sfxVolume: 0.85 },
    });

    engine.applyVolumeSettings({ masterVolume: 1.4, musicVolume: -0.2, sfxVolume: 0.65 });
    expect(engine.getVolumes()).toEqual({
      masterVolume: 1,
      musicVolume: 0,
      sfxVolume: 0.65,
    });
    expect(ctx.gains[0]?.gain.value).toBe(1);
    expect(ctx.gains[1]?.gain.value).toBe(0);
    expect(ctx.gains[3]?.gain.value).toBe(0.65);
    expect(ctx.gains[5]?.gain.value).toBe(0.65);

    ctx.currentTime = 2.0;
    engine.syncListenerPose(
      { x: 0.15, y: 1.55, z: 0.45 },
      { x: 0, y: -0.25, z: -0.97 },
      { x: 0, y: 0.97, z: -0.25 },
    );
    expect(ctx.listener.positionX.value).toBeCloseTo(0.15, 4);
    expect(ctx.listener.positionY.value).toBeCloseTo(1.55, 4);
    expect(ctx.listener.forwardZ.value).toBeCloseTo(-0.97, 4);
    expect(ctx.listener.upY.value).toBeCloseTo(0.97, 4);

    expect(resolveMusicLayerForWave('prep', 1, false)).toBe('tavern-war-room');
    expect(resolveMusicLayerForWave('wave', 2, false)).toBe('goblin-skirmish');
    expect(resolveMusicLayerForWave('wave', 5, false)).toBe('breach-at-the-palisade');
    expect(resolveMusicLayerForWave('wave', 3, true)).toBe('troll-onslaught');
    expect(resolveMusicLayerForWave('wave', 9, false)).toBe('troll-onslaught');
    expect(resolveMusicLayerForWave('game_over', 5, false)).toBeNull();

    engine.dispose();
    expect(engine.getStats().activeVoices).toBe(0);
  });

  it('negotiates Opus with MP3 fallback during lazy asset loading', async () => {
    const ctx = new MockAudioContext();
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('.ogg')) {
        return new Response(null, { status: 404 });
      }
      return new Response(new ArrayBuffer(16), { status: 200 });
    }) as typeof fetch;

    const engine = createSpatialAudioEngine({
      context: ctx,
      preferOpus: true,
      fetchImpl: mockFetch,
    });

    const loaded = await engine.loadCue('handgun-shot');
    expect(loaded).toBe(true);
    expect(engine.hasBuffer('handgun-shot')).toBe(true);
    expect(requestedUrls).toEqual([
      './assets/audio/sfx/handgun-shot.ogg',
      './assets/audio/sfx/handgun-shot.mp3',
    ]);
  });
});
