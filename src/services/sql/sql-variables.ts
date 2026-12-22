// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * SQL endpoints: a {{variable}} is always handed to the database as a value (a bind parameter), never pasted into the
 * query's text, so what a user types when asked can never change what the query does. A variable can stand only where
 * SQL takes a value: inside a quoted string it is refused (LIKE {{Prefix}} works; LIKE '{{Prefix}}%' does not, write
 * LIKE {{Prefix}} || '%'). One inside a comment is left alone.
 */
import { lexSql, SqlTextError } from './sql-text';

export type SqlDialect = 'postgresql' | 'oracle' | 'sqlite';

export interface BoundSql {
    /** The query with each {{variable}} replaced by the engine's parameter ($1, $2…). */
    text: string;
    /** What is inside each parameter's {{ }}, trimmed, in parameter order ($1 is [0]). One entry per distinct variable. */
    variables: string[];
}

/** Replace the query's {{variables}} by parameters. Throws SqlTextError for one inside a string. */
export function bindSqlVariables(sql: string, dialect: SqlDialect = 'postgresql'): BoundSql {
    const tokens = lexSql(sql);
    const variables: string[] = [];
    let text = '';
    for (const t of tokens) {
        if (t.kind === 'string' && /\{\{[^}]*\}\}/.test(t.text)) {
            const name = /\{\{([^}]*)\}\}/.exec(t.text)![1].trim();
            throw new SqlTextError(`{{${name}}} is inside quotes: put it outside them, as a value`, t.line);
        }
        if (t.kind !== 'variable') { text += t.text; continue; }
        const inner = t.text.slice(2, -2).trim();
        if (!inner) throw new SqlTextError('{{ }} has no variable name', t.line);
        let n = variables.indexOf(inner);
        if (n === -1) { variables.push(inner); n = variables.length - 1; }
        text += placeholder(dialect, n + 1);
    }
    return { text, variables };
}

function placeholder(dialect: SqlDialect, n: number): string {
    switch (dialect) {
        case 'postgresql': return '$' + n;
        // SQLite's numbered parameter, bound by position like PostgreSQL's
        case 'sqlite': return '?' + n;
        // Oracle's bind by name, so a variable used twice is one value (by position, each use would need its own)
        case 'oracle': return ':v' + n;
    }
}
