// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A business object's tab in the web app (dobermann#74): the shared ObjectController (src/screens/object).
 */
import { ScreenSession } from '../../../src/screens/screen-session';
import type { ObjectTab, TabChannel } from '../../../src/screens/hub/hub.ports';
import { ObjectController, type ObjectPorts } from '../../../src/screens/object/object.controller';
import { buildObjectPage } from '../../../src/screens/object/object-page';
import { asset, screenHost } from './browser-host';

/** HubTabFactory.object for the web app. */
export function objectTab(deps: Omit<ObjectPorts, 'host'>, share?: NonNullable<ObjectPorts['host']>['share']) {
    return async (config: { id: string; name: string; variantId?: string; openEndpoint?(id: string): void; run?(endpointId: string, variantId: string, how: 'api' | 'batch'): void }, channel: TabChannel): Promise<ObjectTab> => {
        const session = new ScreenSession({ post: m => channel.post(m) }, screenHost);
        const controller = new ObjectController(session, {
            ...deps,
            host: { openEndpoint: id => config.openEndpoint?.(id), run: (e, v, how) => config.run?.(e, v, how), ...(share ? { share } : {}) }
        }, { id: config.id, variantId: config.variantId });
        return {
            html: buildObjectPage(asset, { name: config.name }),
            handle: async message => {
                if (await session.handleShared(message)) return;
                await controller.handleMessage(message as never);
            },
            dispose: () => {
                session.dismissAll();
                controller.dispose();
            }
        };
    };
}
