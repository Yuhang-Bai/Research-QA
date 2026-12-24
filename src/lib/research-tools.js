import { NOTE_CATEGORIES, PROGRESS_STAGES, noteFields, parseWorkspaceSnapshot } from '../data/workspace.js';
import { getValue, setValue, listDrafts, removeDraft, readDatabaseState } from '../data/idb.js';
import { fetchMainDatabase } from '../data/gist.js';
import { formulaAtCursor, renderInlineMath, setRenderedHtml, typesetElement } from './renderer.js';
import { backlinks, exportSource, labels, noteLabel, referenceText, resolveReference } from './research.js';

const byId = id => document.getElementById(id);
function element(tag, text, className) {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
}
function button(text, action, className = 'secondary-btn') {
    const el = element('button', text, className);
    el.onclick = action;
    return el;
}
function download(filename, text) {
    const link = element('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export class ResearchTools {
    constructor(app) {
        this.app = app;
        this.t = (en, zh) => app.literal(en, zh);
        this.dialog = byId('research-dialog');
        this.content = byId('research-content');
        this.macros = '';
        this.draftCount = 0;
        this.expansion = new Map();
        this.conflict = false;
    }

    translate() {
        const t = this.t;
        const strings = {
            'progress-label': ['Research progress', '研究进展'],
            'progress-add': ['+ Log progress', '+ 记录进展'],
            'insert-link-btn': ['[[ Link ]]', '[[ 引用 ]]'],
            'category-label': ['Note type', '笔记类型'], 'stage-label': ['Progress', '研究进展'],
            'macros-btn': ['LaTeX macros', '全局 LaTeX 宏'],
            'source-btn': ['Export Markdown / LaTeX', '导出 Markdown / LaTeX'],
            'history-btn': ['Version history', '历史版本'],
            'compare-btn': ['Compare with Gist', '对比 Gist 版本']
        };
        for (const [id, words] of Object.entries(strings)) byId(id).textContent = t(...words);
        byId('research-close').setAttribute('aria-label', t('Close', '关闭'));
        for (const [id, keys, initial] of [
            ['note-category', NOTE_CATEGORIES, t('Note', '普通笔记')],
            ['note-stage', PROGRESS_STAGES, t('Not tracked', '不标记')]
        ]) {
            const select = byId(id);
            const value = select.value;
            select.replaceChildren(new Option(initial, ''), ...keys.map(key => new Option(t(...labels[key]), key)));
            select.value = value;
        }
        this.updateMenu();
    }

    updateMenu() {
        const app = this.app;
        const visitor = Boolean(app.visitorGistId);
        byId('journal-btn').textContent = this.t('Drafts & history', '草稿与历史') + (this.draftCount ? ` (${this.draftCount})` : '');
        for (const id of ['journal-btn', 'macros-btn', 'history-btn', 'source-btn', 'export-btn', 'import-btn', 'config-btn']) {
            byId(id).classList.toggle('hidden', visitor);
        }
        byId('compare-btn').classList.toggle('hidden', visitor || !app.config.mainGistId);
        byId('compare-btn').classList.toggle('has-conflict', this.conflict);
        byId('workspace-menu-label').classList.toggle('needs-attention', !visitor && (this.conflict || this.draftCount > 0));
    }

    async load() {
        const key = this.app.databaseCacheKey;
        const macros = await getValue(key + ':macros');
        const drafts = await listDrafts(key);
        if (key !== this.app.databaseCacheKey) return;
        this.macros = macros || '';
        this.conflict = false;
        this.draftCount = drafts.length;
        this.updateMenu();
    }

    bind() {
        const app = this.app;
        byId('progress-toggle').onclick = () => {
            this.expansion.set(app.currentId, byId('progress-rows').hidden);
            this.progress();
        };
        byId('progress-add').onclick = () => app.openNoteEditor(null, { stage: 'next' });
        byId('journal-btn').onclick = () => this.journal();
        byId('history-btn').onclick = () => this.journal(app.currentId);
        byId('macros-btn').onclick = () => this.editMacros();
        byId('source-btn').onclick = () => this.exportItem();
        byId('compare-btn').onclick = () => this.compareVersions();
        byId('insert-link-btn').onclick = () => this.pickLink();
        byId('note-options').onchange = () => this.changed();
        document.addEventListener('click', event => {
            const link = event.target.closest('a[data-research-link]');
            if (!link || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            const { item, note } = link.dataset;
            if (app.visitorGistId) {
                if (note) app.jumpToNote(note);
                return;
            }
            if (event.target.closest('#composer-preview')) return window.open(link.href, '_blank', 'noopener');
            if (innerWidth <= 760) app.contextVisible = false;
            app.openItemPage(item, { noteId: note });
        });
        window.addEventListener('pagehide', () => this.flushDraft());
        document.addEventListener('visibilitychange', () => { if (document.hidden) this.flushDraft(); });
    }

    noteFields() {
        return noteFields({ title: this.app.elements.composerTitleInput.value.trim(),
            category: byId('note-category').value, stage: byId('note-stage').value, replyTo: this.app.composerState.replyTo });
    }

    preamble(local = this.app.currentItem?.preamble) {
        return [this.macros, local].filter(Boolean).join('\n');
    }

    link(item, note, label, className = 'research-link') {
        const a = element('a', label, className);
        a.dataset.researchLink = '';
        a.dataset.item = item.id;
        a.dataset.note = note?.id || '';
        a.href = this.app.buildRouteUrl({ pageMode: 'detail', itemId: item.id, noteId: note?.id });
        return a;
    }

    connect(host) {
        const { db, currentItem, visitorGistId, viewMode } = this.app;
        if (viewMode === 'trash' || !currentItem) return;
        for (const token of host.querySelectorAll('.notebook-reference')) {
            const raw = token.textContent.slice(2, -2);
            const target = resolveReference(raw, visitorGistId ? [currentItem] : db.items, currentItem);
            if (!target) {
                if (raw.startsWith('id:') && raw.includes('|')) token.textContent = raw.slice(raw.indexOf('|') + 1);
                continue;
            }
            const { item, note } = target;
            const label = note ? noteLabel(note) : item.title;
            token.replaceWith(this.link(item, note, label));
        }
    }

    outline(panel) {
        const { currentItem, db, visitorGistId, viewMode } = this.app;
        if (viewMode === 'trash') return;
        const nav = panel.querySelector('.page-outline');
        for (const note of currentItem.answers) nav.append(this.link(currentItem, note, noteLabel(note)));
        if (visitorGistId) return;
        const section = element('section', '', 'context-section');
        section.append(element('h3', this.t('Backlinks', '反向引用')));
        for (const { item, note } of backlinks(db.items, currentItem.id)) {
            section.append(this.link(item, note, note ? item.title + ' / ' + noteLabel(note) : item.title, 'context-link'));
        }
        if (section.childElementCount === 1) section.append(element('p', this.t('Link here with [[Problem title]].', '用 [[问题名]] 引用本问题。'), 'context-empty'));
        panel.querySelector('section').after(section);
    }

    progress() {
        const { currentItem: item, visitorGistId, viewMode } = this.app;
        const tracked = item?.answers?.filter(note => note.stage) || [];
        const hidden = !item || viewMode === 'trash' || (visitorGistId && !tracked.length);
        byId('research-progress').classList.toggle('hidden', Boolean(hidden));
        if (hidden) return;
        byId('progress-add').classList.toggle('hidden', Boolean(visitorGistId));
        const open = this.expansion.get(item.id) ?? Boolean(tracked.length);
        byId('progress-toggle').setAttribute('aria-expanded', String(open));
        const rows = byId('progress-rows');
        rows.hidden = !open;
        setRenderedHtml(rows, { html: '' });
        const count = byId('progress-count');
        count.textContent = tracked.length ? String(tracked.length) : '';
        if (!open) return;
        if (!tracked.length) {
            rows.append(element('p', this.t('Choose a progress status when adding or editing a note to link it here.', '新增或编辑笔记时，选择「研究进展」就能在这里快速回看。')));
            return;
        }
        for (const stage of PROGRESS_STAGES) {
            const notes = tracked.filter(note => note.stage === stage);
            if (!notes.length) continue;
            const row = element('div', '', 'progress-row');
            row.append(element('span', this.t(...labels[stage]), 'stage stage-' + stage));
            const list = element('div');
            for (const note of notes) {
                const a = this.link(item, note);
                a.innerHTML = renderInlineMath(noteLabel(note), { preamble: this.preamble() });
                list.append(a);
            }
            row.append(list);
            rows.append(row);
        }
        typesetElement(rows);
    }

    show(title, hint) {
        byId('research-title').textContent = title;
        this.content.replaceChildren(element('p', hint, 'research-hint'));
        if (!this.dialog.open) this.dialog.showModal();
        return this.content;
    }

    pickLink() {
        const t = this.t;
        const host = this.show(t('Insert a reference', '插入引用'),
            t('Search for a problem or note, or type [[Problem#Note]] in the editor.', '搜索问题或笔记，也可以在正文输入 [[问题名#笔记标题]]。'));
        const search = element('input');
        search.type = 'search';
        search.placeholder = t('Problem or note title', '问题或笔记标题');
        const list = element('div', '', 'reference-list');
        host.append(search, list);
        const filter = () => {
            list.replaceChildren();
            const term = search.value.trim().toLowerCase();
            const add = (item, note) => {
                const label = note ? item.title + ' / ' + noteLabel(note) : item.title;
                if (!label.toLowerCase().includes(term)) return;
                list.append(button(label, () => {
                    this.dialog.close();
                    this.app.editor.insert(referenceText(item, note));
                }, 'reference-choice'));
            };
            for (const item of this.app.db.items) {
                add(item);
                for (const note of item.answers) {
                    if (list.childElementCount >= 80) break;
                    add(item, note);
                }
                if (list.childElementCount >= 80) break;
            }
            if (!list.childElementCount) list.append(element('p', t('No results', '没有匹配结果')));
        };
        search.oninput = filter;
        filter();
        search.focus();
    }

    previewFormula() {
        clearTimeout(this.formulaTimer);
        const app = this.app;
        const lens = byId('formula-lens');
        if (!app.composerState.open || app.editorView !== 'source') {
            lens.hidden = true;
            return;
        }
        this.formulaTimer = setTimeout(() => {
            const formula = formulaAtCursor(app.editor.getValue(), app.editor.cursor());
            const preamble = this.preamble(app.composerState.kind === 'problem' ? app.elements.composerPreambleInput.value : undefined);
            lens.hidden = !formula;
            const html = formula ? renderInlineMath(formula, { preamble }) : '';
            if (this.lastFormula === html) return;
            this.lastFormula = html;
            setRenderedHtml(lens, { html });
            if (formula) typesetElement(lens);
        }, 130);
    }

    changed() {
        this.app.refreshDraftStatus();
        this.previewFormula();
        clearTimeout(this.draftTimer);
        this.draftTimer = setTimeout(() => this.flushDraft(), 400);
    }

    async flushDraft() {
        clearTimeout(this.draftTimer);
        const app = this.app;
        const state = app.composerState;
        if (!state.open || app.saving || app.visitorGistId) return;
        try {
            if (!app.hasUnsavedComposer()) {
                if (state.key) await removeDraft(state.key);
                return;
            }
            state.key ||= app.databaseCacheKey + ':draft:' + crypto.randomUUID();
            const draft = {
                itemId: app.currentId, problem: app.currentItem.title, baseDate: app.currentItem.date,
                kind: state.kind, noteId: state.noteId, text: app.editor.getValue(),
                ...(state.kind === 'note' ? this.noteFields() : {
                    title: app.elements.composerTitleInput.value, preamble: app.elements.composerPreambleInput.value
                })
            };
            await setValue(state.key, draft);
            if (app.composerState === state && !app.saving) {
                byId('composer-save-status').textContent = this.t('Draft saved on this device', '草稿已保存在本机');
            }
        } catch {
            app.toast(this.t('Could not save this draft locally. Keep a copy.', '本机草稿保存失败，请另存一份。'), 'error');
        }
    }

    finishDraft() {
        clearTimeout(this.draftTimer);
        clearTimeout(this.formulaTimer);
        byId('formula-lens').hidden = true;
        const { key } = this.app.composerState;
        if (key) removeDraft(key).then(async () => {
            this.draftCount = (await listDrafts(this.app.databaseCacheKey)).length;
            this.updateMenu();
        }).catch(error => this.app.toast(error.message, 'error'));
    }

    async journal(filterId = '') {
        const { app, t } = this;
        if (app.visitorGistId) return;
        const key = app.databaseCacheKey;
        const history = await getValue(key + ':history') || [];
        const drafts = await listDrafts(key);
        if (key !== app.databaseCacheKey) return;
        const host = this.show(filterId ? t('Version history', '历史版本') : t('Drafts & history', '草稿与历史'),
            t('This browser only. The last 30 previous versions across this workspace are kept. Restoring a version creates a separate copy.',
                '仅保存在当前浏览器，整个工作区共保留最近 30 个旧版本。恢复历史版本会创建独立副本。'));
        const add = (date, title, text, action, run) => {
            const row = element('details', '', 'journal-row');
            const header = element('summary', title);
            header.append(element('time', new Date(date).toLocaleString(app.language)));
            row.append(header, element('pre', text), button(action, run));
            host.append(row);
            return row;
        };
        if (!filterId) {
            host.append(element('h3', t('Recover drafts', '恢复草稿')));
            let count = 0;
            for (const draft of drafts) {
                if (draft.key === app.composerState.key) continue;
            const data = draft.value;
                const row = add(draft.updatedAt, data.title || data.problem, data.text, t('Continue editing', '继续编辑'), () => this.recover(draft));
                row.append(button(t('Discard', '丢弃'), async () => {
                    if (!confirm(t('Discard this local draft?', '丢弃这份本机草稿？'))) return;
                    await removeDraft(draft.key);
                    this.draftCount = drafts.length - 1;
                    this.updateMenu();
                    await this.journal();
                }, 'pill-btn warn'));
                count++;
            }
            if (!count) host.append(element('p', t('No other drafts.', '没有待恢复的草稿。')));
            host.append(element('h3', t('Previous versions', '历史版本')));
        }
        const filtered = history.filter(row => !filterId || row.item.id === filterId);
        if (!filtered.length) host.append(element('p', t('No previous versions yet.', '暂无历史版本。')));
        for (const { date, item } of filtered) {
            add(date, item.title, exportSource(item, 'md', app.language), t('Restore as copy', '恢复为副本'), async () => {
                if (!this.ready()) return;
                const copy = { ...structuredClone(item), id: 'item-' + crypto.randomUUID(), shareId: '', isPinned: false,
                    pinnedAt: '', sortRank: null, date: new Date().toISOString(), title: item.title + t(' (restored)', '（恢复副本）') };
                // Trash keys use note IDs across the whole library, including restored copies.
                const ids = new Map(copy.answers.map(note => [note.id, 'note-' + crypto.randomUUID()]));
                for (const note of copy.answers) {
                    note.id = ids.get(note.id);
                    if (note.replyTo) note.replyTo = ids.get(note.replyTo);
                }
                app.db.items.unshift(copy);
                try {
                    await app.saveDatabaseSnapshot();
                    this.dialog.close();
                    if (app.viewMode !== 'active') await app.setViewMode('active');
                    await app.openItemPage(copy.id);
                } catch (error) { app.toast(error.message, 'error'); }
            });
        }
    }

    ready() {
        if (this.app.composerState.open || this.app.pendingLocalCommits || this.app.sharing) {
            alert(this.t('Finish editing or saving first.', '请先结束当前编辑或等待保存完成。'));
            return false;
        }
        return true;
    }

    async recover({ key, value: draft }) {
        const { app, t } = this;
        if (!this.ready()) return;
        this.dialog.close();
        if (app.viewMode !== 'active') await app.setViewMode('active');
        const original = app.db.items.find(item => item.id === draft.itemId);
        const changed = !original || original.date !== draft.baseDate;
        if (original && (!changed || draft.kind === 'note')) {
            await app.openItemPage(original.id);
            if (app.currentId !== original.id) return;
            if (draft.kind === 'note') app.openNoteEditor(changed ? null : draft.noteId, draft);
            else app.openProblemEditor();
        } else {
            app.createNewItem();
        }
        if (!app.composerState.open) return;
        app.composerState.key = key;
        if (changed) app.toast(t('Recovered as a new draft to protect the original.', '已恢复为新草稿，避免覆盖原文。'));
        app.elements.composerTitleInput.value = draft.title || '';
        app.elements.composerPreambleInput.value = draft.preamble || '';
        if (app.composerState.kind === 'note') {
            byId('note-category').value = draft.category || '';
            byId('note-stage').value = draft.stage || '';
        }
        app.editor.setValue(draft.text);
        app.scheduleComposerPreview(draft.text, true);
        this.changed();
        app.editor.focus();
    }

    editMacros() {
        const { app, t } = this;
        const host = this.show(t('Workspace LaTeX macros', '全局 LaTeX 宏'),
            t('Applied before each problem preamble on this browser. For sharing, put required macros in the problem itself.',
                '仅在本浏览器生效，先于各问题的导言加载。分享所需的宏请写入问题本身。'));
        const field = element('textarea');
        field.rows = 8;
        field.placeholder = '\\newcommand{\\R}{\\mathbb{R}}';
        field.value = this.macros;
        host.append(field, button(app.text('save'), async () => {
            await setValue(app.databaseCacheKey + ':macros', field.value);
            this.macros = field.value;
            this.dialog.close();
            app.renderAll();
            if (app.composerState.open) {
                app.scheduleComposerPreview(app.editor.getValue(), true);
                this.previewFormula();
            }
        }, 'primary-btn'));
    }

    exportItem() {
        const { app, t } = this;
        const item = { ...app.currentItem, preamble: this.preamble() };
        const host = this.show(item.title, t('Export the statement and all notes. The TeX file is editable source, not a full Markdown conversion.',
            '导出题面和所有笔记。TeX 文件为可编辑源码，复杂 Markdown 需要手动调整。'));
        for (const [format, label] of [['md', 'Markdown (.md)'], ['tex', 'LaTeX (.tex)']]) {
            host.append(button(label, () => {
                download(item.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 100) + '.' + format, exportSource(item, format, app.language));
                this.dialog.close();
            }));
        }
    }

    async compareVersions() {
        const { app, t } = this;
        const host = this.show(t('Compare with Gist', '对比 Gist 版本'),
            t('Read only. No data will be overwritten. Export your local JSON before resolving differences.', '只读对比，不会覆盖任何数据。处理差异前请先导出本机 JSON。'));
        const status = element('p', t('Loading…', '读取中…'));
        host.append(status);
        try {
            const key = app.databaseCacheKey;
            const local = (await readDatabaseState(key)).database || app.db;
            const remote = parseWorkspaceSnapshot((await fetchMainDatabase({ ...app.config })).database);
            if (key !== app.databaseCacheKey || !status.isConnected) return;
            const changes = [];
            for (const group of ['items', 'trash']) {
                const lookup = db => new Map((db[group] || []).map(item => [String(item.id), item]));
                const a = lookup(local), b = lookup(remote);
                for (const id of new Set([...a.keys(), ...b.keys()])) {
                    const left = a.get(id), right = b.get(id);
                    if (JSON.stringify(left) === JSON.stringify(right)) continue;
                    const row = element('details', '', 'journal-row');
                    row.append(element('summary', (group === 'trash' ? app.text('viewTrash') + ' / ' : '') + (left?.title || right?.title || id)));
                    const diff = element('div', '', 'version-diff');
                    for (const [title, data] of [[t('This device', '本机'), left], ['Gist', right]]) {
                        const col = element('div');
                        col.append(element('strong', title), element('pre', data ? JSON.stringify(data, null, 2) : t('Missing', '无记录')));
                        diff.append(col);
                    }
                    row.append(diff);
                    changes.push(row);
                }
            }
            status.textContent = changes.length ? t('Differences', '差异记录') + ' · ' + changes.length : t('No differences.', '内容一致。');
            host.append(...changes, button(t('Download remote JSON', '下载远端 JSON'), () => download('research-qa-remote.json', JSON.stringify(remote, null, 2))));
        } catch (error) { status.textContent = error.message; }
    }
}
