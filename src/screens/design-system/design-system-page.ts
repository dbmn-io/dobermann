// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * The design system's page: what DBMN's screens are built from, each piece drawn live from the
 * same files the screens load, in the theme the app is wearing. Opened from the layers button in
 * the Hub's header: Settings → UI → Design system turns the button on, and a development build
 * has it on from the start.
 *
 * It is the reference for anyone building or changing a screen: the principles, where logic
 * lives, the colours, the icons, and every shared component with the markup to use it. A new
 * shared component is added here in the same piece of work (src/webviews/design-system).
 *
 * No controller: the page shows components and holds no data of its own.
 */
import type { AssetUrl } from '../pages';
import { sharedStyleLinks } from '../pages';

export function buildDesignSystemPage(asset: AssetUrl): string {
    const script = (rel: string) => `<script src="${asset(rel)}"></script>`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Design system</title>
    ${sharedStyleLinks(asset, ['atomic', 'core', 'buttons', 'modals', 'tables', 'tabs', 'toast', 'console', 'search', 'data-transformer', 'compare', 'column-drag', 'column-head', 'query', 'dbmn-footer', 'dbmn-table', 'transaction-card', 'dbmn-log', 'dbmn-name', 'dbmn-formula', 'dbmn-map', 'dbmn-lanes', 'dbmn-rules', 'dbmn-variants', 'dbmn-recent-runs'])}
    <link rel="stylesheet" href="${asset('design-system/design-system.css')}">
</head>
<body class="editor-slide-in ds-page">
    ${script('shared/button-contrast.js')}
    ${script('shared/dbmn-actions.js')}

    <header class="ds-top">
        <h1>Design system</h1>
        <p class="ds-lead">What DBMN's screens are built from. Every piece here is the real one, loaded from the files the screens load and drawn in the theme you are wearing. Build a new screen from these; if a piece is missing, add it here first.</p>
        <nav class="ds-nav" aria-label="Sections">
            <a href="#principles">Principles</a>
            <a href="#layers">Where things live</a>
            <a href="#components">Components</a>
            <a href="#moving">Moving over</a>
            <a href="#hub">The Hub</a>
            <a href="#screen">A screen</a>
            <a href="#theme">Theme and colours</a>
            <a href="#footer">Footer</a>
            <a href="#names">Names</a>
            <a href="#choices">Choices</a>
            <a href="#buttons">Buttons</a>
            <a href="#icons">Icons</a>
            <a href="#dialogs">Dialogs and messages</a>
            <a href="#search">Search</a>
            <a href="#tables">Tables</a>
            <a href="#mapping">Lining columns up</a>
            <a href="#lanes">Lanes</a>
            <a href="#logs">Logs</a>
            <a href="#adding">Adding a component</a>
        </nav>
    </header>

    <section class="ds-section" id="principles">
        <h2>Principles</h2>
        <ol class="ds-rules">
            <li><strong>The data gets the space.</strong> A screen owns one bar, its footer. Nothing sits between the Hub's tabs and the work.</li>
            <li><strong>Rename in one place for every kind of thing.</strong> Right-click it in its Hub list, then Rename: one dialog for reports, endpoints, environments and runs. A report also shows its name first on its own screen, where a click renames it. Never in a tab or a footer.</li>
            <li><strong>One place for each job.</strong> Footer left: what you can do. Footer right: how far along you are. They never swap.</li>
            <li><strong>One component for each job.</strong> If a component here does the job, use it. A screen never draws its own version.</li>
            <li><strong>An empty row is always last.</strong> A table that takes new rows ends in an empty one: type in it and it is a row, and another follows. Never an Add row button, anywhere in the app.</li>
            <li><strong>Components only draw.</strong> They show what they are given and report what was clicked. Deciding belongs to the screen's controller.</li>
            <li><strong>The theme owns every colour.</strong> Components use the theme's colours by name, never a colour of their own, so every theme works.</li>
            <li><strong>Two kinds of tabs.</strong> The Hub's tabs are things you open and close: tabs, with the open one raised and joined to its page. Anything inside a screen that switches what you see is a fixed set: <a href="#choices">choices</a>, a recessed track with the open one raised. The two never look alike.</li>
            <li><strong>Plain and short.</strong> Labels say what happens ("Next: Columns"). Shape, not colour alone, carries meaning.</li>
            <li><strong>The same in every host.</strong> VS Code, the web app and the desktop app load the same files.</li>
        </ol>
    </section>

    <section class="ds-section" id="layers">
        <h2>Where things live</h2>
        <p>Four layers. Each knows only the one under it.</p>
        <div class="ds-layers" role="img" aria-label="Controller, then screen script, then components, then shared styles and theme">
            <div class="ds-layer">
                <span class="ds-layer-name">Controller</span>
                <span class="ds-layer-where">src/screens/&lt;screen&gt;/*.controller.ts</span>
                <span class="ds-layer-says">All business logic: reads and saves data, decides which step is open, what a button does. Knows nothing of the page's markup.</span>
            </div>
            <div class="ds-layer-link">messages, both ways</div>
            <div class="ds-layer">
                <span class="ds-layer-name">Screen script</span>
                <span class="ds-layer-where">src/webviews/&lt;screen&gt;/*.js</span>
                <span class="ds-layer-says">Passes messages on: gives components what the controller said, tells the controller what was clicked. No rules of its own.</span>
            </div>
            <div class="ds-layer-link">properties in, events out</div>
            <div class="ds-layer is-here">
                <span class="ds-layer-name">Components</span>
                <span class="ds-layer-where">src/webviews/shared/dbmn-*.js</span>
                <span class="ds-layer-says">Draw and report clicks. The same element on every screen. No data, no decisions, no colours of their own.</span>
            </div>
            <div class="ds-layer-link">class names and colour names</div>
            <div class="ds-layer">
                <span class="ds-layer-name">Shared styles and theme</span>
                <span class="ds-layer-where">src/webviews/shared/*.css · the theme's colours, as <code>--dbmn-*</code></span>
                <span class="ds-layer-says">How everything looks. Change the theme and every component follows, with no component changed.</span>
            </div>
        </div>
        <p class="form-hint">Components are custom elements that draw in the page itself (no shadow root), so the shared styles, the theme, help mode and named actions (<code>data-click</code>) reach inside them as they reach anything else.</p>
    </section>

    <section class="ds-section" id="components">
        <h2>Components</h2>
        <p>Every reusable piece, and where it stands. Use the ones marked Component or Shared module as they are. Search this list before writing anything new.</p>
        <p class="ds-legend"><span class="ds-chip is-component">Component</span> a custom element: use the tag. <span class="ds-chip">Shared module</span> shared and safe to use, called from script; it becomes a component when next worked on. <span class="ds-chip">Shared styles</span> class names only. <span class="ds-chip is-leaving">Being replaced</span> do not use in anything new. <span class="ds-chip is-planned">Planned</span> not built yet.</p>
        <!-- The list is itself the table component: search it, sort it, move its columns -->
        <dbmn-table id="dsInventory" class="ds-inventory" label="Components" searchable placeholder="Search the pieces, or @state=component"></dbmn-table>
    </section>

    <section class="ds-section" id="moving">
        <h2>Moving the screens over</h2>
        <p>Which screen is on which component, and what is left. A screen moves when it is next worked on, not all at once. Update the row in the same piece of work.</p>
        <p class="ds-legend"><span class="ds-chip is-component">On it</span> uses the component. <span class="ds-chip is-leaving">To move</span> the component is ready; the screen still has its own. <span class="ds-chip is-planned">Waits</span> the component needs something first.</p>
        <dbmn-table id="dsMoving" class="ds-inventory" label="Screens and components" searchable placeholder="Search, or @screen=console"></dbmn-table>
    </section>

    <section class="ds-section" id="hub">
        <h2>The Hub <span class="ds-chip is-planned">To be written</span></h2>
        <p>The frame every screen sits in. These pieces exist and work, but are not yet described here or split into components. Each gets its own entry, with its rules, as it is next worked on.</p>
        <div class="ds-anatomy ds-hub" role="img" aria-label="The Hub: a banner across the top, a menu down the left, a list beside it, and tabs holding the screens">
            <div class="ds-anatomy-row">Banner <span>logo, the environment in use, activity, design system, theme, help</span></div>
            <div class="ds-hub-body">
                <div class="ds-hub-rail">Menu <span>the sections</span></div>
                <div class="ds-hub-list">List <span>endpoints, environments, history, reporting: search, select, open</span></div>
                <div class="ds-hub-main">
                    <div class="ds-anatomy-row">Tabs <span>one per open screen; its name, its state, close</span></div>
                    <div class="ds-hub-screen">A screen <span>described below</span></div>
                </div>
            </div>
        </div>
        <ul class="ds-rules ds-todo">
            <li><strong>Banner:</strong> what belongs in it, and the order of its buttons.</li>
            <li><strong>Menu:</strong> an item, its icon and badge, collapsed and open.</li>
            <li><strong>List:</strong> a row, the search box and its signs, select mode and bulk actions.</li>
            <li><strong>Tabs:</strong> icon, name, status, unsaved mark, preview, rename.</li>
            <li><strong>Home and Settings:</strong> cards, panels, a setting's row and its toggle.</li>
        </ul>
    </section>

    <section class="ds-section" id="screen">
        <h2>A screen</h2>
        <div class="ds-anatomy" role="img" aria-label="Banner, tabs, the work, then the footer with actions left and progress right">
            <div class="ds-anatomy-row is-hub">Banner <span>the Hub's</span></div>
            <div class="ds-anatomy-row is-hub">Tabs <span>the Hub's: a tab is a screen, its name is the tab</span></div>
            <div class="ds-anatomy-row is-work">The work <span>everything between is the screen's data</span></div>
            <div class="ds-anatomy-row is-foot"><span class="ds-anatomy-cell">Actions <span>what you can do</span></span><span class="ds-anatomy-cell">Progress <span>how far along</span></span></div>
        </div>
    </section>

    <section class="ds-section" id="theme">
        <h2>Theme and colours</h2>
        <p>The app wears one theme at a time and this page follows it. Change it and look again: nothing here should break.</p>
        <p><button type="button" class="btn btn-secondary" id="dsThemeBtn" data-click="ds:theme">Change theme</button> <span class="form-hint" id="dsThemeNote"></span></p>
        <p>Theming is VS Code's: a theme gives its colours as <code>--vscode-…</code> names in every host, and that does not change. Components use the same colours under DBMN's prefix: <code>--dbmn-foreground</code> is <code>--vscode-foreground</code>, and so on for every colour the app uses (the list is at the top of <code>shared/atomic.css</code>). Never a colour value in a component. These are the ones used most:</p>
        <div class="ds-swatches" id="dsSwatches"></div>
    </section>

    <section class="ds-section" id="footer">
        <h2>Footer <span class="ds-chip is-component">Component</span></h2>
        <p>Every main screen ends in this footer. Left: standard buttons, the main one last. Right: one box, one height, showing how far along: steps when the tasks are yours, a progress bar when they are the system's, or a few words. One of them at a time.</p>
        <p><b>The screen band.</b> On a wide window the footer's contents sit in the centred band, <code>--dbmn-band</code> (1280px, core.css), on every screen that wears it; the footer itself stays the window's width. The area above a screen's table (its name line, lanes and controls) takes the same band with <code>.dbmn-band</code>, and lanes grow from the middle with <code>.dbmn-lanes.is-centred</code>. A table keeps its own width outside the band. One property, so the footer and the controls never drift apart.</p>
        <pre class="ds-code"><code>:root { --dbmn-band: 1280px; }                     (core.css: the one width)
&lt;div class="dbmn-band"&gt; … name line, lanes, controls … &lt;/div&gt;
&lt;div class="dbmn-lanes is-centred"&gt; … &lt;/div&gt;          lanes grow from the middle
&lt;dbmn-footer&gt; … &lt;/dbmn-footer&gt;                       carries the band itself: nothing to add</code></pre>
        <p><b>The toolbar.</b> A screen's search line (its Views button or switches, icon toggles, the search box, the count) starts at the band's left edge, in by <code>--dbmn-inset</code> (16px), 10px apart, the box a set width; the table's rows and the footer's buttons start on that same edge. A table's own search line is the same class. One CSS everywhere: no screen sets its own padding, gap or inset. An exception is one of the line's own settings, set on it: <code>--toolbar-search</code> (the box's width), <code>--toolbar-after</code> (room under the line: Validate's 12px). A two-way switch is stacked, one choice over the other (<code>.dbmn-switch-stack</code>), never side by side: the search box has a set width (560px) and does not grow into the room. <code>.dbmn-toolbar</code> on the row: every screen's search line, and every table's own.</p>
        <div class="ds-demo dbmn-band"><div class="dbmn-toolbar" id="dsToolbar">
            <div class="toggle-group dbmn-switch-stack" role="group" aria-label="View"><button type="button" class="toggle-btn active" aria-pressed="true">Side by side</button><button type="button" class="toggle-btn" aria-pressed="false">Compact</button></div>
            <div class="toggle-group dbmn-switch-stack" role="group" aria-label="Columns shown"><button type="button" class="toggle-btn active" aria-pressed="true">All columns</button><button type="button" class="toggle-btn" aria-pressed="false">Only diffs</button></div>
            <div class="search-container"><input type="search" class="search-input" placeholder="Search rows" aria-label="Search rows"></div>
        </div></div>
        <pre class="ds-code"><code>&lt;div class="dbmn-toolbar"&gt; switches · icons · &lt;div class="search-container"&gt;…&lt;/div&gt; &lt;/div&gt;   from the band's edge, in by --dbmn-inset, 10px apart
&lt;div class="toggle-group dbmn-switch-stack"&gt; two .toggle-btn &lt;/div&gt;                       a two-way switch: one choice over the other</code></pre>

        <h3>Steps</h3>
        <p>Try it: Next walks on and the highlight slides to the step that takes over; a finished step takes you back. On the last step the results are worked out, then the steps shrink away behind a summary of what is on screen. Click the summary for the steps.</p>
        <div class="ds-demo">
            <dbmn-footer inline id="dsWizard">
                <dbmn-actions>
                    <button type="button" class="btn btn-secondary" id="dsBack" data-click="ds:back">Back</button>
                    <button type="button" class="btn btn-primary" id="dsNext" data-click="ds:next">Next</button>
                </dbmn-actions>
                <dbmn-steps id="dsSteps" label="Query steps"></dbmn-steps>
            </dbmn-footer>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-footer&gt;
    &lt;dbmn-actions&gt;
        &lt;button class="btn btn-secondary" data-click="query:back"&gt;Back&lt;/button&gt;
        &lt;button class="btn btn-primary" data-click="query:next"&gt;Next: Columns&lt;/button&gt;
    &lt;/dbmn-actions&gt;
    &lt;dbmn-steps id="steps" label="Query steps"&gt;&lt;/dbmn-steps&gt;
&lt;/dbmn-footer&gt;

steps.steps = [{ label: 'Views' }, { label: 'Join' }, { label: 'Columns' }, { label: 'Results' }];
steps.render(states, current);            // what the controller said
steps.addEventListener('dbmn-step', e =&gt; post({ type: 'query.step', step: e.detail.step }));

steps.summary = ['3 views', '19 columns', '412 of 5,310 rows'];
steps.folded = true;                      // the last step: steps fold into the summary</code></pre>

        <h3>A step that is working</h3>
        <p>Its number turns into a spinner and Next waits. No bar and no count: a progress bar and steps never show together.</p>
        <div class="ds-demo">
            <dbmn-footer inline>
                <dbmn-actions>
                    <button type="button" class="btn btn-secondary">Back</button>
                    <button type="button" class="btn btn-primary" disabled>Next: Review</button>
                </dbmn-actions>
                <dbmn-steps id="dsWorking" label="Run file steps"></dbmn-steps>
            </dbmn-footer>
        </div>

        <h3>Progress</h3>
        <p>The system's tasks: the box is the bar. One line says what is happening, how far it has got and the one time that matters now: how long is left while it runs, how long it took once it is done. The rest (how many threads, rows per request, when it started, how fast, how many failed) is a click on the box away, or a hover. What the user may change while it runs is there too: threads as a button for each choice (one the environment does not allow is switched off), and stop on next error as a switch (while a batch runs it is the next error that stops it, not the first).</p>
        <div class="ds-demo">
            <dbmn-footer inline>
                <dbmn-actions>
                    <button type="button" class="btn btn-secondary" data-click="ds:run">Run again</button>
                    <button type="button" class="btn btn-primary">Pause</button>
                </dbmn-actions>
                <dbmn-progress id="dsProgress" phase="Executing" count="91 of 501" note="&lt;1m left" value="18"></dbmn-progress>
            </dbmn-footer>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-progress phase="Loading input rows" count="82,000 of 100,010" note="1s" value="82"&gt;&lt;/dbmn-progress&gt;
&lt;dbmn-progress phase="Executing" count="91 of 501" note="&amp;lt;1m left" value="18"&gt;&lt;/dbmn-progress&gt;
&lt;dbmn-progress phase="Done" count="501" note="took 2m 14s" value="100" tone="ok"&gt;&lt;/dbmn-progress&gt;   tone: ok, warn, error
&lt;dbmn-progress phase="Fetching" busy&gt;&lt;/dbmn-progress&gt;          no figure yet

progress.stats = [{ id: 'threads', label: 'Threads', value: 8, options: [1, 2, 4, 8, 16], max: 8 },   a figure the user may change: 16 is over this environment's limit, so it is switched off
                  { id: 'stopOnError', label: 'Stop on next error', value: false },                    true or false: a switch
                  { label: 'Rows per request', value: '100' }, { label: 'Taken', value: '13s' }, { label: 'Failed', value: '3' }];
                                                             a click on the box lists them
progress.addEventListener('dbmn-progress-change', e =&gt; post({ type: 'console.setThreads', value: e.detail.value }));
                                                             the box only asks: the controller keeps the limit and answers with new stats</code></pre>

        <h3>A working line in a page</h3>
        <p>The same bar, <code>inline</code>: above what it works on (Query's Results, its Join step) rather than in the footer. It says what it is doing, how far, the time that matters, and Stop. When the total isn't known yet it sweeps and counts the seconds. A large job says so as it starts; a job too large to do here says why, with no bar. Stopped, it offers to start again. When narrow, the words wrap under one another.</p>
        <div class="ds-row" id="dsWorkingLineStates">
            <button type="button" class="btn btn-secondary" data-click="ds:workingLine" data-arg="running" aria-pressed="true">Running</button>
            <button type="button" class="btn btn-secondary" data-click="ds:workingLine" data-arg="unknown" aria-pressed="false">Total not known yet</button>
            <button type="button" class="btn btn-secondary" data-click="ds:workingLine" data-arg="large" aria-pressed="false">Large</button>
            <button type="button" class="btn btn-secondary" data-click="ds:workingLine" data-arg="refused" aria-pressed="false">Too large</button>
            <button type="button" class="btn btn-secondary" data-click="ds:workingLine" data-arg="stopped" aria-pressed="false">Stopped</button>
        </div>
        <div class="ds-demo">
            <dbmn-progress inline id="dsWorkingLine" phase="Comparing the records" count="420,000 records" value="29" note="About 40 s left" stop></dbmn-progress>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-progress inline phase="Comparing the records" count="420,000 records" value="29" note="About 40 s left" stop&gt;
&lt;dbmn-progress inline busy phase="Comparing the records" since="2026-11-21T23:40:00Z" stop&gt;     total not known: it sweeps, the seconds count
&lt;dbmn-progress inline tone="warn" phase="A large compare: 4 views, 420,000 records" note="About 40 s" stop&gt;
&lt;dbmn-progress inline tone="error" phase="Too large to compare here: …"&gt;                        no bar, the sentence wraps
&lt;dbmn-progress inline phase="Stopped" again="Compare again"&gt;
line.addEventListener('dbmn-progress-stop', () =&gt; post({ type: 'query.stopCounting' }));    and 'dbmn-progress-again'</code></pre>

        <h3>Status</h3>
        <p>An editor has no steps and no run: a few words.</p>
        <div class="ds-demo">
            <dbmn-footer inline>
                <dbmn-actions>
                    <button type="button" class="btn btn-secondary btn-danger">Delete</button>
                    <button type="button" class="btn btn-primary">Save</button>
                </dbmn-actions>
                <dbmn-status tone="warn">Not saved yet</dbmn-status>
            </dbmn-footer>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-status tone="ok"&gt;Saved&lt;/dbmn-status&gt;       tone: ok, warn, error, or none</code></pre>
    </section>

    <section class="ds-section" id="names">
        <h2>Names <span class="ds-chip is-component">Component</span></h2>
        <p>A report's name is in its screen's top row (first in Query), quiet, where it costs no height. A click makes it a box: Enter keeps the new name, Esc puts the old one back. A name not given yet reads in italics, so it can be named from the first step. Everywhere else a thing is renamed by right-click → Rename in its Hub list, which opens one dialog with the same rules: one line, single spaces, a length each kind allows, and a name another of its kind has is refused.</p>
        <div class="ds-demo ds-row">
            <dbmn-name id="dsName" label="Query name" max="30" value="New query" unnamed></dbmn-name>
            <span class="form-hint" id="dsNameNote" role="status"></span>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-name id="name" label="Query name" max="30"&gt;&lt;/dbmn-name&gt;

name.value = 'Open orders by item';        // what the controller says it is called
name.unnamed = true;                       // still the default name: italics
name.addEventListener('dbmn-name-change', e =&gt; post({ type: 'query.rename', name: e.detail.name }));
                                           // the controller checks it and answers with the name it kept
&lt;dbmn-name … placeholder="Name this query"&gt;  name.edit();   a new report: the box open and focused, empty with its placeholder
name.addEventListener('dbmn-name-done', e =&gt; …);   Enter pressed, renamed or not: move on (Query: to Add a view)</code></pre>
    </section>

    <section class="ds-section" id="choices">
        <h2>Choices <span class="ds-chip is-component">Component</span></h2>
        <p>The views inside a screen, one of them shown: the Console's Requests, Input, Completed, Errors and Links; the Environment editor's parts; a response's Raw, Render and Text. Not tabs: the Hub's tabs are things you open and close, these are a fixed set, so they sit in a recessed track with the open one raised. No colour: the open one is raised and in the full text colour, the others quiet. A count is a plain number beside the word, quieter than it, every figure the same width so it doesn't shift as a run counts up.</p>
        <p>When the track doesn't fit, <strong>the words go first</strong>, then the counts: an icon stands in for a word (its name is in the tooltip), nothing stands in for a count. A choice with no icon keeps its word. Drag the width to see it; Count up to see the counts tick.</p>
        <div class="ds-demo ds-choices-demo" id="dsChoicesBox">
            <dbmn-choices id="dsChoices" label="Show"></dbmn-choices>
        </div>
        <div class="ds-row"><label class="form-hint" for="dsChoicesWidth">Width</label><input type="range" id="dsChoicesWidth" min="200" max="640" value="640" aria-label="Width of the box"><button type="button" class="btn btn-secondary" id="dsChoicesCount">Count up</button><span class="form-hint" id="dsChoicesSaid" role="status"></span></div>
        <h3>Small, inside a panel</h3>
        <div class="ds-demo ds-row"><dbmn-choices small id="dsChoicesSmall" label="Show the response as"></dbmn-choices></div>
        <pre class="ds-code"><code>&lt;dbmn-choices id="views" label="Show"&gt;&lt;/dbmn-choices&gt;        &lt;dbmn-choices small&gt; inside a panel
views.choices = [{ id: 'requests', label: 'Requests', icon: 'layers', count: 180 },
                 { id: 'errors', label: 'Errors', icon: 'circle-x', count: 8 }];    icon, count: optional
views.value = 'errors';      views.setCount('errors', 9);      views.setHidden('links', false);
dbmn-choices-change { id }   (the screen sets value when it has moved)</code></pre>
        <p class="form-hint">The Console's icons: Requests <code>layers</code>, Input <code>file-spreadsheet</code>, Completed <code>circle-check</code>, Errors <code>circle-x</code>, Links <code>link</code>. Completed and Errors are the same shapes as a finished or failed run on its Hub tab.</p>
    </section>

    <section class="ds-section" id="buttons">
        <h2>Buttons <span class="ds-chip">Shared styles</span></h2>
        <p>One size everywhere. One primary button in a group, last. Red only for what cannot be undone.</p>
        <div class="ds-demo ds-row">
            <button type="button" class="btn btn-secondary">Secondary</button>
            <button type="button" class="btn btn-primary">Primary</button>
            <button type="button" class="btn btn-secondary btn-danger">Delete</button>
            <button type="button" class="btn btn-primary" disabled>Disabled</button>
            <button type="button" class="compare-tool-btn icon" data-icon="download" title="Export to Excel" aria-label="Export to Excel"></button>
        </div>
        <pre class="ds-code"><code>&lt;button class="btn btn-primary" data-click="saveEndpoint"&gt;Save&lt;/button&gt;
&lt;button class="btn btn-secondary"&gt;…   &lt;button class="btn btn-secondary btn-danger"&gt;…
&lt;button class="compare-tool-btn icon" data-icon="download" title="Export to Excel" aria-label="Export to Excel"&gt;&lt;/button&gt;

DbmnActions.register({ saveEndpoint });     never an inline click handler: the web app refuses it</code></pre>

        <h3>Toggle buttons</h3>
        <p>An icon that is on or off: what a table shows, not something it does. Off is an icon button's tile; on is the selected tint, as a chosen menu item. Square, and as tall as the two-row toggles beside it, so a row of controls lines up. No words on it: its name and what it does are its hover text. The screen holds the state and sets <code>aria-pressed</code>; the button only draws it. One that has nothing to do (Filter with no filter on) is disabled: dimmed, and clicking it does nothing.</p>
        <div class="ds-demo ds-row" id="dsToggles">
            <button type="button" class="dbmn-toggle" id="dsToggleTotals" aria-pressed="true" data-icon="square-sigma" title="Totals: a total under each column of numbers" aria-label="Totals"></button>
            <button type="button" class="dbmn-toggle" id="dsToggleHidden" aria-pressed="false" data-icon="pilcrow" title="Hidden characters: show spaces, tabs, line breaks and empty text in every cell" aria-label="Hidden characters"></button>
            <button type="button" class="dbmn-toggle" id="dsToggleFilter" aria-pressed="true" data-icon="funnel" title="Filters are on: click to clear them all" aria-label="Clear all filters"></button>
            <button type="button" class="btn btn-secondary" id="dsToggleRefilter" hidden>Put a filter back</button>
        </div>
        <pre class="ds-code"><code>&lt;button type="button" class="dbmn-toggle" aria-pressed="false" data-icon="square-sigma"
        title="Totals: a total under each column of numbers" aria-label="Totals"&gt;&lt;/button&gt;

button.setAttribute('aria-pressed', on ? 'true' : 'false');      the screen sets it, on a click or when the state changes elsewhere
button.disabled = true;                                           nothing to do: dimmed and inert</code></pre>
    </section>

    <section class="ds-section" id="icons">
        <h2>Icons <span class="ds-chip">Shared module</span></h2>
        <p>Every icon comes from one list, <code>shared/icons.js</code>, drawn from <a href="https://lucide.dev/icons" target="_blank" rel="noopener">Lucide</a> (24 by 24, stroked, the text's colour). To use a new one, copy its Lucide paths into that list under Lucide's own name. Never paste an SVG into a screen, and never use an emoji as an icon.</p>
        <pre class="ds-code"><code>&lt;span class="icon" data-icon="download"&gt;&lt;/span&gt;      then Icons.injectIcons(parent)
Icons.setIcon(element, 'chevron-right')
Icons.icon('check')                                   the SVG as text</code></pre>
        <p><input type="search" id="dsIconFind" class="search-input ds-find" placeholder="Find an icon" aria-label="Find an icon" spellcheck="false" autocomplete="off"> <span class="form-hint" id="dsIconCount"></span></p>
        <div class="ds-icons" id="dsIcons"></div>
        <h3>Icons by job</h3>
        <p>Where the same job appears in several places it has a name, so it always gets the same icon: <code>Icons.roleIcon('run-batch')</code>.</p>
        <div class="ds-icons is-roles" id="dsRoles"></div>
    </section>

    <section class="ds-section" id="dialogs">
        <h2>Dialogs and messages <span class="ds-chip">Shared module</span></h2>
        <p>A question or a form is a dialog. News is a toast in the corner. A right-click menu is the context menu. Never the host's own pop-ups.</p>
        <div class="ds-demo ds-row">
            <button type="button" class="btn btn-secondary" data-click="ds:confirm">Confirm</button>
            <button type="button" class="btn btn-secondary" data-click="ds:alert">Alert</button>
            <button type="button" class="btn btn-secondary" data-click="ds:form">Form dialog</button>
            <button type="button" class="btn btn-secondary" data-click="ds:choice">Choice dialog</button>
            <button type="button" class="btn btn-secondary" data-click="ds:newLookup">New lookup table</button>
            <button type="button" class="btn btn-secondary" data-click="ds:toast" data-arg="info">Toast</button>
            <button type="button" class="btn btn-secondary" data-click="ds:toast" data-arg="success">Success</button>
            <button type="button" class="btn btn-secondary" data-click="ds:toast" data-arg="warn">Warning</button>
            <button type="button" class="btn btn-secondary" data-click="ds:toast" data-arg="error">Error</button>
            <button type="button" class="btn btn-secondary" data-click="ds:menu">Menu</button>
            <button type="button" class="btn btn-secondary" data-click="ds:summaryMenu" aria-haspopup="menu">Menu with a summary</button>
        </div>
        <pre class="ds-code"><code>const yes = await DbmnModal.confirm({ title: 'Delete the query?', body: '…', confirmLabel: 'Delete', confirmVariant: 'danger' });
const { actionId, fields } = await DbmnModal.show({ title, fields: [{ id: 'name', type: 'text', label: 'Name' }], actions: [{ id: 'save', label: 'Save', variant: 'primary' }] });
{ id: 'uom', type: 'text', label: 'uom', suggestions: ['EA', 'CS', …] }   a field that offers values, filtered as it's typed
{ id: 'column0', type: 'text', row: 'columns', rowLabel: 'Columns', ariaLabel: 'Column 1', placeholder: 'WMS' }   fields of one row: short boxes side by side
DbmnToast.success('Saved');   DbmnToast.warn('…');   DbmnToast.error('…', { persistent: true });
DbmnContextMenu.show(event, [{ id: 'rename', label: 'Rename', icon: 'pencil' }], id =&gt; …);
DbmnContextMenu.show(button, [{ summary: { title: 'BL · inventory', lines: [['View', 'LowStock'], read /* read.tone = 'warn' */] } }, { separator: true }, …actions], id =&gt; …);</code></pre>

        <h3>Which rows a join keeps</h3>
        <p>A picture for each kind of join, for someone who does not know SQL: the rows kept are filled. A menu opened from a button sits under it; its items can carry a picture and a quiet second line.</p>
        <div class="ds-demo ds-row">
            <span class="ds-joins" id="dsJoins"></span>
            <button type="button" class="btn btn-secondary ds-join-btn" id="dsJoinBtn" data-click="ds:joinMenu" aria-haspopup="menu" aria-label="How Counts joins Stock: Left join"></button>
        </div>
        <pre class="ds-code"><code>RelationGlyph.join('left', { left: 'var(--compare-c)', right: '…' })   // 'inner' | 'left' | 'right' | 'outer' | 'compare'
DbmnContextMenu.show(button, [{ id: 'left', label: 'Left join', detail: 'All of Stock; Counts where it matches', glyph: RelationGlyph.join('left'), checked: true }], id =&gt; …);</code></pre>

        <h3>The formula builder</h3>
        <p>One window wherever functions are used: Query's Join keys and Columns, calculated columns, and Run file's Map (dobermann#30). A formula bar you type in, <code>@sku | trim | upper</code>, over a table that shows every sample row at every step, beside a searchable list of functions. Each piece has one colour and one meaning, from the theme's own names for a variable, a function (the only bold piece), a string, a number and a keyword; the joining marks are quiet. <kbd>@</kbd> lists the columns with the selected row's value; after <kbd>|</kbd> any word finds functions ("caps", "vlookup", "decimal"), each with what it would do to the value; taking one writes its starting values and selects the first. The hint under the cursor names the value it is on. A mistake is underlined and said in words once the cursor leaves it. Each step is a heading as typed, with a column for each value it pulls in, True or False for <code>if</code>, and <code>=</code> (the square-equal button hides the in-between ones). The function pointed at is previewed as a column. The host works it all out (src/services/formula): the page only draws.</p>
        <div class="ds-demo ds-row">
            <button type="button" class="btn btn-secondary" data-click="ds:functions">Functions on sku</button>
            <span class="form-hint" id="dsFunctionsSaid"></span>
        </div>
        <p>The fx button (the builder's own fx) opens it wherever a value can have functions: quiet to add one, coloured while there is one, the formula on hover. A calculated column is the same window with its Name above the bar; it names a view's column as <code>@View.column</code> and may start from a typed value.</p>
        <div class="ds-demo ds-row">
            <span id="dsFxButtons" class="ds-row"></span>
            <button type="button" class="btn btn-secondary" data-click="ds:calc">A calculated column</button>
            <span class="form-hint" id="dsCalcSaid"></span>
        </div>
        <pre class="ds-code"><code>const done = await DbmnFormula.open({ title: 'Functions on sku', text: '@sku | trim',
    name: 'variance',                                   // a calculated column: its Name field
    analyse: ask =&gt; host's answerFormula(ask, ctx),      // the host works it out on its own rows
    onAddLookupRow, onNewLookup, onOpenLookup });       // a lookup miss's + Add, + New lookup table…, Open
// { text, name? } on Apply, or null
DbmnFormula.button({ formula: '@sku | trim', onClick })   // the fx button</code></pre>
    </section>

    <section class="ds-section" id="search">
        <h2>Search <span class="ds-chip">Shared module</span></h2>
        <p>One search, learnt once: the Hub's lists (Endpoints, History, Reporting), every table, Query's Add a view and Results. The text in the box is the whole search: a filter dialog only writes the box. The box colours what it reads, and <code>@</code> lists what can be named, what each is, and its values.</p>
        <ul class="ds-rules">
            <li><code>inventory get</code>: Rows with both words, in what the row shows (space is and).</li>
            <li><code>"out of stock"</code>: The words together.</li>
            <li><code>-draft</code>: Rows without it.</li>
            <li><code>get, post</code>: Either side of the comma.</li>
            <li><code>@status=error</code> <code>@qty&gt;40</code> <code>@sku~WOOF</code>: One column or field, shown or not (= is, != is not, ~ contains, &gt; &lt; &gt;= &lt;=).</li>
            <li><code>@tag=inv|items</code> <code>@qty=10..90</code>: Any of, between.</li>
            <li><code>@ran&gt;7d</code> <code>@ran=today</code>: Dates: since, on, between (<code>30d..7d</code>).</li>
            <li><code>@system=current</code> <code>@env=current</code>: The Hub's current System or environment.</li>
            <li><code>@@urgent</code>: A word in every field, shown or not (a request's body, its headers). <strong>The Hub's lists only</strong> (James, 2026-11-23): in a table it is the plain word, never offered or coloured.</li>
            <li><code>@BL.qty</code> <code>@qty</code>: In a query: one view's column (its alias), or that column in every view.</li>
        </ul>
        <pre class="ds-code"><code>SearchMatcher.matchesRow(parseSearchExpression(text), row, columns, read)   columns: [{ id, name, hidden? }]
SearchMatcher.attachColumnSuggest({ input, headings, hidden, types, values })   the @ list
SearchMatcher.renderHighlight(mirror, text, headings, hidden)              the box's colours
&lt;dbmn-table searchable&gt;  or  table.searchWith(input, mirror)              a table does all three</code></pre>
        <h3>Transaction <span class="ds-chip is-component">Component</span></h3>
        <p>One request in full, the same window wherever a request is opened: the Console's Requests (View full transaction) and Run file's Review, before anything is sent ("Request #…", Response greyed out). Input, Request and Response side by side; Body / Details (headers and query parameters as tables) and Body / Headers; ⤢ fills the window with a pane, and – or a click on its heading minimises it (Input to a bar, Request to a strip on the left, Response on the right); the search marks what it finds in every pane; the ↑ ↓ keys move to the previous or next request. Why a failed request failed is on its HTTP code (hover), and a click there opens its logs. On a failed request, Edit opens the request alone to change and Run, and a request sent more than once has a version menu (v2 ▾), with Changes on an edited version. What is shown stays as it was when it moves. The screen gives it the transaction and its input rows, and its code editor if it has one.</p>
        <div class="ds-demo ds-row"><button type="button" class="btn btn-secondary" id="dsTxWindow">Open as a window</button><button type="button" class="btn btn-secondary" id="dsTxReady">Show a Ready request</button><button type="button" class="btn btn-secondary" id="dsTxSends">Show one sent once</button><span class="form-hint" id="dsTxSaid" role="status"></span></div>
        <div class="ds-demo ds-tx-demo"><dbmn-transaction id="dsTx"></dbmn-transaction></div>
        <pre class="ds-code"><code>&lt;dbmn-transaction window&gt;&lt;/dbmn-transaction&gt;        window: over the screen; ✕ and Esc close it
tx.transaction = { id, n: 2, status: 'error', http: 422, timeMs: 96, sent: '20:14:02', rowStart: 201, rowEnd: 400,
                   reason, method, url, query, requestHeaders, responseHeaders, requestBody, responseBody,
                   reprocess: true, edit: true, fixed, logs: true, previous: true, next: true,   responseBody undefined: not sent yet
                   versions: [{ version, current, status, http, edited, requestBody, responseBody, responseHeaders, requestHeaders, query }] };
tx.input = { columns: ['gtin', …], rows: [[…], …] };
tx.editor = (container, { pane, text, language }) =&gt; ({ search(text) {}, dispose() {} });   optional (Monaco)
dbmn-transaction-move { by }   -close   -logs { id }   -reprocess { id }   -copied { what, ok }
dbmn-transaction-resend { id, body?, details: { headers, query } }   Run on an edit     -token { id }   Get new token</code></pre>

        <h3>Run details <span class="ds-chip is-component">Component</span></h3>
        <p>Where a run went and how it ran: what ⓘ on the run heading opens, in a window. The header values by name (no Organization), the run's other variables with secret ones masked by the host, its threads and error handling, and where it was copied or reprocessed from. It only shows: Threads and Stop on next error are changed in the footer's box, the name on the heading.</p>
        <div class="ds-demo"><dbmn-run-details id="dsRunDetails"></dbmn-run-details></div>
        <pre class="ds-code"><code>&lt;dbmn-run-details&gt;&lt;/dbmn-run-details&gt;
el.details = { name, environment: { name, production }, endpoint: { name, method }, url, kind, executionId, started, durationMs,
               threads: { current, max }, errorHandling, headers: [{ name, value }], variables: [{ name, value }], lineage };</code></pre>

        <h3>Run heading <span class="ds-chip is-component">Component</span></h3>
        <p>A run's one line at the top of the Console and of Run file: the environment as a link, the run's name renamed in place (the same <code>&lt;dbmn-name&gt;</code> as Query's), ⓘ for where it went and how it ran, and its tabs with their counts. It replaces the Console's heading band and its Settings tab. Colour only where it means something: Completed green, Error red, the other counts neutral; a count that changes pulses once. Try it: click the name, or Count up.</p>
        <div class="ds-demo"><dbmn-run-heading id="dsRunHeading"></dbmn-run-heading>
            <div class="ds-row"><button type="button" class="btn btn-secondary" id="dsRunCount">Count up</button><span class="form-hint" id="dsRunSaid" role="status"></span></div></div>
        <pre class="ds-code"><code>&lt;dbmn-run-heading&gt;&lt;/dbmn-run-heading&gt;
heading.environment = { name: 'DBMN Local' };   heading.name = 'Inventory-Errors 20 Nov 20:14';
heading.tabs = [{ id: 'input', label: 'Input', count: 1000 }, { id: 'requests', label: 'Requests', count: 5 },
                { id: 'success', label: 'Completed', count: 4, tone: 'ok' }, { id: 'errors', label: 'Error', count: 1, tone: 'error' }];
heading.active = 'requests';
dbmn-run-heading-tab { id }   dbmn-run-heading-info   dbmn-run-heading-environment   dbmn-name-change { name }</code></pre>

        <h3>Production guard line <span class="ds-chip is-component">Component</span></h3>
        <p>What a window that sends says before it sends to production: one line, and when it asks, the Warning frequency (warn every time, or not again for 15, 30 or 60 minutes). Run file's Execute window and Run API's dialog show the same one, from the guard the host works out. While a frequency picked earlier still runs, the line shows and nothing is asked.</p>
        <div class="ds-demo ds-row"><dbmn-guard-line id="dsGuard" class="ds-guard"></dbmn-guard-line></div>
        <pre class="ds-code"><code>&lt;dbmn-guard-line&gt;&lt;/dbmn-guard-line&gt;
line.guard = { environment: 'Acme Prod', line: 'Acme Prod is a production environment.', ask: true,
               frequency: { label: 'Warning frequency', value: '0', options: [{ value: '0', label: 'Warn me every time' }, …] } };
line.minutes           what was picked (0: every time), or null when nothing was asked: send { production: { minutes } }</code></pre>

        <h3>Rules list <span class="ds-chip is-component">Component</span></h3>
        <p>Response rules (a 200 whose body says it failed, flagged as an Error or a Warning), one list for every screen that shows them: the endpoint editor (its own, its System's, DBMN's), the environment editor (a System's and DBMN's) and the Console's Rules window. There is no System page: a System's rules are edited where they're listed. A rule saved here is changed, turned off and deleted here; one from above is turned off here or overridden here, never changed from below. It draws only; the screen posts <code>rules.act</code> and its host (RulesHost) saves at once.</p>
        <div class="ds-demo"><dbmn-rules id="dsRules"></dbmn-rules></div>
        <p>A System's list (the environment's Rules tab) only shows its rules: they are made in the Console, by right-clicking a key in a response, so it has no <strong>New rule</strong>. The System's paging sits under it on that tab as the environment's own fields, saved by <strong>Save Environment</strong> (no Save of its own).</p>
        <div class="ds-demo"><dbmn-rules id="dsRulesSystem"></dbmn-rules></div>
        <pre class="ds-code"><code>&lt;dbmn-rules&gt;&lt;/dbmn-rules&gt;
list.view = { scope: 'endpoint', system: { id, name: 'erp' }, rows: [{ id, when: '@FailedCount&gt;0', flag: 'error', enabled: true,
              place: 'endpoint' | 'system' | 'dbmn', placeName, own: true, overriddenHere: false, reason?, overridesWhen? }] };
dbmn-rules-action { action: 'new' | 'change' | 'toggle' | 'delete' | 'override', id }
list.view = { scope: 'system', … }   a System's list: no New rule, "Rules are made in the Console: right-click a key in a response."</code></pre>

        <h3>Variant picker <span class="ds-chip is-component">Component</span></h3>
        <p>A business object's variants (dobermann#74): an object ("Purchase order") is a document written once, and its variants are the kinds of it ("Create PO", "All inners", "Unclose PO"). The first is the default. An endpoint is a System, a method, a URL and the envelope around the object; where its body places the object, the editor shows this beside Request Body, and Run API and Run file send the variant picked. Run file's Step 1 wears it beside the object's name. One small button with the picked variant's name; a click lists them, the one picked ticked, their tags under them. Hidden while the object has one.</p>
        <div class="ds-demo ds-row"><span class="dbmn-variant-line"><span class="dbmn-variant-line-label">Purchase order</span><dbmn-variant-picker id="dsVariantPicker"></dbmn-variant-picker></span></div>
        <p><code>editable</code>: the object's own page, beside Body, where its variants are kept. Shown with one variant too; a dot while the open one has edits not saved; under the variants, New variant, Rename…, Make default and Delete for the open one. The page keeps each variant's body and tags while another is open, and saves them all.</p>
        <div class="ds-demo ds-row"><h2 class="m-0">Body</h2><dbmn-variant-picker id="dsVariantEditor" editable></dbmn-variant-picker><span class="form-hint" id="dsVariantNote" role="status"></span></div>
        <pre class="ds-code"><code>&lt;dbmn-variant-picker&gt;&lt;/dbmn-variant-picker&gt;
picker.items = [{ id, name: 'Create PO', tags: ['regression'] }, …];   the first is the default
picker.value = id;
dbmn-variant-pick { id }   the screen sets value once it has switched
&lt;dbmn-variant-picker editable&gt;   items may carry changed: true
dbmn-variant-new {}   ·   dbmn-variant-action { id, action: 'rename' | 'default' | 'delete' }</code></pre>

        <h3>Objectify button <span class="ds-chip">Style</span></h3>
        <p>An endpoint's body made a business object, and the endpoints like it its variants (dobermann#74). One pill at the right of Request Body, on a saved endpoint with a System whose JSON body sends no object yet; also <b>Objectify</b> in the Endpoints list's right-click menu. It opens a three-step tab (Object, Endpoints, Variants). On hover it fills in the button colour and lifts its package.</p>
        <div class="ds-demo ds-row"><h2 class="m-0">Request Body</h2><button type="button" class="objectify-btn"><span class="icon" data-icon="package"></span><span>Objectify</span></button></div>
        <pre class="ds-code"><code>&lt;button class="objectify-btn" data-click="objectify"&gt;&lt;span class="icon" data-icon="package"&gt;&lt;/span&gt;&lt;span&gt;Objectify&lt;/span&gt;&lt;/button&gt;</code></pre>

        <h3>Object and variant <span class="ds-chip is-component">Component</span></h3>
        <p>What a run sends, as the person thinks of it (dobermann#74): the object first, then its variant, two boxes of one size, each a menu. The endpoint it goes in by is chosen at Review (Send by). Given a file's columns, the variant's box says how many of its fields have a column ("2 of 2", green); amber when another variant fits better ("2 of 3 · Default fits better"). Both menus give each choice's fit and what has no column. It never switches by itself. Run file wears it on every step; no panel, no extra lines.</p>
        <div class="ds-demo"><dbmn-object-variant id="dsObjectVariant"></dbmn-object-variant></div>
        <pre class="ds-code"><code>&lt;dbmn-object-variant&gt;&lt;/dbmn-object-variant&gt;
what.objects = [{ id, name: 'Purchase order', variants: [{ id, name: 'All inners', tags: [], fields: ['sku', 'qty', 'inner'] }, …] }, …];
what.object = id;  what.variant = id;
what.columns = ['sku', 'qty'];   the file's (null: none yet, no fit shown)
dbmn-object-variant-pick { objectId, variantId }   the screen sets them once it has switched</code></pre>

        <h3>Recent inputs <span class="ds-chip is-component">Component</span></h3>
        <p>What was entered lately, a whole run at a time, one order or a hundred. A button; under it an entry for each different run's input, the latest first. Click one to load it, tick several, <b>Load all</b>, or <b>Execute</b> one: new JSON is built from it. Never called a re-run: the Console's <b>Re-run</b> sends the same JSON again. The screen opens it when there is something to offer, and the keys stay in the table: typing closes it. Hidden with nothing to show. Run wears it on its table's toolbar.</p>
        <div class="ds-demo ds-row"><dbmn-recent-runs id="dsRecent"></dbmn-recent-runs><span class="form-hint" id="dsRecentSays" role="status"></span></div>
        <pre class="ds-code"><code>&lt;dbmn-recent-runs&gt;&lt;/dbmn-recent-runs&gt;
recent.items = [{ id, title: 'Fetch &amp; Co · STORE-118', detail: 'SKU-1 · 12,  SKU-2 · 4', when: '2 lines · 4 min ago', fresh: true }, …];
recent.open();
dbmn-recent-load { ids }   ·   dbmn-recent-run { id }   ·   dbmn-recent-open   its button pressed: give newer items here</code></pre>

        <h3>Tags <span class="ds-chip is-component">Component</span></h3>
        <p>A field of tags: type one and press Enter (or a comma) to make a chip; × or Backspace takes one away; tags already in use are offered as you type. Kept trimmed, in lower case, each once. A business object's variant keeps its tags with it: a tag names a business process ("sscc receiving"), and the Objects list can show every variant in one (dobermann#74). The endpoint editor's Tags field has the same look and moves onto this as it is worked on.</p>
        <div class="ds-demo ds-row ds-tags-demo"><dbmn-tags id="dsTags" placeholder="Add tag, press Enter"></dbmn-tags><span class="form-hint" id="dsTagsNote" role="status"></span></div>
        <pre class="ds-code"><code>&lt;dbmn-tags placeholder="Add tag, press Enter"&gt;&lt;/dbmn-tags&gt;
tags.value = ['sscc receiving'];   tags.known = ['regression', …];   offered as you type
dbmn-tags-change { value }</code></pre>

        <h3>Saved searches <span class="ds-chip is-component">Component</span></h3>
        <p>A star in the search box at its right end, the same in every screen (James, 2026-11-23: "have it IN to search box as it is in Query", Lucide's star): outlined, filled while the box holds a saved search, its name in the hover. A saved search is the box's text under a name, nothing else. Picking one fills the box and searches as if typed, so an <code>@column</code> the table doesn't show is added, as typing it adds it; it never takes a column away. The button names the saved search the box holds. Each screen keeps its searches where its table is kept: Query's with the query, the Console's with the tab's View, a lookup table's in its file, Logs' and the Hub lists' in their settings. Try it: type a search, then the star › + Save this search.</p>
        <div class="ds-demo ds-row">
            <div class="search-input-wrapper ds-saved-wrap">
                <input type="text" id="dsSavedBox" class="ds-saved-box" placeholder="Search rows, or @column=value" spellcheck="false" autocomplete="off">
                <dbmn-saved-searches id="dsSaved" class="search-box-saved"></dbmn-saved-searches>
            </div>
            <span class="form-hint" id="dsSavedNote" role="status"></span>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-saved-searches id="saved" class="search-box-saved"&gt;&lt;/dbmn-saved-searches&gt;   in the box's wrapper, after its input: the star alone
saved.searches = [{ name: 'Late orders', text: '@status=late' }];   the screen's list, kept where its table is
saved.input = box;     it follows the box (refresh() after setting the box from script)
saved.current = text;  or: the screen tells it the box's text
saved.addEventListener('dbmn-saved-change', e =&gt; …e.detail.searches…);   after a save, rename or delete: keep it, give it back
saved.addEventListener('dbmn-saved-pick', e =&gt; …e.detail.text…);        unless prevented, the box is filled and its input fires
&lt;dbmn-table searchable saved-searches&gt;   a table with its own box: the star in it; table.savedSearches = [...]; dbmn-saved-change bubbles
                       a name: needed, at most 30 characters, no two alike; at most 50 searches</code></pre>
    </section>

    <section class="ds-section" id="tables">
        <h2>Tables <span class="ds-chip is-component">Component</span></h2>
        <p>One table, whether the page holds the rows or they stay with the screen. This one holds 5,000 rows and draws only the ones in view. Try it:</p>
        <ul class="ds-rules">
            <li><strong>Search</strong> as in the Console: words, <code>"exact"</code>, <code>-not</code>, <code>a,b</code> for either, and <code>@status=Open</code> or <code>@qty&gt;40</code> for one column. Type <code>@</code> for the list: it says what each column is (text, number, yes/no, date, nested) and offers what fits. A date takes <code>@placed&gt;7d</code>, <code>@placed=today</code> or <code>@placed=30d..7d</code>; a yes/no column <code>@urgent=true</code>. The line under the box says how the search is being read. No type shows in a heading, and values show as they came. <code>@@word</code> is the Hub's alone: here it reads as the plain word.</li>
            <li><strong>A column the search filters</strong> (an <code>@qty&gt;40</code> names it) shows a funnel in its heading, before the sort: a click takes that column's terms out of the box. Removing a column takes its terms out too, unless they name a column still shown.</li>
            <li><strong>A search for a column not shown adds it</strong>, at the end, and it stays: x takes it out again. Try it: x on qty, then type <code>@qty&gt;40</code>. The <code>@</code> list says "adds it" for those. A screen that can add more (the Console: the record's keys its View does not have yet) gives them as fields marked <code>adds</code>, and is asked to add one.</li>
            <li><strong>A heading:</strong> the icon sorts (one way, the other, then as given), the name drags the column, x removes it, the right edge resizes and a double-click fits. A right-click lists all of it.</li>
            <li><strong>A long value</strong> opens in full with a click (the notes column).</li>
            <li><strong>The totals row</strong> sums up every column over the rows the search leaves: numbers their sum, a column of text how many values it has, an id-like column nothing (or how many are blank). Point at a total, or click it to keep it open: Sum, Average, Min and Max, or the 5 values found most with their counts and shares. Click a value to search for it (<code>@status==Open</code>), or Blank (<code>@status=blank</code>).</li>
        </ul>
        <div class="ds-demo">
            <dbmn-table id="dsOrders" label="Orders" searchable removable></dbmn-table>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-table id="orders" label="Orders" searchable removable&gt;&lt;/dbmn-table&gt;

orders.columns = [{ id: 'order_no', name: 'order_no' }, { id: 'qty', name: 'qty', numbers: true },
                  { id: 'status', name: 'status', render: (value, row) =&gt; chipFor(value) }];
orders.rows = rows;                        // objects keyed by column id; never changed by the table
orders.addEventListener('dbmn-table-shown', e =&gt; …e.detail.shown, e.detail.total…);

--table-height: 320px                      on the element: how tall before the rows scroll</code></pre>
        <p class="form-hint">It is made from the shared pieces the three results tables use: <code>search-matcher.js</code>, <code>column-head.js</code>, <code>column-drag.js</code>, <code>virtual-window.js</code> and <code>cell-detail.js</code>. Typing in the search box is never held up: over a few thousand rows the search waits for a pause, then runs a little at a time.</p>

        <h3>A count and a filter on a heading</h3>
        <p>One piece for Query's DIFF counts and Validate's invalid ones, and for a Status column's filter. A count on a heading shows only its rows; again, every row; a funnel while it's on. A Status column's ▾ opens Show and Only per line with their counts, a funnel while any line is off. The table draws them and says what was clicked; the screen filters (here, the page). Try it: the 2 on qty, then Status ▾ › Only INVALID.</p>
        <div class="ds-demo">
            <dbmn-table id="dsCounts" label="Rows to send"></dbmn-table>
        </div>
        <pre class="ds-code"><code>{ id: 'qty', name: 'qty', count: { n: 2, on: false } }                 a pill: dbmn-table-count { id, on }
{ id: 'status', name: 'Status', pinned: true,
  filter: { label: 'Status', items: [{ value: 'invalid', label: 'INVALID', count: 3, on: true }, …] } }
                                                                   ▾ menu: dbmn-table-filter { id, values | null }
table.clearFilters();                                              every count off, every filter back to all</code></pre>

        <h3>Rows that stay with the screen</h3>
        <p>A hundred thousand rows the page never holds: the table asks for the 200 it needs as they scroll into view, and a row not in yet is an empty row of the same height. Searching and sorting are the screen's (here, a made-up one that answers after a moment): the table says what was asked and asks again, and a sort's icon is a clock until the rows land. The search box is the screen's own, with the table's column suggestions. What is moved, removed, resized or sorted is told to the screen, to save and give back.</p>
        <p><input type="text" id="dsPagedFind" class="search-input ds-find" placeholder="Search, or @customer" aria-label="Search the orders" spellcheck="false" autocomplete="off"> <span class="form-hint" id="dsPagedNote" role="status"></span></p>
        <div class="ds-demo">
            <dbmn-table id="dsPaged" label="Orders, asked for as they scroll" removable></dbmn-table>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-table id="orders" label="Orders" removable&gt;&lt;/dbmn-table&gt;      no searchable: the screen has its own box

orders.columns = [...];
orders.layout = saved;                     // the order, widths, hidden columns and sort kept from last time
orders.searchWith(searchInput);            // the screen's box searches it (funnels and removed columns' terms: the table's)
orders.filtered = ['qty'];                 // a box the table does not own (Query's): the screen says which headings
orders.addEventListener('dbmn-table-unfilter', e =&gt; …take e.detail.id's terms out, search again…);
orders.searchFields = [{ id: 'data.bin', name: 'bin', adds: true }];   // searched, not shown; a search for it asks:
orders.addEventListener('dbmn-table-add-column', e =&gt; …add e.detail.id to the View, give the columns again…);
SearchMatcher.columnsIn(text, columns)     // the ids the text's @column terms name
SearchMatcher.withoutColumns(text, gone, stillShown)   // the text without the gone columns' terms
orders.source = { page: (start, count, { search, sort }) =&gt; askTheHost(start, count, search, sort) };
                                           // answers rows, or { rows, total }, now or later
orders.reload();                           // the rows changed: ask again from the top; { keep: true } stays put
orders.totals = { qty: 2449650 };          // a row under the rows, from the screen
orders.totals = { qty: { value: '!', className: 'dbmn-total-bad', title: 'No total: …' } };   // no total, and why
const count = ColumnSummary.counter();     // column-summary.js: every value of the rows shown, blanks too
shownRows.forEach(row =&gt; count.add(row.status));
orders.totals = { status: ColumnSummary.present(count.stats(), 'status') };
                                           // { value: '3 values', card }: the card under the pointer, a click keeps it,
                                           // a value in it searches (@status==Open); Query counts on its host (engine-totals.ts)
orders.addEventListener('dbmn-table-layout', e =&gt; save(e.detail.layout));   // change: sorted, moved, removed, resized
orders.addEventListener('dbmn-table-shown', e =&gt; …e.detail.total…);

locked                                     attribute: columns can be neither moved nor removed
as-number                                  attribute: a column of text offers Treat as number (dbmn-table-as-number
                                           { id, on }); the screen checks every value (AsNumber, as-number.js) and gives
                                           it back as { numbers: true, asNumber: true }: right, sorted 0 to 1, totalled</code></pre>

        <h3>Hidden characters</h3>
        <p>As Word's ¶: the whole table shows its hidden characters, or none of it. Each space is a faint dot, a tab an arrow, a line break "↵", a non-breaking space "°", a character that draws nothing (a zero-width space, a control) its code in a box, and empty text a grey "blank" (an empty cell is a value that is missing). The marks are only drawn: copying, searching, sorting and the column's width read the real text. A screen's own cells use the same marks with <code>DbmnTable.showSpecial</code>.</p>
        <p class="ds-row"><button type="button" class="dbmn-toggle" id="dsSpecialOn" aria-pressed="true" data-icon="pilcrow" title="Hidden characters: show spaces, tabs, line breaks and empty text in every cell" aria-label="Hidden characters"></button></p>
        <div class="ds-demo">
            <dbmn-table id="dsSpecial" label="Customers, as two runs gave them"></dbmn-table>
        </div>
        <pre class="ds-code"><code>table.specialCharacters = true;            // every text cell marked; false: plain again (no reload)
DbmnTable.showSpecial(text, { breaks })    // the same marks for a screen's own cell: a fragment; breaks: a line break ends the line
DbmnTable.hasSpecial(text)                 // any to show ("" counts: it is "blank")</code></pre>

        <h3>Editing</h3>
        <p>With <code>editable</code>, a table is a data-entry grid: every cell a box, one click puts the caret in it, Enter keeps it and opens the cell below, Tab the next one, Esc gives it up and holds the cell. A block copied from a spreadsheet pastes from the cell; Ctrl+Z undoes, Ctrl+Y does again. The screen hears every change and can refuse it. Try it: paste three rows from a spreadsheet onto <code>qty</code>.</p>
        <div class="ds-demo">
            <dbmn-table id="dsEdit" label="Stock to load" editable></dbmn-table>
            <p class="form-hint" id="dsEditSaid"></p>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-table editable&gt;                    a cell at a time (rows the page holds)
{ id: 'sku', name: 'sku', editable: false }   a column only read
{ id: 'uom', editor: { options: () =&gt; ['EA', 'CS', …] } }   the box offers these, filtered as it's typed
                                           (a list / lookup template type's valid values; any text still goes)
{ id: 'dock', choices: row =&gt; null | { options: ['DOCK-A', …], value: 'DOCK-A' } }   one of several: "1 of 3 ▾" on the cell
                                           (a lookup with more than one match); dbmn-table-pick { row, id, value } says which
{ id: 'uom', unique: true }                 a value in two rows is amber (a lookup table's columns)
table.addEventListener('dbmn-table-edit', e =&gt; …e.detail.kind ('edit' | 'paste' | 'undo' | 'redo'), e.detail.changes [{ row, id, value, old }]…);
                                           // change a value, or e.preventDefault() to refuse them</code></pre>

        <h3>A table people keep</h3>
        <p>A lookup table: an empty row always last (typed in, it is a row and another follows; never an Add row button, anywhere in the app), rows deleted from their number, columns renamed, added and deleted from a heading's right-click menu, and a key whose values are one per row (two the same, or none, show amber with the reason). Try it: give the second <code>VIC</code> another code.</p>
        <div class="ds-demo">
            <dbmn-table id="dsLookup" label="Regions" editable add-row row-delete edit-columns></dbmn-table>
            <p class="form-hint" id="dsLookupSaid"></p>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-table editable add-row row-delete edit-columns&gt;
{ id: 'code', name: 'code', key: true }      the key: one row per value
table.keyProblems                           [{ row, id, value, kind: 'duplicate' | 'missing' }]: what stops it being kept
table.filled                                [row, …]: the rows with something in them, what a screen keeps (not the empty one last)
dbmn-table-add-row { row }                  the next empty row, as it is made
dbmn-table-delete-row { row, index }, dbmn-table-columns { kind, id, name }   (cancelable)
dbmn-table-rows { kind, row, index, rows }  after a row is added or deleted (Ctrl+Z too)</code></pre>

        <h3>A live list</h3>
        <p>A table fed as things happen (the log below) keeps its newest row in view. Scroll away and the rows you are reading stay exactly where they are while the new ones are counted; back at the newest, it follows again. Only a live list does this: a table without <code>follow</code> never moves by itself.</p>
        <pre class="ds-code"><code>&lt;dbmn-table follow="top"&gt;                  the newest rows at the top; follow="bottom": at the bottom
table.following = false;                   // stop, or start again
table.addEventListener('dbmn-table-follow', e =&gt; …e.detail.following, e.detail.unseen…);</code></pre>

        <h3>Rows inside a row</h3>
        <p>A value that is a list of records (an order's lines, its packages) shows as a count with a chevron, and opens inside its own cell: a small table with its own headings, which sort and can be removed. Two lists in one row each open in their own cell, side by side. The first 100 records show. What is open stays open through a search or a sort, and a search that finds the order shows all its records. Try it: open the lines and the packages of one order, then sort the table.</p>
        <p>The switch at the end of that line shows a column's records full width instead: in a row of their own under the order, across the table. It is for the whole column (every order's lines), kept with the screen's layout, and the same switch puts them back in their cells.</p>
        <div class="ds-demo">
            <dbmn-table id="dsNested" label="Orders with their lines and packages" searchable removable></dbmn-table>
        </div>
        <pre class="ds-code"><code>orders.rows = [{ order_no: 'SO-10412', lines: [{ line: 1, item: 'A-2207', qty: 48 }, …], packages: [{ … }] }, …];
                                           // nothing to ask for: a list of records in a cell opens
orders.rowKey = row =&gt; row.order_no;       // what makes a row the same row (needed when rows stay with the screen)

{ id: 'lines', name: 'lines', nested: { count: row =&gt; row.lineCount, rows: row =&gt; fetchLines(row) } }
                                           // records fetched when the cell is opened
nested: { controls: (row, value) =&gt; button } // the screen's own buttons beside "3 records" (Set as Row)
orders.layout = { recordsWide: ['lines'] };  // these columns' records full width, under their row (told: change 'records-wide')</code></pre>
    </section>

    <section class="ds-section" id="mapping">
        <h2>Lining columns up <span class="ds-chip is-component">Component</span></h2>
        <p>Which column in each source is which, a line at a time: Run file's Map, and later Query's Join. Each source has a column across the top; each line a box under every source with its column, an example, the functions on it (ƒ opens <a href="#dialogs">Functions on a column</a>) and how many of its values agree with the first source's. On the left, what the line is for: the screen's choices. The key's lines sit under "Match on" with how many rows each source matches. Columns no line uses wait under each source: a click starts a line. Try it: make a line part of the key, pick another column, take a line out.</p>
        <div class="ds-demo">
            <dbmn-map id="dsMap" label="Map the results' columns"></dbmn-map>
        </div>
        <pre class="ds-code"><code>map.sources = [{ id: 'bl', name: 'BL · GET /items · PROD', short: 'BL', tone: 'compare-r0', columns: [{ id: 'sku', name: 'sku' }, …] }, …];
map.modes = [{ id: 'key', label: 'Key' }, { id: 'strict', label: 'Strict' }, { id: 'relaxed', label: 'Relaxed' }, { id: 'skip', label: "Don't compare" }];
map.keyMode = 'key';                         // its lines under "Match on"; the last one can't leave it
map.lines = [{ id, mode, cells: { bl: { column: 'sku', example: 'A-2207', fns: [{ id, label, missing }], title, agree: 0.93 } } }];
map.matched = { c1: { text: '1,180 of 1,198 match BL', tone: 'ok' } };
{ id: 'tpl', name: 'Template', fixed: true }  // a source whose column is the line itself (Run file's fields): no picker
// told: dbmn-map-pick { line, source, column }, dbmn-map-mode { line, mode }, dbmn-map-fn { line, source },
//       dbmn-map-add { mode }, dbmn-map-remove { line }, dbmn-map-leftover { source, column }</code></pre>
    </section>

    <section class="ds-section" id="lanes">
        <h2>Lanes <span class="ds-chip is-component">Shared styles</span></h2>
        <p>One grid every line shares: a gutter on the left, a lane per view as wide as its runs, an end column for + AND and &times;. Every row sits on the same tracks, so a slot is always over its lane and a run's cells under its chip, at any width; nothing is measured. When the views can't fit, the whole step scrolls sideways as one. A view's lane splits into its runs (BL, C1&hellip;), each in its own colour; the first run wears the view's. Query's steps are built on it.</p>
        <div class="ds-row">
            <button type="button" class="btn btn-secondary" id="dsLanesHead" data-click="ds:lanes" data-arg="head" aria-pressed="true">One heading over the runs</button>
            <button type="button" class="btn btn-secondary" id="dsLanesSlots" data-click="ds:lanes" data-arg="slots" aria-pressed="false">A slot per run</button>
        </div>
        <div class="ds-demo">
            <div class="dbmn-lanes" id="dsLanes"></div>
        </div>
        <h3>Figures from the first records</h3>
        <p>A step that counts on the first 1,000 records only (Query's Join, so it stays quick) marks its figures: quiet, dotted under, "of the first 1,000 records" on hover, and the gutter says so. Once Results has counted every record the true figures take their place in the same cells and the gutter says "All": nothing moves. A view under 1,000 records has no sample: its figures are of all of them, unmarked.</p>
        <div class="ds-row">
            <button type="button" class="btn btn-secondary" id="dsLanesSample" data-click="ds:lanesSample" data-arg="sample" aria-pressed="true">First 1,000</button>
            <button type="button" class="btn btn-secondary" id="dsLanesAll" data-click="ds:lanesSample" data-arg="all" aria-pressed="false">After Results</button>
            <button type="button" class="btn btn-secondary" id="dsLanesWarn" data-click="ds:lanesSample" data-arg="warn" aria-pressed="false">A key that doesn't meet</button>
        </div>
        <div class="ds-demo">
            <div class="dbmn-lanes" id="dsLanesSampled"></div>
        </div>
        <pre class="ds-code"><code>&lt;div class="dbmn-lanes-gutter is-sample" title="Counted on the first 1,000 records"&gt;In the first 1,000 records&lt;/div&gt;
&lt;div class="dbmn-lane-run dbmn-run-1 is-sample" title="990 of the first 1,000 records"&gt;990&lt;/div&gt;    also .dbmn-cell, .dbmn-lanes-span, .dbmn-lanes-figure
&lt;dbmn-status inline tone="ok"&gt;In the first 1,000 records of inventory: … The full counts come with Results.&lt;/dbmn-status&gt;</code></pre>

        <h3>Runs, another endpoint and a file</h3>
        <p>A view's runs take its colour, then yellow, purple and green. Red is never a run's colour: it is kept for trouble. Query's slots are quiet: a plain background, with the colour only in the thin line under the slot and its chip's edge. A failed run is the only filled slot, in the theme's error colour, with text in <code>--dbmn-on-error</code> (set by button-contrast.js to read at 4.5:1 in every theme), a warning sign and "Failed · 503".</p>
        <div class="ds-demo">
            <div class="dbmn-lanes" id="dsLanesMixed"></div>
        </div>
        <pre class="ds-code"><code>DbmnLanes.apply(step, [{ runs: 4 }, { runs: 1 }, { runs: 1 }]);   // sets --lanes-tracks and --lanes-min on the step
DbmnLanes.glide(el, rectBefore);   // something moved to another cell (Query's Add a view / Add a file): slid there
&lt;div class="dbmn-lanes"&gt;                                       // the step: scrolls sideways when the rows can't fit
  &lt;div class="dbmn-lanes-row"&gt;
    &lt;div class="dbmn-lanes-gutter"&gt;Key&lt;/div&gt;                  // .is-name: the left-aligned bold name
    &lt;div class="dbmn-lane dbmn-view-0 dbmn-runs-4 dbmn-cells"&gt;  // a view's lane, split into its runs, as cells
      &lt;button class="dbmn-cell dbmn-run-0"&gt;&lt;span class="dbmn-cell-value"&gt;gtin&lt;/span&gt;&lt;/button&gt;   // is-diff is-blank is-dim
      …                                                       // is-picked is-empty is-add is-calc; .dbmn-cell-fx
    &lt;/div&gt;
    &lt;div class="dbmn-lane dbmn-view-1 dbmn-runs-1"&gt;…&lt;/div&gt;     // every view's lane, in order, empty ones too
    &lt;div class="dbmn-lanes-end"&gt;+ AND ×&lt;/div&gt;                 // always there
  &lt;/div&gt;
  &lt;div class="dbmn-lanes-row"&gt;&lt;div class="dbmn-lanes-gutter"&gt;&lt;/div&gt;&lt;div class="dbmn-lanes-span"&gt;…&lt;/div&gt;&lt;div class="dbmn-lanes-end"&gt;&lt;/div&gt;&lt;/div&gt;
&lt;/div&gt;
.dbmn-lane-head  one heading across a split lane        .dbmn-lane-run  a run's own place in it
.dbmn-view-0…5   a view's colour                        .dbmn-run-0…3   a run's: its view's, then yellow, purple, green</code></pre>
    </section>

    <section class="ds-section" id="logs">
        <h2>Logs <span class="ds-chip is-component">Component</span></h2>
        <p>A log line looks the same wherever it shows: the Logs screen today, the Console's request log next.</p>

        <h3>Level</h3>
        <p>How serious a line is: an icon and a word, so it is never told by colour alone.</p>
        <div class="ds-demo ds-row" id="dsLevels">
            <dbmn-level level="error"></dbmn-level>
            <dbmn-level level="warn"></dbmn-level>
            <dbmn-level level="info"></dbmn-level>
            <dbmn-level level="debug"></dbmn-level>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-level level="warn"&gt;&lt;/dbmn-level&gt;          level: error, warn, info, debug
cell.append(DbmnLevel.make('error'));            from script, in a table's cell</code></pre>

        <h3>Log</h3>
        <p>The table above with the log's columns, the newest line at the top and kept in view. Try it: add lines and they are followed; scroll down and the lines stay where they are while new ones are counted; back at the top it follows again. It searches as every table does (<code>@level=error</code>, <code>@source=sign-in</code>), and a message with more to it opens in full with a click.</p>
        <p><button type="button" class="btn btn-secondary" id="dsLogAdd" data-click="ds:log">Add lines</button> <span class="form-hint" id="dsLogNote" role="status"></span></p>
        <div class="ds-demo">
            <dbmn-log id="dsLog" class="ds-log" label="Example log"></dbmn-log>
        </div>
        <pre class="ds-code"><code>&lt;dbmn-log id="log" label="Logs"&gt;&lt;/dbmn-log&gt;       it fills the height its screen gives it

log.lines = [{ key, time, level, source, message, environment?, run?: { id, name }, detail?, open? }, …];
log.append(newLines);                      // new lines, at the top; in view while following
log.older(olderLines);                     // older lines, at the bottom: nothing on screen moves
log.following = false;                     // scrolling down does this too
log.search = '@level=error';
log.text();                                // the lines shown, as text: what Copy copies
log.addEventListener('dbmn-log-shown', e =&gt; …e.detail.shown, total, following, unseen…);
log.addEventListener('dbmn-log-end', …);    // scrolled down to the oldest line: time for older ones
log.addEventListener('dbmn-log-open', e =&gt; …e.detail.open…);   // a line's open clicked</code></pre>
    </section>

    <section class="ds-section" id="adding">
        <h2>Adding a component</h2>
        <ol class="ds-rules">
            <li>Look here first. If something does the job, use it; if it nearly does, change it for every screen.</li>
            <li>A new one is a custom element named <code>dbmn-…</code>, in <code>src/webviews/shared/dbmn-…js</code> with its styles in a shared CSS file. No shadow root.</li>
            <li>It takes what to show as attributes or properties and reports clicks as events. No messages to the host, no stored state, no rules about the data.</li>
            <li>Colours by the theme's names only, with the <code>--dbmn-</code> prefix (Theme and colours). Icons from <code>icons.js</code> only. Standard buttons only.</li>
            <li>It works with the keyboard and says what it is to a screen reader.</li>
            <li>Add it to this page, in every state it has, with the markup to use it, and to the Components list. Check it in two themes, one light.</li>
        </ol>
    </section>

    ${script('shared/icons.js')}
    ${script('shared/help-mode.js')}
    ${script('shared/dbmn-modal.js')}
    ${script('shared/dbmn-formula.js')}
    ${script('shared/lookup-new.js')}
    ${script('shared/dbmn-map.js')}
    ${script('shared/dbmn-lanes.js')}
    ${script('shared/dbmn-context-menu.js')}
    ${script('shared/relation-glyph.js')}
    ${script('shared/dbmn-toast.js')}
    ${script('shared/dbmn-clipboard.js')}
    ${script('shared/search-matcher.js')}
    ${script('shared/value-formatter.js')}
    ${script('shared/cell-detail.js')}
    ${script('shared/virtual-window.js')}
    ${script('shared/column-drag.js')}
    ${script('shared/column-head.js')}
    ${script('shared/dbmn-table.js')}
    ${script('shared/column-summary.js')}
    ${script('shared/dbmn-level.js')}
    ${script('shared/dbmn-log.js')}
    ${script('shared/dbmn-footer.js')}
    ${script('shared/dbmn-name.js')}
    ${script('shared/dbmn-choices.js')}
    ${script('shared/dbmn-saved-searches.js')}
    ${script('shared/dbmn-guard-line.js')}
    ${script('shared/dbmn-rules.js')}
    ${script('shared/dbmn-variant-picker.js')}
    ${script('shared/dbmn-object-variant.js')}
    ${script('shared/dbmn-recent-runs.js')}
    ${script('shared/tag-suggest.js')}
    ${script('shared/dbmn-tags.js')}
    ${script('shared/dbmn-run-heading.js')}
    ${script('shared/dbmn-transaction.js')}
    ${script('shared/dbmn-run-details.js')}
    ${script('design-system/design-system.js')}
</body>
</html>`;
}
