// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * DBMN's own themes: DBMN Dark, the brand's dark and what is worn until a theme is picked, and DBMN Light,
 * the same brand on warm paper (theme-choice.ts lists the two first). First-party: written here, not read from Omarchy (the bundled Omarchy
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

export interface DbmnTheme {
    slug: string;
    label: string;
    palette: OmarchyPalette;
    /** Laid over what the template gives. */
    tokens: Readonly<Record<string, string>>;
}

export const DBMN_THEME_SLUG = 'dbmn';
export const DBMN_THEME_LABEL = 'DBMN Dark';
export const DBMN_LIGHT_THEME_SLUG = 'dbmn-light';
export const DBMN_LIGHT_THEME_LABEL = 'DBMN Light';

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

/**
 * DBMN Light: the dark one turned over. Warm paper for the page (the dark theme's cream, lighter), its
 * near-black for the text, and the same orange for buttons, which keeps its dark text (6.6:1).
 *   The orange does not read as text on paper (2.5:1), so links are a burnt orange (5.4:1; 7.2:1 under
 *   the pointer), and the status colours are each darkened until they read on the page (4.5:1 or more).
 *   muted is a fill and an edge, as on the dark: pale enough that the page's text reads on it (10:1).
 */
export const DBMN_LIGHT_THEME_COLORS: Readonly<Record<string, string>> = {
    mode: 'light',
    accent: '#FF6B1A',
    background: '#F7F1E5',
    foreground: '#1A1714',
    dark_foreground: '#9A9082',
    muted: '#CFC4B0',
    selection: '#FFD6BA',
    red: '#B8261E',
    yellow: '#8A5A00',
    green: '#25703F',
    cyan: '#0E7373',
    blue: '#1B64A6',
    magenta: '#7A48B0'
};

/** A link under the pointer: the accent, a step lighter. */
const DBMN_LINK_ACTIVE = '#FF8A47';
/** On paper: a link, and a link under the pointer. */
const DBMN_LIGHT_LINK = '#A8410A';
const DBMN_LIGHT_LINK_ACTIVE = '#8A3408';

/**
 * The main action's shimmer, three button-widths wide (buttons.css slides it across on hover): the last third,
 * shown at rest, is the button's own orange, so nothing shows; the middle carries a slanted band of the yellow, the
 * reflection that crosses the button left to right; the first third is where it settles, the orange warmed
 * towards the yellow.
 */
const DBMN_BUTTON_SHIMMER = 'linear-gradient(115deg, #FF9F12 0%, #FF8A1F 30%, #FF8A1F 37%, #FFB000 46%, #FFD766 50%, #FFB000 54%, #FF6B1A 63%, #FF6B1A 100%)';

export const DBMN_THEME: DbmnTheme = {
    slug: DBMN_THEME_SLUG,
    label: DBMN_THEME_LABEL,
    palette: omarchyPaletteSchema.parse(resolvePalette({ ...DBMN_THEME_COLORS })),
    tokens: {
        '--vscode-textLink-foreground': DBMN_THEME_COLORS.accent,
        '--vscode-textLink-activeForeground': DBMN_LINK_ACTIVE,
        // (the template's is the palette's blue)
        '--vscode-button-hoverBackground': DBMN_LINK_ACTIVE,
        // The fire of the film on the main action: a yellow reflection crosses it under the mouse and leaves it
        // warmer, with a glow. buttons.css moves it; a theme without these tokens has neither.
        '--dbmn-button-shine': DBMN_BUTTON_SHIMMER,
        '--dbmn-button-shineEdge': 'transparent',
        '--dbmn-button-glow': '0 2px 14px rgba(255, 176, 0, 0.35)'
    }
};

export const DBMN_LIGHT_THEME: DbmnTheme = {
    slug: DBMN_LIGHT_THEME_SLUG,
    label: DBMN_LIGHT_THEME_LABEL,
    palette: omarchyPaletteSchema.parse(resolvePalette({ ...DBMN_LIGHT_THEME_COLORS })),
    tokens: {
        '--vscode-textLink-foreground': DBMN_LIGHT_LINK,
        '--vscode-textLink-activeForeground': DBMN_LIGHT_LINK_ACTIVE,
        // On the orange: the page's dark text, as on the dark theme (the template's is the page's paper, 2.5:1)
        '--vscode-button-foreground': DBMN_LIGHT_THEME_COLORS.foreground,
        '--vscode-badge-foreground': DBMN_LIGHT_THEME_COLORS.foreground,
        '--vscode-activityBarBadge-foreground': DBMN_LIGHT_THEME_COLORS.foreground,
        '--vscode-button-hoverBackground': '#F05F10',
        // The same shimmer as the dark theme's, under the same dark label; the glow is the orange, which shows on paper
        // where the yellow would not
        '--dbmn-button-shine': DBMN_BUTTON_SHIMMER,
        '--dbmn-button-shineEdge': 'transparent',
        '--dbmn-button-glow': '0 3px 14px rgba(240, 95, 16, 0.4)'
    }
};

/** Light then dark: the order the picker shows them in. */
export const DBMN_THEMES: readonly DbmnTheme[] = [DBMN_LIGHT_THEME, DBMN_THEME];
