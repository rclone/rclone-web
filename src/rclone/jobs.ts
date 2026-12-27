import type { RCDData } from 'rclone-sdk'
import { formatBytes, formatDuration } from '@/lib/format'
import rclone from '@/rclone/client'

type JobStatus = RCDData<'/job/status'>

type JobGroupStats = RCDData<'/core/stats'>

type TransferredItem = RCDData<'/core/transferred'>['transferred'][number]

export type JobRow = {
    rowKey: string
    id: number
    status: 'running' | 'completed' | 'failed'
    startTime: string
    completedAt: string
    source: string
    destination: string
    bytes: number
    totalBytes: number
    progress: number
    speedLabel: string
    etaLabel: string
    errorText: string
    canStop: boolean
}

const httpStatusPattern = /^\d{3}\s/

// On-the-fly remotes report an internal hash suffix, e.g. ":sftp{92xHB}:/path"
// or "remote{92xHB}:/path". The hash identifies the connection, not the
// destination, so strip it before showing the path to the user.
export function cleanFsLabel(fs: string) {
    return fs.replace(/^:?([\w.-]+)\{[^}]*\}:/, '$1:')
}

// The RC API does not report where a job was started from, and for
// on-the-fly remotes (e.g. :sftp,host=example.com:/path) the stats only
// carry an internal hash, never the host. So remember the source and
// destination exactly as entered in this GUI, keyed by job id, and use
// them to label the operation. Jobs started outside the GUI have no
// remembered label and fall back to the cleaned stats paths.
type RememberedJob = { source: string; destination: string; startedAt: number }

const rememberedJobsKey = 'rclone-remembered-jobs'
const rememberedJobsMaxAgeMs = 7 * 24 * 60 * 60 * 1000
const rememberedJobsMaxEntries = 50

function readRememberedJobs(): Record<string, RememberedJob> {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(rememberedJobsKey) ?? '{}')
        return parsed && typeof parsed === 'object' ? (parsed as Record<string, RememberedJob>) : {}
    } catch {
        return {}
    }
}

export function rememberJob(jobid: number, source: string, destination: string) {
    try {
        const now = Date.now()
        const jobs = Object.fromEntries(
            Object.entries(readRememberedJobs()).filter(
                ([, job]) => now - job.startedAt < rememberedJobsMaxAgeMs
            )
        )
        jobs[String(jobid)] = { source, destination, startedAt: now }
        const pruned = Object.fromEntries(
            Object.entries(jobs)
                .sort(([, a], [, b]) => b.startedAt - a.startedAt)
                .slice(0, rememberedJobsMaxEntries)
        )
        localStorage.setItem(rememberedJobsKey, JSON.stringify(pruned))
    } catch {
        // Labelling is best-effort; never fail a transfer over storage.
    }
}

function getRememberedJob(jobid: number): RememberedJob | undefined {
    const job = readRememberedJobs()[String(jobid)]
    return job && Date.now() - job.startedAt < rememberedJobsMaxAgeMs ? job : undefined
}

function getText(value: unknown) {
    return typeof value === 'string' ? value.trim() : ''
}

function getTimestamp(value: string) {
    const timestamp = Date.parse(value)
    return Number.isFinite(timestamp) ? timestamp : 0
}

function getNumber(value: unknown) {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function normalizeJobGroupStats(stats: JobGroupStats | null | undefined) {
    return {
        bytes: getNumber(stats?.bytes),
        totalBytes: getNumber(stats?.totalBytes),
        speed: getNumber(stats?.speed),
        eta: typeof stats?.eta === 'number' && Number.isFinite(stats.eta) ? stats.eta : null,
        checks: getNumber(stats?.checks),
        totalChecks: getNumber(stats?.totalChecks),
        transfers: getNumber(stats?.transfers),
        totalTransfers: getNumber(stats?.totalTransfers),
        transferring: Array.isArray(stats?.transferring) ? stats.transferring : [],
        checking: Array.isArray(stats?.checking) ? stats.checking : [],
        errors: getNumber(stats?.errors),
    }
}

function buildPathLabel(fs?: string, remote?: string, fallback?: string) {
    const normalizedFs = cleanFsLabel(getText(fs))
    const normalizedRemote = getText(remote)
    const normalizedFallback = getText(fallback)

    if (normalizedFs && normalizedRemote) {
        if (
            normalizedFs.endsWith('/') ||
            normalizedFs.endsWith('\\') ||
            normalizedFs.endsWith(':') ||
            normalizedRemote.startsWith('/') ||
            normalizedRemote.startsWith('\\')
        ) {
            return `${normalizedFs}${normalizedRemote}`
        }

        return `${normalizedFs}/${normalizedRemote}`
    }

    if (normalizedFs && normalizedFallback) {
        if (
            normalizedFs.endsWith('/') ||
            normalizedFs.endsWith('\\') ||
            normalizedFs.endsWith(':') ||
            normalizedFallback.startsWith('/') ||
            normalizedFallback.startsWith('\\')
        ) {
            return `${normalizedFs}${normalizedFallback}`
        }

        return `${normalizedFs}/${normalizedFallback}`
    }

    if (normalizedRemote) {
        return normalizedRemote
    }

    if (normalizedFs) {
        return normalizedFs
    }

    if (normalizedFallback) {
        return normalizedFallback
    }

    return ''
}

function getJobErrorText(status: JobStatus) {
    const directError = getText(status.error)

    if (directError) {
        return directError
    }

    const output = status.output
    const results =
        output && typeof output === 'object' && 'results' in output && Array.isArray(output.results)
            ? output.results
            : []

    const nestedErrors = results
        .map((result) => {
            if (!result || typeof result !== 'object' || !('error' in result)) {
                return ''
            }

            const error = getText(result.error)
            if (!error) {
                return ''
            }

            const input =
                'input' in result && result.input && typeof result.input === 'object'
                    ? result.input
                    : null
            const inputRecord = input as Record<string, unknown> | null
            const path = input
                ? buildPathLabel(
                      typeof inputRecord?.srcFs === 'string' ? inputRecord.srcFs : undefined,
                      typeof inputRecord?.srcRemote === 'string'
                          ? inputRecord.srcRemote
                          : undefined,
                      typeof inputRecord?.dstRemote === 'string'
                          ? inputRecord.dstRemote
                          : typeof inputRecord?._path === 'string'
                            ? inputRecord._path
                            : undefined
                  )
                : ''

            return path ? `${path}: ${error}` : error
        })
        .filter((error) => error.length > 0)

    return nestedErrors.join('\n')
}

function getProgressPercent({
    bytes,
    totalBytes,
    percentage,
    isFinished,
    isFailed,
}: {
    bytes: number
    totalBytes: number
    percentage?: number
    isFinished: boolean
    isFailed: boolean
}) {
    if (totalBytes > 0) {
        const rawPercent = Math.round((bytes / totalBytes) * 100)
        if (isFinished && !isFailed) {
            return 100
        }
        return Math.max(0, Math.min(100, rawPercent))
    }

    if (typeof percentage === 'number' && Number.isFinite(percentage)) {
        return Math.max(0, Math.min(100, Math.round(percentage)))
    }

    return isFinished && !isFailed ? 100 : 0
}

async function fetchJobStatus(jobid: number) {
    try {
        return await rclone('/job/status', {
            body: { jobid },
        })
    } catch (error) {
        // The rclone wrapper throws when data.error is truthy, but /job/status
        // returns an error field for failed jobs (e.g. "directory not found").
        // Handle this by constructing a synthetic failed status from the error.
        const errorMessage = error instanceof Error ? error.message : 'Unknown error'

        if (
            errorMessage.includes('job not found') ||
            errorMessage.includes('Failed to fetch') ||
            errorMessage.startsWith('{') ||
            httpStatusPattern.test(errorMessage)
        ) {
            return null
        }

        return {
            executeId: '',
            id: jobid,
            finished: true,
            success: false,
            error: errorMessage,
            duration: 0,
            endTime: '',
            startTime: '',
            group: `job/${jobid}`,
        } satisfies JobStatus
    }
}

export async function fetchJobsSnapshot() {
    const [globalStatsResponse, transferredResponse] = await Promise.all([
        rclone('/core/stats'),
        rclone('/core/transferred'),
    ])

    const globalStats = normalizeJobGroupStats(globalStatsResponse)
    const transferred: TransferredItem[] = Array.isArray(transferredResponse.transferred)
        ? transferredResponse.transferred
        : []

    const getEntries = <T extends { group?: string }>(items: T[]) =>
        items.flatMap((item, index) => {
            const match = /^job\/(\d+)$/.exec(getText(item.group))
            if (!match) {
                return []
            }

            const jobid = Number.parseInt(match[1], 10)
            return Number.isFinite(jobid) ? [{ jobid, item, index }] : []
        })

    const transferringEntries = getEntries(globalStats.transferring)
    const checkingEntries = getEntries(globalStats.checking)
    const transferredEntries = getEntries(transferred)
    const jobIds = new Set(
        [...transferringEntries, ...checkingEntries, ...transferredEntries].map(
            ({ jobid }) => jobid
        )
    )

    if (jobIds.size === 0) {
        return []
    }

    const statusMap = new Map(
        await Promise.all(
            Array.from(jobIds).map(async (jobid) => [jobid, await fetchJobStatus(jobid)] as const)
        )
    )

    const getStatus = (jobid: number, finished: boolean, success: boolean, error = ''): JobStatus =>
        statusMap.get(jobid) ?? {
            executeId: '',
            id: jobid,
            finished,
            success,
            error,
            duration: 0,
            endTime: '',
            startTime: '',
            group: `job/${jobid}`,
        }

    const normalizeTransferringRow = ({
        jobid,
        item,
        status,
        index,
    }: {
        jobid: number
        item: NonNullable<JobGroupStats['transferring']>[number]
        status: JobStatus
        index: number
    }): JobRow => {
        const remembered = getRememberedJob(jobid)
        const source = buildPathLabel(remembered?.source ?? item.srcFs, item.name)
        const destination = buildPathLabel(remembered?.destination ?? item.dstFs, item.name)
        const bytes = getNumber(item.bytes)
        const totalBytes = getNumber(item.size)

        return {
            rowKey: `${jobid}:transferring:${source || getText(item.name)}:${destination}:${index}`,
            id: jobid,
            status: 'running',
            startTime: status.startTime,
            completedAt: '',
            source: source || '—',
            destination: destination || '—',
            bytes,
            totalBytes,
            progress: getProgressPercent({
                bytes,
                totalBytes,
                percentage: item.percentage,
                isFinished: false,
                isFailed: false,
            }),
            speedLabel: `${formatBytes(getNumber(item.speed))}/s`,
            etaLabel:
                typeof item.eta === 'number' && Number.isFinite(item.eta) && item.eta > 0
                    ? formatDuration(item.eta)
                    : '—',
            errorText: getJobErrorText(status),
            canStop: true,
        }
    }

    const normalizeCheckingRow = ({
        jobid,
        item,
        status,
        index,
    }: {
        jobid: number
        item: NonNullable<JobGroupStats['checking']>[number]
        status: JobStatus
        index: number
    }): JobRow => {
        const source = getText(item.name)

        return {
            rowKey: `${jobid}:checking:${source || 'checking'}::${index}`,
            id: jobid,
            status: 'running',
            startTime: status.startTime,
            completedAt: '',
            source: source || '—',
            destination: '—',
            bytes: 0,
            totalBytes: getNumber(item.size),
            progress: 0,
            speedLabel: `${formatBytes(0)}/s`,
            etaLabel: 'Checking',
            errorText: getJobErrorText(status),
            canStop: true,
        }
    }

    const normalizeTransferredRow = ({
        jobid,
        item,
        status,
        index,
    }: {
        jobid: number
        item: TransferredItem
        status: JobStatus
        index: number
    }): JobRow => {
        const remembered = getRememberedJob(jobid)
        const source = buildPathLabel(remembered?.source ?? item.srcFs, item.name)
        const destination = buildPathLabel(remembered?.destination ?? item.dstFs, item.name)
        const bytes = getNumber(item.bytes)
        const totalBytes = getNumber(item.size)
        const itemError = getText(item.error)
        const isFailed = itemError.length > 0

        return {
            rowKey: `${jobid}:transferred:${source || getText(item.name)}:${destination}:${index}`,
            id: jobid,
            status: isFailed ? 'failed' : 'completed',
            startTime: status.startTime,
            completedAt: getText(item.completed_at),
            source: source || '—',
            destination: destination || '—',
            bytes,
            totalBytes,
            progress: getProgressPercent({
                bytes,
                totalBytes,
                isFinished: true,
                isFailed,
            }),
            speedLabel: `${formatBytes(0)}/s`,
            etaLabel: isFailed ? 'Stopped' : 'Done',
            errorText: itemError || getJobErrorText(status),
            canStop: false,
        }
    }

    const runningRows = [
        ...transferringEntries.map(({ jobid, item, index }) =>
            normalizeTransferringRow({
                jobid,
                item,
                index,
                status: getStatus(jobid, false, false),
            })
        ),
        ...checkingEntries.map(({ jobid, item, index }) =>
            normalizeCheckingRow({
                jobid,
                item,
                index,
                status: getStatus(jobid, false, false),
            })
        ),
    ]
    const failedRows = transferredEntries
        .filter(({ item }) => getText(item.error).length > 0)
        .map(({ jobid, item, index }) =>
            normalizeTransferredRow({
                jobid,
                item,
                index,
                status: getStatus(jobid, true, false, getText(item.error)),
            })
        )
    const completedRows = transferredEntries
        .filter(({ item }) => getText(item.error).length === 0)
        .map(({ jobid, item, index }) =>
            normalizeTransferredRow({
                jobid,
                item,
                index,
                status: getStatus(jobid, true, true),
            })
        )

    // Sort: running first, then failed, then completed. Finished rows newest first.
    const statusOrder = {
        running: 0,
        failed: 1,
        completed: 2,
    } satisfies Record<JobRow['status'], number>

    return [...runningRows, ...failedRows, ...completedRows].sort(
        (a, b) =>
            statusOrder[a.status] - statusOrder[b.status] ||
            getTimestamp(b.completedAt) - getTimestamp(a.completedAt)
    )
}

export async function stopJob(jobid: number) {
    await rclone('/job/stop', {
        body: { jobid },
    })
}

export type OperationSummary = {
    id: number
    source: string
    destination: string
    bytes: number
    totalBytes: number
    progress: number
    speedLabel: string
    etaLabel: string
    transfers: number
    totalTransfers: number
    errors: number
}

// One entry per running job, labelled with where it copies from and to,
// instead of a bare count of operations. Source and destination come from
// the job's own transfer stats, so jobs started outside the GUI (via the
// RC API or CLI) are labelled too.
export async function fetchRunningOperations(): Promise<OperationSummary[]> {
    const jobList = await rclone('/job/list')
    const runningIds = Array.isArray(jobList.runningIds) ? jobList.runningIds : []

    const operations = await Promise.all(
        runningIds.map(async (jobid) => {
            const stats = normalizeJobGroupStats(
                await rclone('/core/stats', { body: { group: `job/${jobid}` } })
            )
            const first = stats.transferring[0]
            const remembered = getRememberedJob(jobid)
            const source = remembered?.source || cleanFsLabel(getText(first?.srcFs))
            const destination = remembered?.destination || cleanFsLabel(getText(first?.dstFs))

            return {
                id: jobid,
                source: source || '—',
                destination: destination || '—',
                bytes: stats.bytes,
                totalBytes: stats.totalBytes,
                progress: getProgressPercent({
                    bytes: stats.bytes,
                    totalBytes: stats.totalBytes,
                    isFinished: false,
                    isFailed: false,
                }),
                speedLabel: `${formatBytes(stats.speed)}/s`,
                etaLabel: stats.eta !== null && stats.eta > 0 ? formatDuration(stats.eta) : '—',
                transfers: stats.transfers,
                totalTransfers: stats.totalTransfers,
                errors: stats.errors,
            }
        })
    )

    // Internal RC calls also appear as running jobs; they have no
    // transfers and no source or destination, so they are not operations
    // the user started.
    return operations.filter((operation) => operation.totalBytes > 0 || operation.source !== '—')
}
