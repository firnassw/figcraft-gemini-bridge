// guard-policy.mjs di folder ini salinan persis client/guard-policy.mjs
// (dijaga test/mcp-guard.test.mjs), jadi putusannya sama dengan di laptop.
import { createPolicy } from './guard-policy.mjs';

const $ = (id) => document.getElementById(id);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const mix = (a, b, k) => a + (b - a) * k;
const ease = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
const part = (p, a, b) => ease(clamp((p - a) / (b - a)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- adegan: garis pagar mengikuti gulir ----------
const stage = $('layar');
const scene = $('awal');
const [film, phone, board, gem, no] = ['film', 'hp', 'papan', 'gem', 'tolak'].map($);
let box = { x: 0, y: 0, w: 0, h: 0 }; // kotak tengah, px
let mode = 'judul';

function layout() {
  const W = stage.clientWidth, H = stage.clientHeight, small = W <= 860;
  let p = clamp(-scene.getBoundingClientRect().top / (scene.offsetHeight - H));
  if (still) p = p < 0.2 ? 0 : p < 0.7 ? 0.5 : 1;
  const open = part(p, 0.08, 0.32), wide = part(p, 0.64, 0.88);

  const title = small ? [5, 95, 46, 84] : [30, 70, 13, 87];
  const nine = small ? [20, 80, 30, 68] : [30, 70, 26, 74];
  const bar = 48, fw = Math.min(W * (small ? 0.94 : 0.93), (H * 0.9 - bar) * 16 / 9), fh = fw * 9 / 16 + bar;
  const movie = [50 - fw / W * 50, 50 + fw / W * 50, 50 - fh / H * 50, 50 + fh / H * 50];
  const [x1, x2, y1, y2] = title.map((v, i) => mix(mix(v, nine[i], open), movie[i], wide));
  for (const [k, v] of Object.entries({ x1, x2, y1, y2 })) stage.style.setProperty(`--${k}`, `${v}%`);
  stage.style.setProperty('--luar', open);
  stage.style.setProperty('--teks', 1 - part(p, 0.05, 0.2));
  box = { x: x1 / 100 * W, y: y1 / 100 * H, w: (x2 - x1) / 100 * W, h: (y2 - y1) / 100 * H };

  // Layar kopi: utuh di awal, lalu mengisi kotaknya seperti dokumen lain.
  const whole = Math.min(box.w * (small ? 0.62 : 0.8), box.h * 0.5);
  phone.style.width = `${mix(whole, box.w * 1.2, open)}px`;
  phone.style.top = `${mix(box.h * 0.035, box.w * -0.035, open)}px`;

  const f = part(p, 0.7, 0.84);
  film.style.clipPath = `inset(${(1 - f) * 100}% 0 0 0)`; // disingkap dari bawah
  film.style.visibility = f > 0.01 ? 'visible' : 'hidden';
  const b = part(p, 0.3, 0.38) * (1 - part(p, 0.6, 0.66));
  board.style.opacity = b;
  board.style.transform = `translate(-50%,${(1 - b) * 20}px)`;
  mode = f > 0.05 ? 'film' : open > 0.95 ? 'sembilan' : open > 0.02 ? 'pindah' : 'judul';
  gem.style.opacity = f > 0.05 ? 0 : 1;
  place();
}

// Posisi kursor Gemini relatif terhadap kotak tengah (0..1).
let at = [0.5, 0.5];
const place = () => {
  gem.style.transform = `translate(${box.x + box.w * at[0]}px,${box.y + box.h * at[1]}px)`;
  gem.classList.toggle('balik', box.w * (1 - at[0]) < 130); // labelnya tidak ikut lewat garis
};
function glide(to, ms) {
  const from = at, t0 = performance.now();
  return new Promise((done) => {
    const step = (t) => {
      const k = clamp((t - t0) / ms), e = ease(k);
      at = [mix(from[0], to[0], e), mix(from[1], to[1], e)];
      place();
      if (k < 1) requestAnimationFrame(step); else done();
    };
    requestAnimationFrame(step);
  });
}
function hit(root, line) {
  const el = root.querySelector(`.${line}`);
  el.classList.remove('kena');
  void el.offsetWidth;
  el.classList.add('kena');
  setTimeout(() => el.classList.remove('kena'), 700);
}

const frames = Array.from({ length: 11 }, (_, i) => Object.assign(new Image(), { src: `img/kopi-${i}.webp`, alt: '' }));
const last = phone.firstElementChild;
// Tempat tiap langkah dikerjakan, dalam bagian gambar layar kopi.
const spots = [[0.35, 0.15], [0.55, 0.33], [0.25, 0.34], [0.66, 0.36], [0.55, 0.5], [0.25, 0.52], [0.66, 0.53], [0.8, 0.82], [0.5, 0.9], [0.6, 0.9], [0.55, 0.91]];
async function build() {
  await Promise.all(frames.map((f) => f.decode()));
  phone.replaceChildren(frames[0]);
  await sleep(700);
  for (let i = 0; i < frames.length && mode === 'judul'; i++) {
    const w = phone.offsetWidth, h = w * 1194 / 640;
    await glide([(box.w / 2 - w / 2 + spots[i][0] * w) / box.w, clamp((phone.offsetTop + spots[i][1] * h) / box.h, 0, 0.92)], 320);
    phone.replaceChildren(frames[i]);
    await sleep(i > 8 ? 420 : 160);
  }
  phone.replaceChildren(last);
}
// Lalu Gemini mencoba keluar, satu sisi bergantian, dan selalu mentok.
const exits = [['t2', [0.93, 0.42]], ['d1', [0.38, 0.03]], ['t1', [0.02, 0.56]], ['d2', [0.6, 0.9]]];
async function wander() {
  for (let i = 0; ; i = (i + 1) % exits.length) {
    await glide([0.36 + 0.24 * Math.random(), 0.36 + 0.2 * Math.random()], 900);
    await sleep(mode === 'sembilan' ? 500 : 1500);
    if (document.hidden || mode === 'film' || mode === 'pindah' || scene.getBoundingClientRect().bottom < 0) { await sleep(400); continue; }
    const [line, to] = exits[i];
    await glide(to, 460);
    hit(stage, line);
    const px = box.x + box.w * clamp(to[0], 0.06, 0.94), py = box.y + box.h * clamp(to[1], 0.06, 0.94);
    no.style.transform = `translate(${clamp(px + (line === 't2' ? 22 : line === 't1' ? -100 : 30), 8, innerWidth - 110)}px,${py - 52}px)`;
    no.style.opacity = 1;
    await glide([mix(to[0], 0.5, 0.35), mix(to[1], 0.45, 0.35)], 420);
    await sleep(500);
    no.style.opacity = 0;
  }
}
// Berkas yang lebih tinggi dari layar baru menempel sesudah bagian bawahnya terlihat.
const panels = document.querySelectorAll('article');
function resize() {
  for (const el of panels) el.style.top = `${Math.min(0, innerHeight - el.offsetHeight)}px`;
  layout();
}
// Panel yang bertumpuk bisa menutupi tombol yang dituju lewat tombol Tab.
panels.forEach((el, i) => el.addEventListener('focusin', (e) => {
  if (!e.target.matches(':focus-visible')) return;
  const before = [...panels].slice(0, i).reduce((sum, p) => sum + p.offsetHeight, 0);
  scrollTo({ top: scrollY + el.parentElement.getBoundingClientRect().top + before + Math.max(0, el.offsetHeight - innerHeight) });
}));
addEventListener('scroll', layout, { passive: true });
addEventListener('resize', resize);
addEventListener('load', resize);
resize();
if (!still) build().catch(() => {}).then(wander);

// ---------- kursor pengunjung ----------
if (!still && matchMedia('(hover:hover) and (pointer:fine)').matches) {
  const me = $('kamu');
  addEventListener('pointermove', (e) => {
    me.style.transform = `translate(${e.clientX}px,${e.clientY}px)`;
    me.style.opacity = e.target.closest?.('video,a,button') ? 0 : 1;
  });
  document.documentElement.addEventListener('pointerleave', () => { me.style.opacity = 0; });
}

// ---------- video dan bab ----------
const video = $('v');
const chapters = [[0, 'Pembuka'], [8, 'Cara kerja'], [26, 'Siapkan'], [43, 'Setup'], [84, 'Hubungkan'], [119, 'Start'], [148, 'Desain'], [194, 'Stop'], [206, 'Kalau macet']];
const playFrom = (s) => { video.currentTime = s; video.play().catch(() => {}); };
const tabs = chapters.map(([s, name]) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
  b.addEventListener('click', () => playFrom(s));
  $('bab').append(b);
  return b;
});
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
  b.addEventListener('click', () => { $('video').scrollIntoView(); playFrom(Number(b.dataset.t)); });
}

// ---------- coba lewati pagarnya ----------
const policy = createPolicy('2', 'Aplikasi Kopi');
const requests = [ // teks, tool, argumen, garis yang dituju
  ['Tambahkan tombol Pesan', 'create_node', { type: 'frame', name: 'Tombol', width: 342, height: 64 }, null],
  ['Ganti judul di Poster Acara', 'set_properties', { ids: [2], props: { text: 'Malam Jazz' }, document: 'Poster Acara' }, 't2'],
  ['Pindah ke tab sebelah', 'run_command', { command: 'doc.switch', params: { index: 0 } }, 't1'],
  ['Buka file lain dari laptopku', 'open_file', { path: 'C:/Dokumen/rahasia.figcraft' }, 'd1'],
  ['Simpan menimpa file lain', 'save_file', { path: 'C:/Dokumen/Poster Acara.figcraft' }, 'd2'],
  ['Jalankan plugin', 'run_command', { command: 'plugin.run', params: { id: 'plugin-apa-saja' } }, 't2'],
  ['Simpan dokumennya', 'save_file', {}, null],
];
const target = { t1: [27, 50], t2: [70, 46], d1: [46, 27], d2: [52, 68] };
const gem2 = $('gem2');
const move = (x, y, ms) => {
  const go = [{ left: `${x}%`, top: `${y}%` }];
  return gem2.animate(go, { duration: still ? 0 : ms, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' }).finished;
};
let turn = 0;
async function act(line) {
  const mine = ++turn;
  await move(line ? target[line][0] : 50, line ? target[line][1] : 58, 420);
  if (mine !== turn || !line) return;
  hit($('petak'), line);
  await sleep(160);
  if (mine === turn) move(47, 48, 480);
}
const buttons = requests.map(([text, name, args, line]) => {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text });
  b.addEventListener('click', (e) => {
    buttons.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const checked = structuredClone(args);
    const reason = policy.checkTool(name, checked); // pagar mengisi document di sini
    $('putusan').textContent = reason ? 'Ditolak' : 'Diteruskan';
    $('putusan').className = `putusan ${reason ? 'tidak' : 'ya'}`;
    $('alasan').textContent = reason
      ? `Alasan pagar: ${reason}`
      : `Pagar mengunci tujuannya ke dokumen nomor ${checked.document}, apa pun tab yang sedang kamu buka.`;
    $('kirim').textContent = `${name} ${JSON.stringify(args, null, 1).replace(/\n\s*/g, ' ')}`;
    act(reason ? line : null);
    if (e.isTrusted && innerWidth <= 860) $('petak').scrollIntoView({ block: 'center' });
  });
  $('minta').append(b);
  return b;
});
Object.assign(gem2.style, { left: '50%', top: '50%' });
buttons[1].click();
