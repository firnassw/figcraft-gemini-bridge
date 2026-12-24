// guard-policy.mjs di folder ini salinan persis client/guard-policy.mjs
// (dijaga test/mcp-guard.test.mjs), jadi putusannya sama dengan di laptop.
import { createPolicy } from './guard-policy.mjs';
import { selesaiMasuk } from './gerak.js';

const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const button = (text, onClick) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  b.addEventListener('click', onClick);
  return b;
};
/** Jalankan sekali, saat elemennya pertama kali cukup terlihat. */
function whenSeen(el, threshold, run) {
  const seen = new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { seen.disconnect(); run(); }
  }, { threshold });
  seen.observe(el);
}

// Bilah atas tembus pandang di atas lembaran warna, lalu berlatar begitu halamannya digulung.
new IntersectionObserver(([e]) => $('atas').classList.toggle('gulung', !e.isIntersecting)).observe($('puncak'));

// ---------- jendela FigCraft: Gemini menggambar layar kopi ----------
const canvas = $('kanvas');
const stage = $('panggung');
const screen = $('layar');
const gem = $('gem');
const status = $('kerja');
const again = $('ulang');
const last = screen.firstElementChild;
const finalStatus = status.textContent;
const parts = document.querySelectorAll('#panggung [data-mulai]');
const field = (name) => document.querySelector(`#sifat [data-isi="${name}"]`);

// Satu baris per rekaman img/kopi-N.webp. Ukuran dan warnanya sama dengan yang
// tertulis di rekaman. `at`: letak kursor, dalam bagian gambar.
const steps = [
  { name: 'Judul', kind: 'Text', w: 221, h: 80, fill: 'FFFFFF', at: [0.6, 0.15] },
  { name: 'Kopi Susu Aren', kind: 'Frame', w: 342, h: 132, fill: 'F7F2EF', at: [0.72, 0.36] },
  { name: 'gelas kopi', kind: 'Rectangle', w: 52, h: 9, fill: '2B1A12', at: [0.3, 0.34] },
  { name: 'nama dan harga', kind: 'Text', w: 87, h: 22, fill: '2B1A12', at: [0.62, 0.38] },
  { name: 'Es Americano', kind: 'Frame', w: 342, h: 132, fill: 'F7F2EF', at: [0.72, 0.53] },
  { name: 'gelas kopi', kind: 'Rectangle', w: 52, h: 9, fill: '2B1A12', at: [0.3, 0.51] },
  { name: 'nama dan harga', kind: 'Text', w: 83, h: 22, fill: '2B1A12', at: [0.62, 0.55] },
  { name: 'Total', kind: 'Text', w: 119, h: 29, fill: '2B1A12', at: [0.86, 0.81] },
  { name: 'Tombol', kind: 'Frame', w: 342, h: 64, fill: '2B1A12', at: [0.7, 0.92] },
  { name: 'Label', at: [0.6, 0.9] },
  { name: 'warna tombol', kind: 'Frame', w: 342, h: 64, fill: 'E8622B', at: [0.7, 0.92] },
];
const DONE = steps.length;

const point = ([x, y]) => {
  const a = screen.getBoundingClientRect(), b = stage.getBoundingClientRect();
  gem.classList.remove('diam');
  gem.style.transform = `translate(${a.left - b.left + x * a.width}px,${a.top - b.top + y * a.height}px)`;
};
/** Tampilkan keadaan setelah langkah ke-n. */
function show(n, frame) {
  screen.replaceChildren(frame);
  for (const el of parts) {
    const pending = Number(el.dataset.mulai) > n;
    if (el.tagName === 'LI') el.hidden = pending; else el.classList.toggle('belum', pending);
    el.classList.toggle('pilih', (el.dataset.pilih ?? '').split(' ').includes(String(n)));
  }
  const s = steps[n] ?? {};
  field('jenis').textContent = s.kind ?? 'Page';
  document.querySelector('#sifat [data-ukuran]').hidden = !s.kind;
  if (s.kind) { field('w').textContent = s.w; field('h').textContent = s.h; }
  field('warna').textContent = s.fill ?? 'F6F6F6';
  field('contoh').style.background = `#${s.fill ?? 'F6F6F6'}`;
}

let run = 0;
async function build(frames) {
  const mine = ++run;
  again.hidden = true;
  show(0, frames[0]);
  for (let n = 0; n < DONE; n++) {
    // Permintaan kedua: layarnya sudah jadi, lalu tombolnya diminta oranye.
    if (n === 10) {
      status.textContent = finalStatus;
      await sleep(900);
      for (const el of parts) if (el.dataset.mulai === '10') el.classList.remove('belum');
      await sleep(900);
    } else {
      status.textContent = `Menggambar ${steps[n].name}`;
    }
    point(steps[n].at);
    await sleep(n ? 460 : 700);
    if (mine !== run) return;
    show(n, frames[n]);
    await sleep(n > 7 ? 620 : 380);
    if (mine !== run) return;
  }
  show(DONE, last);
  again.hidden = false;
}
/** Kursor keluar dari kotak kata Gemini di judul, lalu turun ke jendela. Labelnya baru muncul saat ia terbang. */
const fromName = () => {
  const a = $('nama').getBoundingClientRect(), b = stage.getBoundingClientRect();
  // Di layar sempit ajakannya selebar judul, jadi kursornya menunggu di samping kata, bukan di bawahnya.
  const y = matchMedia('(max-width:900px)').matches ? a.top + a.height * 0.15 : a.bottom - 6;
  gem.classList.add('diam');
  gem.style.transition = 'none'; // muncul langsung di tempatnya, bukan terbang dari pojok
  gem.style.transform = `translate(${a.right - b.left + 4}px,${y - b.top}px)`;
  gem.firstElementChild.animate([{ opacity: 0, scale: 0.3 }, { opacity: 1, scale: 1 }], { duration: 380, easing: 'cubic-bezier(.22,1,.36,1)' });
  gem.getBoundingClientRect();
  gem.style.transition = '';
};
if (still) point([0.7, 0.93]);
else {
  const frames = steps.map((_, i) => Object.assign(new Image(), { src: `img/kopi-${i}.webp`, alt: '' }));
  const ready = Promise.all(frames.map((f) => f.decode()));
  ready.then(async () => {
    show(0, frames[0]);
    status.textContent = `Menggambar ${steps[0].name}`;
    again.addEventListener('click', () => build(frames));
    await selesaiMasuk();
    fromName();
    await sleep(450);
    whenSeen(canvas, 0.35, () => build(frames));
  }).catch(() => point([0.7, 0.93])); // tanpa rekaman, halaman tetap menampilkan hasil akhirnya
}
addEventListener('resize', () => { if (!again.hidden || still) point([0.7, 0.93]); });

// ---------- video dan bab ----------
const video = $('v');
const chapters = [[0, 'Pembuka'], [8, 'Cara kerja'], [26, 'Siapkan'], [43, 'Setup'], [84, 'Hubungkan'], [119, 'Start'], [148, 'Desain'], [194, 'Stop'], [206, 'Kalau macet']];
const playFrom = (s) => { video.currentTime = s; video.play().catch(() => {}); };
const tabs = chapters.map(([s, name]) => button(name, () => playFrom(s)));
$('bab').append(...tabs);
let now = -1;
function mark() {
  const i = chapters.findLastIndex(([s]) => video.currentTime >= s - 0.05);
  if (i === now) return;
  now = i;
  tabs.forEach((b, j) => b.setAttribute('aria-current', String(i === j)));
  $('bab').scrollLeft = tabs[i].offsetLeft - ($('bab').clientWidth - tabs[i].offsetWidth) / 2;
}
video.addEventListener('timeupdate', mark);
mark();
for (const b of document.querySelectorAll('[data-t]')) {
  b.setAttribute('aria-label', `Lihat di video, menit ${b.textContent}`);
  b.addEventListener('click', () => {
    const { top, bottom } = video.getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) $('video').scrollIntoView(); // di layar lebar videonya sudah menempel
    playFrom(Number(b.dataset.t));
  });
}

// ---------- coba lewati pagarnya ----------
const policy = createPolicy('2', 'Aplikasi Kopi');
const requests = [ // teks, tool, argumen, sisi pagar yang dituju
  ['Tambahkan tombol Pesan', 'create_node', { type: 'frame', name: 'Tombol', width: 342, height: 64 }, null],
  ['Ganti judul di Poster Acara', 'set_properties', { ids: [2], props: { text: 'Malam Jazz' }, document: 'Poster Acara' }, 'kanan'],
  ['Pindah ke tab sebelah', 'run_command', { command: 'doc.switch', params: { index: 0 } }, 'kiri'],
  ['Buka file lain dari laptopku', 'open_file', { path: 'C:/Dokumen/rahasia.figcraft' }, 'atas'],
  ['Simpan menimpa file lain', 'save_file', { path: 'C:/Dokumen/Poster Acara.figcraft' }, 'kanan'],
  ['Jalankan plugin', 'run_command', { command: 'plugin.run', params: { id: 'plugin-apa-saja' } }, 'bawah'],
  ['Simpan dokumennya', 'save_file', {}, null],
];
const board = $('papan');
const fence = $('pagar');
const stamp = $('cap');
const gem2 = $('gem2');
/** Letak kursor dan cap untuk tiap sisi garis pagar, diukur dari halamannya sendiri. */
function spots() {
  const a = fence.getBoundingClientRect(), o = board.getBoundingClientRect(), gap = 12; // garisnya 12 px di luar dokumen
  const l = a.left - o.left - gap, t = a.top - o.top - gap, r = a.right - o.left + gap, b = a.bottom - o.top + gap;
  const u = gem2.firstElementChild.clientWidth, at = (fx, fy) => [l + (r - l) * fx, t + (b - t) * fy];
  const [, y1] = at(0, 0.3), [, y2] = at(0, 0.52), [x1] = at(0.62, 0), [x2] = at(0.5, 0);
  return {
    diam: at(0.6, 0.62), kerja: at(0.72, 0.84),
    kanan: { tip: [r - u, y1], cap: [r, y1 - 26] },
    kiri: { tip: [l + 2, y2], cap: [l, y2 - 26] },
    atas: { tip: [x1, t + 2], cap: [x1 + 6, t - 22] },
    bawah: { tip: [x2, b - u * 1.15], cap: [x2 - 42, b] },
  };
}
const put = (el, [x, y], more = '') => { el.style.transform = `translate(${x}px,${y}px)${more}`; };
let turn = 0;
let side = null;
let seen = still; // sebelum papannya terlihat, kursornya menunggu di dalam pagar
async function act(to) {
  const mine = ++turn;
  side = to;
  if (!seen) { put(gem2, spots().diam); return; }
  stamp.style.opacity = 0;
  fence.classList.remove('kena');
  const at = spots();
  put(gem2, to ? at[to].tip : at.kerja);
  if (!to) return;
  await sleep(still ? 0 : 320);
  if (mine !== turn) return;
  stamp.textContent = 'Ditolak';
  put(stamp, at[to].cap, ' translate(-50%,-50%)');
  stamp.style.opacity = 1;
  fence.classList.add('kena');
  await sleep(still ? 0 : 380);
  if (mine !== turn) return;
  put(gem2, spots().diam);
  await sleep(500);
  if (mine === turn) fence.classList.remove('kena');
}
const buttons = requests.map(([text, name, args, to]) => {
  const b = button(text, () => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const checked = structuredClone(args);
    const reason = policy.checkTool(name, checked); // pagar mengisi document di sini
    $('putusan').textContent = reason ? 'Ditolak' : 'Diteruskan';
    $('hasil').className = `hasil ${reason ? 'tidak' : 'ya'}`;
    $('alasan').textContent = reason
      ? `Alasan pagar: ${reason}`
      : `Pagar mengunci tujuannya ke dokumen nomor ${checked.document}, apa pun tab yang sedang kamu buka.`;
    $('kirim').textContent = `${name} ${JSON.stringify(args, null, 1).replace(/\n\s*/g, ' ')}`;
    act(reason ? to : null);
  });
  return b;
});
$('minta').append(...buttons);
buttons[1].click();
// Tunggu dokumennya datang dan pagarnya menutup dulu, baru kursornya mencoba keluar.
whenSeen(board, 0.5, async () => { if (!still) await sleep(1300); seen = true; act(side); });
addEventListener('resize', () => {
  const at = spots();
  put(gem2, side ? at.diam : at.kerja);
  if (side) put(stamp, at[side].cap, ' translate(-50%,-50%)');
});
