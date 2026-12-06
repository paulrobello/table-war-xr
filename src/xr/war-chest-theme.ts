import { createRadialMenu, type RadialMenuTheme, setScalableLabelColor } from '@par/xr-workspace';
import * as THREE from 'three';
import type { RuntimeAssetManifest } from '../render/asset-manifest.ts';

/** Dark-fantasy War-Chest palette (docs/art-bible.md §3). */
export const WAR_CHEST_PALETTE = {
  forgedIron: '#3b404a',
  obsidian: '#24232c',
  amberSelect: '#f59e0b',
  goldRim: '#e6a832',
  heraldicCrimson: '#9e2a2b',
  parchment: '#f3e9d2',
  hoverInk: '#1c1418',
  lockedDim: '#6a6670',
} as const;

/**
 * Forged-iron sectors, obsidian cancel hub, amber hover fill, gold rim and parchment text.
 * Every value is `#rrggbb`, so `createRadialMenu({ theme })` accepts it unchanged.
 */
export const WAR_CHEST_RADIAL_THEME: Readonly<RadialMenuTheme> = Object.freeze({
  glass: WAR_CHEST_PALETTE.forgedIron,
  selected: WAR_CHEST_PALETTE.amberSelect,
  cancel: WAR_CHEST_PALETTE.obsidian,
  text: WAR_CHEST_PALETTE.parchment,
  outline: WAR_CHEST_PALETTE.goldRim,
});

/**
 * `@par/xr-workspace` 0.5.0 authored radial palette. `createXrRadialMenu` builds its inner
 * wheel without a theme, so the skin maps these toolkit colors onto the War-Chest theme.
 */
export const TOOLKIT_RADIAL_DEFAULT_COLORS: Readonly<RadialMenuTheme> = Object.freeze({
  glass: '#101c27',
  selected: '#315c6d',
  cancel: '#17212d',
  text: '#dce7ed',
  outline: '#66d5e7',
});

// ---------------------------------------------------------------------------
// Icon atlas
// ---------------------------------------------------------------------------

export interface WarChestAtlasRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface WarChestAtlasFrame {
  readonly key: string;
  readonly label: string;
  readonly branch: string;
  readonly locked: boolean;
  readonly frame: WarChestAtlasRect;
  readonly content: WarChestAtlasRect;
  readonly uv: {
    readonly u0: number;
    readonly v0: number;
    readonly u1: number;
    readonly v1: number;
  };
}

export interface WarChestIconAtlas {
  readonly image: string;
  readonly width: number;
  readonly height: number;
  readonly frames: ReadonlyMap<string, WarChestAtlasFrame>;
}

/** three.js UV window for a frame (flipY = true), ready for `Texture.offset` / `Texture.repeat`. */
export interface WarChestUvWindow {
  readonly offsetX: number;
  readonly offsetY: number;
  readonly repeatX: number;
  readonly repeatY: number;
}

export const WAR_CHEST_ATLAS_JSON_URL = './assets/ui/war-chest-icons.json';
export const WAR_CHEST_ATLAS_IMAGE_URL = './assets/ui/war-chest-icons.png';

/**
 * Atlas URLs to load: the Phase 6 atlas (a superset of the P3 frames) when the manifest promotes
 * both its image and metadata, otherwise the manifest's P3 entries, otherwise the P3 constants.
 */
export function resolveWarChestAtlasUrls(manifest: Pick<RuntimeAssetManifest, 'ui'>): {
  jsonUrl: string;
  imageUrl: string;
} {
  const ui = manifest.ui;
  if (ui.atlasMetaP6 && ui.atlasImageP6) {
    return { jsonUrl: ui.atlasMetaP6, imageUrl: ui.atlasImageP6 };
  }
  if (ui.atlasMeta && ui.atlasImage) {
    return { jsonUrl: ui.atlasMeta, imageUrl: ui.atlasImage };
  }
  return { jsonUrl: WAR_CHEST_ATLAS_JSON_URL, imageUrl: WAR_CHEST_ATLAS_IMAGE_URL };
}

/** Radial item id to atlas frame key. Ids without art (`back:root`, `recenter`, ...) get no badge. */
export const WAR_CHEST_ICON_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'branch:weapons': 'handgun',
  'branch:fortifications': 'wooden-wall',
  'branch:match': 'start-wave',
  bare_hands: 'bare-hands',
  spear: 'spear',
  bow_arrow: 'bow-arrow',
  handgun: 'handgun',
  machine_gun: 'machine-gun',
  dark_magic: 'dark-magic',
  wooden_fence: 'wooden-fence',
  wooden_wall: 'wooden-wall',
  repair_tool: 'repair-hammer',
  start_wave: 'start-wave',
  settings: 'settings',
});

/**
 * Phase 6 radial ids to frame keys, present only in `war-chest-icons-p6.json`. Kept apart from
 * `WAR_CHEST_ICON_KEYS` so the P3 atlas stays complete; with the P3 atlas these ids render text-only.
 */
export const WAR_CHEST_P6_ICON_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'page:weapons-p6': 'sword',
  'page:fortifications-p6': 'stone-wall',
  sword: 'sword',
  battle_axe: 'battle-axe',
  shotgun: 'shotgun',
  grenade: 'grenade',
  chain_link: 'chain-link',
  stone_wall: 'stone-wall',
  spike_trap: 'spike-trap',
  barbed_wire: 'barbed-wire',
  ballista_turret: 'ballista-turret',
  fireball: 'fireball',
  chain_lightning: 'chain-lightning',
  frost_nova: 'frost-nova',
});

/** Frame key for a radial item id from the P3 map, then the P6 map. */
export function resolveWarChestIconKey(itemId: string): string | undefined {
  return WAR_CHEST_ICON_KEYS[itemId] ?? WAR_CHEST_P6_ICON_KEYS[itemId];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRect(value: unknown, where: string): WarChestAtlasRect {
  if (!isRecord(value)) throw new TypeError(`War-Chest atlas ${where} must be an object`);
  const { x, y, w, h } = value;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof w !== 'number' ||
    typeof h !== 'number' ||
    !(w > 0 && h > 0)
  ) {
    throw new TypeError(`War-Chest atlas ${where} needs numeric x/y and positive w/h`);
  }
  return { x, y, w, h };
}

/** Validates the promoted `war-chest-icons.json` and indexes its frames by key. */
export function parseWarChestIconAtlas(raw: unknown): WarChestIconAtlas {
  if (!isRecord(raw)) throw new TypeError('War-Chest atlas must be a JSON object');
  const { image, width, height, frames } = raw;
  if (typeof image !== 'string' || image.length === 0) {
    throw new TypeError('War-Chest atlas image must be a file name');
  }
  if (typeof width !== 'number' || typeof height !== 'number' || !(width > 0 && height > 0)) {
    throw new TypeError('War-Chest atlas width/height must be positive numbers');
  }
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new TypeError('War-Chest atlas frames must be a non-empty array');
  }
  const byKey = new Map<string, WarChestAtlasFrame>();
  for (const entry of frames) {
    if (!isRecord(entry) || typeof entry.key !== 'string') {
      throw new TypeError('War-Chest atlas frame needs a string key');
    }
    const key = entry.key;
    if (byKey.has(key)) throw new TypeError(`War-Chest atlas frame ${key} is duplicated`);
    const frame = readRect(entry.frame, `${key}.frame`);
    const content = readRect(entry.content, `${key}.content`);
    if (frame.x + frame.w > width || frame.y + frame.h > height) {
      throw new RangeError(`War-Chest atlas frame ${key} exceeds the ${width}x${height} image`);
    }
    byKey.set(key, {
      key,
      label: typeof entry.label === 'string' ? entry.label : key,
      branch: typeof entry.branch === 'string' ? entry.branch : '',
      locked: entry.locked === true,
      frame,
      content,
      uv: {
        u0: frame.x / width,
        v0: frame.y / height,
        u1: (frame.x + frame.w) / width,
        v1: (frame.y + frame.h) / height,
      },
    });
  }
  return { image, width, height, frames: byKey };
}

/** Converts a top-left atlas frame into a flipY three.js UV window. */
export function resolveWarChestUvWindow(
  atlas: WarChestIconAtlas,
  key: string,
): WarChestUvWindow | null {
  const frame = atlas.frames.get(key);
  if (!frame) return null;
  return {
    offsetX: frame.uv.u0,
    offsetY: 1 - frame.uv.v1,
    repeatX: frame.uv.u1 - frame.uv.u0,
    repeatY: frame.uv.v1 - frame.uv.v0,
  };
}

/** Resolves the badge UV window for a radial item id, or null when the item has no icon. */
export function resolveWarChestItemUv(
  atlas: WarChestIconAtlas,
  itemId: string,
): WarChestUvWindow | null {
  const key = resolveWarChestIconKey(itemId);
  return key ? resolveWarChestUvWindow(atlas, key) : null;
}

export interface LoadWarChestIconAtlasOptions {
  readonly jsonUrl?: string;
  readonly imageUrl?: string;
  readonly fetchImpl?: typeof fetch;
  readonly loadTexture?: (url: string) => Promise<THREE.Texture>;
}

/** Fetches the promoted atlas metadata and RGBA texture (straight alpha, sRGB). */
export async function loadWarChestIconAtlas(
  options: LoadWarChestIconAtlasOptions = {},
): Promise<{ atlas: WarChestIconAtlas; texture: THREE.Texture }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(options.jsonUrl ?? WAR_CHEST_ATLAS_JSON_URL);
  if (!response.ok) {
    throw new Error(`War-Chest atlas metadata request failed (${response.status})`);
  }
  const atlas = parseWarChestIconAtlas(await response.json());
  const loadTexture =
    options.loadTexture ?? ((url: string) => new THREE.TextureLoader().loadAsync(url));
  const texture = await loadTexture(options.imageUrl ?? WAR_CHEST_ATLAS_IMAGE_URL);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.premultiplyAlpha = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { atlas, texture };
}

// ---------------------------------------------------------------------------
// Live skin for the toolkit XR radial wheel
// ---------------------------------------------------------------------------

export interface WarChestRadialSkinOptions {
  /**
   * Runtime lock state for a radial item id; the badge renders dimmed when true. Returning
   * `undefined` (item unknown to the caller) falls back to the atlas frame's `locked` flag.
   */
  readonly isLocked?: (itemId: string) => boolean | undefined;
  readonly badgeSize?: number;
}

export interface WarChestRadialSkin {
  readonly theme: Readonly<RadialMenuTheme>;
  /** Re-applies colors and badges to the currently mounted wheel. Allocation-free once a layout is skinned. */
  update(): void;
  setIconAtlas(atlas: WarChestIconAtlas | null, texture: THREE.Texture | null): void;
  /** Number of sector badges on the mounted wheel (diagnostics/tests). */
  badgeCount(): number;
  /** Number of mounted badges using the dimmed locked material (diagnostics/tests). */
  lockedBadgeCount(): number;
  /** Re-evaluates `isLocked` for mounted badges after the caller's unlock set changes. */
  refreshLocks(): void;
  /**
   * Detached wheel + badge/crest meshes sharing the live skin materials, so the loading-veil
   * precompile links every radial program before the first in-session open. `detach()` removes it
   * from the staging scene; its materials stay alive until the skin is disposed, because three.js
   * deletes a program once no material references it and the live wheel would relink it.
   */
  createPrecompileVariant(): { readonly object: THREE.Object3D; detach(): void };
  dispose(): void;
}

interface SkinnedTarget {
  readonly group: THREE.Object3D;
  readonly sector: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  readonly label: THREE.Object3D | null;
  badge: THREE.Mesh | null;
  hovered: boolean;
}

const BADGE_OFFSET_Y = 0.064;
const DEFAULT_BADGE_SIZE = 0.05;

function findMenuRoot(host: THREE.Object3D): THREE.Object3D | null {
  const children = host.children;
  for (let i = 0; i < children.length; i += 1) {
    if (children[i].userData.radialMenu === true) return children[i];
  }
  return null;
}

function isBasicMesh(
  node: THREE.Object3D,
): node is THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  return (
    (node as THREE.Mesh).isMesh === true &&
    (node as THREE.Mesh).material instanceof THREE.MeshBasicMaterial
  );
}

/**
 * Re-skins the radial wheel that `createXrRadialMenu` mounts as a direct child of `host`
 * (its `xr-radial-menu-host` group) with the War-Chest theme.
 * Toolkit input semantics are untouched: only material colors, label tint and non-raycastable
 * badge meshes change, and toolkit-animated opacity is mirrored, never written.
 */
export function createWarChestRadialSkin(
  host: THREE.Object3D,
  options: WarChestRadialSkinOptions = {},
): WarChestRadialSkin {
  const theme = WAR_CHEST_RADIAL_THEME;
  const themeGlass = new THREE.Color(theme.glass);
  const themeSelected = new THREE.Color(theme.selected);
  const themeCancel = new THREE.Color(theme.cancel);
  const themeOutline = new THREE.Color(theme.outline);
  const toolkitSelected = new THREE.Color(TOOLKIT_RADIAL_DEFAULT_COLORS.selected);
  const badgeSize = options.badgeSize ?? DEFAULT_BADGE_SIZE;

  const badgeMaterial = new THREE.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  badgeMaterial.name = 'war-chest-badge';
  const lockedBadgeMaterial = badgeMaterial.clone();
  lockedBadgeMaterial.name = 'war-chest-badge-locked';
  lockedBadgeMaterial.color.set(WAR_CHEST_PALETTE.lockedDim);
  const crestMaterial = new THREE.MeshBasicMaterial({
    color: WAR_CHEST_PALETTE.heraldicCrimson,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  crestMaterial.name = 'war-chest-crest';
  const crestGeometry = new THREE.RingGeometry(0.075, 0.084, 48);
  const badgeGeometries = new Map<string, THREE.BufferGeometry>();
  const precompileResources: Array<() => void> = [];

  let atlas: WarChestIconAtlas | null = null;
  let texture: THREE.Texture | null = null;
  let skinnedMenu: THREE.Object3D | null = null;
  let centerDisc: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> | null = null;
  let crest: THREE.Mesh | null = null;
  const outlineMaterials: THREE.MeshBasicMaterial[] = [];
  const targets: SkinnedTarget[] = [];
  let disposed = false;

  function isBadgeLocked(itemId: string, key: string): boolean {
    return options.isLocked?.(itemId) ?? atlas?.frames.get(key)?.locked === true;
  }

  function badgeGeometry(key: string): THREE.BufferGeometry | null {
    if (!atlas) return null;
    const cached = badgeGeometries.get(key);
    if (cached) return cached;
    const window = resolveWarChestUvWindow(atlas, key);
    if (!window) return null;
    const geometry = new THREE.PlaneGeometry(1, 1);
    const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i += 1) {
      uv.setXY(
        i,
        window.offsetX + uv.getX(i) * window.repeatX,
        window.offsetY + uv.getY(i) * window.repeatY,
      );
    }
    uv.needsUpdate = true;
    badgeGeometries.set(key, geometry);
    return geometry;
  }

  function attachBadge(target: SkinnedTarget): void {
    if (target.badge) {
      target.badge.removeFromParent();
      target.badge = null;
    }
    if (!atlas || !texture) return;
    const itemId = target.group.userData.radialAction as string;
    const key = resolveWarChestIconKey(itemId);
    const geometry = key ? badgeGeometry(key) : null;
    if (!key || !geometry) return;
    const badge = new THREE.Mesh(
      geometry,
      isBadgeLocked(itemId, key) ? lockedBadgeMaterial : badgeMaterial,
    );
    badge.name = `war-chest-badge-${key}`;
    badge.scale.setScalar(badgeSize);
    badge.raycast = () => undefined;
    badge.position.set(0, BADGE_OFFSET_Y, 0.004);
    badge.renderOrder = 1;
    badge.userData.warChestBadge = true;
    target.group.add(badge);
    target.badge = badge;
  }

  function rebuild(menu: THREE.Object3D | null): void {
    targets.length = 0;
    outlineMaterials.length = 0;
    centerDisc = null;
    crest?.removeFromParent();
    crest = null;
    skinnedMenu = menu;
    if (!menu) return;
    menu.traverse((node) => {
      if (node.name === 'radial-outline' && isBasicMesh(node)) {
        if (!outlineMaterials.includes(node.material)) outlineMaterials.push(node.material);
        return;
      }
      if (node.userData.labelText !== undefined) {
        setScalableLabelColor(node, theme.text);
        return;
      }
      const action = node.userData.radialAction;
      if (typeof action !== 'string') return;
      if (action === 'cancel') {
        if (!centerDisc && isBasicMesh(node) && node.geometry.type === 'CircleGeometry') {
          centerDisc = node;
        }
        return;
      }
      if (node.type === 'Group' && node.parent?.name === 'radial-menu-contents') {
        let sector: SkinnedTarget['sector'] | null = null;
        let label: THREE.Object3D | null = null;
        for (const child of node.children) {
          if (child.userData.labelText !== undefined) label = child;
          else if (!sector && child.name !== 'radial-outline' && isBasicMesh(child)) sector = child;
        }
        if (sector) targets.push({ group: node, sector, label, badge: null, hovered: false });
      }
    });
    const disc = centerDisc as THREE.Mesh | null;
    if (disc?.parent) {
      crest = new THREE.Mesh(crestGeometry, crestMaterial);
      crest.name = 'war-chest-crest-ring';
      crest.position.z = 0.001;
      crest.raycast = () => undefined;
      disc.parent.add(crest);
    }
    for (const target of targets) attachBadge(target);
  }

  function update(): void {
    if (disposed) return;
    let menu: THREE.Object3D | null = skinnedMenu;
    if (!menu || menu.parent !== host) {
      menu = findMenuRoot(host);
      if (menu !== skinnedMenu) rebuild(menu);
    }
    if (!menu?.visible) return;
    for (let i = 0; i < outlineMaterials.length; i += 1) {
      outlineMaterials[i].color.copy(themeOutline);
    }
    if (centerDisc) {
      const color = centerDisc.material.color;
      color.copy(
        color.equals(toolkitSelected) || color.equals(themeSelected) ? themeSelected : themeCancel,
      );
      crestMaterial.opacity = centerDisc.material.opacity;
    }
    let opacity = 1;
    for (let i = 0; i < targets.length; i += 1) {
      const target = targets[i];
      const color = target.sector.material.color;
      const hovered = color.equals(toolkitSelected) || color.equals(themeSelected);
      color.copy(hovered ? themeSelected : themeGlass);
      opacity = target.sector.material.opacity;
      if (target.label && hovered !== target.hovered) {
        setScalableLabelColor(target.label, hovered ? WAR_CHEST_PALETTE.hoverInk : theme.text);
      }
      target.hovered = hovered;
      if (target.badge) {
        target.badge.rotation.z = -target.group.rotation.z;
      }
    }
    const badgeOpacity = Math.min(1, opacity / 0.84);
    badgeMaterial.opacity = badgeOpacity;
    lockedBadgeMaterial.opacity = badgeOpacity * 0.7;
  }

  return {
    theme,
    update,
    setIconAtlas(nextAtlas, nextTexture) {
      if (disposed) return;
      atlas = nextAtlas;
      texture = nextTexture;
      for (const geometry of badgeGeometries.values()) geometry.dispose();
      badgeGeometries.clear();
      badgeMaterial.map = texture;
      lockedBadgeMaterial.map = texture;
      badgeMaterial.needsUpdate = true;
      lockedBadgeMaterial.needsUpdate = true;
      for (const target of targets) attachBadge(target);
    },
    createPrecompileVariant() {
      const group = new THREE.Group();
      group.name = 'war-chest-radial-precompile-variant';
      const wheel = createRadialMenu<'precompile-a' | 'precompile-b'>({
        items: [
          { id: 'precompile-a', label: 'A' },
          { id: 'precompile-b', label: 'B' },
        ],
        theme,
      });
      group.add(wheel.root);
      const badgeGeometry = new THREE.PlaneGeometry(1, 1);
      group.add(new THREE.Mesh(badgeGeometry, badgeMaterial));
      group.add(new THREE.Mesh(badgeGeometry, lockedBadgeMaterial));
      group.add(new THREE.Mesh(crestGeometry, crestMaterial));
      precompileResources.push(() => {
        wheel.dispose();
        badgeGeometry.dispose();
      });
      return {
        object: group,
        detach() {
          group.removeFromParent();
        },
      };
    },
    badgeCount() {
      let count = 0;
      for (const target of targets) if (target.badge) count += 1;
      return count;
    },
    lockedBadgeCount() {
      let count = 0;
      for (const target of targets) {
        if (target.badge?.material === lockedBadgeMaterial) count += 1;
      }
      return count;
    },
    refreshLocks() {
      if (disposed) return;
      for (const target of targets) {
        const badge = target.badge;
        if (!badge) continue;
        const itemId = target.group.userData.radialAction as string;
        const key = resolveWarChestIconKey(itemId);
        if (!key) continue;
        badge.material = isBadgeLocked(itemId, key) ? lockedBadgeMaterial : badgeMaterial;
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const target of targets) target.badge?.removeFromParent();
      crest?.removeFromParent();
      targets.length = 0;
      for (const geometry of badgeGeometries.values()) geometry.dispose();
      badgeGeometries.clear();
      for (const release of precompileResources) release();
      precompileResources.length = 0;
      crestGeometry.dispose();
      badgeMaterial.dispose();
      lockedBadgeMaterial.dispose();
      crestMaterial.dispose();
    },
  };
}
