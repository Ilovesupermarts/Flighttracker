// Line chart of the lowest final price at each check.
const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 190;
const M = { top: 16, right: 76, bottom: 26, left: 58 };

const el = (tag, attrs = {}, text) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
};

function niceTicks(min, max, count = 4) {
  const rough = (max - min || max || 1) / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const ticks = [];
  const first = Math.floor(min / step);
  for (let i = first; ; i += 1) {
    ticks.push(i * step);
    if (i * step >= max) return ticks;
  }
}

export function priceChart(points, { target, money, day }) {
  const box = document.createElement('div');
  box.className = 'chart';

  const draw = () => {
    const width = box.clientWidth;
    if (!width) return;
    const values = points.map((p) => p.value);
    if (target) values.push(target);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const pad = (high - low || high * 0.1) * 0.1;
    const ticks = niceTicks(Math.max(0, low - pad), high + pad);
    const [t0, t1] = [points[0].at, points[points.length - 1].at];
    const x = (t) => M.left + ((t - t0) / (t1 - t0 || 1)) * (width - M.left - M.right);
    const y = (v) =>
      M.top + (1 - (v - ticks[0]) / (ticks[ticks.length - 1] - ticks[0])) * (HEIGHT - M.top - M.bottom);

    const svg = el('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, height: HEIGHT, role: 'img', tabindex: 0 });
    const last = points[points.length - 1];
    svg.setAttribute(
      'aria-label',
      `Lowest price from ${day(t0)} to ${day(t1)}. Latest ${money(last.value)}. Use the arrow keys to read each check.`,
    );
    for (const tick of ticks) {
      svg.append(
        el('line', { x1: M.left, x2: width - M.right, y1: y(tick), y2: y(tick), stroke: 'var(--line)' }),
        el('text', { x: M.left - 8, y: y(tick) + 4, 'text-anchor': 'end' }, tick.toLocaleString()),
      );
    }
    svg.append(
      el('text', { x: M.left, y: HEIGHT - 6 }, day(t0)),
      el('text', { x: width - M.right, y: HEIGHT - 6, 'text-anchor': 'end' }, day(t1)),
    );
    if (target) {
      svg.append(
        el('line', { x1: M.left, x2: width - M.right, y1: y(target), y2: y(target), stroke: 'var(--ink-2)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }),
      );
    }
    svg.append(
      el('path', {
        d: points.map((p, i) => `${i ? 'L' : 'M'}${x(p.at)},${y(p.value)}`).join(''),
        fill: 'none', stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      }),
      el('circle', { cx: x(last.at), cy: y(last.value), r: 5, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2 }),
      el('text', { class: 'end', x: x(last.at) + 10, y: y(last.value) + 4 }, last.value.toLocaleString()),
    );
    // Drawn last with an outline, so the price line can't run through the words.
    if (target) svg.append(el('text', { class: 'over', x: M.left + 6, y: y(target) - 6 }, `Target ${money(target)}`));
    const hair = el('line', { y1: M.top, y2: HEIGHT - M.bottom, stroke: 'var(--control)', visibility: 'hidden' });
    const dot = el('circle', { r: 5, fill: 'var(--series)', stroke: 'var(--surface)', 'stroke-width': 2, visibility: 'hidden' });
    svg.append(hair, dot);

    const tip = document.createElement('div');
    tip.className = 'tip';
    tip.hidden = true;
    let index = points.length - 1;
    const show = (i) => {
      index = i;
      const p = points[i];
      const px = x(p.at);
      hair.setAttribute('x1', px);
      hair.setAttribute('x2', px);
      dot.setAttribute('cx', px);
      dot.setAttribute('cy', y(p.value));
      hair.setAttribute('visibility', 'visible');
      dot.setAttribute('visibility', 'visible');
      const strong = document.createElement('strong');
      strong.textContent = money(p.value);
      tip.replaceChildren(strong, `${day(p.at)}, ${p.seller}`);
      tip.hidden = false;
      const left = px + 12 + tip.offsetWidth > width ? px - 12 - tip.offsetWidth : px + 12;
      tip.style.left = `${Math.max(0, left)}px`;
    };
    const hide = () => {
      tip.hidden = true;
      hair.setAttribute('visibility', 'hidden');
      dot.setAttribute('visibility', 'hidden');
    };
    svg.addEventListener('pointermove', (e) => {
      const at = e.clientX - svg.getBoundingClientRect().left;
      let nearest = 0;
      points.forEach((p, i) => {
        if (Math.abs(x(p.at) - at) < Math.abs(x(points[nearest].at) - at)) nearest = i;
      });
      show(nearest);
    });
    svg.addEventListener('pointerleave', hide);
    svg.addEventListener('focus', () => show(index));
    svg.addEventListener('blur', hide);
    svg.addEventListener('keydown', (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
      if (!step) return;
      e.preventDefault();
      show(Math.min(points.length - 1, Math.max(0, index + step)));
    });
    box.replaceChildren(svg, tip);
  };

  let drawn = 0;
  new ResizeObserver(() => {
    if (box.clientWidth === drawn) return;
    drawn = box.clientWidth;
    draw();
  }).observe(box);
  return box;
}
