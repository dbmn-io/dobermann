// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DBMN's own theme: the brand's dark, and what Follow system wears on a dark computer until another
 * is picked (theme-choice.ts). First-party: written here, not read from Omarchy (the bundled Omarchy
 * themes are omarchy-themes.generated.ts, which an import rewrites).
 *
 * The same shape as an Omarchy palette, so it goes through the same template (omarchy-vscode-theme.ts)
 * and every screen wears it as it wears the others. Chosen for that template:
 *   muted           a fill and an edge there (the secondary button, an input's border) as well as quiet text:
 *                   dark enough that the page's text reads on it (7.6:1). Quiet text is lifted from it
 *                   until it reads on the page (button-contrast.js), as on every theme.
 *   dark_foreground text that is switched off: left out, it would be the page's own text colour.
 *   orange          left out: the palette's yellow, so a warning is not the brand's accent.
 * The accent takes dark text (the page's background on it, 6.6:1); pale text on it does not read (2.3:1).
 *
 * Links are the accent, not the palette's blue as on the Omarchy themes (6.6:1 on the page): DBMN_THEME.tokens,
 * laid over what the template gives.
 */
import { omarchyPaletteSchema, resolvePalette, type OmarchyPalette } from './omarchy-palette';

export const DBMN_THEME_SLUG = 'dbmn';
export const DBMN_THEME_LABEL = 'DBMN';

/** The palette as written: the rest is derived as Omarchy derives it (resolvePalette). */
export const DBMN_THEME_COLORS: Readonly<Record<string, string>> = {
    mode: 'dark',
    accent: '#FF6B1A',
    background: '#121212',
    foreground: '#EFE3CE',
    dark_foreground: '#6B6359',
    muted: '#4A443C',
    selection: '#3A2213',
    red: '#F2453D',
    yellow: '#FFB000',
    green: '#5CC98A',
    cyan: '#4FC4C4',
    blue: '#5AA9E6',
    magenta: '#B98CE0'
};

/** A link under the pointer: the accent, a step lighter. */
const DBMN_LINK_ACTIVE = '#FF8A47';

export const DBMN_THEME: { slug: string; label: string; palette: OmarchyPalette; tokens: Readonly<Record<string, string>> } = {
    slug: DBMN_THEME_SLUG,
    label: DBMN_THEME_LABEL,
    palette: omarchyPaletteSchema.parse(resolvePalette({ ...DBMN_THEME_COLORS })),
    tokens: {
        '--vscode-textLink-foreground': DBMN_THEME_COLORS.accent,
        '--vscode-textLink-activeForeground': DBMN_LINK_ACTIVE
    }
};
