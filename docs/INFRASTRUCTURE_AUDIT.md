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
