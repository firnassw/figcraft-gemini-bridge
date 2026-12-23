// Uji pagar satu dokumen (client/mcp-guard.mjs) dengan figcraft-cli dummy.
// Jalankan: node test/mcp-guard.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Dummy figcraft-cli: menjawab initialize/tools/list, dan tools/call
// menggemakan arguments yang diterima supaya bisa diperiksa.
const dir = mkdtempSync(join(tmpdir(), 'mcp-guard-test-'));
const dummyPath = join(dir, 'figcraft-cli-dummy.mjs');
writeFileSync(dummyPath, `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return;
  if (msg.method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: {}, serverInfo: { name: 'dummy', version: '0' } } }));
  } else if (msg.method === 'tools/list') {
    const names = ['list_commands','run_command','batch','create_node','set_properties','inspect_document','get_node','select','export','screenshot','open_file','save_file','undo','redo','pointer','key','type_text','inspect_ui','wait_for_changes'];
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { tools: names.map((name) => ({ name, inputSchema: { type: 'object' } })) } }));
  } else if (msg.method === 'tools/call') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(msg.params) }] } }));
  } else {
    console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
  }
});
`);
// Guard spawn cliPath langsung; bungkus dummy dengan shim executable.
const shimPath = join(dir, 'figcraft-cli');
writeFileSync(shimPath, `#!/bin/sh\nexec node "${dummyPath}" "$@"\n`);
chmodSync(shimPath, 0o755);

const guard = spawn('node', [join(root, 'client/mcp-guard.mjs')], {
  env: {
    ...process.env,
    FIGCRAFT_ALLOWED_DOCUMENT: 'AAA',
    FIGCRAFT_CLI_PATH: shimPath,
    FIGCRAFT_CONTROL_PORT: '7979',
  },
  stdio: ['pipe', 'pipe', 'inherit'],
});

const pending = new Map();
const rl = readline.createInterface({ input: guard.stdout });
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  const resolve = pending.get(msg.id);
  if (resolve) { pending.delete(msg.id); resolve(msg); }
});

let nextId = 1;
function call(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    setTimeout(() => reject(new Error(`timeout ${method}`)), 5000);
    guard.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

let passed = 0, failed = 0;
function check(label, condition) {
  if (condition) { passed++; console.log(`  LOLOS  ${label}`); }
  else { failed++; console.log(`  GAGAL  ${label}`); }
}
const echoed = (res) => JSON.parse(res.result.content[0].text);
const isRejected = (res) => res.result?.isError === true && /Ditolak pagar/.test(res.result.content[0].text);

const init = await call('initialize', {});
check('initialize diteruskan', init.result?.serverInfo?.name === 'dummy');

const list = await call('tools/list', {});
const names = list.result.tools.map((t) => t.name);
check('tools/list tersaring: open_file/pointer/key/type_text/inspect_ui/export hilang',
  !names.some((n) => ['open_file','pointer','key','type_text','inspect_ui','export'].includes(n)));
check('tools/list tetap memuat create_node/save_file', names.includes('create_node') && names.includes('save_file'));

let res = await call('tools/call', { name: 'create_node', arguments: { type: 'text', text: 'Halo', document: 'BBB' } });
check('document lain (BBB) ditolak', isRejected(res));

res = await call('tools/call', { name: 'create_node', arguments: { type: 'text', text: 'Halo' } });
check('document kosong dipaksa ke AAA', echoed(res).arguments.document === 'AAA');

res = await call('tools/call', { name: 'create_node', arguments: { type: 'text', text: 'Halo', document: 'AAA' } });
check('document AAA diteruskan', echoed(res).arguments.document === 'AAA');

res = await call('tools/call', { name: 'open_file', arguments: { path: 'C:/rahasia.fig' } });
check('open_file ditolak', isRejected(res));

res = await call('tools/call', { name: 'pointer', arguments: { x: 1, y: 2 } });
check('pointer ditolak', isRejected(res));

res = await call('tools/call', { name: 'export', arguments: { document: 'AAA' } });
check('export ditolak walau dokumen izin', isRejected(res));

res = await call('tools/call', { name: 'save_file', arguments: {} });
check('save_file dipaksa ke AAA', echoed(res).arguments.document === 'AAA');

res = await call('tools/call', { name: 'batch', arguments: { commands: [{ command: 'node.create', params: { documentId: 2 } }] } });
check('batch bersarang documentId lain ditolak', isRejected(res));

res = await call('tools/call', { name: 'run_command', arguments: { command: 'align.left', params: { fileId: 'BBB' } } });
check('run_command params fileId lain ditolak', isRejected(res));

res = await call('tools/call', { name: 'run_command', arguments: { command: 'file.open', params: { path: 'x' } } });
check('run_command file.open ditolak', isRejected(res));

res = await call('tools/call', { name: 'batch', arguments: { commands: [{ command: 'node.create', params: { document: 'AAA' } }] } });
check('batch dokumen izin diteruskan + document atas dipaksa',
  echoed(res).arguments.document === 'AAA' && echoed(res).arguments.commands[0].params.document === 'AAA');

res = await call('tools/call', { name: 'inspect_document', arguments: { document: 2 } });
check('inspect_document id lain ditolak', isRejected(res));

console.log(`\nHasil: ${passed} lolos, ${failed} gagal.`);
guard.kill();
process.exit(failed ? 1 : 0);
