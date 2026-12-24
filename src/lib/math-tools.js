import { renderDocument, setRenderedHtml, typesetElement } from './renderer.js';

export function installMathTools(app) {
    const t = (en, zh) => app.literal(en, zh);
    const dialog = document.createElement('dialog');
    dialog.className = 'math-zoom';
    dialog.innerHTML = '<div class="zoomed-formula"></div><pre></pre><footer><button type="button"></button><button type="button"></button></footer>';
    const [copy, close] = dialog.querySelectorAll('button');
    const source = dialog.querySelector('pre');
    const popup = document.createElement('aside');
    popup.className = 'math-peek rich-text';
    popup.hidden = true;
    popup.setAttribute('role', 'tooltip');
    document.body.append(dialog, popup);
    close.onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    dialog.onclose = () => { source.textContent = ''; dialog.firstElementChild.replaceChildren(); };

    function zoom(node) {
        const clone = node.cloneNode(true);
        clone.removeAttribute('id');
        dialog.firstElementChild.replaceChildren(clone);
        source.textContent = node.dataset.raw;
        copy.textContent = t('Copy LaTeX', '复制 LaTeX');
        close.textContent = t('Close', '关闭');
        dialog.setAttribute('aria-label', t('Formula', '公式'));
        dialog.showModal();
        typesetElement(dialog);
    }

    async function copySource(text, node) {
        try {
            await navigator.clipboard.writeText(text);
            const done = t('LaTeX copied', '已复制 LaTeX');
            if (dialog.open) copy.textContent = done;
            else app.toast(done);
        } catch {
            if (!dialog.open) zoom(node);
            const range = document.createRange();
            range.selectNodeContents(source);
            document.getSelection().removeAllRanges();
            document.getSelection().addRange(range);
            copy.textContent = t('Select and copy', '请手动复制');
        }
    }
    copy.onclick = () => copySource(source.textContent);
    const formula = event => event.target.closest('.rich-text .rq-math, #detail-title .rq-math, .note-title .rq-math');
    document.addEventListener('contextmenu', event => {
        const node = formula(event);
        if (!node || event.shiftKey) return;
        event.preventDefault();
        event.stopPropagation();
        copySource(node.dataset.raw, node);
    }, true);

    let hovered, timer;
    function hide() {
        clearTimeout(timer);
        hovered = null;
        popup.hidden = true;
        popup.replaceChildren();
    }
    function target(link) {
        const preview = link.closest('#composer-preview');
        const scope = preview ? app.previewScope : app.readScope;
        if (!scope) return;
        const id = link.getAttribute('href').slice(1);
        const entry = scope.targets.get(id);
        if (entry) return { ...entry, scope, preview };
    }
    function show(link) {
        if (hovered === link || !link.isConnected) return;
        hide();
        const entry = target(link);
        if (!entry) return;
        hovered = link;
        timer = setTimeout(async () => {
            if (!link.isConnected) return hide();
            const preamble = app.research.preamble(entry.preview && app.composerState.kind === 'problem'
                ? app.elements.composerPreambleInput.value : undefined);
            const rendered = renderDocument('', { ...entry, preamble, length: 420 });
            setRenderedHtml(popup, rendered);
            for (const el of popup.querySelectorAll('[id]')) el.removeAttribute('id');
            for (const el of popup.querySelectorAll('img')) el.remove();
            popup.hidden = false;
            const place = () => {
                const box = link.getBoundingClientRect();
                popup.style.left = Math.max(10, Math.min(box.left, innerWidth - popup.offsetWidth - 10)) + 'px';
                popup.style.top = (box.bottom + popup.offsetHeight + 14 < innerHeight
                    ? box.bottom + 8 : Math.max(8, box.top - popup.offsetHeight - 8)) + 'px';
            };
            place();
            await typesetElement(popup);
            if (hovered === link) place();
        }, 160);
    }
    for (const event of ['pointerover', 'focusin']) document.addEventListener(event, e => {
        const link = e.target.closest('a.latex-ref');
        if (link) show(link);
        else if (hovered) hide();
    });
    for (const event of ['pointerout', 'focusout']) document.addEventListener(event, e => {
        if (hovered && hovered.contains(e.target) && !hovered.contains(e.relatedTarget)) hide();
    });
    document.addEventListener('scroll', () => { if (hovered) hide(); }, true);
    document.addEventListener('keydown', event => { if (event.key === 'Escape') hide(); });
    document.addEventListener('click', event => {
        const node = formula(event);
        if (node?.closest('#composer-preview') && !node.closest('a') && !event.shiftKey && app.writing.locate(node)) return;
        if (node && !node.closest('a') && !document.getSelection()?.toString()) {
            zoom(node);
            return;
        }
        const link = event.target.closest('a.latex-ref');
        if (!link) return;
        event.preventDefault();
        hide();
        const entry = target(link);
        if (!entry) return;
        if (entry.preview && !entry.preview.querySelector('#' + entry.anchorId)) {
            // A cross-note preview must never navigate away from a draft.
            show(link);
            return;
        }
        if (!entry.preview && entry.key != null) app.jumpToNote(entry.key);
        requestAnimationFrame(() => {
            const el = document.getElementById(entry.anchorId);
            if (!el) return;
            el.scrollIntoView({ block: 'center', behavior: 'instant' });
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                el.animate([{ backgroundColor: '#fbe7a6' }, { backgroundColor: 'transparent' }], 1400);
            }
        });
    });
}
