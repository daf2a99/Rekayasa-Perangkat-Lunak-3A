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
});
applyTheme();

/* ═════════════════════════════════════════════════════════
   LAPORAN ADMIN
   Endpoint yang dipakai (dibuat nanti di server.js):
   GET    /api/admin/laporan?tahap=masuk|valid
   GET    /api/admin/laporan/:kode
   POST   /api/admin/laporan/:kode/validasi   { keputusan, prioritas, alasan }
   POST   /api/admin/laporan/:kode/status     { status, catatan }
   DELETE /api/admin/laporan/:kode
   ═════════════════════════════════════════════════════════ */

const $ = (id) => document.getElementById(id);
const API = "/api/admin/laporan";

// laporan yang sedang dibuka di panel detail: { kode, tahap, status }
let aktif = null;

/* ── Bantuan umum ── */

// panggil API, lempar Error berisi pesan dari server kalau gagal
async function request(url, { method = "GET", body } = {}) {
  const opsi = { method };
  if (body !== undefined) {
    opsi.headers = { "Content-Type": "application/json" };
    opsi.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, opsi);
  } catch (e) {
    throw new Error("Tidak bisa terhubung ke server.");
  }
  // sesi login habis atau belum login: kembali ke halaman login
  if (res.status === 401) {
    window.location.href = "../admin.html"; // halaman login, satu folder di atas boardadm.html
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

const urlLaporan = (kode) => `${API}/${encodeURIComponent(kode)}`;

let timerToast;
function tampilToast(pesan, jenis = "ok") {
  const toast = $("toast");
  toast.textContent = pesan;
  toast.dataset.jenis = jenis;
  toast.hidden = false;
  clearTimeout(timerToast);
  timerToast = setTimeout(() => (toast.hidden = true), 3500);
}

// toast setelah status berubah; beri peringatan kalau WhatsApp ke pelapor gagal terkirim
function tampilHasil(pesan, hasil) {
  if (hasil && hasil.wa_terkirim === false) {
    tampilToast(pesan + " Namun WhatsApp ke pelapor gagal terkirim.", "error");
  } else {
    tampilToast(pesan);
  }
}

function isiTeks(id, nilai) {
  $(id).textContent = nilai || nilai === 0 ? nilai : "-";
}

function buatBadge(kelas, atribut, nilai) {
  const el = document.createElement("span");
  el.className = kelas;
  el.dataset[atribut] = nilai;
  el.textContent = nilai;
  return el;
}

/* ── Tabel daftar laporan ── */

// bikin satu baris tabel. Semua teks lewat textContent, jadi aman dari HTML injection
function buatBaris(item, denganPrioritas) {
  const tr = document.createElement("tr");

  const tdKode = document.createElement("td");
  const tombolKode = document.createElement("button");
  tombolKode.type = "button";
  tombolKode.className = "kode-link";
  tombolKode.dataset.aksi = "detail";
  tombolKode.dataset.kode = item.kode_unik;
  tombolKode.textContent = item.kode_unik;
  tdKode.append(tombolKode);

  const sel = (teks) => {
    const td = document.createElement("td");
    td.textContent = teks;
    return td;
  };

  const tdDeskripsi = document.createElement("td");
  const deskripsi = document.createElement("div");
  deskripsi.className = "deskripsi-potong";
  deskripsi.textContent = item.deskripsi;
  tdDeskripsi.append(deskripsi);

  tr.append(tdKode, sel(item.lantai), sel(item.ruang), sel(item.benda), tdDeskripsi);

  if (denganPrioritas) {
    const tdPrioritas = document.createElement("td");
    if (item.prioritas) tdPrioritas.append(buatBadge("prioritas-badge", "prioritas", item.prioritas));
    tr.append(tdPrioritas);
  }

  const tdStatus = document.createElement("td");
  tdStatus.append(buatBadge("status-badge", "status", item.status_terkini));
  tr.append(tdStatus);

  const tdAksi = document.createElement("td");
  const tombolHapus = document.createElement("button");
  tombolHapus.type = "button";
  tombolHapus.className = "btn btn-danger btn-sm";
  tombolHapus.dataset.aksi = "hapus";
  tombolHapus.dataset.kode = item.kode_unik;
  tombolHapus.textContent = "Hapus";
  tdAksi.append(tombolHapus);
  tr.append(tdAksi);

  return tr;
}

// muat satu tabel. tahap: "masuk" atau "valid"
async function muatDaftar(tahap) {
  const tbody = $("daftar-" + tahap);
  const loading = $("loading-" + tahap);
  const kosong = $("kosong-" + tahap);

  loading.hidden = false;
  kosong.hidden = true;
  tbody.replaceChildren();

  try {
    const data = await request(`${API}?tahap=${tahap}`);
    tbody.replaceChildren(...data.map((item) => buatBaris(item, tahap === "valid")));
    kosong.hidden = data.length > 0;
  } catch (e) {
    kosong.textContent = e.message;
    kosong.hidden = false;
  } finally {
    loading.hidden = true;
  }
}

const muatSemua = () => Promise.all([muatDaftar("masuk"), muatDaftar("valid")]);

// satu listener per tabel: klik kode = buka detail, klik Hapus = dialog hapus
for (const tahap of ["masuk", "valid"]) {
  $("daftar-" + tahap).addEventListener("click", (e) => {
    const tombol = e.target.closest("button[data-aksi]");
    if (!tombol) return;
    if (tombol.dataset.aksi === "detail") bukaDetail(tombol.dataset.kode, tahap);
    if (tombol.dataset.aksi === "hapus") bukaDialogHapus(tombol.dataset.kode);
  });
}

/* ── Panel detail ── */

function tampilkanDaftar() {
  aktif = null;
  $("panel-detail").hidden = true;
  $("panel-daftar").hidden = false;
}

async function bukaDetail(kode, tahap) {
  try {
    const d = await request(urlLaporan(kode));
    aktif = { kode: d.kode_unik, tahap, status: d.status_terkini };

    isiTeks("hasil-kode-unik", d.kode_unik);
    isiTeks("hasil-kategori", d.kelompok);
    isiTeks("hasil-fasilitas", d.benda);
    isiTeks("hasil-lokasi", `Lantai ${d.lantai}, ${d.ruang}`);
    isiTeks(
      "hasil-tanggal",
      d.tanggal_lapor
        ? new Date(d.tanggal_lapor).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })
        : ""
    );
    isiTeks("hasil-deskripsi", d.deskripsi);
    isiTeks("hasil-nama", d.nama);
    isiTeks("hasil-nim-nip", d.nip_nim);
    isiTeks("hasil-wa", d.no_wa);
    $("lihat-serupa-btn").textContent =
      d.jumlah_serupa > 0 ? `Lihat laporan serupa (${d.jumlah_serupa})` : "Lihat laporan serupa";

    const status = $("status-terkini");
    status.textContent = d.status_terkini;
    status.dataset.status = d.status_terkini;

    const prioritas = $("hasil-prioritas");
    prioritas.hidden = !d.prioritas;
    if (d.prioritas) {
      prioritas.textContent = "Prioritas " + d.prioritas;
      prioritas.dataset.prioritas = d.prioritas;
    }

    // foto bukti: klik untuk buka ukuran penuh di tab baru
    const galeri = $("hasil-foto");
    galeri.replaceChildren();
    const foto = d.foto || [];
    if (foto.length === 0) {
      const kosong = document.createElement("span");
      kosong.className = "galeri-kosong";
      kosong.textContent = "Tidak ada foto.";
      galeri.append(kosong);
    }
    foto.forEach((src, i) => {
      const a = document.createElement("a");
      a.href = src;
      a.target = "_blank";
      a.rel = "noopener";
      const img = document.createElement("img");
      img.src = src;
      img.alt = `Foto bukti ${i + 1}`;
      img.loading = "lazy";
      a.append(img);
      galeri.append(a);
    });

    // tombol utama menyesuaikan tabel asal
    $("aksi-utama-btn").textContent = tahap === "masuk" ? "Validasi laporan" : "Update status";

    $("panel-daftar").hidden = true;
    $("panel-detail").hidden = false;
    window.scrollTo({ top: 0 });
  } catch (e) {
    tampilToast(e.message, "error");
  }
}

$("kembali-ke-daftar-btn").addEventListener("click", tampilkanDaftar);
$("hapus-detail-btn").addEventListener("click", () => aktif && bukaDialogHapus(aktif.kode));
$("aksi-utama-btn").addEventListener("click", () => {
  if (!aktif) return;
  if (aktif.tahap === "masuk") bukaDialogValidasi();
  else bukaDialogUpdate();
});

/* ── Dialog (umum) ── */

// tombol "Batal" di semua dialog
document.querySelectorAll("dialog [data-tutup]").forEach((tombol) => {
  tombol.addEventListener("click", () => tombol.closest("dialog").close());
});

function tampilError(id, pesan) {
  const el = $(id);
  el.textContent = pesan;
  el.hidden = !pesan;
}

// kunci tombol Simpan selama request berjalan (pengiriman WA bisa agak lama)
async function kirimForm(form, idError, aksi) {
  const submit = form.querySelector('[type="submit"]');
  const teksAwal = submit.textContent;
  submit.disabled = true;
  submit.textContent = "Menyimpan...";
  tampilError(idError, "");
  try {
    await aksi();
    form.closest("dialog").close();
  } catch (e) {
    tampilError(idError, e.message);
  } finally {
    submit.disabled = false;
    submit.textContent = teksAwal;
  }
}

function isiKodeDialog(dialog, kode) {
  dialog.querySelector("[data-kode-dialog]").textContent = kode;
}

/* ── Dialog validasi (Terima / Tolak) ── */

const dialogValidasi = $("dialog-validasi");
const formValidasi = $("form-validasi");

// tampilkan blok sesuai pilihan, dan wajibkan isian yang relevan saja
function aturBlokValidasi() {
  const pilihan = formValidasi.keputusan.value;
  $("blok-terima").hidden = pilihan !== "terima";
  $("blok-tolak").hidden = pilihan !== "tolak";
  $("validasi-prioritas").required = pilihan === "terima";
  $("validasi-alasan").required = pilihan === "tolak";
}
formValidasi.querySelectorAll('input[name="keputusan"]').forEach((r) =>
  r.addEventListener("change", aturBlokValidasi)
);

function bukaDialogValidasi() {
  formValidasi.reset();
  aturBlokValidasi();
  tampilError("error-validasi", "");
  isiKodeDialog(dialogValidasi, aktif.kode);
  dialogValidasi.showModal();
}

formValidasi.addEventListener("submit", (e) => {
  e.preventDefault();
  const kode = aktif.kode;
  const keputusan = formValidasi.keputusan.value;

  kirimForm(formValidasi, "error-validasi", async () => {
    const hasil = await request(urlLaporan(kode) + "/validasi", {
      method: "POST",
      body: {
        keputusan,
        prioritas: keputusan === "terima" ? $("validasi-prioritas").value : null,
        alasan: keputusan === "tolak" ? $("validasi-alasan").value.trim() : null,
      },
    });
    tampilkanDaftar();
    await muatSemua();
    tampilHasil(keputusan === "terima" ? "Laporan divalidasi." : "Laporan ditolak.", hasil);
  });
});

/* ── Dialog update status ── */

const dialogUpdate = $("dialog-update");
const formUpdate = $("form-update");

function bukaDialogUpdate() {
  formUpdate.reset();
  // pilih status saat ini kalau ada di daftar; kalau tidak ada (mis. "Divalidasi"), kembali ke "Pilih status baru"
  const pilihanStatus = $("update-status");
  pilihanStatus.value = aktif.status;
  if (pilihanStatus.selectedIndex === -1) pilihanStatus.selectedIndex = 0;
  tampilError("error-update", "");
  isiKodeDialog(dialogUpdate, aktif.kode);
  dialogUpdate.showModal();
}

formUpdate.addEventListener("submit", (e) => {
  e.preventDefault();
  const kode = aktif.kode;

  kirimForm(formUpdate, "error-update", async () => {
    const hasil = await request(urlLaporan(kode) + "/status", {
      method: "POST",
      body: {
        status: $("update-status").value,
        catatan: $("update-catatan").value.trim() || null,
      },
    });
    tampilkanDaftar();
    await muatSemua();
    tampilHasil("Status laporan diperbarui.", hasil);
  });
});

/* ── Dialog hapus ── */

const dialogHapus = $("dialog-hapus");
const formHapus = $("form-hapus");
let kodeDihapus = null;

// dipakai dari tombol Hapus di tabel maupun di panel detail
function bukaDialogHapus(kode) {
  kodeDihapus = kode;
  tampilError("error-hapus", "");
  isiKodeDialog(dialogHapus, kode);
  dialogHapus.showModal();
}

formHapus.addEventListener("submit", (e) => {
  e.preventDefault();
  const kode = kodeDihapus;

  kirimForm(formHapus, "error-hapus", async () => {
    await request(urlLaporan(kode), { method: "DELETE" });
    if (aktif && aktif.kode === kode) tampilkanDaftar();
    await muatSemua();
    tampilToast("Laporan dihapus.");
  });
});

/* ── Dialog laporan serupa ── */

const dialogSerupa = $("dialog-serupa");

// satu item daftar: kode, status, lokasi/tanggal, deskripsi. Semua lewat textContent
function buatItemSerupa(item) {
  const li = document.createElement("li");

  const atas = document.createElement("div");
  atas.className = "serupa-atas";
  const kode = document.createElement("span");
  kode.className = "serupa-kode";
  kode.textContent = item.kode_unik;
  atas.append(kode, buatBadge("status-badge", "status", item.status_terkini));

  const meta = document.createElement("p");
  meta.className = "serupa-meta";
  const tanggal = item.tanggal_lapor
    ? new Date(item.tanggal_lapor).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })
    : "";
  meta.textContent = `Lantai ${item.lantai}, ${item.ruang}` + (tanggal ? `, ${tanggal}` : "");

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

$("lihat-serupa-btn").addEventListener("click", async () => {
  if (!aktif) return;
  const kode = aktif.kode;
  const daftar = $("daftar-serupa");
  const loading = $("loading-serupa");
  const kosong = $("kosong-serupa");

  isiKodeDialog(dialogSerupa, kode);
  daftar.replaceChildren();
  daftar.hidden = true;
  kosong.hidden = true;
  loading.hidden = false;
  dialogSerupa.showModal();

  try {
    const data = await request(urlLaporan(kode) + "/serupa");
    if (data.length === 0) {
      kosong.textContent = "Tidak ada laporan serupa.";
      kosong.hidden = false;
    } else {
      daftar.replaceChildren(...data.map(buatItemSerupa));
      daftar.hidden = false;
    }
  } catch (e) {
    kosong.textContent = e.message;
    kosong.hidden = false;
  } finally {
    loading.hidden = true;
  }
});

// klik salah satu laporan serupa: tutup dialog, buka detail laporan itu
$("daftar-serupa").addEventListener("click", (e) => {
  const tombol = e.target.closest("button[data-kode]");
  if (!tombol || !aktif) return;
  dialogSerupa.close();
  bukaDetail(tombol.dataset.kode, aktif.tahap);
});

/* ── Mulai ── */
muatSemua();
