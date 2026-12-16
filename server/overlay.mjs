// Builds the DSH profile overlay (JSON patch list) for the studio's SDK runner.
// The overlay only references provider/model definitions and API-key *env var names*
// from config/providers.json — never secret values.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, CONFIG_DIR, ensureDir } from './paths.mjs';

export function loadStudioConfig() {
  const raw = JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'studio.json'), 'utf8'));
  return raw;
}

export function loadProviders() {
  try {
    return JSON.parse(fs.readFileSync(path.join(CONFIG_DIR, 'providers.json'), 'utf8'));
  } catch {
    return { providers: {} };
  }
}

export function routeList(cfg) {
  const routes = cfg?.modelPolicy?.routes ?? [];
  return routes.filter((r) => r && r.provider && r.model);
}

export function buildOverlay(cfg = loadStudioConfig(), prov = loadProviders()) {
  const routes = routeList(cfg);
  const first = routes[0];
  const patch = [];
  if (prov && prov.providers && Object.keys(prov.providers).length > 0) {
    patch.push({ id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: prov.providers } });
  }
  if (first) {
    patch.push({
      id: 'agent-default-model',
      name: '@deepseek-ai/dsh-agent-default-model',
      config: { provider: first.provider, model: first.model, ...(first.reasoningEffort ? { reasoningEffort: first.reasoningEffort } : {}) },
    });
  }
  const allowedModels = [...new Map(routes.map((r) => [`${r.provider}/${r.model}`, { provider: r.provider, model: r.model }])).values()];
  const selection = { modelSelection: true, modelDiscovery: true };
  patch.push({ id: 'tool-subagent', name: '@deepseek-ai/dsh-tool-subagent', config: { provider: 'spawn', toolName: 'subagent', ...selection } });
  patch.push({ id: 'tool-subagent-fork', name: '@deepseek-ai/dsh-tool-subagent-fork', config: { provider: 'spawn-fork', toolName: 'subagent_fork', ...selection } });
  patch.push({
    insert: [{
      id: 'subagent-model-selection-settings',
      name: '@deepseek-ai/dsh-tool-subagent/model-selection-settings',
      config: { enabled: true, allowedModels },
    }],
  });
  // Approvals must always ask; the studio forwards real approval requests to the boss.
  patch.push({ id: 'approval', name: '@deepseek-ai/dsh-user-approval', config: { policy: 'ask' } });
  return { patch, routes, first };
}

let cachedPath = null;
export function writeOverlay(cfg, prov) {
  const { patch } = buildOverlay(cfg, prov);
  const dir = ensureDir(path.join(DATA_DIR, 'runtime'));
  const file = path.join(dir, 'sdk-overlay.json');
  fs.writeFileSync(file, JSON.stringify(patch, null, 1));
  cachedPath = file;
  return file;
}
