{
  const root = document.documentElement;

  // Light, until the visitor chooses dark.
  document.getElementById('theme').addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    const apply = () => { root.dataset.theme = next; };
    if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(apply);
    else apply();
    try { localStorage.setItem('fv-theme', next); } catch { /* storage blocked: the choice lasts for this page */ }
  });

  // In the app, the logo goes to the resident's own page instead of the public site.
  if (root.classList.contains('in-app')) for (const a of document.querySelectorAll('.brand')) a.href = 'account.html';

  // Header: slides away while reading down, returns on the way up.
  const top = document.getElementById('top');
  let last = scrollY;
  addEventListener('scroll', () => {
    const y = Math.max(0, scrollY);
    top.classList.toggle('scrolled', y > 8);
    if (Math.abs(y - last) < 6) return;
    top.classList.toggle('away', y > last && y > 160);
    last = y;
  }, { passive: true });

  // Phone menu. The dialog keeps focus inside and closes on Escape by itself.
  const menu = document.getElementById('menu');
  document.getElementById('menu-open').addEventListener('click', () => menu.showModal());
  document.getElementById('menu-close').addEventListener('click', () => menu.close());
  for (const a of menu.querySelectorAll('a')) a.addEventListener('click', () => menu.close());
  matchMedia('(min-width: 1201px)').addEventListener('change', (e) => { if (e.matches) menu.close(); });

  // On the home page, underline the section being read.
  const spots = [...document.querySelectorAll('nav a[href^="./#"]')].map((a) => [a, document.getElementById(a.hash.slice(1))]).filter(([, el]) => el);
  if (spots.length) {
    const watch = new IntersectionObserver((entries) => {
      for (const e of entries) for (const [a, el] of spots) if (el === e.target) {
        if (e.isIntersecting) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
      }
    }, { rootMargin: '-45% 0px -54% 0px' });
    for (const el of new Set(spots.map(([, el]) => el))) watch.observe(el);
  }

  // Photo reel: native scrolling, with buttons and arrow keys.
  for (const gallery of document.querySelectorAll('[data-gallery]')) {
    const reel = gallery.querySelector('.reel');
    const slides = [...reel.children];
    const count = gallery.querySelector('[data-count]');
    const buttons = [...gallery.querySelectorAll('[data-go]')];
    let at = 0;
    const show = (i) => {
      at = i;
      count.textContent = `${i + 1} of ${slides.length}`;
      buttons[0].disabled = i === 0;
      buttons[1].disabled = i === slides.length - 1;
    };
    const go = (step) => {
      const i = Math.min(slides.length - 1, Math.max(0, at + step));
      reel.scrollTo({ left: slides[i].offsetLeft - slides[0].offsetLeft });
      show(i);
    };
    let timer;
    reel.addEventListener('scroll', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (reel.scrollLeft + reel.clientWidth >= reel.scrollWidth - 2) return show(slides.length - 1);
        const gaps = slides.map((s) => Math.abs(s.offsetLeft - slides[0].offsetLeft - reel.scrollLeft));
        show(gaps.indexOf(Math.min(...gaps)));
      }, 120);
    }, { passive: true });
    for (const b of buttons) b.addEventListener('click', () => go(Number(b.dataset.go)));
    reel.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (step) { e.preventDefault(); go(step); }
    });
    show(0);
  }

  // Shared areas on the home page: choosing one shows its photo.
  for (const box of document.querySelectorAll('[data-explore]')) {
    const photos = [...box.querySelectorAll('img')];
    const buttons = [...box.querySelectorAll('button')];
    const show = (i) => {
      photos.forEach((p, n) => p.toggleAttribute('data-on', n === i));
      buttons.forEach((b, n) => b.setAttribute('aria-pressed', String(n === i)));
    };
    buttons.forEach((b, i) => {
      b.addEventListener('click', () => show(i));
      b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(i); });
    });
  }

  // Visitor statistics, with Google Tag Manager. Only after "all", only on the live public pages, and never on a device where someone signed in to the portal.
  let counting = false;
  const count = () => {
    const id = document.body.dataset.stats;
    const home = document.querySelector('link[rel=canonical]')?.href;
    let member = '1';
    try { member = localStorage.getItem('fv-member'); } catch { /* storage blocked: do not count */ }
    if (counting || !id || member || root.classList.contains('in-app') || !home || new URL(home).hostname !== location.hostname) return;
    counting = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function gtag() { window.dataLayer.push(arguments); }; // Google reads "arguments", not a list
    window.gtag('consent', 'default', { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtm.js?id=${id}`;
    document.head.append(script);
  };
  const stopCounting = () => {
    for (const name of document.cookie.split('; ').map((c) => c.split('=')[0]).filter((n) => /^_g(a|id|at)/.test(n))) {
      for (const domain of ['', `; domain=${location.hostname}`, `; domain=.${location.hostname}`]) document.cookie = `${name}=; Max-Age=0; path=/${domain}`;
    }
    if (counting) location.reload(); // the only sure way to stop a script that runs
  };

  // Cookie choice: "needed", "maps" for only the map, or "all" for the map and the statistics.
  const banner = document.getElementById('cookies');
  const map = document.querySelector('[data-map]');
  const mapNotice = map?.firstElementChild;
  const readChoice = () => { try { return localStorage.getItem('fv-consent'); } catch { return null; } };
  const applyChoice = (choice) => {
    if (choice === 'all') count(); else if (choice) stopCounting();
    if (!map) return;
    if (choice === 'maps' || choice === 'all') {
      const frame = document.createElement('iframe');
      frame.src = map.dataset.map;
      frame.title = 'Map of Flora Villas, 1 Hull Street, Florida, Roodepoort';
      frame.referrerPolicy = 'no-referrer-when-downgrade';
      map.replaceChildren(frame);
    } else map.replaceChildren(mapNotice);
  };
  for (const b of document.querySelectorAll('[data-consent]')) b.addEventListener('click', () => {
    try { localStorage.setItem('fv-consent', b.dataset.consent); } catch { /* storage blocked: ask again on the next page */ }
    banner.hidden = true;
    applyChoice(b.dataset.consent);
  });
  for (const b of document.querySelectorAll('[data-cookie-settings]')) b.addEventListener('click', () => { banner.hidden = false; banner.focus(); });
  banner.hidden = Boolean(readChoice());
  applyChoice(readChoice());
}
