// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * Business objects in a shared file (dobermann#74): the `objects.json` of a `.dbmn` file (or a `.dbmn.zip`
 * export), and what importing it does to the objects already here.
 *
 * In the file an object names its System (`systemName`), not an id: ids are this install's own (as endpoints
 * since #290). Importing matches an object by its System and name: one that isn't here is added whole; one that
 * is gains the file's variants it doesn't have. A variant with the same body is already here (whatever its name);
 * one whose name is taken by another body is added beside it as "Name (2)", so nothing here is changed or lost.
 */
import { z } from 'zod';
import { BusinessObjectSchema, ObjectVariantSchema, type BusinessObject, type ObjectVariant } from './business-objects';

export const OBJECTS_FILE = 'objects.json';
export const OBJECTS_FILE_VERSION = '1.0.0';

const SharedObjectSchema = z.object({
    name: z.string().min(1),
    systemName: z.string().min(1),
    description: z.string().optional(),
    variants: z.array(ObjectVariantSchema).min(1)
});
export type SharedObject = z.infer<typeof SharedObjectSchema>;
export interface ObjectsFile { version: string; objects: SharedObject[] }

/** The objects asked for, as the file holds them (an object whose System isn't known is left out). */
export function objectsFile(objects: readonly BusinessObject[], systems: ReadonlyArray<{ id: string; name: string }>, ids?: readonly string[]): ObjectsFile {
    const names = new Map(systems.map(s => [s.id, s.name]));
    const wanted = ids ? new Set(ids) : undefined;
    return {
        version: OBJECTS_FILE_VERSION,
        objects: objects
            .filter(o => (!wanted || wanted.has(o.id)) && names.has(o.systemId))
            .map(o => ({ name: o.name, systemName: names.get(o.systemId)!, ...(o.description ? { description: o.description } : {}), variants: o.variants }))
    };
}

/** The objects a file holds (none when it has no objects file); one not as it should be is left out. */
export function readObjectsFile(raw: unknown): SharedObject[] {
    const list = raw && typeof raw === 'object' && Array.isArray((raw as { objects?: unknown }).objects) ? (raw as { objects: unknown[] }).objects : [];
    return list.flatMap(o => { const r = SharedObjectSchema.safeParse(o); return r.success ? [r.data] : []; });
}

/** One object of the file, against what is here. */
export interface ObjectImportRow {
    /** Its key in the file: System and name, lower case. */
    key: string;
    name: string;
    systemName: string;
    status: 'New' | 'Adds variants' | 'Already here';
    /** The variants it would add (all of them for a new object), by the name they would have. */
    adds: string[];
    variants: number;
}

const low = (s: string) => s.trim().toLowerCase();
export const sharedKey = (o: { systemName: string; name: string }) => `${low(o.systemName)}|${low(o.name)}`;
const sameBody = (a: ObjectVariant, b: ObjectVariant) => (a.bodyWithComments || a.body).trim() === (b.bodyWithComments || b.body).trim();

/** The variants of `incoming` that `here` lacks, renamed where a name is taken by another body. */
function newVariants(here: readonly ObjectVariant[], incoming: readonly ObjectVariant[], newId: () => string): ObjectVariant[] {
    const all = [...here];
    const out: ObjectVariant[] = [];
    for (const v of incoming) {
        // (the same body, under any name: already here, as when this file was imported before and a name was taken)
        if (all.some(h => sameBody(h, v))) continue;
        let name = v.name;
        for (let k = 2; all.some(h => low(h.name) === low(name)); k++) name = `${v.name} (${k})`;
        const added = { ...v, id: newId(), name };
        all.push(added);
        out.push(added);
    }
    return out;
}

/** What importing the file's objects would do. `systemIdOf`: the System here of that name (undefined: none yet). */
export function reviewObjects(shared: readonly SharedObject[], here: readonly BusinessObject[], systemIdOf: (name: string) => string | undefined): ObjectImportRow[] {
    let n = 0;
    const id = () => `preview-${n++}`;
    return shared.map(o => {
        const systemId = systemIdOf(o.systemName);
        const existing = systemId ? here.find(h => h.systemId === systemId && low(h.name) === low(o.name)) : undefined;
        const adds = existing ? newVariants(existing.variants, o.variants, id).map(v => v.name) : o.variants.map(v => v.name);
        return {
            key: sharedKey(o), name: o.name, systemName: o.systemName,
            status: !existing ? 'New' : adds.length ? 'Adds variants' : 'Already here',
            adds, variants: o.variants.length
        };
    });
}

/**
 * The objects here after importing the file's ones in `keys` (all when not given): the whole list, for the store.
 * `systemIdOf` must know every System by now (the import made the ones that weren't here).
 */
export function importObjects(shared: readonly SharedObject[], here: readonly BusinessObject[], systemIdOf: (name: string) => string | undefined, newId: (prefix: string) => string, keys?: readonly string[]): { objects: BusinessObject[]; added: number; variantsAdded: number; skipped: string[] } {
    const wanted = keys ? new Set(keys) : undefined;
    const objects = here.map(o => ({ ...o, variants: [...o.variants] }));
    let added = 0, variantsAdded = 0;
    const skipped: string[] = [];
    for (const o of shared) {
        if (wanted && !wanted.has(sharedKey(o))) continue;
        const systemId = systemIdOf(o.systemName);
        if (!systemId) { skipped.push(`${o.name}: no System "${o.systemName}"`); continue; }
        const existing = objects.find(h => h.systemId === systemId && low(h.name) === low(o.name));
        if (existing) {
            const more = newVariants(existing.variants, o.variants, () => newId('var'));
            existing.variants.push(...more);
            variantsAdded += more.length;
            continue;
        }
        const made = BusinessObjectSchema.parse({
            id: newId('obj'), name: o.name, systemId, ...(o.description ? { description: o.description } : {}),
            variants: o.variants.map(v => ({ ...v, id: newId('var') }))
        });
        objects.push(made);
        added++;
        variantsAdded += made.variants.length;
    }
    return { objects, added, variantsAdded, skipped };
}
