{
  // Public pages: apartments that owners and agencies added, and the office approved. Everything is shown as text, never as HTML.
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter(Boolean));
    return node;
  };
  const rand = (n) => `R\u00a0${String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0')}`;
  const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const upper = (s) => s[0].toUpperCase() + s.slice(1);
  const facts = (l) => [l.floor && upper(l.floor), l.size && `${l.size} m²`, l.parking].filter(Boolean).join(', ');
  const under = (l) => (l.deal === 'rent' ? `a month${l.deposit ? `, deposit ${rand(l.deposit)}` : ''}` : l.levies ? `Levies ${rand(l.levies)} a month` : 'Levies not given');
  const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const from = (l) => l.available_on && (l.available_on <= today ? 'Available now' : `Available from ${longDate(l.available_on)}`);
  const load = async () => {
    const res = await fetch('api/listings');
    if (!res.ok) throw new Error();
    return (await res.json()).listings;
  };

  // The list pages keep their own content if this does not load.
  for (const list of document.querySelectorAll('[data-listings]')) load().then((all) => {
    const mine = all.filter((l) => l.deal === list.dataset.listings);
    if (!mine.length) return;
    list.append(...mine.map((l) => el('li', { className: 'unit' }, el('a', { href: `listing.html?id=${l.id}` },
      l.photos.length ? el('img', { src: `api/listing-photos/${l.photos[0]}`, alt: `Unit ${l.unit} at Flora Villas`, loading: 'lazy' }) : el('span', { className: 'no-photo', textContent: 'No photo yet' }),
      el('div', { className: 'unit-text' }, el('h3', { textContent: `Unit ${l.unit}` }), from(l) && el('p', { className: 'muted', textContent: from(l) }), facts(l) && el('p', { textContent: facts(l) })),
      el('div', { className: 'unit-price' }, el('p', { className: 'price', textContent: rand(l.price) }), el('p', { className: 'muted', textContent: under(l) }))))));
    list.hidden = false;
    for (const none of document.querySelectorAll('[data-none]')) none.hidden = true;
  }).catch(() => {});

  const page = document.getElementById('one-listing');
  if (page) load().then((all) => {
    const l = all.find((x) => String(x.id) === new URLSearchParams(location.search).get('id'));
    const body = document.getElementById('l-body');
    if (!l) return body.replaceChildren(el('p', { textContent: 'This apartment is no longer listed.' }));
    const rent = l.deal === 'rent';
    if (rent) Object.assign(document.querySelector('#l-back a'), { href: 'to-rent.html', textContent: 'All apartments to rent' });
    page.querySelector('h1').textContent = `Unit ${l.unit}, Flora Villas`;
    document.title = `Unit ${l.unit}, Flora Villas: ${rent ? 'to rent' : 'for sale'}, ${rand(l.price)}`;
    const reel = el('div', { className: 'reel', tabIndex: 0 }, ...l.photos.map((id, i) => el('figure', {}, el('img', { src: `api/listing-photos/${id}`, alt: `Photo ${i + 1} of unit ${l.unit}` }))));
    reel.setAttribute('role', 'group');
    reel.setAttribute('aria-label', 'Photos');
    const rows = [[rent ? 'Rent a month' : 'Asking price', rand(l.price)], ['Deposit', l.deposit && rand(l.deposit)], ['Levies a month', l.levies && rand(l.levies)], ['Available', from(l)?.replace('Available ', '')], ['Floor', l.floor && upper(l.floor)], ['Size', l.size && `${l.size} m²`], ['Parking', l.parking]];
    body.replaceChildren(l.photos.length ? reel : '', el('div', { className: 'detail' },
      el('div', {}, el('p', { className: 'lead', textContent: l.about }), el('h2', { textContent: 'View this apartment' }),
        el('p', {}, `Contact ${l.contact_name}. `, el('a', { href: `tel:${l.contact_phone.replace(/[^\d+]/g, '')}`, textContent: l.contact_phone })),
        l.url && el('p', {}, el('a', { href: l.url, rel: 'noopener nofollow ugc', textContent: 'See the full advert' })),
        el('p', { className: 'muted note', textContent: 'The owner or agency gave these details. See the apartment and meet them there before you pay anything.' })),
      el('dl', {}, ...rows.filter(([, v]) => v).map(([k, v]) => el('div', {}, el('dt', { textContent: k }), el('dd', { textContent: v }))))));
  }).catch(() => { document.getElementById('l-body').textContent = 'We could not load this apartment. Please try again later.'; });
}
