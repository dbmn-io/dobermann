// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * #428, #62: why a transaction is on the Error tab — src/webviews/shared/console-error-reason.js.
 * A 200 a response rule flagged says which rule, and Error or Warning, never a bare ERROR.
 */
import { expect } from 'chai';
import * as fs from 'fs';
import * as path from 'path';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Reasons = require('../../../../webviews/shared/console-error-reason');

const flagged = {
    httpStatus: 200,
    status: 'error',
    data: { success: false },
    metadata: { status: 'error', testStatus: 'failed', errorMessage: 'Not authorized to update this record', rule: { when: '@success=false', flag: 'error', savedOn: 'system' } }
};
const warned = {
    httpStatus: 200,
    status: 'error',
    data: { success: true },
    metadata: { status: 'error', testStatus: 'failed', errorMessage: 'Description cut', rule: { when: '@messages.Type=WARN', flag: 'warning', savedOn: 'endpoint' } }
};
const serverError = { httpStatus: 400, status: 'error', data: { message: 'Bad' }, metadata: { status: 'error', errorMessage: 'HTTP 400: Bad Request' } };
const completed = { httpStatus: 200, status: 'completed', data: { success: true }, metadata: { status: 'completed' } };

describe('Console error reasons (#428, #62)', () => {
    it('a 200 a rule flagged has the rule, its severity, and the reason it read', () => {
        expect(Reasons.ruleOf(flagged)).to.deep.equal({ when: '@success=false', flag: 'error', savedOn: 'system' });
        expect(Reasons.severityOf(flagged)).to.equal('Error');
        expect(Reasons.severityOf(warned)).to.equal('Warning');
        expect(Reasons.reasonFor(flagged)).to.equal('Not authorized to update this record');
    });

    it('a server error has no rule, and says its status', () => {
        expect(Reasons.ruleOf(serverError)).to.equal(null);
        expect(Reasons.severityOf(serverError)).to.equal('');
        expect(Reasons.reasonFor(serverError)).to.equal('HTTP 400: Bad Request');
        expect(Reasons.reasonFor({ httpStatus: 503, status: 'error', metadata: {} })).to.equal('HTTP 503');
        expect(Reasons.reasonFor({ httpStatus: '-', status: 'error', metadata: {} })).to.equal('No response');
    });

    it('a completed transaction has no reason and no rule', () => {
        expect(Reasons.ruleOf(completed)).to.equal(null);
        expect(Reasons.reasonFor(completed)).to.equal('');
        expect(Reasons.ruleOf({ ...completed, metadata: { status: 'completed', rule: { when: '@x=1', flag: 'error' } } }), 'only an error has one').to.equal(null);
    });

    it('the Error tab gets Reason first, then Severity and Rule when a rule flagged any row', () => {
        const row = (response: unknown, values: Record<string, unknown>) => {
            Object.defineProperty(values, '__response', { value: response, enumerable: false });
            return values;
        };
        const rowA = row(flagged, { 'data.success': false });
        const rowB = row(serverError, { 'data.message': 'Bad' });
        const rowC = row(warned, { 'data.success': true });
        const columns = [{ id: 'httpStatus', name: 'Http Status' }, { id: 'data.success', name: 'Success' }];

        const withReason = Reasons.withReasonColumn([rowA, rowB, rowC], columns);

        expect(withReason.map((c: { id: string }) => c.id)).to.deep.equal([Reasons.REASON_COLUMN_ID, Reasons.SEVERITY_COLUMN_ID, Reasons.RULE_COLUMN_ID, 'httpStatus', 'data.success']);
        expect(withReason.slice(0, 3).map((c: { name: string }) => c.name)).to.deep.equal(['Reason', 'Severity', 'Rule']);
        expect([rowA, rowB, rowC].map(r => [r[Reasons.REASON_COLUMN_ID], r[Reasons.SEVERITY_COLUMN_ID], r[Reasons.RULE_COLUMN_ID]])).to.deep.equal([
            ['Not authorized to update this record', 'Error', '@success=false'],
            ['HTTP 400: Bad Request', '', ''],
            ['Description cut', 'Warning', '@messages.Type=WARN']
        ]);
        expect(Reasons.withReasonColumn([rowA], withReason), 'never twice').to.have.length(5);
    });

    it('no rule flagged any row: Reason alone', () => {
        const rowB: Record<string, unknown> = { 'data.message': 'Bad' };
        Object.defineProperty(rowB, '__response', { value: serverError, enumerable: false });
        expect(Reasons.withReasonColumn([rowB], [{ id: 'httpStatus' }]).map((c: { id: string }) => c.id)).to.deep.equal([Reasons.REASON_COLUMN_ID, 'httpStatus']);
    });

    it('Reason, Severity and Rule go into the View once, first; then moved or hidden they stay so (James, 2026-12-16)', () => {
        const row = (response: unknown) => {
            const values: Record<string, unknown> = {};
            Object.defineProperty(values, '__response', { value: response, enumerable: false });
            return values;
        };
        const rows = [row(flagged), row(serverError)];
        const view: { columns: Array<{ id: string; source?: string }>; errorColumns?: string[] } = { columns: [{ id: 'httpStatus' }, { id: 'data.success' }] };
        const ids = () => view.columns.map(c => c.id);

        expect(Reasons.placeInView(view, rows)).to.equal(true);
        expect(ids()).to.deep.equal(['__reason', '__severity', '__rule', 'httpStatus', 'data.success']);
        expect(Reasons.placeInView(view, rows), 'once').to.equal(false);

        // Moved after httpStatus, and Rule hidden: the View keeps it so, and the tab draws it so
        view.columns = [{ id: 'httpStatus' }, { id: '__reason' }, { id: '__severity' }, { id: 'data.success' }];
        expect(Reasons.placeInView(view, rows)).to.equal(false);
        const drawn = Reasons.withReasonColumn(rows, view.columns.map(c => ({ id: c.id, name: c.id })), view.errorColumns);
        expect(drawn.map((c: { id: string }) => c.id)).to.deep.equal(['httpStatus', '__reason', '__severity', 'data.success']);
        expect(drawn.map((c: { name: string }) => c.name)).to.deep.equal(['httpStatus', 'Reason', 'Severity', 'data.success']);
    });

    it('a View given Reason alone gets Severity and Rule beside it when a rule first flags a row; a read-only View is left alone', () => {
        const row = (response: unknown) => {
            const values: Record<string, unknown> = {};
            Object.defineProperty(values, '__response', { value: response, enumerable: false });
            return values;
        };
        const view: { columns: Array<{ id: string }>; errorColumns?: string[] } = { columns: [{ id: 'httpStatus' }] };
        Reasons.placeInView(view, [row(serverError)]);
        view.columns = [{ id: 'httpStatus' }, { id: '__reason' }];
        Reasons.placeInView(view, [row(flagged)]);
        expect(view.columns.map(c => c.id)).to.deep.equal(['httpStatus', '__reason', '__severity', '__rule']);
        const fixed = { columns: [{ id: 'httpStatus' }], isReadOnly: true };
        expect(Reasons.placeInView(fixed, [row(flagged)])).to.equal(false);
        expect(fixed.columns).to.have.length(1);
    });

    it('the Console page loads it', () => {
        const root = path.resolve(__dirname, '../../../../../src');
        expect(fs.readFileSync(path.join(root, 'webviews/console/console.html'), 'utf8')).to.contain('{{CONSOLE_ERROR_REASON_URI}}');
        expect(fs.readFileSync(path.join(root, 'screens/console/console-page.ts'), 'utf8'))
            .to.contain("CONSOLE_ERROR_REASON_URI: 'shared/console-error-reason.js'");
    });
});
