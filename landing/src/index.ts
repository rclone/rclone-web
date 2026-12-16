interface Env {
    ASSETS: Fetcher
}

const API_CATALOG = {
    linkset: [
        {
            anchor: 'https://api.open-box.space',
            'service-desc': [
                {
                    href: 'https://api.open-box.space/openapi.json',
                    type: 'application/vnd.oai.openapi+json',
                },
            ],
            'service-doc': [
                {
                    href: 'https://docs.open-box.space/api.md',
                    type: 'text/markdown',
                },
            ],
            status: [
                {
                    href: 'https://status.open-box.space/api',
                    type: 'application/json',
                },
            ],
        },
    ],
}

const LINK_HEADER = [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '<https://api.open-box.space/openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
    '<https://docs.open-box.space/>; rel="service-doc"; type="text/html"',
    '<https://docs.open-box.space/llms.txt>; rel="describedby"; type="text/plain"',
].join(', ')

function acceptsMarkdown(value: string | null): boolean {
    if (!value) return false
    return value.split(',').some((part) => {
        const [mediaType, ...parameters] = part.trim().split(';')
        if (mediaType.trim().toLowerCase() !== 'text/markdown') return false
        const quality = parameters
            .map((parameter) => parameter.trim())
            .find((parameter) => parameter.startsWith('q='))
        return !quality || Number(quality.slice(2)) > 0
    })
}

function withHeaders(response: Response, values: Record<string, string>): Response {
    const headers = new Headers(response.headers)
    for (const [key, value] of Object.entries(values)) headers.set(key, value)
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    })
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const url = new URL(request.url)
        if (request.method !== 'GET' && request.method !== 'HEAD') {
            return new Response('Method Not Allowed', {
                status: 405,
                headers: { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' },
            })
        }

        if (url.pathname === '/.well-known/api-catalog') {
            return new Response(JSON.stringify(API_CATALOG, null, 2), {
                status: 200,
                headers: {
                    'Content-Type': 'application/linkset+json; charset=utf-8',
                    'Cache-Control': 'public, max-age=3600',
                    'X-Content-Type-Options': 'nosniff',
                },
            })
        }

        if (url.pathname === '/' && acceptsMarkdown(request.headers.get('Accept'))) {
            const markdownUrl = new URL('/index.md', url.origin)
            const asset = await env.ASSETS.fetch(
                new Request(markdownUrl, { method: request.method })
            )
            return withHeaders(asset, {
                'Content-Type': 'text/markdown; charset=utf-8',
                'Cache-Control': 'public, max-age=300',
                Vary: 'Accept',
                Link: LINK_HEADER,
            })
        }

        const asset = await env.ASSETS.fetch(request)
        if (url.pathname === '/') {
            return withHeaders(asset, {
                Vary: 'Accept',
                Link: LINK_HEADER,
                'Cache-Control': 'public, max-age=300',
            })
        }

        if (url.pathname === '/robots.txt') {
            return withHeaders(asset, {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'public, max-age=3600',
            })
        }

        if (url.pathname === '/sitemap.xml') {
            return withHeaders(asset, {
                'Content-Type': 'application/xml; charset=utf-8',
                'Cache-Control': 'public, max-age=3600',
            })
        }

        return withHeaders(asset, {})
    },
}
