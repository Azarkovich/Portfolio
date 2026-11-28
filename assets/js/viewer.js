// viewer.js - Markdown write-up renderer
//
// Security notes:
// - The `file` parameter is validated against a strict allowlist pattern
//   (no "..", no scheme, only .md files under assets/writeups/).
// - Rendered markdown goes through DOMPurify before reaching the DOM.
// - Error messages use textContent, never innerHTML.

(function () {
    'use strict';

    const SAFE_FILE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.md$/;

    const urlParams  = new URLSearchParams(window.location.search);
    const rawFile    = urlParams.get('file');
    const fileName   = (rawFile && SAFE_FILE.test(rawFile)) ? rawFile : null;
    const fileNameFr = fileName ? fileName.replace(/\.md$/, '.fr.md') : null;

    const contentDiv  = document.getElementById('markdown-content');
    const loadingDiv  = document.getElementById('loading');
    const langBar     = document.getElementById('lang-bar');
    const pendingNote = document.getElementById('fr-pending');
    const btnEn       = document.getElementById('btn-en');
    const btnFr       = document.getElementById('btn-fr');

    // Cached content: null = not fetched, string = content
    let enContent = null;
    let frContent = null;
    let frFetched = false;

    // ── Error display (text only) ─────────────────────────────────────
    function showError(message) {
        const span = document.createElement('span');
        span.className   = 'viewer-error';
        span.textContent = message;
        loadingDiv.replaceChildren(span);
    }

    // ── Build image base path ─────────────────────────────────────────
    function basePath(file) {
        const folder = file.substring(0, file.lastIndexOf('/'));
        return folder ? 'assets/writeups/' + folder + '/' : 'assets/writeups/';
    }

    // ── Render markdown (sanitized) ───────────────────────────────────
    function render(md, file) {
        const base  = basePath(file);
        const fixed = md.replace(/!\[([^\]]*)\]\((?!http)(.*?)\)/g, '![$1](' + base + '$2)');
        const html  = marked.parse(fixed);

        contentDiv.innerHTML = DOMPurify.sanitize(html, {
            USE_PROFILES: { html: true }
        });
        Prism.highlightAllUnder(contentDiv);
    }

    // ── Switch language ───────────────────────────────────────────────
    function setActive(lang) {
        btnEn.classList.toggle('active', lang === 'en');
        btnFr.classList.toggle('active', lang === 'fr');
    }

    function switchLang(lang) {
        pendingNote.style.display = 'none';

        if (lang === 'en') {
            render(enContent, fileName);
            setActive('en');
            return;
        }

        // FR - lazy fetch on first click
        if (!frFetched) {
            btnFr.disabled    = true;
            btnFr.textContent = '⏳';

            fetch('assets/writeups/' + fileNameFr)
                .then(function (res) {
                    frFetched = true;
                    if (!res.ok) throw new Error('not found');
                    return res.text();
                })
                .then(function (md) {
                    frContent = md;
                    btnFr.disabled    = false;
                    btnFr.textContent = '🇫🇷 FR';
                    render(frContent, fileNameFr);
                    setActive('fr');
                })
                .catch(function () {
                    frFetched         = true;
                    btnFr.disabled    = true;
                    btnFr.textContent = '🇫🇷 FR';
                    btnFr.title       = 'Version française non disponible';
                    pendingNote.style.display = 'block';
                });
            return;
        }

        if (!frContent) {
            pendingNote.style.display = 'block';
            return;
        }

        render(frContent, fileNameFr);
        setActive('fr');
    }

    btnEn.addEventListener('click', function () { switchLang('en'); });
    btnFr.addEventListener('click', function () { switchLang('fr'); });

    // ── Main load ─────────────────────────────────────────────────────
    if (!fileName) {
        showError('[ERROR] No valid file specified.');
        return;
    }

    fetch('assets/writeups/' + fileName)
        .then(function (response) {
            if (!response.ok) throw new Error('File not found');
            return response.text();
        })
        .then(function (markdown) {
            enContent = markdown;
            render(enContent, fileName);
            loadingDiv.style.display = 'none';
            langBar.style.display    = 'flex';

            // If user is in FR mode, trigger FR load automatically
            if (typeof getLang === 'function' && getLang() === 'fr') {
                switchLang('fr');
            }
        })
        .catch(function (error) {
            showError('[ERROR] 404 - ' + fileName);
            console.error(error);
        });
})();
