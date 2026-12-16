// Secret redaction helpers. Secret VALUES are kept in memory only (never persisted, never sent to clients).
const secretValues = new Set();

export function addSecretValue(value) {
  if (typeof value === 'string' && value.trim().length >= 6) secretValues.add(value.trim());
  if (secretValues.size > 500) {
    // keep bounded
    const first = secretValues.values().next().value;
    secretValues.delete(first);
  }
}

export function clearSecretValues() {
  secretValues.clear();
}

const PATTERNS = [
  [/sk-[A-Za-z0-9_-]{12,}/g, 'sk-***'],
  [/nvapi-[A-Za-z0-9_-]{10,}/g, 'nvapi-***'],
  [/gh[pousr]_[A-Za-z0-9]{10,}/g, 'gh*_***'],
  [/github_pat_[A-Za-z0-9_]{12,}/g, 'github_pat_***'],
  [/AIza[0-9A-Za-z_-]{20,}/g, 'AIza***'],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/g, 'xox*-***'],
  [/(Bearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, '$1***'],
  [/((?:api[_-]?key|apikey|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd|authorization)\s*[:=]\s*["']?)([^\s"',;]{4,})/gi, '$1***'],
  [/(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----)/g, '$1***$2'],
];

/** Redact secrets from arbitrary text and bound its length. */
export function sanitizeText(input, max = 4000) {
  if (input === undefined || input === null) return '';
  let s = typeof input === 'string' ? input : (() => { try { return JSON.stringify(input); } catch { return String(input); } })();
  for (const v of secretValues) {
    if (v && s.includes(v)) s = s.split(v).join('***');
  }
  for (const [re, rep] of PATTERNS) s = s.replace(re, rep);
  if (s.length > max) s = `${s.slice(0, max)}…`;
  return s;
}

export function sanitizeArgs(args, max = 500) {
  try {
    const s = typeof args === 'string' ? args : JSON.stringify(args ?? {});
    return sanitizeText(s, max);
  } catch {
    return '';
  }
}
