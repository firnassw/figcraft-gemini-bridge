// Local relay client: connects OUT to the Cloudflare relay over WebSocket
// and forwards MCP HTTP requests to supergateway on 127.0.0.1:8080.
// No inbound port is opened on this laptop. Ctrl+C (Stop) closes the
// WebSocket; the relay then answers Gemini with 503.
//
// Config: relay-client.config.json next to this file (copy from the
// .example), or environment variables RELAY_URL, CLIENT_TOKEN,
// LOCAL_MCP_URL. Secrets are never logged.
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const here = dirname(fileURLToPath(import.meta.url));
const configPath = join(here, "relay-client.config.json");
let fileConfig = {};
if (existsSync(configPath)) {
  try {
    fileConfig = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    console.error("[relay-client] relay-client.config.json tidak valid JSON.");
    process.exit(1);
  }
}
const relayUrl = (process.env.RELAY_URL || fileConfig.relayUrl || "").replace(/\/$/, "");
const clientToken = process.env.CLIENT_TOKEN || fileConfig.clientToken || "";
const localMcpUrl = process.env.LOCAL_MCP_URL || fileConfig.localMcpUrl || "";

if (!relayUrl || !clientToken || !localMcpUrl) {
  console.error(
    "[relay-client] Konfigurasi belum lengkap. Salin client/relay-client.config.example.json " +
      "menjadi client/relay-client.config.json lalu isi relayUrl, clientToken, localMcpUrl. " +
      "Jangan tempel token di chat/screenshot.",
  );
  process.exit(1);
}
let wsUrl;
try {
  const u = new URL(relayUrl);
  u.protocol = u.protocol === "http:" ? "ws:" : "wss:";
  u.pathname = "/ws/client";
  wsUrl = u.toString();
  new URL(localMcpUrl);
} catch {
  console.error("[relay-client] relayUrl / localMcpUrl tidak valid.");
  process.exit(1);
}

let stopping = false;
let reconnectMs = 2000;
let socket = null;
let pingTimer = null;

function log(msg) {
  console.log(`[relay-client] ${msg}`);
}

async function handleRequest(ws, msg) {
  const { id, method, headers, body } = msg;
  try {
    const response = await fetch(localMcpUrl, {
      method,
      headers: headers || {},
      body: method === "POST" ? body : undefined,
    });
    const text = await response.text();
    const outHeaders = {};
    for (const name of ["content-type", "mcp-session-id"]) {
      const value = response.headers.get(name);
      if (value) outHeaders[name] = value;
    }
    ws.send(JSON.stringify({ type: "response", id, status: response.status, headers: outHeaders, body: text }));
  } catch (err) {
    // Supergateway / FigCraft layer is down; report honestly as 502.
    log(`MCP lokal tidak terjangkau (${err.cause?.code || err.name}). Cek supergateway + FigCraft.`);
    try {
      ws.send(JSON.stringify({
        type: "response",
        id,
        status: 502,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32000, message: "MCP lokal (supergateway/FigCraft) tidak terjangkau dari relay client." },
          id: null,
        }),
      }));
    } catch { /* socket already closed */ }
  }
}

function connect() {
  socket = new WebSocket(wsUrl, {
    headers: { authorization: `Bearer ${clientToken}` },
  });
  socket.on("open", () => {
    reconnectMs = 2000;
    log("Relay tersambung. Gemini bisa memakai connector yang sama; URL tidak berubah.");
    pingTimer = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.ping();
        socket.send(JSON.stringify({ type: "ping" }));
      }
    }, 30_000);
  });
  socket.on("message", (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }
    if (msg.type === "request") void handleRequest(socket, msg);
  });
  socket.on("close", (code) => {
    clearInterval(pingTimer);
    if (stopping) return;
    if (code === 4000) {
      log("Koneksi digantikan client lain (satu device). Berhenti.");
      process.exit(0);
    }
    log(`Relay terputus (code ${code}). Menyambung ulang dalam ${reconnectMs / 1000} detik...`);
    setTimeout(connect, reconnectMs);
    reconnectMs = Math.min(reconnectMs * 2, 30_000);
  });
  socket.on("error", (err) => {
    // 'close' follows and handles reconnect; avoid leaking headers/tokens.
    log(`Error koneksi relay: ${err.message}`);
  });
}

process.on("SIGINT", () => {
  stopping = true;
  log("Stop: menutup koneksi relay. Gemini akan menerima 503.");
  try { socket?.close(1000, "stop"); } catch { /* already closed */ }
  setTimeout(() => process.exit(0), 300);
});

log("Menyambung ke relay (keluar saja, tidak membuka port masuk)...");
connect();
