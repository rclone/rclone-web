import { createBrowserRouter, Navigate, Outlet, useRouteError } from 'react-router-dom'
import { Spinner } from '@/components/ui/spinner'
import { useT } from '@/lib/i18n'
import { useStore } from '@/lib/store'
import { ClerkCallbackPage, ClerkSignUpPage } from '@/pages/ClerkAuth'
import { ComparePage } from '@/pages/Compare'
import { DashboardPage } from '@/pages/Dashboard'
import { LoginPage } from '@/pages/Login'
import { MountsPage } from '@/pages/Mounts'
import { MountsNewPage } from '@/pages/MountsNew'
import { RemotesPage } from '@/pages/Remotes'
import { RemotesDetailsPage } from '@/pages/RemotesDetails'
import { RemotesEditPage } from '@/pages/RemotesEdit'
import { RemotesNewPage } from '@/pages/RemotesNew'
import { ServesPage } from '@/pages/Serves'
import { ServesNewPage } from '@/pages/ServesNew'
import { SettingsPage } from '@/pages/Settings'
import { clerkMode } from '@/rclone/client'
import App from './App'
import { TransfersPage } from './pages/Transfers'

function AuthGate() {
    const url = useStore((state) => state.url)
    const hasHydrated = useStore((state) => state.hasHydrated)

    if (!hasHydrated) {
        return (
            <div className="flex min-h-dvh items-center justify-center bg-background">
                <Spinner className="size-6" />
            </div>
        )
    }

    if (!url && !clerkMode) {
        return <Navigate replace={true} to="/login" />
    }

    return <Outlet />
}

function LoginGate() {
    const hasHydrated = useStore((state) => state.hasHydrated)

    if (!hasHydrated) {
        return (
            <div className="flex min-h-dvh items-center justify-center bg-background">
                <Spinner className="size-6" />
            </div>
        )
    }

    return <LoginPage />
}

function RouteError() {
    const t = useT()
    const error = useRouteError()
    const status =
        typeof error === 'object' && error !== null && 'status' in error
            ? String((error as { status?: unknown }).status)
            : ''

    return (
        <div className="flex min-h-dvh items-center justify-center bg-background px-4">
            <div className="w-full max-w-sm text-center">
                <h1 className="text-lg font-semibold">{t('app.routeErrorTitle')}</h1>
                <p className="mt-2 text-sm text-muted-foreground">
                    {status === '404' ? t('app.routeError404') : t('app.routeErrorBody')}
                </p>
                <a className="mt-4 inline-block text-sm font-medium underline" href="/">
                    {t('app.routeErrorHome')}
                </a>
            </div>
        </div>
    )
}

export const router = createBrowserRouter([
    {
        path: '/login/*',
        element: <LoginGate />,
        errorElement: <RouteError />,
    },
    {
        path: '/signup/*',
        element: <ClerkSignUpPage />,
        errorElement: <RouteError />,
    },
    {
        path: '/api/auth/callback',
        element: <ClerkCallbackPage />,
        errorElement: <RouteError />,
    },
    {
        element: <AuthGate />,
        errorElement: <RouteError />,
        children: [
            {
                path: '/',
                element: <App />,
                children: [
                    { index: true, element: <DashboardPage /> },
                    { path: 'remotes', element: <RemotesPage /> },
                    { path: 'compare', element: <ComparePage /> },
                    { path: 'remotes/new', element: <RemotesNewPage /> },
                    { path: 'remotes/:remoteName', element: <RemotesDetailsPage /> },
                    { path: 'local', element: <RemotesDetailsPage /> },
                    { path: 'remotes/:remoteName/edit', element: <RemotesEditPage /> },
                    { path: 'mounts', element: <MountsPage /> },
                    { path: 'mounts/new', element: <MountsNewPage /> },
                    { path: 'serves', element: <ServesPage /> },
                    { path: 'serves/new', element: <ServesNewPage /> },
                    { path: 'transfers', element: <TransfersPage /> },
                    { path: 'settings', element: <SettingsPage /> },
                ],
            },
        ],
    },
])
