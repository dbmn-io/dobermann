// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An endpoint's header of the same name as one of the environment's is sent in its place (James, 2026-12-24: "make
 * sure we're sending the correct header when we have an override"). Names match whatever their case, as HTTP's do:
 * an environment's `org` and the endpoint's `Org` go out once, the endpoint's. The endpoint's turned off is
 * nothing, as any row turned off: the environment's is sent.
 */
import { expect } from 'chai';
import { ExecutionHeaderPreparationService } from '../../../../services/headers/execution-header-preparation.service';
import type { APIEndpointConfig } from '../../../../apiConfigManager';
import type { EnvironmentConfig } from '../../../../environmentManager';

describe("An endpoint's header in place of the environment's", () => {
    const environment = {
        id: 'env', name: 'Local', baseUrl: 'http://127.0.0.1',
        headers: { org: { value: '{{ENV:org}}', enabled: true }, sentBy: { value: 'dbmn', enabled: true }, quiet: { value: 'x', enabled: false } },
        variables: { org: '100' }
    } as unknown as EnvironmentConfig;
    const run = async (headers: unknown, useEnvironmentHeaders?: boolean, environmentHeadersOff?: string[]) => {
        const endpoint = { id: 'e', name: 'Get', method: 'GET', path: '/x', headers, useEnvironmentHeaders, environmentHeadersOff } as unknown as APIEndpointConfig;
        const prepared = await new ExecutionHeaderPreparationService().prepareHeadersWithVariables(endpoint, environment, { org: '100' });
        return prepared.headers as Record<string, string>;
    };

    it("sends the environment's headers when the endpoint has none of its own", async () => {
        expect(await run(undefined)).to.deep.equal({ org: '100', sentBy: 'dbmn' });
    });

    it("sends the endpoint's value in place of the environment's, once", async () => {
        expect(await run({ org: { value: '880', enabled: true } })).to.deep.equal({ org: '880', sentBy: 'dbmn' });
    });

    it('matches the name whatever its case, and sends it as the endpoint spells it', async () => {
        expect(await run({ Org: { value: '880', enabled: true } })).to.deep.equal({ Org: '880', sentBy: 'dbmn' });
    });

    // James, 2026-12-24: an environment's value goes only where it is named
    it("a plain {{org}} in the endpoint's own header is left to fill in; {{ENV:org}} there is the environment's; the environment's own header reads either", async () => {
        expect(await run({ Plain: { value: '{{org}}', enabled: true }, Named: { value: '{{ENV:org}}', enabled: true } }))
            .to.deep.equal({ org: '100', sentBy: 'dbmn', Plain: '{{org}}', Named: '100' });
        const own = { ...environment, headers: { org: { value: '{{org}}', enabled: true } } } as unknown as EnvironmentConfig;
        const endpoint = { id: 'e', name: 'Get', method: 'GET', path: '/x' } as unknown as APIEndpointConfig;
        expect((await new ExecutionHeaderPreparationService().prepareHeadersWithVariables(endpoint, own, { org: '100' })).headers).to.deep.equal({ org: '100' });
    });

    it("an endpoint's header of that name turned off is nothing: the environment's is sent", async () => {
        expect(await run({ ORG: { value: '880', enabled: false } })).to.deep.equal({ org: '100', sentBy: 'dbmn' });
    });

    it("an endpoint's header turned off with no environment header of its name changes nothing", async () => {
        expect(await run({ trace: { value: 'on', enabled: false } })).to.deep.equal({ org: '100', sentBy: 'dbmn' });
    });

    it("the environment's headers not sent with this endpoint: only its own go", async () => {
        expect(await run({ org: { value: '880', enabled: true } }, false)).to.deep.equal({ org: '880' });
    });

    // The Headers tab's four cases for one header (James, 2026-12-24: the environment's row, its override under it, a
    // tick on each)
    describe("a tick on the environment's row and on its override", () => {
        it('both ticked: the override is sent', async () => {
            expect(await run({ org: { value: '880', enabled: true } }, true, [])).to.deep.equal({ org: '880', sentBy: 'dbmn' });
        });
        it("the override unticked: the environment's is sent", async () => {
            expect(await run({ org: { value: '880', enabled: false } }, true, [])).to.deep.equal({ org: '100', sentBy: 'dbmn' });
        });
        it('both unticked: nothing is sent for it', async () => {
            expect(await run({ org: { value: '880', enabled: false } }, true, ['org'])).to.deep.equal({ sentBy: 'dbmn' });
        });
        it("the environment's unticked, the override ticked: the override is sent", async () => {
            expect(await run({ org: { value: '880', enabled: true } }, true, ['org'])).to.deep.equal({ org: '880', sentBy: 'dbmn' });
        });
        it('an environment header turned off matches whatever its case', async () => {
            expect(await run(undefined, true, ['SENTBY'])).to.deep.equal({ org: '100' });
        });
    });

    it('a legacy endpoint header written as a plain string still wins', async () => {
        expect(await run({ org: '7' })).to.deep.equal({ org: '7', sentBy: 'dbmn' });
    });
});
