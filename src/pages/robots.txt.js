// Draft builds stay crawlable on purpose: search engines must be able to read their noindex tag.
export const GET = ({ site }) =>
  new Response(`User-agent: *\nAllow: /\n${site ? `\nSitemap: ${new URL('sitemap.xml', site)}\n` : ''}`);
