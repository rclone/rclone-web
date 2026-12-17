import { useEffect, useState } from 'react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { formatBytes } from '@/lib/format'
import { useT } from '@/lib/i18n'
import {
    buildPreviewUrl,
    getPreviewKind,
    IMAGE_PREVIEW_MAX_BYTES,
    type PreviewKind,
    PreviewTooLargeError,
    readResponseBytes,
    TEXT_PREVIEW_MAX_BYTES,
} from '@/lib/preview'
import { useStore } from '@/lib/store'
import rclone from '@/rclone/client'
import { buildServeUrl } from '@/rclone/serve'

export type PreviewFile = {
    fs: string
    name: string
    path: string
    size: number
}

type PreviewState = {
    kind: PreviewKind
    text?: string
    error?: string
}

export function FilePreviewDialog({
    file,
    onClose,
    onDownload,
}: {
    file: PreviewFile | null
    onClose: () => void
    onDownload: () => void
}) {
    const t = useT()
    const [preview, setPreview] = useState<PreviewState | null>(null)
    const [previewUrl, setPreviewUrl] = useState<string | null>(null)

    useEffect(() => {
        if (!file) return

        const controller = new AbortController()
        let serveId: string | undefined
        let objectUrl: string | undefined
        let stopped = false
        let cancelled = false
        let previewKind: PreviewKind = 'unsupported'
        setPreview(null)
        setPreviewUrl(null)

        async function stopServe() {
            if (!serveId || stopped) return
            stopped = true
            await rclone('/serve/stop', { body: { id: serveId } }).catch(() => undefined)
        }

        async function loadPreview() {
            try {
                const { url } = useStore.getState()
                const rcHostname = new URL(url).hostname
                const isLoopback =
                    rcHostname === 'localhost' ||
                    rcHostname === '127.0.0.1' ||
                    rcHostname === '[::1]' ||
                    rcHostname === '::1'
                const result = await rclone('/serve/start', {
                    body: {
                        type: 'http',
                        fs: file!.fs,
                        addr: isLoopback ? '127.0.0.1:0' : ':0',
                        allow_origin: '*',
                        disable_dir_list: true,
                        disable_zip: true,
                    },
                })
                serveId = result.id
                if (controller.signal.aborted) return

                const serveBaseUrl = buildServeUrl(url, result.addr)
                const previewUrl = buildPreviewUrl(serveBaseUrl, file!.path)
                const head = await fetch(previewUrl, {
                    method: 'HEAD',
                    signal: controller.signal,
                })
                if (!head.ok) throw new Error(`Preview failed: ${head.status} ${head.statusText}`)

                const kind = getPreviewKind(head.headers.get('content-type') ?? '', file!.name)
                previewKind = kind
                const contentLengthHeader = head.headers.get('content-length')
                const contentLength =
                    contentLengthHeader === null ? Number.NaN : Number(contentLengthHeader)
                const knownLength = Number.isFinite(contentLength) ? contentLength : file!.size

                if (kind === 'text' && knownLength > TEXT_PREVIEW_MAX_BYTES) {
                    if (!cancelled) {
                        setPreview({ kind, error: t('remotesDetails.previewTooLarge') })
                    }
                    return
                }

                if (kind === 'text') {
                    const response = await fetch(previewUrl, { signal: controller.signal })
                    if (!response.ok) {
                        throw new Error(`Preview failed: ${response.status} ${response.statusText}`)
                    }
                    const bytes = await readResponseBytes(response, TEXT_PREVIEW_MAX_BYTES)
                    if (!cancelled) {
                        try {
                            const text = new TextDecoder('utf-8', { fatal: true }).decode(
                                new Uint8Array(bytes)
                            )
                            setPreview({ kind, text })
                        } catch {
                            setPreview({
                                kind: 'unsupported',
                                error: t('remotesDetails.previewInvalidText'),
                            })
                        }
                    }
                    return
                }

                if (
                    kind === 'unsupported' ||
                    (kind === 'image' && knownLength > IMAGE_PREVIEW_MAX_BYTES)
                ) {
                    if (!cancelled) {
                        setPreview({
                            kind: 'unsupported',
                            error:
                                kind === 'image'
                                    ? t('remotesDetails.previewImageTooLarge')
                                    : undefined,
                        })
                    }
                    return
                }

                const response = await fetch(previewUrl, { signal: controller.signal })
                if (!response.ok) {
                    throw new Error(`Preview failed: ${response.status} ${response.statusText}`)
                }
                const bytes = await readResponseBytes(response, IMAGE_PREVIEW_MAX_BYTES)
                const contentType = head.headers.get('content-type') ?? 'application/octet-stream'
                objectUrl = URL.createObjectURL(new Blob([bytes], { type: contentType }))
                if (!cancelled) {
                    setPreviewUrl(objectUrl)
                    setPreview({ kind })
                } else {
                    URL.revokeObjectURL(objectUrl)
                    objectUrl = undefined
                }
            } catch (error) {
                if (controller.signal.aborted) return
                let message = error instanceof Error ? error.message : t('common.unknownError')
                if (error instanceof PreviewTooLargeError) {
                    message =
                        previewKind === 'image'
                            ? t('remotesDetails.previewImageTooLarge')
                            : t('remotesDetails.previewTooLarge')
                }
                setPreview({
                    kind: 'unsupported',
                    error: message,
                })
            } finally {
                await stopServe()
            }
        }

        void loadPreview()
        return () => {
            cancelled = true
            controller.abort()
            void stopServe()
            if (objectUrl) URL.revokeObjectURL(objectUrl)
        }
    }, [file, t])

    return (
        <Dialog open={!!file} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[85vh] overflow-hidden sm:max-w-4xl">
                <div className="flex min-w-0 items-start justify-between gap-8 pr-8">
                    <div className="min-w-0">
                        <DialogTitle className="truncate text-base">{file?.name}</DialogTitle>
                        <DialogDescription>{formatBytes(file?.size ?? 0)}</DialogDescription>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={onDownload}>
                        {t('remotesDetails.download')}
                    </Button>
                </div>
                {!preview ? (
                    <div className="flex min-h-56 items-center justify-center gap-2 text-muted-foreground">
                        <Spinner />
                        {t('remotesDetails.previewLoading')}
                    </div>
                ) : preview.error ? (
                    <Alert variant="destructive">
                        <AlertTitle>{t('remotesDetails.previewUnavailable')}</AlertTitle>
                        <AlertDescription>{preview.error}</AlertDescription>
                    </Alert>
                ) : preview.kind === 'text' ? (
                    <pre className="max-h-[65vh] min-h-56 overflow-auto rounded-md bg-muted/50 p-4 font-mono text-xs whitespace-pre-wrap break-words">
                        {preview.text}
                    </pre>
                ) : preview.kind === 'image' && previewUrl ? (
                    <div className="flex max-h-[65vh] min-h-56 items-center justify-center overflow-auto rounded-md bg-muted/30 p-2">
                        <img
                            className="max-h-[60vh] max-w-full object-contain"
                            src={previewUrl}
                            alt={file?.name}
                            onError={() => {
                                URL.revokeObjectURL(previewUrl)
                                setPreviewUrl(null)
                                setPreview({
                                    kind: 'image',
                                    error: t('remotesDetails.previewInvalidImage'),
                                })
                            }}
                        />
                    </div>
                ) : (
                    <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-center">
                        <p className="font-medium">{t('remotesDetails.previewUnsupported')}</p>
                        <p className="text-sm text-muted-foreground">
                            {t('remotesDetails.previewDownloadHint')}
                        </p>
                    </div>
                )}
            </DialogContent>
        </Dialog>
    )
}
