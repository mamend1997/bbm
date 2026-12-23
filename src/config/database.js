const crypto = require('crypto');
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX) || 5,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 30000
});

pool.on('error', error => {
  console.error('Unexpected PostgreSQL pool error:', error);
});

const TABLES = {
  Pertalite: { pk: 'id', columns: { id: 'TEXT', hargaModal: 'DOUBLE PRECISION', fee: 'DOUBLE PRECISION', operasional: 'DOUBLE PRECISION', createdAt: 'TEXT' } },
  Pertamax: { pk: 'id', columns: { id: 'TEXT', hargaModal: 'DOUBLE PRECISION', fee: 'DOUBLE PRECISION', operasional: 'DOUBLE PRECISION', createdAt: 'TEXT' } },
  Solar: { pk: 'id', columns: { id: 'TEXT', hargaModal: 'DOUBLE PRECISION', fee: 'DOUBLE PRECISION', operasional: 'DOUBLE PRECISION', createdAt: 'TEXT' } },
  Dexlite: { pk: 'id', columns: { id: 'TEXT', hargaModal: 'DOUBLE PRECISION', fee: 'DOUBLE PRECISION', operasional: 'DOUBLE PRECISION', createdAt: 'TEXT' } },
  Pelanggan: { pk: 'id', columns: { id: 'TEXT', nama: 'TEXT', hp: 'TEXT', alamat: 'TEXT', createdAt: 'TEXT' } },
  Transaksi: {
    pk: 'id',
    columns: {
      id: 'TEXT', tanggal: 'TEXT', pelangganId: 'TEXT', produk: 'TEXT', liter: 'DOUBLE PRECISION',
      tipePenjualan: 'TEXT', kapasitasWadah: 'DOUBLE PRECISION', hargaSatuan: 'DOUBLE PRECISION',
      total: 'DOUBLE PRECISION', jumlahBayar: 'DOUBLE PRECISION', modalSatuan: 'DOUBLE PRECISION',
      laba: 'DOUBLE PRECISION', status: 'TEXT', catatan: 'TEXT', createdAt: 'TEXT'
    }
  },
  UtangPiutang: {
    pk: 'id',
    columns: {
      id: 'TEXT', tanggal: 'TEXT', pelangganId: 'TEXT', transaksiId: 'TEXT', jumlah: 'DOUBLE PRECISION',
      terbayar: 'DOUBLE PRECISION', sisa: 'DOUBLE PRECISION', status: 'TEXT', keterangan: 'TEXT', createdAt: 'TEXT'
    }
  },
  RiwayatBayarPiutang: {
    pk: 'id',
    columns: {
      id: 'TEXT', utangPiutangId: 'TEXT', tanggal: 'TEXT', jumlahBayar: 'DOUBLE PRECISION',
      keterangan: 'TEXT', createdAt: 'TEXT'
    }
  },
  Users: {
    pk: 'username',
    columns: {
      username: 'TEXT', nama: 'TEXT', role: 'TEXT', passwordHash: 'TEXT', salt: 'TEXT',
      passwordAwal: 'TEXT', aktif: 'TEXT', createdAt: 'TEXT'
    }
  },
  Activity: { pk: 'id', columns: { id: 'TEXT', user: 'TEXT', aksi: 'TEXT', keterangan: 'TEXT', createdAt: 'TEXT' } },
  Pengaturan: { pk: 'key', columns: { key: 'TEXT', value: 'TEXT' } },
  Lampiran: { pk: 'id', columns: { id: 'TEXT', refId: 'TEXT', namaFile: 'TEXT', url: 'TEXT', createdAt: 'TEXT' } },
  Pembelian: {
    pk: 'id',
    columns: {
      id: 'TEXT', tanggal: 'TEXT', namaSpbu: 'TEXT', produk: 'TEXT', liter: 'DOUBLE PRECISION',
      hargaSatuan: 'DOUBLE PRECISION', fee: 'DOUBLE PRECISION', total: 'DOUBLE PRECISION',
      catatan: 'TEXT', createdAt: 'TEXT'
    }
  },
  StokBBM: {
    pk: 'produk',
    columns: {
      produk: 'TEXT', stokMasuk: 'DOUBLE PRECISION', stokKeluar: 'DOUBLE PRECISION',
      stokTersisa: 'DOUBLE PRECISION', updatedAt: 'TEXT'
    }
  },
  PenyesuaianStok: {
    pk: 'id',
    columns: {
      id: 'TEXT', tanggal: 'TEXT', tipe: 'TEXT', dariProduk: 'TEXT', keProduk: 'TEXT',
      liter: 'DOUBLE PRECISION', keterangan: 'TEXT', petugas: 'TEXT', createdAt: 'TEXT'
    }
  }
};

const seedData = {
  Pertalite: [
    { id: 'PT-001', hargaModal: 10000, fee: 200, operasional: 150, createdAt: '01/01/2026' },
    { id: 'PT-002', hargaModal: 10500, fee: 200, operasional: 150, createdAt: '15/02/2026' }
  ],
  Pertamax: [
    { id: 'PX-001', hargaModal: 12500, fee: 300, operasional: 200, createdAt: '01/01/2026' },
    { id: 'PX-002', hargaModal: 12900, fee: 300, operasional: 200, createdAt: '15/02/2026' }
  ],
  Solar: [
    { id: 'SL-001', hargaModal: 6800, fee: 150, operasional: 100, createdAt: '01/01/2026' },
    { id: 'SL-002', hargaModal: 7000, fee: 150, operasional: 100, createdAt: '15/02/2026' }
  ],
  Dexlite: [
    { id: 'DX-001', hargaModal: 14500, fee: 250, operasional: 150, createdAt: '01/01/2026' },
    { id: 'DX-002', hargaModal: 14900, fee: 250, operasional: 150, createdAt: '15/02/2026' }
  ],
  Pelanggan: [
    { id: 'CUST-001', nama: 'Budi Santoso', hp: '081234567890', alamat: 'Jl. Sudirman No. 10, Jakarta', createdAt: '10/01/2026' },
    { id: 'CUST-002', nama: 'Siti Aminah', hp: '081987654321', alamat: 'Jl. Melati No. 5, Bandung', createdAt: '12/01/2026' },
    { id: 'CUST-003', nama: 'CV Maju Jaya', hp: '082111222333', alamat: 'Jl. Industri Raya No. 88, Surabaya', createdAt: '15/01/2026' }
  ],
  Transaksi: [
    { id: 'TRX-202602-0001', tanggal: '2026-02-18', pelangganId: 'CUST-001', produk: 'Pertalite', liter: 20, tipePenjualan: 'Tangki', kapasitasWadah: 0, hargaSatuan: 10000, total: 200000, jumlahBayar: 200000, modalSatuan: 10350, laba: -7000, status: 'Selesai', catatan: 'Isi full tank', createdAt: '18/02/2026' },
    { id: 'TRX-202602-0002', tanggal: '2026-02-19', pelangganId: 'CUST-002', produk: 'Pertamax', liter: 15, tipePenjualan: 'Jerigen', kapasitasWadah: 20, hargaSatuan: 13500, total: 202500, jumlahBayar: 50000, modalSatuan: 13000, laba: 7500, status: 'Tempo', catatan: 'Mobil pribadi', createdAt: '19/02/2026' },
    { id: 'TRX-202602-0003', tanggal: '2026-02-20', pelangganId: 'CUST-003', produk: 'Solar', liter: 100, tipePenjualan: 'Tangki', kapasitasWadah: 0, hargaSatuan: 6800, total: 680000, jumlahBayar: 680000, modalSatuan: 7050, laba: -25000, status: 'Selesai', catatan: 'Truk operasional', createdAt: '20/02/2026' }
  ],
  UtangPiutang: [
    { id: 'UP-202602-0001', tanggal: '2026-02-19', pelangganId: 'CUST-002', transaksiId: 'TRX-202602-0002', jumlah: 202500, terbayar: 50500, sisa: 152000, status: 'Belum Lunas', keterangan: 'Cicilan awal pembayaran tempo', createdAt: '19/02/2026' }
  ],
  RiwayatBayarPiutang: [
    { id: 'BP-202602-0001', utangPiutangId: 'UP-202602-0001', tanggal: '2026-02-19', jumlahBayar: 50500, keterangan: 'Pembayaran awal saat transaksi', createdAt: '19/02/2026' }
  ],
  Activity: [
    { id: 'ACT-1', user: 'admin', aksi: 'Inisialisasi', keterangan: 'Sistem dibuat dan diatur ulang', createdAt: '01/01/2026' }
  ],
  Pengaturan: [
    { key: 'namaSpbu', value: 'SPBU Berkah Mandiri 34.123.45' },
    { key: 'alamatSpbu', value: 'Jl. Raya Bypass KM 14, Jakarta Timur' },
    { key: 'telpSpbu', value: '021-5558899' }
  ],
  Lampiran: [],
  Pembelian: [
    { id: 'PB-202602-0001', tanggal: '2026-02-17', namaSpbu: 'SPBU Pertamina 34.123', produk: 'Pertalite', liter: 5000, hargaSatuan: 10000, fee: 200, total: 51000000, catatan: 'Pasokan rutin mingguan', createdAt: '17/02/2026' },
    { id: 'PB-202602-0002', tanggal: '2026-02-18', namaSpbu: 'SPBU Pertamina 34.123', produk: 'Pertamax', liter: 3000, hargaSatuan: 12500, fee: 300, total: 38400000, catatan: 'Pasokan Pertamax', createdAt: '18/02/2026' }
  ],
  StokBBM: [
    { produk: 'Pertalite', stokMasuk: 5000, stokKeluar: 20, stokTersisa: 4980, updatedAt: '18/02/2026' },
    { produk: 'Pertamax', stokMasuk: 3000, stokKeluar: 15, stokTersisa: 2985, updatedAt: '19/02/2026' },
    { produk: 'Solar', stokMasuk: 5000, stokKeluar: 100, stokTersisa: 4900, updatedAt: '20/02/2026' },
    { produk: 'Dexlite', stokMasuk: 3000, stokKeluar: 0, stokTersisa: 3000, updatedAt: '20/02/2026' }
  ],
  PenyesuaianStok: [
    { id: 'ADJ-202602-0001', tanggal: '2026-02-20', tipe: 'Transfer Stok', dariProduk: 'Pertalite', keProduk: 'Pertamax', liter: 200, keterangan: 'Pemindahan stok Pertalite ke Pertamax', petugas: 'admin', createdAt: '20/02/2026' }
  ]
};

function quote(identifier) {
  return `"${identifier.replace(/"/g, '""')}"`;
}

function sha256Password(password, salt) {
  return crypto.createHash('sha256').update(`${salt}${password}`).digest('hex');
}

async function execute(text, values = [], client = pool) {
  return client.query(text, values);
}

async function withTransaction(callback) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function insertRows(table, rows, client) {
  if (!rows.length) return;
  const columns = Object.keys(TABLES[table].columns);
  const values = [];
  const placeholders = rows.map(row => {
    const rowPlaceholders = columns.map(column => {
      values.push(row[column] === undefined ? null : row[column]);
      return `$${values.length}`;
    });
    return `(${rowPlaceholders.join(', ')})`;
  });
  await execute(
    `INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES ${placeholders.join(', ')} ON CONFLICT DO NOTHING`,
    values,
    client
  );
}

async function initializeDatabase({ seed = true } = {}) {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL wajib diatur untuk koneksi PostgreSQL Neon.');
  }
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET wajib diatur dengan nilai acak minimal 32 karakter.');
  }
  if (!process.env.ADMIN_PASSWORD) {
    throw new Error('ADMIN_PASSWORD wajib diatur sebelum aplikasi dijalankan.');
  }

  await execute('SELECT 1');
  for (const [table, config] of Object.entries(TABLES)) {
    const definitions = Object.entries(config.columns)
      .map(([column, type]) => `${quote(column)} ${type}${column === config.pk ? ' PRIMARY KEY' : ''}`)
      .join(', ');
    await execute(`CREATE TABLE IF NOT EXISTS ${quote(table)} (${definitions})`);
  }
  await execute('CREATE TABLE IF NOT EXISTS "AppMeta" ("key" TEXT PRIMARY KEY, "value" TEXT)');

  if (!seed) return;

  await withTransaction(async client => {
    const sampleIds = {};
    for (const [table, rows] of Object.entries(seedData)) {
      const { rows: countRows } = await execute(`SELECT COUNT(*)::int AS count FROM ${quote(table)}`, [], client);
      if (countRows[0].count !== 0) continue;
      await insertRows(table, rows, client);
      if (!['Pengaturan', 'StokBBM', 'Lampiran'].includes(table)) {
        sampleIds[table] = rows.map(row => row[TABLES[table].pk]);
      }
    }

    const adminExists = await execute('SELECT username FROM "Users" WHERE username = $1', ['admin'], client);
    if (!adminExists.rowCount) {
      const salt = crypto.randomBytes(16).toString('hex');
      await execute(`INSERT INTO "Users"
        (username, nama, role, "passwordHash", salt, "passwordAwal", aktif, "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
        'admin', 'Administrator Utama', 'Admin / Pemilik',
        sha256Password(process.env.ADMIN_PASSWORD || 'admin123', salt), salt, '', 'true', '01/01/2026'
      ], client);
    }

    for (const user of [
      { username: 'kasir1', nama: 'Dewi Kasir', role: 'Kasir', password: 'kasir123' },
      { username: 'staf1', nama: 'Eko Staf', role: 'Staf', password: 'staf123' }
    ]) {
      const exists = await execute('SELECT username FROM "Users" WHERE username = $1', [user.username], client);
      if (exists.rowCount) continue;
      const salt = crypto.randomBytes(16).toString('hex');
      await execute(`INSERT INTO "Users"
        (username, nama, role, "passwordHash", salt, "passwordAwal", aktif, "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [
        user.username, user.nama, user.role, sha256Password(user.password, salt), salt,
        '', 'true', '01/01/2026'
      ], client);
    }

    if (Object.keys(sampleIds).length) {
      await execute(`INSERT INTO "AppMeta" ("key", "value") VALUES ($1, $2)
        ON CONFLICT ("key") DO NOTHING`, ['SAMPLE_IDS', JSON.stringify(sampleIds)], client);
    }
  });
}

module.exports = { pool, TABLES, execute, withTransaction, initializeDatabase, sha256Password, quote };
