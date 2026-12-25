// What an automatic check can find on one screen: text that is hard to see,
// things to press that are small or have no name, headings out of order. It
// does not replace somebody who uses a screen reader, a switch or ASL.

/** @param {import('playwright').Page} page @returns {Promise<string[]>} */
export async function audit(page) {
  const found = await page.evaluate(() => {
    /** @type {string[]} */
    const out = [];
    const rgb = (/** @type {string} */ s) => (s.match(/[\d.]+/g) ?? []).map(Number);
    const light = (/** @type {number[]} */ c) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const over = (/** @type {number[]} */ top, /** @type {number[]} */ under) => [0, 1, 2].map((i) => top[i] * (top[3] ?? 1) + under[i] * (1 - (top[3] ?? 1)));
    const ground = (/** @type {Element} */ el) => {
      const layers = [];
      for (let e = /** @type {Element | null} */ (el); e; e = e.parentElement) {
        const bg = rgb(getComputedStyle(e).backgroundColor);
        if ((bg[3] ?? 1) > 0) layers.push(bg);
        if ((bg[3] ?? 1) === 1) break;
      }
      return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255]);
    };
    const contrast = (/** @type {Element} */ el, /** @type {string} */ part = '') => {
      const bg = ground(el);
      const [a, b] = [light(over(rgb(getComputedStyle(el, part).color), bg)), light(bg)].sort((x, y) => y - x);
      return (a + 0.05) / (b + 0.05);
    };
    const shown = (/** @type {Element} */ el) => el.getBoundingClientRect().width > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const what = (/** @type {Element} */ el) => `${el.tagName.toLowerCase()}${el.id && `#${el.id}`} “${(el.textContent ?? '').trim().slice(0, 30)}”`;

    for (const el of document.querySelectorAll('body *')) {
      if (['SCRIPT', 'STYLE'].includes(el.tagName) || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) || !shown(el)) continue;
      const { fontSize, fontWeight } = getComputedStyle(el);
      const size = parseFloat(fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700) ? 3 : 4.5;
      if (contrast(el) < need) out.push(`contrast ${contrast(el).toFixed(2)}: ${what(el)}`);
    }
    for (const el of document.querySelectorAll('input[placeholder], textarea[placeholder]')) if (shown(el) && contrast(el, '::placeholder') < 4.5) out.push(`contrast of the grey words: ${what(el)}`);
    for (const el of document.querySelectorAll('a[href], button, input, textarea')) {
      const { width, height } = (el.matches('[type=checkbox], [type=radio]') ? el.closest('label') ?? el : el).getBoundingClientRect();
      if (shown(el) && getComputedStyle(el).display !== 'inline' && (width < 24 || height < 24)) out.push(`too small to press: ${what(el)}`);
    }
    const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
    out.push(...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `twice: #${id}`));
    for (const name of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) {
      for (const el of document.querySelectorAll(`[${name}]`)) out.push(...(el.getAttribute(name) ?? '').split(/\s+/).filter((id) => id && !document.getElementById(id)).map((id) => `${name} points at nothing: ${id}`));
    }
    const heads = [...document.querySelectorAll('h1, h2, h3, h4')].filter(shown).map((h) => Number(h.tagName[1]));
    if (heads.filter((h) => h === 1).length !== 1) out.push(`${heads.filter((h) => h === 1).length} main headings`);
    heads.forEach((h, i) => { if (i && h > heads[i - 1] + 1) out.push(`a heading jumps from ${heads[i - 1]} to ${h}`); });
    for (const v of document.querySelectorAll('video')) if (shown(v) && !v.ariaLabel && !v.title && !v.getAttribute('aria-labelledby')) out.push(`a video without a name: ${what(v)}`);
    if (document.documentElement.scrollWidth > innerWidth) out.push(`the page is wider than the screen: ${document.documentElement.scrollWidth}`);
    return out;
  });
  const chrome = await page.context().newCDPSession(page);
  const { nodes } = await chrome.send('Accessibility.getFullAXTree');
  await chrome.detach();
  const press = ['button', 'link', 'textbox', 'checkbox', 'radio'];
  return [...found, ...nodes.filter((n) => !n.ignored && press.includes(String(n.role?.value)) && !String(n.name?.value ?? '').trim()).map((n) => `a ${n.role?.value} without a name`)];
}
