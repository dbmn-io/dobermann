/**
 * We always test text (issue #46): every visible piece of text under `selector` reads at 4.5:1 (WCAG AA)
 * against what is actually behind it, the backgrounds of its ancestors painted one over the other.
 *
 *   const poor = await poorText(page, 'dbmn-run-heading');
 *   expect(poor).toEqual([]);
 *
 * Returns one line per element that falls short: "<tag.class> “text” 3.12". Elements whose text is
 * only in their children are skipped (the children are measured instead).
 */
export const MIN_TEXT_CONTRAST = 4.5;

export function poorText(page, selector, min = MIN_TEXT_CONTRAST) {
    return page.evaluate(({ selector, min }) => {
        const parse = value => {
            let m = /rgba?\(([^)]+)\)/.exec(value);
            if (m) { const a = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: a[0], g: a[1], b: a[2], a: a[3] ?? 1 }; }
            m = /color\(srgb ([^)]+)\)/.exec(value);
            if (m) { const a = m[1].split(/[\s/]+/).filter(Boolean).map(Number); return { r: a[0] * 255, g: a[1] * 255, b: a[2] * 255, a: a[3] ?? 1 }; }
            return null;
        };
        const over = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
        const lum = c => { const f = x => { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
        const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
        const behind = el => {
            const chain = [];
            for (let e = el; e; e = e.parentElement) chain.push(parse(getComputedStyle(e).backgroundColor));
            let c = { r: 255, g: 255, b: 255, a: 1 };
            for (const layer of chain.reverse()) if (layer) c = over(layer, c);
            return c;
        };
        const out = [];
        for (const root of document.querySelectorAll(selector)) {
            for (const el of [root, ...root.querySelectorAll('*')]) {
                const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
                if (!own || !el.getClientRects().length) continue;
                const style = getComputedStyle(el);
                if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
                const bg = behind(el);
                const fg = parse(style.color);
                if (!fg) continue;
                const r = ratio(over(fg, bg), bg);
                if (r < min) out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')} “${el.textContent.trim().slice(0, 20)}” ${r.toFixed(2)}`);
            }
        }
        return out;
    }, { selector, min });
}
