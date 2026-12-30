import { decode, encode } from 'cbor-x';
import { Binary } from 'eqty-core';
import type { StateDump } from '../types/OwnableRuntime.js';

export function encodeStateDump(state: StateDump): string {
  return new Binary(encode(state)).hex;
}

export function decodeStateDump(state: string): StateDump {
  return decode(Uint8Array.from(Binary.fromHex(state)));
}
