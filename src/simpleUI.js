const $ = id => document.getElementById(id);

const ALIGN_NAMES = {
  'top-left': 'Top left', 'top-center': 'Top center', 'top-right': 'Top right',
  'middle-left': 'Middle left', center: 'Center', 'middle-right': 'Middle right',
  'bottom-left': 'Bottom left', 'bottom-center': 'Bottom center', 'bottom-right': 'Bottom right'
};

export function initSimpleUI({ appState, getActiveSettings, getCurrentDoc, mobileLayout, isMobileLayout, setOcrProvider }) {
  let miniCollapsed = false;

  function go(step) {
    if (step === 'add') {
      $('input-files').click();
      return;
    }
    if (step === 'export' && isMobileLayout()) {
      mobileLayout.setView('export');
      sync();
      return;
    }
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + step));
    document.querySelectorAll('.inspector-tabs .tab-btn').forEach(b => {
      const active = b.dataset.tab === step;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (isMobileLayout()) mobileLayout.setView(step === 'ocr' ? 'ocr' : 'edit');
    sync();
    updatePreview();
  }

  document.querySelectorAll('#workflow [data-step]').forEach(b => {
    b.addEventListener('click', () => go(b.dataset.step));
  });
  document.querySelectorAll('[data-go]').forEach(b => {
    b.addEventListener('click', () => {
      if (b.dataset.go === 'export' && !getCurrentDoc()) {
        $('input-files').click();
        return;
      }
      go(b.dataset.go);
    });
  });

  for (const [from, to] of [
    ['btn-d-export-pdf', 'btn-export-pdf'],
    ['btn-d-export-zip', 'btn-export-zip'],
    ['btn-d-export-clean', 'btn-export-clean-pdf']
  ]) {
    $(from).addEventListener('click', () => { if (!$(to).disabled) $(to).click(); });
    const mirror = () => {
      $(from).disabled = $(to).disabled;
      $('export-empty-hint').classList.toggle('hidden', Boolean(getCurrentDoc()));
    };
    new MutationObserver(mirror).observe($(to), { attributes: true, attributeFilter: ['disabled'] });
    mirror();
  }

  $('btn-ocr-custom-service').addEventListener('click', () => setOcrProvider('openai'));

  // Switching a watermark on also shows its settings.
  for (const [id, sub] of [['chk-text-wm', 'text'], ['chk-img-wm', 'image']]) {
    $(id).addEventListener('change', () => {
      if ($(id).checked) document.querySelector('#wm-subtabs [data-sub="' + sub + '"]').click();
      sync();
    });
  }

  // Associate labels with controls and add helpful tooltips.
  document.querySelectorAll('button[title]').forEach(b => {
    if (!b.getAttribute('aria-label') && !b.textContent.trim()) b.setAttribute('aria-label', b.title);
  });
  document.querySelectorAll('.inspector-right label.field').forEach(label => {
    const controls = label.querySelectorAll('input, select, textarea');
    const name = label.querySelector(':scope > span, .field-row > span')?.textContent.trim();
    if (!name) return;
    controls.forEach(c => { if (!c.getAttribute('aria-label')) c.setAttribute('aria-label', name); });
  });
  const tips = {
    'btn-apply-cleanup-all': 'Copy these cleanup settings to every page, including pages with custom settings',
    'btn-reset-cleanup': 'Restore the recommended cleanup and page size',
    'btn-export-pdf': 'Download the current PDF with your changes',
    'btn-open-saved': 'Open your saved presets, texts and logos',
    'btn-open-save': 'Save your current watermark settings to use again later',
    'btn-upload-logo': 'Choose one or more images. They will be saved on this device.',
    'btn-zoom-fit': 'Show the whole page',
    'btn-install': 'Install PDF Notes Studio as an app on this device'
  };
  Object.entries(tips).forEach(([id, tip]) => { if ($(id)) $(id).title = tip; });

  function openFullPreview() {
    mobileLayout.setView('preview');
    updatePreview();
  }
  $('btn-mobile-preview-open').onclick = openFullPreview;
  $('btn-mobile-preview-full').onclick = openFullPreview;
  $('btn-mobile-preview-toggle').onclick = () => {
    miniCollapsed = !miniCollapsed;
    updatePreview();
  };

  function updatePreview() {
    const box = $('mobile-live-preview');
    const doc = getCurrentDoc();
    const visible = Boolean(isMobileLayout() && doc && $('app').dataset.mview === 'edit');
    box.classList.toggle('hidden', !visible);
    box.classList.toggle('collapsed', miniCollapsed);
    $('btn-mobile-preview-toggle').textContent = miniCollapsed ? 'Show' : 'Hide';
    $('btn-mobile-preview-toggle').setAttribute('aria-expanded', String(!miniCollapsed));
    if (!visible) return;
    $('mobile-live-status').textContent = 'Page ' + (appState.currentPagePos + 1) + ' · changes appear as you edit';
    if (miniCollapsed) return;
    const source = $('preview-canvas');
    const dest = $('mobile-live-canvas');
    if (!source.width || !source.height) return;
    const ratio = Math.min(1, 360 / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * ratio));
    const h = Math.max(1, Math.round(source.height * ratio));
    if (dest.width !== w) dest.width = w;
    if (dest.height !== h) dest.height = h;
    const c = dest.getContext('2d');
    c.clearRect(0, 0, w, h);
    c.drawImage(source, 0, 0, w, h);
  }

  function sync() {
    const s = getActiveSettings();
    const active = document.querySelector('.tab-panel.active')?.id.replace('tab-', '') || 'cleanup';
    let current = getCurrentDoc() ? active : 'add';
    if (isMobileLayout()) {
      const view = $('app').dataset.mview;
      if (view === 'export') current = 'export';
      else if (view === 'ocr') current = 'ocr';
      else if ((view === 'preview' || view === 'pages') && getCurrentDoc()) current = '';
    }
    document.querySelectorAll('#workflow [data-step]').forEach(b => {
      const on = b.dataset.step === current;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.classList.toggle('complete', b.dataset.step === 'add' && Boolean(getCurrentDoc()));
    });

    for (const [pre, wm] of [['txt', s.textWatermark], ['img', s.imageWatermark]]) {
      const help = document.querySelector('.align-current[data-for="' + pre + '"]');
      if (help) help.textContent = ALIGN_NAMES[wm.alignment] || 'Center';
    }
    for (const id of ['chk-text-wm', 'chk-img-wm']) {
      $(id).setAttribute('aria-checked', String($(id).checked));
    }
    const key = s.imageWatermark;
    $('btn-clear-logo').disabled = !key.dataUrl;

    const override = Object.keys(appState.pageOverrides).length > 0;
    if (override && $('override-status').classList.contains('custom')) {
      $('page-specific-more').classList.add('has-override');
    } else {
      $('page-specific-more').classList.remove('has-override');
    }
    updatePreview();
  }

  // Keep navigation in sync after uploads, tab clicks and mobile navigation.
  const observer = new MutationObserver(() => sync());
  observer.observe($('app'), { attributes: true, attributeFilter: ['data-mview'] });
  observer.observe($('stage-body'), { attributes: true, attributeFilter: ['class'] });
  document.querySelectorAll('.inspector-tabs .tab-btn').forEach(b => b.addEventListener('click', sync));

  // Zooming back to fit is handled by the existing mobile navigation.
  window.matchMedia('(max-width: 900px)').addEventListener('change', () => {
    if (isMobileLayout() && $('tab-export').classList.contains('active')) go('export');
    sync();
  });

  return { sync, updatePreview, go };
}
