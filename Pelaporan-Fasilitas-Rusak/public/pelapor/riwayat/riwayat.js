/* ══════════════════════════════════════════════
   riwayat.js: halaman Daftar Laporan
   ══════════════════════════════════════════════ */

/* ── SET TAHUN FOOTER DINAMIS ── */
// ini untuk mengisi tahun di footer otomatis
document.getElementById("year").textContent = new Date().getFullYear();

/* ── LOGIKA TEMA TERANG/GELAP ── */
const themeBtn = document.getElementById("theme-btn");

// ini untuk mengambil pilihan tema terakhir (kalau ada), default terang
let isLight = true;
try {
  isLight = localStorage.getItem("theme") !== "dark";
} catch (e) {
  // localStorage tidak tersedia, pakai default terang
}

// ini untuk memasang tema: mengganti class di <body> dan menyimpan pilihannya
function applyTheme() {
  document.body.className = isLight ? "light" : "dark";
  themeBtn.setAttribute("aria-pressed", String(!isLight));
  try {
    localStorage.setItem("theme", isLight ? "light" : "dark");
  } catch (e) {
    // abaikan jika penyimpanan diblokir
  }
}

applyTheme();

// ini untuk tombol bulan/matahari: tiap diklik, tema dibalik
themeBtn.addEventListener("click", () => {
  isLight = !isLight;
  applyTheme();
});

/* ── AMBIL ELEMEN-ELEMEN HTML ── */
// ini untuk mengambil elemen yang dipakai, supaya tinggal dipanggil lewat nama
const formCari = document.getElementById("form-cari-laporan");
const inputKode = document.getElementById("kode-unik-input");
const tombolCari = document.getElementById("cari-btn");
const pesanError = document.getElementById("cari-error");
const pesanLoading = document.getElementById("cari-loading");

const panelDetail = document.getElementById("panel-detail-laporan");
const timeline = document.getElementById("timeline-status");
const timelineKosong = document.getElementById("timeline-kosong");
const templateStatus = document.getElementById("template-item-status");

const panelDaftar = document.getElementById("panel-daftar-laporan");
const tbodyDaftar = document.getElementById("daftar-laporan");
const loadingDaftar = document.getElementById("loading-daftar");
const kosongDaftar = document.getElementById("kosong-daftar");
const templateBaris = document.getElementById("template-baris-laporan");

/* ── FUNGSI BANTU ── */
// ini untuk mengubah tanggal dari database jadi tulisan Indonesia, contoh: "17 Nov 2026"
function formatTanggal(teks) {
  return new Date(teks).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

// ini untuk tanggal + jam, contoh: "17 Nov 2026, 08.12" (dipakai di timeline)
function formatWaktu(teks) {
  return new Date(teks).toLocaleString("id-ID", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

// ini untuk mengisi badge status: teks + atribut data-status (CSS memakai atribut ini untuk menentukan warna)
function isiBadge(elemen, status) {
  elemen.textContent = status;
  elemen.dataset.status = status;
}

// ini untuk meminta data ke server (GET). Kalau gagal, error membawa kode status (404, 500, dst.)
async function ambilJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    const err = new Error("HTTP " + res.status);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

/* ── DAFTAR SEMUA LAPORAN (TABEL) ── */
// ini untuk membuat SATU baris tabel dari template, lalu mengisi tiap kolom lewat atribut data-field
function buatBaris(laporan) {
  const baris = templateBaris.content.cloneNode(true);
  const isi = (nama, nilai) => (baris.querySelector(`[data-field="${nama}"]`).textContent = nilai);

  isi("kode-unik", laporan.kode_unik);
  isi("lantai", laporan.lantai);
  isi("ruang", laporan.ruang);
  isi("benda", laporan.benda);
  isi("deskripsi", laporan.deskripsi);
  isiBadge(baris.querySelector('[data-field="status-terkini"]'), laporan.status_terkini);
  return baris;
}

// ini untuk memuat semua laporan dari server saat halaman dibuka, lalu menampilkannya di tabel
async function muatDaftar() {
  try {
    const daftar = await ambilJson("/api/laporan");
    daftar.forEach((l) => tbodyDaftar.appendChild(buatBaris(l)));
    kosongDaftar.hidden = daftar.length > 0; // pesan "Belum ada laporan" hanya muncul kalau kosong
  } catch (err) {
    kosongDaftar.textContent = "Daftar laporan gagal dimuat. Coba muat ulang halaman.";
    kosongDaftar.hidden = false;
  } finally {
    loadingDaftar.hidden = true;
  }
}

/* ── LAPORAN SERUPA ── */
const infoSerupa = document.getElementById("serupa-info");
const tombolSerupa = document.getElementById("lihat-serupa-btn");
const dialogSerupa = document.getElementById("dialog-serupa");
const daftarSerupa = document.getElementById("daftar-serupa");
const loadingSerupa = document.getElementById("loading-serupa");
const kosongSerupa = document.getElementById("kosong-serupa");
let kodeAktif = null; // kode laporan yang sedang tampil di panel detail

// ini untuk mengisi blok "Laporan Serupa": jumlahnya, dan tombol hanya muncul kalau ada
function isiSerupa(jumlah) {
  const n = Number(jumlah) || 0;
  infoSerupa.textContent =
    n > 0 ? `Ada ${n} laporan lain yang serupa dengan laporan ini.` : "Belum ada laporan lain yang serupa.";
  tombolSerupa.hidden = n === 0;
}

// ini untuk membuat satu item di pop-up: kode, status, lokasi + tanggal, deskripsi. Semua lewat textContent
function buatItemSerupa(item) {
  const li = document.createElement("li");

  const atas = document.createElement("div");
  atas.className = "serupa-atas";
  const kode = document.createElement("span");
  kode.className = "serupa-kode";
  kode.textContent = item.kode_unik;
  const badge = document.createElement("span");
  badge.className = "status-badge";
  isiBadge(badge, item.status_terkini);
  atas.append(kode, badge);

  const meta = document.createElement("p");
  meta.className = "serupa-meta";
  meta.textContent = `Lantai ${item.lantai}, ${item.ruang}, ${formatTanggal(item.tanggal_lapor)}`;

  const deskripsi = document.createElement("p");
  deskripsi.className = "serupa-deskripsi";
  deskripsi.textContent = item.deskripsi;

  // seluruh item bisa diklik: lompat ke detail laporan itu
  const tombol = document.createElement("button");
  tombol.type = "button";
  tombol.className = "item-serupa";
  tombol.dataset.kode = item.kode_unik;
  tombol.append(atas, meta, deskripsi);
  li.append(tombol);
  return li;
}

// ini untuk tombol "Lihat laporan serupa": buka pop-up lalu ambil daftarnya dari server
tombolSerupa.addEventListener("click", async () => {
  if (!kodeAktif) return;
  dialogSerupa.querySelector("[data-kode-dialog]").textContent = kodeAktif;
  daftarSerupa.replaceChildren();
  daftarSerupa.hidden = true;
  kosongSerupa.hidden = true;
  loadingSerupa.hidden = false;
  dialogSerupa.showModal();

  try {
    const data = await ambilJson(`/api/laporan/${encodeURIComponent(kodeAktif)}/serupa`);
    if (data.length === 0) {
      kosongSerupa.textContent = "Tidak ada laporan serupa.";
      kosongSerupa.hidden = false;
    } else {
      daftarSerupa.replaceChildren(...data.map(buatItemSerupa));
      daftarSerupa.hidden = false;
    }
  } catch (err) {
    kosongSerupa.textContent = "Laporan serupa gagal dimuat. Coba lagi.";
    kosongSerupa.hidden = false;
  } finally {
    loadingSerupa.hidden = true;
  }
});

// ini untuk klik satu laporan serupa: tutup pop-up, buka detail laporan itu
daftarSerupa.addEventListener("click", (e) => {
  const tombol = e.target.closest("button[data-kode]");
  if (!tombol) return;
  dialogSerupa.close();
  inputKode.value = tombol.dataset.kode;
  bukaDetail(tombol.dataset.kode);
});

// ini untuk menutup pop-up: tombol Tutup, atau klik di area gelap di luar kotak
document.getElementById("tutup-serupa").addEventListener("click", () => dialogSerupa.close());
dialogSerupa.addEventListener("click", (e) => {
  if (e.target === dialogSerupa) dialogSerupa.close();
});

/* ── DETAIL LAPORAN ── */
// ini untuk mengisi timeline riwayat: satu titik per perubahan status, urut dari yang paling awal
function isiTimeline(riwayat) {
  timeline.innerHTML = "";
  timelineKosong.hidden = riwayat.length > 0;

  riwayat.forEach((r) => {
    const item = templateStatus.content.cloneNode(true);
    const li = item.querySelector(".timeline-item");
    li.dataset.status = r.status; // dipakai CSS untuk warna titik terakhir
    item.querySelector('[data-field="status"]').textContent = r.status;
    item.querySelector('[data-field="waktu-update"]').textContent = formatWaktu(r.waktu_update);
    item.querySelector('[data-field="catatan"]').textContent = r.catatan || "";
    timeline.appendChild(item);
  });
}

// ini untuk menampilkan panel detail: isi semua kolom info, badge status, lalu timeline
function tampilkanDetail(d) {
  const isi = (id, nilai) => (document.getElementById(id).textContent = nilai);

  kodeAktif = d.kode_unik;
  isi("hasil-kode-unik", d.kode_unik);
  isiBadge(document.getElementById("status-terkini"), d.status_terkini);
  isi("hasil-kategori", d.kelompok);
  isi("hasil-fasilitas", d.benda);
  isi("hasil-lokasi", `Lantai ${d.lantai}, ${d.ruang}`);
  isi("hasil-tanggal", formatTanggal(d.tanggal_lapor));
  isi("hasil-deskripsi", d.deskripsi);
  isiSerupa(d.jumlah_serupa);
  isiTimeline(d.riwayat);

  panelDetail.hidden = false;
  panelDetail.scrollIntoView({ behavior: "smooth", block: "start" });
}

// ini untuk mengambil detail satu laporan dari server berdasarkan kode unik, lalu menampilkannya
async function bukaDetail(kode) {
  pesanError.hidden = true;
  pesanLoading.hidden = false;
  tombolCari.disabled = true; // cegah klik ganda selama mencari

  try {
    tampilkanDetail(await ambilJson("/api/laporan/" + encodeURIComponent(kode)));
  } catch (err) {
    panelDetail.hidden = true;
    pesanError.textContent =
      err.status === 404
        ? `Laporan dengan kode "${kode}" tidak ditemukan.`
        : "Gagal mengambil laporan. Pastikan server sedang jalan, lalu coba lagi.";
    pesanError.hidden = false;
  } finally {
    pesanLoading.hidden = true;
    tombolCari.disabled = false;
  }
}

/* ── EVENT: PENCARIAN, KLIK KODE DI TABEL, TOMBOL KEMBALI ── */
// ini untuk tombol "Cari Laporan": rapikan kode yang diketik (huruf besar, tanpa spasi) lalu cari
formCari.addEventListener("submit", (e) => {
  e.preventDefault(); // cegah halaman reload
  const kode = inputKode.value.trim().toUpperCase();
  if (kode) bukaDetail(kode);
});

// ini untuk klik kode di tabel: satu listener di <tbody> cukup untuk semua baris (event delegation)
tbodyDaftar.addEventListener("click", (e) => {
  const tombol = e.target.closest('[data-action="lihat-detail"]');
  if (!tombol) return;
  inputKode.value = tombol.textContent;
  bukaDetail(tombol.textContent);
});

// ini untuk tombol "Kembali ke Daftar Laporan": sembunyikan detail, kosongkan pencarian, gulung ke tabel
document.getElementById("kembali-ke-daftar-btn").addEventListener("click", () => {
  panelDetail.hidden = true;
  pesanError.hidden = true;
  inputKode.value = "";
  panelDaftar.scrollIntoView({ behavior: "smooth", block: "start" });
});

/* ── JALANKAN SAAT HALAMAN DIBUKA ── */
// ini untuk memulai: isi tabel dengan semua laporan
muatDaftar();
