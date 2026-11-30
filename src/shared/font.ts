// Single-stroke vector font designed for laser output (few points, no fills).
// Glyphs live on a 4 x 6 grid (x right, y up). Strokes separated by '|',
// points by spaces, coordinates "x,y".

const GLYPHS: Record<string, string> = {
  A: '0,0 0,4 2,6 4,4 4,0|0,3 4,3',
  B: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|3,3 4,2 4,1 3,0 0,0',
  C: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1',
  D: '0,0 0,6 3,6 4,5 4,1 3,0 0,0',
  E: '4,6 0,6 0,0 4,0|0,3 3,3',
  F: '4,6 0,6 0,0|0,3 3,3',
  G: '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,3 2,3',
  H: '0,0 0,6|4,0 4,6|0,3 4,3',
  I: '1,6 3,6|2,6 2,0|1,0 3,0',
  J: '4,6 4,1 3,0 1,0 0,1',
  K: '0,0 0,6|4,6 0,2|1,3 4,0',
  L: '0,6 0,0 4,0',
  M: '0,0 0,6 2,3 4,6 4,0',
  N: '0,0 0,6 4,0 4,6',
  O: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0',
  P: '0,0 0,6 3,6 4,5 4,4 3,3 0,3',
  Q: '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0|2,2 4,0',
  R: '0,0 0,6 3,6 4,5 4,4 3,3 0,3|2,3 4,0',
  S: '4,5 3,6 1,6 0,5 0,4 1,3 3,3 4,2 4,1 3,0 1,0 0,1',
  T: '0,6 4,6|2,6 2,0',
  U: '0,6 0,1 1,0 3,0 4,1 4,6',
  V: '0,6 2,0 4,6',
  W: '0,6 1,0 2,3 3,0 4,6',
  X: '0,0 4,6|0,6 4,0',
  Y: '0,6 2,3 4,6|2,3 2,0',
  Z: '0,6 4,6 0,0 4,0',
  '0': '1,0 0,1 0,5 1,6 3,6 4,5 4,1 3,0 1,0|4,5 0,1',
  '1': '1,5 2,6 2,0|1,0 3,0',
  '2': '0,5 1,6 3,6 4,5 4,4 0,0 4,0',
  '3': '0,5 1,6 3,6 4,5 4,4 3,3 1,3|3,3 4,2 4,1 3,0 1,0 0,1',
  '4': '3,0 3,6 0,2 4,2',
  '5': '4,6 0,6 0,3 3,3 4,2 4,1 3,0 0,0',
  '6': '4,5 3,6 1,6 0,5 0,1 1,0 3,0 4,1 4,2 3,3 0,3',
  '7': '0,6 4,6 1,0',
  '8': '1,3 0,4 0,5 1,6 3,6 4,5 4,4 3,3 1,3 0,2 0,1 1,0 3,0 4,1 4,2 3,3',
  '9': '4,3 1,3 0,4 0,5 1,6 3,6 4,5 4,1 3,0 1,0',
  '.': '2,0 2,0.4',
  ',': '2,0.5 1.5,-0.6',
  '!': '2,6 2,2|2,0 2,0.4',
  '?': '0,5 1,6 3,6 4,5 4,4 2,3 2,2|2,0 2,0.4',
  '-': '1,3 3,3',
  '+': '1,3 3,3|2,2 2,4',
  ':': '2,1 2,1.4|2,4 2,4.4',
  '/': '0,0 4,6',
  "'": '2,6 2,5',
  '"': '1,6 1,5|3,6 3,5',
  '=': '1,2 3,2|1,4 3,4',
  '(': '3,6 2,5 2,1 3,0',
  ')': '1,6 2,5 2,1 1,0',
  '*': '2,1 2,5|0.5,2 3.5,4|0.5,4 3.5,2',
  '<': '4,5 0,3 4,1',
  '>': '0,5 4,3 0,1',
  _: '0,0 4,0',
  '#': '1,0 1,6|3,0 3,6|0,2 4,2|0,4 4,4',
  '&': '4,0 1,5 2,6 3,5 0,2 0,1 1,0 2,0 4,2',
  '@': '3,2 3,4 1,4 1,2 3,2 4,3 4,5 3,6 1,6 0,5 0,1 1,0 4,0',
  '%': '0,0 4,6|0,6 0,5|4,0 4,1',
  $: '4,5 0,5 0,3 4,3 4,1 0,1|2,6 2,0',
  '♥': '2,0 0,3 0,5 1,6 2,5 3,6 4,5 4,3 2,0',
};

const parsed: Record<string, [number, number][][]> = {};
for (const [k, v] of Object.entries(GLYPHS)) {
  parsed[k] = v.split('|').map((s) => s.trim().split(/\s+/).map((p) => p.split(',').map(Number) as [number, number]));
}

export function hasGlyph(ch: string): boolean {
  return !!parsed[ch.toUpperCase()];
}

/**
 * Returns strokes for a line of text, centred on the origin. `size` is the cap height
 * in normalised units, `spacing` the gap between letters as a fraction of size.
 */
export function textPaths(text: string, size: number, spacing = 0.2, align: 'center' | 'left' = 'center'): [number, number][][] {
  const scale = size / 6;
  const adv = 4 * scale + spacing * size;
  const space = 3 * scale + spacing * size;
  const chars = [...text];
  let width = 0;
  for (const ch of chars) width += ch === ' ' ? space : adv;
  width -= spacing * size;
  let cx = align === 'center' ? -width / 2 : 0;
  const strokes: [number, number][][] = [];
  for (const ch of chars) {
    if (ch === ' ') { cx += space; continue; }
    const g = parsed[ch.toUpperCase()] ?? parsed['?'];
    for (const s of g) strokes.push(s.map(([x, y]) => [cx + x * scale, (y - 3) * scale]));
    cx += adv;
  }
  return strokes;
}

export function textWidth(text: string, size: number, spacing = 0.2): number {
  const scale = size / 6;
  let w = 0;
  for (const ch of text) w += ch === ' ' ? 3 * scale + spacing * size : 4 * scale + spacing * size;
  return Math.max(0, w - spacing * size);
}
