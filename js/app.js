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
    writeMarkdownPreference
} from './render.mjs';

const PREVIEW_DEBOUNCE_MS = 120;
const THEME_STORAGE_KEY = 'tabbypadTheme';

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

const markdown = createRenderer(MarkdownIt);

let notes = [];
let db;
let currentNoteId = null; // id of the note being edited, or null for a new one
let sortOrder = 'newest'; // 'newest' or 'oldest'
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
    updateSelectedColor('default-grid-color');
    // A brand-new note has nothing to render yet, so open it for writing.
    applyNoteEditMode(true, { focusTarget: 'editor' });
    renderPreview();
}

function closeNoteModal() {
    noteModal.style.display = 'none';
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
        container.textContent = source;
    }
}

function createNoteElement(note) {
    const noteDiv = document.createElement('div');
    noteDiv.className = `grid-item ${note.color || 'default-grid-color'}`;
    noteDiv.dataset.id = String(note.id);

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

function getSortedNotes(notesToSort = notes) {
    return [...notesToSort].sort((a, b) => {
        const dateA = new Date(a.created_at);
        const dateB = new Date(b.created_at);
        return sortOrder === 'newest' ? dateB - dateA : dateA - dateB;
    });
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
    if (sortOrder === 'newest') {
        sortText.textContent = 'Newest';
        sortToggleBtn.classList.remove('descending');
        sortToggleBtn.title = 'Sort by oldest first';
    } else {
        sortText.textContent = 'Oldest';
        sortToggleBtn.classList.add('descending');
        sortToggleBtn.title = 'Sort by newest first';
    }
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
        sortOrder = sortOrder === 'newest' ? 'oldest' : 'newest';
        updateSortButton();
        renderNotes();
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
