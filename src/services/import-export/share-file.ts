// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Share (dobermann#74): a `.dbmn` file holding business objects, with the endpoints that send them if asked. The
 * same archive an export writes (endpoints.json and the rest), named `.dbmn`, with `objects.json` in it. Import
 * reads either. Copy to Share and Export stay as they are: this is beside them.
 */
import type { BusinessObject } from '../../data-loading/business-objects';
import { objectsFile } from '../../data-loading/objects-share';
import type { ExportResult, IImportExportService } from './import-export.service.interface';

export interface ShareRequest {
    objectIds: string[];
    endpointIds: string[];
    /** Without its extension: the object's name, usually. */
    filename: string;
}

/** A name a file can carry on every system: no slashes, colons or the like. */
export function fileNameOf(name: string): string {
    return name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'dbmn';
}

export async function shareFile(
    service: Pick<IImportExportService, 'exportToZip'>,
    objects: readonly BusinessObject[],
    systems: ReadonlyArray<{ id: string; name: string }>,
    request: ShareRequest
): Promise<ExportResult> {
    return service.exportToZip({
        endpoints: request.endpointIds,
        environments: [],
        includeConsoleSettings: true,
        includeCredentials: false,
        objects: objectsFile(objects, systems, request.objectIds),
        extension: 'dbmn',
        filename: fileNameOf(request.filename)
    });
}
