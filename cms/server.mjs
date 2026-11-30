// Borghipedia CMS: login, page editing, uploads, users and public history.
// Runs behind Caddy on the same origin; Caddy serves everything else from www/current.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Busboy from 'busboy';
import {
  ROOT, FILES_DIR, SLUG_RE, listPages, parsePage, pageFile, pageUrl, renderBody, newPageTemplate, escapeHtml as h,
} from '../lib/wiki.mjs';
import { git, log } from '../lib/git.mjs';
import * as auth from './auth.mjs';
import { publish, buildAndSwitch, hasRelease, exclusive } from './publish.mjs';
import { page, pageTabs, fmtDate } from './views.mjs';

const PORT = Number(process.env.PORT || 8080);
const ORIGIN = process.env.PUBLIC_ORIGIN || 'https://lorenzoborghi.it';
const COOKIE = 'bp_session';
const MAX_FORM = 2 * 1024 * 1024;
const MAX_UPLOAD = 50 * 1024 * 1024;
const UPLOAD_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'zip', 'csv', 'txt', 'mp4', 'webm']);
const STATIC = path.join(ROOT, 'cms', 'static');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---------- helpers ----------
const cookies = (req) =>
  Object.fromEntries((req.headers.cookie ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p.length === 2));

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    ...headers,
  });
  res.end(body);
}
const redirect = (res, to, headers = {}) => send(res, 303, '', { Location: to, ...headers });

function readForm(req) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded'))
      return reject(new HttpError(415, 'Unsupported form encoding.'));
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_FORM) { reject(new HttpError(413, 'Form too large.')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')))));
    req.on('error', reject);
  });
}

/** Same-site check for every state-changing request (with SameSite cookies, this blocks CSRF). */
function checkOrigin(req) {
  const origin = req.headers.origin;
  if (origin !== ORIGIN) throw new HttpError(403, 'Request blocked: it did not come from this site.');
}

function requireUser(req, res, user, { admin = false } = {}) {
  if (!user) {
    redirect(res, `/login/?next=${encodeURIComponent(req.url)}`);
    return false;
  }
  if (user.mustChange && !req.url.startsWith('/account/password/')) {
    redirect(res, '/account/password/?first=1');
    return false;
  }
  if (admin && user.role !== 'admin') throw new HttpError(403, 'Only administrators can manage users.');
  return true;
}

const safeNext = (n) => (typeof n === 'string' && /^\/(?!\/)[\w\-./?=&%]*$/.test(n) ? n : '/');
const fileRel = (slug) => `content/pages/${slug}.md`;
const humanSize = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const blobHash = (text) => crypto.createHash('sha256').update(text).digest('hex');

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, ORIGIN);
  const p = url.pathname;
  const token = cookies(req)[COOKIE];
  const user = auth.sessionUser(token);
  const method = req.method;
  if (method !== 'GET' && method !== 'HEAD') checkOrigin(req);
  if ((method === 'GET' || method === 'HEAD') && !p.endsWith('/') && !p.startsWith('/cms-static/'))
    return redirect(res, p + '/' + url.search);

  // Static assets for CMS pages.
  if (p.startsWith('/cms-static/')) {
    const name = p.slice('/cms-static/'.length);
    if (!/^[\w.-]+\.(css|js)$/.test(name)) throw new HttpError(404, 'Not found');
    const file = path.join(STATIC, name);
    if (!fs.existsSync(file)) throw new HttpError(404, 'Not found');
    return send(res, 200, fs.readFileSync(file), {
      'Content-Type': name.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    });
  }

  // ----- login / logout -----
  if (p === '/login/') {
    const next = safeNext(url.searchParams.get('next') ?? '/');
    if (method === 'GET') {
      if (user) return redirect(res, next);
      return send(res, 200, loginPage({ next }));
    }
    const f = await readForm(req);
    const email = auth.normEmail(f.email);
    const n = safeNext(f.next);
    if (auth.loginBlocked(email))
      return send(res, 429, loginPage({ next: n, email, error: 'Too many failed attempts. Wait 15 minutes and try again.' }));
    const u = auth.checkLogin(email, f.password);
    if (!u) return send(res, 401, loginPage({ next: n, email, error: 'Incorrect email or password.' }));
    const s = auth.createSession(u.id, f.keep === 'on');
    const cookie = `${COOKIE}=${s.token}; Path=/; HttpOnly; Secure; SameSite=Lax${s.maxAge ? `; Max-Age=${s.maxAge}` : ''}`;
    return redirect(res, u.mustChange ? '/account/password/?first=1' : n, { 'Set-Cookie': cookie });
  }
  if (p === '/logout/' && method === 'POST') {
    auth.destroySession(token);
    return redirect(res, '/', { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
  }

  // ----- own password -----
  if (p === '/account/password/') {
    if (!requireUser(req, res, user)) return;
    const first = user.mustChange;
    if (method === 'GET') return send(res, 200, passwordPage(user, { first }));
    const f = await readForm(req);
    let error = '';
    if (!auth.verifyPassword(f.current ?? '', user.hash)) error = 'Your current password is not correct.';
    else if ((f.password ?? '').length < auth.MIN_PASSWORD) error = `Choose a password of at least ${auth.MIN_PASSWORD} characters.`;
    else if (f.password !== f.confirm) error = 'The two new passwords do not match.';
    else if (f.password === f.current) error = 'Choose a password different from the current one.';
    if (error) return send(res, 400, passwordPage(user, { first, error }));
    auth.updateUser(user.id, { hash: auth.hashPassword(f.password), mustChange: false });
    auth.revokeSessions(user.id, token);
    return redirect(res, '/?password=changed');
  }

  // ----- editing -----
  let m;
  if ((m = /^\/edit\/([a-z0-9-]+)\/$/.exec(p))) {
    const slug = m[1];
    if (!SLUG_RE.test(slug)) throw new HttpError(404, 'Not found');
    if (!requireUser(req, res, user)) return;
    const file = pageFile(slug);
    const exists = fs.existsSync(file);
    const current = exists ? fs.readFileSync(file, 'utf8') : '';
    if (method === 'GET') {
      const title = listPages().find((x) => x.slug === slug)?.title ?? titleFromSlug(slug);
      return send(res, 200, editPage({ user, slug, exists, title, source: exists ? current : newPageTemplate(title), base: blobHash(current) }));
    }
    const f = await readForm(req);
    const source = String(f.source ?? '').replace(/\r\n/g, '\n');
    const summary = String(f.summary ?? '').trim().slice(0, 200);
    const fail = (status, error) => {
      let title = titleFromSlug(slug);
      try { title = parsePage(source).data.title ?? title; } catch {}
      return send(res, status, editPage({ user, slug, exists, title, source, base: f.base, summary, error }));
    };
    if (f.base !== blobHash(current))
      return fail(409, 'Someone else saved this page after you opened it. Copy your text, reload the page and apply your changes again.');
    let data;
    try {
      data = parsePage(source).data;
    } catch (e) {
      return fail(400, `The front matter (between the --- lines) is not valid YAML: ${h(e.message)}`);
    }
    if (!data.title || typeof data.title !== 'string') return fail(400, 'The front matter needs a <code>title:</code>.');
    if (exists && source === current) return redirect(res, pageUrl(slug));
    try {
      await publish({
        apply: () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, source); return [fileRel(slug)]; },
        undo: () => (exists ? fs.writeFileSync(file, current) : fs.rmSync(file, { force: true })),
        author: { name: `${user.name} ${user.surname}`, email: user.email },
        message: summary || `${exists ? 'Edit' : 'Create'} ${data.title}`,
      });
    } catch (e) {
      return fail(422, `The page could not be published, so nothing changed. Build output:<pre>${h(e.log ?? e.message)}</pre>`);
    }
    return redirect(res, pageUrl(slug));
  }

  if (p === '/api/preview/' && method === 'POST') {
    if (!user) throw new HttpError(401, 'Log in again to preview.');
    const f = await readForm(req);
    let out;
    try {
      const { data, body } = parsePage(String(f.source ?? ''));
      out = `<p class="cms-preview-title">${h(data.title ?? '')}</p>${renderBody(body).html}`;
    } catch (e) {
      out = `<div class="cms-error">Front matter error: ${h(e.message)}</div>`;
    }
    return send(res, 200, out);
  }

  // ----- uploads -----
  if (p === '/upload/') {
    if (!requireUser(req, res, user)) return;
    if (method === 'GET') return send(res, 200, uploadPage(user, { notice: url.searchParams.get('done') ? `Uploaded <a href="/files/${h(url.searchParams.get('done'))}">${h(url.searchParams.get('done'))}</a>.` : '' }));
    let saved;
    try {
      saved = await receiveUpload(req, user);
    } catch (e) {
      return send(res, e.status ?? 400, uploadPage(user, { error: h(e.message) }));
    }
    return redirect(res, `/upload/?done=${encodeURIComponent(saved)}`);
  }

  // ----- users (admin) -----
  if (p === '/users/') {
    if (!requireUser(req, res, user, { admin: true })) return;
    if (method === 'GET') return send(res, 200, usersPage(user));
    const f = await readForm(req);
    try {
      if (f.action === 'add') {
        const password = auth.generatePassword();
        const u = auth.createUser({ name: f.name, surname: f.surname, email: f.email, role: f.role, password });
        return send(res, 200, usersPage(user, { notice: tempPasswordNotice(u, password, 'created') }));
      }
      const target = auth.findUser(f.id);
      if (!target) throw new Error('User not found.');
      if (f.action === 'reset') {
        const password = auth.generatePassword();
        auth.setPassword(target.id, password, true);
        return send(res, 200, usersPage(user, { notice: tempPasswordNotice(target, password, 'reset') }));
      }
      if (f.action === 'delete') {
        if (target.id === user.id) throw new Error('You cannot remove your own account.');
        auth.deleteUser(target.id);
        return send(res, 200, usersPage(user, { notice: `Removed ${h(target.name)} ${h(target.surname)}.` }));
      }
      if (f.action === 'role') {
        if (target.id === user.id) throw new Error('You cannot change your own role.');
        auth.updateUser(target.id, { role: f.role === 'admin' ? 'admin' : 'editor' });
        return send(res, 200, usersPage(user, { notice: `${h(target.name)} is now ${f.role === 'admin' ? 'an administrator' : 'an editor'}.` }));
      }
      throw new Error('Unknown action.');
    } catch (e) {
      return send(res, 400, usersPage(user, { error: h(e.message), form: f }));
    }
  }

  // ----- public history -----
  if ((m = /^\/history\/([a-z0-9-]+)\/(?:([0-9a-f]{7,40})\/)?$/.exec(p))) {
    const [, slug, rev] = m;
    const title = listPages().find((x) => x.slug === slug)?.title ?? titleFromSlug(slug);
    if (rev) return send(res, 200, diffPage(user, slug, title, rev));
    return send(res, 200, historyPage(user, slug, title));
  }
  if (p === '/recent-changes/') return send(res, 200, recentPage(user));

  throw new HttpError(404, 'Not found');
}

const titleFromSlug = (slug) => slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

function receiveUpload(req, user) {
  return new Promise((resolve, reject) => {
    let bb;
    try {
      bb = Busboy({ headers: req.headers, limits: { files: 1, fileSize: MAX_UPLOAD, fields: 5 } });
    } catch {
      return reject(new HttpError(400, 'Choose a file to upload.'));
    }
    const fields = {};
    let tmp = null, original = '', truncated = false;
    bb.on('field', (k, v) => (fields[k] = v));
    bb.on('file', (_name, stream, info) => {
      original = info.filename ?? '';
      tmp = path.join(FILES_DIR, `.upload-${crypto.randomUUID()}`);
      fs.mkdirSync(FILES_DIR, { recursive: true });
      stream.on('limit', () => (truncated = true));
      stream.pipe(fs.createWriteStream(tmp));
    });
    bb.on('error', reject);
    bb.on('close', async () => {
      const cleanup = () => tmp && fs.rmSync(tmp, { force: true });
      try {
        if (!tmp || !original) throw new HttpError(400, 'Choose a file to upload.');
        if (truncated) throw new HttpError(413, `Files can be at most ${MAX_UPLOAD / 1048576} MB.`);
        const wanted = (fields.name || original).trim();
        const name = wanted.normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/^[._]+/, '');
        const ext = name.split('.').pop().toLowerCase();
        if (!name.includes('.') || !UPLOAD_EXT.has(ext)) throw new HttpError(400, `Allowed file types: ${[...UPLOAD_EXT].join(', ')}.`);
        const dest = path.join(FILES_DIR, name);
        const existed = fs.existsSync(dest);
        if (existed && fields.replace !== 'on') throw new HttpError(409, `A file called ${name} already exists. Tick “Replace” to overwrite it.`);
        const backup = existed ? `${dest}.bak-${crypto.randomUUID()}` : null;
        await publish({
          apply: () => { if (backup) fs.copyFileSync(dest, backup); fs.renameSync(tmp, dest); tmp = null; return [`public/files/${name}`]; },
          undo: () => { if (backup) fs.renameSync(backup, dest); else fs.rmSync(dest, { force: true }); },
          author: { name: `${user.name} ${user.surname}`, email: user.email },
          message: String(fields.summary || '').trim().slice(0, 200) || `${existed ? 'Replace' : 'Upload'} ${name}`,
        });
        if (backup) fs.rmSync(backup, { force: true });
        resolve(name);
      } catch (e) {
        cleanup();
        reject(e);
      }
    });
    req.pipe(bb);
  });
}

// ---------- page bodies ----------
function loginPage({ next, email = '', error = '' }) {
  return page({
    title: 'Log in', error: h(error),
    body: `<form method="post" action="/login/" class="cms-form narrow">
  <input type="hidden" name="next" value="${h(next)}">
  <label for="l-mail">Email</label>
  <input id="l-mail" name="email" type="email" autocomplete="username" required value="${h(email)}" autofocus>
  <label for="l-pass">Password</label>
  <input id="l-pass" name="password" type="password" autocomplete="current-password" required>
  <label class="check"><input type="checkbox" name="keep"> Keep me logged in (30 days)</label>
  <button type="submit" class="primary">Log in</button>
  <p class="muted">There is no public registration. Accounts are created by the site administrator. Forgot your password? <a href="mailto:info@lorenzoborghi.it">Ask the administrator</a>.</p>
</form>`,
  });
}

function passwordPage(user, { first, error = '' }) {
  return page({
    title: first ? 'Choose your password' : 'Change password', user, error: h(error),
    notice: first ? 'You logged in with a temporary password. Choose your own password to continue.' : '',
    body: `<form method="post" action="/account/password/" class="cms-form narrow">
  <input type="email" name="email" value="${h(user.email)}" autocomplete="username" hidden>
  <label for="p-cur">${first ? 'Temporary password' : 'Current password'}</label>
  <input id="p-cur" name="current" type="password" autocomplete="current-password" required>
  <label for="p-new">New password</label>
  <input id="p-new" name="password" type="password" autocomplete="new-password" minlength="${auth.MIN_PASSWORD}" required>
  <span class="muted">At least ${auth.MIN_PASSWORD} characters. A short sentence works well.</span>
  <label for="p-conf">Repeat new password</label>
  <input id="p-conf" name="confirm" type="password" autocomplete="new-password" minlength="${auth.MIN_PASSWORD}" required>
  <button type="submit" class="primary">Save password</button>
</form>`,
  });
}

function filesList() {
  if (!fs.existsSync(FILES_DIR)) return [];
  return fs.readdirSync(FILES_DIR)
    .filter((f) => !f.startsWith('.') && !f.includes('.bak-'))
    .map((f) => ({ name: f, size: fs.statSync(path.join(FILES_DIR, f)).size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function editPage({ user, slug, exists, title, source, base, summary = '', error = '' }) {
  const files = filesList();
  return page({
    title: `${exists ? 'Editing' : 'Creating'} ${title}`, user, error,
    tabs: pageTabs(slug, 'edit', exists),
    notice: exists ? '' : `The page <b>${h(title)}</b> does not exist yet. Write it below and publish to create it at <code>${h(pageUrl(slug))}</code>.`,
    body: `<form method="post" action="/edit/${slug}/" class="cms-editor" id="editor">
  <input type="hidden" name="base" value="${h(base)}">
  <div class="cms-edit-grid">
    <div>
      <div class="cms-subtabs" role="tablist">
        <button type="button" role="tab" aria-selected="true" data-tab="write">Write</button>
        <button type="button" role="tab" aria-selected="false" data-tab="preview">Preview</button>
      </div>
      <label for="source" class="sr-only">Page source</label>
      <textarea id="source" name="source" spellcheck="true" data-panel="write">${h(source)}</textarea>
      <div class="content cms-preview" data-panel="preview" hidden aria-live="polite"></div>
    </div>
    <aside class="cms-side">
      <details open><summary>Syntax</summary>
        <dl class="cms-help">
          <dt><code>[[Page]]</code> · <code>[[Page|text]]</code></dt><dd>Link to an article. Missing pages show in red.</dd>
          <dt><code>[text](https://…)</code></dt><dd>External link.</dd>
          <dt><code>## Heading</code></dt><dd>Section (goes in the contents box).</dd>
          <dt><code>Claim.[^id]</code> and <code>[^id]: Source</code></dt><dd>Reference; listed under References.</dd>
          <dt><code>![alt](/files/name.png)</code></dt><dd>Image from uploaded files.</dd>
          <dt>Front matter</dt><dd><code>title</code>, <code>description</code> (search snippet), <code>menu</code> (position in the side menu), <code>hatnote</code>, <code>infobox</code>, <code>categories</code>.</dd>
        </dl>
      </details>
      <details${files.length ? ' open' : ''}><summary>Files (${files.length})</summary>
        <ul class="cms-files">${files.map((f) => `<li><code>/files/${h(f.name)}</code> <span class="muted">${humanSize(f.size)}</span></li>`).join('')}</ul>
        <p><a href="/upload/">Upload a file</a></p>
      </details>
    </aside>
  </div>
  <div class="cms-publish">
    <label for="summary">Summary</label>
    <input id="summary" name="summary" type="text" maxlength="200" placeholder="Briefly describe your changes" value="${h(summary)}">
    <p class="muted">Publishing records your name and email (${h(user.email)}) in the public page history.</p>
    <div class="cms-actions">
      <button type="submit" class="primary">${exists ? 'Publish changes' : 'Create page'}</button>
      <a href="${exists ? pageUrl(slug) : '/'}">Cancel</a>
    </div>
  </div>
</form>`,
  });
}

function uploadPage(user, { notice = '', error = '' } = {}) {
  const files = filesList();
  return page({
    title: 'Upload file', user, notice, error,
    body: `<form method="post" action="/upload/" enctype="multipart/form-data" class="cms-form">
  <label for="u-file">File</label>
  <input id="u-file" name="file" type="file" required accept="${[...UPLOAD_EXT].map((e) => '.' + e).join(',')}">
  <span class="muted">PDF, images, ZIP, CSV, text or video, up to ${MAX_UPLOAD / 1048576} MB.</span>
  <label for="u-name">Name on the site <span class="muted">(optional)</span></label>
  <input id="u-name" name="name" type="text" placeholder="e.g. Bits2Bites.pdf">
  <label for="u-sum">Summary <span class="muted">(optional)</span></label>
  <input id="u-sum" name="summary" type="text" maxlength="200">
  <label class="check"><input type="checkbox" name="replace"> Replace a file with the same name</label>
  <button type="submit" class="primary">Upload file</button>
</form>
<h2>Uploaded files</h2>
<table class="wikitable"><thead><tr><th scope="col">File</th><th scope="col">Size</th><th scope="col">Use in a page</th></tr></thead><tbody>
${files.map((f) => `<tr><td><a href="/files/${h(f.name)}">${h(f.name)}</a></td><td>${humanSize(f.size)}</td><td><code>${/\.(png|jpe?g|webp|gif|avif)$/i.test(f.name) ? `![](/files/${h(f.name)})` : `[${h(f.name)}](/files/${h(f.name)})`}</code></td></tr>`).join('')}
</tbody></table>`,
  });
}

function tempPasswordNotice(u, password, what) {
  return `Password ${what} for <b>${h(u.name)} ${h(u.surname)}</b> (${h(u.email)}). Temporary password: <code class="secret">${h(password)}</code><br>It is shown only once. Send it to them privately; they must choose a new one at first login.`;
}

function usersPage(user, { notice = '', error = '', form = {} } = {}) {
  const users = auth.listUsers();
  const lastEdits = new Map(log('', 500).reverse().map((c) => [c.email, c.date]));
  const row = (u) => `<tr>
  <td>${h(u.name)}</td><td>${h(u.surname)}</td><td>${h(u.email)}</td>
  <td>${u.role === 'admin' ? 'Administrator' : 'Editor'}</td>
  <td>${lastEdits.get(u.email) ? fmtDate(lastEdits.get(u.email)) : '<span class="muted">never</span>'}</td>
  <td>${u.id === user.id ? '<span class="muted">(you)</span> · <a href="/account/password/">Change password</a>' : `
    <form method="post" action="/users/" class="inline"><input type="hidden" name="id" value="${u.id}"><input type="hidden" name="action" value="reset"><button class="linklike">Reset password</button></form> ·
    <form method="post" action="/users/" class="inline"><input type="hidden" name="id" value="${u.id}"><input type="hidden" name="action" value="role"><input type="hidden" name="role" value="${u.role === 'admin' ? 'editor' : 'admin'}"><button class="linklike">Make ${u.role === 'admin' ? 'editor' : 'administrator'}</button></form> ·
    <form method="post" action="/users/" class="inline" data-confirm="Remove ${h(u.name)} ${h(u.surname)}? They will no longer be able to log in."><input type="hidden" name="id" value="${u.id}"><input type="hidden" name="action" value="delete"><button class="linklike danger">Remove</button></form>`}</td>
</tr>`;
  return page({
    title: 'Users', user, notice, error,
    body: `<p>People who can log in and edit Borghipedia. Only administrators can add or remove users; there is no public registration.</p>
<div class="scroll-x"><table class="wikitable"><thead><tr><th scope="col">Name</th><th scope="col">Surname</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Last edit</th><th scope="col">Actions</th></tr></thead>
<tbody>${users.map(row).join('')}</tbody></table></div>
<form method="post" action="/users/" class="cms-form cms-box">
  <h2>Add a user</h2>
  <input type="hidden" name="action" value="add">
  <div class="cms-row">
    <div><label for="n-name">Name</label><input id="n-name" name="name" required value="${h(form.name ?? '')}"></div>
    <div><label for="n-surname">Surname</label><input id="n-surname" name="surname" required value="${h(form.surname ?? '')}"></div>
  </div>
  <label for="n-mail">Email (used to log in)</label>
  <input id="n-mail" name="email" type="email" required value="${h(form.email ?? '')}">
  <label for="n-role">Role</label>
  <select id="n-role" name="role"><option value="editor">Editor: can edit pages and upload files</option><option value="admin">Administrator: can also manage users</option></select>
  <p class="muted">A temporary password is generated and shown once. The user chooses their own at first login.</p>
  <button type="submit" class="primary">Create user</button>
</form>`,
  });
}

function historyPage(user, slug, title) {
  const commits = log(fileRel(slug));
  return page({
    title: `${title}: Revision history`, user, tabs: pageTabs(slug, 'history', commits.length > 0),
    body: commits.length
      ? `<ul class="cms-history">${commits.map((c, i) => `<li>
  <a href="/history/${slug}/${c.hash.slice(0, 12)}/">${fmtDate(c.date)}</a>
  · <b>${h(c.name)}</b> (<a href="mailto:${h(c.email)}">${h(c.email)}</a>)
  · <i>${h(c.subject)}</i>${i === 0 ? ' <span class="muted">(current)</span>' : ''}</li>`).join('')}</ul>`
      : '<p>This page has no history yet.</p>',
  });
}

function diffPage(user, slug, title, rev) {
  let diff = '', meta;
  try {
    meta = log(fileRel(slug)).find((c) => c.hash.startsWith(rev));
    if (!meta) throw new Error();
    diff = git(['show', '--format=', '--no-color', '--unified=3', meta.hash, '--', fileRel(slug)]);
  } catch {
    throw new HttpError(404, 'Revision not found');
  }
  const lines = diff.split('\n').filter((l) => !/^(diff --git|index |--- |\+\+\+ |new file mode)/.test(l));
  return page({
    title: `${title}: Revision of ${fmtDate(meta.date)}`, user, tabs: pageTabs(slug, 'history'),
    body: `<p><b>${h(meta.name)}</b> (${h(meta.email)}) · <i>${h(meta.subject)}</i> · <a href="/history/${slug}/">All revisions</a></p>
<pre class="cms-diff">${lines.map((l) => `<span class="${l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : l.startsWith('@@') ? 'hunk' : ''}">${h(l)}</span>`).join('\n')}</pre>`,
  });
}

function recentPage(user) {
  let out = '';
  try {
    out = git(['log', '-n100', '--format=\x1e%H\x1f%an\x1f%ae\x1f%aI\x1f%s', '--name-only']);
  } catch {}
  const entries = out.split('\x1e').filter(Boolean).map((block) => {
    const [head, ...files] = block.trim().split('\n');
    const [hash, name, email, date, subject] = head.split('\x1f');
    return { hash, name, email, date, subject, files: files.filter(Boolean) };
  });
  const titles = new Map(listPages().map((p) => [p.slug, p.title]));
  const target = (f) => {
    const pm = /^content\/pages\/([a-z0-9-]+)\.md$/.exec(f);
    if (pm) return `<a href="${pageUrl(pm[1])}">${h(titles.get(pm[1]) ?? pm[1])}</a>`;
    const fm = /^public\/files\/(.+)$/.exec(f);
    if (fm) return `<a href="/files/${h(fm[1])}">File:${h(fm[1])}</a>`;
    return null;
  };
  return page({
    title: 'Recent changes', user,
    body: `<ul class="cms-history">${entries.map((e) => {
      const targets = e.files.map(target).filter(Boolean);
      if (!targets.length) return '';
      return `<li>${fmtDate(e.date)} · ${targets.join(', ')} · <b>${h(e.name)}</b> (${h(e.email)}) · <i>${h(e.subject)}</i></li>`;
    }).join('')}</ul>`,
  });
}

// ---------- server ----------
const server = http.createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) {
      const user = (() => { try { return auth.sessionUser(cookies(req)[COOKIE]); } catch { return null; } })();
      send(res, status, page({ title: status === 404 ? 'Page not found' : 'Error', user, error: h(status === 500 ? 'Something went wrong. Nothing was changed.' : e.message), body: '<p><a href="/">Return to the main page</a></p>' }));
    }
  }
});

// First start: make sure there is a live build.
if (!hasRelease()) {
  console.log('No release yet: building the site…');
  await exclusive(buildAndSwitch);
}
server.listen(PORT, () => console.log(`Borghipedia CMS on :${PORT}`));
