require("dotenv").config();
const mysql = require("mysql2/promise");

// Pool = kumpulan koneksi ke MySQL yang dipakai bergantian
module.exports = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT) || 3306, // TiDB Cloud memakai port 4000
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  // Di Vercel tiap instance function membuat pool sendiri, jadi dibuat kecil
  connectionLimit: Number(process.env.DB_POOL) || (process.env.VERCEL ? 3 : 10),
  enableKeepAlive: true,
  // TiDB Cloud wajib TLS. Isi DB_SSL=true di .env / Vercel; di MySQL lokal biarkan kosong.
  ssl: process.env.DB_SSL === "true" ? { minVersion: "TLSv1.2", rejectUnauthorized: true } : undefined,
});