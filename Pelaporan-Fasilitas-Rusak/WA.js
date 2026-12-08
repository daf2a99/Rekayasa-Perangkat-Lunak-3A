require("dotenv").config();

// Ubah 0812..., +62812..., 62812... jadi format 62812...
function normalisasi(no) {
  let n = String(no).replace(/\D/g, "");
  if (n.startsWith("0")) n = "62" + n.slice(1);
  else if (!n.startsWith("62")) n = "62" + n;
  return n;
}

// Kirim satu pesan WhatsApp. Mengembalikan true kalau berhasil, false kalau gagal.
// Tidak pernah melempar error, supaya kegagalan WA tidak membatalkan perubahan status.
//
// .env:
//   FONNTE_TOKEN=...      token dari dashboard Fonnte (https://fonnte.com)
//   WA_DRY_RUN=true       (opsional) pesan cuma dicetak di terminal, tidak dikirim. Cocok buat testing
async function kirimWA(noWa, pesan) {
  if (process.env.WA_DRY_RUN === "true") {
    console.log(`[WA DRY RUN] ke ${normalisasi(noWa)}:\n${pesan}\n`);
    return true;
  }

  const token = process.env.FONNTE_TOKEN;
  if (!token) {
    console.error("WA gagal: FONNTE_TOKEN belum diisi di .env");
    return false;
  }

  try {
    const res = await fetch("https://api.fonnte.com/send", {
      method: "POST",
      headers: { Authorization: token },
      body: new URLSearchParams({ target: normalisasi(noWa), message: pesan, countryCode: "62" }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.status === true) return true;
    console.error("WA gagal:", data.reason || data);
    return false;
  } catch (err) {
    console.error("WA gagal:", err.message);
    return false;
  }
}

module.exports = { kirimWA };
