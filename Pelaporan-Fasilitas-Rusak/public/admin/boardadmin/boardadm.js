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
   Endpoint yang dipakai (ada di admin-routes.js):
   GET    /api/admin/laporan/menunggu         tabel laporan masuk
   GET    /api/admin/laporan/valid            tabel laporan valid
   GET    /api/admin/laporan/:kode            detail
   GET    /api/admin/laporan/:kode/serupa     daftar laporan serupa
   GET    /api/admin/foto/:id                 foto bukti
   POST   /api/admin/laporan/:kode/verifikasi { keputusan, prioritas, alasan }
   POST   /api/admin/laporan/:kode/status     { status, catatan }
   POST   /api/admin/laporan/:kode/pisahkan   lepas laporan yang salah digabung
   DELETE /api/admin/laporan/:kode
   ═════════════════════════════════════════════════════════ */

const $ = (id) => document.getElementById(id);
const API = "/api/admin/laporan";
// alamat tabel: "masuk" = menunggu verifikasi, "valid" = sudah diverifikasi
const URL_DAFTAR = { masuk: `${API}/menunggu`, valid: `${API}/valid` };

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
  timerToast = setTimeout(() => (toast.hidden = true), jenis === "error" ? 6000 : 3500);
}

// toast setelah status berubah; beri peringatan kalau WhatsApp ke pelapor gagal terkirim
// server mengirim wa_gagal (jumlah yang gagal) dan wa_total (jumlah pelapor yang dihubungi)
function tampilHasil(pesan, hasil) {
  const gagal = (hasil && hasil.wa_gagal) || 0;
  if (gagal === 0) return tampilToast(pesan + ".");

  const total = hasil.wa_total || gagal;
  const info =
    gagal >= total
      ? "namun gagal mengirim notifikasi WhatsApp ke pelapor."
      : `namun gagal mengirim notifikasi WhatsApp ke ${gagal} dari ${total} pelapor.`;
  tampilToast(`${pesan}, ${info}`, "error");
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

// data tiap tabel dari server disimpan di sini, supaya filter lantai tidak perlu minta ulang ke server
const dataDaftar = { masuk: [], valid: [] };
// lantai yang sedang dipilih di filter ("" = semua lantai)
let filterLantai = "";

// ini untuk menggambar ulang satu tabel sesuai filter lantai
function gambarTabel(tahap) {
  const tbody = $("daftar-" + tahap);
  const kosong = $("kosong-" + tahap);
  if (!kosong.dataset.teks) kosong.dataset.teks = kosong.textContent; // simpan teks kosong bawaan

  const data = dataDaftar[tahap].filter(
    (item) => filterLantai === "" || String(item.lantai) === filterLantai
  );
  tbody.replaceChildren(...data.map((item) => buatBaris(item, tahap === "valid")));

  if (data.length === 0 && filterLantai !== "" && dataDaftar[tahap].length > 0) {
    kosong.textContent = `Tidak ada laporan di Lantai ${filterLantai}.`;
  } else {
    kosong.textContent = kosong.dataset.teks;
  }
  kosong.hidden = data.length > 0;
}

// ini untuk mengisi dropdown lantai dari data kedua tabel (tanpa duplikat, urut kecil ke besar)
// kalau lantai yang sedang dipilih sudah tidak ada datanya, filter kembali ke "Semua lantai"
function isiFilterLantai() {
  const select = $("filter-lantai");
  const semua = [...dataDaftar.masuk, ...dataDaftar.valid].map((item) => String(item.lantai));
  const lantai = [...new Set(semua)].sort((a, b) => Number(a) - Number(b));
  if (filterLantai !== "" && !lantai.includes(filterLantai)) filterLantai = "";

  select.replaceChildren(new Option("Semua lantai", ""));
  lantai.forEach((n) => select.append(new Option("Lantai " + n, n)));
  select.value = filterLantai;
}

// ini untuk teks kecil di sebelah dropdown: jumlah laporan yang tampil
function perbaruiInfoFilter() {
  const info = $("filter-info");
  if (filterLantai === "") {
    info.textContent = "";
    return;
  }
  const cocok = (item) => String(item.lantai) === filterLantai;
  const masuk = dataDaftar.masuk.filter(cocok).length;
  const valid = dataDaftar.valid.filter(cocok).length;
  info.textContent = `Lantai ${filterLantai}: ${masuk} laporan masuk, ${valid} laporan valid`;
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
    dataDaftar[tahap] = await request(URL_DAFTAR[tahap]);
    gambarTabel(tahap);
  } catch (e) {
    kosong.textContent = e.message;
    kosong.hidden = false;
  } finally {
    loading.hidden = true;
  }
}

// ini untuk: begitu lantai dipilih, kedua tabel langsung disaring (tanpa minta ulang ke server)
$("filter-lantai").addEventListener("change", (e) => {
  filterLantai = e.target.value;
  gambarTabel("masuk");
  gambarTabel("valid");
  perbaruiInfoFilter();
});

const muatSemua = async () => {
  await Promise.all([muatDaftar("masuk"), muatDaftar("valid")]);
  // setelah kedua tabel termuat: isi ulang pilihan lantai, lalu saring ulang sesuai pilihan sekarang
  isiFilterLantai();
  gambarTabel("masuk");
  gambarTabel("valid");
  perbaruiInfoFilter();
};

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
    aktif = { kode: d.kode_unik, tahap, status: d.status_terkini, kodeInduk: d.kode_induk };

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
    isiTeks("hasil-nama", d.pelapor.nama);
    isiTeks("hasil-nim-nip", d.pelapor.nip_nim);
    isiTeks("hasil-wa", d.pelapor.no_wa);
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
    foto.forEach((idFoto, i) => {
      const src = `/api/admin/foto/${idFoto}`; // server hanya mengirim id foto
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

    // laporan yang tergabung ke laporan lain hanya bisa diproses lewat laporan utamanya
    const tergabung = Boolean(d.kode_induk);
    $("catatan-induk").hidden = !tergabung;
    $("ke-induk-btn").textContent = d.kode_induk || "";
    $("aksi-utama-btn").hidden = tergabung;
    $("hapus-detail-btn").hidden = tergabung;
    $("pisahkan-btn").hidden = !tergabung;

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
$("ke-induk-btn").addEventListener("click", () => aktif && aktif.kodeInduk && bukaDetail(aktif.kodeInduk, aktif.tahap));
$("hapus-detail-btn").addEventListener("click", () => aktif && bukaDialogHapus(aktif.kode));
$("pisahkan-btn").addEventListener("click", () => aktif && bukaDialogPisahkan());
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
    const hasil = await request(urlLaporan(kode) + "/verifikasi", {
      method: "POST",
      body: {
        keputusan,
        prioritas: keputusan === "terima" ? $("validasi-prioritas").value : null,
        alasan: keputusan === "tolak" ? $("validasi-alasan").value.trim() : null,
      },
    });
    tampilkanDaftar();
    await muatSemua();
    tampilHasil(keputusan === "terima" ? "Berhasil memvalidasi laporan" : "Berhasil menolak laporan", hasil);
  });
});

/* ── Dialog update status ── */

const dialogUpdate = $("dialog-update");
const formUpdate = $("form-update");

function bukaDialogUpdate() {
  formUpdate.reset();
  $("update-status").selectedIndex = 0; // "Pilih status baru"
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
    tampilHasil("Berhasil update status", hasil);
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

/* ── Dialog pisahkan (lepas laporan dari laporan utamanya) ── */

const dialogPisahkan = $("dialog-pisahkan");
const formPisahkan = $("form-pisahkan");

function bukaDialogPisahkan() {
  tampilError("error-pisahkan", "");
  isiKodeDialog(dialogPisahkan, aktif.kode);
  dialogPisahkan.showModal();
}

formPisahkan.addEventListener("submit", (e) => {
  e.preventDefault();
  const kode = aktif.kode;

  kirimForm(formPisahkan, "error-pisahkan", async () => {
    const hasil = await request(urlLaporan(kode) + "/pisahkan", { method: "POST" });
    tampilkanDaftar(); // laporan ini sekarang muncul di tabel Laporan Masuk
    await muatSemua();
    tampilHasil("Berhasil memisahkan laporan", hasil);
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
  atas.append(kode);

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

/* ── Profil admin: klik foto/nama = dialog foto besar ── */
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
    const res = await fetch("/api/admin/logout", { method: "POST", credentials: "same-origin" });
    // 401 = sesi sudah habis, tetap dianggap berhasil keluar
    if (!res.ok && res.status !== 401) throw new Error("gagal");
    window.location.replace("../admin.html"); // replace: halaman ini tidak bisa dibuka lagi dengan tombol Back
  } catch (e) {
    tombolKeluar.disabled = false;
    alert("Gagal keluar. Coba lagi.");
  }
});

/* ── Mulai ── */
muatSemua();