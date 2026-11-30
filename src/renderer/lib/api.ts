// Typed wrapper around the preload bridge.

import type { LogEntry } from '../../shared/protocol';

interface Bridge {
  invoke(channel: string, ...args: unknown[]): Promise<{ ok: boolean; value?: unknown; error?: string }>;
  log(level: string, source: string, msg: string): void;
  estop(reason: string): void;
  getPathForFile?(f: File): string;
  onMainLog(fn: (e: LogEntry) => void): () => void;
  onEngineRestarted(fn: (d: { code: number; restarts: number }) => void): () => void;
  onGlobalEstop(fn: () => void): () => void;
}

declare global {
  interface Window { raznet: Bridge }
}

export const bridge: Bridge = window.raznet;

export async function call<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
  const r = await bridge.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error || `${channel} failed`);
  return r.value as T;
}

export function logUi(level: 'info' | 'warn' | 'error', msg: string) {
  try { bridge.log(level, 'ui', msg); } catch { /* ignore */ }
}
