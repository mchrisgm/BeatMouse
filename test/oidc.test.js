const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { createVerifier } = require('../server/oidc');

test('ID tokens are checked against the published keys, issuer, audience and nonce', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  let fetches = 0;
  const verify = createVerifier({ jwksUrl: 'https://keys', issuer: 'https://appleid.apple.com', fetchImpl: async () => {
    fetches++;
    return Response.json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] });
  } });
  const sign = (claims, key = privateKey, kid = 'k1') => jwt.sign(claims, key, { algorithm: 'RS256', keyid: kid, issuer: 'https://appleid.apple.com', audience: 'app', subject: 's1' });

  assert.equal((await verify(sign({ nonce: 'n' }), { audience: 'app', nonce: 'n' })).sub, 's1');
  await assert.rejects(verify(sign({ nonce: 'x' }), { audience: 'app', nonce: 'n' }), /nonce/);
  await assert.rejects(verify(sign({ nonce: 'n' }), { audience: 'web', nonce: 'n' }), /audience/);
  await assert.rejects(verify(sign({ nonce: 'n' }, other), { audience: 'app', nonce: 'n' }), /signature/);
  await assert.rejects(verify(jwt.sign({ nonce: 'n' }, 'secret', { keyid: 'k1' }), { audience: 'app', nonce: 'n' }), /invalid algorithm/);
  await assert.rejects(verify(sign({}, privateKey, 'k2'), { audience: 'app' }), /unknown signing key/);
  assert.equal(fetches, 1);
});
