/* ── SET TAHUN FOOTER DINAMIS ── */
document.getElementById("year").textContent = new Date().getFullYear();

/* ── LOGIKA TEMA TERANG/GELAP ── */
const themeBtn = document.getElementById("theme-btn");

// ambil pilihan tema terakhir (kalau ada), default terang
let isLight = true;
try {
  isLight = localStorage.getItem("theme") !== "dark";
} catch (e) {
  // localStorage tidak tersedia, pakai default terang
}

// pasang tema: ganti class di <body> dan simpan pilihannya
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
  // warna teks dan garis chart diambil saat chart dibuat, jadi chart digambar ulang
  if (dataTerakhir) gambarSemuaChart(dataTerakhir);
});
applyTheme();

/* ═════════════════════════════════════════════════════════
   DASBOR PEMIMPIN
   Endpoint: GET /api/pemimpin/dasbor?periode=1|3|semua
   (balasannya berisi data semua chart dan tabel sekaligus)
   ═════════════════════════════════════════════════════════ */

const $ = (id) => document.getElementById(id);
const API_DASBOR = "/api/pemimpin/dasbor";
const HALAMAN_LOGIN = "../pemimpin.html"; // halaman login, satu folder di atas boardpem.html

let dataTerakhir = null; // data dasbor terakhir, dipakai untuk menggambar ulang saat ganti tema
let permintaanKe = 0; // penanda supaya jawaban lama tidak menimpa jawaban yang lebih baru
const grafik = { status: null, rating: null, lokasi: null }; // chart yang sedang tampil

/* ── Bantuan umum ── */

// panggil API, lempar Error berisi pesan dari server kalau gagal
async function request(url) {
  let res;
  try {
    res = await fetch(url, { credentials: "same-origin" });
  } catch (e) {
    throw new Error("Tidak bisa terhubung ke server.");
  }
  // sesi login habis atau belum login: kembali ke halaman login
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
  if (!res.ok) throw new Error((data && data.pesan) || "Terjadi kesalahan. Coba lagi.");
  return data;
}

const angka = (n) => Number(n).toLocaleString("id-ID");
const persen = (bagian, total) => (total ? Math.round((bagian / total) * 100) : 0);

function formatTanggal(teks) {
  return new Date(teks).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function buatBadge(kelas, atribut, nilai) {
  const el = document.createElement("span");
  el.className = kelas;
  el.dataset[atribut] = nilai;
  el.textContent = nilai;
  return el;
}

/* ── Chart ── */

// ini untuk mengambil warna dari CSS (--text, --muted, dll), supaya chart ikut tema terang/gelap
function ambilWarna() {
  const css = getComputedStyle(document.body);
  const ambil = (nama) => css.getPropertyValue(nama).trim();
  return {
    teks: ambil("--text"),
    redup: ambil("--muted"),
    garis: ambil("--border"),
    latar: ambil("--bg2"),
    brand: ambil("--brand"),
  };
}

// warna pie: hijau = selesai, kuning = dikerjakan, biru = menunggu (sama dengan warna badge status)
const WARNA_STATUS = ["#16a34a", "#f59e0b", "#1978ec"];

// ini untuk menampilkan chart atau pesan kosong. Pesan kosong menggantikan chart, bukan menumpuk di atasnya
function aturTampilan(nama, adaData, pesan) {
  $("grafik-" + nama).parentElement.hidden = !adaData;
  const kosong = $("kosong-" + nama);
  kosong.hidden = adaData;
  if (!adaData) kosong.textContent = pesan || "Belum ada data.";
  if (!adaData && grafik[nama]) {
    grafik[nama].destroy();
    grafik[nama] = null;
  }
}

// ini untuk membuat chart baru. Chart lama dihancurkan dulu, kalau tidak Chart.js menolak memakai canvas yang sama
function buatChart(nama, konfigurasi) {
  if (grafik[nama]) grafik[nama].destroy();
  grafik[nama] = new Chart($("grafik-" + nama), konfigurasi);
}

function gambarChartStatus(d) {
  const { selesai, dikerjakan, menunggu } = d.status;
  const total = selesai + dikerjakan + menunggu;
  $("ringkas-status").textContent = total ? `${angka(total)} laporan valid pada periode ini` : "";
  aturTampilan("status", total > 0, "Belum ada laporan pada periode ini.");
  if (!total) return;

  const w = ambilWarna();
  const nilai = [selesai, dikerjakan, menunggu];
  // legenda memuat jumlah dan persentase, sesuai UC-09 (persentase status laporan)
  const label = ["Selesai", "Dikerjakan", "Menunggu"].map((n, i) => `${n}: ${angka(nilai[i])} (${persen(nilai[i], total)}%)`);

  buatChart("status", {
    type: "pie",
    data: { labels: label, datasets: [{ data: nilai, backgroundColor: WARNA_STATUS, borderColor: w.latar, borderWidth: 2 }] },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "right", labels: { color: w.teks, boxWidth: 14, padding: 14 } },
        tooltip: { callbacks: { label: (c) => ` ${angka(c.parsed)} laporan (${persen(c.parsed, total)}%)` } },
      },
    },
  });
}

function gambarChartRating(d) {
  const { rata, total, sebaran } = d.rating;
  $("ringkas-rating").textContent = total
    ? `Rata-rata ${rata.toLocaleString("id-ID", { maximumFractionDigits: 1 })} / 5 dari ${angka(total)} ulasan`
    : "";
  aturTampilan("rating", total > 0, "Belum ada rating pada periode ini.");
  if (!total) return;

  const w = ambilWarna();
  buatChart("rating", {
    type: "bar",
    data: {
      // 10 batang: 0,5 sampai 5 (kelipatan 0,5)
      labels: ["0,5", "1", "1,5", "2", "2,5", "3", "3,5", "4", "4,5", "5"].map((n) => n + " ★"),
      datasets: [{ label: "Jumlah ulasan", data: sebaran, backgroundColor: w.brand, borderRadius: 6, maxBarThickness: 36 }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: w.teks }, grid: { display: false } },
        y: { beginAtZero: true, ticks: { color: w.redup, precision: 0 }, grid: { color: w.garis } },
      },
    },
  });
}

function gambarChartLokasi(d) {
  const lokasi = d.lokasi;
  $("ringkas-lokasi").textContent = lokasi.length ? `${lokasi.length} lantai, diurutkan dari laporan terbanyak` : "";
  aturTampilan("lokasi", lokasi.length > 0, "Belum ada data lantai pada periode ini.");
  if (!lokasi.length) return;

  const w = ambilWarna();
  buatChart("lokasi", {
    type: "bar",
    data: {
      labels: lokasi.map((l) => l.label),
      datasets: [{ label: "Jumlah laporan", data: lokasi.map((l) => l.jumlah), backgroundColor: w.brand, borderRadius: 6, maxBarThickness: 32 }],
    },
    options: {
      indexAxis: "y", // batang mendatar, supaya label lantai mudah dibaca
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { beginAtZero: true, ticks: { color: w.redup, precision: 0 }, grid: { color: w.garis } },
        y: { ticks: { color: w.teks }, grid: { display: false } },
      },
    },
  });
}

function gambarSemuaChart(d) {
  if (typeof Chart === "undefined") {
    // file Chart.js gagal dimuat (tidak ada internet / CDN diblokir)
    ["status", "rating", "lokasi"].forEach((n) => aturTampilan(n, false, "Chart gagal dimuat. Periksa koneksi internet lalu muat ulang halaman."));
    return;
  }
  Chart.defaults.font.family = '"Poppins", system-ui, sans-serif';
  Chart.defaults.color = ambilWarna().redup;
  gambarChartStatus(d);
  gambarChartRating(d);
  gambarChartLokasi(d);
}

/* ── Tabel daftar laporan ── */

// bikin satu baris tabel. Semua teks lewat textContent, jadi aman dari HTML injection
function buatBaris(item) {
  const tr = document.createElement("tr");

  const sel = (isi) => {
    const td = document.createElement("td");
    if (typeof isi === "string") td.textContent = isi;
    else td.append(isi);
    return td;
  };

  const kode = document.createElement("span");
  kode.className = "kode";
  kode.textContent = item.kode_unik;

  const prioritas = item.prioritas ? buatBadge("prioritas-badge", "prioritas", item.prioritas) : "-";
  const status = buatBadge("status-badge", "status", item.status_terkini);

  tr.append(sel(kode), sel(String(item.lantai)), sel(item.ruang), sel(item.benda), sel(prioritas), sel(status), sel(formatTanggal(item.tanggal_lapor)));
  return tr;
}

function isiTabel(d) {
  $("daftar-laporan").replaceChildren(...d.laporan.map(buatBaris));
  $("kosong-laporan").hidden = d.laporan.length > 0;
  $("kosong-laporan").textContent = "Tidak ada laporan pada periode ini.";
  $("ringkas-tabel").textContent = d.laporan.length ? `${angka(d.laporan.length)} laporan, dari yang terbaru.` : "";
}

/* ── Muat data ── */

// ini untuk mengambil data sesuai periode yang dipilih, lalu mengisi semua chart dan tabel
async function muatDasbor() {
  const nomor = ++permintaanKe;
  const pilihan = $("periode");
  pilihan.disabled = true;
  $("loading-laporan").hidden = false;
  $("kosong-laporan").hidden = true;
  $("daftar-laporan").replaceChildren();

  try {
    const d = await request(`${API_DASBOR}?periode=${encodeURIComponent(pilihan.value)}`);
    if (nomor !== permintaanKe) return; // sudah ada permintaan yang lebih baru
    dataTerakhir = d;
    gambarSemuaChart(d);
    isiTabel(d);
  } catch (e) {
    if (nomor !== permintaanKe) return;
    dataTerakhir = null;
    ["status", "rating", "lokasi"].forEach((n) => aturTampilan(n, false, e.message));
    $("kosong-laporan").textContent = e.message;
    $("kosong-laporan").hidden = false;
  } finally {
    if (nomor === permintaanKe) {
      $("loading-laporan").hidden = true;
      pilihan.disabled = false;
    }
  }
}

$("periode").addEventListener("change", muatDasbor);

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
    window.location.replace("../pemimpin.html"); // replace: halaman ini tidak bisa dibuka lagi dengan tombol Back
  } catch (e) {
    tombolKeluar.disabled = false;
    alert("Gagal keluar. Coba lagi.");
  }
});

/* ── Mulai ── */
muatDasbor();