import { createScope, inlineParts, prepareFormula, referenceIssue, resolveLabel } from './tex.js';
export { createScope, formulaAtCursor, protectMath } from './tex.js';
export { MATHJAX_UNAVAILABLE_EVENT, typesetElement, setRenderedHtml, updatePreview, mathErrors, mathStyles } from './typeset.js';

import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';

const markdown = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true
}).use(taskLists, { enabled: true, label: true, labelAfter: true });

markdown.disable(['strikethrough']);

// Parse only in Markdown prose. Code spans and protected TeX stay literal.
markdown.inline.ruler.before('link', 'notebook_reference', (state, silent) => {
    if (state.linkLevel || !state.src.startsWith('[[', state.pos)) return false;
    const match = /^\[\[([^\n]+?)\]\]/.exec(state.src.slice(state.pos, state.posMax));
    if (!match) return false;
    if (!silent) {
        const token = state.push('notebook_reference', '', 0);
        token.content = match[1];
    }
    state.pos += match[0].length;
    return true;
});
markdown.renderer.rules.notebook_reference = (tokens, index) =>
    `<span class="notebook-reference">[[${escapeHtml(tokens[index].content)}]]</span>`;

function escapeHtml(text) {
    return String(text ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Only insert generated markup in prose tokens, never in link URLs or attributes.
markdown.inline.ruler.before('text', 'tex_slot', (state, silent) => {
    const { slot, fragments } = state.env;
    if (!slot || !state.src.startsWith(slot, state.pos)) return false;
    const end = state.src.indexOf('\ue001', state.pos + slot.length);
    if (end < 0) return false;
    const fragment = fragments[state.src.slice(state.pos + slot.length, end)];
    if (typeof fragment !== 'string') return false;
    if (!silent) state.push('tex_slot', '', 0).content = fragment;
    state.pos = end + 1;
    return true;
});
markdown.renderer.rules.tex_slot = (tokens, i) => tokens[i].content;

function mathHtml(formula, preamble, anchor) {
    const { display, start, tex, raw } = formula;
    const attr = anchor ? ' id="' + anchor + '"' : '';
    return '<span class="rq-math' + (display ? ' math-display' : '') + '"' + attr +
        ' data-tex="' + escapeHtml(tex) + '" data-start="' + start + '" data-raw="' + escapeHtml(raw) +
        '" data-preamble="' + escapeHtml(preamble) + '">' + escapeHtml(raw) + '</span>';
}

// Only split independent paragraphs. Lists, fences, tables and link definitions
// need the surrounding Markdown document to determine their meaning.
function renderProse(prose, env, cache, offsets, blocks) {
    function render(text, context) {
        const tokens = markdown.parse(text, context);
        const lines = tokens.filter(token => token.map && !token.hidden &&
            ['paragraph_open', 'heading_open', 'fence', 'code_block', 'list_item_open', 'table_open'].includes(token.type))
            .map(token => token.map[0]);
        return { html: markdown.renderer.render(tokens, markdown.options, context), lines };
    }
    function emit(result, line = 0) {
        for (const n of result.lines) blocks.push(offsets[line + n]);
        return result.html;
    }
    if (!cache || /^(?:[ \t]|#{1,6}\s|>|[-+*~`=\[]|\d+[.)]\s)|\|/m.test(prose)) {
        return emit(render(prose, env));
    }
    const marker = new RegExp(env.slot + '(\\d+)\ue001', 'g');
    let line = 0;
    return prose.split(/(\n{2,})/).map(paragraph => {
        const start = line;
        line += paragraph.split('\n').length - 1;
        if (!paragraph.trim()) return '';
        const fragments = [];
        const normalized = paragraph.replace(marker, (_, index) =>
            env.slot + (fragments.push(env.fragments[index]) - 1) + '\ue001');
        const key = JSON.stringify([normalized, fragments]);
        if (cache.has(key)) return emit(cache.get(key), start);
        const result = render(normalized, { slot: env.slot, fragments });
        if (key.length < 24000) {
            cache.set(key, result);
            if (cache.size > 512) cache.delete(cache.keys().next().value);
        }
        return emit(result, start);
    }).join('');
}

export function renderInlineMath(source, { preamble = '', scope, key = null, sourceMap, offset } = {}) {
    const text = String(source || '').trim();
    let html = '', last = 0;
    for (const node of inlineParts(text)) {
        if (sourceMap) sourceMap.push({ raw: node.raw, from: node.from + offset, to: node.to + offset });
        const formula = scope ? prepareFormula(node, scope, scope.docs.get(key), []) :
            { tex: node.body.replace(/\\label\{[^{}]*\}/g, ''), display: !node.inline, raw: node.raw };
        formula.start = 0;
        html += escapeHtml(text.slice(last, node.from)) + mathHtml(formula, preamble);
        last = node.to;
    }
    return html + escapeHtml(text.slice(last));
}

function renderTree(doc, scope, options) {
    const { preamble = '', length = Infinity } = options;
    const issues = doc.errors.slice(), formulas = [];
    let remaining = length, truncated = false;
    let slot = '@\ue000';
    while (doc.text.includes(slot)) slot += '\ue000';
    const blocks = [], sourceMap = [];
    const inline = node => renderInlineMath(node.title, { preamble, scope, key: doc.key, sourceMap,
        offset: node.titleFrom + node.title.length - node.title.trimStart().length });
    const reference = node => {
        const target = resolveLabel(scope, doc, node.label);
        if (!target) {
            issues.push(referenceIssue(node, node.label, target));
            return '<span class="latex-ref missing" title="' + escapeHtml(node.label) + '">??</span>';
        }
        const number = escapeHtml(target.number);
        const value = node.type === 'eqref' ? '(' + number + ')' : number;
        return '<a class="latex-ref" href="#' + target.anchorId + '" data-label="' +
            escapeHtml(node.label) + '">' + value + '</a>';
    };
    const environment = node => {
        const list = node.env === 'enumerate' || node.env === 'itemize';
        if (list) {
            const tag = node.env === 'enumerate' ? 'ol' : 'ul';
            let group = [], items = '', label = '';
            const flush = () => {
                const heading = label ? '<strong>' + inline(label) + '</strong> ' : '';
                const body = renderChildren(group);
                if (body || label) items += '<li>' + heading + body + '</li>';
                group = [];
            };
            for (const child of node.children) {
                if (child.type === 'item') { flush(); label = child.title ? child : null; }
                else group.push(child);
            }
            flush();
            return '<' + tag + (options.paragraphs ? ' class="tex-list"' : '') + '>' + items + '</' + tag + '>';
        }
        const name = node.env[0].toUpperCase() + node.env.slice(1);
        const title = name + (node.number ? ' ' + node.number : '') + (node.title ? ' (' + inline(node) + ')' : '');
        const end = node.env === 'proof' ? '<span class="proof-end">&#9633;</span>' : '';
        return '<section id="' + node.anchorId + '" class="env-block env-' + node.env +
            '"><span class="env-title">' + title + '.</span> ' + renderChildren(node.children) + end + '</section>';
    };
    function renderChildren(children) {
        let html = '', prose = '', fragments = [], offsets = [];
        const flush = () => {
            if (prose.trim()) html += renderProse(prose, { slot, fragments }, options.paragraphs, offsets, blocks);
            prose = '';
            fragments = [];
            offsets = [];
        };
        for (const node of children) {
            if (truncated) break;
            if (!offsets.length) offsets.push(node.from);
            if (node.type === 'text') {
                const value = node.value;
                for (let i = value.indexOf('\n'); i >= 0 && i < remaining; i = value.indexOf('\n', i + 1)) {
                    offsets.push(node.from + i + 1);
                }
                prose += value.slice(0, remaining);
                if (value.length > remaining) truncated = true;
                remaining = Math.max(0, remaining - value.length);
            } else if (node.type === 'begin') {
                flush();
                html += environment(node);
            } else if (node.type === 'math') {
                const formula = prepareFormula(node, scope, doc, issues);
                formulas.push(formula);
                sourceMap.push(formula);
                const snippet = mathHtml(formula, preamble, node.anchorId);
                if (!node.inline && !prose.slice(prose.lastIndexOf('\n') + 1).trim()) {
                    flush();
                    html += snippet;
                } else {
                    prose += slot + (fragments.push(snippet) - 1) + '\ue001';
                }
                remaining = Math.max(0, remaining - Math.min(48, node.raw.length));
                if (!remaining) truncated = true;
            } else if (node.type === 'eqref' || node.type === 'ref') {
                prose += slot + (fragments.push(reference(node)) - 1) + '\ue001';
            }
        }
        flush();
        return html;
    }
    let html = options.target ? renderChildren([options.target]) : renderChildren(doc.root.children);
    if (truncated) html += '<span class="excerpt-more">...</span>';
    return { html, issues, formulas, sourceMap, blocks, references: doc.labels };
}

export function renderDocument(source, options = {}) {
    const scope = options.scope || createScope({ desc: source }, options.prefix);
    return renderTree(scope.docs.get(options.key ?? null), scope, options);
}

export function renderPreviewDocument(source, options = {}) {
    if (!String(source || '').trim()) return { html: escapeHtml(options.emptyText || 'No content yet.') };
    return renderDocument(source, { length: 260, ...options });
}

export function renderExcerpt(source, options = {}) {
    return renderPreviewDocument(source, { length: 160, ...options });
}

export function toPlainExcerpt(source, length = 160) {
    const text = (source || '')
        .replace(/\\begin\{[^}]+\}/g, ' ')
        .replace(/\\end\{[^}]+\}/g, ' ')
        .replace(/\\[a-zA-Z]+\{([^}]*)\}/g, '$1')
        .replace(/[`*_>#~-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    if (!text) {
        return 'No content yet.';
    }

    return text.length > length ? `${text.slice(0, length).trim()}...` : text;
}
