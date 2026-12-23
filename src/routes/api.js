const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { pool, TABLES, execute, withTransaction, sha256Password, quote } = require('../config/database');
const auth = require('../middleware/auth');

const router = express.Router();
const products = ['Pertalite', 'Pertamax', 'Solar', 'Dexlite'];
const printerDefault = { mode: 'browser', width: '58', android: 'rawbt' };
const roleOwner = 'Admin / Pemilik';
const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.get('/health', (req, res) => {
  res.json({ ok: true, status: 'ok' });
});

function dateLabel() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta' }).format(new Date());
}

function quoteTable(table) {
  if (!TABLES[table]) throw new Error(`Tabel tidak diizinkan: ${table}`);
  return quote(table);
}

async function nextId(prefix, table, client) {
  const ym = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit'
  }).format(new Date()).replace('-', '');
  const fullPrefix = `${prefix}-${ym}-`;
  const idColumn = TABLES[table].pk;
  await execute('SELECT pg_advisory_xact_lock(hashtext($1))', [`${table}:${fullPrefix}`], client);
  const { rows } = await execute(
    `SELECT ${quote(idColumn)} AS id FROM ${quoteTable(table)} WHERE ${quote(idColumn)} LIKE $1`,
    [`${fullPrefix}%`],
    client
  );
  const max = rows.reduce((value, row) => {
    const sequence = Number(String(row.id).slice(fullPrefix.length));
    return Number.isFinite(sequence) ? Math.max(value, sequence) : value;
  }, 0);
  return `${fullPrefix}${String(max + 1).padStart(4, '0')}`;
}

async function logActivity(user, action, detail, client) {
  await execute(
    'INSERT INTO "Activity" (id, "user", aksi, keterangan, "createdAt") VALUES ($1, $2, $3, $4, $5)',
    [`ACT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`, user, action, detail, dateLabel()],
    client
  );
}

function safeEqual(first, second) {
  const left = Buffer.from(String(first));
  const right = Buffer.from(String(second));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function fail(res, error, status = 400) {
  return res.status(status).json({ ok: false, error });
}

function requireRole(req, res, roles, message) {
  if (!roles.includes(req.user.role)) {
    fail(res, message, 403);
    return false;
  }
  return true;
}

async function latestProductPrice(product, client) {
  if (!TABLES[product]) return { hargaModal: 0, fee: 0, operasional: 0 };
  const { rows } = await execute(
    `SELECT "hargaModal", fee, operasional FROM ${quoteTable(product)} ORDER BY id DESC LIMIT 1`,
    [],
    client
  );
  return rows[0] || { hargaModal: 0, fee: 0, operasional: 0 };
}

function prepareRecord(table, input, existing = {}) {
  const record = { ...existing };
  Object.keys(TABLES[table].columns).forEach(key => {
    if (Object.prototype.hasOwnProperty.call(input, key)) record[key] = input[key];
  });
  return record;
}

async function insertRecord(table, record, client) {
  const columns = Object.keys(TABLES[table].columns);
  const values = columns.map(column => record[column] === undefined ? null : record[column]);
  const placeholders = values.map((value, index) => `$${index + 1}`).join(', ');
  await execute(
    `INSERT INTO ${quoteTable(table)} (${columns.map(quote).join(', ')}) VALUES (${placeholders})`,
    values,
    client
  );
}

async function updateRecord(table, id, record, client) {
  const config = TABLES[table];
  const columns = Object.keys(config.columns).filter(column => column !== config.pk);
  const values = columns.map(column => record[column] === undefined ? null : record[column]);
  values.push(id);
  await execute(
    `UPDATE ${quoteTable(table)} SET ${columns.map((column, index) => `${quote(column)} = $${index + 1}`).join(', ')} WHERE ${quote(config.pk)} = $${values.length}`,
    values,
    client
  );
}

async function stockTotals(client) {
  const incoming = Object.fromEntries(products.map(product => [product, 0]));
  const outgoing = Object.fromEntries(products.map(product => [product, 0]));
  const purchases = await execute('SELECT produk, SUM(liter) AS liter FROM "Pembelian" GROUP BY produk', [], client);
  purchases.rows.forEach(row => {
    if (Object.prototype.hasOwnProperty.call(incoming, row.produk)) incoming[row.produk] += Number(row.liter) || 0;
  });

  const transactions = await execute('SELECT produk, liter FROM "Transaksi"', [], client);
  transactions.rows.forEach(row => {
    const matches = Array.from(String(row.produk || '').matchAll(/([^,]+?)\s*\(([\d.]+)L\)/g));
    if (matches.length) {
      matches.forEach(match => {
        const product = match[1].trim();
        if (Object.prototype.hasOwnProperty.call(outgoing, product)) outgoing[product] += Number(match[2]) || 0;
      });
    } else {
      const product = String(row.produk || '').trim();
      if (Object.prototype.hasOwnProperty.call(outgoing, product)) outgoing[product] += Number(row.liter) || 0;
    }
  });

  const adjustments = await execute('SELECT tipe, "dariProduk", "keProduk", liter FROM "PenyesuaianStok"', [], client);
  adjustments.rows.forEach(row => {
    const liters = Number(row.liter) || 0;
    if (row.tipe === 'Transfer Stok') {
      if (Object.prototype.hasOwnProperty.call(outgoing, row.dariProduk)) outgoing[row.dariProduk] += liters;
      if (Object.prototype.hasOwnProperty.call(incoming, row.keProduk)) incoming[row.keProduk] += liters;
    } else if (row.tipe === 'Koreksi Tambah' || row.tipe === 'Tambah Stok') {
      if (Object.prototype.hasOwnProperty.call(incoming, row.keProduk)) incoming[row.keProduk] += liters;
    } else if (row.tipe === 'Koreksi Kurang' || row.tipe === 'Kurang Stok') {
      if (Object.prototype.hasOwnProperty.call(outgoing, row.keProduk)) outgoing[row.keProduk] += liters;
    }
  });

  const upsert = `INSERT INTO "StokBBM" (produk, "stokMasuk", "stokKeluar", "stokTersisa", "updatedAt")
    VALUES ($1, $2, $3, $4, $5) ON CONFLICT (produk) DO UPDATE SET
    "stokMasuk" = EXCLUDED."stokMasuk", "stokKeluar" = EXCLUDED."stokKeluar",
    "stokTersisa" = EXCLUDED."stokTersisa", "updatedAt" = EXCLUDED."updatedAt"`;
  const today = dateLabel();
  for (const product of products) {
    await execute(upsert, [
      product, incoming[product], outgoing[product], incoming[product] - outgoing[product], today
    ], client);
  }
}

async function recalculateStockIfNeeded(table, client) {
  if (['Transaksi', 'Pembelian', 'PenyesuaianStok'].includes(table)) await stockTotals(client);
}

async function setTransactionFinancials(record, existing, client) {
  const type = record.tipePenjualan || 'Tangki';
  const liters = Number(record.liter) || 0;
  const capacity = Number(record.kapasitasWadah) || 0;
  const inputPrice = Number(record.hargaSatuan) || 0;
  let adjustedLiters = liters;
  let total;
  let unitPrice;
  if (type === 'Jerigen' || type === 'Drum') {
    const quantity = Number(capacity > 0 ? liters / capacity : 1) || 1;
    if (capacity > 0) adjustedLiters = quantity * capacity;
    total = quantity * inputPrice;
    unitPrice = adjustedLiters > 0 ? inputPrice / (capacity || 1) : inputPrice;
  } else {
    total = adjustedLiters * inputPrice;
    unitPrice = inputPrice;
  }
  record.liter = adjustedLiters;
  record.hargaSatuan = unitPrice;
  record.total = total;

  const paidInput = record.jumlahBayar !== undefined && record.jumlahBayar !== ''
    ? Number(record.jumlahBayar)
    : (existing && existing.jumlahBayar !== undefined ? Number(existing.jumlahBayar) : total);
  record.jumlahBayar = Number.isFinite(paidInput) ? paidInput : total;
  record.status = record.jumlahBayar < total ? 'Tempo' : (record.status || 'Selesai');

  const price = await latestProductPrice(record.produk, client);
  const base = Number(record.hargaModal !== undefined ? record.hargaModal : price.hargaModal) || 0;
  const fee = Number(record.fee !== undefined ? record.fee : price.fee) || 0;
  const operational = Number(record.operasional !== undefined ? record.operasional : price.operasional) || 0;
  record.modalSatuan = base + fee + operational;
  record.laba = total - adjustedLiters * record.modalSatuan;
}

async function normalizeItems(input, client) {
  const items = input.items;
  let grandTotal = 0;
  let totalLiters = 0;
  let totalProfit = 0;
  const productSummary = [];
  const lines = [];
  for (const item of items) {
    let liters = Number(item.liter) || 0;
    const price = Number(item.hargaSatuan) || 0;
    const capacity = Number(item.kapasitasWadah) || 0;
    const type = item.tipePenjualan || 'Tangki';
    let total;
    if (type === 'Jerigen' || type === 'Drum') {
      const quantity = Number(capacity > 0 ? liters / capacity : 1) || 1;
      if (capacity > 0) liters = quantity * capacity;
      total = quantity * price;
    } else {
      total = liters * price;
    }
    const costs = await latestProductPrice(item.produk, client);
    const unitCost = (Number(costs.hargaModal) || 0) + (Number(costs.fee) || 0) + (Number(costs.operasional) || 0);
    const profit = total - liters * unitCost;
    grandTotal += total;
    totalLiters += liters;
    totalProfit += profit;
    productSummary.push(`${item.produk} (${liters}L)`);
    lines.push(`${item.produk} - ${liters}L - ${type} - Rp ${total.toLocaleString('id-ID')}`);
  }
  const paid = input.jumlahBayar !== undefined && input.jumlahBayar !== '' ? Number(input.jumlahBayar) : grandTotal;
  return {
    ...input,
    produk: productSummary.join(', '),
    liter: totalLiters,
    tipePenjualan: items.length === 1 ? (items[0].tipePenjualan || 'Tangki') : 'Gabungan',
    kapasitasWadah: items.length === 1 ? Number(items[0].kapasitasWadah) || 0 : 0,
    hargaSatuan: totalLiters > 0 ? grandTotal / totalLiters : 0,
    total: grandTotal,
    jumlahBayar: Number.isFinite(paid) ? paid : grandTotal,
    modalSatuan: totalLiters > 0 ? (grandTotal - totalProfit) / totalLiters : 0,
    laba: totalProfit,
    status: paid < grandTotal ? 'Tempo' : 'Selesai',
    catatan: `${input.catatan ? `${input.catatan} | ` : ''}Rincian: ${lines.join('; ')}`
  };
}

async function createDebtForTransaction(record, now, client) {
  const total = Number(record.total) || 0;
  const paid = Number(record.jumlahBayar) || 0;
  const balance = Math.max(0, total - paid);
  if (!(balance > 0 || record.status === 'Tempo')) return;
  const debtId = await nextId('UP', 'UtangPiutang', client);
  await insertRecord('UtangPiutang', {
    id: debtId, tanggal: record.tanggal || now, pelangganId: record.pelangganId || '',
    transaksiId: record.id, jumlah: total, terbayar: paid, sisa: balance,
    status: balance === 0 ? 'Lunas' : 'Belum Lunas',
    keterangan: 'Penjualan Tempo / Kurang Bayar (Otomatis)', createdAt: now
  }, client);
  if (paid > 0) {
    await insertRecord('RiwayatBayarPiutang', {
      id: await nextId('BP', 'RiwayatBayarPiutang', client),
      utangPiutangId: debtId, tanggal: record.tanggal || now, jumlahBayar: paid,
      keterangan: 'Pembayaran awal saat transaksi', createdAt: now
    }, client);
  }
}

async function recalculateTransactionDebt(id, record, now, client) {
  const result = await execute('SELECT * FROM "UtangPiutang" WHERE "transaksiId" = $1', [id], client);
  const debt = result.rows[0];
  const total = Number(record.total) || 0;
  const paidFromTransaction = Number(record.jumlahBayar) || 0;
  if (total - paidFromTransaction <= 0) {
    if (debt) {
      await execute('DELETE FROM "RiwayatBayarPiutang" WHERE "utangPiutangId" = $1', [debt.id], client);
      await execute('DELETE FROM "UtangPiutang" WHERE id = $1', [debt.id], client);
    }
    return;
  }
  if (!debt) {
    await createDebtForTransaction(record, now, client);
    return;
  }
  const paid = Math.max(Number(debt.terbayar) || 0, paidFromTransaction);
  const balance = Math.max(0, total - paid);
  await execute(`UPDATE "UtangPiutang" SET tanggal = $1, "pelangganId" = $2, jumlah = $3,
    terbayar = $4, sisa = $5, status = $6 WHERE id = $7`, [
    record.tanggal || now, record.pelangganId || '', total, paid, balance,
    balance === 0 ? 'Lunas' : 'Belum Lunas', debt.id
  ], client);
}

router.post('/login', asyncRoute(async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || typeof password !== 'string') return fail(res, 'Username atau password salah.');
  const configuredEmail = process.env.ADMIN_EMAIL || 'admin';
  const configuredPassword = process.env.ADMIN_PASSWORD || 'admin123';
  let user;

  if ((username === configuredEmail || username === 'admin') && safeEqual(password, configuredPassword)) {
    user = { username: 'admin', nama: 'Administrator', role: roleOwner };
  } else {
    const { rows } = await execute('SELECT * FROM "Users" WHERE username = $1', [username]);
    const saved = rows[0];
    if (saved && ['true', '1'].includes(String(saved.aktif).toLowerCase())
      && saved.passwordHash && safeEqual(sha256Password(password, saved.salt), saved.passwordHash)) {
      user = { username: saved.username, nama: saved.nama, role: saved.role };
    }
  }
  if (!user) return fail(res, 'Username atau password salah, atau akun dinonaktifkan.', 401);

  const token = jwt.sign({
    u: user.username, username: user.username, name: user.nama, role: user.role
  }, process.env.JWT_SECRET, { expiresIn: '12h' });
  await withTransaction(client => logActivity(user.username, 'Sign-in', `${user.role} masuk ke sistem`, client));
  return res.json({ ok: true, token, user });
}));

router.get('/data', auth, asyncRoute(async (req, res) => {
  const data = {};
  await Promise.all(Object.keys(TABLES).map(async table => {
    const { rows } = await execute(`SELECT * FROM ${quoteTable(table)}`);
    data[table] = table === 'Users'
      ? rows.map(({ passwordHash, salt, passwordAwal, ...user }) => ({
        ...user, passwordHash: '', salt: '', passwordAwal: ''
      }))
      : rows;
  }));
  data.settingsObj = Object.fromEntries(
    data.Pengaturan.filter(setting => setting.key !== 'CS_PRINTER').map(setting => [setting.key, setting.value])
  );
  data.currentUser = req.user;
  return res.json({ ok: true, data });
}));

router.post('/records/:table', auth, asyncRoute(async (req, res) => {
  const table = req.params.table;
  if (!TABLES[table]) return fail(res, `Sheet tidak ditemukan: ${table}`, 404);
  if (table === 'Users' && !requireRole(req, res, [roleOwner], 'Hanya Admin yang dapat mengelola pengguna.')) return;
  const input = req.body || {};
  const now = dateLabel();

  try {
    const id = await withTransaction(async client => {
      if (table === 'Transaksi' && Array.isArray(input.items) && input.items.length) {
        let record = await normalizeItems(input, client);
        record.id = record.id || await nextId('TRX', 'Transaksi', client);
        record.tanggal = record.tanggal || now;
        record.createdAt = record.createdAt || now;
        record = prepareRecord(table, record);
        await insertRecord(table, record, client);
        await createDebtForTransaction(record, now, client);
        await recalculateStockIfNeeded(table, client);
        await logActivity(req.user.u || req.user.username, 'Tambah', `Menambah data ${table} (${record.id})`, client);
        return record.id;
      }

      let record = prepareRecord(table, input);
      const prefixes = {
        Transaksi: 'TRX', Pembelian: 'PB', UtangPiutang: 'UP',
        PenyesuaianStok: 'ADJ', RiwayatBayarPiutang: 'BP'
      };
      if (!record[TABLES[table].pk]) {
        record[TABLES[table].pk] = prefixes[table]
          ? await nextId(prefixes[table], table, client)
          : `${({ Pertalite: 'PT', Pertamax: 'PX', Solar: 'SL', Dexlite: 'DX', Pelanggan: 'CUST', Lampiran: 'ATT' })[table] || 'REC'}-${Date.now()}`;
      }
      record.createdAt = record.createdAt || now;

      if (table === 'Transaksi') {
        await setTransactionFinancials(record, null, client);
        record.tanggal = record.tanggal || now;
      } else if (table === 'Pembelian') {
        const liters = Number(record.liter) || 0;
        let price = Number(record.hargaSatuan) || 0;
        let fee = Number(record.fee) || 0;
        if (price <= 0 && record.produk) {
          const defaults = await latestProductPrice(record.produk, client);
          price = Number(defaults.hargaModal) || 0;
          if (fee <= 0) fee = Number(defaults.fee) || 0;
          record.hargaSatuan = price;
          record.fee = fee;
        }
        record.total = liters * (price + fee);
        record.tanggal = record.tanggal || now;
      } else if (table === 'Users') {
        if (!record.passwordHash && record.passwordAwal) {
          record.salt = crypto.randomBytes(16).toString('hex');
          record.passwordHash = sha256Password(record.passwordAwal, record.salt);
        }
        record.passwordAwal = '';
      }
      await insertRecord(table, record, client);
      if (table === 'Transaksi') await createDebtForTransaction(record, now, client);
      await recalculateStockIfNeeded(table, client);
      await logActivity(
        req.user.u || req.user.username, 'Tambah',
        `Menambah data ${table} (${record[TABLES[table].pk]})`, client
      );
      return record[TABLES[table].pk];
    });
    return res.json({ ok: true, id });
  } catch (error) {
    if (error.code === '23505') return fail(res, 'ID atau username sudah digunakan.');
    throw error;
  }
}));

router.put('/records/:table/:id', auth, asyncRoute(async (req, res) => {
  const { table, id } = req.params;
  if (!TABLES[table]) return fail(res, `Sheet tidak ditemukan: ${table}`, 404);
  if (table === 'Users' && !requireRole(req, res, [roleOwner, 'Admin'], 'Hanya Admin yang dapat mengubah pengaturan akun.')) return;
  if (table === 'Transaksi' && req.user.role === 'Staf') return fail(res, 'Staf tidak dapat mengubah transaksi.', 403);
  const { rows } = await execute(`SELECT * FROM ${quoteTable(table)} WHERE ${quote(TABLES[table].pk)} = $1`, [id]);
  const current = rows[0];
  if (!current) return fail(res, `Data dengan ID ${id} tidak ditemukan.`, 404);
  const input = req.body || {};
  const now = dateLabel();

  await withTransaction(async client => {
    const record = prepareRecord(table, input, current);
    if (table === 'UtangPiutang' && input.terbayar !== undefined) {
      const currentPaid = Number(current.terbayar) || 0;
      const amount = Number(input.terbayar) || 0;
      record.terbayar = input.isCumulative ? currentPaid + amount : amount;
      record.sisa = Math.max(0, (Number(current.jumlah) || 0) - record.terbayar);
      record.status = record.sisa === 0 ? 'Lunas' : 'Belum Lunas';
    }
    if (table === 'Transaksi') {
      await setTransactionFinancials(record, current, client);
      record.status = record.jumlahBayar < record.total ? 'Tempo' : (input.status || 'Selesai');
    } else if (table === 'Pembelian') {
      record.total = (Number(record.liter) || 0) * ((Number(record.hargaSatuan) || 0) + (Number(record.fee) || 0));
    } else if (table === 'Users') {
      if (input.passwordAwal) {
        record.salt = crypto.randomBytes(16).toString('hex');
        record.passwordHash = sha256Password(input.passwordAwal, record.salt);
      } else {
        record.passwordHash = current.passwordHash;
        record.salt = current.salt;
      }
      record.passwordAwal = '';
    }

    await updateRecord(table, id, record, client);
    if (table === 'Transaksi') await recalculateTransactionDebt(id, record, now, client);
    await recalculateStockIfNeeded(table, client);
    await logActivity(req.user.u || req.user.username, 'Ubah', `Mengubah data ${table} (${id})`, client);
  });
  return res.json({ ok: true });
}));

router.delete('/penyesuaian-stok/:id', auth, asyncRoute(async (req, res) => {
  if (req.user.role === 'Staf') return fail(res, 'Staf tidak berhak menghapus riwayat penyesuaian stok', 403);
  const { rowCount } = await withTransaction(async client => {
    const result = await execute('DELETE FROM "PenyesuaianStok" WHERE id = $1', [req.params.id], client);
    if (result.rowCount) {
      await stockTotals(client);
      await logActivity(req.user.u || req.user.username, 'Hapus', `Menghapus penyesuaian stok (${req.params.id})`, client);
    }
    return result;
  });
  if (!rowCount) return fail(res, 'Data penyesuaian stok tidak ditemukan', 404);
  return res.json({ ok: true });
}));

router.delete('/records/:table/:id', auth, asyncRoute(async (req, res) => {
  if (!requireRole(req, res, [roleOwner], 'Hanya Admin yang dapat menghapus data.')) return;
  const { table, id } = req.params;
  if (!TABLES[table]) return fail(res, `Sheet tidak ditemukan: ${table}`, 404);
  const existing = await execute(`SELECT * FROM ${quoteTable(table)} WHERE ${quote(TABLES[table].pk)} = $1`, [id]);
  if (!existing.rowCount) return fail(res, 'Data tidak ditemukan.', 404);

  await withTransaction(async client => {
    if (table === 'Transaksi') {
      await execute(`DELETE FROM "RiwayatBayarPiutang" WHERE "utangPiutangId" IN
        (SELECT id FROM "UtangPiutang" WHERE "transaksiId" = $1)`, [id], client);
      await execute('DELETE FROM "UtangPiutang" WHERE "transaksiId" = $1', [id], client);
    }
    if (table === 'UtangPiutang') {
      await execute('DELETE FROM "RiwayatBayarPiutang" WHERE "utangPiutangId" = $1', [id], client);
    }
    await execute(`DELETE FROM ${quoteTable(table)} WHERE ${quote(TABLES[table].pk)} = $1`, [id], client);
    await recalculateStockIfNeeded(table, client);
    await logActivity(req.user.u || req.user.username, 'Hapus', `Menghapus data ${table} (${id})`, client);
  });
  return res.json({ ok: true });
}));

router.post('/settings', auth, asyncRoute(async (req, res) => {
  if (!requireRole(req, res, [roleOwner, 'Admin'], 'Hanya Admin yang dapat mengubah pengaturan.')) return;
  const settings = req.body || {};
  await withTransaction(async client => {
    await execute('DELETE FROM "Pengaturan" WHERE "key" <> $1', ['CS_PRINTER'], client);
    for (const [key, value] of Object.entries(settings)) {
      await execute(`INSERT INTO "Pengaturan" ("key", "value") VALUES ($1, $2)
        ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"`, [
        key, value == null ? '' : String(value)
      ], client);
    }
    await logActivity(req.user.u || req.user.username, 'Pengaturan', 'Memperbarui pengaturan SPBU', client);
  });
  return res.json({ ok: true });
}));

router.post('/reset-sample', auth, asyncRoute(async (req, res) => {
  if (!requireRole(req, res, [roleOwner, 'Admin'], 'Hanya Admin yang dapat menghapus data contoh.')) return;
  const result = await execute('SELECT value FROM "AppMeta" WHERE "key" = $1', ['SAMPLE_IDS']);
  if (!result.rowCount) return res.json({ ok: true, message: 'Tidak ada data contoh.' });
  const sampleMap = JSON.parse(result.rows[0].value);
  await withTransaction(async client => {
    for (const [table, ids] of Object.entries(sampleMap)) {
      if (!TABLES[table] || !Array.isArray(ids) || !ids.length) continue;
      await execute(
        `DELETE FROM ${quoteTable(table)} WHERE ${quote(TABLES[table].pk)} = ANY($1::text[])`,
        [ids],
        client
      );
    }
    await execute('DELETE FROM "AppMeta" WHERE "key" = $1', ['SAMPLE_IDS'], client);
    await stockTotals(client);
    await logActivity(req.user.u || req.user.username, 'Reset Sample', 'Menghapus data contoh', client);
  });
  return res.json({ ok: true });
}));

router.post('/upload', auth, asyncRoute(async (req, res) => {
  const { refId, fileName, base64Data } = req.body || {};
  if (!refId || !fileName || typeof base64Data !== 'string') return fail(res, 'Data file tidak lengkap.');
  const match = base64Data.match(/^data:([a-zA-Z0-9.+/-]+);base64,([\s\S]*)$/);
  const encoded = match ? match[2] : base64Data;
  const contentType = match ? match[1] : 'application/octet-stream';
  const bytes = Buffer.from(encoded, 'base64');
  if (!bytes.length || bytes.length > 10 * 1024 * 1024) return fail(res, 'Ukuran file tidak valid (maksimum 10 MB).');
  const safeName = path.basename(String(fileName)).replace(/[^\w.-]/g, '_');
  const id = `ATT-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const dataUrl = `data:${contentType};base64,${bytes.toString('base64')}`;

  await withTransaction(async client => {
    await insertRecord('Lampiran', {
      id, refId: String(refId), namaFile: safeName, url: dataUrl, createdAt: dateLabel()
    }, client);
    await logActivity(req.user.u || req.user.username, 'Upload', `Mengunggah file ${safeName}`, client);
  });
  return res.json({ ok: true, id, url: dataUrl });
}));

router.get('/printer-config', asyncRoute(async (req, res) => {
  const { rows } = await execute('SELECT value FROM "Pengaturan" WHERE "key" = $1', ['CS_PRINTER']);
  if (!rows[0]) return res.json(printerDefault);
  try {
    return res.json(JSON.parse(rows[0].value));
  } catch (error) {
    return res.json(printerDefault);
  }
}));

router.post('/printer-config', auth, asyncRoute(async (req, res) => {
  await execute(`INSERT INTO "Pengaturan" ("key", "value") VALUES ($1, $2)
    ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"`, [
    'CS_PRINTER', JSON.stringify(req.body || printerDefault)
  ]);
  return res.json({ ok: true });
}));

router.get('/backup/:filename', auth, asyncRoute(async (req, res) => {
  if (!requireRole(req, res, [roleOwner], 'Hanya Admin yang dapat mengunduh backup.')) return;
  const filename = path.basename(req.params.filename);
  if (!/^bbm-backup-[\w-]+\.json$/.test(filename)) return fail(res, 'Nama file backup tidak valid.', 400);
  const backupPath = path.join(__dirname, '..', '..', 'backups', filename);
  if (!fs.existsSync(backupPath)) return fail(res, 'File backup tidak ditemukan.', 404);
  return res.download(backupPath);
}));

router.post('/backup', auth, asyncRoute(async (req, res) => {
  if (!requireRole(req, res, [roleOwner], 'Hanya Admin yang dapat membuat backup.')) return;
  const directory = path.join(__dirname, '..', '..', 'backups');
  fs.mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(directory, `bbm-backup-${stamp}.json`);
  const tables = await Promise.all(Object.keys(TABLES).map(async table => {
    const { rows } = await execute(`SELECT * FROM ${quoteTable(table)}`);
    return [table, rows];
  }));
  const snapshot = Object.fromEntries(tables);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), data: snapshot }, null, 2), 'utf8');
  return res.json({ ok: true, url: `/api/backup/${encodeURIComponent(path.basename(file))}`, file: path.basename(file) });
}));

module.exports = router;
