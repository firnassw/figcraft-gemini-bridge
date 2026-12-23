// Aturan pagar satu dokumen. Murni fungsi, tanpa proses/IO, supaya bisa
// diuji langsung (test/mcp-guard.test.mjs).
//
// Dasarnya daftar IZIN, bukan daftar larangan: FigCraft punya 800+
// perintah dan terus bertambah, jadi yang tidak dikenal ditolak. Isinya
// mengikuti kebijakan FigCraft sendiri untuk plugin (DENIED di
// crates/engine/src/extensions/plugins.rs): yang boleh hanya perintah
// yang bekerja di dalam dokumen yang dituju.

// Tool yang boleh dipakai. Nilainya argumen yang dimatikan (dan
// disembunyikan dari skema) karena membaca/menulis file di laptop atau
// memotret jendela yang bisa sedang menampilkan dokumen lain.
//
// Yang sengaja tidak ada di sini: open_file, export, export_assets,
// sync_mappings, compare_design (file di disk); pointer, key, type_text,
// inspect_ui (UI, bertindak di tab depan); wait_for_changes (kejadian
// dari semua dokumen); agent_folders (path folder di laptop).
export const TOOLS = new Map([
  ['list_commands', []],
  ['run_command', []],
  ['batch', []],
  ['create_node', []],
  ['mermaid_to_board', []],
  ['set_properties', []],
  ['inspect_document', []],
  ['get_node', []],
  ['design_documents', []],
  ['design_context', []],
  ['component_mappings', ['root']],
  ['select', []],
  ['screenshot', ['window']],
  ['save_file', ['path']],
  ['undo', []],
  ['redo', []],
]);

// Satu-satunya tool izin yang tidak menerima argumen `document`.
export const NO_DOCUMENT_TOOLS = new Set(['list_commands']);

// Namespace perintah yang seluruhnya bekerja di dalam dokumen.
const NAMESPACES = new Set([
  'align', 'annotation', 'arrange', 'board', 'bool', 'codeConnect',
  'comment', 'component', 'data', 'design', 'dev', 'devMode',
  'devResource', 'distribute', 'edit', 'effect', 'fill', 'font', 'frame',
  'grid', 'guide', 'icons', 'image', 'inspect', 'instance', 'layers',
  'layout', 'measure', 'motion', 'node', 'object', 'page', 'paint',
  'proto', 'responsive', 'section', 'select', 'selection', 'shape',
  'shapeBuilder', 'stroke', 'style', 'text', 'tool', 'transform',
  'variable', 'vector', 'version', 'view',
]);

// Perintah izin dari namespace yang isinya campuran.
const COMMANDS = new Set([
  'command.batch',
  'file.save', 'file.saveVersion', 'file.versionHistory', 'file.revert',
  'file.rename', 'file.colorProfile', 'file.fontReport',
  'file.import', 'file.placeImage', // hanya dengan `data`, lihat fileParam()
  'library.list', 'library.place', 'library.import', 'library.swapAt',
  'library.applyStyle', 'library.importVariable', 'library.bindVariable',
  'library.aliasVariable', 'library.setVariableMode',
  'library.extendCollection', 'library.relink', 'library.swap',
  'library.updates', 'library.acceptUpdates',
]);

// Pengecualian di dalam NAMESPACES: perintah yang keluar dari dokumen.
const BLOCKED = new Set([
  'component.goToMain', 'component.returnToInstance', // pindah ke tab lain
  'version.duplicate', // membuka dokumen baru
  'edit.repeat', // mengulang perintah terakhir siapa pun, tidak bisa diperiksa
  'image.editInPhotoCraft', 'image.syncEdits', // file di disk + aplikasi lain
  'text.openLink', 'board.openLink', // membuka browser
  'variable.export', 'motion.export', 'codeConnect.export', // export dimatikan
]);

// Menempel memakai clipboard FigCraft, yang bisa berisi salinan dari
// dokumen lain. Dalam satu batch isinya pasti dari dokumen ini.
const COPY = new Set(['edit.copy', 'edit.cut']);
const PASTE = new Set(['edit.paste', 'edit.pasteOver', 'edit.pasteReplace']);

// Di perintah ini `path`/`root`/`dir` bukan file: data vektor, id layer,
// letak aksi prototipe, atau arah.
const NOT_A_FILE = /^(proto\..+|vector\.create|node\.(create|set|find)|text\.onPath|board\.ink|comment\.next)$/;
const FILE_KEYS = ['path', 'paths', 'dir', 'root'];

const DOCUMENT_KEY = /^(document|(document|doc|file)_?id)$/i;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const given = (v) => v !== undefined && v !== null;

/** Apakah perintah ini boleh ada, tanpa melihat parameternya. */
export function commandAllowed(command) {
  if (COMMANDS.has(command)) return true;
  if (BLOCKED.has(command)) return false;
  const dot = command.indexOf('.');
  return dot > 0 && NAMESPACES.has(command.slice(0, dot));
}

/** Parameter yang menunjuk file di laptop, atau null. */
function fileParam(command, params) {
  if (!NOT_A_FILE.test(command)) {
    const key = FILE_KEYS.find((k) => given(params[k]));
    if (key) return key;
  }
  if (Array.isArray(params.files) && params.files.some((f) => given(f?.path))) return 'files[].path';
  // Impor variabel menerima objek, teks JSON, atau path file.
  if ((command === 'variable.import' || command === 'file.import') &&
      typeof params.variables === 'string' && !params.variables.trimStart().startsWith('{')) {
    return 'variables';
  }
  return null;
}

/**
 * Aturan untuk satu dokumen.
 * @param {string} id   id angka, link figcraft://file/N, atau path file terbuka
 * @param {string} name nama dokumen, untuk pesan dan supaya Gemini boleh menyebutnya
 */
export function createPolicy(id, name = '') {
  const linkId = /^figcraft:\/\/file\/(\d+)$/.exec(id)?.[1];
  const numeric = /^\d+$/.test(id) ? id : linkId;
  // Id diteruskan sebagai angka: FigCraft membaca teks sebagai path.
  const document = numeric ? Number(numeric) : id;
  const aliases = new Set([id, name, ...(numeric ? [numeric, `figcraft://file/${numeric}`] : [])].filter(Boolean));
  const isAllowedDocument = (v) => aliases.has(String(v).trim());

  /** Tolak dokumen lain; buang penyebutan dokumen izin (dipasang ulang di luar). */
  function takeDocument(params, where) {
    for (const key of Object.keys(params)) {
      if (!DOCUMENT_KEY.test(key)) continue;
      const value = params[key];
      if (given(value) && value !== '' && !isAllowedDocument(value)) {
        return `${where}${key} menunjuk dokumen "${value}", bukan dokumen izin.`;
      }
      delete params[key];
    }
    return null;
  }

  /** Alasan penolakan satu perintah beserta isinya, atau null. */
  function checkCommand(command, params, copied) {
    if (typeof command !== 'string') return 'perintah harus berupa teks.';
    if (!commandAllowed(command)) return `perintah "${command}" tidak diizinkan karena bisa keluar dari dokumen ini.`;
    if (!given(params)) params = {};
    if (!isObject(params)) return `params untuk "${command}" harus berupa objek.`;

    const foreign = takeDocument(params, `${command}: `);
    if (foreign) return foreign;

    const file = fileParam(command, params);
    if (file) {
      return `"${command}" tidak boleh memakai ${file} (file di laptop). ` +
        (command === 'file.save' ? 'Simpan tanpa path.' : 'Kirim isinya lewat data (base64) kalau perintahnya mendukung.');
    }

    if (PASTE.has(command) && !copied && !given(params.svg)) {
      return `"${command}" hanya boleh dalam satu batch sesudah edit.copy, atau pakai edit.duplicate.`;
    }
    if (command === 'command.batch') return checkSteps(params.commands);
    // text.preview menjalankan perintah lain di dalamnya.
    if (given(params.command)) return checkCommand(params.command, params.params, copied);
    return null;
  }

  function checkSteps(steps) {
    if (!Array.isArray(steps)) return 'commands harus berupa daftar {command, params}.';
    let copied = false;
    for (const step of steps) {
      if (!isObject(step)) return 'commands harus berupa daftar {command, params}.';
      const reason = checkCommand(step.command, step.params, copied);
      if (reason) return reason;
      if (COPY.has(step.command)) copied = true;
    }
    return null;
  }

  /**
   * Periksa satu tools/call. `args` diubah di tempat: dokumennya dipaksa.
   * @returns {string|null} alasan penolakan
   */
  function checkTool(name, args) {
    const off = TOOLS.get(name);
    if (!off) return `tool "${name}" dimatikan selama sesi ini.`;

    const foreign = takeDocument(args, '');
    if (foreign) return foreign;
    const key = off.find((k) => given(args[k]));
    if (key) {
      return name === 'save_file'
        ? 'save_file hanya boleh menyimpan ke file dokumen ini sendiri, tanpa path. Kalau dokumennya belum pernah disimpan, minta user menyimpannya sekali di FigCraft.'
        : `${name} tidak boleh memakai ${key}.`;
    }

    const reason = name === 'run_command' ? checkCommand(args.command, args.params, false)
      : name === 'batch' ? checkSteps(args.commands)
      : null;
    if (reason) return reason;

    if (!NO_DOCUMENT_TOOLS.has(name)) args.document = document;
    return null;
  }

  return { checkTool, label: name && name !== id ? `${name} (${id})` : id };
}

// ---------- saringan jawaban FigCraft ----------

/** tools/list: hanya tool izin, tanpa argumen yang dimatikan. */
export function filterTools(result) {
  if (!Array.isArray(result?.tools)) return result;
  const tools = result.tools.filter((t) => TOOLS.has(t?.name)).map((t) => {
    const off = TOOLS.get(t.name);
    if (!off.length || !t.inputSchema?.properties) return t;
    const properties = { ...t.inputSchema.properties };
    for (const key of off) delete properties[key];
    return { ...t, inputSchema: { ...t.inputSchema, properties } };
  });
  return { ...result, tools };
}

/** Jawaban list_commands: baris perintah yang ditolak tidak ditawarkan. */
export function filterCommandList(result) {
  if (!Array.isArray(result?.content)) return result;
  const keep = (line) => {
    const id = /^([A-Za-z]+\.[\w.]+)\*? /.exec(line)?.[1];
    return !id || commandAllowed(id);
  };
  const content = result.content.map((c) => (typeof c?.text === 'string'
    ? { ...c, text: c.text.split('\n').filter(keep).join('\n') }
    : c));
  return { ...result, content };
}

// Resource FigCraft membaca tab yang sedang di DEPAN, bukan dokumen izin,
// dan tidak bisa diarahkan. Yang aman hanya katalog perintah.
export const resourceAllowed = (uri) => /^figcraft:\/\/command(s$|\/)/.test(String(uri));

export function filterResources(result) {
  if (Array.isArray(result?.resources)) {
    return { ...result, resources: result.resources.filter((r) => resourceAllowed(r?.uri)) };
  }
  if (Array.isArray(result?.resourceTemplates)) {
    return { ...result, resourceTemplates: result.resourceTemplates.filter((r) => resourceAllowed(r?.uriTemplate)) };
  }
  return result;
}
