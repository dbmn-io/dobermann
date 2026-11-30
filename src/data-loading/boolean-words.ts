// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The words a boolean is read as, in one place: Map's check (format-converter), Validate's tick boxes and the request
 * (template-parser, modifier-executor, data-transformation) agree. 2026-11-25: active/enabled and inactive/disabled
 * passed Map and Validate, then failed the request ("Invalid boolean value: active").
 */
import * as templateRulesScript from '../webviews/shared/template-rules.js';
import { sharedScript } from '../utils/shared-script';

const words = sharedScript<typeof templateRulesScript>(templateRulesScript, 'TemplateRules');
/** (kept with the one template reader, template-rules.js, which Validate's grid loads too) */
export const BOOLEAN_TRUE: string[] = words.BOOLEAN_TRUE;
export const BOOLEAN_FALSE: string[] = words.BOOLEAN_FALSE;
