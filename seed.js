const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const db = require('./db');

const UPLOADS = path.join(process.env.DATA_ROOT || __dirname, 'uploads');

// Generates a soft, grainy gradient SVG used as a placeholder until real photos are uploaded.
function placeholder(file, w, h, colors, label) {
  const [a, b, c] = colors;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
<defs>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
<radialGradient id="r" cx="0.7" cy="0.3" r="0.6"><stop offset="0" stop-color="${c}" stop-opacity="0.9"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>
<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.09 0"/></filter>
</defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<rect width="100%" height="100%" fill="url(#r)"/>
<rect width="100%" height="100%" filter="url(#n)"/>
<text x="${w / 2}" y="${h - 48}" text-anchor="middle" font-family="Georgia,serif" font-style="italic" font-size="${Math.round(w / 22)}" fill="#fff" fill-opacity="0.55">${label}</text>
</svg>`;
  fs.writeFileSync(path.join(UPLOADS, file), svg);
}

function seed({ reset = false } = {}) {
  fs.mkdirSync(UPLOADS, { recursive: true });

  if (reset) {
    db.exec('DELETE FROM photos; DELETE FROM settings;');
  }

  // Admin account
  const adminUser = process.env.ADMIN_USER || 'admin';
  const adminPass = process.env.ADMIN_PASSWORD || 'changeme123';
  if (!db.prepare('SELECT 1 FROM admins WHERE username = ?').get(adminUser)) {
    db.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)')
      .run(adminUser, bcrypt.hashSync(adminPass, 10));
    if (!process.env.ADMIN_PASSWORD) {
      console.log(`[seed] Admin created -> user: "${adminUser}" password: "${adminPass}" (CHANGE THIS via ADMIN_PASSWORD env var)`);
    }
  }

  // Password reset: set RESET_ADMIN_PASSWORD=true together with ADMIN_PASSWORD, restart, then remove the flag.
  if (process.env.RESET_ADMIN_PASSWORD === 'true' && process.env.ADMIN_PASSWORD) {
    if (process.env.ADMIN_PASSWORD.length < 8) {
      console.log('[seed] RESET skipped: ADMIN_PASSWORD must be at least 8 characters.');
    } else {
      db.prepare('UPDATE admins SET password_hash = ? WHERE username = ?')
        .run(bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10), adminUser);
      console.log(`[seed] Password for "${adminUser}" was reset. Remove RESET_ADMIN_PASSWORD now.`);
    }
  }

  // Settings
  const settings = {
    brand: 'Golden Portraits',
    tagline: "Stories, framed in light.",
    owner: 'Kataria',
    email: 'hello@goldenportraits.com',
    phone: '+91 00000 00000',
    whatsapp: '910000000000',
    city: 'Haryana, India',
    instagram: 'https://instagram.com/',
    about: "Golden Portraits is a photography studio built on one belief: the best photographs are the ones you feel before you see. From wedding mornings to quiet portrait sessions, we chase honest moments and give them the light they deserve."
  };
  const upSet = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  Object.entries(settings).forEach(([k, v]) => upSet.run(k, v));

  // Rename for databases created under the old brand name (only touches untouched defaults)
  db.exec(`
    UPDATE settings SET value = 'Golden Portraits' WHERE key = 'brand' AND value = 'Kataria Frames';
    UPDATE settings SET value = REPLACE(value, 'Kataria Frames', 'Golden Portraits') WHERE key = 'about';
    UPDATE settings SET value = 'hello@goldenportraits.com' WHERE key = 'email' AND value = 'hello@katariaframes.com';
  `);

  if (db.prepare('SELECT COUNT(*) c FROM photos').get().c === 0) {
    const photos = [
      ['Golden Vows', 'Wedding', 1200, 1600, ['#3b2314', '#c98b4a', '#ffd9a0'], 1],
      ['The First Look', 'Wedding', 1400, 1000, ['#2a1a2e', '#b5677d', '#ffc6d0'], 1],
      ['Saat Phere', 'Wedding', 1200, 1500, ['#4a1d1d', '#d9534f', '#ffb88c'], 0],
      ['Under the Stars', 'Pre-Wedding', 1400, 1000, ['#0d1b2a', '#415a77', '#e0b1cb'], 1],
      ['Morning Mist', 'Pre-Wedding', 1200, 1600, ['#1b3a2f', '#6a994e', '#f2e8cf'], 0],
      ['Quiet Strength', 'Portraits', 1200, 1500, ['#1c1c1c', '#5c5c5c', '#d4af37'], 1],
      ['Editorial No. 4', 'Portraits', 1200, 1600, ['#2d1e3e', '#7b4fa0', '#f7c5e5'], 0],
      ['Studio Light', 'Portraits', 1400, 1000, ['#222831', '#393e46', '#ffd369'], 0],
      ['Little Heartbeat', 'Maternity', 1200, 1500, ['#4a3b32', '#d4a373', '#faedcd'], 0],
      ['Tiny Hands', 'Baby Shower', 1400, 1000, ['#3d405b', '#e07a5f', '#f4f1de'], 0],
      ['Birthday Bash', 'Birthday', 1400, 1000, ['#240046', '#7b2cbf', '#ff9e00'], 0],
      ['Candle Wishes', 'Birthday', 1200, 1600, ['#03071e', '#9d0208', '#faa307'], 0],
      ['Behind the Scenes', 'Other', 1200, 1500, ['#14213d', '#fca311', '#e5e5e5'], 0],
      ['Studio Moments', 'Other', 1400, 1000, ['#0b132b', '#3a506b', '#5bc0be'], 0]
    ];
    const ins = db.prepare('INSERT INTO photos (title, category, image, description, featured, sort) VALUES (?,?,?,?,?,?)');
    photos.forEach(([title, cat, w, h, cols, feat], i) => {
      const file = `sample-${i + 1}.svg`;
      placeholder(file, w, h, cols, title);
      ins.run(title, cat, `/uploads/${file}`, 'Sample placeholder - replace from the admin panel.', feat, i);
    });
  }

  console.log('[seed] Database ready.');
}

module.exports = { seed };

if (require.main === module) {
  seed({ reset: process.argv.includes('--reset') });
}
