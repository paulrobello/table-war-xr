import {
  BACKUP_SCHEMA,
  BACKUP_SCHEMA_VERSION,
  cloneHighScores,
  cloneProfile,
  compareHighScores,
  HIGH_SCORES_LIMIT,
  type HighScoreEntry,
  normalizeAnchorUuids,
  type PlayerProfileV1,
  PROFILE_VERSION,
  type TableWarBackupV1,
  type TableWarDb,
} from './db.ts';
import { normalizeSettings, SETTINGS_VERSION } from './settings.ts';

export { BACKUP_SCHEMA, BACKUP_SCHEMA_VERSION, type TableWarBackupV1 };

export type BackupValidationResult =
  | { ok: true; data: TableWarBackupV1 }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validateProfile(
  raw: unknown,
): { ok: true; value: PlayerProfileV1 } | { ok: false; error: string } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Backup profile must be an object' };
  }
  if (raw.version !== PROFILE_VERSION) {
    return { ok: false, error: `Unsupported profile version: ${String(raw.version)}` };
  }
  if (!isNonNegInteger(raw.metaSouls)) {
    return { ok: false, error: 'profile.metaSouls must be a non-negative integer' };
  }
  if (!isNonNegInteger(raw.lifetimeKills)) {
    return { ok: false, error: 'profile.lifetimeKills must be a non-negative integer' };
  }
  if (!isNonNegInteger(raw.lifetimeDismemberments)) {
    return { ok: false, error: 'profile.lifetimeDismemberments must be a non-negative integer' };
  }
  if (!isNonNegInteger(raw.lifetimeRuns)) {
    return { ok: false, error: 'profile.lifetimeRuns must be a non-negative integer' };
  }
  if (!isNonNegInteger(raw.highestWave)) {
    return { ok: false, error: 'profile.highestWave must be a non-negative integer' };
  }
  if (!Array.isArray(raw.unlockedNodes)) {
    return { ok: false, error: 'profile.unlockedNodes must be an array of strings' };
  }

  const unlockedNodes: string[] = [];
  const seenNodes = new Set<string>();
  for (let i = 0; i < raw.unlockedNodes.length; i++) {
    const node = raw.unlockedNodes[i];
    if (!isNonEmptyString(node)) {
      return { ok: false, error: `profile.unlockedNodes[${i}] must be a non-empty string` };
    }
    if (!seenNodes.has(node)) {
      seenNodes.add(node);
      unlockedNodes.push(node);
    }
  }

  if (!isRecord(raw.upgradeLevels)) {
    return { ok: false, error: 'profile.upgradeLevels must be an object' };
  }
  const upgradeLevels: Record<string, number> = {};
  for (const [key, level] of Object.entries(raw.upgradeLevels)) {
    if (key.length === 0 || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return { ok: false, error: 'profile.upgradeLevels contains an invalid key' };
    }
    if (!isNonNegInteger(level)) {
      return {
        ok: false,
        error: `profile.upgradeLevels["${key}"] must be a non-negative integer`,
      };
    }
    upgradeLevels[key] = level;
  }

  return {
    ok: true,
    value: {
      version: PROFILE_VERSION,
      metaSouls: raw.metaSouls,
      unlockedNodes,
      upgradeLevels,
      lifetimeKills: raw.lifetimeKills,
      lifetimeDismemberments: raw.lifetimeDismemberments,
      lifetimeRuns: raw.lifetimeRuns,
      highestWave: raw.highestWave,
    },
  };
}

function validateHighScores(
  raw: unknown,
): { ok: true; value: HighScoreEntry[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'highScores must be an array' };
  }

  const entries: HighScoreEntry[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isRecord(item)) {
      return { ok: false, error: `highScores[${i}] must be an object` };
    }
    if (!isNonEmptyString(item.id)) {
      return { ok: false, error: `highScores[${i}].id must be a non-empty string` };
    }
    if (!isNonNegInteger(item.wave)) {
      return { ok: false, error: `highScores[${i}].wave must be a non-negative integer` };
    }
    if (!isNonNegInteger(item.score)) {
      return { ok: false, error: `highScores[${i}].score must be a non-negative integer` };
    }
    if (!isNonNegInteger(item.kills)) {
      return { ok: false, error: `highScores[${i}].kills must be a non-negative integer` };
    }
    if (!isNonNegInteger(item.dismemberments)) {
      return {
        ok: false,
        error: `highScores[${i}].dismemberments must be a non-negative integer`,
      };
    }
    if (item.mode !== 'mr' && item.mode !== 'vr') {
      return { ok: false, error: `highScores[${i}].mode must be "mr" or "vr"` };
    }
    if (
      typeof item.timestampMs !== 'number' ||
      !Number.isFinite(item.timestampMs) ||
      item.timestampMs < 0
    ) {
      return {
        ok: false,
        error: `highScores[${i}].timestampMs must be a non-negative finite number`,
      };
    }

    entries.push({
      id: item.id,
      wave: item.wave,
      score: item.score,
      kills: item.kills,
      dismemberments: item.dismemberments,
      mode: item.mode,
      timestampMs: item.timestampMs,
    });
  }

  entries.sort(compareHighScores);
  return { ok: true, value: entries.slice(0, HIGH_SCORES_LIMIT) };
}

function validateAnchors(
  raw: unknown,
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'anchors must be an array of strings' };
  }
  for (let i = 0; i < raw.length; i++) {
    if (!isNonEmptyString(raw[i])) {
      return { ok: false, error: `anchors[${i}] must be a non-empty string` };
    }
  }
  return { ok: true, value: normalizeAnchorUuids(raw) };
}

/**
 * Validates an untrusted JSON backup payload against the v1 Table War XR backup schema.
 */
export function validateBackupPayload(raw: unknown): BackupValidationResult {
  if (!isRecord(raw)) {
    return { ok: false, error: 'Backup payload must be a JSON object' };
  }
  if (raw.schema !== BACKUP_SCHEMA) {
    return { ok: false, error: `Unsupported backup schema: ${String(raw.schema)}` };
  }
  if (raw.version !== BACKUP_SCHEMA_VERSION) {
    return { ok: false, error: `Unsupported backup version: ${String(raw.version)}` };
  }
  if (typeof raw.exportedAt !== 'string' || raw.exportedAt.trim().length === 0) {
    return { ok: false, error: 'Backup exportedAt must be a non-empty timestamp string' };
  }

  if (!isRecord(raw.settings)) {
    return { ok: false, error: 'Backup settings must be an object' };
  }
  if (
    raw.settings.version !== undefined &&
    raw.settings.version !== SETTINGS_VERSION &&
    raw.settings.version !== 0
  ) {
    return {
      ok: false,
      error: `Unsupported settings version in backup: ${String(raw.settings.version)}`,
    };
  }
  const settings = normalizeSettings(raw.settings);

  const profileResult = validateProfile(raw.profile);
  if (!profileResult.ok) {
    return profileResult;
  }

  const highScoresResult = validateHighScores(raw.highScores);
  if (!highScoresResult.ok) {
    return highScoresResult;
  }

  const anchorsResult = validateAnchors(raw.anchors);
  if (!anchorsResult.ok) {
    return anchorsResult;
  }

  return {
    ok: true,
    data: {
      schema: BACKUP_SCHEMA,
      version: BACKUP_SCHEMA_VERSION,
      exportedAt: raw.exportedAt,
      settings,
      profile: profileResult.value,
      highScores: highScoresResult.value,
      anchors: anchorsResult.value,
    },
  };
}

/**
 * Exports the entire Table War XR persistence snapshot as a formatted JSON backup string.
 */
export async function exportBackupJson(db: TableWarDb): Promise<string> {
  const snapshot = await db.exportSnapshot();
  return JSON.stringify(snapshot, null, 2);
}

/**
 * Parses, strictly validates, and atomically restores a JSON backup into `db`.
 * Invalid payloads are rejected without modifying any existing database records.
 */
export async function importBackupJson(
  db: TableWarDb,
  jsonText: string,
): Promise<BackupValidationResult> {
  if (typeof jsonText !== 'string') {
    return { ok: false, error: 'Backup input must be a JSON string' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const validated = validateBackupPayload(parsed);
  if (!validated.ok) {
    return validated;
  }

  await db.replaceAll(validated.data);
  return {
    ok: true,
    data: {
      ...validated.data,
      settings: { ...validated.data.settings },
      profile: cloneProfile(validated.data.profile),
      highScores: cloneHighScores(validated.data.highScores),
      anchors: [...validated.data.anchors],
    },
  };
}
