import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOverlay, routeList } from '../server/overlay.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('overlay: builds a real DSH SDK overlay from config routes + providers', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'studio.json'), 'utf8'));
  const prov = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'providers.json'), 'utf8'));
  const { patch, routes, first } = buildOverlay(cfg, prov);
  assert.ok(routes.length >= 1);
  assert.equal(first.id, routes[0].id);

  const byId = (id) => patch.find((p) => p.id === id);
  assert.deepEqual(byId('llm-pi-ai').config.providers, prov.providers);
  assert.equal(byId('agent-default-model').config.provider, first.provider);
  assert.equal(byId('agent-default-model').config.model, first.model);

  // Subagents can only use models explicitly allowed by the studio policy.
  assert.equal(byId('tool-subagent').config.modelSelection, true);
  assert.equal(byId('tool-subagent-fork').config.modelSelection, true);
  const insert = patch.find((p) => Array.isArray(p.insert));
  const settings = insert.insert[0];
  assert.equal(settings.id, 'subagent-model-selection-settings');
  assert.ok(settings.config.allowedModels.length >= 1);
  const uniq = new Set(settings.config.allowedModels.map((m) => `${m.provider}/${m.model}`));
  assert.equal(uniq.size, settings.config.allowedModels.length, 'allowedModels are deduplicated');

  // Approvals must always reach the boss.
  assert.equal(byId('approval').config.policy, 'ask');
});

test('overlay: configured routes reference a model that exists in providers.json', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'studio.json'), 'utf8'));
  const prov = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'providers.json'), 'utf8'));
  for (const r of routeList(cfg)) {
    const p = prov.providers[r.provider];
    assert.ok(p, `provider ${r.provider} exists`);
    const ids = (p.models ?? []).map((m) => m.id ?? m);
    assert.ok(ids.includes(r.model), `model ${r.model} exists on ${r.provider}`);
  }
});

test('overlay: providers.json never stores secret values, only env ref names', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'config', 'providers.json'), 'utf8');
  const prov = JSON.parse(raw);
  for (const [name, p] of Object.entries(prov.providers)) {
    for (const k of Object.keys(p)) {
      assert.ok(!/^(apiKey|key|secret|token)$/i.test(k), `${name}.${k} must not be a literal secret field`);
    }
  }
  assert.ok(!/sk-[A-Za-z0-9]{12,}/.test(raw), 'no OpenAI-style secret in config');
  assert.ok(!/nvapi-[A-Za-z0-9]{10,}/.test(raw), 'no NVIDIA-style secret in config');
});

test('overlay: empty routes still produce a valid patch list and no default model', () => {
  const { patch, first } = buildOverlay({ modelPolicy: { routes: [] } }, { providers: {} });
  assert.equal(first, undefined);
  assert.ok(!patch.some((p) => p.id === 'agent-default-model'));
  assert.ok(!patch.some((p) => p.id === 'llm-pi-ai'));
  assert.ok(patch.some((p) => p.id === 'approval'));
});
