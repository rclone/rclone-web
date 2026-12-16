import assert from 'node:assert/strict'
import test from 'node:test'

const docsModule = await import(new URL('../../docs-worker/src/index.ts', import.meta.url))
const statusModule = await import(new URL('../../status-worker/src/index.ts', import.meta.url))
const openApiModule = await import(new URL('../../worker/src/openapi.ts', import.meta.url))

test('docs HTML homepage serves the asset root without an index.html redirect loop', async () => {
    const requestedPaths = []
    const assets = {
        async fetch(request) {
            const path = new URL(request.url).pathname
            requestedPaths.push(path)
            if (path === '/index.html') {
                return new Response(null, { status: 301, headers: { Location: '/' } })
            }
            if (path === '/') {
                return new Response('<!doctype html><title>Open Box Docs</title>', {
                    status: 200,
                    headers: { 'Content-Type': 'text/html; charset=utf-8' },
                })
            }
            return new Response('Not found', { status: 404 })
        },
    }

    const response = await docsModule.default.fetch(
        new Request('https://docs.open-box.space/', { headers: { Accept: 'text/html' } }),
        { ASSETS: assets }
    )

    assert.equal(response.status, 200)
    assert.equal(requestedPaths[0], '/')
    assert.match(await response.text(), /Open Box Docs/)
})

test('docs Markdown negotiation serves index.md at the root', async () => {
    const requestedPaths = []
    const assets = {
        async fetch(request) {
            const path = new URL(request.url).pathname
            requestedPaths.push(path)
            return new Response('# Open Box Docs', { status: 200 })
        },
    }

    const response = await docsModule.default.fetch(
        new Request('https://docs.open-box.space/', { headers: { Accept: 'text/markdown' } }),
        { ASSETS: assets }
    )

    assert.equal(response.status, 200)
    assert.equal(requestedPaths[0], '/index.md')
    assert.match(response.headers.get('content-type') ?? '', /text\/markdown/)
})

test('status API returns a snapshot when concurrent cache writes are rate-limited', async () => {
    const originalFetch = globalThis.fetch
    let cacheWrites = 0
    const env = {
        STATUS_CACHE: {
            async get() {
                return null
            },
            async put(_key, _value, options) {
                cacheWrites += 1
                assert.equal(options.expirationTtl, 600)
                throw new Error('429: KV writes to this key are limited to one per second')
            },
        },
        STATUS_DB: {
            prepare() {
                return {
                    bind() {
                        return this
                    },
                    async run() {
                        return { success: true }
                    },
                    async all() {
                        return { results: [] }
                    },
                }
            },
        },
        ANALYTICS: {
            writeDataPoint() {},
        },
    }

    const requestedUrls = []
    globalThis.fetch = async (input) => {
        requestedUrls.push(String(input))
        return new Response('ok', { status: 200 })
    }
    try {
        const responses = await Promise.all(
            Array.from({ length: 3 }, () =>
                statusModule.default.fetch(new Request('https://status.open-box.space/api'), env)
            )
        )

        assert.deepEqual(
            responses.map((response) => response.status),
            [200, 200, 200]
        )
        const snapshots = await Promise.all(responses.map((response) => response.json()))
        assert.ok(snapshots.every((snapshot) => snapshot.checks.length >= 5))
        assert.ok(
            requestedUrls.some(
                (url) =>
                    url === 'https://mcp.open-box.space/.well-known/oauth-protected-resource/mcp'
            )
        )
        assert.ok(requestedUrls.every((url) => url !== 'https://mcp.open-box.space/mcp'))
        assert.equal(cacheWrites, 1)
    } finally {
        globalThis.fetch = originalFetch
    }
})

test('OpenAPI describes operations/list and operations/stat as file-path metadata endpoints', () => {
    const paths = openApiModule.OPENAPI_SPEC.paths
    const list = paths['/operations/list'].post
    const stat = paths['/operations/stat'].post

    assert.equal(list.summary, 'List entries in a remote directory.')
    assert.equal(stat.summary, 'Return metadata for a file or directory.')

    for (const operation of [list, stat]) {
        const schema = operation.requestBody.content['application/json'].schema
        assert.equal(operation.requestBody.required, true)
        assert.deepEqual(schema.required, ['fs', 'remote'])
        assert.equal(schema.properties.fs.type, 'string')
        assert.equal(schema.properties.remote.type, 'string')
        assert.ok(schema.properties.fs.description)
        assert.ok(schema.properties.remote.description)
    }
})

test('backup janitor parses multiline JSON from both R2 listing responses', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { spawnSync } = await import('node:child_process')

    const root = mkdtempSync(join(tmpdir(), 'open-box-janitor-test-'))
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const curl = join(bin, 'curl')
    writeFileSync(
        curl,
        '#!/bin/sh\nprintf \'%s\\n\' \'{ "success": true, "result": [{"key":"open-box-os/20261216T000000Z/backup.tar","size":10},{"key":"open-box-os/20261215T000000Z/backup.tar","size":10}] }\'\n'
    )
    chmodSync(curl, 0o755)

    try {
        const result = spawnSync('bash', ['scripts/backup-janitor.sh'], {
            cwd: new URL('../..', import.meta.url),
            encoding: 'utf8',
            env: {
                ...process.env,
                PATH: `${bin}:${process.env.PATH}`,
                HOME: root,
                CLOUDFLARE_API_TOKEN: 'test-token',
                OPENBOX_JANITOR_LOG: join(root, 'janitor.log'),
            },
        })
        assert.equal(result.status, 0, result.stderr)
        assert.match(result.stdout, /backups_found=2/)
        assert.match(result.stdout, /dry-run:/)
    } finally {
        rmSync(root, { recursive: true, force: true })
    }
})

test('status Worker disables the unnecessary workers.dev subdomain but keeps its custom domain', async () => {
    const { readFileSync } = await import('node:fs')
    const config = JSON.parse(
        readFileSync(new URL('../../status-worker/wrangler.jsonc', import.meta.url), 'utf8')
    )

    assert.equal(config.workers_dev, false)
    assert.ok(
        config.routes.some(
            (route) => route.pattern === 'status.open-box.space' && route.custom_domain === true
        )
    )
})

test('status Worker does not consume an additional free-plan cron trigger', async () => {
    const { readFileSync } = await import('node:fs')
    const config = JSON.parse(
        readFileSync(new URL('../../status-worker/wrangler.jsonc', import.meta.url), 'utf8')
    )

    assert.equal(config.triggers?.crons, undefined)
})
