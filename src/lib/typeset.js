export const MATHJAX_UNAVAILABLE_EVENT = 'research-qa:mathjax-unavailable';
const cache = new Map();
// Keep lightweight diagnostics beyond the lifetime of the much larger DOM entries.
const checks = new Map();
const revisions = new WeakMap();
const previews = new WeakMap();
let engine, input, inputPreamble, queue = Promise.resolve();

function loadEngine() {
    if (engine) return engine;
    engine = new Promise((resolve, reject) => {
        const extensions = ['physics', 'mhchem', 'color', 'cancel', 'boldsymbol', 'amscd', 'mathtools'];
        window.MathJax = {
            loader: { load: [...extensions.map(name => '[tex]/' + name), 'ui/safe'] },
            tex: { packages: { '[+]': extensions }, tags: 'ams' },
            options: { enableMenu: false },
            chtml: { adaptiveCSS: false },
            startup: { typeset: false }
        };
        const script = document.createElement('script');
        script.id = 'MathJax-script';
        script.src = import.meta.env?.DEV ? './node_modules/mathjax/es5/tex-chtml.js' : './assets/mathjax/tex-chtml.js';
        script.onerror = reject;
        script.onload = () => {
            const m = window.MathJax;
            if (!m.startup?.promise) return reject(new Error('Missing MathJax'));
            m.startup.promise.then(() => {
                // Direct conversions do not install the CHTML glyph and font rules.
                document.head.append(m.chtmlStylesheet());
                resolve(m);
            }).catch(reject);
        };
        document.head.append(script);
    }).catch(() => {
        document.dispatchEvent(new CustomEvent(MATHJAX_UNAVAILABLE_EVENT));
        return null;
    });
    return engine;
}

export function mathStyles() {
    const style = document.getElementById('MJX-CHTML-styles');
    return style?.sheet ? Array.from(style.sheet.cssRules, rule => rule.cssText).join('\n') : '';
}

function formulaKey(f, preamble) {
    return JSON.stringify([f.tex, f.display, f.start, preamble]);
}

function readFormula(node) {
    return { tex: node.dataset.tex, display: node.classList.contains('math-display'), start: Number(node.dataset.start) };
}

function enqueue(work) {
    const task = queue.then(work);
    queue = task.catch(() => {});
    return task;
}

// A different preamble needs a clean TeX macro table; resetting tags alone does not clear definitions.
async function compile(m, formula, preamble) {
    const key = formulaKey(formula, preamble);
    if (cache.has(key)) {
        const hit = cache.get(key);
        cache.delete(key);
        cache.set(key, hit);
        return hit;
    }
    const { startup } = m;
    const doc = startup.document;
    if (!input || preamble !== inputPreamble) {
        input = startup.getInputJax();
        for (const jax of input) {
            jax.setAdaptor(startup.adaptor);
            jax.setMmlFactory(doc.mmlFactory);
            jax.initialize?.();
        }
        inputPreamble = preamble;
    }
    const original = doc.inputJax;
    doc.inputJax = input;
    const tex = preamble ? preamble + '\n' + formula.tex : formula.tex;
    try {
        input[0].reset(formula.start);
        const result = await m.tex2chtmlPromise(tex, { display: formula.display });
        // The outer source block owns the stable target. MathJax's IDs can collide across views.
        for (const n of result.querySelectorAll('[id^="mjx-eqn"]')) n.removeAttribute('id');
        result.removeAttribute('tabindex');
        const unknown = Array.from(result.querySelectorAll('mtext[mathcolor="red"]'))
            .find(el => /^\\[A-Za-z]+$/.test(el.textContent))?.textContent;
        const error = result.querySelector('mjx-merror')?.getAttribute('data-mjx-error');
        const entry = { result, error, unknown };
        if (tex.length < 12000) {
            checks.set(key, { error, unknown });
            if (checks.size > 4096) checks.delete(checks.keys().next().value);
        }
        if (tex.length < 12000 && result.getElementsByTagName('*').length < 1400) {
            cache.set(key, entry);
            if (cache.size > 400) cache.delete(cache.keys().next().value);
        }
        return entry;
    } catch (error) {
        return { error: error.message || 'MathJax error' };
    } finally {
        doc.inputJax = original;
        if (/\\(?:[egx]?def|(?:re)?newcommand|let|DeclareMathOperator)\b/.test(formula.tex)) input = null;
    }
}

function yieldMain() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

export async function typesetElement(host) {
    if (!host) return;
    const version = (revisions.get(host) || 0) + 1;
    revisions.set(host, version);
    const pending = host.querySelectorAll('.rq-math:not([data-typeset])');
    if (!pending.length) return;
    const current = () => revisions.get(host) === version && host.isConnected;
    const m = await loadEngine();
    if (!m || !current()) return;
    let since = performance.now();
    for (const node of pending) {
        if (!current()) return;
        if (!host.contains(node) || node.hasAttribute('data-typeset')) continue;
        const entry = await enqueue(() => compile(m, readFormula(node), node.dataset.preamble));
        if (!current()) return;
        if (entry.result) {
            node.replaceChildren(entry.result.cloneNode(true));
            if (node.closest('.rich-text, .note-title, #detail-title') && !node.closest('a, #composer-preview')) {
                node.title = document.documentElement.lang.startsWith('zh')
                    ? '点击放大，右键复制 LaTeX' : 'Click to enlarge. Right-click to copy LaTeX.';
            }
        }
        node.dataset.typeset = '';
        if (entry.error || entry.unknown) node.dataset.error = entry.error || entry.unknown;
        if (performance.now() - since > 14) {
            await yieldMain();
            since = performance.now();
        }
    }
}

export async function mathErrors(formulas, preamble, current) {
    if (!formulas.length) return [];
    const m = await loadEngine();
    if (!m) return [];
    const issues = [];
    let since = performance.now();
    for (const f of formulas) {
        if (!current()) return [];
        const { error, unknown } = checks.get(formulaKey(f, preamble)) ||
            await enqueue(() => compile(m, f, preamble));
        if (error || unknown) {
            const pos = unknown ? f.raw.indexOf(unknown) : -1;
            const from = pos < 0 ? f.from : f.from + pos;
            issues.push({ from, to: pos < 0 ? f.to : from + unknown.length,
                en: error || 'Unknown command: ' + unknown, zh: error || '未知命令：' + unknown });
        }
        if (performance.now() - since > 12) {
            await yieldMain();
            since = performance.now();
        }
    }
    return issues;
}

export function setRenderedHtml(element, rendered) {
    if (!element) return;
    revisions.set(element, (revisions.get(element) || 0) + 1);
    element.innerHTML = rendered.html || '';
}

// Compare untypeset blocks. Within a changed paragraph retain any matching formula DOM.
export function updatePreview(host, rendered) {
    const template = document.createElement('template');
    template.innerHTML = rendered.html;
    const old = previews.get(host) || new WeakMap();
    const blocks = new Map(), math = new Map();
    function put(map, key, node) {
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(node);
    }
    const key = el => formulaKey(readFormula(el), el.dataset.preamble);
    for (const child of host.children) put(blocks, old.get(child), child);
    for (const group of blocks.values()) group.reverse();
    const next = Array.from(template.content.children, el => {
        const html = el.outerHTML;
        const retained = blocks.get(html)?.pop();
        old.set(el, html);
        return retained || el;
    });
    for (const removed of blocks.values()) {
        for (const el of removed.reverse()) {
            if (el.matches('.rq-math')) put(math, key(el), el);
            for (const n of el.querySelectorAll('.rq-math')) put(math, key(n), n);
            el.remove();
        }
    }
    for (const group of math.values()) group.reverse();
    for (const el of next) {
        if (el.parentNode === host) continue;
        for (const node of el.querySelectorAll('.rq-math')) {
            const prev = math.get(key(node))?.pop();
            if (prev && prev.dataset.raw === node.dataset.raw && prev.id === node.id) node.replaceWith(prev);
        }
    }
    next.forEach((el, i) => {
        if (host.children[i] !== el) host.insertBefore(el, host.children[i] || null);
    });
    previews.set(host, old);
}
