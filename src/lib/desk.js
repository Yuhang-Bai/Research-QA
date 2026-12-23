const glyphs = {
    book: '<path d="M12 6C9 4 6 4 2 4v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v15"/>',
    panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 4v16M6.5 8v3"/>',
    outline: '<path d="M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1"/>',
    pin: '<path d="m16 3 5 5-3 1-4 5-.2 4-8-8 4-.2 5-4zM10 14l-7 7"/>',
    open: '<path d="M13 4h7v7M20 4 10 14M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>',
    edit: '<path d="m4 16 13-13 4 4-13 13-5 1zM14 6l4 4M13 20h7"/>',
    copy: '<path d="m10 14 4-4M7 12l-2 2a4 4 0 1 0 5 5l3-3m4-4 2-2a4 4 0 1 0-5-5l-3 3"/>',
    reply: '<path d="M9 5 3 11l6 6v-4c6 0 9 1 12 6 0-8-3-11-12-11z"/>',
    pdf: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
    delete: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>',
    drag: '<path stroke-width="3" d="M9 5h.01M15 5h.01M9 12h.01M15 12h.01M9 19h.01M15 19h.01"/>',
    toggle: '<path d="m6 9 6 6 6-6"/>',
    notes: '<path d="M4 4h16v12H9l-5 4zM8 8h8m-8 4h5"/>',
    filter: '<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>'
};

export function icon(name) {
    return `<svg class="desk-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
}

// Reuse the same geometry in the directory and the reader, even after a rename.
const figures = [
    '<circle cx="10" cy="12" r="7"/><circle cx="14" cy="12" r="7"/>',
    '<path d="M12 2 22 19H2zM12 2v11m-10 6 10-6 10 6"/>',
    '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10"/>',
    '<path d="M2 12Q7-6 12 12t10 0M2 12q5 18 10 0t10 0"/>',
    '<rect x="5" y="5" width="14" height="14"/><path d="m12 2 10 10-10 10L2 12z"/>',
    '<circle cx="12" cy="12" r="9"/><path d="m3 12 9-9 9 9-9 9zM3 12h18"/>',
    '<ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(45 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-45 12 12)"/>',
    '<path d="M3 16 8 4h12l-5 12zM3 16l3 4h12l3-4-1-12m-5 12 3 4"/>'
];

export function problemEmblem(id) {
    let seed = 0;
    for (const ch of String(id)) seed = (Math.imul(seed, 31) + ch.codePointAt(0)) >>> 0;
    const tone = (seed + Math.floor(seed / figures.length)) % 5;
    return `<svg class="figure tone-${tone}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${figures[seed % figures.length]}</svg>`;
}

function setupReadingOptions(menu) {
    const root = document.documentElement;
    for (const setting of ['paper', 'scale']) {
        const key = 'rq_ui_' + setting;
        const buttons = [...menu.querySelectorAll(`[data-${setting}]`)];
        function select(button) {
            root.dataset[setting] = button.dataset[setting];
            for (const option of buttons) option.setAttribute('aria-pressed', String(option === button));
        }
        try {
            const saved = localStorage.getItem(key);
            const selected = buttons.find(button => button.dataset[setting] === saved);
            if (selected) select(selected);
        } catch { /* Keep the page defaults if storage is disabled. */ }
        for (const button of buttons) {
            button.onclick = () => {
                select(button);
                try { localStorage.setItem(key, root.dataset[setting]); } catch { /* Session only. */ }
            };
        }
    }
    menu.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !menu.open) return;
        event.stopPropagation();
        menu.open = false;
        menu.querySelector('summary').focus();
    });
}

export function sortDirectory(items, order, language) {
    if (order === 'manual') return items;
    const compare = {
        title: (a, b) => a.title.localeCompare(b.title, language, { numeric: true }),
        notes: (a, b) => b.answers.length - a.answers.length,
        recent: (a, b) => Date.parse(b.date) - Date.parse(a.date)
    }[order];
    // Only the filtered view is sorted. Manual ranks and sync state stay untouched.
    return items.sort((a, b) => Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned)) || compare(a, b));
}

export function latestMarker(notes = []) {
    let latest;
    for (const note of notes) {
        if (note.stage && (!latest || Date.parse(note.date) >= Date.parse(latest.date))) latest = note;
    }
    return latest;
}

export function shortDate(date) {
    const d = new Date(date);
    if (!Number.isFinite(d.getTime())) return '';
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('.');
}

export function setupDesk(app) {
    const byId = id => document.getElementById(id);
    setupReadingOptions(byId('reading-options'));
    byId('library-toggle-btn').innerHTML = icon('panel');
    byId('context-toggle-btn').innerHTML = icon('outline');
    byId('filters-label').insertAdjacentHTML('beforebegin', icon('filter'));
    document.querySelector('.search-shell').insertAdjacentHTML('afterbegin', icon('search'));
    byId('library-order').onchange = () => {
        app.directoryOrder = byId('library-order').value;
        app.elements.list.scrollTop = 0;
        app.renderList();
    };
    byId('math-tools').onclick = event => {
        const button = event.target.closest('[data-math]');
        if (!button || !app.composerState.open) return;
        if (app.editorView === 'preview') app.setEditorView('source');
        app.editor.wrapMath(button.dataset.math);
    };
    byId('toggle-all-notes').onclick = () => {
        const notes = app.currentItem.answers;
        const collapse = notes.every(note => app.expandedNotes.has(note.id));
        app.expandedNotes = new Set(collapse ? [] : notes.map(note => note.id));
        if (collapse && app.focusNoteId) {
            app.focusNoteId = '';
            app.syncRouteState({ replace: true });
        }
        app.renderNotes();
    };
    document.addEventListener('click', event => {
        // Selecting a filter replaces its buttons before the event reaches document.
        const path = event.composedPath();
        for (const menu of document.querySelectorAll('.workspace-menu[open], .item-menu[open], .directory-filters[open], .reading-options[open]')) {
            if (!path.includes(menu)) menu.open = false;
        }
    });
    document.addEventListener('keydown', event => {
        if (event.key !== '/' || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey ||
            app.visitorGistId || app.requiresUnlock || app.composerState.open ||
            event.target.closest('input, textarea, select, [contenteditable], dialog, .modal') ||
            document.querySelector('dialog[open], .modal:not(.hidden)')) return;
        event.preventDefault();
        if (app.pageMode === 'detail' && !app.elements.searchInput.getClientRects().length) app.directory.toggle();
        app.elements.searchInput.focus();
        app.elements.searchInput.select();
    });
}

export function translateDesk(app) {
    const t = (en, zh) => app.literal(en, zh);
    const reading = document.getElementById('reading-options');
    const label = t('Reading preferences', '阅读设置');
    reading.querySelector('summary').title = label;
    reading.querySelector('summary').setAttribute('aria-label', label);
    document.getElementById('paper-label').textContent = t('Paper', '底色');
    document.getElementById('scale-label').textContent = t('Text size', '字号');
    const preferences = {
        white: ['White', '纸白'], warm: ['Warm', '暖纸'],
        small: ['Small', '小'], medium: ['Default', '标准'], large: ['Large', '大']
    };
    for (const button of reading.querySelectorAll('button')) {
        button.textContent = t(...preferences[button.dataset.paper || button.dataset.scale]);
    }
    app.elements.activeViewButton.insertAdjacentHTML('afterbegin', icon('book'));
    app.elements.trashViewButton.insertAdjacentHTML('afterbegin', icon('delete'));
    const order = document.getElementById('library-order');
    order.setAttribute('aria-label', t('Sort problems', '问题排序'));
    const options = { manual: ['Manual', '手动排序'], recent: ['Recent', '最近更新'],
        notes: ['Most notes', '笔记最多'], title: ['Title A-Z', '按标题'] };
    for (const option of order.options) option.textContent = t(...options[option.value]);
    const hints = { inline: ['Inline formula', '行内公式'], display: ['Display formula', '独立公式'], align: ['Aligned equations', '多行对齐'] };
    document.querySelectorAll('[data-math]').forEach(button => {
        button.title = t(...hints[button.dataset.math]);
        button.setAttribute('aria-label', button.title);
    });
    document.getElementById('math-tools').setAttribute('aria-label', t('Insert math', '插入公式'));
    document.getElementById('item-menu-label').setAttribute('aria-label', t('More problem actions', '更多问题操作'));
    document.getElementById('context-toggle-btn').title = t('Outline, references and related problems', '本页目录、引用与相关问题');
    document.getElementById('language-btn').setAttribute('aria-label', t('Switch to Chinese', '切换至英文'));
    app.elements.searchInput.placeholder = t('Search problems and notes', '搜索问题和笔记');
}
