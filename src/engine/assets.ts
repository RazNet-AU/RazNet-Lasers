// Animation asset cache for the engine. Assets are loaded asynchronously so file
// I/O never stalls the output loops; the cache is invalidated when the UI edits an asset.

import fs from 'node:fs/promises';
import path from 'node:path';
import type { Animation } from '../shared/types';
import type { AssetProvider } from '../shared/content';
import { log } from './log';

export class EngineAssets implements AssetProvider {
  private cache = new Map<string, Animation>();
  private loading = new Map<string, Promise<void>>();
  private missing = new Set<string>();
  dir = '';

  getAnimation(id: string): Animation | null {
    const a = this.cache.get(id);
    if (a) return a;
    if (!this.loading.has(id) && !this.missing.has(id)) void this.load(id);
    return null;
  }

  load(id: string): Promise<void> {
    if (!this.dir || !/^[\w-]+$/.test(id)) return Promise.resolve();
    const p = (async () => {
      try {
        const text = await fs.readFile(path.join(this.dir, `${id}.json`), 'utf8');
        const anim = JSON.parse(text) as Animation;
        if (!Array.isArray(anim.frames)) throw new Error('invalid animation file');
        this.cache.set(id, anim);
        this.missing.delete(id);
      } catch (e) {
        this.missing.add(id);
        log('warn', 'assets', `Animation ${id} could not be loaded: ${(e as Error).message}`);
      } finally {
        this.loading.delete(id);
      }
    })();
    this.loading.set(id, p);
    return p;
  }

  async preload(ids: string[]) {
    await Promise.all(ids.filter((id) => !this.cache.has(id)).map((id) => { this.missing.delete(id); return this.load(id); }));
  }

  invalidate(id: string) {
    this.cache.delete(id);
    this.missing.delete(id);
    void this.load(id);
  }
}
