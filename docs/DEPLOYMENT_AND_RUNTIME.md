# Open Box deployment and runtime boundaries

## Current verified topology (2026-12-16)

This table is the current operating reference. Older deployment notes below are retained as historical context where explicitly dated.

| Hostname | Current service | Verified state |
| --- | --- | --- |
| `open-box.space` | `open-box-landing-worker` | HTTP 200 |
| `app.open-box.space` | Cloudflare Pages `open-box-app` | `/login` returns HTTP 200 |
| `api.open-box.space` | `open-box-api-worker` | `/healthz` returns HTTP 200 |
| `mcp.open-box.space` | `open-box-mcp` | Clerk-protected; unauthenticated request is challenged |
| `rc.open-box.space` | Cloudflare Tunnel to the maintainer Mac | Unauthenticated request returns HTTP 401; runtime is Mac-hosted |
| `docs.open-box.space` | `open-box-docs-worker` | Deployment pending PR #36 |
| `hooks.open-box.space` | `open-box-hooks-worker` | Deployment pending PR #36; provider routes remain unconfigured |
| `status.open-box.space` | `open-box-status-worker` | Deployment pending PR #36 |

The local Rclone GUI and Cloudflare Tunnel LaunchAgents are currently loaded on the maintainer Mac. This makes the application usable while that Mac remains awake and online; it is not an always-on cloud runtime. Cloudflare Workers and Pages host the web/API entry points but do not provide persistent Rclone container compute or a durable Rclone configuration volume. Do not repurpose the existing Railway `open-box` service: its runtime is OpenList and its 50 GB volume belongs to that separate service.

The current reviewed delivery PR is [#36](https://github.com/hillstreet-org/open-box/pull/36). The docs, hooks, and status Worker configurations and deployment workflows are in that PR and must not be described as live until the post-merge deployment and health checks succeed.


## Repository identity

This repository is the HillStreet fork of `rclone/rclone-web`. It contains the Rclone Web browser interface. The application requires a running Rclone process; a static Cloudflare Worker or Pages deployment alone cannot provide the Rclone RC API or persistent local configuration.

## Container

The root Dockerfile builds the web frontend with Node.js and runs it with the official Rclone container image. The runtime requires:

- `RCLONE_GUI_USER` and `RCLONE_GUI_PASS` supplied as runtime secrets.
- Persistent `/config/rclone` for Rclone remote configuration.
- Persistent `/data` for any data deliberately made available to the container.
- Application port 5572 and Rclone API port 5573.

The Compose example binds the API port to loopback by default. Do not expose the Rclone API publicly without an authenticated, network-restricted design. Do not commit runtime credentials or Rclone configuration.

## Cloudflare boundary

Cloudflare DNS and proxying can front the public web endpoint. Cloudflare Pages/Workers can host static assets or proxy suitable HTTP traffic, but do not replace the persistent Rclone process, mounted volumes, or Rclone RC API. Keep the Rclone API private to the application network or a protected access layer.

## Existing production resource warning

The existing Railway project named `open-box` currently runs the image `hillstreet/open-box:main-034feaa`, starts `/entrypoint.sh server`, mounts a 50 GB volume at `/opt/openlist/data`, and serves the custom domain `open-box.space` on port 5244. Its runtime logs identify OpenList. This is not the Rclone Web runtime defined by this repository.

Do not attach this repository's container to that existing service or repurpose its volume until the product/runtime ownership is deliberately reconciled. Preserve the current service, volume, environment variables, and domain.

## Deployment gate

A separate Rclone Web runtime must have its own persistent configuration volume and explicitly supplied runtime credentials. Deploy only after confirming the intended product, service, storage, domain, and operating-cost budget. No deployment is triggered by this documentation or by the container build workflow.

## Validation

- `npm ci`
- `npm run lint`
- `npm test` (requires the Rclone executable and Playwright Chromium)
- `docker build -t open-box:rclone-web .`
- Start only in a disposable test environment with temporary credentials and test data.

## Historical development Worker configuration (not the production app)

The Vite frontend can be deployed as Cloudflare Worker static assets using `wrangler.jsonc`:

- Worker name: `open-box-web`.
- Static asset directory: `./dist`.
- SPA fallback: enabled for client-side routes.
- Default deployment hostname: `open-box-web.<account-subdomain>.workers.dev`.
- No custom domain or DNS record is attached by this configuration.
- `npm run deploy:cloudflare:preview` deploys the preview worker `open-box-web-preview`; `npm run deploy:cloudflare` targets `open-box-web`.

Static asset hosting is separate from the Rclone runtime. The browser UI still needs an authenticated Rclone RC endpoint. Do not put RC credentials in Worker variables, frontend bundles, D1, or source control, and do not expose the RC API directly. A private gateway or Cloudflare Access-protected path to a persistent Rclone service is required for production use.

Cloudflare Workers Free can serve static assets, but it does not provide free persistent container compute. Cloudflare Containers require the Workers Paid plan. Docker Hub stores and distributes the image; it does not run it. Do not treat either static hosting or an image registry as the Rclone execution host.

## Official rclone engine pin

The Dockerfile uses the official `rclone/rclone` image pinned to `1.76.1`. Update `RCLONE_VERSION` only after checking the official rclone changelog, release notes, and compatibility tests. Keep upstream rclone and `rclone/rclone-web` as canonical upstreams; HillStreet changes remain in this repository and are proposed through reviewed PRs.


## Historical Pages deployment notes (superseded by the current topology above)

Cloudflare Pages project `open-box` is connected to `hillstreet-org/open-box` on the `main` branch. Its production build uses `npm run build`, repository root `/`, and output directory `dist`. The custom domain is `open-box.space`, backed by a proxied CNAME to `open-box-2ek.pages.dev`.

Pages is the public static frontend host. It does not run Rclone, persist remote configurations, or expose the Rclone RC API. Keep the Rclone runtime as a separate service with persistent storage and authenticated private connectivity. Do not attach the Pages frontend to an unprotected RC endpoint.

A successful GitHub CI build does not by itself prove that Pages has deployed. Verify the latest Pages deployment state, production URL, custom-domain HTTP validation, and TLS certificate before marking the site live.

## Historical live wiring baseline (verified 2026-12-12; superseded by the current topology above)

- Pages production env: `VITE_RC_URL=https://rc.open-box.space` prefills the login RC URL (returning visitors keep a non-empty saved URL). `VITE_SENTRY_DSN` is the public Sentry client DSN for project `hillstreet/open-box`; the SDK chunk loads lazily only when it is set. Errors only, no tracing or replay.
- The Pages project has no GitHub webhook installed. `.github/workflows/pages-deploy.yml` triggers the project deploy hook (`github-main`, branch `main`) on every push to `main`, using the `PAGES_DEPLOY_HOOK` repository secret. Deployments show trigger type `deploy_hook`.
- Interim free runtime: official `rclone gui` v1.76.1 runs on the maintainer Mac under LaunchAgents `space.openbox.rclone` and `space.openbox.cloudflared` (both `caffeinate`-guarded). The existing `open-box-tunnel` exposes only `rc.open-box.space` to `http://127.0.0.1:5573`; a catch-all ingress returns 404. GUI remains on loopback `127.0.0.1:5572`.
- RC credentials live only in `~/.config/open-box/runtime.env` (mode 600) on that Mac; never commit them. Unauthenticated and wrong-password requests return 401. Remote config persists in `~/.config/open-box/rclone.conf` across restarts.
- Limitation: this runtime stops when the Mac sleeps or goes offline. Move the same `rclone gui` process (own config volume + credentials) to an always-on free host when one is provisioned; only the tunnel origin changes.

## Desktop and mobile apps

The official Rclone UI desktop and mobile apps are separate products from this web deployment. They are not hosted by Cloudflare Pages or Docker Hub and cannot be merged into this repository. Download them from the official sources linked on the login page and at https://rcloneui.com/#get:

- Desktop: macOS, Windows and Linux builds on the `rclone/rclone-ui` GitHub releases page.
- Mobile: Android and iPhone/iPad apps linked from https://rcloneui.com/#get (store listings), which connect to an rclone RC endpoint.

This deployment remains the browser frontend plus the authenticated RC endpoint described above.

## Cloud storage sign-in without your own client ID

The web wizard only collects provider fields and submits them to the RC (`/config/create`); it does not run the provider authorization flow itself. Authorize on the machine that runs rclone, then paste the token into the wizard:

1. On the host machine, run `rclone authorize drive` (replace `drive` with the provider type). Sign in to the provider in the host browser and copy the token JSON it prints. The official Rclone UI desktop app on the host can do the same authorization.
2. In this web UI, start a new remote, choose the provider, leave the client ID and client secret fields blank to use rclone's built-in default client, paste the token, and save.
3. The token is stored in the rclone configuration on the host (`rclone.conf`), never in the browser bundle or this repository.

Caveats: the blank-fields flow uses rclone's built-in default client, so the provider may show an unverified-app warning and may apply stricter rate limits. Some providers or scopes require your own client; creating one in the provider developer console is free, then run `rclone authorize` with it and fill the fields in the wizard. Never commit client secrets or tokens.

Browser storage warning: opening a remote for editing caches its full configuration in this browser's local storage (query cache, up to 30 days), which includes the token field. Avoid editing remotes on shared devices, or clear site data for this origin when finished.

## Public landing and app domains

- `https://open-box.space` is the public landing page. It is served by Worker `open-box-landing-worker` from the static assets in `landing/public`, using the naming standard `{project}-{purpose}-worker`. Deploys run from `.github/workflows/landing-deploy.yml` when `landing/**` changes on `main`.
- `https://app.open-box.space` is the application (Cloudflare Pages project `open-box-app`, custom domain `app.open-box.space`): rclone RC login, then the Clerk sign-in gate, then the dashboard. Production env vars mirror the `open-box` project (`VITE_RC_URL`, `VITE_SENTRY_DSN`, `VITE_CLERK_PUBLISHABLE_KEY`), and merges deploy via the `PAGES_APP_DEPLOY_HOOK` secret. Bookmarks and saved RC URLs that pointed at the apex must move to the `app.` subdomain. The older `open-box` Pages project no longer owns the apex domain.
- `https://rc.open-box.space` remains the authenticated RC API endpoint, unchanged by the split.

Resource naming for future Open-Box infrastructure on Cloudflare (kebab-case, project `open-box`): R2 storage `open-box-os`, Workers KV `open-box-wk`, D1 database `open-box-db`, Artifacts `open-box-af`, Secrets Store `master-ss`, Analytics Engine `open-box-ae`, Workers `{project}-{purpose}-worker`. Create resources only when a feature needs them; the existing Pages project name `open-box` is retained because the deploy hook is bound to it.

## Client login flow (Clerk only)

- `https://app.open-box.space` is for client customers. There is no rclone username/password form in the client flow: write `VITE_API_URL` (API Worker) together with `VITE_CLERK_PUBLISHABLE_KEY` in the Pages build env, and the login page shows the Clerk sign-in component only (`/login`), with sign-up at `/signup` and OAuth callbacks handled at `/api/auth/callback`. After Clerk sign-in the client lands directly on the app at `/`. Social providers such as Google appear in these components automatically once enabled for the Clerk instance in the Clerk dashboard.
- API calls go to Worker `open-box-api-worker` at `https://api.open-box.space` with the Clerk session token as a Bearer token. The Worker verifies the token against Clerk JWKS (RS256; `iss`, `exp`, `nbf`, and `azp` when present), then proxies to `https://rc.open-box.space` injecting the rclone Basic credentials from Worker secrets (`RC_USER`, `RC_PASS`). Those secrets exist only in the Worker secret store and the host `runtime.env`. Access tiers are enforced by the Worker from the Clerk session token: organization admins (`org:admin`, or user IDs in `CLERK_ALLOWED_USER_IDS`) get full access; organization members get write access except admin-only endpoints (`/config/dump|delete|setpath`, `/core/command`, `/operations/purge`); user IDs listed in `CLERK_READER_USER_IDS` get read-only access to list/browse endpoints. Users without an organization session are denied. The frontend automatically activates the user's single organization membership so the token carries the organization role. Custom Clerk roles beyond the default admin/member require a paid Clerk plan; the tiers above use the default roles plus the reader list.
- Builds without `VITE_API_URL` keep the previous direct-to-RC flow with the rclone login form (operator/debug mode).

## Always-on hosting options

The current RC runtime runs on the maintainer Mac and stops when it sleeps or goes offline. To move it to an always-on free host, run the same Docker image (`hillstreet/open-box`, ports 5572/5573, `RCLONE_GUI_USER`/`RCLONE_GUI_PASS` as host secrets, persistent `/config/rclone` volume — see `docker-compose.rclone.yml`) and point the Cloudflare Tunnel `rc.open-box.space` origin at the new host. The API Worker (`RC_ORIGIN`) and the web app do not change.

- Oracle Cloud Always Free (ARM VM): persistent disk keeps remote configuration across restarts. Recommended when persistence matters.
- Render / Koyeb free containers: quick to deploy, but free plans have no persistent disk, so remote configuration resets on redeploy unless you back it up and restore it.

After moving hosts, rotate nothing by default: tunnel token and RC credentials move with the host config. Update this file and the tunnel ingress only.

## Adopted Rclone UI features

The web app adopts the unified features that fit a browser deployment: two-folder Compare (top-level differences by name and size), shareable public links from the file browser (`operations/publiclink`, provider permitting), plus the existing Commander-style explorer, Copy/Move/Sync/Bisync with dry-run previews, mounts, serves and transfer history. Desktop-only Rclone UI features — background schedules/watchers, templates gallery, notifications, menu-bar mode and the phone tunnel — remain in the official desktop/mobile apps linked from the landing page; the desktop app's local MCP server is connected to the maintainer agent separately. Android is distributed via Google Play; official GitHub releases contain no APK asset to mirror.

## User management, sessions and access scope

- Clerk organization "Open Box" holds the team: `org:admin` members get full API access through the Worker (including admin-only endpoints), `org:member` members get write access except admin-only endpoints, and user IDs listed in the Worker secret `CLERK_READER_USER_IDS` get read-only access. Signed-in users without an organization session are denied by the Worker. The header user avatar dropdown contains Manage account, Organization (opens the organization profile with members and roles), and Sign out; the frontend automatically activates the user's organization so session tokens carry the organization role.
- Invite users from the Clerk dashboard (Organizations → Open Box → Invite) or with the Backend API using a Clerk secret key held only on the server side: `POST /v1/organizations/{organization_id}/invitations` with `email_address`, `role` (`org:admin` or `org:member`) and `inviter_user_id`. Custom roles beyond admin/member require a paid Clerk plan.
- Sessions: every user can review and revoke their own sessions (with IP address, device/user-agent and last-active location context recorded by Clerk) from the account portal linked at `accounts.open-box.space`, reachable via the avatar menu → Manage account → Security. Administrators can also inspect and revoke any user's sessions in the Clerk dashboard (Users → user → Sessions). Revoking a session stops token refresh and takes effect in the portal/dashboard right away; an already-issued token can still pass Worker verification until it expires (Clerk session tokens are short-lived, about a minute), so treat revocation as effective within that window.

## Infrastructure audit, backups and health checks

See `INFRASTRUCTURE_AUDIT.md` for the dated inventory against the multi-project master standard (canonical naming with documented deviations, acceptance table). Operational scripts live in `scripts/`:

- `scripts/health-check.sh` — landing/app/API/RC reachability checks (RC 401 = healthy; 530 = tunnel origin down).
- `scripts/backup-open-box.sh` — snapshot runtime config + wiring files with checksums to `master-backups-os/open-box/<stamp>/` (`--dry-run` supported).
- `scripts/backup-janitor.sh` — retention enforcement, dry-run by default; auto-delete requires the proposed retention policy to be approved (`OPENBOX_JANITOR_APPROVED=1`).

## Cloudflare Artifacts mirror

Artifacts repo `default/open-box` (namespace preserved as created; remote `https://c0e6bd9a7249856cb8497e7fe340e7ce.artifacts.cloudflare.net/git/default/open-box.git`) mirrors GitHub `main` and release tags. Use `scripts/artifacts-sync.sh verify|push|fetch`; it authenticates with a Bearer token via `http.extraHeader` from `~/.config/open-box/artifacts-token` (mode 600, backed up with the runtime config) and never puts the token in the remote URL. Renew the token before expiry (current: 2027-03-13 PHT) with `wrangler artifacts repos issue-token open-box --namespace default --scope write --ttl 7776000`, then store the new plaintext in the token file.

## Agent discovery, public documentation, hooks and status — PR #36 (not yet deployed)

The public endpoint layout is:

- open-box.space — public landing Worker open-box-landing-worker.
- app.open-box.space — existing Cloudflare Pages project open-box-app.
- api.open-box.space — authenticated API Worker open-box-api-worker; /healthz and /openapi.json are public.
- mcp.open-box.space — existing Clerk-protected MCP service; preserve its authentication boundary.
- hooks.open-box.space — planned webhook ingress Worker open-box-hooks-worker; not deployed yet. Provider routes will remain unavailable until provider-specific signature verification and secrets are configured.
- docs.open-box.space — planned curated documentation Worker open-box-docs-worker; not deployed yet. Internal infrastructure audit files are excluded from the public docs assets.
- status.open-box.space — planned public status Worker open-box-status-worker; not deployed yet. It will check the public site, app, API, MCP auth boundary, docs, hooks and rclone RC reachability.

The landing Worker publishes robots.txt, sitemap.xml, /.well-known/api-catalog, and Markdown for requests with Accept: text/markdown. HTML remains the default. The homepage returns RFC 8288 Link headers for the API catalog, OpenAPI description, service documentation and agent reference index. These landing routes are live; the separate docs, hooks and status Workers await PR #36 deployment.

Cloudflare storage resources:

- R2 open-box-os — existing project storage bucket.
- R2 master-backups-os — existing central backup bucket. New Open Box backups use the open-box-os/<UTC-stamp>/ prefix; the legacy open-box/<UTC-stamp>/ recovery point remains supported.
- KV open-box-wk — status snapshot cache.
- D1 open-box-db — status history only; no rclone credentials, remote configurations or Clerk secrets are stored here.
- Analytics Engine dataset open-box-ae — created automatically when the status Worker writes its first metrics.
- Artifacts namespace default, repository open-box — existing GitHub mirror, preserved without creating a duplicate.
- Basin Catalog — existing active catalogs for open-box-os and master-backups-os, preserved.

R2 is the object/file backup store and supports project prefixes. KV has flat keys, not folders; D1 has tables, not folders. A separate master-backups-wk or master-backups-db is not required for the central backup layout and should only be added if a real backup-indexing consumer is introduced.

Run scripts/validate-agent-readiness.sh after deployment. The status Worker refreshes checks on API/page requests, uses a 90-second KV snapshot cache, and retains 30 days of status history. The public status page polls every 60 seconds while open. No Cron Trigger is configured because the Cloudflare Free account has reached its five-trigger quota.


## Clerk JWT verification compatibility (2026-12-16)

The browser application uses the Vite publishable-key variable. The API Worker verifies Clerk session JWTs by retrieving the Clerk instance JWKS and importing the selected RSA key through Web Crypto. The repository does not use a pinned jwtKey, CLERK_JWT_KEY, or @clerk/backend package, so the pinned-key SDK minimums do not apply. The installed browser SDK is @clerk/react 6.22.1.

The API Worker deployment workflow runs scripts/verify-clerk-jwks.mjs before deployment. This checks the public Clerk JWKS, reports each RSA key ID, algorithm and modulus size, and confirms that Web Crypto can import the signing key. It does not read or print secret environment values.
