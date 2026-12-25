// Each page's text, question and media are encrypted. The link on the tag carries a
// random code after "#" that browsers never send to the server; that code unlocks the
// question, and the code plus the right answer unlocks everything else.
const $ = (s) => document.querySelector(s);
const page = document.documentElement.dataset.page;
const base = new URL('..', location.href.split('#')[0]).href;
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const UI = {
  es: { env: 'Sobre', open: 'Abrir', day: 'Día', month: 'Mes', year: 'Año', number: 'Un número', text: 'Su respuesta', blank: 'Elijan', pickAll: 'Elijan una opción en cada espacio.', pick: 'Elijan una fecha completa.',
    scan: 'Esta página se abre con el sticker', scan2: 'Acerquen la parte de arriba del teléfono al sticker que está detrás de la polaroid y toquen el enlace que aparece.',
    badLink: 'El enlace parece incompleto. Escaneen el sticker otra vez.', offline: 'No se pudo cargar. Revisen la conexión a internet e intenten otra vez.', retry: 'Intentar otra vez',
    photo: 'Aquí va una foto', video: 'Aquí va un video', play: 'Ver video', listen: 'Activar sonido', mute: 'Quitar sonido', us: 'Caro y David', like: 'Me gusta', tap: 'Toquen para revelar', frost: 'Toquen para descongelar', loading: 'Cargando', failed: 'No se pudo cargar. Toquen para intentar otra vez.', again: 'Volver a ver la pregunta',
    test: 'Página de prueba', test2: 'Toquen un sobre para abrirlo y vuelvan atrás para elegir otro. Marquen los que ya revisaron.', answer: 'Respuesta', checked: 'Revisado', forget: 'Borrar las respuestas guardadas', forgot: 'Listo. Todos los sobres vuelven a hacer su pregunta.' },
  en: { env: 'Envelope', open: 'Open', day: 'Day', month: 'Month', year: 'Year', number: 'A number', text: 'Your answer', blank: 'Choose', pickAll: 'Please choose an option for each blank.', pick: 'Please choose a full date.',
    scan: 'This page opens with the sticker', scan2: 'Hold the top of your phone against the sticker on the back of the polaroid and tap the link that appears.',
    badLink: 'This link looks incomplete. Please scan the sticker again.', offline: 'This could not load. Check your internet connection and try again.', retry: 'Try again',
    photo: 'A photo goes here', video: 'A video goes here', play: 'Play video', listen: 'Turn sound on', mute: 'Turn sound off', us: 'Caro and David', like: 'Like', tap: 'Tap to reveal', frost: 'Tap to defrost', loading: 'Loading', failed: 'This could not load. Tap to try again.', again: 'See the question again',
    test: 'Test page', test2: 'Tap an envelope to open it, then go back to pick another. Tick the ones you have checked.', answer: 'Answer', checked: 'Checked', forget: 'Clear the saved answers', forgot: 'Done. Every envelope asks its question again.' },
};
const MONTHS = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
let lang = store.get('lang') === 'en' ? 'en' : 'es';
let data, gate, content, mediaKey, token, problem, misses = 0, busy = false, form = {};
const urls = new Map(), revealed = new Set(), liked = new Set();
const t = (v) => (v && typeof v === 'object' ? v[lang] : v) || '';
const ui = (k) => UI[lang][k];

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  n.append(...kids.filter((x) => x != null));
  return n;
}
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
// Must match norm() in build.mjs.
const norm = (x) => x.toLowerCase().normalize('NFD').replace(/[^\p{L}\p{N}|-]/gu, '');
async function unlock(box, secret) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(box.salt), iterations: box.iter }, raw, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  for (const { iv, ct } of box.boxes || [box]) {
    try {
      const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv) }, key, bytes(ct));
      return JSON.parse(new TextDecoder().decode(out));
    } catch {}
  }
  throw new Error('locked');
}

async function loadMedia(id, type, onProgress) {
  if (urls.has(id)) return urls.get(id);
  const res = await fetch(`${base}media/${id}.bin`);
  if (!res.ok) throw new Error(res.status);
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    if (total && onProgress) onProgress(Math.min(99, Math.round((got / total) * 100)));
  }
  const buf = new Uint8Array(await new Blob(parts).arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, mediaKey, buf.slice(12));
  const url = URL.createObjectURL(new Blob([plain], { type }));
  urls.set(id, url);
  return url;
}

const seen = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { seen.unobserve(e.target); e.target.load(); }
}, { rootMargin: '600px' });

function photo(id, type, w, h, alt) {
  const frame = el('div', { class: 'frame', style: w ? `aspect-ratio:${w}/${h}` : null });
  frame.load = async () => {
    frame.replaceChildren(el('span', { class: 'empty' }, `${ui('loading')}…`));
    try { frame.replaceChildren(el('img', { src: await loadMedia(id, type), alt })); }
    catch { frame.replaceChildren(el('button', { class: 'btn', type: 'button', onclick: frame.load }, ui('failed'))); }
  };
  seen.observe(frame);
  return frame;
}

// Where a photo found online comes from: kept in the page's code, not shown.
const credit = (c) => `${c.by}, ${c.license}, ${c.url}`;

// A silent, looping video with no controls that moves by itself, like a newspaper photo in
// Harry Potter. It starts with the tap that reveals it, which phones allow even in Low Power Mode.
const playing = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) if (isIntersecting) target.start(); else target.stop();
}, { threshold: 0.1 });
// Turns one video's sound on or off. Leaving the video turns it off, and only one plays aloud.
const SPEAKER = 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z';
function soundButton(v) {
  const b = el('button', { class: 'sound', type: 'button', onclick: () => v.sound(v.muted) });
  v.sound = (on) => {
    if (on) document.querySelectorAll('.frame video').forEach((x) => x !== v && x.sound?.(false));
    v.muted = !on;
    b.innerHTML = icon(SPEAKER + (on ? 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11' : 'M16 9.5l5 5M21 9.5l-5 5'));
    b.append(ui(on ? 'mute' : 'listen'));
    if (on) v.play().catch(() => {});
  };
  v.sound(false);
  return b;
}

function moving(m) {
  const frame = el('div', { class: 'frame', style: m.w ? `aspect-ratio:${m.w}/${m.h}` : null });
  frame.load = async () => {
    frame.replaceChildren(el('span', { class: 'empty' }, `${ui('loading')}…`));
    try {
      const poster = m.poster ? await loadMedia(m.poster, 'image/jpeg') : null;
      if (poster) frame.replaceChildren(el('img', { src: poster, alt: t(m.caption) }));
      const src = await loadMedia(m.id, m.type);
      // iPhones only play a video in the page if it was marked muted and inline before it got its source.
      const v = el('video', { muted: true, loop: true, playsinline: true, 'webkit-playsinline': true, preload: 'auto', poster, 'aria-label': t(m.caption) });
      v.muted = v.defaultMuted = true;
      v.start = () => { v.onScreen = true; if (revealed.has(m.id)) v.play().catch(() => {}); };
      v.stop = () => { v.onScreen = false; v.pause(); v.sound?.(false); };
      v.src = src;
      frame.replaceChildren(v);
      if (m.sound) frame.closest('.reveal').after(soundButton(v));
      playing.observe(v);
    } catch { frame.replaceChildren(el('button', { class: 'btn', type: 'button', onclick: frame.load }, ui('failed'))); }
  };
  seen.observe(frame);
  return frame;
}
const resume = () => document.querySelectorAll('.frame video').forEach((v) => { if (v.onScreen && v.paused && v.closest('.shown')) v.play().catch(() => {}); });
for (const type of ['touchend', 'click', 'visibilitychange']) document.addEventListener(type, resume, { passive: true });

// The numbered drawings in "How it works".
function step(s, i) {
  const art = el('div', { class: 'art' });
  art.innerHTML = s.art;
  return el('li', {}, el('span', { class: 'num', 'aria-hidden': 'true' }, String(i + 1)), art, el('p', {}, t(s)));
}

// A city's drawing with its name on it.
function city(s) {
  const n = el('div', { class: 'city', style: `color:${s.city.ink}` });
  n.innerHTML = s.city.art;
  n.append(el('h2', {}, t(s.h)));
  return n;
}

// Photos and videos start dark and undeveloped; a tap develops them.
function reveal(m, frame) {
  if (revealed.has(m.id)) return el('div', { class: 'reveal shown' }, frame);
  const label = ui(gate.look || 'tap');
  const cover = el('button', { class: 'cover', type: 'button', 'aria-label': m.secret ? label : `${label}: ${t(m.caption)}`, onclick: (e) => {
    if (revealed.has(m.id)) return;
    revealed.add(m.id);
    wrap.classList.add('shown');
    if (gate.look === 'frost') {
      // The ice melts outwards from the finger.
      const box = cover.getBoundingClientRect();
      if (e.detail) { cover.style.setProperty('--x', `${e.clientX - box.left}px`); cover.style.setProperty('--y', `${e.clientY - box.top}px`); }
      cover.classList.add('melt');
      setTimeout(() => cover.remove(), 1700);
    } else cover.remove();
    frame.querySelector('video')?.start();
  } }, el('span', {}, label));
  const wrap = el('div', { class: `reveal${m.secret ? ' secret' : ''}` }, frame, cover);
  return wrap;
}

// A photo or video shown as an Instagram post.
const icon = (d, cls = '') => `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true"><path d="${d}"/></svg>`;
const HEART = 'M12 20.5C5 15.5 2.5 12.3 2.5 8.7A4.9 4.9 0 0 1 12 6.7a4.9 4.9 0 0 1 9.5 2c0 3.6-2.5 6.8-9.5 11.8z';
function post(m, picture) {
  const head = el('div', { class: 'who' }), bar = el('div', { class: 'bar' });
  head.innerHTML = `<i>${icon(HEART)}</i>`;
  head.append(el('span', {}, el('b', {}, ui('us')), t(m.place || gate.caption)));
  const like = el('button', { type: 'button', 'aria-label': ui('like'), 'aria-pressed': String(liked.has(m.id)), onclick: () => {
    if (!liked.delete(m.id)) liked.add(m.id);
    like.setAttribute('aria-pressed', liked.has(m.id));
  } });
  like.innerHTML = icon(HEART);
  bar.append(like);
  bar.insertAdjacentHTML('beforeend', icon('M20.5 17.2a9.3 9.3 0 1 0-3.3 3.3l4.3 1z') + icon('M21.5 3 2.5 9.5l8 3.5zM21.5 3 14 21.5 10.5 13z') + icon('M5.5 3h13v18L12 15l-6.5 6z', 'save'));
  return el('figure', { class: 'post' }, head, picture, bar, el('figcaption', {}, el('b', {}, ui('us')), ` ${t(m.caption)}`));
}

// An upright video shown as a phone story, with a bar that follows the video.
function story(m) {
  const bar = el('i'), frame = moving(m);
  frame.addEventListener('timeupdate', ({ target: v }) => { bar.style.scale = `${v.currentTime / v.duration || 0} 1`; }, true);
  const head = el('div', { class: 'who' });
  head.innerHTML = `<i>${icon(HEART)}</i>`;
  head.append(el('b', {}, ui('us')));
  return el('figure', { class: 'story' }, el('div', { class: 'track' }, bar), head, reveal(m, frame), el('figcaption', {}, t(m.caption)));
}
const FLAKE = 'M12 2v20M3.3 7l17.4 10M20.7 7 3.3 17M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5M3.5 10.5 7 9.5 6 6M20.5 13.5l-3.5 1 1 3.5M20.5 10.5 17 9.5 18 6M3.5 13.5l3.5 1L6 18';
function ticket(m) {
  const stub = el('div', { class: 'stub' });
  stub.innerHTML = icon(FLAKE);
  return el('div', {}, reveal(m, el('div', { class: 'ticket' }, el('div', {}, el('span', {}, t(m.top)), el('strong', {}, t(m.main)), el('span', {}, t(m.small))), stub)));
}

function figure(m) {
  if (m.kind === 'ticket') return ticket(m);
  if (m.look === 'story' && m.id) return story(m);
  if (m.look === 'post' && m.id) return post(m, reveal(m, m.kind === 'photo' ? photo(m.id, m.type, m.w, m.h, t(m.caption)) : moving(m)));
  const caption = el('figcaption', {}, t(m.caption)), source = m.credit ? { 'data-credit': credit(m.credit) } : {};
  if (!m.id) return el('figure', {}, el('div', { class: 'frame' }, el('div', { class: 'empty' }, ui(m.kind))), caption);
  if (m.kind === 'photo') return el('figure', source, reveal(m, photo(m.id, m.type, m.w, m.h, t(m.caption))), caption);
  if (!m.player) return el('figure', {}, reveal(m, moving(m)), caption);
  const frame = m.poster ? photo(m.poster, 'image/jpeg', m.w, m.h, '') : el('div', { class: 'frame' });
  const play = el('button', { class: 'btn play', type: 'button', onclick: async () => {
    play.disabled = true;
    try {
      const url = await loadMedia(m.id, m.type, (p) => { play.textContent = `${ui('loading')} ${p}%`; });
      const v = el('video', { src: url, controls: true, playsinline: true });
      wrap.replaceChildren(v);
      v.play().catch(() => {});
    } catch { play.disabled = false; play.textContent = ui('failed'); }
  } }, ui('play'));
  const wrap = el('div', { style: 'position:relative' }, frame, play);
  return el('figure', {}, wrap, caption);
}

function fields(q) {
  const keep = (k) => (e) => { form[k] = e.target.value; };
  if (q.type === 'number') return [
    el('input', { id: 'answer', inputmode: 'numeric', autocomplete: 'off', maxlength: 6, required: true, 'aria-label': ui('number'), value: form.number, oninput: keep('number') }),
    el('button', { class: 'btn', disabled: busy }, ui('open'))];
  if (q.type === 'text') return [
    el('input', { id: 'answer', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'words', spellcheck: 'false', maxlength: 40, required: true, 'aria-label': ui('text'), value: form.text, oninput: keep('text') }),
    el('button', { class: 'btn', disabled: busy }, ui('open'))];
  if (q.type === 'blanks') {
    const [first, ...rest] = t(q.text).split('___');
    return [el('p', { class: 'q blanks' }, first, ...rest.flatMap((after, i) => {
      const s = el('select', { id: `blank${i}`, 'aria-label': ui('blank'), onchange: keep(`blank${i}`) },
        el('option', { value: '' }, ui('blank')), ...q.options.map((o) => el('option', { value: o.value }, t(o))));
      s.value = form[`blank${i}`] || '';
      return [s, after];
    })), el('button', { class: 'btn', disabled: busy }, ui('open'))];
  }
  if (q.type === 'pictures') return [el('div', { class: 'pictures' }, ...q.options.map((o, i) =>
    el('button', { type: 'button', disabled: busy, onclick: () => tryAnswer(String(i)) }, el('img', { src: o.src, alt: t(o) }))))];
  if (q.type === 'date') {
    const pick = (k, label, opts) => {
      const s = el('select', { id: k, onchange: keep(k) }, el('option', { value: '' }, '–'), ...opts.map(([v, x]) => el('option', { value: v }, x)));
      s.value = form[k] || '';
      return el('label', {}, label, s);
    };
    const pad = (n) => String(n).padStart(2, '0');
    const years = Array.from({ length: q.years[1] - q.years[0] + 1 }, (_, i) => String(q.years[0] + i));
    return [el('div', { class: 'date' },
      pick('day', ui('day'), Array.from({ length: 31 }, (_, i) => [pad(i + 1), i + 1])),
      pick('month', ui('month'), MONTHS[lang].map((m, i) => [pad(i + 1), m])),
      pick('year', ui('year'), years.map((y) => [y, y]))),
    el('button', { class: 'btn', disabled: busy }, ui('open'))];
  }
  return q.options.map((o, i) => el('button', { class: 'btn', type: 'button', disabled: busy, onclick: () => tryAnswer(String(i)) }, t(o)));
}

function submit(e) {
  e.preventDefault();
  const q = gate.question;
  if (q.type === 'number') tryAnswer((form.number || '').replace(/\D/g, ''));
  if (q.type === 'text') tryAnswer(form.text || '');
  if (q.type === 'blanks') {
    const picks = t(q.text).split('___').slice(1).map((_, i) => form[`blank${i}`]);
    if (!picks.every(Boolean)) { $('.hint').textContent = ui('pickAll'); return; }
    tryAnswer(picks.join('|'));
  }
  if (q.type === 'date') {
    if (!form.day || !form.month || !form.year) { $('.hint').textContent = ui('pick'); return; }
    tryAnswer(`${form.year}-${form.month}-${form.day}`);
  }
}

async function tryAnswer(answer, quiet) {
  if (busy) return;
  busy = true;
  try {
    const c = await unlock(data.body, `${token}|${norm(answer)}`);
    mediaKey = await crypto.subtle.importKey('raw', bytes(c.mediaKey), 'AES-GCM', false, ['decrypt']);
    content = c;
    store.set(`answer-${page}`, answer);
  } catch { if (!quiet) misses++; else store.del(`answer-${page}`); }
  busy = false;
  render();
  if (!quiet && content) scrollTo({ top: 0, behavior: 'smooth' });
  if (!quiet && !content) $('form').classList.add('shake');
}

// The private page with links to every envelope, for checking them without the stickers.
function testPage(main) {
  document.title = ui('test');
  const said = el('p', { role: 'status' });
  main.replaceChildren(el('h1', {}, ui('test')), el('p', { style: 'margin-top:16px' }, ui('test2')),
    el('ol', { class: 'tests' }, ...gate.menu.map((m) => el('li', {},
      el('a', { href: `${base}${m.n}/#${m.token}` }, el('b', {}, `${ui('env')} ${m.n}`), el('span', {}, t(m.title))),
      el('div', {}, el('span', {}, `${ui('answer')}: ${t(m.answer)}`),
        el('label', {}, el('input', { type: 'checkbox', checked: store.get(`checked-${m.n}`) === '1', onchange: (e) => store.set(`checked-${m.n}`, e.target.checked ? '1' : '') }), ui('checked')))))),
    el('button', { class: 'again', type: 'button', onclick: () => { gate.menu.forEach((m) => store.del(`answer-${m.n}`)); said.textContent = ui('forgot'); } }, ui('forget')), said);
}

function render() {
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === lang));
  const main = $('main');
  if (!gate) {
    $('.env').textContent = '';
    if (problem) main.replaceChildren(...[el('h1', {}, ui('scan')), el('p', { style: 'margin-top:16px' }, ui(problem)),
      problem === 'offline' ? el('button', { class: 'btn', type: 'button', onclick: () => location.reload() }, ui('retry')) : null].filter(Boolean));
    return;
  }
  if (gate.menu) return testPage(main);
  $('.env').textContent = `${ui('env')} ${page}`;
  document.title = t(gate.title);
  for (const [k, v] of Object.entries(gate.theme)) document.documentElement.style.setProperty(`--${k}`, v);
  $('meta[name=theme-color]').content = gate.theme.bg;
  if (gate.look) document.documentElement.dataset.look = gate.look;

  let pol = $('.polaroid');
  if (!pol) {
    pol = el('div', { class: 'polaroid' }, el('div', { class: 'pic' }), el('div', { class: 'caption' }));
    if (gate.photo) pol.firstChild.append(el('img', { src: gate.photo, alt: t(gate.caption) }));
    else pol.firstChild.innerHTML = gate.scene;
  }
  pol.lastChild.textContent = t(gate.caption);
  if (main.firstElementChild !== pol) main.replaceChildren(pol);
  while (pol.nextSibling) pol.nextSibling.remove();

  if (!content) {
    const q = gate.question;
    const hint = misses ? t(q.hints[Math.min(misses, q.hints.length) - 1]) : '';
    main.append(el('div', { class: 'gate' }, q.type === 'blanks' ? null : el('p', { class: 'q' }, t(q.text)), el('form', { onsubmit: submit }, ...fields(q)), el('p', { class: 'hint', role: 'status' }, hint)));
    return;
  }
  void pol.offsetWidth; // start from the undeveloped look so the photo "develops"
  document.body.classList.add('open');
  main.append(...[
    el('h1', {}, t(gate.title)),
    ...content.sections.map((s) => el('section', {}, s.city ? city(s) : s.h ? el('h2', {}, t(s.h)) : null, ...(t(s.p) || []).map((x) => el('p', {}, x)),
      s.steps ? el('ol', { class: 'manual' }, ...s.steps.map(step)) : null,
      s.media?.length ? el('div', { class: 'media' }, ...s.media.map(figure)) : null)),
    el('p', { class: 'note' }, t(content.next)),
    el('button', { class: 'again', type: 'button', onclick: () => { store.del(`answer-${page}`); location.reload(); } }, ui('again')),
  ].filter(Boolean));
}

async function start() {
  document.querySelectorAll('.lang button').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.lang; store.set('lang', lang); render(); }));
  token = location.hash.slice(1);
  if (!page || !token) { problem = 'scan2'; return render(); }
  try {
    // The query skips old copies that GitHub Pages keeps for ten minutes after an update.
    const res = await fetch(`${base}data/${page}.json?${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
    // An old copy of this page loads itself again, once, to get the current one.
    const mine = new URL(import.meta.url).search.slice(1);
    if (data.ver && mine && data.ver !== mine && location.search !== `?${data.ver}`) return location.replace(`${location.pathname}?${data.ver}${location.hash}`);
  } catch { problem = 'offline'; return render(); }
  try { gate = await unlock(data.gate, token); } catch { problem = 'badLink'; return render(); }
  const saved = store.get(`answer-${page}`);
  if (saved) await tryAnswer(saved, true); else render();
}
addEventListener('hashchange', () => location.reload());
start();
