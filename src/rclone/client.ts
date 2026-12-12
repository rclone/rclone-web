import { RcloneTranslationError, translate } from 'rclone-i18n'
import createRCDClient, {
    type AsyncJobResponse,
    type RCDArgs,
    type RCDAsyncPath,
    type RCDData,
    type RCDPath,
} from 'rclone-sdk'
import { clearAuthSession, useStore } from '@/lib/store'

const TRANSLATABLE_PATHS = new Set(['/config/providers', '/options/info'])

let isRedirectingToLogin = false

class RcloneError extends Error {
    readonly isAuthFailure: boolean
    readonly status?: number

    constructor(message: string, status?: number) {
        super(message)
        this.isAuthFailure = status === 401 || status === 403
        this.status = status
    }
}

function throwRcloneError(message: string, status?: number, redirectOnAuthFailure = false): never {
    const error = new RcloneError(message, status)

    if (redirectOnAuthFailure && error.isAuthFailure) {
        redirectToLogin()
    }

    throw error
}

function redirectToLogin() {
    if (isRedirectingToLogin) {
        return
    }

    isRedirectingToLogin = true
    clearAuthSession()

    if (window.location.pathname === '/login') {
        const searchParams = new URLSearchParams(window.location.search)
        searchParams.set('reason', 'auth')
        const search = searchParams.toString()
        window.history.replaceState(
            window.history.state,
            '',
            search ? `${window.location.pathname}?${search}` : window.location.pathname
        )
        return
    }

    window.location.replace('/login?reason=auth')
}

export const clerkApiUrl = import.meta.env.VITE_API_URL?.replace(/\/+$/, '')
export const clerkMode = Boolean(clerkApiUrl && import.meta.env.VITE_CLERK_PUBLISHABLE_KEY)

let clerkTokenGetter: (() => Promise<string | null>) | null = null

export function setClerkTokenGetter(getter: (() => Promise<string | null>) | null) {
    clerkTokenGetter = getter
}

export async function getClerkToken(): Promise<string | null> {
    if (clerkTokenGetter) {
        return clerkTokenGetter()
    }

    const clerk = (
        window as unknown as {
            Clerk?: {
                loaded?: boolean
                session?: { getToken?: () => Promise<string | null> }
            }
        }
    ).Clerk
    if (!clerk) {
        return null
    }
    const started = Date.now()
    while (!clerk.loaded && Date.now() - started < 5000) {
        await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return (await clerk.session?.getToken?.()) ?? null
}

function resolveAuth({ url, user, pass }: { url: string; user: string; pass: string }) {
    if (clerkMode && clerkApiUrl) {
        return { url: clerkApiUrl, user: '', pass: '' }
    }

    const normalizedUrl = url.trim().replace(/\/+$/, '')
    const normalizedUser = user.trim()

    if (!normalizedUrl) {
        throwRcloneError('Rclone RC URL is required.')
    }

    if (Boolean(normalizedUser) !== Boolean(pass)) {
        throwRcloneError('User and password must both be provided.')
    }

    return { url: normalizedUrl, user: normalizedUser, pass }
}

function createClient({ url, user, pass }: { url: string; user: string; pass: string }) {
    if (clerkMode) {
        return createRCDClient({
            baseUrl: url,
            fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
                const token = await getClerkToken()
                const request = input instanceof Request ? input : new Request(input, init)
                if (!token) {
                    return fetch(request)
                }
                const headers = new Headers(request.headers)
                headers.set('Authorization', `Bearer ${token}`)
                return fetch(new Request(request, { headers }))
            },
        } as Parameters<typeof createRCDClient>[0])
    }

    return createRCDClient({
        baseUrl: url,
        headers: user && pass ? { Authorization: `Basic ${btoa(`${user}:${pass}`)}` } : undefined,
    })
}

function stringifyError(error: unknown): string {
    if (typeof error === 'string') {
        return error
    }

    try {
        return JSON.stringify(error)
    } catch {
        return 'Unknown error occurred'
    }
}

function checkResult(
    result: { error?: unknown; data?: unknown; response: Response },
    redirectOnAuthFailure = false
) {
    if (result.error) {
        throwRcloneError(
            stringifyError(result.error),
            result.response.status,
            redirectOnAuthFailure
        )
    }

    const data = result.data as { error?: unknown } | undefined
    if (data?.error) {
        throwRcloneError(stringifyError(data.error), result.response.status, redirectOnAuthFailure)
    }

    if (!result.response.ok) {
        throwRcloneError(
            `${result.response.status} ${result.response.statusText}`,
            result.response.status,
            redirectOnAuthFailure
        )
    }
}

export function isAuthFailureError(error: unknown): error is RcloneError & { isAuthFailure: true } {
    return error instanceof RcloneError && error.isAuthFailure
}

export async function validateConnection({
    url,
    user,
    pass,
}: {
    url: string
    user: string
    pass: string
}) {
    const auth = resolveAuth({ url, user, pass })

    try {
        const result = await createClient(auth).POST('/rc/noopauth')
        checkResult(result)
        isRedirectingToLogin = false
        return auth
    } catch (error) {
        if (error instanceof RcloneError) throw error
        throw new RcloneError(error instanceof Error ? error.message : 'Request failed')
    }
}

export async function rcloneUploadFile({
    fs,
    remote,
    filename,
    contents,
}: {
    fs: string
    remote: string
    filename: string
    contents: string
}) {
    const auth = resolveAuth(useStore.getState())

    if (!auth.url) {
        throwRcloneError('No rclone RC connection configured.')
    }

    const url = new URL(auth.url.replace(/^\//, ''), '/operations/uploadfile')
    url.searchParams.set('fs', fs)
    url.searchParams.set('remote', remote)

    const formData = new FormData()
    formData.append('file', new Blob([contents], { type: 'text/plain' }), filename)

    const clerkToken = clerkMode ? await getClerkToken() : null

    try {
        const response = await fetch(url, {
            method: 'POST',
            headers: clerkToken
                ? { Authorization: `Bearer ${clerkToken}` }
                : auth.user && auth.pass
                  ? { Authorization: `Basic ${btoa(`${auth.user}:${auth.pass}`)}` }
                  : undefined,
            body: formData,
        })

        if (!response.ok) {
            const text = await response.text()

            if (text) {
                try {
                    const data = JSON.parse(text) as { error?: unknown }
                    if (data?.error) {
                        throwRcloneError(stringifyError(data.error), response.status, true)
                    }
                } catch {}

                throwRcloneError(text, response.status, true)
            }

            throwRcloneError(`${response.status} ${response.statusText}`, response.status, true)
        }

        const contentType = response.headers.get('content-type') ?? ''
        if (contentType.includes('application/json')) {
            const text = await response.text()

            if (text) {
                try {
                    const data = JSON.parse(text) as { error?: unknown } | null
                    if (data?.error) {
                        throwRcloneError(stringifyError(data.error), response.status, true)
                    }
                } catch {}
            }
        }
    } catch (error) {
        if (error instanceof RcloneError) throw error
        throw new RcloneError(error instanceof Error ? error.message : 'Request failed')
    }
}

// function delay(ms: number, signal?: AbortSignal): Promise<void> {
//     return new Promise((resolve, reject) => {
//         if (signal?.aborted) {
//             reject(signal.reason)
//             return
//         }
//         const timer = setTimeout(() => {
//             signal?.removeEventListener('abort', onAbort)
//             resolve()
//         }, ms)
//         function onAbort() {
//             clearTimeout(timer)
//             reject(signal!.reason)
//         }
//         signal?.addEventListener('abort', onAbort, { once: true })
//     })
// }

export async function rcloneAsync<Path extends RCDAsyncPath>(
    path: Path,
    ...init: RCDArgs<Path>
): Promise<AsyncJobResponse> {
    const auth = resolveAuth(useStore.getState())

    if (!auth.url) {
        throwRcloneError('No rclone RC connection configured.')
    }

    try {
        const result = await createClient(auth).ASYNC(path, ...(init as [any]))
        checkResult(result, true)
        return result.data as AsyncJobResponse
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        if (error instanceof RcloneError) throw error
        throw new RcloneError(error instanceof Error ? error.message : 'Request failed')
    }
}

export default async function rclone<Path extends RCDPath>(
    path: Path,
    ...init: RCDArgs<Path>
): Promise<RCDData<Path>> {
    const auth = resolveAuth(useStore.getState())

    if (!auth.url) {
        throwRcloneError('No rclone RC connection configured.')
    }

    try {
        // const signal = (init[0] as { signal?: AbortSignal } | undefined)?.signal
        // await delay(1000, signal)
        const result = await createClient(auth).POST(path, ...(init as [any]))

        checkResult(result, true)

        const data = result.data as RCDData<Path>
        const { language } = useStore.getState()

        if (!language || !TRANSLATABLE_PATHS.has(path as string)) return data

        try {
            return await translate(data, { lang: language })
        } catch (error) {
            if (error instanceof RcloneTranslationError) return data
            throw error
        }
    } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        if (error instanceof RcloneError) throw error
        throw new RcloneError(error instanceof Error ? error.message : 'Request failed')
    }
}
