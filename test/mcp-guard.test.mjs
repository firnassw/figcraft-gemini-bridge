// Uji pagar satu dokumen (client/mcp-guard.mjs) dengan figcraft-cli dummy.
// Jalankan: node test/mcp-guard.test.mjs
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import readline from 'node:readline';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Guard menjalankan "<cli> mcp ...", jadi dengan cli = node dan file
// bernama "mcp" di folder kerja, dummy jalan di Windows maupun Linux.
const dir = mkdtempSync(join(tmpdir(), 'mcp-guard-test-'));
copyFileSync(join(root, 'test/dummy-figcraft-cli.cjs'), join(dir, 'mcp'));

let passed = 0, failed = 0;
function check(label, condition) {
  if (condition) { passed++; console.log(`  LOLOS  ${label}`); }
  else { failed++; console.log(`  GAGAL  ${label}`); }
}

const cliEnv = { ...process.env, FIGCRAFT_CLI_PATH: process.execPath, FIGCRAFT_CONTROL_PORT: '7979' };

function startGuard(env) {
  const guard = spawn(process.execPath, [join(root, 'client/mcp-guard.mjs')], {
    cwd: dir, env: { ...cliEnv, ...env }, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const pending = new Map();
  readline.createInterface({ input: guard.stdout }).on('line', (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  let nextId = 1;
  const send = (raw) => guard.stdin.write(raw + '\n');
  const call = (method, params) => {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, resolve);
      setTimeout(() => reject(new Error(`timeout ${method} ${JSON.stringify(params)}`)), 5000).unref();
      send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  };
  return {
    guard, call, send,
    tool: (name, args) => call('tools/call', { name, arguments: args }),
    run: (command, params) => call('tools/call', { name: 'run_command', arguments: { command, params } }),
    batch: (...commands) => call('tools/call', { name: 'batch', arguments: { commands } }),
  };
}
const echoed = (res) => JSON.parse(res.result.content[0].text);
const isRejected = (res) => res.result?.isError === true && /Ditolak pagar/.test(res.result.content[0].text);
const passes = (res) => !res.error && !res.result.isError;

const { guard, call, send, tool, run, batch } = startGuard({ FIGCRAFT_ALLOWED_DOCUMENT: 'AAA' });

// --- penerusan dasar ---
const init = await call('initialize', {});
check('initialize diteruskan', init.result?.serverInfo?.name === 'dummy');
check('petunjuk FigCraft tetap ada + keterangan pagar', /^Petunjuk FigCraft\.[^]*AAA/.test(init.result.instructions));
check('ping diteruskan', (await call('ping')).result?.diteruskan === 'ping');

const tools = (await call('tools/list', {})).result.tools;
const names = tools.map((t) => t.name);
check('tools/list tersaring: file, UI, dan tool asing hilang',
  !names.some((n) => ['open_file', 'pointer', 'key', 'type_text', 'inspect_ui', 'export', 'export_assets', 'wait_for_changes', 'agent_folders', 'tool_masa_depan'].includes(n)));
check('tools/list tetap memuat create_node/save_file/screenshot', ['create_node', 'save_file', 'screenshot'].every((n) => names.includes(n)));
const props = (name) => Object.keys(tools.find((t) => t.name === name).inputSchema.properties);
check('skema: save_file tanpa path, screenshot tanpa window', !props('save_file').includes('path') && !props('screenshot').includes('window'));
check('skema create_node tidak diubah', props('create_node').includes('path'));
const listed = (await tool('list_commands', {})).result.content[0].text;
check('list_commands hanya menawarkan yang diizinkan', /node\.create/.test(listed) && !/doc\.switch|file\.close/.test(listed));

// --- dokumen tujuan ---
let res = await tool('create_node', { type: 'text', text: 'Halo', document: 'BBB' });
check('document lain (BBB) ditolak', isRejected(res));
res = await tool('create_node', { type: 'text', text: 'Halo' });
check('document kosong dipaksa ke AAA', echoed(res).arguments.document === 'AAA');
res = await tool('create_node', { type: 'text', text: 'Halo', document: 'AAA' });
check('document AAA diteruskan', echoed(res).arguments.document === 'AAA');
res = await tool('save_file', {});
check('save_file dipaksa ke AAA', echoed(res).arguments.document === 'AAA');
check('inspect_document id lain ditolak', isRejected(await tool('inspect_document', { document: 2 })));
check('batch bersarang documentId lain ditolak', isRejected(await batch({ command: 'node.create', params: { documentId: 2 } })));
check('run_command params fileId lain ditolak', isRejected(await run('align.left', { fileId: 'BBB' })));
check('run_command params document_id lain ditolak', isRejected(await run('align.left', { document_id: 'BBB' })));
res = await batch({ command: 'node.create', params: { document: 'AAA' } });
check('batch dokumen izin diteruskan, document dalam params dibuang (FigCraft menolaknya)',
  echoed(res).arguments.document === 'AAA' && !('document' in echoed(res).arguments.commands[0].params));

// --- jalan keluar dari dokumen: semuanya pernah tembus di FigCraft asli ---
for (const [label, attempt] of [
  ['open_file', tool('open_file', { path: 'C:/rahasia.fig' })],
  ['pointer', tool('pointer', { x: 1, y: 2 })],
  ['export', tool('export', { document: 'AAA' })],
  ['tool tidak dikenal', tool('tool_masa_depan', {})],
  ['file.open', run('file.open', { path: 'x' })],
  ['batch doc.switch lalu node.create', batch({ command: 'doc.switch', params: { index: 1 } }, { command: 'node.create', params: { type: 'text' } })],
  ['command.batch di dalam run_command', run('command.batch', { commands: [{ command: 'doc.switch', params: { index: 1 } }] })],
  ['text.preview membungkus perintah lain', run('text.preview', { command: 'doc.switch', params: { index: 1 } })],
  ['file.close tab lain', run('file.close', { index: 1, force: true })],
  ['file.save ke path', run('file.save', { path: 'C:/B.figcraft' })],
  ['save_file ke path', tool('save_file', { path: 'C:/B.figcraft' })],
  ['file.saveAs', run('file.saveAs', { path: 'C:/B.figcraft' })],
  ['file.import dari path', run('file.import', { path: 'C:/B.figcraft' })],
  ['file.import dari files[].path', run('file.import', { files: [{ path: 'C:/B.figcraft' }] })],
  ['image.place dari path', run('image.place', { path: 'C:/foto.png' })],
  ['variable.import dari path', run('variable.import', { variables: 'C:/rahasia.json' })],
  ['data.fill menulis ke dir', run('data.fill', { id: 1, rows: [], dir: 'C:/' })],
  ['component_mappings root', tool('component_mappings', { root: 'C:/' })],
  ['screenshot jendela', tool('screenshot', { window: true })],
  ['plugin.run', run('plugin.run', { id: 'x' })],
  ['collab.publish', run('collab.publish', { server: 'ws://x/' })],
  ['window.new', run('window.new', { index: 1 })],
  ['component.goToMain', run('component.goToMain', { id: 1 })],
  ['edit.paste tanpa edit.copy sebatch', run('edit.paste', {})],
  ['namespace tidak dikenal', run('masadepan.apaSaja', {})],
  ['nama perintah beda huruf besar', run('File.open', {})],
  ['commands bukan daftar objek', tool('batch', { commands: ['file.open'] })],
  ['params berupa teks JSON', run('node.create', '{"documentId":"BBB"}')],
]) check(`${label} ditolak`, isRejected(await attempt));

// --- kerja desain biasa tetap jalan ---
for (const [label, attempt] of [
  ['create_node vektor dengan path SVG', tool('create_node', { type: 'vector', path: 'M0 0 L9 9' })],
  ['vector.create path SVG', run('vector.create', { path: 'M0 0 L9 9' })],
  ['text.onPath (path = id layer)', run('text.onPath', { text: 1, path: 2 })],
  ['proto.action.set (path = letak aksi)', run('proto.action.set', { path: [0], action: {} })],
  ['node.find root (id layer)', run('node.find', { root: 3 })],
  ['image.place lewat data', run('image.place', { data: 'iVBORw0=' })],
  ['file.import SVG lewat data', run('file.import', { data: 'PHN2Zz4=', name: 'a.svg' })],
  ['variable.import JSON langsung', run('variable.import', { variables: '{"variables":{}}' })],
  ['file.save tanpa path', run('file.save', {})],
  ['batch edit.copy lalu edit.paste', batch({ command: 'edit.copy', params: { ids: [1] } }, { command: 'edit.paste', params: {} })],
  ['data.fill dengan layer bernama Document', run('data.fill', { id: 1, rows: [{ Document: 'Paspor' }] })],
  ['run_command tanpa params', tool('run_command', { command: 'page.list' })],
  ['undo', tool('undo', {})],
]) check(`${label} diizinkan`, passes(await attempt));

// --- resource dan pesan aneh ---
check('resources/read tab depan ditolak', Boolean((await call('resources/read', { uri: 'figcraft://document' })).error));
check('resources/read layer ditolak', Boolean((await call('resources/read', { uri: 'figcraft://node/1' })).error));
check('resources/read katalog perintah diizinkan', Boolean((await call('resources/read', { uri: 'figcraft://commands' })).result));
check('resources/list tersaring', (await call('resources/list', {})).result.resources.map((r) => r.uri).join() === 'figcraft://commands');
check('metode tidak dikenal ditolak', (await call('engine/execute', {})).error?.code === -32601);
check('arguments bukan objek dijawab error', (await call('tools/call', { name: 'create_node', arguments: 'abc' })).error?.code === -32602);
send('bukan json');
send('[{"jsonrpc":"2.0","id":99,"method":"tools/call","params":{"name":"open_file"}}]');
check('guard tetap hidup sesudah pesan rusak', passes(await tool('get_node', { id: 1 })));
guard.kill();

// --- id angka + nama, dan FigCraft yang ditutup ---
const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
const byId = startGuard({ FIGCRAFT_ALLOWED_DOCUMENT: '7', FIGCRAFT_ALLOWED_NAME: 'Poster & Co', FIGCRAFT_PID: String(sleeper.pid) });
for (const value of [7, '7', 'figcraft://file/7', 'Poster & Co', undefined]) {
  check(`document ${JSON.stringify(value)} menjadi id 7`, echoed(await byId.tool('get_node', { id: 1, document: value })).arguments.document === 7);
}
check('id lain ditolak', isRejected(await byId.tool('get_node', { id: 1, document: 8 })));
sleeper.kill();
await new Promise((r) => sleeper.once('exit', r));
res = await byId.tool('get_node', { id: 1 });
check('FigCraft ditutup -> semua edit ditolak', isRejected(res) && /Stop lalu Start/.test(res.result.content[0].text));
byId.guard.kill();

// --- list-documents.mjs (pilihan dokumen di Start) ---
const listDocuments = (env) => new Promise((resolve) => {
  const p = spawn(process.execPath, [join(root, 'client/list-documents.mjs')], { cwd: dir, env: { ...cliEnv, ...env } });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => resolve({ code, out, err }));
});
let docs = await listDocuments({});
check('list-documents mengembalikan id + nama', docs.code === 0 && JSON.parse(docs.out).documents[0].id === 7 && JSON.parse(docs.out).documents[0].name === 'Poster & Co 100% – é');
check('keluarannya ASCII saja', /^[\x20-\x7e\r\n]+$/.test(docs.out));
docs = await listDocuments({ FIGCRAFT_CLI_PATH: join(dir, 'tidak-ada') });
check('gagal dengan pesan kalau figcraft-cli tidak jalan', docs.code === 1 && /tidak bisa dijalankan/.test(docs.err));

// --- situs memakai salinan aturan yang sama ---
const text = (file) => readFileSync(join(root, file), 'utf8');
check('docs/guard-policy.mjs sama dengan client/ (kalau gagal: salin ulang)', text('docs/guard-policy.mjs') === text('client/guard-policy.mjs'));

console.log(`\nHasil: ${passed} lolos, ${failed} gagal.`);
process.exit(failed ? 1 : 0);
