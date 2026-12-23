// Apple's binary property lists, as far as the Web Inspector connection uses them: dictionaries, arrays, strings,
// whole numbers, reals, booleans, data. (Format: CFBinaryPList.c. No packages.)

export function encode(root) {
  const objects = [];
  const add = (v) => {
    const at = objects.length;
    objects.push(null);
    if (Array.isArray(v)) objects[at] = { kind: 0xa, refs: v.map(add) };
    else if (v && typeof v === 'object' && !Buffer.isBuffer(v)) {
      const pairs = Object.entries(v).filter(([, x]) => x !== undefined && x !== null);
      const keys = pairs.map(([k]) => add(k));
      objects[at] = { kind: 0xd, count: pairs.length, refs: [...keys, ...pairs.map(([, x]) => add(x))] };
    } else objects[at] = { value: v };
    return at;
  };
  add(root);
  const refSize = objects.length < 256 ? 1 : objects.length < 65536 ? 2 : 4;
  const uint = (n, size) => { const b = Buffer.alloc(size); if (size === 8) b.writeBigUInt64BE(BigInt(n)); else b.writeUIntBE(n, 0, size); return b; };
  const whole = (n) => {
    if (n < 0) { const b = Buffer.alloc(9); b[0] = 0x13; b.writeBigInt64BE(BigInt(n), 1); return b; }
    const p = n < 256 ? 0 : n < 65536 ? 1 : n < 4294967296 ? 2 : 3;
    return Buffer.concat([Buffer.from([0x10 | p]), uint(n, 2 ** p)]);
  };
  const head = (kind, count) => (count < 15 ? Buffer.from([(kind << 4) | count]) : Buffer.concat([Buffer.from([(kind << 4) | 15]), whole(count)]));
  const bytes = (o) => {
    if (o.refs) return Buffer.concat([head(o.kind, o.count ?? o.refs.length), ...o.refs.map((r) => uint(r, refSize))]);
    const v = o.value;
    if (typeof v === 'boolean') return Buffer.from([v ? 9 : 8]);
    if (typeof v === 'number') { if (Number.isSafeInteger(v)) return whole(v); const b = Buffer.alloc(9); b[0] = 0x23; b.writeDoubleBE(v, 1); return b; }
    if (Buffer.isBuffer(v)) return Buffer.concat([head(4, v.length), v]);
    const s = String(v);
    if (/^[\x00-\x7f]*$/.test(s)) return Buffer.concat([head(5, s.length), Buffer.from(s, 'latin1')]);
    return Buffer.concat([head(6, s.length), Buffer.from(s, 'utf16le').swap16()]);
  };
  const parts = [Buffer.from('bplist00', 'latin1')], offsets = [];
  let at = 8;
  for (const o of objects) { const b = bytes(o); offsets.push(at); parts.push(b); at += b.length; }
  const offSize = at < 256 ? 1 : at < 65536 ? 2 : 4;
  parts.push(...offsets.map((n) => uint(n, offSize)));
  parts.push(Buffer.concat([Buffer.alloc(6), Buffer.from([offSize, refSize]), uint(objects.length, 8), uint(0, 8), uint(at, 8)]));
  return Buffer.concat(parts);
}

export function decode(buf) {
  if (buf.length < 40 || buf.toString('latin1', 0, 6) !== 'bplist') throw new Error('not a binary property list');
  const t = buf.length - 32, offSize = buf[t + 6], refSize = buf[t + 7];
  const count = Number(buf.readBigUInt64BE(t + 8)), first = Number(buf.readBigUInt64BE(t + 16)), table = Number(buf.readBigUInt64BE(t + 24));
  const num = (at, size) => { let n = 0; for (let i = 0; i < size; i++) n = n * 256 + buf[at + i]; return n; };
  const read = (i, depth) => {
    if (i >= count || depth > 60) throw new Error('damaged binary property list');
    let at = num(table + i * offSize, offSize);
    const kind = buf[at] >> 4, low = buf[at] & 15;
    at++;
    if (kind === 0) return low === 9 ? true : low === 8 ? false : null;
    if (kind === 1) return 2 ** low === 8 ? Number(buf.readBigInt64BE(at)) : num(2 ** low > 8 ? at + 2 ** low - 8 : at, Math.min(2 ** low, 8));
    if (kind === 2) return low === 2 ? buf.readFloatBE(at) : buf.readDoubleBE(at);
    if (kind === 3) return new Date((buf.readDoubleBE(at) + 978307200) * 1000);
    if (kind === 8) return num(at, low + 1);
    let n = low;
    if (n === 15) { const size = 2 ** (buf[at] & 15); n = num(at + 1, size); at += 1 + size; }
    if (kind === 4) return Buffer.from(buf.subarray(at, at + n));
    if (kind === 5) return buf.toString('latin1', at, at + n);
    if (kind === 6) return Buffer.from(buf.subarray(at, at + n * 2)).swap16().toString('utf16le');
    if (kind === 0xa || kind === 0xc) return Array.from({ length: n }, (_, k) => read(num(at + k * refSize, refSize), depth + 1));
    if (kind === 0xd) {
      const o = {};
      for (let k = 0; k < n; k++) o[read(num(at + k * refSize, refSize), depth + 1)] = read(num(at + (n + k) * refSize, refSize), depth + 1);
      return o;
    }
    throw new Error(`unknown object kind ${kind} in a binary property list`);
  };
  return read(first, 0);
}
