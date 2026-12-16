import { createPublicKey, webcrypto } from 'node:crypto'

const jwksUrl = process.env.CLERK_JWKS_URL || 'https://clerk.open-box.space/.well-known/jwks.json'

const response = await fetch(jwksUrl, { signal: AbortSignal.timeout(15000) })
if (!response.ok) {
    throw new Error('Clerk JWKS request failed with HTTP ' + response.status)
}

const jwks = await response.json()
const keys = Array.isArray(jwks.keys) ? jwks.keys : []
if (keys.length === 0) {
    throw new Error('Clerk JWKS did not contain any signing keys')
}

let has3072BitKey = false
for (const jwk of keys) {
    if (jwk.kty !== 'RSA' || (jwk.alg && jwk.alg !== 'RS256') || !jwk.n || !jwk.kid) {
        continue
    }

    const publicKey = createPublicKey({ key: jwk, format: 'jwk' })
    const modulusBits = publicKey.asymmetricKeyDetails?.modulusLength ?? 0
    await webcrypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
    )

    console.log(
        JSON.stringify({
            kid: jwk.kid,
            alg: jwk.alg || 'RS256',
            modulusCharacters: jwk.n.length,
            modulusBits,
            webCryptoImport: 'pass',
        })
    )

    if (modulusBits >= 3072) has3072BitKey = true
}

if (!has3072BitKey) {
    throw new Error('No 3072-bit or larger RSA signing key was found in Clerk JWKS')
}

console.log('Clerk JWKS verification passed: at least one 3072-bit RSA key imports successfully.')
