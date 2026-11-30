import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { listPages, pageUrl } from './lib/wiki.mjs';
import { lastEdit } from './lib/git.mjs';

const site = 'https://lorenzoborghi.it';
const pages = listPages();
// Last edit of each page (from git), so crawlers revisit only what changed.
const lastmod = new Map(pages.map((p) => [new URL(pageUrl(p.slug), site).href, lastEdit(`content/pages/${p.slug}.html`)?.date]));
// Paper PDFs are listed too, so Google and Google Scholar find the full texts directly.
const pdfs = pages.filter((p) => p.data.paper?.pdf?.startsWith('/')).map((p) => new URL(p.data.paper.pdf, site).href);

export default defineConfig({
  site,
  trailingSlash: 'always',
  outDir: process.env.OUT_DIR || './dist',
  build: { format: 'directory' },
  integrations: [
    sitemap({
      filter: (page) => !page.includes('/search/'),
      customPages: pdfs,
      serialize: (item) => ({ ...item, lastmod: lastmod.get(item.url) }),
    }),
  ],
});
