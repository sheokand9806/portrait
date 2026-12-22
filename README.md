# Golden Portraits

A modern photography website with a complete backend and admin panel.

**Stack:** Node.js 22.13+ · Express · SQLite (built-in node:sqlite, nothing to compile) · JWT auth · Multer uploads · vanilla HTML/CSS/JS (no build step)

## Run it

```bash
npm install
npm start
```

- Website: http://localhost:3000
- Admin: http://localhost:3000/admin

On first start the database is created and seeded with sample content (placeholder gradient images).

## Admin login

Default (first run): **admin / changeme123** — change it immediately in *Admin → Settings → Change password*, or set before first run:

```bash
ADMIN_USER=kataria ADMIN_PASSWORD='a-strong-password' JWT_SECRET='long-random-string' npm start
```


## Videos

- Accepted: MP4, MOV, WEBM, MKV, AVI, 3GP, MPEG. Default limit **500 MB** per video (`VIDEO_MAX_MB` to change).
- Conversion uses a bundled ffmpeg (installed by `npm install`, nothing to set up). Set `FFMPEG_PATH` to use your own.
- Conversion is CPU-heavy. On a small server (for example Render's $7 plan, 0.5 CPU) a few minutes of video can take several minutes to convert; very long or 4K videos may be slow. A conversion stops after 60 minutes (`VIDEO_TIMEOUT_MIN`).
- Originals are kept only while converting, in the `incoming/` folder next to `data/` and `uploads/`, and deleted afterwards. With `DATA_ROOT` set, it lives on the same persistent disk.
- If the server restarts during a conversion, it resumes automatically.

## Forgot the admin password?

**On your computer** (in the project folder):
```bash
npm run reset-password -- "YourNewPassword123"
```

**On Render (or any host without a terminal):** in the service's Environment settings add
`RESET_ADMIN_PASSWORD=true` and set `ADMIN_PASSWORD` to the new password, then redeploy. Log in with the new password, then **delete `RESET_ADMIN_PASSWORD`** so it doesn't reset again on every restart.

Passwords must be at least 8 characters. Resetting never touches enquiries, photos or any other data.

## What the admin can do

| Tab | Features |
|---|---|
| Bookings | View website enquiries, **add bookings manually** (phone / WhatsApp / walk-in), edit details, track total / advance / balance, private notes, update status, delete |
| Gallery | Upload **photos and videos**. Pick a category (Wedding, Pre-Wedding, Portraits, Birthday, Maternity, Baby Shower, Teaser, Other), feature photos on the homepage, edit, delete. **Photos are resized automatically** in the browser (max 2000 px, JPEG 85%). **Videos are compressed on the server after upload** (H.264/AAC MP4, fits within 1280 px, metadata removed) with a preview image. Conversion runs in the background, one video at a time, and the video appears on the website when ready |
| Settings | Brand name, tagline, phone, email, WhatsApp, Instagram, about text, password |

## API

Public: `GET /api/photos?category=`, `/api/categories`, `/api/settings`, `POST /api/bookings`

Admin (Bearer token from `POST /api/admin/login`): `/api/admin/{stats,bookings,photos,settings,password}`

## Before going live

1. Replace the placeholder phone / email / WhatsApp / Instagram in **Admin → Settings**.
2. Delete the sample photos and upload real work.
3. Set `ADMIN_PASSWORD` and `JWT_SECRET` environment variables.
4. Put it behind HTTPS (Nginx / Caddy / a host like Render, Railway, or a VPS) and keep `data/` and `uploads/` on persistent storage — they hold the database and photos.
5. Back up `data/kataria.db` and `uploads/` regularly.

## Security built in

Helmet security headers + CSP, rate-limited login and booking endpoints, hashed passwords (bcrypt), parameterised SQL, upload type/size limits, honeypot spam field, input sanitising, XSS-safe rendering.

## Structure

```
server.js   Express app + all API routes
db.js       SQLite schema
seed.js     Sample content + admin bootstrap
public/     Website (index.html) and admin (admin.html), css/, js/
uploads/    Uploaded photos (created at runtime)
data/       SQLite database (created at runtime)
```
