#!/usr/bin/env node
// Pagar satu dokumen untuk figcraft-gemini-bridge.
//
// Duduk antara supergateway dan figcraft-cli:
//   supergateway --stdio "node client/mcp-guard.mjs"
//   guard spawn: figcraft-cli mcp --attach <port> --timeout 300
//
// Env dari Start script:
//   FIGCRAFT_ALLOWED_DOCUMENT  nama/id dokumen yang diizinkan (wajib)
//   FIGCRAFT_CLI_PATH          path figcraft-cli.exe (wajib)
//   FIGCRAFT_CONTROL_PORT      port control FigCraft (default 7979)
//
// Aturan:
// - tools/call: arguments.document yang menunjuk dokumen lain ditolak,
//   yang kosong dipaksa ke dokumen izin.
// - Kunci document/documentId/fileId bersarang di params mana pun
//   (run_command/batch) yang menunjuk dokumen lain ditolak.
// - open_file, pointer, key, type_text, inspect_ui, export diblokir
//   total dan disaring dari tools/list.
// - Pesan lain diteruskan apa adanya.

import { spawn } from 'node:child_process';
import readline from 'node:readline';

const allowedRaw = (process.env.FIGCRAFT_ALLOWED_DOCUMENT || '').trim();
const cliPath = process.env.FIGCRAFT_CLI_PATH || '';
const controlPort = process.env.FIGCRAFT_CONTROL_PORT || '7979';

if (!allowedRaw || !cliPath) {
  console.error('[mcp-guard] FIGCRAFT_ALLOWED_DOCUMENT dan FIGCRAFT_CLI_PATH wajib diisi. Menolak jalan tanpa pagar.');
  process.exit(1);
}

// Id angka diteruskan sebagai angka, nama/path sebagai string.
const allowed = /^\d+$/.test(allowedRaw) ? Number(allowedRaw) : allowedRaw;

const BLOCKED_TOOLS = new Set([
  'open_file',
  'pointer',
  'key',
  'type_text',
  'inspect_ui',
  'export',
]);

// list_commands tidak menyentuh dokumen; sisanya dipaksa document-nya.
const NO_DOCUMENT_TOOLS = new Set(['list_commands']);

// Perintah run_command/batch yang membuka/mengekspor file atau
// menggerakkan UI: jalan pintas melewati pagar, blokir.
const BLOCKED_COMMAND = /(^|\.)(open|export|pointer|keyboard|key|type)(_|$|\.)|file\.open|file\.export/i;

function sameDocument(value) {
  if (value === undefined || value === null || value === '') return false;
  return String(value) === String(allowed);
}

// Cari kunci dokumen bersarang yang menunjuk dokumen lain.
function findForeignDocument(node, path = '') {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const hit = findForeignDocument(node[i], `${path}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, value] of Object.entries(node)) {
    const here = path ? `${path}.${key}` : key;
    if (/^(document|documentId|fileId)$/i.test(key)) {
      if (value !== undefined && value !== null && value !== '' && !sameDocument(value)) {
        return { path: here, value };
      }
    } else if (value && typeof value === 'object') {
      const hit = findForeignDocument(value, here);
      if (hit) return hit;
    }
  }
  return null;
}

function findBlockedCommand(node) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findBlockedCommand(item);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'command' && typeof value === 'string' && BLOCKED_COMMAND.test(value)) {
      return value;
    }
    if (value && typeof value === 'object') {
      const hit = findBlockedCommand(value);
      if (hit) return hit;
    }
  }
  return null;
}

const child = spawn(cliPath, ['mcp', '--attach', String(controlPort), '--timeout', '300'], {
  stdio: ['pipe', 'pipe', 'inherit'],
});

child.on('error', (err) => {
  console.error(`[mcp-guard] Gagal menjalankan figcraft-cli: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code) => {
  process.exit(code ?? 0);
});

function sendToClient(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function rejectCall(id, reason) {
  if (id === undefined || id === null) return; // notifikasi: buang saja
  sendToClient({
    jsonrpc: '2.0',
    id,
    result: {
      content: [{ type: 'text', text: `Ditolak pagar satu dokumen: ${reason} Dokumen yang diizinkan hanya "${allowedRaw}".` }],
      isError: true,
    },
  });
}

// Id request tools/list, supaya responsnya bisa disaring.
const toolsListIds = new Set();

const fromClient = readline.createInterface({ input: process.stdin });
fromClient.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    child.stdin.write(line + '\n');
    return;
  }

  if (msg.method === 'tools/list' && msg.id !== undefined) {
    toolsListIds.add(msg.id);
  }

  if (msg.method === 'tools/call') {
    const name = msg.params?.name;
    const args = msg.params?.arguments ?? {};

    if (BLOCKED_TOOLS.has(name)) {
      rejectCall(msg.id, `tool "${name}" dimatikan selama sesi ini.`);
      return;
    }

    const blockedCommand = findBlockedCommand(args);
    if (blockedCommand) {
      rejectCall(msg.id, `perintah "${blockedCommand}" dimatikan selama sesi ini.`);
      return;
    }

    const foreign = findForeignDocument(args);
    if (foreign) {
      rejectCall(msg.id, `${foreign.path} menunjuk dokumen "${foreign.value}", bukan dokumen izin.`);
      return;
    }

    if (!NO_DOCUMENT_TOOLS.has(name)) {
      args.document = allowed;
      msg.params = { ...msg.params, arguments: args };
    }
    child.stdin.write(JSON.stringify(msg) + '\n');
    return;
  }

  child.stdin.write(line + '\n');
});
fromClient.on('close', () => {
  child.kill();
});

const fromChild = readline.createInterface({ input: child.stdout });
fromChild.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(line + '\n');
    return;
  }

  if (msg.id !== undefined && toolsListIds.has(msg.id)) {
    toolsListIds.delete(msg.id);
    const tools = msg.result?.tools;
    if (Array.isArray(tools)) {
      msg.result.tools = tools.filter((tool) => !BLOCKED_TOOLS.has(tool?.name));
      process.stdout.write(JSON.stringify(msg) + '\n');
      return;
    }
  }

  process.stdout.write(line + '\n');
});

console.error(`[mcp-guard] Pagar aktif. Dokumen izin: "${allowedRaw}". Tool diblokir: ${[...BLOCKED_TOOLS].join(', ')}.`);
