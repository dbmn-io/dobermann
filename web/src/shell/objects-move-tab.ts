// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Objectify in the web app (dobermann#74): the shared ObjectsMoveController (src/screens/objects-move).
 */
import { ScreenSession } from '../../../src/screens/screen-session';
import type { HubTab, TabChannel } from '../../../src/screens/hub/hub.ports';
import { ObjectsMoveController, type ObjectsMovePorts } from '../../../src/screens/objects-move/objects-move.controller';
import { buildObjectsMovePage } from '../../../src/screens/objects-move/objects-move-page';
import { asset, screenHost } from './browser-host';

/** HubTabFactory.objectsMove for the web app. */
export function objectsMoveTab(deps: Omit<ObjectsMovePorts, 'host'>) {
    return async (config: { startId: string; openObject?(id: string): void }, channel: TabChannel): Promise<HubTab> => {
        const session = new ScreenSession({ post: m => channel.post(m) }, screenHost);
        const controller = new ObjectsMoveController(session, { ...deps, host: { openObject: id => config.openObject?.(id) } }, { startId: config.startId });
        return {
            html: buildObjectsMovePage(asset),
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
