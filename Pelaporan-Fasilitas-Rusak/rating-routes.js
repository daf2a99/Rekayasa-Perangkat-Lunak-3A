/* ══════════════════════════════════════════════
   rating-routes.js: endpoint penilaian dari pelapor (halaman rating.html)
   Dipasang dari server.js lewat:  require("./rating-routes")(app, pool);
   ══════════════════════════════════════════════ */
const express = require("express");
const rateLimit = require("express-rate-limit");

const STATUS_SELESAI = "Selesai"; // hanya laporan yang sudah selesai yang boleh dinilai

module.exports = function pasangRuteRating(app, pool) {
  // ini untuk membatasi pengiriman rating: maksimal 20 kali per 15 menit per alamat IP
  const pembatas = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ pesan: "Terlalu banyak percobaan. Coba lagi nanti." }),
  });

  // ini untuk menyimpan satu penilaian: { kode, bintang (0.5 - 5, kelipatan 0.5), ulasan (opsional) }
  app.post("/api/rating", pembatas, express.json(), async (req, res) => {
    try {
      const kode = String((req.body && req.body.kode) || "").trim();
      const bintang = Number(req.body && req.body.bintang);
      const ulasan = String((req.body && req.body.ulasan) || "").trim();

      if (!kode) return res.status(400).json({ pesan: "Kode laporan tidak ada." });
      if (!Number.isFinite(bintang) || bintang < 0.5 || bintang > 5 || (bintang * 2) % 1 !== 0)
        return res.status(400).json({ pesan: "Nilai harus antara 0,5 sampai 5 (kelipatan 0,5)." });
      if (ulasan.length > 300) return res.status(400).json({ pesan: "Ulasan maksimal 300 karakter." });

      const [lap] = await pool.execute(
        "SELECT id_laporan, status_terkini FROM laporan WHERE kode_unik = ?", [kode]);
      if (lap.length === 0) return res.status(404).json({ pesan: "Laporan tidak ditemukan." });
      if (lap[0].status_terkini !== STATUS_SELESAI)
        return res.status(409).json({ pesan: "Laporan ini belum selesai ditangani, jadi belum bisa dinilai." });

      try {
        await pool.execute(
          "INSERT INTO rating (id_laporan, bintang, ulasan) VALUES (?, ?, ?)",
          [lap[0].id_laporan, bintang, ulasan || null]);
      } catch (err) {
        // UNIQUE di id_laporan: laporan ini sudah pernah dinilai
        if (err.code === "ER_DUP_ENTRY") return res.status(409).json({ pesan: "Laporan ini sudah pernah dinilai. Terima kasih!" });
        throw err;
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ pesan: "Gagal menyimpan penilaian." });
    }
  });
};