require("dotenv").config();
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const sharp = require("sharp");

/* Penyimpanan foto bukti. Dua mode, dipilih otomatis lewat .env:
   - CLOUDINARY_URL terisi (atau tiga env CLOUDINARY_CLOUD_NAME, _API_KEY, _API_SECRET)
                      -> foto diunggah ke Cloudinary (untuk Vercel, disk-nya read-only)
   - kosong           -> foto disimpan di folder uploads/ seperti sebelumnya (lokal / VPS)
   Nilai yang disimpan di kolom foto_laporan.path_file:
   - lokal      : "uploads/<uuid>.jpg"
   - Cloudinary : "benerin/<uuid>" (public_id) */

const PAKAI_CLOUDINARY = Boolean(process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_URL);
const FOLDER_UPLOAD = path.join(__dirname, "uploads");
const FOLDER_CLOUD = process.env.CLOUDINARY_FOLDER || "benerin";

let cloudinary = null;
if (PAKAI_CLOUDINARY) {
  cloudinary = require("cloudinary").v2;
  if (process.env.CLOUDINARY_CLOUD_NAME) {
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  } else {
    // cloud name, API key, dan secret dibaca otomatis dari CLOUDINARY_URL
    cloudinary.config({ secure: true });
  }
}

// Foto kiriman pelapor -> JPEG maks lebar 1280 px. Gagal kalau file bukan gambar yang valid.
async function kompres(buffer) {
  try {
    return await sharp(buffer)
      .rotate()                                          // luruskan orientasi dari HP
      .resize({ width: 1280, withoutEnlargement: true }) // maks lebar 1280 px
      .jpeg({ quality: 80 })
      .toBuffer();
  } catch (e) {
    throw Object.assign(new Error("FOTO_RUSAK"), { kode: "FOTO_RUSAK" });
  }
}

// Kompres lalu simpan satu foto. Hasil: { path, kb } (siap dimasukkan ke foto_laporan)
async function simpanFoto(buffer) {
  const data = await kompres(buffer);
  const nama = crypto.randomUUID();
  const kb = Math.ceil(data.length / 1024);

  if (PAKAI_CLOUDINARY) {
    // type "authenticated": foto tidak bisa dibuka lewat URL biasa, hanya lewat URL bertanda tangan
    const hasil = await new Promise((ok, gagal) => {
      cloudinary.uploader
        .upload_stream(
          { folder: FOLDER_CLOUD, public_id: nama, type: "authenticated", resource_type: "image" },
          (err, res) => (err ? gagal(err) : ok(res))
        )
        .end(data);
    });
    return { path: hasil.public_id, kb };
  }

  fs.mkdirSync(FOLDER_UPLOAD, { recursive: true });
  await fs.promises.writeFile(path.join(FOLDER_UPLOAD, nama + ".jpg"), data);
  return { path: "uploads/" + nama + ".jpg", kb };
}

// Hapus satu foto. Gagal hapus tidak dianggap masalah (tidak melempar error).
async function hapusFoto(pathFoto) {
  try {
    if (pathFoto.startsWith("uploads/")) {
      await fs.promises.unlink(path.resolve(__dirname, pathFoto));
    } else if (PAKAI_CLOUDINARY) {
      await cloudinary.uploader.destroy(pathFoto, { type: "authenticated", resource_type: "image" });
    }
  } catch (e) {
    console.error("Gagal menghapus foto", pathFoto, e.message);
  }
}

// Untuk route admin/pemimpin yang menampilkan foto:
// - foto lokal      -> { lokal: "<path file di disk>" } (kirim pakai res.sendFile)
// - foto Cloudinary -> { url: "<URL bertanda tangan>" }  (arahkan pakai res.redirect)
function lokasiFoto(pathFoto) {
  if (pathFoto.startsWith("uploads/")) {
    const berkas = path.resolve(__dirname, pathFoto);
    if (!berkas.startsWith(FOLDER_UPLOAD + path.sep)) return null;
    return { lokal: berkas };
  }
  if (!PAKAI_CLOUDINARY) return null;
  return {
    url: cloudinary.url(pathFoto, {
      type: "authenticated",
      resource_type: "image",
      format: "jpg",
      sign_url: true,
      secure: true,
    }),
  };
}

module.exports = { simpanFoto, hapusFoto, lokasiFoto, FOLDER_UPLOAD };
