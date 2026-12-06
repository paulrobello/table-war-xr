import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRadialMenu } from '@par/xr-workspace';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

vi.mock('troika-three-text', async (importOriginal) => {
  const actual = await importOriginal<typeof import('troika-three-text')>();
  const Three = await import('three');
  class MockText extends Three.Mesh {
    text = '';
    font: string | null = null;
    fontSize = 0;
    maxWidth = 0;
    anchorX: number | string = 0;
    anchorY: number | string = 0;
    textAlign = '';
    whiteSpace = '';
    lineHeight: number | string = 'normal';
    overflowWrap = '';
    color: number | string = 0;
    depthOffset = 0;
    textRenderInfo: { blockBounds: [number, number, number, number] } | undefined = undefined;
    constructor() {
      super(new Three.BufferGeometry(), new Three.MeshBasicMaterial());
    }
    sync(callback?: () => void): void {
      queueMicrotask(() => {
        const width = Math.max(0.05, this.text.length * 0.04);
        this.textRenderInfo = { blockBounds: [0, 0, width, 0.08] };
        callback?.();
      });
    }
    dispose(): void {
      this.geometry.dispose();
    }
  }
  class MockBatchedText extends MockText {
    _dataTextures: Record<string, THREE.Texture> = {};
    private readonly _members = new Map<unknown, unknown>();
    addText(text: unknown): void {
      this._members.set(text, true);
    }
    removeText(text: unknown): void {
      this._members.delete(text);
    }
    _prepareForRender(): void {}
    override dispose(): void {
      this._members.clear();
      super.dispose();
    }
  }
  return {
    ...actual,
    configureTextBuilder: vi.fn(),
    Text: MockText,
    BatchedText: MockBatchedText,
  };
});

import { getDefenseSpec } from '../src/content/defenses.ts';
import { getWeaponSpec } from '../src/content/weapons.ts';
import { createActionBus, type GameAction } from '../src/core/actions.ts';
import { EMPTY_RUNTIME_MANIFEST, parseRuntimeAssetManifest } from '../src/render/asset-manifest.ts';
import {
  createWarChestMenu,
  WAR_CHEST_OVERFLOW_BACK_ID,
  WAR_CHEST_OVERFLOW_PAGE_IDS,
  WAR_CHEST_P6_ITEMS,
} from '../src/xr/war-chest-menu.ts';
import {
  parseWarChestIconAtlas,
  resolveWarChestAtlasUrls,
  resolveWarChestItemUv,
  WAR_CHEST_ATLAS_IMAGE_URL,
  WAR_CHEST_ATLAS_JSON_URL,
  WAR_CHEST_ICON_KEYS,
  WAR_CHEST_P6_ICON_KEYS,
} from '../src/xr/war-chest-theme.ts';

const readJson = (path: string): unknown =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, path), 'utf8')) as unknown;

const P6_ATLAS_JSON = readJson('../public/assets/ui/war-chest-icons-p6.json');
const P3_ATLAS_JSON = readJson('../public/assets/ui/war-chest-icons.json');

function makeChest(unlocked: readonly string[] = []) {
  const bus = createActionBus();
  const dispatched: GameAction[] = [];
  bus.subscribe((a) => dispatched.push(a));
  const haptics: string[] = [];
  const chest = createWarChestMenu({
    actionBus: bus,
    onHaptic: (preset) => haptics.push(preset),
  });
  if (unlocked.length > 0) chest.setUnlockedWeapons(unlocked);
  return { chest, dispatched, haptics };
}

function wedgeIds(chest: ReturnType<typeof makeChest>['chest']): string[] {
  return chest.getRadialItems().map((item) => item.id);
}

describe('P6-T6 War-Chest Phase 6 items and overflow pages', () => {
  it('keeps default-profile wedge counts pinned at 3 / 7 / 4 / 5', () => {
    const { chest } = makeChest();
    expect(chest.radialPage).toBe('root');
    expect(chest.getRadialItems()).toHaveLength(3);
    chest.activateRadialAction('branch:weapons');
    expect(wedgeIds(chest)).toEqual([
      'bare_hands',
      'spear',
      'bow_arrow',
      'handgun',
      'machine_gun',
      'dark_magic',
      'back:root',
    ]);
    chest.activateRadialAction('back:root');
    chest.activateRadialAction('branch:fortifications');
    expect(chest.getRadialItems()).toHaveLength(4);
    chest.activateRadialAction('back:root');
    chest.activateRadialAction('branch:match');
    expect(chest.getRadialItems()).toHaveLength(5);
    // A More wedge for a branch with no unlocked P6 items is inert.
    chest.selectBranch('weapons');
    chest.activateRadialAction(WAR_CHEST_OVERFLOW_PAGE_IDS.weapons);
    expect(chest.radialPage).toBe('branch');
    expect(chest.getItems('weapons').map((i) => i.id)).not.toContain('sword');
    chest.dispose();
  });

  it('derives P6 costs from content specs and the meta tree', () => {
    const ids = WAR_CHEST_P6_ITEMS.map((i) => i.id);
    expect(ids).toEqual([
      'sword',
      'battle_axe',
      'shotgun',
      'grenade',
      'chain_link',
      'stone_wall',
      'spike_trap',
      'barbed_wire',
      'ballista_turret',
    ]);
    const byId = new Map(WAR_CHEST_P6_ITEMS.map((i) => [i.id, i]));
    expect(byId.get('sword')?.soulCost).toBe(120);
    expect(byId.get('battle_axe')?.soulCost).toBe(160);
    expect(byId.get('shotgun')?.soulCost).toBe(170);
    expect(byId.get('grenade')?.soulCost).toBe(130);
    expect(byId.get('stone_wall')?.soulCost).toBe(180);
    for (const id of ['chain_link', 'spike_trap', 'barbed_wire', 'ballista_turret']) {
      expect(byId.get(id as 'chain_link')?.soulCost).toBeUndefined();
    }
    expect(byId.get('sword')?.goldCost).toBe(getWeaponSpec('sword').goldCost);
    expect(byId.get('stone_wall')?.goldCost).toBe(getDefenseSpec('stone_wall').goldCost);
    expect(byId.get('ballista_turret')?.goldCost).toBe(95);

    const { chest } = makeChest();
    const weapons = chest.getP6Items('weapons');
    expect(weapons.every((i) => i.locked)).toBe(true);
    expect(weapons.find((i) => i.id === 'sword')?.displayLabel).toContain('120 Souls');
    const spike = chest.getP6Items('fortifications').find((i) => i.id === 'spike_trap');
    expect(spike?.locked).toBe(true);
    expect(spike?.displayLabel).not.toContain('Souls');
    expect(chest.getP6Items('match')).toEqual([]);
    chest.dispose();
  });

  it('shows the More wedge once a P6 item unlocks and pages through the overflow wheel', () => {
    const { chest, haptics } = makeChest(['sword', 'stone_wall']);
    chest.activateRadialAction('branch:weapons');
    expect(wedgeIds(chest)).toEqual([
      'bare_hands',
      'spear',
      'bow_arrow',
      'handgun',
      'machine_gun',
      'dark_magic',
      'page:weapons-p6',
      'back:root',
    ]);
    expect(chest.getRadialItems()[6].label).toBe('More ▸');

    haptics.length = 0;
    chest.activateRadialAction('page:weapons-p6');
    expect(chest.radialPage).toBe('overflow');
    expect(haptics).toContain('tick');
    expect(chest.getRadialItems()).toEqual([
      { id: 'sword', label: 'Sword' },
      { id: 'battle_axe', label: 'Battle Axe (Locked)' },
      { id: 'shotgun', label: 'Blunderbuss (Locked)' },
      { id: 'grenade', label: 'Grenade (Locked)' },
      { id: WAR_CHEST_OVERFLOW_BACK_ID, label: 'Back' },
    ]);
    chest.activateRadialAction(WAR_CHEST_OVERFLOW_BACK_ID);
    expect(chest.radialPage).toBe('branch');
    expect(chest.activeBranch).toBe('weapons');
    expect(chest.getRadialItems()).toHaveLength(8);

    chest.activateRadialAction('back:root');
    chest.activateRadialAction('branch:fortifications');
    expect(wedgeIds(chest)).toEqual([
      'wooden_fence',
      'wooden_wall',
      'repair_tool',
      'page:fortifications-p6',
      'back:root',
    ]);
    chest.activateRadialAction('page:fortifications-p6');
    expect(wedgeIds(chest)).toEqual([
      'chain_link',
      'stone_wall',
      'spike_trap',
      'barbed_wire',
      'ballista_turret',
      'back:branch',
    ]);
    chest.dispose();
  });

  it('equips unlocked P6 weapons, places unlocked P6 defenses, and rejects locked ones', () => {
    const { chest, dispatched, haptics } = makeChest(['sword', 'stone_wall']);
    chest.open();
    chest.setGold(100);

    haptics.length = 0;
    expect(chest.selectItem('sword')).toBe(true);
    expect(chest.selectedWeapon).toBe('sword');
    expect(haptics).toEqual(['confirm']);
    expect(dispatched).toContainEqual({ type: 'equip_weapon', weaponId: 'sword', hand: 'right' });

    haptics.length = 0;
    const before = dispatched.length;
    expect(chest.selectItem('spike_trap')).toBe(false);
    expect(chest.selectItem('battle_axe')).toBe(false);
    expect(haptics).toEqual(['error', 'error']);
    expect(dispatched).toHaveLength(before);

    expect(chest.selectItem('stone_wall')).toBe(true);
    expect(chest.activeTool).toBe('stone_wall');
    expect(dispatched).toContainEqual({
      type: 'place_defense',
      defenseId: 'stone_wall',
      points: [],
    });

    // Fortification gold gate matches wooden ones (stone wall costs 75g).
    chest.setGold(10);
    expect(chest.selectItem('stone_wall')).toBe(false);
    chest.dispose();
  });

  it('closes the radial after selecting an overflow item and resets to the root page', () => {
    const { chest, dispatched } = makeChest(['grenade']);
    chest.open();
    chest.activateRadialAction('branch:weapons');
    chest.activateRadialAction('page:weapons-p6');
    chest.activateRadialAction('grenade');
    expect(dispatched).toContainEqual({ type: 'equip_weapon', weaponId: 'grenade', hand: 'right' });
    expect(chest.isOpen).toBe(false);
    expect(chest.radialPage).toBe('root');
    chest.dispose();
  });

  it('lets the flat MenuPanel reach P6 items only once one is unlocked', () => {
    const locked = makeChest();
    locked.chest.open();
    expect(locked.chest.pressControl('war-chest-page-weapons-p6')).toBe(false);
    locked.chest.dispose();

    const { chest, dispatched } = makeChest(['shotgun']);
    chest.open();
    expect(chest.pressControl('war-chest-shotgun')).toBe(false);
    expect(chest.pressControl('war-chest-page-weapons-p6')).toBe(true);
    expect(chest.pressControl('war-chest-spear')).toBe(false);
    expect(chest.pressControl('war-chest-shotgun')).toBe(true);
    expect(dispatched).toContainEqual({ type: 'equip_weapon', weaponId: 'shotgun', hand: 'right' });
    expect(chest.pressControl('war-chest-page-back')).toBe(true);
    expect(chest.pressControl('war-chest-spear')).toBe(true);
    chest.dispose();
  });
});

describe('P6-T6 War-Chest P6 icon atlas', () => {
  it('parses the promoted P6 atlas with every P3 and P6 icon frame', () => {
    const atlas = parseWarChestIconAtlas(P6_ATLAS_JSON);
    expect(atlas.width).toBe(1024);
    expect(atlas.height).toBe(2048);
    expect(atlas.frames.size).toBe(27);
    for (const [itemId, key] of Object.entries({
      ...WAR_CHEST_ICON_KEYS,
      ...WAR_CHEST_P6_ICON_KEYS,
    })) {
      expect(atlas.frames.has(key), `${itemId} -> ${key}`).toBe(true);
      const uv = resolveWarChestItemUv(atlas, itemId);
      expect(uv?.repeatX).toBeCloseTo(0.25, 6);
      expect(uv?.repeatY).toBeCloseTo(0.125, 6);
    }
    for (const item of WAR_CHEST_P6_ITEMS) {
      expect(WAR_CHEST_P6_ICON_KEYS[item.id], item.id).toBeDefined();
    }
    // The P3 atlas lacks P6 frames: those ids resolve to no badge rather than throwing.
    const p3 = parseWarChestIconAtlas(P3_ATLAS_JSON);
    expect(resolveWarChestItemUv(p3, 'sword')).toBeNull();
    expect(resolveWarChestItemUv(p3, 'fireball')).toBeNull();
  });

  it('prefers the P6 atlas URLs from the manifest and falls back to P3', () => {
    const live = parseRuntimeAssetManifest(readJson('../public/assets/manifest.json'));
    expect(live.ui.atlasMetaP6).toBe('./assets/ui/war-chest-icons-p6.json');
    expect(resolveWarChestAtlasUrls(live)).toEqual({
      jsonUrl: './assets/ui/war-chest-icons-p6.json',
      imageUrl: './assets/ui/war-chest-icons-p6.png',
    });
    const p3Only = parseRuntimeAssetManifest({
      schema_version: 1,
      ui: { atlasImage: './p3.png', atlasMeta: './p3.json', atlasMetaP6: './p6.json' },
    });
    expect(p3Only.ui.atlasMetaP6).toBe('./p6.json');
    expect(p3Only.ui.atlasImageP6).toBeUndefined();
    expect(resolveWarChestAtlasUrls(p3Only)).toEqual({
      jsonUrl: './p3.json',
      imageUrl: './p3.png',
    });
    expect(resolveWarChestAtlasUrls(EMPTY_RUNTIME_MANIFEST)).toEqual({
      jsonUrl: WAR_CHEST_ATLAS_JSON_URL,
      imageUrl: WAR_CHEST_ATLAS_IMAGE_URL,
    });
  });

  it('drives lock badges from the runtime unlock set, not the stale atlas flag', () => {
    const { chest } = makeChest();
    const host = chest.root.getObjectByName('xr-radial-menu-host') as THREE.Object3D;
    expect(host).toBeDefined();
    const wheel = createRadialMenu({
      items: [
        { id: 'machine_gun', label: 'Machine Gun' },
        { id: 'sword', label: 'Sword' },
        { id: 'fireball', label: 'Fireball' },
        { id: 'back:root', label: 'Back' },
      ],
    });
    host.add(wheel.root);
    wheel.open();
    const texture = new THREE.Texture();
    chest.radialSkin.setIconAtlas(parseWarChestIconAtlas(P6_ATLAS_JSON), texture);
    chest.radialSkin.update();
    // machine_gun + sword are runtime-locked; fireball is unknown to the menu so it uses the
    // atlas flag (unlocked); back:root has no frame.
    expect(chest.radialSkin.badgeCount()).toBe(3);
    expect(chest.radialSkin.lockedBadgeCount()).toBe(2);

    chest.setUnlockedWeapons(['machine_gun', 'sword']);
    expect(chest.radialSkin.badgeCount()).toBe(3);
    expect(chest.radialSkin.lockedBadgeCount()).toBe(0);
    let machineGunBadge: THREE.Mesh | undefined;
    wheel.root.traverse((node) => {
      if (node.name === 'war-chest-badge-machine-gun') machineGunBadge = node as THREE.Mesh;
    });
    expect((machineGunBadge?.material as THREE.MeshBasicMaterial | undefined)?.name).toBe(
      'war-chest-badge',
    );

    chest.setUnlockedWeapons([]);
    expect(chest.radialSkin.lockedBadgeCount()).toBe(2);

    // The P3 atlas has no P6 frames: P6 wedges render text-only.
    chest.radialSkin.setIconAtlas(parseWarChestIconAtlas(P3_ATLAS_JSON), texture);
    expect(chest.radialSkin.badgeCount()).toBe(1);

    chest.dispose();
    wheel.dispose();
    texture.dispose();
  });
});
