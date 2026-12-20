require("dotenv").config();
const express = require("express");
const path = require("path");
const multer = require("multer");
const pool = require("./db");
const { simpanFoto, hapusFoto } = require("./penyimpanan-foto");
const { cariIndukSerupa } = require("./deteksi-serupa");

const app = express();

// Di belakang proxy HTTPS (Vercel), supaya cookie secure dan rate limit membaca IP asli pengunjung
if (process.env.VERCEL || process.env.TRUST_PROXY) {
  app.set("trust proxy", Number(process.env.TRUST_PROXY) || 1);
}

// Hanya isi folder public/ yang bisa dibuka dari browser
// (di Vercel baris ini diabaikan, file di public/ dilayani langsung oleh Vercel)
app.use(express.static(path.join(__dirname, "public")));

// Alamat utama diarahkan ke halaman landing
app.get("/", (req, res) => res.redirect("/landing/landing.html"));

// Penyimpanan foto bukti (folder uploads/ atau Cloudinary) diatur di penyimpanan-foto.js

// Multer: terima foto di memori dulu. Maks 3 foto @5 MB, hanya JPG/PNG
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 3 },
  fileFilter: (req, file, cb) =>
    ["image/jpeg", "image/png"].includes(file.mimetype)
      ? cb(null, true)
      : cb(new Error("FORMAT_FOTO")),
});

// Kolom wajib: name di form -> label yang tampil ke pelapor
const WAJIB = {
  nama: "Nama Lengkap",
  nip_nim: "NIM/NIP",
  no_wa: "Nomor WhatsApp",
  id_kategori: "Nama Barang",
  id_lokasi: "Ruang",
  deskripsi: "Deskripsi Kerusakan",
};

/* ── 1. Daftar kategori untuk dropdown ── */
app.get("/api/kategori", async (req, res) => {
  try {
    const [baris] = await pool.execute(
      `SELECT id_kategori, kelompok, nama_kategori
       FROM kategori_fasilitas
       ORDER BY (kelompok = 'Lainnya'), kelompok, nama_kategori`);
    res.json(baris);
  } catch (err) {
    console.error(err);
    res.status(500).json({ pesan: "Gagal memuat kategori." });
  }
});

/* ── 2. Daftar lokasi untuk dropdown ── */
app.get("/api/lokasi", async (req, res) => {
  try {
    const [baris] = await pool.execute(
      `SELECT id_lokasi, lantai, ruang
       FROM ruangan
       ORDER BY lantai, (ruang = 'Lainnya'), ruang`);
    res.json(baris);
  } catch (err) {
    console.error(err);
    res.status(500).json({ pesan: "Gagal memuat lokasi." });
  }
});

/* ── 3. Simpan laporan baru ── */
app.post("/api/laporan", (req, res) => {
  upload.array("foto", 3)(req, res, async (errUpload) => {
    // Error dari multer: format salah, terlalu besar, terlalu banyak
    if (errUpload) {
      const pesan =
        errUpload.message === "FORMAT_FOTO"
          ? "Foto harus berformat JPG atau PNG."
          : "Foto terlalu besar (maks 5 MB) atau lebih dari 3 file.";
      return res.status(400).json({ pesan });
    }

    const foto = req.files || [];

    // a. Cek kolom yang kosong, lalu sebutkan satu per satu
    const kurang = Object.keys(WAJIB)
      .filter((k) => !req.body[k] || !String(req.body[k]).trim())
      .map((k) => WAJIB[k]);
    if (foto.length === 0) kurang.push("Foto Bukti");

    if (kurang.length > 0) {
      console.log("DATA DITERIMA:", req.body); // bantu debugging, lihat di terminal
      return res.status(400).json({ pesan: "Data belum lengkap: " + kurang.join(", ") + "." });
    }

    // b. Rapikan isian (name di form: nip_nim dan no_wa)
    const nama = req.body.nama.trim();
    const nip_nim = req.body.nip_nim.trim();
    const deskripsi = req.body.deskripsi.trim();
    const { id_kategori, id_lokasi } = req.body;
    const wa = req.body.no_wa.replace(/[\s-]/g, "");

    // c. Cek format dan panjang
    if (nama.length < 3 || nama.length > 100) {
      return res.status(400).json({ pesan: "Nama harus 3-100 karakter." });
    }
    if (nip_nim.length < 5 || nip_nim.length > 30) {
      return res.status(400).json({ pesan: "NIM/NIP harus 5-30 karakter." });
    }
    if (!/^(\+62|62|0)8\d{8,12}$/.test(wa)) {
      return res.status(400).json({ pesan: "Format nomor WhatsApp tidak sesuai." });
    }
    if (deskripsi.length < 10 || deskripsi.length > 1000) {
      return res.status(400).json({ pesan: "Deskripsi harus 10-1000 karakter." });
    }

    // d. Kompres foto lalu simpan (folder uploads/ atau Cloudinary, lihat penyimpanan-foto.js)
    const tersimpan = [];
    const hapusFile = () => Promise.all(tersimpan.map((t) => hapusFoto(t.path)));
    try {
      for (const f of foto) {
        tersimpan.push(await simpanFoto(f.buffer));
      }
    } catch (e) {
      await hapusFile();
      if (e.kode === "FOTO_RUSAK") {
        return res.status(400).json({ pesan: "File foto tidak bisa dibaca." });
      }
      console.error(e);
      return res.status(500).json({ pesan: "Gagal menyimpan foto." });
    }

    // e. Simpan ke database dalam satu transaksi (berhasil semua atau batal semua)
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // pelapor: pakai yang sudah ada (cek NIM/NIP) atau buat baru
      // (nama kolom di database: nip_nim dan no_wa)
      const [cari] = await conn.execute(
        "SELECT id_pelapor FROM pelapor WHERE nip_nim = ?", [nip_nim]);
      let idPelapor;
      if (cari.length) {
        idPelapor = cari[0].id_pelapor;
        await conn.execute(
          "UPDATE pelapor SET nama = ?, no_wa = ? WHERE id_pelapor = ?",
          [nama, wa, idPelapor]);
      } else {
        const [baru] = await conn.execute(
          "INSERT INTO pelapor (nama, nip_nim, no_wa) VALUES (?, ?, ?)",
          [nama, nip_nim, wa]);
        idPelapor = baru.insertId;
      }

      // cari laporan serupa (ruangan dan benda sama, deskripsi mirip). Kalau ketemu, laporan ini
      // digabung ke laporan awal tersebut. Kalau pencarian error, laporan tetap disimpan biasa.
      let serupa = null;
      try {
        serupa = await cariIndukSerupa(conn, { id_kategori, id_lokasi, deskripsi });
      } catch (e) {
        console.error("Deteksi laporan serupa gagal:", e.message);
      }
      const induk = serupa ? serupa.induk : null;

      // laporan. Kalau digabung, status, prioritas, dan tanggal validasi ikut laporan awalnya
      const [lap] = await conn.execute(
        `INSERT INTO laporan (id_pelapor, id_kategori, id_lokasi, deskripsi,
                              id_laporan_induk, skor_kemiripan, status_terkini, prioritas, tanggal_validasi)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          idPelapor, id_kategori, id_lokasi, deskripsi,
          induk ? induk.id_laporan : null,
          induk ? serupa.skor : null,
          induk ? induk.status_terkini : "Laporan Diterima",
          induk ? induk.prioritas : null,
          induk ? induk.tanggal_validasi : null,
        ]);
      const idLaporan = lap.insertId;

      // kode unik dari id, contoh: FST-R-001
      const kode = "FST-R-" + String(idLaporan).padStart(3, "0");
      await conn.execute(
        "UPDATE laporan SET kode_unik = ? WHERE id_laporan = ?", [kode, idLaporan]);

      // foto
      for (const t of tersimpan) {
        await conn.execute(
          "INSERT INTO foto_laporan (id_laporan, path_file, ukuran_kb) VALUES (?, ?, ?)",
          [idLaporan, t.path, t.kb]);
      }

      // riwayat status pertama
      await conn.execute(
        "INSERT INTO riwayat_status (id_laporan, status, catatan) VALUES (?, 'Laporan Diterima', ?)",
        [idLaporan, induk ? `Digabung dengan laporan serupa ${induk.kode_unik}.` : null]);
      // kalau laporan awalnya sudah diproses, status terbarunya dicatat juga di riwayat laporan ini
      if (induk && induk.status_terkini !== "Laporan Diterima") {
        await conn.execute(
          "INSERT INTO riwayat_status (id_laporan, status, catatan) VALUES (?, ?, ?)",
          [idLaporan, induk.status_terkini, `Mengikuti status laporan ${induk.kode_unik}.`]);
      }

      await conn.commit();
      res.status(201).json({
        kode_unik: kode,
        digabung: Boolean(induk),
        kode_induk: induk ? induk.kode_unik : null,
      });
    } catch (err) {
      await conn.rollback();
      await hapusFile();
      console.error(err);
      if (err.code === "ER_NO_REFERENCED_ROW_2") {
        return res.status(400).json({ pesan: "Kategori atau lokasi tidak valid." });
      }
      res.status(500).json({ pesan: "Gagal menyimpan laporan." });
    } finally {
      conn.release();
    }
  });
});

/* ── 4. Daftar semua laporan (untuk tabel di halaman riwayat) ──
   Sengaja TIDAK mengirim nama, nip_nim, atau no_wa pelapor. */
app.get("/api/laporan", async (req, res) => {
  try {
    const [baris] = await pool.execute(
      `SELECT l.kode_unik, r.lantai, r.ruang, k.nama_kategori AS benda,
              l.deskripsi, l.status_terkini
       FROM laporan l
       JOIN ruangan r ON r.id_lokasi = l.id_lokasi
       JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
       ORDER BY l.id_laporan DESC`);
    res.json(baris);
  } catch (err) {
    console.error(err);
    res.status(500).json({ pesan: "Gagal memuat daftar laporan." });
  }
});

/* ── 5. Detail satu laporan + riwayat statusnya (dicari lewat kode unik) ── */
app.get("/api/laporan/:kode", async (req, res) => {
  try {
    const [hasil] = await pool.execute(
      `SELECT l.id_laporan, l.kode_unik, l.deskripsi, l.status_terkini, l.tanggal_lapor,
              r.lantai, r.ruang, k.kelompok, k.nama_kategori AS benda,
              (SELECT COUNT(*) FROM laporan s
                WHERE s.id_laporan <> l.id_laporan
                  AND COALESCE(l.id_laporan_induk, l.id_laporan) IN (s.id_laporan, s.id_laporan_induk)
              ) AS jumlah_serupa
       FROM laporan l
       JOIN ruangan r ON r.id_lokasi = l.id_lokasi
       JOIN kategori_fasilitas k ON k.id_kategori = l.id_kategori
       WHERE l.kode_unik = ?`, [req.params.kode]);

    if (hasil.length === 0) {
      return res.status(404).json({ pesan: "Laporan tidak ditemukan." });
    }

    const { id_laporan, ...laporan } = hasil[0]; // id internal tidak perlu dikirim ke browser
    const [riwayat] = await pool.execute(
      `SELECT status, catatan, waktu_update
       FROM riwayat_status
       WHERE id_laporan = ?
       ORDER BY waktu_update, id_riwayat`, [id_laporan]);

    res.json({ ...laporan, riwayat });
  } catch (err) {
    console.error(err);
    res.status(500).json({ pesan: "Gagal memuat detail laporan." });
  }
});

/* ── 6. Laporan serupa dengan satu laporan (untuk pop-up di halaman riwayat pelapor) ──
   Laporan serupa = laporan lain yang digabung ke tiket yang sama (induknya + laporan lain di bawah induk itu).
   Sengaja TIDAK mengirim nama, nip_nim, atau no_wa pelapor. */
app.get("/api/laporan/:kode/serupa", async (req, res) => {
  try {
    const [baris] = await pool.execute(
      `SELECT s.kode_unik, r.lantai, r.ruang, s.deskripsi, s.status_terkini, s.tanggal_lapor
       FROM laporan l
       JOIN laporan s ON s.id_laporan <> l.id_laporan
                     AND COALESCE(l.id_laporan_induk, l.id_laporan) IN (s.id_laporan, s.id_laporan_induk)
       JOIN ruangan r ON r.id_lokasi = s.id_lokasi
       WHERE l.kode_unik = ?
       ORDER BY s.tanggal_lapor, s.id_laporan`, [req.params.kode]);
    res.json(baris);
  } catch (err) {
    console.error(err);
    res.status(500).json({ pesan: "Gagal memuat laporan serupa." });
  }
});

require("./admin-routes")(app, pool);
require("./pemimpin-routes")(app, pool);
require("./rating-routes")(app, pool);
require("./webhook-routes")(app);

/* ── Jalankan server + cek koneksi MySQL ──
   Hanya kalau file ini dijalankan langsung (node server.js). Di Vercel, app diekspor
   dan dijalankan oleh Vercel sebagai function, jadi tidak perlu listen. */
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, async () => {
    console.log(`Server jalan di http://localhost:${PORT}`);
    try {
      await pool.query("SELECT 1");
      console.log("Terhubung ke MySQL.");
    } catch (err) {
      console.error("GAGAL terhubung ke MySQL:", err.message);
    }
  });
}

module.exports = app;