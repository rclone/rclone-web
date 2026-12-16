interface Env {
    ASSETS: Fetcher
}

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
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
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

        if (url.pathname === '/healthz') {
            return Response.json({ ok: true, service: 'open-box-docs-worker' })
        }

        const aliases: Record<string, string> = {
            '/api': '/api.md',
            '/getting-started': '/getting-started.md',
        }
        const isMarkdownRequest = acceptsMarkdown(request.headers.get('Accept'))
        const assetPath =
            url.pathname === '/' && isMarkdownRequest
                ? '/index.md'
                : aliases[url.pathname] || url.pathname
        const asset =
            url.pathname === '/' && !isMarkdownRequest
                ? await env.ASSETS.fetch(request)
                : await env.ASSETS.fetch(
                      new Request(new URL(assetPath, url.origin), {
                          method: request.method,
                          headers: request.headers,
                      })
                  )

        const headers: Record<string, string> = {}
        if (assetPath.endsWith('.md') || assetPath === '/llms.txt') {
            headers['Content-Type'] = assetPath.endsWith('.md')
                ? 'text/markdown; charset=utf-8'
                : 'text/plain; charset=utf-8'
        }
        if (
            url.pathname === '/' ||
            url.pathname === '/api' ||
            url.pathname === '/getting-started'
        ) {
            headers.Vary = 'Accept'
        }
        if (url.pathname === '/robots.txt') headers['Content-Type'] = 'text/plain; charset=utf-8'
        if (url.pathname === '/sitemap.xml')
            headers['Content-Type'] = 'application/xml; charset=utf-8'
        return withHeaders(asset, headers)
    },
}
