import {
  type ArenaSurfaceSpec,
  configureLabelFonts,
  LABEL_FONT_URL,
  LABEL_SYMBOL_FONT_URL,
} from '@par/xr-workspace';
import * as THREE from 'three';
import { configureTextBuilder } from 'troika-three-text';
import { createSimAudioBridge } from './audio/sim-audio-bridge.ts';
import {
  createSpatialAudioEngine,
  MUSIC_STINGER_IDS,
  P6_SFX_CUE_IDS,
  SFX_CUE_IDS,
  type SpatialAudioEngine,
} from './audio/spatial-audio.ts';
import { getDefenseSpec } from './content/defenses.ts';
import { type EnemyArchetypeId, getEnemySpec, type SeverZone } from './content/enemies.ts';
import { BASE_KEEP_MAX_HP, BASE_STARTING_GOLD, computeMetaBonuses } from './content/meta-tree.ts';
import { getWeaponSpec, type WeaponId } from './content/weapons.ts';
import { type ActionBus, createActionBus } from './core/actions.ts';
import { createRngStreams, type RngStreams } from './core/rng.ts';
import { createGameStateMachine, type GamePhase, type GameStateMachine } from './core/state.ts';
import { type ArenaManager, createArenaManager } from './mr/arena-manager.ts';
import { type ArenaOcclusion, createArenaOcclusion } from './mr/occlusion.ts';
import { createTableWarSessionManager, type TableWarSessionManager } from './mr/session.ts';
import { createFingertipTapDetector } from './mr/table-calibrator.ts';
import type { NavArenaInput } from './nav/spawn-points.ts';
import { createPerfHud, isPerfQueryEnabled, type PerfHud } from './perf/hud.ts';
import { createLoadTestRunner, type LoadTestRunner, parseLoadTestQuery } from './perf/load-test.ts';
import { createPerfRecorder, installGlobalPerfHandle, type PerfRecorder } from './perf/recorder.ts';
import { createTableWarDb, type TableWarDb } from './persist/db.ts';
import {
  createSettingsStore,
  type SettingsPatch,
  type SettingsStore,
  type SettingsV1,
} from './persist/settings.ts';
import {
  createHandColliderRig,
  type HandColliderRig,
  raycastEnemies,
} from './physics/hand-colliders.ts';
import {
  createRagdollPool,
  type RagdollImpactEvent,
  type RagdollPool,
  SEVERABLE_JOINT_NAMES,
} from './physics/ragdoll-pool.ts';
import { initRapier, TableWarPhysicsWorld } from './physics/rapier-world.ts';
import { createStreamingAssetLoader, type StreamingAssetLoader } from './render/asset-loader.ts';
import {
  createPromotedTextureUrlResolver,
  fetchRuntimeAssetManifest,
  resolvePromotedModelUrl,
} from './render/asset-manifest.ts';
import type { P6WeaponPose } from './render/blockouts.ts';
import {
  type CombatFxCategory,
  type CombatFxCounters,
  createCombatFxCounters,
  simEventFxCategory,
  weaponEventFxCategory,
} from './render/combat-fx-categories.ts';
import {
  createEntityRenderer,
  type EntityRenderer,
  precompileEntityShaders,
} from './render/entity-renderer.ts';
import { createGoreVfxSystem, type GoreVfxSystem } from './render/gore-vfx.ts';
import { createTableWarLighting, type TableWarLighting } from './render/lighting.ts';
import { createMagicShaderSystem, type MagicShaderSystem } from './render/magic-shaders.ts';
import { createLoadingVeil } from './render/precompile.ts';
import {
  attachPromotedWarTable,
  createVrWarRoomFactory,
  createWarRoomMaterialKit,
  type PromotedWarTableHandle,
} from './render/vr-war-room.ts';
import {
  type CombatEngine,
  createCombatEngine,
  type SimEnemy,
  type SimEvent,
  type SimSnapshot,
} from './sim/combat-engine.ts';
import type { DefenseEvent } from './sim/defense-store.ts';
import { type LaunchShellHandle, mountLaunchShell } from './ui/launch-shell.ts';
import {
  createPwaInstallController,
  type PwaInstallController,
  registerServiceWorker,
} from './ui/pwa-install.ts';
import {
  createUpdateController,
  getCurrentBuildId,
  type UpdateController,
} from './ui/version-check.ts';
import type { DarkMagicEvent } from './weapons/dark-magic.ts';
import {
  type BuildToolId,
  createArenaInputTransformer,
  createWeaponManager,
  type WeaponCombatEvent,
  type WeaponManager,
  type WeaponStepContext,
} from './weapons/weapon-manager.ts';
import { createHudPanel, type HudPanel } from './xr/hud-panel.ts';
import { createInputRig, type InputRig, type InputRigState } from './xr/input-rig.ts';
import { createPlacementGuide, type PlacementGuide } from './xr/placement-guide.ts';
import { createWarChestMenu, type WarChestMenu } from './xr/war-chest-menu.ts';
import { loadWarChestIconAtlas, resolveWarChestAtlasUrls } from './xr/war-chest-theme.ts';

export const BOOTSTRAP_TITLE = 'Table War XR';

const INITIAL_PREP_GOLD = 150;
const FALLBACK_ARENA_WIDTH = 1.6;
const FALLBACK_ARENA_DEPTH = 1.2;
const FALLBACK_ELEVATION_METERS = 0.78;
const HAND_SIDES = ['left', 'right'] as const;

export function formatBootstrapStatus(isIwer: boolean): string {
  return isIwer ? `${BOOTSTRAP_TITLE} — IWER Emulation Ready` : `${BOOTSTRAP_TITLE} — Shell Ready`;
}

export interface TableWarDebugHandle {
  readonly phase: GamePhase;
  readonly fsm: GameStateMachine;
  readonly actionBus: ActionBus;
  readonly sessionManager: TableWarSessionManager;
  readonly launchShell: LaunchShellHandle;
  readonly settingsStore: SettingsStore;
  readonly perfRecorder: PerfRecorder;
  readonly perfHud: PerfHud | null;
  readonly pwaInstall: PwaInstallController;
  readonly updateController: UpdateController;
  readonly updateNoticeId: string | null;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly rngStreams: RngStreams;
  readonly arenaManager: ArenaManager;
  readonly arenaOcclusion: ArenaOcclusion;
  readonly inputRig: InputRig;
  readonly warChestMenu: WarChestMenu | null;
  readonly hudPanel: HudPanel | null;
  readonly placementGuide: PlacementGuide | null;
  readonly db: TableWarDb;
  readonly equippedWeapon: string;
  readonly activeDefense: string | null;
  readonly combatEngine: CombatEngine | null;
  readonly physicsWorld: TableWarPhysicsWorld | null;
  readonly ragdollPool: RagdollPool | null;
  readonly handColliderRig: HandColliderRig | null;
  readonly weaponManager: WeaponManager;
  readonly blockouts: EntityRenderer;
  readonly entities: EntityRenderer;
  readonly lighting: TableWarLighting;
  readonly promotedAssetsReady: Promise<boolean>;
  /** Blood-only read view over `goreVfx`, kept for the P2 droplet/pool TTL checks. */
  readonly bloodPool: BloodPoolDebugView;
  readonly goreVfx: GoreVfxSystem;
  readonly spatialAudio: SpatialAudioEngine;
  /** Resolves with the number of SFX/stinger buffers decoded; `null` until the first XR entry. */
  readonly audioReady: Promise<number> | null;
  /** Per-category audio/VFX dispatch counts for the 13 P4-T6 combat moments. */
  readonly fxCounters: Readonly<CombatFxCounters>;
  /** Per-moment audio/VFX dispatch counts for the Phase 6 arsenal, defenses and spells. */
  readonly p6FxCounters: Readonly<P6FxCounters>;
  readonly magicShaders: MagicShaderSystem;
  /** Resolves with the number of Phase 6 SFX buffers decoded; `null` until the first XR entry. */
  readonly p6AudioReady: Promise<number> | null;
  readonly rapierReady: Promise<boolean>;
  stepCombat(dt: number): void;
  /** Routes synthetic events through the live sim/weapon event pipeline (emulator captures only). */
  injectSimEvents(events: readonly SimEvent[]): void;
  injectWeaponEvents(events: readonly WeaponCombatEvent[]): void;
  injectDarkMagicEvents(events: readonly DarkMagicEvent[]): void;
  confirmArenaPlacement(): Promise<ArenaSurfaceSpec | null>;
  triggerXrReload(): Promise<boolean>;
  dispose(): void;
}

export interface BloodPoolDebugView {
  activeDropletCount(): number;
  activePoolCount(): number;
  totalPoolsSpawned(): number;
  totalPoolsExpired(): number;
}

declare global {
  interface Window {
    __TABLE_WAR__?: TableWarDebugHandle;
  }
}

function isIwerBuild(): boolean {
  return typeof __TABLE_WAR_IWER__ !== 'undefined' ? __TABLE_WAR_IWER__ : false;
}

function isKnownWeaponId(id: string): id is WeaponId {
  return getWeaponSpec(id) !== undefined;
}

export const P6_FX_MOMENTS = [
  'machine_gun',
  'blade_cleave',
  'shotgun',
  'grenade',
  'chain_link',
  'stone_wall',
  'spike_trap',
  'barbed_wire',
  'ballista',
  'fireball',
  'chain_lightning',
  'frost_nova',
  'frost_shatter',
] as const;
export type P6FxMoment = (typeof P6_FX_MOMENTS)[number];
export type P6FxCounters = Record<P6FxMoment, { audio: number; vfx: number }>;

function createP6FxCounters(): P6FxCounters {
  const out = {} as P6FxCounters;
  for (const moment of P6_FX_MOMENTS) out[moment] = { audio: 0, vfx: 0 };
  return out;
}

const MUZZLE_OFFSET_METERS = 0.03;
const UP_AXIS = new THREE.Vector3(0, 1, 0);

function handOrbId(side: 'left' | 'right'): number {
  return side === 'left' ? -1 : -2;
}

function defenseP6Moment(defenseId: string): P6FxMoment | null {
  switch (defenseId) {
    case 'chain_link':
      return 'chain_link';
    case 'stone_wall':
      return 'stone_wall';
    case 'spike_trap':
      return 'spike_trap';
    case 'barbed_wire':
      return 'barbed_wire';
    case 'ballista_turret':
      return 'ballista';
    default:
      return null;
  }
}

function simEventP6Moment(ev: SimEvent): P6FxMoment | null {
  switch (ev.type) {
    case 'trap_triggered':
      return defenseP6Moment(ev.defenseId);
    case 'turret_fired':
      return 'ballista';
    case 'enemy_killed':
    case 'enemy_damaged':
      return ev.weaponId === 'ballista_turret' ? 'ballista' : null;
    default:
      return null;
  }
}

function weaponEventP6Moment(ev: WeaponCombatEvent): P6FxMoment | null {
  switch (ev.type) {
    case 'machine_gun_fire':
    case 'machine_gun_overheat':
      return 'machine_gun';
    case 'p6_reload_start':
    case 'p6_reload_complete':
      return ev.weaponId === 'machine_gun' ? 'machine_gun' : 'shotgun';
    case 'blade_swing':
      return 'blade_cleave';
    case 'shotgun_blast':
      return 'shotgun';
    case 'grenade_ignite':
    case 'grenade_throw':
    case 'grenade_detonate':
      return 'grenade';
    case 'hit':
      switch (ev.weaponId) {
        case 'machine_gun':
          return 'machine_gun';
        case 'sword':
        case 'battle_axe':
          return 'blade_cleave';
        case 'shotgun':
          return 'shotgun';
        case 'grenade':
          return 'grenade';
        default:
          return null;
      }
    default:
      return null;
  }
}

function darkMagicEventP6Moment(ev: DarkMagicEvent): P6FxMoment | null {
  switch (ev.type) {
    case 'fireball_explode':
    case 'fireball_launch':
      return 'fireball';
    case 'chain_lightning':
      return 'chain_lightning';
    case 'frost_nova':
      return 'frost_nova';
    case 'enemy_shatter':
      return 'frost_shatter';
    case 'spell_hit':
      return ev.spell === 'chain_lightning'
        ? 'chain_lightning'
        : ev.spell === 'frost_nova'
          ? 'frost_nova'
          : 'fireball';
    default:
      return null;
  }
}

export function configureTableWarFonts(): void {
  configureTextBuilder({ defaultFontURL: LABEL_FONT_URL, useWorker: false });
  configureLabelFonts({ main: LABEL_FONT_URL, symbols: LABEL_SYMBOL_FONT_URL });
}

/**
 * MR-only marker group. The single shared light rig (hemisphere fill, shadowed key light, and
 * pooled transient lights) lives in `render/lighting.ts` and serves both MR and VR so the light
 * count baked into every shader program never changes between modes.
 */
function createMrLightRig(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'table-war-mr-lights';
  group.visible = false;
  return group;
}

function buildFallbackNavArena(elevated: boolean, dropHeight: number): NavArenaInput {
  const hw = FALLBACK_ARENA_WIDTH * 0.5;
  const hd = FALLBACK_ARENA_DEPTH * 0.5;
  return {
    width: FALLBACK_ARENA_WIDTH,
    depth: FALLBACK_ARENA_DEPTH,
    elevated,
    climbEdges: elevated
      ? [
          {
            id: 'edge-north',
            start: { x: -hw, y: 0, z: -hd },
            end: { x: hw, y: 0, z: -hd },
            outwardNormal: { x: 0, y: 0, z: -1 },
            length: FALLBACK_ARENA_WIDTH,
            dropHeight,
          },
          {
            id: 'edge-east',
            start: { x: hw, y: 0, z: -hd },
            end: { x: hw, y: 0, z: hd },
            outwardNormal: { x: 1, y: 0, z: 0 },
            length: FALLBACK_ARENA_DEPTH,
            dropHeight,
          },
          {
            id: 'edge-south',
            start: { x: hw, y: 0, z: hd },
            end: { x: -hw, y: 0, z: hd },
            outwardNormal: { x: 0, y: 0, z: 1 },
            length: FALLBACK_ARENA_WIDTH,
            dropHeight,
          },
          {
            id: 'edge-west',
            start: { x: -hw, y: 0, z: hd },
            end: { x: -hw, y: 0, z: -hd },
            outwardNormal: { x: -1, y: 0, z: 0 },
            length: FALLBACK_ARENA_DEPTH,
            dropHeight,
          },
        ]
      : [],
  };
}

function specToNavArena(
  spec: ArenaSurfaceSpec | null,
  fallbackSurfaceKind?: 'table' | 'floor' | 'virtual',
): { readonly navArena: NavArenaInput; readonly floorOffsetY: number } {
  if (!spec) {
    const elevated = fallbackSurfaceKind === 'table' || fallbackSurfaceKind === 'virtual';
    const drop = elevated ? FALLBACK_ELEVATION_METERS : 0;
    return {
      navArena: buildFallbackNavArena(elevated, drop),
      floorOffsetY: elevated ? -drop : 0,
    };
  }
  const elevated = Boolean(spec.elevated);
  const drop = elevated ? Math.max(0.25, spec.elevationAboveFloor || FALLBACK_ELEVATION_METERS) : 0;
  return {
    navArena: {
      width: Math.max(0.25, spec.width),
      depth: Math.max(0.25, spec.depth),
      elevated,
      climbEdges: spec.climbEdges.map((edge) => ({
        id: edge.id,
        start: { x: edge.start.x, y: edge.start.y, z: edge.start.z },
        end: { x: edge.end.x, y: edge.end.y, z: edge.end.z },
        outwardNormal: {
          x: edge.outwardNormal.x,
          y: edge.outwardNormal.y,
          z: edge.outwardNormal.z,
        },
        length: edge.length,
        dropHeight: edge.dropHeight,
      })),
    },
    floorOffsetY: elevated ? -drop : 0,
  };
}

export interface BootTableWarOptions {
  seed?: number;
  renderer?: THREE.WebGLRenderer;
  xr?: XRSystem;
  settingsStore?: SettingsStore;
  db?: TableWarDb;
  initialStartingGold?: number;
  enablePerfHud?: boolean;
  enableXrUi?: boolean;
  enableServiceWorker?: boolean;
  enableVersionCheck?: boolean;
}

export function bootTableWarApp(
  container: HTMLElement,
  options: BootTableWarOptions = {},
): TableWarDebugHandle {
  configureTableWarFonts();

  const renderer =
    options.renderer ??
    new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
    });
  renderer.xr.enabled = true;
  const realRenderer = !options.renderer;
  const lighting = createTableWarLighting();
  if (realRenderer) {
    lighting.configureRenderer(renderer);
  }

  if (typeof window !== 'undefined' && !options.renderer) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.classList.add('tw-xr-canvas');
    renderer.domElement.setAttribute('aria-hidden', 'true');
    if (!renderer.domElement.isConnected) {
      container.ownerDocument.body.appendChild(renderer.domElement);
    }
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    70,
    typeof window !== 'undefined' && window.innerHeight > 0
      ? window.innerWidth / window.innerHeight
      : 1,
    0.05,
    100,
  );

  const fsm = createGameStateMachine('launch');
  const actionBus = createActionBus();
  const rngStreams = createRngStreams(options.seed ?? 0x5441424c);
  const settingsStore = options.settingsStore ?? createSettingsStore();
  const db = options.db ?? createTableWarDb();
  const currentBuildId = getCurrentBuildId();
  const mountXrUi = options.enableXrUi ?? options.enablePerfHud !== false;

  const perfRecorder = createPerfRecorder({ build: currentBuildId });
  if (typeof window !== 'undefined') {
    installGlobalPerfHandle(perfRecorder, window);
  }

  const search = typeof location !== 'undefined' ? location.search : '';
  const perfHud: PerfHud | null =
    options.enablePerfHud === false
      ? null
      : createPerfHud({
          showFps: settingsStore.getCurrent().showFps,
          search,
        });
  if (perfHud) {
    perfHud.group.position.set(0.44, 1.55, -0.9);
    scene.add(perfHud.group);
  }

  const initialSettings = settingsStore.getCurrent();
  const spatialAudio = createSpatialAudioEngine({
    initialVolumes: {
      masterVolume: initialSettings.masterVolume,
      musicVolume: initialSettings.musicVolume,
      sfxVolume: initialSettings.sfxVolume,
    },
  });
  const scratchAudioWorldPos = new THREE.Vector3();
  const scratchListenerPos = new THREE.Vector3();
  const scratchListenerForward = new THREE.Vector3();
  const scratchListenerUp = new THREE.Vector3();
  const audioBridge = createSimAudioBridge(spatialAudio, {
    toWorldPoint: (x, y, z) => {
      scratchAudioWorldPos.set(x, y, z).applyMatrix4(arenaManager.arenaRoot.matrixWorld);
      return {
        x: scratchAudioWorldPos.x,
        y: scratchAudioWorldPos.y,
        z: scratchAudioWorldPos.z,
      };
    },
    resolveSegmentCenter: (segmentId) => {
      const seg = combatEngine?.defenseStore.getSegment(segmentId);
      return seg ? { x: seg.centerX, z: seg.centerZ, defenseId: seg.defenseId } : null;
    },
  });
  const fxCounters = createCombatFxCounters();
  const p6FxCounters = createP6FxCounters();
  const singleDarkMagicEvent: DarkMagicEvent[] = [];
  let p6AudioReady: Promise<number> | null = null;

  async function preloadP6AudioBuffers(): Promise<number> {
    await spatialAudio.unlock();
    const results = await Promise.all(P6_SFX_CUE_IDS.map((cue) => spatialAudio.loadCue(cue)));
    const loaded = results.filter(Boolean).length;
    perfRecorder.mark('audio-preload-p6', `ok=${loaded}/${results.length}`);
    return loaded;
  }

  function countP6(
    moment: P6FxMoment | null,
    playbackBefore: number,
    spawned: number | boolean,
  ): void {
    if (!moment) return;
    p6FxCounters[moment].audio += spatialAudio.playbackCount() - playbackBefore;
    if (spawned === true || (typeof spawned === 'number' && spawned > 0)) {
      p6FxCounters[moment].vfx += 1;
    }
  }
  const singleSimEvent: SimEvent[] = [];
  const singleWeaponEvent: WeaponCombatEvent[] = [];
  let audioReady: Promise<number> | null = null;

  async function preloadAudioBuffers(): Promise<number> {
    await spatialAudio.unlock();
    const loads: Promise<boolean>[] = [];
    for (const cue of SFX_CUE_IDS) loads.push(spatialAudio.loadCue(cue));
    for (const stinger of MUSIC_STINGER_IDS) loads.push(spatialAudio.loadMusicTrack(stinger));
    const results = await Promise.all(loads);
    const loaded = results.filter(Boolean).length;
    perfRecorder.mark('audio-preload', `ok=${loaded}/${results.length}`);
    return loaded;
  }

  function countAudio(category: CombatFxCategory, playbackBefore: number): void {
    fxCounters[category].audio += spatialAudio.playbackCount() - playbackBefore;
  }

  function countVfx(category: CombatFxCategory, spawned: number | boolean): void {
    if (spawned === true || (typeof spawned === 'number' && spawned > 0)) {
      fxCounters[category].vfx += 1;
    }
  }

  const loadTestPlan = parseLoadTestQuery(search);
  const loadTestRunner: LoadTestRunner | null = loadTestPlan
    ? createLoadTestRunner(loadTestPlan, perfRecorder)
    : null;
  let loadTestStarted = false;

  const warRoomKit = createWarRoomMaterialKit();
  const arenaManager = createArenaManager(scene, {
    vrWorldFactory: createVrWarRoomFactory(warRoomKit),
    anchorStorage: db.createAnchorStorage(),
    initialSeatedSettings: {
      seatedMode: initialSettings.seatedMode,
      tableDistanceCm: initialSettings.tableDistanceCm,
      tableHeightOffsetCm: initialSettings.tableHeightOffsetCm,
    },
  });
  const arenaOcclusion = createArenaOcclusion(renderer, {
    mode: initialSettings.roomOcclusion,
    roomMeshOverlay: initialSettings.roomMeshOverlay,
    arenaRoot: arenaManager.root,
    occluderParent: scene,
  });

  const blockouts = createEntityRenderer(arenaManager.arenaRoot, {
    arenaOcclusion,
    applyMaterial: arenaOcclusion.applyMaterial,
  });
  lighting.configureShadowCatcher(arenaOcclusion.shadowCatcher);
  arenaManager.arenaRoot.add(lighting.root);
  if (realRenderer) {
    lighting.applyEnvironment(scene, renderer);
  }
  const goreVfx = createGoreVfxSystem({
    goreIntensity: initialSettings.goreIntensity,
    rng: rngStreams.gore,
    applyMaterial: arenaOcclusion.applyMaterial,
    keyLightDirection: lighting.keyLight.position.clone().sub(lighting.keyLight.target.position),
  });
  arenaManager.arenaRoot.add(goreVfx.group);
  // Additive ShaderMaterials with custom vertex shaders: occlusion wrappers would only clone them
  // (and split the shared uTime uniform), never occlude them.
  const magicShaders = createMagicShaderSystem();
  magicShaders.group.userData.skipArenaOcclusion = true;
  arenaManager.arenaRoot.add(magicShaders.group);
  const bloodPool: BloodPoolDebugView = {
    activeDropletCount: () => goreVfx.getActiveCounts().droplets,
    activePoolCount: () => goreVfx.getActiveCounts().pools,
    totalPoolsSpawned: () => goreVfx.totalPoolsSpawned(),
    totalPoolsExpired: () => goreVfx.totalPoolsExpired(),
  };
  arenaOcclusion.maskRoot(arenaManager.arenaRoot);

  const mrLightGroup = createMrLightRig();
  scene.add(mrLightGroup);

  let assetLoader: StreamingAssetLoader | null = null;
  let promotedWarTable: PromotedWarTableHandle | null = null;
  let warChestIconTexture: THREE.Texture | null = null;
  let outlineVariant: THREE.LineLoop<THREE.BufferGeometry, THREE.LineBasicMaterial> | null = null;
  const promotedAssetsReady: Promise<boolean> = realRenderer
    ? loadPromotedRuntimeAssets().catch((error: unknown) => {
        console.warn('Promoted assets unavailable; keeping blockout visuals.', error);
        return false;
      })
    : Promise.resolve(false);

  async function loadPromotedRuntimeAssets(): Promise<boolean> {
    const manifest = await fetchRuntimeAssetManifest();
    if (disposed || Object.keys(manifest.models).length === 0) return false;
    assetLoader = createStreamingAssetLoader({
      renderer,
      urlModifier: createPromotedTextureUrlResolver(manifest),
    });
    const loader = assetLoader;
    const report = await blockouts.loadPromotedAssets(loader, manifest);
    if (disposed) return false;
    perfRecorder.mark('promoted-assets', `ok=${report.loaded.length} fail=${report.failed.length}`);

    const tableUrl = resolvePromotedModelUrl(manifest, 'vr_table');
    const virtualTable = arenaManager.arenaRoot.getObjectByName('virtual-war-table');
    if (tableUrl && virtualTable) {
      try {
        const table = await loader.loadGltf(tableUrl);
        if (!disposed) {
          promotedWarTable = attachPromotedWarTable(
            virtualTable,
            table.scene,
            warRoomKit,
            arenaOcclusion.applyMaterial,
          );
        }
      } catch (error: unknown) {
        console.warn('vr_table.glb unavailable; keeping blockout war-table.', error);
      }
    }
    if (disposed) return false;

    if (warChestMenu) {
      try {
        const icons = await loadWarChestIconAtlas(resolveWarChestAtlasUrls(manifest));
        if (disposed) {
          icons.texture.dispose();
          return false;
        }
        warChestIconTexture = icons.texture;
        warChestMenu.radialSkin.setIconAtlas(icons.atlas, icons.texture);
      } catch (error: unknown) {
        console.warn('War-Chest icon atlas unavailable; keeping text-only radial wedges.', error);
      }
    }
    if (disposed) return false;

    const veil = createLoadingVeil();
    camera.add(veil.group);
    veil.group.position.set(0, 0, -0.6);
    const orphanCamera = camera.parent === null;
    if (orphanCamera) scene.add(camera);
    const radialVariant = warChestMenu?.radialSkin.createPrecompileVariant() ?? null;
    // MR placement draws its candidate outline as a LineLoop, a program no entity variant covers.
    // The variant stays allocated for the app lifetime so three.js keeps the linked program.
    outlineVariant ??= new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.1, 0, 0),
        new THREE.Vector3(0, 0, 0.1),
      ]),
      new THREE.LineBasicMaterial({ transparent: true }),
    );
    try {
      await precompileEntityShaders(renderer, scene, camera, blockouts, warRoomKit, {
        veil,
        extraVariants: radialVariant ? [radialVariant.object, outlineVariant] : [outlineVariant],
      });
    } finally {
      veil.group.removeFromParent();
      veil.dispose();
      radialVariant?.detach();
      outlineVariant.removeFromParent();
      if (orphanCamera) scene.remove(camera);
    }
    return report.loaded.length > 0;
  }

  const inputRig = createInputRig({
    mountVisuals: mountXrUi,
    camera,
  });
  scene.add(inputRig.root);

  const weaponManager = createWeaponManager();
  const handColliderTransformer = createArenaInputTransformer();

  let exitingViaAction = false;
  let launchShell: LaunchShellHandle;
  let hudPanel: HudPanel | null = null;
  let placementGuide: PlacementGuide | null = null;
  let warChestMenu: WarChestMenu | null = null;
  let updateNoticeId: string | null = null;
  let swRegistration: ServiceWorkerRegistration | null = null;
  let activeXrSession: XRSession | null = null;
  let equippedWeapon = 'bare_hands';
  let activeDefense: string | null = null;
  let practiceModeActive = false;
  let prevNonDomCancelPinch = false;
  let prevMenuOpenForWeapons = false;
  let uiWeaponGraceSec = 0;
  let uiTriggerReleaseLatch = false;
  let weaponsSuppressedNow = false;

  interface DecapitatedFountainState {
    readonly enemyId: string;
    readonly archetype: EnemyArchetypeId;
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly baseYaw: number;
    readonly heightMeters: number;
    readonly severedZones: readonly SeverZone[];
    readonly fallDirX: number;
    readonly fallDirZ: number;
    elapsedSec: number;
    readonly durationSec: number;
    nextJetSec: number;
    midPoolSpawned: boolean;
    readonly renderEnemy: SimEnemy;
  }
  const DECAP_FOUNTAIN_DURATION_SEC = 0.72;
  const DECAP_FOUNTAIN_JET_INTERVAL_SEC = 0.045;
  const decapitatedFountains = new Map<string, DecapitatedFountainState>();
  const combinedSyncEnemiesScratch: SimEnemy[] = [];
  const scratchFountainDir = new THREE.Vector3();
  let profileMetaSouls = 0;
  let profileUnlockedNodes: string[] = [];
  let profileUpgradeLevels: Record<string, number> = {};
  let dbReady = false;
  let rapierInitializedFlag = false;
  let disposed = false;

  let combatEngine: CombatEngine | null = null;
  let physicsWorld: TableWarPhysicsWorld | null = null;
  let ragdollPool: RagdollPool | null = null;
  let handColliderRig: HandColliderRig | null = null;
  let activeNavArena: NavArenaInput | null = null;
  let activeFloorOffsetY = 0;
  let pendingPhysicsArena: { navArena: NavArenaInput; floorOffsetY: number } | null = null;
  let runRewardsAwarded = false;
  let keepHitFlashSec = 0;
  let combatClockSec = 0;
  let cachedNavRevision = -1;
  let lastSyncedEnemies = 0;
  let lastSyncedRagdolls = 0;
  let lastSyncedDecals = 0;

  const pendingConfirmResolvers: Array<(spec: ArenaSurfaceSpec | null) => void> = [];
  let pendingCustomConfirmSpec: ArenaSurfaceSpec | null = null;
  let pendingVirtualFallbackConfirm = false;
  let placementDragSource: XRInputSource | null = null;
  let placementGuidePosed = false;
  let prevPlacementUndoPressed = false;
  let vrGrabActive = false;
  let vrGrabSourceKind: 'hand' | 'controller' | null = null;
  let vrGrabSide: 'left' | 'right' = 'right';
  let vrHandGrabMovedM = 0;
  let suppressNextVrSelect = false;
  const vrGrabPrevPos = new THREE.Vector3();
  const fingertipTapDetector = createFingertipTapDetector();
  const scratchPlacementOrigin = new THREE.Vector3();
  const scratchPlacementQuat = new THREE.Quaternion();
  const scratchPlacementDir = new THREE.Vector3();
  const scratchGuidePos = new THREE.Vector3();
  const scratchGuideQuat = new THREE.Quaternion();
  const scratchGuideEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchWallWorldCursor = new THREE.Vector3();
  const scratchAimStart = new THREE.Vector3();
  const scratchAimDir = new THREE.Vector3();
  const scratchAimEnd = new THREE.Vector3();
  const scratchAimVel = new THREE.Vector3();
  const scratchMagicIdlePos = new THREE.Vector3();
  const scratchAimEnemies: SimSnapshot['activeEnemies'][number][] = [];
  const aimLocalTransformer = createArenaInputTransformer();
  let xrSessionBlurred = false;

  // Reusable straight laser aiming line + reticle dot for ranged weapons & telekinetic grab
  // (Handgun, Machine Gun, Shotgun, Dark Magic, Spear, Bare Hands telekinetic grab).
  const weaponAimPositions = new Float32Array(6);
  const weaponAimGeo = new THREE.BufferGeometry();
  weaponAimGeo.setAttribute('position', new THREE.BufferAttribute(weaponAimPositions, 3));
  const weaponAimMat = new THREE.LineBasicMaterial({
    color: 0xffc857,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const weaponAimLine = new THREE.Line(weaponAimGeo, weaponAimMat);
  weaponAimLine.name = 'weapon-aim-line';
  weaponAimLine.visible = false;
  weaponAimLine.frustumCulled = false;
  arenaManager.arenaRoot.add(weaponAimLine);

  const weaponAimDotGeo = new THREE.SphereGeometry(0.011, 10, 8);
  const weaponAimDotMat = new THREE.MeshBasicMaterial({
    color: 0xffd166,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const weaponAimDot = new THREE.Mesh(weaponAimDotGeo, weaponAimDotMat);
  weaponAimDot.name = 'weapon-aim-dot';
  weaponAimDot.visible = false;
  arenaManager.arenaRoot.add(weaponAimDot);

  // Reusable 16-segment parabolic trajectory arc for Bow & Arrow and Grenade.
  const ARC_POINTS = 17;
  const weaponArcPositions = new Float32Array(ARC_POINTS * 3);
  const weaponArcGeo = new THREE.BufferGeometry();
  weaponArcGeo.setAttribute('position', new THREE.BufferAttribute(weaponArcPositions, 3));
  const weaponArcMat = new THREE.LineBasicMaterial({
    color: 0xff8c42,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  const weaponArcLine = new THREE.Line(weaponArcGeo, weaponArcMat);
  weaponArcLine.name = 'weapon-aim-arc';
  weaponArcLine.visible = false;
  weaponArcLine.frustumCulled = false;
  arenaManager.arenaRoot.add(weaponArcLine);

  // Visible laser ray from the dominant hand/controller to the tabletop cursor while placing walls.
  const wallRayPositions = new Float32Array(6);
  const wallRayGeo = new THREE.BufferGeometry();
  wallRayGeo.setAttribute('position', new THREE.BufferAttribute(wallRayPositions, 3));
  const wallRayMat = new THREE.LineBasicMaterial({
    color: 0x4cd38a,
    transparent: true,
    opacity: 0.85,
  });
  const wallRayLine = new THREE.Line(wallRayGeo, wallRayMat);
  wallRayLine.name = 'wall-placer-aim-ray';
  wallRayLine.visible = false;
  wallRayLine.frustumCulled = false;
  scene.add(wallRayLine);

  const ALL_PRACTICE_UNLOCK_IDS: readonly string[] = [
    'bare_hands',
    'spear',
    'bow_arrow',
    'handgun',
    'machine_gun',
    'sword',
    'battle_axe',
    'shotgun',
    'grenade',
    'dark_magic',
    'chain_link',
    'stone_wall',
    'spike_trap',
    'barbed_wire',
    'ballista_turret',
  ];

  const scratchPos = new THREE.Vector3();
  const scratchQuat = new THREE.Quaternion();
  const scratchScale = new THREE.Vector3();
  const scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchNormal: [number, number, number] = [0, 1, 0];
  const scratchNormalVec = new THREE.Vector3(0, 1, 0);
  const scratchWallCursor = {
    active: false,
    x: 0,
    z: 0,
    valid: true,
    mode: 'build' as 'build' | 'repair' | 'rebuild',
  };
  const weaponContextScratch: {
    enemies: SimSnapshot['activeEnemies'];
    canGrab: (enemyId: string) => boolean;
    defenses: SimSnapshot['defenses'];
    availableGold: number;
    arenaWidth: number;
    arenaDepth: number;
    keepCenterX: number;
    keepCenterZ: number;
    arenaWorldMatrix: THREE.Matrix4 | null;
  } = {
    enemies: [],
    canGrab: (enemyId: string) => combatEngine?.canOneHandGrab(enemyId) ?? false,
    defenses: [],
    availableGold: INITIAL_PREP_GOLD,
    arenaWidth: FALLBACK_ARENA_WIDTH,
    arenaDepth: FALLBACK_ARENA_DEPTH,
    keepCenterX: 0,
    keepCenterZ: 0,
    arenaWorldMatrix: arenaManager.arenaRoot.matrixWorld,
  };

  const chainPoints: Array<readonly [number, number, number]> = [];
  const p6PoseScratch: {
    modelId: P6WeaponPose['modelId'];
    position: THREE.Vector3;
    forward: THREE.Vector3;
    up: THREE.Vector3;
  } = {
    modelId: 'machine_gun',
    position: new THREE.Vector3(),
    forward: new THREE.Vector3(0, 0, -1),
    up: new THREE.Vector3(0, 1, 0),
  };

  function normalFromImpulse(
    impulse: readonly [number, number, number],
  ): readonly [number, number, number] {
    const len = Math.hypot(impulse[0], impulse[1], impulse[2]);
    if (len <= 1e-6) {
      scratchNormal[0] = 0;
      scratchNormal[1] = 1;
      scratchNormal[2] = 0;
      return scratchNormal;
    }
    const inv = 1 / len;
    scratchNormal[0] = impulse[0] * inv;
    scratchNormal[1] = Math.max(0.2, impulse[1] * inv);
    scratchNormal[2] = impulse[2] * inv;
    return scratchNormal;
  }

  function disposePhysicsForRun(): void {
    if (handColliderRig) {
      handColliderRig.dispose();
      handColliderRig = null;
    }
    if (ragdollPool) {
      ragdollPool.dispose();
      ragdollPool = null;
    }
    if (physicsWorld) {
      physicsWorld.dispose();
      physicsWorld = null;
    }
    cachedNavRevision = -1;
  }

  function initializePhysicsForRun(navArena: NavArenaInput, floorOffsetY: number): void {
    if (disposed || !rapierInitializedFlag) return;
    disposePhysicsForRun();

    physicsWorld = new TableWarPhysicsWorld({
      width: navArena.width,
      depth: navArena.depth,
      tableY: 0,
      floorY: floorOffsetY,
      elevated: navArena.elevated,
    });
    ragdollPool = createRagdollPool(physicsWorld, {
      maxActiveRagdolls: 10,
      maxSeveredParts: 20,
    });
    handColliderRig = createHandColliderRig(physicsWorld);
    pendingPhysicsArena = null;

    if (combatEngine) {
      physicsWorld.syncDefenseSegments(combatEngine.defenseStore.getAllSegments());
      cachedNavRevision = combatEngine.navGrid.revision;
    }
  }

  const rapierReady: Promise<boolean> = initRapier()
    .then(() => {
      rapierInitializedFlag = true;
      if (!disposed && pendingPhysicsArena && !physicsWorld) {
        initializePhysicsForRun(pendingPhysicsArena.navArena, pendingPhysicsArena.floorOffsetY);
      }
      return true;
    })
    .catch(() => false);

  function syncHudStats(snapshot?: SimSnapshot | null): void {
    if (!hudPanel || disposed) return;
    const snap = snapshot ?? combatEngine?.getSnapshot() ?? null;
    if (snap) {
      hudPanel.setStats({
        wave: snap.waveNumber,
        phase: snap.practiceMode ? 'practice' : fsm.phase,
        gold: snap.gold,
        keepHp: snap.keepHp,
        keepMaxHp: snap.keepMaxHp,
        metaSouls: profileMetaSouls,
      });
      return;
    }
    const bonuses = computeMetaBonuses(profileUpgradeLevels);
    const maxHp = BASE_KEEP_MAX_HP + bonuses.extraKeepHp;
    const gold = options.initialStartingGold ?? BASE_STARTING_GOLD + bonuses.extraStartingGold;
    hudPanel.setStats({
      wave: 1,
      phase: fsm.phase,
      gold,
      keepHp: maxHp,
      keepMaxHp: maxHp,
      metaSouls: profileMetaSouls,
    });
  }

  function syncWarChestEconomics(snapshot?: SimSnapshot | null): void {
    if (!warChestMenu || disposed) return;
    const snap = snapshot ?? combatEngine?.getSnapshot() ?? null;
    if (snap) {
      warChestMenu.setGold(snap.gold);
      warChestMenu.setUnlockedWeapons(
        snap.practiceMode
          ? ALL_PRACTICE_UNLOCK_IDS
          : [...snap.unlockedWeapons, ...profileUnlockedNodes],
      );
      warChestMenu.setPracticeMode(snap.practiceMode);
    } else {
      warChestMenu.setGold(practiceModeActive ? 9999 : INITIAL_PREP_GOLD);
      warChestMenu.setUnlockedWeapons(
        practiceModeActive ? ALL_PRACTICE_UNLOCK_IDS : ['bare_hands', ...profileUnlockedNodes],
      );
      warChestMenu.setPracticeMode(practiceModeActive);
    }
  }

  function isArenaPlacedForRender(): boolean {
    return (
      sessionManager.presenting &&
      (arenaManager.state === 'placed' || (combatEngine !== null && fsm.phase !== 'place_base'))
    );
  }

  function syncBlockouts(snapshot?: SimSnapshot | null): void {
    if (disposed) return;
    const arenaPlaced = isArenaPlacedForRender();
    if (!arenaPlaced) {
      blockouts.sync({
        arenaPlaced: false,
        keepHp: 0,
        keepMaxHp: BASE_KEEP_MAX_HP,
        enemies: [],
        defenses: [],
        portals: [],
        timeSec: combatClockSec,
      });
      lastSyncedEnemies = 0;
      lastSyncedRagdolls = 0;
      lastSyncedDecals = 0;
      return;
    }

    const snap = snapshot ?? combatEngine?.getSnapshot() ?? null;
    const wp = weaponManager.wallPlacer.state;
    if (weaponManager.activeBuildTool !== 'none' && wp.hasCursor) {
      scratchWallCursor.active = true;
      scratchWallCursor.x = wp.cursorX;
      scratchWallCursor.z = wp.cursorZ;
      if (weaponManager.activeBuildTool === 'repair_tool') {
        scratchWallCursor.mode = wp.hoveredAction === 'rebuild' ? 'rebuild' : 'repair';
        scratchWallCursor.valid = wp.hoveredSegmentId !== null;
      } else {
        scratchWallCursor.mode = 'build';
        scratchWallCursor.valid = wp.previewSegments.length === 0 || wp.allValid;
      }
    } else {
      scratchWallCursor.active = false;
    }

    const ragdolls = ragdollPool ? ragdollPool.getActiveRagdolls() : [];
    const severed = ragdollPool ? ragdollPool.getActiveSeveredParts() : [];
    const snapEnemies = snap ? snap.activeEnemies : [];
    let renderEnemies: readonly SimEnemy[] = snapEnemies;
    if (decapitatedFountains.size > 0) {
      combinedSyncEnemiesScratch.length = 0;
      for (let i = 0; i < snapEnemies.length; i += 1) {
        combinedSyncEnemiesScratch.push(snapEnemies[i]);
      }
      decapitatedFountains.forEach((entry) => {
        combinedSyncEnemiesScratch.push(entry.renderEnemy);
      });
      renderEnemies = combinedSyncEnemiesScratch;
    }

    blockouts.sync({
      arenaPlaced: true,
      keepHp: snap ? snap.keepHp : BASE_KEEP_MAX_HP,
      keepMaxHp: snap ? snap.keepMaxHp : BASE_KEEP_MAX_HP,
      keepHitFlashSec: keepHitFlashSec,
      enemies: renderEnemies,
      ragdolls,
      severedParts: severed,
      defenses: snap ? snap.defenses : [],
      portals: snap ? snap.portals : [],
      previewSegments: wp.previewSegments,
      wallCursor: scratchWallCursor.active ? scratchWallCursor : null,
      activeWeaponId: weaponManager.activeWeaponId,
      activeBuildTool: weaponManager.activeBuildTool,
      spear: weaponManager.spear.state,
      bow: weaponManager.bowArrow.bowState,
      arrows: weaponManager.bowArrow.arrows,
      handgun: weaponManager.handgun.state,
      p6WeaponPose: resolveP6WeaponPose(),
      timeSec: combatClockSec,
    });

    lastSyncedEnemies = snapEnemies.length;
    lastSyncedRagdolls = ragdolls.length;
    lastSyncedDecals = goreVfx.getActiveCounts().pools;
  }

  function resolveP6WeaponPose(): P6WeaponPose | null {
    if (weaponManager.activeBuildTool !== 'none') return null;
    const id = weaponManager.activeWeaponId;
    switch (id) {
      case 'machine_gun': {
        const st = weaponManager.machineGun.state;
        if (!st.aimActive) return null;
        return writeP6Pose(id, st.gripOrigin, st.aimDirection, st.upDirection);
      }
      case 'shotgun': {
        const st = weaponManager.shotgun.state;
        if (!st.aimActive) return null;
        return writeP6Pose(id, st.gripOrigin, st.aimDirection, st.upDirection);
      }
      case 'sword':
      case 'battle_axe': {
        const st = (id === 'sword' ? weaponManager.sword : weaponManager.battleAxe).state;
        if (!st.active) return null;
        return writeP6Pose(id, st.gripPosition, st.bladeAxis, st.upDirection);
      }
      case 'grenade': {
        const st = weaponManager.grenade.state;
        if (st.phase === 'cooldown') return null;
        return writeP6Pose(
          id,
          st.position,
          st.velocity.lengthSq() > 1e-6 ? st.velocity : UP_AXIS,
          UP_AXIS,
        );
      }
      default:
        return null;
    }
  }

  function writeP6Pose(
    modelId: P6WeaponPose['modelId'],
    position: THREE.Vector3,
    forward: THREE.Vector3,
    up?: THREE.Vector3,
  ): P6WeaponPose {
    p6PoseScratch.modelId = modelId;
    p6PoseScratch.position.copy(position);
    p6PoseScratch.forward.copy(forward);
    if (p6PoseScratch.forward.lengthSq() < 1e-8) p6PoseScratch.forward.set(0, 0, -1);
    p6PoseScratch.forward.normalize();
    if (up && up.lengthSq() > 1e-8) {
      p6PoseScratch.up.copy(up).normalize();
    } else {
      p6PoseScratch.up.copy(UP_AXIS);
    }
    return p6PoseScratch;
  }

  function startNewCombatRun(
    spec: ArenaSurfaceSpec | null,
    fallbackSurfaceKind?: 'table' | 'floor' | 'virtual',
  ): void {
    if (disposed) return;
    const resolved = specToNavArena(spec, fallbackSurfaceKind);
    activeNavArena = resolved.navArena;
    activeFloorOffsetY = resolved.floorOffsetY;
    pendingPhysicsArena = resolved;

    const runSeed = rngStreams.waves.int(1, 0x7fffffff);
    combatEngine = createCombatEngine({
      seed: runSeed,
      arena: resolved.navArena,
      seatedMode: settingsStore.getCurrent().seatedMode,
      metaUpgradeLevels: profileUpgradeLevels,
      unlockedMetaContentIds: profileUnlockedNodes,
      initialStartingGold: options.initialStartingGold,
      practiceMode: practiceModeActive,
    });

    weaponManager.reset();
    goreVfx.clear();
    magicShaders.reset();
    decapitatedFountains.clear();
    goreVfx.setArenaSurface(
      resolved.navArena.width,
      resolved.navArena.depth,
      resolved.floorOffsetY,
    );

    equippedWeapon = 'bare_hands';
    activeDefense = null;
    runRewardsAwarded = false;
    keepHitFlashSec = 0;

    if (rapierInitializedFlag) {
      initializePhysicsForRun(resolved.navArena, resolved.floorOffsetY);
    }

    const snap = combatEngine.getSnapshot();
    syncWarChestEconomics(snap);
    syncHudStats(snap);
    syncBlockouts(snap);
  }

  function refreshArenaSurfaceForRun(
    spec: ArenaSurfaceSpec | null,
    fallbackSurfaceKind?: 'table' | 'floor' | 'virtual',
  ): void {
    if (!combatEngine) {
      startNewCombatRun(spec, fallbackSurfaceKind);
      return;
    }
    const resolved = specToNavArena(spec, fallbackSurfaceKind);
    activeNavArena = resolved.navArena;
    activeFloorOffsetY = resolved.floorOffsetY;
    pendingPhysicsArena = resolved;
    goreVfx.setArenaSurface(
      resolved.navArena.width,
      resolved.navArena.depth,
      resolved.floorOffsetY,
    );
    if (rapierInitializedFlag) {
      initializePhysicsForRun(resolved.navArena, resolved.floorOffsetY);
    }
    const snap = combatEngine.getSnapshot();
    syncWarChestEconomics(snap);
    syncHudStats(snap);
    syncBlockouts(snap);
  }

  function teardownRun(): void {
    disposePhysicsForRun();
    combatEngine = null;
    activeNavArena = null;
    activeFloorOffsetY = 0;
    pendingPhysicsArena = null;
    weaponManager.reset();
    goreVfx.clear();
    magicShaders.reset();
    decapitatedFountains.clear();
    uiWeaponGraceSec = 0;
    uiTriggerReleaseLatch = false;
    prevMenuOpenForWeapons = false;
    weaponsSuppressedNow = false;
    equippedWeapon = 'bare_hands';
    activeDefense = null;
    runRewardsAwarded = false;
    keepHitFlashSec = 0;
    syncWarChestEconomics(null);
    syncHudStats(null);
    syncBlockouts(null);
  }

  function ensureEnemyRagdoll(
    enemyId: string,
    impulse: readonly [number, number, number],
    grabbed = false,
    overrideDetachedZones?: readonly SeverZone[],
  ): number | null {
    if (!ragdollPool || !combatEngine) return null;
    const existing = ragdollPool.findSlotByEnemyId(enemyId);
    if (existing !== null) return existing;
    const enemy = combatEngine.getEnemy(enemyId);
    if (!enemy) return null;
    const boneTransforms = blockouts.captureRagdollPose(enemy.id) ?? undefined;
    const slotId = ragdollPool.activateFromEnemy({
      enemyId: enemy.id,
      archetype: enemy.archetype,
      position: [enemy.x, enemy.y, enemy.z],
      yawRadians: enemy.yawRadians,
      initialImpulse: impulse,
      grabbed,
      boneTransforms,
      detachedZones: overrideDetachedZones ?? enemy.severedZones,
    });
    return slotId >= 0 ? slotId : null;
  }

  function startDecapitationFountain(
    enemy: SimEnemy,
    impulse: readonly [number, number, number],
  ): void {
    if (decapitatedFountains.has(enemy.id)) return;
    const spec = getEnemySpec(enemy.archetype);
    const heightMeters = spec.heightMeters;
    const horizLen = Math.hypot(impulse[0], impulse[2]);
    const fallDirX = horizLen > 1e-4 ? impulse[0] / horizLen : -Math.sin(enemy.yawRadians);
    const fallDirZ = horizLen > 1e-4 ? impulse[2] / horizLen : -Math.cos(enemy.yawRadians);
    const severedZones: SeverZone[] = enemy.severedZones.includes('head')
      ? [...enemy.severedZones]
      : [...enemy.severedZones, 'head'];
    const renderEnemy: SimEnemy = {
      ...enemy,
      state: 'marching',
      hp: 0,
      hitFlashSec: 0.14,
      severedZones,
    };
    decapitatedFountains.set(enemy.id, {
      enemyId: enemy.id,
      archetype: enemy.archetype,
      x: enemy.x,
      y: enemy.y,
      z: enemy.z,
      baseYaw: enemy.yawRadians,
      heightMeters,
      severedZones,
      fallDirX,
      fallDirZ,
      elapsedSec: 0,
      durationSec: DECAP_FOUNTAIN_DURATION_SEC,
      nextJetSec: 0,
      midPoolSpawned: false,
      renderEnemy,
    });
  }

  function updateDecapitatedFountains(dt: number): void {
    if (decapitatedFountains.size === 0) return;
    const completed: DecapitatedFountainState[] = [];
    decapitatedFountains.forEach((entry) => {
      entry.elapsedSec += dt;
      // Slight headless stagger sway before collapsing into a ragdoll.
      const progress = Math.min(1, entry.elapsedSec / entry.durationSec);
      entry.renderEnemy.yawRadians =
        entry.baseYaw + Math.sin(entry.elapsedSec * 14) * 0.18 * (1 - progress * 0.4);
      entry.renderEnemy.hitFlashSec = Math.max(0, entry.renderEnemy.hitFlashSec - dt);

      while (entry.elapsedSec >= entry.nextJetSec && entry.nextJetSec < entry.durationSec) {
        const phase = entry.nextJetSec * 19;
        scratchFountainDir
          .set(Math.sin(phase) * 0.22, 1.0, Math.cos(phase * 1.13) * 0.22)
          .normalize();
        const pressure = 1.45 - progress * 0.45;
        goreVfx.spawnBloodJet(
          [entry.x, entry.y + entry.heightMeters * 0.78, entry.z],
          scratchFountainDir,
          7,
          pressure,
          entry.archetype,
        );
        entry.nextJetSec += DECAP_FOUNTAIN_JET_INTERVAL_SEC;
      }

      if (!entry.midPoolSpawned && progress >= 0.45) {
        entry.midPoolSpawned = true;
        const poolY = entry.y <= -0.1 ? activeFloorOffsetY : 0;
        goreVfx.spawnBloodPool(
          entry.x,
          poolY,
          entry.z,
          entry.archetype === 'troll_brute' ? 0.11 : 0.07,
          entry.archetype,
        );
      }

      if (entry.elapsedSec >= entry.durationSec) {
        completed.push(entry);
      }
    });

    for (let i = 0; i < completed.length; i += 1) {
      const entry = completed[i];
      decapitatedFountains.delete(entry.enemyId);
      if (ragdollPool && ragdollPool.findSlotByEnemyId(entry.enemyId) === null) {
        const boneTransforms = blockouts.captureRagdollPose(entry.enemyId) ?? undefined;
        ragdollPool.activateFromEnemy({
          enemyId: entry.enemyId,
          archetype: entry.archetype,
          position: [entry.x, entry.y, entry.z],
          yawRadians: entry.renderEnemy.yawRadians,
          initialImpulse: [entry.fallDirX * 0.55, 0.15, entry.fallDirZ * 0.55],
          grabbed: false,
          boneTransforms,
          detachedZones: entry.severedZones,
        });
      }
    }
  }

  function handleGameOver(
    waveReached: number,
    score: number,
    kills: number,
    dismemberments: number,
    metaSoulsEarned: number,
  ): void {
    if (fsm.canTransition('game_over')) {
      fsm.transition('game_over');
    }
    if (!runRewardsAwarded) {
      runRewardsAwarded = true;
      const mode = sessionManager.activeMode === 'vr' ? 'vr' : 'mr';
      void db
        .awardRunRewards({
          wave: waveReached,
          score,
          kills,
          dismemberments,
          metaSoulsEarned,
          mode,
        })
        .then((res) => {
          if (disposed) return;
          profileMetaSouls = res.profile.metaSouls;
          profileUnlockedNodes = [...res.profile.unlockedNodes];
          profileUpgradeLevels = { ...res.profile.upgradeLevels };
          syncWarChestEconomics();
          syncHudStats();
        })
        .catch(() => {});
    }
  }

  function processSimEvents(
    events: readonly SimEvent[],
    overrideHitPosition?: readonly [number, number, number],
  ): void {
    if (!combatEngine || events.length === 0) return;

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const category = simEventFxCategory(ev);
      const p6Moment =
        ev.type === 'defense_event'
          ? defenseP6Moment(
              ev.event.type === 'segment_placed'
                ? ev.event.segment.defenseId
                : (combatEngine.defenseStore.getSegment(ev.event.segmentId)?.defenseId ?? ''),
            )
          : simEventP6Moment(ev);
      const playbackBefore = spatialAudio.playbackCount();
      singleSimEvent[0] = ev;
      audioBridge.handleSimEvents(singleSimEvent);
      if (category) countAudio(category, playbackBefore);
      countP6(p6Moment, playbackBefore, false);
      switch (ev.type) {
        case 'trap_triggered': {
          const enemy = combatEngine.getEnemy(ev.enemyId);
          scratchNormalVec.set(0, 1, 0);
          countP6(
            p6Moment,
            spatialAudio.playbackCount(),
            goreVfx.spawnBloodJet(
              [ev.x, 0.02, ev.z],
              scratchNormalVec,
              ev.defenseId === 'spike_trap' ? 8 : 4,
              ev.defenseId === 'spike_trap' ? 1 : 0.7,
              enemy?.archetype ?? null,
            ),
          );
          break;
        }
        case 'turret_fired': {
          const turret = combatEngine.defenseStore.getSegment(ev.turretSegmentId);
          const muzzleY = turret ? turret.heightMeters * 0.8 : 0.06;
          const target = combatEngine.getEnemy(ev.targetEnemyId);
          const targetY = target
            ? target.y + getEnemySpec(target.archetype).heightMeters * 0.5
            : 0.05;
          countP6(
            p6Moment,
            spatialAudio.playbackCount(),
            goreVfx.spawnWeaponEffect({
              kind: 'arrow_trail',
              from: [ev.x, muzzleY, ev.z],
              to: [ev.targetX, targetY, ev.targetZ],
            }),
          );
          break;
        }
        case 'wave_started': {
          if (fsm.canTransition('wave')) {
            fsm.transition('wave');
          }
          perfRecorder.mark('wave-start', String(ev.waveNumber));
          const portals = combatEngine.getSnapshot().portals;
          let surged = 0;
          for (let p = 0; p < portals.length; p += 1) {
            const portal = portals[p];
            surged += goreVfx.spawnWeaponEffect({
              kind: 'rift_surge',
              origin: [portal.x, portal.y + 0.17, portal.z],
              strength: ev.isBossWave ? 1.6 : 1,
            });
          }
          if (portals.length > 0) blockouts.triggerPortalSurge(ev.isBossWave ? 1 : 0.6);
          countVfx('wave_start', surged);
          break;
        }
        case 'wave_completed': {
          if (fsm.canTransition('intermission')) {
            fsm.transition('intermission');
          }
          perfRecorder.mark('wave-complete', String(ev.waveNumber));
          break;
        }
        case 'enemy_damaged': {
          const origin: readonly [number, number, number] = overrideHitPosition ?? [
            ev.x,
            ev.y + 0.07,
            ev.z,
          ];
          const enemy = combatEngine.getEnemy(ev.enemyId);
          countVfx(
            'blood_splat',
            goreVfx.spawnBloodJet(
              origin,
              normalFromImpulse(ev.impulse),
              6,
              0.9,
              enemy?.archetype ?? null,
            ),
          );
          if (enemy && enemy.state === 'ragdoll_stunned') {
            ensureEnemyRagdoll(ev.enemyId, ev.impulse, false);
          }
          break;
        }
        case 'enemy_dismembered': {
          const enemy = combatEngine.getEnemy(ev.enemyId);
          const archetype = enemy?.archetype ?? null;
          const existingSlot = ragdollPool ? ragdollPool.findSlotByEnemyId(ev.enemyId) : null;
          let spawned = 0;
          if (ev.zone === 'head' && ragdollPool && enemy && existingSlot === null) {
            // Pop the head cleanly upward into the air and hold the headless body upright for a
            // pressurized neck blood fountain before it tips over into a headless ragdoll.
            const headPopImpulse: readonly [number, number, number] = [
              ev.impulse[0] * 0.22,
              Math.max(2.6, Math.abs(ev.impulse[1]) + 2.0),
              ev.impulse[2] * 0.22,
            ];
            const sevRes = ragdollPool.spawnDetachedLimb(
              ev.enemyId,
              enemy.archetype,
              'head',
              [enemy.x, enemy.y, enemy.z],
              enemy.yawRadians,
              headPopImpulse,
            );
            const neckHeight = getEnemySpec(enemy.archetype).heightMeters * 0.78;
            scratchFountainDir.set(0, 1, 0);
            spawned = goreVfx.spawnDismembermentBurst(
              sevRes.severed ? sevRes.seamPosition : [enemy.x, enemy.y + neckHeight, enemy.z],
              scratchFountainDir,
              { archetype, intensity: 1.65, droplets: 26 },
            );
            startDecapitationFountain(enemy, ev.impulse);
          } else if (
            ragdollPool &&
            enemy &&
            enemy.state !== 'dead' &&
            enemy.hp > 0 &&
            existingSlot === null
          ) {
            // Keep living enemies marching/fighting with bleeding stumps while launching the
            // severed limb as a physical tumbling body.
            const sevRes = ragdollPool.spawnDetachedLimb(
              ev.enemyId,
              enemy.archetype,
              ev.zone,
              [enemy.x, enemy.y, enemy.z],
              enemy.yawRadians,
              ev.impulse,
            );
            spawned = sevRes.severed
              ? goreVfx.spawnDismembermentBurst(sevRes.seamPosition, sevRes.seamNormal, {
                  archetype,
                  intensity: 1.35,
                })
              : goreVfx.spawnDismembermentBurst(
                  [ev.x, ev.y + 0.08, ev.z],
                  normalFromImpulse(ev.impulse),
                  { archetype, intensity: 1.2, droplets: 24 },
                );
          } else {
            const slotId = ensureEnemyRagdoll(ev.enemyId, ev.impulse, false);
            if (slotId !== null && ragdollPool) {
              const sevRes = ragdollPool.severLimb(slotId, ev.zone, ev.impulse);
              spawned = sevRes.severed
                ? goreVfx.spawnDismembermentBurst(sevRes.seamPosition, sevRes.seamNormal, {
                    archetype,
                    intensity: 1.35,
                  })
                : goreVfx.spawnDismembermentBurst(
                    [ev.x, ev.y + 0.08, ev.z],
                    normalFromImpulse(ev.impulse),
                    { archetype, intensity: 1.2, droplets: 24 },
                  );
            } else {
              spawned = goreVfx.spawnDismembermentBurst(
                [ev.x, ev.y + 0.08, ev.z],
                normalFromImpulse(ev.impulse),
                { archetype, intensity: 1.3 },
              );
            }
          }
          countVfx('limb_severed', spawned);
          break;
        }
        case 'enemy_killed': {
          const hasDecapFountain = decapitatedFountains.has(ev.enemyId);
          if (ev.weaponId !== 'edge_throw' && !hasDecapFountain) {
            ensureEnemyRagdoll(ev.enemyId, ev.impulse, false, ev.severedZones);
          }
          const jet = goreVfx.spawnBloodJet(
            [ev.x, Math.max(activeFloorOffsetY + 0.02, ev.y + 0.06), ev.z],
            hasDecapFountain ? UP_AXIS : normalFromImpulse(ev.impulse),
            14,
            hasDecapFountain ? 1.45 : 1.2,
            ev.archetype,
          );
          const poolY = ev.y <= -0.1 ? activeFloorOffsetY : 0;
          const pooled = goreVfx.spawnBloodPool(
            ev.x,
            poolY,
            ev.z,
            ev.archetype === 'troll_brute' ? 0.095 : 0.055,
            ev.archetype,
          );
          countVfx('blood_splat', jet > 0 || pooled);
          break;
        }
        case 'sapper_exploded': {
          lighting.flash('keg_explosion', ev.x, ev.y + 0.08, ev.z);
          countVfx(
            'sapper_explode',
            goreVfx.spawnSapperExplosion([ev.x, ev.y + 0.06, ev.z], ev.playerThrown ? 1.3 : 1),
          );
          if (physicsWorld) {
            physicsWorld.syncDefenseSegments(combatEngine.defenseStore.getAllSegments());
          }
          break;
        }
        case 'defense_event': {
          spawnDefenseEventVfx(ev.event);
          if (
            physicsWorld &&
            (ev.event.type === 'segment_placed' ||
              ev.event.type === 'segment_breached' ||
              ev.event.type === 'segment_rebuilt')
          ) {
            physicsWorld.syncDefenseSegments(combatEngine.defenseStore.getAllSegments());
            cachedNavRevision = combatEngine.navGrid.revision;
          }
          break;
        }
        case 'keep_damaged': {
          keepHitFlashSec = 0.2;
          const source = combatEngine.getEnemy(ev.sourceEnemyId);
          const towardX = source ? source.x * 0.5 : 0;
          const towardZ = source ? source.z * 0.5 : 0;
          countVfx(
            'keep_hit',
            goreVfx.spawnDustPuff(
              towardX,
              0.09,
              towardZ,
              Math.min(2, 0.6 + ev.damage / 20),
              'stone',
            ),
          );
          break;
        }
        case 'enemy_spawned': {
          if (ev.channel === 'portal') {
            blockouts.triggerPortalSurge(1);
            lighting.flash('portal_surge', ev.x, ev.y + 0.17, ev.z, 0.8);
            goreVfx.spawnWeaponEffect({
              kind: 'rift_surge',
              origin: [ev.x, ev.y + 0.17, ev.z],
              strength: 0.7,
            });
          }
          break;
        }
        case 'weapon_unlocked': {
          syncWarChestEconomics();
          break;
        }
        case 'game_over': {
          let spawned = goreVfx.spawnSapperExplosion([0, 0.12, 0], 1.6);
          spawned += goreVfx.spawnDustPuff(0, 0.05, 0, 2, 'stone');
          lighting.flash('keg_explosion', 0, 0.2, 0, 1);
          countVfx('game_over', spawned);
          handleGameOver(ev.waveReached, ev.score, ev.kills, ev.dismemberments, ev.metaSoulsEarned);
          break;
        }
      }
    }
  }

  function spawnDefenseEventVfx(def: DefenseEvent): void {
    switch (def.type) {
      case 'segment_damaged': {
        const seg = combatEngine?.defenseStore.getSegment(def.segmentId);
        if (!seg) return;
        const moment = defenseP6Moment(seg.defenseId);
        let spawned: number;
        if (seg.defenseId === 'stone_wall') {
          spawned = goreVfx.spawnDustPuff(
            seg.centerX,
            seg.heightMeters * 0.6,
            seg.centerZ,
            Math.min(1.8, 0.7 + def.damage / 40),
            'stone',
          );
        } else {
          scratchNormalVec.set(Math.sin(seg.yawRadians), 0.6, Math.cos(seg.yawRadians));
          spawned = goreVfx.spawnWoodSplinters(
            [seg.centerX, seg.heightMeters * 0.6, seg.centerZ],
            scratchNormalVec,
            {
              count: Math.max(6, Math.min(18, Math.round(def.damage * 0.8))),
            },
          );
        }
        countVfx('wall_damaged', spawned);
        countP6(moment, spatialAudio.playbackCount(), spawned);
        return;
      }
      case 'segment_breached': {
        const seg = combatEngine?.defenseStore.getSegment(def.segmentId);
        const height = seg ? seg.heightMeters : 0.12;
        const stone = seg?.defenseId === 'stone_wall';
        scratchNormalVec.set(0, 1, 0);
        let spawned = stone
          ? goreVfx.spawnDustPuff(def.x, height * 0.5, def.z, 2, 'stone')
          : goreVfx.spawnWoodSplinters([def.x, height * 0.5, def.z], scratchNormalVec, {
              breach: true,
            });
        spawned += goreVfx.spawnDustPuff(def.x, 0.02, def.z, 1.6, stone ? 'stone' : 'wood');
        countVfx('wall_breached', spawned);
        countP6(seg ? defenseP6Moment(seg.defenseId) : null, spatialAudio.playbackCount(), spawned);
        return;
      }
      case 'segment_repaired':
      case 'segment_rebuilt': {
        const seg = combatEngine?.defenseStore.getSegment(def.segmentId);
        if (!seg) return;
        countVfx(
          'wall_repaired',
          goreVfx.spawnDustPuff(
            seg.centerX,
            seg.heightMeters,
            seg.centerZ,
            0.8,
            seg.defenseId === 'stone_wall' ? 'stone' : 'wood',
          ),
        );
        return;
      }
      default:
        return;
    }
  }

  function trySeverRagdollLimbByRay(
    origin: readonly [number, number, number],
    direction: readonly [number, number, number],
    maxRange: number,
    impulseMag: number,
  ): void {
    if (!ragdollPool) return;
    const len = Math.hypot(direction[0], direction[1], direction[2]);
    if (len < 1e-6) return;
    const dx = direction[0] / len;
    const dy = direction[1] / len;
    const dz = direction[2] / len;

    const ragdolls = ragdollPool.getActiveRagdolls();
    let bestSlot = -1;
    let bestPart: (typeof SEVERABLE_JOINT_NAMES)[number] | null = null;
    let bestArch: SimSnapshot['activeEnemies'][number]['archetype'] | null = null;
    let bestT = maxRange;

    for (let i = 0; i < ragdolls.length; i += 1) {
      const rag = ragdolls[i];
      const hitRadius = Math.max(0.026, getEnemySpec(rag.archetype).heightMeters * 0.22);
      const hitRadSq = hitRadius * hitRadius;
      for (let j = 0; j < SEVERABLE_JOINT_NAMES.length; j += 1) {
        const part = SEVERABLE_JOINT_NAMES[j];
        const pose = rag.parts[part];
        if (pose.detached) continue;
        const rx = pose.x - origin[0];
        const ry = pose.y - origin[1];
        const rz = pose.z - origin[2];
        const t = rx * dx + ry * dy + rz * dz;
        if (t < 0.02 || t >= bestT) continue;
        const px = rx - dx * t;
        const py = ry - dy * t;
        const pz = rz - dz * t;
        if (px * px + py * py + pz * pz <= hitRadSq) {
          bestT = t;
          bestSlot = rag.slotId;
          bestPart = part;
          bestArch = rag.archetype;
        }
      }
    }

    if (bestSlot >= 0 && bestPart) {
      const imp: readonly [number, number, number] = [
        dx * impulseMag,
        Math.max(1.2, dy * impulseMag + 0.8),
        dz * impulseMag,
      ];
      const sevRes = ragdollPool.severLimb(bestSlot, bestPart, imp);
      if (sevRes.severed) {
        goreVfx.spawnDismembermentBurst(sevRes.seamPosition, sevRes.seamNormal, {
          archetype: bestArch,
          intensity: 1.3,
        });
        scratchAudioWorldPos
          .set(sevRes.seamPosition[0], sevRes.seamPosition[1], sevRes.seamPosition[2])
          .applyMatrix4(arenaManager.arenaRoot.matrixWorld);
        spatialAudio.playSfx('limb-sever-01', {
          position: {
            x: scratchAudioWorldPos.x,
            y: scratchAudioWorldPos.y,
            z: scratchAudioWorldPos.z,
          },
        });
      }
    }
  }

  function trySeverRagdollLimbBySegment(
    start: readonly [number, number, number],
    end: readonly [number, number, number],
    impulseMag: number,
  ): void {
    if (!ragdollPool) return;
    const abx = end[0] - start[0];
    const aby = end[1] - start[1];
    const abz = end[2] - start[2];
    const abLenSq = abx * abx + aby * aby + abz * abz;
    if (abLenSq < 1e-8) return;

    const ragdolls = ragdollPool.getActiveRagdolls();
    let severedCount = 0;
    for (let i = 0; i < ragdolls.length && severedCount < 2; i += 1) {
      const rag = ragdolls[i];
      const hitRadius = Math.max(0.038, getEnemySpec(rag.archetype).heightMeters * 0.25);
      const hitRadSq = hitRadius * hitRadius;
      for (let j = 0; j < SEVERABLE_JOINT_NAMES.length && severedCount < 2; j += 1) {
        const part = SEVERABLE_JOINT_NAMES[j];
        const pose = rag.parts[part];
        if (pose.detached) continue;
        const apx = pose.x - start[0];
        const apy = pose.y - start[1];
        const apz = pose.z - start[2];
        const t = Math.min(1, Math.max(0, (apx * abx + apy * aby + apz * abz) / abLenSq));
        const cx = start[0] + abx * t;
        const cy = start[1] + aby * t;
        const cz = start[2] + abz * t;
        const distSq = (pose.x - cx) ** 2 + (pose.y - cy) ** 2 + (pose.z - cz) ** 2;
        if (distSq <= hitRadSq) {
          const sevRes = ragdollPool.severLimb(rag.slotId, part, [
            0,
            Math.max(1.6, impulseMag * 0.6),
            0,
          ]);
          if (sevRes.severed) {
            severedCount += 1;
            goreVfx.spawnDismembermentBurst(sevRes.seamPosition, sevRes.seamNormal, {
              archetype: rag.archetype,
              intensity: 1.3,
            });
            scratchAudioWorldPos
              .set(sevRes.seamPosition[0], sevRes.seamPosition[1], sevRes.seamPosition[2])
              .applyMatrix4(arenaManager.arenaRoot.matrixWorld);
            spatialAudio.playSfx('limb-sever-01', {
              position: {
                x: scratchAudioWorldPos.x,
                y: scratchAudioWorldPos.y,
                z: scratchAudioWorldPos.z,
              },
            });
          }
        }
      }
    }
  }

  function processWeaponEvents(events: readonly WeaponCombatEvent[]): void {
    if (!combatEngine || events.length === 0) return;

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const category = weaponEventFxCategory(ev);
      const p6Moment = weaponEventP6Moment(ev);
      const playbackBefore = spatialAudio.playbackCount();
      singleWeaponEvent[0] = ev;
      audioBridge.handleWeaponEvents(singleWeaponEvent);
      if (category) countAudio(category, playbackBefore);
      countP6(p6Moment, playbackBefore, false);
      switch (ev.type) {
        case 'machine_gun_fire': {
          const mx = ev.origin[0] + ev.direction[0] * MUZZLE_OFFSET_METERS;
          const my = ev.origin[1] + ev.direction[1] * MUZZLE_OFFSET_METERS;
          const mz = ev.origin[2] + ev.direction[2] * MUZZLE_OFFSET_METERS;
          lighting.flash('muzzle_flash', mx, my, mz, 0.7);
          let spawned = goreVfx.spawnWeaponEffect({
            kind: 'muzzle_flash',
            origin: [mx, my, mz],
            direction: ev.direction,
          });
          spawned += goreVfx.spawnWeaponEffect({
            kind: 'arrow_trail',
            from: [mx, my, mz],
            to: [
              mx + ev.direction[0] * 0.35,
              my + ev.direction[1] * 0.35,
              mz + ev.direction[2] * 0.35,
            ],
          });
          countVfx('weapon_fire', spawned);
          countP6(p6Moment, spatialAudio.playbackCount(), spawned);
          trySeverRagdollLimbByRay(ev.origin, ev.direction, 5.0, 2.2);
          break;
        }
        case 'shotgun_blast': {
          const mx = ev.origin[0] + ev.direction[0] * MUZZLE_OFFSET_METERS;
          const my = ev.origin[1] + ev.direction[1] * MUZZLE_OFFSET_METERS;
          const mz = ev.origin[2] + ev.direction[2] * MUZZLE_OFFSET_METERS;
          lighting.flash('muzzle_flash', mx, my, mz, 1.4);
          const spawned = goreVfx.spawnWeaponEffect({
            kind: 'muzzle_flash',
            origin: [mx, my, mz],
            direction: ev.direction,
          });
          countVfx('weapon_fire', spawned);
          countP6(p6Moment, spatialAudio.playbackCount(), spawned);
          trySeverRagdollLimbByRay(ev.origin, ev.direction, 2.2, 4.0);
          break;
        }
        case 'blade_swing': {
          countP6(
            p6Moment,
            spatialAudio.playbackCount(),
            goreVfx.spawnWeaponEffect({
              kind: 'arrow_trail',
              from: ev.tipPosition,
              to: [ev.tipPosition[0], ev.tipPosition[1] + 0.01, ev.tipPosition[2]],
            }),
          );
          const bladeState =
            ev.weaponId === 'sword' ? weaponManager.sword.state : weaponManager.battleAxe.state;
          trySeverRagdollLimbBySegment(
            [bladeState.edgeStart.x, bladeState.edgeStart.y, bladeState.edgeStart.z],
            [bladeState.edgeTip.x, bladeState.edgeTip.y, bladeState.edgeTip.z],
            3.0,
          );
          break;
        }
        case 'grenade_ignite': {
          countP6(
            p6Moment,
            spatialAudio.playbackCount(),
            goreVfx.spawnDustPuff(ev.position[0], ev.position[1], ev.position[2], 0.3, 'stone'),
          );
          break;
        }
        case 'grenade_detonate': {
          lighting.flash(
            'keg_explosion',
            ev.position[0],
            ev.position[1] + 0.04,
            ev.position[2],
            1.2,
          );
          magicShaders.spawnGrenadeBlast(ev.position, ev.radiusMeters);
          const spawned = goreVfx.spawnSapperExplosion(ev.position, 1.1);
          countP6(p6Moment, spatialAudio.playbackCount(), spawned + 1);
          break;
        }
        case 'grab_start': {
          const res = combatEngine.setEnemyGrabbed(ev.enemyId, true);
          if (res.ok) {
            ensureEnemyRagdoll(ev.enemyId, [0, 0, 0], true);
          }
          const grabbed = combatEngine.getEnemy(ev.enemyId);
          if (grabbed) {
            countVfx('enemy_grabbed', goreVfx.spawnDustPuff(grabbed.x, grabbed.y, grabbed.z, 0.5));
          }
          break;
        }
        case 'grab_hold': {
          if (ragdollPool) {
            const slotId = ragdollPool.findSlotByEnemyId(ev.enemyId);
            if (slotId !== null) {
              ragdollPool.setGrabAnchor(slotId, ev.position, ev.quaternion);
              const snap = ragdollPool.getRagdollSlot(slotId);
              if (snap) {
                combatEngine.setEnemyPose(
                  ev.enemyId,
                  snap.parts.torso.x,
                  snap.parts.torso.y,
                  snap.parts.torso.z,
                );
              }
            } else {
              combatEngine.setEnemyPose(ev.enemyId, ev.position[0], ev.position[1], ev.position[2]);
            }
          } else {
            combatEngine.setEnemyPose(ev.enemyId, ev.position[0], ev.position[1], ev.position[2]);
          }
          break;
        }
        case 'grab_release': {
          combatEngine.releaseEnemyThrow(
            ev.enemyId,
            ev.throwVelocity[0],
            ev.throwVelocity[1],
            ev.throwVelocity[2],
          );
          if (ragdollPool) {
            const slotId = ragdollPool.findSlotByEnemyId(ev.enemyId);
            if (slotId !== null) {
              ragdollPool.releaseGrab(slotId, ev.throwVelocity, ev.angularVelocity);
            }
          }
          const thrown = combatEngine.getEnemy(ev.enemyId);
          if (thrown) {
            const speed = Math.hypot(ev.throwVelocity[0], ev.throwVelocity[1], ev.throwVelocity[2]);
            countVfx(
              'enemy_thrown',
              goreVfx.spawnDustPuff(thrown.x, thrown.y, thrown.z, Math.min(1.6, 0.5 + speed * 0.2)),
            );
          }
          break;
        }
        case 'fist_smash_impact': {
          countVfx(
            'fist_smash',
            goreVfx.spawnFistSmashRing(
              ev.position[0],
              Math.max(0, ev.position[1] - 0.06),
              ev.position[2],
              Math.min(2, 0.6 + ev.speed * 0.25),
            ),
          );
          break;
        }
        case 'spear_throw': {
          const len = Math.hypot(ev.velocity[0], ev.velocity[1], ev.velocity[2]) || 1;
          countVfx(
            'weapon_fire',
            goreVfx.spawnWeaponEffect({
              kind: 'arrow_trail',
              from: ev.position,
              to: [
                ev.position[0] + (ev.velocity[0] / len) * 0.12,
                ev.position[1] + (ev.velocity[1] / len) * 0.12,
                ev.position[2] + (ev.velocity[2] / len) * 0.12,
              ],
            }),
          );
          break;
        }
        case 'spear_recall': {
          goreVfx.spawnWeaponEffect({ kind: 'spear_recall', origin: ev.fromPosition });
          break;
        }
        case 'arrow_release': {
          const len = Math.hypot(ev.velocity[0], ev.velocity[1], ev.velocity[2]) || 1;
          countVfx(
            'weapon_fire',
            goreVfx.spawnWeaponEffect({
              kind: 'arrow_trail',
              from: ev.origin,
              to: [
                ev.origin[0] + (ev.velocity[0] / len) * 0.16,
                ev.origin[1] + (ev.velocity[1] / len) * 0.16,
                ev.origin[2] + (ev.velocity[2] / len) * 0.16,
              ],
            }),
          );
          break;
        }
        case 'arrow_stick': {
          if (ev.targetKind === 'enemy') {
            const target = ev.targetId ? combatEngine.getEnemy(ev.targetId) : undefined;
            goreVfx.spawnWeaponEffect({
              kind: 'arrow_impact',
              origin: ev.position,
              normal: [-ev.direction[0], -ev.direction[1], -ev.direction[2]],
              archetype: target?.archetype ?? null,
            });
          }
          break;
        }
        case 'impale_start': {
          goreVfx.spawnWeaponEffect({
            kind: 'spear_impale',
            origin: ev.position,
            normal: [0, 1, 0],
            archetype: combatEngine.getEnemy(ev.enemyId)?.archetype ?? null,
          });
          combatEngine.setEnemyGrabbed(ev.enemyId, true);
          const slotId = ensureEnemyRagdoll(ev.enemyId, [0, 0, 0], true);
          if (slotId !== null && ragdollPool) {
            ragdollPool.setGrabAnchor(slotId, ev.position);
          }
          break;
        }
        case 'impale_hold': {
          if (ragdollPool) {
            const slotId = ragdollPool.findSlotByEnemyId(ev.enemyId);
            if (slotId !== null) {
              ragdollPool.setGrabAnchor(slotId, ev.position, ev.quaternion);
            }
          }
          combatEngine.setEnemyPose(ev.enemyId, ev.position[0], ev.position[1], ev.position[2]);
          break;
        }
        case 'impale_launch': {
          combatEngine.releaseEnemyThrow(
            ev.enemyId,
            ev.velocity[0],
            ev.velocity[1],
            ev.velocity[2],
          );
          if (ragdollPool) {
            const slotId = ragdollPool.findSlotByEnemyId(ev.enemyId);
            if (slotId !== null) {
              ragdollPool.releaseGrab(slotId, ev.velocity, [1.5, 0.5, -1.5]);
            }
          }
          break;
        }
        case 'hit': {
          // A hit on a Frost-Nova-frozen enemy shatters it: the shatter damage replaces the hit.
          const shatter = weaponManager.darkMagic.tryShatter(
            ev.enemyId,
            ev.weaponId === 'bare_hands' ? 'fist' : 'weapon',
            ev.damage,
          );
          if (shatter) {
            applyShatter(shatter, ev.weaponId, ev.impulse);
            break;
          }
          const hitRes = combatEngine.applyHit({
            enemyId: ev.enemyId,
            zone: ev.zone,
            damage: ev.damage,
            impulse: ev.impulse,
            weaponId: ev.weaponId,
            isCrit: ev.isCrit,
          });
          processSimEvents(hitRes.events, ev.hitPosition);
          if (p6Moment) {
            countP6(p6Moment, spatialAudio.playbackCount(), hitRes.events.length);
          }
          break;
        }
        case 'commit_defense_polyline': {
          const res = combatEngine.placeDefensePolyline(ev.defenseId, ev.points);
          processSimEvents(res.events);
          break;
        }
        case 'repair_segment': {
          const res = combatEngine.repairDefenseSegment(ev.segmentId);
          processSimEvents(res.events);
          break;
        }
        case 'rebuild_segment': {
          const res = combatEngine.rebuildDefenseSegment(ev.segmentId);
          processSimEvents(res.events);
          break;
        }
        case 'haptic': {
          inputRig.pulse(ev.hand, ev.preset);
          break;
        }
        case 'p6_reload_start':
        case 'p6_reload_complete':
        case 'machine_gun_overheat':
        case 'grenade_throw':
          break;
        case 'handgun_fire': {
          lighting.flash(
            'muzzle_flash',
            ev.origin[0] + ev.direction[0] * 0.03,
            ev.origin[1] + ev.direction[1] * 0.03,
            ev.origin[2] + ev.direction[2] * 0.03,
          );
          countVfx(
            'weapon_fire',
            goreVfx.spawnWeaponEffect({
              kind: 'muzzle_flash',
              origin: [
                ev.origin[0] + ev.direction[0] * 0.03,
                ev.origin[1] + ev.direction[1] * 0.03,
                ev.origin[2] + ev.direction[2] * 0.03,
              ],
              direction: ev.direction,
            }),
          );
          trySeverRagdollLimbByRay(ev.origin, ev.direction, 6.0, 3.2);
          break;
        }
      }
    }
  }

  function applyShatter(
    shatter: Extract<DarkMagicEvent, { type: 'enemy_shatter' }>,
    weaponId: string,
    impulse: readonly [number, number, number],
  ): void {
    if (!combatEngine) return;
    const playbackBefore = spatialAudio.playbackCount();
    singleDarkMagicEvent[0] = shatter;
    audioBridge.handleDarkMagicEvents(singleDarkMagicEvent);
    combatEngine.releaseEnemyHold(shatter.enemyId);
    magicShaders.spawnFrostShatter(shatter.position, shatter.chunkCount, shatter.chunkSpeed);
    countP6('frost_shatter', playbackBefore, 1);
    const hitRes = combatEngine.applyHit({
      enemyId: shatter.enemyId,
      zone: 'torso',
      damage: shatter.damage,
      impulse,
      weaponId,
    });
    processSimEvents(hitRes.events, shatter.position);
  }

  function processDarkMagicEvents(events: readonly DarkMagicEvent[]): void {
    if (!combatEngine || events.length === 0) return;
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev.type === 'enemy_shatter') {
        applyShatter(ev, 'dark_magic', [0, 1.2, 0]);
        continue;
      }
      const moment = darkMagicEventP6Moment(ev);
      const playbackBefore = spatialAudio.playbackCount();
      singleDarkMagicEvent[0] = ev;
      audioBridge.handleDarkMagicEvents(singleDarkMagicEvent);
      switch (ev.type) {
        case 'fireball_explode': {
          magicShaders.clearFireballOrb(ev.projectileId);
          magicShaders.spawnFireballExplosion(ev.position, ev.radius);
          lighting.flash('keg_explosion', ev.position[0], ev.position[1], ev.position[2], 0.9);
          countP6(moment, playbackBefore, 1);
          break;
        }
        case 'chain_lightning': {
          chainPoints.length = 0;
          chainPoints.push(ev.origin);
          for (let t = 0; t < ev.targetIds.length; t += 1) {
            const enemy = combatEngine.getEnemy(ev.targetIds[t]);
            if (!enemy) continue;
            chainPoints.push([
              enemy.x,
              enemy.y + getEnemySpec(enemy.archetype).heightMeters * 0.6,
              enemy.z,
            ]);
          }
          if (chainPoints.length >= 2) magicShaders.spawnChainLightning(chainPoints);
          lighting.flash('portal_surge', ev.origin[0], ev.origin[1], ev.origin[2], 0.6);
          countP6(moment, playbackBefore, chainPoints.length >= 2);
          break;
        }
        case 'frost_nova': {
          magicShaders.spawnFrostNova(ev.position, ev.radius);
          for (let f = 0; f < ev.frozenIds.length; f += 1) {
            combatEngine.holdEnemy(ev.frozenIds[f], ev.durationSec);
          }
          countP6(moment, playbackBefore, 1);
          break;
        }
        case 'enemy_thaw': {
          combatEngine.releaseEnemyHold(ev.enemyId);
          break;
        }
        case 'spell_hit': {
          const hitRes = combatEngine.applyHit({
            enemyId: ev.enemyId,
            zone: ev.zone,
            damage: ev.damage,
            impulse: ev.impulse,
            weaponId: ev.weaponId,
          });
          processSimEvents(hitRes.events, ev.hitPosition);
          if (ev.stunSec > 0) combatEngine.holdEnemy(ev.enemyId, ev.stunSec);
          countP6(moment, playbackBefore, hitRes.events.length);
          break;
        }
        case 'fireball_launch':
        case 'spell_charge_cancel':
          for (let h = 0; h < HAND_SIDES.length; h += 1) {
            magicShaders.clearFireballOrb(handOrbId(HAND_SIDES[h]));
          }
          break;
        case 'haptic':
          inputRig.pulse(ev.hand, ev.preset);
          break;
        default:
          break;
      }
    }
  }

  function syncMagicOrbs(localInput?: InputRigState): void {
    const magic = weaponManager.darkMagic;
    const magicEquipped =
      weaponManager.activeWeaponId === 'dark_magic' && weaponManager.activeBuildTool === 'none';
    for (let h = 0; h < HAND_SIDES.length; h += 1) {
      const side = HAND_SIDES[h];
      const hold = magic.getFireball(side);
      if (magicEquipped && hold.phase !== 'idle') {
        magicShaders.syncFireballOrb(
          handOrbId(side),
          hold.position,
          0.016 + 0.02 * hold.chargeProgress,
          hold.chargeProgress,
          false,
        );
      } else if (
        magicEquipped &&
        localInput &&
        side === localInput.dominantHand &&
        localInput[side].tracked &&
        localInput[side].gesture.tracked
      ) {
        // Show a persistent glowing arcane orb hovering cleanly in front of the dominant hand
        // whenever Dark Magic is equipped so the player clearly sees magic is active.
        const g = localInput[side].gesture;
        scratchMagicIdlePos
          .copy(g.wristPosition)
          .addScaledVector(g.aimDirection, 0.07)
          .add(new THREE.Vector3(0, 0.035, 0));
        magicShaders.syncFireballOrb(handOrbId(side), scratchMagicIdlePos, 0.022, 0.35, false);
      } else {
        magicShaders.clearFireballOrb(handOrbId(side));
      }
    }
    const projectiles = magic.projectiles;
    for (let i = 0; i < projectiles.length; i += 1) {
      const p = projectiles[i];
      if (p.active) {
        magicShaders.syncFireballOrb(p.id, p.position, 0.028, 1, true);
      } else {
        magicShaders.clearFireballOrb(p.id);
      }
    }
  }

  function updateWeaponAimGuides(localInput: InputRigState, snap: SimSnapshot): void {
    weaponAimLine.visible = false;
    weaponAimDot.visible = false;
    weaponArcLine.visible = false;

    if (
      !isArenaPlacedForRender() ||
      weaponManager.activeBuildTool !== 'none' ||
      weaponsSuppressedNow ||
      (warChestMenu?.isOpen ?? false)
    ) {
      return;
    }

    const domFrame = localInput[localInput.dominantHand];
    const domTracked = domFrame.tracked && domFrame.gesture.tracked;
    const weaponId = weaponManager.activeWeaponId;

    scratchAimEnemies.length = 0;
    for (let i = 0; i < snap.activeEnemies.length; i += 1) {
      const e = snap.activeEnemies[i];
      if (e.state !== 'dead') scratchAimEnemies.push(e);
    }

    const showStraightAim = (
      origin: THREE.Vector3,
      dir: THREE.Vector3,
      maxDist: number,
      colorHex: number,
    ): void => {
      if (dir.lengthSq() < 1e-6) return;
      scratchAimStart.copy(origin);
      scratchAimDir.copy(dir).normalize();

      // Cast strictly along the weapon's true barrel direction using the exact hit-zone raycast;
      // never bend the aiming line sideways toward nearby enemies.
      let bestDist = maxDist;
      let hitEnemy = false;
      const hit = raycastEnemies(origin, scratchAimDir, maxDist, scratchAimEnemies);
      if (hit) {
        bestDist = hit.t * maxDist;
        hitEnemy = true;
      } else if (origin.y > 0 && scratchAimDir.y < -0.04) {
        const tableT = -origin.y / scratchAimDir.y;
        if (tableT > 0.05 && tableT < bestDist) bestDist = tableT;
      }
      scratchAimEnd.copy(origin).addScaledVector(scratchAimDir, bestDist);
      weaponAimPositions[0] = scratchAimStart.x;
      weaponAimPositions[1] = scratchAimStart.y;
      weaponAimPositions[2] = scratchAimStart.z;
      weaponAimPositions[3] = scratchAimEnd.x;
      weaponAimPositions[4] = scratchAimEnd.y;
      weaponAimPositions[5] = scratchAimEnd.z;
      (weaponAimGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      weaponAimMat.color.setHex(hitEnemy ? 0xff4d4d : colorHex);
      weaponAimDotMat.color.setHex(hitEnemy ? 0xff4d4d : colorHex);
      weaponAimLine.visible = true;
      weaponAimDot.position.copy(scratchAimEnd);
      weaponAimDot.visible = true;
    };

    const showParabolicArc = (
      origin: THREE.Vector3,
      velocity: THREE.Vector3,
      gravityY: number,
      colorHex: number,
    ): void => {
      let x = origin.x;
      let y = origin.y;
      let z = origin.z;
      const vx = velocity.x;
      let vy = velocity.y;
      const vz = velocity.z;
      const stepDt = 0.045;
      let landX = x;
      let landY = y;
      let landZ = z;
      for (let i = 0; i < ARC_POINTS; i += 1) {
        weaponArcPositions[i * 3] = x;
        weaponArcPositions[i * 3 + 1] = Math.max(0.005, y);
        weaponArcPositions[i * 3 + 2] = z;
        landX = x;
        landY = Math.max(0.005, y);
        landZ = z;
        if (y > 0.005 || i === 0) {
          vy += gravityY * stepDt;
          x += vx * stepDt;
          y += vy * stepDt;
          z += vz * stepDt;
        }
      }
      (weaponArcGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      weaponArcMat.color.setHex(colorHex);
      weaponArcLine.visible = true;
      weaponAimDotMat.color.setHex(colorHex);
      weaponAimDot.position.set(landX, landY, landZ);
      weaponAimDot.visible = true;
    };

    switch (weaponId) {
      case 'handgun': {
        const st = weaponManager.handgun.state;
        if (domTracked) showStraightAim(st.muzzleOrigin, st.aimDirection, 3.0, 0xffc857);
        break;
      }
      case 'machine_gun': {
        const st = weaponManager.machineGun.state;
        if (domTracked) showStraightAim(st.muzzleOrigin, st.aimDirection, 3.0, 0xff9f38);
        break;
      }
      case 'shotgun': {
        const st = weaponManager.shotgun.state;
        if (domTracked) showStraightAim(st.muzzleOrigin, st.aimDirection, 1.8, 0xff5a5f);
        break;
      }
      case 'dark_magic': {
        if (domTracked) {
          const g = domFrame.gesture;
          scratchAimStart
            .copy(g.wristPosition)
            .addScaledVector(g.aimDirection, 0.07)
            .add(new THREE.Vector3(0, 0.035, 0));
          showStraightAim(scratchAimStart, g.aimDirection, 2.2, 0xb975ff);
        }
        break;
      }
      case 'spear': {
        const st = weaponManager.spear.state;
        if (domTracked && st.mode === 'held') {
          showStraightAim(st.tipPosition, st.shaftDirection, 2.0, 0xc8d6e5);
        }
        break;
      }
      case 'bow_arrow': {
        const bow = weaponManager.bowArrow.bowState;
        if (bow.active && bow.arrowNocked) {
          const speed = 4 + (18 - 4) * Math.max(0.25, bow.drawTension);
          scratchAimVel.copy(bow.aimDirection).multiplyScalar(speed);
          showParabolicArc(bow.nockPoint, scratchAimVel, -9.81, 0xf7d060);
        }
        break;
      }
      case 'grenade': {
        const gr = weaponManager.grenade.state;
        if (domTracked && (gr.phase === 'ready' || gr.phase === 'lit')) {
          scratchAimVel.copy(domFrame.gesture.aimDirection).normalize().multiplyScalar(2.6);
          scratchAimVel.y = Math.max(scratchAimVel.y + 1.4, 1.4);
          showParabolicArc(
            gr.position,
            scratchAimVel,
            -9.81,
            gr.phase === 'lit' ? 0xff4d4d : 0xff9f38,
          );
        }
        break;
      }
      case 'bare_hands': {
        if (domTracked && !weaponManager.bareHands.isHoldingEnemy()) {
          const g = domFrame.gesture;
          // Show subtle golden-amber telekinetic grab sight strictly along the hand's aim ray.
          if (g.aimDirection.lengthSq() > 1e-6) {
            scratchAimDir.copy(g.aimDirection).normalize();
            let bestT = -1;
            let bestPerpSq = 0.12 * 0.12;
            for (let i = 0; i < snap.activeEnemies.length; i += 1) {
              const e = snap.activeEnemies[i];
              if (e.state === 'dead' || !(combatEngine?.canOneHandGrab(e.id) ?? false)) continue;
              const ey = e.y + 0.08;
              const rx = e.x - g.aimOrigin.x;
              const ry = ey - g.aimOrigin.y;
              const rz = e.z - g.aimOrigin.z;
              const t = rx * scratchAimDir.x + ry * scratchAimDir.y + rz * scratchAimDir.z;
              if (t < 0.05 || t > 1.8) continue;
              const px = rx - scratchAimDir.x * t;
              const py = ry - scratchAimDir.y * t;
              const pz = rz - scratchAimDir.z * t;
              const perpSq = px * px + py * py + pz * pz;
              if (perpSq <= bestPerpSq) {
                bestPerpSq = perpSq;
                bestT = t;
              }
            }
            if (bestT > 0) {
              scratchAimEnd.copy(g.aimOrigin).addScaledVector(scratchAimDir, bestT);
              weaponAimPositions[0] = g.aimOrigin.x;
              weaponAimPositions[1] = g.aimOrigin.y;
              weaponAimPositions[2] = g.aimOrigin.z;
              weaponAimPositions[3] = scratchAimEnd.x;
              weaponAimPositions[4] = scratchAimEnd.y;
              weaponAimPositions[5] = scratchAimEnd.z;
              (weaponAimGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
              weaponAimMat.color.setHex(0xf5b942);
              weaponAimDotMat.color.setHex(0xf5b942);
              weaponAimLine.visible = true;
              weaponAimDot.position.copy(scratchAimEnd);
              weaponAimDot.visible = true;
            }
          }
        }
        break;
      }
      default:
        break;
    }
  }

  function processRagdollImpacts(impacts: readonly RagdollImpactEvent[]): void {
    if (!combatEngine || impacts.length === 0) return;

    for (let i = 0; i < impacts.length; i += 1) {
      const imp = impacts[i];
      const throwRes = combatEngine.reportThrowImpact(
        imp.enemyId,
        {
          x: imp.x,
          y: imp.y,
          z: imp.z,
          fellOffTable: imp.kind === 'fall_off_table',
        },
        imp.impactSpeed,
      );
      processSimEvents(throwRes.events);
      const playbackBefore = spatialAudio.playbackCount();
      audioBridge.handleRagdollImpact([imp.x, imp.y, imp.z], imp.impactSpeed);
      countAudio('blood_splat', playbackBefore);

      const archetype = combatEngine.getEnemy(imp.enemyId)?.archetype ?? null;
      if (imp.kind === 'floor_impact') {
        scratchNormalVec.set(0, 1, 0);
        const jet = goreVfx.spawnBloodJet(
          [imp.x, activeFloorOffsetY + 0.02, imp.z],
          scratchNormalVec,
          12,
          1.15,
          archetype,
        );
        const pooled = goreVfx.spawnBloodPool(imp.x, activeFloorOffsetY, imp.z, 0.07, archetype);
        countVfx('blood_splat', jet > 0 || pooled);
      } else if (imp.kind === 'table_impact' && imp.impactSpeed >= 1.5) {
        scratchNormalVec.set(0, 1, 0);
        const jet = goreVfx.spawnBloodJet(
          [imp.x, 0.02, imp.z],
          scratchNormalVec,
          8,
          1.0,
          archetype,
        );
        const pooled = goreVfx.spawnBloodPool(imp.x, 0, imp.z, 0.055, archetype);
        countVfx('blood_splat', jet > 0 || pooled);
      }
    }
  }

  function syncStunnedWakeupsAndNav(snap: SimSnapshot): void {
    if (physicsWorld && cachedNavRevision !== snap.navRevision) {
      physicsWorld.syncDefenseSegments(
        combatEngine?.defenseStore.getAllSegments() ?? snap.defenses,
      );
      cachedNavRevision = snap.navRevision;
    }
    if (!ragdollPool || !combatEngine) return;

    const activeRagdolls = ragdollPool.getActiveRagdolls();
    for (let i = 0; i < activeRagdolls.length; i += 1) {
      const rag = activeRagdolls[i];
      const enemy = combatEngine.getEnemy(rag.enemyId);
      if (
        enemy &&
        enemy.state !== 'dead' &&
        enemy.state !== 'grabbed' &&
        enemy.state !== 'ragdoll_stunned'
      ) {
        // Enemy recovered from ragdoll_stunned back to marching: sync position if on table and recycle ragdoll.
        if (!rag.fellOffTable && activeNavArena) {
          const clampedX = Math.max(
            -activeNavArena.width * 0.48,
            Math.min(activeNavArena.width * 0.48, rag.parts.torso.x),
          );
          const clampedZ = Math.max(
            -activeNavArena.depth * 0.48,
            Math.min(activeNavArena.depth * 0.48, rag.parts.torso.z),
          );
          combatEngine.setEnemyPose(enemy.id, clampedX, 0, clampedZ);
        }
        ragdollPool.recycleSlot(rag.slotId);
      }
    }
  }

  function tickCombatFrame(dt: number, inputState: InputRigState): void {
    if (disposed || !Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.1);
    combatClockSec += safeDt;
    if (keepHitFlashSec > 0) {
      keepHitFlashSec = Math.max(0, keepHitFlashSec - safeDt);
    }

    const arenaPlaced = isArenaPlacedForRender();
    if (!arenaPlaced || !combatEngine) {
      syncBlockouts(null);
      return;
    }

    arenaManager.root.updateMatrixWorld(false);

    if (handColliderRig) {
      const localInput = handColliderTransformer.transform(
        inputState,
        arenaManager.arenaRoot.matrixWorld,
      );
      for (const side of HAND_SIDES) {
        const frame = localInput[side];
        if (frame.tracked && frame.gesture.tracked) {
          const pos =
            frame.gesture.sourceKind === 'controller'
              ? frame.gesture.wristPosition
              : frame.gesture.aimOrigin;
          const radius = frame.gesture.fistActive ? 0.055 : 0.038;
          handColliderRig.updateHandKinematic(side, pos, frame.gesture.wristQuaternion, radius);
        } else {
          handColliderRig.disableHand(side);
        }
      }
    }

    const activePhase =
      fsm.phase === 'prep' || fsm.phase === 'wave' || fsm.phase === 'intermission';
    if (activePhase) {
      const preSnap = combatEngine.getSnapshot();
      weaponContextScratch.enemies = preSnap.activeEnemies;
      weaponContextScratch.defenses = preSnap.defenses;
      weaponContextScratch.availableGold = preSnap.gold;
      weaponContextScratch.arenaWidth = activeNavArena?.width ?? FALLBACK_ARENA_WIDTH;
      weaponContextScratch.arenaDepth = activeNavArena?.depth ?? FALLBACK_ARENA_DEPTH;
      weaponContextScratch.arenaWorldMatrix = arenaManager.arenaRoot.matrixWorld;

      if (!xrSessionBlurred) {
        const weaponEvents = weaponManager.step(
          inputState,
          safeDt,
          weaponContextScratch as WeaponStepContext,
        );
        processWeaponEvents(weaponEvents);
        processDarkMagicEvents(weaponManager.takeDarkMagicEvents());
      }
      const localAimInput = aimLocalTransformer.transform(
        inputState,
        arenaManager.arenaRoot.matrixWorld,
      );
      syncMagicOrbs(localAimInput);

      const simEvents = combatEngine.step(safeDt);
      processSimEvents(simEvents);
    }

    updateDecapitatedFountains(safeDt);

    if (physicsWorld && ragdollPool) {
      physicsWorld.step(safeDt);
      const impactEvents = ragdollPool.update(safeDt);
      processRagdollImpacts(impactEvents);
    }

    goreVfx.update(safeDt);
    magicShaders.update(safeDt);
    lighting.update(safeDt);
    blockouts.update(safeDt);

    const postSnap = combatEngine.getSnapshot();
    const postLocalAim = aimLocalTransformer.transform(
      inputState,
      arenaManager.arenaRoot.matrixWorld,
    );
    updateWeaponAimGuides(postLocalAim, postSnap);
    syncStunnedWakeupsAndNav(postSnap);
    syncWarChestEconomics(postSnap);
    syncHudStats(postSnap);
    syncBlockouts(postSnap);
  }

  const resetHudPose = (): void => {
    if (!hudPanel || disposed) return;
    scratchEuler.set(0, 0.28, 0);
    scratchQuat.setFromEuler(scratchEuler);
    hudPanel.setPose({ x: -0.35, y: 1.81, z: -0.96 }, scratchQuat);
  };

  const onPlacementConfirmed = (spec: ArenaSurfaceSpec | null): void => {
    if (disposed || !spec) return;
    arenaOcclusion.maskRoot(arenaManager.arenaRoot);
    spec.worldMatrix.decompose(scratchPos, scratchQuat, scratchScale);
    scratchEuler.setFromQuaternion(scratchQuat, 'YXZ');
    actionBus.dispatch({
      type: 'place_base',
      position: [scratchPos.x, scratchPos.y, scratchPos.z],
      yawRadians: scratchEuler.y,
      surfaceKind: spec.surfaceKind,
    });
  };

  const resolvePendingConfirmations = (spec: ArenaSurfaceSpec | null): void => {
    if (pendingConfirmResolvers.length === 0) return;
    const resolvers = pendingConfirmResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve(spec);
    }
  };

  const confirmArenaPlacement = (): Promise<ArenaSurfaceSpec | null> => {
    if (disposed || !sessionManager.presenting) {
      return Promise.resolve(null);
    }
    if (arenaManager.mode === 'vr') {
      return arenaManager.confirmPlacement(null, null).then((vrSpec) => {
        onPlacementConfirmed(vrSpec);
        return vrSpec;
      });
    }
    if (arenaManager.mode === 'mr' && arenaManager.state === 'placed' && arenaManager.spec) {
      onPlacementConfirmed(arenaManager.spec);
      return Promise.resolve(arenaManager.spec);
    }
    return new Promise((resolve) => {
      pendingConfirmResolvers.push(resolve);
    });
  };

  const isMrPlacingBase = (): boolean =>
    fsm.phase === 'place_base' &&
    arenaManager.mode === 'mr' &&
    (arenaManager.state === 'scanning' || arenaManager.state === 'repositioning');

  const isVrPlacingBase = (): boolean =>
    fsm.phase === 'place_base' &&
    arenaManager.mode === 'vr' &&
    (arenaManager.state === 'placed' || arenaManager.state === 'repositioning');

  const positionPlacementGuide = (): void => {
    if (!placementGuide || disposed) return;
    const viewerPos = arenaManager.viewerPosition;
    const yaw = arenaManager.viewerYaw;
    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const guideY = THREE.MathUtils.clamp(viewerPos.y - 0.14, 0.95, 1.55);
    scratchGuidePos.set(viewerPos.x + fwdX * 0.88, guideY, viewerPos.z + fwdZ * 0.88);
    scratchGuideEuler.set(-0.12, yaw, 0, 'YXZ');
    scratchGuideQuat.setFromEuler(scratchGuideEuler);
    placementGuide.setPose(scratchGuidePos, scratchGuideQuat);
    placementGuidePosed = true;
  };

  const onXrVisibilityChange = (event: Event): void => {
    const sess = (event as XRSessionEvent).session ?? activeXrSession;
    xrSessionBlurred = sess?.visibilityState === 'visible-blurred';
    if (xrSessionBlurred && placementDragSource) {
      placementDragSource = null;
      arenaManager.endCalibrationDrag();
    }
  };

  const onXrSelectStart = (event: XRInputSourceEvent): void => {
    if (disposed || xrSessionBlurred) return;
    warChestMenu?.handleSelectStart(event.inputSource);
    const pointingAtUi = warChestMenu?.isPointingAtUi(event.inputSource) ?? false;
    if (pointingAtUi) {
      uiTriggerReleaseLatch = true;
      uiWeaponGraceSec = Math.max(uiWeaponGraceSec, 0.25);
    }
    if (
      isMrPlacingBase() &&
      !pointingAtUi &&
      arenaManager.placementMode === 'auto' &&
      arenaManager.calibrationPreview.corners.length === 0
    ) {
      if (arenaManager.beginCalibrationDrag(undefined, arenaManager.viewerYaw)) {
        placementDragSource = event.inputSource;
      }
    }
  };

  const onXrSelectEnd = (event: XRInputSourceEvent): void => {
    if (placementDragSource === event.inputSource) {
      placementDragSource = null;
      arenaManager.endCalibrationDrag();
    }
  };

  const onXrSelect = (event: XRInputSourceEvent): void => {
    if (disposed || xrSessionBlurred) return;
    const wasDragSource = placementDragSource === event.inputSource;
    if (wasDragSource) {
      placementDragSource = null;
    }

    const handled = warChestMenu?.handleSelect(event.inputSource) ?? false;
    if (handled) {
      uiTriggerReleaseLatch = true;
      uiWeaponGraceSec = Math.max(uiWeaponGraceSec, 0.28);
      if (wasDragSource) {
        arenaManager.endCalibrationDrag();
      }
      return;
    }

    if (isMrPlacingBase()) {
      const side = event.inputSource.handedness === 'left' ? 'left' : 'right';
      if (wasDragSource) {
        const dragOut = arenaManager.endCalibrationDrag();
        if (dragOut.wasDrag) {
          if (dragOut.completed && dragOut.spec) {
            pendingCustomConfirmSpec = dragOut.spec;
            inputRig.pulse(side, 'confirm');
            void confirmArenaPlacement();
          } else {
            inputRig.pulse(side, 'tick');
          }
          return;
        }
      }

      if (
        arenaManager.placementMode === 'corners' ||
        arenaManager.calibrationPreview.corners.length > 0
      ) {
        const sideFrame = inputRig.state[side];
        const directPoint =
          sideFrame.sourceKind === 'hand' && sideFrame.tracked && sideFrame.gesture.tracked
            ? sideFrame.gesture.indexTip
            : undefined;
        const cornerOut = arenaManager.addCalibrationCorner(
          arenaManager.resolvedPlacementCursor ?? directPoint,
        );
        if (cornerOut.completed && cornerOut.spec) {
          pendingCustomConfirmSpec = cornerOut.spec;
          inputRig.pulse(side, 'confirm');
          void confirmArenaPlacement();
        } else if (cornerOut.accepted) {
          inputRig.pulse(side, 'tick');
        }
        return;
      }

      void confirmArenaPlacement();
      return;
    }

    if (isVrPlacingBase()) {
      if (suppressNextVrSelect) {
        suppressNextVrSelect = false;
        return;
      }
      void confirmArenaPlacement();
    }
  };

  const detachXrSessionListeners = (): void => {
    if (!activeXrSession) return;
    activeXrSession.removeEventListener('selectstart', onXrSelectStart as EventListener);
    activeXrSession.removeEventListener('select', onXrSelect as EventListener);
    activeXrSession.removeEventListener('selectend', onXrSelectEnd as EventListener);
    activeXrSession.removeEventListener('visibilitychange', onXrVisibilityChange);
    xrSessionBlurred = false;
    placementDragSource = null;
    activeXrSession = null;
  };

  const runRepositionBase = async (): Promise<void> => {
    if (disposed || (fsm.phase !== 'place_base' && !fsm.canTransition('place_base'))) return;
    if (fsm.canTransition('place_base')) {
      fsm.transition('place_base');
    }
    placementDragSource = null;
    pendingCustomConfirmSpec = null;
    pendingVirtualFallbackConfirm = false;
    placementGuidePosed = false;
    vrGrabActive = false;
    vrGrabSourceKind = null;
    vrHandGrabMovedM = 0;
    suppressNextVrSelect = false;
    fingertipTapDetector.reset();
    arenaOcclusion.setArenaFootprint(null);
    syncBlockouts(null);
    syncHudStats();
    await arenaManager.repositionBase();
    if (disposed) return;
    if (fsm.phase === 'place_base') {
      syncBlockouts(null);
      syncHudStats();
    }
  };

  const sessionManager = createTableWarSessionManager(renderer, {
    xr: options.xr,
    framebufferScale: initialSettings.framebufferScale,
    foveation: initialSettings.fixedFoveation,
    onStart(mode, xrSession) {
      perfRecorder.endSegment(`enter-${mode}`);
      perfRecorder.mark('xr-enter', mode);
      if (realRenderer) {
        audioReady ??= preloadAudioBuffers();
        p6AudioReady ??= audioReady.then(() => preloadP6AudioBuffers());
      } else {
        void spatialAudio.unlock();
      }
      audioBridge.handlePhaseChange('place_base');
      if (fsm.canTransition('place_base')) {
        fsm.transition('place_base');
      }
      launchShell.setActiveMode(mode);
      launchShell.setPhase(fsm.phase);

      detachXrSessionListeners();
      activeXrSession = xrSession;
      xrSessionBlurred = xrSession.visibilityState === 'visible-blurred';
      xrSession.addEventListener('selectstart', onXrSelectStart as EventListener);
      xrSession.addEventListener('select', onXrSelect as EventListener);
      xrSession.addEventListener('selectend', onXrSelectEnd as EventListener);
      xrSession.addEventListener('visibilitychange', onXrVisibilityChange);
      placementGuidePosed = false;
      pendingCustomConfirmSpec = null;
      pendingVirtualFallbackConfirm = false;
      fingertipTapDetector.reset();

      mrLightGroup.visible = mode === 'mr';
      inputRig.setMode(mode);
      lighting.setMode(mode);
      if (mode === 'mr') {
        arenaOcclusion.setMode(settingsStore.getCurrent().roomOcclusion);
        arenaOcclusion.setRoomMeshOverlay(settingsStore.getCurrent().roomMeshOverlay);
      } else {
        arenaOcclusion.resetSession();
      }

      resetHudPose();
      hudPanel?.setVisible(true);
      syncHudStats();

      const startArena = (): void => {
        if (disposed || activeXrSession !== xrSession) return;
        void arenaManager.enterMode(mode, xrSession).then(() => {
          if (disposed || activeXrSession !== xrSession) return;
          arenaOcclusion.setArenaFootprint(arenaManager.spec);
          arenaOcclusion.maskRoot(arenaManager.arenaRoot);
          if (
            ((mode === 'mr' && arenaManager.state === 'placed') ||
              (mode === 'vr' && practiceModeActive && arenaManager.state === 'placed')) &&
            fsm.canTransition('prep')
          ) {
            fsm.transition('prep');
            startNewCombatRun(arenaManager.spec, arenaManager.spec?.surfaceKind);
          } else {
            syncBlockouts(null);
            syncHudStats();
          }
        });
      };

      if (mode === 'mr' && !dbReady) {
        void dbReadyPromise.then(startArena);
      } else {
        startArena();
      }
    },
    onEnd() {
      perfRecorder.endSegment('exit-xr');
      perfRecorder.mark('xr-exit');
      if (loadTestRunner && loadTestStarted) {
        loadTestRunner.stop(performance.now());
        loadTestStarted = false;
      }
      spatialAudio.stopAllSfx();
      spatialAudio.setMusicLayer(null, { fadeSeconds: 0.4 });
      audioBridge.resetRunState();
      detachXrSessionListeners();
      resolvePendingConfirmations(null);
      mrLightGroup.visible = false;
      inputRig.setMode(null);
      wallRayLine.visible = false;
      weaponAimLine.visible = false;
      weaponAimDot.visible = false;
      weaponArcLine.visible = false;
      arenaManager.setPlacementPointer(null, null);
      arenaManager.setDirectCursor(null);
      pendingCustomConfirmSpec = null;
      pendingVirtualFallbackConfirm = false;
      placementDragSource = null;
      placementGuidePosed = false;
      vrGrabActive = false;
      vrGrabSourceKind = null;
      vrHandGrabMovedM = 0;
      suppressNextVrSelect = false;
      fingertipTapDetector.reset();
      lighting.setMode(null);
      hudPanel?.setVisible(false);
      placementGuide?.setVisible(false);
      warChestMenu?.close();
      arenaOcclusion.resetSession();
      void arenaManager.exitMode();

      teardownRun();

      if (fsm.canTransition('launch')) {
        fsm.transition('launch');
      }
      launchShell.setActiveMode(null);
      launchShell.setPhase(fsm.phase);
      if (!exitingViaAction) {
        actionBus.dispatch({ type: 'exit_xr', reason: 'session_ended' });
      }
    },
    onReset() {
      actionBus.dispatch({ type: 'recenter' });
    },
    onErrorChange(message) {
      launchShell.setError(message);
    },
  });

  const pwaInstall = createPwaInstallController();

  launchShell = mountLaunchShell(container, {
    statusText: formatBootstrapStatus(isIwerBuild()),
    initialSettings,
    buildVersion: currentBuildId,
    onEnterXr(mode, enterOpts) {
      practiceModeActive = Boolean(enterOpts?.practice);
      actionBus.dispatch({ type: 'enter_xr', mode });
    },
    onSettingChange(key, value) {
      actionBus.dispatch({ type: 'update_setting', key, value });
    },
    onClearError() {
      sessionManager.clearError();
    },
    onPwaInstall() {
      return pwaInstall.promptInstall();
    },
  });

  launchShell.setInstallState({
    canInstallPrompt: pwaInstall.canPromptInstall,
    installed: pwaInstall.isStandalone,
  });
  const unsubInstall = pwaInstall.subscribe((state) => {
    launchShell.setInstallState({
      canInstallPrompt: state.canPromptInstall,
      installed: state.isStandalone,
    });
  });

  const updateController = createUpdateController({
    currentBuildId,
    isPresenting: () => sessionManager.presenting,
    endSession: () => sessionManager.exit(),
    flushStorage: async () => {
      await settingsStore.flushPending();
      await db.flushPending();
      perfRecorder.flush();
    },
    updateServiceWorker: async () => {
      if (swRegistration) {
        await swRegistration.update();
      }
    },
    onNoticeChange(newId) {
      updateNoticeId = newId;
      hudPanel?.setUpdateAvailable(newId);
      warChestMenu?.setUpdateAvailable(newId !== null);
      if (newId) {
        perfRecorder.mark('update-available', newId);
      }
    },
  });

  if (mountXrUi) {
    hudPanel = createHudPanel({
      initialStats: {
        wave: 1,
        phase: fsm.phase,
        gold: INITIAL_PREP_GOLD,
        keepHp: BASE_KEEP_MAX_HP,
        keepMaxHp: BASE_KEEP_MAX_HP,
        metaSouls: profileMetaSouls,
      },
      onReloadRequested: () => {
        void updateController.triggerXrReload();
      },
      onRestartRequested: () => {
        actionBus.dispatch({ type: 'restart_run' });
      },
      onDefineTableRequested: () => {
        actionBus.dispatch({ type: 'reposition_base' });
      },
    });
    hudPanel.setVisible(false);
    resetHudPose();
    scene.add(hudPanel.root);

    placementGuide = createPlacementGuide({
      onToggleCornersMode: () => {
        const nextMode = arenaManager.placementMode === 'corners' ? 'auto' : 'corners';
        arenaManager.setPlacementMode(nextMode);
        if (nextMode === 'auto') {
          arenaManager.resetCalibration();
        }
        fingertipTapDetector.reset();
        inputRig.pulse(inputRig.state.dominantHand, 'tick');
      },
      onResetCorners: () => {
        placementDragSource = null;
        arenaManager.resetCalibration();
        fingertipTapDetector.reset();
        inputRig.pulse(inputRig.state.dominantHand, 'tick');
      },
      onQuickConfirm: () => {
        placementDragSource = null;
        vrGrabActive = false;
        suppressNextVrSelect = false;
        if (arenaManager.mode === 'vr') {
          inputRig.pulse(inputRig.state.dominantHand, 'confirm');
          void confirmArenaPlacement();
          return;
        }
        arenaManager.resetCalibration();
        arenaManager.setPlacementMode('auto');
        if (arenaManager.hasHighlightedCandidate) {
          pendingCustomConfirmSpec = null;
          pendingVirtualFallbackConfirm = false;
        } else {
          pendingCustomConfirmSpec = null;
          pendingVirtualFallbackConfirm = true;
        }
        inputRig.pulse(inputRig.state.dominantHand, 'confirm');
        void confirmArenaPlacement();
      },
      onAdjustHeight: (deltaMeters) => {
        if (arenaManager.mode === 'vr') {
          arenaManager.nudgeTablePose(0, deltaMeters, 0);
        } else {
          arenaManager.adjustManualPlaneHeight(deltaMeters);
        }
        inputRig.pulse(inputRig.state.dominantHand, 'tick');
      },
      onAdjustDistance: (deltaMeters) => {
        if (arenaManager.mode === 'vr') {
          arenaManager.nudgeTablePose(deltaMeters, 0, 0);
          inputRig.pulse(inputRig.state.dominantHand, 'tick');
        }
      },
      onSnapToFloor: () => {
        arenaManager.snapToFloor();
        arenaOcclusion.setArenaFootprint(arenaManager.spec);
        inputRig.pulse(inputRig.state.dominantHand, 'tick');
      },
    });
    placementGuide.setVisible(false);
    scene.add(placementGuide.root);

    warChestMenu = createWarChestMenu({
      actionBus,
      inputRig,
      initialGold: INITIAL_PREP_GOLD,
      initialSettings,
      isCombatBusy: () => weaponManager.isCombatBusy(),
      extraPanels: [hudPanel.panel, placementGuide.panel],
      onRepositionBase: () => {
        actionBus.dispatch({ type: 'reposition_base' });
      },
      onRecenter: () => {
        resetHudPose();
      },
    });
    scene.add(warChestMenu.root);
  }

  const dbReadyPromise = db
    .ready()
    .then(() => {
      dbReady = true;
      return db.getProfile();
    })
    .then((profile) => {
      if (disposed) return;
      profileMetaSouls = profile.metaSouls;
      profileUnlockedNodes = [...profile.unlockedNodes];
      profileUpgradeLevels = { ...profile.upgradeLevels };
      syncWarChestEconomics();
      syncHudStats();
    })
    .catch(() => {
      dbReady = true;
    });

  const syncSettings = (next: SettingsV1): void => {
    launchShell.updateSettings(next);
    sessionManager.setFoveation(next.fixedFoveation);
    sessionManager.setFramebufferScale(next.framebufferScale);
    perfHud?.setVisible(next.showFps || isPerfQueryEnabled(search));
    arenaManager.applySeatedSettings({
      seatedMode: next.seatedMode,
      tableDistanceCm: next.tableDistanceCm,
      tableHeightOffsetCm: next.tableHeightOffsetCm,
    });
    arenaOcclusion.setMode(next.roomOcclusion);
    arenaOcclusion.setRoomMeshOverlay(next.roomMeshOverlay);
    goreVfx.setGoreIntensity(next.goreIntensity);
    spatialAudio.applyVolumeSettings({
      masterVolume: next.masterVolume,
      musicVolume: next.musicVolume,
      sfxVolume: next.sfxVolume,
    });
    warChestMenu?.setSettings(next);
  };

  const unsubSettings = settingsStore.subscribe((next) => {
    syncSettings(next);
  });

  void settingsStore.load().then((loaded) => {
    if (!disposed) {
      syncSettings(loaded);
    }
  });

  if (options.enableServiceWorker !== false) {
    void registerServiceWorker().then((reg) => {
      swRegistration = reg;
    });
  }
  if (options.enableVersionCheck !== false) {
    updateController.start();
  }

  const unsubEnter = actionBus.subscribeType('enter_xr', (action) => {
    void sessionManager.enter(action.mode);
  });

  const unsubExit = actionBus.subscribeType('exit_xr', () => {
    if (sessionManager.presenting) {
      exitingViaAction = true;
      void sessionManager.exit().finally(() => {
        exitingViaAction = false;
      });
    }
  });

  const unsubSetting = actionBus.subscribeType('update_setting', (action) => {
    const patch = { [action.key]: action.value } as SettingsPatch;
    void settingsStore.patch(patch);
  });

  const unsubPlaceBase = actionBus.subscribeType('place_base', (action) => {
    if (fsm.canTransition('prep')) {
      fsm.transition('prep');
    }
    arenaOcclusion.setArenaFootprint(arenaManager.spec);
    if (combatEngine && combatEngine.getSnapshot().runState !== 'game_over') {
      refreshArenaSurfaceForRun(arenaManager.spec, action.surfaceKind);
    } else {
      startNewCombatRun(arenaManager.spec, action.surfaceKind);
    }
  });

  const unsubReposition = actionBus.subscribeType('reposition_base', () => {
    void runRepositionBase();
  });

  const unsubStartWave = actionBus.subscribeType('start_wave', (action) => {
    if (combatEngine) {
      const startRes = combatEngine.startWave(action.early ?? true);
      if (startRes.ok) {
        processSimEvents(startRes.events);
        const snap = combatEngine.getSnapshot();
        syncWarChestEconomics(snap);
        syncHudStats(snap);
        syncBlockouts(snap);
      }
      return;
    }
    if (fsm.canTransition('wave')) {
      fsm.transition('wave');
    }
    syncHudStats();
  });

  const unsubEquipWeapon = actionBus.subscribeType('equip_weapon', (action) => {
    if (combatEngine) {
      const snapBefore = combatEngine.getSnapshot();
      const alreadyUnlocked = snapBefore.unlockedWeapons.includes(action.weaponId);
      if (!alreadyUnlocked) {
        const buyRes = combatEngine.purchaseWeapon(action.weaponId);
        if (!buyRes.ok) {
          syncWarChestEconomics();
          return;
        }
        processSimEvents(buyRes.events);
      } else {
        const equipRes = combatEngine.equipWeapon(action.weaponId);
        if (!equipRes.ok) return;
      }
    }

    equippedWeapon = action.weaponId;
    activeDefense = null;
    if (isKnownWeaponId(action.weaponId)) {
      const events = weaponManager.equipWeapon(action.weaponId);
      processWeaponEvents(events);
      if (action.weaponId !== 'dark_magic') {
        processDarkMagicEvents(weaponManager.takeDarkMagicEvents());
      }
    }
    syncWarChestEconomics();
    syncHudStats();
    syncBlockouts();
  });

  const unsubPlaceDefense = actionBus.subscribeType('place_defense', (action) => {
    activeDefense = action.defenseId;
    if (action.points.length >= 2 && combatEngine) {
      const pts = action.points.map(([x, , z]) => ({ x, z }));
      const placeRes = combatEngine.placeDefensePolyline(action.defenseId, pts);
      if (placeRes.ok) {
        processSimEvents(placeRes.events);
        syncWarChestEconomics();
        syncHudStats();
        syncBlockouts();
      }
      return;
    }

    if (getDefenseSpec(action.defenseId)) {
      const events = weaponManager.setBuildTool(action.defenseId as BuildToolId);
      processWeaponEvents(events);
    }
  });

  const unsubRepairDefense = actionBus.subscribeType('repair_defense', (action) => {
    if (action.segmentId.length > 0 && combatEngine) {
      const seg = combatEngine.defenseStore.getSegment(action.segmentId);
      if (seg) {
        const res =
          seg.state === 'breached'
            ? combatEngine.rebuildDefenseSegment(action.segmentId)
            : combatEngine.repairDefenseSegment(action.segmentId);
        if (res.ok) {
          processSimEvents(res.events);
          syncWarChestEconomics();
          syncHudStats();
          syncBlockouts();
        }
      }
      return;
    }

    activeDefense = 'repair_tool';
    const events = weaponManager.setBuildTool('repair_tool');
    processWeaponEvents(events);
  });

  const unsubRestartRun = actionBus.subscribeType('restart_run', () => {
    if (!sessionManager.presenting) return;
    if (!fsm.canTransition('prep') && fsm.canTransition('game_over')) {
      fsm.transition('game_over');
    }
    if (fsm.canTransition('prep')) {
      fsm.transition('prep');
    }
    startNewCombatRun(arenaManager.spec, arenaManager.spec?.surfaceKind);
  });

  const unsubPracticeMode = actionBus.subscribeType('start_practice_mode', (action) => {
    practiceModeActive = action.enabled ?? !practiceModeActive;
    warChestMenu?.setPracticeMode(practiceModeActive);
    if (!sessionManager.presenting) return;
    if (!fsm.canTransition('prep') && fsm.canTransition('game_over')) {
      fsm.transition('game_over');
    }
    if (fsm.canTransition('prep')) {
      fsm.transition('prep');
    }
    startNewCombatRun(arenaManager.spec, arenaManager.spec?.surfaceKind);
  });

  const unsubRecenter = actionBus.subscribeType('recenter', () => {
    const current = settingsStore.getCurrent();
    arenaManager.applySeatedSettings({
      seatedMode: current.seatedMode,
      tableDistanceCm: current.tableDistanceCm,
      tableHeightOffsetCm: current.tableHeightOffsetCm,
    });
    resetHudPose();
  });

  const unsubPhase = fsm.onChange((phase) => {
    launchShell.setPhase(phase);
    syncHudStats();
  });

  const onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      perfRecorder.endSegment('visibility-hidden');
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const onResize = (): void => {
    if (typeof window === 'undefined' || renderer.xr.isPresenting) return;
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onResize);
  }

  let lastFrameMs = 0;
  renderer.setAnimationLoop((time, frame) => {
    const nowMs = Number.isFinite(time) && time > 0 ? time : performance.now();
    const frameMs = lastFrameMs > 0 && nowMs > lastFrameMs ? nowMs - lastFrameMs : undefined;
    lastFrameMs = nowMs;
    const dt = frameMs !== undefined ? Math.min(frameMs * 0.001, 0.1) : 1 / 72;
    const timeSeconds = nowMs * 0.001;

    sessionManager.update(frame);

    const xrSession = sessionManager.session;
    const referenceSpace =
      sessionManager.xrSession?.reference ?? renderer.xr.getReferenceSpace?.() ?? null;

    if (xrSession && frame && referenceSpace) {
      const inputState = inputRig.update(xrSession, frame, referenceSpace, timeSeconds);

      // Drive MR map placement, 3-corner hand calibration, and controller drag-square.
      const mrPlacing = isMrPlacingBase();
      if (mrPlacing) {
        const domSide = inputState.dominantHand;
        const nonDomSide = domSide === 'right' ? 'left' : 'right';
        const domFrame = inputState[domSide];
        const domSource = inputRig.getInputSource(domSide) ?? inputRig.getInputSource(nonDomSide);
        const rayPose =
          domSource?.targetRaySpace && typeof frame.getPose === 'function'
            ? frame.getPose(domSource.targetRaySpace, referenceSpace)
            : undefined;
        if (rayPose?.transform) {
          const t = rayPose.transform;
          scratchPlacementOrigin.set(t.position.x, t.position.y, t.position.z);
          scratchPlacementQuat.set(
            t.orientation.x,
            t.orientation.y,
            t.orientation.z,
            t.orientation.w,
          );
          scratchPlacementDir.set(0, 0, -1).applyQuaternion(scratchPlacementQuat).normalize();
          arenaManager.setPlacementPointer(scratchPlacementOrigin, scratchPlacementDir);
        } else if (domFrame.tracked && domFrame.gesture.tracked) {
          arenaManager.setPlacementPointer(
            domFrame.gesture.aimOrigin,
            domFrame.gesture.aimDirection,
          );
        } else {
          arenaManager.setPlacementPointer(null, null);
        }

        // Optical hands: use direct fingertip cursor when in 3-Corner mode, after Corner 1 is
        // placed, or whenever reaching palm-down toward a physical tabletop to tap corners.
        const pointingAtUi = warChestMenu?.isPointingAtUi(domSource ?? undefined) ?? false;
        const useDirectHandCursor =
          domFrame.sourceKind === 'hand' &&
          domFrame.tracked &&
          domFrame.gesture.tracked &&
          !pointingAtUi &&
          placementDragSource === null &&
          (arenaManager.placementMode === 'corners' ||
            arenaManager.calibrationPreview.corners.length > 0 ||
            (domFrame.gesture.palmNormal.y < -0.2 &&
              !domFrame.gesture.pinchActive &&
              !domFrame.gesture.fistActive));
        arenaManager.setDirectCursor(useDirectHandCursor ? domFrame.gesture.indexTip : null);

        // Controller thumbstick adjusts manual plane height (idle) or rotates dragged square.
        let dragYawDelta = 0;
        if (domFrame.sourceKind === 'controller' && domSource?.gamepad && !pointingAtUi) {
          const axes = domSource.gamepad.axes;
          const stickX = axes.length >= 4 ? (axes[2] ?? 0) : (axes[0] ?? 0);
          const stickY = axes.length >= 4 ? (axes[3] ?? 0) : (axes[1] ?? 0);
          if (placementDragSource !== null) {
            if (Math.abs(stickX) > 0.18) {
              dragYawDelta = -stickX * 1.45 * dt;
            }
          } else if (Math.abs(stickY) > 0.18) {
            arenaManager.adjustManualPlaneHeight(-stickY * 0.45 * dt);
          }
        }

        arenaManager.update(frame, referenceSpace, dt);

        if (placementDragSource !== null) {
          arenaManager.updateCalibrationDrag(undefined, dragYawDelta);
        }

        // Undo last corner or cancel active drag via non-dominant pinch or controller grip.
        const nonDomFrame = inputState[nonDomSide];
        const undoPressed =
          (nonDomFrame.tracked && nonDomFrame.gesture.pinchActive) ||
          (domFrame.sourceKind === 'controller' &&
            Boolean(domSource?.gamepad?.buttons?.[1]?.pressed));
        if (undoPressed && !prevPlacementUndoPressed) {
          if (arenaManager.undoCalibrationCorner()) {
            placementDragSource = null;
            fingertipTapDetector.reset();
            inputRig.pulse(domSide, 'tick');
          }
        }
        prevPlacementUndoPressed = undoPressed;

        // Floating MR Placement Guide bar (positioned once upon entering place_base).
        if (placementGuide) {
          if (!placementGuidePosed) {
            positionPlacementGuide();
          }
          placementGuide.setVisible(!(warChestMenu?.isOpen ?? false));
          placementGuide.setState({
            mode: 'mr',
            preview: arenaManager.calibrationPreview,
            inputKind: inputState.activeInputKind,
            hasScannedSurface: arenaManager.hasHighlightedCandidate,
            tableHeightMeters: arenaManager.manualPlaneY,
          });
        }

        // Direct fingertip poke on Placement Guide buttons, or physical fingertip tap on table.
        if (
          domFrame.sourceKind === 'hand' &&
          domFrame.tracked &&
          domFrame.gesture.tracked &&
          !(warChestMenu?.isOpen ?? false)
        ) {
          const poked = placementGuide?.checkFingertipPoke(domFrame.gesture.indexTip, timeSeconds);
          if (poked) {
            fingertipTapDetector.reset();
            inputRig.pulse(domSide, 'tick');
          } else if (!pointingAtUi && placementDragSource === null) {
            const existingCorners = arenaManager.calibrationPreview.corners;
            const lastCorner =
              existingCorners.length > 0 ? existingCorners[existingCorners.length - 1] : null;
            const tapPoint = fingertipTapDetector.sample({
              tipPosition: domFrame.gesture.indexTip,
              palmNormal: domFrame.gesture.palmNormal,
              pinchActive: domFrame.gesture.pinchActive,
              fistActive: domFrame.gesture.fistActive,
              timeSeconds,
              nearestSurfaceY: arenaManager.nearestScannedSurfaceY,
              lastCorner,
            });
            if (tapPoint) {
              const tapOutcome = arenaManager.addCalibrationCorner(tapPoint);
              if (tapOutcome.completed && tapOutcome.spec) {
                pendingCustomConfirmSpec = tapOutcome.spec;
                inputRig.pulse(domSide, 'confirm');
                void confirmArenaPlacement();
              } else if (tapOutcome.accepted) {
                inputRig.pulse(domSide, 'tick');
              }
            }
          }
        }
      } else if (isVrPlacingBase()) {
        arenaManager.setPlacementPointer(null, null);
        arenaManager.setDirectCursor(null);
        prevPlacementUndoPressed = false;
        arenaManager.update(frame, referenceSpace, dt);

        const domSide = inputState.dominantHand;
        const nonDomSide = domSide === 'right' ? 'left' : 'right';
        const domFrame = inputState[domSide];
        const leftSource = inputRig.getInputSource('left');
        const rightSource = inputRig.getInputSource('right');
        const pointingAtUi = warChestMenu?.isPointingAtUi() ?? false;

        // Direct VR table height, distance, and yaw adjustment via controller sticks.
        if (!pointingAtUi && !(warChestMenu?.isOpen ?? false)) {
          const rAxes = rightSource?.gamepad?.axes;
          const lAxes = leftSource?.gamepad?.axes;
          const rStickX = rAxes && rAxes.length >= 4 ? (rAxes[2] ?? 0) : (rAxes?.[0] ?? 0);
          const rStickY = rAxes && rAxes.length >= 4 ? (rAxes[3] ?? 0) : (rAxes?.[1] ?? 0);
          const lStickY = lAxes && lAxes.length >= 4 ? (lAxes[3] ?? 0) : (lAxes?.[1] ?? 0);
          const deltaDist = Math.abs(rStickY) > 0.18 ? -rStickY * 0.85 * dt : 0;
          const deltaHeight = Math.abs(lStickY) > 0.18 ? -lStickY * 0.55 * dt : 0;
          const deltaYaw = Math.abs(rStickX) > 0.18 ? -rStickX * 1.4 * dt : 0;
          if (deltaDist !== 0 || deltaHeight !== 0 || deltaYaw !== 0) {
            arenaManager.nudgeTablePose(deltaDist, deltaHeight, deltaYaw);
          }

          // Direct 1:1 Grab-and-Move of the VR table (controller Grip OR optical hand pinch-drag).
          const rightGrip = Boolean(rightSource?.gamepad?.buttons?.[1]?.pressed);
          const leftGrip = Boolean(leftSource?.gamepad?.buttons?.[1]?.pressed);
          if (rightGrip || leftGrip) {
            const grabSide: 'left' | 'right' = rightGrip ? 'right' : 'left';
            const grabFrame = inputState[grabSide];
            if (grabFrame.tracked && grabFrame.gesture.tracked) {
              const currPos = grabFrame.gesture.wristPosition;
              if (!vrGrabActive || vrGrabSourceKind !== 'controller' || vrGrabSide !== grabSide) {
                vrGrabActive = true;
                vrGrabSourceKind = 'controller';
                vrGrabSide = grabSide;
                vrGrabPrevPos.copy(currPos);
              } else {
                arenaManager.translateTableWorld(
                  currPos.x - vrGrabPrevPos.x,
                  currPos.y - vrGrabPrevPos.y,
                  currPos.z - vrGrabPrevPos.z,
                );
                vrGrabPrevPos.copy(currPos);
              }
            }
          } else if (
            domFrame.sourceKind === 'hand' &&
            domFrame.tracked &&
            domFrame.gesture.tracked &&
            domFrame.gesture.pinchActive
          ) {
            const currPos = domFrame.gesture.pinchMidpoint;
            if (!vrGrabActive || vrGrabSourceKind !== 'hand') {
              vrGrabActive = true;
              vrGrabSourceKind = 'hand';
              vrGrabSide = domSide;
              vrHandGrabMovedM = 0;
              vrGrabPrevPos.copy(currPos);
            } else {
              const dx = currPos.x - vrGrabPrevPos.x;
              const dy = currPos.y - vrGrabPrevPos.y;
              const dz = currPos.z - vrGrabPrevPos.z;
              vrHandGrabMovedM += Math.hypot(dx, dy, dz);
              if (vrHandGrabMovedM >= 0.05) {
                suppressNextVrSelect = true;
                arenaManager.translateTableWorld(dx, dy, dz);
              }
              vrGrabPrevPos.copy(currPos);
            }
          } else {
            vrGrabActive = false;
            vrGrabSourceKind = null;
          }
        } else {
          vrGrabActive = false;
          vrGrabSourceKind = null;
        }

        if (placementGuide) {
          if (!placementGuidePosed) {
            positionPlacementGuide();
          }
          placementGuide.setVisible(!(warChestMenu?.isOpen ?? false));
          placementGuide.setState({
            mode: 'vr',
            preview: arenaManager.calibrationPreview,
            inputKind: inputState.activeInputKind,
            hasScannedSurface: false,
            tableHeightMeters: arenaManager.tableHeightMeters,
            tableDistanceMeters: arenaManager.tableDistanceMeters,
          });
        }

        if (
          domFrame.sourceKind === 'hand' &&
          domFrame.tracked &&
          domFrame.gesture.tracked &&
          !(warChestMenu?.isOpen ?? false)
        ) {
          if (placementGuide?.checkFingertipPoke(domFrame.gesture.indexTip, timeSeconds)) {
            inputRig.pulse(domSide, 'tick');
          }
        }
        // Keep nonDomSide referenced cleanly if needed in future.
        void nonDomSide;
      } else {
        arenaManager.setPlacementPointer(null, null);
        arenaManager.setDirectCursor(null);
        prevPlacementUndoPressed = false;
        vrGrabActive = false;
        vrGrabSourceKind = null;
        placementGuide?.setVisible(false);
        placementGuidePosed = false;
        arenaManager.update(frame, referenceSpace, dt);
      }
      if (arenaManager.mode === 'mr') {
        arenaOcclusion.update(frame, referenceSpace, arenaManager.roomScan);
      }
      warChestMenu?.update(inputState, frame, referenceSpace, dt);
      const menuOpenNow = warChestMenu?.isOpen ?? false;
      const pointingAtUiNow = warChestMenu?.isPointingAtUi() ?? false;
      const domHandForUi = inputState[inputState.dominantHand];
      const domTriggerHeld =
        domHandForUi.tracked &&
        (domHandForUi.gesture.pinchActive ||
          domHandForUi.gesture.triggerCurl >= 0.25 ||
          domHandForUi.gesture.fistActive);
      if (prevMenuOpenForWeapons && !menuOpenNow && domTriggerHeld) {
        uiTriggerReleaseLatch = true;
        uiWeaponGraceSec = Math.max(uiWeaponGraceSec, 0.25);
      }
      prevMenuOpenForWeapons = menuOpenNow;
      if (uiWeaponGraceSec > 0) {
        uiWeaponGraceSec = Math.max(0, uiWeaponGraceSec - dt);
      }
      if (uiTriggerReleaseLatch && !domTriggerHeld && !menuOpenNow && !pointingAtUiNow) {
        uiTriggerReleaseLatch = false;
      }
      weaponsSuppressedNow =
        menuOpenNow ||
        pointingAtUiNow ||
        fsm.phase === 'place_base' ||
        uiWeaponGraceSec > 0 ||
        uiTriggerReleaseLatch;
      weaponManager.setMenuOpen(weaponsSuppressedNow);
      if (arenaManager.mode === 'vr') {
        const domSide = inputState.dominantHand;
        const offSide = domSide === 'right' ? 'left' : 'right';
        const heldWeapon = weaponManager.activeWeaponId;
        const hideDomHandForWeapon =
          !menuOpenNow &&
          fsm.phase !== 'place_base' &&
          weaponManager.activeBuildTool === 'none' &&
          heldWeapon !== 'bare_hands' &&
          heldWeapon !== 'bow_arrow' &&
          heldWeapon !== 'dark_magic';
        inputRig.setHiddenHandVisual(domSide, hideDomHandForWeapon);
        inputRig.setHiddenHandVisual(offSide, false);
      }

      // Non-dominant pinch exits wall/defense build mode cleanly back to the equipped weapon.
      if (weaponManager.activeBuildTool !== 'none') {
        const nonDomSide = inputState.dominantHand === 'right' ? 'left' : 'right';
        const nonDomPinch =
          inputState[nonDomSide].tracked && inputState[nonDomSide].gesture.pinchActive;
        if (nonDomPinch && !prevNonDomCancelPinch) {
          weaponManager.setBuildTool('none');
          activeDefense = null;
          inputRig.pulse(nonDomSide, 'tick');
        }
        prevNonDomCancelPinch = nonDomPinch;
      } else {
        prevNonDomCancelPinch = false;
      }

      if (pendingConfirmResolvers.length > 0) {
        const resolvers = pendingConfirmResolvers.splice(0);
        const customSpec = pendingCustomConfirmSpec;
        const useVirtualFallback = pendingVirtualFallbackConfirm;
        pendingCustomConfirmSpec = null;
        pendingVirtualFallbackConfirm = false;
        if (arenaManager.mode === 'mr') {
          if (useVirtualFallback) {
            const fallbackSpec = arenaManager.placeVirtualFallback(
              undefined,
              frame,
              referenceSpace,
            );
            onPlacementConfirmed(fallbackSpec);
            for (const resolve of resolvers) resolve(fallbackSpec);
          } else {
            void arenaManager.confirmPlacement(frame, referenceSpace, customSpec ?? undefined).then(
              (spec) => {
                onPlacementConfirmed(spec);
                for (const resolve of resolvers) resolve(spec);
              },
              () => {
                for (const resolve of resolvers) resolve(null);
              },
            );
          }
        } else if (arenaManager.mode === 'vr') {
          void arenaManager.confirmPlacement(frame, referenceSpace).then(
            (vrSpec) => {
              onPlacementConfirmed(vrSpec);
              for (const resolve of resolvers) resolve(vrSpec);
            },
            () => {
              for (const resolve of resolvers) resolve(null);
            },
          );
        } else {
          for (const resolve of resolvers) resolve(null);
        }
      }

      tickCombatFrame(dt, inputState);

      // Show a crisp aim ray from hand/controller to the tabletop cursor while placing walls.
      const wpState = weaponManager.wallPlacer.state;
      const domHandFrame = inputState[inputState.dominantHand];
      if (
        weaponManager.activeBuildTool !== 'none' &&
        wpState.hasCursor &&
        domHandFrame.tracked &&
        domHandFrame.gesture.tracked &&
        !weaponsSuppressedNow &&
        !(warChestMenu?.isOpen ?? false)
      ) {
        const origin = domHandFrame.gesture.aimOrigin;
        scratchWallWorldCursor
          .set(wpState.cursorX, 0.005, wpState.cursorZ)
          .applyMatrix4(arenaManager.arenaRoot.matrixWorld);
        wallRayPositions[0] = origin.x;
        wallRayPositions[1] = origin.y;
        wallRayPositions[2] = origin.z;
        wallRayPositions[3] = scratchWallWorldCursor.x;
        wallRayPositions[4] = scratchWallWorldCursor.y;
        wallRayPositions[5] = scratchWallWorldCursor.z;
        (wallRayGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        wallRayMat.color.setHex(
          wpState.previewSegments.length === 0 || wpState.allValid ? 0x4cd38a : 0xe84848,
        );
        wallRayLine.visible = true;
      } else {
        wallRayLine.visible = false;
      }
    } else if (arenaManager.mode === 'vr') {
      arenaManager.update(null, null, dt);
      tickCombatFrame(dt, inputRig.state);
    } else {
      syncBlockouts(null);
    }

    if (renderer.xr.isPresenting) {
      camera.getWorldPosition(scratchListenerPos);
      camera.getWorldDirection(scratchListenerForward);
      scratchListenerUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
      spatialAudio.syncListenerPose(scratchListenerPos, scratchListenerForward, scratchListenerUp);
      if (loadTestRunner) {
        if (!loadTestStarted) {
          loadTestStarted = true;
          loadTestRunner.start(nowMs);
        } else {
          loadTestRunner.update(nowMs);
        }
      }
      renderer.render(scene, camera);
    }

    const activeSettings = settingsStore.getCurrent();
    const mode = sessionManager.activeMode ?? 'launch';
    perfRecorder.recordFrame({
      nowMs,
      frameMs,
      drawCalls: renderer.info?.render?.calls ?? 0,
      triangles: renderer.info?.render?.triangles ?? 0,
      activeEnemies: lastSyncedEnemies,
      activeRagdolls: lastSyncedRagdolls,
      activeDecals: lastSyncedDecals,
      requestedHz: 72,
      reportedHz: sessionManager.xrSession?.frameRate ?? null,
      fbScale: activeSettings.framebufferScale,
      foveation: activeSettings.fixedFoveation,
      mode,
      gameplayPhase: fsm.phase,
    });

    if (perfHud?.isVisible()) {
      const snap = perfRecorder.snapshot();
      const latest =
        snap.completeBuckets[snap.completeBuckets.length - 1] ?? snap.currentBucket ?? null;
      perfHud.update(nowMs, {
        fps: latest?.fps ?? 0,
        worstFrameMs: latest?.worstFrameMs ?? frameMs ?? 0,
        drawCalls: renderer.info?.render?.calls ?? 0,
        activeEnemies: lastSyncedEnemies,
      });
    }
  });

  const handle: TableWarDebugHandle = {
    get phase() {
      return fsm.phase;
    },
    get updateNoticeId() {
      return updateNoticeId;
    },
    get equippedWeapon() {
      return equippedWeapon;
    },
    get activeDefense() {
      return activeDefense;
    },
    get combatEngine() {
      return combatEngine;
    },
    get physicsWorld() {
      return physicsWorld;
    },
    get ragdollPool() {
      return ragdollPool;
    },
    get handColliderRig() {
      return handColliderRig;
    },
    weaponManager,
    blockouts,
    entities: blockouts,
    lighting,
    promotedAssetsReady,
    bloodPool,
    goreVfx,
    spatialAudio,
    get audioReady() {
      return audioReady;
    },
    fxCounters,
    p6FxCounters,
    magicShaders,
    get p6AudioReady() {
      return p6AudioReady;
    },
    rapierReady,
    fsm,
    actionBus,
    sessionManager,
    launchShell,
    settingsStore,
    perfRecorder,
    perfHud,
    pwaInstall,
    updateController,
    renderer,
    scene,
    camera,
    rngStreams,
    arenaManager,
    arenaOcclusion,
    inputRig,
    warChestMenu,
    hudPanel,
    placementGuide,
    db,
    stepCombat(dt: number) {
      tickCombatFrame(dt, inputRig.state);
    },
    injectSimEvents(events: readonly SimEvent[]) {
      processSimEvents(events);
    },
    injectWeaponEvents(events: readonly WeaponCombatEvent[]) {
      processWeaponEvents(events);
    },
    injectDarkMagicEvents(events: readonly DarkMagicEvent[]) {
      processDarkMagicEvents(events);
    },
    confirmArenaPlacement,
    triggerXrReload() {
      return updateController.triggerXrReload();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      resolvePendingConfirmations(null);
      detachXrSessionListeners();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', onResize);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      renderer.setAnimationLoop(null);
      updateController.dispose();
      pwaInstall.dispose();
      unsubInstall();
      unsubSettings();
      unsubEnter();
      unsubExit();
      unsubSetting();
      unsubPlaceBase();
      unsubReposition();
      unsubStartWave();
      unsubEquipWeapon();
      unsubPlaceDefense();
      unsubRepairDefense();
      unsubRestartRun();
      unsubPracticeMode();
      unsubRecenter();
      unsubPhase();
      wallRayLine.removeFromParent();
      wallRayGeo.dispose();
      wallRayMat.dispose();
      weaponAimLine.removeFromParent();
      weaponAimGeo.dispose();
      weaponAimMat.dispose();
      weaponAimDot.removeFromParent();
      weaponAimDotGeo.dispose();
      weaponAimDotMat.dispose();
      weaponArcLine.removeFromParent();
      weaponArcGeo.dispose();
      weaponArcMat.dispose();
      disposePhysicsForRun();
      combatEngine = null;
      weaponManager.reset();
      warChestMenu?.dispose();
      placementGuide?.dispose();
      hudPanel?.dispose();
      inputRig.dispose();
      perfHud?.dispose();
      sessionManager.dispose();
      arenaOcclusion.dispose();
      arenaManager.dispose();
      goreVfx.dispose();
      magicShaders.dispose();
      warChestIconTexture?.dispose();
      warChestIconTexture = null;
      outlineVariant?.geometry.dispose();
      outlineVariant?.material.dispose();
      outlineVariant = null;
      promotedWarTable?.dispose();
      promotedWarTable = null;
      blockouts.dispose();
      assetLoader?.dispose();
      assetLoader = null;
      lighting.dispose();
      warRoomKit.dispose();
      spatialAudio.dispose();
      for (const child of mrLightGroup.children) {
        if (child instanceof THREE.Light) {
          child.dispose();
        }
      }
      mrLightGroup.clear();
      mrLightGroup.removeFromParent();
      launchShell.dispose();
      if (!options.db) {
        db.close();
      }
      if (!options.renderer) {
        renderer.dispose();
        renderer.domElement.remove();
      }
      if (typeof window !== 'undefined' && window.__TABLE_WAR__ === handle) {
        delete window.__TABLE_WAR__;
      }
    },
  };

  if (typeof window !== 'undefined') {
    window.__TABLE_WAR__ = handle;
  }

  return handle;
}

const root = typeof document !== 'undefined' ? document.getElementById('app') : null;
if (root) {
  bootTableWarApp(root);
}
