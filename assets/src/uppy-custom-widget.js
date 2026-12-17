import Uppy from '@uppy/core';
import Dashboard from '@uppy/dashboard';
import Webcam from '@uppy/webcam';
import XHRUpload from '@uppy/xhr-upload';
import ImageEditor from '@uppy/image-editor';
import German from '@uppy/locales/lib/de_DE';
import Dutch from '@uppy/locales/lib/nl_NL';
import French from '@uppy/locales/lib/fr_FR';
import { ChunkUploader } from './chunk-uploader';

/**
 * Maskiert Text für die Ausgabe in HTML (Inhalt und Attribute).
 */
function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Patch missing translations in German locale
if (German && German.strings) {
    German.strings.help = 'Hilfe';
}

// UI strings of the custom widget itself (the inline file list, buttons and
// counter). These are separate from the Uppy Dashboard locale (German/Dutch/
// French/English above) which only localises the upload modal.
const WIDGET_LOCALES = {
    de: {
        uploadFiles: 'Dateien hochladen',
        clearList: 'Liste leeren',
        close: 'Schließen',
        fromMediapool: 'Aus Medienpool wählen',
        confirmRemoveAll: 'Möchten Sie alle Dateien aus der Liste entfernen?',
        maxReached: (n) => `Maximale Anzahl von ${n} Dateien bereits erreicht.`,
        emptyState: 'Keine Dateien ausgewählt – Dateien hierher ziehen oder Buttons nutzen.',
        remove: 'Löschen',
        count: 'Anzahl',
        metaSaveError: 'Fehler beim Speichern der Metadaten',
        view: 'Ansehen',
        download: 'Download',
    },
    en: {
        uploadFiles: 'Upload files',
        clearList: 'Clear list',
        close: 'Close',
        fromMediapool: 'Choose from media pool',
        confirmRemoveAll: 'Remove all files from the list?',
        maxReached: (n) => `Maximum of ${n} files already reached.`,
        emptyState: 'No files selected – drag files here or use the buttons.',
        remove: 'Delete',
        count: 'Count',
        metaSaveError: 'Error saving metadata',
        view: 'View',
        download: 'Download',
    },
    nl: {
        uploadFiles: 'Bestanden uploaden',
        clearList: 'Lijst wissen',
        close: 'Sluiten',
        fromMediapool: 'Kies uit mediabibliotheek',
        confirmRemoveAll: 'Alle bestanden uit de lijst verwijderen?',
        maxReached: (n) => `Maximum van ${n} bestanden al bereikt.`,
        emptyState: 'Geen bestanden geselecteerd – sleep bestanden hierheen of gebruik de knoppen.',
        remove: 'Verwijderen',
        count: 'Aantal',
        metaSaveError: 'Fout bij het opslaan van metadata',
        view: 'Bekijken',
        download: 'Downloaden',
    },
    fr: {
        uploadFiles: 'Téléverser des fichiers',
        clearList: 'Vider la liste',
        close: 'Fermer',
        fromMediapool: 'Choisir dans la médiathèque',
        confirmRemoveAll: 'Supprimer tous les fichiers de la liste ?',
        maxReached: (n) => `Nombre maximum de ${n} fichiers déjà atteint.`,
        emptyState: 'Aucun fichier sélectionné – déposez des fichiers ici ou utilisez les boutons.',
        remove: 'Supprimer',
        count: 'Nombre',
        metaSaveError: 'Erreur lors de l\'enregistrement des métadonnées',
        view: 'Voir',
        download: 'Télécharger',
    },
};

// Resolve the widget UI strings for a configured locale by language prefix
// ("de"/"nl"/"fr"); any other language falls back to English.
function resolveWidgetStrings(locale) {
    const lang = String(locale || '').toLowerCase().slice(0, 2);
    return WIDGET_LOCALES[lang] || WIDGET_LOCALES.en;
}

export class UppyCustomWidget {
    constructor(inputElement, options = {}) {
        this.input = inputElement;
        this.options = options;
        this.container = null;
        this.listContainer = null;
        this.uppy = null;
        this.mediapoolWidgetId = null; // Eindeutige ID für Medienpool-Callbacks
        
        this.init();
    }

    init() {
        if (this.input.dataset.uppyInitialized) return;
        this.input.dataset.uppyInitialized = 'true';
        this.input.style.display = 'none';
        
        // Widget-Instanz am Element speichern
        this.input.uppyWidget = this;

        // Eindeutige Widget-ID für Medienpool-Callbacks generieren
        this.mediapoolWidgetId = 'uppy_' + Math.random().toString(36).substr(2, 9);
        
        // Globalen Callback für Medienpool registrieren
        this.registerMediapoolCallback();

        // Track uploading files for visual feedback - MUSS VOR renderList() initialisiert werden
        this.uploadingFiles = new Map(); // fileId -> filename

        this.renderUI();
        this.initUppy();
        this.renderList();
        this.setupDragAndDrop(); // Drag & Drop auf dem Widget
        
        // Mutation Observer für dynamisch nachgeladene Felder (z.B. YForm)
        this.setupMutationObserver();
        this.initListeners();
    }

    setupMutationObserver() {
        // ... (wird später implementiert falls nötig)
    }
    
    registerMediapoolCallback() {
        const self = this;
        
        // Globalen Callback für writeREXMedialist registrieren
        // Dies wird von REDAXO's Medienpool aufgerufen
        if (!window.uppyMediapoolCallbacks) {
            window.uppyMediapoolCallbacks = {};
            
            // Globale writeREXMedialist-Funktion erweitern
            const originalWriteREXMedialist = window.writeREXMedialist;
            window.writeREXMedialist = function(id) {
                // Prüfen ob es ein Uppy-Widget ist
                if (window.uppyMediapoolCallbacks[id]) {
                    window.uppyMediapoolCallbacks[id]();
                    return false;
                }
                // Fallback auf Original-Funktion
                if (originalWriteREXMedialist) {
                    return originalWriteREXMedialist(id);
                }
                return false;
            };
        }
        
        // Callback für dieses Widget registrieren
        window.uppyMediapoolCallbacks[this.mediapoolWidgetId] = function() {
            self.handleMediapoolSelection();
        };
    }
    
    handleMediapoolSelection() {
        const selectElement = document.getElementById('REX_MEDIALIST_SELECT_' + this.mediapoolWidgetId);
        if (!selectElement) return;
        
        const config = this.getConfig();
        const maxFiles = config.maxFiles || 10;
        const currentFiles = this.getFiles();
        const allowMultiple = maxFiles > 1;
        
        // Alle Optionen aus dem Select-Element lesen
        const options = Array.from(selectElement.options);
        const selectedFilenames = options.map(opt => opt.value).filter(f => f);
        
        if (!allowMultiple && selectedFilenames.length > 0) {
            // Single-Select: Ersetze vorhandene Datei
            this.setFiles([selectedFilenames[0]]);
        } else {
            // Multi-Select: Ermittle nur die NEUEN Dateien
            const newFiles = selectedFilenames.filter(filename => !currentFiles.includes(filename));
            
            const remainingSlots = maxFiles - currentFiles.length;
            const filesToAdd = newFiles.slice(0, remainingSlots);
            
            filesToAdd.forEach(filename => {
                this.addFile(filename);
            });
            
            // Still enforcement - kein Alert, da es hinter dem Medienpool-Fenster wäre
        }
        
        this.renderList();
    }
        
    initListeners() {
        // Listen for external changes to the input
        this.input.addEventListener('change', () => this.renderList());
    }

    get widgetStrings() {
        return resolveWidgetStrings(this.input.dataset.locale || this.input.dataset.lang || 'de-DE');
    }

    getConfig() {
        const globalConfig = window.rex?.uppy_config || {};
        
        // maxFiles: 0 = unbegrenzt, explizit prüfen ob Attribut vorhanden ist
        let maxFiles;
        if (this.input.dataset.maxFiles !== undefined && this.input.dataset.maxFiles !== '') {
            maxFiles = parseInt(this.input.dataset.maxFiles);
        } else if (globalConfig.max_files !== undefined) {
            maxFiles = parseInt(globalConfig.max_files);
        } else {
            maxFiles = 10; // Default nur wenn nichts gesetzt
        }
        
        // Nur negative Werte auf 10 setzen
        if (maxFiles < 0) {
            maxFiles = 10;
        }
        
        return {
            maxFiles: maxFiles,
            maxFileSize: (parseInt(this.input.dataset.maxFilesize) || parseInt(globalConfig.max_file_size) || 200) * 1024 * 1024,
            allowedTypes: this.input.dataset.allowedTypes 
                ? this.input.dataset.allowedTypes.split(',').map(t => t.trim()) 
                : (globalConfig.allowed_types ? globalConfig.allowed_types.split(',').map(t => t.trim()) : []),
            categoryId: parseInt(this.input.dataset.categoryId) || 0,
            uploadDir: this.input.dataset.uploadDir || '',
            locale: this.input.dataset.locale || this.input.dataset.lang || 'de-DE',
            enableImageEditor: this.input.dataset.enableImageEditor === 'true',
            enableWebcam: this.input.dataset.enableWebcam === 'true',
            enableSorting: this.input.dataset.enableSorting !== 'false',
            enableFileLinks: this.input.dataset.enableFileLinks === 'true',
            fileAccessMode: this.input.dataset.fileAccessMode || 'download',
            fileAccessEndpoint: this.input.dataset.fileAccessEndpoint || '',
            fileLinkViewLabel: this.input.dataset.linkViewLabel || this.widgetStrings.view,
            fileLinkDownloadLabel: this.input.dataset.linkDownloadLabel || this.widgetStrings.download,
            compact: this.input.dataset.compact === 'true',
            ...this.options
        };
    }

    buildFileAccessUrl(filename, mode = 'download') {
        const config = this.getConfig();
        if (!config.fileAccessEndpoint || !config.uploadDir || !filename) {
            return '';
        }

        const separator = config.fileAccessEndpoint.indexOf('?') > -1 ? '&' : '?';
        return `${config.fileAccessEndpoint}${separator}dir=${encodeURIComponent(config.uploadDir)}&file=${encodeURIComponent(filename)}&mode=${encodeURIComponent(mode)}`;
    }

    isImageFile(filename) {
        return /\.(jpg|jpeg|png|gif|webp|svg)$/i.test(filename);
    }

    isVideoFile(filename) {
        return /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(filename);
    }

    buildPreviewUrl(filename, config) {
        if (!filename) {
            return '';
        }
        if (config.uploadDir && config.enableFileLinks) {
            return this.buildFileAccessUrl(filename, 'inline');
        }
        return `/media/${encodeURIComponent(filename)}`;
    }

    openMediaLightbox(url, type, filename) {
        if (!url) {
            return;
        }

        const existing = document.querySelector('.uppy-lightbox-backdrop');
        if (existing) {
            existing.remove();
        }

        const backdrop = document.createElement('div');
        backdrop.className = 'uppy-lightbox-backdrop';

        const panel = document.createElement('div');
        panel.className = 'uppy-lightbox-panel';

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'uppy-lightbox-close';
        closeBtn.setAttribute('aria-label', this.widgetStrings.close);
        closeBtn.innerHTML = '&times;';

        const caption = document.createElement('div');
        caption.className = 'uppy-lightbox-caption';
        caption.textContent = filename || '';

        const body = document.createElement('div');
        body.className = 'uppy-lightbox-body';

        if (type === 'video') {
            const video = document.createElement('video');
            video.className = 'uppy-lightbox-video';
            video.src = url;
            video.controls = true;
            video.autoplay = true;
            video.playsInline = true;
            body.appendChild(video);
        } else {
            const img = document.createElement('img');
            img.className = 'uppy-lightbox-image';
            img.src = url;
            img.alt = filename || '';
            body.appendChild(img);
        }

        panel.appendChild(closeBtn);
        panel.appendChild(body);
        panel.appendChild(caption);
        backdrop.appendChild(panel);
        document.body.appendChild(backdrop);

        const close = () => {
            backdrop.remove();
            document.removeEventListener('keydown', onKeyDown);
        };

        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                close();
            }
        };

        closeBtn.addEventListener('click', close);
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) {
                close();
            }
        });
        document.addEventListener('keydown', onKeyDown);
    }

    getIcon(name) {
        const icons = {
            add: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
            file: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>',
            up: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg>',
            down: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>',
            remove: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="5" y1="12" x2="19" y2="12"></line></svg>',
            edit: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>',
            upload: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>'
        };
        return icons[name] || '';
    }

    renderUI() {
        const config = this.getConfig();
        this.compact = config.compact;

        this.container = document.createElement('div');
        this.container.className = 'uppy-custom-widget' + (this.compact ? ' uppy-custom-widget-compact' : '');

        // Im Kompakt-Modus wird die Liste nur intern für die Datei-Verwaltung
        // gebraucht (getFiles/addFile), aber nicht sichtbar gerendert.
        this.listContainer = document.createElement('ul');
        this.listContainer.className = 'uppy-file-list';
        if (!this.compact) {
            this.container.appendChild(this.listContainer);
        }

        // Button Container für mehrere Buttons mit File Count Info
        this.buttonContainer = document.createElement('div');
        this.buttonContainer.className = 'uppy-button-group';
        this.buttonContainer.style.display = 'flex';
        this.buttonContainer.style.gap = '8px';
        this.buttonContainer.style.alignItems = 'center';

        this.addBtn = document.createElement('button');
        this.addBtn.type = 'button';
        this.addBtn.className = this.compact ? 'uppy-btn uppy-btn-primary uppy-compact-trigger' : 'uppy-btn uppy-btn-primary';
        this.addBtn.innerHTML = this.getIcon(this.compact ? 'upload' : 'add');
        this.addBtn.appendChild(document.createTextNode(' ' + (this.input.dataset.compactLabel || this.widgetStrings.uploadFiles)));
        this.addBtn.addEventListener('click', () => {
            if (this.uppy) {
                this.uppy.getPlugin('Dashboard').openModal();
            }
        });
        this.buttonContainer.appendChild(this.addBtn);

        if (!this.compact) {
            // Medienpool-Button nur wenn Attribut gesetzt ist
            if (this.input.dataset.allowMediapool === 'true') {
                this.mediapoolBtn = document.createElement('button');
                this.mediapoolBtn.type = 'button';
                this.mediapoolBtn.className = 'uppy-btn uppy-btn-secondary';
                this.mediapoolBtn.innerHTML = '<i class="fa fa-folder-open"></i> ' + this.widgetStrings.fromMediapool;
                this.mediapoolBtn.addEventListener('click', () => this.openMediapoolSelection());
                this.buttonContainer.appendChild(this.mediapoolBtn);
            }

            // Liste leeren Button
            this.clearBtn = document.createElement('button');
            this.clearBtn.type = 'button';
            this.clearBtn.className = 'uppy-btn uppy-btn-danger';
            this.clearBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg> ' + this.widgetStrings.clearList;
            this.clearBtn.style.display = 'none'; // Initial versteckt
            this.clearBtn.addEventListener('click', () => {
                if (confirm(this.widgetStrings.confirmRemoveAll)) {
                    this.setFiles([]);
                }
            });
            this.buttonContainer.appendChild(this.clearBtn);

            // File count info neben die Buttons
            this.fileCountInfo = document.createElement('div');
            this.fileCountInfo.className = 'uppy-file-count-info';
            this.fileCountInfo.style.cssText = 'font-size: 12px; padding: 4px 8px; border-radius: 3px; background-color: #333; color: #fff; margin-left: auto;';
            this.buttonContainer.appendChild(this.fileCountInfo);
        }

        this.container.appendChild(this.buttonContainer);

        this.input.parentNode.insertBefore(this.container, this.input.nextSibling);
    }

    setupDragAndDrop() {
        let dragCounter = 0;
        
        // Drag Over/Enter - visuelles Feedback
        this.container.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounter++;
            this.container.classList.add('uppy-drag-over');
        });
        
        this.container.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
        });
        
        this.container.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounter--;
            if (dragCounter === 0) {
                this.container.classList.remove('uppy-drag-over');
            }
        });
        
        // Drop - Dateien übernehmen
        this.container.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounter = 0;
            this.container.classList.remove('uppy-drag-over');
            
            const files = Array.from(e.dataTransfer.files);
            if (files.length > 0) {
                this.handleDroppedFiles(files);
            }
        });
    }
    
    handleDroppedFiles(files) {
        const config = this.getConfig();
        const currentFileCount = this.getFiles().length;
        const maxFiles = config.maxFiles || 10;
        const remainingSlots = maxFiles - currentFileCount;
        
        if (remainingSlots <= 0) {
            alert(this.widgetStrings.maxReached(maxFiles));
            return;
        }
        
        // Begrenze auf verbleibende Slots
        const filesToAdd = files.slice(0, remainingSlots);
        
        // Dateien zu Uppy hinzufügen
        filesToAdd.forEach(file => {
            try {
                this.uppy.addFile({
                    name: file.name,
                    type: file.type,
                    data: file,
                    source: 'Local',
                    isRemote: false
                });
            } catch (err) {
                console.error('Fehler beim Hinzufügen der Datei:', err);
            }
        });
        
        // Dashboard Modal öffnen
        if (this.uppy) {
            const dashboard = this.uppy.getPlugin('Dashboard');
            if (dashboard) {
                dashboard.openModal();
            }
        }
    }

    renderList() {
        this.listContainer.innerHTML = '';
        const files = this.getFiles();
        
        if (files.length === 0 && this.uploadingFiles.size === 0) {
            const emptyState = document.createElement('li');
            emptyState.className = 'uppy-empty-state';
            emptyState.innerHTML = '<i class="fa fa-cloud-upload" style="margin-right: 8px;"></i>' + escapeHtml(this.widgetStrings.emptyState);
            this.listContainer.appendChild(emptyState);
            this.updateButtonVisibility();
            return;
        }
        
        // Show uploading files first
        if (this.uploadingFiles.size > 0) {
            this.uploadingFiles.forEach((filename, fileId) => {
                const li = document.createElement('li');
                li.className = 'uppy-file-item uppy-file-uploading';
                li.dataset.fileId = fileId;
                
                li.innerHTML = `
                    <div class="uppy-file-preview">
                        <div class="uppy-file-icon uppy-icon-uploading">
                            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="uppy-spinner">
                                <path d="M21 12a9 9 0 1 1-6.219-8.56"/>
                            </svg>
                        </div>
                        <div class="uppy-file-info">
                            <span class="uppy-filename" title="${escapeHtml(filename)}">${escapeHtml(filename)}</span>
                            <span class="uppy-upload-status">Wird hochgeladen...</span>
                        </div>
                    </div>
                `;
                
                this.listContainer.appendChild(li);
            });
        }
        
        files.forEach((filename, index) => {
            // Skip files that are currently uploading
            if (Array.from(this.uploadingFiles.values()).includes(filename)) {
                return;
            }
            
            const config = this.getConfig();
            const li = document.createElement('li');
            li.className = 'uppy-file-item';

            const isImage = this.isImageFile(filename);
            const isVideo = this.isVideoFile(filename);
            const isPreviewable = isImage || isVideo;
            const previewType = isVideo ? 'video' : 'image';
            const previewUrl = isPreviewable ? this.buildPreviewUrl(filename, config) : '';

            let previewHtml = `<div class="uppy-file-icon">${this.getIcon('file')}</div>`;
            if (isImage && previewUrl) {
                previewHtml = `<img src="${escapeHtml(previewUrl)}" class="uppy-thumbnail" alt="${escapeHtml(filename)}" onerror="this.style.display='none'">`;
            } else if (isVideo) {
                previewHtml = `<div class="uppy-file-icon uppy-video-icon"><i class="fa fa-play-circle"></i></div>`;
            }

            const showLinks = config.enableFileLinks && !!config.uploadDir && !!config.fileAccessEndpoint;
            const linkButtons = showLinks
                ? `
                    ${config.fileAccessMode === 'both' && isPreviewable ? `<button type="button" class="uppy-btn" data-action="view" title="${escapeHtml(config.fileLinkViewLabel)}"><i class="fa fa-eye"></i></button>` : ''}
                    <a class="uppy-btn" href="${escapeHtml(this.buildFileAccessUrl(filename, 'download'))}" title="${escapeHtml(config.fileLinkDownloadLabel)}"><i class="fa fa-download"></i></a>
                `
                : '';
                
            li.innerHTML = `
                <div class="uppy-file-preview">
                    ${previewHtml}
                    <div class="uppy-file-info">
                        <span class="uppy-filename" title="${escapeHtml(filename)}">${escapeHtml(filename)}</span>
                    </div>
                </div>
                <div class="uppy-actions">
                    ${linkButtons}
                    <button type="button" class="uppy-btn uppy-btn-danger" data-action="remove" title="${escapeHtml(this.widgetStrings.remove)}">${this.getIcon('remove')}</button>
                    ${!config.uploadDir ? `<button type="button" class="uppy-btn" data-action="edit" title="Metadaten bearbeiten">${this.getIcon('edit')}</button>` : ''}
                    ${config.enableSorting ? `
                        <span style="width: 24px; display: inline-block;"></span>
                        <button type="button" class="uppy-btn" data-action="down" title="Nach unten" ${index === files.length - 1 ? 'style="visibility: hidden;"' : ''}>${this.getIcon('down')}</button>
                        <button type="button" class="uppy-btn" data-action="up" title="Nach oben" ${index === 0 ? 'style="visibility: hidden;"' : ''}>${this.getIcon('up')}</button>
                    ` : ''}
                </div>
            `;
            
            // Event Delegation for buttons
            li.querySelectorAll('button[data-action]').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const action = e.currentTarget.dataset.action;
                    if (action === 'remove') this.removeFile(index);
                    if (action === 'up') this.moveFile(index, -1);
                    if (action === 'down') this.moveFile(index, 1);
                    if (action === 'edit') this.openMetadataModal(filename);
                    if (action === 'view' && previewUrl) this.openMediaLightbox(previewUrl, previewType, filename);
                });
            });

            if (isPreviewable && previewUrl) {
                const previewEl = li.querySelector('.uppy-file-preview');
                if (previewEl) {
                    previewEl.classList.add('uppy-clickable-preview');
                    previewEl.addEventListener('click', (e) => {
                        if (e.target.closest('.uppy-actions')) {
                            return;
                        }
                        this.openMediaLightbox(previewUrl, previewType, filename);
                    });
                }
            }
            
            this.listContainer.appendChild(li);
        });
        
        this.updateButtonVisibility();
    }

    updateButtonVisibility() {
        const config = this.getConfig();
        const maxFiles = config.maxFiles;
        const currentFileCount = this.getFiles().length;
        const isUnlimited = maxFiles === 0;
        const isMaxReached = !isUnlimited && currentFileCount >= maxFiles;
        
        // Dateianzahl anzeigen
        if (this.fileCountInfo) {
            if (isUnlimited) {
                this.fileCountInfo.textContent = `${this.widgetStrings.count}: ${currentFileCount}`;
                this.fileCountInfo.style.color = '#fff'; // Weiß
                this.fileCountInfo.style.fontWeight = 'normal';
            } else {
                this.fileCountInfo.textContent = `${this.widgetStrings.count}: ${currentFileCount}/${maxFiles}`;
                if (isMaxReached) {
                    this.fileCountInfo.style.color = '#ff8c00'; // Orange
                    this.fileCountInfo.style.fontWeight = 'bold';
                } else {
                    this.fileCountInfo.style.color = '#fff'; // Weiß
                    this.fileCountInfo.style.fontWeight = 'normal';
                }
            }
        }
        
        // Nur Buttons ausblenden wenn Maximum erreicht, nicht bei unbegrenzt
        if (this.addBtn) {
            this.addBtn.style.display = isMaxReached ? 'none' : 'inline-flex';
        }
        if (this.mediapoolBtn) {
            this.mediapoolBtn.style.display = isMaxReached ? 'none' : 'inline-flex';
        }

        if (this.clearBtn) {
            this.clearBtn.style.display = currentFileCount > 0 ? 'inline-flex' : 'none';
        }
    }

    getFiles() {
        return this.input.value ? this.input.value.split(',').map(f => f.trim()).filter(f => f) : [];
    }

    setFiles(files) {
        this.input.value = files.join(',');
        this.input.dispatchEvent(new Event('change', { bubbles: true }));
        // NICHT syncUppyWithFiles() hier aufrufen - das kann während Uploads problematisch sein
    }

    addFile(filename) {
        const files = this.getFiles();
        if (!files.includes(filename)) {
            files.push(filename);
            this.input.value = files.join(',');
            this.input.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    syncUppyWithFiles() {
        // Synchronisiere das versteckte Input mit Uppy Dashboard
        // Dies ist relevant wenn Dateien extern (z.B. über Medienpool) hinzugefügt werden
        if (!this.uppy) return;
        
        const currentFiles = this.getFiles();
        const uppyFiles = this.uppy.getFiles();
        
        // Entferne Dateien aus Uppy die nicht mehr im Input sind
        uppyFiles.forEach(file => {
            if (!currentFiles.includes(file.name)) {
                this.uppy.removeFile(file.id);
            }
        });
        
        // WICHTIG: Restrictions nicht während des Uploads ändern!
        // Prüfe ob gerade Uploads laufen
        const hasActiveUploads = uppyFiles.some(file => 
            file.progress && file.progress.uploadStarted && !file.progress.uploadComplete
        );
        
        if (!hasActiveUploads) {
            // Update Uppy Restrictions NUR wenn keine Uploads laufen
            const config = this.getConfig();
            const maxFiles = config.maxFiles || 10;
            const existingFileCount = currentFiles.length;
            const remainingSlots = Math.max(0, maxFiles - existingFileCount);
            
            // Setze neue maxNumberOfFiles Restriction
            this.uppy.setOptions({
                restrictions: {
                    maxFileSize: config.maxFileSize,
                    maxNumberOfFiles: remainingSlots,
                    allowedFileTypes: config.allowedTypes.length > 0 ? config.allowedTypes : null
                }
            });
        }
        
        // Hinweis: Neue Dateien können nicht zu Uppy hinzugefügt werden, 
        // da sie nicht als File-Objekte vorliegen (nur Dateinamen aus Medienpool)
        // Das Dashboard zeigt daher nur hochgeladene Dateien, nicht die aus dem Medienpool
    }

    removeFile(index) {
        const files = this.getFiles();
        files.splice(index, 1);
        this.input.value = files.join(',');
        this.input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    moveFile(index, direction) {
        const files = this.getFiles();
        const newIndex = index + direction;
        if (newIndex >= 0 && newIndex < files.length) {
            [files[index], files[newIndex]] = [files[newIndex], files[index]];
            this.input.value = files.join(',');
            this.input.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    openMediapoolSelection() {
        const config = this.getConfig();
        const maxFiles = config.maxFiles || 10;
        const currentFileCount = this.getFiles().length;
        const allowMultiple = maxFiles > 1;
        
        // Bei max_files=1 wird ersetzt, bei mehr wird geprüft ob noch Platz ist
        if (!allowMultiple && currentFileCount >= 1) {
            // Single-Select: Vorhandene Datei wird ersetzt
        } else if (currentFileCount >= maxFiles) {
            // Multi-Select: Maximum erreicht - still return ohne Alert
            return;
        }
        
        // Verstecktes Select-Element und Input erstellen (wie bei MForm imglist)
        const selectId = 'REX_MEDIALIST_SELECT_' + this.mediapoolWidgetId;
        const inputId = 'REX_MEDIALIST_' + this.mediapoolWidgetId;
        
        // Prüfen ob Elemente bereits existieren, sonst erstellen
        let selectElement = document.getElementById(selectId);
        let inputElement = document.getElementById(inputId);
        
        if (!selectElement) {
            selectElement = document.createElement('select');
            selectElement.id = selectId;
            selectElement.name = 'REX_MEDIALIST_SELECT[' + this.mediapoolWidgetId + ']';
            selectElement.style.display = 'none';
            selectElement.size = 10;
            document.body.appendChild(selectElement);
        }
        
        if (!inputElement) {
            inputElement = document.createElement('input');
            inputElement.type = 'hidden';
            inputElement.id = inputId;
            inputElement.name = 'REX_INPUT_MEDIALIST[' + this.mediapoolWidgetId + ']';
            inputElement.value = '';
            document.body.appendChild(inputElement);
        }
        
        // Parameter für Medienpool vorbereiten
        let params = '';
        if (config.categoryId) {
            params += '&rex_file_category=' + config.categoryId;
        }
        if (config.types) {
            params += '&args[types]=' + encodeURIComponent(config.types);
        }
        
        // Medienpool öffnen (Multi-Select oder Single-Select)
        if (allowMultiple && typeof openREXMedialist === 'function') {
            openREXMedialist(this.mediapoolWidgetId, params);
        } else if (typeof openMediaPool === 'function') {
            openMediaPool(inputId);
        }
    }

    initUppy() {
        const config = this.getConfig();
        
        this.uppy = new Uppy({
            id: 'uppy-' + Math.random().toString(36).substr(2, 9),
            autoProceed: false,
            allowMultipleUploadBatches: true,
            restrictions: {
                maxFileSize: config.maxFileSize,
                maxNumberOfFiles: config.maxFiles,
                allowedFileTypes: config.allowedTypes.length > 0 ? config.allowedTypes : null
            },
            locale: (() => {
                // Map the configured locale to a bundled Uppy locale by language
                // prefix ("de" -> German, "nl" -> Dutch, "fr" -> French). Any other
                // language falls back to Uppy's built-in English locale.
                const lang = String(config.locale || '').toLowerCase().slice(0, 2);
                if ('de' === lang) return German;
                if ('nl' === lang) return Dutch;
                if ('fr' === lang) return French;
                return undefined;
            })()
        });

        // Uppy-Instanz am Element speichern
        this.input.uppyInstance = this.uppy;

        this.uppy.use(Dashboard, {
            inline: false,
            trigger: null, // We handle trigger manually
            target: 'body',
            width: 750,
            height: 550,
            showProgressDetails: true,
            proudlyDisplayPoweredByUppy: false,
            closeModalOnClickOutside: true,
            closeAfterFinish: false,
            disablePageScrollWhenModalOpen: false
        });

        if (config.enableImageEditor) {
            this.uppy.use(ImageEditor, {
                target: Dashboard,
                quality: 0.8,
            });
        }

        if (config.enableWebcam) {
            this.uppy.use(Webcam, {
                target: Dashboard,
                modes: ['picture'],
                mirror: true,
                facingMode: 'user',
            });
        }

        // XHR Upload
        // API Endpoint aus data-Attribut (vom PHP-Template gesetzt)
        const apiEndpoint = this.input.dataset.apiEndpoint || '/index.php?rex-api-call=uppy_uploader';
        
        // Signatur-Parameter vorbereiten
        let signatureParams = '';
        const signature = this.input.dataset.uppySignature;
        
        if (signature) {
            const allowedTypes = this.input.dataset.allowedTypes || '';
            const maxFilesize = this.input.dataset.maxFilesize || '';
            const uploadDir = this.input.dataset.uploadDir || '';
            
            signatureParams = `&uppy_signature=${encodeURIComponent(signature)}` +
                              `&uppy_allowed_types=${encodeURIComponent(allowedTypes)}` +
                              `&uppy_max_filesize=${encodeURIComponent(maxFilesize)}` +
                              `&upload_dir=${encodeURIComponent(uploadDir)}`;
        }

        // Upload-Methode wählen (Chunk oder XHR). data-Attribute zuerst: im Frontend gibt es kein window.rex
        const globalConfig = window.rex?.uppy_config || {};
        const enableChunks = this.input.dataset.enableChunks !== undefined
            ? this.input.dataset.enableChunks === 'true'
            : globalConfig.enable_chunks === true;

        // Check if endpoint already has query params
        const hasQuery = apiEndpoint.indexOf('?') > -1;
        const separator = hasQuery ? '&' : '?';

        if (enableChunks) {
            // Chunk-Größe in Bytes, serverseitig schon am PHP-Upload-Limit gedeckelt (UppyUploadHandler::clientChunkBytes())
            const chunkSizeBytes = parseInt(this.input.dataset.chunkBytes, 10)
                || parseInt(globalConfig.max_chunk_bytes, 10)
                || (globalConfig.chunk_size || 5) * 1024 * 1024;
            
            const chunkUploader = new ChunkUploader(this.uppy, {
                endpoint: apiEndpoint + signatureParams,
                chunkSize: chunkSizeBytes,
                categoryId: () => parseInt(this.input.dataset.categoryId) || 0,
                uploadDir: () => this.input.dataset.uploadDir || '',
            });
            chunkUploader.install();
        } else {
            this.uppy.use(XHRUpload, {
                endpoint: (file) => {
                    const categoryId = parseInt(this.input.dataset.categoryId) || 0;
                    const uploadDir = this.input.dataset.uploadDir || '';
                    return apiEndpoint + separator + 'func=upload' + 
                           '&category_id=' + categoryId + 
                           '&upload_dir=' + encodeURIComponent(uploadDir) + 
                           signatureParams;
                },
                formData: true,
                fieldName: 'file',
                headers: {
                    'X-Requested-With': 'XMLHttpRequest'
                },
                limit: 5,
                getResponseData: (xhr) => {
                    // Hole die Response aus dem XHR-Objekt
                    let responseText = xhr.response || xhr.responseText;
                    
                    if (typeof responseText === 'object' && responseText !== null) {
                        // Response ist bereits als Objekt geparst
                        return responseText;
                    }
                    
                    if (typeof responseText === 'string') {
                        try {
                            return JSON.parse(responseText);
                        } catch (e) {
                            console.error('Uppy: Failed to parse server response as JSON:', e.message);
                            console.error('Response (first 500 chars):', responseText.substring(0, 500));
                            return { success: false, message: 'Invalid JSON response from server' };
                        }
                    }
                    
                    console.error('Uppy: No valid response data received from server');
                    return { success: false, message: 'No response data' };
                },
                getResponseError: (responseText) => {
                    try {
                        const response = JSON.parse(responseText);
                        return response.error || response.message || 'Upload failed';
                    } catch (e) {
                        return responseText;
                    }
                }
            });
        }

        this.uppy.on('upload-success', (file, response) => {
            // Remove from uploading list
            this.uploadingFiles.delete(file.id);
            
            if (response.body && (response.body.success || response.body.status === 'ok')) {
                const responseData = response.body.data || response.body;
                const isReplaceMode = this.input.dataset.replaceFileId && parseInt(this.input.dataset.replaceFileId, 10) > 0;

                if (isReplaceMode && this.input.dataset.reloadOnSuccess === 'true' && responseData.filename) {
                    const redirectUrl = this.input.dataset.replaceRedirectUrl || window.location.href;
                    window.setTimeout(() => {
                        window.location.href = redirectUrl;
                    }, 250);
                    return;
                }

                this.addFile(responseData.filename);
                
                // Datei aus Uppy entfernen nach erfolgreichem Upload
                this.uppy.removeFile(file.id);
                
                // Re-render to show final list without uploading state
                this.renderList();
                
                // Prüfen ob ALLE Uploads fertig sind und Maximum erreicht ist
                const config = this.getConfig();
                const maxFiles = config.maxFiles || 10;
                const currentFileCount = this.getFiles().length;
                const allUploadsComplete = this.uploadingFiles.size === 0;
                
                // Modal nur schließen wenn alle Uploads fertig und Maximum erreicht
                if (allUploadsComplete && currentFileCount >= maxFiles) {
                    const dashboard = this.uppy.getPlugin('Dashboard');
                    if (dashboard) {
                        dashboard.closeModal();
                    }
                }
                
                // Optional: Open metadata modal after upload
                // this.openMetadataModal(responseData.filename);
            } else {
                console.warn('Uppy: Upload erfolgte, aber Server-Response hat unerwartetes Format:', response.body);
                this.renderList();
            }
        });
        
        // Track upload start
        this.uppy.on('upload', (data) => {
            if (data.fileIDs) {
                data.fileIDs.forEach(fileID => {
                    const file = this.uppy.getFile(fileID);
                    if (file) {
                        this.uploadingFiles.set(file.id, file.name);
                    }
                });
                this.renderList();
            }
        });
        
        // Handle upload errors
        this.uppy.on('upload-error', (file, error) => {
            console.error('Upload error:', file.name, error);
            this.uploadingFiles.delete(file.id);
            this.renderList();
        });
    }

    /**
     * Hängt die signierte Feld-Konfiguration an eine API-URL an
     * (im Frontend Pflicht, im Backend optional).
     */
    withSignature(url) {
        const signature = this.input.dataset.uppySignature || '';
        if (!signature) {
            return url;
        }
        const separator = url.indexOf('?') > -1 ? '&' : '?';
        return url + separator + 'uppy_signature=' + encodeURIComponent(signature);
    }

    async fetchMetaFields() {
        const apiEndpoint = this.input.dataset.apiEndpoint || '/index.php?rex-api-call=uppy_uploader';
        // Metadata handler uses uppy_metadata API
        const metaEndpoint = apiEndpoint.replace('uppy_uploader', 'uppy_metadata');
        
        try {
            const response = await fetch(this.withSignature(`${metaEndpoint}&action=get_fields`), {
                credentials: 'same-origin'
            });
            const data = await response.json();
            return data.success ? data.data : [];
        } catch (e) {
            console.error('Failed to fetch meta fields:', e);
            return [];
        }
    }

    async fetchMetadata(filename) {
        const apiEndpoint = this.input.dataset.apiEndpoint || '/index.php?rex-api-call=uppy_uploader';
        const metaEndpoint = apiEndpoint.replace('uppy_uploader', 'uppy_metadata');
        
        try {
            const response = await fetch(this.withSignature(`${metaEndpoint}&action=load_metadata&filename=${encodeURIComponent(filename)}`), {
                credentials: 'same-origin'
            });
            const data = await response.json();
            return (data.success && data.metadata) ? data.metadata : {};
        } catch (e) {
            console.error('Failed to fetch metadata:', e);
            return {};
        }
    }

    async saveMetadata(filename, metadata) {
        const apiEndpoint = this.input.dataset.apiEndpoint || '/index.php?rex-api-call=uppy_uploader';
        const metaEndpoint = apiEndpoint.replace('uppy_uploader', 'uppy_metadata');
        
        const formData = new FormData();
        formData.append('filename', filename);
        formData.append('metadata', JSON.stringify(metadata));
        
        try {
            const response = await fetch(this.withSignature(`${metaEndpoint}&action=save_metadata`), {
                method: 'POST',
                body: formData,
                credentials: 'same-origin'
            });
            const data = await response.json();
            return data.success;
        } catch (e) {
            console.error('Failed to save metadata:', e);
            return false;
        }
    }

    async openMetadataModal(filename) {
        const fields = await this.fetchMetaFields();
        const metadata = await this.fetchMetadata(filename);
        
        this.renderMetadataModal(filename, fields, metadata);
    }

    renderMetadataModal(filename, fields, metadata) {
        // Remove existing modal if any
        const existingModal = document.querySelector('.uppy-widget-modal-backdrop');
        if (existingModal) existingModal.remove();

        const backdrop = document.createElement('div');
        backdrop.className = 'uppy-widget-modal-backdrop';
        
        const modal = document.createElement('div');
        modal.className = 'uppy-widget-modal';
        
        // Header
        const header = document.createElement('div');
        header.className = 'uppy-widget-modal-header';
        header.innerHTML = `
            <h3 class="uppy-widget-modal-title">Metadaten: ${escapeHtml(filename)}</h3>
            <button type="button" class="uppy-widget-modal-close">&times;</button>
        `;
        
        // Body
        const body = document.createElement('div');
        body.className = 'uppy-widget-modal-body';
        
        const form = document.createElement('form');
        
        // Title Field (Standard)
        const titleGroup = document.createElement('div');
        titleGroup.className = 'uppy-widget-form-group';
        titleGroup.innerHTML = `
            <label class="uppy-widget-label">Titel</label>
            <input type="text" name="title" class="uppy-widget-input" value="${escapeHtml(metadata.title || '')}">
        `;
        form.appendChild(titleGroup);
        
        // MetaInfo Fields
        fields.forEach(field => {
            // Skip title as it is already rendered
            if (field.id === 'title') return;

            const group = document.createElement('div');
            group.className = 'uppy-widget-form-group';
            
            const label = `<label class="uppy-widget-label">${escapeHtml(field.name)}</label>`;
            group.innerHTML = label;
            
            if (field.is_multilang && field.languages && field.languages.length > 0) {
                // Parse existing values
                let values = {};
                try {
                    const raw = metadata[field.id];
                    if (raw) {
                        // Try parsing as JSON first
                        let parsed;
                        try {
                            parsed = JSON.parse(raw);
                        } catch (e) {
                            // If not JSON, maybe it's just a string (legacy)
                            parsed = null;
                        }

                        if (Array.isArray(parsed)) {
                            parsed.forEach(item => values[item.clang_id] = item.value);
                        } else if (typeof raw === 'string') {
                            // Fallback: use raw string for default language
                            values[field.languages[0].clang_id] = raw;
                        }
                    }
                } catch(e) {
                    console.warn('Error parsing metadata value', e);
                }

                // First Language (Main)
                const firstLang = field.languages[0];
                const firstVal = values[firstLang.clang_id] || '';
                const firstInputName = `${field.id}[${firstLang.clang_id}]`;
                
                let firstInputHtml = '';
                if (field.type === 'textarea') {
                    firstInputHtml = `<textarea name="${escapeHtml(firstInputName)}" class="uppy-widget-textarea" data-clang-id="${escapeHtml(firstLang.clang_id)}" rows="3" placeholder="${escapeHtml(firstLang.clang_name)}...">${escapeHtml(firstVal)}</textarea>`;
                } else {
                    firstInputHtml = `<input type="text" name="${escapeHtml(firstInputName)}" class="uppy-widget-input" data-clang-id="${escapeHtml(firstLang.clang_id)}" value="${escapeHtml(firstVal)}" placeholder="${escapeHtml(firstLang.clang_name)}...">`;
                }
                group.innerHTML += firstInputHtml;

                // Additional Languages (Collapse)
                if (field.languages.length > 1) {
                    const collapseBtn = document.createElement('button');
                    collapseBtn.type = 'button';
                    collapseBtn.className = 'uppy-widget-collapse-btn';
                    collapseBtn.innerHTML = `<span>🌐</span> Weitere Sprachen (${field.languages.length - 1})`;
                    
                    const collapseContent = document.createElement('div');
                    collapseContent.className = 'uppy-widget-collapse-content';
                    
                    field.languages.slice(1).forEach(lang => {
                        const val = values[lang.clang_id] || '';
                        const inputName = `${field.id}[${lang.clang_id}]`;
                        
                        const langLabel = document.createElement('label');
                        langLabel.className = 'uppy-widget-lang-label';
                        langLabel.textContent = `${lang.clang_name} (${lang.clang_code})`;
                        
                        let inputHtml = '';
                        if (field.type === 'textarea') {
                            inputHtml = `<textarea name="${escapeHtml(inputName)}" class="uppy-widget-textarea" data-clang-id="${escapeHtml(lang.clang_id)}" rows="2" placeholder="${escapeHtml(lang.clang_name)}...">${escapeHtml(val)}</textarea>`;
                        } else {
                            inputHtml = `<input type="text" name="${escapeHtml(inputName)}" class="uppy-widget-input" data-clang-id="${escapeHtml(lang.clang_id)}" value="${escapeHtml(val)}" placeholder="${escapeHtml(lang.clang_name)}...">`;
                        }
                        
                        const wrapper = document.createElement('div');
                        wrapper.appendChild(langLabel);
                        wrapper.innerHTML += inputHtml;
                        collapseContent.appendChild(wrapper);
                    });
                    
                    collapseBtn.onclick = () => {
                        collapseContent.classList.toggle('is-open');
                    };
                    
                    group.appendChild(collapseBtn);
                    group.appendChild(collapseContent);
                }

            } else {
                // Normal Field
                const value = metadata[field.id] || '';
                let inputHtml = '';
                
                if (field.type === 'select') {
                    const options = (field.options || []).map(opt => 
                        `<option value="${escapeHtml(opt.value)}" ${opt.value == value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
                    ).join('');
                    inputHtml = `<select name="${escapeHtml(field.id)}" class="uppy-widget-select">${options}</select>`;
                } else if (field.type === 'textarea') {
                    inputHtml = `<textarea name="${escapeHtml(field.id)}" class="uppy-widget-textarea" rows="3">${escapeHtml(value)}</textarea>`;
                } else {
                    inputHtml = `<input type="text" name="${escapeHtml(field.id)}" class="uppy-widget-input" value="${escapeHtml(value)}">`;
                }
                group.innerHTML += inputHtml;
            }
            
            form.appendChild(group);
        });
        
        body.appendChild(form);
        
        // Footer
        const footer = document.createElement('div');
        footer.className = 'uppy-widget-modal-footer';
        footer.innerHTML = `
            <button type="button" class="uppy-btn uppy-widget-modal-cancel">Abbrechen</button>
            <button type="button" class="uppy-btn uppy-btn-primary uppy-widget-modal-save">Speichern</button>
        `;
        
        modal.appendChild(header);
        modal.appendChild(body);
        modal.appendChild(footer);
        backdrop.appendChild(modal);
        document.body.appendChild(backdrop);
        
        // Show modal (next tick for transition)
        requestAnimationFrame(() => backdrop.classList.add('is-visible'));
        
        // Event Handlers
        const close = () => {
            backdrop.classList.remove('is-visible');
            setTimeout(() => backdrop.remove(), 300);
        };
        
        backdrop.querySelector('.uppy-widget-modal-close').addEventListener('click', close);
        backdrop.querySelector('.uppy-widget-modal-cancel').addEventListener('click', close);
        
        backdrop.querySelector('.uppy-widget-modal-save').addEventListener('click', async () => {
            const newMetadata = {};
            
            // Handle Title (always present)
            const titleInput = form.querySelector('input[name="title"]');
            if (titleInput) {
                newMetadata['title'] = titleInput.value;
            }

            // Handle other fields
            fields.forEach(field => {
                if (field.id === 'title') return;

                if (field.is_multilang) {
                    // Collect all inputs for this field
                    const inputs = form.querySelectorAll(`[name^="${field.id}["]`);
                    const langData = [];
                    
                    inputs.forEach(input => {
                        const clangId = parseInt(input.dataset.clangId);
                        const val = input.value;
                        if (val && !isNaN(clangId)) {
                            langData.push({
                                clang_id: clangId,
                                value: val
                            });
                        }
                    });
                    
                    // Save as JSON string
                    newMetadata[field.id] = JSON.stringify(langData);
                } else {
                    // Normal field
                    const input = form.querySelector(`[name="${field.id}"]`);
                    if (input) {
                        newMetadata[field.id] = input.value;
                    }
                }
            });
            
            const success = await this.saveMetadata(filename, newMetadata);
            if (success) {
                close();
            } else {
                alert(this.widgetStrings.metaSaveError);
            }
        });
        
        // Close on backdrop click
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) close();
        });
    }
}

// Auto-Initialization
document.addEventListener('DOMContentLoaded', () => {
    const customWidgets = document.querySelectorAll('.uppy-upload-widget:not([data-uppy-initialized])');
    if (customWidgets.length > 0) {
        customWidgets.forEach(inputElement => {
            new UppyCustomWidget(inputElement);
        });
    }
});

