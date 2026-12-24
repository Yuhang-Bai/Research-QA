import test from 'node:test';
import assert from 'node:assert/strict';
import { createScope, renderDocument, renderInlineMath, renderPreviewDocument } from '../src/lib/renderer.js';
import { exportSource } from '../src/lib/research.js';

test('a named proposition with brackets and a nested list survives rendering and TeX export', () => {
    const desc = String.raw`\begin{proposition}[Intervals $[a,b]$]\label{prop:a}
\begin{itemize}
\item First
\item Second
\end{itemize}
\end{proposition}
See \ref{prop:a}.`;
    const result = renderDocument(desc);
    assert.match(result.html, /Proposition 1 \(Intervals/);
    assert.match(result.html, /data-raw="\$\[a,b\]\$"/);
    assert.match(result.html, /<ul><li>/);
    const tex = exportSource({ title: 'Test', desc, answers: [] }, 'tex');
    assert.ok(tex.includes(desc));
});

test('cached paragraphs and fresh rendering agree after inserting earlier math', () => {
    const paragraphs = new Map();
    renderDocument('First $x$.\n\nSecond $y$.', { paragraphs });
    const desc = 'First $x$ and $z$.\n\nSecond $y$.';
    assert.equal(renderDocument(desc, { paragraphs }).html, renderDocument(desc).html);
    assert.equal(paragraphs.size, 3);
});

test('multiline display closers, inline punctuation and subsequent Markdown stay separate', () => {
    for (const text of ['$$\na\n$$\n**between**\n$$b$$ **after**', '\\[\na\n\\]\n**between**\n\\[b\\] **after**']) {
        const { html, formulas } = renderDocument(text);
        assert.deepEqual(formulas.map(f => f.tex.trim()), ['a', 'b']);
        assert.match(html, /<strong>between<\/strong>/);
        assert.match(html, /<strong>after<\/strong>/);
    }
    assert.equal(renderDocument('one $x$ and $y$').formulas.length, 2);
    assert.equal(renderDocument('\\$5 then $a$').formulas[0].raw, '$a$');
    assert.equal(renderDocument('$unclosed\n\nText $x$').issues.length, 1);
});

test('code, ampersands and source-like placeholders are literal, never generated markup', () => {
    const code = '```tex\n\\begin{lemma}\n\\label{fake}\n$foo$\n\\end{lemma}\n```\n';
    const result = renderDocument(code + '`\\ref{real}`\n\\begin{lemma}\\label{real}\n$x<y$ @@RQ_MATH_0@@\n\\end{lemma}');
    assert.equal(result.references.has('fake'), false);
    assert.equal(result.references.get('real').number, 1);
    assert.equal(result.formulas.length, 1);
    assert.match(result.html, /<code>\\ref\{real\}<\/code>/);
    assert.match(result.html, /@@RQ_MATH_0@@/);
    assert.doesNotMatch(renderInlineMath('$x" onclick="alert(1)$'), / onclick="/);
    assert.doesNotMatch(renderDocument('\\begin{claim}[<img src=x>]\nX\n\\end{claim}').html, /<img/);
});

test('equations in proofs and named theorems have their own anchors and numbers', () => {
    const result = renderDocument(String.raw`\begin{theorem}[Bound $k$]\label{t}
\begin{equation}x=1\label{a}\end{equation}
\begin{proof}
\begin{equation}y=2\label{b}\end{equation}
\end{proof}
\end{theorem}
See \ref{t}, \eqref{a} and \eqref{b}.`);
    const { references, issues, html } = result;
    assert.deepEqual(issues, []);
    assert.equal(references.get('b').number, 2);
    assert.notEqual(references.get('a').anchorId, references.get('t').anchorId);
    assert.ok(html.includes('href="#' + references.get('b').anchorId + '"'));
    assert.match(html, /Theorem 1 \(Bound/);
    assert.match(html, /env-proof/);
    assert.ok(result.formulas.every(f => !f.tex.includes('\\label')));
});

test('a shared scope resolves forward references, nested arrays, unnumbered rows and tags', () => {
    const item = { desc: 'See \\eqref{b}.', answers: [
        { id: 'x', text: String.raw`\begin{align}
a&=\begin{matrix}1\\2\end{matrix}\label{a}\\
b&=3\notag\\
c&=4\tag{C}\label{c}
\end{align}` },
        { id: 'y', text: '\\begin{equation}x\\label{b}\\end{equation}' }
    ] };
    const before = structuredClone(item);
    const scope = createScope(item);
    assert.deepEqual(item, before);
    assert.equal(scope.global.get('a').number, 1);
    assert.equal(scope.global.get('c').number, 'C');
    assert.equal(scope.global.get('b').number, 2);
    assert.match(renderDocument(item.desc, { scope }).html, />\(2\)<\/a>/);
    assert.equal(renderDocument('', { scope, key: 'y' }).formulas[0].start, 1);
    const next = createScope({ ...item, desc: 'Other text' }, 'rq', scope);
    assert.equal(next.docs.get('x'), scope.docs.get('x'));
    assert.equal(next.docs.get('y'), scope.docs.get('y'));
});

test('duplicate labels in different notes resolve locally, not to the wrong note', () => {
    const text = '\\begin{lemma}\\label{a} X\\end{lemma}\nSee \\ref{a}.';
    const scope = createScope({ desc: '\\ref{a}', answers: [{ id: '1', text }, { id: '2', text }] });
    assert.match(renderDocument('', { scope }).issues[0].en, /Ambiguous/);
    assert.match(renderDocument('', { scope, key: '2' }).html, />2<\/a>/);
    assert.match(renderDocument('\\begin{proof} missing end').issues[0].en, /Missing/);
    assert.match(renderDocument('See \\ref{nope}').issues[0].en, /Unknown/);
});

test('collapsed previews preserve structure after an introduction and never split a formula', () => {
    const text = 'Intro\n\n1. a\n2. b\n\n\\begin{claim}[Test]\n\\begin{enumerate}\n\\item $x$\n\\item $y$\\end{enumerate}\n\\end{claim}';
    const { html } = renderPreviewDocument(text);
    assert.equal(html, renderDocument(text).html);
    assert.match(html, /env-claim/);
    assert.equal(html.match(/<li>/g).length, 4);
    assert.equal(renderPreviewDocument('Intro $a_{0123456789}$ after', { length: 10 }).formulas[0].raw, '$a_{0123456789}$');
});

test('editor offsets follow cached paragraphs, repeated math, theorem and item titles', () => {
    const paragraphs = new Map();
    const content = 'A $x$.\n\nB $x$.\n\n\\begin{theorem}[  Test $n$]\nBody $q$\n' +
        '\\begin{enumerate}\n\\item[$k$] foo $j$.\n\\end{enumerate}\n\\end{theorem}';
    for (const source of [content, 'Inserted\n\n' + content]) {
        const { sourceMap, blocks } = renderDocument(source, { paragraphs });
        assert.deepEqual(sourceMap.map(({ from, to }) => source.slice(from, to)), ['$x$', '$x$', '$n$', '$q$', '$k$', '$j$']);
        assert.equal(sourceMap[1].from, source.lastIndexOf('$x$'));
        assert.deepEqual(blocks.slice(-4), ['A $', 'B $', 'Body', ' foo'].map(s => source.indexOf(s)));
    }
});
