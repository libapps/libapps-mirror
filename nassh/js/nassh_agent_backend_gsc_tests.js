// Copyright 2026 The ChromiumOS Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

/**
 * @fileoverview Test suite for the Google Smart Card SSH agent backend.
 */

import {concatTyped} from './lib_array.js';
import {decodeAsn1EcdsaSignature} from './nassh_agent_backend_gsc.js';
import {encodeAsWireMpint} from './nassh_agent_message_types.js';

/**
 * Encode a length in ASN.1 DER format.
 *
 * @param {number} length
 * @return {!Uint8Array}
 */
function encodeDerLength(length) {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  if (length < 0x100) {
    return new Uint8Array([0x81, length]);
  }
  return new Uint8Array([0x82, length >> 8, length & 0xff]);
}

/**
 * Encode a positive unsigned big-endian integer as an ASN.1 DER INTEGER.
 *
 * @param {!Uint8Array} bytes
 * @return {!Uint8Array}
 */
function encodeDerInteger(bytes) {
  let pos = 0;
  while (pos < bytes.length && bytes[pos] === 0) {
    ++pos;
  }
  let value = bytes.subarray(pos);
  if (value.length === 0) {
    value = new Uint8Array([0]);
  } else if (value[0] & 0x80) {
    value = concatTyped(new Uint8Array([0]), value);
  }
  return concatTyped(
      new Uint8Array([0x02]),
      encodeDerLength(value.length),
      value,
  );
}

/**
 * Encode ECDSA signature components (r, s) as an ASN.1 DER SEQUENCE.
 *
 * @param {!Uint8Array} r
 * @param {!Uint8Array} s
 * @return {!Uint8Array}
 */
function encodeDerEcdsaSignature(r, s) {
  const body = concatTyped(encodeDerInteger(r), encodeDerInteger(s));
  return concatTyped(
      new Uint8Array([0x30]),
      encodeDerLength(body.length),
      body,
  );
}

/**
 * Create a deterministic byte sequence of the given length.
 *
 * @param {number} length
 * @param {number} firstByte
 * @param {number=} stepOffset
 * @return {!Uint8Array}
 */
function makeComponent(length, firstByte, stepOffset = 1) {
  const bytes = new Uint8Array(length);
  bytes[0] = firstByte;
  for (let i = 1; i < length; ++i) {
    bytes[i] = (i + stepOffset) & 0xff;
  }
  return bytes;
}

it('decodeAsn1EcdsaSignature-p256', () => {
  const rHigh = makeComponent(32, 0x8a, 1);
  const rNormal = makeComponent(32, 0x7f, 10);
  const rShort = makeComponent(32, 0x00, 20);
  rShort[1] = 0x12;
  const rTwoLeadingZerosHigh = makeComponent(32, 0x00, 30);
  rTwoLeadingZerosHigh[1] = 0x00;
  rTwoLeadingZerosHigh[2] = 0x85;

  const sHigh = makeComponent(32, 0xfe, 40);
  const sNormal = makeComponent(32, 0x3c, 50);
  const sShort = makeComponent(32, 0x00, 60);
  sShort[1] = 0x44;
  const sTiny = new Uint8Array(32);
  sTiny[31] = 0x01;

  const cases = [
    {label: 'r=33, s=32 (high bit on r only)', r: rHigh, s: sNormal},
    {label: 'r=32, s=33 (high bit on s only)', r: rNormal, s: sHigh},
    {label: 'r=33, s=33 (high bit on both)', r: rHigh, s: sHigh},
    {label: 'r=32, s=32 (no sign padding)', r: rNormal, s: sNormal},
    {label: 'r=31, s=32 (leading zero on r)', r: rShort, s: sNormal},
    {label: 'r=32, s=31 (leading zero on s)', r: rNormal, s: sShort},
    {label: 'r=33, s=31 (equal total length 64)', r: rHigh, s: sShort},
    {label: 'r=31, s=33 (equal total length 64)', r: rShort, s: sHigh},
    {label: 'r=31 (0x00,0x85..), s=1', r: rTwoLeadingZerosHigh, s: sTiny},
  ];

  for (const {label, r, s} of cases) {
    const der = encodeDerEcdsaSignature(r, s);
    const raw = decodeAsn1EcdsaSignature(der, 32);
    const expected = concatTyped(r, s);
    assert.deepStrictEqual(Array.from(raw), Array.from(expected), label);

    // Verify splitting raw in half yields exact SSH mpint encodings.
    assert.deepStrictEqual(
        Array.from(encodeAsWireMpint(raw.subarray(0, 32))),
        Array.from(encodeAsWireMpint(r)),
        `${label}: r mpint`,
    );
    assert.deepStrictEqual(
        Array.from(encodeAsWireMpint(raw.subarray(32))),
        Array.from(encodeAsWireMpint(s)),
        `${label}: s mpint`,
    );
  }
});

it('decodeAsn1EcdsaSignature-p384-and-p521', () => {
  // P-384 (48-byte components): r=49 bytes, s=48 bytes.
  const r384High = makeComponent(48, 0x91, 3);
  const s384Normal = makeComponent(48, 0x22, 7);
  assert.deepStrictEqual(
      Array.from(decodeAsn1EcdsaSignature(
          encodeDerEcdsaSignature(r384High, s384Normal), 48)),
      Array.from(concatTyped(r384High, s384Normal)),
      'P-384 r=49, s=48',
  );

  // P-384: r=47 bytes (leading zero), s=49 bytes (MSB=1).
  const r384Short = makeComponent(48, 0x00, 11);
  r384Short[1] = 0x55;
  const s384High = makeComponent(48, 0xc0, 13);
  assert.deepStrictEqual(
      Array.from(decodeAsn1EcdsaSignature(
          encodeDerEcdsaSignature(r384Short, s384High), 48)),
      Array.from(concatTyped(r384Short, s384High)),
      'P-384 r=47, s=49',
  );

  // P-521 (66-byte components; DER SEQUENCE uses long-form length >= 128).
  const r521 = makeComponent(66, 0x01, 17);
  const s521Short = makeComponent(66, 0x00, 19);
  s521Short[1] = 0x7a;
  assert.deepStrictEqual(
      Array.from(decodeAsn1EcdsaSignature(
          encodeDerEcdsaSignature(r521, s521Short), 66)),
      Array.from(concatTyped(r521, s521Short)),
      'P-521 r=66, s=65',
  );
});

it('decodeAsn1EcdsaSignature-subarray', () => {
  const r = makeComponent(32, 0x99, 5);
  const s = makeComponent(32, 0x42, 9);
  const der = encodeDerEcdsaSignature(r, s);
  const wrapped = concatTyped(
      new Uint8Array([0x7c, 0x49, 0x82, der.length]),
      der,
      new Uint8Array([0x90, 0x00]),
  );
  const view = wrapped.subarray(4, 4 + der.length);
  assert.deepStrictEqual(
      Array.from(decodeAsn1EcdsaSignature(view, 32)),
      Array.from(concatTyped(r, s)),
      'subarray with non-zero byteOffset',
  );
});

it('decodeAsn1EcdsaSignature-webcrypto-p256', async () => {
  const keyPair = /** @type {!webCrypto.CryptoKeyPair} */ (
      await globalThis.crypto.subtle.generateKey(
          {name: 'ECDSA', namedCurve: 'P-256'},
          false,
          ['sign', 'verify'],
      ));
  const message = new TextEncoder().encode('b/598678005 test message');

  let seenR33S32 = false;
  for (let i = 0; i < 64 && !seenR33S32; ++i) {
    const rawSig = new Uint8Array(await globalThis.crypto.subtle.sign(
        {name: 'ECDSA', hash: 'SHA-256'},
        keyPair.privateKey,
        message,
    ));
    const r = rawSig.subarray(0, 32);
    const s = rawSig.subarray(32);
    const der = encodeDerEcdsaSignature(r, s);
    const decoded = decodeAsn1EcdsaSignature(der, 32);

    assert.deepStrictEqual(Array.from(decoded), Array.from(rawSig));
    assert.isTrue(await globalThis.crypto.subtle.verify(
        {name: 'ECDSA', hash: 'SHA-256'},
        keyPair.publicKey,
        decoded,
        message,
    ));

    if ((r[0] & 0x80) !== 0 && (s[0] & 0x80) === 0 && s[0] !== 0) {
      seenR33S32 = true;
    }
  }
  assert.isTrue(
      seenR33S32, 'observed a signature with 33-byte r and 32-byte s');
});

it('decodeAsn1EcdsaSignature-errors', () => {
  assert.throws(
      () => decodeAsn1EcdsaSignature(new Uint8Array([]), 32),
      /Failed to parse/,
  );
  assert.throws(
      () => decodeAsn1EcdsaSignature(new Uint8Array([0x30, 0x10, 0x02]), 32),
      /Failed to parse/,
  );
  // Single INTEGER instead of SEQUENCE.
  assert.throws(
      () => decodeAsn1EcdsaSignature(new Uint8Array([0x02, 0x01, 0x01]), 32),
      /Invalid ASN\.1 ECDSA signature structure/,
  );
  // SEQUENCE with only 1 INTEGER.
  assert.throws(
      () => decodeAsn1EcdsaSignature(
          new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x01]), 32),
      /Invalid ASN\.1 ECDSA signature structure/,
  );
  // SEQUENCE containing nested SEQUENCEs instead of INTEGERs.
  assert.throws(
      () => decodeAsn1EcdsaSignature(
          new Uint8Array([0x30, 0x04, 0x30, 0x00, 0x30, 0x00]), 32),
      /Invalid ASN\.1 ECDSA signature component/,
  );
  // Component larger than curve byte length (33 non-zero bytes for P-256).
  const oversized = makeComponent(33, 0x01, 1);
  const normal = makeComponent(32, 0x01, 1);
  assert.throws(
      () => decodeAsn1EcdsaSignature(
          encodeDerEcdsaSignature(oversized, normal), 32),
      /exceeds 32 bytes/,
  );
});
