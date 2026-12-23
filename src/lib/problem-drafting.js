import { renderDocument, renderInlineMath, setRenderedHtml, typesetElement } from './renderer.js';

const field = name => document.getElementById('ai-' + name);

export function writingPrompt(idea, language) {
    const input = idea.trim();
    if (!input) return '';
    const task = language === 'zh'
        ? '用中文起草一个严谨、简洁、独立可读的数学研究问题。只写题目，不求解，不给提示、证明、文献或评论。保留所有量词、范围、假设、符号和提问意图。不要添加条件或结论，歧义处写「待确认」，不要猜测。'
        : 'Draft a precise, concise, self-contained mathematical research question in academic English. Only state the problem. Do not solve it or add hints, proofs, citations or commentary. Preserve every hypothesis, quantifier, domain, symbol and the intent of the question. Never invent assumptions or results. Flag ambiguities as [to clarify] instead of guessing.';
    const format = language === 'zh'
        ? '只输出一个 Markdown 代码块。首行为“# 简短标题”，空一行后直接写题面。公式使用 LaTeX，行内用 $...$，独立公式用 $$...$$。下面是待整理的原始想法：'
        : 'Return only one Markdown code block. Start with "# Short title", followed by a blank line and the statement. Use LaTeX with $...$ inline and $$...$$ for displays. The following text is the idea to edit:';
    return [task, format, input].join('\n\n');
}

export function parseDraft(source) {
    const raw = source.replace(/\r\n?/g, '\n').trim();
    const fence = raw.match(/^```(?:markdown|md|text|latex)?[ \t]*\n([\s\S]*?)\n```$/i);
    const text = (fence?.[1] ?? raw).trim();
    const heading = text.match(/^(?:#\s+|(?:\*\*)?(?:Title|标题)\s*[:：](?:\*\*)?\s*)([^\n]+)/i);
    if (!heading) return { title: '', body: text };
    const title = heading[1].trim().replace(/^\*\*(.+)\*\*$/, '$1');
    const body = text.slice(heading[0].length).trim()
        .replace(/^(?:#{1,3}\s+|\*\*)?(?:Problem Statement|题面|问题描述)\s*[:：]?(?:\*\*)?[ \t]*\n/i, '').trim();
    return { title, body };
}

export function draftEndpoint(value) {
    try {
        const url = new URL(value.trim());
        if (url.username || url.password || url.search || url.hash || !['/', '/draft'].includes(url.pathname)) return null;
        const local = url.origin === 'http://127.0.0.1:43127';
        if (!local && (url.protocol !== 'https:' || !url.hostname.endsWith('.workers.dev'))) return null;
        return url.origin + '/draft';
    } catch {
        return null;
    }
}

export function validCode(value) {
    return /^[A-Za-z0-9_-]{24,128}$/.test(value) && !/^(sk-|gh[pousr]_|github_pat_)/i.test(value);
}

function modelOptions(idea, language) {
    const input = /\p{Script=Han}/u.test(idea) ? 'zh' : 'en';
    return {
        expectedInputs: [{ type: 'text', languages: [...new Set([language, input])] }],
        expectedOutputs: [{ type: 'text', languages: [language] }]
    };
}

// Never initiate a model download. Only expose the on-device action for a ready language pair.
async function readyModel(options) {
    try {
        return await window.LanguageModel?.availability(options) === 'available';
    } catch {
        return false;
    }
}

export class ProblemDrafting {
    constructor(app) {
        this.app = app;
        this.dialog = field('draft-dialog');
        this.t = (en, zh) => app.literal(en, zh);
    }

    translate() {
        const t = this.t;
        const labels = {
            'draft-btn': ['AI draft', 'AI 起草'],
            heading: ['Draft a research problem', 'AI 起草数学问题'],
            'idea-label': ['Your idea', '原始想法'],
            'use-current': ['Use editor text', '带入当前题面'],
            'language-label': ['Write in', '输出语言'],
            'web-label': ['Use a web chat instead', '使用网页版手动起草'],
            'settings-label': this.connection ? ['OpenAI connected · Settings', 'OpenAI 已连接 · 设置'] : ['Connect to OpenAI', '配置 OpenAI 连接'],
            setup: ['Run Start-AI.cmd on Windows or node ai/start.mjs in the project. Enter only the connection code here, never the API key.',
                '双击项目里的 Start-AI.cmd，在终端输入 API Key。网页只填终端显示的连接码。'],
            'endpoint-label': ['Your service address', '起草服务地址'],
            'code-label': ['Connection code · this tab only', '连接码 · 仅当前标签页'],
            guide: ['Setup guide', '查看配置说明'],
            disconnect: ['Disconnect', '断开连接'],
            cost: ['Only your idea and language are sent to your service for OpenAI. API usage may incur charges.',
                '只把上方想法和语言交给起草服务，由 OpenAI 生成，可能产生 API 费用。'],
            'prompt-label': ['Review instructions', '查看完整写作要求'],
            copy: ['Copy instructions', '复制写作要求'],
            privacy: ['Paste in the chat, then return with the response. Only the idea above and writing instructions are copied.',
                '在聊天框粘贴并发送，再把结果粘回这里。仅复制上方想法和写作要求，不附带笔记。'],
            'answer-label': ['Draft source', '生成的题面源码'],
            'preview-label': ['Preview', '排版预览'],
            'title-label': ['Use suggested title', '采用新标题'],
            clear: ['Clear', '清空'],
            cancel: ['Close', '关闭']
        };
        for (const [id, words] of Object.entries(labels)) field(id).textContent = t(...words);
        field('close').setAttribute('aria-label', t('Close', '关闭'));
        field('idea').placeholder = t('For example, how many edges can a planar graph on n vertices have if it contains no 8-cycle?',
            '例如：n 个顶点的平面图，不含 8 圈，最多能有多少条边？');
        field('answer').placeholder = t('Paste the AI response here. You can edit the title and statement before applying.',
            '把 AI 的回答粘贴到这里。第一行用 # 标记标题，下方填写题面，可以直接修改。');
    }

    bind() {
        field('draft-btn').onclick = () => this.open();
        field('cancel').onclick = field('close').onclick = () => this.dialog.close();
        this.dialog.addEventListener('close', () => {
            this.stop();
            clearTimeout(this.previewTimer);
        });
        field('use-current').onclick = () => {
            field('idea').value = this.app.editor.getValue();
            this.updatePrompt();
            field('idea').focus();
        };
        field('idea').oninput = field('language').onchange = () => this.updatePrompt();
        field('answer').oninput = () => {
            this.stop();
            field('apply').disabled = true;
            clearTimeout(this.previewTimer);
            this.previewTimer = setTimeout(() => this.preview(), 140);
        };
        field('clear').onclick = () => {
            this.stop();
            field('answer').value = '';
            this.questions([]);
            this.preview();
            field('answer').focus();
        };
        field('use-title').onchange = () => this.preview();
        field('copy').onclick = () => this.copy();
        for (const service of ['chatgpt', 'gemini']) {
            field(service).onclick = event => {
                if (!field('prompt').value) {
                    event.preventDefault();
                    field('idea').focus();
                    return;
                }
                // Use a normal link so the new tab opens during the click gesture.
                this.copy();
            };
        }
        field('generate').onclick = () => {
            if (this.controller) {
                this.stop();
                this.status(this.t('Stopped.', '已停止。'));
            } else this.generateWithApi();
        };
        field('local').onclick = () => this.generate();
        field('endpoint').oninput = () => this.disconnect();
        field('code').oninput = () => {
            this.connection = null;
            if (/^(sk-|gh[pousr]_|github_pat_)/i.test(field('code').value.trim())) {
                this.disconnect();
                this.status(this.t('Do not enter an API key here. Use your connection code.', '不要输入 API 密钥，请使用连接码。'), true);
            }
        };
        field('disconnect').onclick = () => this.disconnect();
        field('apply').onclick = () => this.apply();
    }

    open() {
        const app = this.app;
        if (!app.composerState.open || app.composerState.kind !== 'problem' || app.visitorGistId || app.saving) return;
        if (this.owner !== app.composerState) {
            this.reset();
            this.owner = app.composerState;
            field('language').value = app.language;
        }
        this.original = { title: app.elements.composerTitleInput.value, body: app.editor.getValue() };
        field('use-current').hidden = !this.original.body.trim();
        field('apply').textContent = this.original.body.trim()
            ? this.t('Replace statement', '替换题面') : this.t('Fill editor', '填入编辑器');
        field('connection').open = !this.connection;
        this.dialog.showModal();
        this.updatePrompt();
        this.preview();
        field('idea').focus();
    }

    reset() {
        if (this.dialog.open) this.dialog.close();
        this.stop();
        clearTimeout(this.previewTimer);
        this.owner = null;
        this.questions([]);
        field('code').value = '';
        this.dialog.querySelector('.draft-web').open = false;
        for (const name of ['idea', 'answer', 'prompt']) field(name).value = '';
        field('instructions').open = false;
        field('use-title').checked = true;
        for (const name of ['preview-title', 'preview-body']) setRenderedHtml(field(name), { html: '' });
    }

    status(message, error = false) {
        field('status').dataset.error = String(error);
        field('status').textContent = message;
    }

    async updatePrompt() {
        this.stop();
        const idea = field('idea').value;
        const language = field('language').value;
        const prompt = writingPrompt(idea, language);
        field('prompt').value = prompt;
        field('copy').disabled = !prompt;
        for (const service of ['chatgpt', 'gemini']) field(service).setAttribute('aria-disabled', String(!prompt));
        field('local').hidden = true;
        this.status(this.t('Review assumptions before saving.', '请核对数学条件，填入后仍需手动保存。'));
        if (!prompt) return;
        const supported = await readyModel(modelOptions(idea, language));
        if (this.dialog.open && field('prompt').value === prompt) field('local').hidden = !supported;
    }

    async copy() {
        const prompt = field('prompt').value;
        if (!prompt) return;
        try {
            await navigator.clipboard.writeText(prompt);
            this.status(this.t('Copied. Paste in the chat, then bring the answer back.', '已复制，请在聊天框粘贴并发送，再将回答粘回。'));
        } catch {
            field('instructions').open = true;
            field('prompt').select();
            this.status(this.t('Clipboard unavailable. Copy the selected instructions manually.', '无法自动复制，请手动复制已选中的写作要求。'));
        }
    }

    stop() {
        this.controller?.abort();
        this.controller = null;
        field('generate').textContent = this.t('Draft with OpenAI', '用 OpenAI 起草');
        field('local').disabled = false;
        field('local').textContent = this.t('Use browser model', '使用浏览器本机模型');
        field('apply').disabled = !parseDraft(field('answer').value).body;
    }

    disconnect() {
        this.stop();
        this.connection = null;
        field('code').value = '';
        field('settings-label').textContent = this.t('Connect to OpenAI', '配置 OpenAI 连接');
        field('connection').open = true;
    }

    async generateWithApi() {
        const t = this.t;
        const idea = field('idea').value.trim();
        const language = field('language').value;
        if (!idea || idea.length > 6000) {
            this.status(t('Enter an idea of up to 6,000 characters.', '请输入想法，最多 6000 个字符。'), true);
            field('idea').focus();
            return;
        }
        const endpoint = draftEndpoint(field('endpoint').value);
        if (!endpoint) {
            field('connection').open = true;
            this.status(t('Use the loopback address or the HTTPS origin of your own Worker.', '请使用默认本机地址或你自己的 HTTPS Worker 地址。'), true);
            return;
        }
        const token = field('code').value.trim() || (this.connection?.endpoint === endpoint ? this.connection.token : '');
        if (!validCode(token)) {
            this.disconnect();
            this.status(t('Enter your connection code, never the OpenAI key.', '请填写服务生成的连接码，不要填 OpenAI 密钥。'), true);
            field('code').focus();
            return;
        }
        if (field('answer').value.trim() && !confirm(t('Replace the draft in this window?', '重新生成并替换窗口中的草稿？'))) return;
        const controller = new AbortController();
        this.controller = controller;
        const timer = setTimeout(() => controller.abort('timeout'), 65000);
        field('generate').textContent = t('Stop', '停止生成');
        field('local').disabled = true;
        field('apply').disabled = true;
        field('connection').open = false;
        this.status(t('Drafting with OpenAI…', 'OpenAI 正在起草…'));
        try {
            const response = await fetch(endpoint, {
                method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
                headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ idea, language }), signal: controller.signal
            });
            const data = await response.json();
            if (controller.signal.aborted) return;
            if (!response.ok) {
                const messages = {
                    access: ['Invalid connection code. Check the terminal.', '连接码不正确，请核对终端中的连接码。'],
                    limit: ['API quota or rate limit reached.', 'API 用量或频率达到上限，请检查额度。'],
                    key: ['Check the API key on the server.', '请在服务端检查 OpenAI 密钥。'],
                    model: ['Check model access and structured output support.', '请检查服务端模型权限和结构化输出支持。'],
                    configuration: ['The draft service is not configured.', '起草服务尚未配置完整。'],
                    incomplete: ['No complete draft returned. Try a shorter idea.', '没有返回完整题面，请尝试精简想法。'],
                    timeout: ['The request timed out.', '起草请求超时。']
                };
                if (response.status === 401) this.disconnect();
                const message = Object.hasOwn(messages, data?.error) ? messages[data.error] : ['Drafting failed. Check the service.', '起草失败，请检查服务。'];
                this.status(t(...message), true);
                return;
            }
            if (!data?.title?.trim() || !data.statement?.trim() || !Array.isArray(data.questions)) throw new Error('Malformed draft');
            this.connection = { token, endpoint };
            field('code').value = '';
            field('settings-label').textContent = t('OpenAI connected · Settings', 'OpenAI 已连接 · 设置');
            field('answer').value = '# ' + data.title + '\n\n' + data.statement;
            this.questions(data.questions);
            this.preview();
            this.status(t('Check the title, notation and assumptions before applying.', '请核对标题、符号和条件，确认后再填入。'));
            if (matchMedia('(max-width: 760px)').matches) field('answer-label').scrollIntoView({ block: 'center' });
        } catch {
            if (!controller.signal.aborted || controller.signal.reason === 'timeout') {
                field('connection').open = true;
                this.status(t('Could not reach your draft service. Check its address and local network permission.', '无法连接起草服务，请检查地址、服务是否启动和本地网络权限。'), true);
            }
        } finally {
            clearTimeout(timer);
            if (this.controller === controller) this.stop();
        }
    }

    questions(items) {
        const panel = field('questions');
        panel.hidden = items.length === 0;
        panel.textContent = items.length ? [this.t('To clarify · excluded from the draft', '待确认 · 不写入题面'), ...items].join('\n') : '';
    }

    async generate() {
        const t = this.t;
        const prompt = field('prompt').value;
        if (!prompt || this.controller) return;
        if (field('answer').value.trim() && !confirm(t('Replace the draft in this window?', '重新生成并替换窗口中的草稿？'))) return;
        const controller = new AbortController();
        const { signal } = controller;
        this.controller = controller;
        field('generate').textContent = t('Stop', '停止生成');
        field('local').disabled = true;
        field('apply').disabled = true;
        this.status(t('Drafting on this device…', '正在本机起草…'));
        let session;
        try {
            const options = modelOptions(field('idea').value, field('language').value);
            if (!await readyModel(options) || signal.aborted) throw new Error('Unavailable');
            session = await window.LanguageModel.create({ ...options, signal });
            const answer = await session.prompt(prompt, { signal });
            if (signal.aborted) return;
            if (!answer.trim()) throw new Error('Empty draft');
            field('answer').value = answer;
            this.questions([]);
            this.preview();
            this.status(t('Check the draft against your idea.', '请核对草稿和原始想法是否一致。'));
        } catch {
            if (!signal.aborted) this.status(t('On-device drafting failed. Try the web options.', '本机起草失败，可以改用网页版。'));
        } finally {
            session?.destroy();
            if (this.controller === controller) this.stop();
        }
    }

    preview() {
        clearTimeout(this.previewTimer);
        if (!this.dialog.open) return;
        const { title, body } = parseDraft(field('answer').value);
        const useTitle = field('use-title');
        useTitle.disabled = !title;
        field('apply').disabled = !body || Boolean(this.controller);
        field('clear').hidden = !field('answer').value;
        const preamble = this.app.research.preamble(this.app.elements.composerPreambleInput.value);
        const preview = field('preview');
        const shownTitle = title && useTitle.checked ? title : this.original.title;
        setRenderedHtml(field('preview-title'), { html: body ? renderInlineMath(shownTitle, { preamble }) : '' });
        const result = field('preview-body');
        // Avoid fetching images embedded in a pasted answer before the user accepts it.
        const template = document.createElement('template');
        template.innerHTML = renderDocument(body, { preamble }).html;
        for (const image of template.content.querySelectorAll('img')) image.replaceWith(image.alt || '[image]');
        setRenderedHtml(result, { html: template.innerHTML });
        if (body) typesetElement(preview);
        else result.textContent = this.t('The title and typeset question will appear here.', '标题、题面和公式将在这里显示。');
        preview.classList.toggle('is-empty', !body);
    }

    apply() {
        const app = this.app;
        const { title, body } = parseDraft(field('answer').value);
        if (!body || this.controller || !this.dialog.open || app.composerState !== this.owner || app.saving) return;
        const input = app.elements.composerTitleInput;
        const useTitle = title && field('use-title').checked;
        const changesTitle = useTitle && input.value !== title && input.value.trim() && input.value !== app.text('newProblem');
        if ((changesTitle || this.original.body.trim()) && !confirm(this.t(
            'Replace the current editor text with this draft? Your saved problem will not change until you save.',
            '用预览内容替换当前编辑器中的文字？点击保存前，问题库不会改变。'))) return;
        this.dialog.close();
        if (useTitle) input.value = title;
        if (app.editorView === 'preview') app.setEditorView('source');
        app.editor.replaceBody(body);
        app.research.changed();
        app.editor.focus();
    }
}
