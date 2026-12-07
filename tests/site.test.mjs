import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = (path) => readFile(join(root, path), 'utf8');

const REMOTE_REF = /^(?:https?:|mailto:|data:|#|javascript:)/i;

test('every local asset referenced by index.html exists', async () => {
    const html = await read('index.html');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
    const localRefs = refs.filter(ref => !REMOTE_REF.test(ref));

    assert.ok(localRefs.length >= 8, `expected several local assets, found ${localRefs.length}`);

    for (const ref of localRefs) {
        assert.ok(existsSync(join(root, ref)), `index.html references a missing file: ${ref}`);
    }
});

test('the fork sends nothing to third parties', async () => {
    const html = await read('index.html');

    assert.doesNotMatch(html, /googletagmanager|google-analytics|gtag\(/i);

    const remoteScripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)]
        .map(match => match[1])
        .filter(src => /^https?:/i.test(src));
    assert.deepEqual(remoteScripts, []);
});

test('app module is loaded last, after the classic vendor scripts', async () => {
    const html = await read('index.html');
    const appIndex = html.indexOf('js/app.js');
    const jqueryIndex = html.indexOf('jquery-3.5.1.slim.min.js');

    assert.ok(jqueryIndex > -1 && appIndex > jqueryIndex, 'jQuery must load before the app module');
    assert.match(html, /<script type="module" src="js\/app\.js"><\/script>/);
});

test('manifest.json is valid and its icons exist', async () => {
    const manifest = JSON.parse(await read('manifest.json'));

    assert.equal(manifest.name, 'Tabbypad Markdown');
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.display, 'standalone');
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 1);

    for (const icon of manifest.icons) {
        assert.ok(existsSync(join(root, icon.src)), `missing manifest icon: ${icon.src}`);
    }
});

test('the service worker only precaches files that exist', async () => {
    const sw = await read('sw.js');
    const entries = [...sw.matchAll(/'\.\/([^']*)'/g)].map(match => match[1]);

    assert.ok(entries.length >= 10, `expected a real precache list, found ${entries.length}`);

    for (const entry of entries) {
        const target = entry === '' ? root : join(root, entry);
        assert.ok(existsSync(target), `sw.js precaches a missing file: ./${entry}`);
    }
});

test('app.js imports resolve to real files', async () => {
    const app = await read('js/app.js');
    const specifiers = [...app.matchAll(/from '([^']+)'/g)].map(match => match[1]);

    assert.ok(specifiers.length >= 2);

    for (const specifier of specifiers) {
        const target = join(root, 'js', specifier);
        assert.ok(existsSync(target), `app.js imports a missing module: ${specifier}`);
    }
});

test('render.mjs exports everything app.js imports from it', async () => {
    const app = await read('js/app.js');
    const namedImport = app.match(/import \{([\s\S]*?)\} from '\.\/render\.mjs';/);

    assert.ok(namedImport, 'expected a named import from ./render.mjs');

    const imported = namedImport[1]
        .split(',')
        .map(name => name.trim())
        .filter(Boolean);

    const renderModule = await import('../js/render.mjs');

    assert.ok(imported.length >= 5);
    for (const name of imported) {
        assert.ok(name in renderModule, `render.mjs does not export ${name}`);
    }
});

test('every element id used by app.js exists in index.html', async () => {
    const [html, app] = await Promise.all([read('index.html'), read('js/app.js')]);
    const ids = new Set([...app.matchAll(/getElementById\('([^']+)'\)/g)].map(match => match[1]));

    assert.ok(ids.size >= 10, `expected real DOM lookups, found ${ids.size}`);

    for (const id of ids) {
        assert.ok(html.includes(`id="${id}"`), `index.html is missing id="${id}"`);
    }
});

test('notes open as rendered Markdown with a pencil toggle for split editing', async () => {
    const [html, app, css] = await Promise.all([
        read('index.html'),
        read('js/app.js'),
        read('css/markdown.css')
    ]);

    // The edit toggle is a real button marked as not pressed (view default).
    const toggle = html.match(/<button[^>]*id="editToggleBtn"[^>]*>/);
    assert.ok(toggle, 'index.html is missing the pencil edit toggle button');
    assert.match(toggle[0], /type="button"/);
    assert.match(toggle[0], /aria-pressed="false"/);
    assert.match(toggle[0], /aria-label="Edit this note"/);
    assert.match(html, /edit-icon-pencil/, 'pencil icon missing');
    assert.match(html, /edit-icon-view/, 'view icon missing');

    // A dedicated rendered view pane sits beside the split panes.
    assert.match(html, /id="viewPane"/);
    assert.match(html, /id="viewRender"/);

    // Existing notes open in the rendered view; new notes open for writing.
    assert.match(app, /applyNoteEditMode\(false, \{ focusTarget: markdownMode \? 'view' : 'editor' \}\)/);
    assert.match(app, /applyNoteEditMode\(true, \{ focusTarget: 'editor' \}\)/);

    // View mode only takes effect in Markdown mode and hides the split panes.
    assert.match(css, /\.custom-modal-content\.md-on\.view-mode \.editor-pane,\s*\n\.custom-modal-content\.md-on\.view-mode \.preview-pane \{\s*\n\s*display: none;/);
    assert.match(css, /\.custom-modal-content\.md-on\.view-mode \.view-pane \{\s*\n\s*display: flex;/);
    assert.match(css, /^\.view-pane \{\s*\n\s*display: none;/m, 'view pane is hidden outside view mode');
});

test('the preview toggle does not reuse the rendered-view eye icon', async () => {
    const html = await read('index.html');

    // The edit toggle's "back to reading" eye and the preview toggle used to
    // be two identical eye icons with different jobs. The eye must belong to
    // the edit toggle alone; the preview toggle shows split panes instead.
    const eyeUses = [...html.matchAll(/M2\.036 12\.322/g)].length;
    assert.equal(eyeUses, 1, `the eye icon must appear only once, found ${eyeUses}`);

    const previewToggle = html.match(/<a[^>]*id="previewToggleBtn"[\s\S]*?<\/a>/);
    assert.ok(previewToggle, 'preview toggle button is missing');
    assert.match(previewToggle[0], /<line x1="12" y1="4\.5" x2="12" y2="19\.5"/, 'preview toggle should show split panes');
});

test('cards can be dragged into a remembered custom order', async () => {
    const [app, css] = await Promise.all([read('js/app.js'), read('css/markdown.css')]);

    assert.match(app, /noteDiv\.draggable = true;/, 'cards must be draggable');
    assert.match(app, /gridContainer\.addEventListener\('dragstart'/);
    assert.match(app, /gridContainer\.addEventListener\('dragover'/);
    assert.match(app, /gridContainer\.addEventListener\('dragend'/);
    assert.match(app, /NOTE_ORDER_STORAGE_KEY/, 'the dragged order must be persisted');
    assert.match(app, /sortOrder === 'manual'/, 'the manual sort must be honoured');
    assert.match(app, /\{ newest: 'oldest', oldest: 'manual', manual: 'newest' \}/, 'the sort button cycles three states');
    assert.match(css, /\.grid-item\.dragging \{/);
});

test('the note window has a drag-to-resize corner grip', async () => {
    const [html, app, css] = await Promise.all([
        read('index.html'),
        read('js/app.js'),
        read('css/markdown.css')
    ]);

    assert.match(html, /id="modalResizeHandle"/);
    assert.match(app, /getElementById\('modalResizeHandle'\)/);
    assert.match(app, /setPointerCapture\(/, 'the drag must keep tracking outside the grip');
    assert.match(app, /NOTE_SIZE_STORAGE_KEY/, 'the custom size must be persisted');
    assert.match(css, /\.modal-resize-handle \{/);
    assert.match(css, /\.custom-modal-content\.resized \{/, 'a sized window must stretch its panes');
    assert.match(css, /\.custom-modal-content\.resizing \{/, 'resize drags must not be transition-animated');
});

test('notes can be imported from a bundle or plain Markdown files', async () => {
    const [html, app] = await Promise.all([read('index.html'), read('js/app.js')]);

    assert.match(html, /id="importNotesBtn"/, 'the navbar needs an import button');
    assert.match(html, /id="importNotesInput"/, 'a hidden file input backs the import button');
    assert.match(app, /getElementById\('importNotesBtn'\)/);
    assert.match(app, /getElementById\('importNotesInput'\)/);
    assert.match(app, /JSZip\.loadAsync/, 'ZIP bundles are unpacked with the vendored JSZip');
    assert.match(app, /notes\.json/, 'the bundle manifest carries card colours');
    assert.match(app, /existingIds\.has\(item\.id\)/, 'import must skip notes that already exist');
});

test('the workspace fits narrow phones and notes open maximized there', async () => {
    const [html, app, style, markdown] = await Promise.all([
        read('index.html'),
        read('js/app.js'),
        read('css/style.css'),
        read('css/markdown.css')
    ]);

    // The navbar rows wrap instead of pushing the page wider than a phone.
    assert.match(style, /\.flex-navbar \{[^}]*flex-wrap: wrap;/);
    assert.match(style, /\.btn-container \{[^}]*flex-wrap: wrap;/);

    // The card grid never demands more width than its container offers.
    assert.match(style, /repeat\(auto-fill, minmax\(min\(200px, 100%\), 1fr\)\)/);

    // Small screens open the note maximized; the corner button still toggles.
    assert.match(app, /function maximizeOnSmallScreens\(\)/);
    assert.match(app, /matchMedia\('\(max-width: 768px\)'\)/);
    assert.match(app, /maximizeOnSmallScreens\(\);/, 'called for both open paths');

    // The note overlay tracks the mobile browser UI.
    assert.match(markdown, /height: 100dvh/);
    assert.match(markdown, /grid-template-rows: minmax\(0, 1fr\)/, 'fullscreen panes fill the window');
});

test('rendered notes are left-aligned, not centred', async () => {
    const markdown = await read('css/markdown.css');

    // Upstream Tabbypad centres every <h2> for its own UI; rendered Markdown
    // headings must opt back out so notes read left-aligned.
    const headings = markdown.match(/\.markdown-body h1,[\s\S]*?\n\}/);
    assert.ok(headings, 'the shared markdown heading rule is missing');
    assert.match(headings[0], /text-align: start;/);
    assert.match(headings[0], /color: inherit;/);
});

test('the vendored libraries are listed in THIRD_PARTY_NOTICES.md', async () => {
    const notices = await read('THIRD_PARTY_NOTICES.md');
    const vendored = [
        'js/vendor/markdown-it.esm.min.mjs',
        'js/vendor/markdown-it.LICENSE.txt',
        'js/vendor/jquery-3.5.1.slim.min.js',
        'js/vendor/popper.min.js',
        'js/vendor/bootstrap.min.js',
        'js/vendor/jszip.min.js',
        'js/vendor/auto-animate.es.mjs',
        'css/bootstrap.min.css'
    ];

    for (const file of vendored) {
        assert.ok(existsSync(join(root, file)), `vendored file is missing: ${file}`);
        assert.ok(notices.includes(file), `THIRD_PARTY_NOTICES.md does not mention ${file}`);
    }
});
