// Incremental reader for DSH session logs.
// DSH stores each session as a multi-frame zstd stream (~/.dsh/sessions/<slug>/<sid>/session.v4.jsonl.zstd).
// Each frame holds one or more complete JSONL lines; frames always end at line boundaries.
// We remember the byte offset of the last complete frame and only decompress new frames.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { EventEmitter } from 'node:events';

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

/** Find frame start offsets inside a buffer slice. */
function frameOffsets(buf) {
  const out = [];
  let i = 0;
  while ((i = buf.indexOf(MAGIC, i)) !== -1) {
    out.push(i);
    i += 4;
  }
  return out;
}

/**
 * Incremental session log reader.
 * Emits:
 *  - 'events' (events: object[], meta) for newly appended events
 *  - 'header' (header) on first frame with session header
 */
export class SessionLogReader extends EventEmitter {
  constructor(file) {
    super();
    this.file = file;
    this.offset = 0;       // bytes of complete frames already processed
    this.header = null;
    this.events = [];
    this.lineBuf = '';     // partial line carried between frames (should normally be '')
    this.lastError = null;
    this.lastSize = -1;
    this.closed = false;
  }

  /** Read new bytes since last offset, decode complete frames, emit events. */
  poll() {
    if (this.closed) return 0;
    let size;
    try {
      size = fs.statSync(this.file).size;
    } catch (e) {
      this.lastError = e.message;
      return 0;
    }
    if (size === this.lastSize) return 0;
    this.lastSize = size;
    let buf;
    try {
      buf = fs.readFileSync(this.file);
    } catch (e) {
      this.lastError = e.message;
      return 0;
    }
    if (buf.length < this.offset) {
      // File truncated or rotated: reset and re-read from the start.
      this.offset = 0;
      this.header = null;
      this.events = [];
      this.lineBuf = '';
    }
    const slice = buf.subarray(this.offset);
    if (slice.length === 0) return 0;
    let consumed = 0;
    let text = '';
    if (this.file.toLowerCase().endsWith('.jsonl')) {
      // Older/plain JSONL logs: consume only complete lines, keep the tail for later.
      const nl = slice.lastIndexOf(0x0a);
      if (nl < 0) return 0;
      text = slice.subarray(0, nl + 1).toString('utf8');
      consumed = nl + 1;
    } else {
      const offs = frameOffsets(slice);
      if (offs.length === 0) return 0;
      // Only consume frames that fully precede the next magic marker, and only
      // if the tail is plausibly complete (last frame ends with a newline after
      // decompression). We decode each frame independently.
      for (let i = 0; i < offs.length; i++) {
        const start = offs[i];
        const end = i + 1 < offs.length ? offs[i + 1] : slice.length;
        const frame = slice.subarray(start, end);
        let chunk;
        try {
          chunk = zlib.zstdDecompressSync(frame).toString('utf8');
        } catch {
          // Possibly a partially written tail frame: stop here, retry next poll.
          break;
        }
        // A frame whose decoded text does not end with '\n' could still be a
        // mid-write frame. If it's the last frame, hold it back.
        if (i === offs.length - 1 && !chunk.endsWith('\n')) break;
        text += chunk;
        consumed = end;
      }
      if (consumed === 0) return 0;
    }
    this.offset += consumed;
    const lines = (this.lineBuf + text).split('\n');
    this.lineBuf = lines.pop() ?? '';
    const events = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        // corrupt line: ignore
      }
    }
    if (events.length === 0) return 0;
    if (!this.header) {
      const h = events.find((e) => e.type === 'session');
      if (h) {
        this.header = h;
        this.emit('header', h);
      }
    }
    this.events.push(...events);
    this.emit('events', events, this.header);
    return events.length;
  }

  stop() {
    this.closed = true;
    this.removeAllListeners();
  }
}

/** Discover session directories under a DSH sessions root. */
export function discoverSessionFiles(sessionsDir) {
  const out = [];
  let slugs;
  try {
    slugs = fs.readdirSync(sessionsDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const slug of slugs) {
    if (!slug.isDirectory()) continue;
    const slugDir = `${sessionsDir}/${slug.name}`;
    let sids;
    try {
      sids = fs.readdirSync(slugDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const sid of sids) {
      if (!sid.isDirectory()) continue;
      const dir = `${slugDir}/${sid.name}`;
      for (const fname of ['session.v4.jsonl.zstd', 'session.v3.jsonl.zstd', 'session.v4.jsonl', 'session.v3.jsonl']) {
        const f = `${dir}/${fname}`;
        if (fs.existsSync(f)) {
          out.push({ slug: slug.name, dirName: sid.name, file: f, format: fname });
          break;
        }
      }
    }
  }
  return out;
}
