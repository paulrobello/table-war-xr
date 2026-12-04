import {
  createArSession,
  createXrSession,
  FOVEATION_LEVELS,
  type FoveationLevel,
  installBatchedHandPoses,
  type XrSession,
  type XrSessionOptions,
} from '@par/xr-workspace';
import type * as THREE from 'three';

export type XrEntryMode = 'mr' | 'vr';
export type FramebufferScale = 0.85 | 1.0 | 1.1;

export const DEFAULT_FRAMEBUFFER_SCALE: FramebufferScale = 1.0;
export const DEFAULT_FOVEATION = 0.5;
export const DEFAULT_TARGET_FRAME_RATE = 72;

export const MR_OPTIONAL_FEATURES = [
  'hand-tracking',
  'plane-detection',
  'mesh-detection',
  'depth-sensing',
  'hit-test',
  'anchors',
  'local-floor',
] as const;

export const VR_OPTIONAL_FEATURES = ['hand-tracking', 'local-floor'] as const;

export const DEFAULT_DEPTH_SENSING: XRDepthStateInit = {
  usagePreference: ['gpu-optimized', 'cpu-optimized'],
  dataFormatPreference: ['luminance-alpha', 'float32', 'unsigned-short'],
};

export type XrSessionFactory = (
  renderer: THREE.WebGLRenderer,
  options?: Omit<XrSessionOptions, 'mode'>,
) => XrSession;

export interface TableWarSessionOptions {
  xr?: XRSystem;
  framebufferScale?: number;
  foveation?: FoveationLevel | number;
  targetFrameRate?: number;
  domOverlay?: Element;
  depthSensing?: XRDepthStateInit;
  onStart?: (mode: XrEntryMode, session: XRSession, wrapper: XrSession) => void;
  onEnd?: (mode: XrEntryMode) => void;
  onReset?: () => void;
  onError?: (message: string) => void;
  onErrorChange?: (message: string | null) => void;
  createArSession?: XrSessionFactory;
  createXrSession?: (renderer: THREE.WebGLRenderer, options?: XrSessionOptions) => XrSession;
  installBatchedHandPoses?: () => void;
}

export interface TableWarSessionManager {
  enter(mode: XrEntryMode): Promise<boolean>;
  exit(): Promise<void>;
  readonly activeMode: XrEntryMode | null;
  readonly presenting: boolean;
  readonly session: XRSession | null;
  readonly xrSession: XrSession | null;
  readonly lastError: string | null;
  readonly framebufferScale: number;
  readonly foveation: number;
  clearError(): void;
  setFramebufferScale(scale: number): void;
  setFoveation(level: FoveationLevel | number): void;
  update(frame?: XRFrame): XRViewerPose | null;
  dispose(): void;
}

function resolveFoveation(level: FoveationLevel | number): number {
  const numeric = typeof level === 'number' ? level : FOVEATION_LEVELS[level];
  if (!Number.isFinite(numeric)) return DEFAULT_FOVEATION;
  return Math.min(1, Math.max(0, numeric));
}

function resolveFramebufferScale(scale: number | undefined): number {
  if (scale === undefined || !Number.isFinite(scale) || scale <= 0) {
    return DEFAULT_FRAMEBUFFER_SCALE;
  }
  return Math.min(2, Math.max(0.5, scale));
}

function formatXrError(error: unknown, mode: XrEntryMode): string {
  const modeLabel = mode === 'mr' ? 'Mixed Reality' : 'Full VR';
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    if (trimmed.length > 0) return `${modeLabel} session failed: ${trimmed}`;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return `${modeLabel} session failed: ${error.trim()}`;
  }
  return `${modeLabel} session failed`;
}

export function createTableWarSessionManager(
  renderer: THREE.WebGLRenderer,
  options: TableWarSessionOptions = {},
): TableWarSessionManager {
  const installBatches = options.installBatchedHandPoses ?? installBatchedHandPoses;
  installBatches();

  const createAr = options.createArSession ?? createArSession;
  const createVr = options.createXrSession ?? createXrSession;
  const targetFrameRate = options.targetFrameRate ?? DEFAULT_TARGET_FRAME_RATE;

  let framebufferScale = resolveFramebufferScale(options.framebufferScale);
  let foveation = resolveFoveation(options.foveation ?? DEFAULT_FOVEATION);
  let activeSession: XrSession | null = null;
  let activeMode: XrEntryMode | null = null;
  let pendingSession: XrSession | null = null;
  let pendingEnter: Promise<boolean> | null = null;
  let exitRequested = false;
  let disposed = false;
  let lastError: string | null = null;

  function setErrorState(message: string | null): void {
    lastError = message;
    options.onErrorChange?.(message);
    if (message !== null) {
      options.onError?.(message);
    }
  }

  function clearError(): void {
    if (lastError === null) return;
    lastError = null;
    options.onErrorChange?.(null);
  }

  function createUnderlyingSession(mode: XrEntryMode): XrSession {
    let created: XrSession;
    const baseOptions: Omit<XrSessionOptions, 'mode'> = {
      xr: options.xr,
      referenceSpaces: ['local-floor', 'local'],
      optionalFeatures: mode === 'mr' ? [...MR_OPTIONAL_FEATURES] : [...VR_OPTIONAL_FEATURES],
      depthSensing: mode === 'mr' ? (options.depthSensing ?? DEFAULT_DEPTH_SENSING) : undefined,
      domOverlay: options.domOverlay,
      framebufferScale,
      targetFrameRate,
      foveation,
      onStart(xrSession) {
        activeSession = created;
        activeMode = mode;
        renderer.xr.setFoveation(foveation);
        options.onStart?.(mode, xrSession, created);
      },
      onEnd() {
        if (activeSession !== created) return;
        activeSession = null;
        activeMode = null;
        options.onEnd?.(mode);
      },
      onReset: options.onReset,
    };

    created =
      mode === 'mr'
        ? createAr(renderer, baseOptions)
        : createVr(renderer, { ...baseOptions, mode: 'immersive-vr' });
    return created;
  }

  async function runEnter(mode: XrEntryMode, session: XrSession): Promise<boolean> {
    try {
      renderer.xr.setFramebufferScaleFactor?.(framebufferScale);
      await session.enter();
      if (disposed || exitRequested || !session.presenting) {
        if (activeSession === session) {
          activeSession = null;
          activeMode = null;
        }
        return false;
      }
      if (activeSession !== session) {
        activeSession = session;
        activeMode = mode;
        renderer.xr.setFoveation(foveation);
      }
      return true;
    } catch (error) {
      if (activeSession === session) {
        activeSession = null;
        activeMode = null;
      }
      if (!disposed && !exitRequested) {
        setErrorState(formatXrError(error, mode));
      }
      return false;
    } finally {
      if (pendingSession === session) {
        pendingSession = null;
      }
    }
  }

  return {
    enter(mode) {
      if (disposed) return Promise.resolve(false);
      if (pendingEnter) return pendingEnter;
      if (activeSession?.presenting) return Promise.resolve(false);

      clearError();
      exitRequested = false;
      const session = createUnderlyingSession(mode);
      pendingSession = session;
      const entryPromise = runEnter(mode, session).finally(() => {
        if (pendingEnter === entryPromise) {
          pendingEnter = null;
        }
      });
      pendingEnter = entryPromise;
      return entryPromise;
    },

    async exit() {
      exitRequested = true;
      const pending = pendingSession;
      const entry = pendingEnter;
      if (pending) {
        await pending.exit().catch(() => {});
      }
      if (entry) {
        await entry.catch(() => false);
      }
      const current = activeSession;
      const currentMode = activeMode;
      if (current) {
        await current.exit().catch(() => {});
        if (activeSession === current) {
          activeSession = null;
          activeMode = null;
          if (currentMode) options.onEnd?.(currentMode);
        }
      }
    },

    get activeMode() {
      return activeMode;
    },

    get presenting() {
      return activeSession?.presenting ?? false;
    },

    get session() {
      return activeSession?.session ?? null;
    },

    get xrSession() {
      return activeSession;
    },

    get lastError() {
      return lastError;
    },

    get framebufferScale() {
      return framebufferScale;
    },

    get foveation() {
      return foveation;
    },

    clearError,

    setFramebufferScale(scale) {
      framebufferScale = resolveFramebufferScale(scale);
    },

    setFoveation(level) {
      if (disposed) return;
      foveation = resolveFoveation(level);
      activeSession?.setFoveation(foveation);
      if (activeSession?.presenting) {
        renderer.xr.setFoveation(foveation);
      }
    },

    update(frame) {
      if (disposed || !activeSession) return null;
      const pose = activeSession.update(frame);
      if (activeSession.presenting) {
        renderer.xr.setFoveation(foveation);
      }
      return pose;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      exitRequested = true;
      const pending = pendingSession;
      const current = activeSession;
      pendingSession = null;
      activeSession = null;
      activeMode = null;
      pending?.dispose();
      if (current && current !== pending) {
        current.dispose();
      }
    },
  };
}
