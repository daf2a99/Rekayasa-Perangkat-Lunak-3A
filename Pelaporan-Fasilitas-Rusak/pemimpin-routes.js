/* ══════════════════════════════════════════════
   pemimpin-routes.js: semua endpoint khusus portal pemimpin
   Dipasang dari server.js lewat:  require("./pemimpin-routes")(app, pool);
   ══════════════════════════════════════════════ */
const express = require("express");
const session = require("express-session");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");

/* ── PENGELOMPOKAN STATUS UNTUK PIE CHART (ubah di sini kalau status laporan berubah) ── */
const KELOMPOK_SELESAI = ["Selesai"];
const KELOMPOK_DIKERJAKAN = ["Dalam Perbaikan", "Menunggu Sparepart"];
const KELOMPOK_MENUNGGU = ["Laporan Diterima", "Menunggu Penanganan"];
const STATUS_DITOLAK = "Ditolak"; // tidak ikut pie chart dan grafik lantai, karena bukan kerusakan yang valid

// filter periode: nilai dari dropdown -> jumlah bulan ke belakang (null = semua)
const PERIODE = { 1: 1, 3: 3, semua: null };

module.exports = function pasangRutePemimpin(app, pool) {
  const { PEMIMPIN_USERNAME, PEMIMPIN_PASSWORD, SESSION_SECRET } = process.env;
  if (!PEMIMPIN_USERNAME || !PEMIMPIN_PASSWORD || !SESSION_SECRET) {
    throw new Error("Isi PEMIMPIN_USERNAME, PEMIMPIN_PASSWORD, dan SESSION_SECRET di file .env dulu.");
  }

  // ini untuk membandingkan teks rahasia dengan aman (tidak bocor lewat selisih waktu)
  const samaPersis = (a, b) =>
    crypto.timingSafeEqual(
      crypto.createHash("sha256").update(String(a)).digest(),
      crypto.createHash("sha256").update(String(b)).digest()
    );

  /* ══════════ LOGIN, LOGOUT, SESI ══════════ */
  // ini untuk membaca JSON dan menyimpan sesi login pemimpin. Nama cookie BEDA dari admin,
  // jadi login admin tidak membuka portal pemimpin (dan sebaliknya)
  app.use(
    "/api/pemimpin",
    express.json(),
    session({
      name: "benerin.pem.sid",
      secret: SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        maxAge: 8 * 60 * 60 * 1000, // login berlaku 8 jam
        secure: process.env.NODE_ENV === "production",
      },
    })
  );

  // ini untuk membatasi percobaan login gagal: maksimal 5 kali per 15 menit
  const pembatasLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ pesan: "Terlalu banyak percobaan login. Coba lagi dalam 15 menit." }),
  });

  // ini untuk login pemimpin. Pesan salah sengaja satu saja (tidak membocorkan mana yang salah)
  app.post("/api/pemimpin/login", pembatasLogin, (req, res) => {
    const username = String((req.body && req.body.username) || "").trim();
    const password = String((req.body && req.body.password) || "");
    if (!username || !password) return res.status(400).json({ pesan: "Username dan password wajib diisi." });

    // dua-duanya selalu diperiksa, supaya waktu jawabnya sama
    const userBenar = samaPersis(username, PEMIMPIN_USERNAME);
    const passBenar = samaPersis(password, PEMIMPIN_PASSWORD);
    if (!userBenar || !passBenar) return res.status(401).json({ pesan: "Username atau password salah." });

    // sesi baru setiap login berhasil (mencegah pembajakan sesi lama)
    req.session.regenerate((err) => {
      if (err) return res.status(500).json({ pesan: "Gagal membuat sesi login." });
      req.session.pemimpin = true;
      res.json({ ok: true });
    });
  });

  // ini untuk logout: hapus sesi di server dan cookie di browser
  app.post("/api/pemimpin/logout", (req, res) => {
    req.session.destroy(() => {
      res.clearCookie("benerin.pem.sid");
      res.json({ ok: true });
    });
  });

  // ini untuk menjaga SEMUA endpoint pemimpin di bawahnya: tanpa sesi login = ditolak (401)
  app.use("/api/pemimpin", (req, res, next) => {
    if (req.session && req.session.pemimpin) return next();
    res.status(401).json({ pesan: "Silakan login terlebih dahulu." });
  });

  // ini untuk mengecek apakah sesi masih berlaku (dipakai halaman dasbor)
  app.get("/api/pemimpin/sesi", (req, res) => res.json({ ok: true }));

  /* ══════════ DASBOR ANALITIK ══════════ */
  // ini untuk semua data dasbor sekaligus, sesuai filter periode: ?periode=1 | 3 | semua
  // Yang dihitung hanya tiket induk (laporan serupa yang digabung dihitung satu kerusakan)
  app.get("/api/pemimpin/dasbor", async (req, res) => {
    try {
      const periode = String(req.query.periode || "1");
      if (!Object.prototype.hasOwnProperty.call(PERIODE, periode)) {
        return res.status(400).json({ pesan: "Periode tidak valid." });
      }
      // angka bulan berasal dari daftar PERIODE di atas (bukan dari pengguna), jadi aman dipasang langsung
      const bulan = PERIODE[periode];
      const syaratWaktu = bulan ? `AND l.tanggal_lapor >= DATE_SUB(NOW(), INTERVAL ${bulan} MONTH)` : "";

      const [laporan] = await pool.execute(
        `SELECT l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda,
                l.prioritas, l.status_terkini, l.tanggal_lapor
         FROM laporan l
         JOIN ruangan r ON r.id_lokasi = l.id_lokasi
         JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
         WHERE l.id_laporan_induk IS NULL ${syaratWaktu}
         ORDER BY l.tanggal_lapor DESC, l.id_laporan DESC`
      );

      // pie chart: tiga kelompok status
      const status = { selesai: 0, dikerjakan: 0, menunggu: 0, ditolak: 0 };
      // grafik lantai: jumlah laporan valid per lantai
      const perLokasi = new Map();
      for (const l of laporan) {
        const s = l.status_terkini;
        if (KELOMPOK_SELESAI.includes(s)) status.selesai++;
        else if (KELOMPOK_DIKERJAKAN.includes(s)) status.dikerjakan++;
        else if (KELOMPOK_MENUNGGU.includes(s)) status.menunggu++;
        else if (s === STATUS_DITOLAK) status.ditolak++;

        if (s !== STATUS_DITOLAK) {
          const label = `Lantai ${l.lantai}`;
          perLokasi.set(label, (perLokasi.get(label) || 0) + 1);
        }
      }
      const lokasi = [...perLokasi.entries()]
        .map(([label, jumlah]) => ({ label, jumlah }))
        .sort((a, b) => b.jumlah - a.jumlah || a.label.localeCompare(b.label))
        .slice(0, 5);

      // kepuasan pelapor: sebaran bintang 0,5 - 5 (10 kelompok, tiap 0,5). Kalau tabel rating belum dibuat, dianggap belum ada rating
      const sebaran = new Array(10).fill(0);
      let jumlahBintang = 0; // total semua bintang, untuk rata-rata
      try {
        const [baris] = await pool.execute(
          `SELECT g.bintang, COUNT(*) AS jumlah
           FROM rating g JOIN laporan l ON l.id_laporan = g.id_laporan
           WHERE 1 = 1 ${syaratWaktu}
           GROUP BY g.bintang`
        );
        baris.forEach((b) => {
          const nilai = Number(b.bintang); // DECIMAL dari MySQL datang sebagai teks
          const urutan = Math.round(nilai * 2) - 1; // 0.5 -> 0, 1 -> 1, ... 5 -> 9
          if (urutan >= 0 && urutan <= 9) {
            sebaran[urutan] = Number(b.jumlah);
            jumlahBintang += nilai * Number(b.jumlah);
          }
        });
      } catch (err) {
        if (err.code !== "ER_NO_SUCH_TABLE") throw err;
      }
      const totalRating = sebaran.reduce((a, b) => a + b, 0);
      const rata = totalRating ? jumlahBintang / totalRating : null;

      res.json({
        periode,
        status,
        lokasi,
        rating: { rata, total: totalRating, sebaran },
        laporan,
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ pesan: "Gagal memuat data dasbor." });
    }
  });

  // ini untuk riwayat perubahan status dan laporan yang dihapus (maks 30, terbaru di atas), sama seperti riwayat admin.
  // Baris awal "Laporan Diterima" dilewati karena dibuat otomatis saat pelapor mengirim.
  app.get("/api/pemimpin/riwayat", async (req, res) => {
    try {
      const [baris] = await pool.execute(
        `SELECT * FROM (
           SELECT rs.status, rs.catatan, rs.waktu_update, rs.id_riwayat AS urut,
                  l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda
           FROM riwayat_status rs
           JOIN laporan l ON l.id_laporan = rs.id_laporan
           JOIN ruangan r ON r.id_lokasi = l.id_lokasi
           JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
           WHERE l.id_laporan_induk IS NULL AND rs.status <> 'Laporan Diterima'
           UNION ALL
           SELECT 'Dihapus' AS status,
                  CONCAT(h.alasan, IF(h.jumlah_tergabung > 0,
                         CONCAT(' (beserta ', h.jumlah_tergabung, ' laporan serupa yang tergabung)'), '')) AS catatan,
                  h.waktu_hapus AS waktu_update, h.id_hapus AS urut,
                  h.kode_unik, h.lantai, h.ruang, h.benda
           FROM riwayat_hapus h
         ) x
         ORDER BY waktu_update DESC, urut DESC
         LIMIT 30`
      );
      res.json(baris);
    } catch (err) {
      console.error(err);
      res.status(500).json({ pesan: "Gagal memuat riwayat." });
    }
  });
};