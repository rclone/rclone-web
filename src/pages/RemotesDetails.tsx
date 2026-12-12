import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
    ArchiveIcon,
    ArrowDownIcon,
    ArrowUpDownIcon,
    ArrowUpIcon,
    CloudIcon,
    DownloadIcon,
    FileIcon,
    FileImageIcon,
    FileSpreadsheetIcon,
    FileTextIcon,
    FolderIcon,
    FolderPlusIcon,
    HardDriveIcon,
    HouseIcon,
    ImageIcon,
    MonitorIcon,
    MusicIcon,
    PencilIcon,
    SearchIcon,
    SendIcon,
    Share2Icon,
    TrashIcon,
    UploadIcon,
    UsbIcon,
    VideoIcon,
    XIcon,
} from 'lucide-react'
import { Fragment, useCallback, useMemo, useRef, useState } from 'react'
import {
    Link,
    NavLink,
    useLocation,
    useNavigate,
    useParams,
    useSearchParams,
} from 'react-router-dom'
import { toast } from 'sonner'
import { PageContent } from '@/components/PageContent'
import { RefreshButton } from '@/components/RefreshButton'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
    Breadcrumb,
    BreadcrumbItem,
    BreadcrumbList,
    BreadcrumbPage,
    BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from '@/components/ui/empty'
import {
    InputGroup,
    InputGroupAddon,
    InputGroupButton,
    InputGroupInput,
} from '@/components/ui/input-group'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatBytes } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/ui'
import rclone, { clerkApiUrl, clerkMode, getClerkToken, rcloneAsync } from '@/rclone/client'
import { fetchLocalUsage, fetchRemotesList, fetchRemoteUsage } from '@/rclone/usage'

const IMAGE_EXTS = new Set([
    'jpg',
    'jpeg',
    'png',
    'gif',
    'webp',
    'svg',
    'bmp',
    'ico',
    'tiff',
    'tif',
    'avif',
])
const SPREADSHEET_EXTS = new Set(['xlsx', 'xls', 'csv', 'ods', 'tsv', 'numbers'])
const ARCHIVE_EXTS = new Set(['zip', 'tar', 'gz', 'bz2', 'rar', '7z', 'xz', 'zst', 'tgz'])
const PDF_EXTS = new Set(['pdf'])

function getFileExtension(name: string): string {
    const lastDot = name.lastIndexOf('.')
    if (lastDot < 0) return ''
    return name.slice(lastDot + 1).toLowerCase()
}

function getFileTypeIcon(name: string) {
    const ext = getFileExtension(name)

    if (PDF_EXTS.has(ext)) {
        return { icon: FileTextIcon, className: 'bg-rose-500/10 text-rose-600' }
    }
    if (SPREADSHEET_EXTS.has(ext)) {
        return { icon: FileSpreadsheetIcon, className: 'bg-emerald-500/10 text-emerald-600' }
    }
    if (IMAGE_EXTS.has(ext)) {
        return { icon: FileImageIcon, className: 'bg-sky-500/10 text-sky-600' }
    }
    if (ARCHIVE_EXTS.has(ext)) {
        return { icon: ArchiveIcon, className: 'bg-amber-500/10 text-amber-600' }
    }

    return { icon: FileTextIcon, className: 'bg-muted text-muted-foreground' }
}

function normalizePath(pathParam: string | null | undefined) {
    if (!pathParam) return ''
    return pathParam
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
        .join('/')
}

function getPathSegments(path: string) {
    const normalized = normalizePath(path)
    if (!normalized) return []
    return normalized.split('/')
}

function buildRemotePathHref(remoteName: string, path: string) {
    const normalized = normalizePath(path)
    if (!normalized) return `/remotes/${remoteName}`
    const query = new URLSearchParams({ path: normalized })
    return `/remotes/${remoteName}?${query.toString()}`
}

function getDiskLabel(disk: string): string {
    const last = disk.split(/[/\\]/).filter(Boolean).pop()
    return last ?? disk
}

function getDiskIcon(disk: string) {
    const last = disk.split(/[/\\]/).filter(Boolean).pop()?.toLowerCase()
    switch (last) {
        case 'desktop':
            return { icon: MonitorIcon, className: 'text-sky-400' }
        case 'documents':
            return { icon: FileTextIcon, className: 'text-blue-400' }
        case 'downloads':
            return { icon: DownloadIcon, className: 'text-green-400' }
        case 'music':
            return { icon: MusicIcon, className: 'text-pink-400' }
        case 'pictures':
            return { icon: ImageIcon, className: 'text-purple-400' }
        case 'videos':
        case 'movies':
            return { icon: VideoIcon, className: 'text-red-400' }
    }
    if (disk === '/' || /^[A-Z]:[\\/]?$/i.test(disk))
        return { icon: HardDriveIcon, className: 'text-zinc-400' }
    if (/[\\/](?:media|Volumes|mnt)[\\/]/i.test(disk))
        return { icon: UsbIcon, className: 'text-orange-400' }
    return { icon: HouseIcon, className: 'text-amber-400' }
}

function buildLocalPathHref(disk: string, path: string) {
    const params = new URLSearchParams({ disk })
    const normalized = normalizePath(path)
    if (normalized) params.set('path', normalized)
    return `/local?${params}`
}

function formatModTime(modTime: string | undefined): string {
    if (!modTime) return '\u2014'
    try {
        const date = new Date(modTime)
        if (Number.isNaN(date.getTime())) return '\u2014'
        return date.toLocaleDateString(undefined, {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
        })
    } catch {
        return '\u2014'
    }
}

function buildServeUrl(rcUrl: string, serveAddr: string): string {
    const parsed = new URL(rcUrl.trim().replace(/\/+$/, ''))
    const portMatch = serveAddr.match(/:(\d+)$/)
    if (!portMatch) throw new Error('Could not parse serve address')
    return `${parsed.protocol}//${parsed.hostname}:${portMatch[1]}`
}

type ListItem = {
    rowKey: string
    Name: string
    Path: string
    Size: number
    ModTime: string
    IsDir: boolean
}

type SortColumn = 'name' | 'size' | 'modTime'
type SortDirection = 'asc' | 'desc'
type SortState = { column: SortColumn; direction: SortDirection }

const DEFAULT_SORT: SortState = { column: 'name', direction: 'asc' }

function getModTimeValue(modTime: string): number {
    const time = new Date(modTime).getTime()
    return Number.isNaN(time) ? 0 : time
}

/** Folders always come first; ties on size or date fall back to name. */
function sortListItems(items: ListItem[], sort: SortState): ListItem[] {
    const multiplier = sort.direction === 'asc' ? 1 : -1
    return [...items].sort((a, b) => {
        if (a.IsDir !== b.IsDir) return a.IsDir ? -1 : 1
        let difference = 0
        if (sort.column === 'size' && !a.IsDir) {
            difference = a.Size - b.Size
        } else if (sort.column === 'modTime') {
            difference = getModTimeValue(a.ModTime) - getModTimeValue(b.ModTime)
        }
        if (difference !== 0) return difference * multiplier
        const nameDifference = a.Name.localeCompare(b.Name)
        return sort.column === 'name' ? nameDifference * multiplier : nameDifference
    })
}

function SortableTableHead({
    column,
    label,
    sort,
    onSort,
    className,
}: {
    column: SortColumn
    label: string
    sort: SortState
    onSort: (column: SortColumn) => void
    className?: string
}) {
    const isActive = sort.column === column
    const SortIcon = !isActive
        ? ArrowUpDownIcon
        : sort.direction === 'asc'
          ? ArrowUpIcon
          : ArrowDownIcon
    return (
        <TableHead
            className={className}
            aria-sort={isActive ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
        >
            <button
                type="button"
                onClick={() => onSort(column)}
                className="inline-flex items-center gap-1 uppercase hover:text-foreground"
            >
                {label}
                <SortIcon className={cn('size-3.5', !isActive && 'opacity-40')} />
            </button>
        </TableHead>
    )
}

type TransferMode = 'copy' | 'move'
type TransferSource = { fs: string; path: string; name: string; isDir: boolean }
type TransferResult = { source: TransferSource; error?: string }

function getTransferKey(source: TransferSource): string {
    return JSON.stringify([source.fs, source.path])
}

function getSourceDir(source: TransferSource): string {
    return source.path.split('/').slice(0, -1).join('/')
}

/** Keeps the order in which the items were added. */
function groupBySourceFolder(sources: TransferSource[]) {
    const groups = new Map<
        string,
        { key: string; fs: string; dir: string; sources: TransferSource[] }
    >()
    for (const source of sources) {
        const dir = getSourceDir(source)
        const key = JSON.stringify([source.fs, dir])
        const group = groups.get(key) ?? { key, fs: source.fs, dir, sources: [] }
        group.sources.push(source)
        groups.set(key, group)
    }
    return [...groups.values()]
}

function getFolderHref(fs: string, dir: string): string {
    return fs.startsWith('/')
        ? buildLocalPathHref(fs.replace(/\/$/, ''), dir)
        : buildRemotePathHref(fs.replace(/:$/, ''), dir)
}

async function transferItem(
    source: TransferSource,
    dstFs: string,
    dstCurrentPath: string,
    mode: TransferMode
) {
    const dstPath = [dstCurrentPath, source.name].filter(Boolean).join('/')

    if (source.isDir) {
        await rclone('/operations/mkdir', {
            body: { fs: dstFs, remote: dstPath },
        })

        const syncBody = {
            srcFs: `${source.fs}${source.path}`,
            dstFs: `${dstFs}${dstPath}`,
            createEmptySrcDirs: true,
        }
        const result =
            mode === 'copy'
                ? await rcloneAsync('/sync/copy', { body: syncBody })
                : await rcloneAsync('/sync/move', { body: syncBody })

        const jobid = result.jobid
        if (!jobid) throw new Error('No job ID returned')

        await new Promise((resolve) => setTimeout(resolve, 1000))
        const status = await rclone('/job/status', {
            body: { jobid },
        }).catch(() => null)

        if (!status) throw new Error('Could not verify job status')
        if (status.error) throw new Error(status.error)

        return jobid
    }

    // Transfer stats only give the path in srcFs. With both Fs at the
    // parent folders, that path is also correct in dstFs.
    const fileBody = {
        srcFs: `${source.fs}${getSourceDir(source)}`,
        srcRemote: source.name,
        dstFs: `${dstFs}${dstCurrentPath}`,
        dstRemote: source.name,
    }
    const result =
        mode === 'copy'
            ? await rcloneAsync('/operations/copyfile', { body: fileBody })
            : await rcloneAsync('/operations/movefile', { body: fileBody })

    const jobid = result.jobid
    if (!jobid) throw new Error('No job ID returned')

    await new Promise((resolve) => setTimeout(resolve, 1000))
    const status = await rclone('/job/status', {
        body: { jobid },
    }).catch(() => null)

    if (!status) throw new Error('Could not verify job status')
    if (status.error) throw new Error(status.error)

    return jobid
}

function TransferCard({
    sources,
    isPending,
    onRemove,
    onCancel,
    onExecute,
}: {
    sources: TransferSource[]
    isPending: boolean
    onRemove: (source: TransferSource) => void
    onCancel: () => void
    onExecute: (mode: TransferMode) => void
}) {
    const t = useT()
    const groups = useMemo(() => groupBySourceFolder(sources), [sources])

    return (
        <Card size="sm" className="gap-0">
            <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-sm">
                        {t('remotesDetails.transfer')}
                        <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                            {sources.length}
                        </span>
                    </CardTitle>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={t('remotesDetails.cancelTransfer')}
                        onClick={onCancel}
                    >
                        <XIcon className="size-3.5" />
                    </Button>
                </div>
            </CardHeader>
            <CardContent className="space-y-3">
                <div className="max-h-48 space-y-2 overflow-y-auto">
                    {groups.map((group) => (
                        <div key={group.key} className="space-y-1">
                            <p className="text-xs text-muted-foreground">
                                {t('remotesDetails.transferFrom', {
                                    remote: group.fs.replace(/[/:]+$/, ''),
                                    path: group.dir || '/',
                                })}
                            </p>
                            <ul>
                                {group.sources.map((source) => (
                                    <li
                                        key={getTransferKey(source)}
                                        className="flex items-center gap-2 text-xs"
                                    >
                                        {source.isDir ? (
                                            <FolderIcon className="size-3.5 shrink-0 text-indigo-400" />
                                        ) : (
                                            <FileIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                        )}
                                        <span className="min-w-0 flex-1 truncate font-medium">
                                            {source.name}
                                        </span>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-xs"
                                            aria-label={t('remotesDetails.removeNameFromList', {
                                                name: source.name,
                                            })}
                                            disabled={isPending}
                                            onClick={() => onRemove(source)}
                                        >
                                            <XIcon />
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ))}
                </div>
                <p className="text-xs text-muted-foreground">
                    {t('remotesDetails.navigateToDestination')}
                </p>
                <div className="flex gap-2">
                    <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        className="flex-1"
                        disabled={isPending}
                        onClick={() => onExecute('move')}
                    >
                        {t('remotesDetails.moveHere')}
                    </Button>
                    <Button
                        type="button"
                        size="xs"
                        className="flex-1"
                        disabled={isPending}
                        onClick={() => onExecute('copy')}
                    >
                        {t('remotesDetails.copyHere')}
                    </Button>
                </div>
            </CardContent>
        </Card>
    )
}

export function RemotesDetailsPage() {
    const t = useT()
    const location = useLocation()
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const { remoteName = '' } = useParams()
    const [searchParams, setSearchParams] = useSearchParams()
    const [searchTerm, setSearchTerm] = useState('')
    const [sort, setSort] = useState<SortState>(DEFAULT_SORT)
    const [sidebarSearch, setSidebarSearch] = useState('')
    const [sidebarCompact, setSidebarCompact] = useState(false)
    const [transferSources, setTransferSources] = useState<TransferSource[]>([])
    // The folder where Transfer was pressed. Items added later do not change it.
    const [transferOrigin, setTransferOrigin] = useState<{ fs: string; dir: string } | null>(null)
    const fileInputRef = useRef<HTMLInputElement>(null)

    const isLocalMode = location.pathname === '/local'
    const diskPath = searchParams.get('disk') ?? ''
    const currentFs = isLocalMode ? diskPath.replace(/\/?$/, '/') : `${remoteName}:`
    const currentPath = useMemo(() => normalizePath(searchParams.get('path')), [searchParams])

    // --- Queries ---

    const disksQuery = useQuery({
        queryKey: ['core', 'disks'],
        queryFn: () => rclone('/core/disks'),
    })

    const disks = useMemo(() => disksQuery.data?.disks ?? [], [disksQuery.data])

    const remotesListQuery = useQuery({
        queryKey: ['remotes', 'list'],
        queryFn: fetchRemotesList,
    })

    const remotes = useMemo(() => remotesListQuery.data ?? [], [remotesListQuery.data])

    const remoteNames = useMemo(() => remotes.map((r) => r.name) ?? [], [remotes])

    const remoteExists =
        !!remoteName && (!remotesListQuery.isSuccess || remoteNames.includes(remoteName))

    const canBrowse = remoteExists || (isLocalMode && !!diskPath)

    const listQuery = useQuery({
        queryKey: ['remote-browse', currentFs, currentPath] as const,
        queryFn: async ({ queryKey: [, qFs, qPath], signal }) => {
            const response = await rclone('/operations/list', {
                body: { fs: qFs, remote: qPath, opt: { noMimeType: true } },
                signal,
            })
            const rawList = response.list ?? []
            return rawList.map((item, index): ListItem => {
                const name = String(item.Name ?? '')
                const path = String(item.Path ?? name)
                const size = Number(item.Size ?? 0)
                const modTime = String(item.ModTime ?? '')
                const isDir = Boolean(item.IsDir || item.IsBucket)
                const id = String(item.ID ?? '')
                const origId = String(item.OrigID ?? '')
                const encryptedPath = String(item.EncryptedPath ?? '')

                return {
                    rowKey: JSON.stringify([
                        qFs,
                        qPath,
                        id,
                        origId,
                        encryptedPath,
                        path,
                        name,
                        modTime,
                        size,
                        isDir ? 'dir' : 'file',
                        index,
                    ]),
                    Name: name,
                    Path: path,
                    Size: size,
                    ModTime: modTime,
                    IsDir: isDir,
                }
            })
        },
        enabled: canBrowse,
    })

    const usageQuery = useQuery({
        queryKey: ['remotes', 'usage', isLocalMode ? diskPath : remoteName] as const,
        queryFn: ({ queryKey: [, , qKey] }) =>
            isLocalMode
                ? fetchLocalUsage(qKey)
                : fetchRemoteUsage(qKey, remotes.find((r) => r.name === qKey)?.type ?? 'unknown'),
        enabled: isLocalMode ? !!diskPath : remoteExists,
        staleTime: 5 * 60 * 1000,
        retry: false,
    })

    // --- Mutations ---

    const deleteMutation = useMutation({
        mutationFn: async ({ fs, path, isDir }: { fs: string; path: string; isDir: boolean }) => {
            if (isDir) {
                await rclone('/operations/purge', {
                    body: { fs, remote: path },
                })
            } else {
                await rclone('/operations/deletefile', {
                    body: { fs, remote: path },
                })
            }
        },
        onSuccess: (_data, { fs }) => {
            toast.success(t('remotesDetails.deleteSuccess'))
            queryClient.invalidateQueries({ queryKey: ['remote-browse', fs] })
            queryClient.invalidateQueries({ queryKey: ['jobs'] })
        },
        onError: (error) => {
            toast.error(
                t('remotesDetails.deleteError', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const mkdirMutation = useMutation({
        mutationFn: async ({ fs, path }: { fs: string; path: string }) => {
            await rclone('/operations/mkdir', {
                body: { fs, remote: path },
            })
        },
        onSuccess: (_, { fs }) => {
            toast.success(t('remotesDetails.createFolderSuccess'))
            queryClient.invalidateQueries({ queryKey: ['remote-browse', fs] })
        },
        onError: (error) => {
            toast.error(
                t('remotesDetails.createFolderError', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const renameMutation = useMutation({
        mutationFn: async ({
            fs,
            oldPath,
            newPath,
            isDir,
        }: {
            fs: string
            oldPath: string
            newPath: string
            isDir: boolean
        }) => {
            if (isDir) {
                await rclone('/sync/move', {
                    body: {
                        srcFs: `${fs}${oldPath}/`,
                        dstFs: `${fs}${newPath}/`,
                        deleteEmptySrcDirs: true,
                    },
                })
            } else {
                await rclone('/operations/movefile', {
                    body: {
                        srcFs: fs,
                        srcRemote: oldPath,
                        dstFs: fs,
                        dstRemote: newPath,
                    },
                })
            }
        },
        onSuccess: (_data, { fs }) => {
            toast.success(t('remotesDetails.renameSuccess'))
            queryClient.invalidateQueries({ queryKey: ['remote-browse', fs] })
            queryClient.invalidateQueries({ queryKey: ['jobs'] })
        },
        onError: (error) => {
            toast.error(
                t('remotesDetails.renameError', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const shareMutation = useMutation({
        mutationFn: async ({ fs, remote }: { fs: string; remote: string }) => {
            return rclone('/operations/publiclink', { body: { fs, remote } })
        },
        onSuccess: async (data) => {
            const link = data.url
            let copied = true
            try {
                await navigator.clipboard.writeText(link)
            } catch {
                copied = false
            }
            if (copied) {
                toast.success(t('remotesDetails.shareLinkCreated'), { description: link })
            } else {
                window.prompt(t('remotesDetails.shareLink'), link)
            }
        },
        onError: (error) => {
            toast.error(
                t('remotesDetails.shareLinkError', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const handleShare = useCallback(
        (item: ListItem) => {
            const itemPath = [currentPath, item.Name].filter(Boolean).join('/')
            shareMutation.mutate({ fs: currentFs, remote: itemPath })
        },
        [currentPath, currentFs, shareMutation.mutate]
    )

    const uploadMutation = useMutation({
        mutationFn: async ({
            fs,
            currentPath,
            files,
        }: {
            fs: string
            currentPath: string
            files: File[]
        }) => {
            const { url, user, pass } = useStore.getState()
            const baseUrl = clerkMode && clerkApiUrl ? clerkApiUrl : url.trim().replace(/\/+$/, '')
            const clerkToken = clerkMode ? await getClerkToken() : null
            const params = new URLSearchParams({
                fs,
                remote: currentPath,
            })

            for (const file of files) {
                const formData = new FormData()
                formData.append('file', file, file.name)

                const response = await fetch(`${baseUrl}/operations/uploadfile?${params}`, {
                    method: 'POST',
                    headers: clerkToken
                        ? { Authorization: `Bearer ${clerkToken}` }
                        : user && pass
                          ? { Authorization: `Basic ${btoa(`${user}:${pass}`)}` }
                          : undefined,
                    body: formData,
                })

                if (!response.ok) {
                    let errorMsg = `${response.status} ${response.statusText}`
                    try {
                        const data = (await response.json()) as { error?: string }
                        if (data?.error) errorMsg = data.error
                    } catch {}
                    throw new Error(`Failed to upload ${file.name}: ${errorMsg}`)
                }
            }
        },
        onSuccess: (_data, { fs, currentPath }) => {
            toast.success(t('remotesDetails.uploadComplete'))
            queryClient.invalidateQueries({
                queryKey: ['remote-browse', fs, currentPath],
            })
            queryClient.invalidateQueries({ queryKey: ['jobs'] })
            if (fileInputRef.current) fileInputRef.current.value = ''
        },
        onError: (error) => {
            toast.error(error instanceof Error ? error.message : t('remotesDetails.uploadFailed'))
            if (fileInputRef.current) fileInputRef.current.value = ''
        },
    })

    const downloadMutation = useMutation({
        mutationFn: async ({
            fs,
            name,
            path,
            isDir,
        }: {
            fs: string
            name: string
            path: string
            isDir: boolean
        }) => {
            const result = await rclone('/serve/start', {
                body: { type: 'http', fs, addr: ':0', allow_origin: '*' },
            })

            const { id: serveId, addr: serveAddr } = result

            try {
                const { url } = useStore.getState()
                const serveBaseUrl = buildServeUrl(url, serveAddr)

                const downloadUrl = isDir
                    ? `${serveBaseUrl}/${path}/?download=zip`
                    : `${serveBaseUrl}/${path}`

                const response = await fetch(downloadUrl)
                if (!response.ok) {
                    throw new Error(`Download failed: ${response.status} ${response.statusText}`)
                }

                const blob = await response.blob()
                const objectUrl = URL.createObjectURL(blob)
                const a = document.createElement('a')
                a.href = objectUrl
                a.download = isDir ? `${name}.zip` : name
                document.body.appendChild(a)
                a.click()
                document.body.removeChild(a)
                URL.revokeObjectURL(objectUrl)
            } finally {
                try {
                    await rclone('/serve/stop', {
                        body: { id: serveId },
                    })
                } catch {
                    // Swallow stop errors
                }
            }
        },
        onError: (error) => {
            toast.error(
                t('remotesDetails.downloadError', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const transferMutation = useMutation({
        mutationFn: ({
            sources,
            dstFs,
            dstCurrentPath,
            mode,
        }: {
            sources: TransferSource[]
            dstFs: string
            dstCurrentPath: string
            mode: TransferMode
        }) =>
            Promise.all(
                sources.map((source) =>
                    transferItem(source, dstFs, dstCurrentPath, mode).then(
                        (): TransferResult => ({ source }),
                        (error: unknown): TransferResult => ({
                            source,
                            error:
                                error instanceof Error ? error.message : t('common.unknownError'),
                        })
                    )
                )
            ),
    })

    // --- Memos ---

    const sortedRemotes = useMemo(
        () => [...remoteNames].sort((a, b) => a.localeCompare(b)),
        [remoteNames]
    )

    const filteredDisks = useMemo(() => {
        const q = sidebarSearch.trim().toLowerCase()
        if (!q) return disks
        return disks.filter((d) => d.toLowerCase().includes(q))
    }, [disks, sidebarSearch])

    const filteredRemotes = useMemo(() => {
        const q = sidebarSearch.trim().toLowerCase()
        if (!q) return sortedRemotes
        return sortedRemotes.filter((name) => name.toLowerCase().includes(q))
    }, [sortedRemotes, sidebarSearch])
    const items = useMemo(() => listQuery.data ?? [], [listQuery.data])
    const sortedItems = useMemo(() => sortListItems(items, sort), [items, sort])
    const filteredItems = useMemo(() => {
        const q = searchTerm.trim().toLowerCase()
        if (!q) return sortedItems
        return sortedItems.filter((item) => item.Name.toLowerCase().includes(q))
    }, [sortedItems, searchTerm])

    const handleSort = useCallback((column: SortColumn) => {
        setSort((previous) =>
            previous.column === column
                ? { column, direction: previous.direction === 'asc' ? 'desc' : 'asc' }
                : // Size and date are most useful largest/newest first.
                  { column, direction: column === 'name' ? 'asc' : 'desc' }
        )
    }, [])

    const breadcrumbItems = useMemo(() => {
        const segments = getPathSegments(currentPath)
        return segments.map((segment, index) => ({
            label: segment,
            path: segments.slice(0, index + 1).join('/'),
        }))
    }, [currentPath])

    const usage = useMemo(() => {
        const data = usageQuery.data
        if (data?.state !== 'success') return null
        return data.usage
    }, [usageQuery.data])

    const remoteNotFound = useMemo(
        () =>
            !isLocalMode &&
            remotesListQuery.isSuccess &&
            remoteName !== '' &&
            !sortedRemotes.includes(remoteName),
        [isLocalMode, remotesListQuery.isSuccess, remoteName, sortedRemotes]
    )

    const isMutating = useMemo(
        () =>
            deleteMutation.isPending ||
            mkdirMutation.isPending ||
            renameMutation.isPending ||
            uploadMutation.isPending ||
            downloadMutation.isPending ||
            transferMutation.isPending,
        [
            deleteMutation.isPending,
            mkdirMutation.isPending,
            renameMutation.isPending,
            uploadMutation.isPending,
            downloadMutation.isPending,
            transferMutation.isPending,
        ]
    )

    // --- Callbacks ---

    const setPath = useCallback(
        (path: string) => {
            const normalized = normalizePath(path)
            setSearchParams((prev) => {
                const next = new URLSearchParams(prev)
                if (normalized) {
                    next.set('path', normalized)
                } else {
                    next.delete('path')
                }
                return next
            })
        },
        [setSearchParams]
    )

    const openFolder = useCallback(
        (folderName: string) => {
            setPath([currentPath, folderName].filter(Boolean).join('/'))
        },
        [setPath, currentPath]
    )

    const handleNewFolder = useCallback(() => {
        const name = window.prompt(t('remotesDetails.folderNamePrompt'))
        if (!name?.trim()) return
        const folderPath = [currentPath, name.trim()].filter(Boolean).join('/')
        mkdirMutation.mutate({ fs: currentFs, path: folderPath })
    }, [currentPath, currentFs, mkdirMutation.mutate, t])

    const handleRename = useCallback(
        (item: ListItem) => {
            const newName = window.prompt(t('remotesDetails.renamePrompt'), item.Name)
            if (!newName?.trim() || newName.trim() === item.Name) return
            const oldPath = [currentPath, item.Name].filter(Boolean).join('/')
            const newPath = [currentPath, newName.trim()].filter(Boolean).join('/')
            renameMutation.mutate({ fs: currentFs, oldPath, newPath, isDir: item.IsDir })
        },
        [currentPath, currentFs, renameMutation.mutate, t]
    )

    const handleDelete = useCallback(
        (item: ListItem) => {
            const confirmed = window.confirm(
                item.IsDir
                    ? t('remotesDetails.deleteFolderConfirm', { name: item.Name })
                    : t('remotesDetails.deleteConfirm', { name: item.Name })
            )
            if (!confirmed) return
            const itemPath = [currentPath, item.Name].filter(Boolean).join('/')
            deleteMutation.mutate({ fs: currentFs, path: itemPath, isDir: item.IsDir })
        },
        [currentPath, currentFs, deleteMutation.mutate, t]
    )

    const handleDownload = useCallback(
        (item: ListItem) => {
            const itemPath = [currentPath, item.Name].filter(Boolean).join('/')
            downloadMutation.mutate({
                fs: currentFs,
                name: item.Name,
                path: itemPath,
                isDir: item.IsDir,
            })
        },
        [currentPath, currentFs, downloadMutation.mutate]
    )

    const getItemSource = useCallback(
        (item: ListItem): TransferSource => ({
            fs: currentFs,
            path: [currentPath, item.Name].filter(Boolean).join('/'),
            name: item.Name,
            isDir: item.IsDir,
        }),
        [currentFs, currentPath]
    )

    const handleTransfer = useCallback(
        (item: ListItem) => {
            setTransferSources([getItemSource(item)])
            setTransferOrigin({ fs: currentFs, dir: currentPath })
        },
        [getItemSource, currentFs, currentPath]
    )

    const backToSourceHref = useMemo(() => {
        if (!transferOrigin) return null
        if (transferOrigin.fs === currentFs && transferOrigin.dir === currentPath) return null
        return getFolderHref(transferOrigin.fs, transferOrigin.dir)
    }, [transferOrigin, currentFs, currentPath])

    const handleAddToTransfer = useCallback(
        (item: ListItem) => {
            const source = getItemSource(item)
            const key = getTransferKey(source)
            setTransferSources((previous) =>
                previous.some((other) => getTransferKey(other) === key)
                    ? previous
                    : [...previous, source]
            )
        },
        [getItemSource]
    )

    const handleRemoveFromTransfer = useCallback((source: TransferSource) => {
        const key = getTransferKey(source)
        setTransferSources((previous) => previous.filter((other) => getTransferKey(other) !== key))
    }, [])

    const handleTransferCancel = useCallback(() => {
        setTransferSources([])
        if (!backToSourceHref) return
        toast(t('remotesDetails.transferCancelled'), {
            position: 'bottom-left',
            action: {
                label: t('remotesDetails.backToSource'),
                onClick: () => navigate(backToSourceHref),
            },
        })
    }, [backToSourceHref, navigate, t])

    const handleTransferExecute = useCallback(
        (mode: TransferMode) => {
            if (transferSources.length === 0) return

            transferMutation.mutate(
                {
                    sources: transferSources,
                    dstFs: currentFs,
                    dstCurrentPath: currentPath,
                    mode,
                },
                {
                    onSuccess: (results) => {
                        const started = results
                            .filter((result) => !result.error)
                            .map((result) => result.source)
                        const failed = results.filter((result) => result.error)
                        // Failed items stay in the list, so they can be tried again.
                        setTransferSources(failed.map((result) => result.source))

                        if (started.length > 0) {
                            toast(
                                mode === 'copy'
                                    ? t('remotesDetails.copyStarted')
                                    : t('remotesDetails.moveStarted'),
                                {
                                    position: 'bottom-left',
                                    action: backToSourceHref
                                        ? {
                                              label: t('remotesDetails.backToSource'),
                                              onClick: () => navigate(backToSourceHref),
                                          }
                                        : undefined,
                                    cancel: {
                                        label: t('remotesDetails.viewTransfers'),
                                        onClick: () => navigate('/transfers'),
                                    },
                                }
                            )
                            queryClient.invalidateQueries({ queryKey: ['jobs'] })
                        }

                        if (failed.length > 0) {
                            toast.error(
                                t('remotesDetails.transferError', {
                                    message: failed
                                        .map((result) => `${result.source.name}: ${result.error}`)
                                        .join(', '),
                                })
                            )
                        }
                    },
                }
            )
        },
        [
            transferSources,
            currentFs,
            currentPath,
            backToSourceHref,
            navigate,
            queryClient.invalidateQueries,
            transferMutation.mutate,
            t,
        ]
    )

    const isTransferring = transferSources.length > 0
    const transferKeys = useMemo(
        () => new Set(transferSources.map(getTransferKey)),
        [transferSources]
    )

    const handleUpload = useCallback(() => {
        fileInputRef.current?.click()
    }, [])

    const handleFileChange = useCallback(
        (event: React.ChangeEvent<HTMLInputElement>) => {
            const files = event.target.files
            if (!files || files.length === 0) return
            uploadMutation.mutate({ fs: currentFs, currentPath, files: Array.from(files) })
        },
        [uploadMutation, currentFs, currentPath]
    )

    // --- Render ---

    return (
        <section className="flex h-full min-h-0 w-full overflow-hidden">
            <input
                ref={fileInputRef}
                type="file"
                multiple={true}
                className="hidden"
                onChange={handleFileChange}
            />

            <aside
                className={cn(
                    'relative hidden shrink-0 flex-col border-r bg-background sm:flex',
                    sidebarCompact ? 'w-48' : 'w-72'
                )}
            >
                <InputGroup className="h-10 shrink-0 rounded-none border-x-0 border-t-0 !ring-0 [&]:border-x-0 [&]:border-t-0">
                    <InputGroupAddon align="inline-start">
                        <SearchIcon />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={sidebarSearch}
                        onChange={(e) => setSidebarSearch(e.target.value)}
                        placeholder={t('remotesDetails.sidebarSearchPlaceholder')}
                        aria-label="Search remotes and disks"
                    />
                    {sidebarSearch && (
                        <InputGroupAddon align="inline-end">
                            <InputGroupButton
                                size="icon-xs"
                                onClick={() => setSidebarSearch('')}
                                aria-label="Clear search"
                            >
                                <XIcon />
                            </InputGroupButton>
                        </InputGroupAddon>
                    )}
                </InputGroup>

                <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
                    {filteredDisks.length > 0 && (
                        <div>
                            <h2 className="px-1 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                                {t('remotesDetails.sidebarLocal')}
                            </h2>
                            <div className="space-y-1">
                                {filteredDisks.map((disk) => {
                                    const { icon: DiskIcon, className: iconColor } =
                                        getDiskIcon(disk)
                                    return (
                                        <NavLink
                                            key={disk}
                                            to={buildLocalPathHref(disk, '')}
                                            className={() =>
                                                cn(
                                                    'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                                                    isLocalMode && diskPath === disk
                                                        ? 'bg-muted text-foreground'
                                                        : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                                                )
                                            }
                                        >
                                            <DiskIcon
                                                className={cn('size-4 shrink-0', iconColor)}
                                            />
                                            <span className="truncate" title={disk}>
                                                {getDiskLabel(disk)}
                                            </span>
                                        </NavLink>
                                    )
                                })}
                            </div>
                        </div>
                    )}

                    {(remotesListQuery.isPending ||
                        remotesListQuery.isError ||
                        sortedRemotes.length === 0 ||
                        filteredRemotes.length > 0) && (
                        <div>
                            <h2 className="px-1 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                                {t('remotesDetails.sidebarRemotes')}
                            </h2>
                            <div className="space-y-1">
                                {remotesListQuery.isPending ? (
                                    <div className="flex justify-center py-6">
                                        <Spinner className="size-5" />
                                    </div>
                                ) : remotesListQuery.isError ? (
                                    <p className="px-3 py-2 text-sm text-destructive">
                                        {t('remotesDetails.failedToLoadRemotes')}
                                    </p>
                                ) : sortedRemotes.length === 0 ? (
                                    <p className="px-3 py-2 text-sm text-muted-foreground">
                                        {t('remotesDetails.noRemotes')}
                                    </p>
                                ) : (
                                    filteredRemotes.map((name) => (
                                        <NavLink
                                            key={name}
                                            to={buildRemotePathHref(name, '')}
                                            className={({ isActive }) =>
                                                cn(
                                                    'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                                                    isActive && !isLocalMode
                                                        ? 'bg-muted text-foreground'
                                                        : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                                                )
                                            }
                                        >
                                            <CloudIcon className="size-4 shrink-0" />
                                            <span className="truncate">{name}</span>
                                        </NavLink>
                                    ))
                                )}
                            </div>
                        </div>
                    )}
                </nav>

                <div className="border-t p-4">
                    {isTransferring ? (
                        <TransferCard
                            sources={transferSources}
                            isPending={transferMutation.isPending}
                            onRemove={handleRemoveFromTransfer}
                            onCancel={handleTransferCancel}
                            onExecute={handleTransferExecute}
                        />
                    ) : (isLocalMode ? !!diskPath : !!remoteName) ? (
                        usageQuery.isPending ? (
                            <Card size="sm">
                                <CardContent className="flex justify-center py-2">
                                    <Spinner className="size-4" />
                                </CardContent>
                            </Card>
                        ) : usage ? (
                            <Card size="sm" className="gap-3">
                                <CardHeader className="pb-0">
                                    <div className="flex items-center justify-between gap-3">
                                        <CardTitle className="text-sm">
                                            {t('remotesDetails.storageTitle')}
                                        </CardTitle>
                                        {usage.percentLabel ? (
                                            <span className="text-xs text-muted-foreground">
                                                {usage.percentLabel}
                                            </span>
                                        ) : null}
                                    </div>
                                </CardHeader>
                                <CardContent className="space-y-2">
                                    <Progress value={usage.barPercent ?? 50} />
                                    <p className="text-xs text-muted-foreground">
                                        {usage.totalLabel
                                            ? t('remotesDetails.storageUsedOf', {
                                                  used: usage.usedLabel,
                                                  total: usage.totalLabel,
                                              })
                                            : t('remotesDetails.storageUsed', {
                                                  used: usage.usedLabel,
                                              })}
                                    </p>
                                </CardContent>
                            </Card>
                        ) : (
                            <Card size="sm">
                                <CardContent>
                                    <p className="text-xs text-muted-foreground">
                                        {t('remotesDetails.storageUnavailable')}
                                    </p>
                                </CardContent>
                            </Card>
                        )
                    ) : (
                        <Card size="sm">
                            <CardContent>
                                <p className="text-xs text-muted-foreground">
                                    {t('remotesDetails.selectRemoteStorage')}
                                </p>
                            </CardContent>
                        </Card>
                    )}
                </div>
                <button
                    type="button"
                    aria-label="Toggle sidebar width"
                    className="absolute top-0 right-0 h-full w-1.5 cursor-pointer border-0 bg-transparent transition-colors hover:bg-ring/50"
                    onClick={() => setSidebarCompact((prev) => !prev)}
                />
            </aside>

            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                {remoteNotFound ? (
                    <div className="border-b px-6 py-4">
                        <p className="text-2xl font-semibold tracking-tight">
                            {t('remotesDetails.notFoundTitle')}
                        </p>
                        <p className="text-muted-foreground">
                            {t('remotesDetails.notFoundDescription', { name: remoteName })}
                        </p>
                    </div>
                ) : canBrowse ? (
                    <div className="sticky top-0 z-10 border-b bg-background px-6 py-4 space-y-3">
                        <Breadcrumb>
                            <BreadcrumbList>
                                <BreadcrumbItem>
                                    <Link
                                        to={
                                            isLocalMode
                                                ? buildLocalPathHref(diskPath, '')
                                                : buildRemotePathHref(remoteName, '')
                                        }
                                        className="inline-flex items-center transition-colors hover:text-foreground"
                                    >
                                        <HouseIcon className="size-3.5" />
                                    </Link>
                                </BreadcrumbItem>

                                {breadcrumbItems.map((item, index) => (
                                    <Fragment key={item.path}>
                                        <BreadcrumbSeparator />
                                        <BreadcrumbItem>
                                            {index === breadcrumbItems.length - 1 ? (
                                                <BreadcrumbPage>{item.label}</BreadcrumbPage>
                                            ) : (
                                                <Link
                                                    to={
                                                        isLocalMode
                                                            ? buildLocalPathHref(
                                                                  diskPath,
                                                                  item.path
                                                              )
                                                            : buildRemotePathHref(
                                                                  remoteName,
                                                                  item.path
                                                              )
                                                    }
                                                    className="transition-colors hover:text-foreground"
                                                >
                                                    {item.label}
                                                </Link>
                                            )}
                                        </BreadcrumbItem>
                                    </Fragment>
                                ))}
                            </BreadcrumbList>
                        </Breadcrumb>

                        <div className="flex flex-wrap items-center gap-2">
                            <InputGroup className="min-w-0 flex-1 basis-48">
                                <InputGroupAddon align="inline-start">
                                    <SearchIcon />
                                </InputGroupAddon>
                                <InputGroupInput
                                    value={searchTerm}
                                    onChange={(event) => setSearchTerm(event.target.value)}
                                    placeholder={t('remotesDetails.searchPlaceholder')}
                                    aria-label="Search files and folders"
                                />
                            </InputGroup>
                            <div className="flex items-center gap-2">
                                <Button
                                    type="button"
                                    onClick={handleNewFolder}
                                    disabled={mkdirMutation.isPending}
                                >
                                    <FolderPlusIcon />
                                    {mkdirMutation.isPending
                                        ? t('remotesDetails.newFolderCreating')
                                        : t('remotesDetails.newFolder')}
                                </Button>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={handleUpload}
                                    disabled={uploadMutation.isPending || isTransferring}
                                >
                                    <UploadIcon />
                                    {uploadMutation.isPending
                                        ? t('remotesDetails.uploading')
                                        : t('remotesDetails.upload')}
                                </Button>

                                <RefreshButton
                                    isFetching={listQuery.isFetching}
                                    refetch={listQuery.refetch}
                                />
                            </div>
                        </div>
                    </div>
                ) : null}

                <PageContent>
                    {remoteNotFound ? (
                        <Empty className="mt-6 rounded-xl border">
                            <EmptyHeader>
                                <EmptyMedia variant="icon">
                                    <HardDriveIcon />
                                </EmptyMedia>
                                <EmptyTitle>{t('remotesDetails.notFoundEmptyTitle')}</EmptyTitle>
                                <EmptyDescription>
                                    {t('remotesDetails.notFoundEmptyDescription', {
                                        name: remoteName,
                                    })}
                                </EmptyDescription>
                            </EmptyHeader>
                            <EmptyContent>
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => navigate('/remotes')}
                                >
                                    {t('remotesDetails.goToRemotes')}
                                </Button>
                            </EmptyContent>
                        </Empty>
                    ) : !canBrowse ? (
                        <Empty className="mt-6 rounded-xl border">
                            <EmptyHeader>
                                <EmptyMedia variant="icon">
                                    <FolderIcon />
                                </EmptyMedia>
                                <EmptyTitle>{t('remotesDetails.chooseLocationTitle')}</EmptyTitle>
                                <EmptyDescription>
                                    {t('remotesDetails.chooseLocationDescription')}
                                </EmptyDescription>
                            </EmptyHeader>
                        </Empty>
                    ) : listQuery.isPending ? (
                        <div className="flex items-center justify-center py-14">
                            <Spinner className="size-8" />
                        </div>
                    ) : listQuery.isError ? (
                        <div className="mt-6">
                            <Alert variant="destructive">
                                <AlertTitle>{t('remotesDetails.listError')}</AlertTitle>
                                <AlertDescription>
                                    {listQuery.error instanceof Error
                                        ? listQuery.error.message
                                        : t('common.unknownError')}
                                </AlertDescription>
                                <AlertAction>
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="xs"
                                        onClick={() => listQuery.refetch()}
                                    >
                                        {t('common.retry')}
                                    </Button>
                                </AlertAction>
                            </Alert>
                        </div>
                    ) : (
                        <div className="mt-6">
                            <div className="overflow-hidden rounded-xl border">
                                <Table className="table-fixed">
                                    <TableHeader className="bg-muted/40">
                                        <TableRow className="hover:bg-muted/40">
                                            <SortableTableHead
                                                column="name"
                                                label={t('remotesDetails.name')}
                                                sort={sort}
                                                onSort={handleSort}
                                                className="px-2 font-semibold text-muted-foreground uppercase"
                                            />
                                            <SortableTableHead
                                                column="size"
                                                label={t('remotesDetails.size')}
                                                sort={sort}
                                                onSort={handleSort}
                                                className="w-24 px-4 font-semibold text-muted-foreground uppercase"
                                            />
                                            <SortableTableHead
                                                column="modTime"
                                                label={t('remotesDetails.modified')}
                                                sort={sort}
                                                onSort={handleSort}
                                                className="w-36 px-4 font-semibold text-muted-foreground uppercase"
                                            />
                                            <TableHead className="w-40 px-4 text-right font-semibold text-muted-foreground uppercase">
                                                {t('common.actions')}
                                            </TableHead>
                                        </TableRow>
                                    </TableHeader>

                                    <TableBody key={JSON.stringify([currentFs, currentPath])}>
                                        {filteredItems.length === 0 ? (
                                            <TableRow>
                                                <TableCell
                                                    colSpan={4}
                                                    className="px-4 py-10 text-center"
                                                >
                                                    <div className="space-y-1">
                                                        <p className="text-sm font-medium">
                                                            {searchTerm
                                                                ? t('remotesDetails.noItemsMatch')
                                                                : t('remotesDetails.emptyFolder')}
                                                        </p>
                                                        <p className="text-sm text-muted-foreground">
                                                            {searchTerm
                                                                ? t(
                                                                      'remotesDetails.noItemsMatchHint'
                                                                  )
                                                                : t(
                                                                      'remotesDetails.emptyFolderHint'
                                                                  )}
                                                        </p>
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ) : (
                                            filteredItems.map((item, index) => {
                                                const fileTypeUi = getFileTypeIcon(item.Name)
                                                const FileTypeIcon = fileTypeUi.icon
                                                const itemSource = getItemSource(item)
                                                const isInTransfer = transferKeys.has(
                                                    getTransferKey(itemSource)
                                                )

                                                return (
                                                    <TableRow
                                                        key={
                                                            item.rowKey ||
                                                            JSON.stringify([
                                                                currentFs,
                                                                currentPath,
                                                                item.Path,
                                                                item.Name,
                                                                item.ModTime,
                                                                item.Size,
                                                                item.IsDir,
                                                                index,
                                                            ])
                                                        }
                                                        data-state={
                                                            isInTransfer ? 'selected' : undefined
                                                        }
                                                        className="group/row hover:bg-muted/20"
                                                    >
                                                        <TableCell className="px-2 py-3 overflow-hidden">
                                                            {item.IsDir ? (
                                                                <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                        openFolder(item.Name)
                                                                    }
                                                                    className="flex max-w-full items-center gap-3 rounded-md px-1 py-1 pr-2.5 -translate-x-1 text-left transition-colors hover:bg-muted"
                                                                >
                                                                    <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-md bg-indigo-500/10 text-indigo-600">
                                                                        <FolderIcon />
                                                                    </span>
                                                                    <span className="truncate font-medium">
                                                                        {item.Name}
                                                                    </span>
                                                                </button>
                                                            ) : (
                                                                <div className="flex max-w-full items-center gap-3">
                                                                    <span
                                                                        className={cn(
                                                                            'inline-flex size-10 shrink-0 items-center justify-center rounded-md',
                                                                            fileTypeUi.className
                                                                        )}
                                                                    >
                                                                        <FileTypeIcon />
                                                                    </span>
                                                                    <span className="truncate font-medium">
                                                                        {item.Name}
                                                                    </span>
                                                                </div>
                                                            )}
                                                        </TableCell>

                                                        <TableCell className="px-4 py-3 font-medium text-muted-foreground">
                                                            {item.IsDir
                                                                ? '--'
                                                                : formatBytes(item.Size)}
                                                        </TableCell>
                                                        <TableCell className="px-4 py-3 font-medium text-muted-foreground">
                                                            {formatModTime(item.ModTime)}
                                                        </TableCell>

                                                        <TableCell className="px-4 py-3">
                                                            {isTransferring ? (
                                                                <div className="flex justify-end">
                                                                    {isInTransfer ? (
                                                                        <Button
                                                                            type="button"
                                                                            variant="outline"
                                                                            size="xs"
                                                                            disabled={
                                                                                transferMutation.isPending
                                                                            }
                                                                            onClick={() =>
                                                                                handleRemoveFromTransfer(
                                                                                    itemSource
                                                                                )
                                                                            }
                                                                        >
                                                                            {t(
                                                                                'remotesDetails.removeFromList'
                                                                            )}
                                                                        </Button>
                                                                    ) : (
                                                                        <Button
                                                                            type="button"
                                                                            variant="outline"
                                                                            size="xs"
                                                                            disabled={
                                                                                transferMutation.isPending
                                                                            }
                                                                            onClick={() =>
                                                                                handleAddToTransfer(
                                                                                    item
                                                                                )
                                                                            }
                                                                        >
                                                                            {t(
                                                                                'remotesDetails.addToList'
                                                                            )}
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            ) : (
                                                                <div className="flex justify-end gap-1 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
                                                                    <div className="hidden sm:block">
                                                                        <Tooltip>
                                                                            <TooltipTrigger
                                                                                render={
                                                                                    <Button
                                                                                        type="button"
                                                                                        variant="ghost"
                                                                                        size="icon-xs"
                                                                                        aria-label={`Transfer ${item.Name}`}
                                                                                        disabled={
                                                                                            isMutating
                                                                                        }
                                                                                        onClick={() =>
                                                                                            handleTransfer(
                                                                                                item
                                                                                            )
                                                                                        }
                                                                                    >
                                                                                        <SendIcon className="size-3.5" />
                                                                                    </Button>
                                                                                }
                                                                            />
                                                                            <TooltipContent>
                                                                                {t(
                                                                                    'remotesDetails.transfer'
                                                                                )}
                                                                            </TooltipContent>
                                                                        </Tooltip>
                                                                    </div>
                                                                    <Tooltip>
                                                                        <TooltipTrigger
                                                                            render={
                                                                                <Button
                                                                                    type="button"
                                                                                    variant="ghost"
                                                                                    size="icon-xs"
                                                                                    aria-label={`Download ${item.Name}`}
                                                                                    disabled={
                                                                                        isMutating
                                                                                    }
                                                                                    onClick={() =>
                                                                                        handleDownload(
                                                                                            item
                                                                                        )
                                                                                    }
                                                                                >
                                                                                    <DownloadIcon className="size-3.5" />
                                                                                </Button>
                                                                            }
                                                                        />
                                                                        <TooltipContent>
                                                                            {item.IsDir
                                                                                ? t(
                                                                                      'remotesDetails.downloadZip'
                                                                                  )
                                                                                : t(
                                                                                      'remotesDetails.download'
                                                                                  )}
                                                                        </TooltipContent>
                                                                    </Tooltip>
                                                                    <Tooltip>
                                                                        <TooltipTrigger
                                                                            render={
                                                                                <Button
                                                                                    type="button"
                                                                                    variant="ghost"
                                                                                    size="icon-xs"
                                                                                    aria-label={`Share ${item.Name}`}
                                                                                    disabled={
                                                                                        isMutating
                                                                                    }
                                                                                    onClick={() =>
                                                                                        handleShare(
                                                                                            item
                                                                                        )
                                                                                    }
                                                                                >
                                                                                    <Share2Icon className="size-3.5" />
                                                                                </Button>
                                                                            }
                                                                        />
                                                                        <TooltipContent>
                                                                            {t(
                                                                                'remotesDetails.shareLink'
                                                                            )}
                                                                        </TooltipContent>
                                                                    </Tooltip>
                                                                    <Tooltip>
                                                                        <TooltipTrigger
                                                                            render={
                                                                                <Button
                                                                                    type="button"
                                                                                    variant="ghost"
                                                                                    size="icon-xs"
                                                                                    aria-label={`Rename ${item.Name}`}
                                                                                    disabled={
                                                                                        isMutating
                                                                                    }
                                                                                    onClick={() =>
                                                                                        handleRename(
                                                                                            item
                                                                                        )
                                                                                    }
                                                                                >
                                                                                    <PencilIcon className="size-3.5" />
                                                                                </Button>
                                                                            }
                                                                        />
                                                                        <TooltipContent>
                                                                            {t(
                                                                                'remotesDetails.rename'
                                                                            )}
                                                                        </TooltipContent>
                                                                    </Tooltip>
                                                                    <Tooltip>
                                                                        <TooltipTrigger
                                                                            render={
                                                                                <Button
                                                                                    type="button"
                                                                                    variant="ghost"
                                                                                    size="icon-xs"
                                                                                    aria-label={`Delete ${item.Name}`}
                                                                                    disabled={
                                                                                        isMutating
                                                                                    }
                                                                                    onClick={() =>
                                                                                        handleDelete(
                                                                                            item
                                                                                        )
                                                                                    }
                                                                                >
                                                                                    <TrashIcon className="size-3.5" />
                                                                                </Button>
                                                                            }
                                                                        />
                                                                        <TooltipContent>
                                                                            {t('common.delete')}
                                                                        </TooltipContent>
                                                                    </Tooltip>
                                                                </div>
                                                            )}
                                                        </TableCell>
                                                    </TableRow>
                                                )
                                            })
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                        </div>
                    )}
                </PageContent>
            </div>
        </section>
    )
}
