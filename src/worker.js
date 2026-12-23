// figcraft-gemini-bridge relay — clean-room minimal prototype.
// One user, one device. Gemini -> Worker (/mcp, OAuth 2.1 PKCE) ->
// Durable Object -> WebSocket -> local client -> supergateway 127.0.0.1:8080.
// The relay forwards HTTP MCP as-is (method, selected headers, body,
// status, content-type incl. SSE text responses, Mcp-Session-Id).
// It does not understand MCP content; document/action limits stay local.

const ACCESS_TTL = 60 * 60; // 1 hour
const REFRESH_TTL = 30 * 24 * 60 * 60; // 30 days
const CODE_TTL = 5 * 60;
const REQUEST_TIMEOUT_MS = 240_000;
// Wrong admin passwords allowed per window. The global cap also stops
// guessing from many addresses; it only pauses new approvals, never
// sessions that are already connected.
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_TOTAL = 50;
const FORWARD_HEADERS = [
  "content-type",
  "accept",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
];

// ---------- small crypto helpers (WebCrypto, no dependencies) ----------
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replaceAll("-", "+").replaceAll("_", "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
async function signToken(secret, payload) {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}
async function verifyToken(secret, token) {
  if (!token || typeof token !== "string") return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra) return null;
  let ok = false;
  try {
    ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      b64urlDecode(sig),
      enc.encode(body),
    );
  } catch {
    return null;
  }
  if (!ok) return null;
  try {
    const payload = JSON.parse(dec.decode(b64urlDecode(body)));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}
async function sha256B64url(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return b64url(digest);
}
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const max = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < max; i++) {
    diff |= (a.charCodeAt(i % Math.max(a.length, 1)) || 0) ^
      (b.charCodeAt(i % Math.max(b.length, 1)) || 0);
  }
  return diff === 0;
}
// Tokens are signed with SESSION_SECRET and ADMIN_PASSWORD together, so
// changing either one invalidates every token issued before.
const tokenSecret = (env) => `${env.SESSION_SECRET}\n${env.ADMIN_PASSWORD}`;

/**
 * Check the admin password, rate limited in the Durable Object.
 * Returns "ok", "wrong" or "locked". While locked, even the right
 * password answers "locked", so guessing learns nothing.
 */
async function checkPassword(request, env, password) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const stub = env.RELAY.get(env.RELAY.idFromName("relay"));
  const res = await stub.fetch("https://relay/internal/attempt", {
    method: "POST",
    body: JSON.stringify({
      // One IPv6 customer owns a whole /64: count it as one address.
      ip: ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip,
      ok: timingSafeEqual(password, env.ADMIN_PASSWORD),
    }),
  });
  return (await res.json()).verdict;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}
function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// ---------- Worker entry ----------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = url.origin;

    if (!env.ADMIN_PASSWORD || !env.CLIENT_TOKEN || !env.SESSION_SECRET) {
      return json({ error: "relay_not_configured", error_description: "Secrets belum diisi." }, 503);
    }

    // Health / status
    if (url.pathname === "/" || url.pathname === "/health") {
      const stub = env.RELAY.get(env.RELAY.idFromName("relay"));
      const status = await stub.fetch("https://relay/internal/status");
      const { clientConnected } = await status.json();
      return json({ ok: true, service: "figcraft-gemini-bridge-relay", clientConnected });
    }

    // OAuth discovery (RFC 9728 + RFC 8414 shapes Gemini expects)
    if (
      url.pathname === "/.well-known/oauth-protected-resource" ||
      url.pathname === "/.well-known/oauth-protected-resource/mcp"
    ) {
      return json({
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return json({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
        scopes_supported: ["mcp"],
      });
    }

    // Dynamic client registration: stateless, public client + PKCE.
    if (url.pathname === "/oauth/register" && request.method === "POST") {
      let body = {};
      try { body = await request.json(); } catch { /* empty ok */ }
      return json({
        client_id: "figcraft-gemini",
        client_id_issued_at: Math.floor(Date.now() / 1000),
        redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: "mcp",
      }, 201);
    }

    if (url.pathname === "/oauth/authorize") {
      return handleAuthorize(request, env, url);
    }
    if (url.pathname === "/oauth/token" && request.method === "POST") {
      return handleToken(request, env);
    }

    // Local client WebSocket (outbound from the laptop).
    if (url.pathname === "/ws/client") {
      const auth = request.headers.get("authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : request.headers.get("x-client-token");
      if (!timingSafeEqual(token || "", env.CLIENT_TOKEN)) {
        return json({ error: "unauthorized" }, 401);
      }
      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return json({ error: "websocket_required" }, 426);
      }
      const stub = env.RELAY.get(env.RELAY.idFromName("relay"));
      return stub.fetch(request);
    }

    // MCP endpoint.
    if (url.pathname === "/mcp") {
      const auth = request.headers.get("authorization") || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
      const payload = await verifyToken(tokenSecret(env), token);
      if (!payload || payload.type !== "access") {
        return json(
          { error: "unauthorized", error_description: "OAuth access token required." },
          401,
          {
            "www-authenticate":
              `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
          },
        );
      }
      if (request.method === "GET") {
        // Server-initiated SSE stream is not relayed in this prototype.
        // Streamable HTTP servers may answer 405 here; POST responses
        // (including SSE-shaped ones) are forwarded as-is.
        return json(
          { jsonrpc: "2.0", error: { code: -32000, message: "GET stream not supported by relay prototype" }, id: null },
          405,
          { allow: "POST, DELETE" },
        );
      }
      if (request.method !== "POST" && request.method !== "DELETE") {
        return json({ error: "method_not_allowed" }, 405, { allow: "POST, DELETE" });
      }
      const stub = env.RELAY.get(env.RELAY.idFromName("relay"));
      return stub.fetch("https://relay/internal/mcp", {
        method: request.method,
        headers: request.headers,
        body: request.method === "POST" ? await request.text() : undefined,
      });
    }

    return json({ error: "not_found" }, 404);
  },
};

async function handleAuthorize(request, env, url) {
  const params = request.method === "POST"
    ? new URLSearchParams(await request.text())
    : url.searchParams;
  const get = (k) => params.get(k) || "";
  const clientId = get("client_id");
  const redirectUri = get("redirect_uri");
  const state = get("state");
  const codeChallenge = get("code_challenge");
  const method = get("code_challenge_method") || "S256";
  const scope = get("scope") || "mcp";

  let redirect;
  try {
    redirect = new URL(redirectUri);
    const local = redirect.protocol === "http:" && ["localhost", "127.0.0.1"].includes(redirect.hostname);
    if (redirect.protocol !== "https:" && !local) throw new Error("bad redirect");
  } catch {
    return json({ error: "invalid_request", error_description: "redirect_uri tidak valid." }, 400);
  }
  if (get("response_type") !== "code" || !codeChallenge || method !== "S256") {
    return json({ error: "invalid_request", error_description: "Wajib response_type=code + PKCE S256." }, 400);
  }

  if (request.method === "GET") {
    const hidden = ["response_type", "client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "scope"]
      .map((k) => `<input type="hidden" name="${k}" value="${escapeHtml(get(k))}">`)
      .join("");
    // The approval goes to this address. A link made by someone else would
    // show theirs here, so name it, and make anything but Google explicit.
    const target = escapeHtml(redirect.host);
    // Only Google's own OAuth hosts, not all of google.com: anyone can put
    // a page on script.google.com or sites.google.com.
    const isGoogle = redirect.protocol === "https:" &&
      /^(oauth-redirect(-[a-z]+)?\.googleusercontent\.com|gemini\.google\.com)$/.test(redirect.hostname);
    const warning = isGoogle ? "" : `<p class="warn"><strong>Hati-hati:</strong> ini bukan alamat callback Gemini yang dikenal. Kalau kamu tidak mengenalnya, tutup halaman ini.</p>
<label class="check"><input type="checkbox" required> Saya kenal alamat ini dan memang mau memberinya akses</label>`;
    const html = `<!doctype html><html lang="id"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Setujui FigCraft Relay</title>
<style>body{font-family:system-ui,sans-serif;max-width:26rem;margin:12vh auto;padding:0 1rem;color:#1d2b25}
input[type=password]{width:100%;padding:.7rem;margin:.6rem 0 1rem;box-sizing:border-box}
button{width:100%;padding:.8rem;background:#0f7a55;color:#fff;border:0;border-radius:.5rem;font-size:1rem;cursor:pointer}
small{color:#5a6a62}.target{padding:.7rem;background:#eef4f1;border-radius:.5rem;overflow-wrap:anywhere}
.warn{padding:.7rem;background:#fdecea;color:#8a1c12;border-radius:.5rem}.check{display:block;margin-bottom:1rem}</style></head><body>
<h1>Hubungkan Gemini ke FigCraft?</h1>
<p>Relay ini meneruskan perintah Gemini ke FigCraft di laptop kamu selama client lokal berjalan. Masukkan password admin relay untuk menyetujui.</p>
<p class="target">Akses akan diberikan ke: <strong>${target}</strong></p>
<form method="POST" action="/oauth/authorize">${hidden}${warning}
<label>Password admin relay<input type="password" name="password" autocomplete="current-password" required autofocus></label>
<button type="submit">Setujui</button></form>
<p><small>Jangan setujui kalau kamu tidak baru saja menekan Connect di Gemini.</small></p>
</body></html>`;
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "frame-ancestors 'none'",
        "referrer-policy": "no-referrer",
      },
    });
  }

  if (request.method === "POST") {
    const verdict = await checkPassword(request, env, get("password"));
    if (verdict === "locked") {
      return new Response("Terlalu banyak password salah. Tunggu 15 menit, lalu coba lagi.", { status: 429 });
    }
    if (verdict !== "ok") {
      return new Response("Password salah. Kembali dan coba lagi.", { status: 401 });
    }
    const now = Math.floor(Date.now() / 1000);
    const code = await signToken(tokenSecret(env), {
      type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: codeChallenge,
      scope,
      iat: now,
      exp: now + CODE_TTL,
      jti: crypto.randomUUID(),
    });
    redirect.searchParams.set("code", code);
    if (state) redirect.searchParams.set("state", state);
    return Response.redirect(redirect.toString(), 302);
  }
  return json({ error: "method_not_allowed" }, 405);
}

async function issueTokens(env, scope) {
  const now = Math.floor(Date.now() / 1000);
  const access_token = await signToken(tokenSecret(env), {
    type: "access", scope: scope || "mcp", iat: now, exp: now + ACCESS_TTL, jti: crypto.randomUUID(),
  });
  const refresh_token = await signToken(tokenSecret(env), {
    type: "refresh", scope: scope || "mcp", iat: now, exp: now + REFRESH_TTL, jti: crypto.randomUUID(),
  });
  return {
    access_token,
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token,
    scope: scope || "mcp",
  };
}

async function handleToken(request, env) {
  const params = new URLSearchParams(await request.text());
  const grant = params.get("grant_type");

  if (grant === "authorization_code") {
    const payload = await verifyToken(tokenSecret(env), params.get("code"));
    if (!payload || payload.type !== "code") {
      return json({ error: "invalid_grant" }, 400);
    }
    if (params.get("redirect_uri") && params.get("redirect_uri") !== payload.redirect_uri) {
      return json({ error: "invalid_grant", error_description: "redirect_uri mismatch" }, 400);
    }
    const verifier = params.get("code_verifier") || "";
    if (!verifier || (await sha256B64url(verifier)) !== payload.code_challenge) {
      return json({ error: "invalid_grant", error_description: "PKCE verifier mismatch" }, 400);
    }
    return json(await issueTokens(env, payload.scope));
  }

  if (grant === "refresh_token") {
    const payload = await verifyToken(tokenSecret(env), params.get("refresh_token"));
    if (!payload || payload.type !== "refresh") {
      return json({ error: "invalid_grant" }, 400);
    }
    return json(await issueTokens(env, payload.scope));
  }

  if (grant === "client_credentials") {
    // Manual fallback if Gemini asks for Client ID/Secret instead of DCR:
    // Client ID "figcraft", Client Secret = ADMIN_PASSWORD.
    let clientId = params.get("client_id") || "";
    let clientSecret = params.get("client_secret") || "";
    const basic = request.headers.get("authorization") || "";
    if (!clientSecret && basic.startsWith("Basic ")) {
      try {
        const decoded = dec.decode(b64urlDecode(basic.slice(6).replaceAll("+", "-").replaceAll("/", "_")));
        const i = decoded.indexOf(":");
        clientId = decodeURIComponent(decoded.slice(0, i));
        clientSecret = decodeURIComponent(decoded.slice(i + 1));
      } catch { /* fall through */ }
    }
    if (clientId !== "figcraft") return json({ error: "invalid_client" }, 401);
    const verdict = await checkPassword(request, env, clientSecret);
    if (verdict === "locked") {
      return json({ error: "temporarily_unavailable", error_description: "Terlalu banyak password salah. Tunggu 15 menit." }, 429);
    }
    if (verdict !== "ok") return json({ error: "invalid_client" }, 401);
    return json(await issueTokens(env, params.get("scope") || "mcp"));
  }

  return json({ error: "unsupported_grant_type" }, 400);
}

// ---------- Durable Object: holds the one local-client WebSocket ----------
export class RelayHub {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.pending = new Map(); // id -> {resolve, timer}
  }

  clientSocket() {
    const sockets = this.ctx.getWebSockets("client");
    return sockets.length ? sockets[sockets.length - 1] : null;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/internal/status") {
      return json({ clientConnected: Boolean(this.clientSocket()) });
    }

    if (url.pathname === "/internal/attempt") {
      const { ip, ok } = await request.json();
      return json({ verdict: await this.passwordAttempt(ip, ok) });
    }

    if (url.pathname === "/ws/client") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      // One device: a new client replaces the old connection.
      for (const old of this.ctx.getWebSockets("client")) {
        try { old.close(4000, "replaced by new client"); } catch { /* already closed */ }
      }
      this.ctx.acceptWebSocket(server, ["client"]);
      server.send(JSON.stringify({ type: "hello", service: "figcraft-gemini-bridge-relay" }));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/internal/mcp") {
      const socket = this.clientSocket();
      if (!socket) {
        return json(
          { jsonrpc: "2.0", error: { code: -32000, message: "FigCraft bridge client is not running (Start belum jalan / sudah Stop)." }, id: null },
          503,
        );
      }
      const id = crypto.randomUUID();
      const headers = {};
      for (const name of FORWARD_HEADERS) {
        const value = request.headers.get(name);
        if (value) headers[name] = value;
      }
      const body = request.method === "POST" ? await request.text() : "";
      const result = new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.pending.delete(id);
          resolve({
            status: 504,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Relay timeout menunggu FigCraft lokal." }, id: null }),
          });
        }, REQUEST_TIMEOUT_MS);
        this.pending.set(id, { resolve, timer });
      });
      try {
        socket.send(JSON.stringify({ type: "request", id, method: request.method, headers, body }));
      } catch {
        const entry = this.pending.get(id);
        if (entry) { clearTimeout(entry.timer); this.pending.delete(id); }
        return json(
          { jsonrpc: "2.0", error: { code: -32000, message: "FigCraft bridge client terputus." }, id: null },
          503,
        );
      }
      const response = await result;
      return new Response(response.body === "" ? null : response.body, {
        status: response.status,
        headers: response.headers,
      });
    }

    return json({ error: "not_found" }, 404);
  }

  // Kept in storage, not memory: this object hibernates between requests.
  async passwordAttempt(ip, ok) {
    const now = Date.now();
    const fails = ((await this.ctx.storage.get("passwordFails")) || []).filter((f) => f.at > now - ATTEMPT_WINDOW_MS);
    const fromIp = fails.filter((f) => f.ip === ip).length;
    if (fromIp >= MAX_FAILS_PER_IP || fails.length >= MAX_FAILS_TOTAL) return "locked";
    if (ok) {
      if (fromIp) await this.ctx.storage.put("passwordFails", fails.filter((f) => f.ip !== ip));
      return "ok";
    }
    await this.ctx.storage.put("passwordFails", [...fails, { ip, at: now }]);
    return "wrong";
  }

  webSocketMessage(_socket, message) {
    let data;
    try {
      data = JSON.parse(typeof message === "string" ? message : dec.decode(message));
    } catch {
      return;
    }
    if (data.type === "ping") return;
    if (data.type !== "response" || !data.id) return;
    const entry = this.pending.get(data.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(data.id);
    const headers = {};
    for (const name of ["content-type", "mcp-session-id"]) {
      if (data.headers && typeof data.headers[name] === "string") headers[name] = data.headers[name];
    }
    entry.resolve({
      status: Number.isInteger(data.status) ? data.status : 502,
      headers,
      body: typeof data.body === "string" ? data.body : "",
    });
  }

  webSocketClose(socket) {
    this.failPending(socket);
  }
  webSocketError(socket) {
    this.failPending(socket);
  }
  failPending(socket) {
    // Only fail in-flight requests if no other client socket remains.
    const others = this.ctx.getWebSockets("client").filter((s) => s !== socket);
    if (others.length) return;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.resolve({
        status: 503,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "FigCraft bridge client berhenti (Stop)." }, id: null }),
      });
      this.pending.delete(id);
    }
  }
}
