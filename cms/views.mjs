// HTML for the CMS pages. They reuse the published site's stylesheet so they look like the wiki.
import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml as h } from '../lib/wiki.mjs';
import { releaseDir } from './publish.mjs';

let cssCache = { key: '', tags: '' };
/** Stylesheet tags of the live build (hashed file names change on each build). */
function siteCss() {
  let key = '';
  try { key = fs.readlinkSync(releaseDir()); } catch { return ''; }
  if (cssCache.key === key) return cssCache.tags;
  const html = fs.readFileSync(path.join(releaseDir(), 'index.html'), 'utf8');
  const head = html.slice(0, html.indexOf('</head>'));
  const tags = (head.match(/<link rel="stylesheet"[^>]*>/g) ?? []).join('\n');
  cssCache = { key, tags };
  return tags;
}

const fmtDate = (iso) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Rome' }).format(new Date(iso));
export { fmtDate };

export function adminBar(user) {
  if (!user) return '';
  return `<div class="cms-bar"><div class="container">
  <span>Logged in as <b>${h(user.name)} ${h(user.surname)}</b> (${h(user.email)}) · ${user.role === 'admin' ? 'Administrator' : 'Editor'}</span>
  <a href="/upload/">Upload file</a>
  <a href="/recent-changes/">Recent changes</a>
  ${user.role === 'admin' ? '<a href="/users/">Users</a>' : ''}
  <a href="/account/password/">Change password</a>
  <form method="post" action="/logout/" class="inline"><button type="submit" class="linklike">Log out</button></form>
</div></div>`;
}

/** Full CMS page. `tabs` is optional HTML for the tab row. */
export function page({ title, user, body, tabs = '', notice = '', error = '', status }) {
  return `<!doctype html>
<html lang="en" class="skin-auto">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${h(title)} — Borghipedia</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
${siteCss()}
<link rel="stylesheet" href="/cms-static/cms.css">
<script src="/cms-static/cms.js" defer></script>
</head>
<body>
<header class="site-header"><div class="container">
  <a class="brand" href="/">
    <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><g stroke="currentColor" stroke-width="1.2"><rect x="3" y="3" width="10" height="10" fill="var(--logo-a)"/><rect x="15" y="3" width="10" height="10" fill="var(--logo-b)"/><rect x="27" y="3" width="10" height="10" fill="var(--logo-a)"/><rect x="3" y="15" width="10" height="10" fill="var(--logo-b)"/><rect x="15" y="15" width="10" height="10" fill="var(--logo-c)"/><rect x="27" y="15" width="10" height="10" fill="var(--logo-b)"/><rect x="3" y="27" width="10" height="10" fill="var(--logo-a)"/><rect x="15" y="27" width="10" height="10" fill="var(--logo-b)"/><rect x="27" y="27" width="10" height="10" fill="var(--logo-a)"/></g></svg>
    <span class="brand-text"><span class="brand-name">Borghipedia</span><span class="brand-tag">The Free Encyclopedia of Exactly One Person</span></span>
  </a>
  <form class="search" role="search" action="/search/" method="get"><label for="wiki-search" class="sr-only">Search Borghipedia</label><input id="wiki-search" name="q" type="search" placeholder="Search Borghipedia" autocomplete="off"><button type="submit">Search</button></form>
  <nav class="personal" aria-label="Personal tools">${user ? '' : '<a href="/login/">Log in</a>'}</nav>
</div></header>
${adminBar(user)}
<main id="content" class="container cms-main">
  <div class="title-bar"><h1 class="firstHeading">${h(title)}</h1></div>
  ${tabs}
  ${notice ? `<div class="cms-notice" role="status">${notice}</div>` : ''}
  ${error ? `<div class="cms-error" role="alert">${error}</div>` : ''}
  <div class="cms-body">${body}</div>
</main>
<footer class="site-footer"><div class="container"><nav aria-label="Footer"><a href="/">Main page</a><a href="/recent-changes/">Recent changes</a><a href="mailto:info@lorenzoborghi.it">Contact</a></nav></div></footer>
</body>
</html>`;
}

export const pageTabs = (slug, active, exists = true) => {
  const url = slug === 'index' ? '/' : `/${slug}/`;
  const t = (href, label, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<nav class="tabs" aria-label="Page views"><div>${exists ? t(url, 'Article', 'article') : '<span class="tab-new">Article</span>'}</div><div>${exists ? t(url, 'Read', 'read') : ''}${t(`/edit/${slug}/`, exists ? 'Edit' : 'Create', 'edit')}${exists ? t(`/history/${slug}/`, 'View history', 'history') : ''}</div></nav>`;
};
