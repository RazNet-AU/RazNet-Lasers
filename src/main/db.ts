// SQLite storage (sql.js / WebAssembly build – no native compilation required).
// Holds configuration, projectors, DAC settings, cues, shows, playlists, presets and
// the asset index. Written atomically to disk, debounced, and flushed on exit.

import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database } from 'sql.js';

export type Table = 'projectors' | 'dacs' | 'cues' | 'shows' | 'assets' | 'presets' | 'playlists';
export const TABLES: Table[] = ['projectors', 'dacs', 'cues', 'shows', 'assets', 'presets', 'playlists'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projectors (id TEXT PRIMARY KEY, name TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS dacs (id TEXT PRIMARY KEY, name TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS cues (id TEXT PRIMARY KEY, name TEXT, category TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS shows (id TEXT PRIMARY KEY, name TEXT, folder TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS assets (id TEXT PRIMARY KEY, name TEXT, kind TEXT, category TEXT, favourite INTEGER DEFAULT 0, last_used INTEGER DEFAULT 0, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS presets (id TEXT PRIMARY KEY, name TEXT, kind TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE TABLE IF NOT EXISTS playlists (id TEXT PRIMARY KEY, name TEXT, data TEXT NOT NULL, updated INTEGER);
CREATE INDEX IF NOT EXISTS idx_cues_category ON cues(category);
CREATE INDEX IF NOT EXISTS idx_assets_kind ON assets(kind);
CREATE INDEX IF NOT EXISTS idx_shows_folder ON shows(folder);
`;
const SCHEMA_VERSION = '1';

export class Store {
  private db!: Database;
  private file = '';
  private timer: NodeJS.Timeout | null = null;
  private dirty = false;

  async open(file: string, wasmPath: string) {
    this.file = file;
    const SQL = await initSqlJs({ locateFile: () => wasmPath });
    let data: Uint8Array | undefined;
    if (fs.existsSync(file)) {
      try {
        data = fs.readFileSync(file);
        this.db = new SQL.Database(data);
        this.db.exec('SELECT count(*) FROM sqlite_master');
      } catch (e) {
        // corrupt database: keep a copy and start fresh rather than refusing to start
        const bad = `${file}.corrupt-${Date.now()}`;
        fs.copyFileSync(file, bad);
        console.error(`Database unreadable (${(e as Error).message}); saved as ${bad}`);
        this.db = new SQL.Database();
      }
    } else {
      this.db = new SQL.Database();
    }
    this.db.exec(SCHEMA);
    this.db.run('INSERT OR REPLACE INTO meta(key,value) VALUES (?,?)', ['schema_version', SCHEMA_VERSION]);
    this.flush();
  }

  isEmpty(): boolean {
    const r = this.db.exec('SELECT count(*) FROM projectors');
    return !r.length || (r[0].values[0][0] as number) === 0;
  }

  private schedule() {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 400);
  }

  flush() {
    if (!this.db) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    const data = this.db.export();
    const tmp = this.file + '.tmp';
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }

  get path() { return this.file; }
  get isDirty() { return this.dirty; }

  list<T>(table: Table): T[] {
    const res = this.db.exec(`SELECT data FROM ${table} ORDER BY updated DESC`);
    if (!res.length) return [];
    return res[0].values.map((r) => JSON.parse(r[0] as string) as T);
  }

  get<T>(table: Table, id: string): T | null {
    const st = this.db.prepare(`SELECT data FROM ${table} WHERE id = ?`);
    try {
      st.bind([id]);
      return st.step() ? (JSON.parse(st.get()[0] as string) as T) : null;
    } finally {
      st.free();
    }
  }

  put(table: Table, obj: { id: string; name?: string; [k: string]: unknown }) {
    const now = Date.now();
    const data = JSON.stringify(obj);
    const name = String(obj.name ?? obj.label ?? '');
    switch (table) {
      case 'cues':
        this.db.run('INSERT OR REPLACE INTO cues(id,name,category,data,updated) VALUES (?,?,?,?,?)', [obj.id, name, String(obj.category ?? ''), data, now]);
        break;
      case 'shows':
        this.db.run('INSERT OR REPLACE INTO shows(id,name,folder,data,updated) VALUES (?,?,?,?,?)', [obj.id, name, String(obj.folder ?? ''), data, now]);
        break;
      case 'assets':
        this.db.run('INSERT OR REPLACE INTO assets(id,name,kind,category,favourite,last_used,data,updated) VALUES (?,?,?,?,?,?,?,?)',
          [obj.id, name, String(obj.kind ?? ''), String(obj.category ?? ''), obj.favourite ? 1 : 0, Number(obj.lastUsed ?? 0), data, now]);
        break;
      case 'presets':
        this.db.run('INSERT OR REPLACE INTO presets(id,name,kind,data,updated) VALUES (?,?,?,?,?)', [obj.id, name, String(obj.kind ?? ''), data, now]);
        break;
      default:
        this.db.run(`INSERT OR REPLACE INTO ${table}(id,name,data,updated) VALUES (?,?,?,?)`, [obj.id, name, data, now]);
    }
    this.schedule();
  }

  remove(table: Table, id: string) {
    this.db.run(`DELETE FROM ${table} WHERE id = ?`, [id]);
    this.schedule();
  }

  getSettings<T extends object>(defaults: T): T {
    const res = this.db.exec('SELECT key, value FROM settings');
    const out: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
    if (res.length) for (const [k, v] of res[0].values) { try { out[k as string] = JSON.parse(v as string); } catch { /* skip */ } }
    return out as T;
  }

  setSettings(partial: Record<string, unknown>) {
    for (const [k, v] of Object.entries(partial)) this.db.run('INSERT OR REPLACE INTO settings(key,value) VALUES (?,?)', [k, JSON.stringify(v)]);
    this.schedule();
  }

  stats() {
    const counts: Record<string, number> = {};
    for (const t of TABLES) {
      const r = this.db.exec(`SELECT count(*) FROM ${t}`);
      counts[t] = (r[0]?.values[0][0] as number) ?? 0;
    }
    let size = 0;
    try { size = fs.statSync(this.file).size; } catch { /* none */ }
    return { file: this.file, size, counts };
  }

  vacuum() {
    this.db.exec('VACUUM');
    this.flush();
  }

  close() {
    this.flush();
    this.db.close();
  }
}
