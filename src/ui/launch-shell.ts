import type { GamePhase } from '../core/state.ts';
import type { FramebufferScale, XrEntryMode } from '../mr/session.ts';

export type RoomOcclusionMode = 'auto' | 'mesh' | 'off';
export type GoreIntensity = 'full' | 'reduced';
export type QualityTier = 'balanced' | 'high' | 'perf';

export interface LaunchShellSettings {
  showFps: boolean;
  fixedFoveation: number;
  framebufferScale: FramebufferScale;
  seatedMode: boolean;
  tableDistanceCm: number;
  tableHeightOffsetCm: number;
  roomOcclusion: RoomOcclusionMode;
  roomMeshOverlay: boolean;
  goreIntensity: GoreIntensity;
  qualityTier: QualityTier;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
}

export const DEFAULT_LAUNCH_SETTINGS: LaunchShellSettings = {
  showFps: false,
  fixedFoveation: 0.5,
  framebufferScale: 1.0,
  seatedMode: false,
  tableDistanceCm: 55,
  tableHeightOffsetCm: 0,
  roomOcclusion: 'auto',
  roomMeshOverlay: false,
  goreIntensity: 'full',
  qualityTier: 'balanced',
  masterVolume: 0.8,
  musicVolume: 0.5,
  sfxVolume: 0.9,
};

export interface LaunchInstallState {
  canInstallPrompt?: boolean;
  installed?: boolean;
}

export interface LaunchShellOptions {
  statusText?: string;
  initialSettings?: Partial<LaunchShellSettings>;
  buildVersion?: string;
  onEnterXr?: (mode: XrEntryMode, options?: { practice?: boolean }) => unknown;
  onSettingChange?: <K extends keyof LaunchShellSettings>(
    key: K,
    value: LaunchShellSettings[K],
    settings: LaunchShellSettings,
  ) => void;
  onClearError?: () => void;
  onPwaInstall?: () => unknown;
}

export interface LaunchShellHandle {
  readonly element: HTMLElement;
  getSettings(): LaunchShellSettings;
  updateSettings(patch: Partial<LaunchShellSettings>): void;
  setError(message: string | null): void;
  setPhase(phase: GamePhase): void;
  setActiveMode(mode: XrEntryMode | null): void;
  setStatusText(text: string): void;
  setInstallState(state: LaunchInstallState): void;
  setBuildVersion(version: string): void;
  dispose(): void;
}

const STYLE_ID = 'table-war-launch-shell-styles';

const SHELL_STYLES = `
.tw-shell [hidden] {
  display: none;
}

.tw-shell .tw-error[hidden] {
  display: none;
}

.tw-shell {
  width: min(100%, 42rem);
  margin: 1.5rem auto;
  padding: 1.75rem;
  border-radius: 14px;
  border: 1px solid #594462;
  background: linear-gradient(180deg, rgba(31, 22, 39, 0.96) 0%, rgba(18, 14, 22, 0.98) 100%);
  box-shadow: 0 22px 60px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(235, 210, 165, 0.12);
  color: #f2e9d8;
  text-align: left;
  position: relative;
  z-index: 1;
}

.tw-header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  border-bottom: 1px solid rgba(212, 162, 89, 0.24);
  padding-bottom: 1rem;
  margin-bottom: 1.25rem;
}

.tw-title {
  margin: 0;
  font-size: 1.85rem;
  line-height: 1.15;
  letter-spacing: 0.04em;
  color: #f6dcb1;
}

.tw-subtitle {
  margin: 0.35rem 0 0;
  font-size: 0.95rem;
  color: #cbbba8;
}

.tw-status-pill {
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.03em;
  padding: 0.3rem 0.65rem;
  border-radius: 999px;
  border: 1px solid rgba(212, 162, 89, 0.4);
  background: rgba(212, 162, 89, 0.12);
  color: #f0cfa0;
}

.tw-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  margin-bottom: 1.25rem;
  border-radius: 10px;
  border: 1px solid #dc5a5a;
  background: rgba(114, 24, 29, 0.72);
  color: #fee2e2;
  font-size: 0.92rem;
}

.tw-error-dismiss {
  flex-shrink: 0;
  padding: 0.35rem 0.7rem;
  border-radius: 6px;
  border: 1px solid rgba(254, 226, 226, 0.45);
  background: rgba(0, 0, 0, 0.28);
  color: #fff5f5;
  font-weight: 600;
  cursor: pointer;
}

.tw-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(13.5rem, 1fr));
  gap: 0.85rem;
  margin-bottom: 1rem;
}

.tw-btn {
  appearance: none;
  font: inherit;
  font-weight: 700;
  letter-spacing: 0.02em;
  border-radius: 10px;
  padding: 0.95rem 1.1rem;
  cursor: pointer;
  border: 1px solid #6b5275;
  background: #281d31;
  color: #f3eadc;
  transition: transform 120ms ease, border-color 120ms ease, background 120ms ease;
}

.tw-btn:hover:not(:disabled) {
  border-color: #d4a259;
  background: #33243f;
}

.tw-btn:focus-visible,
.tw-error-dismiss:focus-visible,
.tw-control input:focus-visible,
.tw-control select:focus-visible {
  outline: 2px solid #f0c078;
  outline-offset: 2px;
}

.tw-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.tw-btn-primary {
  border-color: #d4a259;
  background: linear-gradient(180deg, #5c3a1d 0%, #3e2514 100%);
  color: #fff3dd;
}

.tw-btn-primary:hover:not(:disabled) {
  background: linear-gradient(180deg, #714724 0%, #4b2d18 100%);
}

.tw-btn-vr {
  border-color: #8c69b5;
  background: linear-gradient(180deg, #3b2753 0%, #271a38 100%);
  color: #f6ecff;
}

.tw-btn-vr:hover:not(:disabled) {
  background: linear-gradient(180deg, #4b316a 0%, #322148 100%);
}

.tw-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.tw-note {
  margin: 0;
  font-size: 0.86rem;
  color: #bcae9f;
}

.tw-panel {
  margin-top: 1rem;
  padding: 1.1rem;
  border-radius: 10px;
  border: 1px solid #483650;
  background: rgba(15, 11, 20, 0.72);
}

.tw-panel-title {
  margin: 0 0 0.85rem;
  font-size: 1rem;
  letter-spacing: 0.03em;
  color: #ebd0a3;
}

.tw-settings-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(15.5rem, 1fr));
  gap: 0.9rem 1.15rem;
}

.tw-control {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.9rem;
}

.tw-control-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.tw-control-checkbox {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 0.45rem 0.6rem;
  border-radius: 8px;
  border: 1px solid rgba(107, 82, 117, 0.4);
  background: rgba(34, 25, 43, 0.65);
}

.tw-value {
  font-variant-numeric: tabular-nums;
  font-size: 0.84rem;
  color: #e6c48a;
}

.tw-control select {
  font: inherit;
  padding: 0.45rem 0.55rem;
  border-radius: 7px;
  border: 1px solid #5d4768;
  background: #22182b;
  color: #f2e9d8;
}

.tw-control input[type="range"] {
  width: 100%;
  accent-color: #d4a259;
}

.tw-control input[type="checkbox"] {
  width: 1.1rem;
  height: 1.1rem;
  accent-color: #d4a259;
}

.tw-install-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
}

.tw-install-steps {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.45;
  color: #d5c7b8;
  max-width: 28rem;
}

.tw-footer {
  margin-top: 1.25rem;
  padding-top: 0.85rem;
  border-top: 1px solid rgba(212, 162, 89, 0.16);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  font-size: 0.82rem;
  color: #a99b8e;
}

.tw-footer code {
  color: #e8cfa4;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
`;

function ensureStylesInjected(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = SHELL_STYLES;
  doc.head.appendChild(style);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeFramebufferScale(value: number): FramebufferScale {
  if (value <= 0.9) return 0.85;
  if (value >= 1.05) return 1.1;
  return 1.0;
}

function resolveBuildVersion(explicit?: string): string {
  if (explicit && explicit.trim().length > 0) return explicit;
  const raw = (globalThis as { __APP_BUILD?: unknown }).__APP_BUILD;
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : 'dev';
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches
  );
}

function formatOffsetCm(cm: number): string {
  return cm > 0 ? `+${cm} cm` : `${cm} cm`;
}

function formatPercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  return el;
}

export function mountLaunchShell(
  container: HTMLElement,
  options: LaunchShellOptions = {},
): LaunchShellHandle {
  const doc = container.ownerDocument;
  ensureStylesInjected(doc);

  const settings: LaunchShellSettings = {
    ...DEFAULT_LAUNCH_SETTINGS,
    ...options.initialSettings,
  };
  settings.fixedFoveation = clamp(settings.fixedFoveation, 0, 1);
  settings.framebufferScale = normalizeFramebufferScale(settings.framebufferScale);
  settings.tableDistanceCm = Math.round(clamp(settings.tableDistanceCm, 35, 85));
  settings.tableHeightOffsetCm = Math.round(clamp(settings.tableHeightOffsetCm, -25, 25));
  settings.masterVolume = clamp(settings.masterVolume, 0, 1);
  settings.musicVolume = clamp(settings.musicVolume, 0, 1);
  settings.sfxVolume = clamp(settings.sfxVolume, 0, 1);

  let currentPhase: GamePhase = 'launch';
  let currentMode: XrEntryMode | null = null;
  let baseStatusText = options.statusText ?? 'Quest 3 WebXR Ready';
  let canInstallPrompt = false;
  let installed = isStandaloneDisplayMode();
  let disposed = false;
  const cleanups: Array<() => void> = [];

  function on<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (ev: HTMLElementEventMap[K]) => void,
  ): void {
    target.addEventListener(type, listener);
    cleanups.push(() => target.removeEventListener(type, listener));
  }

  const root = createElement(doc, 'section', 'tw-shell');
  root.dataset.testid = 'launch-shell';

  // Header
  const header = createElement(doc, 'header', 'tw-header');
  const titleBlock = createElement(doc, 'div');
  const title = createElement(doc, 'h1', 'tw-title');
  title.textContent = 'Table War XR';
  const subtitle = createElement(doc, 'p', 'tw-subtitle');
  subtitle.textContent =
    'Dark-fantasy tabletop & floor base defense for Meta Quest 3. No desktop gameplay mode — enter Mixed Reality or Full VR.';
  titleBlock.append(title, subtitle);

  const statusPill = createElement(doc, 'span', 'tw-status-pill');
  statusPill.dataset.testid = 'shell-status';
  header.append(titleBlock, statusPill);

  function renderStatus(): void {
    const modeLabel =
      currentMode === 'mr' ? 'MR Active' : currentMode === 'vr' ? 'VR Active' : baseStatusText;
    statusPill.textContent = `${modeLabel} · ${currentPhase}`;
  }
  renderStatus();

  // Clearable XR error banner
  const errorBanner = createElement(doc, 'div', 'tw-error');
  errorBanner.setAttribute('role', 'alert');
  errorBanner.dataset.testid = 'xr-error';
  errorBanner.hidden = true;

  const errorMessage = createElement(doc, 'span');
  errorMessage.dataset.testid = 'xr-error-message';

  const errorDismiss = createElement(doc, 'button', 'tw-error-dismiss');
  errorDismiss.type = 'button';
  errorDismiss.dataset.testid = 'xr-error-dismiss';
  errorDismiss.setAttribute('aria-label', 'Dismiss XR error');
  errorDismiss.textContent = 'Dismiss';
  on(errorDismiss, 'click', () => {
    setError(null);
    options.onClearError?.();
  });
  errorBanner.append(errorMessage, errorDismiss);

  function setError(message: string | null): void {
    if (message && message.trim().length > 0) {
      errorMessage.textContent = message;
      errorBanner.hidden = false;
    } else {
      errorMessage.textContent = '';
      errorBanner.hidden = true;
    }
  }

  // Primary XR entry buttons
  const actions = createElement(doc, 'div', 'tw-actions');
  const enterMrBtn = createElement(doc, 'button', 'tw-btn tw-btn-primary');
  enterMrBtn.type = 'button';
  enterMrBtn.dataset.testid = 'enter-mr';
  enterMrBtn.textContent = 'Enter Mixed Reality (Quest 3)';
  on(enterMrBtn, 'click', () => {
    void options.onEnterXr?.('mr');
  });

  const enterVrBtn = createElement(doc, 'button', 'tw-btn tw-btn-vr');
  enterVrBtn.type = 'button';
  enterVrBtn.dataset.testid = 'enter-vr';
  enterVrBtn.textContent = 'Enter Full VR';
  on(enterVrBtn, 'click', () => {
    void options.onEnterXr?.('vr');
  });

  const practiceMrBtn = createElement(doc, 'button', 'tw-btn');
  practiceMrBtn.type = 'button';
  practiceMrBtn.dataset.testid = 'enter-practice-mr';
  practiceMrBtn.textContent = 'Weapons Practice (MR)';
  on(practiceMrBtn, 'click', () => {
    void options.onEnterXr?.('mr', { practice: true });
  });

  const practiceVrBtn = createElement(doc, 'button', 'tw-btn');
  practiceVrBtn.type = 'button';
  practiceVrBtn.dataset.testid = 'enter-practice-vr';
  practiceVrBtn.textContent = 'Weapons Practice (VR)';
  on(practiceVrBtn, 'click', () => {
    void options.onEnterXr?.('vr', { practice: true });
  });

  actions.append(enterMrBtn, enterVrBtn, practiceMrBtn, practiceVrBtn);

  // Toolbar with Settings toggle
  const toolbar = createElement(doc, 'div', 'tw-toolbar');
  const toggleSettingsBtn = createElement(doc, 'button', 'tw-btn');
  toggleSettingsBtn.type = 'button';
  toggleSettingsBtn.dataset.testid = 'toggle-settings';
  toggleSettingsBtn.setAttribute('aria-expanded', 'false');
  toggleSettingsBtn.textContent = 'Settings';

  const toolbarNote = createElement(doc, 'p', 'tw-note');
  toolbarNote.textContent = 'Hand tracking primary · Touch controllers supported';
  toolbar.append(toggleSettingsBtn, toolbarNote);

  // Settings drawer
  const settingsDrawer = createElement(doc, 'section', 'tw-panel');
  settingsDrawer.dataset.testid = 'settings-drawer';
  settingsDrawer.hidden = true;

  const settingsHeading = createElement(doc, 'h2', 'tw-panel-title');
  settingsHeading.textContent = 'Headset, Comfort & Audio Settings';
  const settingsGrid = createElement(doc, 'div', 'tw-settings-grid');
  settingsDrawer.append(settingsHeading, settingsGrid);

  on(toggleSettingsBtn, 'click', () => {
    const nextOpen = settingsDrawer.hidden;
    settingsDrawer.hidden = !nextOpen;
    toggleSettingsBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  });

  function emitSetting<K extends keyof LaunchShellSettings>(
    key: K,
    value: LaunchShellSettings[K],
  ): void {
    settings[key] = value;
    options.onSettingChange?.(key, value, { ...settings });
  }

  function addCheckboxSetting(
    key: 'showFps' | 'seatedMode' | 'roomMeshOverlay',
    labelText: string,
  ): (val: boolean) => void {
    const label = createElement(doc, 'label', 'tw-control tw-control-checkbox');
    const span = createElement(doc, 'span');
    span.textContent = labelText;
    const input = createElement(doc, 'input');
    input.type = 'checkbox';
    input.dataset.testid = `setting-${key}`;
    input.checked = settings[key];
    on(input, 'change', () => {
      emitSetting(key, input.checked);
    });
    label.append(span, input);
    settingsGrid.appendChild(label);
    return (val: boolean) => {
      input.checked = val;
    };
  }

  function addRangeSetting(
    key:
      | 'fixedFoveation'
      | 'tableDistanceCm'
      | 'tableHeightOffsetCm'
      | 'masterVolume'
      | 'musicVolume'
      | 'sfxVolume',
    labelText: string,
    min: number,
    max: number,
    step: number,
    format: (v: number) => string,
  ): (val: number) => void {
    const wrapper = createElement(doc, 'label', 'tw-control');
    const row = createElement(doc, 'span', 'tw-control-row');
    const titleSpan = createElement(doc, 'span');
    titleSpan.textContent = labelText;
    const valueSpan = createElement(doc, 'span', 'tw-value');
    valueSpan.dataset.testid = `setting-value-${key}`;
    valueSpan.textContent = format(settings[key]);
    row.append(titleSpan, valueSpan);

    const input = createElement(doc, 'input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(settings[key]);
    input.dataset.testid = `setting-${key}`;

    on(input, 'input', () => {
      const parsed = clamp(Number(input.value), min, max);
      const rounded =
        key === 'tableDistanceCm' || key === 'tableHeightOffsetCm' ? Math.round(parsed) : parsed;
      valueSpan.textContent = format(rounded);
      emitSetting(key, rounded);
    });

    wrapper.append(row, input);
    settingsGrid.appendChild(wrapper);
    return (val: number) => {
      const clamped = clamp(val, min, max);
      input.value = String(clamped);
      valueSpan.textContent = format(clamped);
    };
  }

  function addSelectSetting<
    K extends 'framebufferScale' | 'roomOcclusion' | 'goreIntensity' | 'qualityTier',
  >(
    key: K,
    labelText: string,
    choices: ReadonlyArray<{ value: string; label: string }>,
    parse: (raw: string) => LaunchShellSettings[K],
  ): (val: LaunchShellSettings[K]) => void {
    const wrapper = createElement(doc, 'label', 'tw-control');
    const titleSpan = createElement(doc, 'span');
    titleSpan.textContent = labelText;
    const select = createElement(doc, 'select');
    select.dataset.testid = `setting-${key}`;

    for (const choice of choices) {
      const option = createElement(doc, 'option');
      option.value = choice.value;
      option.textContent = choice.label;
      select.appendChild(option);
    }
    select.value = String(settings[key]);

    on(select, 'change', () => {
      emitSetting(key, parse(select.value));
    });

    wrapper.append(titleSpan, select);
    settingsGrid.appendChild(wrapper);
    return (val: LaunchShellSettings[K]) => {
      select.value = String(val);
    };
  }

  const syncShowFps = addCheckboxSetting('showFps', 'Show FPS HUD');
  const syncFixedFoveation = addRangeSetting(
    'fixedFoveation',
    'Fixed Foveation',
    0,
    1,
    0.05,
    (v) => (v <= 0.001 ? 'Off (0%)' : `${Math.round(v * 100)}%`),
  );
  const syncFramebufferScale = addSelectSetting(
    'framebufferScale',
    'Framebuffer Scale (next XR entry)',
    [
      { value: '0.85', label: '0.85× (Performance)' },
      { value: '1', label: '1.0× (Native)' },
      { value: '1.1', label: '1.1× (Sharp)' },
    ],
    (raw) => normalizeFramebufferScale(Number(raw)),
  );
  const syncSeatedMode = addCheckboxSetting('seatedMode', 'Seated Mode');
  const syncTableDistance = addRangeSetting(
    'tableDistanceCm',
    'Table Distance',
    35,
    85,
    1,
    (v) => `${Math.round(v)} cm`,
  );
  const syncTableHeight = addRangeSetting(
    'tableHeightOffsetCm',
    'Table Height Offset',
    -25,
    25,
    1,
    (v) => formatOffsetCm(Math.round(v)),
  );
  const syncRoomOcclusion = addSelectSetting(
    'roomOcclusion',
    'Room Occlusion',
    [
      { value: 'auto', label: 'Auto Depth' },
      { value: 'mesh', label: 'Room Mesh' },
      { value: 'off', label: 'Off' },
    ],
    (raw) => (raw === 'mesh' || raw === 'off' ? raw : 'auto'),
  );
  const syncRoomMeshOverlay = addCheckboxSetting('roomMeshOverlay', 'Room Mesh Overlay (MR)');
  const syncGoreIntensity = addSelectSetting(
    'goreIntensity',
    'Gore Intensity',
    [
      { value: 'full', label: 'Full' },
      { value: 'reduced', label: 'Reduced' },
    ],
    (raw) => (raw === 'reduced' ? 'reduced' : 'full'),
  );
  const syncQualityTier = addSelectSetting(
    'qualityTier',
    'Quality Tier',
    [
      { value: 'balanced', label: 'Balanced' },
      { value: 'high', label: 'High' },
      { value: 'perf', label: 'Performance' },
    ],
    (raw) => (raw === 'high' || raw === 'perf' ? raw : 'balanced'),
  );
  const syncMasterVolume = addRangeSetting(
    'masterVolume',
    'Master Volume',
    0,
    1,
    0.05,
    formatPercent,
  );
  const syncMusicVolume = addRangeSetting('musicVolume', 'Music Volume', 0, 1, 0.05, formatPercent);
  const syncSfxVolume = addRangeSetting('sfxVolume', 'SFX Volume', 0, 1, 0.05, formatPercent);

  // Install to Library panel
  const installPanel = createElement(doc, 'section', 'tw-panel');
  installPanel.dataset.testid = 'install-library';

  const installHeading = createElement(doc, 'h2', 'tw-panel-title');
  installHeading.textContent = 'Install to Library (Offline PWA)';

  const installRow = createElement(doc, 'div', 'tw-install-row');
  const installSteps = createElement(doc, 'p', 'tw-install-steps');
  installSteps.textContent =
    'On Meta Quest 3, open Quest Browser menu … → Add shortcut to Library to launch offline without browser chrome.';

  const installBtn = createElement(doc, 'button', 'tw-btn');
  installBtn.type = 'button';
  installBtn.dataset.testid = 'pwa-install-btn';
  on(installBtn, 'click', () => {
    void options.onPwaInstall?.();
  });

  function renderInstallButton(): void {
    if (installed) {
      installBtn.textContent = 'Installed';
      installBtn.disabled = true;
    } else if (canInstallPrompt) {
      installBtn.textContent = 'Install App';
      installBtn.disabled = false;
    } else {
      installBtn.textContent = 'Install App (Desktop)';
      installBtn.disabled = true;
    }
  }
  renderInstallButton();

  installRow.append(installSteps, installBtn);
  installPanel.append(installHeading, installRow);

  // Build version footer
  const footer = createElement(doc, 'footer', 'tw-footer');
  const footerNote = createElement(doc, 'span');
  footerNote.textContent = 'Quest 3 WebXR · Tabletop & Floor Base Defense';

  const buildFooter = createElement(doc, 'span');
  buildFooter.dataset.testid = 'build-version';
  function renderBuildVersion(version: string): void {
    buildFooter.replaceChildren(
      doc.createTextNode('Build: '),
      Object.assign(createElement(doc, 'code'), { textContent: version }),
    );
  }
  renderBuildVersion(resolveBuildVersion(options.buildVersion));
  footer.append(footerNote, buildFooter);

  root.append(header, errorBanner, actions, toolbar, settingsDrawer, installPanel, footer);
  container.replaceChildren(root);

  return {
    element: root,

    getSettings() {
      return { ...settings };
    },

    updateSettings(patch) {
      if (patch.showFps !== undefined) {
        settings.showFps = Boolean(patch.showFps);
        syncShowFps(settings.showFps);
      }
      if (patch.fixedFoveation !== undefined) {
        settings.fixedFoveation = clamp(patch.fixedFoveation, 0, 1);
        syncFixedFoveation(settings.fixedFoveation);
      }
      if (patch.framebufferScale !== undefined) {
        settings.framebufferScale = normalizeFramebufferScale(patch.framebufferScale);
        syncFramebufferScale(settings.framebufferScale);
      }
      if (patch.seatedMode !== undefined) {
        settings.seatedMode = Boolean(patch.seatedMode);
        syncSeatedMode(settings.seatedMode);
      }
      if (patch.tableDistanceCm !== undefined) {
        settings.tableDistanceCm = Math.round(clamp(patch.tableDistanceCm, 35, 85));
        syncTableDistance(settings.tableDistanceCm);
      }
      if (patch.tableHeightOffsetCm !== undefined) {
        settings.tableHeightOffsetCm = Math.round(clamp(patch.tableHeightOffsetCm, -25, 25));
        syncTableHeight(settings.tableHeightOffsetCm);
      }
      if (patch.roomOcclusion !== undefined) {
        settings.roomOcclusion = patch.roomOcclusion;
        syncRoomOcclusion(settings.roomOcclusion);
      }
      if (patch.roomMeshOverlay !== undefined) {
        settings.roomMeshOverlay = Boolean(patch.roomMeshOverlay);
        syncRoomMeshOverlay(settings.roomMeshOverlay);
      }
      if (patch.goreIntensity !== undefined) {
        settings.goreIntensity = patch.goreIntensity;
        syncGoreIntensity(settings.goreIntensity);
      }
      if (patch.qualityTier !== undefined) {
        settings.qualityTier = patch.qualityTier;
        syncQualityTier(settings.qualityTier);
      }
      if (patch.masterVolume !== undefined) {
        settings.masterVolume = clamp(patch.masterVolume, 0, 1);
        syncMasterVolume(settings.masterVolume);
      }
      if (patch.musicVolume !== undefined) {
        settings.musicVolume = clamp(patch.musicVolume, 0, 1);
        syncMusicVolume(settings.musicVolume);
      }
      if (patch.sfxVolume !== undefined) {
        settings.sfxVolume = clamp(patch.sfxVolume, 0, 1);
        syncSfxVolume(settings.sfxVolume);
      }
    },

    setError,

    setPhase(phase) {
      currentPhase = phase;
      renderStatus();
    },

    setActiveMode(mode) {
      currentMode = mode;
      root.hidden = mode !== null;
      renderStatus();
    },

    setStatusText(text) {
      baseStatusText = text;
      renderStatus();
    },

    setInstallState(state) {
      if (state.canInstallPrompt !== undefined) {
        canInstallPrompt = state.canInstallPrompt;
      }
      if (state.installed !== undefined) {
        installed = state.installed;
      }
      renderInstallButton();
    },

    setBuildVersion(version) {
      renderBuildVersion(resolveBuildVersion(version));
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const cleanup of cleanups) cleanup();
      cleanups.length = 0;
      root.remove();
    },
  };
}
