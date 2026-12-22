// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A built body keeps the template's key order, at every level.
 *
 * The generators build some objects in pieces (an item without its repeated array, then the array added back), so
 * the array used to land last. A body that reads like its template is easier to check by eye and compares line by
 * line, and an API that reads in order gets what the template says.
 */

type JsonObject = Record<string, unknown>;

function isPlainObject(value: unknown): value is JsonObject {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Put `value`'s keys in `template`'s order, in place, all the way down: the template's keys first, in its order,
 * then any others as they were. An array's items follow the template array's first item. Returns `value`.
 */
export function orderKeysLikeTemplate<T>(value: T, template: unknown): T {
    if (Array.isArray(value)) {
        const itemTemplate = Array.isArray(template) ? template[0] : undefined;
        if (itemTemplate !== undefined) {
            for (const item of value) orderKeysLikeTemplate(item, itemTemplate);
        }
        return value;
    }
    if (!isPlainObject(value) || !isPlainObject(template)) return value;

    const obj: JsonObject = value;
    const inTemplate = (key: string) => Object.prototype.hasOwnProperty.call(template, key);
    const keys = Object.keys(obj);
    for (const key of keys) {
        if (inTemplate(key)) orderKeysLikeTemplate(obj[key], template[key]);
    }
    const ordered = [...Object.keys(template).filter(k => keys.includes(k)), ...keys.filter(k => !inTemplate(k))];
    if (ordered.every((k, i) => k === keys[i])) return value;

    const entries = ordered.map(k => [k, obj[k]] as const);
    for (const key of keys) delete obj[key];
    for (const [key, v] of entries) obj[key] = v;
    return value;
}

/** The template parsed, or undefined when it is not JSON (nothing to order by). */
export function parseTemplateForOrder(template: string | undefined): unknown {
    if (!template) return undefined;
    try { return JSON.parse(template); } catch { return undefined; }
}
