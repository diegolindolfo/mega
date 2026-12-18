/**
 * PWA registration, in-app install prompt (Chromium + iOS Safari guide), and offline connectivity banner.
 */

let deferredPrompt = null;

function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIOSDevice() {
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent || '');
}

function updateInstallButtons() {
  const buttons = document.querySelectorAll('[data-pwa-install]');
  const installed = isStandaloneMode();
  const canShow = !installed && (Boolean(deferredPrompt) || isIOSDevice());

  buttons.forEach((btn) => {
    btn.classList.toggle('hidden', !canShow);
  });
}

function updateOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  if (!banner) return;
  banner.classList.toggle('hidden', navigator.onLine !== false);
}

function openIOSInstallModal() {
  const modal = document.getElementById('ios-install-modal');
  if (!modal) return;
  modal.classList.remove('hidden');
  document.getElementById('btn-ios-install-close')?.focus();
}

function closeIOSInstallModal() {
  document.getElementById('ios-install-modal')?.classList.add('hidden');
}

export function initPWA(onToast) {
  // Register service worker in supported browsers
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Ignore registration issues in restricted embedded contexts
      });
    });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    updateInstallButtons();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    updateInstallButtons();
    onToast?.('App instalado na tela inicial!', 'success');
  });

  window.addEventListener('online', () => {
    updateOfflineBanner();
    onToast?.('Conexão restabelecida.', 'success');
  });

  window.addEventListener('offline', () => {
    updateOfflineBanner();
  });

  document.addEventListener('click', async (event) => {
    const installBtn = event.target.closest('[data-pwa-install]');
    if (!installBtn) return;

    if (deferredPrompt) {
      installBtn.disabled = true;
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          deferredPrompt = null;
          updateInstallButtons();
        }
      } finally {
        installBtn.disabled = false;
      }
      return;
    }

    if (isIOSDevice()) {
      openIOSInstallModal();
    }
  });

  const iosModal = document.getElementById('ios-install-modal');
  document.getElementById('btn-ios-install-close')?.addEventListener('click', closeIOSInstallModal);
  iosModal?.addEventListener('click', (event) => {
    if (event.target === iosModal) closeIOSInstallModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && iosModal && !iosModal.classList.contains('hidden')) {
      closeIOSInstallModal();
    }
  });

  updateInstallButtons();
  updateOfflineBanner();
}
