/* ── SET TAHUN FOOTER DINAMIS ── */
document.getElementById("year").textContent = new Date().getFullYear();

/* ── LOGIKA TEMA TERANG/GELAP ── */
const themeBtn = document.getElementById("theme-btn");

let isLight = true;
try {
  isLight = localStorage.getItem("theme") !== "dark";
} catch (e) {
  // localStorage tidak tersedia, pakai default terang
}

function applyTheme() {
  document.body.className = isLight ? "light" : "dark";
  themeBtn.setAttribute("aria-pressed", String(!isLight));
  try {
    localStorage.setItem("theme", isLight ? "light" : "dark");
  } catch (e) {
    // abaikan jika penyimpanan diblokir
  }
}

themeBtn.addEventListener("click", () => {
  isLight = !isLight;
  applyTheme();
});
applyTheme();

/* RIWAYAT PEMIMPIN, Endpoint: GET /api/pemimpin/riwayat  (maks 30 baris, terbaru di atas)*/

const $ = (id) => document.getElementById(id);
const API_RIWAYAT = "/api/pemimpin/riwayat";
const HALAMAN_LOGIN = "../../pemimpin.html"; // dari folder riwayat/ naik dua tingkat

// ini untuk memanggil API; kalau sesi habis (401) langsung kembali ke halaman login
async function ambilRiwayat() {
  let res;
  try {
    res = await fetch(API_RIWAYAT, { credentials: "same-origin" });
  } catch (e) {
    throw new Error("Tidak bisa terhubung ke server.");
  }
  if (res.status === 401) {
    window.location.href = HALAMAN_LOGIN;
    throw new Error("Silakan login dulu.");
  }
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    // respons tanpa isi
  }
  if (!res.ok) throw new Error((data && data.pesan) || "Gagal memuat riwayat.");
  return data;
}

// ini untuk memformat waktu, contoh: 8 Des 2026, 14.05
function formatWaktu(nilai) {
  if (!nilai) return "-";
  const d = new Date(nilai);
  if (Number.isNaN(d.getTime())) return "-";
  const tanggal = d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
  const jam = d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
  return `${tanggal}, ${jam}`;
}

function buatBadge(status) {
  const el = document.createElement("span");
  el.className = "status-badge";
  el.dataset.status = status;
  el.textContent = status;
  return el;
}

// ini untuk membuat satu baris. Semua teks lewat textContent, jadi aman dari HTML injection
function buatBaris(item) {
  const tr = document.createElement("tr");

  const sel = (teks, kelas) => {
    const td = document.createElement("td");
    if (kelas) td.className = kelas;
    td.textContent = teks;
    return td;
  };

  const tdStatus = document.createElement("td");
  tdStatus.append(buatBadge(item.status));

  const tdCatatan = document.createElement("td");
  const catatan = document.createElement("div");
  catatan.className = "deskripsi-potong";
  catatan.textContent = item.catatan || "-";
  catatan.title = item.catatan || "";
  tdCatatan.append(catatan);

  tr.append(
    sel(formatWaktu(item.waktu_update), "kolom-waktu"),
    sel(item.kode_unik, "kolom-kode"),
    sel(item.lantai),
    sel(item.ruang),
    sel(item.benda),
    tdStatus,
    tdCatatan
  );
  return tr;
}

async function muatRiwayat() {
  const tbody = $("daftar-riwayat");
  const loading = $("loading-riwayat");
  const kosong = $("kosong-riwayat");

  loading.hidden = false;
  kosong.hidden = true;
  tbody.replaceChildren();

  try {
    const data = await ambilRiwayat();
    tbody.replaceChildren(...data.map(buatBaris));
    kosong.textContent = "Belum ada perubahan yang tercatat.";
    kosong.hidden = data.length > 0;
  } catch (e) {
    kosong.textContent = e.message;
    kosong.hidden = false;
  } finally {
    loading.hidden = true;
  }
}

/* ── Profil pemimpin: klik foto/nama = dialog foto besar ── */
const dialogProfil = document.getElementById("dialog-profil");
document.getElementById("profil-btn").addEventListener("click", () => dialogProfil.showModal());
document.getElementById("tutup-profil").addEventListener("click", () => dialogProfil.close());
// klik di luar kotak (area gelap) juga menutup
dialogProfil.addEventListener("click", (e) => {
  if (e.target === dialogProfil) dialogProfil.close();
});

/* ── Tombol keluar: hapus sesi di server, lalu kembali ke halaman login ── */
const tombolKeluar = document.getElementById("logout-btn");
tombolKeluar.addEventListener("click", async () => {
  tombolKeluar.disabled = true;
  try {
    const res = await fetch("/api/pemimpin/logout", { method: "POST", credentials: "same-origin" });
    // 401 = sesi sudah habis, tetap dianggap berhasil keluar
    if (!res.ok && res.status !== 401) throw new Error("gagal");
    window.location.replace("../../pemimpin.html"); // replace: halaman ini tidak bisa dibuka lagi dengan tombol Back
  } catch (e) {
    tombolKeluar.disabled = false;
    alert("Gagal keluar. Coba lagi.");
  }
});

muatRiwayat();