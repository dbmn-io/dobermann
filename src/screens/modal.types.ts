// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The DbmnModal contract between a screen's host and its webview (shared/dbmn-modal.js).
 * Core: used by ScreenSession in VS Code and the web app alike. Moved from
 * services/ui/dbmn-prompts.ts, which re-exports it.
 */
export interface DbmnModalSpec {
    title?: string;
    body?: string;
    fields?: Array<{
        id: string;
        type?: 'text' | 'email' | 'password' | 'number' | 'textarea' | 'select' | 'radio' | 'choices';
        label?: string;
        value?: string;
        placeholder?: string;
        autoFocus?: boolean;
        // For 'select', 'radio' and 'choices' (a few values side by side, one picked): the choices. `description` (radio only)
        // renders a muted sub-line under the option label; `group` (select
        // only) puts the option under that heading; `icon` (radio only) an icon from icons.js before the label.
        options?: Array<{ value: string; label: string; description?: string; group?: string; icon?: string }>;
        /** Text fields: values offered as it is typed in, filtered by the typing; any text can still be typed. */
        suggestions?: string[];
        /** A quiet line under the field; an action can rewrite it and keep the modal open (modalNotesError). */
        note?: string;
        /** Fields given one `row` share a line; the first one's `rowLabel` heads it. */
        row?: string;
        rowLabel?: string;
        /** Checked when the primary action is clicked (shared/dbmn-modal.js validateField). */
        /** Shown only while one of these holds: each names fields and the values that show this one ({ system: ['__new__'] }). */
        showWhen?: Array<Record<string, string[]>>;
        validate?: { required?: boolean; integer?: boolean; min?: number; max?: number; pattern?: string; message?: string };
    }>;
    actions: Array<{
        id: string;
        label: string;
        variant?: 'primary' | 'secondary' | 'danger';
        /** Optional async callback. When present, the modal stays open while
         *  this runs (spinner on the clicked button, all buttons disabled).
         *  Resolves → modal dismisses with this action's `id`. Rejects →
         *  modal dismisses and the bridge promise rejects with the error,
         *  so the caller can surface it (typically in a follow-up modal), unless
         *  the error carries `fieldErrors` or a `wait` (modalWaitError): then
         *  the modal stays open and shows them. */
        onSubmit?: (fields: Record<string, string>) => Promise<void>;
    }>;
    dismissible?: boolean;
    size?: 'sm' | 'md' | 'lg';
    /** Two-column field layout for modals with many inputs. */
    columns?: 1 | 2;
    /** Issue #302: footer Paste button (and Ctrl+V in any field) fills every
     *  matching field from a copied spreadsheet row, header + data row.
     *  Handled in shared/dbmn-modal.js. */
    rowPaste?: boolean;
    /** In help mode the modal title opens https://dbmn.io/docs/<doc>/#<section>. */
    help?: { doc: string; section?: string; title?: string };
    /** The fields the host fills from the others, by id (Run API: a template's `if:@picked=@ordered 'OK'`): asked on
     *  open and as the fields change; those show the value, read-only. What was typed in them is what is returned. */
    onFieldsChange?: (fields: Record<string, string>) => Promise<Record<string, FilledField>>;
    /** Earlier runs' values, newest first, the fields filled from the first: ‹ › in the header (Alt+↑ / Alt+↓) put
     *  another run's in every field, and Clear empties them (services/run-values). */
    history?: { runs: Array<{ at: number; values: Record<string, string> }> };
}

/** What the host fills a field with: a value, or several to pick from (a lookup with more than one match). `own`: the pick is
 *  the field's value; else the field is what is looked up, and the pick comes back as `pick:<field id>`. */
export type FilledField = string | { options: string[]; value: string; own: boolean };

export interface DbmnModalResult {
    actionId: string;
    fields: Record<string, string>;
}

/** Anything that can host a DbmnModal — typically a `WebviewBase` instance
 *  so the modal opens in its own panel rather than the Hub. */
export interface ModalHost {
    showModal(spec: DbmnModalSpec): Promise<DbmnModalResult>;
}

/**
 * "Not yet: try again in N seconds." An action's `onSubmit` throws an error carrying this (see
 * modalWaitError) and the modal stays open, with that action's button off and the field's line
 * counting down, `{seconds}` in `text` read as "47 seconds", until it can be pressed again.
 */
export interface ModalWait {
    actionId: string;
    field: string;
    seconds: number;
    text: string;
}

export function modalWaitError(wait: ModalWait): Error & { wait: ModalWait } {
    const error = new Error(wait.text.replace('{seconds}', `${wait.seconds} seconds`)) as Error & { wait: ModalWait };
    error.wait = wait;
    return error;
}

/**
 * An action that only reports (a rule's Try): its `onSubmit` throws this and the modal stays open,
 * with each text under its field (`{ when: 'Finds 3 of 120 responses' }`).
 */
export function modalNotesError(notes: Record<string, string>): Error & { notes: Record<string, string> } {
    const error = new Error(Object.values(notes).join(' ')) as Error & { notes: Record<string, string> };
    error.notes = notes;
    return error;
}
