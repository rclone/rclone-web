# Open Box API

Base URL: https://api.open-box.space

The API Worker verifies Clerk session tokens and forwards authenticated application operations to the protected rclone RC runtime.

## Discovery

- OpenAPI 3.1: https://api.open-box.space/openapi.json
- API catalog: https://open-box.space/.well-known/api-catalog
- Health: https://api.open-box.space/healthz
- Service status: https://status.open-box.space/api

## Authentication

Send a valid Clerk session token in the HTTP Authorization header:

    Authorization: Bearer <Clerk session token>

The public health endpoint and OpenAPI specification do not require authentication. Application operations require an authenticated user with an authorized Open Box organization role or configured read-only access.

## Health endpoint

    GET /healthz

Returns the API gateway's health status.

## Supported operation groups

The API gateway exposes selected rclone RC methods, including:

- Core: /core/version, /core/stats, /core/transferred, /core/disks
- Configuration: /config/listremotes, /config/providers, /config/get
- Operations: /operations/list, /operations/stat
- Mounts: /mount/listmounts
- Serving: /serve/list

See the OpenAPI document for machine-readable request and response descriptions.
