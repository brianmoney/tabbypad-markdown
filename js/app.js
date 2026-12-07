/**
 * Tabbypad Markdown — application entry point.
 *
 * A fork of Tabbypad (https://notepad.js.org/tabbypad/) by Amit Merchant.
 * Notes live in IndexedDB; Markdown is rendered locally with markdown-it.
 * All third-party code is vendored, so the app runs as plain static files.
 */

import MarkdownIt from './vendor/markdown-it.esm.min.mjs';
import autoAnimate from './vendor/auto-animate.es.mjs';
import {
    CARD_EXCERPT_CHARS,
    MARKDOWN_MODE_KEY,
    PREVIEW_EXCERPT_CHARS,
    PREVIEW_PANE_KEY,
    bundleFolderName,
    createRenderer,
    extensionFor,
    mimeTypeFor,
    noteFileName,
    readMarkdownPreference,
    renderMarkdown,
    stripAiCitationMarkers,
    writeMarkdownPreference
} from './render.mjs';

const PREVIEW_DEBOUNCE_MS = 120;
const THEME_STORAGE_KEY = 'tabbypadTheme';
const SORT_ORDER_STORAGE_KEY = 'tabbypadSortOrder';
const NOTE_ORDER_STORAGE_KEY = 'tabbypadNoteOrder';
const NOTE_SIZE_STORAGE_KEY = 'tabbypadNoteSize';
const MIN_NOTE_WIDTH = 420;
const MIN_NOTE_HEIGHT = 300;

const gridContainer = document.getElementById('gridContainer');
const noteModal = document.getElementById('noteModal');
const noteModalContent = document.querySelector('.custom-modal-content');
const fullscreenNote = document.getElementById('fullscreenNote');
const noteModalClose = document.getElementById('noteModalClose');
const saveNoteBtn = document.getElementById('saveNoteBtn');
const deleteNoteBtn = document.getElementById('deleteNoteBtn');
const copyNoteBtn = document.getElementById('copyNoteBtn');
const downloadNoteBtn = document.getElementById('downloadNoteBtn');
const sortToggleBtn = document.getElementById('sortToggleBtn');
const sortText = document.querySelector('.sort-text');
const themeToggleBtn = document.getElementById('themeToggle');
const markdownToggleBtn = document.getElementById('markdownToggle');
const previewToggleBtn = document.getElementById('previewToggleBtn');
const previewPane = document.getElementById('previewPane');
const markdownPreview = document.getElementById('markdownPreview');
const editToggleBtn = document.getElementById('editToggleBtn');
const viewPane = document.getElementById('viewPane');
const viewRender = document.getElementById('viewRender');
const searchInput = document.getElementById('searchInput');
const escToCancel = document.querySelector('.esc-to-cancel');
const modalResizeHandle = document.getElementById('modalResizeHandle');
const importNotesBtn = document.getElementById('importNotesBtn');
const importNotesInput = document.getElementById('importNotesInput');

const markdown = createRenderer(MarkdownIt);

let notes = [];
let db;
let currentNoteId = null; // id of the note being edited, or null for a new one
// The sort button cycles newest → oldest → manual ("My order"). Dragging a
// card switches to the manual order, which is remembered across visits.
let sortOrder = readSortOrder(localStorage.getItem(SORT_ORDER_STORAGE_KEY));
let noteOrder = readNoteOrder(localStorage.getItem(NOTE_ORDER_STORAGE_KEY)); // card ids in the dragged order
let storedNoteSize = readStoredNoteSize(); // saved note-window size, or null for the default
let draggedCard = null; // grid card currently being dragged
let markdownMode = readMarkdownPreference(localStorage.getItem(MARKDOWN_MODE_KEY));
let previewVisible = localStorage.getItem(PREVIEW_PANE_KEY) !== 'hidden';
let previewTimer = null;
// Notes open as rendered Markdown (view mode); the pencil switches to the
// split editor. New notes skip straight to the editor.
let noteEditMode = false;
let savedContentBaseline = ''; // note content as last opened/saved, for dirty tracking

/* ------------------------------------------------------------------ theme */

const darkMetaColor = '#0f131a';
const lightMetaColor = '#f8f9fa';
const metaThemeColor = document.querySelector('meta[name="theme-color"]');
const systemThemeQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function updateThemeToggle(theme) {
    if (!themeToggleBtn) return;
    const label = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
    themeToggleBtn.setAttribute('aria-label', label);
    themeToggleBtn.setAttribute('title', label);
}

function applyTheme(theme, persist = true) {
    const isDark = theme === 'dark';
    document.body.classList.toggle('dark', isDark);
    if (metaThemeColor) {
        metaThemeColor.setAttribute('content', isDark ? darkMetaColor : lightMetaColor);
    }
    updateThemeToggle(theme);
    if (persist) {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
    }
}

function initTheme() {
    const storedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const hasStoredTheme = storedTheme === 'dark' || storedTheme === 'light';
    const initialTheme = hasStoredTheme
        ? storedTheme
        : (systemThemeQuery && systemThemeQuery.matches ? 'dark' : 'light');

    applyTheme(initialTheme, hasStoredTheme);

    if (themeToggleBtn) {
        themeToggleBtn.addEventListener('click', () => {
            const nextTheme = document.body.classList.contains('dark') ? 'light' : 'dark';
            applyTheme(nextTheme, true);
        });
    }

    if (systemThemeQuery) {
        const handleDeviceChange = (event) => {
            if (!localStorage.getItem(THEME_STORAGE_KEY)) {
                applyTheme(event.matches ? 'dark' : 'light', false);
            }
        };
        if (typeof systemThemeQuery.addEventListener === 'function') {
            systemThemeQuery.addEventListener('change', handleDeviceChange);
        } else if (typeof systemThemeQuery.addListener === 'function') {
            systemThemeQuery.addListener(handleDeviceChange);
        }
    }
}

/* ---------------------------------------------------------- markdown mode */

function updateMarkdownToggle() {
    if (!markdownToggleBtn) return;
    const label = markdownMode
        ? 'Markdown preview is on — click to write plain text'
        : 'Markdown preview is off — click to render Markdown';
    markdownToggleBtn.classList.toggle('is-active', markdownMode);
    markdownToggleBtn.setAttribute('aria-pressed', String(markdownMode));
    markdownToggleBtn.setAttribute('aria-label', label);
    markdownToggleBtn.setAttribute('title', label);
}

function applyPreviewVisibility() {
    noteModalContent.classList.toggle('preview-hidden', !previewVisible);
    if (previewToggleBtn) {
        previewToggleBtn.classList.toggle('is-off', !previewVisible);
        const label = previewVisible ? 'Hide the Markdown preview' : 'Show the Markdown preview';
        previewToggleBtn.setAttribute('aria-pressed', String(previewVisible));
        previewToggleBtn.setAttribute('aria-label', label);
        previewToggleBtn.setAttribute('title', label);
    }
}

function applyMarkdownMode(enabled, { persist = true } = {}) {
    markdownMode = enabled;
    document.body.classList.toggle('markdown-mode', markdownMode);
    noteModalContent.classList.toggle('md-on', markdownMode);
    updateMarkdownToggle();
    applyPreviewVisibility();
    updateSaveButton();

    if (persist) {
        localStorage.setItem(MARKDOWN_MODE_KEY, writeMarkdownPreference(markdownMode));
    }

    renderNotes();
    renderPreview();
}

function schedulePreview() {
    if (!markdownMode) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, PREVIEW_DEBOUNCE_MS);
}

function renderPreview() {
    clearTimeout(previewTimer);
    if (!previewPane || !markdownPreview) return;

    if (!markdownMode) {
        previewPane.hidden = true;
        markdownPreview.innerHTML = '';
        return;
    }

    previewPane.hidden = false;
    const source = fullscreenNote.value;

    if (source.trim() === '') {
        markdownPreview.innerHTML = '<p class="preview-placeholder">Rendered Markdown shows up here as you type.</p>';
        return;
    }

    markdownPreview.innerHTML = renderMarkdown(source, markdown, { maxChars: PREVIEW_EXCERPT_CHARS });
}

/* --------------------------------------------------------- note view mode */

function renderNoteView() {
    if (!viewPane || !viewRender) return;
    const source = fullscreenNote.value;

    if (source.trim() === '') {
        viewRender.innerHTML = '<p class="preview-placeholder">This note is empty — click the pencil to start writing.</p>';
        return;
    }

    viewRender.innerHTML = renderMarkdown(source, markdown);
}

function updateEditToggle() {
    if (!editToggleBtn) return;
    editToggleBtn.classList.toggle('is-editing', noteEditMode);
    const label = noteEditMode ? 'Back to the rendered note' : 'Edit this note';
    editToggleBtn.setAttribute('aria-pressed', String(noteEditMode));
    editToggleBtn.setAttribute('aria-label', label);
    editToggleBtn.setAttribute('title', label);
}

function updateSaveButton() {
    if (!saveNoteBtn) return;
    // In the rendered view the Save button only earns its place once the note
    // has actually been changed (e.g. edited in split mode and viewed again);
    // in the split editor it stays available as before.
    const dirty = fullscreenNote.value !== savedContentBaseline;
    const visible = !markdownMode || noteEditMode || dirty;
    saveNoteBtn.style.display = visible ? 'inline-block' : 'none';
}

function applyNoteEditMode(editing, { focusTarget = null } = {}) {
    noteEditMode = editing;
    noteModalContent.classList.toggle('view-mode', markdownMode && !editing);
    updateEditToggle();
    updateSaveButton();

    if (markdownMode && !editing) {
        renderNoteView();
    }

    if (focusTarget === 'editor') {
        fullscreenNote.focus();
    } else if (focusTarget === 'view' && viewPane) {
        viewPane.focus({ preventScroll: true });
    }
}

/* -------------------------------------------------------------- IndexedDB */

function initIndexedDB() {
    const request = indexedDB.open('NotesDB', 1);

    request.onupgradeneeded = function (event) {
        db = event.target.result;
        db.createObjectStore('notes', { keyPath: 'id' });
    };

    request.onsuccess = function (event) {
        db = event.target.result;
        migrateNotesFromLocalStorage();
        loadNotesFromIndexedDB();
    };

    request.onerror = function (event) {
        console.error('Database error: ' + event.target.errorCode);
    };
}

function migrateNotesFromLocalStorage() {
    const storedNotes = JSON.parse(localStorage.getItem('notes'));

    if (storedNotes && Array.isArray(storedNotes)) {
        const transaction = db.transaction(['notes'], 'readwrite');
        const objectStore = transaction.objectStore('notes');

        storedNotes.forEach(note => {
            objectStore.add(note);
        });

        transaction.oncomplete = function () {
            localStorage.removeItem('notes');
        };

        transaction.onerror = function (event) {
            console.error('Error migrating notes to IndexedDB:', event.target.errorCode);
        };
    }
}

function loadNotesFromIndexedDB() {
    const transaction = db.transaction(['notes'], 'readonly');
    const objectStore = transaction.objectStore('notes');
    const request = objectStore.getAll();

    request.onsuccess = function (event) {
        const notesFromDB = event.target.result;
        if (notesFromDB.length > 0) {
            notes = notesFromDB;
        }
        renderNotes();
    };
}

/* -------------------------------------------------------------- note modal */

function updateSelectedColor(color) {
    if (!noteModalContent) return;

    noteModalContent.classList.remove(
        'modal-pastel-yellow', 'modal-pastel-blue', 'modal-pastel-green',
        'modal-pastel-pink', 'modal-pastel-purple', 'modal-default-grid-color'
    );
    noteModalContent.classList.add(`modal-${color}`);

    document.querySelectorAll('.color-option').forEach(option => {
        option.classList.remove('selected');
    });

    const selectedOption = document.querySelector(`.color-option[data-color="${color}"]`);
    if (selectedOption) {
        selectedOption.classList.add('selected');
    }
}

// On phones the windowed note card wastes most of the screen, so notes open
// maximized; the corner button still toggles back to the card.
function maximizeOnSmallScreens() {
    if (window.matchMedia('(max-width: 768px)').matches) {
        noteModalContent.classList.add('fullscreen');
    }
}

function openFullscreen(note) {
    if (typeof note === 'string') {
        fullscreenNote.value = note;
        savedContentBaseline = note;
        updateSelectedColor('default-grid-color');
        currentNoteId = null;
    } else {
        fullscreenNote.value = note.content || '';
        savedContentBaseline = note.content || '';
        updateSelectedColor(note.color || 'default-grid-color');
        currentNoteId = note.id;
    }

    deleteNoteBtn.style.display = 'inline-block';
    copyNoteBtn.style.display = 'inline-block';
    downloadNoteBtn.style.display = 'inline-block';
    noteModal.style.display = 'flex';
    applyNoteSize(storedNoteSize);
    maximizeOnSmallScreens();

    // Existing notes open as rendered Markdown by default.
    applyNoteEditMode(false, { focusTarget: markdownMode ? 'view' : 'editor' });
    renderPreview();
}

function createNewNote() {
    fullscreenNote.value = '';
    savedContentBaseline = '';
    currentNoteId = null;
    deleteNoteBtn.style.display = 'none';
    copyNoteBtn.style.display = 'none';
    downloadNoteBtn.style.display = 'none';
    noteModal.style.display = 'flex';
    applyNoteSize(storedNoteSize);
    maximizeOnSmallScreens();
    updateSelectedColor('default-grid-color');
    // A brand-new note has nothing to render yet, so open it for writing.
    applyNoteEditMode(true, { focusTarget: 'editor' });
    renderPreview();
}

function closeNoteModal() {
    noteModal.style.display = 'none';
}

/* --------------------------------------------------- note window resizing */

function readStoredNoteSize() {
    try {
        const size = JSON.parse(localStorage.getItem(NOTE_SIZE_STORAGE_KEY) || 'null');
        if (size && typeof size.width === 'number' && typeof size.height === 'number') {
            return size;
        }
    } catch (error) {
        /* A broken preference must never block the note window. */
    }
    return null;
}

function clampNoteSize(width, height) {
    return {
        width: Math.min(window.innerWidth - 24, Math.max(MIN_NOTE_WIDTH, width)),
        height: Math.min(window.innerHeight - 24, Math.max(MIN_NOTE_HEIGHT, height))
    };
}

function applyNoteSize(size) {
    if (!size) {
        noteModalContent.style.width = '';
        noteModalContent.style.height = '';
        noteModalContent.classList.remove('resized');
        return;
    }

    const clamped = clampNoteSize(size.width, size.height);
    noteModalContent.style.width = `${Math.round(clamped.width)}px`;
    noteModalContent.style.height = `${Math.round(clamped.height)}px`;
    noteModalContent.classList.add('resized');
}

function resizeNoteWindow(event) {
    event.preventDefault();
    noteModalContent.classList.add('resizing');
    const rect = noteModalContent.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const startWidth = rect.width;
    const startHeight = rect.height;

    const onMove = (moveEvent) => {
        applyNoteSize(clampNoteSize(
            startWidth + (moveEvent.clientX - startX),
            startHeight + (moveEvent.clientY - startY)
        ));
    };

    const onUp = () => {
        modalResizeHandle.removeEventListener('pointermove', onMove);
        modalResizeHandle.removeEventListener('pointerup', onUp);
        modalResizeHandle.removeEventListener('pointercancel', onUp);
        noteModalContent.classList.remove('resizing');

        storedNoteSize = {
            width: parseFloat(noteModalContent.style.width),
            height: parseFloat(noteModalContent.style.height)
        };
        localStorage.setItem(NOTE_SIZE_STORAGE_KEY, JSON.stringify(storedNoteSize));
    };

    // Pointer capture keeps the drag alive even when the cursor leaves the grip.
    modalResizeHandle.setPointerCapture(event.pointerId);
    modalResizeHandle.addEventListener('pointermove', onMove);
    modalResizeHandle.addEventListener('pointerup', onUp);
    modalResizeHandle.addEventListener('pointercancel', onUp);
}

function resetNoteWindowSize() {
    storedNoteSize = null;
    localStorage.removeItem(NOTE_SIZE_STORAGE_KEY);
    applyNoteSize(null);
}

function saveNote() {
    if (!db) return;

    const noteContent = fullscreenNote.value;
    const selectedColor = document.querySelector('.color-option.selected')?.getAttribute('data-color') || 'default-grid-color';

    const transaction = db.transaction(['notes'], 'readwrite');
    const objectStore = transaction.objectStore('notes');

    if (currentNoteId) {
        const existingNote = notes.find(note => note.id === currentNoteId);
        if (existingNote) {
            existingNote.content = noteContent;
            existingNote.color = selectedColor;
            objectStore.put(existingNote);
        }
        currentNoteId = null;
    } else {
        const note = {
            id: Date.now(),
            content: noteContent,
            created_at: new Date().toISOString(),
            color: selectedColor
        };
        objectStore.add(note);
        notes.push(note);
    }

    transaction.oncomplete = function () {
        savedContentBaseline = noteContent;
        renderNotes();
        closeNoteModal();
        showToast(markdownMode ? 'Note saved as Markdown' : 'Note saved');
    };
}

function persistNoteColor(color) {
    // The rendered view has no Save button, so a colour picked there has to
    // stick right away. In the split editor the colour still travels with the
    // next Save Note click, as before.
    if (!markdownMode || noteEditMode || currentNoteId === null || !db) return;

    const existingNote = notes.find(note => note.id === currentNoteId);
    if (!existingNote || (existingNote.color || 'default-grid-color') === color) return;

    existingNote.color = color;

    const transaction = db.transaction(['notes'], 'readwrite');
    transaction.objectStore('notes').put(existingNote);

    transaction.oncomplete = function () {
        renderNotes();
    };

    transaction.onerror = function (event) {
        console.error('Error saving note color to IndexedDB:', event.target.errorCode);
    };
}

/* ------------------------------------------------------------------- cards */

function paintNoteContent(container, note) {
    const source = note.content || '';

    if (markdownMode) {
        container.classList.add('markdown-body');
        container.innerHTML = source.trim() === ''
            ? ''
            : renderMarkdown(source, markdown, { maxChars: CARD_EXCERPT_CHARS });
    } else {
        container.classList.remove('markdown-body');
        container.textContent = stripAiCitationMarkers(source);
    }
}

function createNoteElement(note) {
    const noteDiv = document.createElement('div');
    noteDiv.className = `grid-item ${note.color || 'default-grid-color'}`;
    noteDiv.dataset.id = String(note.id);
    noteDiv.draggable = true;

    const contentDiv = document.createElement('div');
    contentDiv.className = 'note-content';
    paintNoteContent(contentDiv, note);

    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'note-actions';

    const dateDiv = document.createElement('div');
    dateDiv.className = 'note-date';
    dateDiv.textContent = getRelativeTime(note.created_at);
    dateDiv.title = getFormattedDate(note.created_at);

    const actionButtonsDiv = document.createElement('div');
    actionButtonsDiv.className = 'action-buttons';

    const copyBtn = document.createElement('button');
    copyBtn.className = 'action-btn';
    copyBtn.title = markdownMode ? 'Copy Markdown source' : 'Copy note';
    copyBtn.innerHTML = `
        <svg class="action-icon" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" />
        </svg>
        <svg class="checkmark-icon" style="display:none" width="20" height="20" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5" />
        </svg>
    `;
    copyBtn.addEventListener('click', e => {
        e.stopPropagation();
        navigator.clipboard.writeText(note.content).then(() => {
            copyBtn.classList.add('copied');
            setTimeout(() => copyBtn.classList.remove('copied'), 800);
        });
    });

    const downloadBtn = document.createElement('button');
    downloadBtn.className = 'action-btn';
    downloadBtn.title = markdownMode ? 'Download as Markdown' : 'Download note';
    downloadBtn.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
        </svg>
    `;
    downloadBtn.addEventListener('click', e => {
        e.stopPropagation();
        downloadText(note.content || '', noteFileName(note.id, markdownMode));
    });

    actionButtonsDiv.append(copyBtn, downloadBtn);
    actionsDiv.append(dateDiv, actionButtonsDiv);
    noteDiv.append(contentDiv, actionsDiv);

    contentDiv.addEventListener('click', () => openFullscreen(note));

    return noteDiv;
}

function readSortOrder(value) {
    return value === 'oldest' || value === 'manual' ? value : 'newest';
}

function readNoteOrder(value) {
    try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed)) {
            return parsed.filter(id => typeof id === 'number');
        }
    } catch (error) {
        /* A broken preference falls back to the default order. */
    }
    return [];
}

function getSortedNotes(notesToSort = notes) {
    if (sortOrder === 'manual') {
        // Dragged cards keep their arrangement; notes created afterwards lead
        // the grid (newest first) until they are dragged into place.
        const rank = new Map(noteOrder.map((id, index) => [id, index]));
        const arranged = [];
        const fresh = [];
        notesToSort.forEach(note => (rank.has(note.id) ? arranged : fresh).push(note));
        arranged.sort((a, b) => rank.get(a.id) - rank.get(b.id));
        fresh.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        return [...fresh, ...arranged];
    }

    return [...notesToSort].sort((a, b) => {
        const dateA = new Date(a.created_at);
        const dateB = new Date(b.created_at);
        return sortOrder === 'newest' ? dateB - dateA : dateA - dateB;
    });
}

function setSortOrder(order) {
    sortOrder = order;
    localStorage.setItem(SORT_ORDER_STORAGE_KEY, order);
    updateSortButton();
    renderNotes();
}

function persistManualOrder() {
    const ids = [...gridContainer.querySelectorAll('.grid-item')].map(el => Number(el.dataset.id));
    if (ids.length === 0) return;

    noteOrder = ids;
    localStorage.setItem(NOTE_ORDER_STORAGE_KEY, JSON.stringify(noteOrder));
    setSortOrder('manual');
}

function renderNotes(filteredNotes = null) {
    const notesToRender = filteredNotes !== null ? getSortedNotes(filteredNotes) : getSortedNotes();

    const existing = new Map(
        [...gridContainer.querySelectorAll('.grid-item')]
            .map(el => [el.dataset.id, el])
    );

    const emptyState = gridContainer.querySelector('.empty-state');
    if (notesToRender.length === 0) {
        if (!emptyState) {
            const emptyStateDiv = document.createElement('div');
            emptyStateDiv.className = 'empty-state';
            emptyStateDiv.innerHTML = `
                <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
                </svg>
                <p>No notes yet</p>
                <p class="empty-state-subtitle">Click the + button to write your first Markdown note</p>
            `;
            gridContainer.appendChild(emptyStateDiv);
        }
        existing.forEach(el => el.remove());
        return;
    } else if (emptyState) {
        emptyState.remove();
    }

    const incomingIds = new Set(notesToRender.map(n => String(n.id)));
    existing.forEach((el, id) => {
        if (!incomingIds.has(id)) el.remove();
    });

    notesToRender.forEach((note, index) => {
        const id = String(note.id);
        let el = existing.get(id);

        if (!el) {
            el = createNoteElement(note);
        } else {
            el.className = `grid-item ${note.color || 'default-grid-color'}`;
            paintNoteContent(el.querySelector('.note-content'), note);
        }

        const ref = gridContainer.children[index];
        if (ref !== el) {
            gridContainer.insertBefore(el, ref || null);
        }
    });
}

/* --------------------------------------------------------------- downloads */

function downloadText(content, filename) {
    const blob = new Blob([content], { type: mimeTypeFor(markdownMode) });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
}

function downloadAllNotes() {
    if (notes.length === 0) {
        showToast('No notes to download yet');
        return;
    }

    const folderName = bundleFolderName();
    const extension = extensionFor(markdownMode);
    const zip = new JSZip();
    const folder = zip.folder(folderName);

    notes.forEach(note => {
        folder.file(`note_${note.id}.${extension}`, note.content || '');
    });

    // A tiny manifest carries the card colours, which plain .md files cannot.
    folder.file('notes.json', JSON.stringify(
        notes.map(note => ({ id: note.id, color: note.color || 'default-grid-color' })),
        null,
        2
    ));

    zip.generateAsync({ type: 'blob' }).then(content => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(content);
        link.download = `${folderName}.zip`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);
        showToast(`Saved ${notes.length} note${notes.length === 1 ? '' : 's'} as ${extension.toUpperCase()}`);
    });
}

/* ------------------------------------------------------------------ import */

function freshNoteId() {
    let id = Date.now();
    while (notes.some(note => note.id === id)) {
        id += 1;
    }
    return id;
}

async function importFiles(fileList) {
    if (!fileList || fileList.length === 0) return;

    const collected = [];

    for (const file of fileList) {
        try {
            if (/\.zip$/i.test(file.name) || file.type === 'application/zip') {
                for (const item of await readNotesFromZip(file)) {
                    collected.push(item);
                }
            } else if (/\.(md|txt|markdown)$/i.test(file.name) || /^text\//.test(file.type)) {
                const content = await file.text();
                if (content.trim() !== '') {
                    collected.push({ id: freshNoteId(), content, color: 'default-grid-color' });
                }
            } else {
                showToast(`Skipped ${file.name} — not a ZIP or Markdown file`);
            }
        } catch (error) {
            console.error('Error reading import file:', error);
            showToast(`Could not read ${file.name}`);
        }
    }

    importNotes(collected);
}

async function readNotesFromZip(file) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const colorsById = new Map();
    const imported = [];
    const entries = Object.values(zip.files).filter(entry => !entry.dir);

    // The manifest written beside the note files carries the card colours.
    const manifestEntry = entries.find(entry => /(^|\/)notes\.json$/i.test(entry.name));
    if (manifestEntry) {
        try {
            const manifest = JSON.parse(await manifestEntry.async('string'));
            if (Array.isArray(manifest)) {
                manifest.forEach(item => {
                    if (item && typeof item.id === 'number' && typeof item.color === 'string') {
                        colorsById.set(item.id, item.color);
                    }
                });
            }
        } catch (error) {
            /* A bundle without a readable manifest still imports its notes. */
        }
    }

    for (const entry of entries) {
        if (/(^|\/)notes\.json$/i.test(entry.name)) continue;
        if (!/\.(md|txt|markdown)$/i.test(entry.name)) continue;

        const content = await entry.async('string');
        if (content.trim() === '') continue;

        // Bundles name their files note_<id>.md, single downloads note-<id>.md;
        // anything else gets a fresh id.
        const match = entry.name.match(/note[-_](\d+)\.(?:md|txt|markdown)$/i);
        const id = match ? Number(match[1]) : freshNoteId();
        imported.push({ id, content, color: colorsById.get(id) || 'default-grid-color' });
    }

    return imported;
}

function importNotes(collected) {
    if (!collected || collected.length === 0) {
        showToast('No notes found in that file');
        return;
    }

    const existingIds = new Set(notes.map(note => note.id));
    const fresh = [];
    let skipped = 0;

    collected.forEach(item => {
        if (existingIds.has(item.id)) {
            // A note with the same id already lives here; the local copy always
            // wins, so importing can never overwrite or destroy anything.
            skipped += 1;
            return;
        }
        existingIds.add(item.id);
        fresh.push({
            id: item.id,
            content: item.content,
            // The id was Date.now() when the note was created, so the original
            // date can be recovered from it.
            created_at: item.id > 1e12 ? new Date(item.id).toISOString() : new Date().toISOString(),
            color: item.color || 'default-grid-color'
        });
    });

    if (fresh.length === 0) {
        showToast(`Nothing new — ${skipped} note${skipped === 1 ? ' was' : 's were'} already here`);
        return;
    }

    const transaction = db.transaction(['notes'], 'readwrite');
    const objectStore = transaction.objectStore('notes');
    fresh.forEach(note => objectStore.add(note));

    transaction.oncomplete = function () {
        notes.push(...fresh);
        renderNotes();
        const suffix = skipped > 0 ? `, ${skipped} already here` : '';
        showToast(fresh.length === 1 ? `Imported 1 note${suffix}` : `Imported ${fresh.length} notes${suffix}`);
    };

    transaction.onerror = function (event) {
        console.error('Error importing notes into IndexedDB:', event.target.errorCode);
        showToast('Import failed');
    };
}

/* ------------------------------------------------------------------- toast */

function showToast(message) {
    const toast = document.getElementById('toast');
    toast.querySelector('.toast-body').textContent = message;
    toast.style.display = 'block';
    setTimeout(() => {
        toast.style.display = 'none';
    }, 2000);
}

/* ------------------------------------------------------------------- dates */

function getRelativeTime(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const seconds = Math.floor((now - date) / 1000);

    if (seconds < 60) {
        return seconds <= 1 ? 'just now' : `${seconds} secs ago`;
    }

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) {
        return minutes === 1 ? '1 min ago' : `${minutes} mins ago`;
    }

    const hours = Math.floor(minutes / 60);
    if (hours < 24) {
        return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
    }

    const days = Math.floor(hours / 24);
    if (days < 30) {
        return days === 1 ? '1 day ago' : `${days} days ago`;
    }

    const months = Math.floor(days / 30);
    if (months < 12) {
        return months === 1 ? '1 month ago' : `${months} months ago`;
    }

    const years = Math.floor(months / 12);
    return years === 1 ? '1 year ago' : `${years} years ago`;
}

function getFormattedDate(dateString) {
    const date = new Date(dateString);
    return date.toLocaleString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

/* ------------------------------------------------------------------ events */

function updateSortButton() {
    if (!sortToggleBtn) return;
    const states = {
        newest: { text: 'Newest', title: 'Sort by oldest first', descending: false },
        oldest: { text: 'Oldest', title: 'Use the order you drag cards into', descending: true },
        manual: { text: 'My order', title: 'Sort by newest first', descending: false }
    };
    const state = states[sortOrder];
    sortText.textContent = state.text;
    sortToggleBtn.classList.toggle('descending', state.descending);
    sortToggleBtn.title = state.title;
}

function initEvents() {
    document.querySelectorAll('.color-option').forEach(option => {
        option.addEventListener('click', (event) => {
            event.stopPropagation();
            const color = option.getAttribute('data-color');
            updateSelectedColor(color);
            persistNoteColor(color);
        });
    });

    saveNoteBtn.addEventListener('click', saveNote);

    noteModalClose.addEventListener('click', closeNoteModal);

    window.addEventListener('click', (event) => {
        if (event.target === noteModal) {
            closeNoteModal();
        }
    });

    document.getElementById('fullscreenToggleBtn').addEventListener('click', () => {
        noteModalContent.classList.toggle('fullscreen');
        fullscreenNote.focus();
    });

    if (modalResizeHandle) {
        modalResizeHandle.addEventListener('pointerdown', resizeNoteWindow);
        modalResizeHandle.addEventListener('dblclick', resetNoteWindowSize);
    }

    // Keep a saved custom size inside the viewport when the window shrinks.
    window.addEventListener('resize', () => {
        if (noteModal.style.display === 'flex' && storedNoteSize) {
            applyNoteSize(storedNoteSize);
        }
    });

    deleteNoteBtn.addEventListener('click', () => {
        $('#confirmDeleteModal').modal({ backdrop: 'static', keyboard: false });
        $('#confirmDeleteModal').modal('show');
    });

    document.getElementById('confirmDeleteBtn').addEventListener('click', () => {
        if (currentNoteId === null || !db) return;

        const noteId = currentNoteId;
        const transaction = db.transaction(['notes'], 'readwrite');
        transaction.objectStore('notes').delete(noteId);

        transaction.oncomplete = function () {
            const noteIndex = notes.findIndex(note => note.id === noteId);
            if (noteIndex > -1) {
                notes.splice(noteIndex, 1);
            }
            currentNoteId = null;
            renderNotes();
            closeNoteModal();
            $('#confirmDeleteModal').modal('hide');
            showToast('Note deleted');
        };

        transaction.onerror = function (event) {
            console.error('Error deleting note from IndexedDB:', event.target.errorCode);
        };
    });

    searchInput.addEventListener('input', () => {
        const searchTerm = searchInput.value.toLowerCase();
        const filteredNotes = notes.filter(note =>
            (note.content || '').toLowerCase().includes(searchTerm)
        );
        renderNotes(filteredNotes);
        escToCancel.style.display = searchInput.value === '' ? 'none' : 'block';
    });

    searchInput.addEventListener('focus', () => {
        if (searchInput.value !== '') {
            escToCancel.style.display = 'block';
        }
    });

    searchInput.addEventListener('blur', () => {
        escToCancel.style.display = 'none';
    });

    document.addEventListener('mousedown', (event) => {
        if (event.target.closest('.esc-to-cancel')) {
            searchInput.value = '';
            escToCancel.style.display = 'none';
            renderNotes();
        }
    });

    sortToggleBtn.addEventListener('click', () => {
        const next = { newest: 'oldest', oldest: 'manual', manual: 'newest' }[sortOrder];
        setSortOrder(next);
    });

    /* Dragging a card reorders the grid live; dropping it remembers the new
       arrangement and switches the sort to "My order". */
    gridContainer.addEventListener('dragstart', (event) => {
        const card = event.target.closest('.grid-item');
        if (!card || searchInput.value !== '') {
            // No dragging while a search filter is showing a subset of cards.
            event.preventDefault();
            return;
        }

        draggedCard = card;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', card.dataset.id);
        // Dim the source only after the browser has taken its drag snapshot.
        requestAnimationFrame(() => {
            if (draggedCard === card) {
                card.classList.add('dragging');
            }
        });
    });

    gridContainer.addEventListener('dragover', (event) => {
        if (!draggedCard) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';

        const target = event.target.closest('.grid-item');
        if (!target || target === draggedCard) return;

        const rect = target.getBoundingClientRect();
        const insertAfter = event.clientX > rect.left + rect.width / 2;
        const alreadyPlaced = insertAfter
            ? target.nextElementSibling === draggedCard
            : target.previousElementSibling === draggedCard;
        if (alreadyPlaced) return;

        if (insertAfter) {
            target.after(draggedCard);
        } else {
            target.before(draggedCard);
        }
    });

    gridContainer.addEventListener('drop', (event) => event.preventDefault());

    gridContainer.addEventListener('dragend', () => {
        if (!draggedCard) return;
        draggedCard.classList.remove('dragging');
        draggedCard = null;
        persistManualOrder();
    });

    copyNoteBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(fullscreenNote.value).then(() => {
            copyNoteBtn.classList.add('copied');
            setTimeout(() => copyNoteBtn.classList.remove('copied'), 2000);
        }).catch(err => {
            console.error('Failed to copy: ', err);
        });
    });

    downloadNoteBtn.addEventListener('click', () => {
        const noteId = currentNoteId !== null ? currentNoteId : Date.now();
        downloadText(fullscreenNote.value, noteFileName(noteId, markdownMode));
    });

    fullscreenNote.addEventListener('input', () => {
        schedulePreview();
        updateSaveButton();
    });

    document.getElementById('downloadAllNotesBtn').addEventListener('click', downloadAllNotes);

    importNotesBtn.addEventListener('click', () => importNotesInput.click());

    importNotesInput.addEventListener('change', () => {
        const files = [...importNotesInput.files];
        importNotesInput.value = ''; // allow picking the same file again later
        importFiles(files);
    });

    document.getElementById('floatingAddBtn').addEventListener('click', createNewNote);

    markdownToggleBtn.addEventListener('click', () => {
        applyMarkdownMode(!markdownMode);
    });

    if (editToggleBtn) {
        editToggleBtn.addEventListener('click', () => {
            const goingToEdit = !noteEditMode;
            applyNoteEditMode(goingToEdit, { focusTarget: goingToEdit ? 'editor' : 'view' });
        });
    }

    if (previewToggleBtn) {
        previewToggleBtn.addEventListener('click', () => {
            previewVisible = !previewVisible;
            localStorage.setItem(PREVIEW_PANE_KEY, previewVisible ? 'visible' : 'hidden');
            applyPreviewVisibility();
        });
    }

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            if (!$('#confirmDeleteModal').is(':visible')) {
                closeNoteModal();
            }
            if (searchInput === document.activeElement) {
                searchInput.value = '';
                escToCancel.style.display = 'none';
                renderNotes();
            }
        }

        if (event.altKey && event.code === 'KeyN') {
            event.preventDefault();
            createNewNote();
        }

        if ((event.metaKey || event.ctrlKey) && event.key === 's' && noteModal.style.display === 'flex') {
            event.preventDefault();
            saveNote();
        }
    });
}

/* -------------------------------------------------------------------- boot */

initTheme();
initEvents();

autoAnimate(gridContainer);

applyMarkdownMode(markdownMode, { persist: false });
updateSortButton();
initIndexedDB();
renderNotes();

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(error => {
            console.warn('Service worker registration failed:', error);
        });
    });
}
