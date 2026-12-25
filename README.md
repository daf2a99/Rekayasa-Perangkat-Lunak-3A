# Benerin Donk

Benerin Donk adalah website pelaporan kerusakan fasilitas di Fakultas Sains dan Teknologi (FST) UIN Syarif Hidayatullah Jakarta. Mahasiswa dan dosen bisa melaporkan fasilitas yang rusak (AC, proyektor, kursi, toilet, dan lainnya) tanpa login, melacak perkembangan perbaikannya, lalu menilai hasilnya. Staf Sarpras menangani laporan, dan pimpinan memantau lewat dasbor.

> Branch ini adalah **versi publish**, yaitu versi yang sudah selesai, sudah diterima dosen pengampu, dan dipakai pengguna.

| | |
|---|---|
| Mata kuliah | Rekayasa Perangkat Lunak |
| Dosen pengampu | Dr. Dewi Khairani, M.Sc. |
| Kelas | 3A+D TI 25, Teknik Informatika, FST UIN Syarif Hidayatullah Jakarta |
| Kelompok | 9 |

| Anggota | NIM |
|---|---|
| Daffa Haqurrizqo Rabbany | 1251420091 |
| Naufal Fadhlan | 1251420023 |
| Ananda Ahmad Firjatullah | 1251420048 |
| Helmi Yahya Prasetyo (3D) | 1251420085 |

## Fitur

**Pelapor (tanpa login)**
- Mengisi form laporan: pilih kelompok dan barang, lantai dan ruang, tulis deskripsi, lampirkan 1–3 foto (JPG/PNG, maksimal 5 MB per foto, dikecilkan otomatis sebelum dikirim).
- Mendapat kode unik (misalnya `FST-R-001`) untuk melacak laporan.
- Melihat daftar laporan dan riwayat status lewat kode.
- Memberi rating 0,5–5,0 dan ulasan setelah laporan Selesai.

**Admin (Staf Sarpras)**
- **Filter lantai** di dasbor: memilih satu lantai menyaring kedua tabel sekaligus, sehingga laporan satu lantai bisa diteruskan ke pihak teknisi dalam satu kunjungan.
- Memvalidasi laporan: terima dengan prioritas (Kritis, Tinggi, Normal) atau tolak dengan alasan.
- Mengubah status: Menunggu Penanganan, Dalam Perbaikan, Menunggu Sparepart, Selesai.
- Melihat foto bukti dan laporan serupa yang tergabung, memisahkan yang salah gabung, dan menghapus laporan dengan alasan.
- Melihat riwayat perubahan.

**Pemimpin (Dekanat / Kaprodi)**
- Dasbor berisi status laporan, tingkat kepuasan, lantai dengan laporan terbanyak, tabel semua laporan, dan filter periode.
- Melihat riwayat perubahan.

**Otomatis**
- **Deteksi laporan serupa:** laporan baru yang barang dan ruangannya sama dengan laporan aktif, dan deskripsinya mirip (TF-IDF dan cosine similarity, ambang 0,5), digabung ke tiket yang sudah ada. Satu kerusakan tetap satu tiket, tetapi semua pelapor tetap dikabari.
- **Notifikasi WhatsApp:** dikirim lewat Fonnte saat laporan diverifikasi, status berubah, atau laporan dipisahkan. Pesan status Selesai memuat tautan rating.

## Teknologi dan penempatan

| Bagian | Dipakai | Keterangan |
|---|---|---|
| Frontend | HTML, CSS, JavaScript, Chart.js | Tanpa framework, disajikan dari folder `public/` |
| Backend | Node.js 20+, Express 5 | Berjalan di Vercel sebagai satu fungsi |
| **Database** | **TiDB Cloud** (kompatibel MySQL) | Database `benerin_publish`. Di komputer sendiri bisa memakai MySQL 8 |
| **Foto** | **Cloudinary** | Folder `benerin`, bertipe `authenticated` sehingga hanya admin yang login yang bisa melihat. Maksimal 3 foto per laporan, 5 MB per foto (batas satu permintaan di Vercel sekitar 4,5 MB, jadi foto dikecilkan di browser lebih dulu). Di komputer sendiri foto disimpan di folder `uploads/` |
| **Hosting** | **Vercel** | Satu project, Root Directory `Pelaporan-Fasilitas-Rusak`, deploy otomatis dari branch ini |
| WhatsApp | Fonnte | Webhook ke `/webhook` |

Ada dua deployment dari kode yang sama, dengan data yang terpisah:

| | Testing | Publish (branch ini) |
|---|---|---|
| Database | `benerin_testing` | `benerin_publish` |
| Folder foto | `benerin-testing` | `benerin` |
| WhatsApp | Hanya dicetak di log | Terkirim sungguhan |

Pengaturan dan kata sandi disimpan di Environment Variables Vercel, bukan di repository. Catatan operasional:

- Perubahan variabel baru berlaku setelah **Redeploy**.
- Foto memakai `CLOUDINARY_URL` (format `cloudinary://<api_key>:<api_secret>@<cloud_name>`) dan `CLOUDINARY_FOLDER`.
- Saat `.js` atau `.css` diubah, naikkan angka `?v=` di HTML yang memanggilnya agar browser tidak memakai salinan lama.

## Menjalankan di komputer sendiri

Prasyarat: Node.js 20 atau lebih baru dan MySQL 8.

```bash
cd Pelaporan-Fasilitas-Rusak
npm install

# buat database dan isi skema (tabel + 48 kategori + 166 ruangan)
mysql -u root -p -e "CREATE DATABASE benerin_donk CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p benerin_donk < database/skema.sql

# salin .env.example menjadi .env.lokal, isi nilainya, lalu jalankan
node --env-file=.env.lokal server.js
```

Buka `http://localhost:3000`. Contoh nama variabel yang perlu diisi ada di `.env.example`.
