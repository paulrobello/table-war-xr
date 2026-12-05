interface LoopTelemetry {
  seam_step_ratio: number;
  head_tail_delta_db: number;
  min_window_05s_dbfs?: number;
  max_interior_drop_db: number;
}

interface ClipTelemetry {
  file: string;
  take?: string;
  bytes: number;
  duration_seconds: number;
  integrated_lufs: number;
  true_peak_dbtp: number;
  mono_loss_db: number;
  loop?: LoopTelemetry;
}

const families = {
  'bare-hands': 'Bare Hands',
  'gore-dismember': 'Gore & Dismemberment',
  weapons: 'Weapons',
  'defenses-keep': 'Defenses & Keep',
  'enemies-portals': 'Enemies & Portals',
  'ui-economy': 'UI & Economy',
} as const;

type FamilyId = keyof typeof families;

const UPDATED_TAKE2_IDS = new Set<string>([
  'fist-smash-crunch',
  'enemy-splat',
  'spear-thrust-impale',
  'spear-throw-whoosh',
  'handgun-shot',
  'sapper-explosion',
  'troll-bellow-stomp',
  'wave-horn',
]);

interface CueEntry {
  id: string;
  family: FamilyId;
  label: string;
  trigger: string;
  text: string;
  duration_seconds: number;
  prompt_influence: number;
  loop: boolean;
  peak_limited: boolean;
  source: ClipTelemetry;
  derivatives: { ogg: ClipTelemetry; mp3: ClipTelemetry };
}

interface CatalogManifest {
  target_lufs: number;
  max_true_peak_dbtp: number;
  approval_status: string;
  summary: {
    total_cues: number;
    target_lufs_cues: number;
    peak_limited_cues: number;
  };
  cues: CueEntry[];
}

interface MusicSourceTelemetry {
  source_filename: string;
  file: string;
  bytes: number;
  duration_seconds: number;
  integrated_lufs: number;
  true_peak_dbtp: number;
  mono_loss_db: number;
  suno_id: string;
  suno_url: string;
  created_at_utc: string;
  account_plan: string;
  model: string;
}

interface MusicMasterTelemetry {
  body_start_seconds?: number;
  body_end_seconds?: number;
  retained_start_seconds?: number;
  crossfade_seconds?: number;
  source_start_seconds?: number;
  source_end_seconds?: number;
  fade_out_seconds?: number;
}

interface MusicTrackEntry {
  index: number;
  id: string;
  title: string;
  role: string;
  loop: boolean;
  tempo_bpm: number;
  musical_key: string;
  source: MusicSourceTelemetry;
  master: MusicMasterTelemetry;
  derivatives: { ogg: ClipTelemetry; mp3: ClipTelemetry };
}

interface MusicCatalogManifest {
  approval_status: string;
  summary: {
    total_tracks: number;
    loops: number;
    stingers: number;
  };
  tracks: MusicTrackEntry[];
}

interface ReviewStateEntry {
  status: 'pending' | 'approved' | 'flagged';
  note: string;
}

type ReviewStore = Record<string, ReviewStateEntry>;

interface StressStep {
  cueId: string;
  offsetSec: number;
  gain: number;
  durationSec?: number;
}

interface StressScenario {
  id: string;
  title: string;
  description: string;
  steps: StressStep[];
}

const STORAGE_KEY = 'table-war-xr.sfx-audition.v1';
const assetPrefix = '../../assets-source/audio/sfx/';
const musicPrefix = '../../assets-source/audio/music/staging/';

const [metadata] = Object.values(
  import.meta.glob<CatalogManifest>('../../assets-source/audio/sfx/staging/catalog.json', {
    eager: true,
    import: 'default',
  }),
);

const [musicMetadata] = Object.values(
  import.meta.glob<MusicCatalogManifest>('../../assets-source/audio/music/staging/catalog.json', {
    eager: true,
    import: 'default',
  }),
);

const clipUrls = import.meta.glob<string>(
  [
    '../../assets-source/audio/sfx/raw/*/take-*/response.mp3',
    '../../assets-source/audio/sfx/staging/*.{ogg,mp3}',
  ],
  { eager: true, query: '?url', import: 'default' },
);

const musicClipUrls = import.meta.glob<string>(
  '../../assets-source/audio/music/staging/*.{ogg,mp3}',
  { eager: true, query: '?url', import: 'default' },
);

const STRESS_SCENARIOS: StressScenario[] = [
  {
    id: 'goblin-skirmish',
    title: '1. Goblin Skirmish',
    description:
      'Portal tears open as a goblin taunts, gets snatched bare-handed, flung across the table, splats, and drops gold.',
    steps: [
      { cueId: 'rift-portal-tear', offsetSec: 0.0, gain: 0.85 },
      { cueId: 'goblin-vocal', offsetSec: 0.35, gain: 0.9 },
      { cueId: 'hand-grab', offsetSec: 0.95, gain: 0.95 },
      { cueId: 'hand-throw-whoosh', offsetSec: 1.4, gain: 0.9 },
      { cueId: 'enemy-splat', offsetSec: 1.88, gain: 1.0 },
      { cueId: 'gold-coin-clink', offsetSec: 2.5, gain: 0.85 },
    ],
  },
  {
    id: 'bow-dismemberment',
    title: '2. Bow & Dismemberment',
    description:
      'Thumb-index bow draws under tension, releases an arrow into a goblin, severs a limb, and bursts crimson droplets.',
    steps: [
      { cueId: 'bow-draw-creak', offsetSec: 0.0, gain: 0.85 },
      { cueId: 'bow-twang-release', offsetSec: 0.9, gain: 1.0 },
      { cueId: 'arrow-impact', offsetSec: 1.15, gain: 0.95 },
      { cueId: 'goblin-vocal', offsetSec: 1.24, gain: 0.8 },
      { cueId: 'limb-sever-01', offsetSec: 1.5, gain: 1.0 },
      { cueId: 'blood-splat-01', offsetSec: 1.66, gain: 0.9 },
    ],
  },
  {
    id: 'sapper-breach',
    title: '3. Sapper Breach & Repair',
    description:
      'Skeleton Sapper fuse sprints in, keg explodes and breaches a timber wall as an orc roars, followed by hammer repair.',
    steps: [
      { cueId: 'skeleton-rattle-fuse', offsetSec: 0.0, gain: 0.9 },
      { cueId: 'sapper-explosion', offsetSec: 1.05, gain: 1.0 },
      { cueId: 'wood-wall-breach', offsetSec: 1.28, gain: 0.95 },
      { cueId: 'orc-roar', offsetSec: 1.95, gain: 0.9 },
      { cueId: 'wall-repair-hammer', offsetSec: 2.95, gain: 0.95 },
    ],
  },
  {
    id: 'troll-boss-siege',
    title: '4. Troll Boss Siege',
    description:
      'Wave horn over rift ambience, Troll Brute stomp, masonry impact, Keep low-HP alarm horn, revolver shots, and fist smash.',
    steps: [
      { cueId: 'wave-horn', offsetSec: 0.0, gain: 0.9 },
      { cueId: 'rift-portal-ambient', offsetSec: 0.1, gain: 0.42, durationSec: 5.8 },
      { cueId: 'troll-bellow-stomp', offsetSec: 1.25, gain: 1.0 },
      { cueId: 'keep-stone-impact', offsetSec: 2.35, gain: 0.95 },
      { cueId: 'keep-alarm-horn', offsetSec: 2.8, gain: 0.95 },
      { cueId: 'handgun-shot', offsetSec: 3.75, gain: 0.95 },
      { cueId: 'handgun-shot', offsetSec: 4.25, gain: 0.92 },
      { cueId: 'fist-smash-crunch', offsetSec: 4.8, gain: 1.0 },
    ],
  },
];

const players = new Set<HTMLAudioElement>();
const playbackStatus = document.getElementById('playback-status');
const mixCodecSelect = document.getElementById('mix-codec') as HTMLSelectElement | null;

let audioCtx: AudioContext | null = null;
const decodedCache = new Map<string, AudioBuffer>();
let activeMixNodes: AudioScheduledSourceNode[] = [];
let activeMixTimer: number | null = null;
let activeScenarioCard: HTMLElement | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function announce(message: string): void {
  if (!playbackStatus) return;
  playbackStatus.textContent = message;
  playbackStatus.hidden = !message;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  }
  return `${Math.round(bytes / 1024)} KiB`;
}

function formatTelemetry(clip: ClipTelemetry, includeSize = false): string {
  const parts = [
    `${clip.duration_seconds.toFixed(2)} s`,
    `${clip.integrated_lufs.toFixed(1)} LUFS`,
    `${clip.true_peak_dbtp.toFixed(1)} dBTP`,
    `mono Δ ${clip.mono_loss_db.toFixed(2)} dB`,
  ];
  if (includeSize) {
    parts.push(formatBytes(clip.bytes));
  }
  return parts.join(' · ');
}

function loadReviewStore(): ReviewStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as ReviewStore;
  } catch {
    return {};
  }
}

function saveReviewStore(store: ReviewStore): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage quota errors in restricted browsing modes.
  }
}

function stopStressMix(): void {
  if (activeMixTimer !== null) {
    window.clearTimeout(activeMixTimer);
    activeMixTimer = null;
  }
  for (const node of activeMixNodes) {
    try {
      node.stop();
    } catch {
      // Already stopped.
    }
  }
  activeMixNodes = [];
  if (activeScenarioCard) {
    activeScenarioCard.classList.remove('is-playing');
    const btn = activeScenarioCard.querySelector('.stress-play');
    if (btn) btn.textContent = 'Play Scenario';
    activeScenarioCard = null;
  }
}

function stopAllMedia(): void {
  stopStressMix();
  for (const player of players) {
    player.pause();
    if (player.readyState > HTMLMediaElement.HAVE_NOTHING) player.currentTime = 0;
  }
}

function attachPlayer(player: HTMLAudioElement, name: string): void {
  players.add(player);
  player.controls = true;
  player.preload = 'none';
  player.setAttribute('aria-label', name);
  player.addEventListener('play', () => {
    announce('');
    stopStressMix();
    for (const other of players) {
      if (other !== player) other.pause();
    }
  });
  player.addEventListener('error', () => announce(`Could not play ${name}.`));
}

function sourcePlayer(cue: CueEntry): { pane: HTMLElement; player: HTMLAudioElement } {
  const pane = el('div', undefined, 'sample original');
  const header = el('div', undefined, 'sample-header');
  const selectedTake = cue.source.take ?? 'take-01';
  const take1Key = `${assetPrefix}raw/${cue.id}/take-01/response.mp3`;
  const take2Key = `${assetPrefix}raw/${cue.id}/take-02/response.mp3`;
  const hasTake1 = take1Key in clipUrls;
  const hasTake2 = take2Key in clipUrls;

  const player = el('audio');
  attachPlayer(player, `${cue.label}, original MP3`);
  const info = el('p', formatTelemetry(cue.source), 'telemetry');

  if (hasTake1 && hasTake2) {
    header.append(el('p', 'Original ElevenLabs MP3', 'sample-title'));
    const takeSelect = el('select');
    takeSelect.setAttribute('aria-label', `${cue.label}, take selector`);

    const opt2 = el('option', selectedTake === 'take-02' ? 'Take 2 (Selected)' : 'Take 2');
    opt2.value = 'take-02';
    const opt1 = el('option', selectedTake === 'take-01' ? 'Take 1 (Selected)' : 'Take 1 (Prior)');
    opt1.value = 'take-01';
    takeSelect.append(opt2, opt1);
    takeSelect.value = selectedTake;

    function loadTake(): void {
      const takeName = takeSelect.value;
      player.pause();
      player.src = clipUrls[`${assetPrefix}raw/${cue.id}/${takeName}/response.mp3`] ?? '';
      if (takeName === selectedTake) {
        info.textContent = formatTelemetry(cue.source);
      } else {
        info.textContent = 'Prior Take 1 raw ElevenLabs MP3 (for A/B comparison)';
      }
    }

    takeSelect.addEventListener('change', loadTake);
    header.append(takeSelect);
    loadTake();
  } else {
    header.append(el('p', 'Original ElevenLabs MP3', 'sample-title'));
    player.src = clipUrls[assetPrefix + cue.source.file] ?? '';
  }

  pane.append(header, info, player);
  return { pane, player };
}

function masteredPlayer(cue: CueEntry): { pane: HTMLElement; player: HTMLAudioElement } {
  const pane = el('div', undefined, 'sample mastered');
  const player = el('audio');
  attachPlayer(player, `${cue.label}, mastered derivative`);

  const options = {
    ogg: { label: 'Opus (.ogg)', type: 'audio/ogg; codecs="opus"', clip: cue.derivatives.ogg },
    mp3: { label: 'MP3 (.mp3)', type: 'audio/mpeg', clip: cue.derivatives.mp3 },
  } as const;

  const codecSelect = el('select');
  codecSelect.setAttribute('aria-label', `${cue.label}, mastered format`);
  for (const [key, { label, type }] of Object.entries(options)) {
    const option = el('option', label);
    option.value = key;
    option.disabled = player.canPlayType(type) === '';
    codecSelect.append(option);
  }

  const header = el('div', undefined, 'sample-header');
  header.append(el('p', 'Mastered (48 kHz Stereo)', 'sample-title'), codecSelect);
  const info = el('p', undefined, 'telemetry');
  const loopInfo = cue.loop ? el('p', undefined, 'loop-telemetry') : null;

  function loadSelected(): void {
    const key = codecSelect.value === 'ogg' ? 'ogg' : 'mp3';
    const clip = options[key].clip;
    player.pause();
    player.src = clipUrls[`${assetPrefix}staging/${clip.file}`] ?? '';
    info.textContent = formatTelemetry(clip);
    if (loopInfo && clip.loop) {
      loopInfo.textContent = `Loop seam · step ratio ${clip.loop.seam_step_ratio.toFixed(3)} · edge Δ ${clip.loop.head_tail_delta_db.toFixed(2)} dB · interior dip ${clip.loop.max_interior_drop_db.toFixed(2)} dB`;
    }
  }

  codecSelect.value = player.canPlayType(options.ogg.type) ? 'ogg' : 'mp3';
  codecSelect.addEventListener('change', loadSelected);
  loadSelected();

  pane.append(header, info);
  if (loopInfo) pane.append(loopInfo);
  pane.append(player);
  return { pane, player };
}

async function decodeCueBuffer(url: string, ctx: AudioContext): Promise<AudioBuffer> {
  const cached = decodedCache.get(url);
  if (cached) return cached;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} fetching ${url}`);
  const bytes = await response.arrayBuffer();
  const buffer = await ctx.decodeAudioData(bytes);
  decodedCache.set(url, buffer);
  return buffer;
}

async function playStressScenario(
  scenario: StressScenario,
  card: HTMLElement,
  cuesById: Map<string, CueEntry>,
): Promise<void> {
  if (activeScenarioCard === card) {
    stopStressMix();
    announce(`Stopped scenario "${scenario.title}".`);
    return;
  }

  stopAllMedia();
  activeScenarioCard = card;
  card.classList.add('is-playing');
  const btn = card.querySelector('.stress-play');
  if (btn) btn.textContent = 'Loading mix…';

  try {
    if (!audioCtx) {
      audioCtx = new AudioContext({ sampleRate: 48000 });
    }
    const ctx = audioCtx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const codec = mixCodecSelect?.value === 'mp3' ? 'mp3' : 'ogg';

    const uniqueIds = [...new Set(scenario.steps.map((step) => step.cueId))];
    const buffers = new Map<string, AudioBuffer>();
    await Promise.all(
      uniqueIds.map(async (cueId) => {
        const cue = cuesById.get(cueId);
        if (!cue) throw new Error(`Missing cue ${cueId}`);
        const url = clipUrls[`${assetPrefix}staging/${cue.derivatives[codec].file}`];
        if (!url) throw new Error(`Missing audio URL for ${cueId}.${codec}`);
        buffers.set(cueId, await decodeCueBuffer(url, ctx));
      }),
    );

    if (activeScenarioCard !== card) return;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -2.5;
    compressor.knee.value = 4;
    compressor.ratio.value = 6;
    compressor.attack.value = 0.002;
    compressor.release.value = 0.12;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0.85;
    compressor.connect(masterGain).connect(ctx.destination);

    const startTime = ctx.currentTime + 0.04;
    let maxEnd = 0;

    for (const step of scenario.steps) {
      const buffer = buffers.get(step.cueId);
      if (!buffer) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const cue = cuesById.get(step.cueId);
      if (cue?.loop && step.durationSec) {
        source.loop = true;
      }
      const gainNode = audioCtx.createGain();
      gainNode.gain.value = step.gain;
      source.connect(gainNode).connect(compressor);

      const when = startTime + step.offsetSec;
      source.start(when);
      const playDuration = step.durationSec ?? buffer.duration;
      if (step.durationSec) {
        source.stop(when + playDuration);
      }
      maxEnd = Math.max(maxEnd, step.offsetSec + playDuration);
      activeMixNodes.push(source);
    }

    if (btn) btn.textContent = 'Stop Scenario';
    announce(`Playing "${scenario.title}" (${codec.toUpperCase()}).`);

    activeMixTimer = window.setTimeout(
      () => {
        if (activeScenarioCard === card) {
          stopStressMix();
          announce(`Finished "${scenario.title}".`);
        }
      },
      Math.ceil((maxEnd + 0.2) * 1000),
    );
  } catch (error) {
    stopStressMix();
    const detail = error instanceof Error ? error.message : String(error);
    announce(`Stress mix playback error: ${detail}`);
  }
}

function renderStressMix(cuesById: Map<string, CueEntry>): void {
  const grid = document.getElementById('stress-grid');
  if (!grid) return;

  const tester = document.createElement('audio');
  if (mixCodecSelect && tester.canPlayType('audio/ogg; codecs="opus"') === '') {
    mixCodecSelect.value = 'mp3';
  }

  for (const scenario of STRESS_SCENARIOS) {
    const card = el('article', undefined, 'stress-card');
    const body = el('div');
    body.append(el('h3', scenario.title), el('p', scenario.description));

    const chips = el('div', undefined, 'stress-cues');
    for (const step of scenario.steps) {
      chips.append(el('span', `${step.cueId} @${step.offsetSec.toFixed(1)}s`, 'cue-chip'));
    }
    body.append(chips);

    const playBtn = el('button', 'Play Scenario', 'stress-play');
    playBtn.type = 'button';
    playBtn.addEventListener('click', () => {
      void playStressScenario(scenario, card, cuesById);
    });

    card.append(body, playBtn);
    grid.append(card);
  }
}

function updateReviewSummary(
  cues: CueEntry[],
  musicTracks: MusicTrackEntry[],
  store: ReviewStore,
): void {
  const progress = document.getElementById('review-progress');
  if (!progress) return;
  const total = cues.length + musicTracks.length;
  let approved = 0;
  let flagged = 0;
  for (const cue of cues) {
    const state = store[cue.id]?.status ?? 'pending';
    if (state === 'approved') approved += 1;
    else if (state === 'flagged') flagged += 1;
  }
  for (const track of musicTracks) {
    const state = store[`music:${track.id}`]?.status ?? 'pending';
    if (state === 'approved') approved += 1;
    else if (state === 'flagged') flagged += 1;
  }
  progress.textContent = `${approved} ok · ${flagged} flag / ${total}`;
}

function createReviewControls(
  reviewKey: string,
  labelText: string,
  row: HTMLElement,
  store: ReviewStore,
  onSync: () => void,
): HTMLElement {
  const entry = store[reviewKey] ?? { status: 'pending', note: '' };
  if (entry.status === 'approved') row.classList.add('is-approved');
  else if (entry.status === 'flagged') row.classList.add('is-flagged');

  const reviewRow = el('div', undefined, 'review-row');
  const checks = el('div', undefined, 'review-checks');

  const approveCheck = el('input');
  approveCheck.type = 'checkbox';
  approveCheck.checked = entry.status === 'approved';
  const approveLabel = el('label', undefined, 'review-toggle approve');
  approveLabel.append(approveCheck, 'Approve');

  const flagCheck = el('input');
  flagCheck.type = 'checkbox';
  flagCheck.checked = entry.status === 'flagged';
  const flagLabel = el('label', undefined, 'review-toggle flag');
  flagLabel.append(flagCheck, 'Flag tweak');

  const noteInput = el('input', undefined, 'review-note');
  noteInput.type = 'text';
  noteInput.placeholder = 'Optional review / tweak note…';
  noteInput.value = entry.note;
  noteInput.setAttribute('aria-label', `${labelText} review note`);

  function syncState(): void {
    const status: ReviewStateEntry['status'] = flagCheck.checked
      ? 'flagged'
      : approveCheck.checked
        ? 'approved'
        : 'pending';
    row.classList.toggle('is-approved', status === 'approved');
    row.classList.toggle('is-flagged', status === 'flagged');
    store[reviewKey] = { status, note: noteInput.value.trim() };
    saveReviewStore(store);
    onSync();
  }

  approveCheck.addEventListener('change', () => {
    if (approveCheck.checked) flagCheck.checked = false;
    syncState();
  });
  flagCheck.addEventListener('change', () => {
    if (flagCheck.checked) approveCheck.checked = false;
    syncState();
  });
  noteInput.addEventListener('input', syncState);

  checks.append(approveLabel, flagLabel);
  reviewRow.append(checks, noteInput);
  return reviewRow;
}

function renderCue(
  cue: CueEntry,
  allCues: CueEntry[],
  musicTracks: MusicTrackEntry[],
  store: ReviewStore,
): HTMLElement {
  const row = el('article', undefined, 'cue');
  row.id = cue.id;
  const isUpdated = UPDATED_TAKE2_IDS.has(cue.id);
  if (isUpdated) {
    row.dataset.updated = 'true';
  }

  const context = el('div', undefined, 'cue-context');
  const titleRow = el('div', undefined, 'cue-title-row');
  titleRow.append(el('h3', cue.label), el('span', cue.id, 'badge badge-id'));
  if (isUpdated) {
    titleRow.append(el('span', 'Updated · Take 2', 'badge badge-updated'));
  }
  if (cue.peak_limited) {
    titleRow.append(el('span', 'Peak-limited <= -1.0 dBTP', 'badge badge-peak'));
  }
  if (cue.loop) {
    titleRow.append(el('span', 'Seamless Loop', 'badge badge-loop'));
  }

  context.append(
    titleRow,
    el('p', cue.trigger, 'cue-trigger'),
    el('p', `"${cue.text}"`, 'cue-prompt'),
    el(
      'p',
      `Requested ${cue.duration_seconds.toFixed(1)} s · prompt influence ${cue.prompt_influence.toFixed(2)}`,
      'cue-params',
    ),
  );

  const original = sourcePlayer(cue);
  const mastered = masteredPlayer(cue);

  if (cue.loop) {
    const loopToggle = el('input');
    loopToggle.type = 'checkbox';
    loopToggle.checked = true;
    original.player.loop = true;
    mastered.player.loop = true;
    loopToggle.addEventListener('change', () => {
      original.player.loop = loopToggle.checked;
      mastered.player.loop = loopToggle.checked;
    });
    const loopLabel = el('label', undefined, 'loop-control');
    loopLabel.append(loopToggle, 'Repeat loop');
    context.append(loopLabel);
  }

  const comparison = el('div', undefined, 'comparison');
  comparison.append(original.pane, mastered.pane);

  const reviewRow = createReviewControls(cue.id, cue.label, row, store, () => {
    updateReviewSummary(allCues, musicTracks, store);
  });

  const right = el('div', undefined, 'cue-right');
  right.append(comparison, reviewRow);

  row.append(context, right);
  return row;
}

function renderCatalog(
  cues: CueEntry[],
  musicTracks: MusicTrackEntry[],
  catalog: HTMLElement,
  store: ReviewStore,
): void {
  for (const [id, label] of Object.entries(families) as [FamilyId, string][]) {
    const group = el('section', undefined, 'cue-section');
    group.id = id;
    const familyCues = cues.filter((cue) => cue.family === id);
    const header = el('header', undefined, 'section-header');
    const titleWrap = el('div');
    titleWrap.append(el('h2', label), el('p', `${familyCues.length} cues`));
    header.append(titleWrap);
    group.append(header, ...familyCues.map((cue) => renderCue(cue, cues, musicTracks, store)));
    catalog.append(group);
  }
}

function renderMusicTrack(
  track: MusicTrackEntry,
  allCues: CueEntry[],
  musicTracks: MusicTrackEntry[],
  store: ReviewStore,
): HTMLElement {
  const card = el('article', undefined, 'music-card');
  card.id = `music-${track.id}`;

  const context = el('div', undefined, 'cue-context');
  const titleRow = el('div', undefined, 'cue-title-row');
  titleRow.append(
    el('h3', `${track.index}. ${track.title}`),
    el('span', track.id, 'badge badge-id'),
    el('span', `${track.tempo_bpm} BPM · ${track.musical_key}`, 'badge badge-peak'),
    el(
      'span',
      track.loop ? 'Seamless Loop' : 'One-Shot Stinger',
      `badge ${track.loop ? 'badge-loop' : 'badge-stinger'}`,
    ),
  );

  const sunoLink = el('a', `Suno ${track.source.suno_id}`, 'badge badge-suno');
  sunoLink.href = track.source.suno_url;
  sunoLink.target = '_blank';
  sunoLink.rel = 'noreferrer';
  sunoLink.title = `Suno Song ID: ${track.source.suno_id}`;
  titleRow.append(sunoLink);

  const masterSummary = track.loop
    ? `Body ${track.master.body_start_seconds?.toFixed(2) ?? '?'}–${track.master.body_end_seconds?.toFixed(2) ?? '?'} s · ${track.master.crossfade_seconds?.toFixed(1) ?? '3.0'} s equal-power wrap @ ${track.master.retained_start_seconds?.toFixed(2) ?? '?'} s`
    : `Phrase trim ${track.master.source_start_seconds?.toFixed(2) ?? '?'}–${track.master.source_end_seconds?.toFixed(2) ?? '?'} s · ${track.master.fade_out_seconds?.toFixed(1) ?? '1.0'} s cosine fade-out`;

  context.append(
    titleRow,
    el(
      'p',
      `${track.role} · Source: ${track.source.source_filename} (${track.source.duration_seconds.toFixed(2)} s · ${track.source.integrated_lufs.toFixed(1)} LUFS)`,
      'cue-trigger',
    ),
    el('p', masterSummary, 'cue-params'),
  );

  const pane = el('div', undefined, 'sample mastered');
  const player = el('audio');
  attachPlayer(player, `${track.title}, mastered derivative`);

  const options = {
    ogg: { label: 'Opus (.ogg)', type: 'audio/ogg; codecs="opus"', clip: track.derivatives.ogg },
    mp3: { label: 'MP3 (.mp3)', type: 'audio/mpeg', clip: track.derivatives.mp3 },
  } as const;

  const codecSelect = el('select');
  codecSelect.setAttribute('aria-label', `${track.title}, mastered format`);
  for (const [key, { label, type }] of Object.entries(options)) {
    const option = el('option', label);
    option.value = key;
    option.disabled = player.canPlayType(type) === '';
    codecSelect.append(option);
  }

  const header = el('div', undefined, 'sample-header');
  header.append(el('p', 'Mastered (48 kHz Stereo)', 'sample-title'), codecSelect);
  const info = el('p', undefined, 'telemetry');
  const loopInfo = track.loop ? el('p', undefined, 'loop-telemetry') : null;

  function activeClip(): ClipTelemetry {
    const key = codecSelect.value === 'ogg' ? 'ogg' : 'mp3';
    return options[key].clip;
  }

  function loadSelected(): void {
    const clip = activeClip();
    player.pause();
    player.src = musicClipUrls[musicPrefix + clip.file] ?? '';
    info.textContent = formatTelemetry(clip, true);
    if (loopInfo && clip.loop) {
      const minWin =
        clip.loop.min_window_05s_dbfs !== undefined
          ? ` · min 0.5s ${clip.loop.min_window_05s_dbfs.toFixed(1)} dBFS`
          : '';
      loopInfo.textContent = `Loop seam · step ratio ${clip.loop.seam_step_ratio.toFixed(3)} · edge Δ ${clip.loop.head_tail_delta_db.toFixed(2)} dB${minWin}`;
    }
  }

  codecSelect.value = player.canPlayType(options.ogg.type) ? 'ogg' : 'mp3';
  codecSelect.addEventListener('change', loadSelected);
  loadSelected();

  pane.append(header, info);
  if (loopInfo) pane.append(loopInfo);
  pane.append(player);

  if (track.loop) {
    const actions = el('div', undefined, 'music-actions');
    const loopToggle = el('input');
    loopToggle.type = 'checkbox';
    loopToggle.checked = true;
    player.loop = true;
    loopToggle.addEventListener('change', () => {
      player.loop = loopToggle.checked;
    });
    const loopLabel = el('label', undefined, 'loop-control');
    loopLabel.append(loopToggle, 'Repeat loop');

    const seamBtn = el('button', 'Test Loop Seam (-5s)', 'btn-seam');
    seamBtn.type = 'button';
    seamBtn.addEventListener('click', () => {
      stopAllMedia();
      player.loop = true;
      loopToggle.checked = true;
      const fallbackDur = activeClip().duration_seconds;
      const playFromTail = (): void => {
        const dur =
          Number.isFinite(player.duration) && player.duration > 0 ? player.duration : fallbackDur;
        const seekTime = Math.max(0, dur - 5.0);
        player.currentTime = seekTime;
        const message = `Testing loop seam on "${track.title}" from ${seekTime.toFixed(1)}s → wrap.`;
        void player
          .play()
          .then(() => announce(message))
          .catch((error: unknown) => {
            const detail = error instanceof Error ? error.message : String(error);
            announce(`Loop seam playback blocked: ${detail}`);
          });
      };
      if (player.readyState >= HTMLMediaElement.HAVE_METADATA) {
        playFromTail();
      } else {
        player.addEventListener('loadedmetadata', playFromTail, { once: true });
        player.load();
      }
    });

    actions.append(loopLabel, seamBtn);
    context.append(actions);
  }

  const reviewRow = createReviewControls(`music:${track.id}`, track.title, card, store, () => {
    updateReviewSummary(allCues, musicTracks, store);
  });

  const right = el('div', undefined, 'cue-right');
  right.append(pane, reviewRow);

  card.append(context, right);
  return card;
}

function renderMusicCatalog(
  tracks: MusicTrackEntry[],
  allCues: CueEntry[],
  grid: HTMLElement,
  store: ReviewStore,
): void {
  for (const track of tracks) {
    grid.append(renderMusicTrack(track, allCues, tracks, store));
  }
}

function formatReviewMarkdown(
  cues: CueEntry[],
  musicTracks: MusicTrackEntry[],
  store: ReviewStore,
): string {
  const lines = ['# Table War XR · SFX & Music Audition Review Notes', '', '## SFX Cues', ''];
  for (const cue of cues) {
    const entry = store[cue.id] ?? { status: 'pending', note: '' };
    const mark =
      entry.status === 'approved'
        ? '[APPROVED]'
        : entry.status === 'flagged'
          ? '[FLAGGED]'
          : '[PENDING]';
    const updatedTag = UPDATED_TAKE2_IDS.has(cue.id) ? ' [Take 2]' : '';
    const noteSuffix = entry.note ? ` — ${entry.note}` : '';
    lines.push(`- ${mark} \`${cue.id}\` (${cue.label})${updatedTag}${noteSuffix}`);
  }
  if (musicTracks.length > 0) {
    lines.push('', '## Suno Music Tracks', '');
    for (const track of musicTracks) {
      const entry = store[`music:${track.id}`] ?? { status: 'pending', note: '' };
      const mark =
        entry.status === 'approved'
          ? '[APPROVED]'
          : entry.status === 'flagged'
            ? '[FLAGGED]'
            : '[PENDING]';
      const noteSuffix = entry.note ? ` — ${entry.note}` : '';
      lines.push(
        `- ${mark} \`${track.id}\` (${track.title} · Suno ${track.source.suno_id})${noteSuffix}`,
      );
    }
  }
  return lines.join('\n');
}

document.getElementById('stop-all')?.addEventListener('click', () => {
  stopAllMedia();
  announce('All audio playback stopped.');
});

const statusNode = document.getElementById('catalog-status');
const catalogNode = document.getElementById('catalog');
const countNode = document.getElementById('cue-count');
const gateNode = document.getElementById('gate-summary');
const musicCountNode = document.getElementById('music-count');
const musicStatusNode = document.getElementById('music-status');
const musicGridNode = document.getElementById('music-grid');
const filterUpdatedBtn = document.getElementById('filter-updated') as HTMLButtonElement | null;

const musicTracks = musicMetadata?.tracks ?? [];

if (musicCountNode) {
  musicCountNode.textContent = musicMetadata
    ? `${musicMetadata.summary.total_tracks} (${musicMetadata.summary.loops}L · ${musicMetadata.summary.stingers}S)`
    : '0';
}

if (metadata && catalogNode && statusNode && countNode && gateNode) {
  const store = loadReviewStore();
  const cuesById = new Map(metadata.cues.map((cue) => [cue.id, cue]));

  countNode.textContent = String(metadata.summary.total_cues);
  gateNode.textContent = `${metadata.summary.total_cues}/${metadata.summary.total_cues} ≤ ${metadata.max_true_peak_dbtp.toFixed(1)} dBTP · ${metadata.summary.peak_limited_cues} peak-ltd`;

  renderStressMix(cuesById);
  renderCatalog(metadata.cues, musicTracks, catalogNode, store);

  if (musicGridNode && musicStatusNode) {
    if (musicTracks.length > 0) {
      renderMusicCatalog(musicTracks, metadata.cues, musicGridNode, store);
      musicStatusNode.hidden = true;
    } else {
      musicStatusNode.textContent =
        'Staged music catalog is missing. Run python3 scripts/assets/master-music.py --build --verify.';
    }
  }

  updateReviewSummary(metadata.cues, musicTracks, store);
  statusNode.hidden = true;

  if (filterUpdatedBtn) {
    let showUpdatedOnly = false;
    filterUpdatedBtn.addEventListener('click', () => {
      showUpdatedOnly = !showUpdatedOnly;
      filterUpdatedBtn.setAttribute('aria-pressed', String(showUpdatedOnly));
      filterUpdatedBtn.textContent = showUpdatedOnly ? 'Show All 32 SFX' : 'Updated SFX (8)';
      for (const section of catalogNode.querySelectorAll<HTMLElement>('.cue-section')) {
        let visibleInSection = 0;
        for (const card of section.querySelectorAll<HTMLElement>('.cue')) {
          const hide = showUpdatedOnly && card.dataset.updated !== 'true';
          card.classList.toggle('is-hidden', hide);
          if (!hide) visibleInSection += 1;
        }
        section.classList.toggle('is-hidden', showUpdatedOnly && visibleInSection === 0);
      }
      if (showUpdatedOnly) {
        const firstUpdated = catalogNode.querySelector<HTMLElement>('.cue[data-updated="true"]');
        firstUpdated?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        announce('Filtered to 8 newly regenerated Take 2 SFX cues.');
      } else {
        announce('Showing all 32 SFX cues.');
      }
    });
  }

  document.getElementById('copy-notes')?.addEventListener('click', async () => {
    const markdown = formatReviewMarkdown(metadata.cues, musicTracks, store);
    try {
      await navigator.clipboard.writeText(markdown);
      announce('Copied SFX & Music review notes to clipboard.');
    } catch {
      window.prompt('Copy SFX & Music review notes:', markdown);
    }
  });
} else if (statusNode) {
  statusNode.textContent =
    'Staged SFX catalog is missing. Run python3 scripts/assets/master-sfx.py --build --verify.';
}
