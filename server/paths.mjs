import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = os.homedir();
export const DSH_HOME = process.env.DSH_HOME || path.join(HOME, '.dsh');
export const SESSIONS_DIR = path.join(DSH_HOME, 'sessions');
export const CREDENTIALS_FILE = path.join(DSH_HOME, '.credentials.yaml');
export const PROFILES_DIR = path.join(DSH_HOME, 'profiles');

export const DATA_DIR = process.env.STUDIO_DATA_DIR || path.join(ROOT, 'data');
export const WEB_DIR = path.join(ROOT, 'web');
export const CONFIG_DIR = path.join(ROOT, 'config');

export function defaultDshBin() {
  if (process.env.DSH_INSTALL_DIR) {
    const p = path.join(process.env.DSH_INSTALL_DIR, 'lib', 'bin.js');
    if (fs.existsSync(p)) return p;
  }
  const candidates = [
    path.join(HOME, 'AppData', 'Local', 'Programs', 'DeepSeek Harness', 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return null;
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
