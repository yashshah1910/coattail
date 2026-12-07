import { Buffer } from "buffer";
import { PublicKey } from "@solana/web3.js";

/** Little-endian borsh writer for the handful of types Coattail uses. */
export class Writer {
  private parts: Uint8Array[] = [];

  bytes(b: Uint8Array | readonly number[]): this {
    this.parts.push(Uint8Array.from(b));
    return this;
  }
  u8(v: number): this {
    return this.bytes([v & 0xff]);
  }
  bool(v: boolean): this {
    return this.u8(v ? 1 : 0);
  }
  u16(v: number): this {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, true);
    return this.bytes(b);
  }
  u32(v: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    return this.bytes(b);
  }
  u64(v: bigint | number): this {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(v), true);
    return this.bytes(b);
  }
  i64(v: bigint | number): this {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, BigInt(v), true);
    return this.bytes(b);
  }
  pubkey(k: PublicKey): this {
    return this.bytes(k.toBytes());
  }
  toBuffer(): Buffer {
    return Buffer.concat(this.parts);
  }
}

/** Little-endian borsh reader. Throws on out-of-bounds reads. */
export class Reader {
  private view: DataView;
  offset = 0;

  constructor(private data: Uint8Array) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }
  private need(n: number) {
    if (this.offset + n > this.data.length) throw new Error("Account data is shorter than expected");
  }
  skip(n: number): this {
    this.need(n);
    this.offset += n;
    return this;
  }
  u8(): number {
    this.need(1);
    return this.view.getUint8(this.offset++);
  }
  bool(): boolean {
    return this.u8() !== 0;
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }
  u64(): bigint {
    this.need(8);
    const v = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return v;
  }
  i64(): bigint {
    this.need(8);
    const v = this.view.getBigInt64(this.offset, true);
    this.offset += 8;
    return v;
  }
  u128(): bigint {
    const lo = this.u64();
    const hi = this.u64();
    return (hi << 64n) | lo;
  }
  pubkey(): PublicKey {
    this.need(32);
    const k = new PublicKey(this.data.subarray(this.offset, this.offset + 32));
    this.offset += 32;
    return k;
  }
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
