// Durable studio metadata store: projects, appearance overrides, tasks, settings.
// (Session content stays in DSH session logs; this file is the studio's own ledger.)
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensureDir } from './paths.mjs';

const FILE = path.join(ensureDir(DATA_DIR), 'studio-state.json');

function emptyState() {
  return {
    version: 1,
    projects: [],       // {id, name, cwd, createdAt, archived, color}
    appearance: {},     // sessionId -> {name, color, hair, accessory, department?}
    tasks: [],          // {id, projectId, sessionId, prompt, routeId, status, createdAt, finishedAt, outcome}
    settings: {},       // overrides merged into config/studio.json at runtime
    counters: { sessions: 0 },
  };
}

export class Store {
  constructor() {
    this.state = emptyState();
    this.saveTimer = null;
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      this.state = { ...emptyState(), ...raw };
      this.state.settings = this.state.settings ?? {};
    } catch { /* first run */ }
  }

  save() {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flush();
    }, 150);
  }

  flush() {
    try {
      const tmp = `${FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.state, null, 1));
      fs.renameSync(tmp, FILE);
    } catch { /* best effort */ }
  }

  nextId(prefix) {
    this.state.counters.sessions = (this.state.counters.sessions ?? 0) + 1;
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }
}
