require('dotenv').config();

const path = require('path');
const express = require('express');
const cors = require('cors');
const apiRoutes = require('./src/routes/api');
const { initializeDatabase, pool } = require('./src/config/database');

const app = express();
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api', apiRoutes);
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  res.status(err.status || 500).json({
    ok: false,
    error: err.status ? err.message : 'Terjadi kesalahan pada server.'
  });
});

initializeDatabase()
  .then(() => {
    app.listen(port, host, () => {
      console.log(`Aplikasi BBM berjalan di http://localhost:${port}`);
    });
  })
  .catch(async error => {
    console.error('Gagal menginisialisasi PostgreSQL:', error);
    await pool.end();
    process.exitCode = 1;
  });
