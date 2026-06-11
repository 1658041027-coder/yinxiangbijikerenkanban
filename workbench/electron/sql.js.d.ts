declare module 'sql.js' {
  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => Database;
  }
  export interface BindParams {
    [key: string]: string | number | null | Uint8Array;
  }
  export interface QueryExecResult {
    columns: string[];
    values: SqlValue[][];
  }
  export type SqlValue = string | number | null | Uint8Array;
  export interface Statement {
    bind(params?: BindParams | SqlValue[]): boolean;
    step(): boolean;
    getAsObject(): Record<string, SqlValue>;
    free(): void;
  }
  export interface Database {
    run(sql: string, params?: SqlValue[]): Database;
    exec(sql: string): QueryExecResult[];
    prepare(sql: string): Statement;
    export(): Uint8Array;
    close(): void;
  }
  export default function initSqlJs(config?: { locateFile?: (file: string) => string }): Promise<SqlJsStatic>;
}
