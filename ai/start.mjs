import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { handleDraft } from './draft.js';

async function readKey() {
    if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY.trim();
    if (!process.stdin.isTTY) throw new Error('Set OPENAI_API_KEY or start this command in an interactive terminal.');
    const output = new Writable({ write(_chunk, _encoding, next) { next(); } });
    const terminal = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
    process.stdout.write('OpenAI API key (hidden, not saved): ');
    try {
        return (await terminal.question('')).trim();
    } finally {
        terminal.close();
        process.stdout.write('\n');
    }
}

const env = {
    OPENAI_API_KEY: await readKey(),
    OPENAI_MODEL: process.env.OPENAI_MODEL,
    DRAFT_TOKEN: randomBytes(24).toString('base64url'),
    APP_ORIGIN: process.env.APP_ORIGIN || 'https://yuhang-bai.github.io'
};
if (!env.OPENAI_API_KEY) throw new Error('Missing OpenAI API key.');
const address = '127.0.0.1:43127';
const server = createServer(async (req, res) => {
    if (req.headers.host !== address || !['OPTIONS', 'POST'].includes(req.method) || req.url !== '/draft') {
        res.writeHead(403).end();
        return;
    }
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    try {
        const request = new Request('http://' + address + req.url, {
            method: req.method, headers: req.headers, signal: controller.signal,
            ...(req.method === 'POST' ? { body: req, duplex: 'half' } : {})
        });
        const response = await handleDraft(request, env);
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
        res.writeHead(500).end();
    }
});
server.on('error', error => {
    console.error('Draft service failed to start:', error.code);
    process.exitCode = 1;
});
server.listen(43127, '127.0.0.1', () => {
    console.log('Research-QA  |  OpenAI  |  ' + (env.OPENAI_MODEL || 'gpt-4.1-mini'));
    console.log('Site: ' + env.APP_ORIGIN + '   Service: http://' + address);
    console.log('Connection code (not your API key): ' + env.DRAFT_TOKEN);
    console.log('Keep this window open. Press Ctrl+C to stop.');
});
