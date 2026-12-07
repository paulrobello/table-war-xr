import {
  createHandMenuGesture,
  createMenuPanel,
  createPointer,
  createScalableLabel,
  createWristMenuWatch,
  createXrRadialMenu,
  disposeScalableLabel,
  type HandContactProbe,
  type Handedness,
  type HandMenuGesture,
  type HapticPreset,
  type Haptics,
  keepAbove,
  type MenuCell,
  type MenuPanel,
  type MenuRow,
  OVERLAY_RENDER_ORDER,
  type Pointer,
  type RadialMenuItem,
  WRIST_WATCH_PROBE_REACH,
  type WristMenuWatch,
} from '@par/xr-workspace';
import * as THREE from 'three';
import { getDefenseSpec } from '../content/defenses.ts';
import { META_UPGRADES } from '../content/meta-tree.ts';
import { getWeaponSpec } from '../content/weapons.ts';
import type { ActionBus } from '../core/actions.ts';
import {
  DEFAULT_SETTINGS,
  FIXED_FOVEATION_RANGE,
  GORE_INTENSITY_OPTIONS,
  ROOM_OCCLUSION_OPTIONS,
  type SettingsV1,
  TABLE_DISTANCE_CM_RANGE,
  TABLE_HEIGHT_OFFSET_CM_RANGE,
} from '../persist/settings.ts';
import type { InputRig, InputRigState } from './input-rig.ts';
import { createWarChestRadialSkin, type WarChestRadialSkin } from './war-chest-theme.ts';

export type WarChestBranch = 'weapons' | 'fortifications' | 'match';

export type WarChestWeaponId =
  | 'bare_hands'
  | 'spear'
  | 'bow_arrow'
  | 'handgun'
  | 'machine_gun'
  | 'dark_magic'
  | WarChestP6WeaponId;

/** Phase 6 weapons reached through the weapons overflow page (`page:weapons-p6`). */
export type WarChestP6WeaponId = 'sword' | 'battle_axe' | 'shotgun' | 'grenade';

/** Phase 6 fortifications reached through the fortifications overflow page. */
export type WarChestP6FortificationId =
  | 'chain_link'
  | 'stone_wall'
  | 'spike_trap'
  | 'barbed_wire'
  | 'ballista_turret';

export type WarChestFortificationId =
  | 'wooden_fence'
  | 'wooden_wall'
  | 'repair_tool'
  | WarChestP6FortificationId;

/** Branches that own a Phase 6 overflow page. */
export type WarChestOverflowBranch = 'weapons' | 'fortifications';

/** Which radial wheel is mounted: branch picker, a branch's MVP items, or its P6 overflow page. */
export type WarChestRadialPage = 'root' | 'branch' | 'overflow';

export type WarChestMatchId =
  | 'start_wave'
  | 'restart_run'
  | 'practice_mode'
  | 'settings'
  | 'reposition_base'
  | 'recenter';

export type WarChestItemId = WarChestWeaponId | WarChestFortificationId | WarChestMatchId;

export interface WarChestItemSpec {
  readonly id: WarChestItemId;
  readonly branch: WarChestBranch;
  readonly label: string;
  readonly radialLabel: string;
  readonly goldCost: number;
  readonly soulCost?: number;
  readonly defaultUnlocked?: boolean;
  readonly lockedByDefault?: boolean;
}

export interface WarChestItemView extends WarChestItemSpec {
  readonly locked: boolean;
  readonly unlocked: boolean;
  readonly displayLabel: string;
}

export interface AnchorPoseLike {
  readonly position: THREE.Vector3 | { readonly x: number; readonly y: number; readonly z: number };
  readonly quaternion?:
    | THREE.Quaternion
    | { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
  readonly orientation?:
    | THREE.Quaternion
    | { readonly x: number; readonly y: number; readonly z: number; readonly w: number };
}

export interface WarChestMenuOptions {
  readonly actionBus: ActionBus;
  readonly inputRig?: InputRig;
  readonly haptics?: Haptics;
  readonly isCombatBusy?: () => boolean;
  readonly initialBranch?: WarChestBranch;
  readonly initialGold?: number | null;
  readonly initialUnlockedWeapons?: readonly string[];
  readonly initialSettings?: SettingsV1;
  readonly envMap?: THREE.Texture | null;
  readonly renderOrder?: number;
  readonly dispatchDefenseOnToolSelect?: boolean;
  readonly onToolSelected?: (toolId: WarChestFortificationId) => void;
  readonly onToggleSettings?: (open: boolean) => void;
  readonly onRepositionBase?: () => void;
  readonly onRecenter?: () => void;
  readonly onHaptic?: (preset: HapticPreset, handedness: Handedness) => void;
  /** Additional spatial MenuPanels (e.g. HUD) that share pointer raycast hover + select. */
  readonly extraPanels?: readonly MenuPanel[];
}

export interface WarChestMenu {
  readonly root: THREE.Group;
  readonly panel: MenuPanel;
  readonly settingsPanel: MenuPanel;
  readonly wristWatch: WristMenuWatch;
  readonly radialSkin: WarChestRadialSkin;
  readonly isOpen: boolean;
  readonly isSettingsOpen: boolean;
  readonly activeBranch: WarChestBranch;
  readonly activeTool: WarChestFortificationId | null;
  readonly selectedWeapon: WarChestWeaponId;
  open(anchorPose?: AnchorPoseLike): void;
  close(): void;
  selectBranch(branch: WarChestBranch): void;
  selectItem(itemId: WarChestItemId): boolean;
  setGold(gold: number): void;
  setUnlockedWeapons(ids: readonly string[]): void;
  setSettings(settings: SettingsV1): void;
  setPracticeMode(active: boolean): void;
  setUpdateAvailable(available: boolean): void;
  /** MVP items of a branch (or every MVP item). Phase 6 items live in `getP6Items`. */
  getItems(branch?: WarChestBranch): readonly WarChestItemView[];
  /** Phase 6 overflow items of a branch, with runtime lock state; `match` has none. */
  getP6Items(branch: WarChestBranch): readonly WarChestItemView[];
  /** Mounted radial page and the wedges it lists (Back and More included). */
  readonly radialPage: WarChestRadialPage;
  getRadialItems(): readonly RadialMenuItem<string>[];
  /** Runs a radial wedge action (`branch:*`, `page:*`, `back:*`, item id) as if it were selected. */
  activateRadialAction(actionId: string): void;
  pressControl(controlId: string): boolean;
  isPointingAtUi(source?: XRInputSource): boolean;
  handleSelectStart(source: XRInputSource): void;
  handleSelect(source: XRInputSource): boolean;
  update(
    inputState: InputRigState,
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
    dt: number,
  ): void;
  dispose(): void;
}

export const WAR_CHEST_BRANCHES: readonly WarChestBranch[] = [
  'weapons',
  'fortifications',
  'match',
] as const;

export const WAR_CHEST_ITEMS: readonly WarChestItemSpec[] = [
  {
    id: 'bare_hands',
    branch: 'weapons',
    label: 'Bare Hands',
    radialLabel: 'Bare Hands',
    goldCost: 0,
    defaultUnlocked: true,
  },
  {
    id: 'spear',
    branch: 'weapons',
    label: 'Spear',
    radialLabel: 'Spear',
    goldCost: 45,
  },
  {
    id: 'bow_arrow',
    branch: 'weapons',
    label: 'Bow & Arrow',
    radialLabel: 'Bow',
    goldCost: 75,
  },
  {
    id: 'handgun',
    branch: 'weapons',
    label: 'Handgun',
    radialLabel: 'Handgun',
    goldCost: 110,
  },
  {
    id: 'machine_gun',
    branch: 'weapons',
    label: 'Machine Gun',
    radialLabel: 'Machine Gun',
    goldCost: 0,
    soulCost: 150,
    lockedByDefault: true,
  },
  {
    id: 'dark_magic',
    branch: 'weapons',
    label: 'Dark Magic',
    radialLabel: 'Dark Magic',
    goldCost: 0,
    soulCost: 200,
    lockedByDefault: true,
  },
  {
    id: 'wooden_fence',
    branch: 'fortifications',
    label: 'Wooden Fence 0.22m',
    radialLabel: 'Fence',
    goldCost: 15,
  },
  {
    id: 'wooden_wall',
    branch: 'fortifications',
    label: 'Wooden Wall 0.22m',
    radialLabel: 'Wall',
    goldCost: 40,
  },
  {
    id: 'repair_tool',
    branch: 'fortifications',
    label: 'Repair Tool',
    radialLabel: 'Repair',
    goldCost: 0,
  },
  {
    id: 'start_wave',
    branch: 'match',
    label: 'Start Wave',
    radialLabel: 'Start Wave',
    goldCost: 0,
  },
  {
    id: 'restart_run',
    branch: 'match',
    label: 'Restart Match',
    radialLabel: 'Restart',
    goldCost: 0,
  },
  {
    id: 'practice_mode',
    branch: 'match',
    label: 'Practice Mode',
    radialLabel: 'Practice',
    goldCost: 0,
  },
  {
    id: 'settings',
    branch: 'match',
    label: 'Settings',
    radialLabel: 'Settings',
    goldCost: 0,
  },
  {
    id: 'reposition_base',
    branch: 'match',
    label: 'Reposition Base',
    radialLabel: 'Reposition',
    goldCost: 0,
  },
  {
    id: 'recenter',
    branch: 'match',
    label: 'Recenter',
    radialLabel: 'Recenter',
    goldCost: 0,
  },
] as const;

/** Radial ids of the overflow-page nav wedges, shown only once a P6 item of the branch is unlocked. */
export const WAR_CHEST_OVERFLOW_PAGE_IDS: Readonly<Record<WarChestOverflowBranch, string>> =
  Object.freeze({
    weapons: 'page:weapons-p6',
    fortifications: 'page:fortifications-p6',
  });

/** Radial id of the overflow page's Back wedge (returns to the parent branch wheel). */
export const WAR_CHEST_OVERFLOW_BACK_ID = 'back:branch';

const OVERFLOW_MORE_LABEL = 'More ▸';

function metaSoulCost(contentId: string): number | undefined {
  return META_UPGRADES.find((node) => node.unlocksContentId === contentId)?.baseCostSouls;
}

function p6ItemSpec(
  id: WarChestP6WeaponId | WarChestP6FortificationId,
  branch: WarChestOverflowBranch,
  content: {
    readonly name: string;
    readonly goldCost: number;
    readonly metaUnlockedByDefault: boolean;
  },
  radialLabel: string,
): WarChestItemSpec {
  const soulCost = metaSoulCost(id);
  return {
    id,
    branch,
    label: content.name,
    radialLabel,
    goldCost: content.goldCost,
    ...(soulCost !== undefined ? { soulCost } : {}),
    ...(content.metaUnlockedByDefault ? {} : { lockedByDefault: true }),
  };
}

/**
 * Phase 6 War-Chest items, kept out of `WAR_CHEST_ITEMS` so the MVP wheels keep their pinned
 * wedge counts. Gold costs come from the content specs, soul costs from the meta-tree node that
 * unlocks the item (none for chain_link, spike_trap, barbed_wire, ballista_turret).
 */
export const WAR_CHEST_P6_ITEMS: readonly WarChestItemSpec[] = Object.freeze([
  p6ItemSpec('sword', 'weapons', getWeaponSpec('sword'), 'Sword'),
  p6ItemSpec('battle_axe', 'weapons', getWeaponSpec('battle_axe'), 'Battle Axe'),
  p6ItemSpec('shotgun', 'weapons', getWeaponSpec('shotgun'), 'Blunderbuss'),
  p6ItemSpec('grenade', 'weapons', getWeaponSpec('grenade'), 'Grenade'),
  p6ItemSpec('chain_link', 'fortifications', getDefenseSpec('chain_link'), 'Chain-Link'),
  p6ItemSpec('stone_wall', 'fortifications', getDefenseSpec('stone_wall'), 'Stone Wall'),
  p6ItemSpec('spike_trap', 'fortifications', getDefenseSpec('spike_trap'), 'Spike Trap'),
  p6ItemSpec('barbed_wire', 'fortifications', getDefenseSpec('barbed_wire'), 'Barbed Wire'),
  p6ItemSpec('ballista_turret', 'fortifications', getDefenseSpec('ballista_turret'), 'Ballista'),
]);

const BRANCH_LABELS: Record<WarChestBranch, string> = {
  weapons: 'Weapons',
  fortifications: 'Fortifications',
  match: 'Match',
};

const ROOT_RADIAL_ITEMS: readonly RadialMenuItem<string>[] = [
  { id: 'branch:weapons', label: 'Weapons' },
  { id: 'branch:fortifications', label: 'Fortify' },
  { id: 'branch:match', label: 'Match' },
];

const ITEM_BY_ID = new Map<WarChestItemId, WarChestItemSpec>(
  [...WAR_CHEST_ITEMS, ...WAR_CHEST_P6_ITEMS].map((item) => [item.id, item]),
);

function isOverflowBranch(branch: WarChestBranch): branch is WarChestOverflowBranch {
  return branch === 'weapons' || branch === 'fortifications';
}

function formatItemDisplayLabel(
  spec: WarChestItemSpec,
  unlocked: boolean,
  locked: boolean,
): string {
  if (locked) {
    const soulSuffix = spec.soulCost !== undefined ? ` · ${spec.soulCost} Souls` : '';
    return `${spec.label}${soulSuffix} [Locked]`;
  }
  if (spec.branch === 'weapons') {
    if (spec.defaultUnlocked) return `${spec.label} · Free`;
    if (unlocked) return `${spec.label} · Unlocked`;
    return `${spec.label} · ${spec.goldCost}g`;
  }
  if (spec.goldCost > 0) {
    return `${spec.label} · ${spec.goldCost}g`;
  }
  return spec.label;
}

function cycleOption<T extends string>(current: T, options: readonly T[]): T {
  const idx = options.indexOf(current);
  return options[(idx + 1) % options.length];
}

function clampStep(value: number, delta: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value + delta)));
}

/**
 * Creates the War-Chest spatial menu integrating thumb-to-ring hand gesture,
 * non-dominant wrist watch tap, and controller thumbstick radial wheel triggers,
 * with combat busy suppression and a 3-branch hierarchy (`weapons`, `fortifications`, `match`).
 */
export function createWarChestMenu(options: WarChestMenuOptions): WarChestMenu {
  const root = new THREE.Group();
  root.name = 'table-war-chest-root';

  const panelGroup = new THREE.Group();
  panelGroup.name = 'table-war-chest-panels';
  panelGroup.visible = false;
  panelGroup.position.set(0, 1.38, -0.68);
  root.add(panelGroup);

  const stopKeepAbove = keepAbove(panelGroup, options.renderOrder ?? OVERLAY_RENDER_ORDER);

  const handMenuGesture: HandMenuGesture = createHandMenuGesture();
  const watchButton = createScalableLabel('Chest', 0.052, 0.035, {
    background: '#241a28',
    border: '#c9921a',
    fontSize: 0.013,
    name: 'war-chest-watch-button',
  });
  const wristWatch: WristMenuWatch = createWristMenuWatch(watchButton, options.envMap ?? null);
  root.add(wristWatch.root);

  let isOpen = false;
  let isSettingsOpen = false;
  let practiceModeActive = false;
  let hasExplicitPanelAnchor = false;
  let activeBranch: WarChestBranch = options.initialBranch ?? 'weapons';
  let activeTool: WarChestFortificationId | null = null;
  let selectedWeapon: WarChestWeaponId = 'bare_hands';
  let gold: number | null = options.initialGold !== undefined ? options.initialGold : null;
  let settings: SettingsV1 = { ...(options.initialSettings ?? DEFAULT_SETTINGS) };
  let dominantHand: Handedness = options.inputRig?.state.dominantHand ?? 'right';
  const currentDominantHand = (): Handedness =>
    options.inputRig?.state.dominantHand ?? dominantHand;
  let elapsedTime = 0;
  let disposed = false;
  let radialView: WarChestRadialPage = 'root';
  let panelOverflow = false;
  let lastRadialSource: XRInputSource | null = null;
  let pendingRadialReopenSource: XRInputSource | null = null;

  const unlockedWeapons = new Set<string>(['bare_hands']);
  if (options.initialUnlockedWeapons) {
    for (const id of options.initialUnlockedWeapons) {
      unlockedWeapons.add(id);
    }
  }

  const triggerHaptic = (
    preset: HapticPreset,
    handedness: Handedness = currentDominantHand(),
  ): void => {
    options.onHaptic?.(preset, handedness);
    if (options.inputRig) {
      options.inputRig.pulse(handedness, preset);
      return;
    }
    if (options.haptics && lastRadialSource) {
      options.haptics.preset(lastRadialSource, preset);
    }
  };

  const buildItemView = (spec: WarChestItemSpec): WarChestItemView => {
    const unlocked = Boolean(spec.defaultUnlocked) || unlockedWeapons.has(spec.id);
    const locked = Boolean(spec.lockedByDefault) && !unlockedWeapons.has(spec.id);
    return {
      ...spec,
      locked,
      unlocked,
      displayLabel: formatItemDisplayLabel(spec, unlocked, locked),
    };
  };

  const getBranchItems = (branch: WarChestBranch = activeBranch): readonly WarChestItemView[] =>
    WAR_CHEST_ITEMS.filter((item) => item.branch === branch).map(buildItemView);

  const getP6BranchItems = (branch: WarChestBranch): readonly WarChestItemView[] =>
    WAR_CHEST_P6_ITEMS.filter((item) => item.branch === branch).map(buildItemView);

  const hasUnlockedP6 = (branch: WarChestBranch): boolean =>
    getP6BranchItems(branch).some((item) => !item.locked);

  const toRadialItem = (item: WarChestItemView): RadialMenuItem<string> => ({
    id: item.id,
    label: item.locked ? `${item.radialLabel} (Locked)` : item.radialLabel,
  });

  const buildRadialItems = (): readonly RadialMenuItem<string>[] => {
    if (radialView === 'root') {
      return ROOT_RADIAL_ITEMS;
    }
    if (radialView === 'overflow' && isOverflowBranch(activeBranch)) {
      const items = getP6BranchItems(activeBranch).map(toRadialItem);
      items.push({ id: WAR_CHEST_OVERFLOW_BACK_ID, label: 'Back' });
      return items;
    }
    const items: RadialMenuItem<string>[] = getBranchItems(activeBranch).map(toRadialItem);
    if (isOverflowBranch(activeBranch) && hasUnlockedP6(activeBranch)) {
      items.push({ id: WAR_CHEST_OVERFLOW_PAGE_IDS[activeBranch], label: OVERFLOW_MORE_LABEL });
    }
    items.push({ id: 'back:root', label: 'Back' });
    return items;
  };

  let radialItems: readonly RadialMenuItem<string>[] = buildRadialItems();

  const buildBranchRows = (): MenuRow[] => {
    const headerRow: MenuCell[] = WAR_CHEST_BRANCHES.map((branch) => ({
      id: `branch-${branch}`,
      label: BRANCH_LABELS[branch],
      selected: branch === activeBranch,
      onSelect: () => selectBranch(branch),
    }));
    const goldLabel = gold === null ? 'War-Chest' : `War-Chest · ${Math.max(0, Math.floor(gold))}g`;
    const rows: MenuRow[] = [{ id: 'header', label: goldLabel }, headerRow];
    const showOverflow = isOverflowBranch(activeBranch) && hasUnlockedP6(activeBranch);
    const onOverflowPage = panelOverflow && showOverflow;
    const listed = onOverflowPage ? getP6BranchItems(activeBranch) : getBranchItems(activeBranch);
    for (const item of listed) {
      rows.push({
        id: item.id,
        label:
          item.id === 'practice_mode'
            ? `Practice Mode: ${practiceModeActive ? 'On' : 'Off'}`
            : item.displayLabel,
        selected:
          (item.branch === 'weapons' && item.id === selectedWeapon) ||
          (item.branch === 'fortifications' && item.id === activeTool) ||
          (item.id === 'settings' && isSettingsOpen) ||
          (item.id === 'practice_mode' && practiceModeActive),
        onSelect: () => {
          selectItem(item.id);
        },
      });
    }
    if (onOverflowPage) {
      rows.push({
        id: 'page-back',
        label: '◂ Back',
        onSelect: () => setPanelOverflow(false),
      });
    } else if (showOverflow) {
      rows.push({
        id: `page-${activeBranch}-p6`,
        label: OVERFLOW_MORE_LABEL,
        onSelect: () => setPanelOverflow(true),
      });
    }
    rows.push({
      id: 'close',
      label: 'Close',
      onSelect: () => close(),
    });
    return rows;
  };

  const dispatchSetting = <K extends keyof SettingsV1>(key: K, value: SettingsV1[K]): void => {
    settings = { ...settings, [key]: value };
    options.actionBus.dispatch({ type: 'update_setting', key, value });
    triggerHaptic('tick');
    refreshSettingsPanel();
  };

  const buildSettingsRows = (): MenuRow[] => [
    { id: 'settings-header', label: 'Settings' },
    {
      id: 'seatedMode',
      label: `Seated Mode: ${settings.seatedMode ? 'On' : 'Off'}`,
      onSelect: () => dispatchSetting('seatedMode', !settings.seatedMode),
    },
    [
      {
        id: 'tableDistance-dec',
        label: 'Dist -',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'tableDistanceCm',
            clampStep(
              settings.tableDistanceCm,
              -5,
              TABLE_DISTANCE_CM_RANGE.min,
              TABLE_DISTANCE_CM_RANGE.max,
            ),
          ),
      },
      {
        id: 'tableDistance-val',
        label: `Table ${settings.tableDistanceCm} cm`,
        weight: 2,
      },
      {
        id: 'tableDistance-inc',
        label: 'Dist +',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'tableDistanceCm',
            clampStep(
              settings.tableDistanceCm,
              5,
              TABLE_DISTANCE_CM_RANGE.min,
              TABLE_DISTANCE_CM_RANGE.max,
            ),
          ),
      },
    ],
    [
      {
        id: 'tableHeight-dec',
        label: 'Height -',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'tableHeightOffsetCm',
            clampStep(
              settings.tableHeightOffsetCm,
              -5,
              TABLE_HEIGHT_OFFSET_CM_RANGE.min,
              TABLE_HEIGHT_OFFSET_CM_RANGE.max,
            ),
          ),
      },
      {
        id: 'tableHeight-val',
        label: `Height ${settings.tableHeightOffsetCm >= 0 ? '+' : ''}${settings.tableHeightOffsetCm} cm`,
        weight: 2,
      },
      {
        id: 'tableHeight-inc',
        label: 'Height +',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'tableHeightOffsetCm',
            clampStep(
              settings.tableHeightOffsetCm,
              5,
              TABLE_HEIGHT_OFFSET_CM_RANGE.min,
              TABLE_HEIGHT_OFFSET_CM_RANGE.max,
            ),
          ),
      },
    ],
    {
      id: 'roomOcclusion',
      label: `Room Occlusion: ${settings.roomOcclusion}`,
      onSelect: () =>
        dispatchSetting(
          'roomOcclusion',
          cycleOption(settings.roomOcclusion, ROOM_OCCLUSION_OPTIONS),
        ),
    },
    {
      id: 'roomMeshOverlay',
      label: `Room Mesh Overlay: ${settings.roomMeshOverlay ? 'On' : 'Off'}`,
      onSelect: () => dispatchSetting('roomMeshOverlay', !settings.roomMeshOverlay),
    },
    {
      id: 'goreIntensity',
      label: `Gore: ${settings.goreIntensity}`,
      onSelect: () =>
        dispatchSetting(
          'goreIntensity',
          cycleOption(settings.goreIntensity, GORE_INTENSITY_OPTIONS),
        ),
    },
    {
      id: 'showFps',
      label: `FPS HUD: ${settings.showFps ? 'On' : 'Off'}`,
      onSelect: () => dispatchSetting('showFps', !settings.showFps),
    },
    [
      {
        id: 'fixedFoveation-dec',
        label: 'Fov -',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'fixedFoveation',
            Math.min(
              FIXED_FOVEATION_RANGE.max,
              Math.max(
                FIXED_FOVEATION_RANGE.min,
                Math.round((settings.fixedFoveation - 0.25) * 100) / 100,
              ),
            ),
          ),
      },
      {
        id: 'fixedFoveation-val',
        label:
          settings.fixedFoveation <= 0.001
            ? 'Foveation: Off'
            : `Foveation: ${Math.round(settings.fixedFoveation * 100)}%`,
        weight: 2.2,
        onSelect: () =>
          dispatchSetting('fixedFoveation', settings.fixedFoveation <= 0.001 ? 0.5 : 0),
      },
      {
        id: 'fixedFoveation-inc',
        label: 'Fov +',
        weight: 1,
        onSelect: () =>
          dispatchSetting(
            'fixedFoveation',
            Math.min(
              FIXED_FOVEATION_RANGE.max,
              Math.max(
                FIXED_FOVEATION_RANGE.min,
                Math.round((settings.fixedFoveation + 0.25) * 100) / 100,
              ),
            ),
          ),
      },
    ],
    {
      id: 'settings-close',
      label: 'Close Settings',
      onSelect: () => {
        isSettingsOpen = false;
        settingsPanel.root.visible = false;
        options.onToggleSettings?.(false);
        refreshPanel();
      },
    },
  ];

  const panel = createMenuPanel({
    name: 'war-chest',
    width: 0.48,
    rowHeight: 0.068,
    rowGap: 0.012,
    cellGap: 0.016,
    rows: buildBranchRows(),
  });
  panelGroup.add(panel.root);

  const settingsPanel = createMenuPanel({
    name: 'war-chest-settings',
    width: 0.46,
    rowHeight: 0.064,
    rowGap: 0.012,
    cellGap: 0.014,
    rows: buildSettingsRows(),
  });
  settingsPanel.root.position.set(0.5, 0, 0);
  settingsPanel.root.visible = false;
  panelGroup.add(settingsPanel.root);

  const panelBaseOrder = (options.renderOrder ?? OVERLAY_RENDER_ORDER) + 30;
  const createPanelBackdrop = (
    namePrefix: string,
    panelWidth: number,
  ): {
    readonly group: THREE.Group;
    readonly trim: THREE.Mesh;
    readonly backdrop: THREE.Mesh;
    syncHeight(height: number): void;
    dispose(): void;
  } => {
    const group = new THREE.Group();
    group.name = `${namePrefix}-frame`;
    const padX = 0.024;
    const padY = 0.022;
    const w = panelWidth + padX * 2;
    const trimGeo = new THREE.PlaneGeometry(1, 1);
    const trimMat = new THREE.MeshBasicMaterial({
      color: 0xb88b3a,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
    });
    const trim = new THREE.Mesh(trimGeo, trimMat);
    trim.name = `${namePrefix}-trim`;
    trim.renderOrder = panelBaseOrder;
    trim.raycast = () => undefined;

    const backdropGeo = new THREE.PlaneGeometry(1, 1);
    const backdropMat = new THREE.MeshBasicMaterial({
      color: 0x120e16,
      transparent: true,
      opacity: 0.94,
      depthTest: false,
      depthWrite: false,
    });
    const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
    backdrop.name = `${namePrefix}-backdrop`;
    backdrop.renderOrder = panelBaseOrder + 1;
    backdrop.raycast = () => undefined;

    group.add(trim, backdrop);

    const syncHeight = (height: number): void => {
      const h = Math.max(0.12, height) + padY * 2;
      trim.scale.set(w + 0.008, h + 0.008, 1);
      trim.position.set(0, -height / 2, -0.006);
      backdrop.scale.set(w, h, 1);
      backdrop.position.set(0, -height / 2, -0.005);
    };
    return {
      group,
      trim,
      backdrop,
      syncHeight,
      dispose() {
        trimGeo.dispose();
        trimMat.dispose();
        backdropGeo.dispose();
        backdropMat.dispose();
      },
    };
  };

  const mainFrame = createPanelBackdrop('war-chest', 0.48);
  panelGroup.add(mainFrame.group);
  const settingsFrame = createPanelBackdrop('war-chest-settings', 0.46);
  settingsFrame.group.position.set(0.5, 0, 0);
  settingsFrame.group.visible = false;
  panelGroup.add(settingsFrame.group);

  const applyOverlayMaterials = (target: THREE.Object3D, order: number): void => {
    target.traverse((node) => {
      if ((node as THREE.Mesh).isMesh || (node as THREE.Line).isLine) {
        const isLabelText = node.parent?.userData.labelTextObject === node;
        node.renderOrder = isLabelText ? order + 3 : order + 2;
        const mat = (node as THREE.Mesh).material;
        const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
        for (let i = 0; i < mats.length; i += 1) {
          const m = mats[i];
          if (m) {
            m.transparent = true;
            m.depthTest = false;
            m.depthWrite = false;
          }
        }
      }
    });
  };

  const refreshPanel = (): void => {
    if (disposed) return;
    panel.setRows(buildBranchRows());
    mainFrame.syncHeight(panel.height);
    applyOverlayMaterials(panel.root, panelBaseOrder);
    settingsFrame.group.visible = isSettingsOpen;
    radialItems = buildRadialItems();
  };

  const setPanelOverflow = (next: boolean): void => {
    panelOverflow = next;
    refreshPanel();
    triggerHaptic('tick');
  };

  const refreshSettingsPanel = (): void => {
    if (disposed) return;
    settingsPanel.setRows(buildSettingsRows());
    settingsFrame.syncHeight(settingsPanel.height);
    settingsFrame.group.visible = isSettingsOpen;
    applyOverlayMaterials(settingsPanel.root, panelBaseOrder);
  };
  mainFrame.syncHeight(panel.height);
  settingsFrame.syncHeight(settingsPanel.height);
  applyOverlayMaterials(panel.root, panelBaseOrder);
  applyOverlayMaterials(settingsPanel.root, panelBaseOrder);

  // Page changes reset the wheel and re-open it next update via pendingRadialReopenSource,
  // which primes the toolkit clock so requestOpen() is not dropped once uptime exceeds 1s.
  const showRadialPage = (page: WarChestRadialPage): void => {
    radialView = page;
    radialItems = buildRadialItems();
    if (lastRadialSource) {
      radialMenu.reset();
      pendingRadialReopenSource = lastRadialSource;
    }
  };

  const handleRadialAction = (actionId: string): void => {
    if (disposed) return;
    if (actionId.startsWith('branch:')) {
      const nextBranch = actionId.slice('branch:'.length) as WarChestBranch;
      selectBranch(nextBranch);
      showRadialPage('branch');
      return;
    }
    if (actionId === 'back:root') {
      showRadialPage('root');
      return;
    }
    if (actionId.startsWith('page:')) {
      if (
        isOverflowBranch(activeBranch) &&
        actionId === WAR_CHEST_OVERFLOW_PAGE_IDS[activeBranch] &&
        hasUnlockedP6(activeBranch)
      ) {
        triggerHaptic('tick');
        showRadialPage('overflow');
      }
      return;
    }
    if (actionId === WAR_CHEST_OVERFLOW_BACK_ID) {
      triggerHaptic('tick');
      showRadialPage('branch');
      return;
    }
    const selectedOk = selectItem(actionId as WarChestItemId);
    if (selectedOk) {
      if (actionId === 'settings') {
        if (isSettingsOpen) {
          pendingRadialReopenSource = null;
          radialMenu.reset();
          panelGroup.visible = isOpen;
        } else {
          close();
        }
      } else {
        close();
      }
    }
  };

  const radialMenu = createXrRadialMenu<string>(root as unknown as THREE.Scene, handleRadialAction);

  const radialHost = root.getObjectByName('xr-radial-menu-host') ?? root;
  const stopKeepRadialAbove = keepAbove(
    radialHost,
    (options.renderOrder ?? OVERLAY_RENDER_ORDER) + 60,
  );
  const ensureRadialOnTop = (): void => {
    const order = (options.renderOrder ?? OVERLAY_RENDER_ORDER) + 60;
    radialHost.traverse((node) => {
      if ((node as THREE.Mesh).isMesh || (node as THREE.Line).isLine) {
        node.renderOrder = Math.max(node.renderOrder, order);
        const mat = (node as THREE.Mesh).material;
        const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
        for (let i = 0; i < mats.length; i += 1) {
          const m = mats[i];
          if (m && (m.depthTest !== false || m.depthWrite !== false)) {
            m.depthTest = false;
            m.depthWrite = false;
          }
        }
      }
    });
  };
  const radialSkin: WarChestRadialSkin = createWarChestRadialSkin(radialHost, {
    isLocked: (itemId) => {
      const spec = ITEM_BY_ID.get(itemId as WarChestItemId);
      return spec ? buildItemView(spec).locked : undefined;
    },
  });

  // XR pointer raycaster + visible 3D glowing laser beam and hit dot for spatial menus (War-Chest,
  // Settings, Radial Wheel, HUD, Placement Guide). A 3D cylinder stays readable on Quest 3 stereo
  // where 1 px GL_LINES disappear against bright passthrough rooms.
  const uiPointer: Pointer = createPointer({ far: 6 });
  const extraPanels: readonly MenuPanel[] = options.extraPanels ?? [];
  const allFlatPanels: readonly MenuPanel[] = [panel, settingsPanel, ...extraPanels];
  const RAY_BEAM_UP = new THREE.Vector3(0, 1, 0);
  const RAY_BEAM_COLOR_HOVER = 0xffd166;
  const RAY_BEAM_COLOR_IDLE = 0x66d9ff;
  const rayLineGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 6, 1, false);
  const rayLineMat = new THREE.MeshBasicMaterial({
    color: RAY_BEAM_COLOR_IDLE,
    transparent: true,
    opacity: 0.92,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const rayLine = new THREE.Mesh(rayLineGeo, rayLineMat);
  rayLine.name = 'war-chest-ui-ray';
  rayLine.visible = false;
  rayLine.frustumCulled = false;
  rayLine.userData.skipArenaOcclusion = true;
  rayLine.renderOrder = (options.renderOrder ?? OVERLAY_RENDER_ORDER) + 90;
  root.add(rayLine);

  const rayDotGeo = new THREE.SphereGeometry(0.009, 12, 10);
  const rayDotMat = new THREE.MeshBasicMaterial({
    color: RAY_BEAM_COLOR_HOVER,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const rayDot = new THREE.Mesh(rayDotGeo, rayDotMat);
  rayDot.name = 'war-chest-ui-dot';
  rayDot.visible = false;
  rayDot.userData.skipArenaOcclusion = true;
  rayDot.renderOrder = (options.renderOrder ?? OVERLAY_RENDER_ORDER) + 91;
  root.add(rayDot);

  const hoveredBySource = new Map<XRInputSource, { panel: MenuPanel; cellId: string }>();
  let activeHoverPanel: MenuPanel | null = null;
  let activeHoverCellId: string | null = null;
  const controllerMenuBtnPrev = new Map<XRInputSource, boolean>();
  const scratchRayOrigin = new THREE.Vector3();
  const scratchRayDir = new THREE.Vector3();
  const scratchRayQuat = new THREE.Quaternion();
  const scratchBeamDelta = new THREE.Vector3();
  const scratchViewerPos = new THREE.Vector3();
  const scratchViewerQuat = new THREE.Quaternion();
  const scratchViewerEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scratchPanelForward = new THREE.Vector3();
  const flatRootsScratch: THREE.Object3D[] = [];

  const orientRayBeam = (
    ox: number,
    oy: number,
    oz: number,
    tx: number,
    ty: number,
    tz: number,
    colorHex: number,
  ): void => {
    scratchBeamDelta.set(tx - ox, ty - oy, tz - oz);
    const len = scratchBeamDelta.length();
    if (len < 1e-4) {
      rayLine.visible = false;
      return;
    }
    scratchBeamDelta.divideScalar(len);
    rayLine.position.set((ox + tx) * 0.5, (oy + ty) * 0.5, (oz + tz) * 0.5);
    rayLine.scale.set(1, len, 1);
    rayLine.quaternion.setFromUnitVectors(RAY_BEAM_UP, scratchBeamDelta);
    rayLineMat.color.setHex(colorHex);
    rayLine.visible = true;
  };

  const clearFlatHover = (): void => {
    if (activeHoverPanel) {
      activeHoverPanel.setHovered(null);
      activeHoverPanel = null;
      activeHoverCellId = null;
    }
    rayLine.visible = false;
    rayDot.visible = false;
    hoveredBySource.clear();
  };

  const positionPanelInFrontOfViewer = (
    frame: XRFrame | null | undefined,
    referenceSpace: XRReferenceSpace | null | undefined,
  ): void => {
    if (!frame || !referenceSpace || typeof frame.getViewerPose !== 'function') return;
    let viewer: XRViewerPose | null | undefined;
    try {
      viewer = frame.getViewerPose(referenceSpace);
    } catch {
      return;
    }
    if (!viewer) return;
    const t = viewer.transform;
    scratchViewerPos.set(t.position.x, t.position.y, t.position.z);
    scratchViewerQuat.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
    scratchViewerEuler.setFromQuaternion(scratchViewerQuat, 'YXZ');
    const yaw = scratchViewerEuler.y;
    scratchPanelForward.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    // Place the panel comfortably in front of the player, stepping back slightly when Settings is open so both panels fit in view.
    const dist = isSettingsOpen ? 0.88 : 0.72;
    const xOffset = isSettingsOpen ? -0.25 : 0;
    panelGroup.position.set(
      scratchViewerPos.x + scratchPanelForward.x * dist + Math.cos(yaw) * xOffset,
      scratchViewerPos.y + 0.08,
      scratchViewerPos.z + scratchPanelForward.z * dist - Math.sin(yaw) * xOffset,
    );
    panelGroup.quaternion.setFromAxisAngle(scratchRayDir.set(0, 1, 0), yaw);
    panelGroup.updateMatrixWorld(true);
  };

  const applyAnchorPose = (anchorPose: AnchorPoseLike): void => {
    hasExplicitPanelAnchor = true;
    panelGroup.position.set(anchorPose.position.x, anchorPose.position.y, anchorPose.position.z);
    const quat = anchorPose.quaternion ?? anchorPose.orientation;
    if (quat) {
      panelGroup.quaternion.set(quat.x, quat.y, quat.z, quat.w).normalize();
    }
  };

  const open = (anchorPose?: AnchorPoseLike): void => {
    if (disposed) return;
    if (anchorPose) {
      applyAnchorPose(anchorPose);
    } else {
      hasExplicitPanelAnchor = false;
    }
    panelGroup.visible = !radialMenu.isModal;
    if (!isOpen) {
      isOpen = true;
      options.actionBus.dispatch({ type: 'open_war_chest', open: true });
    }
  };

  const close = (): void => {
    if (disposed) return;
    panelGroup.visible = false;
    isSettingsOpen = false;
    settingsPanel.root.visible = false;
    settingsFrame.group.visible = false;
    pendingRadialReopenSource = null;
    radialView = 'root';
    panelOverflow = false;
    if (radialMenu.isModal) {
      radialMenu.reset();
    }
    if (isOpen) {
      isOpen = false;
      options.actionBus.dispatch({ type: 'open_war_chest', open: false });
    }
    refreshPanel();
  };

  const selectBranch = (branch: WarChestBranch): void => {
    if (disposed) return;
    if (!WAR_CHEST_BRANCHES.includes(branch)) return;
    activeBranch = branch;
    radialView = 'branch';
    panelOverflow = false;
    refreshPanel();
    triggerHaptic('tick');
  };

  const selectItem = (itemId: WarChestItemId): boolean => {
    if (disposed) return false;
    const spec = ITEM_BY_ID.get(itemId);
    if (!spec) return false;

    const view = buildItemView(spec);
    if (view.locked) {
      triggerHaptic('error');
      return false;
    }

    if (spec.branch === 'weapons') {
      if (gold !== null && !view.unlocked && spec.goldCost > gold) {
        triggerHaptic('error');
        return false;
      }
      selectedWeapon = spec.id as WarChestWeaponId;
      options.actionBus.dispatch({
        type: 'equip_weapon',
        weaponId: spec.id,
        hand: currentDominantHand(),
      });
      triggerHaptic('confirm');
      refreshPanel();
      return true;
    }

    if (spec.branch === 'fortifications') {
      if (gold !== null && spec.goldCost > gold) {
        triggerHaptic('error');
        return false;
      }
      const toolId = spec.id as WarChestFortificationId;
      activeTool = toolId;
      options.onToolSelected?.(toolId);
      if (options.dispatchDefenseOnToolSelect !== false) {
        if (toolId === 'repair_tool') {
          options.actionBus.dispatch({ type: 'repair_defense', segmentId: '' });
        } else {
          options.actionBus.dispatch({
            type: 'place_defense',
            defenseId: toolId,
            points: [],
          });
        }
      }
      triggerHaptic('confirm');
      refreshPanel();
      return true;
    }

    if (spec.id === 'start_wave') {
      options.actionBus.dispatch({ type: 'start_wave', early: true });
      triggerHaptic('confirm');
      return true;
    }

    if (spec.id === 'restart_run') {
      options.actionBus.dispatch({ type: 'restart_run' });
      triggerHaptic('confirm');
      return true;
    }

    if (spec.id === 'practice_mode') {
      practiceModeActive = !practiceModeActive;
      options.actionBus.dispatch({ type: 'start_practice_mode', enabled: practiceModeActive });
      triggerHaptic('confirm');
      refreshPanel();
      return true;
    }

    if (spec.id === 'settings') {
      isSettingsOpen = !isSettingsOpen;
      settingsPanel.root.visible = isSettingsOpen;
      options.onToggleSettings?.(isSettingsOpen);
      triggerHaptic('confirm');
      refreshPanel();
      return true;
    }

    if (spec.id === 'reposition_base') {
      options.onRepositionBase?.();
      triggerHaptic('confirm');
      return true;
    }

    if (spec.id === 'recenter') {
      options.actionBus.dispatch({ type: 'recenter' });
      options.onRecenter?.();
      triggerHaptic('confirm');
      return true;
    }

    return false;
  };

  const watchForward = new THREE.Vector3();
  const watchBackNormal = new THREE.Vector3();
  const watchAnchorPos = new THREE.Vector3();
  const watchWorldPos = new THREE.Vector3();
  const watchToViewer = new THREE.Vector3();
  const syntheticProbes: readonly HandContactProbe[] = [
    { point: new THREE.Vector3(), radius: 0.008 },
    { point: new THREE.Vector3(), radius: 0.008 },
  ];

  const updateWatch = (
    inputState: InputRigState,
    combatBusy: boolean,
    viewerPos: THREE.Vector3 | null,
  ): boolean => {
    const nonDominant: Handedness = inputState.dominantHand === 'right' ? 'left' : 'right';
    const watchHand = inputState[nonDominant];
    const pointerHand = inputState[inputState.dominantHand];

    // Touch controllers open the radial menu directly via B/Y or thumbstick click; hiding the
    // wrist watch for controllers prevents it from clipping awkwardly into the controller grip.
    if (!watchHand.tracked || watchHand.sourceKind === 'controller') {
      wristWatch.setVisible(false);
      wristWatch.updateTouch(null);
      return false;
    }

    // WebXR wrist joint convention: -Z points from wrist toward fingers, +Y points out the dorsal
    // back of the wrist. Shifting -5.5 cm along forward seats the watch band cleanly on the wrist
    // behind the palm instead of across the knuckles.
    const wq = watchHand.gesture.wristQuaternion;
    watchForward.set(0, 0, -1).applyQuaternion(wq);
    watchBackNormal.set(0, 1, 0).applyQuaternion(wq);
    if (watchForward.lengthSq() < 1e-6) {
      watchForward.copy(watchHand.gesture.aimDirection);
    }
    if (watchBackNormal.lengthSq() < 1e-6) {
      watchBackNormal.copy(watchHand.gesture.palmNormal).negate();
    }
    watchForward.normalize();
    watchBackNormal.normalize();
    watchAnchorPos.copy(watchHand.gesture.wristPosition).addScaledVector(watchForward, -0.055);

    wristWatch.setVisible(true);
    wristWatch.update(watchAnchorPos, watchForward, watchBackNormal);
    wristWatch.updateTime(Date.now());

    // Only allow watch taps when the watch face is angled toward the player's eyes, so two-handed
    // bow draws or weapon swings never trigger the menu accidentally.
    if (viewerPos) {
      watchToViewer.subVectors(viewerPos, watchAnchorPos);
      if (watchToViewer.lengthSq() > 1e-6) {
        watchToViewer.normalize();
        if (watchBackNormal.dot(watchToViewer) < 0.35) {
          wristWatch.updateTouch(null);
          return false;
        }
      }
    }

    if (combatBusy || !pointerHand.tracked) {
      wristWatch.updateTouch(null);
      return false;
    }

    const dominantVisual = options.inputRig?.getHandVisual(inputState.dominantHand);
    if (dominantVisual?.root.visible) {
      wristWatch.root.getWorldPosition(watchWorldPos);
      if (watchWorldPos.distanceTo(dominantVisual.palmPosition) >= WRIST_WATCH_PROBE_REACH) {
        wristWatch.touchOutOfReach();
        return false;
      }
      return wristWatch.updateTouch(dominantVisual.contactProbes);
    }

    syntheticProbes[0].point.copy(pointerHand.gesture.indexTip);
    syntheticProbes[1].point.copy(pointerHand.gesture.thumbTip);
    return wristWatch.updateTouch(syntheticProbes);
  };

  return {
    root,
    panel,
    settingsPanel,
    wristWatch,
    radialSkin,

    get isOpen() {
      return isOpen;
    },

    get isSettingsOpen() {
      return isSettingsOpen;
    },

    get activeBranch() {
      return activeBranch;
    },

    get activeTool() {
      return activeTool;
    },

    get selectedWeapon() {
      return selectedWeapon;
    },

    open,
    close,
    selectBranch,
    selectItem,

    setGold(nextGold) {
      if (disposed) return;
      const clean = Number.isFinite(nextGold) ? Math.max(0, Math.floor(nextGold)) : 0;
      if (gold === clean) return;
      gold = clean;
      refreshPanel();
    },

    setUnlockedWeapons(ids) {
      if (disposed) return;
      const next = new Set<string>(['bare_hands']);
      for (const id of ids) {
        next.add(id);
      }
      if (next.size === unlockedWeapons.size) {
        let identical = true;
        for (const id of next) {
          if (!unlockedWeapons.has(id)) {
            identical = false;
            break;
          }
        }
        if (identical) return;
      }
      unlockedWeapons.clear();
      for (const id of next) {
        unlockedWeapons.add(id);
      }
      refreshPanel();
      radialSkin.refreshLocks();
    },

    setSettings(nextSettings) {
      if (disposed) return;
      const keys = Object.keys(nextSettings) as Array<keyof SettingsV1>;
      let changed = false;
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        if (settings[k] !== nextSettings[k]) {
          changed = true;
          break;
        }
      }
      if (!changed) return;
      settings = { ...nextSettings };
      refreshSettingsPanel();
    },

    setPracticeMode(active) {
      if (disposed || practiceModeActive === active) return;
      practiceModeActive = active;
      refreshPanel();
    },

    setUpdateAvailable(available) {
      if (!disposed) {
        wristWatch.setUpdateAvailable(available);
      }
    },

    getItems(branch) {
      return branch ? getBranchItems(branch) : WAR_CHEST_ITEMS.map(buildItemView);
    },

    getP6Items(branch) {
      return getP6BranchItems(branch);
    },

    get radialPage() {
      return radialView;
    },

    getRadialItems() {
      return radialItems;
    },

    activateRadialAction(actionId) {
      handleRadialAction(actionId);
    },

    pressControl(controlId) {
      if (disposed || !isOpen) return false;
      if (controlId.startsWith('war-chest-settings-')) {
        if (!isSettingsOpen) return false;
        return settingsPanel.activate(controlId.slice('war-chest-settings-'.length));
      }
      if (controlId.startsWith('war-chest-')) {
        return panel.activate(controlId.slice('war-chest-'.length));
      }
      if (panel.activate(controlId)) return true;
      if (!isSettingsOpen) return false;
      return settingsPanel.activate(controlId);
    },

    isPointingAtUi(source) {
      if (disposed) return false;
      if (isOpen || radialMenu.isModal) return true;
      if (source) return hoveredBySource.has(source);
      for (const s of hoveredBySource.keys()) {
        if (s.handedness === dominantHand || s.handedness === 'none') {
          return true;
        }
      }
      return false;
    },

    handleSelectStart(source) {
      if (!disposed) {
        lastRadialSource = source;
        radialMenu.handleSelectStart(source);
      }
    },

    handleSelect(source) {
      if (disposed) return false;
      lastRadialSource = source;
      if (radialMenu.handleSelect(source)) {
        return true;
      }
      const hovered = hoveredBySource.get(source);
      if (hovered) {
        const activated = hovered.panel.activate(hovered.cellId);
        if (activated) {
          triggerHaptic('press', source.handedness === 'left' ? 'left' : 'right');
          return true;
        }
      }
      return false;
    },

    update(inputState, frame, referenceSpace, dt) {
      if (disposed) return;
      dominantHand = inputState.dominantHand;
      const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.25, dt) : 0;
      elapsedTime += safeDt;

      const combatBusy = options.isCombatBusy?.() === true;

      if (frame && referenceSpace) {
        const gestureTriggered = handMenuGesture.update(
          frame,
          referenceSpace,
          elapsedTime,
          !combatBusy,
        );
        if (gestureTriggered && !combatBusy) {
          lastRadialSource = gestureTriggered;
          if (isOpen) {
            close();
          } else {
            open();
            if (typeof frame.getViewerPose === 'function') {
              radialMenu.requestOpen(gestureTriggered);
            }
          }
          triggerHaptic('press', dominantHand);
        }

        // Controller shortcut: pressing B/Y (buttons[5]) opens or closes the radial menu directly
        // without having to touch the wrist watch.
        const sessionSources = frame.session?.inputSources;
        if (sessionSources) {
          for (const source of sessionSources) {
            if (!source || source.hand || !source.gamepad) continue;
            const bPressed = Boolean(source.gamepad.buttons?.[5]?.pressed);
            const wasPressed = controllerMenuBtnPrev.get(source) ?? false;
            controllerMenuBtnPrev.set(source, bPressed);
            if (bPressed && !wasPressed && !combatBusy) {
              lastRadialSource = source;
              if (isOpen || radialMenu.isModal) {
                close();
              } else {
                open();
                if (typeof frame.getViewerPose === 'function') {
                  radialMenu.requestOpen(source);
                }
              }
              triggerHaptic('press', source.handedness === 'left' ? 'left' : 'right');
              break;
            }
          }
        }
      } else if (combatBusy) {
        handMenuGesture.reset();
      }

      let watchViewerPos: THREE.Vector3 | null = null;
      if (frame && referenceSpace && typeof frame.getViewerPose === 'function') {
        try {
          const vp = frame.getViewerPose(referenceSpace);
          if (vp?.transform) {
            scratchViewerPos.set(
              vp.transform.position.x,
              vp.transform.position.y,
              vp.transform.position.z,
            );
            watchViewerPos = scratchViewerPos;
          }
        } catch {
          watchViewerPos = null;
        }
      }
      const watchTapped = updateWatch(inputState, combatBusy, watchViewerPos);
      if (watchTapped && !combatBusy) {
        if (isOpen) {
          close();
        } else {
          open();
          const source = options.inputRig?.getInputSource(dominantHand);
          if (source && frame && typeof frame.getViewerPose === 'function') {
            lastRadialSource = source;
            radialMenu.requestOpen(source);
          }
        }
        triggerHaptic('press', dominantHand);
      }

      if (frame && referenceSpace && typeof frame.getViewerPose === 'function') {
        const wasModal = radialMenu.isModal;
        const wasPanelVisible = panelGroup.visible;
        if (pendingRadialReopenSource) {
          const reopenSource = pendingRadialReopenSource;
          pendingRadialReopenSource = null;
          // Prime previousTime = elapsedTime after reset() so requestOpen() is not dropped when elapsedTime > 1s.
          radialMenu.update(frame, referenceSpace, elapsedTime, radialItems, combatBusy);
          if (!combatBusy) {
            radialMenu.requestOpen(reopenSource);
            radialMenu.update(frame, referenceSpace, elapsedTime, radialItems, combatBusy);
          }
        } else {
          radialMenu.update(frame, referenceSpace, elapsedTime, radialItems, combatBusy);
        }
        if (!wasModal && radialMenu.isModal && !isOpen) {
          open();
        } else if (wasModal && !radialMenu.isModal && isOpen && !isSettingsOpen) {
          close();
        }
        // Never show flat panels at the same time as the modal radial wheel so they cannot clip it.
        panelGroup.visible = isOpen && !radialMenu.isModal;
        if (panelGroup.visible) {
          applyOverlayMaterials(panel.root, panelBaseOrder);
          applyOverlayMaterials(settingsPanel.root, panelBaseOrder);
          if (!wasPanelVisible && !hasExplicitPanelAnchor) {
            positionPanelInFrontOfViewer(frame, referenceSpace);
          }
        }
        if (radialMenu.isModal) {
          ensureRadialOnTop();
        }

        // Resolve dominant pointer ray for menu-open fallback laser visibility (radial wheel or
        // open flat panels when aiming between buttons).
        let fallbackRayFound = false;
        let fallbackOriginX = 0;
        let fallbackOriginY = 0;
        let fallbackOriginZ = 0;
        let fallbackDirX = 0;
        let fallbackDirY = 0;
        let fallbackDirZ = -1;
        const capturePointerFallback = (
          source: XRInputSource,
          ox: number,
          oy: number,
          oz: number,
          dx: number,
          dy: number,
          dz: number,
        ): void => {
          if (!fallbackRayFound || source.handedness === dominantHand) {
            fallbackRayFound = true;
            fallbackOriginX = ox;
            fallbackOriginY = oy;
            fallbackOriginZ = oz;
            fallbackDirX = dx;
            fallbackDirY = dy;
            fallbackDirZ = dz;
          }
        };

        // Raycast flat spatial panels (War-Chest, Settings, HUD, Placement Guide) whenever the radial wheel is not modal.
        if (!radialMenu.isModal) {
          flatRootsScratch.length = 0;
          if (panelGroup.visible) {
            flatRootsScratch.push(panel.root);
            if (settingsPanel.root.visible) flatRootsScratch.push(settingsPanel.root);
          }
          for (let i = 0; i < extraPanels.length; i += 1) {
            const extra = extraPanels[i];
            let vis = true;
            for (let n: THREE.Object3D | null = extra.root; n; n = n.parent) {
              if (!n.visible) {
                vis = false;
                break;
              }
            }
            if (vis) flatRootsScratch.push(extra.root);
          }

          hoveredBySource.clear();
          let bestHitPanel: MenuPanel | null = null;
          let bestHitCellId: string | null = null;
          let bestHitDist = Number.POSITIVE_INFINITY;
          let bestOriginX = 0;
          let bestOriginY = 0;
          let bestOriginZ = 0;
          let bestPointX = 0;
          let bestPointY = 0;
          let bestPointZ = 0;
          let bestAnyPanelHit = false;
          let bestAnyDist = Number.POSITIVE_INFINITY;
          let bestAnyOriginX = 0;
          let bestAnyOriginY = 0;
          let bestAnyOriginZ = 0;
          let bestAnyPointX = 0;
          let bestAnyPointY = 0;
          let bestAnyPointZ = 0;

          if (frame.session?.inputSources) {
            for (let i = 0; i < flatRootsScratch.length; i += 1) {
              flatRootsScratch[i].updateWorldMatrix(true, true);
            }
            for (const source of frame.session.inputSources) {
              if (!source) continue;
              const pose =
                source.targetRaySpace && typeof frame.getPose === 'function'
                  ? frame.getPose(source.targetRaySpace, referenceSpace)
                  : undefined;
              if (!pose?.transform) continue;
              const t = pose.transform;
              scratchRayOrigin.set(t.position.x, t.position.y, t.position.z);
              scratchRayQuat.set(
                t.orientation.x,
                t.orientation.y,
                t.orientation.z,
                t.orientation.w,
              );
              scratchRayDir.set(0, 0, -1).applyQuaternion(scratchRayQuat).normalize();
              capturePointerFallback(
                source,
                scratchRayOrigin.x,
                scratchRayOrigin.y,
                scratchRayOrigin.z,
                scratchRayDir.x,
                scratchRayDir.y,
                scratchRayDir.z,
              );
              if (flatRootsScratch.length === 0) continue;
              const hit = uiPointer.cast(scratchRayOrigin, scratchRayDir, flatRootsScratch);
              if (!hit) continue;
              if (hit.distance < bestAnyDist) {
                bestAnyDist = hit.distance;
                bestAnyPanelHit = true;
                bestAnyOriginX = scratchRayOrigin.x;
                bestAnyOriginY = scratchRayOrigin.y;
                bestAnyOriginZ = scratchRayOrigin.z;
                bestAnyPointX = hit.point.x;
                bestAnyPointY = hit.point.y;
                bestAnyPointZ = hit.point.z;
              }
              let matchedPanel: MenuPanel | null = null;
              let matchedCell: string | null = null;
              for (let p = 0; p < allFlatPanels.length; p += 1) {
                const candidate = allFlatPanels[p];
                if (candidate.root === hit.root) {
                  matchedCell = candidate.cellAt(hit.object);
                  if (matchedCell !== null) {
                    matchedPanel = candidate;
                  }
                  break;
                }
              }
              if (matchedPanel && matchedCell !== null) {
                hoveredBySource.set(source, { panel: matchedPanel, cellId: matchedCell });
                if (hit.distance < bestHitDist) {
                  bestHitDist = hit.distance;
                  bestHitPanel = matchedPanel;
                  bestHitCellId = matchedCell;
                  bestOriginX = scratchRayOrigin.x;
                  bestOriginY = scratchRayOrigin.y;
                  bestOriginZ = scratchRayOrigin.z;
                  bestPointX = hit.point.x;
                  bestPointY = hit.point.y;
                  bestPointZ = hit.point.z;
                }
              }
            }
          }

          if (bestHitPanel && bestHitCellId !== null) {
            if (activeHoverPanel && activeHoverPanel !== bestHitPanel) {
              activeHoverPanel.setHovered(null);
            }
            if (activeHoverPanel !== bestHitPanel || activeHoverCellId !== bestHitCellId) {
              bestHitPanel.setHovered(bestHitCellId);
              activeHoverPanel = bestHitPanel;
              activeHoverCellId = bestHitCellId;
            }
            orientRayBeam(
              bestOriginX,
              bestOriginY,
              bestOriginZ,
              bestPointX,
              bestPointY,
              bestPointZ,
              RAY_BEAM_COLOR_HOVER,
            );
            rayDotMat.color.setHex(RAY_BEAM_COLOR_HOVER);
            rayDot.position.set(bestPointX, bestPointY, bestPointZ);
            rayDot.visible = true;
          } else if (bestAnyPanelHit) {
            if (activeHoverPanel) {
              activeHoverPanel.setHovered(null);
              activeHoverPanel = null;
              activeHoverCellId = null;
            }
            orientRayBeam(
              bestAnyOriginX,
              bestAnyOriginY,
              bestAnyOriginZ,
              bestAnyPointX,
              bestAnyPointY,
              bestAnyPointZ,
              RAY_BEAM_COLOR_IDLE,
            );
            rayDotMat.color.setHex(RAY_BEAM_COLOR_IDLE);
            rayDot.position.set(bestAnyPointX, bestAnyPointY, bestAnyPointZ);
            rayDot.visible = true;
          } else {
            clearFlatHover();
            if (isOpen || panelGroup.visible) {
              if (!fallbackRayFound) {
                const domHand = inputState[dominantHand];
                if (domHand.tracked && domHand.gesture.tracked) {
                  fallbackRayFound = true;
                  fallbackOriginX = domHand.gesture.aimOrigin.x;
                  fallbackOriginY = domHand.gesture.aimOrigin.y;
                  fallbackOriginZ = domHand.gesture.aimOrigin.z;
                  fallbackDirX = domHand.gesture.aimDirection.x;
                  fallbackDirY = domHand.gesture.aimDirection.y;
                  fallbackDirZ = domHand.gesture.aimDirection.z;
                }
              }
              if (fallbackRayFound) {
                orientRayBeam(
                  fallbackOriginX,
                  fallbackOriginY,
                  fallbackOriginZ,
                  fallbackOriginX + fallbackDirX * 1.25,
                  fallbackOriginY + fallbackDirY * 1.25,
                  fallbackOriginZ + fallbackDirZ * 1.25,
                  RAY_BEAM_COLOR_IDLE,
                );
              }
            }
          }
        } else {
          clearFlatHover();
          // Keep a visible pointer laser while the modal radial wheel is open so the player can see
          // where the controller/hand ray aims across slices.
          if (frame.session?.inputSources) {
            for (const source of frame.session.inputSources) {
              if (!source) continue;
              const pose =
                source.targetRaySpace && typeof frame.getPose === 'function'
                  ? frame.getPose(source.targetRaySpace, referenceSpace)
                  : undefined;
              if (!pose?.transform) continue;
              const t = pose.transform;
              scratchRayOrigin.set(t.position.x, t.position.y, t.position.z);
              scratchRayQuat.set(
                t.orientation.x,
                t.orientation.y,
                t.orientation.z,
                t.orientation.w,
              );
              scratchRayDir.set(0, 0, -1).applyQuaternion(scratchRayQuat).normalize();
              capturePointerFallback(
                source,
                scratchRayOrigin.x,
                scratchRayOrigin.y,
                scratchRayOrigin.z,
                scratchRayDir.x,
                scratchRayDir.y,
                scratchRayDir.z,
              );
            }
          }
          if (!fallbackRayFound) {
            const domHand = inputState[dominantHand];
            if (domHand.tracked && domHand.gesture.tracked) {
              fallbackRayFound = true;
              fallbackOriginX = domHand.gesture.aimOrigin.x;
              fallbackOriginY = domHand.gesture.aimOrigin.y;
              fallbackOriginZ = domHand.gesture.aimOrigin.z;
              fallbackDirX = domHand.gesture.aimDirection.x;
              fallbackDirY = domHand.gesture.aimDirection.y;
              fallbackDirZ = domHand.gesture.aimDirection.z;
            }
          }
          if (fallbackRayFound) {
            orientRayBeam(
              fallbackOriginX,
              fallbackOriginY,
              fallbackOriginZ,
              fallbackOriginX + fallbackDirX * 0.9,
              fallbackOriginY + fallbackDirY * 0.9,
              fallbackOriginZ + fallbackDirZ * 0.9,
              RAY_BEAM_COLOR_HOVER,
            );
          }
        }
      }
      radialSkin.update();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      pendingRadialReopenSource = null;
      clearFlatHover();
      controllerMenuBtnPrev.clear();
      stopKeepRadialAbove();
      stopKeepAbove();
      handMenuGesture.reset();
      radialSkin.dispose();
      radialMenu.dispose();
      wristWatch.dispose();
      disposeScalableLabel(watchButton);
      panel.dispose();
      settingsPanel.dispose();
      mainFrame.dispose();
      settingsFrame.dispose();
      rayLineGeo.dispose();
      rayLineMat.dispose();
      rayDotGeo.dispose();
      rayDotMat.dispose();
      panelGroup.clear();
      root.clear();
      root.removeFromParent();
    },
  };
}
