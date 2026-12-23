// Uji Setup/Start/Stop di Windows PowerShell 5.1 dari ujung ke ujung:
// wrangler, Cloudflare, dan FigCraft tiruan; relay, supergateway, dan guard asli.
// Jalankan di Windows: node test/windows.test.mjs
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32') {
  console.log('Dilewati: tes ini hanya untuk Windows.');
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = join(mkdtempSync(join(tmpdir(), 'fcgb-')), 'Folder Pakai Spasi');
const store = join(work, 'secret-tiruan');
const figDir = join(work, 'Fig Craft');
const CONTROL_PORT = 7979;
const RELAY = 'http://127.0.0.1:18789';
const PASSWORD = 'kata s\u00e4ndi-123';
const DOC = 'Poster & Co 100% \u2013 \u00e9';

let passed = 0, failed = 0;
function check(label, ok, detail = '') {
  if (ok) { passed++; console.log(`  LOLOS  ${label}`); }
  else { failed++; console.log(`  GAGAL  ${label}\n${detail}`); }
}

// Output ke file, bukan pipe: proses latar Start mewarisi pipe dan
// membuatnya tidak pernah tertutup.
let runs = 0;
async function runCmd(command, { env = {}, input = '' } = {}) {
  const log = join(work, `run-${++runs}.log`);
  const fd = openSync(log, 'w');
  const p = spawn('cmd.exe', ['/d', '/s', '/c', `"${command}"`], {
    cwd: work, env: { ...process.env, ...env }, stdio: ['pipe', fd, fd], windowsVerbatimArguments: true,
  });
  p.stdin.end(input);
  const code = await Promise.race([new Promise((r) => p.once('exit', r)), sleep(200_000, 'timeout', { ref: false })]);
  return { code, out: readFileSync(log, 'utf8') };
}

// ---------- persiapan folder ----------
mkdirSync(store, { recursive: true });
mkdirSync(figDir);
for (const item of ['client', 'scripts', 'package.json', 'Setup-FigCraft-Relay.bat', 'Start-FigCraft-Relay.bat', 'Stop-FigCraft-Relay.bat']) {
  cpSync(join(root, item), join(work, item), { recursive: true });
}
cpSync(join(root, 'node_modules/ws'), join(work, 'node_modules/ws'), { recursive: true });
const bin = join(work, 'node_modules/.bin');
mkdirSync(bin);
writeFileSync(join(bin, 'wrangler'), ''); // npx mencari nama tanpa ekstensi
writeFileSync(join(bin, 'wrangler.cmd'), '@node "%~dp0wrangler-tiruan.cjs" %*\r\n');
writeFileSync(join(bin, 'wrangler-tiruan.cjs'), `
const fs = require('node:fs');
const [cmd, , name] = process.argv.slice(2);
console.error('WARNING: peringatan wrangler di stderr'); // dulu mematikan Setup
if (cmd === 'whoami') console.log('You are logged in.');
if (cmd === 'deploy') {
  if (process.env.WRANGLER_OUTPUT_FILE_PATH) fs.appendFileSync(process.env.WRANGLER_OUTPUT_FILE_PATH,
    JSON.stringify({ type: 'deploy', targets: ['https://figcraft-relay.tes.workers.dev'] }) + '\\n');
  console.log('Deployed');
}
if (cmd === 'secret') {
  fs.writeFileSync(process.env.TES_STORE + '/' + name, fs.readFileSync(0));
  console.log('Success! Uploaded secret ' + name);
}
`);

// ---------- Setup ----------
// Relay tiruan yang membandingkan dengan secret yang benar-benar terkirim.
const secret = (name) => (existsSync(join(store, name)) ? readFileSync(join(store, name)) : Buffer.alloc(0));
const fakeRelay = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    const status = req.url === '/health' ? 200
      : req.url === '/ws/client' ? (req.headers.authorization === `Bearer ${secret('CLIENT_TOKEN').toString('latin1')}` ? 426 : 401)
      : new URLSearchParams(body).get('client_secret') === secret('ADMIN_PASSWORD').toString('utf8') ? 200 : 401;
    res.writeHead(status, { 'content-type': 'application/json' }).end('{}');
  });
});
await new Promise((r) => fakeRelay.listen(0, '127.0.0.1', r));
writeFileSync(join(work, 'jalankan-setup.ps1'), `
function global:Invoke-WebRequest {
    param([string]$Uri, [string]$Method = 'Get', [hashtable]$Headers = @{}, $Body, [int]$TimeoutSec, [switch]$UseBasicParsing)
    $local = $Uri -replace '^https://figcraft-relay\\.tes\\.workers\\.dev', $env:TES_RELAY
    Microsoft.PowerShell.Utility\\Invoke-WebRequest -Uri $local -Method $Method -Headers $Headers -Body $Body -TimeoutSec $TimeoutSec -UseBasicParsing
}
& "$PSScriptRoot\\scripts\\Setup-FigCraft-Relay.ps1" -AdminPassword (ConvertTo-SecureString $env:TES_PASSWORD -AsPlainText -Force)
exit $LASTEXITCODE
`);
const setup = (input) => runCmd('chcp 65001 >nul & set "PSModulePath=" & powershell.exe -NoProfile -ExecutionPolicy Bypass -File jalankan-setup.ps1', {
  input, env: { TES_STORE: store, TES_PASSWORD: PASSWORD, TES_RELAY: `http://127.0.0.1:${fakeRelay.address().port}` },
});
const configFile = join(work, 'client/relay-client.config.json');

let r = await setup('');
check('Setup selesai walau wrangler menulis ke stderr', r.code === 0 && /SETUP SELESAI/.test(r.out), r.out);
check('password terkirim persis, tanpa BOM', secret('ADMIN_PASSWORD').equals(Buffer.from(PASSWORD)), secret('ADMIN_PASSWORD').toString('hex'));
check('CLIENT_TOKEN terkirim persis, tanpa BOM', /^[A-Za-z0-9+/]{43}=$/.test(secret('CLIENT_TOKEN').toString('latin1')), secret('CLIENT_TOKEN').toString('hex'));
check('secret tidak muncul di layar', !r.out.includes(PASSWORD) && !r.out.includes(secret('CLIENT_TOKEN').toString('latin1')));
let config = JSON.parse(readFileSync(configFile, 'utf8'));
check('config berisi token dan alamat yang sama', config.clientToken === secret('CLIENT_TOKEN').toString() && config.relayUrl === 'https://figcraft-relay.tes.workers.dev');
const before = ['CLIENT_TOKEN', 'SESSION_SECRET'].map((n) => secret(n).toString());
r = await setup('y\r\n');
check('Setup ulang mengganti CLIENT_TOKEN dan SESSION_SECRET', r.code === 0 && ['CLIENT_TOKEN', 'SESSION_SECRET'].every((n, i) => secret(n).toString() !== before[i]), r.out);
fakeRelay.close();
fakeRelay.closeAllConnections();

// ---------- FigCraft tiruan ----------
writeFileSync(join(work, 'buat-exe.ps1'), `
Add-Type -OutputType WindowsApplication -OutputAssembly "$PSScriptRoot\\Fig Craft\\figcraft.exe" -TypeDefinition @'
public class App { public static void Main(string[] a) {
  new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, int.Parse(a[1])).Start();
  System.Threading.Thread.Sleep(-1);
} }
'@
Add-Type -OutputType ConsoleApplication -OutputAssembly "$PSScriptRoot\\Fig Craft\\figcraft-cli.exe" -TypeDefinition @'
public class Cli { public static int Main(string[] a) {
  if (System.Array.IndexOf(a, "--help") >= 0) { System.Console.WriteLine("  --attach <PORT>"); return 0; }
  var start = new System.Diagnostics.ProcessStartInfo("node.exe", "\\"" + System.AppDomain.CurrentDomain.BaseDirectory + "cli.cjs\\"");
  start.UseShellExecute = false;
  var p = System.Diagnostics.Process.Start(start); p.WaitForExit(); return p.ExitCode;
} }
'@
`);
copyFileSync(join(root, 'test/dummy-figcraft-cli.cjs'), join(figDir, 'cli.cjs'));
r = await runCmd('set "PSModulePath=" & powershell.exe -NoProfile -ExecutionPolicy Bypass -File buat-exe.ps1');
check('exe tiruan jadi', existsSync(join(figDir, 'figcraft.exe')) && existsSync(join(figDir, 'figcraft-cli.exe')), r.out);

// ---------- relay asli (wrangler dev) ----------
config = { ...JSON.parse(readFileSync(configFile, 'utf8')), relayUrl: RELAY, figCraftDir: figDir };
writeFileSync(configFile, JSON.stringify(config));
const worker = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--port', '18789', '--ip', '127.0.0.1',
  '--inspector-port', '0', '--persist-to', join(work, 'state'),
  '--var', 'ADMIN_PASSWORD:admin-tes-123', '--var', `CLIENT_TOKEN:${config.clientToken}`, '--var', 'SESSION_SECRET:sesi-tes'],
{ cwd: root, stdio: 'ignore' });
const health = async () => { try { return await (await fetch(`${RELAY}/health`)).json(); } catch { return {}; } };
for (let i = 0; i < 90 && !(await health()).ok; i++) await sleep(1000);

// ---------- Start -> Gemini -> Stop ----------
const portOpen = async (port) => {
  try { await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(2000) }); return true; }
  catch (e) { return e.cause?.code !== 'ECONNREFUSED'; }
};
const record = join(work, '.runtime/processes.json');
try {
  // Enter (muat ulang), angka salah, lalu pilih nomor 1. Enter terakhir untuk "pause".
  r = await runCmd('Start-FigCraft-Relay.bat', { input: '\r\n9\r\n1\r\n\r\n' });
  check('Start sampai SIAP dengan memilih nomor', /SIAP\./.test(r.out) && /1\. Poster & Co 100%/.test(r.out), r.out);
  check('nama dokumen non-ASCII tampil utuh', r.out.includes(DOC), r.out);

  const { access_token } = await (await fetch(`${RELAY}/oauth/token`, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'figcraft', client_secret: 'admin-tes-123' }),
  })).json();
  let session;
  const mcp = async (method, params, id = 1) => {
    const res = await fetch(`${RELAY}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${access_token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(session && { 'mcp-session-id': session }) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    session ??= res.headers.get('mcp-session-id');
    const text = await res.text();
    const data = text.match(/^data: (.+)$/m)?.[1] ?? text;
    try { return JSON.parse(data); } catch { return { data }; }
  };
  const init = await mcp('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'tes', version: '1' } });
  check('Gemini -> relay -> supergateway -> guard -> FigCraft', init.result?.serverInfo?.name === 'dummy', JSON.stringify(init));
  check('guard menerima nama dokumen utuh', init.result?.instructions?.includes(`${DOC} (7)`), JSON.stringify(init));
  const call = (name, args) => mcp('tools/call', { name, arguments: args });
  let reply = await call('get_node', { id: 1 });
  check('panggilan biasa dipaksa ke dokumen pilihan', JSON.parse(reply.result.content[0].text).arguments.document === 7, JSON.stringify(reply));
  reply = await call('run_command', { command: 'doc.switch', params: { index: 1 } });
  check('pindah tab ditolak', reply.result?.isError === true, JSON.stringify(reply));

  r = await runCmd('Start-FigCraft-Relay.bat', { env: { FIGCRAFT_ALLOWED_DOCUMENT: DOC } });
  check('Start lagi dengan nama yang sama: tidak digandakan', /sudah jalan, tidak dinyalakan ulang/.test(r.out), r.out);
  r = await runCmd('Start-FigCraft-Relay.bat', { env: { FIGCRAFT_ALLOWED_DOCUMENT: 'Tidak Ada' } });
  check('dokumen yang tidak terbuka ditolak dengan pesan', /tidak sedang terbuka/.test(r.out), r.out);
  check('sesi yang masih jalan tidak ikut rusak', existsSync(record) && (await health()).clientConnected === true);

  spawnSync('taskkill.exe', ['/PID', String(JSON.parse(readFileSync(record, 'utf8').replace(/^\uFEFF/, '')).figcraftPid), '/F']);
  reply = await call('get_node', { id: 1 });
  check('FigCraft ditutup: edit ditolak', reply.result?.isError === true && /Stop lalu Start/.test(reply.result.content[0].text), JSON.stringify(reply));
} finally {
  r = await runCmd('Stop-FigCraft-Relay.bat');
  await sleep(1500);
  check('Stop mematikan gateway dan client', !(await portOpen(8080)) && (await health()).clientConnected === false, r.out);
  check('Stop menghapus file runtime', !existsSync(record));
  check('port control FigCraft tiruan sudah bebas', !(await portOpen(CONTROL_PORT)));
  spawnSync('taskkill.exe', ['/PID', String(worker.pid), '/T', '/F']);
}

console.log(`\nHasil: ${passed} lolos, ${failed} gagal.`);
process.exit(failed ? 1 : 0);
