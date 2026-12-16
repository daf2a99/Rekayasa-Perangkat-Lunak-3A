/* ══════════════════════════════════════════════
   notifikasi-wa.js: menyusun isi pesan WhatsApp per status,
   lalu mengirimnya lewat kirimWA() di WA.js (punya temanmu, Fonnte).
   Dipakai oleh admin-routes.js. Tidak pernah melempar error.
   ══════════════════════════════════════════════ */
// WA.js baru dibuka saat WA diaktifkan (lihat bawah), jadi file ini aman walau WA belum dipakai

// ini untuk menyusun teks pesan sesuai status baru laporan
function susunPesan({ kode_unik, status, catatan, perluRating }) {
  const baris = [`*Benerin Donk..*`, `Laporan *${kode_unik}*`, ""];

  if (status === "Ditolak") {
    baris.push("Mohon maaf, laporan Anda *ditolak*.");
    if (catatan) baris.push(`Alasan: ${catatan}`);
  } else if (status === "Menunggu Penanganan") {
    baris.push("Laporan Anda sudah *diverifikasi* dan akan segera ditangani.");
  } else if (perluRating) {
    baris.push("Perbaikan laporan Anda sudah *selesai*. Terima kasih sudah melapor!");
    baris.push("Mohon beri penilaian atas penanganan ini.");
    // link penilaian membawa kode laporan, supaya halaman rating tahu laporan mana yang dinilai
    if (process.env.RATING_URL) {
      const sambung = process.env.RATING_URL.includes("?") ? "&" : "?";
      baris.push(`${process.env.RATING_URL}${sambung}kode=${encodeURIComponent(kode_unik)}`);
    }
  } else {
    baris.push(`Status laporan Anda diperbarui menjadi *${status}*.`);
    if (catatan) baris.push(`Catatan: ${catatan}`);
  }

  baris.push("", `Cek perkembangan kapan saja dengan kode ${kode_unik} di halaman Riwayat.`);
  return baris.join("\n");
}

// Saklar: WA hanya aktif kalau di .env ada  WA_AKTIF=true
// Selama belum ada, fungsi ini tidak mengirim apa pun (cuma mencatat di terminal).
module.exports = async function kirimNotifWA(data) {
  if (process.env.WA_AKTIF !== "true") {
    console.log(`[WA nonaktif] lewati notifikasi ${data && data.kode_unik} (${data && data.status})`);
    return false;
  }
  if (!data || !data.no_wa) return false; // data kosong: jangan kirim
  const { kirimWA } = require("./WA");
  const ok = await kirimWA(data.no_wa, susunPesan(data));
  if (!ok) console.error("WA ke", data.kode_unik, "tidak terkirim");
  return ok;
};