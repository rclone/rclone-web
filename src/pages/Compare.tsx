import { useMutation } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { PageContent } from '@/components/PageContent'
import { PageHeader } from '@/components/PageHeader'
import { PageWrapper } from '@/components/PageWrapper'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/i18n'
import rclone from '@/rclone/client'

type ListEntry = {
    Name: string
    Size?: number
    IsDir?: boolean
}

function formatSize(size?: number): string {
    return size === undefined ? '—' : size.toLocaleString()
}

export function ComparePage() {
    const t = useT()
    const [left, setLeft] = useState('')
    const [right, setRight] = useState('')

    const compareMutation = useMutation({
        mutationFn: async () => {
            const [leftList, rightList] = await Promise.all([
                rclone('/operations/list', { body: { fs: left.trim(), remote: '' } }),
                rclone('/operations/list', { body: { fs: right.trim(), remote: '' } }),
            ])
            return {
                left: (leftList.list ?? []) as ListEntry[],
                right: (rightList.list ?? []) as ListEntry[],
            }
        },
        onError: (error) => {
            toast.error(
                t('compare.error', {
                    message: error instanceof Error ? error.message : t('common.unknownError'),
                })
            )
        },
    })

    const result = useMemo(() => {
        if (!compareMutation.data) {
            return null
        }
        const leftByName = new Map(compareMutation.data.left.map((e) => [e.Name, e]))
        const rightByName = new Map(compareMutation.data.right.map((e) => [e.Name, e]))
        const onlyLeft: ListEntry[] = []
        const onlyRight: ListEntry[] = []
        const different: ListEntry[] = []
        let same = 0

        for (const entry of compareMutation.data.left) {
            const match = rightByName.get(entry.Name)
            if (!match) {
                onlyLeft.push(entry)
            } else if (Boolean(entry.IsDir) !== Boolean(match.IsDir) || entry.Size !== match.Size) {
                different.push(entry)
            } else {
                same += 1
            }
        }
        for (const entry of compareMutation.data.right) {
            if (!leftByName.has(entry.Name)) {
                onlyRight.push(entry)
            }
        }

        return { onlyLeft, onlyRight, different, same }
    }, [compareMutation.data])

    const canCompare =
        left.trim().length > 0 && right.trim().length > 0 && !compareMutation.isPending

    const renderList = (entries: ListEntry[]) =>
        entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
        ) : (
            <ul className="space-y-1.5 text-sm">
                {entries.map((entry) => (
                    <li key={entry.Name} className="flex items-center justify-between gap-3">
                        <span className="truncate">{entry.Name}</span>
                        <span className="shrink-0 text-muted-foreground">
                            {entry.IsDir ? 'dir' : formatSize(entry.Size)}
                        </span>
                    </li>
                ))}
            </ul>
        )

    return (
        <PageWrapper>
            <PageHeader
                title={t('nav.compare')}
                description={t('compare.hint')}
                actions={
                    <Button
                        type="button"
                        disabled={!canCompare}
                        onClick={() => compareMutation.mutate()}
                    >
                        {compareMutation.isPending ? <Spinner /> : null}
                        {t('compare.button')}
                    </Button>
                }
            />
            <PageContent>
                <div className="grid gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                        <label className="text-sm font-medium" htmlFor="compare-left">
                            {t('compare.leftLabel')}
                        </label>
                        <Input
                            id="compare-left"
                            placeholder={t('compare.leftPlaceholder')}
                            value={left}
                            onChange={(event) => setLeft(event.target.value)}
                        />
                    </div>
                    <div className="space-y-2">
                        <label className="text-sm font-medium" htmlFor="compare-right">
                            {t('compare.rightLabel')}
                        </label>
                        <Input
                            id="compare-right"
                            placeholder={t('compare.rightPlaceholder')}
                            value={right}
                            onChange={(event) => setRight(event.target.value)}
                        />
                    </div>
                </div>

                {result ? (
                    <div className="mt-6 space-y-4">
                        <p className="text-sm text-muted-foreground">
                            {t('compare.sameCount', { count: result.same })}
                        </p>
                        <div className="grid gap-4 lg:grid-cols-3">
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('compare.onlyLeft')}</CardTitle>
                                </CardHeader>
                                <CardContent>{renderList(result.onlyLeft)}</CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('compare.onlyRight')}</CardTitle>
                                </CardHeader>
                                <CardContent>{renderList(result.onlyRight)}</CardContent>
                            </Card>
                            <Card>
                                <CardHeader>
                                    <CardTitle>{t('compare.different')}</CardTitle>
                                </CardHeader>
                                <CardContent>{renderList(result.different)}</CardContent>
                            </Card>
                        </div>
                    </div>
                ) : null}
            </PageContent>
        </PageWrapper>
    )
}
