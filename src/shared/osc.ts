// Open Sound Control 1.0: message / bundle parsing and encoding (no dependencies).

export type OscArg = number | string | boolean | null | Uint8Array;
export interface OscMessage { address: string; args: OscArg[] }

const pad4 = (n: number) => (n + 3) & ~3;

function readString(b: Uint8Array, off: number): [string, number] {
  let end = off;
  while (end < b.length && b[end] !== 0) end++;
  let s = '';
  for (let i = off; i < end; i++) s += String.fromCharCode(b[i]);
  return [s, pad4(end + 1)];
}

function parseMessage(b: Uint8Array, out: OscMessage[]) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const [address, o1] = readString(b, 0);
  if (!address.startsWith('/')) return;
  const args: OscArg[] = [];
  if (o1 >= b.length) { out.push({ address, args }); return; }
  const [tags, o2] = readString(b, o1);
  let off = o2;
  for (const t of tags.slice(1)) {
    switch (t) {
      case 'i': args.push(v.getInt32(off, false)); off += 4; break;
      case 'f': args.push(v.getFloat32(off, false)); off += 4; break;
      case 'd': args.push(v.getFloat64(off, false)); off += 8; break;
      case 'h': args.push(Number(v.getBigInt64(off, false))); off += 8; break;
      case 's': case 'S': { const [s, n] = readString(b, off); args.push(s); off = n; break; }
      case 'b': { const len = v.getInt32(off, false); args.push(b.slice(off + 4, off + 4 + len)); off = pad4(off + 4 + len); break; }
      case 'T': args.push(true); break;
      case 'F': args.push(false); break;
      case 'N': case 'I': args.push(null); break;
      default: return; // unknown type: drop the message rather than misread it
    }
  }
  out.push({ address, args });
}

/** Parses a UDP payload: a message or a (nested) bundle. Malformed data yields no messages. */
export function parseOsc(data: Uint8Array): OscMessage[] {
  const out: OscMessage[] = [];
  try {
    if (data.length >= 16 && String.fromCharCode(...data.subarray(0, 7)) === '#bundle') {
      const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
      let off = 16; // "#bundle\0" + 8-byte time tag
      while (off + 4 <= data.length) {
        const size = v.getInt32(off, false);
        off += 4;
        if (size <= 0 || off + size > data.length) break;
        out.push(...parseOsc(data.subarray(off, off + size)));
        off += size;
      }
    } else parseMessage(data, out);
  } catch { /* ignore malformed packets */ }
  return out;
}

export function encodeOsc(address: string, args: (number | string | boolean)[] = []): Uint8Array {
  const parts: number[] = [];
  const str = (s: string) => { for (const c of s) parts.push(c.charCodeAt(0) & 0x7f); parts.push(0); while (parts.length % 4) parts.push(0); };
  str(address);
  str(',' + args.map((a) => (typeof a === 'string' ? 's' : typeof a === 'boolean' ? (a ? 'T' : 'F') : Number.isInteger(a) ? 'i' : 'f')).join(''));
  for (const a of args) {
    if (typeof a === 'string') str(a);
    else if (typeof a === 'number') {
      const b = new DataView(new ArrayBuffer(4));
      if (Number.isInteger(a)) b.setInt32(0, a, false); else b.setFloat32(0, a, false);
      parts.push(...new Uint8Array(b.buffer));
    }
  }
  return Uint8Array.from(parts);
}
