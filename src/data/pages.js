import units from './units.json' with { type: 'json' };
import { inOrder } from './format.js';

/** Every page a visitor or search engine should find. Used by the sitemap page and sitemap.xml. */
export const groups = [
  ['Flora Villas', [['./', 'Home'], ['contact.html', 'Contact and directions']]],
  ['Units for sale', [['units.html', 'All units for sale'], ...inOrder(units).map((u) => [`${u.slug}.html`, u.name])]],
  ['Legal', [['privacy.html', 'Privacy policy'], ['cookies.html', 'Cookie policy'], ['terms.html', 'Terms of use']]],
];
