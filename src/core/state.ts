export type GamePhase = 'launch' | 'place_base' | 'prep' | 'wave' | 'intermission' | 'game_over';

export const GAME_PHASES: readonly GamePhase[] = [
  'launch',
  'place_base',
  'prep',
  'wave',
  'intermission',
  'game_over',
] as const;

const LEGAL_TRANSITIONS: Record<GamePhase, ReadonlySet<GamePhase>> = {
  launch: new Set<GamePhase>(['place_base']),
  place_base: new Set<GamePhase>(['prep', 'launch']),
  prep: new Set<GamePhase>(['wave', 'place_base', 'launch']),
  wave: new Set<GamePhase>(['intermission', 'game_over', 'launch']),
  intermission: new Set<GamePhase>(['wave', 'place_base', 'launch']),
  game_over: new Set<GamePhase>(['prep', 'place_base', 'launch']),
};

export function canTransition(from: GamePhase, to: GamePhase): boolean {
  return LEGAL_TRANSITIONS[from].has(to);
}

export function allowedTransitions(from: GamePhase): readonly GamePhase[] {
  return [...LEGAL_TRANSITIONS[from]];
}

export type PhaseChangeListener = (next: GamePhase, prev: GamePhase) => void;

export interface GameStateMachine {
  readonly phase: GamePhase;
  canTransition(to: GamePhase): boolean;
  transition(to: GamePhase): boolean;
  assertTransition(to: GamePhase): GamePhase;
  onChange(listener: PhaseChangeListener): () => void;
  reset(): void;
}

export function createGameStateMachine(initial: GamePhase = 'launch'): GameStateMachine {
  let current: GamePhase = initial;
  const listeners = new Map<symbol, PhaseChangeListener>();

  function notify(next: GamePhase, prev: GamePhase): void {
    for (const listener of [...listeners.values()]) {
      listener(next, prev);
    }
  }

  function transition(to: GamePhase): boolean {
    if (!canTransition(current, to)) {
      return false;
    }
    const prev = current;
    current = to;
    notify(current, prev);
    return true;
  }

  function assertTransition(to: GamePhase): GamePhase {
    if (!transition(to)) {
      throw new Error(`Invalid game phase transition: ${current} -> ${to}`);
    }
    return current;
  }

  return {
    get phase() {
      return current;
    },
    canTransition(to) {
      return canTransition(current, to);
    },
    transition,
    assertTransition,
    onChange(listener) {
      const token = Symbol();
      listeners.set(token, listener);
      return () => {
        listeners.delete(token);
      };
    },
    reset() {
      if (current === initial) return;
      const prev = current;
      current = initial;
      notify(current, prev);
    },
  };
}
