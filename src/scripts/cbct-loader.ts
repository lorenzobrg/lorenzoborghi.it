// Defers the 3D viewer: its code (three.js) and its data (several MB) are fetched only when
// the figure comes near the viewport, so they never compete with the article for bandwidth.
const figs = document.querySelectorAll<HTMLElement>('.cbct[data-src]');
const io = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      io.unobserve(e.target);
      import('./cbct-viewer').then(({ start }) => start(e.target as HTMLElement));
    }
  },
  { rootMargin: '300px' },
);
figs.forEach((f) => io.observe(f));
