import { groups, photoPath } from '../data/pages.js';

export const GET = ({ site }) => {
  const url = (path) => new URL(path, site).href;
  const urls = site ? groups.flatMap(([, pages]) => pages.map(([href, , changed, photos]) =>
    `<url><loc>${url(href)}</loc><lastmod>${changed}</lastmod>${photos.map((id) => `<image:image><image:loc>${url(photoPath(id))}</image:loc></image:image>`).join('')}</url>`)) : [];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.join('\n')}\n</urlset>\n`);
};
