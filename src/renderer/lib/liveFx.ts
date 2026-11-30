// Live FX layered over all output (Live page FX tab, touch colour palette). Shared so
// both views edit the same list.
import { create } from 'zustand';
import type { EffectInstance } from '../../shared/types';
import { newEffect } from '../../shared/effects';
import { engine } from './engine';

export const useLiveFx = create<{ fx: EffectInstance[]; set: (fx: EffectInstance[]) => void }>((set) => ({
  fx: [],
  set: (fx) => { set({ fx }); engine.send({ t: 'liveFx', effects: fx.filter((f) => f.enabled) }); },
}));

const TINT_ID = 'touch-colour';

/** Sets (or clears with null) a full colour override on top of everything. */
export function setLiveColour(color: string | null) {
  const { fx, set } = useLiveFx.getState();
  const rest = fx.filter((f) => f.id !== TINT_ID);
  if (!color) return set(rest);
  set([...rest, { ...newEffect('tint', { color, mix: 1 }), id: TINT_ID }]);
}

export function liveColour(): string | null {
  const t = useLiveFx.getState().fx.find((f) => f.id === TINT_ID);
  return t ? String(t.params.color) : null;
}

engine.onConnect(() => { const { fx } = useLiveFx.getState(); engine.send({ t: 'liveFx', effects: fx.filter((f) => f.enabled) }); });
