// node:sqlite subset backed by sql.js. Every repository call uses these synchronous methods.
let holder = { SQL: null, initialBytes: null, current: null };

export function configureSqlEngine(SQL, initialBytes) {
  holder.SQL = SQL;
  holder.initialBytes = initialBytes && initialBytes.length ? new Uint8Array(initialBytes) : null;
  holder.current = null;
}

export function exportSqlDatabase() {
  if (!holder.current) throw new Error('本机数据库尚未打开');
  return holder.current.export();
}

class StatementSync {
  constructor(db, sql) {
    this.db = db;
    this.sql = sql;
    this.stmt = null;
  }
  _bound(params) {
    if (!this.stmt) this.stmt = this.db.prepare(this.sql);
    const stmt = this.stmt;
    if (params.length) stmt.bind(params.map(value => value === undefined ? null : value));
    return stmt;
  }
  get(...params) {
    const stmt = this._bound(params);
    try {
      if (!stmt.step()) return undefined;
      return stmt.getAsObject();
    } finally { stmt.reset(); }
  }
  all(...params) {
    const stmt = this._bound(params);
    const rows = [];
    try {
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally { stmt.reset(); }
  }
  run(...params) {
    const stmt = this._bound(params);
    try {
      stmt.step();
      const changes = this.db.getRowsModified();
      const idResult = this.db.exec('SELECT last_insert_rowid() AS id');
      const lastInsertRowid = idResult.length ? idResult[0].values[0][0] : 0;
      return { changes, lastInsertRowid };
    } finally { stmt.reset(); }
  }
}

export class DatabaseSync {
  constructor(_path) {
    if (!holder.SQL) throw new Error('sql.js 尚未初始化');
    this.inner = holder.initialBytes ? new holder.SQL.Database(holder.initialBytes) : new holder.SQL.Database();
    holder.current = this;
  }
  exec(sql) { this.inner.exec(sql); }
  prepare(sql) { return new StatementSync(this.inner, sql); }
  close() { try { this.inner.close(); } catch (_error) { /* already closed */ } }
  export() { return new Uint8Array(this.inner.export()); }
}

export default { DatabaseSync };
