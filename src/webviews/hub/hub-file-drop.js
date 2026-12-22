// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Flexion Tech Pty Ltd
/**
 * A file dropped, or pasted, anywhere in DBMN (dobermann#74). Dragging a file over the Hub, or over any tab
 * (tab-frame.js tells the Hub), covers the window with "Drop to import into DBMN" and the files it takes, and
 * lights the Import / Export rail item. Dropped, the file goes to the host ({ type: 'importFile', name, base64 }),
 * which opens Import on its review and turns away a file that isn't DBMN's (a browser only gives a file's name
 * once it is dropped). Ctrl+V of a copied `.dbmn` / `.dbmn.zip` file does the same.
 *
 * A screen's own drop box (<dbmn-dropzone>, Run Batch's and Import's) keeps its drops: the cover is not shown
 * over it. Nothing here reads a file until it is dropped or pasted.
 */
(function () {
    'use strict';

    const post = message => window.vscode && window.vscode.postMessage(message);
    let cover = null;
    let hideTimer = 0;
    const hasFiles = e => !!(e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') !== -1);
    const owned = target => !!(target && target.closest && target.closest('dbmn-dropzone, [data-own-file-drop]'));
    const railItem = () => document.querySelector('.hub-nav-item[data-section="importExport"]');

    function build() {
        cover = document.createElement('div');
        cover.className = 'hub-file-drop';
        cover.id = 'hubFileDrop';
        cover.hidden = true;
        cover.innerHTML = '<div class="hub-file-drop-box"><span class="icon" data-icon="package-open"></span>' +
            '<div class="hub-file-drop-title">Drop to import into DBMN</div>' +
            '<div class="hub-file-drop-kinds"><code>.dbmn</code> files, <code>.dbmn.zip</code> exports and Postman <code>.json</code> collections</div>' +
            '<div class="hub-file-drop-hint">Import shows what is in it before anything is saved. Or copy the file and press Ctrl+V.</div></div>';
        if (window.Icons) window.Icons.injectIcons(cover);
        cover.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; keep(); });
        cover.addEventListener('dragleave', e => { if (e.target === cover) hideSoon(); });
        cover.addEventListener('drop', e => {
            e.preventDefault();
            hide();
            const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
            if (file) take(file);
        });
        document.body.appendChild(cover);
    }

    function show() {
        if (!cover) build();
        clearTimeout(hideTimer);
        if (!cover.hidden) return;
        cover.hidden = false;
        const item = railItem();
        if (item) item.classList.add('is-file-target');
    }
    function keep() { clearTimeout(hideTimer); }
    function hideSoon() { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 120); }
    function hide() {
        clearTimeout(hideTimer);
        if (cover) cover.hidden = true;
        const item = railItem();
        if (item) item.classList.remove('is-file-target');
    }

    /** The file to the host, as base64 text (every host's messages carry text unchanged). */
    function take(file) {
        const reader = new FileReader();
        reader.onload = () => {
            const bytes = new Uint8Array(reader.result);
            let text = '';
            for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
            post({ type: 'importFile', name: file.name, base64: btoa(text) });
        };
        // (a file that isn't DBMN's is named to the host without being read: it says why it isn't taken)
        if (!/\.(dbmn|zip|json)$/i.test(file.name)) { post({ type: 'importFile', name: file.name, base64: '' }); return; }
        reader.readAsArrayBuffer(file);
    }

    // Over the Hub itself
    document.addEventListener('dragenter', e => { if (hasFiles(e) && !owned(e.target)) show(); });
    document.addEventListener('dragover', e => { if (hasFiles(e) && !owned(e.target)) { e.preventDefault(); show(); } });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && cover && !cover.hidden) hide(); });
    // Over a tab (tab-frame.js): the cover then lies over every frame, so the drop lands here
    window.addEventListener('message', e => {
        const d = e.data;
        if (!d || typeof d !== 'object') return;
        if (d.__dbmnFileDrag === true) show();
        // A copied DBMN file pasted in a tab
        if (d.__dbmnFilePaste === true && d.file) take(d.file);
    });
    // Ctrl+V of a copied DBMN file, outside a box being typed in
    document.addEventListener('paste', e => {
        const t = e.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return;
        const file = e.clipboardData && e.clipboardData.files && e.clipboardData.files[0];
        if (!file || !/\.dbmn(\.zip)?$/i.test(file.name)) return;
        e.preventDefault();
        take(file);
    });

    window.HubFileDrop = { show, hide, take };
})();
