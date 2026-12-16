function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body, null, 2), {
        status,
        headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    })
}

export default {
    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url)
        if (
            url.pathname === '/healthz' &&
            (request.method === 'GET' || request.method === 'HEAD')
        ) {
            return json({
                ok: true,
                service: 'open-box-hooks-worker',
                ingress: 'ready',
                configuredProviders: [],
            })
        }

        if (url.pathname === '/' && request.method === 'GET') {
            return json({
                service: 'Open Box webhook ingress',
                status: 'ready',
                configuredProviders: [],
                note: 'No provider webhook handlers are enabled. Requests are not accepted until a provider-specific signature verifier and secret are configured.',
            })
        }

        if (url.pathname.startsWith('/webhooks/') || url.pathname.startsWith('/hooks/')) {
            return json(
                {
                    error: 'provider_not_configured',
                    message: 'This webhook provider has not been configured.',
                },
                503
            )
        }

        return json({ error: 'not_found' }, 404)
    },
}
