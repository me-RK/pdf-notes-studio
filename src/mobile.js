// Mobile layout (bottom navigation) + installable PWA support

const $ = (id) => document.getElementById(id);
const mobileMq = window.matchMedia('(max-width: 900px)');

export function isMobileLayout() {
  return mobileMq.matches;
}

export function initMobileLayout({ onViewChange, onOpenEditor } = {}) {
  const app = $('app');
  const batchBar = $('batch-bar');
  const topbar = batchBar.parentElement;
  const slot = $('mobile-batch-slot');

  const placeBatchBar = () => {
    if (isMobileLayout()) {
      if (batchBar.parentElement !== slot) slot.appendChild(batchBar);
    } else if (batchBar.parentElement !== topbar) {
      topbar.insertBefore(batchBar, topbar.querySelector('.topbar-right'));
    }
  };

  const setView = (view) => {
    app.dataset.mview = view;
    if (isMobileLayout() && (view === 'ocr' || view === 'edit')) {
      const want = view === 'ocr' ? 'ocr' : (document.querySelector('.inspector-tabs .tab-btn.active')?.dataset.tab === 'watermark' ? 'watermark' : 'cleanup');
      const tabBtn = document.querySelector(`.inspector-tabs .tab-btn[data-tab="${want}"]`);
      if (tabBtn && !tabBtn.classList.contains('active')) tabBtn.click();
    }
    document.querySelectorAll('#mobile-nav .mnav-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.mview === view);
    });
    if (onViewChange) onViewChange(view);
  };

  document.querySelectorAll('#mobile-nav .mnav-btn').forEach(btn => {
    btn.addEventListener('click', () => setView(btn.dataset.mview));
  });

  // Mobile OCR pane switcher: Original Scan / Edit Text / Formatted Preview
  const stageBody = $('stage-body');
  document.querySelectorAll('#mobile-ocr-pane-tabs .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const pane = btn.dataset.mpane;
      stageBody.dataset.mpane = pane;
      document.querySelectorAll('#mobile-ocr-pane-tabs .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
      if (pane === 'preview') {
        $('ocr-markdown-preview').innerHTML = window.__pnsRenderMd ? window.__pnsRenderMd($('ocr-markdown-editor').value) : '';
      }
      if (pane === 'scan' && onViewChange) onViewChange('preview');
    });
  });

  $('btn-mobile-add').addEventListener('click', () => $('input-files').click());
  $('btn-mobile-add-pages').addEventListener('click', () => $('input-files').click());
  $('btn-mobile-folder').addEventListener('click', () => $('input-folder').click());

  // Export view mirrors the desktop export buttons
  const syncExportDisabled = () => {
    $('btn-m-export-pdf').disabled = $('btn-export-pdf').disabled;
    $('btn-m-export-zip').disabled = $('btn-export-zip').disabled;
  };
  $('btn-m-export-pdf').addEventListener('click', () => $('btn-export-pdf').click());
  $('btn-m-export-zip').addEventListener('click', () => $('btn-export-zip').click());
  $('btn-m-export-clean').addEventListener('click', () => $('btn-export-clean-pdf').click());
  $('btn-m-copy-md').addEventListener('click', () => $('btn-copy-md').click());
  $('btn-m-download-md').addEventListener('click', () => $('btn-download-md').click());
  new MutationObserver(syncExportDisabled).observe($('btn-export-pdf'), { attributes: true, attributeFilter: ['disabled'] });
  syncExportDisabled();

  placeBatchBar();
  setView('preview');
  mobileMq.addEventListener('change', () => {
    placeBatchBar();
    if (onViewChange) onViewChange(app.dataset.mview);
  });

  return {
    setView,
    showEditorPane(pane = 'edit') {
      if (!isMobileLayout()) return;
      setView('preview');
      stageBody.dataset.mpane = pane;
      document.querySelectorAll('#mobile-ocr-pane-tabs .seg-btn').forEach(b => b.classList.toggle('active', b.dataset.mpane === pane));
      if (pane === 'preview') {
        $('ocr-markdown-preview').innerHTML = window.__pnsRenderMd ? window.__pnsRenderMd($('ocr-markdown-editor').value) : '';
      }
    },
    onOpenEditor
  };
}

export function setOcrOpenClass(open) {
  $('stage-body').classList.toggle('ocr-open', Boolean(open));
}

// ---------------- Install prompt ----------------
let deferredPrompt = null;

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.navigator.standalone === true;
}

function isIos() {
  const ua = navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function initInstall(showToast) {
  const buttons = [$('btn-install'), $('btn-install-mobile')];
  const card = $('mobile-install-card');

  const refresh = () => {
    const hide = isStandalone();
    buttons.forEach(b => b && b.classList.toggle('hidden', hide));
    if (card) card.classList.toggle('hidden', hide);
  };

  const openGuide = () => {
    const ios = isIos();
    $('install-guide-ios').classList.toggle('hidden', !ios);
    $('install-guide-other').classList.toggle('hidden', ios);
    $('install-modal').classList.remove('hidden');
  };
  const closeGuide = () => $('install-modal').classList.add('hidden');

  const onInstallClick = async () => {
    if (deferredPrompt) {
      const promptEvent = deferredPrompt;
      deferredPrompt = null;
      promptEvent.prompt();
      try {
        const choice = await promptEvent.userChoice;
        if (choice && choice.outcome === 'accepted') {
          showToast('Installing PDF Notes Studio…', 'success');
        }
      } catch { /* ignore */ }
      refresh();
    } else {
      openGuide();
    }
  };

  buttons.forEach(b => b && b.addEventListener('click', onInstallClick));
  $('btn-close-install-modal').addEventListener('click', closeGuide);
  $('btn-install-done').addEventListener('click', closeGuide);
  $('install-modal').addEventListener('click', (e) => { if (e.target === $('install-modal')) closeGuide(); });

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    refresh();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    buttons.forEach(b => b && b.classList.add('hidden'));
    if (card) card.classList.add('hidden');
    showToast('PDF Notes Studio installed. Find it on your home screen.', 'success');
  });
  window.matchMedia('(display-mode: standalone)').addEventListener?.('change', refresh);
  refresh();
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}
