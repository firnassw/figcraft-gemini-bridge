// Dummy supergateway stand-in: Streamable HTTP with SSE-shaped POST
// responses and Mcp-Session-Id, like the real supergateway behaviour
// observed in the VM transport test. Text starts "Sebelum".
import { createServer } from "node:http";

const port = Number(process.env.DUMMY_PORT || 18080);
const secretPath = process.env.DUMMY_PATH || "/mcp-test-secret";
let text = "Sebelum";

function sse(res, payload, headers = {}) {
  res.writeHead(200, { "content-type": "text/event-stream", ...headers });
  res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
}

const server = createServer(async (req, res) => {
  if (req.url !== secretPath) {
    res.writeHead(404).end("not found");
    return;
  }
  if (req.method === "GET") {
    res.writeHead(405, { allow: "POST, DELETE" }).end();
    return;
  }
  if (req.method === "DELETE") {
    res.writeHead(200).end();
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  let msg;
  try { msg = JSON.parse(raw); } catch { res.writeHead(400).end(); return; }

  if (msg.method === "initialize") {
    sse(res, {
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion || "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "dummy-figcraft", version: "0.1.0" },
      },
    }, { "mcp-session-id": "dummy-session-1" });
  } else if (msg.method === "notifications/initialized") {
    res.writeHead(202).end();
  } else if (msg.method === "tools/list") {
    sse(res, {
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        tools: [
          { name: "baca_teks", description: "Baca teks dummy", inputSchema: { type: "object" } },
          { name: "ubah_teks", description: "Ubah teks dummy", inputSchema: { type: "object", properties: { teks: { type: "string" } } } },
        ],
      },
    });
  } else if (msg.method === "tools/call") {
    if (msg.params?.name === "ubah_teks") text = String(msg.params.arguments?.teks ?? text);
    sse(res, {
      jsonrpc: "2.0",
      id: msg.id,
      result: { content: [{ type: "text", text }] },
    });
  } else {
    sse(res, { jsonrpc: "2.0", id: msg.id ?? null, error: { code: -32601, message: "method not found" } });
  }
});
server.listen(port, "127.0.0.1", () => console.log(`dummy-mcp listening ${port}`));
