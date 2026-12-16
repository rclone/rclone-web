import { OPENAPI_SPEC } from './openapi'

type Env = {
    RC_ORIGIN?: string
    RC_USER: string
    RC_PASS: string
    CLERK_ALLOWED_USER_IDS?: string
    CLERK_READER_USER_IDS?: string
}

const ADMIN_ONLY_PATHS = /^\/(config\/(dump|delete|setpath)|core\/command|operations\/purge)$/

const READ_PREFIXES = [
    '/core/version',
    '/core/stats',
    '/core/transferred',
    '/core/disks',
    '/config/listremotes',
    '/config/providers',
    '/config/get',
    '/operations/list',
    '/operations/stat',
    '/mount/listmounts',
    '/serve/list',
]

function parseIdList(value: string | undefined): string[] {
    return (value || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
}

const CLERK_ISS = 'https://clerk.open-box.space'
const JWKS_URL = `${CLERK_ISS}/.well-known/jwks.json`
const ALLOWED_ORIGINS = [
    'https://app.open-box.space',
    'http://127.0.0.1:4173',
    'http://localhost:4173',
    'http://127.0.0.1:5173',
    'http://localhost:5173',
]

let jwksCache: { keys: JsonWebKey[]; expiresAt: number } | null = null

function base64UrlToBytes(value: string): Uint8Array {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
}

function decodeJsonSegment(segment: string): Record<string, unknown> {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(segment))) as Record<
        string,
        unknown
    >
}

async function getJwksKeys(): Promise<JsonWebKey[]> {
    if (jwksCache && jwksCache.expiresAt > Date.now()) {
        return jwksCache.keys
    }
    const res = await fetch(JWKS_URL)
    if (!res.ok) {
        throw new Error('jwks fetch failed')
    }
    const data = (await res.json()) as { keys: JsonWebKey[] }
    jwksCache = { keys: data.keys, expiresAt: Date.now() + 600_000 }
    return data.keys
}

async function verifyClerkToken(token: string): Promise<Record<string, unknown> | null> {
    const parts = token.split('.')
    if (parts.length !== 3) {
        return null
    }

    const header = decodeJsonSegment(parts[0])
    const payload = decodeJsonSegment(parts[1])
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') {
        return null
    }

    const keys = await getJwksKeys()
    const jwk = keys.find((k) => k.kid === header.kid)
    if (!jwk) {
        return null
    }

    const key = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify']
    )
    const verified = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        key,
        base64UrlToBytes(parts[2]) as BufferSource,
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    )
    if (!verified) {
        return null
    }

    const now = Math.floor(Date.now() / 1000)
    if (typeof payload.exp !== 'number' || payload.exp <= now) {
        return null
    }
    if (typeof payload.nbf === 'number' && payload.nbf > now) {
        return null
    }
    if (payload.iss !== CLERK_ISS) {
        return null
    }
    if (typeof payload.azp === 'string' && !ALLOWED_ORIGINS.includes(payload.azp)) {
        return null
    }

    return payload
}

function corsHeaders(origin: string | null): Record<string, string> {
    if (!origin || !ALLOWED_ORIGINS.includes(origin)) {
        return {}
    }
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers':
            'Authorization, Content-Type, Depth, Destination, If, Lock-Token, Overwrite, Prefer, TimeOut, Translate',
        'Access-Control-Max-Age': '86400',
        Vary: 'Origin',
    }
}

function jsonError(status: number, error: string, origin: string | null): Response {
    return new Response(JSON.stringify({ error }), {
        status,
        headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
    })
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const origin = request.headers.get('Origin')
        const url = new URL(request.url)

        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: corsHeaders(origin) })
        }

        if (url.pathname === '/openapi.json') {
            return new Response(JSON.stringify(OPENAPI_SPEC), {
                headers: {
                    'Content-Type': 'application/vnd.oai.openapi+json;version=3.1.0',
                    'Cache-Control': 'public, max-age=3600',
                    'X-Content-Type-Options': 'nosniff',
                    ...corsHeaders(origin),
                },
            })
        }

        if (url.pathname === '/healthz') {
            return new Response(JSON.stringify({ ok: true, service: 'open-box-api-worker' }), {
                headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
            })
        }

        const auth = request.headers.get('Authorization')
        const token = auth?.startsWith('Bearer ') ? auth.slice('Bearer '.length) : null
        if (!token) {
            return jsonError(401, 'unauthorized', origin)
        }

        let payload: Record<string, unknown> | null = null
        try {
            payload = await verifyClerkToken(token)
        } catch {
            payload = null
        }
        if (!payload) {
            return jsonError(401, 'invalid_token', origin)
        }

        const sub = String(payload.sub ?? '')
        const orgRole = typeof payload.org_role === 'string' ? payload.org_role : null
        const isAdmin =
            parseIdList(env.CLERK_ALLOWED_USER_IDS).includes(sub) ||
            orgRole === 'admin' ||
            orgRole === 'org:admin'
        const isReader =
            !isAdmin &&
            (parseIdList(env.CLERK_READER_USER_IDS).includes(sub) ||
                (orgRole?.includes('read') ?? false))

        if (!isAdmin && !orgRole && !isReader) {
            return jsonError(403, 'forbidden', origin)
        }

        const normalizedPath = url.pathname.replace(/\/+$/, '') || '/'
        if (isReader) {
            const readable = READ_PREFIXES.some(
                (prefix) => normalizedPath === prefix || normalizedPath.startsWith(`${prefix}/`)
            )
            if (!readable) {
                return jsonError(403, 'forbidden', origin)
            }
        } else if (!isAdmin && ADMIN_ONLY_PATHS.test(normalizedPath)) {
            return jsonError(403, 'forbidden', origin)
        }

        const rcOrigin = env.RC_ORIGIN || 'https://rc.open-box.space'
        const target = new URL(rcOrigin)
        target.pathname = url.pathname
        target.search = url.search
        if (target.origin !== new URL(rcOrigin).origin) {
            return jsonError(400, 'bad_request', origin)
        }
        const headers = new Headers()
        const contentType = request.headers.get('Content-Type')
        if (contentType) {
            headers.set('Content-Type', contentType)
        }
        headers.set('Authorization', `Basic ${btoa(`${env.RC_USER}:${env.RC_PASS}`)}`)

        const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
        const upstream = await fetch(target, {
            method: request.method,
            headers,
            body: hasBody ? await request.arrayBuffer() : undefined,
            redirect: 'manual',
        })

        const resHeaders = new Headers(corsHeaders(origin))
        const upstreamType = upstream.headers.get('Content-Type')
        if (upstreamType) {
            resHeaders.set('Content-Type', upstreamType)
        }
        const cacheControl = upstream.headers.get('Cache-Control')
        if (cacheControl) {
            resHeaders.set('Cache-Control', cacheControl)
        }

        return new Response(upstream.body, { status: upstream.status, headers: resHeaders })
    },
}
