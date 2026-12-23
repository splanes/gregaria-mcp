# gregaria-mcp

Remote MCP for Intervals.icu, for the **Claude app** (mobile/web). Ask "how was my HRV today?"
without keeping your PC on, no VPN, free. Multi-athlete and secure: everyone only sees their own
data.

> Stateless relay: Intervals.icu owns the athlete's login and issues the token; Anthropic
> custodies it between requests. This server never stores or logs anyone's credentials.

## Auth mode

There are two modes, selected via `AUTH_MODE`:

- **`passthrough`** (default, preferred): Intervals.icu is the Authorization Server. Claude
  discovers its OAuth metadata via `/.well-known/oauth-protected-resource` (which points at
  Intervals.icu, not us) and runs the full flow directly with them. This server never sees the
  token — it just forwards it as-is on every MCP request.
- **`proxy`** (fallback, only if Intervals.icu requires a confidential OAuth client): this server
  is the AS that Claude sees, but it relays the code/token exchange against Intervals.icu without
  persisting anything — flow state travels encrypted in the URL (`lib/seal.js`), never in storage.

## How it works (both modes)

```
Claude app  ──custom connector──►  /api/mcp   (Vercel serverless, always-on)
   header: Authorization: Bearer <Intervals.icu token>
                                                     └─ tools → forward the Bearer → Intervals.icu
```

### API-key mode (no OAuth) — e.g. Open WebUI

For MCP clients that only support a static Bearer token (no OAuth dance), hit
`/api/mcp?auth=apikey` instead of `/api/mcp`, with `Authorization: Bearer <your Intervals.icu
API key>` (from intervals.icu/settings). Same endpoint, same tools — the `?auth=apikey` query
param just tells this server to treat the Bearer value as a personal API key and send it to
Intervals.icu over HTTP Basic auth (`API_KEY:<key>`), which is what Intervals.icu actually
requires for personal keys (OAuth tokens go over Bearer instead). Still zero storage: the key is
forwarded on every request, never persisted or logged.

In Open WebUI: add an MCP tool server (type "MCP", Streamable HTTP), URL
`https://<your-domain>/api/mcp?auth=apikey`, auth type Bearer, Key = your Intervals.icu API key.

- **Zero credential storage.** No KV, no permanent encryption, no Google login. The only ephemeral
  state (`proxy` mode) is the in-flight OAuth handshake, sealed with `RELAY_SEAL_KEY` and expiring
  in minutes — never written to disk.
- **1 token = 1 athlete**, resolved by Intervals.icu, not by us.
- Read tools plus a handful of write tools (gated by explicit confirmation requested in the tool
  description shown to the model).
- **DoS**: cheap 401 without a token; no request beyond that reaches Intervals.icu unauthenticated.

## Tools

### Code Mode

`describe` discovers the JavaScript API; `execute` runs JavaScript inside QuickJS.
Writes are enabled for authenticated callers, like the existing MCP tools. Set
`GREGARIA_CODE_MODE_ALLOW_WRITES=false` to disable Code Mode writes. The tool
description asks the model to confirm changes, but this is not a technically
enforced per-operation confirmation.
The first response block contains the script's JSON return value or execution
error. API calls reject with JavaScript errors that scripts can handle with
`try/catch` or `Promise.allSettled`. Await calls to observe their rejections.

When a write operation starts, a second response block lists write outcomes
in start order. Each entry contains its API operation name, a status, and
counts of HTTP write requests acknowledged by Intervals and requests with
uncertain outcomes. A single operation can make several HTTP requests.
`success` means the operation completed and Intervals acknowledged any sent
requests. `partial` means at least one write was acknowledged but the operation
did not complete. `error` means the operation failed before sending a write. `uncertain` means at least one write was sent without an
acknowledgement and can accompany acknowledged writes. A 2xx response counts
as an acknowledgement even when reading or serializing a response fails.
Code Mode never retries writes.

QuickJS runs on the Node main thread. An execution error or timeout stops
queued host calls from starting and stops pending writes from sending new HTTP
requests. Requests already sent can still complete. This prototype is not
ready for production use.

The server exposes only `describe` and `execute`. Discover operations for athlete,
activities, wellness, events and analysis with `describe({ path: "athlete" })`
or another object path. Use `describe({ path: "athlete.updateSportSettings" })`
for method details. Operations run through the sandbox bridge and use the
authenticated athlete unless an explicit `athleteId` is supplied.

## Setup

```bash
cp .env.example .env.local
# passthrough: barely anything to fill in (see .env.example).
# proxy: fill in INTERVALS_CLIENT_ID/SECRET, INTERVALS_OAUTH_*, RELAY_SEAL_KEY.
npm install
npm run dev
```

## Deploy (Vercel)

1. Import the repo into Vercel — the default `*.vercel.app` domain works fine, or attach your own.
2. Load the env vars from `.env.local`. `NEXT_PUBLIC_MCP_URL`/`AUTH_URL` are derived from the
   request automatically; only set them if you need to force a specific domain.
3. `AUTH_MODE=passthrough` by default. If Intervals.icu requires a confidential client, switch to
   `proxy` and fill in `INTERVALS_CLIENT_ID/SECRET` + `RELAY_SEAL_KEY`.
4. **Disable Deployment Protection** on the `/api/mcp` route (or use the production domain).

## Add to Claude

[Add custom connector →](https://claude.ai/customize/connectors?modal=add-custom-connector)

Paste `https://<your-domain>/api/mcp` (shown on the deployed `/` page), leave Client ID/Secret
empty. It's OAuth 2.1 + PKCE with dynamic client registration — no token to copy by hand.
Connecting redirects to Intervals.icu (passthrough) or to `/api/oauth/authorize` on your
deployment (proxy) to log in and confirm.

## Known limitations

- **No coach mode (multi-athlete listing) yet.** Intervals.icu's `GET /athletes` needs a scope
  that isn't confirmed on their end, so there are no tools to list or compare multiple athletes at
  once — every tool call resolves a single athlete (the key owner, or an explicit `athlete_id`).
- **`add_or_update_event` return shape changed.** It used to resolve to the bare Intervals event
  object; it now always returns `{ event, warnings, verification }` (see
  `lib/tools/add-or-update-event.js`). This guards against Intervals' `description`-to-`workout_doc`
  text parser, which is confirmed silently lossy in some cases (root cause not fully identified —
  the pre-flight `warnings` are heuristics, not a reliable predictor; `verification`, diffed against
  what Intervals actually stored, is the authoritative signal). Prefer sending `workout_doc` directly
  over free-text `description` for structured workouts — it bypasses that parser entirely.

### Isolated local Codex session

Run `./scripts/codex-gregaria` from the repository. The runner starts the local
MCP server and opens Codex with a temporary configuration containing only this
MCP. It asks for your Intervals.icu API key without echoing it, or uses
`INTERVALS_API_KEY` if already set in the session. It never writes the key to
the repository. The temporary Codex home and server are removed on exit;
Codex session history in that temporary home is not retained. If your existing
Codex login is stored in `auth.json`, a temporary private copy is used; otherwise
Codex may ask you to sign in. Requires Node.js, installed dependencies, Codex,
and curl. Use `GREGARIA_MCP_PORT` to select a port if necessary.

Run `./scripts/codex-gregaria --check` to check server startup and the isolated
MCP configuration without opening a Codex session. Writes are enabled by default,
as in the existing MCP; use `GREGARIA_CODE_MODE_ALLOW_WRITES=false` to disable
Code Mode writes.

For an unattended, read-only Codex check, set `GREGARIA_CODEX_READ_ONLY_TEST=1`.
This exposes only `describe` and `execute`, approves those two tools in the
temporary Codex configuration, and disables Code Mode writes in the server.
