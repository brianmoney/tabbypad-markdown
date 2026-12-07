import assert from 'node:assert/strict';
import { test } from 'node:test';

import MarkdownIt from '../js/vendor/markdown-it.esm.min.mjs';
import {
    CARD_EXCERPT_CHARS,
    MARKDOWN_MODE_KEY,
    PREVIEW_PANE_KEY,
    bundleFolderName,
    createRenderer,
    escapeHtml,
    excerpt,
    extensionFor,
    isoDate,
    mimeTypeFor,
    noteFileName,
    readMarkdownPreference,
    renderMarkdown,
    stripAiCitationMarkers,
    writeMarkdownPreference
} from '../js/render.mjs';

const renderer = createRenderer(MarkdownIt);

/* --------------------------------------------------------------- escaping */

test('escapeHtml escapes every HTML-significant character', () => {
    assert.equal(
        escapeHtml(`<b class="x">&'`),
        '&lt;b class=&quot;x&quot;&gt;&amp;&#39;'
    );
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(0), '0');
});

/* --------------------------------------------------------------- renderer */

test('createRenderer needs the markdown-it constructor', () => {
    assert.throws(() => createRenderer(undefined), TypeError);
    assert.throws(() => createRenderer({}), TypeError);
});

test('renders headings, emphasis and lists', () => {
    const html = renderMarkdown('# Title\n\nSome **bold** and _italic_.\n\n- one\n- two', renderer);

    assert.match(html, /<h1>Title<\/h1>/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /<em>italic<\/em>/);
    assert.match(html, /<li>one<\/li>/);
});

test('renders fenced code and tables', () => {
    const html = renderMarkdown('```js\nconst a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |', renderer);

    assert.match(html, /<pre><code class="language-js">/);
    assert.match(html, /<table>/);
    assert.match(html, /<th>a<\/th>/);
});

/* -------------------------------------------------- AI citation markers */

test('strips ChatGPT citation clusters wrapped in private-use markers', () => {
    const wrapped = '\uE200cite\uE202turn572982search8\uE202turn326612search9\uE202turn165213search36\uE201';

    assert.equal(stripAiCitationMarkers(`supply chain. ${wrapped}`), 'supply chain. ');
    assert.equal(
        stripAiCitationMarkers('production. \uE200cite\uE202turn604542search6\uE202turn248995search11\uE201'),
        'production. '
    );
});

test('strips bare citation runs without wrappers', () => {
    assert.equal(stripAiCitationMarkers('A note citeturn0search1 continues.'), 'A note  continues.');
});

test('leaves ordinary prose about citations untouched', () => {
    const prose = 'Please cite the source; the turn-by-turn directions are in note 572982.';

    assert.equal(stripAiCitationMarkers(prose), prose);
});

test('keeps the content of unknown private-use blocks but drops their markers', () => {
    assert.equal(stripAiCitationMarkers('before \uE200icon glyph\uE201 after'), 'before icon glyph after');
});

test('rendered markdown output contains no citation junk', () => {
    const html = renderMarkdown('# Title\n\nText ends here. \uE200cite\uE202turn604542search6\uE201\n', renderer);

    assert.doesNotMatch(html, /cite|turn\d+/i);
    assert.match(html, /<h1>Title<\/h1>/);
    assert.match(html, /Text ends here\./);
});

test('raw HTML in a note is escaped, never executed', () => {
    const script = renderMarkdown('<script>alert(1)</script>', renderer);
    assert.ok(!script.includes('<script'), 'script tag must not survive');
    assert.match(script, /&lt;script&gt;/);

    const img = renderMarkdown('<img src=x onerror=alert(1)>', renderer);
    assert.ok(!img.includes('<img'), 'img tag must not survive');
    assert.match(img, /&lt;img/);
});

test('javascript: links are stripped', () => {
    const html = renderMarkdown('[click me](javascript:alert(1))', renderer);
    assert.ok(!/href="javascript:/i.test(html), html);
});

test('external links open in a new tab without leaking the opener', () => {
    const html = renderMarkdown('[site](https://example.com/docs)', renderer);
    assert.match(html, /href="https:\/\/example\.com\/docs"/);
    assert.match(html, /target="_blank"/);
    assert.match(html, /rel="noopener noreferrer"/);
});

test('relative links stay in the same tab', () => {
    const html = renderMarkdown('[other](./other.md)', renderer);
    assert.match(html, /href="\.\/other\.md"/);
    assert.ok(!html.includes('target="_blank"'), html);
});

test('autolinks bare URLs because linkify is on', () => {
    assert.match(renderMarkdown('See https://example.com now', renderer), /<a href="https:\/\/example\.com"/);
});

test('a failing renderer degrades to escaped text', () => {
    const originalError = console.error;
    console.error = () => {};
    try {
        const html = renderMarkdown('<b>x</b>', { render() { throw new Error('boom'); } });
        assert.equal(html, '<p>&lt;b&gt;x&lt;/b&gt;</p>');
    } finally {
        console.error = originalError;
    }
});

test('a missing renderer degrades to escaped text', () => {
    assert.equal(renderMarkdown('<b>x</b>', null), '<p>&lt;b&gt;x&lt;/b&gt;</p>');
});

test('maxChars truncates before rendering', () => {
    const html = renderMarkdown('a'.repeat(50), renderer, { maxChars: 5 });
    assert.ok(html.includes('…'), html);
    assert.ok(html.length < 50, html);
});

/* ---------------------------------------------------------------- excerpt */

test('short text is returned untouched', () => {
    assert.equal(excerpt('hello world', 100), 'hello world');
});

test('excerpt trims a trailing partial word', () => {
    assert.equal(excerpt('one two three four', 10), 'one two\n\n…');
});

test('excerpt never splits a surrogate pair', () => {
    const source = 'a'.repeat(9) + '😀😀😀';
    assert.equal(excerpt(source, 10), `${'a'.repeat(9)}\n\n…`);
});

test('excerpt keeps CJK text intact', () => {
    const source = '漢字'.repeat(50);
    const result = excerpt(source, 10);
    assert.equal(result, `${'漢字'.repeat(5)}\n\n…`);
});

test('excerpt closes an unterminated code fence', () => {
    const source = `Intro\n\n\`\`\`js\n${'x'.repeat(300)}\n\`\`\`\n`;
    const result = excerpt(source, 40);

    assert.ok(result.endsWith('```\n\n…'), result);
    assert.equal((result.match(/^ {0,3}(?:```|~~~)/gm) || []).length % 2, 0);
});

test('non-positive maxChars disables truncation', () => {
    assert.equal(excerpt('hello', 0), 'hello');
    assert.equal(excerpt('hello', -5), 'hello');
    assert.equal(excerpt('hello', Number.NaN), 'hello');
});

test('excerpt falls back to the full text for odd input', () => {
    assert.equal(excerpt(null, 10), '');
    assert.equal(excerpt(undefined, 10), '');
});

/* ------------------------------------------------------------------ files */

test('file extensions follow the Markdown switch', () => {
    assert.equal(extensionFor(true), 'md');
    assert.equal(extensionFor(false), 'txt');
    assert.equal(mimeTypeFor(true), 'text/markdown;charset=utf-8');
    assert.equal(mimeTypeFor(false), 'text/plain;charset=utf-8');
});

test('note file names are stable and safe', () => {
    assert.equal(noteFileName(42, true), 'note-42.md');
    assert.equal(noteFileName('42', false), 'note-42.txt');
});

test('bundle names use a sortable local date', () => {
    const date = new Date(2026, 11, 5);
    assert.equal(isoDate(date), '2026-12-05');
    assert.equal(bundleFolderName(date), 'tabbypad-notes-bundle-2026-12-05');
});

/* ------------------------------------------------------------- preference */

test('Markdown mode defaults to on', () => {
    assert.equal(readMarkdownPreference(null), true);
    assert.equal(readMarkdownPreference(undefined), true);
    assert.equal(readMarkdownPreference('on'), true);
    assert.equal(readMarkdownPreference('nonsense'), true);
    assert.equal(readMarkdownPreference('off'), false);
    assert.equal(writeMarkdownPreference(true), 'on');
    assert.equal(writeMarkdownPreference(false), 'off');
});

test('storage keys and excerpt budget are exported constants', () => {
    assert.equal(MARKDOWN_MODE_KEY, 'tabbypadMarkdown');
    assert.equal(PREVIEW_PANE_KEY, 'tabbypadPreviewPane');
    assert.ok(CARD_EXCERPT_CHARS > 200);
});
