// Lembaran warna yang mengalun, digambar langsung di kartu grafis. Bentuk dan warnanya sama dengan
// gambar di img/lembar, jadi kalau WebGL tidak ada atau laptopnya berat, gambar diamnya yang tampil.

const U = 900; // satuan bentuk: 900 px = 1
const { sin, exp, min, max } = Math;

/** Kurva mulus lewat titik (x px, y px): spline kubik alami. */
function kurva(...titik) {
  const x = titik.map((p) => p[0] / U), y = titik.map((p) => p[1] / U), n = x.length, h = x.slice(1).map((v, i) => v - x[i]);
  const c = Array(n).fill(0), d = Array(n).fill(0), m = Array(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    const r = 6 * ((y[i + 1] - y[i]) / h[i] - (y[i] - y[i - 1]) / h[i - 1]), b = 2 * (h[i - 1] + h[i]) - h[i - 1] * c[i - 1];
    c[i] = h[i] / b; d[i] = (r - h[i - 1] * d[i - 1]) / b;
  }
  for (let i = n - 2; i > 0; i--) m[i] = d[i] - c[i] * m[i + 1];
  return (X) => {
    let i = 0; while (i < n - 2 && X > x[i + 1]) i++;
    const a = (x[i + 1] - X) / h[i], b = (X - x[i]) / h[i];
    return a * y[i] + b * y[i + 1] + ((a ** 3 - a) * m[i] + (b ** 3 - b) * m[i + 1]) * h[i] ** 2 / 6;
  };
}
/** Turun di tengah dan naik di kedua sisi, untuk membingkai jendela. */
const lembah = (c, kiri, kanan, a, w, f) => (X) => c - kiri * max(0, (0.8 - X) / 0.8) ** 1.9 - kanan * max(0, (X - 0.8) / 0.8) ** 1.85 + a * sin(w * X + f) + a * 0.45 * sin(2.3 * w * X + 1.9 * f);
const ombak = (c, a, f) => (X) => c + a * sin(5.2 * X + f) + a * 0.4 * sin(11 * X + 2 * f);

// tepi terang, tengah, dalam
const PUTIH = ['#ffffff', '#f4fcf5', '#cdf0da'], MINT = ['#d8f6df', '#86ddae', '#36b98a'], MENTEGA = ['#fff0bd', '#ffc956', '#ff9a1f'], OREN = ['#ffb457', '#ff7a2a', '#ee4a2c'];
const PINK = ['#ffc2d3', '#f58cae', '#dd5a86'], ZAMRUD = ['#57d6a1', '#16a273', '#0b7452'], DAUN = ['#1c9c70', '#0c6b4c', '#074634'], HUTAN = ['#0f7553', '#0a4f3a', '#063626'];
const BIRU = [0.70, 0.85, 0.95];

// lembar: bentuk tepi, warna, lebar gradasi, kuat bayangan, geser lipatan
const ADEGAN = {
  buka: { w: 1440, h: 1240, langit: ['#e3f1fb', '#f6f8f2', 0.7], teduh: BIRU, rapat: 1, lembar: [
    [lembah(0.56, 0.4, 0.56, 0.03, 3.4, 0.4), PUTIH, 0.3, 0.42, 0.4], [lembah(0.64, 0.4, 0.54, 0.034, 3.1, 1.3), MINT, 0.26, 0.85, 1.3],
    [lembah(0.715, 0.39, 0.505, 0.036, 3.3, 2.2), MENTEGA, 0.2, 0.85, 2.2], [lembah(0.79, 0.385, 0.47, 0.038, 3, 3), OREN, 0.2, 0.85, 3],
    [lembah(0.865, 0.37, 0.425, 0.04, 3.2, 3.9), PINK, 0.18, 0.85, 3.9], [lembah(0.965, 0.36, 0.385, 0.04, 2.9, 4.7), ZAMRUD, 0.24, 0.85, 4.7],
    [lembah(1.09, 0.345, 0.345, 0.04, 3.1, 5.5), DAUN, 0.26, 0.85, 5.5], [lembah(1.24, 0.33, 0.3, 0.038, 2.8, 6.3), HUTAN, 0.34, 0.85, 6.3]] },
  'buka-hp': { w: 430, h: 1730, langit: ['#e3f1fb', '#f6f8f2', 0.42], teduh: BIRU, rapat: 2.4, lembar: [
    [ombak(0.434, 0.022, 0.3), PUTIH, 0.16, 0.42, 0.4], [ombak(0.47, 0.021, 1), MINT, 0.12, 0.85, 1.3], [ombak(0.503, 0.021, 1.7), MENTEGA, 0.1, 0.85, 2.2],
    [ombak(0.538, 0.021, 2.4), OREN, 0.1, 0.85, 3], [ombak(0.58, 0.022, 3.1), PINK, 0.12, 0.85, 3.9], [ombak(0.68, 0.03, 3.8), ZAMRUD, 0.26, 0.85, 4.7],
    [ombak(0.98, 0.034, 4.6), DAUN, 0.3, 0.85, 5.5], [ombak(1.38, 0.034, 5.4), HUTAN, 0.44, 0.85, 6.3]] },
  coba: { w: 824, h: 700, langit: ['#0c5b43', '#0a4d39', 0.8], teduh: BIRU, rapat: 1.5, lembar: [
    [kurva([-40, 250], [180, 90], [430, 150], [660, 40], [870, 110]), DAUN, 0.3, 0.7, 0.5], [kurva([-40, 420], [200, 300], [420, 380], [640, 210], [870, 270]), ZAMRUD, 0.3, 0.85, 1.7],
    [kurva([-40, 560], [220, 500], [450, 560], [650, 400], [870, 450]), MINT, 0.26, 0.85, 2.9], [kurva([-40, 690], [240, 640], [480, 700], [680, 560], [870, 590]), MENTEGA, 0.22, 0.85, 4.1]] },
  ingat: { w: 1440, h: 760, langit: ['#0b4f3a', '#083f2e', 0.9], teduh: BIRU, rapat: 1, lembar: [
    [kurva([-60, 350], [360, 500], [760, 690], [1120, 620], [1500, 690]), HUTAN, 0.4, 0.55, 0.5], [kurva([-60, 440], [280, 610], [640, 810], [1020, 750], [1500, 830]), DAUN, 0.3, 0.85, 1.7],
    [kurva([-60, 520], [210, 680], [500, 860], [900, 880], [1500, 940]), ZAMRUD, 0.22, 0.85, 2.9], [kurva([-60, 590], [150, 730], [400, 900], [800, 980], [1500, 1040]), MENTEGA, 0.16, 0.85, 4.1],
    [kurva([-60, 650], [110, 770], [320, 930], [700, 1040], [1500, 1100]), OREN, 0.16, 0.85, 5.2]] },
  kaki: { w: 1440, h: 800, langit: ['#f7f9f4', '#f7f9f4', 0.3], teduh: [0.76, 0.9, 0.82], rapat: 1, lembar: [
    [kurva([-40, 200], [240, 120], [640, 184], [1060, 32], [1500, 96]), PUTIH, 0.22, 0.34, 0.3], [kurva([-40, 264], [260, 160], [650, 216], [1070, 96], [1500, 132]), MINT, 0.2, 0.85, 1.2],
    [kurva([-40, 298], [290, 218], [680, 240], [1050, 173], [1500, 210]), MENTEGA, 0.14, 0.85, 2], [kurva([-40, 318], [300, 253], [690, 298], [1090, 205], [1500, 298]), OREN, 0.16, 0.85, 2.9],
    [kurva([-40, 376], [330, 282], [720, 352], [1120, 282], [1500, 331]), PINK, 0.15, 0.85, 3.8], [kurva([-40, 400], [360, 349], [740, 379], [1130, 318], [1500, 395]), ZAMRUD, 0.2, 0.85, 4.7],
    [kurva([-40, 464], [380, 389], [760, 453], [1150, 379], [1500, 437]), HUTAN, 0.44, 0.85, 5.6]] },
};

const VERT = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0.,1.);}`;
// Rumusnya sama dengan gambar di img/lembar, dengan pangkat dan pelunakan yang didekati supaya ringan.
// Tiap piksel hanya menghitung lembar teratas dan bayangan lembar sesudahnya.
const FRAG = `#version 300 es
precision highp float;precision highp int;precision highp sampler2D;
uniform sampler2D uTepi;uniform vec4 uPeta;uniform float uTinggi,uKolom,uBatas,uTengah[8];uniform vec2 uLipat;uniform int uN;
uniform vec3 uWarna[24],uSifat[8],uAtas,uBawah,uTeduh;out vec4 hasil;
float sm(float v,float a,float b){float t=clamp((v-a)/(b-a),0.,1.);return t*t*(3.-2.*t);}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uTinggi-gl_FragCoord.y),q=uPeta.xy+p*uPeta.zw;
  float k=p.x*uKolom,px=uPeta.w*.75,d[8];int dasar=0;
  for(int i=0;i<uN;i++){vec2 e=texture(uTepi,vec2(k,(float(i)+.5)/float(uN))).rg;d[i]=(q.y-e.r-uTengah[i])*e.g;if(d[i]>=px)dasar=i;}
  vec3 c=mix(uBawah,uAtas,sm(q.y,uBatas,0.));
  for(int i=dasar;i<uN;i++){
    float D=d[i];if(D<-.45)break;
    vec3 s=uSifat[i];
    if(D<0.){
      float g=clamp(.62*exp(D*33.3)+.30*(exp(D*9.09)-.0167),0.,.82)*s.y,t=sm((c.r+c.g+c.b)*.3333,.45,.85);
      c=mix(c,mix(c*c*(.624+.192*c),c*uTeduh,t),g);
    }
    if(D>-px){
      float r=clamp(D/s.x,0.,1.),l=sin(D*34.+1.8*sin(2.1*q.x+s.z+uLipat.x)+s.z*2.+uLipat.y);
      r=clamp(r+.085*l*sm(D,.015,.10),0.,1.);
      vec3 w=r<.45?mix(uWarna[i*3],uWarna[i*3+1],sm(r,0.,.45)):mix(uWarna[i*3+1],uWarna[i*3+2],sm(r,.45,1.));
      w+=.35*exp(-max(D,0.)*286.)*(1.-w);
      c=mix(c,w,sm(D,-px,px));
    }
  }
  vec3 a=sqrt(clamp(c,0.,1.)),b=sqrt(a);
  c=max(.585122381*a+.783140355*b-.368262736*sqrt(b),0.);
  hasil=vec4(c+(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)*.006,1.);
}`;
const linear = (h) => [1, 3, 5].map((i) => { const c = parseInt(h.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const LANGKAH = 3; // tepinya dihitung tiap 3 piksel kanvas, di antaranya ditarik lurus
const PIKSEL = 1.5e6; // batas luas gambar, supaya laptop biasa tetap ringan

const semua = new Set(), tampak = new Set();
let mutu = 1, hemat = false, putaran = 0, lalu = 0, jam = 0, ributSampai = 0, naikSampai = 0;
const siapUkur = performance.now() + 4000; // detik-detik pertama sibuk memuat halaman, jadi tidak dinilai
const tikus = { x: 0, y: 0, tx: 0, ty: 0, kuat: 0, sampai: 0 }, gulir = { y: scrollY, laju: 0, kapan: 0 };

function buatProgram(gl) {
  const p = gl.createProgram();
  for (const [jenis, teks] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(jenis); gl.shaderSource(s, teks); gl.compileShader(s); gl.attachShader(p, s); }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader gagal');
  return p;
}

/**
 * Ganti satu gambar .latar dengan lembaran yang hidup.
 * nama: nama adegan, atau fungsi yang mengembalikannya (dibaca ulang saat ukurannya berubah).
 * penutup: elemen yang menutupi sebagian gambarnya, supaya bagian di baliknya tidak ikut digambar.
 * Mengembalikan { naik } untuk menaikkan lembarannya, atau null kalau WebGL tidak tersedia.
 */
export function hidupkan(gambar, nama, penutup) {
  const kanvas = Object.assign(document.createElement('canvas'), { className: 'latar' });
  kanvas.setAttribute('aria-hidden', 'true');
  const gl = kanvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const prog = buatProgram(gl), di = (n) => gl.getUniformLocation(prog, n), u = Object.fromEntries(['uPeta', 'uTinggi', 'uKolom', 'uTengah', 'uBatas', 'uLipat', 'uN', 'uWarna', 'uSifat', 'uAtas', 'uBawah', 'uTeduh'].map((n) => [n, di(n)]));
  gl.useProgram(prog); gl.bindVertexArray(gl.createVertexArray()); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [s, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, s, v);
  gl.enable(gl.SCISSOR_TEST);

  let A, n, W, H, skala, kolom, dasar, isi, tengah, x0, y0, sx, sy, mulai = 0;
  const diri = {
    ukur() {
      W = kanvas.clientWidth; H = kanvas.clientHeight; if (!W || !H) return;
      A = ADEGAN[typeof nama === 'function' ? nama() : nama]; n = A.lembar.length;
      skala = min(devicePixelRatio, 1.5, Math.sqrt(PIKSEL * mutu / (W * H)));
      kanvas.width = Math.round(W * skala); kanvas.height = Math.round(H * skala);
      gl.viewport(0, 0, kanvas.width, kanvas.height);
      // sama dengan object-fit gambarnya: melar penuh, atau dipotong di layar sempit
      const gaya = getComputedStyle(gambar);
      if (gaya.objectFit === 'cover') {
        const s = max(W / A.w, H / A.h), [px, py] = gaya.objectPosition.split(' ').map(parseFloat);
        x0 = (A.w * s - W) * px / 100 / s; y0 = (A.h * s - H) * py / 100 / s; sx = sy = 1 / s;
      } else { x0 = y0 = 0; sx = A.w / W; sy = A.h / H; }
      kolom = Math.ceil(kanvas.width / LANGKAH) + 2; dasar = new Float32Array(kolom * n); isi = new Float32Array(kolom * n * 2);
      for (let i = 0; i < n; i++) for (let c = 0; c < kolom; c++) dasar[i * kolom + c] = A.lembar[i][0]((x0 + c * LANGKAH / skala * sx) / U);
      tengah = new Float32Array(8);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, kolom, n, 0, gl.RG, gl.FLOAT, null);
      gl.uniform4f(u.uPeta, x0 / U, y0 / U, sx / skala / U, sy / skala / U); gl.uniform1f(u.uTinggi, kanvas.height); gl.uniform1f(u.uKolom, 1 / LANGKAH / kolom); gl.uniform1i(u.uN, n);
      gl.uniform3fv(u.uWarna, A.lembar.flatMap((l) => l[1].flatMap(linear))); gl.uniform3fv(u.uSifat, A.lembar.flatMap((l) => l.slice(2)));
      gl.uniform3fv(u.uAtas, linear(A.langit[0])); gl.uniform3fv(u.uBawah, linear(A.langit[1])); gl.uniform1f(u.uBatas, A.langit[2]); gl.uniform3fv(u.uTeduh, A.teduh);
    },
    /** Naikkan lembarannya dari bawah, satu per satu. */
    naik(tunda = 0) { mulai = jam + tunda / 1000 || 1e-6; naikSampai = max(naikSampai, performance.now() + tunda + 2200); ributSampai = max(ributSampai, naikSampai); },
    gambar() {
      if (!A) return;
      const r = kanvas.getBoundingClientRect(), lebih = hemat ? innerHeight : 160, atas = max(0, -r.top - lebih), bawah = min(H, innerHeight - r.top + lebih);
      if (bawah <= atas) return;
      const dx = LANGKAH / skala * sx / U, X0 = x0 / U, w = A.rapat, ayun = 1 + min(0.7, Math.abs(gulir.laju) * 0.8);
      const mx = (x0 + (tikus.x - r.left) * sx) / U, my = (y0 + (tikus.y - r.top) * sy) / U, jauh = A.h / U * 1.15;
      for (let i = 0; i < n; i++) {
        const t = min(1, max(0, (jam - mulai - i * 0.075) / 1.35)), turun = mulai ? (1 - (t === 1 ? 1 : 1 - 2 ** (-10 * t))) * jauh : jauh, geser = turun - gulir.laju * (0.014 + 0.005 * i);
        const f1 = 0.8 * i + 0.46 * jam, f2 = -1.1 * i - 0.33 * jam, f3 = 2 * i + 0.58 * jam, awal = i * kolom;
        for (let c = 0; c < kolom; c++) {
          const X = X0 + c * dx, b = dasar[awal + c];
          let y = b + geser + ayun * (0.019 * sin(1.9 * w * X + f1) + 0.011 * sin(3.7 * w * X + f2) + 0.005 * sin(6.3 * w * X + f3));
          if (tikus.kuat > 0.01) y -= tikus.kuat * 0.05 * exp(-(((X - mx) / 0.2) ** 2)) * exp(-(((b - my) / 0.26) ** 2)); // kainnya terangkat di dekat tetikus
          isi[(awal + c) * 2] = y;
        }
        // yang dikirim hanya selisih dari tengahnya, supaya angka 16-bit cukup teliti
        tengah[i] = isi[(awal + (kolom >> 1)) * 2];
        for (let c = 0; c < kolom; c++) { const e = (awal + c) * 2, g = (isi[c < kolom - 1 ? e + 2 : e] - isi[c ? e - 2 : e]) / (c && c < kolom - 1 ? 2 * dx : dx); isi[e + 1] = 1 / Math.sqrt(1 + g * g); }
        for (let c = 0; c < kolom; c++) isi[(awal + c) * 2] -= tengah[i];
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, kolom, n, gl.RG, gl.FLOAT, isi);
      gl.uniform1fv(u.uTengah, tengah); gl.uniform2f(u.uLipat, 0.22 * jam, -0.4 * jam);
      const petak = (x, y, w2, h2) => { if (w2 <= 0 || h2 <= 0) return; gl.scissor(Math.floor(x * skala), Math.floor((H - y - h2) * skala), Math.ceil(w2 * skala) + 1, Math.ceil(h2 * skala) + 1); gl.drawArrays(gl.TRIANGLES, 0, 3); };
      const p = penutup?.getBoundingClientRect(), a2 = p ? min(bawah, max(atas, p.top - r.top + 24)) : bawah;
      petak(0, atas, W, a2 - atas);
      if (p) { const b2 = min(bawah, max(a2, p.bottom - r.top - 24)); petak(0, a2, p.left - r.left + 24, b2 - a2); petak(p.right - r.left - 24, a2, W - (p.right - r.left) + 24, b2 - a2); petak(0, b2, W, bawah - b2); }
    },
    lepas() { semua.delete(diri); tampak.delete(diri); gambar.classList.replace('diganti', 'diam'); kanvas.remove(); ukuran.disconnect(); lihat.disconnect(); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
  (gambar.closest('picture') ?? gambar).after(kanvas);
  gambar.classList.add('diganti');
  kanvas.addEventListener('webglcontextlost', () => semua.has(diri) && diri.lepas());
  const ukuran = new ResizeObserver(() => { diri.ukur(); if (tampak.has(diri)) diri.gambar(); }); ukuran.observe(kanvas);
  const lihat = new IntersectionObserver(([e]) => {
    if (e.isIntersecting) { tampak.add(diri); if (!putaran) { lalu = 0; putaran = requestAnimationFrame(putar); } } else tampak.delete(diri);
  }, { rootMargin: '160px' });
  lihat.observe(kanvas); semua.add(diri); diri.ukur();
  return diri;
}

const jeda = [];
let kiniLalu = 0, sentuhan = performance.now();
for (const k of ['pointermove', 'pointerdown', 'keydown', 'scroll']) addEventListener(k, () => { sentuhan = performance.now(); }, { passive: true });
/** Satu putaran untuk semua lembaran yang sedang terlihat: 60 gambar per detik saat ada gerakan, 30 saat tenang. */
function putar(kini) {
  putaran = tampak.size ? requestAnimationFrame(putar) : 0;
  const selang = kini - kiniLalu; kiniLalu = kini;
  if (selang > 4 && selang < 120 && kini > siapUkur && kini < ributSampai) periksa(selang);
  if (kini - sentuhan > 45000) { lalu = kini; return; } // ditinggal 45 detik: diam di tempat, supaya baterainya awet
  if (scrollY !== gulir.y) gulir.kapan = kini;
  // Di layar yang lambat, lembarannya menahan napas selama halaman digulir, supaya gulirannya yang mulus.
  if (hemat && kini - gulir.kapan < 140 && kini > naikSampai) { gulir.y = scrollY; gulir.laju *= 0.9; lalu = kini; return; }
  const dt = kini - lalu; if (dt < (kini < ributSampai ? 12 : 30)) return;
  lalu = kini;
  const d = min(dt, 60) / 1000, halus = (cepat) => 1 - exp(-d * cepat);
  jam += d * (1 + min(1.4, Math.abs(gulir.laju) * 1.6));
  gulir.laju += (max(-1, min(1, (scrollY - gulir.y) / max(dt, 1) * 0.45)) - gulir.laju) * halus(5); gulir.y = scrollY;
  if (Math.abs(gulir.laju) > 0.02) ributSampai = max(ributSampai, kini + 300);
  tikus.kuat += ((kini < tikus.sampai ? 1 : 0) - tikus.kuat) * halus(3); tikus.x += (tikus.tx - tikus.x) * halus(7); tikus.y += (tikus.ty - tikus.y) * halus(7);
  if (tikus.kuat > 0.02) ributSampai = max(ributSampai, kini + 100);
  for (const s of tampak) s.gambar();
}
/**
 * Dinilai tiap 50 gambar. Kalau tersendat, gambarnya dikecilkan dulu. Kalau itu tidak menolong dan layarnya memang
 * 30 gambar per detik, ukurannya dikembalikan dan masuk mode hemat. Lebih lambat dari itu: kembali ke gambar diam.
 */
function periksa(selang) {
  jeda.push(selang); if (jeda.length < 50) return;
  const rata = jeda.reduce((a, b) => a + b) / jeda.length; jeda.length = 0;
  if (rata < (hemat ? 50 : 24)) return;
  if (!hemat && mutu === 1) mutu = 0.55;
  else if (!hemat && rata < 45) { mutu = 1; hemat = true; }
  else { for (const s of [...semua]) s.lepas(); return; }
  for (const s of semua) s.ukur();
}addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  if (tikus.kuat < 0.02) { tikus.x = e.clientX; tikus.y = e.clientY; }
  tikus.tx = e.clientX; tikus.ty = e.clientY; tikus.sampai = performance.now() + 900;
}, { passive: true });
