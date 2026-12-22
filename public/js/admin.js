(() => {
  const $ = s => document.querySelector(s);
  const TOKEN_KEY = 'kf_admin_token';
  let token = sessionStorage.getItem(TOKEN_KEY) || '';
  let tab = 'bookings';

  // tiny DOM builder: h('div', {class:'x', onclick:fn}, child, ...)
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'value') e.value = v;
      else if (k === 'checked') e.checked = !!v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(c => c != null && e.append(c.nodeType ? c : document.createTextNode(c)));
    return e;
  };

  let toastTimer;
  const toast = (m, type = 'ok') => {
    const t = $('#toast'); t.textContent = m; t.className = 'toast show ' + type;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), 2800);
  };

  async function api(url, opts = {}) {
    const headers = { Authorization: 'Bearer ' + token, ...(opts.headers || {}) };
    if (opts.json) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.json); }
    const r = await fetch(url, { ...opts, headers });
    const data = await r.json().catch(() => ({}));
    if (r.status === 401 && token) { logout(); throw new Error('Session expired. Please sign in again.'); }
    if (!r.ok) throw new Error(data.error || 'Request failed');
    return data;
  }
  const run = async (fn, okMsg) => {
    try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
    catch (e) { toast(e.message, 'err'); }
  };

  // ---------- auth ----------
  function showApp() { $('#login').hidden = true; $('#app').hidden = false; render(); }
  function logout() { token = ''; sessionStorage.removeItem(TOKEN_KEY); $('#app').hidden = true; $('#login').hidden = false; }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#loginMsg'); msg.textContent = '';
    const d = Object.fromEntries(new FormData(e.target));
    try {
      const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error);
      token = data.token; sessionStorage.setItem(TOKEN_KEY, token); e.target.reset(); showApp();
    } catch (err) { msg.textContent = err.message; }
  });
  $('#logout').addEventListener('click', logout);
  $('#tabs').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    render();
  });

  // ---------- stats ----------
  async function loadStats() {
    try {
      const s = await api('/api/admin/stats');
      const box = $('#stats'); box.replaceChildren();
      [['Bookings', s.bookings], ['New', s.newBookings], ['Photos & videos', s.photos]]
        .forEach(([l, v]) => box.append(h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, l))));
      const badge = $('#newCount'); badge.textContent = s.newBookings; badge.hidden = !s.newBookings;
    } catch {}
  }

  async function render() {
    loadStats();
    const panel = $('#panel'); panel.replaceChildren();
    ({ bookings: renderBookings, gallery: renderGallery, settings: renderSettings })[tab](panel);
  }

  // ---------- bookings ----------
  const STATUSES = ['new', 'contacted', 'confirmed', 'completed', 'cancelled'];
  const SOURCES = ['website', 'phone', 'whatsapp', 'instagram', 'walk-in', 'referral', 'other'];
  const EVENT_TYPES = ['Wedding', 'Pre-Wedding', 'Portraits', 'Birthday', 'Maternity', 'Baby Shower', 'Other'];
  const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
  const select = (opts, val) => h('select', {}, opts.map(o => h('option', { value: o, selected: o === val }, o)));

  // Used for both "Add booking" (b = null) and "Edit booking"
  function bookingForm(b, onDone, onCancel) {
    const isEdit = !!b;
    const cur = b || { status: 'confirmed', source: 'phone', event_type: 'Wedding' };
    const types = EVENT_TYPES.includes(cur.event_type) || !cur.event_type ? EVENT_TYPES : [...EVENT_TYPES, cur.event_type];
    const f = {
      name: h('input', { value: cur.name || '', maxlength: 100, required: true, placeholder: 'Client name' }),
      phone: h('input', { type: 'tel', value: cur.phone || '', maxlength: 30 }),
      email: h('input', { type: 'email', value: cur.email || '', maxlength: 150, placeholder: 'optional if phone is given' }),
      event_type: select(types, cur.event_type),
      event_date: h('input', { type: 'date', value: cur.event_date || '' }),
      location: h('input', { value: cur.location || '', maxlength: 150, placeholder: 'City / venue' }),
      status: select(STATUSES, cur.status),
      source: select(SOURCES, cur.source),
      amount: h('input', { type: 'number', min: 0, step: 1, value: cur.amount || 0 }),
      advance: h('input', { type: 'number', min: 0, step: 1, value: cur.advance || 0 }),
      message: h('textarea', { rows: 3, maxlength: 2000, placeholder: "What the client wants: shoot type, guests, requirements…" }, cur.message || ''),
      notes: h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Private notes — only visible here in admin' }, cur.notes || '')
    };
    const balance = h('strong', {});
    const updBal = () => { balance.textContent = money((+f.amount.value || 0) - (+f.advance.value || 0)); };
    f.amount.addEventListener('input', updBal); f.advance.addEventListener('input', updBal); updBal();

    const saveBtn = h('button', { class: 'btn', type: 'submit' }, isEdit ? 'Save changes' : 'Add booking');
    const form = h('form', { class: 'card form booking-form' },
      h('strong', {}, isEdit ? `Edit booking #${b.id}` : 'Add a booking manually'),
      h('div', { class: 'grid3' }, h('label', {}, 'Client name *', f.name), h('label', {}, 'Phone / WhatsApp', f.phone), h('label', {}, 'Email', f.email)),
      h('div', { class: 'grid3' }, h('label', {}, 'Event type', f.event_type), h('label', {}, 'Event date', f.event_date), h('label', {}, 'Location', f.location)),
      h('div', { class: 'grid3' }, h('label', {}, 'Status', f.status), h('label', {}, 'How did they reach you?', f.source), h('span')),
      h('div', { class: 'grid3' }, h('label', {}, 'Total amount (₹)', f.amount), h('label', {}, 'Advance paid (₹)', f.advance),
        h('div', { class: 'balance' }, h('span', {}, 'Balance due'), balance)),
      h('div', { class: 'grid2' }, h('label', {}, 'Client requirements', f.message), h('label', {}, 'Internal notes', f.notes)),
      h('div', { class: 'actions' }, saveBtn, h('button', { class: 'btn ghost', type: 'button', onclick: onCancel }, 'Cancel')));

    form.addEventListener('submit', async e => {
      e.preventDefault();
      saveBtn.disabled = true;
      const body = Object.fromEntries(Object.entries(f).map(([k, i]) => [k, i.value]));
      const ok = await run(() => api(isEdit ? '/api/admin/bookings/' + b.id : '/api/admin/bookings', { method: isEdit ? 'PUT' : 'POST', json: body }), isEdit ? 'Booking updated' : 'Booking added');
      saveBtn.disabled = false;
      if (ok) onDone();
    });
    return form;
  }

  async function renderBookings(panel) {
    const slot = h('div');
    const closeForm = () => slot.replaceChildren();
    const openForm = b => { slot.replaceChildren(bookingForm(b, render, closeForm)); slot.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

    panel.append(h('div', { class: 'bar' }, h('h2', {}, 'Bookings'), h('button', { class: 'btn', onclick: () => openForm(null) }, '+ Add booking')), slot);

    const list = await run(() => api('/api/admin/bookings')); if (!list) return;
    if (!list.length) return panel.append(h('div', { class: 'card empty' }, 'No bookings yet. Enquiries from the website appear here, and you can add your own with "+ Add booking".'));

    const tbody = h('tbody');
    list.forEach(b => {
      const sel = h('select', { class: 'status' }, STATUSES.map(s => h('option', { value: s, selected: s === b.status }, s)));
      sel.addEventListener('change', () => run(async () => { await api('/api/admin/bookings/' + b.id, { method: 'PATCH', json: { status: sel.value } }); loadStats(); }, 'Status updated'));
      const balance = (b.amount || 0) - (b.advance || 0);
      const pay = b.amount
        ? h('td', {}, h('b', {}, money(b.amount)), h('small', {}, `Advance ${money(b.advance)}`), h('small', { class: balance > 0 ? 'due' : 'paid' }, balance > 0 ? `Balance ${money(balance)}` : 'Fully paid'))
        : h('td', {}, '—');
      tbody.append(h('tr', {},
        h('td', {}, h('b', {}, b.name), h('small', {}, new Date(b.created_at + 'Z').toLocaleDateString()), h('span', { class: 'pill' }, b.source || 'website')),
        h('td', {}, b.email ? h('a', { href: 'mailto:' + b.email }, b.email) : null, b.phone ? h('small', {}, h('a', { href: 'tel:' + b.phone }, b.phone)) : null, !b.email && !b.phone ? '—' : null),
        h('td', {}, b.event_type || '—', h('small', {}, [b.event_date, b.location].filter(Boolean).join(' · '))),
        pay,
        h('td', {}, h('div', { class: 'note' }, b.message || '—'), b.notes ? h('div', { class: 'note private' }, '🔒 ' + b.notes) : null),
        h('td', {}, sel),
        h('td', {}, h('div', { class: 'actions' },
          h('button', { class: 'btn ghost sm', onclick: () => openForm(b) }, 'Edit'),
          h('button', { class: 'btn danger sm', onclick: () => confirm('Delete this booking?') && run(async () => { await api('/api/admin/bookings/' + b.id, { method: 'DELETE' }); render(); }, 'Deleted') }, 'Delete')))));
    });
    panel.append(h('div', { class: 'card tablewrap' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Client', 'Contact', 'Event', 'Payment', 'Details', 'Status', ''].map(x => h('th', {}, x)))), tbody)));
  }

  // ---------- image resizing (runs in the browser before upload) ----------
  const MAX_SIDE = 2000;      // longest edge in pixels
  const JPEG_QUALITY = 0.85;  // visually clean, much smaller files
  const fmtSize = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';

  async function resizeImage(file) {
    // GIFs are left alone (they may be animated); anything the browser can't decode is uploaded as-is
    if (!/^image\/(jpeg|png|webp|avif)$/.test(file.type)) return file;
    try {
      // 'from-image' applies the camera's EXIF rotation so portrait photos don't end up sideways
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale), hgt = Math.round(bmp.height * scale);
      const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = hgt;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt);   // PNG transparency -> white
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, w, hgt);
      if (bmp.close) bmp.close();
      const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', JPEG_QUALITY));
      if (!blob || (scale === 1 && blob.size >= file.size)) return file;   // never make a small photo bigger
      return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { return file; }
  }

  // ---------- gallery (photos + videos) ----------
  const VIDEO_NAME = /\.(mp4|mov|m4v|webm|mkv|avi|3gp|mpe?g)$/i;
  const isVideoFile = f => !!f && (/^video\//.test(f.type) || VIDEO_NAME.test(f.name));

  // like api(), but reports upload progress (needed for big video files)
  function uploadWithProgress(url, fd, onProgress) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('POST', url);
      x.setRequestHeader('Authorization', 'Bearer ' + token);
      x.upload.onprogress = e => { if (e.lengthComputable) onProgress(Math.round(e.loaded / e.total * 100)); };
      x.onload = () => {
        let d = {}; try { d = JSON.parse(x.responseText); } catch {}
        if (x.status === 401) { logout(); return reject(new Error('Session expired. Please sign in again.')); }
        x.status >= 200 && x.status < 300 ? resolve(d) : reject(new Error(d.error || 'Upload failed'));
      };
      x.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
      x.send(fd);
    });
  }

  async function renderGallery(panel) {
    panel.append(h('h2', {}, 'Gallery'));
    const [info, cats] = await Promise.all([
      run(() => api('/api/admin/upload-info')),
      run(() => fetch('/api/category-list').then(r => r.json()))
    ]);
    if (!info || !cats) return;

    const fileInput = h('input', { type: 'file', name: 'image', accept: info.videoEnabled ? 'image/*,video/*' : 'image/*', required: true });
    const note = h('small', { class: 'hint' }, `Photos are resized automatically. Videos (up to ${info.videoMaxMB} MB) are compressed after upload.`);
    fileInput.addEventListener('change', () => {
      const f = fileInput.files[0];
      note.textContent = !f ? note.textContent
        : isVideoFile(f) ? `Video: ${fmtSize(f.size)}. It will be compressed to web quality after upload, which can take a few minutes. You can keep working meanwhile.`
        : `Photo: ${fmtSize(f.size)}. It will be resized automatically.`;
    });
    const bar = h('div', { class: 'upbar', hidden: true }, h('div'));
    const submit = h('button', { class: 'btn', type: 'submit' }, 'Upload');
    const form = h('form', { class: 'card form' },
      h('strong', {}, 'Upload a photo or video'),
      h('div', { class: 'grid2' },
        h('label', {}, 'Photo or video', fileInput, note),
        h('label', {}, 'Title', h('input', { name: 'title', maxlength: 120, required: true }))),
      h('div', { class: 'grid2' },
        h('label', {}, 'Category', (() => { const s = select(cats, 'Wedding'); s.name = 'category'; return s; })()),
        h('label', {}, 'Description (optional)', h('input', { name: 'description', maxlength: 500 }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'featured' }), 'Feature on homepage hero (photos only)'),
      bar,
      h('div', { class: 'actions' }, submit));

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const fd = new FormData(form);
      const original = fd.get('image');
      const video = isVideoFile(original);
      const reset = () => { submit.disabled = false; submit.textContent = 'Upload'; bar.hidden = true; };
      submit.disabled = true;

      if (video) {
        if (!info.videoEnabled) { toast('Video upload is not available on this server.', 'err'); return reset(); }
        if (original.size > info.videoMaxMB * 1048576) { toast(`That video is ${fmtSize(original.size)}. The limit is ${info.videoMaxMB} MB. Please trim or compress it first.`, 'err'); return reset(); }
        bar.hidden = false; bar.firstChild.style.width = '0%';
        submit.textContent = 'Uploading… 0%';
        try {
          await uploadWithProgress('/api/admin/photos', fd, pct => {
            bar.firstChild.style.width = pct + '%';
            submit.textContent = pct < 100 ? `Uploading… ${pct}%` : 'Starting conversion…';
          });
          toast('Video uploaded. It is being compressed now and will appear on the website when ready.');
          render();
        } catch (err) { toast(err.message, 'err'); reset(); }
        return;
      }

      if (original && original.size > 80 * 1048576) { toast('That photo is over 80 MB. Please choose a smaller one.', 'err'); return reset(); }
      submit.textContent = 'Optimizing photo…';
      const small = await resizeImage(original);
      fd.set('image', small, small.name);
      submit.textContent = 'Uploading…';
      const ok = await run(() => api('/api/admin/photos', { method: 'POST', body: fd }));
      reset();
      if (ok) {
        toast(small === original ? 'Photo uploaded' : `Photo uploaded — optimized ${fmtSize(original.size)} → ${fmtSize(small.size)}`);
        render();
      }
    });
    panel.append(form);

    // ----- grid of everything uploaded (refreshes itself while videos are converting) -----
    const grid = h('div', { class: 'photos' });
    panel.append(grid);
    let lastSig = '', timer;

    const card = p => {
      const isVid = p.media_type === 'video';
      const title = h('input', { value: p.title });
      const cat = select(cats.includes(p.category) ? cats : [...cats, p.category], p.category);
      const feat = h('input', { type: 'checkbox', checked: p.featured });
      const save = h('button', { class: 'btn sm', onclick: () => run(() => api('/api/admin/photos/' + p.id, { method: 'PUT', json: { title: title.value, category: cat.value, description: p.description, featured: feat.checked } }), 'Saved') }, 'Save');
      const del = h('button', { class: 'btn danger sm', onclick: () => confirm(`Delete this ${isVid ? 'video' : 'photo'}?`) && run(async () => { await api('/api/admin/photos/' + p.id, { method: 'DELETE' }); render(); }, 'Deleted') }, 'Delete');
      let media;
      if (!isVid) media = h('img', { src: p.image, alt: p.title, loading: 'lazy' });
      else if (p.status === 'ready') media = h('div', { class: 'vwrap' }, h('img', { src: p.poster, alt: p.title, loading: 'lazy' }), h('span', { class: 'vtag' }, '▶ Video'));
      else if (p.status === 'processing') media = h('div', { class: 'vstate' }, h('div', { class: 'spin' }), h('b', {}, 'Compressing video…'), h('small', {}, 'This can take a few minutes. It will appear on the website automatically when ready.'));
      else media = h('div', { class: 'vstate fail' }, h('b', {}, 'Conversion failed'), h('small', {}, p.error || 'Please delete this and upload it again.'));
      return h('div', { class: 'photo' }, media,
        h('div', {}, title, cat,
          isVid ? null : h('label', { class: 'check' }, feat, 'Featured'),
          h('div', { class: 'actions' }, save, del)));
    };

    async function loadGrid() {
      const items = await run(() => api('/api/admin/photos'));
      if (!items || tab !== 'gallery' || !grid.isConnected) return;
      const sig = items.map(p => p.id + ':' + p.status).join(',');
      if (sig !== lastSig) { lastSig = sig; grid.replaceChildren(...items.map(card)); }
      if (!items.length) grid.replaceChildren(h('div', { class: 'card empty' }, 'Nothing uploaded yet.'));
      clearTimeout(timer);
      if (items.some(p => p.status === 'processing')) timer = setTimeout(loadGrid, 3000);
    }
    loadGrid();
  }

  // ---------- about-section photo ----------
  function aboutPhotoCard(current) {
    const preview = current
      ? h('img', { src: current, alt: 'About photo', class: 'about-preview' })
      : h('div', { class: 'about-preview empty-prev' }, 'Using the default gradient');
    const file = h('input', { type: 'file', accept: 'image/*' });
    const upBtn = h('button', { class: 'btn', type: 'button' }, 'Upload photo');
    upBtn.addEventListener('click', async () => {
      const original = file.files[0];
      if (!original) return toast('Choose a photo first.', 'err');
      if (original.size > 80 * 1048576) return toast('That file is over 80 MB. Please choose a smaller one.', 'err');
      upBtn.disabled = true; upBtn.textContent = 'Optimizing…';
      const small = await resizeImage(original);
      const fd = new FormData(); fd.set('image', small, small.name);
      upBtn.textContent = 'Uploading…';
      const ok = await run(() => api('/api/admin/about-image', { method: 'POST', body: fd }));
      upBtn.disabled = false; upBtn.textContent = 'Upload photo';
      if (ok) { toast('About photo updated'); render(); }
    });
    const actions = h('div', { class: 'actions' }, upBtn);
    if (current) actions.append(h('button', { class: 'btn danger', type: 'button',
      onclick: () => confirm('Remove the photo and go back to the default gradient?') && run(async () => { await api('/api/admin/about-image', { method: 'DELETE' }); render(); }, 'Photo removed') }, 'Remove photo'));
    return h('div', { class: 'card form' },
      h('strong', {}, 'About section photo'),
      h('p', { class: 'hint' }, 'Shown in the arch on the homepage. A portrait (tall) photo works best. It is resized automatically.'),
      h('div', { class: 'about-row' }, preview, h('div', { class: 'form' }, h('label', {}, 'Choose a photo', file), actions)));
  }

  // ---------- settings ----------
  async function renderSettings(panel) {
    panel.append(h('h2', {}, 'Site settings'));
    const s = await run(() => fetch('/api/settings').then(r => r.json())); if (!s) return;
    panel.append(aboutPhotoCard(s.about_image));
    const fields = [['brand', 'Brand name'], ['tagline', 'Hero tagline'], ['city', 'Location'], ['email', 'Email'], ['phone', 'Phone'], ['whatsapp', 'WhatsApp number (digits with country code)'], ['instagram', 'Instagram URL']];
    const inputs = {};
    const grid = h('div', { class: 'grid2' });
    fields.forEach(([k, l]) => { inputs[k] = h('input', { value: s[k] || '' }); grid.append(h('label', {}, l, inputs[k])); });
    inputs.about = h('textarea', { rows: 4 }, s.about || '');
    const form = h('div', { class: 'card form' }, grid, h('label', {}, 'About text', inputs.about),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => run(() => api('/api/admin/settings', { method: 'PUT', json: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])) }), 'Settings saved') }, 'Save settings')));
    panel.append(form);

    const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nxt = h('input', { type: 'password', autocomplete: 'new-password' });
    panel.append(h('div', { class: 'card form' }, h('strong', {}, 'Change password'),
      h('div', { class: 'grid2' }, h('label', {}, 'Current password', cur), h('label', {}, 'New password (min 8 chars)', nxt)),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => run(async () => { await api('/api/admin/password', { method: 'POST', json: { current: cur.value, next: nxt.value } }); cur.value = nxt.value = ''; }, 'Password changed') }, 'Update password'))));
  }

  if (token) showApp();
})();
