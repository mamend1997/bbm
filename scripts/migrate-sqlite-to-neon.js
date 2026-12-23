require('dotenv').config();

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const {
  TABLES, pool, execute, initializeDatabase, quote, withTransaction
} = require('../src/config/database');

const sqlitePath = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'bbm.sqlite'));
const uploadDirectory = path.join(__dirname, '..', 'uploads');
const mimeTypes = {
  '.gif': 'image/gif',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

function portableAttachmentUrl(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return url;
  const name = path.basename(decodeURIComponent(url.slice('/uploads/'.length)));
  const diskPath = path.join(uploadDirectory, name);
  if (!fs.existsSync(diskPath)) {
    throw new Error(`File lampiran tidak ditemukan, migrasi dibatalkan: ${diskPath}`);
  }
  const type = mimeTypes[path.extname(name).toLowerCase()] || 'application/octet-stream';
  return `data:${type};base64,${fs.readFileSync(diskPath).toString('base64')}`;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('Isi DATABASE_URL Neon di .env sebelum migrasi.');
  if (!fs.existsSync(sqlitePath)) throw new Error(`Database SQLite tidak ditemukan: ${sqlitePath}`);

  const sqlite = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    await initializeDatabase({ seed: false });
    const tableNames = sqlite.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).all().map(row => row.name);

    await withTransaction(async client => {
      for (const table of Object.keys(TABLES)) {
        if (!tableNames.includes(table)) continue;
        const rows = sqlite.prepare(`SELECT * FROM ${quote(table)}`).all();
        const columns = Object.keys(TABLES[table].columns);
        const key = TABLES[table].pk;
        const updates = columns.filter(column => column !== key)
          .map(column => `${quote(column)} = EXCLUDED.${quote(column)}`);

        for (const originalRow of rows) {
          const row = { ...originalRow };
          if (table === 'Lampiran') row.url = portableAttachmentUrl(row.url);
          const values = columns.map(column => row[column] === undefined ? null : row[column]);
          const placeholders = values.map((value, index) => `$${index + 1}`).join(', ');
          const conflict = updates.length
            ? `DO UPDATE SET ${updates.join(', ')}`
            : 'DO NOTHING';
          await execute(
            `INSERT INTO ${quote(table)} (${columns.map(quote).join(', ')}) VALUES (${placeholders})
             ON CONFLICT (${quote(key)}) ${conflict}`,
            values,
            client
          );
        }
        console.log(`Migrated ${rows.length} row(s): ${table}`);
      }

      if (tableNames.includes('AppMeta')) {
        const metadata = sqlite.prepare('SELECT "key", "value" FROM "AppMeta"').all();
        for (const row of metadata) {
          await execute(`INSERT INTO "AppMeta" ("key", "value") VALUES ($1, $2)
            ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value"`, [row.key, row.value], client);
        }
      }
    });
    console.log('SQLite → Neon migration completed. Review the data before deploying the Render service.');
  } finally {
    sqlite.close();
    await pool.end();
  }
}

main().catch(error => {
  console.error('SQLite → Neon migration failed:', error);
  process.exitCode = 1;
});
