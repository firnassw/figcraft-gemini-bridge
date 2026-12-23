# figcraft-gemini-bridge

Edit one chosen FigCraft document from Gemini Web.

**Website:** <https://firnassw.github.io/figcraft-gemini-bridge/> (Indonesian)

[![Watch the tutorial, 3:53. On-screen text in Indonesian, no sound.](docs/img/tonton.jpg)](https://firnassw.github.io/figcraft-gemini-bridge/#video)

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
   relay to your account, uploads the secrets, checks that the relay
   accepts them, and writes the local client config for you. On a new
   Cloudflare account, wrangler asks you to pick a `workers.dev` name.
3. Connect Gemini once: Gemini Web -> Settings -> Personal
   Intelligence -> Connected Apps -> **+ Custom**.
   - MCP server URL: the `https://figcraft-relay.<your-subdomain>.workers.dev/mcp`
     address Setup printed.
   - Client ID / Client Secret: leave empty first. If Gemini refuses
     empty values, use Client ID `figcraft` and your admin password
     as the Client Secret.
   - Approve on the relay page with your admin password. The page
     names the address that gets access. If it shows a warning,
     continue only if you recognise that address.

## Daily use

1. Double-click **`Start-FigCraft-Relay.bat`**. It opens FigCraft and
   lists the documents open in it. If yours is missing, open it in
   FigCraft and press Enter, then type its number. Start then runs the
   local gateway and the relay client, and shows `SIAP` (ready) with
   the allowed document.
2. In a new Gemini chat, type `@`, pick the FigCraft connector, and
   ask for the edit. Keep that document and FigCraft open. Save a new
   document once yourself first, or Gemini cannot save it.
3. When done, double-click **`Stop-FigCraft-Relay.bat`**. The client
   and gateway stop, Gemini can no longer edit, FigCraft stays open.

If the local gateway dies, or you close the document or FigCraft,
edits are refused. Stop, then Start again from the beginning. Do not
restart only one part.

To skip the question, set `FIGCRAFT_ALLOWED_DOCUMENT` to the name of
the document. Ids work too, but they change every time FigCraft opens.

## One-document guard

`client/mcp-guard.mjs` sits between the gateway and FigCraft and
checks every message. The rules are in `client/guard-policy.mjs` and
work as an allowlist: a tool or command that is not listed is refused,
including ones a future FigCraft adds.

- Every call is forced to the document you chose at Start, so
  switching tabs in FigCraft does not move Gemini's target. A call
  that names another document is refused, also inside `run_command`
  and `batch`.
- Commands that leave the document are refused: open, close, new,
  switching tabs, libraries on disk, plugins, collaboration, app
  settings, exports.
- File paths are refused, both reading and writing. Gemini sends
  images and SVG as data instead, and `save_file` only saves the
  document to its own file.
- Tools that act on the window (`pointer`, `key`, `type_text`,
  `inspect_ui`) and resources that read the front tab are off.
- Pasting works only in the same batch as the copy, because the
  clipboard may hold something from another document.
- Closing FigCraft ends the session: ids start over when it reopens,
  and the same id could then be a different document.

Honest limit: inside the allowed document Gemini can do almost
anything, including deleting. Keep a copy of work you care about.

## Security

- The relay is yours. MCP traffic (including document text) passes
  through your own Cloudflare account, readable there. Do not point
  this at a relay someone else hosts for you.
- Knowing the relay address is not enough: Gemini must pass OAuth
  with your admin password, and your laptop must present its client
  token. After 5 wrong passwords from one address, or 50 in total, the
  relay refuses new approvals for up to 15 minutes. Sessions that are
  already connected keep working.
- A leaked password or token means access to the allowed document
  while the client is running. Re-run Setup to replace the password and
  all tokens. That cuts off everything connected before, so approve
  Gemini once more afterwards.
- Secrets live only in Cloudflare and in
  `client/relay-client.config.json` on your machine. That file is
  git-ignored. Never commit it, screenshot it, or paste it in chat.
- Start with a dummy document. Before opening real work on a new
  machine, run the A/B test: allow document AAA, ask Gemini to edit
  document BBB, and confirm the guard rejects it and BBB is intact.

## Status

The first version was proven on the author's Windows machine with real
Gemini and FigCraft (2026-12-23): deploy once, connect once, edit the
allowed document, another document refused, one-click Start/Stop.

`npm test` checks the guard and the relay. CI also runs Setup, Start,
and Stop on Windows PowerShell 5.1 with a stand-in FigCraft and
Cloudflare (`test/windows.test.mjs`).

The bridge uses `figcraft-cli mcp --attach`, which FigCraft 0.21 marks
as deprecated. If a later FigCraft removes it, Start says so and stops.

Honest gaps: the one-click Setup script has not yet been run
end-to-end against a new Cloudflare account by a second person. The
manual path below is the fallback if Setup fails. Gemini's custom apps
menu depends on your account, region, and language; this bridge does
not change that.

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

Updating from an older version: run Setup again. The relay changed too,
and Gemini needs one new approval.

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
client/guard-policy.mjs         what the guard allows
client/list-documents.mjs       open documents, for the question in Start
client/*.config.example.json    example config (copy, fill, never commit)
test/                           relay, guard, and Windows script tests
docs/                           website and tutorial video (GitHub Pages)
wrangler.toml                   Worker name + Durable Object binding
```

## License

MIT. See [LICENSE](LICENSE).
