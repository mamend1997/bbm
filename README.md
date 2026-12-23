# Sistem Manajemen Jual Beli BBM

Aplikasi Node.js + Express dengan PostgreSQL terkelola di Neon. Tabel dan data contoh dibuat otomatis saat server pertama kali tersambung.

## Jalankan lokal

1. Buat database PostgreSQL di Neon dan salin connection string pooled (`DATABASE_URL`) dari dashboard.
2. Salin `.env.example` sebagai `.env`, lalu isi `DATABASE_URL`, `JWT_SECRET` acak minimal 32 karakter, `ADMIN_EMAIL`, dan `ADMIN_PASSWORD`.
3. Jalankan:

   ```powershell
   npm install
   npm start
   ```

Buka `http://localhost:3000`. Jika database masih kosong, aplikasi membuat seed data; akun Admin menggunakan `ADMIN_EMAIL` dan `ADMIN_PASSWORD` dari environment.

Jika sebelumnya Anda memakai database SQLite lokal dan ingin mempertahankan isinya, pasang dependency development dengan `npm install`, isi `DATABASE_URL` Neon dan pastikan `DB_PATH` di `.env` menunjuk ke file SQLite lama, lalu jalankan `npm run migrate:sqlite` **sebelum** aplikasi pertama kali di-deploy. Skrip melakukan upsert seluruh tabel, termasuk users dan lampiran lokal; pastikan Neon project masih kosong atau tinjau perubahan data setelah migrasi.

## Deploy ke Neon + Render

1. Buat project Neon di region Singapura dan ambil connection string **pooled** dengan SSL (`DATABASE_URL`). Neon Free tidak memiliki masa kedaluwarsa 30 hari, tetapi memiliki batas kuota/penyimpanan dan dapat scale-to-zero saat idle.
2. Push source ke repository GitHub. Jangan commit `.env`, `node_modules/`, backup, atau file database lokal.
3. Di Render, buat Web Service dari repository tersebut. Blueprint [render.yaml](./render.yaml) sudah mengatur region Singapura, paket Free, build command `npm ci --omit=dev`, dan start command `npm start`.
4. Isi `DATABASE_URL` dan password Admin di Environment Variables Render. `JWT_SECRET` dibuat otomatis oleh Blueprint. Jangan gunakan connection string Neon tanpa SSL.
5. Setelah deploy, buka URL Render dan masuk dengan username `ADMIN_EMAIL` serta `ADMIN_PASSWORD`.

Render Free menidurkan web service setelah periode idle dan filesystem lokalnya sementara. Tabel `Lampiran` menyimpan unggahan sebagai data URL di PostgreSQL agar file tidak hilang saat restart; pertimbangkan penyimpanan object seperti Cloudflare R2 bila ukuran lampiran bertambah. File JSON dari endpoint backup disimpan sementara di filesystem Render, jadi unduh segera dan simpan salinan terpisah. Untuk backup database, gunakan ekspor/backup dari Neon.

Endpoint API utama tersedia di `/api`: login, data, CRUD record, pengaturan, unggahan lampiran, konfigurasi printer, reset data contoh, dan backup. Token dikirim sebagai `Authorization: Bearer <token>`.
