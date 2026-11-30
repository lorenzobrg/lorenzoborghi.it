// Borghipedia visual editor. Bundled to cms/static/editor.js with `npm run build:editor`.
// The page is edited as it looks on the site; nothing here asks the user for Markdown or YAML.
import { Editor, Node, Extension, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import { TableKit } from '@tiptap/extension-table';

const DATA = JSON.parse(document.getElementById('ve-data').textContent);
const page = DATA.page; // { slug, exists, title, data, body }
const data = structuredClone(page.data ?? {});
const $ = (sel, el = document) => el.querySelector(sel);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k);
  return el;
};
const slugify = (t) => String(t).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const pageHref = (slug) => (slug === 'index' ? '/' : `/${slug}/`);
let dirty = false;
const markDirty = () => (dirty = true);

// ------------------------------------------------------------------ dialogs
const dlg = document.getElementById('ve-dialog');
function openDialog(title, body, actions) {
  dlg.replaceChildren(
    h('form', { method: 'dialog', class: 've-dlg' },
      h('h2', {}, title),
      body,
      h('div', { class: 've-dlg-actions' }, ...actions.map(([label, fn, cls]) =>
        h('button', { type: label === 'Cancel' ? 'submit' : 'button', class: cls ?? '', onclick: fn ? (e) => { if (fn(e) !== false) dlg.close(); } : null }, label)),
        h('button', { type: 'submit', value: 'cancel' }, 'Cancel')),
    ),
  );
  dlg.showModal();
  dlg.querySelector('input, [contenteditable]')?.focus();
}

/** Link picker: a page on this site (or a new one) or a web address. Calls done(href) */
function pickLink(current, done, { allowRemove = false, onRemove } = {}) {
  const isExternal = /^(https?:|mailto:)/.test(current ?? '');
  const search = h('input', { type: 'search', placeholder: 'Search pages or type a new page title', value: !isExternal && current ? (DATA.pages.find((p) => pageHref(p.slug) === current)?.title ?? '') : '' });
  const list = h('ul', { class: 've-pagelist', role: 'listbox' });
  const url = h('input', { type: 'url', placeholder: 'https://…', value: isExternal ? current : '' });
  let chosen = null;
  const render = () => {
    const q = search.value.trim().toLowerCase();
    const matches = DATA.pages.filter((p) => !q || p.title.toLowerCase().includes(q));
    const items = matches.map((p) => h('li', {}, h('button', { type: 'button', onclick: () => { chosen = pageHref(p.slug); finish(); } }, p.title)));
    if (q && !DATA.pages.some((p) => p.title.toLowerCase() === q)) {
      const slug = slugify(search.value);
      if (slug) items.push(h('li', {}, h('button', { type: 'button', class: 'new', onclick: () => { chosen = `/${slug}/`; finish(); } }, `New page: “${search.value.trim()}” (red link until it is written)`)));
    }
    list.replaceChildren(...items);
  };
  const finish = () => { dlg.close(); done(chosen); };
  search.addEventListener('input', render);
  render();
  const actions = [['Use web address', () => { if (!url.value.trim()) return false; done(url.value.trim()); }, 'primary']];
  if (allowRemove) actions.push(['Remove link', () => onRemove?.(), 'danger']);
  openDialog('Link', h('div', {},
    h('label', {}, 'Page on Borghipedia'), search, list,
    h('label', {}, 'Or a web address'), url), actions);
}

/** A small rich-text field (bold, italic, links, line breaks) used for captions, notes and the card. */
function miniEditor(html, { placeholder = '', multiline = true, onInput } = {}) {
  const el = h('div', { class: 've-mini', contenteditable: 'true', 'data-placeholder': placeholder });
  el.innerHTML = html ?? '';
  el.addEventListener('input', () => { markDirty(); onInput?.(); });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (multiline) document.execCommand('insertLineBreak');
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkInMini(el); }
  });
  el.addEventListener('paste', (e) => {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  el.addEventListener('focus', () => (activeMini = el));
  return el;
}
let activeMini = null;
function linkInMini(el) {
  const sel = getSelection();
  if (!sel.rangeCount || !el.contains(sel.anchorNode)) return;
  const range = sel.getRangeAt(0).cloneRange();
  const a = sel.anchorNode.parentElement?.closest('a');
  pickLink(a?.getAttribute('href'), (href) => {
    if (!href) return;
    sel.removeAllRanges(); sel.addRange(range);
    if (range.collapsed && !a) document.execCommand('insertHTML', false, `<a href="${href}">${href}</a>`);
    else document.execCommand('createLink', false, href);
    markDirty();
  }, { allowRemove: !!a, onRemove: () => { sel.removeAllRanges(); sel.addRange(range); document.execCommand('unlink'); markDirty(); } });
}

// ------------------------------------------------------------------ custom nodes
// Reference: <sup data-ref="html"></sup>, shown as [n] in the editor.
const Reference = Node.create({
  name: 'reference', group: 'inline', inline: true, atom: true, selectable: true,
  addAttributes: () => ({ html: { default: '', parseHTML: (el) => el.getAttribute('data-ref') ?? '', renderHTML: (a) => ({ 'data-ref': a.html }) } }),
  parseHTML: () => [{ tag: 'sup[data-ref]' }],
  renderHTML: ({ HTMLAttributes }) => ['sup', HTMLAttributes],
  addNodeView: () => ({ node }) => {
    const dom = h('sup', { class: 've-ref', 'data-html': node.attrs.html, title: 'Reference: ' + Object.assign(document.createElement('div'), { innerHTML: node.attrs.html }).textContent });
    return { dom };
  },
});
// 3D viewer: <figure data-viewer="name"><figcaption>html</figcaption></figure>
const Viewer = Node.create({
  name: 'viewer', group: 'block', atom: true, selectable: true, draggable: true,
  addAttributes: () => ({
    name: { default: 'cbct', parseHTML: (el) => el.getAttribute('data-viewer'), renderHTML: () => ({}) },
    caption: { default: '', parseHTML: (el) => el.querySelector('figcaption')?.innerHTML ?? '', renderHTML: () => ({}) },
  }),
  parseHTML: () => [{ tag: 'figure[data-viewer]' }],
  renderHTML: ({ node }) => {
    const fig = document.createElement('figure');
    fig.setAttribute('data-viewer', node.attrs.name);
    const cap = document.createElement('figcaption');
    cap.innerHTML = node.attrs.caption;
    fig.append(cap);
    return { dom: fig };
  },
  addNodeView: () => ({ node }) => {
    const cap = h('figcaption');
    cap.innerHTML = node.attrs.caption || '<i>No caption</i>';
    const dom = h('figure', { class: 've-viewer', title: 'Click to edit the 3D viewer' },
      h('div', { class: 've-viewer-box' }, h('span', {}, '3D viewer'), h('small', {}, node.attrs.name)), cap);
    return { dom };
  },
});
// Paragraph style "hatnote" (the small italic note under headings).
const Hatnote = Extension.create({
  name: 'hatnote',
  addGlobalAttributes: () => [{ types: ['paragraph'], attributes: { class: {
    default: null,
    parseHTML: (el) => (el.classList.contains('hatnote') ? 'hatnote' : null),
    renderHTML: (a) => (a.class ? { class: a.class } : {}),
  } } }],
});

// ------------------------------------------------------------------ the article editor
const editor = new Editor({
  element: $('#ve-body'),
  extensions: [
    StarterKit.configure({ heading: { levels: [2, 3] }, codeBlock: false, code: false, link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: null, target: null } } }),
    Image.configure({ inline: false }),
    TableKit.configure({ table: { resizable: false } }),
    Reference, Viewer, Hatnote,
  ],
  content: page.body,
  editorProps: {
    attributes: { class: 've-prose', 'aria-label': 'Article text' },
    handleClickOn: (view, pos, node) => {
      if (node.type.name === 'reference') { editReference(pos, node); return true; }
      if (node.type.name === 'viewer') { editViewer(pos, node); return true; }
      return false;
    },
  },
  onUpdate: markDirty,
  onSelectionUpdate: () => updateToolbar(),
  onTransaction: () => { updateToolbar(); numberRefs(); },
});

/** Number references like the published page: the same source keeps the same number. */
function numberRefs() {
  const seen = new Map();
  for (const el of document.querySelectorAll('#ve-body .ve-ref')) {
    const k = el.dataset.html;
    if (!seen.has(k)) seen.set(k, seen.size + 1);
    el.dataset.n = seen.get(k);
  }
}

function editReference(pos, node) {
  const text = miniEditor(node?.attrs.html ?? '', { placeholder: 'Author, A. (2026). “Title”. Journal.', multiline: false });
  openDialog(node ? 'Edit reference' : 'Add reference', h('div', {},
    h('p', { class: 've-hint' }, 'Write the source as it should appear under References. Select text and press Ctrl+K (or the button) to add a link.'),
    text, h('button', { type: 'button', onclick: () => linkInMini(text) }, 'Link selected text')),
  [[node ? 'Save' : 'Insert', () => {
    const html = text.innerHTML.trim();
    if (!html) return false;
    if (node) editor.chain().focus().command(({ tr }) => { tr.setNodeMarkup(pos, undefined, { html }); return true; }).run();
    else editor.chain().focus().insertContent({ type: 'reference', attrs: { html } }).run();
  }, 'primary'], ...(node ? [['Remove', () => editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run(), 'danger']] : [])]);
}

function editViewer(pos, node) {
  const select = h('select', {}, ...DATA.viewers.map((v) => h('option', { value: v, selected: node?.attrs.name === v }, v)));
  const cap = miniEditor(node?.attrs.caption ?? '', { placeholder: 'Caption', multiline: false });
  openDialog(node ? '3D viewer' : 'Insert 3D viewer', h('div', {}, h('label', {}, 'Scan'), select, h('label', {}, 'Caption'), cap),
    [[node ? 'Save' : 'Insert', () => {
      const attrs = { name: select.value, caption: cap.innerHTML.trim() };
      if (node) editor.chain().focus().command(({ tr }) => { tr.setNodeMarkup(pos, undefined, attrs); return true; }).run();
      else editor.chain().focus().insertContent({ type: 'viewer', attrs }).run();
    }, 'primary'], ...(node ? [['Remove', () => editor.chain().focus().deleteRange({ from: pos, to: pos + 1 }).run(), 'danger']] : [])]);
}

/** Image picker: uploaded images, or upload a new one. done({src, alt}) */
function pickImage(done, current = {}) {
  const alt = h('input', { type: 'text', placeholder: 'Describe the image for people who cannot see it', value: current.alt ?? '' });
  const grid = h('div', { class: 've-images' });
  const renderGrid = () => grid.replaceChildren(...DATA.files.filter((f) => /\.(png|jpe?g|webp|gif|avif)$/i.test(f)).map((f) =>
    h('button', { type: 'button', class: current.src === `/files/${f}` ? 'on' : '', onclick: () => { dlg.close(); done({ src: `/files/${f}`, alt: alt.value.trim() }); } },
      h('img', { src: `/files/${f}`, alt: '', loading: 'lazy' }), h('span', {}, f))));
  renderGrid();
  const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif' });
  const status = h('span', { class: 've-hint' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    status.textContent = 'Uploading…';
    const fd = new FormData();
    fd.append('file', file.files[0]);
    const res = await fetch('/upload/', { method: 'POST', body: fd, headers: { Accept: 'application/json' } });
    const out = await res.json().catch(() => ({ error: 'Upload failed.' }));
    if (!res.ok) { status.textContent = out.error; return; }
    DATA.files.push(out.name);
    dlg.close();
    done({ src: out.url, alt: alt.value.trim() });
  });
  openDialog('Image', h('div', {}, h('label', {}, 'Alternative text'), alt, h('label', {}, 'Choose an uploaded image'), grid,
    h('label', {}, 'Or upload a new one'), file, status), []);
}

// ------------------------------------------------------------------ toolbar
const tb = $('#ve-toolbar');
const btn = (label, title, run, isActive, opts = {}) => {
  const b = h('button', { type: 'button', title, 'aria-label': title, class: opts.cls ?? '', onmousedown: (e) => e.preventDefault(), onclick: run }, label);
  b._active = isActive;
  b._enabled = opts.enabled;
  return b;
};
const styleSel = h('select', { title: 'Paragraph style', 'aria-label': 'Paragraph style', onchange: (e) => {
  const v = e.target.value, c = editor.chain().focus();
  if (v === 'p') c.setParagraph().updateAttributes('paragraph', { class: null }).run();
  else if (v === 'note') c.setParagraph().updateAttributes('paragraph', { class: 'hatnote' }).run();
  else c.setHeading({ level: Number(v) }).run();
} }, h('option', { value: 'p' }, 'Paragraph'), h('option', { value: '2' }, 'Section heading'), h('option', { value: '3' }, 'Sub-heading'), h('option', { value: 'note' }, 'Note (italic, indented)'));
const tableTools = [
  btn('+ Row', 'Add row below', () => editor.chain().focus().addRowAfter().run()),
  btn('+ Col', 'Add column to the right', () => editor.chain().focus().addColumnAfter().run()),
  btn('− Row', 'Delete row', () => editor.chain().focus().deleteRow().run()),
  btn('− Col', 'Delete column', () => editor.chain().focus().deleteColumn().run()),
  btn('✕ Table', 'Delete table', () => editor.chain().focus().deleteTable().run(), null, { cls: 'danger' }),
];
const tableGroup = h('span', { class: 've-group ve-table-tools' }, ...tableTools);
const buttons = [
  btn('B', 'Bold (Ctrl+B)', () => editor.chain().focus().toggleBold().run(), () => editor.isActive('bold'), { cls: 'b' }),
  btn('I', 'Italic (Ctrl+I)', () => editor.chain().focus().toggleItalic().run(), () => editor.isActive('italic'), { cls: 'i' }),
  btn('🔗', 'Link (Ctrl+K)', () => linkInEditor(), () => editor.isActive('link')),
  btn('• List', 'Bulleted list', () => editor.chain().focus().toggleBulletList().run(), () => editor.isActive('bulletList')),
  btn('1. List', 'Numbered list', () => editor.chain().focus().toggleOrderedList().run(), () => editor.isActive('orderedList')),
  btn('❝ Quote', 'Quotation', () => editor.chain().focus().toggleBlockquote().run(), () => editor.isActive('blockquote')),
  btn('[1] Cite', 'Add a reference', () => editReference(null, null)),
  btn('🖼 Image', 'Insert image', () => pickImage(({ src, alt }) => editor.chain().focus().setImage({ src, alt }).run())),
  btn('▦ Table', 'Insert table', () => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
  ...(DATA.viewers.length ? [btn('🧊 3D', 'Insert 3D viewer', () => editViewer(null, null))] : []),
];
const undo = btn('↶', 'Undo (Ctrl+Z)', () => editor.chain().focus().undo().run(), null, { enabled: () => editor.can().undo() });
const redo = btn('↷', 'Redo (Ctrl+Shift+Z)', () => editor.chain().focus().redo().run(), null, { enabled: () => editor.can().redo() });
tb.append(h('span', { class: 've-group' }, styleSel), h('span', { class: 've-group' }, ...buttons), tableGroup, h('span', { class: 've-group ve-right' }, undo, redo));

function updateToolbar() {
  for (const b of [...buttons, undo, redo]) {
    if (b._active) b.setAttribute('aria-pressed', String(!!b._active()));
    if (b._enabled) b.disabled = !b._enabled();
  }
  styleSel.value = editor.isActive('heading', { level: 2 }) ? '2' : editor.isActive('heading', { level: 3 }) ? '3' : editor.isActive('paragraph', { class: 'hatnote' }) ? 'note' : 'p';
  tableGroup.hidden = !editor.isActive('table');
}
updateToolbar();
numberRefs();

function linkInEditor() {
  const current = editor.getAttributes('link').href;
  pickLink(current, (href) => {
    if (!href) return;
    const { empty } = editor.state.selection;
    if (empty && !current) editor.chain().focus().insertContent({ type: 'text', text: DATA.pages.find((p) => pageHref(p.slug) === href)?.title ?? href, marks: [{ type: 'link', attrs: { href } }] }).run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  }, { allowRemove: !!current, onRemove: () => editor.chain().focus().extendMarkRange('link').unsetLink().run() });
}
editor.view.dom.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); linkInEditor(); } });

// ------------------------------------------------------------------ title, hatnote, card
const title = $('#ve-title');
title.value = page.title;
title.addEventListener('input', markDirty);

const hatnote = miniEditor(data.hatnote ?? '', { placeholder: 'Add a note at the top (optional), e.g. “Not to be confused with…”', multiline: false });
hatnote.classList.add('hatnote', 've-hatnote');
$('#ve-hatnote-slot').replaceWith(hatnote);

const cardSlot = $('#ve-card-slot');
function renderCard() {
  cardSlot.replaceChildren();
  if (data.paper) {
    cardSlot.append(h('aside', { class: 'infobox ve-card ve-card-auto' },
      h('p', { class: 'ib-title' }, h('i', {}, title.value)),
      h('p', { class: 've-hint' }, 'This card is built from the paper details in “Page settings” below.')));
    return;
  }
  if (!data.infobox) {
    cardSlot.append(h('button', { type: 'button', class: 've-add-card', onclick: () => { data.infobox = { title: title.value, rows: [['Born', '']] }; markDirty(); renderCard(); } }, '+ Add a card (infobox)'));
    return;
  }
  const ib = data.infobox;
  ib.rows ??= [];
  const ibTitle = h('input', { class: 'ib-title ve-ib-title', value: ib.title ?? '', placeholder: 'Card title', oninput: (e) => { ib.title = e.target.value; markDirty(); } });
  const img = ib.image
    ? h('figure', { class: 'ib-image' }, h('img', { src: ib.image, alt: ib.alt ?? '' }),
        h('div', { class: 've-row-tools' },
          h('button', { type: 'button', onclick: () => pickImage(({ src, alt }) => { ib.image = src; if (alt) ib.alt = alt; markDirty(); renderCard(); }, { src: ib.image, alt: ib.alt }) }, 'Change image'),
          h('button', { type: 'button', class: 'danger', onclick: () => { delete ib.image; delete ib.alt; delete ib.caption; markDirty(); renderCard(); } }, 'Remove')))
    : h('button', { type: 'button', class: 've-add-card', onclick: () => pickImage(({ src, alt }) => { ib.image = src; ib.alt = alt; markDirty(); renderCard(); }) }, '+ Add image');
  const caption = ib.image ? miniEditor(ib.caption ?? '', { placeholder: 'Caption', multiline: false, onInput: () => (ib.caption = caption.innerHTML) }) : null;
  caption?.classList.add('ve-caption');

  const move = (i, d) => { const j = i + d; if (j < 0 || j >= ib.rows.length) return; [ib.rows[i], ib.rows[j]] = [ib.rows[j], ib.rows[i]]; markDirty(); renderCard(); };
  const tools = (i) => h('span', { class: 've-row-tools' },
    h('button', { type: 'button', title: 'Move up', onclick: () => move(i, -1) }, '↑'),
    h('button', { type: 'button', title: 'Move down', onclick: () => move(i, 1) }, '↓'),
    h('button', { type: 'button', title: 'Remove row', class: 'danger', onclick: () => { ib.rows.splice(i, 1); markDirty(); renderCard(); } }, '✕'));
  const rows = ib.rows.map((r, i) => {
    if (!Array.isArray(r)) {
      return h('tr', {}, h('td', { colspan: '2', class: 'ib-head' },
        h('input', { value: r.section ?? '', placeholder: 'Section', oninput: (e) => { r.section = e.target.value; markDirty(); } }), tools(i)));
    }
    const value = miniEditor(r[1] ?? '', { placeholder: 'Value', onInput: () => (r[1] = value.innerHTML) });
    return h('tr', {},
      h('th', { scope: 'row' }, h('input', { value: r[0] ?? '', placeholder: 'Label', oninput: (e) => { r[0] = e.target.value; markDirty(); } })),
      h('td', {}, value, tools(i)));
  });
  cardSlot.append(h('aside', { class: 'infobox ve-card' }, ibTitle, img, caption,
    h('table', {}, h('tbody', {}, ...rows)),
    h('div', { class: 've-card-add' },
      h('button', { type: 'button', onclick: () => { ib.rows.push(['', '']); markDirty(); renderCard(); } }, '+ Row'),
      h('button', { type: 'button', onclick: () => { ib.rows.push({ section: '' }); markDirty(); renderCard(); } }, '+ Section'),
      h('button', { type: 'button', class: 'danger', onclick: () => { if (confirm('Remove the whole card?')) { delete data.infobox; markDirty(); renderCard(); } } }, 'Remove card'))));
}
renderCard();
title.addEventListener('input', () => { if (data.paper) cardSlot.querySelector('.ib-title i').textContent = title.value; });

// ------------------------------------------------------------------ page settings
const settings = $('#ve-settings');
const field = (label, input, hint) => h('div', { class: 've-field' }, h('label', {}, label), input, hint ? h('span', { class: 've-hint' }, hint) : null);
const text = (key, obj = data, attrs = {}) => h('input', { type: 'text', value: obj[key] ?? '', ...attrs, oninput: (e) => { obj[key] = e.target.value; markDirty(); } });
const desc = h('textarea', { rows: '2', oninput: (e) => { data.description = e.target.value; markDirty(); } }, data.description ?? '');
const inMenu = h('input', { type: 'checkbox', checked: typeof data.menu === 'number', onchange: () => { if (inMenu.checked) data.menu = Number(menuPos.value) || 9; else delete data.menu; markDirty(); } });
const menuPos = h('input', { type: 'number', min: '0', max: '99', value: data.menu ?? '', style: 'width:5em', oninput: () => { if (inMenu.checked) data.menu = Number(menuPos.value) || 0; markDirty(); } });
const cats = h('input', { type: 'text', value: (data.categories ?? []).join(', '), oninput: (e) => { data.categories = e.target.value.split(',').map((s) => s.trim()).filter(Boolean); markDirty(); } });
settings.append(
  field('Search summary', desc, 'One or two sentences shown by search engines and link previews.'),
  field('Side menu', h('span', { class: 've-inline' }, h('label', { class: 've-check' }, inMenu, ' Show in the main menu, position'), menuPos)),
  field('Categories', cats, 'Separated by commas.'),
);
if (data.paper) {
  const p = data.paper;
  const authors = h('textarea', { rows: '4', oninput: (e) => { p.authors = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean); markDirty(); } }, (p.authors ?? []).join('\n'));
  const pdf = h('select', { onchange: (e) => { p.pdf = e.target.value; markDirty(); } },
    ...DATA.files.filter((f) => f.toLowerCase().endsWith('.pdf')).map((f) => h('option', { value: `/files/${f}`, selected: p.pdf === `/files/${f}` }, f)));
  const extra = h('textarea', { rows: '3', oninput: (e) => { p.infobox = e.target.value.split('\n').map((l) => l.split(':')).filter((x) => x.length > 1 && x[0].trim()).map(([k, ...v]) => [k.trim(), v.join(':').trim()]); markDirty(); } },
    (p.infobox ?? []).map(([k, v]) => `${k}: ${String(v).replace(/<[^>]+>/g, '')}`).join('\n'));
  settings.append(h('fieldset', { class: 've-paper' }, h('legend', {}, 'Paper details (used for the card, citation and Google Scholar)'),
    field('Full title', text('title', p)),
    field('Authors', authors, 'One per line, as “Surname, Name”.'),
    h('div', { class: 've-cols' }, field('Year', text('year', p, { type: 'number' })), field('Type', text('type', p))),
    field('Venue', text('venue', p)),
    field('Venue (short)', text('venueShort', p)),
    field('PDF', pdf, 'Upload new PDFs from “Upload file”.'),
    field('Dataset page', text('dataset', p, { type: 'url' })),
    field('Source code', text('code', p, { type: 'url' })),
    field('BibTeX key', text('bibkey', p)),
    field('Other card rows', extra, 'One per line, as “Label: value”.')));
}

// ------------------------------------------------------------------ saving
const form = $('#ve-form');
form.addEventListener('submit', (e) => {
  if (!title.value.trim()) { e.preventDefault(); title.focus(); return; }
  if (data.paper?.year) data.paper.year = Number(data.paper.year);
  const hat = hatnote.innerHTML.replace(/<br\s*\/?>$/, '').trim();
  if (hat) data.hatnote = hat; else delete data.hatnote;
  if (data.infobox) {
    if (!data.infobox.caption) delete data.infobox.caption;
    data.infobox.rows = data.infobox.rows.filter((r) => (Array.isArray(r) ? r[0]?.trim() : r.section?.trim()));
  }
  $('#ve-page').value = JSON.stringify({ title: title.value.trim(), data, body: editor.getHTML() });
  dirty = false;
});
window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); $('#ve-summary').focus(); }
});
