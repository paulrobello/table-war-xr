export type GameAction =
  | { type: 'enter_xr'; mode: 'mr' | 'vr' }
  | { type: 'exit_xr'; reason?: string }
  | {
      type: 'place_base';
      position: [number, number, number];
      yawRadians: number;
      surfaceKind: 'table' | 'floor' | 'virtual';
    }
  | { type: 'reposition_base' }
  | { type: 'start_wave'; early?: boolean }
  | { type: 'equip_weapon'; weaponId: string; hand?: 'left' | 'right' }
  | { type: 'place_defense'; defenseId: string; points: ReadonlyArray<[number, number, number]> }
  | { type: 'repair_defense'; segmentId: string }
  | { type: 'open_war_chest'; open: boolean }
  | { type: 'update_setting'; key: string; value: unknown }
  | { type: 'recenter' }
  | { type: 'restart_run' }
  | { type: 'start_practice_mode'; enabled?: boolean };

export type ActionListener = (action: GameAction) => void;
export type TypedActionListener<T extends GameAction['type']> = (
  action: Extract<GameAction, { type: T }>,
) => void;

export interface ActionBusOptions {
  maxHistory?: number;
}

export interface ActionBus {
  dispatch(action: GameAction): void;
  subscribe(listener: ActionListener): () => void;
  subscribeType<T extends GameAction['type']>(
    type: T,
    listener: TypedActionListener<T>,
  ): () => void;
  history(): readonly GameAction[];
  clearHistory(): void;
}

const DEFAULT_MAX_HISTORY = 512;

export function createActionBus(options: ActionBusOptions = {}): ActionBus {
  const maxHistory = Math.max(0, Math.floor(options.maxHistory ?? DEFAULT_MAX_HISTORY));
  const entries: GameAction[] = [];
  const globalListeners = new Map<symbol, ActionListener>();
  const typedListeners = new Map<GameAction['type'], Map<symbol, ActionListener>>();

  return {
    dispatch(action) {
      if (maxHistory > 0) {
        entries.push(action);
        if (entries.length > maxHistory) {
          entries.splice(0, entries.length - maxHistory);
        }
      }
      for (const listener of [...globalListeners.values()]) {
        listener(action);
      }
      const bucket = typedListeners.get(action.type);
      if (bucket) {
        for (const listener of [...bucket.values()]) {
          listener(action);
        }
      }
    },
    subscribe(listener) {
      const token = Symbol();
      globalListeners.set(token, listener);
      return () => {
        globalListeners.delete(token);
      };
    },
    subscribeType(type, listener) {
      const token = Symbol();
      let bucket = typedListeners.get(type);
      if (!bucket) {
        bucket = new Map();
        typedListeners.set(type, bucket);
      }
      bucket.set(token, listener as ActionListener);
      return () => {
        const current = typedListeners.get(type);
        if (!current) return;
        current.delete(token);
        if (current.size === 0) {
          typedListeners.delete(type);
        }
      };
    },
    history() {
      return [...entries];
    },
    clearHistory() {
      entries.length = 0;
    },
  };
}
