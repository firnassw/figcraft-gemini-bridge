// Semua gerak halaman selain kursor Gemini (app.js). Kelas "gerak" dipasang di <head>, hanya kalau
// pengunjung tidak meminta gerakan dikurangi. Tanpa kelas itu, halaman ini diam dan lengkap.
import { hidupkan } from './lembaran.js';

const nyala = document.documentElement.classList.contains('gerak');
const pilih = (s) => document.querySelector(s);
const sekali = (el, ambang, lalu) => { const o = new IntersectionObserver(([e]) => { if (e.isIntersecting) { o.disconnect(); lalu(); } }, { threshold: ambang }); o.observe(el); };

/** Selesai saat judul dan jendela pembuka sudah di tempatnya. */
export const selesaiMasuk = () => Promise.all(pilih('.adegan').getAnimations({ subtree: true })
  .filter((a) => a.timeline === document.timeline && a.effect.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {})));

if (nyala) {
  // ---------- lembaran warna ----------
  const sempit = matchMedia('(max-width:760px)');
  const lembaran = [['.adegan img.latar', () => (sempit.matches ? 'buka-hp' : 'buka')], ['.papan img.latar', 'coba'], ['.ingat img.latar', 'ingat'], ['footer img.latar', 'kaki']];
  try {
    for (const [s, nama] of lembaran) {
      const gambar = pilih(s), l = hidupkan(gambar, nama, s.startsWith('.adegan') ? pilih('.jendela') : null);
      if (!l) throw new Error('WebGL2 tidak tersedia');
      if (s.startsWith('.adegan')) l.naik(120); else sekali(gambar.parentElement, 0.15, () => l.naik());
    }
  } catch (e) {
    console.info('Lembaran warna memakai gambar diam:', e.message);
    for (const g of document.querySelectorAll('img.latar:not(.diganti)')) g.classList.add('diam');
  }
  // tepi halamannya ikut mengalun selama terlihat
  const alun = new IntersectionObserver((d) => { for (const e of d) e.target.classList.toggle('jalan', e.isIntersecting); });
  for (const t of document.querySelectorAll('.tepi')) alun.observe(t);

  // ---------- tiap bagian masuk saat digulir ----------
  const masuk = new IntersectionObserver((d) => { for (const e of d) if (e.isIntersecting) { masuk.unobserve(e.target); e.target.classList.add('tampak'); } }, { rootMargin: '0px 0px -10%', threshold: 0.12 });
  const tunggu = (s, jenis, selang = 0) => document.querySelectorAll(s).forEach((el, i) => { el.dataset.gerak = jenis; el.style.setProperty('--n', i * selang); masuk.observe(el); });
  tunggu('.coba h2,.pasang h2,.ingat h2,.macet h2,.tutup p', 'baris');
  tunggu('.coba .teks p,.tutup .tombol,footer ul,.tonton>p', 'naik');
  tunggu('.siap', 'centang');
  tunggu('.tanya', 'tanya');
  tunggu('.papan', 'papan');
  tunggu('article', 'kartu');
  tunggu('.film', 'layar');
  tunggu('.macet dl div', 'naik', 1);
  if (!CSS.supports('animation-timeline:view()')) tunggu('.ingat li', 'naik', 2);
  // dokumen di luar pagar datang dari arah tepinya masing-masing
  for (const d of document.querySelectorAll('.dok')) {
    const x = parseFloat(d.style.left), y = parseFloat(d.style.top);
    d.style.setProperty('--dx', x < 15 ? '-70%' : x > 60 ? '70%' : '0%'); d.style.setProperty('--dy', y < 0 ? '-80%' : y > 85 ? '80%' : '12%');
  }
  // jendela Setup, Start, dan Stop mencetak barisnya satu per satu, seperti aslinya
  for (const p of document.querySelectorAll('.konsol pre')) p.innerHTML = p.innerHTML.split('\n').map((b, i) => `<span style="--n:${i}">${b}</span>`).join('\n');

  // dokumen bergeser sedikit mengikuti tetikus, yang lebih depan bergeser lebih jauh
  const papan = pilih('.papan'), t = { x: 0, y: 0, tx: 0, ty: 0, jalan: 0 };
  const ikut = () => {
    t.x += (t.tx - t.x) * 0.09; t.y += (t.ty - t.y) * 0.09;
    papan.style.setProperty('--px', t.x.toFixed(3)); papan.style.setProperty('--py', t.y.toFixed(3));
    t.jalan = Math.abs(t.tx - t.x) + Math.abs(t.ty - t.y) > 0.004 ? requestAnimationFrame(ikut) : 0;
  };
  const arah = (x, y) => { t.tx = x; t.ty = y; t.jalan ||= requestAnimationFrame(ikut); };
  papan.addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; const r = papan.getBoundingClientRect(); arah((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1); }, { passive: true });
  papan.addEventListener('pointerleave', () => arah(0, 0));

  // ---------- guliran halus untuk roda tetikus ----------
  // Panel sentuh, layar sentuh, papan ketik, dan batang gulir sudah halus bawaannya, jadi tidak disentuh.
  let tujuan = 0, letak = 0, gulung = 0, lalu = 0;
  const langkah = (kini) => {
    if (Math.abs(scrollY - letak) > 3) { gulung = 0; return; } // halamannya digeser cara lain, jadi berhenti menarik
    letak += (tujuan - letak) * (1 - Math.exp(-Math.min(kini - lalu, 50) / 115)); lalu = kini;
    const usai = Math.abs(tujuan - letak) < 0.5; if (usai) letak = tujuan;
    scrollTo({ top: letak, behavior: 'instant' }); letak = usai ? letak : Math.abs(scrollY - letak) < 1.5 ? letak : scrollY;
    gulung = usai ? 0 : requestAnimationFrame(langkah);
  };
  const bisaGulir = (el, dy) => { for (; el && el !== document.body; el = el.parentElement) { const g = getComputedStyle(el).overflowY; if ((g === 'auto' || g === 'scroll') && (dy > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0)) return true; } return false; };
  addEventListener('wheel', (e) => {
    const roda = e.deltaMode === 1 || (e.wheelDeltaY && Math.abs(e.wheelDeltaY) % 120 === 0);
    if (!roda || e.ctrlKey || e.shiftKey || !e.deltaY || e.defaultPrevented || bisaGulir(e.target, e.deltaY)) return;
    e.preventDefault();
    if (!gulung) { letak = tujuan = scrollY; lalu = performance.now() - 16; }
    tujuan = Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, tujuan + e.deltaY * (e.deltaMode === 1 ? 33 : 1)));
    gulung ||= requestAnimationFrame(langkah);
  }, { passive: false });
}
