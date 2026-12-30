{
  // Accounts: sign-in, account, admin and setup pages. Everything from the server is shown as text, never as HTML.
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
    return node;
  };

  const api = async (path, body) => {
    let res, data;
    try {
      res = await fetch(`api/${path}`, body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': body instanceof Blob ? 'application/pdf' : 'application/json', 'X-FloraVillas': '1' },
        body: body instanceof Blob ? body : JSON.stringify(body),
      });
      data = await res.json();
    } catch {
      throw Object.assign(new Error('We could not reach the server. Check your connection and try again.'), { status: 0 });
    }
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Please try again.'), { status: res.status, lines: data.lines });
    return data;
  };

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
      await action(Object.fromEntries(new FormData(form)), message);
    } catch (err) {
      if (!message) return;
      message.textContent = err.message;
      if (err.lines) message.append(el('ul', {}, ...err.lines.map((l) => el('li', { textContent: `Line ${l.line}: ${l.error}` }))));
    } finally {
      button.disabled = false;
    }
  });

  const same = (f) => { if (f.password !== f.again) throw new Error('The two new passwords are not the same.'); };
  const toSignIn = () => location.replace('sign-in.html');
  for (const b of document.querySelectorAll('[data-sign-out]')) b.addEventListener('click', async () => {
    try { await api('logout', {}); toSignIn(); } catch (err) { b.textContent = 'Try again'; }
  });

  const rand = (cents) => {
    const [whole, part] = (cents / 100).toFixed(2).split('.');
    return `R\u00a0${whole.replace(/\B(?=(\d{3})+$)/g, '\u00a0')}.${part}`;
  };
  const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const monthName = (period) => new Date(`${period}-15T12:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const today = () => new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10); // South African time
  const billState = (b) => (b.paid ? 'Paid' : b.due_on < today() ? `Was due ${longDate(b.due_on)}` : `Due ${longDate(b.due_on)}`);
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
  onSubmit($('signin'), async (f) => {
    try {
      const { user } = await api('login', { login: f.login, password: f.password });
      location.assign(user.role === 'admin' && !user.must_change ? 'admin.html' : 'account.html');
    } finally {
      $('password').value = '';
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
    $('hello').textContent = `Hello, ${user.first_name}`;
    $('to-admin').hidden = user.role !== 'admin';
    api('bills').then(showBills, (err) => { $('owed').textContent = err.message; });
    api('meters').then(showMeters, (err) => { $('meters').textContent = err.message; });
    $('confirm').hidden = user.details_confirmed;
    const rows = [
      ['Name', `${user.first_name} ${user.last_name}`], ['Unit', user.unit], ['You are the', user.relation],
      ['Email', user.email || 'None on record'], ['Phone', user.phone || 'None on record'], ['Login name', user.login],
    ];
    $('details').replaceChildren(...rows.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
  };
  const showBills = ({ bills }) => {
    const open = bills.filter((b) => !b.paid);
    $('owed').textContent = !bills.length ? 'You have no bills here yet.' : open.length ? `Unpaid: ${rand(open.reduce((sum, b) => sum + b.cents, 0))}` : 'Everything is paid. Thank you.';
    $('owed').className = bills.length ? 'price' : '';
    $('bills-note').hidden = !open.length;
    $('bills').hidden = !bills.length;
    $('bills').replaceChildren(...bills.map((b) => el('li', {},
      el('div', {}, el('h3', { textContent: b.title }), el('p', { className: 'muted', textContent: monthName(b.period) })),
      el('div', {}, el('p', { textContent: rand(b.cents) }), el('p', { className: 'muted', textContent: billState(b) })),
      el('div', { className: 'row-actions' }, b.has_file ? el('a', { href: `api/bills/${b.id}/file`, textContent: 'Download PDF' }) : null))));
  };
  const showMeters = ({ meters }) => {
    $('meters').replaceChildren(...(meters.length ? meters.map((m) => el('div', { className: 'meter' },
      el('h3', { textContent: `${m.kind === 'water' ? 'Water' : 'Electricity'}${m.active ? '' : ', old meter'}` }),
      el('p', { className: 'muted', textContent: `Meter ${m.number}` }),
      el('table', {},
        el('thead', {}, el('tr', {}, ...['Date', 'Reading', 'Used'].map((t) => el('th', { textContent: t })))),
        el('tbody', {}, ...m.readings.map((r) => el('tr', {}, ...[['Date', longDate(r.read_on)], ['Reading', `${plain(r.value)} ${units[m.kind]}`], ['Used', r.used === null ? 'Not known yet' : `${plain(r.used)} ${units[m.kind]}`]].map(([l, t]) => { const td = el('td', { textContent: t }); td.dataset.l = l; return td; })))))))
      : [el('p', { textContent: 'There are no readings for your unit yet.' })]));
  };
  if ($('account')) {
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
        const edit = el('button', { type: 'button', textContent: 'Edit' });
        const reset = el('button', { type: 'button', textContent: 'New password' });
        const active = el('button', { type: 'button', textContent: p.active ? 'Switch off' : 'Switch on' });
        edit.addEventListener('click', () => openPerson(p));
        sure(reset, 'Tap again to replace it', () => api(`admin/people/${p.id}/reset`, {}).then((r) => { showSlips(r.slips); return load(); }).catch(fail));
        sure(active, 'Tap again to confirm', () => api(`admin/people/${p.id}/active`, { active: !p.active }).then(load).catch(fail));
        return el('li', {},
          el('div', {}, el('h3', { textContent: `${p.first_name} ${p.last_name}` }), el('p', { className: 'muted', textContent: [p.unit && `Unit ${p.unit}`, p.relation, p.role !== 'resident' && p.role].filter(Boolean).join(', ') })),
          el('div', {}, el('p', { textContent: p.login }), el('p', { className: 'muted', textContent: status(p) })),
          el('div', { className: 'row-actions' }, edit, reset, active));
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

    const openPerson = (p) => {
      editing = p;
      const form = $('person');
      form.reset();
      form.querySelector('.message').textContent = '';
      $('person-title').textContent = p ? `Edit ${p.first_name} ${p.last_name}` : 'Add a person';
      if (p) for (const name of ['first_name', 'last_name', 'unit', 'relation', 'email', 'phone', 'role']) form.elements[name].value = p[name] || (name === 'relation' ? 'owner' : '');
      $('import').hidden = true;
      form.hidden = false;
      form.scrollIntoView({ block: 'center' });
      $('p-first').focus({ preventScroll: true });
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
    load().catch(adminOnly);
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
        const paid = el('button', { type: 'button', textContent: b.paid ? 'Mark as unpaid' : 'Mark as paid' });
        const pdf = el('button', { type: 'button', textContent: b.has_file ? 'Replace PDF' : 'Add PDF' });
        const away = el('button', { type: 'button', textContent: 'Withdraw' });
        const again = () => load(data.month);
        paid.addEventListener('click', () => api(`admin/bills/${b.id}/paid`, { paid: !b.paid }).then(again).catch(fail));
        pdf.addEventListener('click', () => { fileFor = { id: b.id, again }; $('one-file').click(); });
        sure(away, 'Tap again to withdraw', () => api(`admin/bills/${b.id}/withdraw`, {}).then(again).catch(fail));
        return el('li', {},
          el('div', {}, el('h3', { textContent: b.unit ? `Unit ${b.unit}` : b.login }), el('p', { className: 'muted', textContent: b.name })),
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
    load().catch(adminOnly);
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
        const remove = el('button', { type: 'button', textContent: 'Remove last reading' });
        if (last) sure(remove, 'Tap again to remove it', () => api(`admin/readings/${last.id}/remove`, {}).then(load).catch((err) => say(err.message)));
        return el('li', {},
          el('div', {}, el('h3', { textContent: `Unit ${m.unit}` }), el('p', { className: 'muted', textContent: `${m.kind === 'water' ? 'Water' : 'Electricity'}, meter ${m.number}${m.active ? '' : ', replaced'}` })),
          el('div', {}, el('p', { textContent: last ? `${plain(last.value)} ${units[m.kind]}` : 'No readings' }), last ? el('p', { className: 'muted', textContent: `${longDate(last.read_on)}${last.used === null ? '' : `, used ${plain(last.used)} ${units[m.kind]}`}` }) : null),
          el('div', { className: 'row-actions' }, last ? remove : null));
      }));
      if (!shown.length) $('meter-list').append(el('li', { textContent: find ? 'No meter for that unit.' : 'Add the first readings to get started.' }));
    };
    const load = async () => {
      ({ meters } = await api('admin/meters'));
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
    load().catch(adminOnly);
  }
}
