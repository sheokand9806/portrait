(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.textContent = html; return e; };
  const api = async (url, opts) => {
    const r = await fetch(url, opts);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Something went wrong');
    return data;
  };

  // ---------- nav ----------
  const nav = $('#nav'), burger = $('#burger'), links = $('#navLinks');
  const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 30);
  onScroll(); window.addEventListener('scroll', onScroll, { passive: true });
  burger.addEventListener('click', () => {
    const open = links.classList.toggle('open');
    burger.setAttribute('aria-expanded', open);
  });
  links.addEventListener('click', e => {
    if (e.target.closest('a')) { links.classList.remove('open'); burger.setAttribute('aria-expanded', false); }
  });
  $('#year').textContent = new Date().getFullYear();

  // ---------- reveal on scroll ----------
  const io = new IntersectionObserver(entries => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); }
  }), { threshold: .12 });
  const observe = () => document.querySelectorAll('.reveal:not(.in)').forEach(n => io.observe(n));
  observe();

  // ---------- settings ----------
  api('/api/settings').then(s => {
    document.querySelectorAll('[data-setting]').forEach(n => {
      const v = s[n.dataset.setting];
      if (v) n.textContent = v;
    });
    if (s.about_image) {
      const frame = $('#aboutImg');
      frame.style.backgroundImage = `url("${s.about_image}")`;
      frame.classList.add('has-photo');
    }
    if (s.brand) document.title = `${s.brand} — Wedding & Portrait Photography`;
    const email = $('#cEmail'), phone = $('#cPhone'), wa = $('#cWa'), ig = $('#cIg');
    if (s.email) email.href = 'mailto:' + s.email;
    if (s.phone) phone.href = 'tel:' + s.phone.replace(/[^+\d]/g, '');
    if (s.whatsapp) wa.href = 'https://wa.me/' + s.whatsapp.replace(/\D/g, '');
    else wa.closest('li').hidden = true;
    if (s.instagram) ig.href = s.instagram; else ig.closest('li').hidden = true;
  }).catch(() => {});

  // ---------- gallery ----------
  let photos = [], current = [], idx = 0;
  const gallery = $('#gallery'), filters = $('#filters');

  function renderGallery(list) {
    current = list;
    gallery.replaceChildren();
    if (!list.length) { gallery.append(el('p', 'empty', 'Nothing here yet.')); return; }
    list.forEach((p, i) => {
      const b = el('button', 'tile'); b.type = 'button'; b.setAttribute('aria-label', 'Open ' + p.title);
      const isVideo = p.media_type === 'video';
      const img = el('img'); img.src = isVideo ? p.poster : p.image; img.alt = p.title + ' — ' + p.category; img.loading = 'lazy'; img.decoding = 'async';
      const cap = el('div', 'cap'); cap.append(el('b', '', p.title), el('small', '', p.category));
      b.append(img, cap);
      if (isVideo) { b.classList.add('is-video'); b.setAttribute('aria-label', 'Play video: ' + p.title); b.append(el('span', 'play'), el('span', 'vbadge', 'Video')); }
      b.addEventListener('click', () => openLightbox(i));
      gallery.append(b);
    });
  }

  async function loadGallery() {
    try {
      photos = await api('/api/photos');
      const order = await api('/api/categories').catch(() => [...new Set(photos.map(p => p.category))]);
      const cats = ['All', ...order];
      filters.replaceChildren();
      cats.forEach((c, i) => {
        const b = el('button', 'chip' + (i === 0 ? ' active' : ''), c); b.type = 'button';
        b.addEventListener('click', () => {
          filters.querySelectorAll('.chip').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
          renderGallery(c === 'All' ? photos : photos.filter(p => p.category === c));
        });
        filters.append(b);
      });
      renderGallery(photos);

      // hero collage from featured photos
      const stills = photos.filter(p => p.media_type !== 'video');
      const feat = stills.filter(p => p.featured).slice(0, 3);
      const hc = $('#heroCards');
      (feat.length ? feat : stills.slice(0, 3)).forEach(p => {
        const d = el('div', 'hc'); const i = el('img'); i.src = p.image; i.alt = ''; d.append(i); hc.append(d);
      });
    } catch { gallery.append(el('p', 'empty', 'Could not load the portfolio. Please refresh.')); }
  }

  // ---------- lightbox ----------
  const lb = $('#lightbox'), lbImg = $('#lbImg'), lbVid = $('#lbVid'), lbCap = $('#lbCap');
  function stopVideo() { lbVid.pause(); lbVid.removeAttribute('src'); lbVid.removeAttribute('poster'); lbVid.load(); }
  function showLb() {
    const p = current[idx]; if (!p) return;
    stopVideo();
    if (p.media_type === 'video') {
      lbImg.hidden = true; lbVid.hidden = false;
      lbVid.poster = p.poster || ''; lbVid.src = p.image;
      const started = lbVid.play(); if (started && started.catch) started.catch(() => {});
    } else {
      lbVid.hidden = true; lbImg.hidden = false;
      lbImg.src = p.image; lbImg.alt = p.title;
    }
    lbCap.replaceChildren(document.createTextNode(p.title), el('small', '', p.category));
  }
  function openLightbox(i) { idx = i; showLb(); lb.hidden = false; document.body.style.overflow = 'hidden'; $('#lbClose').focus(); }
  function closeLb() { stopVideo(); lb.hidden = true; document.body.style.overflow = ''; }
  const step = d => { idx = (idx + d + current.length) % current.length; showLb(); };
  $('#lbClose').addEventListener('click', closeLb);
  $('#lbPrev').addEventListener('click', () => step(-1));
  $('#lbNext').addEventListener('click', () => step(1));
  lb.addEventListener('click', e => { if (e.target === lb) closeLb(); });
  document.addEventListener('keydown', e => {
    if (lb.hidden) return;
    if (e.key === 'Escape') closeLb();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
  });
  let tx = 0;
  lb.addEventListener('touchstart', e => (tx = e.touches[0].clientX), { passive: true });
  lb.addEventListener('touchend', e => { const dx = e.changedTouches[0].clientX - tx; if (Math.abs(dx) > 50) step(dx > 0 ? -1 : 1); });

  // ---------- booking form ----------
  const form = $('#bookForm'), msg = $('#formMsg'), btn = $('#bookBtn');
  $('#eventDate').min = new Date().toISOString().split('T')[0];
  form.addEventListener('submit', async e => {
    e.preventDefault();
    msg.className = 'form-msg'; msg.textContent = '';
    const data = Object.fromEntries(new FormData(form));
    if (!data.name.trim()) { msg.className = 'form-msg err'; msg.textContent = 'Please enter your name.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) { msg.className = 'form-msg err'; msg.textContent = 'Please enter a valid email.'; return; }
    btn.disabled = true; btn.textContent = 'Sending…';
    try {
      await api('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
      form.reset();
      msg.className = 'form-msg ok';
      msg.textContent = 'Thank you! Your enquiry has been received — we will reach out within 24 hours.';
    } catch (err) {
      msg.className = 'form-msg err'; msg.textContent = err.message;
    } finally { btn.disabled = false; btn.textContent = 'Send enquiry'; }
  });

  loadGallery();
})();
