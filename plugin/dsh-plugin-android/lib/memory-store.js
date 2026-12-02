import { mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve, join, isAbsolute } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';

export const LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules'];
const require = createRequire(import.meta.url);
const text = (value, max = 8000) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const scopeOf = value => value === '*' ? '*' : resolve(text(value) || '.');
const editableScope = value => {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > 4096) throw new Error('请选择全局或填写工作区绝对路径');
  const scope = value.trim();
  if (scope !== '*' && !isAbsolute(scope)) throw new Error('工作区必须使用绝对路径');
  return scopeOf(scope);
};
const tokens = value => {
  const stop = /这个|那个|这些|那些|一些|一下|一个|然后|而且|所以|但是|就是|还是|的话|什么|怎么|时候|我们|你们|他们|请问|可以|是否/g;
  const ignored = new Set(['的', '了', '呢', '吗', '啊', '吧', '呀', '和', '与', '及', 'the', 'a', 'an', 'is', 'are', 'to', 'of', 'and', 'or', 'please']);
  const words = String(value).toLowerCase().replace(stop, ' ').split(/[的了呢吗啊吧呀]/u).join(' ').match(/[a-z0-9_]+|[\p{Script=Han}]+/gu) || [];
  return [...new Set(words.flatMap(word => /\p{Script=Han}/u.test(word) && word.length > 1
    ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2)) : [word]).filter(word => !ignored.has(word)))];
};

/**
 * Sync timestamps are epoch milliseconds on both ends. Accept the shapes an older
 * or foreign writer may produce (numeric strings, ISO-8601 with an offset) and
 * normalize them here, so a device in another timezone still sorts correctly.
 */
const timestamp = (value, fallback) => {
  if (value === undefined || value === null) return fallback;
  if (Number.isSafeInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d{1,16}$/.test(value.trim())) return Number(value.trim());
  if (typeof value === 'string' && /[T ]/.test(value)) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  throw new Error('同步时间无效');
};

export class MemoryStore {
  constructor(file) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const { DatabaseSync } = require('node:sqlite');
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY, workspace TEXT NOT NULL, level TEXT NOT NULL,
        content TEXT NOT NULL, project TEXT NOT NULL, keywords TEXT NOT NULL,
        importance INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, source TEXT NOT NULL, extra TEXT NOT NULL DEFAULT '{}');
      CREATE INDEX IF NOT EXISTS memory_scope ON memories(workspace,status,updated_at);
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    const columns = new Set(this.db.prepare('PRAGMA table_info(memories)').all().map(row => row.name));
    for (const [name, type] of Object.entries({ recall_count: 'INTEGER NOT NULL DEFAULT 0', search_count: 'INTEGER NOT NULL DEFAULT 0', last_used_at: 'INTEGER', expires_at: 'INTEGER', fact_key: "TEXT NOT NULL DEFAULT ''" })) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE memories ADD COLUMN ${name} ${type}`);
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS memory_sync_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, entity_id TEXT NOT NULL,
        workspace TEXT NOT NULL, operation TEXT NOT NULL, record TEXT NOT NULL,
        sync_target TEXT);
      CREATE TABLE IF NOT EXISTS sync_tombstones (
        origin TEXT NOT NULL, entity_id TEXT NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY(origin,entity_id));`);
    // Older databases predate the back-propagation column; adding it keeps the
    // change log append-only instead of rebuilding the table.
    const logColumns = new Set(this.db.prepare('PRAGMA table_info(memory_sync_log)').all().map(row => row.name));
    if (!logColumns.has('sync_target')) this.db.exec('ALTER TABLE memory_sync_log ADD COLUMN sync_target TEXT');
    for (const [name, type] of Object.entries({ sync_origin: "TEXT NOT NULL DEFAULT 'local'", sync_entity: 'TEXT' })) {
      if (!columns.has(name)) this.db.exec(`ALTER TABLE memories ADD COLUMN ${name} ${type}`);
    }
    // Remote mirrors carry sync_entity, so their writes never enter the outbound
    // log. Recreating the triggers keeps this rule in one place.
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS memory_sync_entity ON memories(sync_entity) WHERE sync_entity IS NOT NULL;
      DROP TRIGGER IF EXISTS memory_sync_insert;
      DROP TRIGGER IF EXISTS memory_sync_update;
      DROP TRIGGER IF EXISTS memory_sync_delete;
      CREATE TRIGGER memory_sync_insert AFTER INSERT ON memories WHEN new.sync_entity IS NULL BEGIN
        INSERT INTO memory_sync_log(entity_id,workspace,operation,record) VALUES
        (new.id,new.workspace,'upsert',json_object('id',new.id,'workspace',new.workspace,'content',new.content,'level',new.level,'project',new.project,'keywords',new.keywords,'importance',new.importance,'status',new.status,'updated_at',new.updated_at,'fact_key',new.fact_key,'expires_at',new.expires_at));
      END;
      CREATE TRIGGER memory_sync_update AFTER UPDATE OF content,workspace,level,project,keywords,importance,status,fact_key,expires_at ON memories WHEN new.sync_entity IS NULL BEGIN
        INSERT INTO memory_sync_log(entity_id,workspace,operation,record) VALUES
        (new.id,new.workspace,'upsert',json_object('id',new.id,'workspace',new.workspace,'content',new.content,'level',new.level,'project',new.project,'keywords',new.keywords,'importance',new.importance,'status',new.status,'updated_at',new.updated_at,'fact_key',new.fact_key,'expires_at',new.expires_at));
      END;
      CREATE TRIGGER memory_sync_delete AFTER DELETE ON memories WHEN old.sync_entity IS NULL BEGIN
        INSERT INTO memory_sync_log(entity_id,workspace,operation,record) VALUES
        (old.id,old.workspace,'delete',json_object('id',old.id,'workspace',old.workspace,
          'updated_at',CAST(strftime('%s','now') AS INTEGER)*1000));
      END;`);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.setting('sync-log-seeded', false)) {
        this.db.exec(`INSERT INTO memory_sync_log(entity_id,workspace,operation,record)
          SELECT id,workspace,'upsert',json_object('id',id,'workspace',workspace,'content',content,'level',level,'project',project,'keywords',keywords,'importance',importance,'status',status,'updated_at',updated_at,'fact_key',fact_key,'expires_at',expires_at)
          FROM memories WHERE id NOT IN (SELECT entity_id FROM memory_sync_log);`);
        this.setSetting('sync-log-seeded', true);
      }
      this.setSetting('schema-version', 2);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  syncChanges(cursor = 0, limit = 100) {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('同步游标或页大小无效');
    const rows = this.db.prepare('SELECT * FROM memory_sync_log WHERE seq>? ORDER BY seq LIMIT ?').all(cursor, limit);
    return { changes: rows.map(row => ({ ...row, record: JSON.parse(row.record) })), cursor: rows.at(-1)?.seq ?? cursor };
  }
  close() { this.db.close(); }
  deviceId() {
    let id = this.setting('sync-device-id', null);
    if (typeof id !== 'string' || !id) {
      id = randomUUID();
      this.setSetting('sync-device-id', id);
    }
    return id;
  }
  syncExport(cursor = 0, limit = 200) {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) throw new Error('同步游标或页大小无效');
    const rows = this.db.prepare('SELECT * FROM memory_sync_log WHERE seq>? ORDER BY seq LIMIT ?').all(cursor, limit);
    return { deviceId: this.deviceId(), changes: rows.map(row => ({ ...row, record: JSON.parse(row.record) })), cursor: rows.at(-1)?.seq ?? cursor, more: rows.length === limit };
  }
  syncApply({ origin, changes }) {
    if (typeof origin !== 'string' || !origin.trim() || origin.length > 128 || origin === this.deviceId()) throw new Error('远端身份无效');
    if (!Array.isArray(changes) || changes.length > 500) throw new Error('同步批次无效');
    const record = value => {
      if (typeof value?.content !== 'string') throw new Error('同步记录无效');
      timestamp(value.updated_at, 0);
      return this.normalize({ ...value, keywords: Array.isArray(value.keywords) ? value.keywords : undefined }, value);
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let applied = 0, conflicts = 0, skipped = 0;
      const ownPrefix = 'phone:' + this.deviceId() + ':';
      for (const change of changes) {
        if (!change || typeof change.entity_id !== 'string' || !change.entity_id || change.entity_id.length > 256) throw new Error('记忆标识无效');
        if (!['upsert', 'delete'].includes(change.operation)) throw new Error('同步操作无效');
        // A record this phone wrote, relayed back by the PC (possibly after another
        // device edited it). Update the original row in place so the phone does not
        // grow a mirror of its own record, and drop the echo the trigger would log.
        if (change.entity_id.startsWith(ownPrefix)) {
          const ownId = change.entity_id.slice(ownPrefix.length);
          const own = ownId ? this.db.prepare('SELECT id FROM memories WHERE id=?').get(ownId) : null;
          if (!own) { skipped++; continue; }
          const mark = this.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM memory_sync_log').get().n;
          if (change.operation === 'delete') {
            this.db.prepare('DELETE FROM memories WHERE id=?').run(ownId);
          } else {
            const next = record(change.record);
            const scope = this.#syncScope(next.workspace);
            const at = timestamp(change.record.updated_at, Date.now());
            this.db.prepare('UPDATE memories SET workspace=?,level=?,content=?,project=?,keywords=?,importance=?,status=?,updated_at=?,fact_key=?,expires_at=? WHERE id=?')
              .run(scope, next.level, next.content, next.project, JSON.stringify(next.keywords), next.importance, next.status, at, next.fact_key, next.expires_at, ownId);
          }
          this.db.prepare('DELETE FROM memory_sync_log WHERE seq>?').run(mark);
          applied++;
          continue;
        }
        const tomb = this.db.prepare('SELECT updated_at FROM sync_tombstones WHERE origin=? AND entity_id=?').get(origin, change.entity_id);
        const key = origin + ':' + change.entity_id;
        const existing = this.db.prepare('SELECT * FROM memories WHERE sync_entity=?').get(key);
        if (change.operation === 'delete') {
          if (existing) this.db.prepare('DELETE FROM memories WHERE id=?').run(existing.id);
          this.db.prepare('INSERT INTO sync_tombstones(origin,entity_id,updated_at) VALUES(?,?,?) ON CONFLICT(origin,entity_id) DO UPDATE SET updated_at=MAX(updated_at,excluded.updated_at)')
            .run(origin, change.entity_id, timestamp(change.record?.updated_at, Date.now()));
          if (existing) applied++; else skipped++;
          continue;
        }
        const row = record(change.record);
        const scope = this.#syncScope(row.workspace);
        const updated = timestamp(change.record.updated_at, Date.now());
        if (tomb && updated <= tomb.updated_at) { skipped++; continue; }
        const twin = this.db.prepare("SELECT id FROM memories WHERE sync_entity IS NULL AND workspace=? AND level=? AND project=? AND content=? AND status='active'").get(scope, row.level, row.project, row.content);
        if (twin) { skipped++; continue; }
        if (existing && existing.updated_at > updated) { skipped++; continue; }
        const id = existing?.id ?? 'sync-' + createHash('sha256').update(key).digest('hex').slice(0, 32);
        const now = Date.now();
        if (existing) {
          this.db.prepare('UPDATE memories SET workspace=?,level=?,content=?,project=?,keywords=?,importance=?,status=?,updated_at=? WHERE id=?')
            .run(scope, row.level, row.content, row.project, JSON.stringify(row.keywords), row.importance, row.status, updated, id);
          this.db.prepare('UPDATE memories SET fact_key=?,expires_at=? WHERE id=?').run(row.fact_key, row.expires_at, id);
        } else {
          this.db.prepare("INSERT INTO memories (id,workspace,level,content,project,keywords,importance,status,created_at,updated_at,source,extra,sync_origin,sync_entity) VALUES (?,?,?,?,?,?,?,?,?,?,?, '{}','remote',?)")
            .run(id, scope, row.level, row.content, row.project, JSON.stringify(row.keywords), row.importance, row.status, updated, updated, 'sync', key);
          this.db.prepare('UPDATE memories SET fact_key=?,expires_at=? WHERE id=?').run(row.fact_key, row.expires_at, id);
        }
        const before = this.db.prepare("SELECT COUNT(*) AS n FROM memories WHERE status='conflict'").get().n;
        this.detectConflicts(id);
        const after = this.db.prepare("SELECT COUNT(*) AS n FROM memories WHERE status='conflict'").get().n;
        if (after > before) conflicts++;
        applied++;
      }
      this.db.exec('COMMIT');
      return { accepted: changes.length, applied, skipped, conflicts };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  /** Synced scopes come from another OS; accept them verbatim instead of resolving paths. */
  #syncScope(value) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > 4096) throw new Error('同步作用域无效');
    return value.trim();
  }
  /**
   * A user edit to a row mirrored from another device is an edit of *that*
   * device's record. Log it against the original entity id and target origin so
   * the owner applies it to its own chain instead of creating a second record.
   */
  #logRemoteEdit(row, operation, at) {
    if (!row || typeof row.sync_entity !== 'string') return false;
    const cut = row.sync_entity.indexOf(':');
    if (cut <= 0 || cut >= row.sync_entity.length - 1) return false;
    const target = row.sync_entity.slice(0, cut);
    const entityId = row.sync_entity.slice(cut + 1);
    const updated = Number.isSafeInteger(at) && at > 0 ? at : Date.now();
    const payload = operation === 'delete'
      ? { id: row.id, workspace: row.workspace, updated_at: updated }
      : { id: row.id, workspace: row.workspace, content: row.content, level: row.level,
        project: row.project,
        keywords: Array.isArray(row.keywords) ? row.keywords : JSON.parse(row.keywords || '[]'),
        importance: row.importance, status: row.status, updated_at: updated,
        fact_key: row.fact_key || '', expires_at: row.expires_at ?? null };
    this.db.prepare('INSERT INTO memory_sync_log(entity_id,workspace,operation,record,sync_target) VALUES(?,?,?,?,?)')
      .run(entityId, row.workspace, operation, JSON.stringify(payload), target);
    return true;
  }
  setting(key, fallback) {
    const row = this.db.prepare('SELECT value FROM metadata WHERE key=?').get(key);
    return row ? JSON.parse(row.value) : fallback;
  }
  setSetting(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO metadata VALUES (?,?)').run(key, JSON.stringify(value));
  }
  configure(patch) {
    const next = {};
    if (patch.forgetScope !== undefined) {
      if (!['automation', 'all'].includes(patch.forgetScope)) throw new Error('遗忘范围无效');
      next.forgetScope = patch.forgetScope;
    }
    for (const key of ['enabled', 'autoRecall', 'autoSave', 'reviewEnabled', 'reviewCompact', 'reviewCleanup', 'forgetEnabled', 'forgetProtectUnreviewed', 'forgetTestFiles']) {
      if (patch[key] !== undefined) {
        if (typeof patch[key] !== 'boolean') throw new Error('开关必须为布尔值');
        next[key] = patch[key];
      }
    }
    for (const key of ['reviewTime', 'reviewEndTime', 'forgetTime']) {
      if (patch[key] === undefined) continue;
      if (typeof patch[key] !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(patch[key])) throw new Error('回忆时间无效');
      next[key] = patch[key];
    }
    const range = { ...this.config(), ...next };
    if (range.reviewTime === range.reviewEndTime) throw new Error('开始时间和结束时间不能相同');
    if (patch.reviewTimeZone !== undefined) {
      if (typeof patch.reviewTimeZone !== 'string') throw new Error('时区无效');
      new Intl.DateTimeFormat('en', { timeZone: patch.reviewTimeZone }).format();
      next.reviewTimeZone = patch.reviewTimeZone;
    }
    if (patch.reviewRetentionDays !== undefined) {
      if (!Number.isInteger(patch.reviewRetentionDays) || patch.reviewRetentionDays < 1 || patch.reviewRetentionDays > 365) throw new Error('会话保留时间应为 1 至 365 天');
      next.reviewRetentionDays = patch.reviewRetentionDays;
    }
    for (const key of ['forgetArchiveDays', 'forgetDeleteDays', 'testRetentionDays']) {
      if (patch[key] === undefined) continue;
      if (!Number.isInteger(patch[key]) || patch[key] < 1 || patch[key] > 365) throw new Error('遗忘保留时间应为 1 至 365 天');
      next[key] = patch[key];
    }
    this.db.exec('BEGIN IMMEDIATE');
    try { for (const [key, value] of Object.entries(next)) this.setSetting(key, value); this.db.exec('COMMIT'); }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
    return this.config();
  }
  config() {
    const start = this.setting('reviewTime', '23:00');
    const [hour, minute] = start.split(':').map(Number);
    const end = `${String((hour + 7) % 24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return { enabled: this.setting('enabled', true), autoRecall: this.setting('autoRecall', true), autoSave: this.setting('autoSave', true),
      forgetEnabled: this.setting('forgetEnabled', false), forgetProtectUnreviewed: this.setting('forgetProtectUnreviewed', true),
      forgetTestFiles: this.setting('forgetTestFiles', false), testRetentionDays: this.setting('testRetentionDays', 7),
      forgetArchiveDays: this.setting('forgetArchiveDays', 3), forgetDeleteDays: this.setting('forgetDeleteDays', 2),
      forgetTime: this.setting('forgetTime', '03:00'), forgetScope: this.setting('forgetScope', 'automation'),
      reviewEnabled: this.setting('reviewEnabled', false), reviewTime: start, reviewEndTime: this.setting('reviewEndTime', end),
      reviewTimeZone: this.setting('reviewTimeZone', Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
      reviewCompact: this.setting('reviewCompact', true), reviewCleanup: this.setting('reviewCleanup', false),
      reviewRetentionDays: this.setting('reviewRetentionDays', 7) };
  }
  normalize(input, previous = {}) {
    const row = { ...previous, ...input };
    const content = text(row.content);
    if (!content) throw new Error('记忆内容不能为空');
    if (!LEVELS.includes(row.level || 'fact')) throw new Error('记忆分类无效');
    if (row.status && !['active', 'archived', 'stale', 'conflict'].includes(row.status)) throw new Error('记忆状态无效');
    if (row.expires_at != null && (!Number.isSafeInteger(row.expires_at) || row.expires_at < 0)) throw new Error('有效期无效');
    return {
      ...row, content, fact_key: text(row.fact_key, 200), expires_at: row.expires_at ?? null, level: row.level || 'fact', project: text(row.project, 200) || '全局',
      keywords: Array.isArray(row.keywords) ? row.keywords.map(k => text(k, 80)).filter(Boolean).slice(0, 30) : tokens(content).slice(0, 20),
      importance: Math.max(1, Math.min(5, Number(row.importance) || 1)), status: row.status || 'active'
    };
  }
  decode(row) { return row ? { ...row, keywords: JSON.parse(row.keywords), extra: JSON.parse(row.extra) } : null; }
  get(id, workspace) {
    return this.decode(workspace === undefined
      ? this.db.prepare('SELECT * FROM memories WHERE id=?').get(id)
      : this.db.prepare('SELECT * FROM memories WHERE id=? AND workspace=?').get(id, scopeOf(workspace)));
  }
  put(input, workspace, source = 'DHA') {
    const row = this.normalize(input);
    const scope = input.workspace === undefined ? scopeOf(workspace) : editableScope(input.workspace);
    if (workspace !== undefined && input.workspace !== undefined && scope !== scopeOf(workspace)) throw new Error('不能跨工作区修改作用域');
    const existing = this.db.prepare('SELECT id FROM memories WHERE workspace=? AND level=? AND project=? AND content=? AND status=\'active\'').get(scope, row.level, row.project, row.content);
    if (existing) return { ...this.get(existing.id), merged: true };
    const id = randomUUID();
    const now = Date.now();
    // One statement, one log entry: a follow-up UPDATE for fact_key used to make
    // every new memory travel twice.
    this.db.prepare('INSERT INTO memories (id,workspace,level,content,project,keywords,importance,status,created_at,updated_at,source,extra,fact_key,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, scope, row.level, row.content, row.project, JSON.stringify(row.keywords), row.importance, row.status, now, now, source, '{}', row.fact_key, row.expires_at);
    this.detectConflicts(id);
    return this.get(id);
  }
  update(id, input, workspace) {
    const previous = this.get(id, workspace);
    if (!previous) throw new Error('找不到这条记忆');
    const patch = input.content !== undefined && input.content !== previous.content && input.keywords === undefined
      ? { ...input, keywords: tokens(input.content).slice(0, 20) } : input;
    const row = this.normalize(patch, previous);
    const scope = input.workspace === undefined ? previous.workspace : editableScope(input.workspace);
    if (workspace !== undefined && scope !== previous.workspace) throw new Error('不能跨工作区修改作用域');
    this.db.prepare('UPDATE memories SET workspace=?,level=?,content=?,project=?,keywords=?,importance=?,status=?,updated_at=? WHERE id=?').run(scope, row.level, row.content, row.project, JSON.stringify(row.keywords), row.importance, row.status, Date.now(), id);
    this.db.prepare('UPDATE memories SET fact_key=?,expires_at=? WHERE id=?').run(row.fact_key, row.expires_at, id);
    this.detectConflicts(id);
    const saved = this.get(id);
    if (previous.sync_entity) this.#logRemoteEdit(saved, 'upsert', saved.updated_at);
    return saved;
  }
  detectConflicts(id) {
    this.expire();
    const row = this.get(id);
    if (!row.fact_key || !['active', 'conflict'].includes(row.status)) return;
    const peers = this.db.prepare("SELECT id FROM memories WHERE workspace=? AND project=? AND fact_key=? AND id<>? AND content<>? AND status IN ('active','conflict') AND (expires_at IS NULL OR expires_at>?)").all(row.workspace, row.project, row.fact_key, id, row.content, Date.now());
    if (peers.length) for (const other of [row, ...peers]) this.db.prepare("UPDATE memories SET status='conflict' WHERE id=?").run(other.id);
  }
  expire() { this.db.prepare("UPDATE memories SET status='stale' WHERE status IN ('active','conflict') AND expires_at IS NOT NULL AND expires_at<=?").run(Date.now()); }
  recordUse(rows, kind) {
    const column = kind === 'recall' ? 'recall_count' : 'search_count';
    for (const id of new Set(rows.map(row => row.id))) this.db.prepare(`UPDATE memories SET ${column}=${column}+1,last_used_at=? WHERE id=?`).run(Date.now(), id);
  }
  resolveConflict(id) {
    const row = this.get(id); if (!row || row.status !== 'conflict') throw new Error('找不到待确认记忆');
    this.db.exec('SAVEPOINT resolve_memory');
    try {
      this.db.prepare("UPDATE memories SET status='stale' WHERE workspace=? AND project=? AND fact_key=? AND status IN ('active','conflict') AND id<>?").run(row.workspace, row.project, row.fact_key, id);
      this.db.prepare("UPDATE memories SET status='active',updated_at=? WHERE id=?").run(Date.now(), id);
      this.db.exec('RELEASE resolve_memory');
    } catch (error) { this.db.exec('ROLLBACK TO resolve_memory; RELEASE resolve_memory'); throw error; }
    const resolved = this.get(id);
    if (resolved.sync_entity) this.#logRemoteEdit(resolved, 'upsert', resolved.updated_at);
    this.expire(); return resolved;
  }
  remove(id, workspace) {
    const previous = this.get(id, workspace);
    if (!previous) throw new Error('找不到这条记忆');
    if (previous.sync_entity) this.#logRemoteEdit(previous, 'delete', Date.now());
    this.db.prepare('DELETE FROM memories WHERE id=?').run(id);
    return { ok: true };
  }
  list({ workspace, status = 'active', query = '', project = '', limit = 50, offset = 0 } = {}) {
    this.expire();
    const clauses = [], args = [];
    if (workspace !== undefined && workspace !== '') { clauses.push('(workspace=? OR workspace=\'*\')'); args.push(scopeOf(workspace)); }
    if (status !== 'all') { clauses.push('status=?'); args.push(status); }
    if (project) { clauses.push('project=?'); args.push(project); }
    if (query) { clauses.push('(instr(content,?)>0 OR instr(keywords,?)>0)'); args.push(query, query); }
    return this.db.prepare(`SELECT * FROM memories ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''} ORDER BY updated_at DESC,id LIMIT ? OFFSET ?`).all(...args, Math.max(1, Math.min(10000, Number(limit) || 50)), Math.max(0, Number(offset) || 0)).map(row => this.decode(row));
  }
  search(query, workspace, limit = 8, project = '') {
    const wanted = tokens(text(query, 500));
    if (!wanted.length) return [];
    return this.list({ workspace, limit: 10000 }).map(row => {
      if (project && row.project !== '全局' && !row.project.split(',').map(s => s.trim()).includes(project)) return { row, score: 0 };
      const keys = new Set(tokens(row.keywords.join(' ') + ' ' + row.project));
      const body = new Set(tokens(row.content));
      const overlap = wanted.reduce((sum, word) => sum + (keys.has(word) ? 3 : body.has(word) ? 1 : 0), 0);
      return { row, score: overlap * (1 + row.importance * 0.15) };
    }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score || b.row.updated_at - a.row.updated_at).slice(0, Math.max(1, Math.min(30, Number(limit) || 8))).map(hit => hit.row);
  }
  context(query, workspace, budget = 4500, record = false) {
    const relevant = this.search(query, workspace, 6);
    const stable = this.list({ workspace, limit: 10000 }).filter(row => ['user', 'soul'].includes(row.level) || row.level === 'rules' && row.project === '全局' && row.importance >= 2).sort((a, b) => b.importance - a.importance || b.updated_at - a.updated_at);
    const selected = [...relevant, ...stable];
    const seen = new Set();
    let result = '';
    const used = [];
    for (const row of selected) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      const line = `[${row.level}/${row.project}; ${row.id}] ${row.content.slice(0, 1200)}\n`;
      if (result.length + line.length > budget) continue;
      result += line;
      used.push(row);
    }
    if (record) this.recordUse(used, 'recall');
    return result;
  }
  importMeow(workspace, sourceFile = join(workspace, '.dsh-meow', 'memory.db')) {
    if (!existsSync(sourceFile)) return { imported: 0, skipped: true };
    const key = `meow-import-v1:${resolve(sourceFile)}`;
    if (this.setting(key, false)) return { imported: 0, skipped: true };
    const { DatabaseSync } = require('node:sqlite');
    const source = new DatabaseSync(sourceFile, { readOnly: true });
    let imported = 0;
    try {
      source.exec('PRAGMA busy_timeout=3000; BEGIN');
      const check = source.prepare('PRAGMA integrity_check').get();
      if (check.integrity_check !== 'ok') throw new Error('旧记忆数据库完整性检查失败');
      this.db.exec('BEGIN IMMEDIATE');
      try {
        for (const level of LEVELS) {
          if (!source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(level)) continue;
          for (const original of source.prepare(`SELECT * FROM "${level}"`).all()) {
            if (typeof original.content !== 'string' || !original.content.trim()) throw new Error('旧记忆存在无效内容，已取消迁移');
            const id = createHash('sha256').update(resolve(sourceFile) + ':' + level + ':' + original.id).digest('hex');
            this.db.prepare('INSERT OR IGNORE INTO memories (id,workspace,level,content,project,keywords,importance,status,created_at,updated_at,source,extra) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(id, scopeOf(workspace), level, original.content, original.project || '全局', JSON.stringify(Array.isArray(JSON.parse(original.keywords || '[]')) ? JSON.parse(original.keywords || '[]') : []), original.importance || 1, original.status || 'active', original.created_at || Date.now(), original.updated_at || Date.now(), 'meow-memory', JSON.stringify(original));
            imported++;
          }
        }
        this.db.prepare('INSERT OR REPLACE INTO metadata VALUES (?,?)').run(key, JSON.stringify({ imported, at: Date.now() }));
        this.db.exec('COMMIT');
      } catch (error) { this.db.exec('ROLLBACK'); throw error; }
    } finally { source.close(); }
    return { imported };
  }
  summary() {
    this.expire();
    return { ...this.config(), count: this.db.prepare("SELECT count(*) AS n FROM memories WHERE status='active'").get().n,
      totalCount: this.db.prepare('SELECT count(*) AS n FROM memories').get().n,
      workspaces: this.db.prepare("SELECT workspace,count(*) AS count FROM memories WHERE status='active' GROUP BY workspace").all() };
  }
  exportRows() { return this.db.prepare('SELECT * FROM memories ORDER BY workspace,created_at,id').all().map(row => this.decode(row)); }
}
