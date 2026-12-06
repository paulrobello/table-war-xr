import { describe, expect, it } from 'vitest';
import { getDefenseSpec } from '../src/content/defenses.ts';
import { getEnemySpec } from '../src/content/enemies.ts';
import {
  type CombatEngine,
  createCombatEngine,
  FIXED_DT,
  type SimEnemy,
  type SimEvent,
} from '../src/sim/combat-engine.ts';

const P6_DEFENSES = ['chain_link', 'stone_wall', 'spike_trap', 'barbed_wire', 'ballista_turret'];

function engineWithP6(seed = 606): CombatEngine {
  return createCombatEngine({
    seed,
    initialStartingGold: 5000,
    unlockedMetaContentIds: P6_DEFENSES,
    prepDurationSec: 60,
  });
}

function runUntilEnemy(engine: CombatEngine, events: SimEvent[]): SimEnemy {
  engine.startWave(true);
  for (let i = 0; i < 600; i += 1) {
    events.push(...engine.step(FIXED_DT));
    const enemy = engine.getSnapshot().activeEnemies.find((e) => e.state === 'marching');
    if (enemy) return enemy;
  }
  throw new Error('no marching enemy spawned');
}

describe('P6-T6 combat-engine expansion hooks', () => {
  it('keeps seeded wave/sim output identical when no P6 defense is placed', () => {
    const a = createCombatEngine({ seed: 77, initialStartingGold: 200 });
    const b = createCombatEngine({
      seed: 77,
      initialStartingGold: 200,
      unlockedMetaContentIds: P6_DEFENSES,
    });
    a.startWave(true);
    b.startWave(true);
    for (let i = 0; i < 900; i += 1) {
      expect(b.step(FIXED_DT)).toEqual(a.step(FIXED_DT));
    }
    expect(b.getSnapshot().activeEnemies).toEqual(a.getSnapshot().activeEnemies);
  });

  it('spike traps slow, bleed, and emit trap_triggered for enemies walking into them', () => {
    const engine = engineWithP6();
    const events: SimEvent[] = [];
    const enemy = runUntilEnemy(engine, events);
    const place = engine.placeDefensePolyline('spike_trap', [
      { x: enemy.x - 0.11, z: enemy.z },
      { x: enemy.x + 0.11, z: enemy.z },
    ]);
    expect(place.ok).toBe(true);
    const hpBefore = engine.getEnemy(enemy.id)?.hp ?? 0;
    engine.setEnemyPose(enemy.id, enemy.x, 0, enemy.z);
    const after: SimEvent[] = [];
    for (let i = 0; i < 60; i += 1) after.push(...engine.step(FIXED_DT));
    expect(after.some((e) => e.type === 'trap_triggered' && e.enemyId === enemy.id)).toBe(true);
    const live = engine.getEnemy(enemy.id);
    expect(live === undefined || live.hp < hpBefore || live.state === 'dead').toBe(true);
  });

  it('ballista turrets fire, hit through applyHit, and award reduced kill gold', () => {
    const engine = engineWithP6(909);
    const events: SimEvent[] = [];
    const enemy = runUntilEnemy(engine, events);
    const place = engine.placeDefensePolyline('ballista_turret', [
      { x: enemy.x * 0.7 - 0.11, z: enemy.z * 0.7 },
      { x: enemy.x * 0.7 + 0.11, z: enemy.z * 0.7 },
    ]);
    expect(place.ok).toBe(true);
    const after: SimEvent[] = [];
    for (let i = 0; i < 60 * 12 && !after.some((e) => e.type === 'enemy_killed'); i += 1) {
      after.push(...engine.step(FIXED_DT));
    }
    expect(after.some((e) => e.type === 'turret_fired')).toBe(true);
    const kill = after.find(
      (e): e is Extract<SimEvent, { type: 'enemy_killed' }> =>
        e.type === 'enemy_killed' && e.weaponId === 'ballista_turret',
    );
    expect(kill).toBeDefined();
    if (kill) {
      const full = getEnemySpec(kill.archetype).goldReward;
      expect(kill.goldAwarded).toBeLessThan(full + 1);
      expect(kill.goldAwarded).toBeLessThanOrEqual(Math.floor((full + 20) * 0.6));
    }
  });

  it('holdEnemy freezes movement without entering ragdoll_stunned, then releases', () => {
    const engine = engineWithP6();
    const enemy = runUntilEnemy(engine, []);
    expect(engine.holdEnemy(enemy.id, 0.5)).toBe(true);
    const start = engine.getEnemy(enemy.id);
    const x0 = start?.x ?? 0;
    const z0 = start?.z ?? 0;
    for (let i = 0; i < 20; i += 1) engine.step(FIXED_DT);
    const held = engine.getEnemy(enemy.id);
    expect(held?.state).not.toBe('ragdoll_stunned');
    expect(held?.x).toBe(x0);
    expect(held?.z).toBe(z0);
    expect(engine.isEnemyHeld(enemy.id)).toBe(true);
    for (let i = 0; i < 40; i += 1) engine.step(FIXED_DT);
    expect(engine.isEnemyHeld(enemy.id)).toBe(false);
  });

  it('stone walls resist goblin/orc slashes but breach under sapper-scale damage', () => {
    const engine = engineWithP6();
    const res = engine.placeDefensePolyline('stone_wall', [
      { x: 0.3, z: -0.4 },
      { x: 0.52, z: -0.4 },
    ]);
    expect(res.ok).toBe(true);
    const seg = res.placedSegments[0];
    if (!seg) throw new Error('missing stone segment');
    const maxHp = getDefenseSpec('stone_wall').maxHp;
    engine.damageDefenseSegment(seg.id, 100, { kind: 'enemy_melee', archetype: 'goblin_raider' });
    const afterSlash = engine.getSnapshot().defenses.find((d) => d.id === seg.id);
    expect(afterSlash?.hp).toBeCloseTo(maxHp - 35, 5);
    const events = engine.damageDefenseSegment(seg.id, maxHp, { kind: 'sapper_blast' });
    expect(
      events.some((e) => e.type === 'defense_event' && e.event.type === 'segment_breached'),
    ).toBe(true);
  });
});
