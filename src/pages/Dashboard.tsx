import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import {
    ActivityIcon,
    AlertTriangleIcon,
    ArrowUpRightIcon,
    CheckCircle2Icon,
    CloudIcon,
    ExternalLinkIcon,
    GlobeIcon,
    HardDriveIcon,
    type LucideIcon,
    XIcon,
} from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { Changelog } from '@/components/Changelog'
import { toRecord } from '@/components/OptionField'
import { PageContent } from '@/components/PageContent'
import { PageHeader } from '@/components/PageHeader'
import { PageWrapper } from '@/components/PageWrapper'
import { RefreshButton } from '@/components/RefreshButton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatBytes, formatDuration, formatTime } from '@/lib/format'
import { type TranslationKey, t as tStandalone, useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { cn } from '@/lib/ui'
import rclone from '@/rclone/client'
import { fetchJobsSnapshot, fetchRunningOperations, type JobRow } from '@/rclone/jobs'
import {
    fetchRemotesList,
    fetchRemoteUsage,
    type RemoteWithUsage,
    supportsAbout,
} from '@/rclone/usage'
import { getRemoteName, getServeAuthLabel } from '@/rclone/utils'

const DISCORD_URL = 'https://discord.gg/rclone'

const LINKS: readonly {
    key: TranslationKey
    href: string
    icon?: React.ComponentType<{ className?: string }>
    accent?: boolean
}[] = [
    { key: 'dashboard.linkDocs', href: 'https://rclone.org/docs/' },
    { key: 'dashboard.linkForum', href: 'https://forum.rclone.org/' },
    { key: 'dashboard.linkDiscord', href: DISCORD_URL, icon: DiscordIcon, accent: true },
    { key: 'dashboard.linkBusiness', href: 'https://rclone.com/' },
]

export function DashboardPage() {
    const t = useT()
    const queryClient = useQueryClient()
    const sponsorQuery = useQuery({
        queryKey: ['sponsor'],
        queryFn: fetchSponsor,
        staleTime: 60 * 60 * 1000,
        gcTime: 60 * 60 * 1000,
        enabled: true,
    })
    const sponsor = sponsorQuery.data ?? null

    const remotesListQuery = useQuery({
        queryKey: ['remotes', 'list'],
        queryFn: fetchRemotesList,
    })
    const remotesList = useMemo(() => remotesListQuery.data ?? [], [remotesListQuery.data])
    const checkRemoteUsage = useStore((state) => state.checkRemoteUsage)
    const usageQueries = useQueries({
        queries: remotesList.map((remote) => ({
            queryKey: ['remotes', 'usage', remote.name] as const,
            queryFn: ({ queryKey: [, , qName] }: { queryKey: readonly string[] }) =>
                fetchRemoteUsage(qName, remote.type),
            staleTime: 5 * 60 * 1000,
            retry: false,
            enabled: checkRemoteUsage || !supportsAbout(remote.type),
        })),
    })
    const mountsQuery = useQuery({
        queryKey: ['mounts'],
        queryFn: async () => {
            const response = await rclone('/mount/listmounts')
            return response.mountPoints ?? []
        },
    })
    const servesQuery = useQuery({
        queryKey: ['serves'],
        queryFn: async () => {
            const response = await rclone('/serve/list')
            return response.list ?? []
        },
    })
    const jobsQuery = useQuery({
        queryKey: ['jobs'],
        queryFn: fetchJobsSnapshot,
        refetchInterval: 3000,
    })
    const operationsQuery = useQuery({
        queryKey: ['operations'],
        queryFn: fetchRunningOperations,
        refetchInterval: 3000,
    })
    const globalStatsQuery = useQuery({
        queryKey: ['core', 'stats'],
        queryFn: async () => await rclone('/core/stats'),
        refetchInterval: 3000,
    })
    const versionQuery = useQuery({
        queryKey: ['core', 'version'],
        queryFn: async () => await rclone('/core/version'),
        staleTime: Infinity,
    })

    const remotes = useMemo((): RemoteWithUsage[] => {
        return remotesList.map((remote, i) => {
            const status = usageQueries[i]?.data
            return {
                ...remote,
                usage: status?.state === 'success' ? status.usage : null,
                reachable: status
                    ? status.state !== 'auth_error' && status.state !== 'error'
                    : true,
            }
        })
    }, [remotesList, usageQueries])
    const mounts = useMemo(() => mountsQuery.data ?? [], [mountsQuery.data])
    const serves = useMemo(() => {
        const list = servesQuery.data ?? []
        return list.map((serve): ServeSummary => {
            const params = toRecord(serve.params)
            const fs = typeof params.fs === 'string' ? params.fs : ''

            return {
                id: serve.id,
                address: serve.addr,
                protocol: typeof params.type === 'string' ? params.type : 'unknown',
                remoteName: fs ? getRemoteName(fs) : 'Unknown',
                source: fs,
                auth: getServeAuthLabel(params),
            }
        })
    }, [servesQuery.data])
    const jobs = useMemo(() => jobsQuery.data ?? [], [jobsQuery.data])
    const operations = useMemo(() => operationsQuery.data ?? [], [operationsQuery.data])
    const globalStats = useMemo(() => globalStatsQuery.data, [globalStatsQuery.data])
    const lastError = typeof globalStats?.lastError === 'string' ? globalStats.lastError.trim() : ''
    const lastErrorJob = useMemo(() => getLastErrorJob(jobs, lastError), [jobs, lastError])
    const lastErrorLocation = useMemo(() => getJobLocationLabel(lastErrorJob), [lastErrorJob])
    const runningJobsCount = new Set(
        jobs.filter((job) => job.status === 'running').map((job) => job.id)
    ).size
    const recentFailedJobs = useMemo(() => getJobAttention(jobs), [jobs])
    const remoteErrors = useMemo(() => getRemoteErrors(remotes), [remotes])
    const remoteAttention = useMemo(() => getRemoteAttention(remotes), [remotes])
    const serveAttention = useMemo(() => getServeAttention(serves), [serves])
    const isFetchingAny =
        remotesListQuery.isFetching ||
        servesQuery.isFetching ||
        mountsQuery.isFetching ||
        jobsQuery.isFetching ||
        globalStatsQuery.isFetching ||
        versionQuery.isFetching

    const handleRefresh = useCallback(async () => {
        queryClient.refetchQueries({ type: 'active' })
    }, [queryClient])

    return (
        <PageWrapper>
            <PageHeader
                title={t('dashboard.title')}
                description={t('dashboard.description')}
                actions={
                    <>
                        {sponsor?.type === 'forum' ? (
                            <a
                                href={sponsor.link}
                                target="_blank"
                                rel="noreferrer"
                                className="hidden md:block"
                            >
                                <img
                                    src={sponsor.image}
                                    alt="Sponsor"
                                    className="h-16 object-contain"
                                />
                            </a>
                        ) : null}
                        <RefreshButton isFetching={isFetchingAny} refetch={handleRefresh} />
                    </>
                }
            />

            {sponsor?.type === 'forum' ? (
                <a
                    href={sponsor.link}
                    target="_blank"
                    rel="noreferrer"
                    className="block border-b md:hidden"
                >
                    <img src={sponsor.image} alt="Sponsor" className="w-full" />
                </a>
            ) : null}

            <PageContent>
                <div className="space-y-6">
                    <DiscordBanner />

                    {sponsor?.type === 'banner' ? (
                        <a
                            href={sponsor.link}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center justify-between gap-3 rounded-xl bg-card px-4 py-3.5 text-sm text-card-foreground ring-1 ring-primary/50 transition-colors hover:bg-muted"
                        >
                            <p>{sponsor.message}</p>
                            <ExternalLinkIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        </a>
                    ) : null}

                    <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                        <DashboardMetricCard
                            title={t('dashboard.remotes')}
                            value={String(remotes.length)}
                            icon={CloudIcon}
                            attention={
                                remoteErrors.length > 0
                                    ? {
                                          heading: t('dashboard.remotesUnreachable'),
                                          items: remoteErrors,
                                      }
                                    : remoteAttention.length > 0
                                      ? {
                                            heading: t('dashboard.remotesNearingFull'),
                                            items: remoteAttention,
                                        }
                                      : undefined
                            }
                            isPending={remotesListQuery.isPending}
                            isError={remotesListQuery.isError}
                        />

                        <DashboardMetricCard
                            title={t('dashboard.mounts')}
                            value={String(mounts.length)}
                            icon={HardDriveIcon}
                            isPending={mountsQuery.isPending}
                            isError={mountsQuery.isError}
                        />

                        <DashboardMetricCard
                            title={t('dashboard.serves')}
                            value={String(serves.length)}
                            icon={GlobeIcon}
                            attention={
                                serveAttention.length > 0
                                    ? {
                                          heading: t('dashboard.servesNoAuth'),
                                          items: serveAttention,
                                      }
                                    : undefined
                            }
                            isPending={servesQuery.isPending}
                            isError={servesQuery.isError}
                        />

                        {sponsor?.type === 'card' ? (
                            <a href={sponsor.link} target="_blank" rel="noreferrer">
                                <Card className="relative h-full overflow-hidden py-0">
                                    <img
                                        src={sponsor.image}
                                        alt=""
                                        aria-hidden
                                        className="absolute inset-0 size-full scale-110 object-cover blur-lg"
                                    />
                                    <img
                                        src={sponsor.image}
                                        alt="Sponsor"
                                        className="relative size-full object-contain"
                                    />
                                </Card>
                            </a>
                        ) : (
                            <DashboardMetricCard
                                title={t('dashboard.operations')}
                                value={String(runningJobsCount)}
                                icon={ActivityIcon}
                                attention={
                                    recentFailedJobs.length > 0
                                        ? {
                                              heading: t('dashboard.recentFailedJobs'),
                                              items: recentFailedJobs,
                                          }
                                        : undefined
                                }
                                isPending={jobsQuery.isPending}
                                isError={jobsQuery.isError}
                            />
                        )}
                    </section>

                    <Card>
                        <CardHeader>
                            <CardTitle>{t('dashboard.runningOperations')}</CardTitle>
                            <CardDescription>
                                {t('dashboard.runningOperationsDescription')}
                            </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            {operations.length === 0 ? (
                                <p className="text-sm text-muted-foreground">
                                    {t('dashboard.noRunningOperations')}
                                </p>
                            ) : (
                                operations.map((operation) => (
                                    <div key={operation.id} className="space-y-2">
                                        <p className="text-sm font-medium break-all">
                                            {operation.source} {'\u2192'} {operation.destination}
                                        </p>
                                        <Progress value={operation.progress} />
                                        <p className="text-xs text-muted-foreground tabular-nums">
                                            {t('dashboard.operationProgress', {
                                                done: formatBytes(operation.bytes),
                                                total: formatBytes(operation.totalBytes),
                                                percent: operation.progress,
                                            })}
                                            {' \u00b7 '}
                                            {operation.speedLabel}
                                            {' \u00b7 ETA '}
                                            {operation.etaLabel}
                                            {' \u00b7 '}
                                            {t('dashboard.operationFiles', {
                                                done: operation.transfers,
                                                total: operation.totalTransfers,
                                            })}
                                            {operation.errors > 0
                                                ? ` \u00b7 ${t('dashboard.errors')}: ${operation.errors}`
                                                : ''}
                                        </p>
                                    </div>
                                ))
                            )}
                        </CardContent>
                    </Card>

                    <section className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
                        <Card className="h-full">
                            <CardHeader>
                                <CardTitle>{t('dashboard.statsTitle')}</CardTitle>
                                <CardDescription>{t('dashboard.statsDescription')}</CardDescription>
                            </CardHeader>

                            <CardContent className="flex flex-1">
                                {globalStatsQuery.isPending && !globalStats ? (
                                    <div className="flex items-center justify-center flex-1 py-12">
                                        <Spinner className="size-7" />
                                    </div>
                                ) : globalStatsQuery.isError ? (
                                    <p className="self-center text-sm text-muted-foreground">
                                        {t('dashboard.statsError')}
                                    </p>
                                ) : (
                                    <dl className="grid flex-1 h-full gap-x-6 gap-y-4 md:auto-rows-fr md:grid-cols-2">
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.bytesTransferred')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {formatBytes(globalStats?.bytes ?? 0)}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.averageSpeed')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {`${formatBytes(globalStats?.speed ?? 0)}PS`}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.checks')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {globalStats?.checks ?? 0}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.deletes')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {globalStats?.deletes ?? 0}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.runningSince')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {formatDuration(globalStats?.elapsedTime ?? 0)}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.errors')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {globalStats?.errors ?? 0}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.transfers')}
                                            </dt>
                                            <dd className="text-lg font-medium tabular-nums">
                                                {globalStats?.transfers ?? 0}
                                            </dd>
                                        </div>
                                        <div className="p-4 space-y-1 border rounded-lg">
                                            <dt className="text-xs tracking-[0.16em] text-muted-foreground uppercase">
                                                {t('dashboard.lastError')}
                                            </dt>
                                            <dd className="flex items-start justify-between gap-3">
                                                <div className="min-w-0 space-y-1">
                                                    <p className="text-sm leading-6 break-words text-muted-foreground">
                                                        {lastError || '--'}
                                                    </p>
                                                    {lastErrorLocation ? (
                                                        <p className="text-xs leading-5 break-all text-muted-foreground">
                                                            {lastErrorLocation}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            </dd>
                                        </div>
                                    </dl>
                                )}
                            </CardContent>
                        </Card>

                        <Card>
                            <CardHeader>
                                <CardTitle>{t('dashboard.aboutTitle')}</CardTitle>
                                <CardDescription>{t('dashboard.aboutDescription')}</CardDescription>
                            </CardHeader>

                            <CardContent>
                                {versionQuery.isPending && !versionQuery.data ? (
                                    <div className="flex items-center justify-center py-12">
                                        <Spinner className="size-7" />
                                    </div>
                                ) : versionQuery.isError ? (
                                    <div className="space-y-3">
                                        <p className="text-sm text-muted-foreground">
                                            {t('dashboard.versionError')}
                                        </p>

                                        {LINKS.map((link) => (
                                            <DashboardLink key={link.href} link={link} />
                                        ))}
                                    </div>
                                ) : (
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between gap-4 p-3 border rounded-lg">
                                            <span className="text-sm text-muted-foreground">
                                                {t('dashboard.version')}
                                            </span>
                                            <span className="font-mono text-sm">
                                                {versionQuery.data?.version || '--'}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-4 p-3 border rounded-lg">
                                            <span className="text-sm text-muted-foreground">
                                                {t('dashboard.os')}
                                            </span>
                                            <span className="font-mono text-sm">
                                                {versionQuery.data?.os || '--'}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-4 p-3 border rounded-lg">
                                            <span className="text-sm text-muted-foreground">
                                                {t('dashboard.arch')}
                                            </span>
                                            <span className="font-mono text-sm">
                                                {versionQuery.data?.arch || '--'}
                                            </span>
                                        </div>
                                        {LINKS.map((link) => (
                                            <DashboardLink key={link.href} link={link} />
                                        ))}
                                    </div>
                                )}
                            </CardContent>
                        </Card>
                    </section>

                    <Changelog />
                </div>
            </PageContent>
        </PageWrapper>
    )
}

type ServeSummary = {
    id: string
    address: string
    protocol: string
    remoteName: string
    source: string
    auth: 'none' | 'key' | 'basic' | 'proxy'
}

function DashboardLink({ link }: { link: (typeof LINKS)[number] }) {
    const t = useT()
    // Read once on mount so dismissing the banner doesn't recolor this link underneath
    // the user — the accent shows up the next time the dashboard is opened.
    const [bannerDismissed] = useState(() => useStore.getState().bannerDismissed)
    const accent = link.accent && bannerDismissed
    const Icon = link.icon ?? ExternalLinkIcon

    return (
        <a
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className={cn(
                'flex items-center justify-between gap-4 p-3 transition-colors border rounded-lg hover:bg-muted',
                accent &&
                    'border-0 bg-purple-600 hover:bg-purple-600/90 dark:bg-purple-700 dark:hover:bg-purple-700/90'
            )}
        >
            <span className={cn('text-sm text-muted-foreground', accent && 'text-white')}>
                {t(link.key)}
            </span>
            <Icon
                className={cn(
                    'size-3.5 shrink-0 text-muted-foreground',
                    link.icon && 'size-4',
                    accent && 'text-white/75'
                )}
            />
        </a>
    )
}

function DiscordBanner() {
    const t = useT()
    // useStore((state) => state.bannerDismissed)
    const dismissed = true

    if (dismissed) {
        return null
    }

    return (
        <div className="relative overflow-hidden rounded-xl bg-linear-to-r from-violet-600 to-purple-600 text-white dark:from-violet-700 dark:to-purple-700">
            <a
                href={DISCORD_URL}
                target="_blank"
                rel="noreferrer"
                className="flex cursor-default items-center gap-3 py-3.5 pr-12 pl-4 transition-colors "
            >
                <DiscordIcon className="size-5 shrink-0" />

                <p className="flex min-w-0 items-center gap-1 text-sm font-medium">
                    {t('dashboard.discordBanner')}
                    <ArrowUpRightIcon className="size-4 shrink-0" />
                </p>
            </a>

            <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.dismiss')}
                onClick={() => useStore.setState({ bannerDismissed: true })}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-white/75 hover:bg-white/15 hover:text-white dark:hover:bg-white/15"
            >
                <XIcon />
            </Button>
        </div>
    )
}

function DiscordIcon({ className }: { className?: string }) {
    return (
        <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M20.317 4.3698a19.7913 19.7913 0 0 0-4.8851-1.5152.0741.0741 0 0 0-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 0 0-.0785-.037 19.7363 19.7363 0 0 0-4.8852 1.515.0699.0699 0 0 0-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 0 0 .0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 0 0 .0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 0 0-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 0 1-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 0 1 .0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 0 1 .0785.0095c.1202.099.246.198.3728.2924a.077.077 0 0 1-.0066.1276 12.2986 12.2986 0 0 1-1.873.8914.0766.0766 0 0 0-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 0 0 .0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 0 0 .0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 0 0-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
        </svg>
    )
}

function DashboardMetricCard({
    title,
    value,
    icon: Icon,
    attention,
    isPending,
    isError,
}: {
    title: string
    value: string
    icon: LucideIcon
    attention?: {
        heading: string
        items: {
            title: string
            description: string
            meta?: string
        }[]
    }
    isPending: boolean
    isError: boolean
}) {
    const t = useT()
    const visibleItems = attention?.items.slice(0, 3) ?? []
    const remainingCount = attention ? Math.max(attention.items.length - visibleItems.length, 0) : 0

    return (
        <Card className={cn(attention && 'bg-amber-500/5 ring-amber-500/25')}>
            <CardHeader className="gap-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2">
                        <CardDescription className="text-xs tracking-[0.16em] uppercase">
                            {title}
                        </CardDescription>
                        <CardTitle className="text-4xl font-semibold tracking-tight tabular-nums">
                            {isPending || isError ? '--' : value}
                        </CardTitle>
                    </div>

                    <div className="p-2 rounded-lg bg-muted text-muted-foreground">
                        <Icon className="size-4" />
                    </div>
                </div>
            </CardHeader>

            <CardContent className="space-y-3">
                {isError ? (
                    <div className="text-sm text-muted-foreground">
                        {t('dashboard.refreshToRetry')}
                    </div>
                ) : isPending ? (
                    <div className="text-sm text-muted-foreground">{t('common.loading')}</div>
                ) : attention ? (
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="xs"
                                    className="w-fit bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 hover:text-amber-800 dark:text-amber-300 dark:hover:text-amber-200"
                                >
                                    <AlertTriangleIcon className="size-3.5" />
                                    {t('dashboard.needsAttention')}
                                </Button>
                            }
                        />
                        <TooltipContent side="bottom" align="start" className="max-w-sm p-3">
                            <div className="space-y-3 text-left">
                                <p className="font-medium">{attention.heading}</p>

                                <div className="space-y-2">
                                    {visibleItems.map((item) => (
                                        <div
                                            key={`${item.title}-${item.description}`}
                                            className="space-y-0.5"
                                        >
                                            <p className="font-medium text-background">
                                                {item.title}
                                            </p>
                                            {item.meta ? (
                                                <p className="text-background/70">
                                                    {formatTime(item.meta)}
                                                </p>
                                            ) : null}
                                            <p className="text-background/80">{item.description}</p>
                                        </div>
                                    ))}
                                </div>

                                {remainingCount > 0 ? (
                                    <p className="text-background/70">
                                        {t('dashboard.countMore', {
                                            count: String(remainingCount),
                                        })}
                                    </p>
                                ) : null}
                            </div>
                        </TooltipContent>
                    </Tooltip>
                ) : (
                    <div className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                        <CheckCircle2Icon className="size-4 text-emerald-500" />
                        {t('dashboard.ok')}
                    </div>
                )}
            </CardContent>
        </Card>
    )
}

function getRemoteErrors(remotes: RemoteWithUsage[]) {
    return remotes
        .filter((remote) => !remote.reachable)
        .map((remote) => ({
            title: remote.name,
            description: tStandalone('dashboard.notReachable'),
        }))
}

function getRemoteAttention(remotes: RemoteWithUsage[]) {
    return remotes
        .filter((remote) => {
            const percent = remote.usage?.barPercent ?? 0
            const threshold = remote.type === 'local' ? 99 : 85
            return percent >= threshold
        })
        .sort((a, b) => (b.usage?.barPercent ?? 0) - (a.usage?.barPercent ?? 0))
        .map((remote) => ({
            title: remote.name,
            description: tStandalone('dashboard.percentUsed', {
                percent: remote.usage?.percentLabel ?? '--',
            }),
        }))
}

function getServeAttention(serves: ServeSummary[]) {
    return serves
        .filter((serve) => serve.auth === 'none')
        .map((serve) => ({
            title: `${serve.protocol.toUpperCase()} · ${serve.remoteName}`,
            description: serve.address,
        }))
}

function getJobAttention(jobs: JobRow[]) {
    const seen = new Set<number>()

    return jobs
        .filter((job) => job.status === 'failed')
        .sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime())
        .flatMap((job) => {
            if (seen.has(job.id)) {
                return []
            }

            seen.add(job.id)

            return {
                title: tStandalone('dashboard.jobTitle', { id: String(job.id) }),
                description: job.errorText || tStandalone('dashboard.jobFailed'),
                meta: job.startTime,
            }
        })
}

function getLastErrorJob(jobs: JobRow[], lastError: string) {
    if (!lastError) {
        return null
    }

    const jobsWithErrors = jobs
        .filter((job) => job.errorText.trim().length > 0)
        .sort((a, b) => getJobStartTime(b.startTime) - getJobStartTime(a.startTime))

    const matchedJob = jobsWithErrors.find((job) => jobMatchesLastError(job.errorText, lastError))

    if (matchedJob) {
        return matchedJob
    }

    return jobsWithErrors.length === 1 ? jobsWithErrors[0] : null
}

function jobMatchesLastError(jobErrorText: string, lastError: string) {
    const normalizedJobError = jobErrorText.trim()

    if (!normalizedJobError) {
        return false
    }

    if (normalizedJobError === lastError) {
        return true
    }

    return normalizedJobError.split('\n').some((line) => {
        const normalizedLine = line.trim()

        return (
            normalizedLine === lastError ||
            normalizedLine.endsWith(`: ${lastError}`) ||
            normalizedLine.includes(lastError) ||
            lastError.includes(normalizedLine)
        )
    })
}

function getJobLocationLabel(job: JobRow | null) {
    if (!job) {
        return ''
    }

    if (job.source !== '—' && job.destination !== '—') {
        return `${job.source} -> ${job.destination}`
    }

    if (job.source !== '—') {
        return job.source
    }

    if (job.destination !== '—') {
        return job.destination
    }

    return ''
}

function getJobStartTime(value: string) {
    const timestamp = new Date(value).getTime()
    return Number.isFinite(timestamp) ? timestamp : 0
}

type Sponsor =
    | { type: 'banner'; message: string; link: string }
    | { type: 'card'; image: string; link: string }
    | { type: 'forum'; image: string; link: string }

async function fetchSponsor(): Promise<Sponsor | null> {
    if (import.meta.env.DEV) {
        const mod = await import('@/sponsor.json')
        return parseSponsor(mod.default)
    }
    const res = await fetch(
        'https://raw.githubusercontent.com/rclone/rclone-web/main/src/sponsor.json'
    )
    if (!res.ok) return null
    const data = await res.json()
    return parseSponsor(data)
}

function parseSponsor(data: unknown): Sponsor | null {
    if (!data || typeof data !== 'object') return null
    const obj = data as Record<string, unknown>
    if (typeof obj.link !== 'string') return null
    if (obj.type === 'banner' && typeof obj.message === 'string') {
        return { type: 'banner', message: obj.message, link: obj.link }
    }
    if (obj.type === 'card' && typeof obj.image === 'string') {
        return { type: 'card', image: obj.image, link: obj.link }
    }
    if (obj.type === 'forum' && typeof obj.image === 'string') {
        return { type: 'forum', image: obj.image, link: obj.link }
    }
    return null
}
