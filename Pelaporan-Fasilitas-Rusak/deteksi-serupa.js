/* ═════════════════════════════════════════════════════════
   DETEKSI LAPORAN SERUPA (metode B: kemiripan kata / TF-IDF)

   Dipanggil dari server.js saat pelapor mengirim laporan baru.
   Langkah:
   1. Kandidat = laporan induk di ruangan dan kategori benda yang SAMA,
      yang belum Selesai / Ditolak.
   2. Deskripsi dibersihkan, lalu tiap kata diberi bobot (kata yang jarang
      muncul di laporan lain bobotnya besar).
   3. Kemiripan = cosine similarity (0 sampai 1). Kalau skor tertinggi
      >= AMBANG, laporan baru digabung ke induk itu.
   ═════════════════════════════════════════════════════════ */

// Skor minimal untuk digabung. Makin tinggi = makin ketat (lebih jarang salah gabung)
const AMBANG = 0.5;

// Status laporan yang tidak lagi jadi tujuan penggabungan
const STATUS_TUTUP = ["Selesai", "Ditolak"];

// Jumlah laporan terbaru yang dipakai untuk menghitung seberapa jarang sebuah kata muncul
const BATAS_KORPUS = 1000;

/* ── Pembersihan teks ── */

// singkatan / bahasa chat -> kata baku
const SLANG = {
  gk: "tidak", ga: "tidak", gak: "tidak", nggak: "tidak", ngga: "tidak", enggak: "tidak",
  tdk: "tidak", tak: "tidak", gbs: "tidak bisa",
  yg: "yang", dgn: "dengan", dg: "dengan", utk: "untuk", krn: "karena", karna: "karena",
  udh: "sudah", udah: "sudah", sdh: "sudah", blm: "belum", blom: "belum",
  jg: "juga", jga: "juga", jd: "jadi", bs: "bisa", bgt: "banget", sm: "sama", sma: "sama", tp: "tapi", dr: "dari", dri: "dari", hrs: "harus", lg: "lagi", trs: "terus", kyk: "seperti", klo: "kalau", kalo: "kalau",
};

// kata yang tidak membawa informasi kerusakan
const STOPWORD = new Set(
  ("yang di ke dari dan atau dengan untuk pada ini itu ada adalah sudah belum sedang masih juga " +
    "tapi karena kalau saat ketika agar supaya sama lagi terus banget sekali sangat " +
    "nya tolong mohon segera cepat harap bisa dapat jadi saya kami kita kak pak bu " +
    "rusak kerusakan ruang ruangan lantai gedung kelas fasilitas").split(" ")
);

// kata berbeda tapi artinya sama -> satu kata baku (supaya "padam" dianggap sama dengan "mati")
const SINONIM = {};
[
  ["mati", "padam", "mampus", "off"],
  ["bocor", "netes", "tetes", "menetes", "meneteskan", "etes", "rembes", "merembes", "bocornya"],
  ["patah", "copot", "lepas", "jebol", "lepas"],
  ["macet", "seret", "nyangkut", "tersangkut", "mandek"],
  ["kotor", "jorok", "bau", "mampet", "tersumbat", "sumbat"],
  ["pecah", "retak", "remuk", "pecahan"],
  ["berisik", "bising", "ribut"],
  ["goyang", "goyah", "oleng", "reyot"],
  ["lambat", "lemot", "lelet"],
  ["hilang", "raib", "dicuri"],
  ["panas", "gerah", "pengap"],
].forEach(([baku, ...lain]) => {
  SINONIM[baku] = baku;
  lain.forEach((k) => (SINONIM[k] = baku));
});

// frasa "tidak nyala" dan sejenisnya -> "mati"; "tidak dingin" dan sejenisnya -> "panas"
const FRASA_MATI = /\btidak\s+(?:bisa\s+)?(?:menyala|nyala|hidup|nyalain|dinyalakan)\b/g;
const FRASA_PANAS = /\b(?:tidak|kurang)\s+(?:bisa\s+|begitu\s+)?(?:dingin|mendingin\w*|menyejuk\w*|sejuk)\b/g;

// stemming ringan bahasa Indonesia (sengaja sederhana; cukup untuk kalimat laporan yang pendek)
function stem(kata) {
  if (SINONIM[kata]) return SINONIM[kata];
  let k = kata;
  // 1) buang akhiran kepemilikan/penegas dulu ("kursinya" -> "kursi", "sandarannya" -> "sandaran"),
  // 2) baru buang satu akhiran bentukan ("kursi" -> "kurs", "sandaran" -> "sandar"),
  // supaya kata dasar dan bentuk "-nya"-nya menghasilkan kata yang sama.
  // Sisa kata minimal 4 huruf, supaya kata pendek tidak rusak ("kaki" tidak jadi "kak", yang termasuk stopword).
  for (const akhiran of ["nya", "lah", "kah"]) {
    if (k.length - akhiran.length >= 4 && k.endsWith(akhiran)) {
      k = k.slice(0, -akhiran.length);
      break;
    }
  }
  for (const akhiran of ["kan", "an", "i"]) {
    if (k.length - akhiran.length >= 4 && k.endsWith(akhiran)) {
      k = k.slice(0, -akhiran.length);
      break;
    }
  }
  for (const awalan of ["meng", "meny", "mem", "men", "me", "peng", "peny", "pem", "pen", "pe", "ber", "ter", "di", "se"]) {
    if (k.length > awalan.length + 3 && k.startsWith(awalan)) {
      k = k.slice(awalan.length);
      break;
    }
  }
  return SINONIM[k] || k;
}

// teks -> daftar kata bersih. "abaikan" = kata yang pasti sama di semua kandidat (nama benda dan ruang)
function tokenisasi(teks, abaikan = new Set()) {
  let t = String(teks || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((k) => SLANG[k] || k)
    .join(" ");
  t = t.replace(FRASA_MATI, " mati ").replace(FRASA_PANAS, " panas ");
  return t
    .split(/\s+/)
    .filter((k) => k.length > 1 && !STOPWORD.has(k))
    .map(stem)
    .filter((k) => k.length > 1 && !STOPWORD.has(k) && !abaikan.has(k));
}

/* ── Pembobotan dan perbandingan ── */

// seberapa jarang tiap kata muncul di seluruh laporan (document frequency)
function hitungDf(daftarToken) {
  const df = new Map();
  for (const tokens of daftarToken) {
    for (const k of new Set(tokens)) df.set(k, (df.get(k) || 0) + 1);
  }
  return df;
}

// vektor TF-IDF satu teks: { kata: bobot }
function buatVektor(tokens, df, jumlahDokumen) {
  const tf = new Map();
  tokens.forEach((k) => tf.set(k, (tf.get(k) || 0) + 1));
  const vektor = new Map();
  for (const [k, n] of tf) {
    const idf = Math.log((jumlahDokumen + 1) / ((df.get(k) || 0) + 1)) + 1;
    vektor.set(k, (1 + Math.log(n)) * idf);
  }
  return vektor;
}

function cosine(a, b) {
  let titik = 0;
  for (const [k, v] of a) if (b.has(k)) titik += v * b.get(k);
  const panjang = (x) => Math.sqrt([...x.values()].reduce((s, v) => s + v * v, 0));
  const pembagi = panjang(a) * panjang(b);
  return pembagi === 0 ? 0 : titik / pembagi;
}

// skor dua deskripsi (dipakai juga untuk pengujian). korpus = daftar deskripsi lain untuk menghitung bobot kata
function skorKemiripan(teksA, teksB, { korpus = [], abaikan = new Set() } = {}) {
  const tokA = tokenisasi(teksA, abaikan);
  const tokB = tokenisasi(teksB, abaikan);
  // dua-duanya hanya berisi kata umum ("kursi rusak" dan "kursinya rusak"): tidak ada yang membedakan, anggap sama
  if (tokA.length === 0 && tokB.length === 0) return 1;
  if (tokA.length === 0 || tokB.length === 0) return 0;
  const semua = [tokA, tokB, ...korpus.map((t) => tokenisasi(t, abaikan))];
  const df = hitungDf(semua);
  return cosine(buatVektor(tokA, df, semua.length), buatVektor(tokB, df, semua.length));
}

/* ── Pencarian induk (dipanggil dari server.js) ── */

// conn = koneksi MySQL (boleh yang sedang di dalam transaksi).
// Hasil: { induk: { id_laporan, kode_unik, status_terkini, prioritas, tanggal_validasi }, skor } atau null
async function cariIndukSerupa(conn, { id_kategori, id_lokasi, deskripsi }) {
  const [kandidat] = await conn.execute(
    `SELECT id_laporan, kode_unik, deskripsi, status_terkini, prioritas, tanggal_validasi
     FROM laporan
     WHERE id_laporan_induk IS NULL
       AND id_kategori = ? AND id_lokasi = ?
       AND status_terkini NOT IN (${STATUS_TUTUP.map(() => "?").join(",")})
     ORDER BY id_laporan`,
    [id_kategori, id_lokasi, ...STATUS_TUTUP]
  );
  if (kandidat.length === 0) return null;

  // nama benda dan ruang sama di semua kandidat, jadi tidak ikut dinilai
  const [[kat]] = await conn.execute("SELECT nama_kategori FROM kategori_fasilitas WHERE id_kategori = ?", [id_kategori]);
  const [[lok]] = await conn.execute("SELECT ruang FROM ruangan WHERE id_lokasi = ?", [id_lokasi]);
  const abaikan = new Set(tokenisasi(`${kat ? kat.nama_kategori : ""} ${lok ? lok.ruang : ""}`));

  const [korpusBaris] = await conn.execute(
    `SELECT deskripsi FROM laporan ORDER BY id_laporan DESC LIMIT ${BATAS_KORPUS}`
  );
  const korpus = korpusBaris.map((b) => b.deskripsi);

  let terbaik = null;
  for (const k of kandidat) {
    const skor = skorKemiripan(deskripsi, k.deskripsi, { korpus, abaikan });
    if (!terbaik || skor > terbaik.skor) terbaik = { induk: k, skor };
  }
  if (!terbaik || terbaik.skor < AMBANG) return null;
  terbaik.skor = Math.round(terbaik.skor * 1000) / 1000; // kolom skor_kemiripan: DECIMAL(4,3)
  return terbaik;
}

module.exports = { cariIndukSerupa, skorKemiripan, tokenisasi, AMBANG };