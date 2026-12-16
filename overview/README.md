# Open Box

Open Box is HillStreet’s browser-based interface for the official [rclone](https://rclone.org/) engine. It brings remote storage browsing, transfers, synchronization, mounts, serves, and transfer history into one application while keeping rclone as the storage and protocol engine.

## Start here

- **Public website:** https://open-box.space/
- **Customer application:** https://app.open-box.space/
- **API health:** https://api.open-box.space/healthz
- **API description:** https://api.open-box.space/openapi.json
- **MCP endpoint:** https://mcp.open-box.space/mcp (Clerk OAuth required)
- **Documentation service:** https://docs.open-box.space/ (deployment pending the current reviewed release)
- **Service status:** https://status.open-box.space/ (deployment pending the current reviewed release)

## What Open Box does

- Browse remotes and files in a two-panel interface.
- Copy, move, sync, and bisync with dry-run previews.
- Manage mounts and supported serve protocols.
- Review transfer history and remote configuration through the rclone runtime.
- Expose authenticated application operations and agent tools without publishing the raw rclone RC interface.

## Service architecture

The public website and customer application are separate from the rclone runtime. Cloudflare Pages serves the browser application; Cloudflare Workers provide the landing, API, and MCP entry points; Clerk provides customer authentication. The Rclone RC endpoint remains behind an authenticated Cloudflare Tunnel and a server-side API gateway.

The current free-first runtime is hosted on a maintainer-controlled Mac. It must remain online for storage operations to work. A persistent, always-on cloud runtime has not been provisioned; Cloudflare Workers and Pages are not substitutes for a long-running rclone process or durable configuration volume.

## Project resources

- **Source repository:** https://github.com/hillstreet-org/open-box
- **Container image:** https://hub.docker.com/r/hillstreet/open-box
- **Rclone upstream:** https://github.com/rclone/rclone-web
- **Desktop and mobile Rclone UI:** https://github.com/rclone/rclone-ui/releases

## Documentation

The Documentation space contains deployment boundaries, integration inventory, infrastructure audit, security controls, and operator procedures. These documents are maintained from the same GitHub repository; the Overview space intentionally contains only this product introduction to avoid duplicating the documentation tree.
