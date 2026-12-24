/**
 * Uppy-Widget im Info Center: Zielkategorie an das Upload-Feld weitergeben.
 * Ersetzt das frühere Inline-Script (CSP).
 */
(function () {
    'use strict';
    document.addEventListener('change', function (event) {
        var select = event.target;
        if (!select || !select.matches || !select.matches('select[data-uppy-ic-category]')) {
            return;
        }
        var input = document.getElementById(select.getAttribute('data-uppy-ic-category'));
        if (input) {
            input.dataset.categoryId = select.value;
        }
    });
})();
