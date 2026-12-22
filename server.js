const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const db = require('./db');
const { seed } = require('./seed');

const PORT = process.env.PORT || 3000;
const ROOT = process.env.DATA_ROOT || __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const UPLOADS = path.join(ROOT, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

// Persistent JWT secret (env var wins)
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  const f = path.join(DATA_DIR, '.jwt_secret');
  if (fs.existsSync(f)) JWT_SECRET = fs.readFileSync(f, 'utf8');
  else { JWT_SECRET = crypto.randomBytes(48).toString('hex'); fs.writeFileSync(f, JWT_SECRET); }
}

seed();

const app = express();
app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'self'"]
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' }
}));
app.use(express.json({ limit: '100kb' }));

// Admin page: works as /admin, /admin/, /Admin, etc.
app.get(/^\/admin\/?$/i, (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

app.use('/uploads', express.static(UPLOADS, { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

// ---------- helpers ----------
const clean = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bool = v => (v === true || v === 'true' || v === '1' || v === 1 || v === 'on' ? 1 : 0);
const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  try { req.admin = jwt.verify(token, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Unauthorized' }); }
}

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, file, cb) => cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + path.extname(file.originalname).toLowerCase())
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|png|webp|avif|gif)$/.test(file.mimetype);
    cb(ok ? null : new Error('Only JPG, PNG, WEBP, AVIF or GIF images are allowed'), ok);
  }
});

const removeFile = url => {
  if (!url || !url.startsWith('/uploads/')) return;
  const f = path.join(UPLOADS, path.basename(url));
  fs.existsSync(f) && fs.unlink(f, () => {});
};

// ---------- categories ----------
const CATEGORIES = ['Wedding', 'Pre-Wedding', 'Portraits', 'Birthday', 'Maternity', 'Baby Shower', 'Teaser', 'Other'];
const normCat = c => (CATEGORIES.includes(c) ? c : 'Other');

// ---------- photo + video uploads ----------
const userError = msg => Object.assign(new Error(msg), { userFacing: true });
const VIDEO_EXTS = ['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi', '.3gp', '.mpg', '.mpeg'];
const IMAGE_TYPES = /^image\/(jpeg|png|webp|avif|gif)$/;
const PHOTO_MAX_MB = 20;
const VIDEO_MAX_MB = parseInt(process.env.VIDEO_MAX_MB) || 500;
const INCOMING = path.join(ROOT, 'incoming'); // raw videos wait here while being converted; never served publicly
fs.mkdirSync(INCOMING, { recursive: true });
const fileExt = f => path.extname(f.originalname).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 8);
const isVideoFile = f => !IMAGE_TYPES.test(f.mimetype) && (/^video\//.test(f.mimetype) || VIDEO_EXTS.includes(fileExt(f)));

const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, isVideoFile(file) ? INCOMING : UPLOADS),
    filename: (req, file, cb) => cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + fileExt(file))
  }),
  limits: { fileSize: VIDEO_MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (IMAGE_TYPES.test(file.mimetype) || isVideoFile(file)) return cb(null, true);
    cb(userError('Please choose a photo (JPG, PNG, WEBP, AVIF, GIF) or a video (MP4, MOV, WEBM, MKV, AVI).'));
  }
});

// ---------- video processing (background, one video at a time) ----------
const { spawn } = require('child_process');
let FFMPEG = process.env.FFMPEG_PATH || null;
if (!FFMPEG) { try { FFMPEG = require('@ffmpeg-installer/ffmpeg').path; } catch { FFMPEG = null; } }
if (!FFMPEG) console.warn('[video] ffmpeg not found - video uploads are disabled. Run "npm install".');
const FFMPEG_TIMEOUT_MS = (parseInt(process.env.VIDEO_TIMEOUT_MIN) || 60) * 60 * 1000;
// shrink to fit inside 1280x1280 (so 720p landscape or portrait); never enlarge small videos
// (second scale rounds to even numbers, which H.264 needs - written this way so older ffmpeg builds work too)
const SCALE = 'scale=min(1280\\,iw):min(1280\\,ih):force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2';
const activeJobs = new Map();
const videoQueue = [];
let videoWorking = false;

function runFfmpeg(id, args) {
  return new Promise(resolve => {
    const child = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    activeJobs.set(id, child);
    let err = '';
    child.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { err += '\nTimed out'; child.kill('SIGKILL'); }, FFMPEG_TIMEOUT_MS);
    const done = ok => { clearTimeout(timer); activeJobs.delete(id); resolve({ ok, err: err.trim() }); };
    child.on('error', e => { err += e.message; done(false); });
    child.on('close', code => done(code === 0));
  });
}

async function processVideo(id) {
  const row = db.prepare("SELECT id, src FROM photos WHERE id = ? AND status = 'processing'").get(id);
  if (!row) return;
  const srcPath = path.join(INCOMING, path.basename(row.src));
  const base = path.basename(row.src, path.extname(row.src));
  const outName = base + '.mp4', posterName = base + '-poster.jpg';
  const outPath = path.join(UPLOADS, outName), posterPath = path.join(UPLOADS, posterName);
  const drop = p => fs.unlink(p, () => {});
  const fail = msg => {
    drop(outPath); drop(posterPath); drop(srcPath);
    db.prepare("UPDATE photos SET status = 'failed', error = ?, src = '' WHERE id = ?").run(String(msg || 'Conversion failed').slice(0, 300), id);
  };
  if (!fs.existsSync(srcPath)) return fail('The uploaded file is missing. Please upload it again.');

  const enc = await runFfmpeg(id, [
    '-protocol_whitelist', 'file', '-i', srcPath,
    '-map', '0:v:0', '-map', '0:a:0?', '-vf', SCALE,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
    '-movflags', '+faststart', '-map_metadata', '-1', outPath
  ]);
  if (!db.prepare('SELECT 1 FROM photos WHERE id = ?').get(id)) { drop(outPath); drop(srcPath); return; } // deleted meanwhile
  if (!enc.ok || !fs.existsSync(outPath)) {
    console.warn(`[video] conversion failed for #${id}: ${enc.err.split('\n')[0]}`);
    const damaged = /moov atom|Invalid data|could not find codec|Invalid argument|does not contain any stream/i.test(enc.err);
    return fail(damaged ? 'This file looks damaged or is not a supported video. Try exporting it again as MP4.'
                        : /Timed out/.test(enc.err) ? 'Converting this video took too long. Try a shorter or smaller file.'
                        : 'This video could not be converted. Try exporting it as MP4 and uploading again.');
  }

  // preview image: 1 second in, or the first frame for very short clips
  let pos = await runFfmpeg(id, ['-ss', '1', '-i', outPath, '-frames:v', '1', '-q:v', '3', posterPath]);
  if (!pos.ok || !fs.existsSync(posterPath)) pos = await runFfmpeg(id, ['-i', outPath, '-frames:v', '1', '-q:v', '3', posterPath]);
  if (!fs.existsSync(posterPath)) return fail('Could not create a preview image for this video.');

  db.prepare("UPDATE photos SET status = 'ready', image = ?, poster = ?, src = '', error = '' WHERE id = ?")
    .run('/uploads/' + outName, '/uploads/' + posterName, id);
  drop(srcPath);
}

async function pumpVideos() {
  if (videoWorking) return;
  videoWorking = true;
  try {
    while (videoQueue.length) {
      const id = videoQueue.shift();
      try { await processVideo(id); }
      catch (e) {
        console.error('[video] job failed', e);
        db.prepare("UPDATE photos SET status = 'failed', error = 'Unexpected error while converting this video.' WHERE id = ? AND status = 'processing'").run(id);
      }
    }
  } finally { videoWorking = false; }
}
const enqueueVideo = id => { videoQueue.push(id); pumpVideos(); };

// pick up unfinished videos after a restart
db.prepare("SELECT id, src FROM photos WHERE status = 'processing'").all().forEach(r => {
  if (FFMPEG && r.src && fs.existsSync(path.join(INCOMING, path.basename(r.src)))) enqueueVideo(r.id);
  else db.prepare("UPDATE photos SET status = 'failed', error = 'The server restarted before this video finished. Please upload it again.', src = '' WHERE id = ?").run(r.id);
});

// ---------- public API ----------
app.get('/api/settings', (req, res) => {
  const out = {};
  db.prepare('SELECT key, value FROM settings').all().forEach(r => (out[r.key] = r.value));
  res.json(out);
});

const PUBLIC_COLS = 'id, title, category, image, description, featured, sort, created_at, media_type, poster';
app.get('/api/photos', (req, res) => {
  const { category, featured } = req.query;
  const where = ["status = 'ready'"]; const args = [];
  if (category && category !== 'All') { where.push('category = ?'); args.push(category); }
  if (featured) where.push('featured = 1');
  const sql = `SELECT ${PUBLIC_COLS} FROM photos WHERE ${where.join(' AND ')} ORDER BY sort ASC, id DESC`;
  res.json(db.prepare(sql).all(...args).map(p => ({ ...p, featured: !!p.featured })));
});

// categories that have something to show, in a fixed order
app.get('/api/categories', (req, res) => {
  const used = db.prepare("SELECT DISTINCT category FROM photos WHERE status = 'ready'").all().map(r => r.category);
  const rank = c => { const i = CATEGORIES.indexOf(c); return i === -1 ? 999 : i; };
  res.json(used.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)));
});
app.get('/api/category-list', (req, res) => res.json(CATEGORIES));

const bookingLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });

app.post('/api/bookings', bookingLimiter, (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true }); // honeypot: silently drop bots
  const data = {
    name: clean(b.name, 100), email: clean(b.email, 150), phone: clean(b.phone, 30),
    event_type: clean(b.event_type, 60), event_date: clean(b.event_date, 20),
    location: clean(b.location, 150), message: clean(b.message, 2000)
  };
  if (!data.name) return res.status(400).json({ error: 'Please enter your name.' });
  if (!emailRe.test(data.email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  if (data.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(data.event_date)) return res.status(400).json({ error: 'Invalid date.' });
  const info = db.prepare(`INSERT INTO bookings (name,email,phone,event_type,event_date,location,message)
    VALUES (@name,@email,@phone,@event_type,@event_date,@location,@message)`).run(data);
  res.status(201).json({ ok: true, id: info.lastInsertRowid });
});

// ---------- admin auth ----------
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, message: { error: 'Too many login attempts. Try again later.' } });

app.post('/api/admin/login', loginLimiter, (req, res) => {
  const { username, password } = req.body || {};
  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(clean(username, 60));
  if (!admin || !bcrypt.compareSync(String(password || ''), admin.password_hash))
    return res.status(401).json({ error: 'Invalid username or password' });
  const token = jwt.sign({ id: admin.id, username: admin.username }, JWT_SECRET, { expiresIn: '12h' });
  res.json({ token, username: admin.username });
});

app.post('/api/admin/password', auth, (req, res) => {
  const { current, next } = req.body || {};
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
  if (!bcrypt.compareSync(String(current || ''), admin.password_hash)) return res.status(400).json({ error: 'Current password is wrong' });
  if (String(next || '').length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters' });
  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(next, 10), admin.id);
  res.json({ ok: true });
});

// ---------- admin: stats ----------
app.get('/api/admin/stats', auth, (req, res) => {
  const c = t => db.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c;
  res.json({
    photos: c('photos'),
    bookings: c('bookings'),
    newBookings: db.prepare("SELECT COUNT(*) c FROM bookings WHERE status = 'new'").get().c
  });
});

// ---------- admin: bookings ----------
const STATUSES = ['new', 'contacted', 'confirmed', 'completed', 'cancelled'];
const SOURCES = ['website', 'phone', 'whatsapp', 'instagram', 'walk-in', 'referral', 'other'];
const money = v => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(n, 100000000) : 0; };

// Validates + normalises booking details sent from the admin panel
function bookingFields(b = {}) {
  const d = {
    name: clean(b.name, 100), email: clean(b.email, 150), phone: clean(b.phone, 30),
    event_type: clean(b.event_type, 60), event_date: clean(b.event_date, 20), location: clean(b.location, 150),
    message: clean(b.message, 2000), notes: clean(b.notes, 2000),
    status: clean(b.status, 20) || 'new', source: clean(b.source, 20) || 'other',
    amount: money(b.amount), advance: money(b.advance)
  };
  if (!d.name) return { error: 'Client name is required.' };
  if (!d.email && !d.phone) return { error: 'Add at least a phone number or an email so you can reach the client.' };
  if (d.email && !emailRe.test(d.email)) return { error: 'Please enter a valid email address.' };
  if (d.event_date && !/^\d{4}-\d{2}-\d{2}$/.test(d.event_date)) return { error: 'Invalid event date.' };
  if (!STATUSES.includes(d.status)) return { error: 'Invalid status.' };
  if (!SOURCES.includes(d.source)) return { error: 'Invalid source.' };
  if (d.advance > d.amount) return { error: 'Advance paid cannot be more than the total amount.' };
  return { d };
}
const BOOKING_COLS = 'name,email,phone,event_type,event_date,location,message,notes,status,source,amount,advance';

app.get('/api/admin/bookings', auth, (req, res) => {
  res.json(db.prepare('SELECT * FROM bookings ORDER BY id DESC').all());
});
app.post('/api/admin/bookings', auth, (req, res) => {
  const { d, error } = bookingFields(req.body);
  if (error) return res.status(400).json({ error });
  const info = db.prepare(`INSERT INTO bookings (${BOOKING_COLS}) VALUES (${BOOKING_COLS.split(',').map(c => '@' + c).join(',')})`).run(d);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});
app.put('/api/admin/bookings/:id', auth, (req, res) => {
  const { d, error } = bookingFields(req.body);
  if (error) return res.status(400).json({ error });
  const info = db.prepare(`UPDATE bookings SET ${BOOKING_COLS.split(',').map(c => `${c}=@${c}`).join(', ')} WHERE id=@id`).run({ ...d, id: Number(req.params.id) });
  if (!info.changes) return res.status(404).json({ error: 'Booking not found' });
  res.json({ ok: true });
});
app.patch('/api/admin/bookings/:id', auth, (req, res) => {
  const status = clean(req.body.status, 20);
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  db.prepare('UPDATE bookings SET status = ? WHERE id = ?').run(status, req.params.id);
  res.json({ ok: true });
});
app.delete('/api/admin/bookings/:id', auth, (req, res) => {
  db.prepare('DELETE FROM bookings WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ---------- admin: photos & videos ----------
app.get('/api/admin/photos', auth, (req, res) => {
  res.json(db.prepare('SELECT id, title, category, image, description, featured, sort, created_at, media_type, poster, status, error FROM photos ORDER BY sort ASC, id DESC')
    .all().map(p => ({ ...p, featured: !!p.featured })));
});
app.get('/api/admin/upload-info', auth, (req, res) => {
  res.json({ videoEnabled: !!FFMPEG, videoMaxMB: VIDEO_MAX_MB, photoMaxMB: PHOTO_MAX_MB });
});
app.post('/api/admin/photos', auth, mediaUpload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please choose a photo or a video.' });
  const video = isVideoFile(req.file);
  const discard = () => fs.unlink(req.file.path, () => {});
  if (!video && req.file.size > PHOTO_MAX_MB * 1024 * 1024) { discard(); return res.status(400).json({ error: `Photos can be up to ${PHOTO_MAX_MB} MB.` }); }
  if (video && !FFMPEG) { discard(); return res.status(503).json({ error: 'Video processing is not available on this server.' }); }
  const title = clean(req.body.title, 120) || 'Untitled';
  const category = normCat(clean(req.body.category, 60));
  const desc = clean(req.body.description, 500), feat = bool(req.body.featured), sort = -Date.now() / 1000 | 0;
  if (!video) {
    const info = db.prepare('INSERT INTO photos (title, category, image, description, featured, sort) VALUES (?,?,?,?,?,?)')
      .run(title, category, '/uploads/' + req.file.filename, desc, feat, sort);
    return res.status(201).json({ id: Number(info.lastInsertRowid), media_type: 'image', status: 'ready' });
  }
  const info = db.prepare("INSERT INTO photos (title, category, image, description, featured, sort, media_type, status, src) VALUES (?,?,?,?,?,?,'video','processing',?)")
    .run(title, category, '', desc, feat, sort, req.file.filename);
  const id = Number(info.lastInsertRowid);
  enqueueVideo(id);
  res.status(202).json({ id, media_type: 'video', status: 'processing' });
});
app.put('/api/admin/photos/:id', auth, (req, res) => {
  const b = req.body;
  db.prepare('UPDATE photos SET title=?, category=?, description=?, featured=? WHERE id=?')
    .run(clean(b.title, 120), normCat(clean(b.category, 60)), clean(b.description, 500), bool(b.featured), req.params.id);
  res.json({ ok: true });
});
app.delete('/api/admin/photos/:id', auth, (req, res) => {
  const id = Number(req.params.id);
  const p = db.prepare('SELECT image, poster, src FROM photos WHERE id = ?').get(id);
  if (p) {
    const job = activeJobs.get(id); if (job) job.kill('SIGKILL');
    removeFile(p.image); removeFile(p.poster);
    if (p.src) fs.unlink(path.join(INCOMING, path.basename(p.src)), () => {});
    db.prepare('DELETE FROM photos WHERE id = ?').run(id);
  }
  res.json({ ok: true });
});

// ---------- admin: settings ----------
app.put('/api/admin/settings', auth, (req, res) => {
  const up = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const allowed = ['brand', 'tagline', 'owner', 'email', 'phone', 'whatsapp', 'city', 'instagram', 'about'];
  db.transaction(() => allowed.forEach(k => k in req.body && up.run(k, clean(req.body[k], 1000))))();
  res.json({ ok: true });
});

// ---------- admin: about-section photo ----------
const ABOUT_KEY = 'about_image';
app.post('/api/admin/about-image', auth, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Image file is required' });
  const old = db.prepare('SELECT value FROM settings WHERE key = ?').get(ABOUT_KEY);
  const url = '/uploads/' + req.file.filename;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(ABOUT_KEY, url);
  if (old) removeFile(old.value);
  res.json({ ok: true, image: url });
});
app.delete('/api/admin/about-image', auth, (req, res) => {
  const old = db.prepare('SELECT value FROM settings WHERE key = ?').get(ABOUT_KEY);
  if (old) { removeFile(old.value); db.prepare('DELETE FROM settings WHERE key = ?').run(ABOUT_KEY); }
  res.json({ ok: true });
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err instanceof multer.MulterError || err.userFacing || /Only JPG/.test(err.message) ? 400 : 500;
  if (status === 500) console.error(err);
  const msg = err.code === 'LIMIT_FILE_SIZE' ? `That file is too large (videos up to ${VIDEO_MAX_MB} MB, photos up to ${PHOTO_MAX_MB} MB).` : err.message;
  res.status(status).json({ error: status === 500 ? 'Server error' : msg });
});

app.listen(PORT, () => console.log(`Golden Portraits running -> http://localhost:${PORT}  (admin: /admin)`));
