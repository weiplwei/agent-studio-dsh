// Session registry: watches real DSH session logs, incrementally projects events,
// maintains parent/child (subagent) links and produces studio snapshots.
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { SessionLogReader, discoverSessionFiles } from './log-reader.mjs';
import { applyEvent, emptyProjection, exportProjection, aggregateStats } from './projection.mjs';
import { SESSIONS_DIR } from './paths.mjs';

// DSH keeps every session ever created under ~/.dsh/sessions; don't cap at a
// number that real usage can exceed, or new sessions would silently vanish.
const MAX_POLL_FILES = 5000;

export class SessionRegistry extends EventEmitter {
  constructor({ sessionsDir = SESSIONS_DIR } = {}) {
    super();
    this.sessionsDir = sessionsDir;
    this.records = new Map();   // sessionId -> {projection, reader, file, slug, dirName, order, lastEventAt}
    this.byFile = new Map();    // file -> sessionId
    this.timer = null;
    this.orderSeq = 0;
  }

  start(intervalMs = 1000) {
    this.scan();
    this.timer = setInterval(() => { this.scan(); }, intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const r of this.records.values()) r.reader?.stop();
  }

  scan() {
    const files = discoverSessionFiles(this.sessionsDir);
    const current = new Set(files.map((f) => f.file));
    // remove vanished sessions? keep record marked archived (log may be rotated); mark fileGone
    for (const [sid, rec] of this.records) {
      if (rec.file && !current.has(rec.file)) rec.fileGone = true;
    }
    let added = 0;
    for (const f of files) {
      if (this.byFile.has(f.file)) continue;
      if (this.records.size >= MAX_POLL_FILES) break;
      const reader = new SessionLogReader(f.file);
      const rec = { projection: null, reader, file: f.file, slug: f.slug, dirName: f.dirName, order: ++this.orderSeq, lastEventAt: null, fileGone: false };
      let header = null;
      reader.on('header', (h) => {
        header = h;
        const sid = h.id ?? f.dirName;
        rec.projection = emptyProjection(h);
        rec.projection.id = sid;
        this.byFile.set(f.file, sid);
        // On a fresh projection, apply all events already read (replayed on first poll below)
        this.records.set(sid, rec);
        this.emit('session', sid);
        // Re-apply any events already in reader.events (header frame may contain more lines)
        for (const ev of reader.events) this.applyTo(rec, ev, true);
      });
      reader.on('events', (events) => {
        if (!rec.projection) return;
        let changed = false;
        for (const ev of events) { if (this.applyTo(rec, ev)) changed = true; }
        rec.lastEventAt = Date.now();
        if (changed) this.emit('session', rec.projection.id, rec);
      });
      reader.poll();
      if (rec.projection) added++;
    }
    if (added > 0) this.emit('scan');
  }

  applyTo(rec, ev, replay = false) {
    const p = rec.projection;
    if (!p) return false;
    const prevStatus = p.status;
    const prevActivity = p.activity;
    const prevModel = JSON.stringify(p.model);
    const prevTokens = p.tokens.totalTokens;
    const prevTitle = p.title;
    const prevTask = p.currentTask;
    const prevPending = p.pendingApprovals.length;
    const prevError = p.lastError?.time;
    const prevTools = p.toolCalls.length;
    applyEvent(p, ev);
    if (replay) return false;
    const changed = prevStatus !== p.status || prevActivity !== p.activity
      || prevModel !== JSON.stringify(p.model) || prevTokens !== p.tokens.totalTokens
      || prevTitle !== p.title || prevTask !== p.currentTask
      || prevPending !== p.pendingApprovals.length || prevError !== p.lastError?.time
      || prevTools !== p.toolCalls.length
      || ev.type === 'session/title' || ev.type === 'subagent/descriptor' || ev.type === 'deliverables/presented' || ev.type === 'todo/write';
    if (changed || ev.type.startsWith('tool/') || ev.type.startsWith('approval/')) {
      this.emit('event', {
        sessionId: p.id,
        type: ev.type,
        time: ev.time ?? Date.now(),
        activity: p.activity,
        activityDetail: p.activityDetail,
        status: p.status,
        tool: ev.type === 'tool/call' ? p.toolCalls[p.toolCalls.length - 1] : null,
      });
    }
    return changed;
  }

  /** Snapshot list for the API. */
  list() {
    const records = [...this.records.values()]
      .filter((r) => r.projection)
      .sort((a, b) => (b.projection.lastActivityAt ?? 0) - (a.projection.lastActivityAt ?? 0));
    // Build child lookup
    const byParent = new Map();
    for (const r of records) {
      const parent = r.projection.parentSession;
      const sid = typeof parent === 'string' ? parent : parent?.id ?? parent?.sessionId ?? null;
      if (sid) {
        if (!byParent.has(sid)) byParent.set(sid, []);
        byParent.get(sid).push(r.projection.id);
      }
    }
    return records.map((r) => {
      const p = r.projection;
      const parent = p.parentSession;
      const parentId = typeof parent === 'string' ? parent : parent?.id ?? parent?.sessionId ?? null;
      return {
        ...exportProjection(p),
        parentSessionId: parentId,
        children: byParent.get(p.id) ?? [],
        fileGone: r.fileGone,
        order: r.order,
      };
    });
  }

  get(sessionId) {
    const r = this.records.get(sessionId);
    return r?.projection ? exportProjection(r.projection) : null;
  }

  stats() {
    const ps = [...this.records.values()].filter((r) => r.projection).map((r) => r.projection);
    return aggregateStats(ps);
  }

  ensureKnown(sessionId) {
    return this.records.has(sessionId);
  }
}
