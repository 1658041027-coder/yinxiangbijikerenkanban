import { getDb } from './database.js';

const APP_SETTINGS_KEY = 'app_ui';

export type StoredAppSettings = Record<string, unknown>;

export function loadAppSettings(): StoredAppSettings | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(APP_SETTINGS_KEY) as
    | { value?: string }
    | undefined;
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as StoredAppSettings;
  } catch {
    return null;
  }
}

export function saveAppSettings(settings: StoredAppSettings) {
  getDb().prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(APP_SETTINGS_KEY, JSON.stringify(settings));
}
