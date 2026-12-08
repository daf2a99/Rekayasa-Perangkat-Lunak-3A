const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const session = require("express-session");
const pool = require("./db");
const { kirimWA } = require("./WA");

const router = express.Router();
const FOLDER_UPLOAD = path.join(__dirname, "uploads");

/* ═══ PENGATURAN (ubah di sini kalau daftarnya mau diganti) ═══ */
const PRIORITAS = ["Kritis", "Tinggi", "Normal"]; // urut dari paling mendesak
const STATUS_AWAL = "Laporan Diterima";
const STATUS_VALID = "Divalidasi"; // status otomatis setelah diterima
const STATUS_TOLAK = "Ditolak";
const STATUS_SELESAI = "Selesai";
// pilihan di dropdown "Update status"
const STATUS_UPDATE = [
  "Menunggu Teknisi",
  "Dijadwalkan",
  "Sedang Diperbaiki",
  "Menunggu Sparepart",
  "Menunggu Pihak Ketiga",
  STATUS_SELESAI,
];

/* ═══ BANTUAN UMUM ═══ */
class Galat extends Error {
  constructor(status, pesan) {
    super(pesan);
    this.status = status;
  }
}

// bungkus handler: Galat -> balasan sesuai status, error lain -> 500
const jalankan = (pesanGagal, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof Galat) return res.status(err.status).json({ pesan: err.message });
    console.error(err);
    res.status(500).json({ pesan: pesanGagal });
  }
};

/* ═══ LOGIN & SESSION ═══
   .env wajib berisi: ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET
   opsional: COOKIE_SECURE=true (kalau website sudah pakai https) */
const { ADMIN_USER, ADMIN_PASSWORD, SESSION_SECRET } = process.env;
if (!ADMIN_USER || !ADMIN_PASSWORD || !SESSION_SECRET) {
  throw new Error("Isi ADMIN_USER, ADMIN_PASSWORD, dan SESSION_SECRET di file .env dulu.");
}

const MAKS_GAGAL = 5; // salah sebanyak ini -> diblokir sementara (A5 di UC-04)
const BLOKIR_MS = 60 * 1000;
const percobaan = new Map(); // ip -> { gagal, bebasLagi }

// bandingkan dua teks tanpa membocorkan perbedaan lewat waktu proses
function samaAman(a, b) {
  const ha = crypto.createHash("sha256").update(String(a)).digest();
  const hb = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const lewat = (fn) => new Promise((ok, gagal) => fn((err) => (err ? gagal(err) : ok())));

router.use(express.json());
router.use(
  session({
    name: "benerin.sid",
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true, // tidak bisa dibaca JavaScript di browser
      sameSite: "lax",
      secure: process.env.COOKIE_SECURE === "true",
      maxAge: 8 * 60 * 60 * 1000, // login berlaku 8 jam
    },
  })
);
// data admin jangan disimpan di cache browser (supaya tidak muncul lagi lewat tombol Back setelah logout)
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// POST /api/admin/login   body: { username, password }
router.post(
  "/login",
  jalankan("Gagal login.", async (req, res) => {
    const p = percobaan.get(req.ip) || { gagal: 0, bebasLagi: 0 };
    if (p.bebasLagi > Date.now()) throw new Galat(429, "Terlalu banyak percobaan. Coba lagi nanti.");

    const { username, password } = req.body || {};
    if (!username || !password) throw new Galat(400, "Username dan password wajib diisi.");

    const userOk = samaAman(username, ADMIN_USER);
    const passOk = samaAman(password, ADMIN_PASSWORD);
    if (!(userOk && passOk)) {
      p.gagal += 1;
      if (p.gagal >= MAKS_GAGAL) {
        p.gagal = 0;
        p.bebasLagi = Date.now() + BLOKIR_MS;
      }
      percobaan.set(req.ip, p);
      throw new Galat(401, "Username atau password salah.");
    }

    percobaan.delete(req.ip);
    await lewat((cb) => req.session.regenerate(cb)); // ID sesi baru setiap login
    req.session.admin = true;
    await lewat((cb) => req.session.save(cb));
    res.json({ ok: true });
  })
);

// POST /api/admin/logout
router.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("benerin.sid");
    res.json({ pesan: "Berhasil keluar." });
  });
});

// Semua endpoint di bawah ini wajib login. Belum login -> 401 (boardadm.js otomatis lempar ke halaman login)
function wajibAdmin(req, res, next) {
  if (req.session && req.session.admin) return next();
  res.status(401).json({ pesan: "Silakan login dulu." });
}
router.use(wajibAdmin);

/* ═══ BANTUAN ═══ */
const DARI = `FROM laporan l
  JOIN ruangan r ON r.id_lokasi = l.id_lokasi
  JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori`;

const JUMLAH_SERUPA = `(SELECT COUNT(*) FROM laporan a WHERE a.id_laporan_induk = l.id_laporan) AS jumlah_serupa`;

function susunPesan(t, status, { prioritas, alasan, catatan }) {
  const sapa = `Halo ${t.nama}, `;
  const penutup = "\n\nPantau progres laporan di website Benerin Donk dengan kode laporan di atas.";
  let isi;
  if (status === STATUS_VALID) {
    isi = `laporan *${t.kode_unik}* sudah divalidasi dan akan ditindaklanjuti Sarpras FST. Prioritas: ${prioritas}.`;
  } else if (status === STATUS_TOLAK) {
    isi = `mohon maaf, laporan *${t.kode_unik}* belum bisa kami proses.\nAlasan: ${alasan}`;
    return sapa + isi;
  } else if (status === STATUS_SELESAI) {
    isi = `laporan *${t.kode_unik}* sudah selesai ditangani. Terima kasih sudah melapor.`;
  } else {
    isi = `status laporan *${t.kode_unik}* diperbarui menjadi *${status}*.`;
  }
  if (catatan) isi += `\nCatatan: ${catatan}`;
  return sapa + isi + penutup;
}

/* Ubah status satu laporan (beserta laporan serupa yang tergabung di dalamnya):
   semuanya dalam satu transaksi, lalu WA dikirim SETELAH commit. */
async function ubahStatus({ kode, cek, status, setSql = "", setParams = [], catatanRiwayat, info }) {
  const conn = await pool.getConnection();
  let targets;
  try {
    await conn.beginTransaction();

    const ambil = (kondisi) => `SELECT l.id_laporan, l.kode_unik, l.status_terkini, l.id_laporan_induk, p.nama, p.no_wa
      FROM laporan l JOIN pelapor p ON p.id_pelapor = l.id_pelapor
      WHERE ${kondisi} FOR UPDATE OF l`;

    const [baris] = await conn.execute(ambil("l.kode_unik = ?"), [kode]);
    if (!baris.length) throw new Galat(404, "Laporan tidak ditemukan.");
    const induk = baris[0];
    cek(induk);

    const [anak] = await conn.execute(ambil("l.id_laporan_induk = ?"), [induk.id_laporan]);
    targets = [induk, ...anak];

    for (const t of targets) {
      await conn.execute(`UPDATE laporan SET status_terkini = ?${setSql} WHERE id_laporan = ?`, [
        status,
        ...setParams,
        t.id_laporan,
      ]);
      await conn.execute("INSERT INTO riwayat_status (id_laporan, status, catatan) VALUES (?, ?, ?)", [
        t.id_laporan,
        status,
        catatanRiwayat || null,
      ]);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  // WA dikirim ke semua pelapor. Kalau gagal, status tetap tersimpan
  const hasil = await Promise.all(targets.map((t) => kirimWA(t.no_wa, susunPesan(t, status, info))));
  return { wa_terkirim: hasil.every(Boolean), jumlah_digabung: targets.length - 1 };
}

/* ═══ 1. DAFTAR LAPORAN: GET /api/admin/laporan?tahap=masuk|valid ═══ */
router.get(
  "/laporan",
  jalankan("Gagal memuat daftar laporan.", async (req, res) => {
    const { tahap } = req.query;
    let sql;
    let params;

    if (tahap === "masuk") {
      // menunggu validasi: hanya laporan induk, yang terlama di atas
      sql = `SELECT l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda, l.deskripsi,
                    l.prioritas, l.status_terkini, ${JUMLAH_SERUPA}
             ${DARI}
             WHERE l.id_laporan_induk IS NULL AND l.status_terkini = ?
             ORDER BY jumlah_serupa DESC, l.id_laporan`;
      params = [STATUS_AWAL];
    } else if (tahap === "valid") {
      // sudah divalidasi dan belum selesai: prioritas dulu, lalu laporan serupa terbanyak
      sql = `SELECT l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda, l.deskripsi,
                    l.prioritas, l.status_terkini, ${JUMLAH_SERUPA}
             ${DARI}
             WHERE l.id_laporan_induk IS NULL AND l.status_terkini NOT IN (?, ?, ?)
             ORDER BY FIELD(l.prioritas, ${PRIORITAS.map(() => "?").join(", ")}),
                      jumlah_serupa DESC, l.tanggal_validasi`;
      params = [STATUS_AWAL, STATUS_TOLAK, STATUS_SELESAI, ...PRIORITAS];
    } else {
      throw new Galat(400, "Parameter tahap harus 'masuk' atau 'valid'.");
    }

    const [baris] = await pool.execute(sql, params);
    res.json(baris);
  })
);

/* ═══ 2. DETAIL: GET /api/admin/laporan/:kode ═══ */
router.get(
  "/laporan/:kode",
  jalankan("Gagal memuat detail laporan.", async (req, res) => {
    const [hasil] = await pool.execute(
      `SELECT l.id_laporan, l.kode_unik, l.deskripsi, l.prioritas, l.status_terkini, l.tanggal_lapor,
              l.alasan_penolakan, r.lantai, r.ruang, k.kelompok, k.nama_kategori AS benda,
              p.nama, p.nip_nim, p.no_wa, ${JUMLAH_SERUPA}
       ${DARI}
       JOIN pelapor p ON p.id_pelapor = l.id_pelapor
       WHERE l.kode_unik = ?`,
      [req.params.kode]
    );
    if (!hasil.length) throw new Galat(404, "Laporan tidak ditemukan.");

    const { id_laporan, ...laporan } = hasil[0];
    const [foto] = await pool.execute("SELECT id_foto FROM foto_laporan WHERE id_laporan = ? ORDER BY id_foto", [
      id_laporan,
    ]);
    // frontend butuh URL; foto dilayani lewat endpoint di bawah (bukan folder publik)
    res.json({ ...laporan, foto: foto.map((f) => `/api/admin/foto/${f.id_foto}`) });
  })
);

/* ═══ 3. FOTO BUKTI: GET /api/admin/foto/:id ═══ */
router.get(
  "/foto/:id",
  jalankan("Gagal memuat foto.", async (req, res) => {
    const [baris] = await pool.execute("SELECT path_file FROM foto_laporan WHERE id_foto = ?", [req.params.id]);
    if (!baris.length) throw new Galat(404, "Foto tidak ditemukan.");

    const file = path.resolve(__dirname, baris[0].path_file);
    // jaga-jaga: file harus benar-benar ada di dalam folder uploads
    if (!file.startsWith(FOLDER_UPLOAD + path.sep)) throw new Galat(404, "Foto tidak ditemukan.");
    res.sendFile(file, (err) => {
      if (err && !res.headersSent) res.status(404).json({ pesan: "File foto tidak ada di server." });
    });
  })
);

/* ═══ 4. LAPORAN SERUPA: GET /api/admin/laporan/:kode/serupa ═══ */
router.get(
  "/laporan/:kode/serupa",
  jalankan("Gagal memuat laporan serupa.", async (req, res) => {
    const [cari] = await pool.execute("SELECT id_laporan, id_laporan_induk FROM laporan WHERE kode_unik = ?", [
      req.params.kode,
    ]);
    if (!cari.length) throw new Galat(404, "Laporan tidak ditemukan.");

    // kalau laporan ini sendiri anak, tampilkan induk + saudaranya
    const { id_laporan, id_laporan_induk } = cari[0];
    const akar = id_laporan_induk || id_laporan;

    const [baris] = await pool.execute(
      `SELECT l.kode_unik, r.lantai, r.ruang, l.deskripsi, l.status_terkini, l.tanggal_lapor
       ${DARI}
       WHERE (l.id_laporan_induk = ? OR l.id_laporan = ?) AND l.id_laporan <> ?
       ORDER BY l.tanggal_lapor`,
      [akar, akar, id_laporan]
    );
    res.json(baris);
  })
);

/* ═══ 5. VALIDASI: POST /api/admin/laporan/:kode/validasi ═══
   body: { keputusan: "terima"|"tolak", prioritas, alasan } */
router.post(
  "/laporan/:kode/validasi",
  jalankan("Gagal menyimpan validasi.", async (req, res) => {
    const { keputusan, prioritas } = req.body || {};
    const alasan = String((req.body || {}).alasan || "").trim();

    if (keputusan !== "terima" && keputusan !== "tolak") throw new Galat(400, "Keputusan tidak valid.");
    if (keputusan === "terima" && !PRIORITAS.includes(prioritas)) throw new Galat(400, "Pilih prioritas perbaikan.");
    if (keputusan === "tolak" && (!alasan || alasan.length > 500)) {
      throw new Galat(400, "Alasan penolakan wajib diisi (maks 500 karakter).");
    }

    const cek = (l) => {
      if (l.id_laporan_induk) throw new Galat(400, "Laporan ini tergabung ke laporan lain. Validasi lewat laporan utamanya.");
      if (l.status_terkini !== STATUS_AWAL) throw new Galat(409, "Laporan ini sudah pernah divalidasi.");
    };

    const hasil =
      keputusan === "terima"
        ? await ubahStatus({
            kode: req.params.kode,
            cek,
            status: STATUS_VALID,
            setSql: ", prioritas = ?, tanggal_validasi = NOW()",
            setParams: [prioritas],
            catatanRiwayat: `Prioritas ${prioritas}`,
            info: { prioritas },
          })
        : await ubahStatus({
            kode: req.params.kode,
            cek,
            status: STATUS_TOLAK,
            setSql: ", alasan_penolakan = ?",
            setParams: [alasan],
            catatanRiwayat: alasan,
            info: { alasan },
          });

    res.json(hasil);
  })
);

/* ═══ 6. UPDATE STATUS: POST /api/admin/laporan/:kode/status
   body: { status, catatan } ═══ */
router.post(
  "/laporan/:kode/status",
  jalankan("Gagal memperbarui status.", async (req, res) => {
    const { status } = req.body || {};
    const catatan = String((req.body || {}).catatan || "").trim() || null;

    if (!STATUS_UPDATE.includes(status)) throw new Galat(400, "Status tidak valid.");
    if (catatan && catatan.length > 500) throw new Galat(400, "Catatan maksimal 500 karakter.");

    const hasil = await ubahStatus({
      kode: req.params.kode,
      status,
      catatanRiwayat: catatan,
      info: { catatan },
      cek: (l) => {
        if (l.id_laporan_induk) throw new Galat(400, "Laporan ini tergabung ke laporan lain. Ubah lewat laporan utamanya.");
        if ([STATUS_AWAL, STATUS_TOLAK].includes(l.status_terkini)) throw new Galat(409, "Laporan ini belum divalidasi.");
        if (l.status_terkini === STATUS_SELESAI) throw new Galat(409, "Laporan ini sudah selesai.");
        if (l.status_terkini === status) throw new Galat(400, "Status tidak berubah.");
      },
    });

    res.json(hasil);
  })
);

/* ═══ 7. HAPUS: DELETE /api/admin/laporan/:kode ═══
   Kalau yang dihapus punya laporan serupa, laporan serupa tertua naik jadi laporan utama baru. */
router.delete(
  "/laporan/:kode",
  jalankan("Gagal menghapus laporan.", async (req, res) => {
    const conn = await pool.getConnection();
    let berkas = [];
    try {
      await conn.beginTransaction();

      const [cari] = await conn.execute("SELECT id_laporan FROM laporan WHERE kode_unik = ? FOR UPDATE", [
        req.params.kode,
      ]);
      if (!cari.length) throw new Galat(404, "Laporan tidak ditemukan.");
      const id = cari[0].id_laporan;

      // angkat anak tertua jadi induk baru, anak lain ikut ke dia
      const [anak] = await conn.execute(
        "SELECT id_laporan FROM laporan WHERE id_laporan_induk = ? ORDER BY id_laporan FOR UPDATE",
        [id]
      );
      if (anak.length) {
        const baru = anak[0].id_laporan;
        await conn.execute("UPDATE laporan SET id_laporan_induk = ? WHERE id_laporan_induk = ? AND id_laporan <> ?", [
          baru,
          id,
          baru,
        ]);
        await conn.execute("UPDATE laporan SET id_laporan_induk = NULL WHERE id_laporan = ?", [baru]);
      }

      const [foto] = await conn.execute("SELECT path_file FROM foto_laporan WHERE id_laporan = ?", [id]);
      berkas = foto.map((f) => f.path_file);

      await conn.execute("DELETE FROM foto_laporan WHERE id_laporan = ?", [id]);
      await conn.execute("DELETE FROM riwayat_status WHERE id_laporan = ?", [id]);
      await conn.execute("DELETE FROM laporan WHERE id_laporan = ?", [id]);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // file foto dihapus setelah database berhasil
    for (const p of berkas) {
      const file = path.resolve(__dirname, p);
      if (file.startsWith(FOLDER_UPLOAD + path.sep)) fs.unlink(file, () => {});
    }
    res.json({ pesan: "Laporan dihapus." });
  })
);

module.exports = router;
