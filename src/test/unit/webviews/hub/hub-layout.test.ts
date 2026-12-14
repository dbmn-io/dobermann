// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
import { expect } from 'chai';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const HubLayoutMath = require('../../../../webviews/hub/hub-layout');

// GitHub Issue #349: the list panel (L2) is a drawer over the tab content.
// These helpers size it, decide which list actions close it, and map tabs
// to the rail item that owns them.

describe('hub-layout — drawer maths (Issue #349)', () => {
    const { MIN_DRAWER_W, DRAWER_GUTTER_W, DEFAULT_DRAWER_W, PREVIEW_CLOSE_DELAY_MS } = HubLayoutMath;

    describe('clampDrawerWidth', () => {
        it('passes a width that fits straight through', () => {
            expect(HubLayoutMath.clampDrawerWidth(400, 1600)).to.equal(400);
        });
        it('never goes below the minimum', () => {
            expect(HubLayoutMath.clampDrawerWidth(100, 1600)).to.equal(MIN_DRAWER_W);
        });
        it('leaves a gutter of tab content showing', () => {
            expect(HubLayoutMath.clampDrawerWidth(2000, 900)).to.equal(900 - DRAWER_GUTTER_W);
        });
        it('the minimum wins when the space is too narrow for both', () => {
            expect(HubLayoutMath.clampDrawerWidth(360, 200)).to.equal(MIN_DRAWER_W);
        });
        it('falls back to the default for a missing or bad width', () => {
            expect(HubLayoutMath.clampDrawerWidth(undefined, 1600)).to.equal(DEFAULT_DRAWER_W);
            expect(HubLayoutMath.clampDrawerWidth(NaN, 1600)).to.equal(DEFAULT_DRAWER_W);
            expect(HubLayoutMath.clampDrawerWidth(0, 1600)).to.equal(DEFAULT_DRAWER_W);
        });
    });

    describe('dockedDrawerWidth (a pinned drawer sits beside the tab)', () => {
        const { MIN_DOCKED_CONTENT_W } = HubLayoutMath;
        it('keeps the requested width when the tab still has its room', () => {
            expect(HubLayoutMath.dockedDrawerWidth(360, 1400)).to.equal(360);
        });
        it('narrows the drawer so the tab keeps its least width', () => {
            expect(HubLayoutMath.dockedDrawerWidth(600, 900)).to.equal(900 - MIN_DOCKED_CONTENT_W);
        });
        it('is null when the narrowest drawer and the least tab do not both fit', () => {
            expect(HubLayoutMath.dockedDrawerWidth(360, MIN_DRAWER_W + MIN_DOCKED_CONTENT_W - 1)).to.equal(null);
            expect(HubLayoutMath.dockedDrawerWidth(360, MIN_DRAWER_W + MIN_DOCKED_CONTENT_W)).to.equal(MIN_DRAWER_W);
        });
    });

    describe('drawerCloseDelay', () => {
        it('closes at once for actions that open or focus a tab', () => {
            for (const type of ['openEndpointAsTab', 'openEnvironmentAsTab', 'openTransaction',
                'openBatchAsTab', 'runEndpoint', 'addEndpoint', 'addEnvironment']) {
                expect(HubLayoutMath.drawerCloseDelay({ type }), type).to.equal(0);
            }
        });
        it('waits out the double-click window for a catalogue preview', () => {
            expect(HubLayoutMath.drawerCloseDelay({ type: 'openEndpointAsTab', preview: true }))
                .to.equal(PREVIEW_CLOSE_DELAY_MS);
            expect(HubLayoutMath.drawerCloseDelay({ type: 'openEndpointAsTab', preview: false })).to.equal(0);
        });
        it('leaves the drawer open for everything else', () => {
            for (const type of ['searchTransactionContent', 'transactionAction', 'bulkDeleteEndpoints',
                'bulkDeleteTransactions', 'setHubPreferences', 'requestCloseEditors']) {
                expect(HubLayoutMath.drawerCloseDelay({ type }), type).to.equal(null);
            }
            expect(HubLayoutMath.drawerCloseDelay(undefined)).to.equal(null);
        });
    });

    describe('sectionForTab', () => {
        it('maps each tab type to the list that owns it', () => {
            expect(HubLayoutMath.sectionForTab({ type: 'endpoint' })).to.equal('catalogue');
            expect(HubLayoutMath.sectionForTab({ type: 'batch' })).to.equal('catalogue');
            // (a batch's Console in its Run Batch tab's place stays on Endpoints; one opened from History is History's)
            expect(HubLayoutMath.sectionForTab({ type: 'batchConsole', from: 'batch' })).to.equal('catalogue');
            expect(HubLayoutMath.sectionForTab({ type: 'batchConsole' })).to.equal('transactions');
            expect(HubLayoutMath.sectionForTab({ type: 'environment' })).to.equal('environments');
            expect(HubLayoutMath.sectionForTab({ type: 'console' })).to.equal('transactions');
            expect(HubLayoutMath.sectionForTab({ type: 'batchConsole' })).to.equal('transactions');
        });
        it('page tabs map to their own rail item', () => {
            expect(HubLayoutMath.sectionForTab({ type: 'page', refId: 'settings' })).to.equal('settings');
        });
        it('returns null for no tab or an unknown type', () => {
            expect(HubLayoutMath.sectionForTab(null)).to.equal(null);
            expect(HubLayoutMath.sectionForTab({ type: 'mystery' })).to.equal(null);
        });
    });

    describe('isPageTabId', () => {
        it('matches page:* ids only', () => {
            expect(HubLayoutMath.isPageTabId('page:settings')).to.equal(true);
            expect(HubLayoutMath.isPageTabId('endpoint:settings')).to.equal(false);
            expect(HubLayoutMath.isPageTabId(undefined)).to.equal(false);
        });
    });
});

// The header (2026-12-06): the environment beside the logo, the search box in the centre of the bar.
describe('hub-layout: the header\'s search box and environment', () => {
    describe('searchBoxFit', () => {
        it('sits in the centre of the bar, full width, while there is room', () => {
            expect(HubLayoutMath.searchBoxFit({ gapLeft: 200, gapRight: 1300, centre: 720 })).to.deep.equal({ left: 510, width: 420, icon: false });
        });
        it('a wide environment moves it right, still full width', () => {
            expect(HubLayoutMath.searchBoxFit({ gapLeft: 696, gapRight: 1300, centre: 720 })).to.deep.equal({ left: 708, width: 420, icon: false });
        });
        it('then it narrows to the room there is', () => {
            expect(HubLayoutMath.searchBoxFit({ gapLeft: 696, gapRight: 963, centre: 550 })).to.deep.equal({ left: 708, width: 243, icon: false });
        });
        it('and with no room for a box it is its icon, clear of both neighbours', () => {
            const fit = HubLayoutMath.searchBoxFit({ gapLeft: 611, gapRight: 663, centre: 400 });
            expect(fit).to.deep.equal({ left: 623, width: 28, icon: true });
            expect(fit.left + fit.width).to.be.at.most(663 - 12);
        });
        it('a narrow window with a short name: pushed left of centre rather than under the state at the right', () => {
            const fit = HubLayoutMath.searchBoxFit({ gapLeft: 197, gapRight: 423, centre: 400 });
            expect(fit.icon).to.equal(false);
            expect(fit.left + fit.width).to.be.at.most(423 - 12);
        });
    });

    describe('foldHeaderVariables', () => {
        it('never with no variables', () => {
            expect(HubLayoutMath.foldHeaderVariables({ start: 122, end: 200, nameWidth: 300, variables: 0 })).to.equal(false);
        });
        it('not while the name, each variable and the search\'s icon fit', () => {
            expect(HubLayoutMath.foldHeaderVariables({ start: 122, end: 663, nameWidth: 150, variables: 3 })).to.equal(false);
        });
        it('folds when they do not', () => {
            expect(HubLayoutMath.foldHeaderVariables({ start: 122, end: 423, nameWidth: 150, variables: 3 })).to.equal(true);
            expect(HubLayoutMath.foldHeaderVariables({ start: 122, end: 450, nameWidth: 150, variables: 1 }), 'one variable needs less').to.equal(false);
        });
    });
});
