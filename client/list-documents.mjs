// Daftar dokumen yang sedang terbuka di FigCraft, untuk pilihan di Start.
// stdout: {"documents":[{"id":1,"name":"Poster","dirty":false}]}
// Gagal: pesan di stderr, exit 1.
import readline from 'node:readline';
import { spawnCli } from './figcraft-cli.mjs';

const child = spawnCli('pipe');
let stderr = ''; // ditampilkan hanya kalau gagal
child.stderr.on('data', (d) => { stderr += d; });
const waiting = new Map();
let nextId = 0;

function fail(message) {
  console.error([stderr.trim(), message].filter(Boolean).join('\n'));
  child.kill();
  process.exit(1);
}
function request(method, params) {
  const id = ++nextId;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

child.on('error', (err) => fail(`figcraft-cli tidak bisa dijalankan: ${err.message}`));
child.on('close', (code) => fail(`figcraft-cli berhenti (kode ${code}).`));
child.stdin.on('error', () => {});
setTimeout(() => fail('FigCraft tidak menjawab dalam 30 detik.'), 30_000);
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  waiting.get(msg.id)?.(msg);
});

await request('initialize', {
  protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'figcraft-gemini-bridge', version: '1' },
});
child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');

const reply = await request('tools/call', { name: 'run_command', arguments: { command: 'doc.list', params: {} } });
const text = reply.result?.content?.[0]?.text ?? reply.error?.message ?? '';
if (reply.error || reply.result?.isError) fail(`FigCraft menolak: ${text}`);

const documents = JSON.parse(text).map(({ id, name, dirty }) => ({ id, name, dirty: Boolean(dirty) }));
// ASCII saja: PowerShell 5.1 membaca output program lain dengan code page konsol.
const ascii = JSON.stringify({ documents })
  .replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
process.stdout.write(ascii + '\n', () => {
  child.kill();
  process.exit(0);
});
