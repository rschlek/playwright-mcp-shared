---
name: setup
description: >-
  Configure one shared persistent Chrome profile for concurrent agent clients via
  a loopback-only Playwright MCP service: install the pinned server with logon
  autostart, reconcile Claude Code and Codex, and guide the human through optional
  password-manager, single sign-on, and passkey bootstrap without handling
  credentials. Use when agent instances should share cookies, logins, and passkeys,
  when Playwright reports profile locks, or when browser authentication differs
  between sessions. Not for ordinary browser automation or for inspecting or
  repairing profile contents.
---

# Shared Playwright browser setup

Reach this end state:

- One Playwright MCP HTTP service listens only at
  `http://127.0.0.1:8931/mcp`.
- The service owns one persistent Chrome profile and uses
  `--shared-browser-context`.
- Every Claude Code and Codex instance sees the same cookies, single sign-on
  sessions, optional extensions, passkeys, and remembered site state.
- Each MCP client claims and retains its own current tab, and records the claim
  in a shared registry. Other clients' tabs are visible but must not be selected
  or changed.
- The browser's launch tab shows a live dashboard at `http://127.0.0.1:8932/`
  instead of a blank page: every open tab with the agent that claimed it, the
  sign-in lease, and service status.
- The service starts at Windows logon without a console window, restarts its
  Node.js process after failure, and is relaunched if its supervisor dies.
- On macOS preview, the service starts through a user LaunchAgent.
- No credential, cookie, token, extension state, or profile content enters source
  control or agent output.

One profile means one browser identity. It deliberately trades profile isolation
for a consistent authenticated experience across agents.

## Fixed values and assets

- Package: `@playwright/mcp@0.0.79`.
- Endpoint: `http://127.0.0.1:8931/mcp` (by address, never by the name
  `localhost`; see "Address and origin").
- Launch-tab dashboard: `http://127.0.0.1:8932/` (JSON at `/api/state`).
- Bind address: `127.0.0.1`.
- Current-user scheduled task: `PlaywrightMCPSharedService`.
- Legacy current-user Run value removed during migration: `PlaywrightMCPShared`.
- Bundled scripts, relative to this SKILL.md:
  - `scripts/playwright-mcp-shared.ps1`
  - `scripts/start-playwright-mcp-shared-service.ps1`
  - `scripts/install-playwright-mcp-shared-autostart.ps1`
  - `scripts/stop-playwright-mcp-shared.ps1`
  - `scripts/playwright-auth-lease.ps1`
  - `scripts/playwright-tab-claim.ps1`
  - `scripts/playwright-mcp-dashboard.mjs`
  - `scripts/playwright-auth-health.mjs`
  - `scripts/playwright-mcp-redact-headers.cjs` (the header guard the
    launchers preload into the MCP node; see "Header guard")
  - `scripts/playwright-mcp-origin-guard.cjs` (the origin guard, preloaded
    the same way; see "Address and origin")
  - `scripts/playwright-mcp-token-gate.cjs` (the token gate, preloaded the
    same way) and `scripts/playwright-mcp-token-header.sh` /
    `scripts/playwright-mcp-token-header.ps1` (the helper clients run to get
    the token; see "Token")
  - `scripts/playwright-profile-canary.mjs` (isolated diagnostics only; never
    copied over the managed service)
- Linux siblings of the PowerShell scripts, same flags and output:
  - `scripts/playwright-mcp-shared.sh`
  - `scripts/install-playwright-mcp-shared-autostart.sh`
  - `scripts/stop-playwright-mcp-shared.sh`
  - `scripts/playwright-auth-lease.sh`
  - `scripts/playwright-tab-claim.sh`
- Shared behavior asset: `assets/shared-browser-guidance.md`.
- Password-manager choice and service URL are user-provided configuration. This
  plugin does not prescribe, bundle, or automate a credential provider.
- Portable lifecycle scripts for macOS preview:
  - `scripts/portable/manage_browser.py`
  - `scripts/portable/browser_service.py`
  - `scripts/portable/auth_lease.py`
  - `scripts/portable/tab_claim.py`

Chrome cannot open one user-data directory from multiple browser processes. This
setup avoids that lock by running one browser owner and connecting every MCP
client to it over loopback HTTP.

## Platform route

- On Windows, use the PowerShell lifecycle in sections 1 through 5.
- On macOS, run `python3 scripts/portable/manage_browser.py status`, then
  `python3 scripts/portable/manage_browser.py install` when setup or repair is
  needed. Use the returned runtime, profile, port, and health state. Do not run
  the Windows PowerShell installation sections. Continue with client
  reconciliation, operating-contract installation, and verification in sections
  6 through 8.
- On Linux, use the bash lifecycle in "Linux lifecycle" below in place of the
  PowerShell installation steps, then continue with sections 4 and 6 through 8.

## Linux lifecycle

The bash scripts mirror the PowerShell lifecycle; a systemd `--user` unit
takes the place of the scheduled task.

- Runtime: `${XDG_DATA_HOME:-~/.local/share}/playwright-mcp-shared`
  (override with `PLAYWRIGHT_MCP_SHARED_RUNTIME_ROOT`), laid out as in
  "Runtime" below with the `.sh` scripts in `bin/` and
  `state/linux-service-config.json` in place of the Windows configuration.
- Install: copy the five `.sh` scripts, `playwright-mcp-dashboard.mjs`,
  `playwright-auth-health.mjs`, `playwright-mcp-redact-headers.cjs`, and
  `playwright-mcp-origin-guard.cjs`, `playwright-mcp-token-gate.cjs`, and
  `playwright-mcp-token-header.sh` (executable) into `bin/` under the managed-file rules of
  section 3 (mode 755 for the scripts), install the pinned package with the
  same `npm install --prefix`, then from a terminal in the graphical session
  run `bash <RUNTIME>/bin/install-playwright-mcp-shared-autostart.sh -Start`.
  It accepts `-Port`, `-DashboardPort`, `-ProfilePath`, `-NodePath`, and
  `-UnitName` (default `playwright-mcp-shared`), records a stable Node.js path,
  and imports the session's display variables into the user manager.
- The unit lives at
  `${XDG_CONFIG_HOME:-~/.config}/systemd/user/playwright-mcp-shared.service`.
  It starts with the graphical session (`After=`, `PartOf=`, and `WantedBy=`
  `graphical-session.target`) and restarts with `Restart=always` and
  `RestartSec=5`; an explicit stop or the session ending is never restarted.
  Logs: `journalctl --user -u playwright-mcp-shared` and
  `logs/shared-server.bootstrap.log`.
- Supervision matches Windows: the launcher restarts an exited node after
  `-RestartDelaySeconds` (3) up to `-MaxRestarts` (-1, unlimited), adopts a
  managed node left serving by a supervisor that died, refuses a port held by
  any other process (exit 70), and removes only PID files that still hold its
  own values. A restarted node does not open the browser; it starts when an
  agent next needs it.
- Upgrade: copy the new scripts and package, then run the installer with
  `-Start` again. It restarts the unit, which restarts the browser: open tabs
  and session-only cookies are lost, and clients reconnect on their next call.
  From a release before the token (0.4.0 or older), also apply section 6 to
  the clients, and require "node process started", not "adopted", in the
  bootstrap log: an adopted old node does not ask for the token.
- Stop: `bash <RUNTIME>/bin/stop-playwright-mcp-shared.sh`. It stops the unit
  only when the unit runs this runtime's launcher, stops the supervisor before
  the node, never signals a recorded PID that now belongs to another program,
  and fails if the port stays open or the unit comes back. Start again with
  `systemctl --user start playwright-mcp-shared`.
- Claims and the lease: `bash <RUNTIME>/bin/playwright-tab-claim.sh` and
  `bash <RUNTIME>/bin/playwright-auth-lease.sh` take the same flags and print
  the same JSON and exit codes as the PowerShell helpers.
- Test:

  ```bash
  node <SKILL_DIR>/tests/test-linux-autostart.mjs [--systemd]
  ```

  Require PASS. With a stub CLI and no browser it proves restart after an
  exit, refusal of a foreign port owner, own-value PID cleanup, adoption of a
  managed node after the supervisor is killed (the node does not hold the
  singleton lock), a quiet second launch, the stop script, and the unit the
  installer writes. With the pinned CLI (`PLAYWRIGHT_MCP_SHARED_CLI` or
  `--cli=<path>`) it also proves the browser starts only on an agent's tool
  call and stays closed after a human closes it; without one those cases
  report SKIP. `--systemd` adds a transient test-only unit that is killed,
  restarted by systemd, and stopped for good. The shared, lease, tab-claim,
  health, and canary tests in section 3 also run on Linux.

## Runtime

```text
%LOCALAPPDATA%\playwright-mcp-shared\
  bin\playwright-mcp-shared.ps1
  bin\start-playwright-mcp-shared-service.ps1
  bin\install-playwright-mcp-shared-autostart.ps1
  bin\stop-playwright-mcp-shared.ps1
  bin\playwright-auth-lease.ps1
  bin\playwright-tab-claim.ps1
  bin\playwright-mcp-dashboard.mjs
  bin\playwright-auth-health.mjs
  bin\playwright-mcp-redact-headers.cjs
  bin\playwright-mcp-origin-guard.cjs
  bin\playwright-mcp-token-gate.cjs
  bin\playwright-mcp-token-header.ps1
  state\mcp-token
  package\node_modules\@playwright\mcp\cli.js
  profiles\shared\
  locks\shared-server.lock
  locks\auth-flow.json
  locks\tab-claims.json
  outputs\shared\
  logs\shared-server.stdout.log
  logs\shared-server.stderr.log
  logs\dashboard.stdout.log
  logs\dashboard.stderr.log
  state\windows-service-config.json
  state\shared-server.pid
  state\shared-node.pid
  state\dashboard.pid
  state\dashboard-session.json
  state\service-stopped   (present only after a managed stop)
```

The selected shared profile may instead be an existing automation profile path
that the human explicitly chooses during migration. Never enumerate, inspect,
copy, merge, or synchronize profile contents. Unused former pool profiles remain
untouched unless the human separately requests removal.

Treat `outputs\shared` and logs as potentially sensitive. Never commit or retain
them automatically.

## 1. Preflight

1. Confirm Chrome and Node/npm. On Windows, also confirm PowerShell 5.1 or later.
2. Confirm port 8931 is free or owned by the existing managed service.
3. Check for Chrome, Node, and PowerShell processes using the intended profile.
   Before changing service or profile configuration, stop the managed service with
   the bundled stop script and ask the human to close any remaining profile window
   normally. Do not kill unrelated Chrome processes.
4. Parse `~/.claude.json` and `~/.codex/config.toml` before editing either.
5. Detect previous direct Playwright, fixed-profile, or pool-launcher entries.
   Those are managed predecessors. Ask before replacing `--extension`,
   `--cdp-endpoint`, another wrapper, or another deliberate custom design.

## 2. Select the shared profile

For a fresh device, use:

`%LOCALAPPDATA%\playwright-mcp-shared\profiles\shared`

For a previously configured device, ask which existing automation profile should
become canonical. Reuse its exact directory only after no process owns it. Do not
copy it. When migrating an existing multi-profile setup and the human has no other
preference, adopt the first established profile so its authenticated state is
preserved.

Every client will share whichever path is selected.

## 3. Install server resources

Copy the four server-management scripts plus `playwright-auth-lease.ps1`,
`playwright-tab-claim.ps1`, `playwright-mcp-dashboard.mjs`,
`playwright-auth-health.mjs`, `playwright-mcp-redact-headers.cjs`, and
`playwright-mcp-origin-guard.cjs`, `playwright-mcp-token-gate.cjs`, and the
token header helper for the platform into the runtime `bin` directory. They are managed
files: back up a differing installed copy, write UTF-8 without a BOM, re-read and
require byte equality with the bundled source, then remove the backup. Restore
and stop on any failure. The disposable profile canary remains in the skill and
is never installed over the managed runtime.

Install the package once:

```powershell
npm install --prefix "<LOCALAPPDATA>/playwright-mcp-shared/package" `
  --no-audit --no-fund --save-exact @playwright/mcp@0.0.79
```

Verify `package/node_modules/@playwright/mcp/cli.js` exists and its package
metadata reports `0.0.79`. Clients never invoke `npx`.

Run the shared multi-client test:

```powershell
node <SKILL_DIR>/tests/test-playwright-mcp-shared.mjs
```

Require its PASS result. It proves two HTTP clients share a cookie, retain
distinct current tabs after the claim handshake, leave no blank tab behind when
claiming, close only their own tab, and survive an independent client
disconnect.

Run the isolated profile-canary test:

```powershell
node <SKILL_DIR>/tests/test-playwright-profile-canary.mjs
```

Require its PASS result. It proves the diagnostic canary uses a separate
temporary runtime and profile, redacts URL query/fragment state, and removes
only its own temporary profile when explicitly told to discard it.

Run the authentication coordination tests:

```powershell
node <SKILL_DIR>/tests/test-playwright-auth-lease.mjs
node <SKILL_DIR>/tests/test-playwright-auth-health.mjs
```

Require both PASS results. The lease test races eight processes and requires one
winner, protected renewal/release, and clean handoff. The health test uses local
fixtures to prove caller-supplied probes accept healthy state, reject generic
identity/access failures, and never expose response content.

Run the tab-claim and dashboard tests:

```powershell
node <SKILL_DIR>/tests/test-playwright-tab-claim.mjs
node <SKILL_DIR>/tests/test-playwright-mcp-dashboard.mjs
node <SKILL_DIR>/tests/test-playwright-mcp-dashboard-live.mjs
```

Require their PASS results. The claim test races eight claimants and requires
every claim to land, then checks renewal, release, expiry pruning, URL
redaction, and input validation. The dashboard test drives the dashboard
against a scripted MCP service: it calls the service only while a browser owns
the profile, deletes its session after every poll, detaches without a tool
call when the browser is closed, refuses the removed `--attach` option, takes
the blank launch tab without opening another, joins claims to
the right tabs across navigation, expiry, and release, restores an unclaimed
launch tab that was navigated away, never takes back a claimed tab or
navigates the tab its pointer falls to, reconnects after a restart, and refuses
non-loopback Host headers. The live test repeats the launch-tab, claim,
expiry, drift, and restart checks against the pinned CLI, headless, in a
temporary runtime on free ports (through the supervisor on Windows; elsewhere
it starts the node and the dashboard itself), and checks the on-demand
lifecycle: a closed browser stays closed with the dashboard attached, an
agent's tool call starts it again and the dashboard takes the new launch tab,
an idle agent keeps it open, and it closes when the last agent session is
deleted. It reports SKIP without a CLI (set `PLAYWRIGHT_MCP_SHARED_CLI`).

Run the header guard test:

```powershell
node <SKILL_DIR>/tests/test-playwright-redact-headers.mjs
```

Require both PASS results. The first part needs nothing installed: it checks
that the guard rewrites the logging it recognises, keeps header names and the
values of harmless headers, and refuses to start when the logging has moved or
the MCP CLI never loads the Playwright bundle. The second part starts the real
launcher headless in a temporary runtime, makes requests that fail (a dropped
connection, and a 500 that sets a cookie) through the run-code tool with
canary Cookie, Authorization, and API-key headers, and requires that no canary
value appears in what the service returns. It reports SKIP for that part
without a CLI (set `PLAYWRIGHT_MCP_SHARED_CLI`).

Run the address and origin test:

```powershell
node <SKILL_DIR>/tests/test-playwright-access.mjs
```

Require all four PASS results. The first two need nothing installed. The
others start the real launcher in a temporary runtime, make no tool call, and
require 200 for a client at `127.0.0.1` and at `localhost` that sends the
token, 403 for any other Host and for every request with an `Origin`, and 401
without the token, with a wrong one, with a replaced one, and for everyone
once the token file is unusable. It reports SKIP for that
part without a CLI (set `PLAYWRIGHT_MCP_SHARED_CLI`).

Run the portable lifecycle tests:

```bash
python3 -m unittest discover -s tests -p "test_portable_lifecycle.py"
```

Require all tests to pass. They preserve the cross-platform lifecycle owned by
this repository.

On Windows, run the autostart lifecycle test:

```powershell
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File <SKILL_DIR>/tests/test-windows-autostart.ps1
```

Require its PASS results. It proves autostart registers a supervised current-user
service task with stable PowerShell and Node.js paths, a headless console host,
and a repeating relaunch trigger; removes the legacy Run entry; recovers from a
stale Node.js path; restarts an unexpectedly exited child; refuses a port held
by an unidentified process; and, through a disposable task on a free port, shows
that no terminal window appears, that a killed supervisor is replaced by one
that adopts the running Node.js process, that a second launch exits quietly,
and that the stop script stops a task-launched supervisor but never an
unrelated process. The live checks run the pinned CLI headless in a temporary
runtime; pass `-McpCli <path>` or set `PLAYWRIGHT_MCP_SHARED_CLI` when the
canonical runtime does not hold it. Without a CLI they report SKIP.

## Header guard

When a request made through the browser's request API fails, Playwright
appends a call log to the error, and that log lists every request and
response header with its value, session cookies and `Authorization` included.
The error text goes back to the agent that made the call. No option of the
pinned package turns this off.

Every launcher therefore starts the MCP node with
`playwright-mcp-redact-headers.cjs` preloaded through `NODE_OPTIONS`, which
leaves the node's command line unchanged. The guard rewrites the two logging
statements as the Playwright bundle loads: header names stay in the call log,
and a value stays only for a short list of harmless headers (content type,
user agent, and the like); every other value reads `<redacted>`.

The guard fails closed. The launcher will not start the node without the
file, and the node exits with code 78 when the bundle does not hold exactly
the statements the guard expects, or when the MCP CLI starts without loading
the bundle. After changing the pinned package version, run the header guard
test before starting the service; a refusal there means the guard must be
updated for the new version, never removed.

The guard covers header values only. A secret carried in a URL still shows in
the call log's request line, and headers an agent asks for on purpose (the
network request tools) are returned as before.

## Address and origin

Clients reach the service at `http://127.0.0.1:8931/mcp`, by address. The name
`localhost` can resolve to the IPv6 loopback first; the service does not
listen there, so any other program on the machine could, and a client using
the name would send it every command and trust its answers. The launchers
still allow the Host name `localhost` beside `127.0.0.1` (`--allowed-hosts`),
so a client configured before this change keeps working until section 6 is
applied to it; every other Host is refused with 403.

Every launcher also preloads `playwright-mcp-origin-guard.cjs` into the MCP
node through `NODE_OPTIONS`. It refuses, with 403, any request that carries an
`Origin` header. A browser adds that header to every cross-site POST, so this
is how a web page's request is told from an MCP client's, which sends none.
Without it a page open in any browser on the machine could create sessions on
the service. The launcher will not start the node without the file.

Neither rule asks who the caller is; the token does.

## Token

Every request to the service must carry `Authorization: Bearer <token>`. The
loopback port is shared by every program on the machine, including sandboxed
ones that cannot read the user's files; the token keeps those out.

- The launcher makes the token on its first start: 32 random bytes from the
  operating system, written as 64 hex characters to `state/mcp-token` in the
  runtime, readable by its owner only. Later starts keep it. Each machine has
  its own. It is never printed, logged, or copied into a client's
  configuration.
- Every launcher preloads `playwright-mcp-token-gate.cjs` into the MCP node
  through `NODE_OPTIONS` and names the file in
  `PLAYWRIGHT_MCP_SHARED_TOKEN_FILE`. The gate answers 401 to any request
  without the token. It reads the file again whenever it changes. Without a
  usable token file the node exits with 78 and does not start; if the file
  becomes unusable later, every request is refused.
- Clients get the token by running the header helper in the runtime's `bin`
  (`playwright-mcp-token-header.sh`, or `.ps1` on Windows), which prints the
  header as JSON (section 6). The dashboard, the health check, and the
  profile canary read the file directly.
- To replace the token, write 64 new hex characters to the file with the same
  owner-only mode, for example on Linux:
  `(umask 077 && od -An -tx1 -N32 /dev/urandom | tr -d ' \n' > <runtime>/state/mcp-token)`.
  No restart is needed. Open client sessions run the helper again when they
  are refused or when they reconnect.

The token separates callers by what they can read. A program that runs as the
same user and can read the runtime directory can read the token, and is not
stopped. Never read the token into a conversation or a log.

## Launch-tab dashboard

The supervisor runs a small dependency-free Node.js server beside the service,
`playwright-mcp-dashboard.mjs`, on a second loopback port (default 8932). It is
one more MCP client of the service: it lists tabs on an interval and never
selects, navigates, or closes another client's tab. Once a browser owns the
profile, it shows itself in the browser's launch tab, replacing the blank page
the browser opens at launch, so the first tab tells every agent and the human
what is happening:

- every open tab, its title and URL, and the agent that claimed it (owner,
  task, age, expiry) or "unclaimed"; the dashboard's own tab is marked;
- claims whose tab is gone or not yet matched;
- the sign-in lease: who holds it and until when, or free;
- service status: endpoints, versions, uptime, and the last poll.

It serves one self-contained page (no external assets; light and dark; live
updates over a single server-sent event stream) at `/`, the same state as JSON
at `/api/state`, and `/healthz`. It answers only requests addressed to a
loopback host, so a web page cannot read it through DNS rebinding. URLs are
reduced to scheme, host, and path everywhere: queries and fragments are never
recorded or shown, and claim and lease IDs are never shown.

How the launch tab is taken. A new MCP session's current tab is the first tab
of the shared context. When the dashboard attaches and finds that first tab
still blank on two consecutive polls, it navigates it to the dashboard. If the
first tab already holds a page, it opens the dashboard in a new tab instead. A
restarted dashboard finds its existing tab by URL and changes nothing, so
restarts are idempotent. Chrome cannot be told a launch URL here (Playwright
rejects page arguments for persistent profiles), and an `initPage` hook runs
for every page in every client session, so neither is used.

Self-heal. A client whose MCP session is recreated (service restart, client
reconnect) starts on the first tab, so a stray navigate can land in the launch
tab. The dashboard follows its own tab by identity, not index. If that tab is
navigated away and no claim matches it, the dashboard flags it at once and
navigates it back after a grace period (30 seconds); after three restores in
fifteen minutes it stops and flags the tab as contested. If an agent has
claimed that page, or the tab was closed, the dashboard never touches it and
reopens itself in a new tab.

On-demand browser. The browser starts on an agent's first tool call and the
service closes it when no agent session is attached. The dashboard never
starts it and never holds it open: before every poll it checks that a browser
owns the profile, and each poll uses its own MCP session that it deletes
before the poll ends. An idle agent that is still connected keeps the browser
open. When a person closes the browser window, the dashboard detaches and
reports "The browser was closed. It starts again when an agent needs it.";
the browser stays closed until an agent's next tool call, and the dashboard
takes the new blank launch tab. After such a close the first call waits for a
cold start of a few seconds, a password manager that locks on browser restart
comes back locked, session-only cookies are gone, and tab indexes and claims
recorded before the close are stale until their TTL expires. There is no
option to attach at startup.

Settings, with defaults: installer `-DashboardPort 8932` (0 turns the dashboard
off; stored as `DashboardPort` in the service configuration, and as
`dashboard_port` by the portable manager's `--dashboard-port`); launcher
`-DashboardPort`; environment variables
`PLAYWRIGHT_MCP_SHARED_DASHBOARD_PORT`, `PLAYWRIGHT_MCP_SHARED_DASHBOARD_POLL_MS` (5000), and
`PLAYWRIGHT_MCP_SHARED_DASHBOARD_RESTORE_GRACE_MS` (30000).

### Tab claims

`playwright-tab-claim.ps1` (portable: `tab_claim.py`) keeps
`locks/tab-claims.json` beside the lease, with the same exclusive-handle
read-modify-write. A claim is a cooperative label for the dashboard, never a
lock.

```powershell
$claim = powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File "<RUNTIME>/bin/playwright-tab-claim.ps1" `
  -Action Claim -Owner "<harness>:<workflow>" -Task "<short label>" `
  -Url "<URL the tab was opened at>" | ConvertFrom-Json
```

- `Claim` (`-Owner`, `-Url`, optional `-Task` up to 120 characters,
  `-TtlSeconds` 60-86400, default 3600) returns `claim_id`.
- `Renew` (`-ClaimId`, optional `-Url`, `-TtlSeconds`) extends the expiry.
- `Release` (`-ClaimId`) removes the claim.
- `List` (or `Status`) returns active claims without their IDs.
- Exit codes: 0 success; 76 claim not found or expired; 70 invalid input or
  error. Output is one JSON line.

The dashboard binds a new claim to the newest unclaimed tab whose URL matches
and then follows that tab across navigation. Expired claims drop off the
dashboard and are pruned on the next write.

## Shared federation model

Every HTTP client receives the same Playwright `BrowserContext` when
`--shared-browser-context` is enabled. Page selection belongs to the client;
cookies, storage, extensions, and upstream identity-provider sessions belong to
the context. A federated authentication succeeds only when both sides agree:

```text
relying-party session <-> upstream identity-provider session
```

This is service-neutral. A stale upstream account can conflict with any relying
party even after that relying party's cookies were cleared. Fresh profiles and
Incognito succeed because both sides start clean, not because the IP or browser
executable changed.

Ordinary page work remains concurrent. Before any client signs in, signs out,
selects an account, changes tenant/environment, or runs SSO recovery, acquire the
global authentication lease:

```powershell
$lease = powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File "<RUNTIME>/bin/playwright-auth-lease.ps1" `
  -Action Acquire -Owner "<harness>:<workflow>" | ConvertFrom-Json
```

On macOS preview, use the installed portable lease:

```bash
python3 "<RUNTIME>/bin/auth_lease.py" acquire --owner "<harness>:<workflow>"
```

If it returns exit 75 / `reason: busy`, do not begin authentication. Wait for the
current holder to finish or for the bounded lease to expire. Renew long human
flows before expiry. Release with the exact `lease_id` in a `finally` path. The
lease records only owner class and timestamps - never identity values or URLs.

Authentication health is workflow-defined, not hardcoded in this plugin. A
domain workflow supplies a credential-free JSON specification:

```json
{
  "probes": [
    {
      "name": "portal-session",
      "url": "https://service.example/session",
      "expectedHosts": ["service.example"],
      "forbidSignals": ["accessDenied", "identityMismatch", "authenticationPrompt"]
    },
    {
      "name": "application-principal",
      "url": "https://app.example/auth/me",
      "forbidSignals": ["accessDenied", "authenticationRequired"],
      "requireNonEmptyJsonObject": true
    }
  ]
}
```

Run `playwright-auth-health.mjs --spec=<path>` against the shared endpoint. It
acquires the same lease, owns and closes only its claimed tab, and reports host
matching, generic failure classes, and non-empty JSON shape. It never prints page
text, principals, emails, URL parameters, cookies, or tokens. The workflow owns
the probe URLs and decides what healthy means for that service.

## Diagnose identity or session mismatch before repair

Use a fresh-profile canary when native Chrome succeeds but the shared Playwright
profile reaches a different identity, repeated login, `access-denied`, an empty
application principal, or an identity-provider mismatch. Do not clear or replace
the shared profile to test a theory.

1. Complete the read-only preflight above. Leave the managed service and shared
   profile running.
2. Start the visible canary against the failing login entry point:

   ```powershell
   node <SKILL_DIR>/scripts/playwright-profile-canary.mjs `
     --url=https://service.example/login
   ```

   The script starts another Playwright MCP service on an ephemeral loopback
   port, creates a randomized profile under the Windows temporary directory,
   claims a new tab, and immediately navigates it. It never reads from or writes
   to the shared profile.
3. Before authentication, tell the human that a fresh visible canary window is
   ready and ask permission for the human single sign-on, multifactor, or
   password-manager step. The human enters credentials and completes prompts
   directly in Chrome. Never automate or transcribe them.
4. Use `status` after each human step. Output is deliberately limited to the
   current hostname, a coarse route class, and boolean mismatch/access-denied/
   prompt signals. It never prints page text, email values, URL queries,
   fragments, cookies, tokens, or storage.
5. Use `finish` to stop the isolated server and retain its temporary profile for
   follow-up. Retention is the default because deleting a profile clears site
   state. To delete it, use `discard` and type the explicit `DISCARD`
   confirmation. This removes only the randomized canary root.

Interpret the controlled comparison before changing anything:

| Fresh canary | Shared profile | Conclusion and next action |
|---|---|---|
| Reaches the intended account and site | Identity or email mismatch | Stale or conflicting remembered site identity in the shared profile is proven. Offer the targeted repair below. |
| Shows the same identity mismatch | Identity or email mismatch | The mismatch is upstream account/tenant mapping, not shared-profile state. Do not clear the profile; escalate through the identity or site owner. |
| Reaches the intended identity | A separate application still returns an empty principal or `access-denied` | Treat that application's Security Assertion Markup Language (SAML) handoff as a separate problem. Do not delete unrelated site state as a speculative fix. |
| Cannot complete device health, multifactor, or identity-provider authentication | Native Chrome succeeds | Investigate browser/device trust or policy differences. The canary has not implicated shared cookies. |

### Targeted shared-profile repair

Only offer this after the canary proves that the shared profile alone carries
the wrong remembered identity. It is intentionally human-controlled:

1. State which browser-visible relying-party and identity-provider hostnames were implicated
   without inspecting cookie or profile files.
2. Ask explicit permission to stop the managed service, close the shared-profile
   Chrome window normally, and clear only those sites' state. These are three
   user-visible effects; approval must cover them.
3. Run the bundled managed stop script. If any window still owns the selected
   profile, ask the human to close it normally. Never kill unrelated Chrome.
4. Launch standalone Chrome with the exact selected `--user-data-dir` and open
   Chrome's site-data settings. Remove the approved parent-domain group so Chrome
   includes browser-managed and partitioned data for every displayed subdomain;
   clearing cookies plus a guessed list of origins is not equivalent. The human
   then performs the intended single sign-on login in the visible browser. Do not
   automate credentials, multifactor prompts, password-manager sign-in/unlock,
   or passkeys.
5. Ask the human to close Chrome normally, verify no process owns the profile,
   restart the managed service by re-running the installed autostart script
   with `-Start` (which also clears the managed-stop hold), and verify the
   loopback listener and logs.
6. In a newly claimed shared tab, retest the original relying-party entry point
   and then the separate application. A relying-party success plus continued application
   `access-denied` is evidence for an application-principal problem, not a reason
   to broaden state deletion.

If the mismatch survives Chrome's parent-domain site-data deletion, stop retrying.
Run one reversible extension-isolation test only when the fresh canary differs
from the shared profile and the fresh profile did not load extensions: temporarily
disable the suspected autofill/password-manager extension without deleting its
configuration, repeat the cleared-site login once, and re-enable it immediately.
If the failure persists, the extension is exonerated and the old profile contains
identity/session state outside safely targetable site data.

At that boundary, never inspect, edit, or copy profile files. Offer two explicit,
approval-gated escalations in order:

1. Complete the browser/profile 2x2 before clearing broadly: test the same failing
   user-data directory in ordinary Chrome with the Playwright service stopped. If
   it fails there too, Playwright and its network path are exonerated. Then test an
   Incognito window attached to that same user-data directory. Incognito success
   isolates the fault to persistent regular-profile browsing state; Incognito
   failure points to deeper profile identity/configuration.
2. When Incognito succeeds, clear all non-password browsing data from Chrome for
   all time while preserving extensions, password-manager configuration,
   passwords, and passkeys. Include cookies/site data, cache, and non-password
   form autofill. This signs every site out but avoids rebuilding the password
   manager.
3. If Incognito also fails, or the evidenced browsing-data reset fails, leave the
   old profile untouched as rollback and bootstrap a new
   canonical profile under the managed runtime. Do not copy or merge the old
   profile; install or unlock the chosen password manager and establish important
   single sign-on sessions through visible human steps.

### Prevent recurrence

- Multiple legitimate identities are supported. Distinguish the application
  environment (for example dev/stage/prod) from the identity principal (for
  example production, non-production directory, or service-scoped account).
  Do not record email values or credentials in source, logs, or memory.
- Before authentication, declare the intended service, environment, and account
  class. Treat every sign-in, sign-out, tenant change, and account switch as a
  global authentication mutation that requires explicit approval and an
  exclusive authentication lock across all clients.
- Never auto-select a remembered account at an ambiguous identity boundary. The
  human chooses the intended identity. A same-principal dev/stage/prod flow may
  share the profile; identities that must stay concurrently logged in and
  isolated deserve separate named profile lanes. Use the disposable canary for
  one-off identity experiments.
- At the first unexpected remembered identity, email mismatch, or automatic
  denial, stop. Do not retry, sign out, broaden deletion, or overwrite the
  identity. Run the redacted fresh-profile canary and compare the same login
  boundary.
- Before a critical workflow that depends on a specific identity, verify the
  shared profile crosses that service's login boundary without mismatch. This is
  a health check, not permission to refresh or change authentication.
- Keep application-principal failures separate from browser-identity failures.
  A clean relying-party login does not prove a downstream application's SAML principal;
  retest the application and escalate its handoff independently if it still
  returns an empty principal or `access-denied`.

## 4. Bootstrap the shared profile

Skip this step only when the human explicitly selected an already bootstrapped
automation profile.

Otherwise launch visible standalone Chrome with the selected
`--user-data-dir`. Ask the human to:

1. Optionally install their preferred password-manager extension from a trusted
   source and configure its service URL directly in Chrome.
2. Sign in and unlock without placing any credential in chat or the shell.
3. Configure password-manager and browser passkey prompts according to their
   preference.
4. Complete any important single sign-on login once in this shared profile.
5. Close Chrome normally.

Verify no Chrome process owns the path before starting the service. Never weaken
password-manager timeout or lock settings automatically.

## 5. Install and start current-user autostart

Run the installed autostart script with the selected profile:

```powershell
powershell.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass `
  -File "<RUNTIME>/bin/install-playwright-mcp-shared-autostart.ps1" `
  -RuntimeRoot "<RUNTIME>" `
  -ProfilePath "<SELECTED_PROFILE>" `
  -Port 8931 -Start
```

Verify:

- the `PlaywrightMCPSharedService` current-user scheduled task exists, starts at
  interactive logon, has a second trigger that repeats every five minutes
  indefinitely, ignores a new instance while one runs, and has a
  failure-restart policy;
- the task action runs `%SystemRoot%\System32\conhost.exe --headless` with the
  stable system Windows PowerShell executable and the installed service wrapper,
  not a caller-specific runtime;
- the wrapper reads the selected runtime, profile, port, and resolved absolute
  Node.js executable from `state/windows-service-config.json`, so Task Scheduler
  receives only a short, reliable command line and logon startup
  does not depend on the interactive shell's `PATH`; if that executable later
  moves, the launcher can rediscover a system installation or the newest local
  Codex runtime;
- the legacy `PlaywrightMCPShared` Run value is absent after successful task
  registration;
- the task reports `Running`, no terminal window is open for it, and
  `state/shared-server.pid` names a live `powershell.exe` whose command line
  names the installed service wrapper;
- only `127.0.0.1:8931` is listening;
- the owning process is the PID in `state/shared-node.pid` and belongs to the
  managed Playwright command;
- the stderr log contains the expected localhost listening message and no startup
  failure.

The Windows Task Scheduler owns the launcher independently of Codex and Claude;
the task performs no scheduled browsing. The task's PowerShell process is the
supervisor: it supervises the Playwright MCP Node.js process and, if that child
exits unexpectedly, restarts it after a short bounded delay.

When Windows Terminal is the default console host, `-WindowStyle Hidden` is not
honoured and a console window stays open for the service's lifetime; closing it
kills the supervisor while Node.js keeps running. The task therefore starts
PowerShell under a headless console host, which creates no window and keeps
the task in the interactive session, so Chrome stays visible for sign-ins and
the task reports `Running` while the supervisor lives. If the supervisor still
dies, the task instance ends and the repeating trigger relaunches it within
five minutes. A launch that finds a live supervisor holding the singleton lock
exits 0 without logging or touching state.

A new supervisor adopts a Node.js process that outlived the previous one: when
the loopback port is owned by `node.exe` running this runtime's MCP CLI with
the configured profile and port, it records its own PID, waits on that process,
and resumes the normal restart loop when it exits. A port held by anything else
fails startup with a message naming the owner. A launcher removes only PID files
that still hold its own values.

The managed stop script recognises both a task-launched supervisor (the service
wrapper) and a directly launched one (the launcher), validates each PID's
process name and command line before stopping it, and never stops a process
that does not match; it discards that stale PID file instead. It stops the
supervisor first, so an intentional stop does not trigger a child restart, and
writes `state/service-stopped` so the repeating trigger does not relaunch the
service. Re-running the installer clears that hold; a reboot also clears it so
logon autostart still works. Run without `-RuntimeRoot`, the installed copy
manages the runtime it lives in, and the port comes from the service
configuration.

When `-Start` is requested, the installer starts the registered service task
rather than creating a client-owned child process.

To bring an existing installation up to this behaviour, copy the updated
scripts into the runtime `bin` directory as in section 3 and re-run the
installer with `-Start`. Whether the MCP node must restart as well depends on
the release it was started from.

The guards and the token take effect only when the MCP node starts. A new
supervisor adopts a node that is already running and does not check whether
that node has them, so when the running node comes from a release before the
token (0.4.0 or older), or when a guard or the pinned package changed, restart
the node:

1. Tell the user first: the restart closes the shared browser with every open
   tab and session-only cookie, and a client session configured before section
   6 was applied gets 401 until it is restarted.
2. Copy the new files, then apply section 6 to the clients.
3. Run the installed `stop-playwright-mcp-shared.ps1`. It stops the
   supervisor, the node, and the dashboard, and holds the service down.
4. Run the installer with `-Start` and the profile path recorded in
   `state/windows-service-config.json`, so the same profile is used.
5. Require "Playwright MCP node process started", not "adopted", for the
   latest start in `logs/shared-server.bootstrap.log`, 401 for a request
   without the token, and a working client.

When the running node already asks for the token and only the launcher or the
dashboard changed, the node can keep running. The change arrives with the next
supervisor: when the running supervisor is replaced (for example after it is
stopped by PID and the task relaunches), the new supervisor adopts the running
Node.js process, without restarting the browser. It adopts a running dashboard
as well; to load a new dashboard script, stop the process named in
`state/dashboard.pid` and the supervisor starts it again. If the previous
supervisor already died, the same happens and the node's PID does not change. If it is
still alive, the new launch exits quietly and the old supervisor keeps running
in its old form; closing its console window is then safe, because the relaunch
trigger starts a headless supervisor that adopts the same Node.js process.

When setup runs inside packaged Codex Desktop, Windows redirects writable
`LocalAppData` files into the app package's `LocalCache`. The installer detects
`CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY` and records the corresponding physical
runtime and selected-profile paths in the task configuration. This preserves the
existing shared profile while ensuring the out-of-package scheduled task can see
the launcher and pinned Playwright package.

Use `stop-playwright-mcp-shared.ps1` for upgrades or profile changes. It validates
managed PIDs before stopping anything. Afterwards the service stays down until
the installer runs again (or the machine reboots).

## 6. Reconcile both clients

Current sessions retain their previous MCP transport. Changes apply to new
sessions.

### Claude Code

Merge only `mcpServers.playwright` in `~/.claude.json`:

```json
{
  "type": "http",
  "url": "http://127.0.0.1:8931/mcp",
  "headersHelper": "<runtime>/bin/playwright-mcp-token-header.sh"
}
```

On Windows the helper is
`powershell -NoProfile -ExecutionPolicy Bypass -File "<runtime>\bin\playwright-mcp-token-header.ps1"`.
Write the absolute path; the value is a shell command. Afterwards
`claude mcp get playwright` must report the server as connected.

Preserve every unrelated key and MCP server.

### Codex

Replace only the Playwright server and its obsolete pool `env` subtable:

```toml
[mcp_servers.playwright]
url = "http://127.0.0.1:8931/mcp"
startup_timeout_sec = 120.0
http_headers_helper = "<runtime>/bin/playwright-mcp-token-header.sh"
```

The helper key for this client is taken from its documentation and was not
exercised when this was written: after the edit, start a session and require a
working browser tool call. If the client rejects the key, stop and report it;
never fall back to writing the token into the file.

Preserve every unrelated table, key, comment, and ordering choice.

For each file: back up, make the smallest edit, write UTF-8 without a BOM, re-read
and parse, verify unrelated state, then remove the backup. Restore and stop on any
failed check.

## 7. Apply the shared-browser operating contract

Read `assets/shared-browser-guidance.md`. Insert or refresh its marker-scoped
block in both:

- `~/.claude/CLAUDE.md`
- `~/.codex/AGENTS.md`

Replace only the existing `playwright-mcp-shared:guidance` block, or append it after a
blank line. Preserve everything outside the markers byte-for-byte - but scan that
surrounding content for guidance contradicting the block (for example text that
gates Playwright behind an explicit request or endorses Codex's Browser/Chrome
plugin or the Claude-in-Chrome extension as a browser surface) and ask the human
to reconcile it; do not silently rewrite their content.

The essential runtime rule is serialized tab claiming: a new client creates a new
tab and anchors it with its first navigation in the same `browser_tabs` call
(action `new` with `url`) before another new client claims a tab, then records
the claim with the tab-claim helper. Afterward, each client retains an
independent current-tab pointer while sharing profile state, and checks that
pointer after any reconnect or idle gap, because a recreated session starts on
the first tab. A client closes its own tab and releases its claim when its
browser work is finished. The launch tab is the dashboard's page: agents never
close or navigate it. The browser stays up only while an agent session holds a
browser backend, and closes once the last agent session ends.

## 8. Verification

1. Confirm the installed runtime scripts match their bundled sources.
2. Confirm package version, autostart identity, loopback listener, selected profile,
   and logs.
3. Confirm both configs parse and resolve Playwright to the same HTTP endpoint.
4. Confirm both guidance blocks are present exactly once.
5. In two new clients:
   - let client A claim and anchor a new tab;
   - then let client B claim and anchor a different tab;
   - set or observe shared login state in one;
   - confirm the other sees it;
   - navigate both concurrently and confirm snapshots remain on their own pages;
   - confirm the claims added no blank tab to the tab list;
   - let one close its own tab and confirm the other's tab is untouched;
   - disconnect one and confirm the other still works.
6. Confirm Chrome uses the selected profile and is not launched with
   `--disable-extensions`.
7. Confirm `state/dashboard.pid` names a live `node.exe` running the installed
   dashboard script, only `127.0.0.1:8932` answers for it, and, once an agent
   has started the browser, the first tab shows the dashboard with each
   agent's claim against its tab.

Do not create a synthetic passkey. The next real passkey or SSO flow is the
functional authentication test.

## Safety

- Never call `browser_close` on the shared server during ordinary work.
- Never select, navigate, or close a tab another agent owns.
- Never log out, clear cookies/storage, or change shared authentication without
  explicit user approval.
- Never expose port 8931 or the dashboard port beyond loopback.
- Never inspect, copy, commit, or retain profile contents or managed browser
  outputs.
- Never automate password-manager sign-in or unlock.
- Never start the MCP node without the header guard, and never edit the
  guard to accept a bundle it refuses without rerunning its test.
- Never start the MCP node without the origin guard, and never point a client
  at the service by the name `localhost`.
- Never start the MCP node without the token gate, and never print the token
  or write it into a client's configuration, a log, or a conversation.
