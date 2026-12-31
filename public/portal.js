{
  // Accounts: sign-in, account, admin and setup pages. Everything from the server is shown as text, never as HTML.
  const $ = (id) => document.getElementById(id);
  const inApp = document.documentElement.classList.contains('in-app');
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== '' && c !== false));
    return node;
  };

  // While something is being saved, taps on buttons and links wait, so that nothing is sent twice or cut off halfway.
  let saving = 0;
  const bar = el('p', { className: 'saving', hidden: true, textContent: 'Saving. Please wait.' });
  bar.setAttribute('role', 'status');
  document.body.append(bar);
  let late;
  const hold = async (work) => {
    saving++;
    clearTimeout(late);
    late = setTimeout(() => { bar.hidden = false; }, 400); // quick saves do not flash
    try { return await work(); } finally {
      if (!--saving) { clearTimeout(late); bar.hidden = true; }
    }
  };
  document.addEventListener('click', (e) => {
    if (saving && e.target.closest('a, button, label.pick, label.shutter')) { e.preventDefault(); e.stopImmediatePropagation(); bar.hidden = false; }
  }, true);
  addEventListener('beforeunload', (e) => { if (saving) e.preventDefault(); });

  // ---------- signing out after a while without activity ----------
  // The server decides. This only warns in time, and takes what is on the screen away when the time is over.
  let used = Date.now();
  let idle = 0; // seconds
  let touched = 0;
  const soon = el('p', { className: 'saving away-soon', hidden: true, textContent: 'You will be signed out in a minute. Tap anywhere to stay signed in.' });
  soon.setAttribute('role', 'alert');
  document.body.append(soon);
  const left = () => idle - (Date.now() - used) / 1000;
  const look = async () => {
    if (!idle || saving) return;
    // Someone who types a long form is active too, so tell the server now and then.
    if (left() > 0 && touched > used && (left() < 60 || Date.now() - used > Math.min(300, idle / 4) * 1000)) await send('me').catch(() => {});
    if (left() <= 0) {
      // Another tab may have been busy.
      const r = await send('me?quiet=1').catch(() => null);
      if (!r) { location.replace('sign-in.html#away'); return; }
    }
    soon.hidden = left() > 60;
  };
  const watch = (seconds) => { if (!idle) setInterval(look, 10000); idle = seconds; used = Date.now(); };
  for (const name of ['pointerdown', 'keydown']) addEventListener(name, () => { touched = Date.now(); if (!soon.hidden) look(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  // The back button must not bring back a page from before signing out.
  addEventListener('pageshow', (e) => { if (e.persisted && document.body.dataset.portal) location.reload(); });

  const send = async (path, body) => {
    let res, data;
    try {
      res = await fetch(`api/${path}`, body === undefined ? { signal: AbortSignal.timeout(30000) } : {
        method: 'POST',
        headers: { 'Content-Type': body instanceof Blob ? 'application/pdf' : 'application/json', 'X-FloraVillas': '1' },
        body: body instanceof Blob ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(120000),
      });
      data = await res.json();
    } catch {
      throw Object.assign(new Error(body === undefined ? 'We could not reach the server. Check your connection and try again.' : 'We could not reach the server. Reload the page to see whether it was saved before you try again.'), { status: 0 });
    }
    if (res.ok && !path.includes('quiet=1')) used = Date.now();
    if (/^me(\?|$)/.test(path) && res.ok) { // not "meters"
      watch(data.left);
      if (data.user.needs_two_step && !$('two-step')) location.replace('account.html');
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, lines: data.lines });
    return data;
  };
  const api = (path, body) => (body === undefined ? send(path) : hold(() => send(path, body)));

  /** Runs a form's action once at a time and shows the result under it. */
  const onSubmit = (form, action) => form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = form.querySelector('[type=submit]');
    const message = form.querySelector('.message');
    const missing = [...form.querySelectorAll('[required]')].find((f) => !f.value.trim());
    message?.replaceChildren();
    if (missing) {
      if (message) message.textContent = 'Please fill in every field.';
      missing.focus();
      return;
    }
    button.disabled = true;
    try {
      await hold(() => action(Object.fromEntries(new FormData(form)), message));
    } catch (err) {
      if (!message) return;
      message.textContent = err.message;
      if (err.lines) message.append(el('ul', {}, ...err.lines.map((l) => el('li', { textContent: `Line ${l.line}: ${l.error}` }))));
    } finally {
      button.disabled = false;
    }
  });

  if (inApp) for (const name of ['gesturestart', 'gesturechange']) document.addEventListener(name, (e) => e.preventDefault(), { passive: false }); // iPhones ignore the zoom setting
  // An iPhone shows nothing in an empty date box.
  for (const box of document.querySelectorAll('input[type=date]')) {
    const mark = () => box.toggleAttribute('data-empty', !box.value);
    for (const name of ['input', 'change', 'blur']) box.addEventListener(name, mark);
    box.form?.addEventListener('reset', () => setTimeout(mark));
    mark();
  }
  /** Where each kind of login starts. In the app on a phone, that is the resident's own account. */
  const homes = inApp ? { agent: ['listings.html', 'Your listings'] } : { admin: ['admin-overview.html', 'Go to the admin pages'], shareholder: ['admin-overview.html', 'See all portfolios'], reader: ['admin-scan.html', 'Read meters'], agent: ['listings.html', 'Your listings'] };
  /** Office pages wait for this, so that buttons a person may not use never show. The server checks every request too. */
  const staff = document.body.dataset.portal === 'staff' ? api('me').then(({ user }) => { document.body.dataset.role = user.role; return user; }) : null;
  staff?.catch(() => {}); // each page reports the problem itself
  const same = (f) => { if (f.password !== f.again) throw new Error('The two new passwords are not the same.'); };
  const toSignIn = () => location.replace('sign-in.html');

  // ---------- notifications on this device ----------
  const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !/FloraVillasApp/.test(navigator.userAgent);
  const subscription = async () => (canPush ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null : null);
  const pushOn = async () => {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them for Flora Villas in the settings of this device.');
    const { key } = await api('push/key');
    await navigator.serviceWorker.register('sw.js');
    const ready = await navigator.serviceWorker.ready;
    const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = await ready.pushManager.getSubscription() || await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
    await api('push/subscribe', { address: sub.endpoint });
  };
  /** Stops notifications here, so that the next person to use this device does not get them. */
  const quiet = async () => {
    try {
      const sub = await subscription();
      if (!sub) return;
      await api('push/unsubscribe', { address: sub.endpoint });
      await sub.unsubscribe();
    } catch { /* signing out matters more */ }
  };
  for (const b of document.querySelectorAll('[data-sign-out]')) b.addEventListener('click', async () => {
    try { await quiet(); await api('logout', {}); toSignIn(); } catch (err) { b.textContent = 'Try again'; }
  });

  const rand = (cents) => {
    const [whole, part] = (cents / 100).toFixed(2).split('.');
    return `R\u00a0${whole.replace(/\B(?=(\d{3})+$)/g, '\u00a0')}.${part}`;
  };
  const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthName = (period) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const today = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10); // South African time
  const billState = (b) => (b.paid ? 'Paid' : b.due_on < today() ? `Was due ${longDate(b.due_on)}` : `Due ${longDate(b.due_on)}`);
  /** Shrinks the photo. Drawing it again also removes the place where it was taken. */
  const shrink = async (file) => {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  };
  const units = { electricity: 'kWh', water: 'kl' };
  const plain = (n) => String(Number(n));

  /** Splits pasted lines into columns. Tabs, semicolons or commas all work. */
  const lines = (value, names) => {
    const rows = value.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      const cells = l.split(l.includes('\t') ? '\t' : l.includes(';') ? ';' : ',').map((v) => v.trim());
      if (cells.length > names.length) throw new Error(`Line ${i + 1} has too many columns. If the amount has a comma in it, use a point.`);
      return Object.fromEntries(names.map((n, c) => [n, cells[c] || '']));
    });
    if (!rows.length) throw new Error('Paste at least one line.');
    return rows;
  };

  // ---------- sign in ----------
  const goHome = (user) => {
    try { localStorage.setItem('fv-member', '1'); } catch { /* storage blocked */ } // no visitor statistics on this device
    location.assign(homes[user.role] && !user.must_change && !user.needs_two_step ? homes[user.role][0] : 'account.html');
  };
  let ticket;
  if ($('signin')) $('was-away').hidden = location.hash !== '#away';
  onSubmit($('signin'), async (f) => {
    try {
      const r = await api('login', { login: f.login, password: f.password });
      if (r.user) return goHome(r.user);
      ticket = r.ticket;
      $('was-away').hidden = $('signin').hidden = true;
      $('second').hidden = false;
      $('code').focus();
    } finally {
      $('password').value = '';
    }
  });
  onSubmit($('second'), async (f) => {
    try {
      goHome((await api('login/code', { ticket, code: f.code })).user);
    } catch (err) {
      $('code').value = '';
      if (err.status !== 401) throw err;
      $('second').hidden = true;
      $('signin').hidden = false;
      $('signin').querySelector('.message').textContent = err.message;
      $('login').focus();
    }
  });

  // ---------- setup ----------
  onSubmit($('setup'), async (f, message) => {
    const { login } = await api('setup', f);
    $('setup').reset();
    message.replaceChildren(`Done. Your login name is ${login}. `, el('a', { href: 'sign-in.html', textContent: 'Sign in' }));
  });

  // ---------- account ----------
  const showAccount = (user) => {
    $('loading').hidden = true;
    $('new-password').hidden = !user.must_change;
    $('home').hidden = user.must_change;
    if (user.must_change) return $('new1').focus();
    document.body.toggleAttribute('data-second', user.needs_two_step);
    $('must-second').hidden = !user.needs_two_step;
    if (user.needs_two_step) return showTwoStep(user);
    $('hello').textContent = `Hello, ${user.first_name}`;
    $('hello-unit').textContent = user.unit ? `Unit ${user.unit}` : '';
    document.body.dataset.role = user.role;
    $('more-listings').hidden = $('to-listings').hidden = user.role !== 'admin' && !(user.unit && user.relation === 'owner');
    const [href, label] = homes[user.role] || [];
    $('to-admin').hidden = !href;
    if (href) Object.assign($('to-admin').firstElementChild, { href, textContent: label });
    showTwoStep(user);
    showPush(user);
    showNotices();
    Promise.all([
      api('bills').then(showBills).catch((err) => { $('owe').textContent = err.message; }),
      api('meters').then((data) => { showMeters(data); showUsage(data); }).catch((err) => { $('meters').textContent = err.message; }),
    ]).then(() => { if (location.hash && !phone.matches) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }); // the menu links to parts of this page
    $('confirm').hidden = user.details_confirmed;
    const rows = [
      ['Name', `${user.first_name} ${user.last_name}`], ['Unit', user.unit], ['You are the', user.relation],
      ['Email', user.email || 'None on record'], ['Phone', user.phone || 'None on record'], ['Login name', user.login],
    ];
    $('details').replaceChildren(...rows.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  };
  const showTwoStep = (user) => {
    let on = user.two_step;
    const parts = ['two-step-start', 'two-step-on', 'two-step-off', 'ts-codes'];
    const show = (id) => {
      for (const p of parts) { $(p).hidden = p !== id; if (p !== id && $(p).reset) $(p).reset(); }
      $('two-step-open').hidden = id === 'two-step-on' || id === 'ts-codes';
      $('two-step-open').textContent = id ? 'Cancel' : on ? 'Turn off' : 'Turn on';
      $('two-step-open').setAttribute('aria-expanded', String(Boolean(id)));
      $('two-step-now').textContent = on ? 'It is on.' : 'It is off.';
      $(id)?.querySelector('input')?.focus();
    };
    $('two-step-open').onclick = () => show($('two-step-open').getAttribute('aria-expanded') === 'true' ? '' : on ? 'two-step-off' : 'two-step-start');
    $('two-step-start').onsent = async (f) => {
      const { secret, link } = await api('two-step/start', { current: f.current });
      if (!window.qrcode) await new Promise((ok, no) => { document.head.append(el('script', { src: 'qrcode.js?v=2.0.4', onload: ok, onerror: () => no(new Error('The picture could not load. Try again.')) })); });
      const qr = window.qrcode(0, 'M');
      qr.addData(link);
      qr.make();
      const n = qr.getModuleCount();
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'QR code with the key below');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      let d = '';
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
      path.setAttribute('d', d);
      svg.append(path);
      svg.setAttribute('shape-rendering', 'crispEdges');
      $('ts-qr').replaceChildren(svg);
      $('ts-link').href = link;
      $('ts-key').textContent = secret.replace(/(.{4})(?=.)/g, '$1 ');
      show('two-step-on');
    };
    $('two-step-on').onsent = async (f) => {
      const { codes } = await api('two-step/on', { code: f.code });
      on = true;
      $('ts-qr').replaceChildren();
      $('ts-key').textContent = '';
      $('ts-link').href = 'account.html';
      $('ts-codes').querySelector('ul').replaceChildren(...codes.map((c) => el('li', { textContent: c })));
      show('ts-codes');
      $('ts-codes').focus();
    };
    $('two-step-off').onsent = async (f) => { await api('two-step/off', { current: f.current, code: f.code }); on = false; show(''); };
    $('ts-done').onclick = () => {
      $('ts-codes').querySelector('ul').replaceChildren();
      if (user.needs_two_step) location.assign(homes[user.role]?.[0] || 'account.html'); else show('');
    };
    show('');
  };
  for (const id of ['two-step-start', 'two-step-on', 'two-step-off']) onSubmit($(id), (f) => $(id).onsent(f));
  const showNotices = async () => {
    const { notices } = await api('notices').catch(() => ({ notices: [] }));
    const recent = notices.filter((n, i) => !n.seen || (i < 3 && Date.now() - new Date(`${n.at.replace(' ', 'T')}Z`) < 14 * 864e5)).slice(0, 5);
    $('notices').hidden = !recent.length;
    $('notices').querySelector('ul').replaceChildren(...recent.map((n) => el('li', { className: n.seen ? '' : 'new' }, el('a', { href: /^[a-z-]+\.html(#[a-z-]+)?$/.test(n.page) ? n.page : 'account.html' },
      el('h3', { textContent: n.title }), el('p', { textContent: n.body }), el('p', { className: 'muted note', textContent: longDate(n.at.slice(0, 10)) })))));
    if (notices.some((n) => !n.seen)) send('notices/seen', {}).catch(() => {});
  };
  const showPush = async (user) => {
    const say = (text) => { $('push-now').textContent = text; };
    const phoneOnly = /iPhone|iPad/.test(navigator.userAgent) && !inApp;
    let on = canPush && Notification.permission === 'granted' && await subscription();
    const later = () => { try { return localStorage.getItem('fv-push-later'); } catch { return '1'; } };
    const paint = () => {
      say(on ? 'On' : !canPush ? (phoneOnly ? 'Add the app to your home screen first' : 'Not possible here') : Notification.permission === 'denied' ? 'Blocked in the settings of this device' : 'Off');
      $('push').disabled = !canPush;
      $('push-ask').hidden = Boolean(on) || !canPush || Notification.permission === 'denied' || Boolean(later());
    };
    const change = async () => {
      try {
        if (on) { await quiet(); on = null; } else { await pushOn(); on = await subscription(); }
        paint();
      } catch (err) { paint(); say(err.message); $('push-ask').querySelector('p').textContent = err.message; }
    };
    $('push').onclick = change;
    $('push-yes').onclick = change;
    $('push-no').onclick = () => { try { localStorage.setItem('fv-push-later', '1'); } catch { /* storage blocked */ } $('push-ask').hidden = true; };
    paint();
    if (on) send('push/subscribe', { address: on.endpoint }).catch(() => {}); // this device now belongs to this person
  };
  const showBills = ({ bills }) => {
    const open = bills.filter((b) => !b.paid).sort((a, b) => a.due_on.localeCompare(b.due_on));
    const [first] = open;
    $('owe').replaceChildren(...(first ? [
      el('p', { textContent: 'You owe' }),
      el('p', { className: 'sum', textContent: rand(open.reduce((sum, b) => sum + b.cents, 0)) }),
      el('p', { textContent: open.length > 1 ? `${open.length} unpaid bills. The oldest ${first.due_on < today() ? 'was' : 'is'} due ${longDate(first.due_on)}.` : `${first.title} for ${monthName(first.period)}. ${billState(first)}.` }),
      ...(first.has_file ? [el('a', { className: 'button', href: `api/bills/${first.id}/file`, textContent: open.length > 1 ? 'Open the oldest statement' : 'Open the statement' })] : []),
    ] : [el('p', { className: 'sum', textContent: bills.length ? 'All paid' : 'No bills yet' }), el('p', { textContent: bills.length ? 'Thank you. You owe nothing.' : 'Your bills will show here.' })]));
    $('no-bills').hidden = bills.length > 0;
    $('bills-note').hidden = !open.length;
    $('bills').hidden = !bills.length;
    $('bills').replaceChildren(...bills.map((b) => el('li', {},
      el('div', {}, el('h3', { textContent: b.title }), el('p', { className: 'muted', textContent: monthName(b.period) })),
      el('div', {}, el('p', { textContent: rand(b.cents) }), el('p', { className: 'muted', textContent: billState(b) })),
      el('div', { className: 'row-actions' }, b.has_file ? el('a', { href: `api/bills/${b.id}/file`, textContent: 'Download PDF' }) : null))));
  };
  /** The latest use of each meter, with the photo that proves it. */
  const showUsage = ({ meters }) => {
    const known = meters.filter((m) => m.active && m.readings.length);
    $('usage').hidden = !known.length;
    $('usage').replaceChildren(...known.map((m) => {
      const [last] = m.readings;
      return el('div', { className: 'use' }, last.photo ? el('img', { src: `api/photos/${last.id}`, alt: '', loading: 'lazy' }) : null,
        el('div', {}, el('h2', { textContent: m.kind === 'water' ? 'Water' : 'Electricity' }),
          el('p', { textContent: last.used === null ? `${plain(last.value)} ${units[m.kind]} on the meter` : `${plain(last.used)} ${units[m.kind]} used` }),
          el('p', { className: 'muted', textContent: `Read on ${longDate(last.read_on)}` })));
    }));
  };
  const roleNames = { shareholder: 'shareholder', admin: 'admin or trustee', reader: 'meter reader', agent: 'agency' };
  const showMeters = ({ meters }) => {
    $('meters').replaceChildren(...(meters.length ? meters.map((m) => el('div', { className: 'meter' },
      el('h3', { textContent: `${m.kind === 'water' ? 'Water' : 'Electricity'}${m.active ? '' : ', old meter'}` }),
      el('p', { className: 'muted', textContent: `Meter ${m.number}` }),
      el('table', {},
        el('thead', {}, el('tr', {}, ...['Date', 'Reading', 'Used'].map((t) => el('th', { textContent: t })))),
        el('tbody', {}, ...m.readings.map((r) => el('tr', {}, ...[['Date', longDate(r.read_on)], ['Reading', `${plain(r.value)} ${units[m.kind]}`], ['Used', r.used === null ? 'Not known yet' : `${plain(r.used)} ${units[m.kind]}`]].map(([l, t]) => { const td = el('td', {}, el('span', { textContent: t })); if (l === 'Reading' && r.photo) td.firstChild.append(' ', el('a', { href: `api/photos/${r.id}`, target: '_blank', textContent: 'Photo' })); td.dataset.l = l; return td; })))))))
      : [el('p', { textContent: 'There are no readings for your unit yet.' })]));
  };
  // On a phone, the dock shows one part of the account at a time, like screens in an app. On a wide screen it is one page.
  const phone = matchMedia('(max-width: 700px)');
  if ($('account')) {
    const views = { '#bills-title': 'bills', '#meters-title': 'meters', '#more': 'more' };
    const show = () => {
      const view = views[location.hash] || 'home';
      document.body.dataset.view = view;
      for (const a of document.querySelectorAll('.tabs a')) {
        if (a.pathname === location.pathname && (views[a.hash] || 'home') === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      }
      if (phone.matches) scrollTo({ top: 0, behavior: 'instant' });
    };
    show();
    addEventListener('hashchange', () => {
      if (phone.matches && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(show); else show();
    });
    const sizes = { '': 'Normal', large: 'Large', larger: 'Larger' };
    const size = () => { $('text-now').textContent = sizes[document.documentElement.dataset.text] || 'Normal'; };
    $('text-size').addEventListener('click', () => {
      const all = Object.keys(sizes);
      const next = all[(all.indexOf(document.documentElement.dataset.text || '') + 1) % all.length];
      document.documentElement.dataset.text = next;
      try { localStorage.setItem('fv-text', next); } catch { /* storage blocked: the choice lasts for this page */ }
      size();
    });
    size();
    $('dark').addEventListener('click', () => $('theme').click());
    api('me').then(({ user }) => showAccount(user), (err) => (err.status === 401 ? toSignIn() : ($('loading').textContent = err.message)));
    onSubmit($('new-password'), async (f) => { same(f); showAccount((await api('password', { password: f.password })).user); });
    onSubmit($('change-password'), async (f, message) => {
      same(f);
      await api('password', { current: f.current, password: f.password });
      $('change-password').reset();
      message.textContent = 'Password saved. Other devices are signed out.';
    });
    const told = $('details-message');
    $('details-right').addEventListener('click', async () => {
      try { await api('details', { correct: true }); $('confirm').hidden = true; $('correction').hidden = true; told.textContent = 'Thank you. Your details are confirmed.'; } catch (err) { told.textContent = err.message; }
    });
    $('details-wrong').addEventListener('click', () => { $('correction').hidden = false; $('note').focus(); });
    $('correction').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api('details', { correct: false, note: $('note').value });
        $('correction').reset();
        $('correction').hidden = $('confirm').hidden = true;
        told.textContent = 'Sent. The office will fix your details.';
      } catch (err) { told.textContent = err.message; }
    });
  }

  // ---------- admin ----------
  /** First tap asks, second tap does it. */
  const sure = (button, question, action) => button.addEventListener('click', async () => {
    if (button.dataset.sure !== '1') {
      const label = button.textContent;
      button.dataset.sure = '1';
      button.textContent = question;
      setTimeout(() => { button.dataset.sure = ''; button.textContent = label; }, 5000);
      return;
    }
    button.disabled = true;
    await action();
    button.disabled = false;
  });
  const closeButtons = () => { for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => { b.closest('form').hidden = true; }); };
  const adminOnly = (err) => {
    if (err.status === 401) toSignIn();
    else if (err.status === 403) location.replace('account.html');
    else $('loading').textContent = err.message;
  };

  if ($('admin')) {
    let people = [];
    let editing = null;
    const say = (text) => { $('admin-message').textContent = text; };
    const fail = (err) => (err.status === 401 ? toSignIn() : say(err.message));

    const showSlips = (slips) => {
      $('slip-list').replaceChildren(...slips.map((s) => el('article', { className: 'slip' },
        el('h3', { textContent: s.unit ? `${s.name}, unit ${s.unit}` : s.name }),
        el('dl', {}, ...[['Login name', s.login], ['Password', s.password], ['Website', 'floravillas.co.za/sign-in.html']].map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v })))),
        el('p', { textContent: `Sign in within ${s.days} days, then choose your own password. Do not share this slip.` }))));
      $('slips').hidden = false;
      $('slips').focus();
    };

    const status = (p) => (!p.active ? 'Login switched off' : p.must_change ? 'Has not signed in yet' : p.details_confirmed_at ? 'Details confirmed' : 'Details not confirmed yet');
    const list = () => {
      const find = $('find').value.trim().toLowerCase();
      const shown = people.filter((p) => !find || [p.first_name, p.last_name, `${p.first_name} ${p.last_name}`, p.unit, p.email, p.login].some((v) => (v || '').toLowerCase().includes(find)));
      $('people').replaceChildren(...shown.map((p) => {
        const edit = el('button', { type: 'button', className: 'edit', textContent: 'Edit' });
        const reset = el('button', { type: 'button', className: 'edit', textContent: 'New password' });
        const active = el('button', { type: 'button', className: 'edit', textContent: p.active ? 'Switch off' : 'Switch on' });
        edit.addEventListener('click', () => openPerson(p));
        sure(reset, 'Tap again to replace it', () => api(`admin/people/${p.id}/reset`, {}).then((r) => { showSlips(r.slips); return load(); }).catch(fail));
        const second = p.two_step ? el('button', { type: 'button', className: 'edit', textContent: 'Lost phone' }) : null;
        if (second) sure(second, 'Turn off two-step sign-in?', () => api(`admin/people/${p.id}/two-step-off`, {}).then(load).catch(fail));
        sure(active, 'Tap again to confirm', () => api(`admin/people/${p.id}/active`, { active: !p.active }).then(load).catch(fail));
        return el('li', {},
          el('div', {}, el('h3', { textContent: `${p.first_name} ${p.last_name}` }), el('p', { className: 'muted', textContent: [p.unit && `Unit ${p.unit}`, p.relation, roleNames[p.role]].filter(Boolean).join(', ') })),
          el('div', {}, el('p', { textContent: p.login }), el('p', { className: 'muted', textContent: status(p) })),
          el('div', { className: 'row-actions' }, edit, reset, second, active));
      }));
      if (!shown.length) $('people').append(el('li', { textContent: find ? 'Nobody matches that.' : 'Add the first person to get started.' }));
    };

    const load = async () => {
      const data = await api('admin/people');
      people = data.people;
      $('loading').hidden = true;
      $('admin-home').hidden = false;
      $('corrections').hidden = !data.corrections.length;
      $('corrections').querySelector('ul').replaceChildren(...data.corrections.map((c) => {
        const done = el('button', { type: 'button', textContent: 'Mark as fixed' });
        const edit = el('button', { type: 'button', textContent: 'Edit details' });
        done.addEventListener('click', () => api(`admin/corrections/${c.id}`, {}).then(load, fail));
        edit.addEventListener('click', () => openPerson(people.find((p) => p.id === c.user_id)));
        return el('li', {}, el('div', {}, el('strong', { textContent: `${c.first_name} ${c.last_name}${c.unit ? `, unit ${c.unit}` : ''}` }), el('p', { textContent: c.note })), el('div', { className: 'row-actions' }, edit, done));
      }));
      list();
    };

    /** Only a resident must have a unit. */
    const byAccess = () => {
      const must = $('p-role').value === 'resident';
      $('p-unit').required = must;
      $('p-unit-label').textContent = must ? 'Unit number' : 'Unit number, only if they have one here';
      $('p-relation-box').hidden = !must && !$('p-unit').value.trim();
    };
    $('p-role').addEventListener('change', byAccess);
    $('p-unit').addEventListener('input', byAccess);
    const openPerson = (p) => {
      editing = p;
      const form = $('person');
      form.reset();
      form.querySelector('.message').textContent = '';
      $('person-title').textContent = p ? `Edit ${p.first_name} ${p.last_name}` : 'Add a person';
      if (p) for (const name of ['first_name', 'last_name', 'unit', 'relation', 'email', 'phone', 'role']) form.elements[name].value = p[name] || (name === 'relation' ? 'owner' : '');
      byAccess();
      $('import').hidden = true;
      form.hidden = false;
      form.scrollIntoView({ block: 'center' });
      $(p ? 'p-first' : 'p-role').focus({ preventScroll: true });
    };

    $('add').addEventListener('click', () => openPerson(null));
    $('import-open').addEventListener('click', () => { $('person').hidden = true; $('import').hidden = false; $('rows').focus(); });
    closeButtons();
    $('find').addEventListener('input', list);
    $('print').addEventListener('click', () => print());
    $('slips-done').addEventListener('click', () => { $('slip-list').replaceChildren(); $('slips').hidden = true; });

    onSubmit($('person'), async (f) => {
      const { slips } = await api(editing ? `admin/people/${editing.id}` : 'admin/people', f);
      $('person').hidden = true;
      say(slips ? '' : 'Saved. The resident will be asked to confirm the new details.');
      if (slips) showSlips(slips);
      await load();
    });
    onSubmit($('import'), async (f, message) => {
      const rows = lines($('rows').value, ['unit', 'first_name', 'last_name', 'relation', 'email', 'phone']);
      const { slips } = await api('admin/import', { rows });
      $('import').reset();
      $('import').hidden = true;
      showSlips(slips);
      await load();
    });
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- admin: bills ----------
  if ($('admin-bills')) {
    const say = (text) => { $('page-message').textContent = text; };
    const fail = (err) => (err.status === 401 ? toSignIn() : say(err.message));
    const isPdf = (f) => f.size <= 5 * 1024 * 1024 && /\.pdf$/i.test(f.name);
    let fileFor = null;

    const load = async (month = '') => {
      const data = await api(`admin/bills${month ? `?period=${month}` : ''}`);
      $('loading').hidden = true;
      $('page').hidden = false;
      $('month').replaceChildren(...data.months.map((m) => el('option', { value: m, textContent: monthName(m), selected: m === data.month })));
      $('month').disabled = !data.months.length;
      const sum = (list) => rand(list.reduce((t, b) => t + b.cents, 0));
      $('totals').textContent = data.bills.length ? `${data.bills.length} ${data.bills.length === 1 ? 'bill' : 'bills'}, ${sum(data.bills)} in total. Unpaid: ${sum(data.bills.filter((b) => !b.paid))}.` : 'No bills have been sent yet.';
      $('bill-list').replaceChildren(...data.bills.map((b) => {
        const paid = el('button', { type: 'button', className: 'edit', textContent: b.paid ? 'Mark as unpaid' : 'Mark as paid' });
        const pdf = el('button', { type: 'button', className: 'edit', textContent: b.has_file ? 'Replace PDF' : 'Add PDF' });
        const away = el('button', { type: 'button', className: 'edit', textContent: 'Withdraw' });
        const again = () => load(data.month);
        paid.addEventListener('click', () => api(`admin/bills/${b.id}/paid`, { paid: !b.paid }).then(again).catch(fail));
        pdf.addEventListener('click', () => { fileFor = { id: b.id, again }; $('one-file').click(); });
        sure(away, 'Tap again to withdraw', () => api(`admin/bills/${b.id}/withdraw`, {}).then(again).catch(fail));
        return el('li', {},
          el('div', {}, el('h3', { textContent: b.unit ? `Unit ${b.unit}` : b.name }), el('p', { className: 'muted', textContent: b.name })),
          el('div', {}, el('p', { textContent: `${b.title}, ${rand(b.cents)}` }), el('p', { className: 'muted', textContent: billState(b) })),
          el('div', { className: 'row-actions' }, b.has_file ? el('a', { href: `api/bills/${b.id}/file`, textContent: 'PDF' }) : null, paid, pdf, away));
      }));
    };

    $('month').addEventListener('change', () => load($('month').value).catch(fail));
    $('one-file').addEventListener('change', async () => {
      const [file] = $('one-file').files;
      $('one-file').value = '';
      if (!file || !fileFor) return;
      if (!isPdf(file)) return say('Choose a PDF of up to 5 MB.');
      try { await api(`admin/bills/${fileFor.id}/file`, file); say('PDF saved.'); await fileFor.again(); } catch (err) { fail(err); }
    });
    $('send-open').addEventListener('click', () => {
      $('send').hidden = false;
      $('b-period').value ||= today().slice(0, 7);
      $('b-title').focus();
    });
    closeButtons();
    onSubmit($('send'), async (f) => {
      const rows = lines($('b-rows').value, ['who', 'amount']);
      // Match every file to a line before anything is sent.
      const files = new Map();
      for (const file of $('b-files').files) {
        const key = file.name.replace(/\.pdf$/i, '').trim().toLowerCase();
        if (!isPdf(file)) throw new Error(`${file.name} is not a PDF of up to 5 MB.`);
        if (!rows.some((r) => r.who.toLowerCase() === key)) throw new Error(`${file.name} does not match any line. Name it after the unit or login name.`);
        files.set(key, file);
      }
      const { sent } = await api('admin/bills', { title: f.title, period: f.period, due_on: f.due_on, rows });
      const missed = [];
      for (const bill of sent) {
        const file = files.get(bill.who.toLowerCase());
        if (file) try { await api(`admin/bills/${bill.id}/file`, file); } catch { missed.push(bill.who); }
      }
      $('send').reset();
      $('send').hidden = true;
      say(`${sent.length} ${sent.length === 1 ? 'bill' : 'bills'} sent.${missed.length ? ` These PDFs did not upload: ${missed.join(', ')}. Add them from the list below.` : ''}`);
      await load(f.period);
    });
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- admin: meters ----------
  if ($('admin-meters')) {
    let meters = [];
    const say = (text) => { $('page-message').textContent = text; };
    const list = () => {
      const find = $('find').value.trim().toLowerCase();
      const shown = meters.filter((m) => !find || m.unit.toLowerCase().startsWith(find));
      $('meter-list').replaceChildren(...shown.map((m) => {
        const [last] = m.readings;
        const remove = el('button', { type: 'button', className: 'edit', textContent: 'Remove last reading' });
        if (last) sure(remove, 'Tap again to remove it', () => api(`admin/readings/${last.id}/remove`, {}).then(load).catch((err) => say(err.message)));
        return el('li', {},
          el('div', {}, el('h3', { textContent: `Unit ${m.unit}` }), el('p', { className: 'muted', textContent: `${m.kind === 'water' ? 'Water' : 'Electricity'}, meter ${m.number}${m.active ? '' : ', replaced'}` })),
          el('div', {}, el('p', { textContent: last ? `${plain(last.value)} ${units[m.kind]}` : 'No readings' }), last ? el('p', { className: 'muted', textContent: `${longDate(last.read_on)}${last.used === null ? '' : `, used ${plain(last.used)} ${units[m.kind]}`}` }) : null),
          el('div', { className: 'row-actions' }, last?.photo ? el('a', { href: `api/photos/${last.id}`, target: '_blank', textContent: 'See photo' }) : null, last ? remove : null),
          last?.photo ? el('p', { className: 'muted proof', textContent: [`Photo taken ${new Date(`${last.taken_at.replace(' ', 'T')}Z`).toLocaleString('en-ZA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Johannesburg' })}`, last.owner && `owner ${last.owner}`, last.suggested && Number(last.suggested) !== Number(last.value) && `the phone read ${last.suggested}`].filter(Boolean).join(', ') }) : null);
      }));
      if (!shown.length) $('meter-list').append(el('li', { textContent: find ? 'No meter for that unit.' : 'Add the first readings to get started.' }));
    };
    const load = async () => {
      const data = await api('admin/meters');
      ({ meters } = data);
      const { progress } = data;
      $('progress').hidden = !progress.units;
      $('progress').replaceChildren(el('h2', { textContent: monthName(progress.month) }), ...['electricity', 'water'].map((kind) => {
        const left = progress[kind];
        const name = kind === 'water' ? 'Water' : 'Electricity';
        return el('p', { textContent: `${name}: ${progress.units - left.length} of ${progress.units} units read.${left.length && left.length < progress.units ? ` Still to read: ${left.slice(0, 40).join(', ')}${left.length > 40 ? ` and ${left.length - 40} more` : ''}.` : ''}` });
      }));
      $('loading').hidden = true;
      $('page').hidden = false;
      list();
    };
    $('find').addEventListener('input', list);
    $('readings-open').addEventListener('click', () => { $('readings').hidden = false; $('m-on').value ||= today(); $('m-kind').focus(); });
    closeButtons();
    onSubmit($('readings'), async (f) => {
      const { saved } = await api('admin/readings', { kind: f.kind, read_on: f.read_on, new_meters: $('m-new').checked, rows: lines($('m-rows').value, ['unit', 'value', 'number']) });
      $('readings').reset();
      $('readings').hidden = true;
      say(`${saved} ${saved === 1 ? 'reading' : 'readings'} saved.`);
      await load();
    });
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- moving ----------
  const kinds = { in: 'Moving in', out: 'Moving out', furniture: 'Moving furniture' };
  const states = { waiting: 'Waiting for the office', approved: 'Approved', declined: 'Declined', cancelled: 'Cancelled' };
  const moveDay = (m) => `${longDate(m.move_on)} from ${m.start_at}`;
  const facts = (rows) => el('dl', {}, ...rows.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));

  if ($('moving')) {
    const told = $('page-message');
    const load = async () => {
      const { moves } = await api('moves');
      $('my-moves').hidden = !moves.length;
      $('my-moves').querySelector('ul').replaceChildren(...moves.map((m) => {
        const cancel = el('button', { type: 'button', textContent: 'Cancel this move' });
        sure(cancel, 'Tap again to cancel it', () => api(`moves/${m.id}/cancel`, {}).then(load).catch((err) => { told.textContent = err.message; }));
        const open = ['waiting', 'approved'].includes(m.status) && m.move_on >= today();
        return el('li', {},
          el('div', {}, el('h3', { textContent: kinds[m.kind] }), el('p', { className: 'muted', textContent: moveDay(m) })),
          el('div', {}, el('p', { textContent: states[m.status] }), m.office_note ? el('p', { className: 'muted', textContent: m.office_note }) : null),
          el('div', { className: 'row-actions' }, open ? cancel : null));
      }));
    };
    Promise.all([api('me'), load()]).then(([{ user }]) => {
      if (user.must_change) return location.replace('account.html');
      $('loading').hidden = true;
      $('page').hidden = false;
      $('v-on').min = new Date(Date.now() + 50 * 3600e3).toISOString().slice(0, 10);
      $('v-phone').value ||= user.phone || '';
      $('v-email').value ||= user.email || '';
      if (user.relation === 'owner') {
        $('v-owner').value ||= `${user.first_name} ${user.last_name}`;
        $('v-owner-phone').value ||= user.phone || '';
      }
    }).catch((err) => (err.status === 401 ? toSignIn() : err.status === 403 ? location.replace('account.html') : ($('loading').textContent = err.message)));
    onSubmit($('move'), async (f, message) => {
      await api('moves', { ...f, vehicle_ok: $('v-vehicle-ok').checked, rules_ok: $('v-rules-ok').checked });
      message.textContent = '';
      for (const field of ['v-on', 'v-sign', 'v-keys', 'v-vehicle']) $(field).value = '';
      $('v-vehicle-ok').checked = $('v-rules-ok').checked = false;
      await load();
      told.textContent = 'Sent. The office will answer here. Do not let the truck come before it is approved.';
      $('my-moves').scrollIntoView();
    });
  }

  // ---------- listings ----------
  const listingState = (l) => (l.status === 'waiting' ? 'Waiting for the office' : l.status === 'declined' ? 'Not approved' : l.expired ? `Ended on ${longDate(l.expires_on)}` : `On the website until ${longDate(l.expires_on)}`);
  const priced = (l) => `${l.deal === 'rent' ? 'To rent' : 'For sale'}, ${rand(l.price * 100).slice(0, -3)}${l.deal === 'rent' ? ' a month' : ''}`;

  if ($('listings')) {
    const form = $('listing');
    const say = (text) => { $('page-message').textContent = text; };
    let user, editing, photos;
    const byDeal = () => {
      const deal = $('l-deal').value;
      $('l-price-label').textContent = deal === 'rent' ? 'Rent a month in rand' : 'Asking price in rand';
      for (const box of form.querySelectorAll('[data-for]')) box.hidden = box.dataset.for !== deal;
    };
    const showPhotos = () => $('l-photos').replaceChildren(...photos.map((p, i) => {
      const remove = el('button', { type: 'button', textContent: 'Remove' });
      remove.setAttribute('aria-label', `Remove photo ${i + 1}`);
      remove.addEventListener('click', () => { photos.splice(i, 1); showPhotos(); });
      return el('li', {}, el('img', { src: p.url, alt: `Photo ${i + 1}` }), remove);
    }));
    const open = (l) => {
      form.reset();
      form.querySelector('.message').textContent = '';
      editing = l || null;
      photos = (l?.photos || []).map((id) => ({ id, url: `api/listing-photos/${id}` }));
      $('listing-title').textContent = l ? `Change the listing for unit ${l.unit}` : 'Add a listing';
      $('l-name').value = `${user.first_name} ${user.last_name}`;
      $('l-phone').value = user.phone || '';
      if (l) for (const [k, v] of Object.entries(l)) if (form.elements[k]) form.elements[k].value = v ?? '';
      form.querySelector('[type=submit]').textContent = user.role === 'admin' ? 'Put it on the website' : 'Send to the office';
      byDeal();
      showPhotos();
      form.hidden = false;
      $('listing-title').focus();
    };
    const load = async () => {
      const { listings } = await api('listings/mine');
      $('my-listings').replaceChildren(...(listings.length ? listings.map((l) => {
        const change = el('button', { type: 'button', textContent: 'Change' });
        change.addEventListener('click', () => open(l));
        const renew = el('button', { type: 'button', textContent: 'Renew for 60 days' });
        renew.addEventListener('click', () => api(`listings/${l.id}/renew`, {}).then((r) => { say(`Unit ${l.unit} stays on the website until ${longDate(r.expires_on)}.`); return load(); }).catch((err) => say(err.message)));
        const remove = el('button', { type: 'button', textContent: 'Remove' });
        sure(remove, 'Tap again to remove it', () => api(`listings/${l.id}/remove`, {}).then(() => { say(`The listing for unit ${l.unit} is gone.`); return load(); }).catch((err) => say(err.message)));
        return el('li', {}, el('div', {}, el('h3', { textContent: `Unit ${l.unit}` }), el('p', { className: 'muted', textContent: priced(l) })),
          el('div', {}, el('p', { textContent: listingState(l) }), l.office_note && l.status !== 'waiting' ? el('p', { className: 'muted', textContent: l.office_note }) : null),
          el('div', { className: 'row-actions' }, change, l.status === 'live' ? renew : null, remove));
      }) : [el('li', { textContent: 'You have no listings yet.' })]));
    };
    $('new-listing').addEventListener('click', () => open());
    $('l-deal').addEventListener('change', byDeal);
    for (const b of form.querySelectorAll('[data-close]')) b.addEventListener('click', () => { form.hidden = true; });
    $('l-files').addEventListener('change', async () => {
      const message = form.querySelector('.message');
      message.textContent = '';
      const files = [...$('l-files').files];
      $('l-files').value = '';
      for (const file of files) {
        if (photos.length >= 8) { message.textContent = 'Only 8 photos fit in a listing.'; break; }
        try { photos.push({ url: await shrink(file) }); } catch { message.textContent = `${file.name} could not be opened. Try another photo.`; }
      }
      showPhotos();
    });
    onSubmit(form, async (f, message) => {
      const body = { ...f, agreed: $('l-agreed').checked };
      if (editing) await api(`listings/${editing.id}`, body);
      else editing = { id: (await api('listings', body)).id, unit: f.unit || user.unit, photos: [] }; // if a photo fails, trying again goes on with this one
      for (const id of [...editing.photos]) if (!photos.some((p) => p.id === id)) {
        await api(`listing-photos/${id}/remove`, {});
        editing.photos.splice(editing.photos.indexOf(id), 1);
      }
      for (const [i, p] of photos.entries()) if (!p.id) {
        message.textContent = `Sending photo ${i + 1} of ${photos.length}.`;
        p.id = (await api(`listings/${editing.id}/photo`, { photo: p.url.slice(p.url.indexOf(',') + 1) })).id;
        editing.photos.push(p.id);
      }
      form.hidden = true;
      say(user.role === 'admin' ? 'Saved. It is on the website now.' : 'Sent. The office will check it, and the answer shows here.');
      await load();
      $('page-message').scrollIntoView({ block: 'center' });
    });
    api('me').then(async (r) => {
      ({ user } = r);
      if (user.must_change) return location.replace('account.html');
      document.body.dataset.role = user.role;
      const any = ['admin', 'agent'].includes(user.role);
      $('l-unit-box').hidden = !any;
      $('l-unit').required = any;
      await load();
      $('loading').hidden = true;
      $('page').hidden = false;
    }).catch((err) => (err.status === 401 ? toSignIn() : ($('loading').textContent = err.message)));
  }

  // ---------- admin: listings ----------
  if ($('admin-listings')) {
    const say = (text) => { $('page-message').textContent = text; };
    const adverts = JSON.parse($('enquiries').dataset.adverts);
    const loadEnquiries = async () => {
      const { enquiries } = await api('admin/enquiries');
      $('asked').hidden = !enquiries.length;
      $('enquiries').replaceChildren(...enquiries.map((e) => {
        const digits = e.phone.replace(/\D/g, '').replace(/^0/, '27');
        const [agency, url] = adverts[e.about.split(',')[0]] || [];
        const done = el('button', { type: 'button', textContent: 'Done' });
        done.addEventListener('click', () => api(`admin/enquiries/${e.id}/done`, {}).then(loadEnquiries).catch((err) => say(err.message)));
        return el('li', {}, el('div', {}, el('h3', { textContent: e.name }), el('p', { textContent: e.about }), e.message && el('p', { className: 'muted', textContent: e.message })),
          el('div', {}, el('p', {}, el('a', { href: `tel:+${digits}`, textContent: e.phone }), ' ', el('a', { href: `https://wa.me/${digits}`, rel: 'noopener', textContent: 'WhatsApp' })),
            url && el('p', { className: 'muted' }, 'Sold by ', el('a', { href: url, rel: 'noopener', textContent: agency })), el('p', { className: 'muted', textContent: longDate(e.created_at.slice(0, 10)) })),
          el('div', { className: 'row-actions' }, e.done_at ? el('span', { className: 'muted', textContent: 'Done' }) : done));
      }));
    };
    staff.then(loadEnquiries).catch(() => {}); // the listings below report a problem with the login
    const card = (l) => {
      const cents = (n) => n && rand(n * 100).slice(0, -3);
      const note = el('input', { type: 'text', maxLength: 500, id: `note-${l.id}`, value: l.office_note || '' });
      const label = el('label', { textContent: 'Note to the person who added it. Needed if you decline.' });
      label.htmlFor = note.id;
      const message = el('p', { className: 'message' });
      message.setAttribute('role', 'status');
      const decide = (approve) => api(`admin/listings/${l.id}/decide`, { approve, note: note.value }).then(() => { say(`Unit ${l.unit}: ${approve ? 'on the website' : 'declined'}.`); return load(); }).catch((err) => { message.textContent = err.message; });
      const yes = el('button', { type: 'button', className: 'button', textContent: l.status === 'waiting' ? 'Approve' : 'Put it on the website' });
      yes.addEventListener('click', () => decide(true));
      const no = el('button', { type: 'button', className: 'button quiet', textContent: l.status === 'live' ? 'Take it off' : 'Decline' });
      sure(no, 'Tap again to confirm', () => decide(false));
      const gone = el('button', { type: 'button', className: 'button quiet', textContent: 'Delete' });
      sure(gone, 'Tap again to delete', () => api(`listings/${l.id}/remove`, {}).then(() => { say(`The listing for unit ${l.unit} is deleted.`); return load(); }).catch((err) => { message.textContent = err.message; }));
      const on = l.status === 'live' && !l.expired;
      return el('li', {}, el('h3', { textContent: `Unit ${l.unit}` }), el('p', { textContent: priced(l) }), el('p', { className: 'muted', textContent: listingState(l) }),
        el('ul', { className: 'thumbs' }, ...l.photos.map((id, i) => el('li', {}, el('a', { href: `api/listing-photos/${id}`, target: '_blank' }, el('img', { src: `api/listing-photos/${id}`, alt: `Photo ${i + 1} of unit ${l.unit}`, loading: 'lazy' }))))),
        el('p', { textContent: l.about }),
        facts([['Added by', `${l.by}, ${l.by_kind}`], ['Contact', `${l.contact_name}, ${l.contact_phone}`], ['Deposit', cents(l.deposit)], ['Levies', cents(l.levies)], ['Available', l.available_on && longDate(l.available_on)], ['Floor', l.floor], ['Size', l.size && `${l.size} m²`], ['Parking', l.parking], ['Advert', l.url]]),
        el('div', { className: 'form' }, label, note, el('div', { className: 'buttons' }, on ? null : yes, l.status === 'declined' ? null : no, l.status === 'waiting' ? null : gone), message));
    };
    const fill = (id, list, empty) => $(id).replaceChildren(...(list.length ? list.map(card) : [el('li', { textContent: empty })]));
    const load = async () => {
      const { listings } = await api('admin/listings');
      const on = (l) => l.status === 'live' && !l.expired;
      $('loading').hidden = true;
      $('page').hidden = false;
      fill('waiting', listings.filter((l) => l.status === 'waiting'), 'Nothing is waiting.');
      fill('live', listings.filter(on), 'No listings are on the website.');
      fill('past', listings.filter((l) => l.status !== 'waiting' && !on(l)), 'Nothing here yet.');
    };
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- admin: activity ----------
  if ($('admin-log')) {
    const words = {
      signed_in: 'signed in', signed_out: 'signed out', sign_in_failed: 'Wrong password', sign_in_blocked: 'Too many wrong tries, blocked for a while', code_failed: 'Wrong sign-in code', viewed: 'looked at',
      login_created: 'made a login', details_changed: 'changed details', password_reset: 'gave a new password', password_changed: 'changed the password', login_on: 'switched a login on', login_off: 'switched a login off',
      two_step_reset: 'Two-step sign-in reset from the hosting account', two_step_on: 'turned on two-step sign-in', two_step_off: 'turned off two-step sign-in', bill_sent: 'sent a bill', bill_file: 'added a PDF', bill_paid: 'marked a bill as paid', bill_unpaid: 'marked a bill as unpaid', bill_withdrawn: 'withdrew a bill',
      message_sent: 'sent a message', enquiry_done: 'finished with a question about a unit', report_downloaded: 'downloaded the meter report', first_admin: 'First admin made',
    };
    const failed = ['sign_in_failed', 'sign_in_blocked', 'code_failed'];
    let log = [];
    const when = (at) => new Date(`${at.replace(' ', 'T')}Z`).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const list = () => {
      const find = $('find').value.trim().toLowerCase();
      const line = (r) => [r.by, words[r.action] || r.action.replaceAll('_', ' ')].filter(Boolean).join(' ') + (r.action === 'viewed' ? ` ${r.detail}` : '');
      const shown = log.filter((r) => (!$('trouble').checked || failed.includes(r.action)) && (!find || `${line(r)} ${r.about || ''} ${r.detail}`.toLowerCase().includes(find)));
      $('log').replaceChildren(...(shown.length ? shown.map((r) => el('li', {},
        el('div', {}, el('h3', { textContent: line(r) }), r.about && el('p', { textContent: `About ${r.about}` })),
        el('div', {}, el('p', { textContent: when(r.at) }), r.action !== 'viewed' && r.detail && el('p', { className: 'muted', textContent: r.detail })))) : [el('li', { textContent: 'Nothing here.' })]));
    };
    $('find').addEventListener('input', list);
    $('trouble').addEventListener('change', list);
    staff.then(() => api('admin/log')).then((r) => { log = r.log; list(); $('loading').hidden = true; $('page').hidden = false; }).catch(adminOnly);
  }

  // ---------- admin: messages ----------
  if ($('admin-messages')) {
    const load = async () => {
      const { messages } = await api('admin/messages');
      $('sent').replaceChildren(...(messages.length ? messages.map((m) => el('li', {}, el('div', {}, el('h3', { textContent: m.title }), el('p', { textContent: m.body })),
        el('div', {}, el('p', { textContent: `To ${m.audience}, ${m.sent} ${m.sent === 1 ? 'person' : 'people'}` }), el('p', { className: 'muted', textContent: longDate(m.created_at.slice(0, 10)) })))) : [el('li', { textContent: 'Nothing sent yet.' })]));
      $('loading').hidden = true;
      $('page').hidden = false;
    };
    $('g-to').addEventListener('change', () => { $('g-unit-box').hidden = $('g-to').value !== 'unit'; $('g-unit').required = $('g-to').value === 'unit'; });
    onSubmit($('message'), async (f) => {
      const { sent } = await api('admin/messages', f);
      $('message').reset();
      $('g-unit-box').hidden = true;
      $('g-unit').required = false;
      $('page-message').textContent = `Sent to ${sent} ${sent === 1 ? 'person' : 'people'}.`;
      await load();
    });
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- admin: moves ----------
  if ($('admin-moves')) {
    let coming = [];
    const say = (text) => { $('page-message').textContent = text; };
    const details = (m) => facts([
      ['When', moveDay(m)], ['Resident', `${m.name}, ${m.relation}`], ['Phone', m.phone], ['Email', m.email], ['Vehicle', m.vehicle],
      ['Owner', [m.owner_name, m.owner_phone].filter(Boolean).join(', ')], ['Agent', [m.agent_name, m.agency, m.agent_phone].filter(Boolean).join(', ')],
      ['Remotes and keys', m.key_note], ['Comb intercom app', m.intercom ? 'Registered' : 'Not registered yet'], ['Signed by', m.signed_name], ['Office note', m.office_note],
    ]);
    const card = (m) => {
      const item = el('li', {}, el('h3', { textContent: `Unit ${m.unit}, ${kinds[m.kind].toLowerCase()}` }), details(m));
      if (!['waiting', 'approved'].includes(m.status)) item.append(el('p', { className: 'muted', textContent: states[m.status] }));
      else if (m.move_on >= today()) {
        const note = el('input', { type: 'text', maxLength: 500, id: `note-${m.id}`, value: m.office_note || '' });
        const agreed = el('input', { type: 'checkbox', checked: m.owner_agreed });
        const message = el('p', { className: 'message' });
        message.setAttribute('role', 'status');
        const decide = (approve) => api(`admin/moves/${m.id}/decide`, { approve, note: note.value, owner_agreed: agreed.checked })
          .then(() => { say(`Unit ${m.unit}: ${approve ? 'approved' : 'declined'}.`); return load(); }).catch((err) => { message.textContent = err.message; });
        const no = el('button', { type: 'button', className: 'button quiet', textContent: 'Decline' });
        sure(no, 'Tap again to decline', () => decide(false));
        const yes = el('button', { type: 'button', className: 'button', textContent: 'Approve' });
        yes.addEventListener('click', () => decide(true));
        const label = el('label', { textContent: 'Note to the resident. Needed if you decline.' });
        label.htmlFor = note.id;
        item.append(el('div', { className: 'form edit' },
          m.relation === 'tenant' && m.status === 'waiting' ? el('label', { className: 'tick' }, agreed, ' The owner has agreed to this move') : null,
          label, note, el('div', { className: 'buttons' }, m.status === 'waiting' ? yes : null, no), message));
      }
      return item;
    };
    const fill = (id, moves, empty) => $(id).replaceChildren(...(moves.length ? moves.map(card) : [el('li', { textContent: empty })]));
    const load = async () => {
      const { moves } = await api('admin/moves');
      const soonest = [...moves].reverse();
      const ahead = (status) => soonest.filter((m) => m.status === status && m.move_on >= today());
      coming = ahead('approved');
      $('loading').hidden = true;
      $('page').hidden = false;
      $('print-gate').hidden = !coming.length;
      fill('waiting', ahead('waiting'), 'Nothing is waiting.');
      fill('coming', coming, 'No approved moves are coming up.');
      fill('past', moves.filter((m) => m.move_on < today() || ['declined', 'cancelled'].includes(m.status)), 'Nothing here yet.');
    };
    $('print-gate').addEventListener('click', () => {
      $('gate').replaceChildren(el('h1', { textContent: 'Approved moves, Flora Villas' }), el('p', { textContent: `Printed on ${longDate(today())}. 8am to 6pm only. At most 4 tons and 3 metres high.` }),
        ...coming.map((m) => el('article', {}, el('h2', { textContent: `Unit ${m.unit}, ${kinds[m.kind].toLowerCase()}` }),
          facts([['When', moveDay(m)], ['Resident', m.name], ['Phone', m.phone], ['Vehicle', m.vehicle || '______________________'], ['Security', 'Name and signature ______________________  Time ________']]))));
      print();
    });
    staff.then(() => load()).catch(adminOnly);
  }

  // ---------- admin: read a meter with a photo ----------
  if ($('scan-page')) {
    let photo = null; // { base64, takenAt }
    let unit = null; // what the office knows about this unit
    let suggested = '';
    let texts = [];
    let typed = false;
    let asked = 0;

    /** The Android app reads text on the phone itself. A browser cannot, so there the person types. */
    const readText = (base64) => new Promise((resolve) => {
      const app = window.FloraScan;
      if (!app) return resolve(null);
      const timer = setTimeout(() => resolve([]), 15000);
      app.onmessage = (e) => { clearTimeout(timer); try { resolve(JSON.parse(e.data).lines || []); } catch { resolve([]); } };
      app.postMessage(base64);
    });

    const meter = () => unit?.meters.find((m) => m.kind === $('s-kind').value) || null;
    const update = () => {
      const m = meter();
      const last = m?.last;
      if (texts.length && !typed) {
        suggested = floraReading(texts, { number: m?.number, last: last?.value ?? null });
        $('s-value').value = suggested;
      }
      const u = units[$('s-kind').value];
      const value = Number($('s-value').value.replace(/\s/g, '').replace(',', '.'));
      $('s-used').textContent = !last ? (unit ? 'This is the first reading here. Open "New or replaced meter" and tick the box.' : '')
        : !$('s-value').value || Number.isNaN(value) ? `Last reading: ${plain(last.value)} ${u} on ${longDate(last.read_on)}.`
          : value < Number(last.value) ? `This is lower than the last reading, ${plain(last.value)} ${u}. Check the photo.`
            : `Used ${plain((value - Number(last.value)).toFixed(2))} ${u} since ${longDate(last.read_on)}.`;
      if (unit && !m) { $('s-more').open = true; $('s-new').checked = true; }
    };
    const lookUp = async () => {
      const value = $('s-unit').value.trim();
      const turn = ++asked;
      unit = null;
      $('s-who').textContent = '';
      if (!value) return update();
      try {
        const found = await api(`admin/unit?unit=${encodeURIComponent(value)}`);
        if (turn !== asked) return; // a newer number was typed meanwhile
        unit = found;
        $('s-new').checked = false;
        $('s-who').textContent = found.people.length ? `Unit ${found.unit}: ${found.people.map((p) => `${p.name}, ${p.relation}`).join('; ')}` : found.known ? `Unit ${found.unit} is on the system.` : `Nobody is registered for unit ${found.unit}. Check the number.`;
      } catch (err) {
        if (turn === asked) $('s-who').textContent = err.message;
        if (err.status === 401) return toSignIn();
      }
      update();
    };

    $('s-photo').addEventListener('change', async () => {
      const [file] = $('s-photo').files;
      $('s-photo').value = '';
      if (!file) return;
      photo = null;
      texts = [];
      suggested = '';
      typed = false;
      $('s-value').value = '';
      $('page-message').textContent = '';
      $('s-status').textContent = 'Reading the photo.';
      try {
        const url = await shrink(file);
        $('s-preview').src = url;
        $('s-preview').hidden = false;
        $('shutter').textContent = 'Take it again';
        photo = { base64: url.slice(url.indexOf(',') + 1), takenAt: Math.floor(Math.min(file.lastModified || Date.now(), Date.now()) / 1000) };
        const found = await readText(photo.base64);
        texts = found || [];
        update();
        $('s-status').textContent = suggested ? `The phone read ${suggested}. Check it against the photo.` : found ? 'The phone could not find a reading. Type it in.' : 'Type the reading you see in the photo.';
      } catch {
        $('s-status').textContent = 'That photo could not be opened. Take it again.';
      }
      if (!$('s-unit').value) $('s-unit').focus({ preventScroll: true });
    });
    let wait;
    $('s-unit').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(lookUp, 350); });
    $('s-kind').addEventListener('change', update);
    $('s-value').addEventListener('input', () => { typed = true; update(); });

    onSubmit($('scan'), async (f, message) => {
      if (!photo) throw new Error('Take a photo of the meter first.');
      await api('admin/meter-photo', { unit: f.unit, kind: f.kind, value: f.value, number: f.number, new_meters: $('s-new').checked, taken_at: photo.takenAt, suggested, photo: photo.base64 });
      const kind = f.kind;
      $('scan').reset();
      $('s-kind').value = kind; // usually the same kind for the whole round
      photo = unit = null;
      texts = [];
      suggested = '';
      typed = false;
      asked++;
      $('s-preview').hidden = true;
      $('s-more').open = false;
      $('shutter').textContent = 'Take a photo of the next meter';
      for (const id of ['s-status', 's-who', 's-used']) $(id).textContent = '';
      message.textContent = '';
      $('page-message').textContent = `Unit ${f.unit.trim().toUpperCase()} saved.`;
      scrollTo(0, 0);
    });
    api('admin/meters').then(() => { $('loading').hidden = true; $('page').hidden = false; }).catch(adminOnly);
  }

  // ---------- overview, portfolios and the meter report ----------
  const nameList = (people) => people.map((p) => p.name).join(', ') || 'Nobody on the system';
  /** A table that turns into labelled lines on a phone. */
  const table = (heads, rows) => el('table', {}, el('thead', {}, el('tr', {}, ...heads.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c, i) => { const td = el('td', {}, el('span', {}, c ?? '')); td.dataset.l = heads[i]; return td; })))));

  if ($('admin-overview')) {
    let units = [];
    const list = () => {
      const find = $('find').value.trim().toLowerCase();
      const shown = units.filter((u) => (!$('owing').checked || u.unpaid) && (!find || u.unit.toLowerCase() === find || u.people.some((p) => p.name.toLowerCase().includes(find))));
      $('unit-list').replaceChildren(...shown.map((u) => el('li', {},
        el('div', {}, el('h3', {}, el('a', { href: `admin-unit.html?unit=${encodeURIComponent(u.unit)}`, textContent: `Unit ${u.unit}` })), el('p', { className: 'muted', textContent: nameList(u.people) })),
        el('div', { className: 'amount' }, el('p', { textContent: u.unpaid ? rand(u.unpaid) : 'Nothing owed' }), u.overdue ? el('p', { className: 'late', textContent: `${rand(u.overdue)} overdue` }) : null))));
      if (!shown.length) $('unit-list').append(el('li', { textContent: units.length ? 'No unit matches.' : 'Add residents to see their portfolios here.' }));
    };
    const load = async () => {
      const [user, data, report] = await Promise.all([staff, api('admin/overview'), api('admin/report')]);
      const hour = new Date(Date.now() + 2 * 3600e3).getUTCHours(); // South African time
      document.querySelector('#page h1').textContent = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${user.first_name}`;
      const month = monthName(report.month);
      const left = report.rows.filter((r) => r.electricity.current === null).map((r) => r.unit);
      const read = report.rows.length - left.length;
      ({ units } = data);
      $('loading').hidden = true;
      $('page').hidden = false;
      $('figures').replaceChildren(...[['Unpaid', rand(data.unpaid)], ['Overdue', rand(data.overdue)], [`Electricity read, ${month.split(' ')[0]}`, `${read} of ${data.units_total}`], ['Units on the system', `${data.with_people} of ${data.units_total}`]].map(([k, v]) => el('div', { className: k === 'Overdue' && data.overdue ? 'late' : '' }, el('dt', { textContent: k }), el('dd', { textContent: v }))));
      $('report-ready').hidden = !read;
      $('report-ready').firstElementChild.replaceChildren(el('strong', { textContent: left.length ? `The meter report for ${month} is not complete.` : `The meter report for ${month} is ready.` }),
        left.length ? ` Electricity still to read: ${left.slice(0, 12).join(', ')}${left.length > 12 ? ` and ${left.length - 12} more` : ''}.` : '');
      $('months').replaceChildren(data.months.length ? table(['Month', 'Billed', 'Paid', 'Unpaid'], data.months.map((m) => [monthName(m.period), rand(m.billed), rand(m.paid), rand(m.billed - m.paid)])) : el('p', { textContent: 'No bills have been sent yet.' }));
      list();
    };
    $('find').addEventListener('input', list);
    $('owing').addEventListener('change', list);
    staff.then(() => load()).catch(adminOnly);
  }

  if ($('admin-unit')) {
    const load = async () => {
      const data = await api(`admin/portfolio?unit=${encodeURIComponent(new URLSearchParams(location.search).get('unit') || '')}`);
      $('loading').hidden = true;
      $('page').hidden = false;
      document.querySelector('#page h1').textContent = `Unit ${data.unit}`;
      const fill = (id, items, empty) => $(id).replaceChildren(...(items.length ? items : [el('li', { textContent: empty })]));
      fill('unit-people', data.people.map((p) => el('li', {}, el('div', {}, el('h3', { textContent: p.name }), el('p', { className: 'muted', textContent: p.relation })), el('div', {}, el('p', { textContent: [p.phone, p.email].filter(Boolean).join(', ') })))), 'Nobody is on the system for this unit.');
      const open = data.bills.filter((b) => !b.paid);
      $('owed').className = 'price';
      $('owed').textContent = `Unpaid: ${rand(open.reduce((sum, b) => sum + b.cents, 0))}`;
      fill('unit-bills', data.bills.map((b) => el('li', {},
        el('div', {}, el('h3', { textContent: `${b.title}, ${monthName(b.period)}` }), el('p', { className: 'muted', textContent: b.name })),
        el('div', {}, el('p', { textContent: rand(b.cents) }), el('p', { className: 'muted', textContent: billState(b) })),
        el('div', { className: 'row-actions' }, b.has_file ? el('a', { href: `api/bills/${b.id}/file`, textContent: 'PDF' }) : null))), 'No bills yet.');
      showMeters(data);
      fill('unit-moves', data.moves.map((m) => el('li', {}, el('div', {}, el('h3', { textContent: kinds[m.kind] }), el('p', { className: 'muted', textContent: moveDay(m) })), el('div', {}, el('p', { textContent: states[m.status] })))), 'No moves yet.');
    };
    staff.then(() => load()).catch(adminOnly);
  }

  if ($('admin-report')) {
    let rows = [];
    const list = () => {
      const shown = rows.filter((r) => !$('only-notes').checked || r.electricity.note || r.water.note);
      const use = (x, unit) => (x.used === null ? 'Not read' : `${plain(x.used)} ${unit}, from ${plain(x.previous)} to ${plain(x.current)}`);
      $('report').replaceChildren(shown.length ? table(['Unit', 'Electricity', 'Water', 'Check'], shown.map((r) => [
        el('a', { href: `admin-unit.html?unit=${encodeURIComponent(r.unit)}`, textContent: r.unit }), use(r.electricity, 'kWh'), use(r.water, 'kl'),
        [r.electricity.note && `Electricity: ${r.electricity.note}`, r.water.note && `Water: ${r.water.note}`].filter(Boolean).join('. ') || 'Fine',
      ])) : el('p', { textContent: rows.length ? 'Nothing needs checking.' : 'Add residents and readings to see the report.' }));
    };
    const load = async (month = '') => {
      const data = await api(`admin/report${month ? `?month=${month}` : ''}`);
      ({ rows } = data);
      if (!$('month').options.length) {
        const [y, m] = data.month.split('-').map(Number);
        for (let i = 0; i < 12; i++) { const v = new Date(Date.UTC(y, m - 1 - i, 15)).toISOString().slice(0, 7); $('month').append(el('option', { value: v, textContent: monthName(v) })); }
      }
      $('month').value = data.month;
      $('download').href = `api/admin/report/csv?month=${data.month}`;
      const read = (kind) => rows.filter((r) => r[kind].used !== null).length;
      const total = (kind) => plain(rows.reduce((t, r) => t + Number(r[kind].used || 0), 0).toFixed(2));
      $('report-sum').textContent = `${monthName(data.month)}: ${read('electricity')} of ${data.units_total} electricity meters read, ${total('electricity')} kWh used. ${read('water')} of ${data.units_total} water meters read, ${total('water')} kl used.`;
      $('loading').hidden = true;
      $('page').hidden = false;
      list();
    };
    $('month').addEventListener('change', () => load($('month').value).catch(adminOnly));
    $('only-notes').addEventListener('change', list);
    staff.then(() => load()).catch(adminOnly);
  }
}
