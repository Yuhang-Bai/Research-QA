const key = 'rq_ui_math_snippets';
const defaults = {
    lem: '\\begin{lemma}\n#{1}\n\\end{lemma}\n#{}',
    pf: '\\begin{proof}\n#{1}\n\\end{proof}\n#{}',
    ff: '\\frac{#{1}}{#{2}}#{}',
    bbR: '\\mathbb{R}#{}',
    ali: '\\begin{align*}\n#{1} &= #{2}\n\\end{align*}\n#{}',
    ext: '\\operatorname{ex}(#{1:n},#{2:G})#{}'
};

export function createSnippets(app) {
    let templates = new Map(Object.entries(defaults));
    try {
        const stored = JSON.parse(localStorage.getItem(key));
        if (Array.isArray(stored) && stored.every(([name, body]) => typeof body === 'string' && validName(name))) {
            templates = new Map(stored);
        }
    } catch { /* Preserve defaults when local storage is unavailable. */ }

    const byId = id => document.getElementById('snippet-' + id);
    const dialog = byId('dialog'), shortcut = byId('shortcut'), body = byId('body');
    const choices = dialog.querySelector('.snippet-choices');
    const t = (en, zh) => app.literal(en, zh);
    let active = null;
    function validName(name) {
        return typeof name === 'string' && /^[a-zA-Z][\w-]{0,23}$/.test(name);
    }
    function select(name) {
        active = name;
        byId('error').textContent = '';
        shortcut.value = name || '';
        body.value = templates.get(name) || '';
        byId('remove').disabled = !name;
        byId('reset').disabled = !Object.hasOwn(defaults, name) || defaults[name] === body.value;
        choices.replaceChildren();
        for (const trigger of [...templates.keys(), null]) {
            const button = document.createElement('button');
            button.textContent = trigger || t('+ New', '+ 新建');
            button.setAttribute('aria-pressed', String(trigger === name));
            button.onclick = () => {
                select(trigger);
                if (!trigger) shortcut.focus();
            };
            choices.append(button);
        }
    }
    function save(next, name) {
        try { localStorage.setItem(key, JSON.stringify([...next])); }
        catch {
            byId('error').textContent = t('Device storage unavailable.', '本机存储不可用，未保存。');
            return;
        }
        templates = next;
        select(name);
        app.toast(t('Shortcuts saved on this device.', '快捷输入已保存到本机。'));
    }

    document.getElementById('snippet-options').onclick = () => {
        select(templates.has('ff') ? 'ff' : templates.keys().next().value ?? null);
        dialog.showModal();
    };
    byId('close').onclick = () => dialog.close();
    byId('save').onclick = () => {
        const name = shortcut.value.trim();
        if (!validName(name) || !body.value.trim()) {
            byId('error').textContent = t('Enter a template and a shortcut starting with a letter (A-Z, 0-9, _ or -).',
                '请填写模板，缩写以英文字母开头，可含字母、数字、_ 或 -。');
            return;
        }
        if (name !== active && templates.has(name)) {
            byId('error').textContent = t('This shortcut already exists.', '该缩写已存在。');
            return;
        }
        const next = new Map(templates);
        if (active && active !== name) next.delete(active);
        save(next.set(name, body.value), name);
    };
    byId('reset').onclick = () => save(new Map(templates).set(active, defaults[active]), active);
    byId('remove').onclick = () => {
        if (!window.confirm(t('Remove this shortcut?', '删除此快捷输入？'))) return;
        const next = new Map(templates);
        next.delete(active);
        save(next, next.keys().next().value ?? null);
    };
    byId('insert').onclick = () => {
        if (!body.value.trim()) return;
        dialog.close();
        if (app.editorView === 'preview') app.setEditorView('source');
        app.editor.insertTemplate(body.value);
    };
    return {
        get: name => templates.get(name),
        translate() {
            const labels = {
                heading: ['Math shortcuts', '数学快捷输入'],
                help: ['Type a shortcut and press Tab. Tab / Shift+Tab move between fields. Saved on this device only.',
                    '输入缩写后按 Tab 展开，Tab / Shift+Tab 切换参数。设置只保存在本机。'],
                label: ['LaTeX template', 'LaTeX 模板'],
                hint: ['#{1} and #{2} are fields. #{1:x} sets a default. #{} marks the final cursor position.',
                    '#{1}、#{2} 是参数，#{1:x} 指定默认值，#{} 是最后的光标位置。'],
                save: ['Save', '保存'], insert: ['Insert', '插入'], remove: ['Delete', '删除'], reset: ['Reset', '恢复默认']
            };
            for (const [id, label] of Object.entries(labels)) byId(id).textContent = t(...label);
            document.getElementById('shortcut-label').textContent = t('Shortcut', '缩写');
            byId('close').setAttribute('aria-label', t('Close', '关闭'));
        }
    };
}
