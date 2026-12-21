/**
 * The `psql` read grammar.
 *
 * Only `--list` and a single `-c` statement that starts with a read keyword and
 * carries no write keyword are reads. `--file` runs a script this module cannot
 * read, and a session without `-c` can run anything.
 *
 * @module @kara/dsh-vault-secrets/classify/psql
 */
import { flagValue, hasFlag } from './shared.js';
/** SQL that only reads. The statement has to start with one of these. */
const SQL_READ_START = /^(?:select|show|explain|values|table|with)\b/;
/** SQL that writes, anywhere in the statement. */
const SQL_WRITE_WORD = /\b(?:insert|update|delete|drop|create|alter|grant|revoke|truncate|copy|vacuum|reindex|cluster|refresh|comment|call|do|set|reset|discard|listen|notify|prepare|execute|deallocate|lock|into)\b/;
/**
 * Classify a `psql` command line.
 *
 * @param tokens - arguments after the program name
 * @returns read/write verdict with its reason
 */
export function classifyPsql(tokens) {
    if (hasFlag(tokens, ['-f', '--file'])) {
        return { read: false, reason: 'psql --file runs a script this module cannot read' };
    }
    if (hasFlag(tokens, ['-l', '--list']))
        return { read: true, reason: 'psql --list lists databases' };
    const command = flagValue(tokens, ['-c', '--command']);
    if (command === undefined) {
        return { read: false, reason: 'psql without -c opens a session that can run anything' };
    }
    const statement = String(command).trim();
    if (statement.length === 0)
        return { read: false, reason: 'psql -c with an empty statement' };
    const body = statement.replace(/;\s*$/, '');
    if (body.includes(';'))
        return { read: false, reason: 'psql -c with more than one statement' };
    if (!SQL_READ_START.test(body.toLowerCase())) {
        return { read: false, reason: 'the SQL statement does not start with a read keyword' };
    }
    const hit = SQL_WRITE_WORD.exec(body.toLowerCase());
    if (hit !== null)
        return { read: false, reason: `the SQL statement contains "${hit[0]}"` };
    return { read: true, reason: 'the SQL statement only reads' };
}
