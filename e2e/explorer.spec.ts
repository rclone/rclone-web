import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { getTestEnv, loginUrl, rcloneRC } from './helpers'

test('explorer opens nothing until a disk is chosen', async ({ page }) => {
    const listedFs: string[] = []
    page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.pathname.endsWith('/operations/list')) {
            listedFs.push(request.postDataJSON()?.fs ?? '')
        }
    })

    const { appUrl } = getTestEnv()
    await page.goto(loginUrl())
    await page.waitForURL(appUrl + '/')
    await page.goto(appUrl + '/local')

    await expect(page.getByText('Choose a disk or remote')).toBeVisible()
    const firstDisk = page.locator('a[href^="/local?disk="]').first()
    await expect(firstDisk).toBeVisible()
    await page.waitForTimeout(1000)
    expect(listedFs).toEqual([])
    await expect(page).toHaveURL(/\/local$/)

    await firstDisk.click()
    await expect(page).toHaveURL(/\/local\?disk=/)
    await expect.poll(() => listedFs.length).toBeGreaterThan(0)
})

test.describe('sorting the file list', () => {
    let root = ''

    test.beforeAll(async () => {
        root = mkdtempSync(path.join(tmpdir(), 'rclone-web-e2e-'))
        mkdirSync(path.join(root, 'folder'))
        const files = [
            { name: 'a-middle.txt', size: 30, date: '2024-06-01T00:00:00Z' },
            { name: 'b-newest.txt', size: 10, date: '2025-01-01T00:00:00Z' },
            { name: 'c-oldest.txt', size: 20, date: '2023-01-01T00:00:00Z' },
        ]
        for (const file of files) {
            const filePath = path.join(root, file.name)
            writeFileSync(filePath, 'x'.repeat(file.size))
            const date = new Date(file.date)
            utimesSync(filePath, date, date)
        }
        await rcloneRC('/config/create', {
            name: 'test-sort',
            type: 'alias',
            parameters: { remote: root },
        })
    })

    test.afterAll(async () => {
        await rcloneRC('/config/delete', { name: 'test-sort' })
        rmSync(root, { recursive: true, force: true })
    })

    test('sorts by name, size and modification date with folders first', async ({ page }) => {
        const { appUrl } = getTestEnv()
        await page.goto(loginUrl())
        await page.waitForURL(appUrl + '/')
        await page.goto(appUrl + '/remotes/test-sort')

        const names = page.locator('tbody tr td:first-child')
        const header = (name: string) =>
            page.getByRole('columnheader').getByRole('button', { name, exact: true })

        await expect(names).toHaveText(['folder', 'a-middle.txt', 'b-newest.txt', 'c-oldest.txt'])

        await header('Modified').click()
        await expect(names).toHaveText(['folder', 'b-newest.txt', 'a-middle.txt', 'c-oldest.txt'])
        await expect(page.getByRole('columnheader', { name: 'Modified' })).toHaveAttribute(
            'aria-sort',
            'descending'
        )

        await header('Modified').click()
        await expect(names).toHaveText(['folder', 'c-oldest.txt', 'a-middle.txt', 'b-newest.txt'])

        await header('Size').click()
        await expect(names).toHaveText(['folder', 'a-middle.txt', 'c-oldest.txt', 'b-newest.txt'])

        await header('Size').click()
        await expect(names).toHaveText(['folder', 'b-newest.txt', 'c-oldest.txt', 'a-middle.txt'])

        await header('Name').click()
        await expect(names).toHaveText(['folder', 'a-middle.txt', 'b-newest.txt', 'c-oldest.txt'])

        await header('Name').click()
        await expect(names).toHaveText(['folder', 'c-oldest.txt', 'b-newest.txt', 'a-middle.txt'])
    })
})

test.describe('previewing files', () => {
    let root = ''

    test.beforeAll(async () => {
        root = mkdtempSync(path.join(tmpdir(), 'rclone-web-preview-'))
        writeFileSync(path.join(root, 'notes.md'), '# Notes\n\nPreview this text.')
        writeFileSync(
            path.join(root, 'markup.html'),
            '<script>window.previewExecuted = true</script><h1>Hello</h1>'
        )
        writeFileSync(
            path.join(root, 'pixel.png'),
            Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                'base64'
            )
        )
        writeFileSync(path.join(root, 'document.pdf'), '%PDF-1.7\n')
        writeFileSync(path.join(root, 'large.txt'), 'x'.repeat(1024 * 1024 + 1))
        writeFileSync(path.join(root, 'invalid.txt'), Buffer.from([0xff, 0xfe, 0x00]))
        writeFileSync(path.join(root, 'broken.png'), 'not a png')
        writeFileSync(path.join(root, 'notes with space #1.txt'), 'special path')
        await rcloneRC('/config/create', {
            name: 'test-preview',
            type: 'alias',
            parameters: { remote: root },
        })
    })

    test.afterAll(async () => {
        await rcloneRC('/config/delete', { name: 'test-preview' })
        rmSync(root, { recursive: true, force: true })
    })

    test('previews text and images without executing active content', async ({ page }) => {
        const { appUrl } = getTestEnv()
        await page.goto(loginUrl())
        await page.waitForURL(appUrl + '/')
        await page.goto(appUrl + '/remotes/test-preview')

        await page.getByRole('button', { name: 'Preview notes.md' }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog).toContainText('# Notes')
        await expect(dialog).toContainText('Preview this text.')
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview notes with space #1.txt' }).click()
        await expect(dialog).toContainText('special path')
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview markup.html' }).click()
        await expect(dialog).toContainText('<script>window.previewExecuted = true</script>')
        await expect(dialog.locator('script')).toHaveCount(0)
        await expect.poll(() => page.evaluate(() => 'previewExecuted' in window)).toBe(false)
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview pixel.png' }).click()
        const image = dialog.locator('img')
        await expect(image).toBeVisible()
        await expect
            .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
            .toBe(1)
        await page.keyboard.press('Escape')
        await expect
            .poll(async () => (await rcloneRC('/serve/list')) as { list: unknown[] })
            .toEqual({ list: [] })
    })

    test('explains when a preview is unavailable or too large', async ({ page }) => {
        const { appUrl } = getTestEnv()
        await page.goto(loginUrl())
        await page.waitForURL(appUrl + '/')
        await page.goto(appUrl + '/remotes/test-preview')

        const dialog = page.getByRole('dialog')
        await page.getByRole('button', { name: 'Preview document.pdf' }).click()
        await expect(dialog).toContainText('No preview is available for this file type.')
        await expect(dialog.getByRole('button', { name: 'Download', exact: true })).toBeVisible()
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview large.txt' }).click()
        await expect(dialog).toContainText('Text previews are limited to 1 MiB.')
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview invalid.txt' }).click()
        await expect(dialog).toContainText('This file is not valid UTF-8 text.')
        await page.keyboard.press('Escape')

        await page.getByRole('button', { name: 'Preview broken.png' }).click()
        await expect(dialog).toContainText('This image could not be decoded.')
    })
})
