import type { APIRoute } from 'astro';
import { pagePaths, privacyPaths } from '../business';

export const GET: APIRoute = ({ site }) => {
  const entries = [pagePaths, privacyPaths].flatMap(paths => {
    const pages = Object.entries(paths).map(([lang, path]) => [lang, new URL(path, site).href]);
    const alternates = [...pages, ['x-default', new URL(paths.sl, site).href]]
      .map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${href}" />`).join('\n');
    return pages.map(([, href]) => `  <url>\n    <loc>${href}</loc>\n${alternates}\n  </url>`);
  }).join('\n');
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries}
</urlset>\n`, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
};
