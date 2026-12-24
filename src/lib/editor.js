import { basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { history, defaultKeymap, historyKeymap } from '@codemirror/commands';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { markdown } from '@codemirror/lang-markdown';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, hasNextSnippetField, snippet } from '@codemirror/autocomplete';
import { languages } from '@codemirror/language-data';
import { setDiagnostics } from '@codemirror/lint';

export const LATEX_SNIPPETS = [
    ...['proposition', 'corollary', 'remark', 'claim', 'observation', 'example', 'notation',
        'equation', 'alignat', 'gather', 'enumerate', 'itemize'].map(name => ({
        label: '\\begin{' + name + '}', type: 'keyword',
        apply: '\\begin{' + name + '}' + (name === 'alignat' ? '{2}' : '') +
            (['itemize', 'enumerate'].includes(name) ? '\n\\item ' : '\n') + '\n\\end{' + name + '}'
    })),
    { label: '\\begin{theorem}', type: 'keyword', apply: '\\begin{theorem}\n\\label{thm:}\n\n\\end{theorem}' },
    { label: '\\begin{lemma}', type: 'keyword', apply: '\\begin{lemma}\n\\label{lem:}\n\n\\end{lemma}' },
    { label: '\\begin{definition}', type: 'keyword', apply: '\\begin{definition}\n\\label{def:}\n\n\\end{definition}' },
    { label: '\\begin{conjecture}', type: 'keyword', apply: '\\begin{conjecture}\n\\label{conj:}\n\n\\end{conjecture}' },
    { label: '\\begin{problem}', type: 'keyword', apply: '\\begin{problem}\n\\label{prob:}\n\n\\end{problem}' },
    { label: '\\begin{proof}', type: 'keyword', apply: '\\begin{proof}\n\n\\end{proof}' },
    { label: '\\begin{align}', type: 'keyword', apply: '\\begin{align}\n\n\\end{align}' },
    { label: '\\frac', type: 'function', apply: '\\frac{}{}' },
    { label: '\\mathbb', type: 'function', apply: '\\mathbb{}' },
    { label: '\\mathcal', type: 'function', apply: '\\mathcal{}' },
    { label: '\\operatorname', type: 'function', apply: '\\operatorname{}' },
    { label: '\\label', type: 'keyword', apply: '\\label{}' },
    { label: '\\ref', type: 'keyword', apply: '\\ref{}' },
    { label: '\\eqref', type: 'keyword', apply: '\\eqref{}' }
];

const completionSource = (context) => {
    const word = context.matchBefore(/\\[\w-]*/);
    if (!word && !context.explicit) {
        return null;
    }

    return {
        from: word ? word.from : context.pos,
        options: LATEX_SNIPPETS
    };
};

const editorTheme = EditorView.theme({
    '&': {
        height: '100%',
        backgroundColor: 'transparent'
    },
    '.cm-scroller': {
        overflow: 'auto'
    },
    '.cm-gutters': {
        backgroundColor: 'rgba(255,255,255,0.44)',
        color: 'rgba(109,98,87,0.72)',
        borderRight: '1px solid rgba(109,98,87,0.12)'
    },
    '.cm-activeLine': {
        backgroundColor: 'rgba(15,118,110,0.08)'
    },
    '.cm-selectionBackground': {
        backgroundColor: 'rgba(15,118,110,0.16) !important'
    }
});

export function createMarkdownEditor({ host, initialValue = '', placeholderText = '', onChange, onCursor, shortcut }) {
    function expandShortcut(editor) {
        const { state } = editor;
        const { from, empty } = state.selection.main;
        if (!empty || editor.composing || state.selection.ranges.length !== 1 || hasNextSnippetField(state)) return false;
        const prefix = state.sliceDoc(Math.max(0, from - 26), from);
        const word = prefix.match(/(?:^|[^\\\w-])([a-zA-Z][\w-]{0,23})$/)?.[1];
        const template = word && shortcut?.(word);
        if (!template || /\w/.test(state.sliceDoc(from, from + 1))) return false;
        snippet(template)(editor, { label: word }, from - word.length, from);
        return true;
    }
    const createState = doc => EditorState.create({
        doc,
        extensions: [
            keymap.of([{ key: 'Tab', run: expandShortcut }]),
            basicSetup,
            history(),
            keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...closeBracketsKeymap, ...completionKeymap]),
            markdown({ codeLanguages: languages }),
            closeBrackets(),
            autocompletion({ override: [completionSource] }),
            highlightSelectionMatches(),
            placeholder(placeholderText),
            editorTheme,
            EditorView.lineWrapping,
            EditorView.updateListener.of((update) => {
                if (update.docChanged && onChange) {
                    onChange(update.state.doc.toString());
                }
                if (update.docChanged || update.selectionSet) onCursor?.();
            })
        ]
    });

    const view = new EditorView({
        state: createState(initialValue),
        parent: host
    });

    return {
        scrollDOM: view.scrollDOM,
        get document() { return view.state.doc; },
        topAt(position) {
            return view.lineBlockAt(position).top + view.documentPadding.top;
        },
        measure() { view.requestMeasure(); },
        insertTemplate(template) {
            const { from, to } = view.state.selection.main;
            snippet(template)(view, { label: 'template' }, from, to);
            view.focus();
        },
        getValue() {
            return view.state.doc.toString();
        },
        diagnose(issues, language) {
            view.dispatch(setDiagnostics(view.state, issues.map(({ from, to, en, zh }) => ({
                from, to, message: language === 'zh' ? zh : en, severity: 'error'
            }))));
        },
        locate(position, end = position) {
            view.dispatch({ selection: { anchor: end, head: position }, effects: EditorView.scrollIntoView(position, { y: 'center' }) });
            view.focus();
        },
        setValue(nextValue) {
            // Each document owns its undo history.
            view.setState(createState(nextValue));
        },
        replaceBody(text) {
            view.dispatch({
                changes: { from: 0, to: view.state.doc.length, insert: text },
                selection: { anchor: 0 },
                scrollIntoView: true
            });
        },
        insert(text) {
            view.dispatch(view.state.replaceSelection(text));
            view.focus();
        },
        wrapMath(kind) {
            const delimiters = {
                inline: ['$', '$'],
                display: ['$$\n', '\n$$'],
                align: ['\\begin{align*}\n', '\n\\end{align*}']
            };
            const [left, right] = delimiters[kind];
            const { from, to } = view.state.selection.main;
            const prefix = kind !== 'inline' && from > view.state.doc.lineAt(from).from ? '\n' : '';
            const suffix = kind !== 'inline' && to < view.state.doc.lineAt(to).to ? '\n' : '';
            const start = from + prefix.length + left.length;
            view.dispatch({
                changes: { from, to, insert: prefix + left + view.state.sliceDoc(from, to) + right + suffix },
                selection: { anchor: start, head: start + to - from },
                scrollIntoView: true
            });
            view.focus();
        },
        cursor() {
            return view.state.selection.main.head;
        },
        focus() {
            view.focus();
        },
        destroy() {
            view.destroy();
        }
    };
}
