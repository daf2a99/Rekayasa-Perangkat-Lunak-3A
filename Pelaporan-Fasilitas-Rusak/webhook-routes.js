/* ══════════════════════════════════════════════
   webhook-routes.js: endpoint /webhook untuk Fonnte.
   Fonnte memanggil alamat ini (pesan masuk, status pengiriman, dll).
   Website ini hanya mengirim notifikasi, jadi isi kiriman Fonnte diabaikan;
   yang penting membalas 200 supaya Fonnte tahu koneksinya baik.
   ══════════════════════════════════════════════ */
module.exports = function (app) {
  // app.all: Fonnte bisa mengecek lewat GET maupun mengirim data lewat POST
  app.all("/webhook", (req, res) => {
    res.status(200).json({ status: true });
  });
};/* ══════════════════════════════════════════════
   webhook-routes.js: endpoint /webhook untuk Fonnte.
   Fonnte memanggil alamat ini (pesan masuk, status pengiriman, dll).
   Website ini hanya mengirim notifikasi, jadi isi kiriman Fonnte diabaikan;
   yang penting membalas 200 supaya Fonnte tahu koneksinya baik.
   ══════════════════════════════════════════════ */
module.exports = function (app) {
  // app.all: Fonnte bisa mengecek lewat GET maupun mengirim data lewat POST
  app.all("/webhook", (req, res) => {
    res.status(200).json({ status: true });
  });
};