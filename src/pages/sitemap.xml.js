import { groups } from '../data/pages.js';

export const GET = ({ site }) => {
  const urls = site ? groups.flatMap(([, pages]) => pages.map(([href]) => `<url><loc>${new URL(href, site)}</loc></url>`)) : [];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>\n`);
};
