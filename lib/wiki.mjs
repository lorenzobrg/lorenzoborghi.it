// Shared by the Astro build and the CMS: page parsing and Markdown rendering.
import fs from 'node:fs';
import path from 'node:path';
import { Marked } from 'marked';
import footnote from 'marked-footnote';
import GithubSlugger from 'github-slugger';
import YAML from 'yaml';

export const ROOT = path.resolve(process.env.SITE_ROOT || process.cwd());
export const PAGES_DIR = path.join(ROOT, 'content', 'pages');
export const FILES_DIR = path.join(ROOT, 'public', 'files');

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugify = (title) =>
  title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

export const pageUrl = (slug) => (slug === 'index' ? '/' : `/${slug}/`);
export const pageFile = (slug) => {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid page name: ${slug}`);
  return path.join(PAGES_DIR, `${slug}.md`);
};

/** Split "---\nyaml\n---\nbody" into { data, body }. Throws on invalid YAML. */
export function parsePage(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { data: {}, body: text };
  const data = YAML.parse(m[1]) ?? {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new Error('Front matter must be a YAML mapping');
  return { data, body: m[2] };
}

/** All pages on disk: [{ slug, title, data, body }]. */
export function listPages() {
  if (!fs.existsSync(PAGES_DIR)) return [];
  return fs
    .readdirSync(PAGES_DIR)
    .filter((f) => f.endsWith('.md') && SLUG_RE.test(f.slice(0, -3)))
    .map((f) => {
      const slug = f.slice(0, -3);
      const { data, body } = parsePage(fs.readFileSync(path.join(PAGES_DIR, f), 'utf8'));
      return { slug, title: data.title ?? slug, data, body };
    })
    .sort((a, b) => (a.slug === 'index' ? -1 : b.slug === 'index' ? 1 : a.title.localeCompare(b.title)));
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export { escapeHtml };

/** Resolve a wikilink target ("Lorenzo Borghi", "bits2bites", "Main Page") to { slug, exists }. */
function resolveTarget(target, pages) {
  const t = target.trim();
  const byTitle = pages.find((p) => p.title.toLowerCase() === t.toLowerCase());
  if (byTitle) return { slug: byTitle.slug, exists: true };
  if (/^main page$/i.test(t)) return { slug: 'index', exists: true };
  const slug = slugify(t);
  return { slug, exists: pages.some((p) => p.slug === slug) };
}

function makeMarked(pages, headings) {
  const marked = new Marked({ gfm: true });
  marked.use(footnote({ description: 'References', refMarkers: false }));
  const slugger = new GithubSlugger();
  marked.use({
    extensions: [
      {
        name: 'wikilink',
        level: 'inline',
        start: (src) => src.indexOf('[['),
        tokenizer(src) {
          const m = /^\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/.exec(src);
          if (m) return { type: 'wikilink', raw: m[0], target: m[1], label: m[2] ?? m[1] };
        },
        renderer(tok) {
          const { slug, exists } = resolveTarget(tok.target, pages);
          const label = escapeHtml(tok.label.trim());
          if (!slug) return label;
          return exists
            ? `<a href="${pageUrl(slug)}">${label}</a>`
            : `<a class="new" href="/edit/${slug}/" title="${escapeHtml(tok.target.trim())} (page does not exist)">${label}</a>`;
        },
      },
      {
        // {{viewer:cbct|Caption with *Markdown*}} on its own line: a small 3D viewer floated left.
        name: 'viewer',
        level: 'block',
        start: (src) => src.match(/^\{\{viewer:/m)?.index,
        tokenizer(src) {
          const m = /^\{\{viewer:([a-z0-9-]+)(?:\|([^}\n]*))?\}\}[ \t]*(?:\n|$)/.exec(src);
          if (m) return { type: 'viewer', raw: m[0], name: m[1], tokens: this.lexer.inlineTokens(m[2] ?? '') };
        },
        renderer(tok) {
          return viewerHtml(tok.name, this.parser.parseInline(tok.tokens));
        },
      },
    ],
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        const text = html.replace(/<[^>]+>/g, '');
        const id = slugger.slug(text);
        if (depth === 2 || depth === 3) headings.push({ depth, id, text });
        return `<h${depth} id="${id}">${html}</h${depth}>\n`;
      },
    },
  });
  return marked;
}

const VIEWER_GROUPS = [
  ['jaws', 'Jaws', '#e6d8bd', true],
  ['teeth', 'Teeth', '#f7f4ec', true],
  ['pulp', 'Pulp', '#d9534f', true],
  ['canals', 'Nerve canals', '#f2c94c', true],
  ['sinuses', 'Maxillary sinuses', '#6fa8dc', false],
  ['airway', 'Pharynx', '#76c7b7', false],
  ['restorations', 'Restorations', '#b0b7c3', true],
];

/** Markup for the 3D CBCT viewer (behaviour in src/scripts/cbct-viewer.ts, data in public/viewer/<name>/). */
export function viewerHtml(name, captionHtml = '') {
  return `<figure class="cbct" data-src="/viewer/${name}/">
<div class="cbct-stage">
<canvas class="cbct-canvas" aria-label="3D view of a cone-beam CT scan with segmented teeth, jaws and nerve canals. Drag to rotate."></canvas>
<div class="cbct-loading" role="status">Loading 3D model…</div>
<div class="cbct-tip" hidden></div>
<button type="button" class="cbct-expand" data-fullscreen title="Full screen with all controls" aria-label="Open full screen with all controls"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 5V1h4M11 1h4v4M15 11v4h-4M5 15H1v-4"/></svg></button>
<div class="cbct-panel">
<fieldset><legend>Structures</legend>
${VIEWER_GROUPS.map(([k, label, color, on]) => `<label data-group-row="${k}"><input type="checkbox" data-group="${k}"${on ? ' checked' : ''}><span class="sw" style="background:${color}"></span>${label}</label>`).join('\n')}
</fieldset>
<fieldset><legend>CBCT volume</legend>
<label><input type="checkbox" data-volume> Show scan</label>
<label class="range">Bone opacity <input type="range" data-jaw-opacity min="0" max="100" value="100"></label>
</fieldset>
<fieldset><legend>Cut</legend>
<select data-cut-axis aria-label="Cut direction"><option value="none">No cut</option><option value="axial">Axial (top–bottom)</option><option value="coronal">Coronal (front–back)</option><option value="sagittal">Sagittal (left–right)</option></select>
<input type="range" data-cut min="0" max="1000" value="500" aria-label="Cut position" disabled>
</fieldset>
<div class="cbct-buttons"><button type="button" data-reset>Reset view</button><button type="button" data-fullscreen>Exit full screen</button></div>
</div>
</div>
${captionHtml ? `<figcaption>${captionHtml}</figcaption>` : ''}
</figure>
`;
}

/** Render a page body to HTML. Returns { html, headings }. */
export function renderBody(body, pages = listPages()) {
  const headings = [];
  let html = makeMarked(pages, headings).parse(body ?? '');
  // Footnotes become the Wikipedia "References" section, placed before "External links".
  html = html.replace('<h2 id="footnote-label" class="sr-only">References</h2>', '<h2 id="references">References</h2>');
  const fnStart = html.indexOf('<section class="footnotes"');
  if (fnStart >= 0) {
    const section = html.slice(fnStart);
    let rest = html.slice(0, fnStart);
    const ext = rest.indexOf('<h2 id="external-links">');
    rest = ext >= 0 ? rest.slice(0, ext) + section + rest.slice(ext) : rest + section;
    html = rest;
    const extIdx = headings.findIndex((h) => h.id === 'external-links');
    const ref = { depth: 2, id: 'references', text: 'References' };
    if (extIdx >= 0) headings.splice(extIdx, 0, ref);
    else headings.push(ref);
  }
  return { html, headings };
}

/** Render a short inline Markdown string (infobox values, hatnotes). */
export function renderInline(md, pages = listPages()) {
  const headings = [];
  return makeMarked(pages, headings).parseInline(String(md ?? ''));
}

/** Age in whole years for a YYYY-MM-DD birth date. */
export function ageFrom(iso, now = new Date()) {
  const [y, m, d] = iso.split('-').map(Number);
  let a = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a--;
  return a;
}

/** Infobox value: inline Markdown plus the {{age:YYYY-MM-DD}} token. */
export function renderInfoboxValue(value, pages) {
  const withAge = String(value ?? '').replace(
    /\{\{age:(\d{4}-\d{2}-\d{2})\}\}/g,
    (_, iso) => `<span class="age" data-born="${iso}">(age ${ageFrom(iso)})</span>`,
  );
  return renderInline(withAge, pages);
}

export const bibtex = (p) =>
  `@inproceedings{${p.bibkey},\n  title     = {${p.title}},\n  author    = {${p.authors.join(' and ')}},\n  booktitle = {${p.venue}},\n  year      = {${p.year}}\n}`;

export const initials = (a) => {
  const [surname, names = ''] = a.split(', ');
  return names.split(/[\s-]+/).filter(Boolean).map((n) => n[0] + '.').join(' ') + ' ' + surname;
};

/** The page template shown when creating a page that does not exist yet. */
export const newPageTemplate = (title) =>
  `---\ntitle: ${title}\ndescription: \n---\n\n**${title}** is …\n\n## Section\n\nText with a link to [[Lorenzo Borghi]] and a reference.[^1]\n\n[^1]: Source of the claim.\n`;
