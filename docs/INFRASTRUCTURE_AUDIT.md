# Open-Box Infrastructure Audit (Master Standard)

Date: 2026-12-13 (Asia/Manila). Scope: the `open-box` project only, under the
multi-project master standard (canonical naming, free-first, centralized
`master-backups-os` backup repository, backup janitor, verified acceptance).
Other projects in the account are out of scope and untouched.

## Inventory (verified 2026-12-13)

### GitHub

- Org `hillstreet-org`, repo `hillstreet-org/open-box`, default branch `main`.
- No open pull requests; merged through #33 (`9c4322f`, token bridge + request
  body fix). Branch protection enforced (required CI + CodeQL, strict).
- Workflows: `build`, `ci`, `codeql`, `container`, `landing-deploy`,
  `pages-deploy`, `test`, `upstream-sync`.
- Repo variables: `CLOUDFLARE_ACCOUNT_ID`, `CLERK_FRONTEND_API_URL`,
  `VITE_API_URL`, `VITE_CLERK_PUBLISHABLE_KEY`, `VITE_RC_URL`,
  `VITE_SENTRY_DSN`. Repo secrets (names only): `CLOUDFLARE_API_TOKEN`,
  `DOCKERHUB_TOKEN`, `DOCKERHUB_USERNAME`, `PAGES_APP_DEPLOY_HOOK`,
  `PAGES_APP_DEPLOY_HOOK`.
- Releases: `v1.3.3` latest. Docker Hub `hillstreet/open-box` tags `1.3.2`,
  `1.3.3`, `latest`, `main` all published.
- Open item: organization-level variable mirrors still need the `admin:org`
  GitHub scope (browser approval pending on the maintainer machine).

### Cloudflare (account `c0e6bd9a7249856cb8497e7fe340e7ce`, zone Free plan)

| Resource | Actual | Canonical | Status |
| --- | --- | --- | --- |
| Pages (app) | `open-box-app` | `{project}-app` | In use at `app.open-box.space` |
| Pages (legacy) | `open-box` | — | Dormant, owns no domain; retire candidate (needs owner approval to delete) |
| Worker (landing) | `open-box-landing-worker` | `{project}-{purpose}-worker` | Apex `open-box.space` |
| Worker (API) | `open-box-api-worker` | `{project}-api-worker` | `api.open-box.space` |
| R2 | `open-box-os` | `{project}-os` | Exists, empty; no consumer yet (B2 is the storage backend) |
| R2 (backups) | `master-backups-os` | central | `open-box/` prefix in use (see Backups) |
| KV / D1 / Analytics Engine | — | `open-box-wk` / `-db` / `-ae` | NOT REQUIRED: no feature consumes them; not created |
| Artifacts | namespace `default`, repo `open-box` | `{project}-af` (logical) | Adopted 2026-12-13 as-is (existing identifiers preserved; no duplicate namespace created). Remote `https://c0e6bd9a7249856cb8497e7fe340e7ce.artifacts.cloudflare.net/git/default/open-box.git`, mirror verified at `e558dfe` |
| Secrets Store | `default_secrets_store` | `master-ss` (logical) | Account store; preserved as-is, no rename. Open-Box workers use script secrets |

DNS (10 records): apex + `api` + `app` proxied; `rc` CNAME to the
`open-box-tunnel` tunnel; Clerk records (`clerk`, `accounts`, DKIM CNAMEs,
`clkmail`, DMARC `p=none`).

### Application routing

- `open-box.space` → landing Worker (public, no sign-in).
- `app.open-box.space` → Pages app; Clerk-only sign-in; API calls carry the
  Clerk Bearer token to `api.open-box.space`.
- `api.open-box.space` → API Worker: verifies Clerk JWT (JWKS RS256), enforces
  org tiers (admin / member / reader list), injects RC Basic credentials from
  Worker secrets, proxies to `rc.open-box.space`.
- `rc.open-box.space` → Cloudflare Tunnel → rclone RC on the maintainer Mac
  (LaunchAgents `space.openbox.rclone`, `space.openbox.cloudflared`).
  Known limit: RC is down when the Mac sleeps/offline; move to an always-on
  free host per `DEPLOYMENT_AND_RUNTIME.md`.

### Integrations

- Clerk production on `open-box.space` (Frontend API, Account Portal, email,
  Google/GitHub social) — verified. Organization "Open Box" with admin/member
  roles; frontend auto-activates the org; avatar menu has Manage account /
  Organization / Sign out.
- Sentry project `hillstreet/open-box` wired (errors only, lazy init when
  `VITE_SENTRY_DSN` is present).
- Linear (KAI-149) updated 2026-12-13; GitBook Git Sync over `./docs`
  connected. The earlier Notion status page (“Open-Box Rclone deployment
  status”) was not found from the currently connected Notion integration on
  2026-12-13; no duplicate was created — reconnect the original workspace
  integration to resume Notion updates.
- Backblaze B2 remotes in the runtime config: `sandbox`, `b2-desktop`,
  `b2-android` with bucket-scoped keys; listings verified.
- Rclone UI desktop MCP on the maintainer machine (`127.0.0.1:5590`) —
  local only, no cloud MCP endpoint for the web app (NOT REQUIRED).
- Cloudflare Artifacts repo `default/open-box` mirrors GitHub `main` + tags.
  Auth: Bearer token via `http.extraHeader` (`scripts/artifacts-sync.sh`);
  token lives only in `~/.config/open-box/artifacts-token` (mode 600, included
  in backups). A 90-day write token was minted 2026-12-13 (expires
  2027-03-13 PHT; renew with `wrangler artifacts repos issue-token`). The
  initial 24-hour token shared in chat expires 2026-12-14 05:11 PHT and is
  not used.

## Backups

Central bucket `master-backups-os`, project prefix `open-box/`. The app has
no D1/KV state; the recoverable state is the rclone runtime config plus the
Worker/Pages wiring files.

- `scripts/backup-open-box.sh` snapshots `~/.config/open-box/rclone.conf` +
  `runtime.env`, `worker/wrangler.jsonc`, `landing/wrangler.jsonc`, workflow
  files, a `manifest.txt` (git commit, UTC stamp) and `checksums.sha256`,
  uploads the tarball to `open-box/<stamp>/`. `--dry-run` builds locally
  without uploading. Secret values move file-to-file via wrangler; they are
  never printed or committed.
- First verified backup: `open-box/20261212T205016Z/` (2026-12-13 04:50 PHT).
  Restore test passed: downloaded tarball, `shasum -c` all OK, restored
  `rclone.conf`/`runtime.env` hash-identical to the live files.

### Retention (PROPOSED — awaiting owner approval, no auto-delete yet)

Keep newest always; one per day for 7 days; one per ISO week for 4 weeks;
one per month for 3 months. `scripts/backup-janitor.sh` enforces the safety
rules (never delete newest/only recovery point; refuses to act with fewer
than 2 backups) and defaults to dry-run. `--apply` additionally requires
`OPENBOX_JANITOR_APPROVED=1`. Dry-run executed 2026-12-13: 1 backup found,
nothing eligible, logged.

## Monitoring

- `scripts/health-check.sh`: landing/app/API healthz/RC reachability +
  unauthenticated-API 401 guard. All PASS on 2026-12-13 after reloading the
  LaunchAgents (RC had returned 530 while the agents were unloaded).
- Sentry for application errors; GitHub Actions status for CI; Linear for
  actionable maintenance tasks.

## Acceptance (master standard §13)

| Area | Status | Evidence |
| --- | --- | --- |
| GitHub | COMPLETE | Repo, protection, CI green, no open PRs |
| Cloudflare | COMPLETE | Resources + domains above; deviations documented, IDs preserved |
| Clerk | IN PROGRESS | Prod auth verified; owner must rotate secrets pasted in chat (Clerk key, Google/GitHub OAuth secrets) in their consoles |
| DNS | COMPLETE | 10 records, TLS via proxied entries |
| Application | IN PROGRESS | v1.3.3 live; signed-in browser reload is the remaining user-side check |
| API | COMPLETE | `healthz` 200; unauthenticated 401; org tiers enforced |
| MCP | COMPLETE (local) | Rclone UI desktop MCP connected; cloud MCP NOT REQUIRED |
| Database | NOT REQUIRED | No D1/KV consumer |
| Storage | COMPLETE | B2 remotes verified read/list; R2 reserved |
| Docker | COMPLETE | Tags `1.3.2`/`1.3.3`/`latest`/`main` published |
| Integrations | IN PROGRESS | Clerk, Sentry, Linear, GitBook, Docker Hub connected; Notion page unreachable from current integration (see above) |
| CI/CD | COMPLETE | Required checks pass before merge |
| Deployment | COMPLETE | Pages/Worker deploys verified at `9c4322f` |
| Backups | COMPLETE | First backup + restore test 2026-12-13 |
| Janitor | IN PROGRESS | Dry-run implemented; retention proposed, auto-delete awaits approval |
| Security | IN PROGRESS | No unresolved code issues; credential rotation is owner action |
| Documentation | COMPLETE | This audit + `DEPLOYMENT_AND_RUNTIME.md` |
| Cleanup | IN PROGRESS | Dormant Pages `open-box` identified; deletion needs owner authorization |

Overall: 11 COMPLETE / 6 IN PROGRESS / 1 NOT REQUIRED — approximately 65% of
applicable areas fully verified. Remaining items are owner actions (secret
rotation, retention approval, cleanup authorization, signed-in browser
check, Notion workspace reconnect, `gh admin:org` approval), not engineering
gaps.

## 2026-12-16 agent-readiness and service architecture addendum

### Public domains and Workers

| Hostname | Service | Resource | State |
| --- | --- | --- | --- |
| open-box.space | Public landing and agent discovery | open-box-landing-worker | Existing Worker extended with sitemap, robots policy, Markdown negotiation, API catalog and Link headers |
| app.open-box.space | Customer application | Pages open-box-app | Existing, preserved |
| api.open-box.space | Authenticated application API | open-box-api-worker | Existing Worker extended with public OpenAPI description |
| mcp.open-box.space | Clerk-protected MCP | open-box-mcp | Existing route and authentication preserved |
| hooks.open-box.space | Webhook ingress | open-box-hooks-worker | Reserved, health endpoint only; no provider handlers or secrets configured |
| docs.open-box.space | Curated public documentation | open-box-docs-worker | New static documentation Worker |
| status.open-box.space | Public status and history | open-box-status-worker | Request-driven monitoring; no additional Cron Trigger |

### Storage and observability

- Existing R2 buckets open-box-os and master-backups-os were retained.
- New KV namespace open-box-wk backs the status snapshot cache.
- New D1 database open-box-db stores public service status history only.
- Analytics Engine dataset open-box-ae is provisioned on first status metric write.
- Basin Catalog is already active for both open-box-os and master-backups-os; no duplicate catalog was created.
- Artifacts namespace default and repository open-box already exist and are ready; no duplicate namespace or repository was created.
- New backups use master-backups-os/open-box-os/<UTC-stamp>/. The legacy master-backups-os/open-box/<UTC-stamp>/ recovery point is preserved and remains recognized by the janitor. Retention deletion remains disabled unless the owner explicitly approves the policy.

### Security boundaries

- No Clerk secret key, rclone credentials, webhook signing secret or API token is embedded in source.
- The hooks service returns 503 provider_not_configured for provider webhook paths until a provider-specific signature verifier and secret are configured.
- The status service stores only service names, HTTP status, latency and timestamps; it does not store response bodies or credentials.
- Internal infrastructure audit and deployment notes are not copied to the public documentation site.
- No existing Worker, Pages project, DNS record, Clerk instance or backup object is deleted or renamed.


## Current verification (2026-12-16)

This section supersedes earlier acceptance rows where the inventory has changed. The 2026-12-13 section above is retained as a historical baseline.

### Verified service state

- `open-box.space` returns HTTP 200 from `open-box-landing-worker`.
- `app.open-box.space/login` returns HTTP 200 from Pages project `open-box-app`.
- `api.open-box.space/healthz` returns HTTP 200 from `open-box-api-worker`.
- `mcp.open-box.space` is routed to `open-box-mcp`; unauthenticated access returns an authentication challenge. Clerk MCP discovery checks pass for the production instance.
- `rc.open-box.space` is tunneled to the maintainer Mac. The local Rclone GUI is responding; unauthenticated RC access returns HTTP 401 as expected. The runtime is not cloud-hosted and stops when the Mac is offline or asleep.
- `docs.open-box.space`, `hooks.open-box.space`, and `status.open-box.space` are not yet deployed. Their Workers and GitHub deployment workflows are included in PR #36; do not record them as live until the post-merge checks pass.

### Current resource inventory

- Existing Workers include `open-box-landing-worker`, `open-box-api-worker`, `open-box-mcp`, and `open-box-mcp-production`. The custom MCP route points to `open-box-mcp`; `open-box-mcp-production` has no current custom route and remains a cleanup candidate pending dependency verification.
- R2 `open-box-os` and `master-backups-os` exist. `open-box-os` is currently empty. The central bucket contains legacy backup objects; the new backup package dry-run produced 23 files for `master-backups-os/open-box-os/<UTC-stamp>/`. No new archive upload is claimed yet.
- KV `open-box-wk` exists. D1 `open-box-db` contains the `status_checks` table and indexes. `open-box-ae` remains configured for first-write provisioning and requires post-deployment verification.
- Cloudflare Artifacts namespace `default` and repository `open-box` exist. `scripts/artifacts-sync.sh verify` successfully resolved the remote `HEAD` and `main` refs.
- Basin Catalog is active for both `open-box-os` and `master-backups-os`.
- Existing AI Gateways `default` and `mkcase-gateway` are preserved. No Open Box-specific AI gateway is needed for the current non-inference application.

### Cross-platform integration state

- GitHub repository `hillstreet-org/open-box` is accessible. PR #36 is the only open delivery PR; it contains the reviewed service architecture and regression fixes.
- Docker Hub `hillstreet/open-box` is public and has 15 tags. The container workflow publishes to Docker Hub and GHCR; the repository secrets for Docker Hub publishing are present.
- Clerk production domain and DNS are verified. Google and GitHub OAuth are configured. MCP metadata discovery passes; an interactive OAuth sign-in and authenticated tool call still require a browser-session acceptance test.
- Sentry project `hillstreet/open-box` exists, the frontend DSN variable is configured, and no unresolved issues were returned for the last 30 days. Event-ingestion volume was not independently verified.
- Linear project and master issue KAI-149 exist; KAI-149 remains in progress pending deployment and final acceptance.
- Notion canonical project record is maintained under the HillStreet Projects hub.
- GitBook GitHub synchronization is active. The site is unpublished under the free-first policy because its configured site tier is Ultimate while the organization is on a free plan. Public documentation will use the Cloudflare docs Worker; no paid GitBook upgrade or publish action was taken.

### Acceptance remaining

1. Finish PR #36 CI and obtain explicit merge authorization for its current head.
2. Deploy docs, hooks, and status Workers; verify generated DNS records, TLS, health endpoints, request-driven checks, and D1/Analytics writes.
3. Complete browser sign-in and one authenticated API/MCP operation.
4. Complete the first private R2 backup upload and verify object keys, sizes, and checksums.
5. Keep retention deletion disabled until the owner approves the retention policy.
6. Keep the Mac-hosted runtime identified as an interim solution until a genuinely free persistent host is provisioned.
