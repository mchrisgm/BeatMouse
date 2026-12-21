const crypto = require('crypto');
const jwt = require('jsonwebtoken');

// Verifies a Google or Apple ID token against the provider's published signing keys.
function createVerifier({ jwksUrl, issuer, fetchImpl = fetch }) {
  let keys = new Map();
  let fetchedAt = 0;

  async function refresh() {
    const res = await fetchImpl(jwksUrl);
    if (!res.ok) throw new Error(`could not load signing keys (${res.status})`);
    keys = new Map((await res.json()).keys.map((jwk) => [jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })]));
    fetchedAt = Date.now();
  }

  return async function verify(token, { audience, nonce }) {
    const header = jwt.decode(token, { complete: true })?.header;
    if (!header || !header.kid) throw new Error('malformed ID token');
    // Providers rotate keys, so an unknown key id means fetch again (at most once a minute).
    if (!keys.has(header.kid) && Date.now() - fetchedAt > 60 * 1000) await refresh();
    const key = keys.get(header.kid);
    if (!key) throw new Error('unknown signing key');
    const claims = jwt.verify(token, key, { algorithms: ['RS256'], issuer, audience });
    if (nonce && claims.nonce !== nonce) throw new Error('nonce mismatch');
    return claims;
  };
}

module.exports = { createVerifier };
