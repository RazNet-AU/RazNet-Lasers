import fs from 'node:fs';
import path from 'node:path';
import type { LogEntry } from '../shared/protocol';

const ring: LogEntry[] = [];
const listeners = new Set<(e: LogEntry) => void>();
let file: string | null = null;

export function setLogDir(dir: string) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    file = path.join(dir, 'engine.log');
    // simple rotation at 5 MB
    if (fs.existsSync(file) && fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, file + '.1');
  } catch {
    file = null;
  }
}

export function log(level: LogEntry['level'], source: string, msg: string) {
  const e: LogEntry = { ts: Date.now(), level, source, msg };
  ring.push(e);
  if (ring.length > 2000) ring.splice(0, ring.length - 2000);
  if (file) {
    try { fs.appendFileSync(file, `${new Date(e.ts).toISOString()} [${level.toUpperCase()}] ${source}: ${msg}\n`); } catch { /* ignore */ }
  }
  for (const l of listeners) l(e);
}

export function onLog(fn: (e: LogEntry) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function recentLog(): LogEntry[] {
  return ring.slice(-500);
}
