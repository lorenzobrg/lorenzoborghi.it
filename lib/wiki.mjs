// Shared by the Astro build and the CMS: page storage, sanitising and rendering.
//
// A page is content/pages/<slug>.html: YAML front matter (title, infobox, paper details…)
// followed by the article body as HTML, as written by the visual editor. Special elements:
//   <sup data-ref="…html…"></sup>                       a reference (numbered into "References")
//   <p class="hatnote">…</p>                             an italic note under a heading
//   <figure data-viewer="cbct"><figcaption>…</figcaption></figure>   the 3D CBCT viewer
//   <a href="/slug/">…</a>                               link to a page (red if it does not exist)
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'node-html-parser';
import GithubSlugger from 'github-slugger';
import YAML from 'yaml';

export const ROOT = path.resolve(process.env.SITE_ROOT || process.cwd());
export const PAGES_DIR = path.join(ROOT, 'content', 'pages');
export const FILES_DIR = path.join(ROOT, 'public', 'files');
export const VIEWERS_DIR = path.join(ROOT, 'public', 'viewer');

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugify = (title) =>
  String(title)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const pageUrl = (slug) => (slug === 'index' ? '/' : `/${slug}/`);
export const pageFile = (slug) => {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid page name: ${slug}`);
  return path.join(PAGES_DIR, `${slug}.html`);
};

export const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Split "---\nyaml\n---\nbody" into { data, body }. Throws on invalid YAML. */
export function parsePage(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = YAML.parse(m[1]) ?? {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Front matter must be a YAML mapping');
  return { data, body: m[2] };
}
export const serializePage = (data, body) => `---\n${YAML.stringify(data, { lineWidth: 0 })}---\n${body.trim()}\n`;

/** All pages on disk: [{ slug, title, data, body }], main page first. */
export function listPages() {
  if (!fs.existsSync(PAGES_DIR)) return [];
  return fs
    .readdirSync(PAGES_DIR)
    .filter((f) => f.endsWith('.html') && SLUG_RE.test(f.slice(0, -5)))
    .map((f) => {
      const slug = f.slice(0, -5);
      const { data, body } = parsePage(fs.readFileSync(path.join(PAGES_DIR, f), 'utf8'));
      return { slug, title: data.title ?? slug, data, body };
    })
    .sort((a, b) => (a.slug === 'index' ? -1 : b.slug === 'index' ? 1 : a.title.localeCompare(b.title)));
}

/** Names of the 3D datasets in public/viewer/. */
export const listViewers = () =>
  fs.existsSync(VIEWERS_DIR) ? fs.readdirSync(VIEWERS_DIR).filter((d) => fs.existsSync(path.join(VIEWERS_DIR, d, 'manifest.json'))) : [];

// ---------------------------------------------------------------- sanitising
// Editors are trusted, but everything they save is still reduced to this allowlist,
// so a pasted page cannot bring scripts, styles or tracking into the site.
const ALLOWED = {
  p: ['class'], h2: [], h3: [], h4: [], strong: [], b: [], em: [], i: [], u: [], s: [], sub: [], sup: ['data-ref'],
  br: [], hr: [], ul: [], ol: [], li: [], blockquote: [], code: [], pre: [],
  a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'],
  table: [], thead: [], tbody: [], tr: [], th: ['colspan', 'rowspan'], td: ['colspan', 'rowspan'],
  figure: ['data-viewer'], figcaption: [], span: ['class', 'data-born'], div: [],
};
const ALLOWED_CLASSES = new Set(['hatnote', 'signature', 'age']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'svg', 'math', 'form', 'input', 'button', 'select', 'textarea', 'head', 'title', 'meta', 'link']);
const safeUrl = (u, { image = false } = {}) => {
  const v = String(u ?? '').trim();
  if (/^(https?:|mailto:)/i.test(v)) return !image || /^https?:/i.test(v) ? v : '';
  if (/^\/(?!\/)/.test(v) || v.startsWith('#')) return v;
  return '';
};

function cleanNode(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue; // text
    if (child.nodeType !== 1) { child.remove(); continue; } // comments etc.
    const tag = child.rawTagName?.toLowerCase();
    if (!tag || DROP_WITH_CONTENT.has(tag)) { child.remove(); continue; }
    if (!(tag in ALLOWED)) {
      // Unknown wrapper (e.g. <font>, <section>): keep its content, drop the tag.
      cleanNode(child);
      child.replaceWith(...child.childNodes);
      continue;
    }
    for (const [name, value] of Object.entries(child.attributes)) {
      const keep = ALLOWED[tag].includes(name.toLowerCase());
      if (!keep) { child.removeAttribute(name); continue; }
      if (name === 'href') { const v = safeUrl(value); v ? child.setAttribute('href', v) : child.removeAttribute('href'); }
      if (name === 'src') { const v = safeUrl(value, { image: true }); v ? child.setAttribute('src', v) : child.remove(); }
      if (name === 'class') {
        const cls = value.split(/\s+/).filter((c) => ALLOWED_CLASSES.has(c)).join(' ');
        cls ? child.setAttribute('class', cls) : child.removeAttribute('class');
      }
      if (name === 'data-ref') child.setAttribute('data-ref', sanitizeHtml(value));
      if (name === 'data-viewer' && !SLUG_RE.test(value)) child.removeAttribute('data-viewer');
      if (name === 'data-born' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) child.removeAttribute('data-born');
    }
    cleanNode(child);
  }
}

/** Reduce HTML to the allowlist above. */
export function sanitizeHtml(html) {
  const root = parse(String(html ?? ''), { comment: false });
  cleanNode(root);
  return root.toString().trim();
}

/** One block per line, so the page history shows readable, paragraph-level changes. */
export const formatBlocks = (html) =>
  html.replace(/(<\/(?:p|h2|h3|h4|ul|ol|li|figure|table|thead|tbody|tr|blockquote|pre)>|<hr>)(?!\n)/g, '$1\n').trim();

// ---------------------------------------------------------------- rendering
const RESERVED = new Set(['files', 'viewer', 'search', 'login', 'logout', 'account', 'edit', 'history', 'upload', 'users', 'recent-changes', 'api', 'cms-static', '_astro']);
const linkTarget = (href) => {
  const m = /^\/([a-z0-9-]*)\/?(?:#.*)?$/.exec(href ?? '');
  if (!m) return null;
  const slug = m[1] || 'index';
  return RESERVED.has(slug) ? null : slug;
};

/** Mark links to missing pages as red links that open the editor. */
function markLinks(root, slugs) {
  for (const a of root.querySelectorAll('a[href]')) {
    const slug = linkTarget(a.getAttribute('href'));
    if (slug && !slugs.has(slug)) {
      a.setAttribute('class', 'new');
      a.setAttribute('href', `/edit/${slug}/`);
      a.setAttribute('rel', 'nofollow');
      a.setAttribute('title', `${a.text.trim() || slug} (page does not exist)`);
    }
  }
}

/** Render a stored page body for publication. Returns { html, headings }. */
export function renderBody(body, pages = listPages()) {
  const slugs = new Set(pages.map((p) => p.slug));
  const root = parse(sanitizeHtml(body), { comment: false });
  const slugger = new GithubSlugger();
  const headings = [];
  for (const h of root.querySelectorAll('h2, h3')) {
    const text = h.text.trim();
    const id = slugger.slug(text);
    h.setAttribute('id', id);
    headings.push({ depth: Number(h.rawTagName[1]), id, text });
  }
  markLinks(root, slugs);

  // References: identical texts share one number, like Wikipedia's named references.
  const refs = []; // { html, uses }
  for (const sup of root.querySelectorAll('sup[data-ref]')) {
    const html = sup.getAttribute('data-ref');
    let n = refs.findIndex((r) => r.html === html);
    if (n < 0) { refs.push({ html, uses: 0 }); n = refs.length - 1; }
    const use = refs[n].uses++;
    sup.replaceWith(`<sup class="reference" id="cite-ref-${n + 1}-${use}"><a href="#cite-note-${n + 1}">[${n + 1}]</a></sup>`);
  }
  for (const fig of root.querySelectorAll('figure[data-viewer]')) {
    fig.replaceWith(viewerHtml(fig.getAttribute('data-viewer'), fig.querySelector('figcaption')?.innerHTML ?? ''));
  }

  let html = root.toString();
  if (refs.length) {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    const items = refs.map((r, i) => {
      const back = r.uses === 1
        ? `<a href="#cite-ref-${i + 1}-0" class="ref-back">^</a>`
        : `<span class="ref-back">^</span> ${Array.from({ length: r.uses }, (_, u) => `<a href="#cite-ref-${i + 1}-${u}" class="ref-back"><sup>${letters[u] ?? u + 1}</sup></a>`).join(' ')}`;
      const pr = parse(r.html);
      markLinks(pr, slugs);
      return `<li id="cite-note-${i + 1}">${back} ${pr.toString()}</li>`;
    });
    const section = `<section class="references"><h2 id="references">References</h2><ol>${items.join('')}</ol></section>`;
    const ext = html.indexOf('<h2 id="external-links">');
    html = ext >= 0 ? html.slice(0, ext) + section + html.slice(ext) : html + section;
    const ref = { depth: 2, id: 'references', text: 'References' };
    const extIdx = headings.findIndex((h) => h.id === 'external-links');
    if (extIdx >= 0) headings.splice(extIdx, 0, ref); else headings.push(ref);
  }
  return { html, headings };
}

/** Render a short HTML fragment (infobox values, captions, hatnotes). */
export function renderInline(html, pages = listPages()) {
  const root = parse(sanitizeHtml(html), { comment: false });
  markLinks(root, new Set(pages.map((p) => p.slug)));
  return root.toString();
}

/** Age in whole years for a YYYY-MM-DD birth date. */
export function ageFrom(iso, now = new Date()) {
  const [y, m, d] = iso.split('-').map(Number);
  let a = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a--;
  return a;
}

/** Infobox value: inline HTML; <span class="age" data-born="…"> gets the current age. */
export function renderInfoboxValue(value, pages) {
  return renderInline(value, pages).replace(
    /<span class="age" data-born="(\d{4}-\d{2}-\d{2})">[^<]*<\/span>/g,
    (_, iso) => `<span class="age" data-born="${iso}">(age ${ageFrom(iso)})</span>`,
  );
}

export const bibtex = (p) =>
  `@inproceedings{${p.bibkey},\n  title     = {${p.title}},\n  author    = {${p.authors.join(' and ')}},\n  booktitle = {${p.venue}},\n  year      = {${p.year}}\n}`;

export const initials = (a) => {
  const [surname, names = ''] = a.split(', ');
  return names.split(/[\s-]+/).filter(Boolean).map((n) => n[0] + '.').join(' ') + ' ' + surname;
};

/** Body of a page that does not exist yet. */
export const newPageBody = (title) => `<p><strong>${escapeHtml(title)}</strong> is </p>`;

const VIEWER_GROUPS = [
  ['jaws', 'Jaws', true],
  ['teeth', 'Teeth', true],
  ['pulp', 'Pulp', true],
  ['canals', 'Nerve canals', true],
  ['sinuses', 'Maxillary sinuses', true],
  ['airway', 'Pharynx', true],
  ['restorations', 'Restorations', true],
];

/** Markup for the 3D CBCT viewer (behaviour in src/scripts/cbct-viewer.ts, data in public/viewer/<name>/). */
export function viewerHtml(name, captionHtml = '') {
  return `<figure class="cbct" data-src="/viewer/${name}/">
<div class="cbct-stage">
<canvas class="cbct-canvas" aria-label="3D view of a cone-beam CT scan with segmented teeth, jaws and nerve canals. Drag to rotate."></canvas>
<div class="cbct-loading" role="status">Loading 3D model…</div>
<div class="cbct-tip" hidden></div>
<button type="button" class="cbct-expand" data-fullscreen title="Full screen with all controls" aria-label="Open full screen with all controls"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 5V1h4M11 1h4v4M15 11v4h-4M5 15H1v-4"/></svg><svg class="cbct-close" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg></button>
<div class="cbct-panel">
<fieldset><legend>Structures</legend>
${VIEWER_GROUPS.map(([k, label, on]) => `<label data-group-row="${k}"><input type="checkbox" data-group="${k}"${on ? ' checked' : ''}>${label}</label>`).join('\n')}
</fieldset>
<fieldset><legend>Layers</legend>
<label><input type="checkbox" data-volume checked> CBCT scan</label>
<label class="range">Labels opacity <input type="range" data-label-opacity min="0" max="100" value="70"></label>
</fieldset>
<fieldset><legend>Cut</legend>
<select data-cut-axis aria-label="Cut direction"><option value="none">No cut</option><option value="axial">Axial (top–bottom)</option><option value="coronal">Coronal (front–back)</option><option value="sagittal">Sagittal (left–right)</option></select>
<input type="range" data-cut min="0" max="1000" value="500" aria-label="Cut position" disabled>
</fieldset>
<div class="cbct-buttons"><button type="button" data-reset>Reset view</button><button type="button" data-fullscreen>Exit full screen</button></div>
</div>
</div>
${captionHtml ? `<figcaption>${captionHtml}</figcaption>` : ''}
</figure>`;
}
