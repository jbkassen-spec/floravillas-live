import units from './units.json' with { type: 'json' };
import photos from './photos.json' with { type: 'json' };
import { inOrder } from './format.js';
import { site } from './site.js';

export const photoPath = (id) => `img/${photos[id][2]}-1400.webp`;
const { home, units: checked, guides, legal } = site.updated;

/** Every page a visitor or search engine should find, with the date its facts last changed and its photos. Used by the sitemap page and sitemap.xml. */
export const groups = [
  ['Flora Villas', [
    ['./', 'Home', home, ['b01', 'b16', 'b17', 'b19', 'b21', 'b18', 'b23', 'b28', 'b11']],
    ['to-rent.html', 'Apartments to rent', guides, []],
    ['florida-roodepoort.html', 'Living in Florida, Roodepoort', guides, ['b23']],
    ['buying-an-apartment.html', 'Buying an apartment', guides, []],
    ['contact.html', 'Contact and directions', home, []],
  ]],
  ['Units for sale', [['units.html', 'All units for sale', checked, []], ...inOrder(units).map((u) => [`${u.slug}.html`, u.name, checked, u.photos.map(([id]) => id)])]],
  ['Legal', [['privacy.html', 'Privacy policy', legal, []], ['cookies.html', 'Cookie policy', legal, []], ['terms.html', 'Terms of use', legal, []]]],
];
