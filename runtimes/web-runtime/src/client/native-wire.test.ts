// The bytes in which soundor:native values cross to the Rust controller and
// back. The Rust SDK reads and writes the same format, so the expected bytes
// are written out here rather than made with the encoder.

import { describe, expect, it } from 'vitest';

import type { WebNativeNumeric, WebNativeType } from './manifest';
import { decodeNative, decodeNativeEvent, encodeNative } from './native-wire';

const buffer = (element: WebNativeNumeric): WebNativeType => ({
  kind: 'buffer',
  element,
});
const uint8: WebNativeType = { kind: 'primitive', name: 'uint8' };

describe('soundor:native buffers', () => {
  it.each([
    ['uint8', new Uint8Array([1, 255]), [2, 0, 0, 0, 1, 255]],
    ['int16', new Int16Array([258, -2]), [2, 0, 0, 0, 2, 1, 254, 255]],
    [
      'float32',
      new Float32Array([1, -0.5]),
      [2, 0, 0, 0, 0, 0, 128, 63, 0, 0, 0, 191],
    ],
    [
      'uint64',
      new BigUint64Array([0x0102030405060708n]),
      [1, 0, 0, 0, 8, 7, 6, 5, 4, 3, 2, 1],
    ],
  ] as const)('%s: a count, then the elements', (element, value, bytes) => {
    const type = buffer(element);
    expect([...encodeNative([value], [type], [])]).toEqual(bytes);
    expect(decodeNative(Uint8Array.from(bytes), type, [])).toStrictEqual(value);
  });

  it.each([
    ['int8', new Int8Array([-128, 0, 127])],
    ['uint8', new Uint8Array([0, 1, 255])],
    ['int16', new Int16Array([-32768, 0, 32767])],
    ['uint16', new Uint16Array([0, 1, 65535])],
    ['int32', new Int32Array([-2147483648, 0, 2147483647])],
    ['uint32', new Uint32Array([0, 1, 4294967295])],
    ['int64', new BigInt64Array([-(2n ** 63n), 0n, 2n ** 63n - 1n])],
    ['uint64', new BigUint64Array([0n, 1n, 2n ** 64n - 1n])],
    ['float32', new Float32Array([-0, 0.1, NaN, Infinity])],
    ['float64', new Float64Array([-0, 0.1, NaN, -Infinity])],
  ] as const)('%s: comes back as it was sent', (element, value) => {
    const type = buffer(element);
    const bytes = encodeNative([value], [type], []);
    expect(decodeNative(bytes, type, [])).toStrictEqual(value);
  });

  it('sends only the elements a view shows', () => {
    const view = new Int16Array([1, 2, 3, 4]).subarray(1, 3);
    expect([...encodeNative([view], [buffer('int16')], [])]).toEqual([
      2, 0, 0, 0, 2, 0, 3, 0,
    ]);
  });

  it('reads each value from where the one before it ended', () => {
    const fields = [
      { name: 'none', type: buffer('float64') },
      { name: 'flag', type: uint8 },
      // Not aligned: 9 bytes come before its elements.
      { name: 'curve', type: buffer('float64') },
      { name: 'data', type: buffer('uint8') },
      { name: 'last', type: uint8 },
    ];
    const value = {
      none: new Float64Array(),
      flag: 7,
      curve: new Float64Array([0.5, -2]),
      data: new Uint8Array([1, 2, 3]),
      last: 9,
    };
    const bytes = encodeNative(
      Object.values(value),
      fields.map((field) => field.type),
      [],
    );
    expect(decodeNativeEvent(bytes, fields, [])).toStrictEqual(value);
  });

  it('gives a result memory of its own', () => {
    // As the controller's bytes are: a part of the module's memory.
    const memory = new Uint8Array([99, 2, 0, 0, 0, 1, 2, 99]);
    const result = decodeNative(memory.subarray(1, 7), buffer('uint8'), []);
    memory.fill(0);
    expect(result).toStrictEqual(new Uint8Array([1, 2]));
    expect((result as Uint8Array).buffer.byteLength).toBe(2);
  });

  it('refuses a buffer with fewer elements than its count', () => {
    // The two bytes missing are there in memory, after the value's end.
    const memory = new Uint8Array([2, 0, 0, 0, 1, 0, 2, 0]);
    expect(() =>
      decodeNative(memory.subarray(0, 6), buffer('int16'), []),
    ).toThrow('Truncated Rust controller value');
    expect(() =>
      decodeNative(memory.subarray(0, 5), buffer('uint8'), []),
    ).toThrow('Invalid Rust controller value count');
  });
});
