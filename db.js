const { DatabaseSync } = require('node:sqlite'); // built into Node 22.13+, nothing to compile
const path = require('path');
const fs = require('fs');

const ROOT = process.env.DATA_ROOT || __dirname; // set DATA_ROOT to a persistent disk path in production
const DATA_DIR = path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const raw = new DatabaseSync(path.join(DATA_DIR, 'kataria.db'));
raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// Small wrapper so the rest of the app can use a simple API
const db = {
  exec: sql => raw.exec(sql),
  prepare: sql => raw.prepare(sql),
  transaction: fn => (...args) => {
    raw.exec('BEGIN');
    try { const r = fn(...args); raw.exec('COMMIT'); return r; }
    catch (e) { raw.exec('ROLLBACK'); throw e; }
  }
};

raw.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  image TEXT NOT NULL,
  description TEXT DEFAULT '',
  featured INTEGER DEFAULT 0,
  sort INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT DEFAULT '',
  event_type TEXT DEFAULT '',
  event_date TEXT DEFAULT '',
  location TEXT DEFAULT '',
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'new',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Upgrade older databases: add the booking-detail columns if missing
const bookingCols = raw.prepare('PRAGMA table_info(bookings)').all().map(c => c.name);
[['source', "TEXT DEFAULT 'website'"], ['amount', 'INTEGER DEFAULT 0'], ['advance', 'INTEGER DEFAULT 0'], ['notes', "TEXT DEFAULT ''"]]
  .forEach(([name, type]) => { if (!bookingCols.includes(name)) raw.exec(`ALTER TABLE bookings ADD COLUMN ${name} ${type}`); });

// Upgrade older databases: photos can now be videos (processed in the background)
const photoCols = raw.prepare('PRAGMA table_info(photos)').all().map(c => c.name);
[['media_type', "TEXT DEFAULT 'image'"], ['status', "TEXT DEFAULT 'ready'"], ['poster', "TEXT DEFAULT ''"], ['src', "TEXT DEFAULT ''"], ['error', "TEXT DEFAULT ''"]]
  .forEach(([name, type]) => { if (!photoCols.includes(name)) raw.exec(`ALTER TABLE photos ADD COLUMN ${name} ${type}`); });

// Old category names -> new list (safe to run every start)
raw.exec(`
  UPDATE photos SET category = 'Wedding' WHERE category = 'Weddings';
  UPDATE photos SET category = 'Maternity' WHERE category IN ('Maternity & Newborn', 'Newborn');
  UPDATE photos SET category = 'Other' WHERE category IN ('Events', 'Commercial');
`);

module.exports = db;
