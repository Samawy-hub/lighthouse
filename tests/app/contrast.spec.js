import { test, expect } from '@playwright/test';
import { addLook, openView, VIEWS } from './data-long.js';

const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

/**
 * Everything on the page now that can't be seen well enough: text under 4.5:1, and under 3:1 the edge of a field or a switch,
 * an icon, and the parts of a chart. A button with words is known by its words, so its thin line is not measured.
 */
function findWeak() {
  const { see, worst, isSeen, place, variable, ratio, parse, over, root } = window.lhLook;
  const weak = new Map();
  const seen = new Map();
  /** The same thing in the same colours is measured twice at most. */
  const isKnown = (key) => {
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return seen.get(key) > 2;
  };
  const check = (what, el, need, pairs) => {
    const found = worst(pairs);
    if (found.ratio < need) weak.set(`${what} ${place(el)}`, `${what} ${place(el)}: ${found.ratio} of ${need}, ${found.colors}`);
  };
  const show = (el) => el.scrollIntoView({ block: 'center', inline: 'center' });

  const texts = document.createTreeWalker(root(), NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const el = node.parentElement;
    if (!node.data.trim() || el.closest('script,style,option,svg') || !isSeen(el)) continue;
    const { color } = getComputedStyle(el);
    if (isKnown(`${place(el)}|${color}|${place(el.parentElement ?? el)}|${el.closest('[class*=" "]')?.className}`)) continue;
    show(el);
    const range = document.createRange();
    range.selectNodeContents(node);
    check('text', el, 4.5, see(el, [color], { box: range.getClientRects()[0] ?? el.getBoundingClientRect() }));
  }

  for (const el of root().querySelectorAll('input,textarea,select')) {
    if (!isSeen(el) || isKnown(`${place(el)}|${el.getAttribute('aria-invalid')}`)) continue;
    show(el);
    const style = getComputedStyle(el);
    check('text', el, 4.5, see(el, [style.color]));
    if (el.placeholder) check('placeholder', el, 4.5, see(el, [getComputedStyle(el, '::placeholder').color]));
    check('edge', el, 3, see(el, [style.borderTopColor], { isOutside: true }));
  }

  // On a phone the switch is drawn smaller than the area that can be pressed.
  for (const el of root().querySelectorAll('.sw:not([aria-disabled=true])')) {
    if (!isSeen(el) || isKnown(`sw ${el.getAttribute('aria-checked')} ${place(el.parentElement)}`)) continue;
    show(el);
    const inner = getComputedStyle(el, '::before');
    const track = inner.content !== 'none' ? inner.backgroundColor : getComputedStyle(el).backgroundColor;
    check('edge', el, 3, see(el, [track], { isOutside: true }));
    check('knob', el, 3, [[parse(getComputedStyle(el, '::after').backgroundColor), parse(track)]]);
  }

  for (const el of root().querySelectorAll('svg.ic')) {
    if (!isSeen(el) || isKnown(`ic ${place(el.parentElement)} ${getComputedStyle(el).color}`)) continue;
    show(el);
    check('icon', el, 3, see(el, [getComputedStyle(el).color]));
  }

  /** The best of what draws a part (its fill or its edge) against what is around it. */
  const part = (el, colors, options) => {
    if (isKnown(`${place(el)}|${colors.join()}`)) return;
    show(el);
    const best = colors.map((color) => see(el, [color], options)).reduce((a, b) => (worst(b).ratio > worst(a).ratio ? b : a));
    check('chart', el, 3, best);
  };
  /** A bar drawn in one element: its colour against its track. */
  const bar = (el, colorName, partName) => {
    if (['', '0%'].includes(getComputedStyle(el).getPropertyValue(partName).trim())) return;
    const [color, track] = [variable(el, colorName), variable(el, '--tr')].map(parse);
    if (ratio(color, track) < 3) check('chart', el, 3, [[color.slice(0, 3), track.slice(0, 3)]]);
  };
  const each = (selector, run) => [...root().querySelectorAll(selector)].filter(isSeen).forEach((el) => run(el, getComputedStyle(el)));
  const outside = { isOutside: true };
  // In a timeline the track is what the parts are read against; the stripes on it are only a shade of it.
  each('.tl i, .tl s', (el, style) => {
    const track = parse(variable(el, '--tr')).slice(0, 3);
    const colors = [style.backgroundColor, /^(.*?\)|#\w+) /.exec(style.boxShadow)?.[1]].filter(Boolean);
    const best = colors.map((color) => [[over(parse(color), track), track]]).reduce((a, b) => (worst(b).ratio > worst(a).ratio ? b : a));
    check('chart', el, 3, best);
  });
  each('.bb i, .pb i, .dot', (el, style) => part(el, [style.backgroundColor], outside));
  each('.rn', (el) => bar(el, '--c', '--p'));
  each('.wb i, .dy i', (el) => bar(el, '--c', '--h'));
  each('.wkb i', (el, style) => part(el, [style.backgroundImage.match(/rgba?\([^()]*\)|color\([^()]*\)/)[0]], outside)); // its top
  each('.ch path[stroke="#fff"]', (el) => part(el, ['#fff'], outside));
  each('.ch .nw', (el, style) => part(el, [el.matches('.l') ? style.borderRightColor : style.borderLeftColor], outside));
  each('.lb.w', (el, style) => part(el, [style.borderTopColor], outside));
  return [...weak.values()];
}

for (const size of SIZES) {
  test.describe(`Everything can be seen, ${size.width} wide`, () => {
    test.use({ viewport: size });
    for (const name of Object.keys(VIEWS)) {
      test(name, async ({ page }) => {
        test.fail(name === 'settings, someone not shown', 'A row of someone who is not shown is half faded in the approved design: for the owner to decide.');
        await openView(page, name);
        await addLook(page);
        for (const mode of ['dark', 'light']) {
          await page.evaluate((value) => { document.documentElement.dataset.mode = value; }, mode);
          // The change of colours is over at once, so that nothing is measured halfway.
          await page.evaluate(() => document.getAnimations().filter((one) => one instanceof CSSTransition).forEach((one) => one.finish()));
          expect.soft(await page.evaluate(findWeak), mode).toEqual([]);
        }
      });
    }
  });
}

test('the measure itself finds what is weak', async ({ page }) => {
  await openView(page, 'today');
  await page.addStyleTag({ content: '.hd p{color:#777!important}.sr input{border-color:#222!important}.ft{opacity:.4}' }).catch(() => {});
  await page.evaluate(() => {
    document.querySelectorAll('.hd p').forEach((el) => { el.style.color = '#555'; });
    document.querySelectorAll('.ft').forEach((el) => { el.style.opacity = '.4'; });
    document.querySelector('.sr input').style.borderColor = '#222';
  });
  await addLook(page);
  const weak = (await page.evaluate(findWeak)).join('\n');
  expect(weak).toMatch(/text .*hd.* p: /);
  expect(weak).toMatch(/text .*ft.*: /);
  expect(weak).toMatch(/edge .*input/);
});
