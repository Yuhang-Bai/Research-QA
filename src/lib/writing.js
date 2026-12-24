import { icon } from './desk.js';
import { createSnippets } from './snippets.js';

const layoutKey = 'rq_ui_writing';
const byId = id => document.getElementById(id);

export function createWritingDesk(app) {
    const { composer, composerPreview: preview, workspace } = app.elements;
    const editor = app.editor, source = editor.scrollDOM;
    const snippets = createSnippets(app);
    const handle = byId('split-handle'), grid = handle.parentElement;
    const focus = byId('focus-editor'), link = byId('link-scroll');
    const narrow = matchMedia('(max-width: 760px)');
    const t = (en, zh) => app.literal(en, zh);
    let saved;
    try { saved = JSON.parse(localStorage.getItem(layoutKey)); } catch { /* Session preferences only. */ }
    let mode = ['source', 'split', 'preview'].includes(saved?.mode) ? saved.mode : 'source';
    let ratio = Number.isFinite(saved?.ratio) ? saved.ratio : 50;
    let sync = saved?.sync !== false;
    let drag, highlighted, mappedDoc, cursorFrame, scrollFrame;
    let alignOnShow = false;
    let ranges = [], anchors = [], positions = null;
    const save = () => {
        try { localStorage.setItem(layoutKey, JSON.stringify({ mode, ratio, sync })); } catch { /* Session only. */ }
    };
    const split = () => app.composerState.open && app.editorView === 'split' && !narrow.matches;
    const preferred = () => {
        if (mode === 'split' && narrow.matches) return 'source';
        if (mode === 'preview' && !editor.document.length) return 'source';
        return mode;
    };
    const active = () => workspace.classList.contains('writing-focus');

    function translate() {
        const describe = (button, label) => {
            button.setAttribute('aria-label', label);
            button.title = label;
        };
        focus.innerHTML = icon(active() ? 'exit' : 'enter');
        focus.setAttribute('aria-pressed', String(active()));
        describe(focus, active() ? t('Exit full screen (Esc)', '退出全屏 (Esc)') : t('Full screen', '全屏编辑'));
        link.setAttribute('aria-pressed', String(sync));
        link.innerHTML = icon('sync') + '<span>' + t('Sync scroll', '同步滚动') + '</span>';
        describe(link, t('Sync scrolling', '同步滚动'));
        const button = byId('snippet-options');
        button.innerHTML = icon('snippets') + '<span>' + t('Shortcuts', '快捷输入') + '</span>';
        describe(button, t('Math shortcuts', '数学快捷输入'));
        describe(handle, t('Resize panes. Double-click to reset.', '拖动调整分栏，双击恢复等宽'));
        snippets.translate();
    }
    function refresh() {
        positions = null;
        editor.measure();
        if (!split()) highlight(null);
    }
    function full(value) {
        workspace.classList.toggle('writing-focus', value);
        document.querySelector('.topbar').inert = value;
        translate();
        refresh();
    }
    focus.onclick = () => full(!active());
    link.onclick = () => {
        sync = !sync;
        save();
        translate();
        if (sync) scroll(source, true);
    };

    function resize(value) {
        ratio = Math.min(75, Math.max(25, Math.round(value)));
        grid.style.setProperty('--split', ratio + '%');
        handle.setAttribute('aria-valuenow', ratio);
        handle.setAttribute('aria-valuetext', ratio + '%');
        refresh();
    }
    resize(ratio);
    handle.onpointerdown = event => {
        if (event.button !== 0 || !split()) return;
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        drag = event.pointerId;
        grid.classList.add('resizing');
    };
    handle.onpointermove = event => {
        if (drag !== event.pointerId) return;
        const bounds = grid.getBoundingClientRect();
        resize(100 * (event.clientX - bounds.left) / bounds.width);
    };
    handle.onlostpointercapture = () => {
        drag = null;
        grid.classList.remove('resizing');
        save();
    };
    handle.ondblclick = () => { resize(50); save(); };
    handle.onkeydown = event => {
        const values = { ArrowLeft: ratio - 2, ArrowRight: ratio + 2, Home: 25, End: 75, Enter: 50 };
        if (!Object.hasOwn(values, event.key)) return;
        event.preventDefault();
        resize(values[event.key]);
        save();
    };
    narrow.addEventListener('change', () => {
        if (app.composerState.open) app.setEditorView(preferred(), false);
    });

    // Retained formula DOM may move when text is inserted above it. Rebind by occurrence
    // after reconciliation instead of putting mutable offsets in the render cache.
    function mapPreview(rendered) {
        highlight(null);
        mappedDoc = editor.document;
        positions = null;
        ranges = [];
        anchors = [];
        let i = 0;
        for (const el of preview.querySelectorAll('.rq-math')) {
            const range = rendered.sourceMap[i++];
            if (!range || el.dataset.raw !== range.raw) continue;
            ranges.push({ el, from: range.from, to: range.to });
            anchors.push({ el, from: range.from });
            el.title = t('Go to source. Shift-click to enlarge.', '点击定位源码，Shift + 点击放大');
        }
        i = 0;
        for (const el of preview.querySelectorAll('p, h1, h2, h3, h4, h5, h6, pre, li, table')) {
            if (el.matches('.tex-list > li')) continue;
            const from = rendered.blocks[i++];
            if (from != null) anchors.push({ el, from });
        }
        anchors.sort((a, b) => a.from - b.from);
    }
    function highlight(el) {
        if (highlighted === el) return;
        highlighted?.classList.remove('editing-math');
        highlighted = el;
        highlighted?.classList.add('editing-math');
    }
    function followCursor() {
        cancelAnimationFrame(cursorFrame);
        if (!split()) return;
        cursorFrame = requestAnimationFrame(() => {
            if (!split() || mappedDoc !== editor.document) return;
            const pos = editor.cursor();
            const range = ranges.find(r => r.from <= pos && pos <= r.to);
            highlight(range?.el);
            if (!range || !sync) return;
            const box = range.el.getBoundingClientRect(), bounds = preview.getBoundingClientRect();
            if (box.top < bounds.top || box.bottom > bounds.bottom) {
                move(preview, preview.scrollTop + box.top - bounds.top - bounds.height / 3);
            }
        });
    }
    function locate(el) {
        if (!app.composerState.open || mappedDoc !== editor.document) return false;
        const range = ranges.find(r => r.el === el);
        if (!range) return false;
        if (app.editorView === 'preview') app.setEditorView('source');
        editor.locate(range.from, range.to);
        followCursor();
        return true;
    }

    // Use monotonic checkpoints rather than scaling the whole document by height:
    // a single display equation can take up many more lines in either pane.
    function checkpoints() {
        const points = [[0, 0]];
        const height = source.scrollHeight - source.clientHeight;
        const other = preview.scrollHeight - preview.clientHeight;
        const origin = preview.getBoundingClientRect().top - preview.scrollTop;
        for (const { from, el } of anchors) {
            const left = editor.topAt(from);
            if (left >= height) break;
            if (left <= points.at(-1)[0]) continue;
            const right = el.getBoundingClientRect().top - origin;
            if (right >= other) break;
            if (right > points.at(-1)[1]) points.push([left, right]);
        }
        points.push([height, other]);
        return points;
    }
    const requested = new WeakMap();
    function move(pane, value) {
        pane.scrollTop = value;
        requested.set(pane, pane.scrollTop);
    }
    function scroll(pane, force = false) {
        if (!split() || !sync || !mappedDoc) return;
        if (!force && Math.abs(requested.get(pane) - pane.scrollTop) < 1) return;
        requested.delete(pane);
        cancelAnimationFrame(scrollFrame);
        scrollFrame = requestAnimationFrame(() => {
            if (!split() || !sync || mappedDoc !== editor.document) return;
            const axis = pane === source ? 0 : 1, other = 1 - axis;
            const points = positions ??= checkpoints();
            if (points.at(-1).some(n => n <= 0)) return;
            const top = pane.scrollTop;
            let start = 0, end = points.length - 1;
            while (end - start > 1) {
                const mid = Math.floor((start + end) / 2);
                if (points[mid][axis] < top) start = mid;
                else end = mid;
            }
            const a = points[end - 1], b = points[end];
            const fraction = (top - a[axis]) / (b[axis] - a[axis]);
            move(axis ? source : preview, a[other] + fraction * (b[other] - a[other]));
        });
    }
    const observer = new ResizeObserver(() => { positions = null; });
    for (const pane of [source, preview]) {
        observer.observe(pane);
        pane.addEventListener('scroll', () => scroll(pane), { passive: true });
    }
    preview.addEventListener('load', () => { positions = null; }, true);
    return {
        snippets, translate, locate, mapPreview,
        followCursor,
        viewChanged() {
            alignOnShow = split();
            refresh();
        },
        measured() {
            positions = null;
            if (alignOnShow) scroll(source, true);
            alignOnShow = false;
            followCursor();
        },
        rememberView(view) { mode = view; save(); },
        open() {
            preview.scrollTop = 0;
            app.setEditorView(preferred(), false);
        },
        exitFocus() {
            if (!active()) return false;
            full(false);
            return true;
        },
        close() {
            if (active()) full(false);
            highlight(null);
            cancelAnimationFrame(cursorFrame);
            cancelAnimationFrame(scrollFrame);
            ranges = [];
            anchors = [];
            mappedDoc = null;
            positions = null;
        }
    };
}
