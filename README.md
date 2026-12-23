# figcraft-gemini-bridge

Edit one chosen FigCraft document from Gemini Web.

You deploy a small relay to your own free Cloudflare account, connect
Gemini to it once, and after that each session is one click: **Start**,
pick the one document Gemini may touch, chat in Gemini, **Stop**.
The relay address never changes, so you never create a new connector
and never paste a new URL.

```text
Gemini Web -> your Cloudflare relay (/mcp, OAuth + password approve)
  -> WebSocket from your laptop (outbound only)
  -> local client -> supergateway (127.0.0.1) -> one-document guard
  -> FigCraft on your desktop
```

## Why

Gemini Web can use custom MCP connectors, but your FigCraft runs on
your laptop. A quick tunnel gives you a new URL every session, so
connectors pile up. This bridge gives you one fixed address that you
own, plus a guard that keeps Gemini inside the single document you
chose.

## Requirements

- Windows with FigCraft installed
- Node.js 20 or newer
- A free Cloudflare account (no domain, no card)
- Gemini Web with custom connected apps available on your account

## Setup (once)

1. Download this repository (Code -> Download ZIP) and extract it.
2. Double-click **`Setup-FigCraft-Relay.bat`**. It checks Node,
   installs dependencies, opens Cloudflare login if needed, asks for
   an admin password (hidden, never written to a file), deploys the
   relay to your account, uploads the secrets, verifies the relay is
   healthy, and writes the local client config for you.
3. Connect Gemini once: Gemini Web -> Settings -> Personal
   Intelligence -> Connected Apps -> **+ Custom**.
   - MCP server URL: the `https://figcraft-relay.<your-subdomain>.workers.dev/mcp`
     address Setup printed.
   - Client ID / Client Secret: leave empty first. If Gemini refuses
     empty values, use Client ID `figcraft` and your admin password
     as the Client Secret.
   - Approve on the relay page with your admin password.

## Daily use

1. Double-click **`Start-FigCraft-Relay.bat`** and enter the document
   Gemini may edit (numeric id is safest). Start opens FigCraft,
   the local gateway, and the relay client in order, then shows
   `SIAP` (ready) with the allowed document.
2. Open that document in FigCraft. In a new Gemini chat, type `@`,
   pick the FigCraft connector, and ask for the edit.
3. When done, double-click **`Stop-FigCraft-Relay.bat`**. The client
   and gateway stop, Gemini can no longer edit, FigCraft stays open.

If the local gateway dies mid-session, edits will break. Stop, then
Start again from the beginning. Do not restart only one part.

## One-document guard

`client/mcp-guard.mjs` sits between the gateway and FigCraft and
checks every tool call:

- A call naming another document is rejected. A call with no
  document is forced to the document you chose at Start, so
  switching tabs in FigCraft does not move Gemini's target.
- Nested `document` / `documentId` / `fileId` values inside
  `run_command` and `batch` that point elsewhere are rejected too.
- `open_file`, `pointer`, `key`, `type_text`, `inspect_ui`, and
  `export` are disabled and hidden from Gemini's tool list.
  `save_file` is forced to the allowed document.

Honest limit: the guard checks which document a call targets, not
what the design commands inside that document do. Inside the allowed
document, Gemini has the full FigCraft toolset.

## Security

- The relay is yours. MCP traffic (including document text) passes
  through your own Cloudflare account, readable there. Do not point
  this at a relay someone else hosts for you.
- Knowing the relay address is not enough: Gemini must pass OAuth
  with your admin password, and your laptop must present its client
  token. A leaked password or token means full access while the
  client is running. Rotate by re-running Setup.
- Secrets live only in Cloudflare and in
  `client/relay-client.config.json` on your machine. That file is
  git-ignored. Never commit it, screenshot it, or paste it in chat.
- Start with a dummy document. Before opening real work on a new
  machine, run the A/B test: allow document AAA, ask Gemini to edit
  document BBB, and confirm the guard rejects it and BBB is intact.

## Status

Proven on the author's Windows machine with real Gemini and FigCraft
(2026-12-23): deploy once, connect once, Gemini created and edited
text in the allowed document, editing another document was rejected
by the guard, Stop made Gemini fail, and one-click Start/Stop works.
Local tests: relay transport 22/22, guard 15/15 (`npm test` runs the
transport test; the guard test is `node test/mcp-guard.test.mjs`).

Honest gaps: the one-click Setup script is new and has not yet been
run end-to-end by a second person. The manual path below is the
fallback if Setup fails. Gemini's custom apps menu depends on your
account, region, and language; this bridge does not change that.

## Manual setup (fallback)

```powershell
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put CLIENT_TOKEN
npx wrangler secret put SESSION_SECRET
```

`CLIENT_TOKEN` and `SESSION_SECRET` are long random strings, different
from each other. Careful with `secret put`: the value you type after
the command is the secret. Pasting the value as a command argument
makes it the secret's *name*, and pressing Enter on empty uploads an
empty secret. Then copy `client/relay-client.config.example.json` to
`client/relay-client.config.json` and fill in `relayUrl`,
`clientToken`, and `localMcpUrl`
(`http://127.0.0.1:8080/mcp-relay-local`).

Extracting a newer ZIP over the old folder keeps your config and
`node_modules`. Extracting to a new folder leaves them behind.

## Project layout

```text
Setup-FigCraft-Relay.bat        one-click setup (deploy + secrets + config)
Start-FigCraft-Relay.bat        one-click start (daily use)
Stop-FigCraft-Relay.bat         one-click stop
scripts/                        PowerShell behind the .bat files
src/worker.js                   Cloudflare Worker + Durable Object + OAuth
client/relay-client.mjs         local client (outbound WebSocket)
client/mcp-guard.mjs            one-document guard (stdio MCP proxy)
client/*.config.example.json    example config (copy, fill, never commit)
test/                           local relay and guard tests
wrangler.toml                   Worker name + Durable Object binding
```

## License

MIT. See [LICENSE](LICENSE).
