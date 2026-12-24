import { protectMath, THEOREMS } from './tex.js';

export const labels = {
    proof: ['Proof', '证明'], lemma: ['Lemma', '引理'], idea: ['Idea', '思路'],
    counterexample: ['Counterexample', '反例'], question: ['Question', '疑问'],
    solved: ['Solved', '已解决'], refuted: ['Refuted', '已否定'],
    blocked: ['Open obstacle', '当前难点'], next: ['Next step', '下一步']
};

export function noteLabel(note) {
    return note.title || note.text.trim().split('\n', 1)[0].replace(/^#+\s*/, '').slice(0, 72) || note.id;
}

export function replyDepth(note, byId) {
    let depth = 0;
    while (depth < 3 && byId.has(note.replyTo)) {
        note = byId.get(note.replyTo);
        depth++;
    }
    return depth;
}

export function insertReply(answers, note) {
    const parent = answers.findIndex(row => row.id === note.replyTo);
    if (parent === -1) return answers.push(note);
    const thread = new Set([note.replyTo]);
    let index = parent + 1;
    while (index < answers.length && thread.has(answers[index].replyTo)) {
        thread.add(answers[index++].id);
    }
    answers.splice(index, 0, note);
}

const key = value => value.trim().toLowerCase();
const unique = rows => rows.length === 1 ? rows[0] : null;

export function referenceText(item, note) {
    const address = encodeURIComponent(item.id) + (note ? '/' + encodeURIComponent(note.id) : '');
    const label = (note ? noteLabel(note) : item.title).replace(/[\r\n]+/g, ' ').replaceAll(']]', '] ]');
    return `[[id:${address}|${label}]]`;
}

export function resolveReference(raw, items, current) {
    const target = raw.trim();
    if (target.startsWith('id:')) {
        const [id, noteId] = target.slice(3).split('|', 1)[0].split('/');
        const item = items.find(entry => encodeURIComponent(entry.id) === id);
        const note = item?.answers.find(entry => encodeURIComponent(entry.id) === noteId);
        return item && (!noteId || note) ? { item, note } : null;
    }
    const exact = items.filter(item => key(item.title) === key(target));
    if (exact.length) return exact.length === 1 ? { item: exact[0] } : null;
    const split = target.indexOf('#');
    if (split < 0) return null;
    const item = split ? unique(items.filter(entry => key(entry.title) === key(target.slice(0, split)))) : current;
    const name = key(target.slice(split + 1));
    const note = item && name && unique(item.answers.filter(row => row.title && key(row.title) === name));
    return note ? { item, note } : null;
}

export function backlinks(items, itemId) {
    const results = [];
    for (const item of items) {
        const check = (text, note) => {
            if (!text.includes('[[')) return;
            const prose = protectMath(text, '').output.replace(/```[^]*?```|~~~[^]*?~~~|`[^`]*`/g, '');
            for (const match of prose.matchAll(/\[\[([^\n]+?)\]\]/g)) {
                if (resolveReference(match[1], items, item)?.item.id === itemId) {
                    results.push({ item, note });
                    break;
                }
            }
        };
        check(item.desc);
        for (const note of item.answers) check(note.text, note);
    }
    return results;
}

export function matchingNotes(item, term) {
    if (!term) return [];
    return (item.answers || []).filter(note =>
        [note.title, note.text, ...(labels[note.category] || []), ...(labels[note.stage] || [])]
            .some(value => value && value.toLowerCase().includes(term)));
}

function texText(text) {
    const specials = { '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' };
    return text.replace(/[\\^~%#&_{}$]/g, ch => specials[ch] || '\\' + ch);
}

function texBody(text) {
    const { output, placeholders } = protectMath(text, '');
    return output.split(/(@@RQ_MATH_\d+@@)/g).map(chunk => {
        const index = chunk.match(/^@@RQ_MATH_(\d+)@@$/)?.[1];
        if (index != null && placeholders[index]) return placeholders[index];
        return texText(chunk)
            .replace(/\\textbackslash\{\}(begin|end)\\\{([a-z]+)\\\}/g, (raw, action, env) =>
                THEOREMS.includes(env) || ['proof', 'enumerate', 'itemize'].includes(env) ? '\\' + action + '{' + env + '}' : raw)
            .replace(/\\textbackslash\{\}item\b/g, '\\item')
            .replace(/\\textbackslash\{\}(label|eqref|ref)\\\{([a-zA-Z0-9:.-]+)\\\}/g,
                (_, command, label) => '\\' + command + '{' + label + '}');
    }).join('');
}

export function exportSource(item, format, language = 'en') {
    const zh = language === 'zh';
    const tex = format === 'tex';
    const lines = [];
    if (tex) {
        const chinese = /[\u3400-\u9fff]/.test(JSON.stringify(item)) || zh;
        lines.push('% Compile with XeLaTeX. Review custom commands and Markdown before use.',
            `\\documentclass{${chinese ? 'ctexart' : 'article'}}`,
            '\\usepackage{amsmath,amssymb,amsthm}',
            ...THEOREMS.map(env =>
                `\\newtheorem{${env}}{${env[0].toUpperCase() + env.slice(1)}}`),
            item.preamble, '\\begin{document}', `\\section*{${texBody(item.title)}}`, texBody(item.desc));
    } else {
        lines.push('# ' + item.title);
        if (item.preamble) lines.push('```latex\n' + item.preamble + '\n```');
        lines.push(item.desc);
    }
    const byId = new Map(item.answers.map(note => [note.id, note]));
    item.answers.forEach((note, index) => {
        const parent = byId.get(note.replyTo);
        const title = note.title || (zh ? '笔记 ' : 'Note ') + (index + 1);
        const metadata = [note.category, note.stage].filter(Boolean).map(tag => labels[tag][Number(zh)]);
        if (parent) metadata.push((zh ? '回复 ' : 'Reply to ') + noteLabel(parent));
        const heading = [title, ...metadata].join(' · ');
        lines.push(tex ? `\\subsection*{${texBody(heading)}}` : '## ' + heading, tex ? texBody(note.text) : note.text);
    });
    if (tex) lines.push('\\end{document}');
    return lines.join('\n\n') + '\n';
}
