import test from 'node:test';
import assert from 'node:assert/strict';
import { formulaAtCursor, renderDocument } from '../src/lib/renderer.js';
import { backlinks, exportSource, insertReply, matchingNotes, referenceText, replyDepth, resolveReference } from '../src/lib/research.js';
import { noteFields, parseWorkspaceSnapshot, serializeWorkspaceSnapshot } from '../src/data/workspace.js';

const lemma = { id: 'l', title: 'Bound', text: 'Let $x>0$.', date: '2026-01-01', category: 'lemma', stage: 'solved' };
const question = { id: 'q', title: 'Equality', text: 'What if $x=1$?', date: '2026-01-02', category: 'question', stage: 'next', replyTo: 'l' };
const item = { id: 'a/1', title: 'Example', desc: 'See [[#Bound]].', preamble: '', answers: [lemma, question] };

test('portable backups retain structured note fields, including trash, without adding fields to legacy notes', () => {
    const legacy = { id: 'old', text: 'original $f(x)$', date: '2025' };
    const db = { items: [{ ...item, answers: [...item.answers, legacy] }],
        trash: [{ id: 'trash-q', type: 'note', parentId: item.id, data: question }] };
    const saved = parseWorkspaceSnapshot(JSON.parse(JSON.stringify(serializeWorkspaceSnapshot(db))));
    assert.deepEqual(saved.items[0].answers, db.items[0].answers);
    assert.deepEqual(saved.trash[0].data, question);
    assert.deepEqual(noteFields({ title: null, category: 'other', stage: 'unknown', replyTo: 0 }), { replyTo: '0' });
    assert.deepEqual(matchingNotes(item, '引理'), [lemma]);
});

test('nested replies follow their existing siblings and cap visual depth on malformed cycles', () => {
    const answers = [...item.answers, { id: 'other' }];
    insertReply(answers, { id: 'child', replyTo: 'q' });
    insertReply(answers, { id: 'sibling', replyTo: 'l' });
    assert.deepEqual(answers.map(n => n.id), ['l', 'q', 'child', 'sibling', 'other']);
    const cycle = { id: 'x', replyTo: 'x' };
    assert.equal(replyDepth(cycle, new Map([['x', cycle]])), 3);
});

test('typed references disambiguate titles, ignore code and math, and inserted IDs survive renames', () => {
    assert.equal(resolveReference('Example#Bound', [item], item).note.id, 'l');
    assert.equal(resolveReference('example', [item, { ...item, id: 'b' }], item), null);
    const raw = referenceText(item, lemma).slice(2, -2);
    const renamed = { ...item, title: 'Changed', answers: [{ ...lemma, title: 'New bound' }] };
    assert.equal(resolveReference(raw, [renamed], item).note.title, 'New bound');
    const prose = '`[[Example]]` $[[Example]]$ [[Example#Bound]] [[<script>]]';
    const rendered = renderDocument(prose).html;
    assert.equal(rendered.match(/class="notebook-reference"/g).length, 2);
    assert.ok(!rendered.includes('<script>'));
    assert.equal(backlinks([item, { ...renamed, id: 'b', desc: '`[[Example]]` $[[Example]]$' }], item.id).length, 1);
});

test('cursor lens respects delimiters, code fences and multi-line align', () => {
    const source = '`$code$` then $a+b$ and $$c^2$$';
    assert.equal(formulaAtCursor(source, 3), '');
    assert.equal(formulaAtCursor(source, 16), '$a+b$');
    assert.equal(formulaAtCursor(source, 27), '$$c^2$$');
    assert.equal(formulaAtCursor('```tex\n$x$\n```', 8), '');
    const align = '\\begin{align}\na&=b\n\\end{align}';
    assert.equal(formulaAtCursor(align, 14), align);
    assert.equal(formulaAtCursor('unfinished $x', 12), '');
});

test('export retains original Markdown and TeX math, escapes prose and omits sync metadata', () => {
    const problem = { ...item, desc: '50% & $a_i$\\n\n\\begin{lemma}\n$x>0$\n\\end{lemma}', shareId: 'private-key' };
    const md = exportSource(problem, 'md');
    assert.ok(md.includes(problem.desc));
    assert.ok(md.includes('Reply to Bound'));
    const tex = exportSource(problem, 'tex');
    assert.ok(tex.includes('50\\% \\& $a_i$'));
    assert.ok(tex.includes('\\begin{lemma}'));
    assert.ok(!tex.includes('private-key'));
});
