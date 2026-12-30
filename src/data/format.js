/** "R 550 000" with non-breaking spaces, the way prices are written in South Africa. */
export const rand = (n) => 'R\u00a0' + String(n).replace(/\B(?=(\d{3})+$)/g, '\u00a0');

export const longDate = (iso) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Available units first, newest advert first; units under offer last. */
export const inOrder = (units) =>
  [...units].sort((a, b) => (a.status === 'For sale' ? 0 : 1) - (b.status === 'For sale' ? 0 : 1) || b.listed.localeCompare(a.listed));

export const lowestPrice = (units) => Math.min(...units.filter((u) => u.status === 'For sale').map((u) => u.price));
