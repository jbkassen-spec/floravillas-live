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
        headers: { 'Content-Type': 'application/json', 'X-FloraVillas': '1' },
        body: JSON.stringify(body),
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
    $('confirm').hidden = user.details_confirmed;
    const rows = [
      ['Name', `${user.first_name} ${user.last_name}`], ['Unit', user.unit], ['You are the', user.relation],
      ['Email', user.email || 'None on record'], ['Phone', user.phone || 'None on record'], ['Login name', user.login],
    ];
    $('details').replaceChildren(...rows.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))));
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

    const act = async (button, question, action) => {
      // First tap asks, second tap does it.
      if (button.dataset.sure !== '1') {
        const label = button.textContent;
        button.dataset.sure = '1';
        button.textContent = question;
        setTimeout(() => { button.dataset.sure = ''; button.textContent = label; }, 5000);
        return;
      }
      button.disabled = true;
      try { await action(); await load(); } catch (err) { fail(err); button.disabled = false; }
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
        reset.addEventListener('click', () => act(reset, 'Tap again to replace it', async () => showSlips((await api(`admin/people/${p.id}/reset`, {})).slips)));
        active.addEventListener('click', () => act(active, 'Tap again to confirm', () => api(`admin/people/${p.id}/active`, { active: !p.active })));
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
    for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => { b.closest('form').hidden = true; });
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
      const rows = $('rows').value.split(/\r?\n/).filter((l) => l.trim()).map((l) => {
        const [unit, first_name, last_name, relation, email, phone] = l.split(l.includes('\t') ? '\t' : ',').map((v) => v.trim());
        return { unit, first_name, last_name, relation, email, phone };
      });
      if (!rows.length) throw new Error('Paste at least one line.');
      const { slips } = await api('admin/import', { rows });
      $('import').reset();
      $('import').hidden = true;
      showSlips(slips);
      await load();
    });
    load().catch((err) => {
      if (err.status === 401) return toSignIn();
      if (err.status === 403) return location.replace('account.html');
      $('loading').textContent = err.message;
    });
  }
}
