export const TEXT_PREVIEW_MAX_BYTES = 1024 * 1024
export const IMAGE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024

export class PreviewTooLargeError extends Error {}

export type PreviewKind = 'text' | 'image' | 'unsupported'

export function getPreviewKind(contentType: string, name: string): PreviewKind {
    const mime = contentType.split(';', 1)[0].trim().toLowerCase()
    if (mime === 'image/svg+xml') return 'unsupported'
    if (mime.startsWith('image/')) return 'image'
    if (mime.startsWith('text/')) return 'text'
    if (
        mime === 'application/json' ||
        mime === 'application/xml' ||
        mime === 'application/javascript' ||
        mime === 'application/x-javascript'
    ) {
        return 'text'
    }
    if (!mime || mime === 'application/octet-stream') {
        const extension = name.split('.').pop()?.toLowerCase() ?? ''
        const textExtensions = new Set([
            'c',
            'cfg',
            'conf',
            'cpp',
            'cs',
            'css',
            'csv',
            'go',
            'h',
            'hpp',
            'ini',
            'java',
            'js',
            'json',
            'jsx',
            'log',
            'md',
            'properties',
            'py',
            'rb',
            'rs',
            'sh',
            'toml',
            'ts',
            'tsx',
            'txt',
            'xml',
            'yaml',
            'yml',
        ])
        if (textExtensions.has(extension)) return 'text'
    }
    return 'unsupported'
}

export function buildPreviewUrl(serveBaseUrl: string, path: string) {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/')
    return new URL(`${serveBaseUrl.replace(/\/+$/, '')}/${encodedPath}`).toString()
}

export async function readResponseBytes(
    response: Response,
    maxBytes: number
): Promise<ArrayBuffer> {
    const lengthHeader = response.headers.get('content-length')
    const contentLength = lengthHeader === null ? Number.NaN : Number(lengthHeader)
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        await response.body?.cancel()
        throw new PreviewTooLargeError()
    }
    const reader = response.body?.getReader()
    if (!reader) return new ArrayBuffer(0)

    const chunks: Uint8Array[] = []
    let bytesRead = 0
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            bytesRead += value.byteLength
            if (bytesRead > maxBytes) {
                await reader.cancel()
                throw new PreviewTooLargeError()
            }
            chunks.push(value)
        }
    } finally {
        reader.releaseLock()
    }

    const bytes = new Uint8Array(bytesRead)
    let offset = 0
    for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
    }
    return bytes.buffer
}
