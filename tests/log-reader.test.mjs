import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { SessionLogReader, discoverSessionFiles } from '../server/log-reader.mjs';

function frame(objs) {
  // Mirrors DSH session logs: each zstd frame decodes to complete JSONL lines.
  return zlib.zstdCompressSync(Buffer.from(`${objs.map((o) => JSON.stringify(o)).join('\n')}\n`, 'utf8'));
}

function tmpSession() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-log-'));
  const dir = path.join(root, 'slug-a', 'session-test-1');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'session.v4.jsonl.zstd');
  return { root, dir, file };
}

test('log-reader: decodes header, then incrementally decodes appended frames only', () => {
  const { root, file } = tmpSession();
  const header = { type: 'session', version: 4, id: 'session-test-1', createdAt: 1000, cwd: 'C:/work', delegationDepth: 0 };
  fs.writeFileSync(file, frame([header, { type: 'turn/start', seq: 1, time: 1001, data: { turn: 1 } }]));

  const r = new SessionLogReader(file);
  const headers = [];
  const batches = [];
  r.on('header', (h) => headers.push(h));
  r.on('events', (ev) => batches.push(ev.map((e) => e.type)));

  assert.equal(r.poll(), 2);
  assert.equal(headers.length, 1);
  assert.equal(headers[0].id, 'session-test-1');
  assert.deepEqual(batches[0], ['session', 'turn/start']);
  assert.equal(r.offset, fs.statSync(file).size);

  // No change -> nothing re-emitted.
  assert.equal(r.poll(), 0);

  // Append two more frames.
  fs.appendFileSync(file, frame([{ type: 'tool/call', seq: 2, time: 1002, data: { callId: 'c1', name: 'read' } }]));
  fs.appendFileSync(file, frame([{ type: 'tool/result', seq: 3, time: 1003, data: { message: { toolCallId: 'c1' } } }, { type: 'turn/end', seq: 4, time: 1004, data: { turn: 1, reason: { kind: 'completed' } } }]));

  assert.equal(r.poll(), 3);
  assert.deepEqual(batches[1], ['tool/call', 'tool/result', 'turn/end']);
  assert.equal(r.events.length, 5);
  assert.equal(headers.length, 1, 'header is emitted only once');
  r.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

test('log-reader: a partially written tail frame is held back and decoded once complete', () => {
  const { root, file } = tmpSession();
  const header = { type: 'session', version: 4, id: 'session-test-2', createdAt: 1, cwd: 'C:/work' };
  fs.writeFileSync(file, frame([header]));
  const r = new SessionLogReader(file);
  r.poll();
  assert.equal(r.offset, fs.statSync(file).size);
  const baseOffset = r.offset;

  const next = frame([{ type: 'user/message', seq: 1, time: 2, data: { content: [{ type: 'text', text: 'hi' }] } }]);
  // Write only half of the new frame.
  fs.appendFileSync(file, next.subarray(0, Math.floor(next.length / 2)));
  assert.equal(r.poll(), 0, 'partial frame must not be decoded');
  assert.equal(r.offset, baseOffset, 'offset must stay at last complete frame');

  // Complete the write: poll must pick up the whole frame.
  fs.appendFileSync(file, next.subarray(Math.floor(next.length / 2)));
  assert.equal(r.poll(), 1);
  assert.equal(r.events.at(-1).type, 'user/message');
  assert.equal(r.offset, fs.statSync(file).size);
  r.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

test('log-reader: file truncation/rotation resets and re-reads from the start', () => {
  const { root, file } = tmpSession();
  const big = { type: 'session', version: 4, id: 'session-test-3', createdAt: 1, cwd: 'C:/work' };
  fs.writeFileSync(file, frame([big, { type: 'turn/start', seq: 1, time: 2, data: { turn: 1 } }]));
  const r = new SessionLogReader(file);
  r.poll();
  assert.ok(r.offset > 0);

  // Replace with a shorter, different log.
  fs.writeFileSync(file, frame([{ type: 'session', version: 4, id: 'session-test-3', createdAt: 5, cwd: 'C:/other' }]));
  const got = r.poll();
  assert.equal(got, 1);
  assert.equal(r.header.cwd, 'C:/other');
  r.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

test('log-reader: ignores corrupt lines and sessions without trailing newline are retried', () => {
  const { root, file } = tmpSession();
  const header = { type: 'session', version: 4, id: 'session-test-4', createdAt: 1, cwd: 'C:/work' };
  // Frame without trailing newline -> held back
  const noNewline = zlib.zstdCompressSync(Buffer.from(JSON.stringify(header)));
  fs.writeFileSync(file, noNewline);
  const r = new SessionLogReader(file);
  assert.equal(r.poll(), 0);
  assert.equal(r.header, null);
  r.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

test('discoverSessionFiles: finds v4 logs in nested slug/session directories', () => {
  const { root, file } = tmpSession();
  fs.writeFileSync(file, Buffer.from('x'));
  const second = path.join(root, 'slug-b', 'session-test-2');
  fs.mkdirSync(second, { recursive: true });
  fs.writeFileSync(path.join(second, 'session.v4.jsonl.zstd'), Buffer.from('x'));
  const files = discoverSessionFiles(root).map((f) => path.basename(path.dirname(f.file))).sort();
  assert.deepEqual(files, ['session-test-1', 'session-test-2']);
  assert.equal(discoverSessionFiles(path.join(root, 'missing')).length, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('log-reader: plain .jsonl logs consume complete lines only and keep the partial tail', () => {
  const { root, dir } = tmpSession();
  const file = path.join(dir, 'session.v4.jsonl');
  const header = { type: 'session', version: 4, id: 'session-plain-1', createdAt: 1, cwd: 'C:/work' };
  const e1 = { type: 'turn/start', seq: 1, time: 10, data: { turn: 1 } };
  const e2 = { type: 'turn/end', seq: 2, time: 20, data: { turn: 1, reason: { kind: 'completed' } } };
  const full = `${JSON.stringify(header)}\n${JSON.stringify(e1)}\n`;
  // Second event is still being written (no trailing newline yet): hold it back.
  fs.writeFileSync(file, full + JSON.stringify(e2).slice(0, 20));
  const r = new SessionLogReader(file);
  const got = [];
  r.on('events', (evs) => got.push(...evs));
  r.poll();
  assert.equal(got.length, 2);
  assert.equal(got[1].type, 'turn/start');
  fs.appendFileSync(file, JSON.stringify(e2).slice(20) + '\n');
  r.poll();
  assert.equal(got.length, 3);
  assert.equal(got[2].type, 'turn/end');
  r.stop();
  fs.rmSync(root, { recursive: true, force: true });
});
