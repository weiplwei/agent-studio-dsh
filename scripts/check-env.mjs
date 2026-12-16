// Environment self-check for AI Agent Studio (DSH edition).
// Prints a human-readable report. Read-only: never writes files, never prints secret values.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, HOME, DSH_HOME, SESSIONS_DIR, CONFIG_DIR } from '../server/paths.mjs';
import { resolveDshBin } from '../server/runner.mjs';
import { loadStudioConfig, loadProviders, routeList } from '../server/overlay.mjs';

const ok = (m) => console.log(`  [OK]   ${m}`);
const warn = (m) => console.log(`  [WARN] ${m}`);
const bad = (m) => console.log(`  [FAIL] ${m}`);

console.log('AI Agent Studio (DSH) environment check');
console.log('----------------------------------------');

// 1. Node
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj > 22 || (maj === 22 && min >= 15)) ok(`Node ${process.versions.node} (zstd supported: ${typeof (await import('node:zlib')).zstdDecompressSync === 'function'})`);
else bad(`Node ${process.versions.node} is too old; need >= 22.15 (for zstd session logs)`);

// 2. DSH installation
const bin = resolveDshBin();
if (bin && fs.existsSync(bin)) ok(`DSH bin: ${bin}`);
else bad('DSH bin not found. Install DeepSeek Harness or set DSH_BIN / DSH_INSTALL_DIR.');

// 3. Credentials (names only)
const credFile = path.join(DSH_HOME, '.credentials.yaml');
if (fs.existsSync(credFile)) {
  const txt = fs.readFileSync(credFile, 'utf8');
  const names = [...txt.matchAll(/^\s+([A-Z0-9_]+):\s*\S+/gm)].map((m) => m[1]);
  ok(`Credentials file present (${names.length} refs: ${names.join(', ') || 'none'})`);
  const prov = loadProviders();
  const need = new Set(Object.values(prov.providers ?? {}).map((p) => p.apiKeyEnv).filter(Boolean));
  const missing = [...need].filter((n) => !names.includes(n));
  if (missing.length) warn(`Providers without a credential ref: ${missing.join(', ')} (those routes will fail if selected)`);
} else {
  warn(`No credentials file at ${credFile}; routes may only work via env vars.`);
}

// 4. Sessions
let files = 0;
try {
  for (const slug of fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })) {
    if (!slug.isDirectory()) continue;
    for (const s of fs.readdirSync(path.join(SESSIONS_DIR, slug.name), { withFileTypes: true })) {
      if (!s.isDirectory()) continue;
      const d = path.join(SESSIONS_DIR, slug.name, s.name);
      if (fs.existsSync(path.join(d, 'session.v4.jsonl.zstd')) || fs.existsSync(path.join(d, 'session.v3.jsonl.zstd'))) files++;
    }
  }
  ok(`DSH session logs: ${files} found under ${SESSIONS_DIR}`);
} catch {
  warn(`Sessions dir not readable: ${SESSIONS_DIR}`);
}

// 5. Config / routes
const cfg = loadStudioConfig();
const routes = routeList(cfg);
const prov = loadProviders();
if (routes.length) {
  ok(`Configured model routes (${routes.length}):`);
  for (const r of routes) {
    const known = Object.entries(prov.providers ?? {}).some(([name, p]) => name === r.provider && (p.models ?? []).some((m) => (m.id ?? m) === r.model));
    console.log(`         - ${r.id}: ${r.provider}/${r.model} (${r.reasoningEffort ?? 'default'}) ${known ? '' : '[model not found in config/providers.json]'}`);
  }
} else {
  bad('No model routes in config/studio.json');
}

// 6. Port
const port = Number(process.env.STUDIO_PORT || cfg.server?.port || 7731);
try {
  const res = await fetch(`http://127.0.0.1:${port}/api/overview`, { signal: AbortSignal.timeout(1500) });
  if (res.ok) {
    const j = await res.json();
    ok(`Studio server is already running on 127.0.0.1:${port} (sessions=${j.sessions}, active=${j.active}, tasks=${j.tasks?.length ?? 0})`);
  } else warn(`Port ${port} responded with HTTP ${res.status}`);
} catch {
  console.log(`  [INFO] Studio server is not running on 127.0.0.1:${port} yet (run scripts\\start.cmd).`);
}

// 7. Git (optional)
try {
  const out = execFileSync('git', ['--version'], { encoding: 'utf8', timeout: 3000 }).trim();
  console.log(`  [INFO] ${out} (not required by the studio; file changes are read from real tool events).`);
} catch {
  console.log('  [INFO] git not found in PATH (not required).');
}

console.log(`\nWorkspace: ${ROOT}`);
console.log('Done.');
