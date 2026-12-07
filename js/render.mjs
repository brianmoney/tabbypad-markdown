/**
 * Tabbypad Markdown — pure rendering and export helpers.
 *
 * Nothing in this module touches the DOM, `window` or `localStorage`, so every
 * export can be unit-tested under plain Node (see tests/render.test.mjs) and
 * reused from the browser module in js/app.js.
 *
 * The Markdown parser is injected (`createRenderer(ctor)`) instead of being
 * imported here. That keeps this file dependency-free and lets the app load the
 * vendored bundle from js/vendor/markdown-it.esm.min.mjs.
 */

/** localStorage key holding the Markdown on/off preference. */
export const MARKDOWN_MODE_KEY = 'tabbypadMarkdown';

/** localStorage key holding whether the preview pane is visible. */
export const PREVIEW_PANE_KEY = 'tabbypadPreviewPane';

/** Characters rendered for a note card before it is cut off. */
export const CARD_EXCERPT_CHARS = 900;

/** Characters rendered into the modal preview pane. */
export const PREVIEW_EXCERPT_CHARS = 20000;

const EXTERNAL_LINK = /^https?:\/\//i;
const SURROGATE_HIGH_END = /[\uD800-\uDBFF]$/;
const FENCE_LINE = /^ {0,3}(?:```|~~~)/gm;

/**
 * ChatGPT (Deep Research) exports embed invisible web-search citation markers
 * wrapped in private-use characters: U+E200 … U+E201 around the cluster with
 * U+E202 separators, e.g. "\uE200cite\uE202turn572982search8\uE201". Outside
 * ChatGPT they render as junk like "citeturn572982search8". These helpers hide
 * them for DISPLAY only; the stored note keeps its original text.
 */
const CITATION_BLOCK = /\uE200(?:(?!\uE201)[\s\S])*\uE201/g;
const BARE_CITATION_RUN = /\bcite(?:\uE202*turn\d+[a-z]+\d*[\w-]*)+\uE202?/gi;
const CITATION_MARKERS = /[\uE200\uE201\uE202]/g;

/**
 * Remove AI citation-marker clusters and any stray private-use citation
 * characters from text that is about to be displayed.
 *
 * A wrapped block is only removed when it actually looks like a citation
 * cluster, so unknown private-use content survives untouched.
 *
 * @param {unknown} source
 * @returns {string}
 */
export function stripAiCitationMarkers(source) {
    const text = String(source ?? '');

    return text
        .replace(CITATION_BLOCK, (block) => (
            /\bcite\b|turn\d+/.test(block) ? '' : block
        ))
        .replace(BARE_CITATION_RUN, '')
        .replace(CITATION_MARKERS, '');
}

/**
 * Escape text so it can be interpolated into HTML.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Build the Markdown renderer used by the app.
 *
 * Raw HTML stays disabled: notes are plain text documents, and disabling HTML
 * means a pasted `<script>`/`<img onerror=…>` can never execute inside a card
 * or the preview pane. External links get `rel="noopener noreferrer"`.
 *
 * @param {new (options?: object) => { render(source: string): string }} MarkdownItCtor
 * @returns {{ render(source: string): string }}
 */
export function createRenderer(MarkdownItCtor) {
    if (typeof MarkdownItCtor !== 'function') {
        throw new TypeError('createRenderer() needs the markdown-it constructor');
    }

    const md = new MarkdownItCtor({
        html: false,
        linkify: true,
        breaks: true,
        typographer: false
    });

    const defaultLinkOpen = md.renderer.rules.link_open
        || ((tokens, idx, options, env, self) => self.renderToken(tokens, idx, options));

    md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
        const href = tokens[idx].attrGet('href') || '';
        if (EXTERNAL_LINK.test(href)) {
            tokens[idx].attrSet('target', '_blank');
            tokens[idx].attrSet('rel', 'noopener noreferrer');
        }
        return defaultLinkOpen(tokens, idx, options, env, self);
    };

    return {
        render: (source) => md.render(String(source ?? ''))
    };
}

/**
 * Cut `source` down to `maxChars` without breaking the Markdown that is left.
 *
 * Truncation happens at a word boundary when one is available, never splits a
 * surrogate pair, and closes an unterminated fenced code block so the excerpt
 * still renders as the author wrote it.
 *
 * @param {unknown} source
 * @param {number} maxChars
 * @returns {string}
 */
export function excerpt(source, maxChars = CARD_EXCERPT_CHARS) {
    const text = String(source ?? '');
    if (!Number.isFinite(maxChars) || maxChars <= 0 || text.length <= maxChars) {
        return text;
    }

    let cut = text.slice(0, maxChars);
    if (SURROGATE_HIGH_END.test(cut)) {
        cut = cut.slice(0, -1);
    }

    // Drop a trailing partial word, but only when the text uses spaces. Doing
    // this unconditionally would delete whole CJK paragraphs.
    const trimmed = cut.replace(/\s+\S*$/, '');
    if (trimmed.length > 0) {
        cut = trimmed;
    }

    const fences = (cut.match(FENCE_LINE) || []).length;
    if (fences % 2 === 1) {
        cut += '\n```';
    }

    return `${cut}\n\n…`;
}

/**
 * Render Markdown to HTML, optionally from a truncated excerpt.
 *
 * A parser failure never throws at the caller: the raw text is escaped instead,
 * so a malformed note still shows up in the grid.
 *
 * @param {unknown} source
 * @param {{ render(source: string): string } | null} renderer
 * @param {{ maxChars?: number }} [options]
 * @returns {string}
 */
export function renderMarkdown(source, renderer, { maxChars = 0 } = {}) {
    const clean = stripAiCitationMarkers(source);
    const text = maxChars > 0 ? excerpt(clean, maxChars) : clean;

    if (!renderer || typeof renderer.render !== 'function') {
        return `<p>${escapeHtml(text)}</p>`;
    }

    try {
        return renderer.render(text);
    } catch (error) {
        console.error('Markdown rendering failed:', error);
        return `<p>${escapeHtml(text)}</p>`;
    }
}

/**
 * @param {boolean} markdownMode
 * @returns {'md' | 'txt'}
 */
export function extensionFor(markdownMode) {
    return markdownMode ? 'md' : 'txt';
}

/**
 * @param {boolean} markdownMode
 * @returns {string}
 */
export function mimeTypeFor(markdownMode) {
    return markdownMode ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
}

/**
 * @param {string | number} id
 * @param {boolean} markdownMode
 * @returns {string}
 */
export function noteFileName(id, markdownMode) {
    return `note-${id}.${extensionFor(markdownMode)}`;
}

/**
 * Local calendar date as `YYYY-MM-DD` (sortable in file listings).
 * @param {Date} [date]
 * @returns {string}
 */
export function isoDate(date = new Date()) {
    const pad = (value) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * @param {Date} [date]
 * @returns {string}
 */
export function bundleFolderName(date = new Date()) {
    return `tabbypad-notes-bundle-${isoDate(date)}`;
}

/**
 * Resolve the stored preference. Markdown is this fork's default, so anything
 * other than an explicit `off` turns it on.
 *
 * @param {string | null | undefined} stored
 * @returns {boolean}
 */
export function readMarkdownPreference(stored) {
    return stored !== 'off';
}

/**
 * @param {boolean} enabled
 * @returns {'on' | 'off'}
 */
export function writeMarkdownPreference(enabled) {
    return enabled ? 'on' : 'off';
}
