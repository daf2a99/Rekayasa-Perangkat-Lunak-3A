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

/* ═════════════════════════════════════════════════════════
   PENILAIAN
   Kode laporan dibaca dari alamat halaman: rating.html?kode=FST-R-001
   Dikirim ke: POST /api/rating  { kode, bintang (0.5 - 5), ulasan }
   ═════════════════════════════════════════════════════════ */
const API_RATING = "/api/rating";

const rating = document.getElementById("rating");
const bintang = [...rating.querySelectorAll(".bintang")];
const teks = document.getElementById("nilai-rating");
const kirim = document.getElementById("kirim-rating");
const formRating = document.getElementById("form-rating");
const errorRating = document.getElementById("error-rating");
let nilai = 0;
let terkirim = false; // setelah terkirim, bintang dikunci

// ini untuk menggambar bintang sesuai angka, mis. 3.5 = 3 penuh + 1 setengah
function gambar(n) {
  bintang.forEach((b, i) => {
    const isi = Math.min(Math.max(n - i, 0), 1); // 0, 0.5, atau 1
    b.style.setProperty("--isi", isi * 100 + "%");
  });
}

// ini untuk memilih nilai: gambar ulang, ubah teks, buka tombol kirim
function pilihNilai(n) {
  nilai = n;
  gambar(nilai);
  teks.textContent = nilai.toFixed(1) + " / 5";
  rating.setAttribute("aria-valuenow", nilai);
  rating.setAttribute("aria-valuetext", nilai.toFixed(1) + " dari 5 bintang");
  kirim.disabled = false;
}

// ini untuk menghitung nilai dari posisi klik: separuh kiri bintang = .5, separuh kanan = penuh
function hitung(e) {
  const b = e.target.closest(".bintang");
  if (!b) return null;
  const kotak = b.getBoundingClientRect();
  const kiri = e.clientX - kotak.left < kotak.width / 2;
  return bintang.indexOf(b) + (kiri ? 0.5 : 1);
}

// mouse: pratinjau saat digeser, kembali ke nilai terpilih saat keluar
rating.addEventListener("mousemove", (e) => {
  if (terkirim) return;
  const n = hitung(e);
  if (n) gambar(n);
});
rating.addEventListener("mouseleave", () => gambar(nilai));
rating.addEventListener("click", (e) => {
  if (terkirim) return;
  const n = hitung(e);
  if (n) pilihNilai(n);
});

// keyboard: panah kiri/kanan geser 0.5
rating.addEventListener("keydown", (e) => {
  if (terkirim) return;
  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
  e.preventDefault();
  pilihNilai(Math.min(5, Math.max(0.5, nilai + (e.key === "ArrowRight" ? 0.5 : -0.5))));
});

/* ── Kirim penilaian ── */
function tampilError(pesan) {
  errorRating.textContent = pesan;
  errorRating.hidden = !pesan;
}

formRating.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (nilai < 0.5 || terkirim) return;

  const kode = new URLSearchParams(window.location.search).get("kode");
  if (!kode) return tampilError("Link penilaian tidak valid. Buka lewat link yang dikirim ke WhatsApp Anda.");

  const teksAwal = kirim.textContent;
  kirim.disabled = true;
  kirim.textContent = "Mengirim...";
  tampilError("");

  try {
    let res;
    try {
      res = await fetch(API_RATING, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kode, bintang: nilai, ulasan: document.getElementById("ulasan").value.trim() }),
      });
    } catch (err) {
      throw new Error("Tidak bisa terhubung ke server.");
    }
    let data = null;
    try {
      data = await res.json();
    } catch (err) {
      // respons tanpa isi
    }
    if (!res.ok) throw new Error((data && data.pesan) || "Gagal mengirim penilaian. Coba lagi.");

    // berhasil: ganti form dengan panel terima kasih
    terkirim = true;
    document.getElementById("hasil-nilai").textContent = "★ " + nilai.toFixed(1) + " / 5";
    document.getElementById("panel-form").hidden = true;
    document.getElementById("panel-terima-kasih").hidden = false;
    window.scrollTo({ top: 0 });
  } catch (err) {
    tampilError(err.message);
    kirim.disabled = false;
    kirim.textContent = teksAwal;
  }
});