interface Env {
    STATUS_CACHE: KVNamespace
    STATUS_DB: D1Database
    ANALYTICS: AnalyticsEngineDataset
}

type ServiceCheck = {
    service: string
    state: 'operational' | 'degraded'
    ok: boolean
    httpStatus: number | null
    latencyMs: number | null
    checkedAt: string
    note: string
}

type StatusSnapshot = {
    service: string
    overall: 'operational' | 'degraded'
    checkedAt: string
    checks: ServiceCheck[]
}

const SERVICES = [
    {
        service: 'landing',
        url: 'https://open-box.space/',
        expected: [200],
        note: 'Public landing page',
    },
    {
        service: 'app',
        url: 'https://app.open-box.space/login',
        expected: [200],
        note: 'Clerk-backed application sign-in',
    },
    {
        service: 'api',
        url: 'https://api.open-box.space/healthz',
        expected: [200],
        note: 'API gateway health endpoint',
    },
    {
        service: 'mcp',
        url: 'https://mcp.open-box.space/.well-known/oauth-protected-resource/mcp',
        expected: [200],
        note: 'Public MCP protected-resource metadata endpoint',
    },
    {
        service: 'hooks',
        url: 'https://hooks.open-box.space/healthz',
        expected: [200],
        note: 'Webhook ingress health; provider handlers are not yet configured',
    },
    {
        service: 'docs',
        url: 'https://docs.open-box.space/healthz',
        expected: [200],
        note: 'Documentation service health',
    },
    {
        service: 'rc',
        url: 'https://rc.open-box.space/',
        expected: [200, 401],
        note: '401 is expected because the rclone RC endpoint requires authentication',
    },
] as const

async function checkService(
    service: (typeof SERVICES)[number],
    checkedAt: string
): Promise<ServiceCheck> {
    const started = Date.now()
    try {
        const response = await fetch(service.url, {
            method: 'GET',
            headers: { Accept: 'application/json, text/html;q=0.9, */*;q=0.8' },
            redirect: 'manual',
            signal: AbortSignal.timeout(6000),
        })
        const latencyMs = Date.now() - started
        const ok = (service.expected as readonly number[]).includes(response.status)
        return {
            service: service.service,
            state: ok ? 'operational' : 'degraded',
            ok,
            httpStatus: response.status,
            latencyMs,
            checkedAt,
            note: service.note,
        }
    } catch {
        return {
            service: service.service,
            state: 'degraded',
            ok: false,
            httpStatus: null,
            latencyMs: Date.now() - started,
            checkedAt,
            note: 'Upstream request failed or timed out.',
        }
    }
}

async function persistSnapshot(env: Env, snapshot: StatusSnapshot): Promise<void> {
    // Keep the latest request-driven snapshot available while the 90-second KV cache is warm.
    // KV write throttling is a cache failure, not a reason to fail the public status response.
    await env.STATUS_CACHE.put('latest', JSON.stringify(snapshot), { expirationTtl: 600 }).catch(
        () => undefined
    )

    const writes = snapshot.checks.map((check) =>
        env.STATUS_DB.prepare(
            'INSERT INTO status_checks (service, state, http_status, latency_ms, checked_at, note) VALUES (?, ?, ?, ?, ?, ?)'
        )
            .bind(
                check.service,
                check.state,
                check.httpStatus,
                check.latencyMs,
                check.checkedAt,
                check.note
            )
            .run()
    )
    await Promise.allSettled(writes)
    await env.STATUS_DB.prepare(
        "DELETE FROM status_checks WHERE julianday(checked_at) < julianday('now', '-30 days')"
    )
        .run()
        .catch(() => undefined)

    for (const check of snapshot.checks) {
        try {
            env.ANALYTICS.writeDataPoint({
                blobs: [check.service, check.state],
                doubles: [check.latencyMs ?? 0, check.httpStatus ?? 0],
                indexes: [check.service],
            })
        } catch {
            // Analytics is supplemental; a metrics write must not break public status.
        }
    }
}

async function collectStatus(env: Env): Promise<StatusSnapshot> {
    const checkedAt = new Date().toISOString()
    const checks = await Promise.all(SERVICES.map((service) => checkService(service, checkedAt)))
    const snapshot: StatusSnapshot = {
        service: 'open-box',
        overall: checks.every((check) => check.ok) ? 'operational' : 'degraded',
        checkedAt,
        checks,
    }
    await persistSnapshot(env, snapshot)
    return snapshot
}

let refreshInFlight: Promise<StatusSnapshot> | undefined

function refreshStatus(env: Env): Promise<StatusSnapshot> {
    if (!refreshInFlight) {
        refreshInFlight = collectStatus(env).finally(() => {
            refreshInFlight = undefined
        })
    }
    return refreshInFlight
}

async function getLatest(env: Env): Promise<StatusSnapshot> {
    const cached = await env.STATUS_CACHE.get('latest')
    if (cached) {
        try {
            return JSON.parse(cached) as StatusSnapshot
        } catch {
            // Ignore an invalid cache value and rebuild the snapshot.
        }
    }
    return refreshStatus(env)
}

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

function htmlPage(): Response {
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Open Box service status and availability.">
<link rel="canonical" href="https://status.open-box.space/">
<title>Open Box Status</title>
<style>
:root{color-scheme:light dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0b1220;color:#e8eef8}
body{max-width:960px;margin:0 auto;padding:42px 20px;line-height:1.55}
header,section{border:1px solid #334155;border-radius:16px;padding:22px;margin:16px 0;background:#111c2f}
h1{margin:0 0 6px}.muted{color:#aab8cc}.overall{font-size:1.2rem;font-weight:700}
ul{padding:0;list-style:none}li{display:flex;justify-content:space-between;gap:18px;border-top:1px solid #334155;padding:14px 0}
.state{font-weight:700}.operational{color:#34d399}.degraded{color:#fb7185}
</style>
</head>
<body>
<header><p class="muted">Open Box · Public service status</p><h1>System status</h1><p id="overall" class="overall">Loading status…</p><p id="updated" class="muted"></p></header>
<section><h2>Components</h2><ul id="checks"><li>Loading…</li></ul></section>
<script>
async function refresh(){
 const response=await fetch("/api",{headers:{Accept:"application/json"},cache:"no-store"});
 const data=await response.json();
 document.getElementById("overall").textContent=data.overall==="operational"?"All monitored services operational":"Some services need attention";
 document.getElementById("overall").className="overall "+data.overall;
 document.getElementById("updated").textContent="Last checked: "+data.checkedAt;
 document.getElementById("checks").innerHTML=data.checks.map(c=>"<li><span><strong>"+c.service+"</strong><br><small>"+c.note+"</small></span><span class='state "+c.state+"'>"+c.state+(c.httpStatus?" · HTTP "+c.httpStatus:"")+"</span></li>").join("");
}
refresh().catch(()=>{document.getElementById("overall").textContent="Status data unavailable";});
setInterval(()=>refresh().catch(()=>{}),60000);
</script>
</body>
</html>`
    return new Response(html, {
        headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'strict-origin-when-cross-origin',
        },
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
            return json({ ok: true, service: 'open-box-status-worker' })
        }

        if (url.pathname === '/' || url.pathname === '/index.html') {
            if (request.method === 'HEAD') return new Response(null, { status: 200 })
            return htmlPage()
        }

        if (url.pathname === '/api' || url.pathname === '/api/status') {
            const snapshot = await getLatest(env)
            const service = url.searchParams.get('service')
            if (!service) return json(snapshot)
            const check = snapshot.checks.find((item) => item.service === service)
            return check ? json(check) : json({ error: 'unknown_service', service }, 404)
        }

        if (url.pathname === '/api/history') {
            const rawLimit = Number(url.searchParams.get('limit') || '50')
            const limit = Number.isFinite(rawLimit)
                ? Math.min(200, Math.max(1, Math.floor(rawLimit)))
                : 50
            const service = url.searchParams.get('service')
            const query = service
                ? env.STATUS_DB.prepare(
                      'SELECT service, state, http_status, latency_ms, checked_at, note FROM status_checks WHERE service = ? ORDER BY id DESC LIMIT ?'
                  ).bind(service, limit)
                : env.STATUS_DB.prepare(
                      'SELECT service, state, http_status, latency_ms, checked_at, note FROM status_checks ORDER BY id DESC LIMIT ?'
                  ).bind(limit)
            const result = await query.all()
            return json({ results: result.results ?? [] })
        }

        return json({ error: 'not_found' }, 404)
    },

    async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
        await refreshStatus(env)
    },
}
