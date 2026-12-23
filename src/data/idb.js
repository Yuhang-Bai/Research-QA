import Dexie from 'dexie';
import { LocalConflictError, mergeDatabases, sameValue, sharedContentChanged } from './merge.js';

const DATABASE_NAME = 'research-qa-vite';

const database = new Dexie(DATABASE_NAME);
database.version(1).stores({
    kv: '&key'
});

const table = database.table('kv');

export async function getValue(key) {
    const record = await table.get(key);
    return record?.value;
}

export async function setValue(key, value) {
    await table.put({ key, value, updatedAt: new Date().toISOString() });
}

export function listDrafts(key) {
    return table.where('key').startsWith(`${key}:draft:`).reverse().toArray()
        .then(rows => rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
}

export function removeDraft(key) {
    return table.delete(key);
}

// Before-images stay in this browser, outside the synchronized database.
async function rememberChanges(key, before, after) {
    const current = new Map(after.items.map(item => [item.id, item]));
    const changed = before.items.filter(item => {
        const next = current.get(item.id);
        return next && ['title', 'desc', 'preamble', 'answers'].some(field => !sameValue(item[field], next[field]));
    });
    const removed = new Set();
    const remaining = new Set(after.trash.map(row => row.id));
    for (const row of before.trash) {
        if (remaining.has(row.id)) continue;
        if (row.type === 'note') {
            if (!current.get(row.parentId)?.answers.some(note => note.id === row.data.id)) removed.add(row.parentId);
        } else if (!current.has(row.id)) removed.add(row.id);
    }
    if (!changed.length && !removed.size) return;
    const historyKey = `${key}:history`;
    const previous = await getValue(historyKey) || [];
    const date = new Date().toISOString();
    const history = [...changed.map(item => ({ date, item })), ...previous]
        .filter(row => !removed.has(row.item.id)).slice(0, 30);
    await setValue(historyKey, history);
}

async function readState(key) {
    const keys = [key, `${key}:revision`, `${key}:version`, `${key}:dirty`, `${key}:pendingShares`];
    const [data, revision, version, dirty, pendingShares] = await table.bulkGet(keys);
    return {
        database: data?.value,
        revision: revision?.value || 0,
        version: version?.value || '',
        dirty: Boolean(dirty?.value),
        pendingShares: Object.assign(Object.create(null), pendingShares?.value || {})
    };
}

export function readDatabaseState(key) {
    return database.transaction('r', table, () => readState(key));
}

async function writeState(key, state) {
    const values = { [key]: state.database, [`${key}:revision`]: state.revision,
        [`${key}:version`]: state.version, [`${key}:dirty`]: state.dirty,
        [`${key}:pendingShares`]: state.pendingShares };
    await table.bulkPut(Object.entries(values).map(([key, value]) => ({ key, value, updatedAt: new Date().toISOString() })));
}

export function commitDatabase(key, base, next, { normalize, remote = false, replace = false } = {}) {
    return database.transaction('rw', table, async () => {
        const state = await readState(key);
        const latest = normalize(state.database || { items: [], trash: [] });
        if (replace && !sameValue(base, latest)) throw new LocalConflictError();
        const merged = normalize(replace ? next : mergeDatabases(base, next, latest));
        if (replace) await setValue(`${key}:beforeImport`, latest);
        await rememberChanges(key, latest, merged);
        for (const item of merged.items) {
            if (item.shareId && sharedContentChanged(latest.items.find((row) => String(row.id) === String(item.id)), item)) {
                state.pendingShares[item.shareId] = item;
            }
        }
        // Do not publish a queued copy of a problem the user has since removed.
        for (const gistId of Object.keys(state.pendingShares)) {
            if (!merged.items.some((item) => item.shareId === gistId)) delete state.pendingShares[gistId];
        }
        state.database = merged;
        state.revision += 1;
        state.dirty = remote || Object.keys(state.pendingShares).length > 0;
        await writeState(key, state);
        return state;
    });
}

export function replaceFromRemote(key, next, expectedRevision, version, normalize) {
    return database.transaction('rw', table, async () => {
        const state = await readState(key);
        if (state.revision !== expectedRevision || state.dirty) throw new LocalConflictError();
        const previous = state.database;
        state.database = normalize(next);
        if (previous) await rememberChanges(key, normalize(previous), state.database);
        state.revision += 1;
        state.version = version;
        state.dirty = false;
        state.pendingShares = {};
        await writeState(key, state);
        return state;
    });
}

export function acknowledgeSync(key, sent, version = sent.version) {
    return database.transaction('rw', table, async () => {
        const state = await readState(key);
        for (const [id, item] of Object.entries(sent.pendingShares)) {
            if (sameValue(state.pendingShares[id], item)) delete state.pendingShares[id];
        }
        state.version = version;
        // An older response must not acknowledge edits made during its upload.
        state.dirty = state.revision !== sent.revision || Object.keys(state.pendingShares).length > 0;
        await writeState(key, state);
        return state;
    });
}
