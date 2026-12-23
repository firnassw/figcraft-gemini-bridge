// figcraft-cli tiruan: tools/call menggemakan apa yang diterima.
// Dipakai mcp-guard.test.mjs dan windows.test.mjs.
const rl = require('node:readline').createInterface({ input: process.stdin });
const schema = (...keys) => ({ type: 'object', properties: Object.fromEntries(keys.map((k) => [k, {}])) });
rl.on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return;
  const reply = (result) => console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
  const text = (t) => reply({ content: [{ type: 'text', text: t }] });
  if (msg.method === 'initialize') {
    reply({ protocolVersion: '2025-03-26', capabilities: {}, serverInfo: { name: 'dummy', version: '0' }, instructions: 'Petunjuk FigCraft.' });
  } else if (msg.method === 'tools/list') {
    const names = ['list_commands','run_command','batch','create_node','set_properties','inspect_document','get_node','select','export','export_assets','screenshot','open_file','save_file','undo','redo','pointer','key','type_text','inspect_ui','wait_for_changes','agent_folders','tool_masa_depan'];
    reply({ tools: names.map((name) => ({ name, inputSchema: schema('path', 'window', 'ids') })) });
  } else if (msg.method === 'resources/list') {
    reply({ resources: [{ uri: 'figcraft://document' }, { uri: 'figcraft://commands' }, { uri: 'figcraft://markdown/9' }] });
  } else if (msg.method === 'tools/call' && msg.params.name === 'list_commands') {
    text('3 commands:\nnode.create* \u2014 Create\ndoc.switch \u2014 Switch document\nfile.close \u2014 Close tab');
  } else if (msg.method === 'tools/call' && msg.params.arguments?.command === 'doc.list') {
    text(JSON.stringify([{ id: 7, index: 0, name: 'Poster & Co 100% \u2013 \u00e9', dirty: true, active: true }]));
  } else if (msg.method === 'tools/call') {
    text(JSON.stringify(msg.params));
  } else {
    reply({ diteruskan: msg.method });
  }
});
