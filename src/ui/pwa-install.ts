export const QUEST_LIBRARY_INSTRUCTIONS =
  'In Meta Quest Browser, open the \u2026 menu and choose "Add shortcut to Library" to launch fullscreen and offline.';

export interface RegisterServiceWorkerOptions {
  isProd?: boolean;
  swUrl?: string;
  serviceWorker?: Pick<ServiceWorkerContainer, 'register'> | null;
  onError?: (error: unknown) => void;
}

export async function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): Promise<ServiceWorkerRegistration | null> {
  const isProd = options.isProd ?? Boolean(import.meta.env?.PROD);
  if (!isProd) return null;

  const container =
    options.serviceWorker !== undefined
      ? options.serviceWorker
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;
  if (!container) return null;

  const swUrl = options.swUrl ?? './sw.js';
  try {
    return await container.register(swUrl);
  } catch (error) {
    options.onError?.(error);
    return null;
  }
}

export type InstallPromptOutcome = 'accepted' | 'dismissed' | 'unavailable';

export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaInstallState {
  readonly canPromptInstall: boolean;
  readonly isStandalone: boolean;
  readonly questLibraryInstructions: string;
}

export interface PwaInstallControllerOptions {
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  matchMedia?: (query: string) => MediaQueryList;
  instructions?: string;
}

export interface PwaInstallController extends PwaInstallState {
  promptInstall(): Promise<InstallPromptOutcome>;
  subscribe(listener: (state: PwaInstallState) => void): () => void;
  dispose(): void;
}

export function createPwaInstallController(
  options: PwaInstallControllerOptions = {},
): PwaInstallController {
  const target = options.target ?? (typeof window !== 'undefined' ? window : undefined);
  const matchMediaFn =
    options.matchMedia ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia.bind(window)
      : undefined);
  const questLibraryInstructions = options.instructions ?? QUEST_LIBRARY_INSTRUCTIONS;

  const queries = matchMediaFn
    ? [matchMediaFn('(display-mode: standalone)'), matchMediaFn('(display-mode: minimal-ui)')]
    : [];

  let deferredPrompt: BeforeInstallPromptEvent | null = null;
  let disposed = false;
  const listeners = new Set<(state: PwaInstallState) => void>();

  const readStandalone = (): boolean => {
    if (queries.some((query) => query.matches)) return true;
    const nav = typeof navigator !== 'undefined' ? (navigator as { standalone?: boolean }) : null;
    return nav?.standalone === true;
  };

  const snapshot = (): PwaInstallState => {
    const isStandalone = readStandalone();
    return {
      canPromptInstall: deferredPrompt !== null && !isStandalone,
      isStandalone,
      questLibraryInstructions,
    };
  };

  const notify = (): void => {
    if (disposed) return;
    const state = snapshot();
    for (const listener of listeners) {
      listener(state);
    }
  };

  const onBeforeInstallPrompt = (event: Event): void => {
    if (disposed) return;
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  };

  const onAppInstalled = (): void => {
    if (disposed) return;
    deferredPrompt = null;
    notify();
  };

  const onDisplayModeChange = (): void => {
    notify();
  };

  target?.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  target?.addEventListener('appinstalled', onAppInstalled);
  for (const query of queries) {
    query.addEventListener?.('change', onDisplayModeChange);
  }

  return {
    get canPromptInstall() {
      return deferredPrompt !== null && !readStandalone();
    },
    get isStandalone() {
      return readStandalone();
    },
    get questLibraryInstructions() {
      return questLibraryInstructions;
    },
    async promptInstall(): Promise<InstallPromptOutcome> {
      if (disposed || !deferredPrompt || readStandalone()) {
        return 'unavailable';
      }
      const prompt = deferredPrompt;
      deferredPrompt = null;
      notify();
      try {
        const result = await prompt.prompt();
        const choice =
          result && typeof result === 'object' && 'outcome' in result
            ? result
            : prompt.userChoice
              ? await prompt.userChoice
              : undefined;
        notify();
        return choice?.outcome === 'accepted' ? 'accepted' : 'dismissed';
      } catch {
        notify();
        return 'dismissed';
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      deferredPrompt = null;
      listeners.clear();
      target?.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      target?.removeEventListener('appinstalled', onAppInstalled);
      for (const query of queries) {
        query.removeEventListener?.('change', onDisplayModeChange);
      }
    },
  };
}
