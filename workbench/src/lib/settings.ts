import { api, isDesktopRuntime } from '@/lib/api';

const SETTINGS_KEY = 'personal-workbench-settings';

export type AppSettings = {
  /** 展示用城市名（天气条显示） */
  city: string;
  /** 用户上次输入/查询的原文（输入框回填） */
  cityQuery?: string;
  latitude?: number;
  longitude?: number;
  /** 最近一次天气自动/手动更新日期，YYYY-MM-DD */
  weatherUpdatedDate?: string;
  /** 高德 Web 服务 Key，填写后全国县/区均可解析 */
  amapKey?: string;
  /** 看板顶部滚动欢迎语，每行一条 */
  welcomeLines?: string[];
};

const defaultSettings: AppSettings = {
  city: '北京',
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...defaultSettings };
    return { ...defaultSettings, ...JSON.parse(raw) };
  } catch {
    return { ...defaultSettings };
  }
}

export function saveSettings(settings: Partial<AppSettings>) {
  const current = loadSettings();
  const next = { ...current, ...settings };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  if (isDesktopRuntime()) {
    void api().appSettings.save(next as Record<string, unknown>);
  }
}

/** 桌面版：从 SQLite 恢复看板设置（天气城市、高德 Key、欢迎语等） */
export async function hydrateDesktopSettings(): Promise<void> {
  if (!isDesktopRuntime()) return;
  try {
    const remote = await api().appSettings.get();
    if (remote && Object.keys(remote).length > 0) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...defaultSettings, ...remote }));
      return;
    }
    const local = localStorage.getItem(SETTINGS_KEY);
    if (local) {
      const parsed = JSON.parse(local) as AppSettings;
      await api().appSettings.save({ ...defaultSettings, ...parsed });
    }
  } catch {
    /* 忽略恢复失败，回退 localStorage 默认值 */
  }
}
