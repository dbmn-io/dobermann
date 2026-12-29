// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * An AI assistant's keys and calls on the user's DBMN account (`assistant_keys`, `assistant_calls`; own rows only). A key
 * is made here and shown once: the account keeps its SHA-256, never the key.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AssistantAnswer, AssistantCall, AssistantCalls } from '../../services/assistant/assistant-link';
import { settled } from './settled';

export interface AssistantKey { id: string; name: string; lastUsedAt?: string; createdAt?: string }

/** A call older than this was given up on by its assistant: never done late. */
const STALE_MS = 5 * 60_000;

export async function assistantKeys(client: SupabaseClient): Promise<AssistantKey[]> {
    const { data, error } = await settled(() => client.from('assistant_keys').select('id, name, last_used_at, created_at').order('created_at'));
    if (error) throw new Error(`Could not read your AI assistants: ${error.message}`);
    return ((data ?? []) as Array<{ id: string; name: string; last_used_at: string | null; created_at: string }>).map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, ...(r.last_used_at ? { lastUsedAt: r.last_used_at } : {}) }));
}

/** A new key, in full: the only time it is seen. */
export async function makeAssistantKey(client: SupabaseClient, name: string): Promise<string> {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const key = `dbmn_ai_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));
    const { error } = await settled(() => client.from('assistant_keys').insert({ name: name.slice(0, 60), key_hash: Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') }));
    if (error) throw new Error(`Could not make a key: ${error.message}`);
    return key;
}

export async function removeAssistantKey(client: SupabaseClient, id: string): Promise<void> {
    const { error } = await settled(() => client.from('assistant_keys').delete().eq('id', id));
    if (error) throw new Error(`Could not remove it: ${error.message}`);
}

export function accountAssistantCalls(client: SupabaseClient, userId: string): AssistantCalls {
    return {
        waiting: async () => {
            const { data, error } = await settled(() => client.from('assistant_calls').select('id, tool, args').eq('status', 'waiting')
                .gt('created_at', new Date(Date.now() - STALE_MS).toISOString()).order('created_at'));
            if (error) throw new Error(error.message);
            return (data ?? []) as AssistantCall[];
        },
        take: async id => {
            // (only while it waits: two windows, one takes it)
            const { data, error } = await client.from('assistant_calls').update({ status: 'taken', taken_at: new Date().toISOString() })
                .eq('id', id).eq('status', 'waiting').select('id, tool, args, key:key_id');
            if (error) throw new Error(error.message);
            return (data as AssistantCall[] | null)?.[0];
        },
        answer: async (id, answer: AssistantAnswer) => {
            const { error } = await client.from('assistant_calls').update({ status: 'done', answer, done_at: new Date().toISOString() }).eq('id', id);
            if (error) throw new Error(error.message);
        },
        listen: onCall => {
            const channel = client.channel(`assistant-${Math.random().toString(36).slice(2)}`)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'assistant_calls', filter: `owner_user_id=eq.${userId}` }, onCall)
                .subscribe();
            return () => { void client.removeChannel(channel); };
        }
    };
}
