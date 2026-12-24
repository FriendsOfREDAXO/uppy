<?php

namespace FriendsOfRedaxo\Uppy\InfoCenter;

use KLXM\InfoCenter\AbstractWidget;
use rex;
use rex_addon;
use rex_config;
use rex_i18n;
use rex_media_category_select;
use rex_media_perm;
use rex_url;

use function sprintf;

/**
 * Info-Center-Widget für schnellen Uppy-Upload.
 *
 * Bindet das Upload-Widget des Uppy-AddOns ein und steuert die Zielkategorie über ein Media-Category-Select.
 * Das Widget bleibt im normalen DOM der Seite (nicht isoliert), weil das Uppy-Bundle und seine Styles dort
 * arbeiten; info_center ab 3.0 gibt ihm Kopf und Abstände. Verhalten steckt in assets/js/uppy-info-center.js
 * (kein Inline-Script, CSP-tauglich).
 */
class UppyUploadWidget extends AbstractWidget
{
    protected bool $supportsLazyLoading = false;

    /** Symbol in info_center ab 3.0 */
    protected string $icon = 'image';

    protected string $description = '';

    public function __construct()
    {
        parent::__construct();
        $this->title = rex_i18n::rawMsg('uppy_ic_title');
        $this->description = rex_i18n::rawMsg('uppy_ic_description');
        $this->priority = 0.6;
    }

    public function render(): string
    {
        if (!rex::isBackend()) {
            return '';
        }

        if (!rex_addon::get('uppy')->isAvailable()) {
            return $this->wrapContent('<p class="text-muted">' . rex_escape(rex_i18n::rawMsg('uppy_ic_unavailable')) . '</p>');
        }

        // Eindeutige IDs für mehrere Widget-Instanzen
        $widgetId = 'uppy-info-center-' . uniqid();
        $categorySelectId = $widgetId . '-category';

        // Kategorie-Auswahl (nur erlaubte Kategorien)
        $catsSel = new rex_media_category_select(true);
        $catsSel->setId($categorySelectId);
        $catsSel->setName('category_id');
        $catsSel->setSize(1);
        $catsSel->setAttribute('class', 'uppy-ic__select');
        $catsSel->setAttribute('data-uppy-ic-category', $widgetId);

        $defaultCategory = (int) rex_config::get('uppy', 'category_id', 0);
        $user = rex::getUser();
        $mediaPerm = $user ? $user->getComplexPerm('media') : null;
        if ($mediaPerm instanceof rex_media_perm && $mediaPerm->hasAll()) {
            $catsSel->addOption(rex_i18n::rawMsg('uppy_ic_root_category'), '0');
        }
        $catsSel->setSelected($defaultCategory);

        // Backend-Endpoint, damit Backend-Session-Cookies mitgesendet werden
        $apiEndpoint = \FriendsOfRedaxo\Uppy\Utils::controllerUrl(true, ['rex-api-call' => 'uppy_uploader']);

        $maxFiles = (int) rex_config::get('uppy', 'max_files', 30);
        $maxFilesize = (int) rex_config::get('uppy', 'max_filesize', 200);
        $allowedTypes = (string) rex_config::get('uppy', 'allowed_types', '*');
        $enableChunks = rex_config::get('uppy', 'enable_chunks', true) ? 'true' : 'false';
        $chunkBytes = \FriendsOfRedaxo\Uppy\UppyUploadHandler::clientChunkBytes();

        // Link zur kompletten Upload-Seite (mit YCom-Auth-Panel etc.)
        $uploadPageUrl = rex_url::backendPage('uppy/upload');

        $content = sprintf(
            '<div class="uppy-info-center-widget uppy-ic">
                <div class="uppy-ic__field">
                    <label for="%1$s" class="uppy-ic__label">%12$s</label>
                    %2$s
                </div>
                <div class="uppy-ic__upload">
                    <input type="hidden"
                           name="uppy_files"
                           id="%3$s"
                           class="uppy-upload-widget"
                           data-api-endpoint="%4$s"
                           data-category-id="%5$d"
                           data-max-files="%6$d"
                           data-max-filesize="%7$d"
                           data-allowed-types="%8$s"
                           data-enable-chunks="%9$s"
                           data-chunk-bytes="%10$d"
                           data-enable-image-editor="true"
                           data-enable-webcam="true"
                           data-enable-sorting="false"
                           data-allow-mediapool="false"
                           value="">
                </div>
                <div class="uppy-ic__foot">
                    <a href="%11$s" class="uppy-ic__link">%13$s</a>
                </div>
            </div>',
            rex_escape($categorySelectId),
            $catsSel->get(),
            rex_escape($widgetId),
            rex_escape($apiEndpoint),
            $defaultCategory,
            $maxFiles,
            $maxFilesize,
            rex_escape($allowedTypes),
            $enableChunks,
            $chunkBytes,
            rex_escape($uploadPageUrl),
            rex_escape(rex_i18n::rawMsg('uppy_ic_category')),
            rex_escape(rex_i18n::rawMsg('uppy_ic_upload_page')),
        );

        return $this->wrapContent($content);
    }
}
