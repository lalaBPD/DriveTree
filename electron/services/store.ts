import fs from 'node:fs';
import path from 'node:path';
import { AppConfig } from '../types';

const DEFAULT_CONFIG: AppConfig = {
  openRepos: [],
  activeRepo: null,
  theme: 'dark',
  largeFileThresholdMB: 50,
};

export function getConfigPath(userDataDir: string): string {
  return path.join(userDataDir, 'drivetree-config.json');
}

export function loadConfig(userDataDir: string): AppConfig {
  const filePath = getConfigPath(userDataDir);
  try {
    if (!fs.existsSync(filePath)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AppConfig>;
    return {
      openRepos: Array.isArray(parsed.openRepos)
        ? parsed.openRepos.filter((p): p is string => typeof p === 'string')
        : [],
      activeRepo: typeof parsed.activeRepo === 'string' ? parsed.activeRepo : null,
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      largeFileThresholdMB:
        typeof parsed.largeFileThresholdMB === 'number' && parsed.largeFileThresholdMB > 0
          ? parsed.largeFileThresholdMB
          : 50,
      customDvcPath: typeof parsed.customDvcPath === 'string' ? parsed.customDvcPath : undefined,
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(userDataDir: string, config: AppConfig): AppConfig {
  const filePath = getConfigPath(userDataDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
  return config;
}
