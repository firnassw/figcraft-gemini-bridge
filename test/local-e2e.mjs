// Local end-to-end test: dummy supergateway + wrangler dev (real Worker +
// Durable Object) + relay client. Proves OAuth PKCE, initialize ->
// tools/list -> tools/call through the relay, Stop => 503, and second
// session with the same token/connector. No Cloudflare account needed.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Localhost fetches must not go through a corporate/VM proxy.
if (process.env.NODE_USE_ENV_PROXY && !process.env.RELAY_E2E_CLEAN) {
  const clean = { ...process.env, RELAY_E2E_CLEAN: "1", NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost" };
  for (const k of ["NODE_USE_ENV_PROXY", "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"]) delete clean[k];
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: clean, stdio: "inherit" });
  child.on("exit", (code) => process.exit(code ?? 1));
  await new Promise(() => {}); // parent waits for child via exit handler
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RELAY = "http://127.0.0.1:18787";
const ADMIN = "test-admin-password";
const CLIENT_TOKEN = "test-client-token";
const SESSION_SECRET = "test-session-secret";
const children = [];
let passed = 0;
let failed = 0;

function check(name, ok, extra = "") {
  if (ok) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
function run(cmd, args, env = {}) {
  const child = spawn(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.env.VERBOSE && process.stdout.write(`[${cmd}] ${d}`));
  child.stderr.on("data", (d) => process.env.VERBOSE && process.stderr.write(`[${cmd}] ${d}`));
  children.push(child);
  return child;
}
async function waitFor(url, timeoutMs = 60_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return true;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}
function parseSse(text) {
  const line = text.split("\n").find((l) => l.startsWith("data: "));
  return line ? JSON.parse(line.slice(6)) : null;
}

async function main() {
  console.log("Starting dummy MCP + wrangler dev + relay client...");
  run(process.execPath, ["test/dummy-mcp.mjs"], { DUMMY_PORT: "18080", DUMMY_PATH: "/mcp-test-secret" });
  run("npx", ["wrangler", "dev", "--port", "18787", "--ip", "127.0.0.1",
    "--var", `ADMIN_PASSWORD:${ADMIN}`,
    "--var", `CLIENT_TOKEN:${CLIENT_TOKEN}`,
    "--var", `SESSION_SECRET:${SESSION_SECRET}`]);
  if (!(await waitFor(`${RELAY}/health`))) throw new Error("wrangler dev tidak naik");

  const startClient = () => run(process.execPath, ["client/relay-client.mjs"], {
    RELAY_URL: RELAY,
    CLIENT_TOKEN,
    LOCAL_MCP_URL: "http://127.0.0.1:18080/mcp-test-secret",
  });
  let client = startClient();
  await new Promise((r) => setTimeout(r, 1500));

  // Discovery
  const pr = await (await fetch(`${RELAY}/.well-known/oauth-protected-resource`)).json();
  check("protected-resource discovery", pr.resource === `${RELAY}/mcp`);
  const as = await (await fetch(`${RELAY}/.well-known/oauth-authorization-server`)).json();
  check("authorization-server discovery", as.code_challenge_methods_supported?.includes("S256"));

  // Unauthenticated MCP is rejected with resource_metadata challenge.
  const unauth = await fetch(`${RELAY}/mcp`, { method: "POST", body: "{}" });
  check("POST /mcp tanpa token -> 401", unauth.status === 401);
  check("WWW-Authenticate resource_metadata", (unauth.headers.get("www-authenticate") || "").includes("oauth-protected-resource"));

  // Dynamic client registration
  const reg = await fetch(`${RELAY}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["https://example.com/callback"] }),
  });
  check("dynamic client registration", reg.status === 201);

  // OAuth authorize (password approve) + PKCE token exchange
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authParams = new URLSearchParams({
    response_type: "code",
    client_id: "figcraft-gemini",
    redirect_uri: "https://example.com/callback",
    state: "state-123",
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "mcp",
  });
  const page = await fetch(`${RELAY}/oauth/authorize?${authParams}`);
  check("halaman approve tampil", page.status === 200 && (await page.text()).includes("Password admin"));
  const wrong = await fetch(`${RELAY}/oauth/authorize`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...Object.fromEntries(authParams), password: "salah" }),
    redirect: "manual",
  });
  check("password salah -> 401", wrong.status === 401);
  const approved = await fetch(`${RELAY}/oauth/authorize`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...Object.fromEntries(authParams), password: ADMIN }),
    redirect: "manual",
  });
  const location = new URL(approved.headers.get("location"));
  check("approve -> redirect code + state", approved.status === 302 && Boolean(location.searchParams.get("code")) && location.searchParams.get("state") === "state-123");

  const tokenRes = await fetch(`${RELAY}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: location.searchParams.get("code"),
      redirect_uri: "https://example.com/callback",
      code_verifier: verifier,
      client_id: "figcraft-gemini",
    }),
  });
  const tokens = await tokenRes.json();
  check("token exchange PKCE", tokenRes.status === 200 && Boolean(tokens.access_token) && Boolean(tokens.refresh_token));
  const badVerifier = await fetch(`${RELAY}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: location.searchParams.get("code"),
      redirect_uri: "https://example.com/callback",
      code_verifier: "verifier-yang-salah",
    }),
  });
  check("PKCE verifier salah -> ditolak", badVerifier.status === 400);

  const auth = { authorization: `Bearer ${tokens.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" };
  const mcp = async (payload, extraHeaders = {}) => {
    const r = await fetch(`${RELAY}/mcp`, {
      method: "POST",
      headers: { ...auth, ...extraHeaders },
      body: JSON.stringify(payload),
    });
    return { status: r.status, headers: r.headers, text: await r.text() };
  };

  // initialize -> tools/list -> tools/call through the relay
  const init = await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "uji", version: "1.0" } } });
  check("initialize lewat relay 200 + SSE", init.status === 200 && (init.headers.get("content-type") || "").includes("text/event-stream"));
  check("Mcp-Session-Id diteruskan", init.headers.get("mcp-session-id") === "dummy-session-1");
  check("initialize result dummy", parseSse(init.text)?.result?.serverInfo?.name === "dummy-figcraft");
  const notif = await mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-session-id": "dummy-session-1" });
  check("notifications/initialized -> 202", notif.status === 202);
  const list = await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "mcp-session-id": "dummy-session-1" });
  check("tools/list lewat relay", parseSse(list.text)?.result?.tools?.length === 2);
  const call = await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ubah_teks", arguments: { teks: "Sesudah" } } }, { "mcp-session-id": "dummy-session-1" });
  check("tools/call ubah Sebelum -> Sesudah", parseSse(call.text)?.result?.content?.[0]?.text === "Sesudah");
  const get = await fetch(`${RELAY}/mcp`, { headers: auth });
  check("GET /mcp -> 405", get.status === 405);
  const health = await (await fetch(`${RELAY}/health`)).json();
  check("health clientConnected true", health.clientConnected === true);

  // Refresh token works (Gemini session longevity).
  const refreshed = await fetch(`${RELAY}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
  });
  check("refresh_token -> access baru", refreshed.status === 200 && Boolean((await refreshed.json()).access_token));

  // Stop: kill client, relay must answer 503.
  client.kill("SIGINT");
  await new Promise((r) => setTimeout(r, 1200));
  const afterStop = await mcp({ jsonrpc: "2.0", id: 4, method: "tools/list" });
  check("setelah Stop -> 503", afterStop.status === 503, `dapat ${afterStop.status}`);

  // Second session: same token/connector, client restarted, no URL change.
  client = startClient();
  await new Promise((r) => setTimeout(r, 1500));
  const call2 = await mcp({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ubah_teks", arguments: { teks: "Tes Kedua" } } });
  check("sesi kedua connector sama -> Tes Kedua", parseSse(call2.text)?.result?.content?.[0]?.text === "Tes Kedua");
  const del = await fetch(`${RELAY}/mcp`, { method: "DELETE", headers: auth });
  check("DELETE /mcp diteruskan -> 200", del.status === 200);

  console.log(`\nHasil: ${passed} lolos, ${failed} gagal.`);
  if (failed) process.exitCode = 1;
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(() => {
    for (const c of children) try { c.kill("SIGTERM"); } catch { /* done */ }
    // wrangler's workerd grandchild can hold stdio open; exit explicitly.
    setTimeout(() => process.exit(process.exitCode || 0), 500);
  });
