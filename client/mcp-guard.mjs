#!/usr/bin/env node
// Pagar satu dokumen untuk figcraft-gemini-bridge.
//
// Duduk antara supergateway dan figcraft-cli:
//   supergateway --stdio "node client/mcp-guard.mjs"
//   guard spawn: figcraft-cli mcp --attach <port> (lihat figcraft-cli.mjs)
//
// Env dari Start script (selain yang dibaca figcraft-cli.mjs):
//   FIGCRAFT_ALLOWED_DOCUMENT  id dokumen yang diizinkan (wajib)
//   FIGCRAFT_ALLOWED_NAME      nama dokumen itu
//   FIGCRAFT_PID               PID FigCraft saat dokumen dipilih. Id hanya
//                              berlaku selama FigCraft itu hidup; sesudah
//                              dibuka ulang, id yang sama bisa jadi milik
//                              dokumen lain, jadi semua edit ditolak.
//
// Aturannya ada di guard-policy.mjs. Di sini hanya penerusannya: yang
// tidak dikenal ditolak, tidak ada yang diteruskan mentah.

import readline from 'node:readline';
import { cliPath, spawnCli } from './figcraft-cli.mjs';
import { createPolicy, filterCommandList, filterResources, filterTools, resourceAllowed } from './guard-policy.mjs';

const allowedId = (process.env.FIGCRAFT_ALLOWED_DOCUMENT || '').trim();
const figcraftPid = Number(process.env.FIGCRAFT_PID) || 0;

if (!allowedId || !cliPath) {
  console.error('[mcp-guard] FIGCRAFT_ALLOWED_DOCUMENT dan FIGCRAFT_CLI_PATH wajib diisi. Menolak jalan tanpa pagar.');
  process.exit(1);
}

const policy = createPolicy(allowedId, (process.env.FIGCRAFT_ALLOWED_NAME || '').trim());

const child = spawnCli();
child.on('error', (err) => {
  console.error(`[mcp-guard] Gagal menjalankan figcraft-cli: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code) => process.exit(code ?? 0));
child.stdin.on('error', () => {}); // CLI mati: 'exit' di atas yang menutup

const toClient = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
const toFigCraft = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');

// Notifikasi (tanpa id) tidak boleh dijawab: dibuang saja.
function fail(id, code, message) {
  if (id !== undefined && id !== null) toClient({ jsonrpc: '2.0', id, error: { code, message } });
}
function rejectCall(id, reason) {
  if (id === undefined || id === null) return;
  const text = `Ditolak pagar satu dokumen: ${reason} Dokumen yang diizinkan hanya "${policy.label}".`;
  toClient({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } });
}

function figcraftRestarted() {
  if (!figcraftPid) return false;
  try {
    process.kill(figcraftPid, 0); // sinyal 0: hanya mengecek proses ada
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

function describeGuard(result) {
  const note = `Sesi ini dikunci ke satu dokumen: "${policy.label}". Argumen document terisi otomatis, ` +
    'jadi tidak perlu diisi. File di laptop tidak bisa dibaca atau ditulis lewat path: kirim gambar sebagai data (base64), ' +
    'dan simpan dengan save_file tanpa path.';
  return { ...result, instructions: [result?.instructions, note].filter(Boolean).join('\n\n') };
}

const PASS = new Set(['ping', 'prompts/list', 'prompts/get', 'logging/setLevel']);
const FILTERS = {
  initialize: describeGuard,
  'tools/list': filterTools,
  'resources/list': filterResources,
  'resources/templates/list': filterResources,
};
// id permintaan -> saringan untuk jawabannya.
const pending = new Map();

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    msg = null;
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    toClient({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Pesan harus satu objek JSON-RPC.' } });
    return;
  }
  const { id, method } = msg;

  if (method === undefined || String(method).startsWith('notifications/') || PASS.has(method)) {
    toFigCraft(msg);
  } else if (Object.hasOwn(FILTERS, method)) {
    pending.set(id, FILTERS[method]);
    toFigCraft(msg);
  } else if (method === 'resources/read') {
    if (resourceAllowed(msg.params?.uri)) toFigCraft(msg);
    else fail(id, -32002, 'Resource ini membaca tab depan, jadi dimatikan. Pakai inspect_document, get_node, design_documents, atau run_command comment.list.');
  } else if (method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};
    if (typeof args !== 'object' || Array.isArray(args)) {
      fail(id, -32602, 'arguments harus berupa objek.');
      return;
    }
    const reason = figcraftRestarted()
      ? 'FigCraft sudah ditutup sejak Start. Minta user klik Stop lalu Start lagi dan memilih dokumennya.'
      : policy.checkTool(name, args);
    if (reason) {
      rejectCall(id, reason);
      return;
    }
    if (name === 'list_commands') pending.set(id, filterCommandList);
    toFigCraft({ ...msg, params: { ...msg.params, arguments: args } });
  } else {
    fail(id, -32601, `Metode ${method} dimatikan oleh pagar.`);
  }
}).on('close', () => child.kill());

readline.createInterface({ input: child.stdout }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return; // stdout adalah aliran protokol: baris rusak tidak berguna bagi Gemini
  }
  const filter = pending.get(msg.id);
  if (filter) {
    pending.delete(msg.id);
    if (msg.result) msg.result = filter(msg.result);
  }
  toClient(msg);
});

console.error(`[mcp-guard] Pagar aktif. Dokumen izin: "${policy.label}".`);
