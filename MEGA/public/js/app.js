/**
 * Main SPA entry point orchestrating Auth, Store, Cartela, Jogos, Resultados, Admin Dashboard, and Print views.
 */
import {
  initAuthObserver,
  isInIframe,
  loginWithGoogle,
  loginWithGoogleRedirect,
  logoutUser
} from './auth.js';
import { initCartela, renderCartela } from './cartela.js';
import { initClaimProfile, renderClaimBanner } from './claim.js';
import { getActiveResultado, initJogos, renderJogos } from './jogos.js';
import {
  initResultadosPage,
  renderResultadosPage,
  updateResultadosCountdown
} from './resultados-page.js';
import { initAdmin, renderAdmin } from './admin.js';
import { initPdfImport, renderPdfImportReview } from './pdf-import.js';
import { initPrintMode, renderPrintSheet } from './print.js';
import { initPWA } from './pwa.js';
import { setActiveView, state, subscribeState } from './store.js';
import {
  clearChildren,
  computeDrawCountdown,
  copyToClipboard,
  createEl,
  formatCurrencyBRL,
  formatDezena,
  getDrawTargetDate,
  getInitials,
  pluralize,
  sanitizePhotoUrl
} from './utils.js';

const PIX_SESSION_KEY = 'bolao_pix_expanded';
let pixExpanded = false;
let pendingAdminLoginFeedback = false;
let countdownTimerId = null;
try {
  pixExpanded = window.sessionStorage.getItem(PIX_SESSION_KEY) === '1';
} catch {
  pixExpanded = false;
}

/**
 * Displays a non-blocking toast notification.
 * @param {string} message
 * @param {'success'|'error'|'warning'|'info'} [type]
 */
export function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const palette = {
    success: 'bg-emerald-900 text-white border-emerald-700',
    error: 'bg-red-900 text-white border-red-700',
    warning: 'bg-amber-900 text-white border-amber-700',
    info: 'bg-gray-900 text-white border-gray-700'
  };

  const toast = createEl('div', {
    className: `px-4 py-3 rounded-xl border shadow-lg type-sm font-medium max-w-sm btn-transition ${
      palette[type] || palette.info
    }`,
    text: message,
    attrs: { role: 'status', 'aria-live': 'polite' }
  });

  container.appendChild(toast);
  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 180);
  }, 3600);
}

/**
 * Opens an accessible confirmation dialog and resolves true/false.
 * @param {{ title: string, message: string, confirmLabel?: string, danger?: boolean }} opts
 * @returns {Promise<boolean>}
 */
function openConfirmDialog({ title, message, confirmLabel = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const btnConfirm = document.getElementById('confirm-modal-ok');
    const btnCancel = document.getElementById('confirm-modal-cancel');

    if (!modal || !titleEl || !msgEl || !btnConfirm || !btnCancel) {
      resolve(false);
      return;
    }

    titleEl.textContent = title;
    msgEl.textContent = message;
    btnConfirm.textContent = confirmLabel;
    btnConfirm.className = danger
      ? 'btn-transition touch-target px-4 py-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold type-sm cursor-pointer'
      : 'btn-transition touch-target px-4 py-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-semibold type-sm cursor-pointer';

    const cleanup = (result) => {
      modal.classList.add('hidden');
      btnConfirm.removeEventListener('click', onOk);
      btnCancel.removeEventListener('click', onCancel);
      modal.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKeyDown);
      resolve(result);
    };

    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onBackdrop = (event) => {
      if (event.target === modal) cleanup(false);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') cleanup(false);
    };

    btnConfirm.addEventListener('click', onOk);
    btnCancel.addEventListener('click', onCancel);
    modal.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKeyDown);
    modal.classList.remove('hidden');
    (danger ? btnCancel : btnConfirm).focus();
  });
}

function renderShell() {
  const loadingScreen = document.getElementById('loading-screen');
  const loginScreen = document.getElementById('login-screen');
  const appShell = document.getElementById('app-shell');

  if (state.loadingAuth) {
    loadingScreen?.classList.remove('hidden');
    loginScreen?.classList.add('hidden');
    appShell?.classList.add('hidden');
    return;
  }

  loadingScreen?.classList.add('hidden');
  loginScreen?.classList.add('hidden');
  appShell?.classList.remove('hidden');

  if (pendingAdminLoginFeedback && state.user && !state.loadingData) {
    pendingAdminLoginFeedback = false;
    if (state.isAdmin) {
      showToast('Acesso de Administrador liberado!', 'success');
    } else {
      showToast(
        `Conta ${state.user.email || ''} conectada, mas sem permissão de Administrador.`,
        'warning'
      );
    }
  }

  renderHeader();
  renderNavigation();
  renderPixBar();

  const viewApostas = document.getElementById('view-apostas');
  const viewResultados = document.getElementById('view-resultados');
  const viewAdmin = document.getElementById('view-admin');
  const viewPrint = document.getElementById('view-print');

  viewApostas?.classList.toggle('hidden', state.activeView !== 'apostas');
  viewResultados?.classList.toggle('hidden', state.activeView !== 'resultados');
  viewAdmin?.classList.toggle('hidden', state.activeView !== 'admin' || !state.isAdmin);
  viewPrint?.classList.toggle('hidden', state.activeView !== 'print' || !state.isAdmin);

  // Participant low serene top strip (hidden for Admins so Cartela + Jogos stay immediately in view)
  const heroEl = document.getElementById('participant-hero');
  if (heroEl) {
    heroEl.classList.toggle('hidden', state.isAdmin);
    if (!state.isAdmin) {
      const heroMeta = document.getElementById('hero-bolao-meta');
      const heroSub = document.getElementById('hero-bolao-sub');
      const heroInlineBalls = document.getElementById('hero-resultado-inline');
      const resultado = getActiveResultado();

      if (heroMeta) {
        const drawSuffix = Number(state.config.concurso) === 3100 ? ' · 01/01 às 11h' : '';
        heroMeta.textContent = `Concurso ${state.config.concurso}${drawSuffix}`;
      }
      if (heroSub && heroInlineBalls) {
        if (resultado) {
          heroSub.classList.add('hidden');
          heroInlineBalls.classList.remove('hidden');
          clearChildren(heroInlineBalls);
          for (const num of resultado.dezenas) {
            heroInlineBalls.appendChild(
              createEl('span', {
                className: 'dezena-pill dezena-pill--official-sm',
                text: formatDezena(num)
              })
            );
          }
        } else {
          heroSub.classList.remove('hidden');
          const targetMs = getDrawTargetDate(state.config?.concurso, state.config);
          const countdown = computeDrawCountdown(targetMs);
          heroSub.textContent = countdown.heroLabel
            ? `${pluralize(state.jogos.length, 'jogo')} · ${countdown.heroLabel}`
            : `${pluralize(state.jogos.length, 'jogo')} · aguardando sorteio`;
          heroInlineBalls.classList.add('hidden');
          clearChildren(heroInlineBalls);
        }
      }
    }
  }
  scheduleCountdownTick();

  // Regular participants only view games & results — hide Cartela & expand Jogos full-width
  const panelCartela = document.getElementById('panel-cartela');
  const panelJogos = document.getElementById('panel-jogos');
  const tabletSwitchWrap = document.getElementById('tablet-apostas-switch')?.parentElement;
  if (tabletSwitchWrap) {
    tabletSwitchWrap.classList.toggle('md:flex', state.isAdmin);
    tabletSwitchWrap.classList.toggle('hidden', true);
  }

  if (panelCartela && panelJogos) {
    if (!state.isAdmin) {
      panelCartela.classList.add('hidden');
      panelCartela.classList.remove('lg:block');
      panelJogos.classList.remove('hidden', 'lg:col-span-7');
      panelJogos.classList.add('lg:col-span-12', 'lg:block');
    } else {
      const showCartelaMobile = state.mobileApostasTab === 'cartela';
      panelCartela.classList.toggle('hidden', !showCartelaMobile);
      panelCartela.classList.add('lg:block');
      panelJogos.classList.toggle('hidden', showCartelaMobile);
      panelJogos.classList.remove('lg:col-span-12');
      panelJogos.classList.add('lg:col-span-7', 'lg:block');
    }
  }

  if (state.isAdmin) {
    renderCartela();
  }

  const claimBanner = document.getElementById('claim-profile-banner');
  if (state.isAdmin) {
    renderClaimBanner();
  } else {
    claimBanner?.classList.add('hidden');
  }

  renderJogos({
    onToast: showToast,
    onConfirmDelete: (jogo) =>
      openConfirmDialog({
        title: 'Excluir jogo',
        message: `Deseja excluir a aposta (${(jogo.dezenas || []).map(formatDezena).join(' - ')}) de ${
          jogo.userName || 'participante'
        }?`,
        confirmLabel: 'Excluir jogo',
        danger: true
      }),
    onConfirmBatchPay: (group) =>
      openConfirmDialog({
        title: `Confirmar pagamentos de ${group.userName}`,
        message: `Confirmar pagamento de ${pluralize(group.pendentesCount, 'jogo')} (${formatCurrencyBRL(
          group.pendentesCount * (Number(state.config.valorCota) || 0)
        )})?`,
        confirmLabel: `Confirmar ${pluralize(group.pendentesCount, 'jogo')}`
      })
  });
  renderResultadosPage();

  if (state.isAdmin) {
    renderAdmin(false, showToast);
    renderPdfImportReview(showToast);
    renderPrintSheet();
  }
}

function renderHeader() {
  const titleEl = document.getElementById('header-bolao-title');
  const subtitleEl = document.getElementById('header-bolao-meta');
  const statusEl = document.getElementById('header-status-pill');
  const userContainer = document.getElementById('header-user-info');
  const btnHeaderLogin = document.getElementById('btn-header-login');
  const btnLogout = document.getElementById('btn-logout');

  if (titleEl) {
    titleEl.textContent = state.config.titulo || 'Mega da Virada 2026';
  }
  if (subtitleEl) {
    const drawSuffix =
      Number(state.config.concurso) === 3100
        ? ' · 01/01 às 11h'
        : '';
    subtitleEl.textContent = `Concurso ${state.config.concurso}${drawSuffix}`;
  }
  if (statusEl) {
    if (!state.isAdmin) {
      statusEl.className = 'hidden';
    } else {
      const aberto = Boolean(state.config.aberto);
      statusEl.textContent = aberto ? 'Aberto' : 'Fechado';
      statusEl.className = aberto
        ? 'inline-flex items-center px-2.5 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 type-sm font-semibold shrink-0'
        : 'inline-flex items-center px-2.5 py-0.5 rounded-md border border-red-200 bg-red-50 text-red-800 type-sm font-semibold shrink-0';
    }
  }

  btnHeaderLogin?.classList.toggle('hidden', Boolean(state.user));
  btnLogout?.classList.toggle('hidden', !state.user);

  if (userContainer) {
    clearChildren(userContainer);
    if (state.user) {
      const safePhoto = sanitizePhotoUrl(state.user.photoURL);
      const avatar = safePhoto
        ? createEl('img', {
            className: 'w-8 h-8 rounded-full object-cover border border-[var(--border-subtle)]',
            attrs: {
              src: safePhoto,
              alt: state.user.displayName || 'Usuário',
              referrerpolicy: 'no-referrer'
            }
          })
        : createEl('div', {
            className:
              'w-8 h-8 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-bold type-sm flex items-center justify-center border border-[var(--border-subtle)]',
            text: getInitials(state.user.displayName || state.user.email)
          });

      const userText = createEl('div', {
        className: 'hidden xl:block text-right min-w-0',
        children: [
          createEl('p', {
            className: 'type-sm font-semibold text-[var(--text-primary)] truncate max-w-[10rem]',
            text: state.user.displayName || 'Participante'
          }),
          createEl('p', {
            className: 'type-sm text-[var(--text-muted)] truncate max-w-[10rem]',
            text: state.isAdmin ? 'Administrador' : 'Participante'
          })
        ]
      });

      userContainer.appendChild(userText);
      userContainer.appendChild(avatar);
    }
  }
}

function renderNavigation() {
  const nav = document.getElementById('main-nav');
  const apostasTab = document.getElementById('nav-tab-apostas');
  if (apostasTab) {
    apostasTab.textContent = state.isAdmin ? 'Apostas e jogos' : 'Jogos';
  }
  if (nav) {
    nav.querySelectorAll('button[data-view]').forEach((btn) => {
      const view = btn.dataset.view;
      const adminOnly = view === 'admin' || view === 'print';
      btn.classList.toggle('hidden', adminOnly && !state.isAdmin);
      btn.setAttribute('aria-selected', state.activeView === view ? 'true' : 'false');
    });
  }

  const tabletNav = document.getElementById('tablet-apostas-switch');
  if (tabletNav) {
    tabletNav.querySelectorAll('button[data-mobile-tab]').forEach((btn) => {
      btn.setAttribute(
        'aria-selected',
        state.mobileApostasTab === btn.dataset.mobileTab ? 'true' : 'false'
      );
    });
  }

  const mobileNav = document.getElementById('mobile-nav');
  const mobileJogosBadge = document.getElementById('mobile-nav-jogos-badge');
  if (mobileJogosBadge) {
    mobileJogosBadge.textContent = String(state.jogos.length);
    mobileJogosBadge.classList.toggle('hidden', state.jogos.length === 0);
  }
  if (mobileNav) {
    mobileNav.querySelectorAll('button[data-view]').forEach((btn) => {
      const view = btn.dataset.view;
      const mobileTab = btn.dataset.mobileTab;
      const adminOnly = view === 'admin' || view === 'print' || mobileTab === 'cartela';
      btn.classList.toggle('hidden', adminOnly && !state.isAdmin);

      let selected = state.activeView === view;
      if (view === 'apostas' && mobileTab) {
        selected = state.activeView === 'apostas' && (state.isAdmin ? state.mobileApostasTab === mobileTab : mobileTab === 'jogos');
      }
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }
}

function renderPixBar() {
  const pixCard = document.getElementById('pix-card');
  const chaveEl = document.getElementById('pix-chave');
  const titularEl = document.getElementById('pix-titular');
  const minhaCotaEl = document.getElementById('pix-minha-cota');
  const btnCopy = document.getElementById('btn-copy-pix');
  const pixBody = document.getElementById('pix-card-body');
  const btnTogglePix = document.getElementById('btn-toggle-pix');
  const pixCompactLabel = document.getElementById('pix-compact-label');
  const chevron = document.getElementById('pix-toggle-chevron');

  const myGames = state.user ? state.jogos.filter((j) => j.uid === state.user.uid) : [];
  const myPending = myGames.filter((j) => !j.pago).length;
  const shouldShowPix = Boolean(state.user && (state.isAdmin || myPending > 0));

  if (pixCard) {
    pixCard.classList.toggle('hidden', !shouldShowPix);
  }
  if (!shouldShowPix) return;

  if (chaveEl) {
    chaveEl.textContent = state.config.chavePix || 'Chave não configurada';
  }
  if (titularEl) {
    const parts = [state.config.pixTitular, state.config.pixBanco].filter(Boolean);
    titularEl.textContent = parts.join(' · ');
    titularEl.classList.toggle('hidden', parts.length === 0);
  }

  if (minhaCotaEl) {
    if (myGames.length === 0) {
      minhaCotaEl.classList.add('hidden');
      minhaCotaEl.textContent = '';
    } else {
      minhaCotaEl.classList.remove('hidden');
      minhaCotaEl.textContent =
        myPending === 0
          ? `${pluralize(myGames.length, 'jogo')} · tudo pago`
          : `${pluralize(myGames.length, 'jogo')} · ${pluralize(myPending, 'pendente')}`;
    }
  }

  if (pixCompactLabel) {
    pixCompactLabel.textContent =
      myPending > 0
        ? `Pix · ${pluralize(myPending, 'pendente')}`
        : 'Pix';
  }

  if (pixBody) {
    pixBody.classList.toggle('hidden', !pixExpanded);
  }
  if (btnTogglePix) {
    btnTogglePix.setAttribute('aria-expanded', pixExpanded ? 'true' : 'false');
  }
  if (chevron) {
    chevron.textContent = pixExpanded ? '▴' : '▾';
  }
  if (btnCopy) {
    btnCopy.disabled = !state.config.chavePix;
  }
}

function openAuthErrorModal(authInfo) {
  const modal = document.getElementById('auth-error-modal');
  const titleEl = document.getElementById('auth-error-title');
  const msgEl = document.getElementById('auth-error-message');
  const domainBox = document.getElementById('auth-error-domain-box');
  const domainEl = document.getElementById('auth-error-domain');
  const consoleLink = document.getElementById('auth-error-console-link');
  const btnRedirect = document.getElementById('btn-auth-redirect-fallback');

  if (!modal || !titleEl || !msgEl) {
    showToast(authInfo?.message || 'Não foi possível entrar com o Google.', 'warning');
    return;
  }

  const needsDomain = Boolean(authInfo?.needsDomainAuth);
  const canRedirect = Boolean(authInfo?.canRetryRedirect && !isInIframe());

  titleEl.textContent = needsDomain
    ? 'Autorizar domínio no Firebase'
    : 'Não foi possível entrar como Admin';
  msgEl.textContent = authInfo?.message || 'Não foi possível concluir o login com o Google.';

  if (domainBox && domainEl) {
    domainBox.classList.toggle('hidden', !needsDomain);
    domainEl.textContent = authInfo?.domainToAuthorize || window.location.hostname || '';
  }

  if (consoleLink) {
    consoleLink.classList.toggle('hidden', !needsDomain);
    if (authInfo?.consoleUrl) {
      consoleLink.setAttribute('href', authInfo.consoleUrl);
    }
  }

  if (btnRedirect) {
    btnRedirect.classList.toggle('hidden', !canRedirect);
  }

  modal.classList.remove('hidden');
}

function handleAdminLoginError(err) {
  const info = err?.authInfo;
  if (info?.needsDomainAuth || (info?.canRetryRedirect && !isInIframe())) {
    openAuthErrorModal(info);
    return;
  }
  showToast(err?.message || 'Não foi possível entrar com o Google.', 'warning');
}

function bindGlobalEvents() {
  const authErrorModal = document.getElementById('auth-error-modal');
  const closeAuthErrorModal = () => authErrorModal?.classList.add('hidden');

  document.getElementById('btn-auth-error-close')?.addEventListener('click', closeAuthErrorModal);
  authErrorModal?.addEventListener('click', (event) => {
    if (event.target === authErrorModal) closeAuthErrorModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && authErrorModal && !authErrorModal.classList.contains('hidden')) {
      closeAuthErrorModal();
    }
  });
  document.getElementById('btn-auth-copy-domain')?.addEventListener('click', async () => {
    const domain = document.getElementById('auth-error-domain')?.textContent?.trim() || window.location.hostname;
    const ok = await copyToClipboard(domain);
    showToast(
      ok ? `Domínio "${domain}" copiado!` : 'Não foi possível copiar automaticamente.',
      ok ? 'success' : 'warning'
    );
  });
  document.getElementById('btn-auth-redirect-fallback')?.addEventListener('click', async () => {
    closeAuthErrorModal();
    try {
      await loginWithGoogleRedirect();
    } catch (err) {
      handleAdminLoginError(err);
    }
  });

  const btnLogin = document.getElementById('btn-google-login');
  const loginError = document.getElementById('login-error');

  btnLogin?.addEventListener('click', async () => {
    btnLogin.disabled = true;
    loginError?.classList.add('hidden');
    try {
      pendingAdminLoginFeedback = true;
      await loginWithGoogle();
    } catch (err) {
      pendingAdminLoginFeedback = false;
      if (err?.authInfo?.needsDomainAuth || (err?.authInfo?.canRetryRedirect && !isInIframe())) {
        openAuthErrorModal(err.authInfo);
      } else if (loginError) {
        loginError.textContent = err?.message || 'Falha ao autenticar.';
        loginError.classList.remove('hidden');
      }
    } finally {
      btnLogin.disabled = false;
    }
  });

  const btnHeaderLogin = document.getElementById('btn-header-login');
  btnHeaderLogin?.addEventListener('click', async () => {
    btnHeaderLogin.disabled = true;
    try {
      pendingAdminLoginFeedback = true;
      await loginWithGoogle();
    } catch (err) {
      pendingAdminLoginFeedback = false;
      handleAdminLoginError(err);
    } finally {
      btnHeaderLogin.disabled = false;
    }
  });

  document.getElementById('btn-logout')?.addEventListener('click', async () => {
    try {
      await logoutUser();
    } catch {
      showToast('Erro ao sair da conta.', 'error');
    }
  });

  document.getElementById('main-nav')?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-view]');
    if (!btn) return;
    setActiveView(btn.dataset.view);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('mobile-nav')?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-view]');
    if (!btn) return;
    setActiveView(btn.dataset.view, btn.dataset.mobileTab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('tablet-apostas-switch')?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-mobile-tab]');
    if (!btn) return;
    setActiveView('apostas', btn.dataset.mobileTab);
  });

  document.getElementById('btn-copy-pix')?.addEventListener('click', async () => {
    const ok = await copyToClipboard(state.config.chavePix);
    if (ok) {
      showToast('Chave Pix copiada para a área de transferência!', 'success');
    } else {
      showToast('Não foi possível copiar automaticamente.', 'warning');
    }
  });

  document.getElementById('btn-toggle-pix')?.addEventListener('click', () => {
    pixExpanded = !pixExpanded;
    try {
      window.sessionStorage.setItem(PIX_SESSION_KEY, pixExpanded ? '1' : '0');
    } catch {
      // Ignore storage errors in private contexts
    }
    renderPixBar();
  });
  document.getElementById('btn-hero-ver-resultado')?.addEventListener('click', () => {
    setActiveView('resultados');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // Participation & Prize Division Rules Modal
  const regrasModal = document.getElementById('regras-modal');
  const openRegrasModal = () => {
    if (!regrasModal) return;
    regrasModal.classList.remove('hidden');
    document.getElementById('btn-regras-close')?.focus();
  };
  const closeRegrasModal = () => regrasModal?.classList.add('hidden');

  document.addEventListener('click', (event) => {
    if (event.target.closest('[data-open-regras]')) {
      openRegrasModal();
    }
  });
  document.getElementById('btn-regras-close')?.addEventListener('click', closeRegrasModal);
  document.getElementById('btn-regras-close-top')?.addEventListener('click', closeRegrasModal);
  regrasModal?.addEventListener('click', (event) => {
    if (event.target === regrasModal) closeRegrasModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && regrasModal && !regrasModal.classList.contains('hidden')) {
      closeRegrasModal();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopCountdownTick();
    } else {
      refreshCountdownUI();
      scheduleCountdownTick();
    }
  });
}

function stopCountdownTick() {
  if (countdownTimerId !== null) {
    window.clearTimeout(countdownTimerId);
    countdownTimerId = null;
  }
}

function refreshCountdownUI() {
  const heroSub = document.getElementById('hero-bolao-sub');
  const resultado = getActiveResultado();
  if (heroSub && !state.isAdmin && !resultado) {
    const targetMs = getDrawTargetDate(state.config?.concurso, state.config);
    const countdown = computeDrawCountdown(targetMs);
    heroSub.textContent = countdown.heroLabel
      ? `${pluralize(state.jogos.length, 'jogo')} · ${countdown.heroLabel}`
      : `${pluralize(state.jogos.length, 'jogo')} · aguardando sorteio`;
  }
  updateResultadosCountdown();
}

function scheduleCountdownTick() {
  stopCountdownTick();
  if (document.hidden || getActiveResultado()) return;
  const targetMs = getDrawTargetDate(state.config?.concurso, state.config);
  const info = computeDrawCountdown(targetMs);
  if (info.status === 'none' || info.status === 'started') return;

  countdownTimerId = window.setTimeout(() => {
    refreshCountdownUI();
    scheduleCountdownTick();
  }, info.tickMs);
}

function bootstrap() {
  initPWA(showToast);
  bindGlobalEvents();
  initCartela({
    onToast: showToast,
    onConfirmDuplicate: (duplicateMatch, sorted) =>
      openConfirmDialog({
        title: 'Jogo repetido detectado',
        message: `A combinação (${sorted.map(formatDezena).join(' - ')}) já foi registrada por ${
          duplicateMatch.userName || 'outro participante'
        }. Deseja registrar mesmo assim?`,
        confirmLabel: 'Registrar mesmo assim'
      })
  });
  initJogos(showToast);
  initClaimProfile({
    onToast: showToast,
    onConfirmClaim: (profile) =>
      openConfirmDialog({
        title: `Vincular jogos de ${profile.userName}`,
        message: profile.isSuggested
          ? `Confirmar que os ${pluralize(profile.count, 'jogo')} registrados como ${profile.userName} pertencem à sua conta Google (${
              state.user?.email || ''
            })?`
          : `Atenção: o nome da sua conta Google (${
              state.user?.displayName || state.user?.email || ''
            }) não coincide automaticamente com ${profile.userName}. Confirme apenas se esses ${pluralize(
              profile.count,
              'jogo'
            )} forem realmente seus.`,
        confirmLabel: 'Sim, vincular à minha conta',
        danger: !profile.isSuggested
      })
  });
  initResultadosPage(showToast);
  initAdmin({
    onToast: showToast,
    onConfirmToggleAberto: (nextAberto) =>
      openConfirmDialog({
        title: nextAberto ? 'Reabrir apostas?' : 'Fechar apostas agora?',
        message: nextAberto
          ? 'Participantes voltarão a poder criar e excluir jogos não pagos.'
          : 'Não será possível apostar ou excluir jogos depois de fechar o bolão.',
        confirmLabel: nextAberto ? 'Reabrir apostas' : 'Fechar apostas',
        danger: !nextAberto
      }),
    onConfirmBatchPay: (participant) =>
      openConfirmDialog({
        title: `Confirmar pagamentos de ${participant.userName}`,
        message: `Confirmar pagamento de ${pluralize(participant.pendentesCount, 'jogo')} (${formatCurrencyBRL(
          participant.valorPendente
        )})?`,
        confirmLabel: `Confirmar ${pluralize(participant.pendentesCount, 'jogo')}`
      })
  });
  initPdfImport({
    onToast: showToast,
    onConfirmReplace: ({ existingCount, newCount }) =>
      openConfirmDialog({
        title: 'Substituir todos os jogos anteriores?',
        message: `Isso vai apagar permanentemente ${pluralize(
          existingCount,
          'jogo'
        )} atual(is) do banco e gravar somente os ${newCount} jogos oficiais pagos deste lote. Deseja continuar?`,
        confirmLabel: `Apagar anteriores e gravar ${newCount} jogos`,
        danger: true
      })
  });
  initPrintMode();

  subscribeState(renderShell);
  initAuthObserver((message) => showToast(message, 'error'));
}

bootstrap();
