import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const testConfigPath = join(tmpdir(), `open-box-playwright-${process.pid}.conf`)
const testConfigDirectory = dirname(testConfigPath)
const useSystemChrome = process.env.PLAYWRIGHT_USE_SYSTEM_CHROME === '1'

export default defineConfig({
    testDir: './e2e',
    workers: 1,
    retries: process.env.CI ? 1 : 0,
    reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['html']],
    expect: { timeout: 10_000 },
    use: {
        baseURL: 'http://127.0.0.1:5574',
        trace: 'retain-on-failure',
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                ...(useSystemChrome ? { launchOptions: { channel: 'chrome' as const } } : {}),
            },
        },
    ],
    webServer: {
        // Never reuse the user's live Rclone process or its production config.
        // Each test run gets an isolated config file and separate ports.
        command: `mkdir -p "${testConfigDirectory}" && rm -f "${testConfigPath}" && rclone --config "${testConfigPath}" gui ./dist/ --user test --pass test --addr 127.0.0.1:5574 --api-addr 127.0.0.1:5575 --rc-allow-origin http://127.0.0.1:5574 --no-open-browser`,
        url: 'http://127.0.0.1:5574',
        reuseExistingServer: false,
        timeout: 30_000,
    },
})
