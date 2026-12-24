export const THEOREMS = [
    'theorem', 'lemma', 'definition', 'conjecture', 'problem', 'proposition', 'remark',
    'claim', 'observation', 'example', 'notation', 'corollary'
];
const aliases = new Map(Object.entries({
    thm: 'theorem', lem: 'lemma', defn: 'definition', conj: 'conjecture',
    prop: 'proposition', cor: 'corollary', rem: 'remark'
}));
const blocks = new Set([...THEOREMS, 'proof', 'enumerate', 'itemize']);
const mathEnvs = new Set(['align', 'alignat', 'equation', 'gather', 'multline', 'flalign', 'eqnarray', 'CD']);
const fences = /^( {0,3})(`{3,}|~{3,})/;

function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isEscaped(source, index) {
    let slashCount = 0;
    for (let cursor = index - 1; cursor >= 0 && source[cursor] === '\\'; cursor -= 1) {
        slashCount += 1;
    }
    return slashCount % 2 === 1;
}

function countRun(source, index, character) {
    let cursor = index;
    while (source[cursor] === character) {
        cursor += 1;
    }
    return cursor - index;
}

function lineEnd(source, index) {
    const nextNewline = source.indexOf('\n', index);
    return nextNewline === -1 ? source.length : nextNewline;
}

function matchFenceStart(source, index) {
    if (index !== 0 && source[index - 1] !== '\n') {
        return null;
    }

    const line = source.slice(index, lineEnd(source, index));
    const match = line.match(fences);
    if (!match) {
        return null;
    }

    return {
        marker: match[2][0],
        length: match[2].length
    };
}

function findFenceEnd(source, index, fence) {
    let cursor = lineEnd(source, index);
    if (source[cursor] === '\n') {
        cursor += 1;
    }

    while (cursor < source.length) {
        const end = lineEnd(source, cursor);
        const line = source.slice(cursor, end);
        const closePattern = new RegExp(`^ {0,3}${escapeRegExp(fence.marker)}{${fence.length},}\\s*$`);
        if (closePattern.test(line)) {
            return source[end] === '\n' ? end + 1 : end;
        }
        cursor = source[end] === '\n' ? end + 1 : end;
    }

    return source.length;
}

function findInlineCodeEnd(source, index) {
    const length = countRun(source, index, '`');
    const token = '`'.repeat(length);
    const close = source.indexOf(token, index + length);
    return close === -1 ? index + length : close + length;
}

function findClose(text, start, delimiter) {
    const inline = delimiter === '$' || delimiter === '\\)';
    for (let i = start; i < text.length; i++) {
        if (inline && text[i] === '\n' && /^\n[ \t]*\n/.test(text.slice(i, i + 128))) break;
        if (!text.startsWith(delimiter, i) || isEscaped(text, i)) continue;
        if (delimiter === '$' && text[i + 1] === '$') break;
        if (delimiter === '$' && /\s/.test(text[i - 1])) continue;
        return i;
    }
    return -1;
}

function formula(text, i) {
    if (isEscaped(text, i)) return;
    if (text.startsWith('\\begin{', i)) {
        const match = /^\\begin\{(\w+)(\*?)\}/.exec(text.slice(i, i + 48));
        if (!match || !mathEnvs.has(match[1])) return;
        const end = '\\end{' + match[1] + match[2] + '}';
        return { open: match[0], end, env: match[1], numbered: !match[2] && match[1] !== 'CD' };
    }
    if (text.startsWith('$$', i)) return { open: '$$', end: '$$' };
    if (text.startsWith('\\[', i)) return { open: '\\[', end: '\\]' };
    if (text.startsWith('\\(', i)) return { open: '\\(', end: '\\)', inline: true };
    if (text[i] === '$' && !/\s/.test(text[i + 1] || ' ')) return { open: '$', end: '$', inline: true };
}

function issue(from, to, en, zh) {
    return { from, to, en, zh };
}

function optionalTitle(text, offset) {
    let i = offset;
    while (text[i] === ' ' || text[i] === '\t') i++;
    if (text[i] !== '[') return;
    const start = i + 1;
    let depth = 1;
    for (i = start; i < text.length && text[i] !== '\n'; i++) {
        if (isEscaped(text, i)) continue;
        if (text[i] === '[') depth++;
        if (text[i] === ']' && --depth === 0) return { title: text.slice(start, i), to: i + 1 };
    }
}

// Positions refer to the original editor document, never the expanded preamble.
function scan(text) {
    const tokens = [], errors = [];
    const command = /\\(?:(begin|end)\{([a-zA-Z]+\*?)\}|(label|ref|eqref)\{([^{}\n]*)\}|(item)\b)/y;
    for (let i = 0; i < text.length;) {
        const fence = matchFenceStart(text, i);
        if (fence || text[i] === '`') {
            const to = fence ? findFenceEnd(text, i, fence) : findInlineCodeEnd(text, i);
            tokens.push({ type: 'code', from: i, to });
            i = to;
            continue;
        }
        if (text[i] !== '$' && text[i] !== '\\') { i++; continue; }
        const math = formula(text, i);
        if (math) {
            const start = i + math.open.length;
            const close = findClose(text, start, math.end);
            if (close < 0) {
                errors.push(issue(i, start, 'Missing ' + math.end, '缺少 ' + math.end));
                i = start;
                continue;
            }
            const to = close + math.end.length;
            const raw = text.slice(i, to);
            const body = math.env ? raw : text.slice(start, close);
            tokens.push({ type: 'math', ...math, from: i, to, raw, body });
            i = to;
            continue;
        }
        command.lastIndex = i;
        const m = text[i] === '\\' && !isEscaped(text, i) && command.exec(text);
        if (!m) { i++; continue; }
        const type = m[1] || m[3] || m[5];
        const name = m[2]?.replace(/\*$/, '').toLowerCase();
        const env = aliases.get(name) || name;
        if (name && !blocks.has(env)) {
            if (type === 'end' && mathEnvs.has(m[2].replace(/\*$/, ''))) {
                errors.push(issue(i, command.lastIndex, 'Unexpected ' + m[0], '结束环境不匹配：' + m[0]));
            }
            i = command.lastIndex;
            continue;
        }
        let to = command.lastIndex, title = '';
        if (type === 'begin' || type === 'item') {
            const optional = optionalTitle(text, to);
            if (optional) ({ title, to } = optional);
        }
        tokens.push({ type, env, title, titleFrom: to - title.length - 1, name: m[2], label: m[4]?.trim(), from: i, to });
        i = to;
    }
    return { tokens, errors };
}

export function protectMath(text, preamble = '') {
    const placeholders = [];
    let output = '', last = 0;
    for (const t of inlineParts(text)) {
        output += text.slice(last, t.from) + '@@RQ_MATH_' + placeholders.length + '@@';
        placeholders.push(preamble ? (t.inline ? '\\(' : '\\[') + preamble + '\n' + t.body + (t.inline ? '\\)' : '\\]') : t.raw);
        last = t.to;
    }
    return { output: output + text.slice(last), placeholders };
}

let lastLens;
export function formulaAtCursor(text, cursor) {
    if (text !== lastLens?.text) lastLens = { text, formulas: scan(text).tokens.filter(t => t.type === 'math') };
    return lastLens.formulas.find(t => t.from <= cursor && cursor <= t.to)?.raw || '';
}

function parse(text) {
    const { tokens, errors } = scan(text);
    const root = { type: 'root', children: [], from: 0, to: text.length };
    const stack = [root];
    let last = 0;
    const append = (from, to) => {
        if (from < to) stack.at(-1).children.push({ type: 'text', value: text.slice(from, to), from, to });
    };
    for (const t of tokens) {
        append(last, t.from);
        last = t.to;
        const parent = stack.at(-1);
        if (t.type === 'begin') {
            if (stack.length > 48) { append(t.from, t.to); continue; }
            t.children = [];
            parent.children.push(t);
            stack.push(t);
        } else if (t.type === 'end') {
            if (t.name === parent.name) {
                parent.to = t.to;
                stack.pop();
            } else {
                errors.push(issue(t.from, t.to, 'Unexpected ' + t.name + ' end', '结束环境不匹配：' + t.name));
                append(t.from, t.to);
            }
        } else if (t.type === 'code' || (t.type === 'item' && !['enumerate', 'itemize'].includes(parent.env))) {
            append(t.from, t.to);
        } else {
            parent.children.push(t);
        }
    }
    append(last, text.length);
    for (const open of stack.slice(1)) {
        errors.push(issue(open.from, open.to, 'Missing \\end{' + open.name + '}', '缺少 \\end{' + open.name + '}'));
        open.to = text.length;
    }
    return { root, errors };
}

function cleanComments(tex) {
    return tex.replace(/\\.|%[^\n]*/g, token => token[0] === '%' ? '' : token);
}

// Only top-level AMS row breaks consume equation numbers, not rows inside matrices.
function rows(tex, multi) {
    const result = [];
    let depth = 0, last = 0;
    if (multi) {
        for (const m of tex.matchAll(/\\(?:begin\{|end\{|\\|.)/g)) {
            if (m[0] === '\\begin{') depth++;
            if (m[0] === '\\end{') depth--;
            if (m[0] === '\\\\' && depth === 0) {
                result.push(tex.slice(last, m.index));
                last = m.index + 2;
            }
        }
    }
    result.push(tex.slice(last));
    return result;
}

function equationRows(t) {
    const inner = t.env ? t.body.slice(t.open.length, -t.end.length) : t.body;
    const multi = ['align', 'alignat', 'flalign', 'gather', 'eqnarray'].includes(t.env);
    const parts = rows(cleanComments(inner), multi);
    if (parts.length > 1 && !parts.at(-1).trim()) parts.pop();
    return parts;
}

function indexDocument(doc, counts, global) {
    const { errors, labels, key } = doc;
    const register = (label, number, target, from, to) => {
        if (!label || number == null) return;
        const entry = { number, key, target, anchorId: target.anchorId };
        if (labels.has(label)) errors.push(issue(from, to, 'Duplicate label: ' + label, '重复标签：' + label));
        else labels.set(label, entry);
        global.set(label, global.has(label) ? null : entry);
    };
    let anchors = 0;
    const visit = (node, parent) => {
        if (node.type === 'begin') {
            node.anchorId = doc.id + '-' + ++anchors;
            if (THEOREMS.includes(node.env) && !node.name.endsWith('*')) {
                node.number = counts[node.env] = (counts[node.env] || 0) + 1;
            }
            for (const child of node.children) visit(child, node);
        } else if (node.type === 'math') {
            node.start = counts.equation;
            if (node.inline) return;
            node.anchorId = doc.id + '-' + ++anchors;
            for (const row of equationRows(node)) {
                const tag = row.match(/\\tag\*?\{([^{}]*)\}/)?.[1];
                const number = tag ?? (node.numbered && !/\\(?:nonumber|notag)\b/.test(row) ? ++counts.equation : null);
                for (const m of row.matchAll(/\\label\{([^{}]+)\}/g)) {
                    register(m[1].trim(), number, node, node.from, node.to);
                }
            }
        } else if (node.type === 'label' && parent) {
            register(node.label, parent.number, parent, node.from, node.to);
        }
    };
    for (const child of doc.root.children) visit(child);
}

export function createScope(item, prefix = 'rq', previous) {
    const docs = new Map(), global = new Map();
    const counts = { equation: 0 };
    const add = (key, source) => {
        const text = String(source || '').replace(/\r\n?/g, '\n');
        const old = previous?.docs.get(key);
        const begin = JSON.stringify(counts);
        if (old && old.text === text && old.begin === begin && old.id === prefix + '-' + docs.size) {
            docs.set(key, old);
            Object.assign(counts, old.after);
            for (const [label, entry] of old.labels) global.set(label, global.has(label) ? null : entry);
            return;
        }
        const doc = { ...parse(text), text, key, id: prefix + '-' + docs.size, labels: new Map(), begin };
        docs.set(key, doc);
        indexDocument(doc, counts, global);
        doc.after = { ...counts };
    };
    add(null, item.desc);
    for (const note of item.answers || []) add(note.id, note.text);
    const targets = new Map();
    for (const doc of docs.values()) {
        for (const entry of doc.labels.values()) targets.set(entry.anchorId, entry);
    }
    return { docs, global, targets };
}

export function resolveLabel(scope, doc, label) {
    return doc.labels.get(label) || scope.global.get(label);
}

export function prepareFormula(node, scope, doc, issues) {
    const tex = node.body.replace(/\\label\{[^{}]*\}/g, '')
        .replace(/\\(eqref|ref)\{([^{}]+)\}/g, (_, kind, label) => {
            const target = resolveLabel(scope, doc, label.trim());
            if (!target) issues.push(referenceIssue(node, label, target));
            const n = String(target?.number ?? '??').replace(/[\\{}%$#&_^~]/g, '');
            return '\\text{' + (kind === 'eqref' ? '(' + n + ')' : n) + '}';
        });
    return { raw: node.raw, tex, display: !node.inline, start: node.numbered ? node.start : 0,
        from: node.from, to: node.to };
}

export function referenceIssue(node, label, target) {
    return target === null
        ? issue(node.from, node.to, 'Ambiguous reference: ' + label, '引用不唯一：' + label)
        : issue(node.from, node.to, 'Unknown reference: ' + label, '未找到引用：' + label);
}

export function inlineParts(text) {
    const parts = [];
    for (const token of scan(text).tokens) {
        if (token.type === 'math') parts.push(token);
        if (token.title) {
            const offset = token.to - token.title.length - 1;
            for (const inner of scan(token.title).tokens) {
                if (inner.type === 'math') parts.push({ ...inner, from: inner.from + offset, to: inner.to + offset });
            }
        }
    }
    return parts;
}
