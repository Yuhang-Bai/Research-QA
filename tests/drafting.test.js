import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDraft } from '../ai/draft.js';
import { draftEndpoint, parseDraft, validCode, writingPrompt } from '../src/lib/problem-drafting.js';

const env = { OPENAI_API_KEY: 'test-key-not-real', DRAFT_TOKEN: 'synthetic-connection-code' };
const origin = 'https://yuhang-bai.github.io';
const idea = 'A planar graph with no cycle of length 8.';
const input = { idea, language: 'zh' };
const headers = { Origin: origin, Authorization: 'Bearer ' + env.DRAFT_TOKEN, 'Content-Type': 'application/json' };
const request = (body = input, options = {}) => new Request('https://draft.example/draft', {
    method: 'POST', headers, body: JSON.stringify(body), ...options
});

test('draft endpoint only accepts a connection code and the loopback or a private Worker address', () => {
    assert.equal(draftEndpoint('http://127.0.0.1:43127/'), 'http://127.0.0.1:43127/draft');
    assert.equal(draftEndpoint('https://foo.example.workers.dev/draft'), 'https://foo.example.workers.dev/draft');
    for (const url of ['https://api.openai.com', 'http://example.workers.dev', 'https://evil.test/?code=123', 'https://user@a.workers.dev']) {
        assert.equal(draftEndpoint(url), null);
    }
    assert.ok(validCode(env.DRAFT_TOKEN));
    assert.equal(validCode('sk-' + 'x'.repeat(60)), false);
    assert.equal(validCode('github_pat_' + 'x'.repeat(60)), false);
});

test('writing instructions and response parsing preserve LaTeX and optional titles', () => {
    assert.match(writingPrompt(idea, 'zh'), /不求解/);
    assert.match(writingPrompt(idea, 'en'), /Do not solve/);
    assert.equal(writingPrompt(' ', 'en'), '');
    const body = 'Find $f(x)$.\n\n$$\\frac{x}{y}$$';
    assert.deepEqual(parseDraft('```markdown\n# Bound for $G$\n\n' + body + '\n```'), { title: 'Bound for $G$', body });
    assert.deepEqual(parseDraft('**Title:** Title\n\n**Problem Statement**\n' + body), { title: 'Title', body });
    assert.deepEqual(parseDraft(body), { title: '', body });
    assert.deepEqual(parseDraft('# Only title'), { title: 'Only title', body: '' });
});

test('draft service checks exact origin, credentials, request size and language before any API call', async () => {
    let calls = 0;
    const noCall = () => { calls++; throw new Error('Unexpected network access'); };
    const preflight = await handleDraft(new Request('http://127.0.0.1:43127/draft', { method: 'OPTIONS', headers: { Origin: origin } }), env, noCall);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), origin);
    for (const [req, status] of [
        [request(input, { headers: { ...headers, Origin: origin + '.invalid' } }), 403],
        [request(input, { headers: { ...headers, Authorization: 'Bearer incorrect' } }), 401],
        [request({ idea, language: 'bad' }), 400],
        [request({ idea: 'n'.repeat(6001), language: 'en' }), 400],
        [request({ ...input, extra: '0'.repeat(33000) }), 400]
    ]) assert.equal((await handleDraft(req, env, noCall)).status, status);
    assert.equal((await handleDraft(request(), {}, noCall)).status, 503);
    assert.equal(calls, 0);
});

test('OpenAI drafting forwards only the intended idea and returns validated fields', async () => {
    const draft = { title: '标题', statement: '题面 $n$', questions: ['需要连通吗？'] };
    const response = await handleDraft(request({ ...input, notes: 'secret-note', model: 'other-model' }), env, async (url, options) => {
        assert.equal(url, 'https://api.openai.com/v1/responses');
        assert.equal(options.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY);
        assert.ok(!options.body.includes('secret-note') && !options.body.includes(env.DRAFT_TOKEN));
        const data = JSON.parse(options.body);
        assert.equal(data.input, idea);
        assert.equal(data.store, false);
        assert.equal(data.model, 'gpt-4.1-mini');
        assert.equal(data.text.format.strict, true);
        assert.match(data.instructions, /Chinese/);
        return Response.json({ status: 'completed', output: [{ type: 'message', content: [
            { type: 'output_text', text: JSON.stringify({ ...draft, extra: 'unwanted' }) }
        ] }] });
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), draft);
});

test('draft service does not return partial drafts or raw upstream errors', async () => {
    for (const [body, upstream, status] of [
        [{ status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal' }] }] }, 200, 422],
        [{ status: 'incomplete' }, 200, 422],
        [{ secret: env.OPENAI_API_KEY }, 401, 502],
        [{ secret: env.OPENAI_API_KEY }, 429, 429]
    ]) {
        const response = await handleDraft(request(), env, async () => Response.json(body, { status: upstream }));
        assert.equal(response.status, status);
        assert.ok(!(await response.text()).includes(env.OPENAI_API_KEY));
    }
});
