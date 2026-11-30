import { GENERATORS, GENERATOR_MAP } from '../../shared/generators';
import { defaultsFor } from '../../shared/util';
import type { Params } from '../../shared/types';

export { GENERATORS, GENERATOR_MAP };

export function defaultsForGenerator(id: string): Params {
  const g = GENERATOR_MAP[id];
  return g ? defaultsFor(g.params) : {};
}
