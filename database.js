import { DatabaseSync } from "node:sqlite";
import fs from "fs";

export const sql = new DatabaseSync('./database.db');
sql.exec('PRAGMA journal_mode = WAL');
sql.exec('PRAGMA synchronous = NORMAL');

sql.exec(`
CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    ownonly INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS users (
    jid TEXT PRIMARY KEY,
    "limit" INTEGER NOT NULL DEFAULT 15,
    pushname TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS groups (
    jid TEXT PRIMARY KEY
);
INSERT OR IGNORE INTO settings (id) VALUES (1);
`);

const BOOLEAN_COLUMNS = new Set(['ownonly']);
const columnCache = {};

function columns(table) {
    if (!columnCache[table]) {
        columnCache[table] = new Set(
            sql.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)
        );
    }
    return columnCache[table];
}

export function ensureColumn(table, name, definition) {
    if (columns(table).has(name)) return;
    sql.exec(`ALTER TABLE ${table} ADD COLUMN "${name}" ${definition}`);
    delete columnCache[table];
}

function toSql(value) {
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value === undefined) return null;
    return value;
}

function fromRow(row) {
    if (!row) return null;
    const out = { ...row };
    for (const key of Object.keys(out)) {
        if (BOOLEAN_COLUMNS.has(key)) out[key] = Boolean(out[key]);
    }
    return out;
}

function updateRow(table, jid, fields) {
    const allowed = columns(table);
    const entries = Object.entries(fields).filter(([k]) => allowed.has(k) && k !== 'jid' && k !== 'id');
    if (!entries.length) return;
    const set = entries.map(([k]) => `"${k}" = ?`).join(', ');
    sql.prepare(`UPDATE ${table} SET ${set} WHERE jid = ?`).run(...entries.map(([, v]) => toSql(v)), jid);
}

const stmt = {
    settingsGet: sql.prepare('SELECT * FROM settings WHERE id = 1'),
    userInit: sql.prepare('INSERT OR IGNORE INTO users (jid, pushname) VALUES (?, ?)'),
    userGet: sql.prepare('SELECT * FROM users WHERE jid = ?'),
    groupInit: sql.prepare('INSERT OR IGNORE INTO groups (jid) VALUES (?)'),
    groupGet: sql.prepare('SELECT * FROM groups WHERE jid = ?')
};

function transaction(fn) {
    sql.exec('BEGIN');
    try {
        const result = fn();
        sql.exec('COMMIT');
        return result;
    } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
    }
}

export function getSettings() {
    const row = fromRow(stmt.settingsGet.get());
    delete row.id;
    return row;
}

export function getSetting(key, fallback = null) {
    const value = getSettings()[key];
    return value === undefined ? fallback : value;
}

export function setSetting(key, value) {
    if (!columns('settings').has(key) || key === 'id') return;
    sql.prepare(`UPDATE settings SET "${key}" = ? WHERE id = 1`).run(toSql(value));
}

export function getUser(jid) {
    return fromRow(stmt.userGet.get(jid));
}

export function updateUser(jid, fields) {
    if (!stmt.userGet.get(jid)) return null;
    updateRow('users', jid, fields);
    return getUser(jid);
}

export function getGroup(jid) {
    return fromRow(stmt.groupGet.get(jid));
}

export function updateGroup(jid, fields) {
    if (!stmt.groupGet.get(jid)) return null;
    updateRow('groups', jid, fields);
    return getGroup(jid);
}

export async function saveDb() {
    sql.exec('PRAGMA wal_checkpoint(PASSIVE)');
}

export async function loadDataBase(conn, m) {
    transaction(() => {
        stmt.userInit.run(m.sender, m.pushName || '');
        if (m.isGroup) stmt.groupInit.run(m.chat);
    });

    return {
        settings: getSettings(),
        user: getUser(m.sender),
        group: m.isGroup ? getGroup(m.chat) : null
    };
}

process.on('exit', () => {
    try {
        sql.close();
    } catch {}
});

global.sql = sql;
global.loadDataBase = loadDataBase;
global.saveDb = saveDb;
global.getSettings = getSettings;
global.getSetting = getSetting;
global.setSetting = setSetting;
global.getUser = getUser;
global.updateUser = updateUser;
global.getGroup = getGroup;
global.updateGroup = updateGroup;
global.ensureColumn = ensureColumn;