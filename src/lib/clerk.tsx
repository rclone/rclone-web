import { Building2Icon } from 'lucide-react'
import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { setClerkTokenGetter } from '@/rclone/client'

const publishableKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

const CLERK_LOAD_TIMEOUT_MS = 10_000

const LazyClerkProvider = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => {
              function TokenBridge() {
                  const clerk = m.useClerk()

                  useEffect(() => {
                      setClerkTokenGetter(async () => (await clerk.session?.getToken()) ?? null)
                      return () => setClerkTokenGetter(null)
                  }, [clerk])

                  return null
              }

              return {
                  default: ({ children }: { children: ReactNode }) => (
                      <m.ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/login">
                          <TokenBridge />
                          {children}
                      </m.ClerkProvider>
                  ),
              }
          })
      )
    : null

const LazyClerkControls = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => ({
              default: ({ redirectOnSignIn }: { redirectOnSignIn?: string }) => {
                  const auth = m.useAuth()
                  const clerk = m.useClerk()

                  useEffect(() => {
                      if (auth.isLoaded && auth.isSignedIn && redirectOnSignIn) {
                          window.location.assign(redirectOnSignIn)
                      }
                  }, [auth.isLoaded, auth.isSignedIn, redirectOnSignIn])

                  return (
                      <>
                          <m.Show when="signed-out">
                              <m.SignInButton mode="modal" />
                          </m.Show>
                          <m.Show when="signed-in">
                              <>
                                  <m.UserButton>
                                      <m.UserButton.MenuItems>
                                          <m.UserButton.Action label="manageAccount" />
                                          <m.UserButton.Action
                                              label="Organization"
                                              labelIcon={<Building2Icon className="size-4" />}
                                              onClick={() => clerk.openOrganizationProfile()}
                                          />
                                          <m.UserButton.Action label="signOut" />
                                      </m.UserButton.MenuItems>
                                  </m.UserButton>
                              </>
                          </m.Show>
                      </>
                  )
              },
          }))
      )
    : null

const LazyClerkSignIn = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => ({
              default: () => (
                  <m.SignIn
                      routing="path"
                      path="/login"
                      signUpUrl="/signup"
                      fallbackRedirectUrl="/"
                  />
              ),
          }))
      )
    : null

const LazyClerkSignUp = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => ({
              default: () => (
                  <m.SignUp
                      routing="path"
                      path="/signup"
                      signInUrl="/login"
                      fallbackRedirectUrl="/"
                  />
              ),
          }))
      )
    : null

const LazyClerkCallback = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => ({
              default: () => (
                  <m.AuthenticateWithRedirectCallback
                      signInFallbackRedirectUrl="/"
                      signUpFallbackRedirectUrl="/"
                  />
              ),
          }))
      )
    : null

function GatePrompt({ signInButton }: { signInButton: ReactNode }) {
    const t = useT()

    return (
        <div className="mx-auto flex max-w-sm flex-col items-center gap-3 p-8 text-center">
            <h2 className="text-lg font-semibold">{t('app.clerkGateTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('app.clerkGateBody')}</p>
            {signInButton}
        </div>
    )
}

type ClerkGateMode = 'gate' | 'signedInOnly'

const LazyClerkGate = publishableKey
    ? lazy(() =>
          import('@clerk/react').then((m) => ({
              default: ({
                  children,
                  mode,
                  onLoaded,
              }: {
                  children: ReactNode
                  mode: ClerkGateMode
                  onLoaded: () => void
              }) => {
                  const auth = m.useAuth()
                  const orgList = m.useOrganizationList({ userMemberships: {} })

                  useEffect(() => {
                      if (auth.isLoaded) {
                          onLoaded()
                      }
                  }, [auth.isLoaded, onLoaded])

                  const soleOrgId =
                      orgList.isLoaded && orgList.userMemberships?.data?.length === 1
                          ? orgList.userMemberships.data[0].organization.id
                          : undefined

                  useEffect(() => {
                      if (auth.isLoaded && auth.isSignedIn && soleOrgId) {
                          void orgList.setActive?.({ organization: soleOrgId })
                      }
                  }, [auth.isLoaded, auth.isSignedIn, soleOrgId, orgList.setActive])

                  if (!auth.isLoaded) {
                      return null
                  }

                  if (mode === 'signedInOnly') {
                      return auth.isSignedIn ? children : null
                  }

                  if (auth.isSignedIn) {
                      return children
                  }

                  return <GatePrompt signInButton={<m.SignInButton mode="modal" />} />
              },
          }))
      )
    : null

class ClerkBoundary extends Component<
    { children: ReactNode; fallback: ReactNode },
    { failed: boolean }
> {
    state = { failed: false }

    static getDerivedStateFromError() {
        return { failed: true }
    }

    render() {
        return this.state.failed ? this.props.fallback : this.props.children
    }
}

export function ClerkProviderWrapper({ children }: { children: ReactNode }) {
    const t = useT()

    if (!LazyClerkProvider) {
        return children
    }

    return (
        <ClerkBoundary fallback={children}>
            <Suspense
                fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                        {t('app.clerkLoading')}
                    </div>
                }
            >
                <LazyClerkProvider>{children}</LazyClerkProvider>
            </Suspense>
        </ClerkBoundary>
    )
}

function ClerkOptionalGate({ mode, children }: { mode: ClerkGateMode; children: ReactNode }) {
    const t = useT()
    const [ready, setReady] = useState(false)
    const [timedOut, setTimedOut] = useState(false)
    const onLoaded = useCallback(() => setReady(true), [])

    useEffect(() => {
        if (ready) {
            return
        }
        const id = window.setTimeout(() => setTimedOut(true), CLERK_LOAD_TIMEOUT_MS)
        return () => window.clearTimeout(id)
    }, [ready])

    if (!LazyClerkGate || (timedOut && !ready)) {
        return children
    }

    return (
        <ClerkBoundary fallback={children}>
            <Suspense
                fallback={
                    mode === 'gate' ? (
                        <div className="p-8 text-center text-sm text-muted-foreground">
                            {t('app.clerkLoading')}
                        </div>
                    ) : null
                }
            >
                <LazyClerkGate mode={mode} onLoaded={onLoaded}>
                    {children}
                </LazyClerkGate>
            </Suspense>
        </ClerkBoundary>
    )
}

export function ClerkGate({ children }: { children: ReactNode }) {
    return <ClerkOptionalGate mode="gate">{children}</ClerkOptionalGate>
}

export function ClerkSignedInOnly({ children }: { children: ReactNode }) {
    return <ClerkOptionalGate mode="signedInOnly">{children}</ClerkOptionalGate>
}

function ClerkPanel({ lazyComponent }: { lazyComponent: typeof LazyClerkSignIn }) {
    const t = useT()

    if (!lazyComponent) {
        return null
    }

    const Panel = lazyComponent
    return (
        <ClerkBoundary fallback={null}>
            <Suspense
                fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                        {t('app.clerkLoading')}
                    </div>
                }
            >
                <Panel />
            </Suspense>
        </ClerkBoundary>
    )
}

export function ClerkSignInPanel() {
    return <ClerkPanel lazyComponent={LazyClerkSignIn} />
}

export function ClerkSignUpPanel() {
    return <ClerkPanel lazyComponent={LazyClerkSignUp} />
}

export function ClerkAuthCallback() {
    return <ClerkPanel lazyComponent={LazyClerkCallback} />
}

export function ClerkControls({ redirectOnSignIn }: { redirectOnSignIn?: string }) {
    if (!LazyClerkControls) {
        return null
    }

    return (
        <ClerkBoundary fallback={null}>
            <Suspense fallback={null}>
                <LazyClerkControls redirectOnSignIn={redirectOnSignIn} />
            </Suspense>
        </ClerkBoundary>
    )
}
