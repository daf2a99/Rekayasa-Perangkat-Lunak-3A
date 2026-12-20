/* ══════════════════════════════════════════════
   admin-routes.js: semua endpoint khusus portal admin
   Dipasang dari server.js lewat:  require("./admin-routes")(app, pool);
   ══════════════════════════════════════════════ */
const express = require("express");
const cookieSession = require("cookie-session");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const kirimNotifWA = require("./notifikasi-wa");
const { hapusFoto, lokasiFoto } = require("./penyimpanan-foto");

/* ── DAFTAR NILAI YANG BOLEH (ubah di sini kalau laporan lu berubah) ── */
const STATUS_AWAL = "Laporan Diterima"; // laporan baru, menunggu verifikasi
const STATUS_DITERIMA = "Menunggu Penanganan"; // setelah admin menerima
const STATUS_DITOLAK = "Ditolak";
const STATUS_SELESAI = "Selesai";
const STATUS_UPDATE = ["Menunggu Penanganan", "Dalam Perbaikan", "Menunggu Sparepart", "Selesai"];
const PRIORITAS = ["Kritis", "Tinggi", "Normal"];
// tenggat penanganan (jam) sesuai FR-06: Kritis 2 jam, Tinggi 1x24 jam, Normal maksimal 7 hari
const SLA_JAM = { Kritis: 2, Tinggi: 24, Normal: 7 * 24 };

const MASA_LOGIN = 8 * 60 * 60 * 1000; // login berlaku 8 jam

module.exports = function pasangRuteAdmin(app, pool) {
  const { ADMIN_USERNAME, ADMIN_PASSWORD, SESSION_SECRET } = process.env;
  if (!ADMIN_USERNAME || !ADMIN_PASSWORD || !SESSION_SECRET) {
    throw new Error("Isi ADMIN_USERNAME, ADMIN_PASSWORD, dan SESSION_SECRET di file .env dulu.");
  }

  /* ── FUNGSI BANTU ── */
  // ini untuk error yang sengaja dilempar (misal "laporan tidak ditemukan") dengan kode HTTP-nya
  class Galat extends Error {
    constructor(status, pesan) {
      super(pesan);
      this.status = status;
    }
  }

  // ini untuk membungkus tiap endpoint: error apa pun otomatis jadi jawaban JSON, server tidak mati
  const bungkus = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      if (err instanceof Galat) return res.status(err.status).json({ pesan: err.message });
      console.error(err);
      res.status(500).json({ pesan: "Terjadi kesalahan di server." });
    });

  // ini untuk menjalankan beberapa query sebagai satu paket: berhasil semua atau batal semua
  async function transaksi(fn) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const hasil = await fn(conn);
      await conn.commit();
      return hasil;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  // ini untuk membandingkan teks rahasia dengan aman (tidak bocor lewat selisih waktu)
  const samaPersis = (a, b) =>
    crypto.timingSafeEqual(
      crypto.createHash("sha256").update(String(a)).digest(),
      crypto.createHash("sha256").update(String(b)).digest()
    );

  // ini untuk menghitung tenggat dari tanggal validasi + SLA prioritasnya
  function hitungTenggat(prioritas, tanggalValidasi) {
    if (!SLA_JAM[prioritas] || !tanggalValidasi) return null;
    return new Date(new Date(tanggalValidasi).getTime() + SLA_JAM[prioritas] * 3600 * 1000);
  }

  // ini untuk mengambil tiket INDUK berdasarkan kode (dikunci supaya tidak diproses dua kali bersamaan)
  async function ambilTiket(conn, kode) {
    const [baris] = await conn.execute(
      "SELECT id_laporan, kode_unik, status_terkini, id_laporan_induk FROM laporan WHERE kode_unik = ? FOR UPDATE",
      [kode]
    );
    if (baris.length === 0) throw new Galat(404, "Laporan tidak ditemukan.");
    if (baris[0].id_laporan_induk !== null)
      throw new Galat(400, "Ini laporan yang tergabung. Proses lewat laporan utamanya.");
    return baris[0];
  }

  // ini untuk mencatat satu baris riwayat untuk tiket induk DAN semua laporan yang tergabung
  const catatRiwayat = (conn, idInduk, status, catatan) =>
    conn.execute(
      `INSERT INTO riwayat_status (id_laporan, status, catatan)
       SELECT id_laporan, ?, ? FROM laporan WHERE id_laporan = ? OR id_laporan_induk = ?`,
      [status, catatan, idInduk, idInduk]
    );

  // ini untuk mengambil nomor WhatsApp semua pelapor di tiket (induk + yang tergabung)
  async function ambilPenerima(conn, idInduk) {
    const [baris] = await conn.execute(
      `SELECT l.kode_unik, p.no_wa
       FROM laporan l JOIN pelapor p ON p.id_pelapor = l.id_pelapor
       WHERE l.id_laporan = ? OR l.id_laporan_induk = ?`,
      [idInduk, idInduk]
    );
    return baris;
  }

  // ini untuk mengirim WhatsApp ke semua penerima. Dipanggil SETELAH data tersimpan; gagal kirim tidak membatalkan apa pun.
  // Hasilnya ditunggu supaya admin tahu kalau ada yang gagal: { total, gagal }
  async function beritahuPelapor(penerima, status, catatan) {
    const hasil = await Promise.all(
      penerima.map((p) =>
        kirimNotifWA({
          no_wa: p.no_wa,
          kode_unik: p.kode_unik,
          status,
          catatan,
          perluRating: status === STATUS_SELESAI,
        }).catch((err) => {
          console.error("Gagal kirim WhatsApp ke", p.kode_unik, err.message);
          return false;
        })
      )
    );
    return { total: hasil.length, gagal: hasil.filter((ok) => !ok).length };
  }

  // potongan SQL yang dipakai berulang untuk daftar tabel
  const SELECT_DAFTAR = `
    SELECT l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda, l.deskripsi,
           l.status_terkini, l.prioritas, l.tanggal_lapor, l.tanggal_validasi,
           (SELECT COUNT(*) FROM laporan s WHERE s.id_laporan_induk = l.id_laporan) AS jumlah_serupa
    FROM laporan l
    JOIN ruangan r ON r.id_lokasi = l.id_lokasi
    JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori`;

  /* ══════════ LOGIN, LOGOUT, SESI ══════════ */
  // ini untuk membaca JSON dari browser dan menyimpan sesi login khusus alamat /api/admin.
  // Sesi disimpan di dalam cookie yang ditandatangani SESSION_SECRET (bukan di memori server),
  // supaya tetap jalan di Vercel yang servernya bisa berganti-ganti.
  app.use(
    "/api/admin",
    express.json(),
    cookieSession({
      name: "benerin.sid",
      keys: [SESSION_SECRET],
      httpOnly: true, // tidak bisa dibaca JavaScript di browser
      sameSite: "lax", // tidak ikut terkirim dari situs lain
      maxAge: MASA_LOGIN,
      secure: process.env.NODE_ENV === "production",
    })
  );

  // ini untuk membatasi percobaan login gagal: maksimal 5 kali per 15 menit (UC-04 alternatif A5)
  const pembatasLogin = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ pesan: "Terlalu banyak percobaan login. Coba lagi dalam 15 menit." }),
  });

  // ini untuk login: cek username dan password portal admin (UC-04), lalu buat sesi
  app.post("/api/admin/login", pembatasLogin, (req, res) => {
    const username = String((req.body && req.body.username) || "").trim();
    const password = String((req.body && req.body.password) || "");

    if (!username) return res.status(400).json({ pesan: "Username belum diisi." });
    if (!password) return res.status(400).json({ pesan: "Password belum diisi." });
    if (!samaPersis(username, ADMIN_USERNAME)) return res.status(401).json({ pesan: "Username salah." });
    if (!samaPersis(password, ADMIN_PASSWORD)) return res.status(401).json({ pesan: "Password salah." });

    // sesi baru setiap login berhasil (menimpa sesi lama), lengkap dengan batas waktunya
    req.session = { admin: true, exp: Date.now() + MASA_LOGIN };
    res.json({ ok: true });
  });

  // ini untuk logout: hapus sesi di server dan cookie di browser
  app.post("/api/admin/logout", (req, res) => {
    req.session = null; // cookie sesi dihapus
    res.json({ ok: true });
  });

  // ini untuk menjaga SEMUA endpoint admin di bawahnya: tanpa sesi login = ditolak (401)
  app.use("/api/admin", (req, res, next) => {
    if (req.session && req.session.admin && req.session.exp > Date.now()) return next();
    res.status(401).json({ pesan: "Silakan login terlebih dahulu." });
  });

  /* ══════════ DAFTAR TABEL ══════════ */
  // ini untuk tabel 1: laporan menunggu verifikasi (tiket induk saja, yang tertua di atas)
  app.get(
    "/api/admin/laporan/menunggu",
    bungkus(async (req, res) => {
      const [baris] = await pool.execute(
        `${SELECT_DAFTAR}
         WHERE l.id_laporan_induk IS NULL AND l.status_terkini = ?
         ORDER BY l.tanggal_lapor ASC, l.id_laporan ASC`,
        [STATUS_AWAL]
      );
      res.json(baris);
    })
  );

  // ini untuk tabel 2: laporan terverifikasi yang masih dikerjakan, urut prioritas lalu laporan serupa terbanyak
  app.get(
    "/api/admin/laporan/valid",
    bungkus(async (req, res) => {
      const [baris] = await pool.execute(
        `${SELECT_DAFTAR}
         WHERE l.id_laporan_induk IS NULL AND l.status_terkini NOT IN (?, ?, ?)
         ORDER BY FIELD(l.prioritas, 'Normal', 'Tinggi', 'Kritis') DESC,
                  jumlah_serupa DESC, l.tanggal_validasi ASC`,
        [STATUS_AWAL, STATUS_DITOLAK, STATUS_SELESAI]
      );
      res.json(baris);
    })
  );

  /* ══════════ RIWAYAT ══════════ */
  // ini untuk halaman riwayat admin: 30 perubahan terbaru, termasuk laporan yang dihapus (tiket induk saja,
  // karena riwayat laporan serupa hanya salinan dari induknya). Baris awal "Laporan Diterima"
  // dibuat otomatis saat pelapor mengirim, bukan tindakan admin, jadi tidak ditampilkan.
  app.get(
    "/api/admin/riwayat",
    bungkus(async (req, res) => {
      const [baris] = await pool.execute(
        `SELECT * FROM (
           SELECT rs.status, rs.catatan, rs.waktu_update, rs.id_riwayat AS urut,
                  l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda
           FROM riwayat_status rs
           JOIN laporan l ON l.id_laporan = rs.id_laporan
           JOIN ruangan r ON r.id_lokasi = l.id_lokasi
           JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
           WHERE l.id_laporan_induk IS NULL AND rs.status <> ?
           UNION ALL
           SELECT 'Dihapus' AS status,
                  CONCAT(h.alasan, IF(h.jumlah_tergabung > 0,
                         CONCAT(' (beserta ', h.jumlah_tergabung, ' laporan serupa yang tergabung)'), '')) AS catatan,
                  h.waktu_hapus AS waktu_update, h.id_hapus AS urut,
                  h.kode_unik, h.lantai, h.ruang, h.benda
           FROM riwayat_hapus h
         ) x
         ORDER BY waktu_update DESC, urut DESC
         LIMIT 30`,
        [STATUS_AWAL]
      );
      res.json(baris);
    })
  );

  /* ══════════ DETAIL ══════════ */
  // ini untuk detail satu laporan: info, identitas pelapor, foto, dan riwayat
  app.get(
    "/api/admin/laporan/:kode",
    bungkus(async (req, res) => {
      const [hasil] = await pool.execute(
        `SELECT l.id_laporan, l.kode_unik, l.deskripsi, l.status_terkini, l.prioritas,
                l.tanggal_lapor, l.tanggal_validasi, l.alasan_penolakan,
                r.lantai, r.ruang, k.kelompok, k.nama_kategori AS benda,
                p.nama, p.nip_nim, p.no_wa,
                i.kode_unik AS kode_induk,
                (SELECT COUNT(*) FROM laporan s WHERE s.id_laporan_induk = l.id_laporan) AS jumlah_serupa
         FROM laporan l
         JOIN ruangan r ON r.id_lokasi = l.id_lokasi
         JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
         JOIN pelapor p ON p.id_pelapor = l.id_pelapor
         LEFT JOIN laporan i ON i.id_laporan = l.id_laporan_induk
         WHERE l.kode_unik = ?`,
        [req.params.kode]
      );
      if (hasil.length === 0) throw new Galat(404, "Laporan tidak ditemukan.");

      const { id_laporan, nama, nip_nim, no_wa, ...laporan } = hasil[0];
      const [foto] = await pool.execute(
        "SELECT id_foto FROM foto_laporan WHERE id_laporan = ? ORDER BY id_foto", [id_laporan]);
      const [riwayat] = await pool.execute(
        `SELECT status, catatan, waktu_update FROM riwayat_status
         WHERE id_laporan = ? ORDER BY waktu_update, id_riwayat`, [id_laporan]);

      res.json({
        ...laporan,
        tenggat: hitungTenggat(laporan.prioritas, laporan.tanggal_validasi),
        pelapor: { nama, nip_nim, no_wa },
        foto: foto.map((f) => f.id_foto),
        riwayat,
      });
    })
  );

  // ini untuk daftar laporan yang tergabung ke satu tiket (pop-up "laporan serupa")
  app.get(
    "/api/admin/laporan/:kode/serupa",
    bungkus(async (req, res) => {
      const [baris] = await pool.execute(
        `SELECT s.kode_unik, r.lantai, r.ruang, s.deskripsi, s.tanggal_lapor, s.skor_kemiripan
         FROM laporan s
         JOIN laporan l ON l.id_laporan = s.id_laporan_induk
         JOIN ruangan r ON r.id_lokasi = s.id_lokasi
         WHERE l.kode_unik = ?
         ORDER BY s.tanggal_lapor`,
        [req.params.kode]
      );
      res.json(baris);
    })
  );

  // ini untuk menampilkan foto bukti. Foto tidak terbuka untuk umum, jadi lewat sini (wajib login).
  // Foto di folder uploads/ dikirim langsung; foto di Cloudinary diarahkan ke URL bertanda tangan.
  app.get(
    "/api/admin/foto/:id",
    bungkus(async (req, res) => {
      const [baris] = await pool.execute("SELECT path_file FROM foto_laporan WHERE id_foto = ?", [
        req.params.id,
      ]);
      if (baris.length === 0) throw new Galat(404, "Foto tidak ditemukan.");

      const lokasi = lokasiFoto(baris[0].path_file);
      if (!lokasi) throw new Galat(404, "Foto tidak ditemukan.");

      if (lokasi.url) {
        res.set("Cache-Control", "private, max-age=300");
        return res.redirect(lokasi.url);
      }
      res.sendFile(lokasi.lokal, { headers: { "Cache-Control": "private, max-age=3600" } }, (err) => {
        if (err && !res.headersSent) res.status(404).json({ pesan: "Foto tidak ditemukan." });
      });
    })
  );

  /* ══════════ AKSI: VERIFIKASI, UPDATE STATUS, HAPUS ══════════ */
  // ini untuk verifikasi (FR-12): terima + prioritas, atau tolak + alasan
  app.post(
    "/api/admin/laporan/:kode/verifikasi",
    bungkus(async (req, res) => {
      const { keputusan, prioritas } = req.body || {};
      const alasan = String((req.body && req.body.alasan) || "").trim();

      if (keputusan !== "terima" && keputusan !== "tolak")
        throw new Galat(400, "Pilih terima atau tolak.");
      if (keputusan === "terima" && !PRIORITAS.includes(prioritas))
        throw new Galat(400, "Pilih tingkat prioritas.");
      if (keputusan === "tolak" && (alasan.length < 10 || alasan.length > 500))
        throw new Galat(400, "Alasan penolakan harus 10-500 karakter.");

      const hasil = await transaksi(async (conn) => {
        const tiket = await ambilTiket(conn, req.params.kode);
        if (tiket.status_terkini !== STATUS_AWAL)
          throw new Galat(409, "Laporan ini sudah diverifikasi sebelumnya.");

        const terima = keputusan === "terima";
        const status = terima ? STATUS_DITERIMA : STATUS_DITOLAK;
        const catatan = terima ? "Laporan telah diverifikasi dan akan segera ditangani." : alasan;

        // tiket induk dan semua laporan yang tergabung ikut berubah
        await conn.execute(
          `UPDATE laporan
           SET status_terkini = ?, prioritas = ?, alasan_penolakan = ?, tanggal_validasi = NOW()
           WHERE id_laporan = ? OR id_laporan_induk = ?`,
          [status, terima ? prioritas : null, terima ? null : alasan, tiket.id_laporan, tiket.id_laporan]
        );
        await catatRiwayat(conn, tiket.id_laporan, status, catatan);
        return { status, catatan, penerima: await ambilPenerima(conn, tiket.id_laporan) };
      });

      const wa = await beritahuPelapor(hasil.penerima, hasil.status, hasil.catatan);
      res.json({ ok: true, status: hasil.status, wa_total: wa.total, wa_gagal: wa.gagal });
    })
  );

  // ini untuk mengubah status laporan yang sudah terverifikasi (FR-05, UC-07)
  app.post(
    "/api/admin/laporan/:kode/status",
    bungkus(async (req, res) => {
      const status = String((req.body && req.body.status) || "");
      const catatan = String((req.body && req.body.catatan) || "").trim();

      if (!STATUS_UPDATE.includes(status)) throw new Galat(400, "Status tidak valid.");
      if (catatan.length > 300) throw new Galat(400, "Catatan maksimal 300 karakter.");

      const hasil = await transaksi(async (conn) => {
        const tiket = await ambilTiket(conn, req.params.kode);
        if ([STATUS_AWAL, STATUS_DITOLAK, STATUS_SELESAI].includes(tiket.status_terkini))
          throw new Galat(409, "Status laporan ini tidak bisa diubah dari sini.");
        if (tiket.status_terkini === status) throw new Galat(400, "Status tidak berubah.");

        await conn.execute(
          "UPDATE laporan SET status_terkini = ? WHERE id_laporan = ? OR id_laporan_induk = ?",
          [status, tiket.id_laporan, tiket.id_laporan]
        );
        await catatRiwayat(conn, tiket.id_laporan, status, catatan || null);
        return { penerima: await ambilPenerima(conn, tiket.id_laporan) };
      });

      const wa = await beritahuPelapor(hasil.penerima, status, catatan || null);
      res.json({ ok: true, status, wa_total: wa.total, wa_gagal: wa.gagal });
    })
  );

  // ini untuk memisahkan laporan yang salah digabung. Laporan menjadi tiket sendiri dan kembali ke
  // status awal (menunggu validasi), karena sebelumnya statusnya hanya mengikuti laporan utama
  app.post(
    "/api/admin/laporan/:kode/pisahkan",
    bungkus(async (req, res) => {
      const hasil = await transaksi(async (conn) => {
        const [baris] = await conn.execute(
          `SELECT l.id_laporan, l.kode_unik, l.id_laporan_induk, i.kode_unik AS kode_induk
           FROM laporan l LEFT JOIN laporan i ON i.id_laporan = l.id_laporan_induk
           WHERE l.kode_unik = ? FOR UPDATE`,
          [req.params.kode]
        );
        if (baris.length === 0) throw new Galat(404, "Laporan tidak ditemukan.");
        const lap = baris[0];
        if (lap.id_laporan_induk === null) throw new Galat(400, "Laporan ini tidak tergabung ke laporan lain.");

        await conn.execute(
          `UPDATE laporan
           SET id_laporan_induk = NULL, skor_kemiripan = NULL,
               status_terkini = ?, prioritas = NULL, tanggal_validasi = NULL
           WHERE id_laporan = ?`,
          [STATUS_AWAL, lap.id_laporan]
        );
        const catatan = `Dipisahkan dari laporan ${lap.kode_induk}. Laporan ini akan diverifikasi tersendiri.`;
        await conn.execute(
          "INSERT INTO riwayat_status (id_laporan, status, catatan) VALUES (?, ?, ?)",
          [lap.id_laporan, STATUS_AWAL, catatan]
        );
        const [penerima] = await conn.execute(
          `SELECT l.kode_unik, p.no_wa FROM laporan l JOIN pelapor p ON p.id_pelapor = l.id_pelapor
           WHERE l.id_laporan = ?`,
          [lap.id_laporan]
        );
        return { penerima, catatan };
      });

      const wa = await beritahuPelapor(hasil.penerima, STATUS_AWAL, hasil.catatan);
      res.json({ ok: true, wa_total: wa.total, wa_gagal: wa.gagal });
    })
  );

  // ini untuk menghapus laporan beserta laporan yang tergabung, riwayat, dan fotonya.
  // Alasan wajib diisi dan dicatat di tabel riwayat_hapus (tampil di riwayat admin dan pemimpin)
  app.delete(
    "/api/admin/laporan/:kode",
    bungkus(async (req, res) => {
      const alasan = String((req.body && req.body.alasan) || "").trim();
      if (alasan.length < 10 || alasan.length > 300)
        throw new Galat(400, "Alasan penghapusan harus 10-300 karakter.");

      const pathFoto = await transaksi(async (conn) => {
        const tiket = await ambilTiket(conn, req.params.kode);
        const id = tiket.id_laporan;

        // simpan salinan data laporan, karena barisnya sendiri sebentar lagi hilang
        const [info] = await conn.execute(
          `SELECT r.lantai, r.ruang, k.nama_kategori AS benda,
                  (SELECT COUNT(*) FROM laporan s WHERE s.id_laporan_induk = l.id_laporan) AS tergabung
           FROM laporan l
           JOIN ruangan r ON r.id_lokasi = l.id_lokasi
           JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
           WHERE l.id_laporan = ?`,
          [id]
        );
        await conn.execute(
          `INSERT INTO riwayat_hapus (kode_unik, lantai, ruang, benda, alasan, jumlah_tergabung)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [tiket.kode_unik, info[0].lantai, info[0].ruang, info[0].benda, alasan, info[0].tergabung]
        );

        const [foto] = await conn.execute(
          `SELECT f.path_file FROM foto_laporan f
           JOIN laporan l ON l.id_laporan = f.id_laporan
           WHERE l.id_laporan = ? OR l.id_laporan_induk = ?`,
          [id, id]
        );
        // urutan penting: anak-anak (riwayat, foto) dulu, baru laporannya; laporan tergabung sebelum induknya
        await conn.execute(
          `DELETE FROM riwayat_status WHERE id_laporan IN
             (SELECT id_laporan FROM laporan WHERE id_laporan = ? OR id_laporan_induk = ?)`,
          [id, id]
        );
        await conn.execute(
          `DELETE FROM foto_laporan WHERE id_laporan IN
             (SELECT id_laporan FROM laporan WHERE id_laporan = ? OR id_laporan_induk = ?)`,
          [id, id]
        );
        await conn.execute("DELETE FROM laporan WHERE id_laporan_induk = ?", [id]);
        await conn.execute("DELETE FROM laporan WHERE id_laporan = ?", [id]);
        return foto.map((f) => f.path_file);
      });

      // file foto dihapus setelah database berhasil (kalau gagal hapus file, tidak jadi masalah).
      // Ditunggu dulu sebelum menjawab, karena di Vercel proses bisa berhenti begitu jawaban terkirim.
      await Promise.all(pathFoto.map((p) => hapusFoto(p)));
      res.json({ ok: true });
    })
  );
};