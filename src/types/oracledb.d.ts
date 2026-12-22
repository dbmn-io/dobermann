// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The part of `oracledb` (Oracle's driver, Thin mode) that DBMN's Oracle driver uses (dobermann#75). Declared here:
 * @types/oracledb needs TypeScript 5.2's `esnext.disposable` lib, newer than this project's.
 */
declare module 'oracledb' {
    namespace oracledb {
        interface DbType { num: number; name: string }
        interface Metadata<T = unknown> {
            name: string;
            dbType?: DbType;
            dbTypeName?: string;
            /** (the row type, unused here) */
            readonly __row?: T;
        }
        interface FetchTypeHandlerReturn { type: number }
        interface ResultSet<T> {
            getRows(count: number): Promise<T[]>;
            close(): Promise<void>;
        }
        interface Result<T> {
            rows?: T[];
            metaData?: Metadata<T>[];
            resultSet?: ResultSet<T>;
        }
        interface ExecuteOptions {
            resultSet?: boolean;
            outFormat?: number;
            fetchTypeHandler?(meta: Metadata<unknown>): FetchTypeHandlerReturn | undefined;
        }
        type BindParameters = Record<string, unknown> | unknown[];
        interface Connection {
            callTimeout: number;
            module: string;
            readonly oracleServerVersionString: string;
            execute<T = unknown>(sql: string, binds?: BindParameters, options?: ExecuteOptions): Promise<Result<T>>;
            break(): Promise<void>;
            rollback(): Promise<void>;
            close(): Promise<void>;
        }
        interface ConnectionAttributes {
            user: string;
            password: string;
            connectString: string;
            connectTimeout?: number;
        }
        function getConnection(attributes: ConnectionAttributes): Promise<Connection>;
        const OUT_FORMAT_OBJECT: number;
        const STRING: number;
        const BUFFER: number;
        const DB_TYPE_NUMBER: DbType;
        const DB_TYPE_BINARY_DOUBLE: DbType;
        const DB_TYPE_BINARY_FLOAT: DbType;
        const DB_TYPE_DATE: DbType;
        const DB_TYPE_TIMESTAMP: DbType;
        const DB_TYPE_TIMESTAMP_TZ: DbType;
        const DB_TYPE_TIMESTAMP_LTZ: DbType;
        const DB_TYPE_CLOB: DbType;
        const DB_TYPE_NCLOB: DbType;
        const DB_TYPE_BLOB: DbType;
    }
    export = oracledb;
}
