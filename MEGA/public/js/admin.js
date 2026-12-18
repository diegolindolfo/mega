/**
 * Admin Dashboard: live financial KPIs, participant payment ledger,
 * bolão configuration (RF-02), and draw results lookup (RF-05, RN-04).
 */
import {
  doc,
  setDoc,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db, ADMIN_EMAILS, PARTICIPANTES_CONFIRMADOS } from './firebase-config.js';
import { setActiveView, setIncludeLegacyJogos, state } from './store.js';
import { fetchResultadoEmCascata, parseDezenasArray } from './resultados.js';
import {
  clearChildren,
  computeParticipationRoster,
  copyToClipboard,
  createEl,
  formatCurrencyBRL,
  formatDezena,
  getInitials,
  pluralize,
  sanitizePhotoUrl,
  summarizeDashboard
} from './utils.js';

let isSavingConfig = false;
let isFetchingResult = false;
let formHydrated = false;
let configFormDirty = false;
let lastAdminUid = null;
let dashFilter = 'todos'; // 'todos' | 'pendentes' | 'pagos'
let dashQuery = '';
let adminCallbacks = {
  onToast: null,
  onConfirmToggleAberto: null,
  onConfirmBatchPay: null
};

function buildCleanConfigPayload(overrides = {}) {
  const base = state.config || {};
  const payload = {
    titulo: String(overrides.titulo ?? base.titulo ?? 'Bolão Mega-Sena').slice(0, 120),
    concurso: Number(overrides.concurso ?? base.concurso ?? 3100),
    aberto: Boolean(overrides.aberto ?? base.aberto ?? true),
    dezenasPorJogo: Number(overrides.dezenasPorJogo ?? base.dezenasPorJogo ?? 6),
    maxJogosPorUsuario: Number(overrides.maxJogosPorUsuario ?? base.maxJogosPorUsuario ?? 10),
    valorCota: Number(overrides.valorCota ?? base.valorCota ?? 5),
    chavePix: String(overrides.chavePix ?? base.chavePix ?? '').slice(0, 140),
    pixTitular: String(overrides.pixTitular ?? base.pixTitular ?? '').slice(0, 120),
    pixBanco: String(overrides.pixBanco ?? base.pixBanco ?? '').slice(0, 100),
    adminEmails: Array.isArray(overrides.adminEmails ?? base.adminEmails)
      ? (overrides.adminEmails ?? base.adminEmails)
      : [],
    resultado: overrides.resultado !== undefined ? overrides.resultado : (base.resultado ?? null),
    updatedAt: serverTimestamp(),
    updatedBy: String(state.user?.email || 'admin').slice(0, 160)
  };
  return payload;
}

async function batchConfirmPaid(pendingIds) {
  const chunkSize = 400;
  for (let i = 0; i < pendingIds.length; i += chunkSize) {
    const batch = writeBatch(db);
    const slice = pendingIds.slice(i, i + chunkSize);
    for (const id of slice) {
      batch.update(doc(db, 'jogos', id), {
        pago: true,
        updatedAt: serverTimestamp()
      });
    }
    await batch.commit();
  }
}

/**
 * Initializes Admin dashboard controls, form, and result lookup listeners.
 */
export function initAdmin({ onToast, onConfirmToggleAberto, onConfirmBatchPay }) {
  adminCallbacks = { onToast, onConfirmToggleAberto, onConfirmBatchPay };
  const form = document.getElementById('admin-config-form');
  const btnToggleAberto = document.getElementById('btn-toggle-aberto');
  const btnGoPrint = document.getElementById('btn-dash-go-print');
  const btnBuscarResultado = document.getElementById('btn-buscar-resultado');
  const btnAbrirManual = document.getElementById('btn-abrir-resultado-manual');
  const btnLimparResultado = document.getElementById('btn-limpar-resultado');
  const manualForm = document.getElementById('manual-resultado-form');
  const manualModal = document.getElementById('manual-resultado-modal');
  const btnCancelarManual = document.getElementById('btn-cancelar-manual');
  const dashFilterGroup = document.getElementById('dash-filter-group');
  const dashSearchInput = document.getElementById('dash-search');
  const addAdminForm = document.getElementById('admin-add-email-form');

  addAdminForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.isRootAdmin || isSavingConfig) return;
    const input = document.getElementById('cfg-new-admin-email');
    const email = String(input?.value || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      onToast('Informe um e-mail Google válido.', 'warning');
      return;
    }
    if (ADMIN_EMAILS.includes(email)) {
      onToast('Este e-mail já é administrador principal.', 'info');
      return;
    }
    const current = Array.isArray(state.config.adminEmails)
      ? state.config.adminEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean)
      : [];
    if (current.includes(email)) {
      onToast('Este e-mail já possui permissão de administrador.', 'info');
      return;
    }
    if (current.length >= 20) {
      onToast('Limite máximo de 20 administradores adicionais atingido.', 'warning');
      return;
    }

    isSavingConfig = true;
    renderAdmin(false, onToast);
    try {
      await setDoc(
        doc(db, 'config', 'bolaoAtual'),
        buildCleanConfigPayload({ adminEmails: [...current, email] }),
        { merge: true }
      );
      if (input) input.value = '';
      onToast(`Administrador ${email} adicionado!`, 'success');
    } catch {
      onToast('Erro ao adicionar administrador.', 'error');
    } finally {
      isSavingConfig = false;
      renderAdmin(false, onToast);
    }
  });

  dashFilterGroup?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-dfilter]');
    if (!btn) return;
    dashFilter = btn.dataset.dfilter;
    renderDashboardLedger(onToast);
  });

  dashSearchInput?.addEventListener('input', (event) => {
    dashQuery = event.target.value.trim().toLowerCase();
    renderDashboardLedger(onToast);
  });

  btnGoPrint?.addEventListener('click', () => {
    setActiveView('print');
  });

  document.getElementById('btn-copy-missing-roster')?.addEventListener('click', async () => {
    const roster = computeParticipationRoster(state.jogos, PARTICIPANTES_CONFIRMADOS);
    const missing = roster.items.filter((i) => !i.hasBet).map((i) => i.name);
    if (missing.length === 0) {
      onToast(`Todos os ${PARTICIPANTES_CONFIRMADOS.length} participantes já apostaram!`, 'success');
      return;
    }
    const ok = await copyToClipboard(`Faltam apostar (${missing.length}): ${missing.join(', ')}`);
    onToast(ok ? 'Lista copiada!' : 'Não foi possível copiar.', ok ? 'success' : 'warning');
  });

  document.getElementById('btn-toggle-legacy-jogos')?.addEventListener('click', () => {
    setIncludeLegacyJogos(!state.includeLegacyJogos);
  });

  const markConfigDirty = () => {
    configFormDirty = true;
    document.getElementById('cfg-unsaved-bar')?.classList.remove('hidden');
  };
  form?.addEventListener('input', markConfigDirty);
  form?.addEventListener('change', markConfigDirty);

  document.getElementById('btn-descartar-config')?.addEventListener('click', () => {
    configFormDirty = false;
    renderAdmin(true, onToast);
    onToast('Alterações não salvas descartadas.', 'info');
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.isAdmin || isSavingConfig) return;

    const titulo = document.getElementById('cfg-titulo').value.trim();
    const concurso = Number(document.getElementById('cfg-concurso').value);
    const dezenasPorJogo = Number(document.getElementById('cfg-dezenas').value);
    const maxJogosPorUsuario = Number(document.getElementById('cfg-max-jogos').value);
    const valorCota = Number(document.getElementById('cfg-valor-cota').value);
    const chavePix = document.getElementById('cfg-chave-pix').value.trim();
    const pixTitular = document.getElementById('cfg-pix-titular').value.trim();
    const pixBanco = document.getElementById('cfg-pix-banco').value.trim();
    const aberto = document.getElementById('cfg-aberto').checked;

    if (!titulo || !Number.isInteger(concurso) || concurso < 1 || concurso > 999999) {
      onToast('Informe título e número de concurso válidos (1 a 999999).', 'warning');
      return;
    }
    if (!Number.isInteger(dezenasPorJogo) || dezenasPorJogo < 6 || dezenasPorJogo > 20) {
      onToast('Dezenas por jogo deve estar entre 6 e 20.', 'warning');
      return;
    }
    if (!Number.isInteger(maxJogosPorUsuario) || maxJogosPorUsuario < 1 || maxJogosPorUsuario > 100) {
      onToast('Limite de jogos por participante deve estar entre 1 e 100.', 'warning');
      return;
    }
    if (!Number.isFinite(valorCota) || valorCota < 0 || valorCota > 1000000) {
      onToast('Informe um valor de cota válido (0 a 1.000.000).', 'warning');
      return;
    }

    const currentResultado =
      state.config.resultado && Number(state.config.resultado.concurso) === concurso
        ? state.config.resultado
        : null;

    isSavingConfig = true;
    renderAdmin(false, onToast);

    try {
      await setDoc(
        doc(db, 'config', 'bolaoAtual'),
        buildCleanConfigPayload({
          titulo,
          concurso,
          aberto,
          dezenasPorJogo,
          maxJogosPorUsuario,
          valorCota,
          chavePix,
          pixTitular,
          pixBanco,
          resultado: currentResultado
        })
      );
      configFormDirty = false;
      onToast('Configurações do bolão salvas!', 'success');
    } catch {
      onToast('Erro ao salvar configurações no Firestore.', 'error');
    } finally {
      isSavingConfig = false;
      renderAdmin(false, onToast);
    }
  });

  btnToggleAberto?.addEventListener('click', async () => {
    if (!state.isAdmin || isSavingConfig) return;
    const nextAberto = !state.config.aberto;
    if (adminCallbacks.onConfirmToggleAberto) {
      const ok = await adminCallbacks.onConfirmToggleAberto(nextAberto);
      if (!ok) return;
    }
    isSavingConfig = true;
    renderAdmin(false, onToast);
    try {
      await setDoc(
        doc(db, 'config', 'bolaoAtual'),
        buildCleanConfigPayload({ aberto: nextAberto }),
        { merge: true }
      );
      onToast(nextAberto ? 'Bolão reaberto para apostas.' : 'Bolão fechado para novas apostas.', 'success');
    } catch {
      onToast('Não foi possível alterar o status do bolão.', 'error');
    } finally {
      isSavingConfig = false;
      renderAdmin(false, onToast);
    }
  });

  btnBuscarResultado?.addEventListener('click', async () => {
    if (!state.isAdmin || isFetchingResult) return;
    const statusEl = document.getElementById('resultado-lookup-status');
    isFetchingResult = true;
    renderAdmin(false, onToast);

    try {
      const resultado = await fetchResultadoEmCascata(state.config.concurso, (sourceName) => {
        if (statusEl) {
          statusEl.textContent = `Consultando ${sourceName} para o concurso ${state.config.concurso}...`;
          statusEl.classList.remove('hidden');
        }
      });

      await saveResultado(resultado);
      if (statusEl) {
        statusEl.textContent = `Resultado do concurso ${resultado.concurso} salvo via ${resultado.fonte}.`;
        statusEl.classList.remove('hidden');
      }
      onToast(`Resultado do concurso ${resultado.concurso} atualizado!`, 'success');
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err?.message || 'Falha na busca automática.';
        statusEl.classList.remove('hidden');
      }
      onToast('Não foi possível buscar automaticamente. Você pode lançar manualmente.', 'warning');
    } finally {
      isFetchingResult = false;
      renderAdmin(false, onToast);
    }
  });

  btnAbrirManual?.addEventListener('click', () => {
    const concursoLabel = document.getElementById('manual-concurso-label');
    if (concursoLabel) {
      concursoLabel.textContent = String(state.config.concurso);
    }
    const existing =
      state.config.resultado && Number(state.config.resultado.concurso) === Number(state.config.concurso)
        ? state.config.resultado
        : null;
    for (let i = 1; i <= 6; i += 1) {
      const input = document.getElementById(`manual-d${i}`);
      if (input) input.value = existing ? formatDezena(existing.dezenas[i - 1]) : '';
    }
    const dateInput = document.getElementById('manual-data');
    if (dateInput) {
      dateInput.value = existing?.data || new Date().toLocaleDateString('pt-BR');
    }
    manualModal?.classList.remove('hidden');
    document.getElementById('manual-d1')?.focus();
  });

  const closeManualModal = () => {
    manualModal?.classList.add('hidden');
  };

  btnCancelarManual?.addEventListener('click', closeManualModal);
  manualModal?.addEventListener('click', (event) => {
    if (event.target === manualModal) closeManualModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && manualModal && !manualModal.classList.contains('hidden')) {
      closeManualModal();
    }
  });

  manualForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.isAdmin) return;

    const raw = [];
    for (let i = 1; i <= 6; i += 1) {
      raw.push(document.getElementById(`manual-d${i}`)?.value);
    }
    const dezenas = parseDezenasArray(raw);
    if (!dezenas) {
      onToast('Informe 6 dezenas únicas entre 01 e 60.', 'error');
      return;
    }

    const data = document.getElementById('manual-data')?.value.trim() || new Date().toLocaleDateString('pt-BR');
    try {
      await saveResultado({
        concurso: Number(state.config.concurso),
        dezenas,
        data: data.slice(0, 50),
        fonte: 'Lançamento manual (Admin)'
      });
      manualModal?.classList.add('hidden');
      onToast('Resultado manual publicado para todo o grupo!', 'success');
    } catch {
      onToast('Erro ao salvar resultado manual.', 'error');
    }
  });

  btnLimparResultado?.addEventListener('click', async () => {
    if (!state.isAdmin) return;
    try {
      await saveResultado(null);
      const statusEl = document.getElementById('resultado-lookup-status');
      if (statusEl) statusEl.classList.add('hidden');
      onToast('Resultado removido do concurso atual.', 'success');
    } catch {
      onToast('Erro ao limpar resultado.', 'error');
    }
  });
}

async function saveResultado(resultado) {
  await setDoc(
    doc(db, 'config', 'bolaoAtual'),
    buildCleanConfigPayload({ resultado }),
    { merge: true }
  );
}

/**
 * Renders Admin Dashboard KPIs, participant payment ledger, and config form.
 */
export function renderAdmin(forceSync = false, onToast) {
  if (!state.isAdmin) return;

  const currentUid = state.user?.uid || null;
  if (currentUid !== lastAdminUid) {
    formHydrated = false;
    configFormDirty = false;
    lastAdminUid = currentUid;
  }

  renderDashboardKpis();
  renderContestLegacyNotice();
  renderDashboardLedger(onToast);
  renderParticipationRoster();
  renderAdminsManager(onToast);

  const form = document.getElementById('admin-config-form');
  if (!form) return;

  if (!formHydrated || forceSync || !configFormDirty) {
    document.getElementById('cfg-titulo').value = state.config.titulo || '';
    document.getElementById('cfg-concurso').value = state.config.concurso ?? 3100;
    document.getElementById('cfg-dezenas').value = state.config.dezenasPorJogo ?? 6;
    document.getElementById('cfg-max-jogos').value = state.config.maxJogosPorUsuario ?? 10;
    document.getElementById('cfg-valor-cota').value = state.config.valorCota ?? 5;
    document.getElementById('cfg-chave-pix').value = state.config.chavePix || '';
    document.getElementById('cfg-pix-titular').value = state.config.pixTitular || '';
    document.getElementById('cfg-pix-banco').value = state.config.pixBanco || '';
    document.getElementById('cfg-aberto').checked = Boolean(state.config.aberto);
    formHydrated = true;
    configFormDirty = false;
  }

  document.getElementById('cfg-unsaved-bar')?.classList.toggle('hidden', !configFormDirty);

  const btnSave = document.getElementById('btn-salvar-config');
  if (btnSave) {
    btnSave.disabled = isSavingConfig;
    btnSave.textContent = isSavingConfig ? 'Salvando...' : 'Salvar configurações';
  }

  const btnToggle = document.getElementById('btn-toggle-aberto');
  if (btnToggle) {
    btnToggle.disabled = isSavingConfig;
    const isOpen = Boolean(state.config.aberto);
    btnToggle.textContent = isOpen ? 'Fechar apostas agora' : 'Reabrir apostas agora';
    btnToggle.className = isOpen
      ? 'btn-transition touch-target px-4 py-2.5 rounded-lg border border-red-300 bg-red-50 text-red-800 hover:bg-red-100 font-semibold type-sm cursor-pointer'
      : 'btn-transition touch-target px-4 py-2.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 font-semibold type-sm cursor-pointer';
  }

  const btnBuscar = document.getElementById('btn-buscar-resultado');
  if (btnBuscar) {
    btnBuscar.disabled = isFetchingResult;
    btnBuscar.textContent = isFetchingResult
      ? `Buscando concurso ${state.config.concurso}...`
      : `Buscar concurso ${state.config.concurso}`;
  }

  const btnLimpar = document.getElementById('btn-limpar-resultado');
  if (btnLimpar) {
    const hasMatchingResult =
      state.config.resultado &&
      Number(state.config.resultado.concurso) === Number(state.config.concurso);
    btnLimpar.classList.toggle('hidden', !hasMatchingResult);
  }
}

function renderDashboardKpis() {
  const dash = summarizeDashboard(state.jogos, state.config.valorCota);

  const arrecadadoEl = document.getElementById('dash-kpi-arrecadado');
  const arrecadadoSubEl = document.getElementById('dash-kpi-arrecadado-sub');
  const pendenteEl = document.getElementById('dash-kpi-pendente');
  const pendenteSubEl = document.getElementById('dash-kpi-pendente-sub');
  const participantesEl = document.getElementById('dash-kpi-participantes');
  const repetidosEl = document.getElementById('dash-kpi-repetidos');

  if (arrecadadoEl) arrecadadoEl.textContent = formatCurrencyBRL(dash.valorArrecadado);
  if (arrecadadoSubEl) {
    arrecadadoSubEl.textContent = `${dash.pagosCount} de ${pluralize(dash.totalJogos, 'jogo')} pagos`;
  }
  if (pendenteEl) pendenteEl.textContent = formatCurrencyBRL(dash.valorPendente);
  if (pendenteSubEl) {
    pendenteSubEl.textContent = `${pluralize(dash.pendentesCount, 'jogo')} aguardando Pix`;
  }
  if (participantesEl) participantesEl.textContent = String(dash.participantesCount);
  if (repetidosEl) {
    repetidosEl.textContent =
      dash.repetidosCount > 0
        ? `${pluralize(dash.repetidosCount, 'jogo')} com dezenas repetidas`
        : 'Nenhuma combinação repetida';
  }
}

function renderContestLegacyNotice() {
  const wrap = document.getElementById('dash-legacy-notice');
  const textEl = document.getElementById('dash-legacy-notice-text');
  const btn = document.getElementById('btn-toggle-legacy-jogos');
  if (!wrap || !textEl || !btn) return;

  const hasLegacyControl = state.legacyHiddenCount > 0 || state.includeLegacyJogos;
  const hasOtherTagged = state.otherContestCount > state.legacyHiddenCount;

  if (!hasLegacyControl && !hasOtherTagged) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  if (state.includeLegacyJogos) {
    textEl.textContent = `Exibindo também jogos legados sem marcação de concurso junto ao concurso ${state.config.concurso}.`;
    btn.textContent = 'Ocultar jogos legados';
    btn.classList.remove('hidden');
  } else if (state.legacyHiddenCount > 0) {
    const verb = state.legacyHiddenCount === 1 ? 'está oculto' : 'estão ocultos';
    textEl.textContent = `${pluralize(state.legacyHiddenCount, 'jogo')} de concurso anterior (sem etiqueta) ${verb} no concurso ${state.config.concurso}.`;
    btn.textContent = 'Mostrar jogos legados';
    btn.classList.remove('hidden');
  } else {
    const verb =
      state.otherContestCount === 1
        ? 'está arquivado e oculto'
        : 'estão arquivados e ocultos';
    textEl.textContent = `${pluralize(state.otherContestCount, 'jogo')} de outros concursos ${verb} do concurso ${state.config.concurso}.`;
    btn.classList.add('hidden');
  }
}

function renderDashboardLedger(onToast) {
  const listEl = document.getElementById('dash-ledger-list');
  const emptyEl = document.getElementById('dash-ledger-empty');
  const filterGroup = document.getElementById('dash-filter-group');

  if (filterGroup) {
    filterGroup.querySelectorAll('button[data-dfilter]').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.dfilter === dashFilter ? 'true' : 'false');
    });
  }

  if (!listEl || !emptyEl) return;

  const dash = summarizeDashboard(state.jogos, state.config.valorCota);
  const filtered = dash.participantes.filter((p) => {
    if (dashFilter === 'pendentes' && p.pendentesCount === 0) return false;
    if (dashFilter === 'pagos' && p.pendentesCount > 0) return false;
    if (dashQuery) {
      const hay = `${p.userName} ${p.userEmail}`.toLowerCase();
      if (!hay.includes(dashQuery)) return false;
    }
    return true;
  });

  clearChildren(listEl);

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    emptyEl.textContent =
      dash.participantes.length === 0
        ? 'Nenhum participante registrou jogos ainda.'
        : 'Nenhum participante corresponde ao filtro atual.';
    return;
  }

  emptyEl.classList.add('hidden');

  for (const p of filtered) {
    const safePhoto = sanitizePhotoUrl(p.userPhoto);
    const avatar = safePhoto
      ? createEl('img', {
          className: 'w-9 h-9 rounded-full object-cover border border-[var(--border-subtle)] shrink-0',
          attrs: { src: safePhoto, alt: p.userName, referrerpolicy: 'no-referrer' }
        })
      : createEl('div', {
          className:
            'w-9 h-9 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-bold type-sm flex items-center justify-center border border-[var(--border-subtle)] shrink-0',
          text: getInitials(p.userName)
        });

    const userMeta = createEl('div', {
      className: 'min-w-0',
      children: [
        createEl('p', {
          className: 'font-semibold text-[var(--text-primary)] truncate',
          text: p.userName
        }),
        createEl('p', {
          className: 'type-sm text-[var(--text-muted)] truncate',
          text: p.userEmail || pluralize(p.totalJogos, 'jogo')
        })
      ]
    });

    const countsSummary = createEl('div', {
      className: 'text-left sm:text-right tabular-nums',
      children: [
        createEl('p', {
          className: 'type-sm font-semibold text-[var(--text-primary)]',
          text: `${p.pagosCount}/${p.totalJogos} pagos`
        }),
        createEl('p', {
          className: `type-sm ${p.pendentesCount > 0 ? 'text-amber-900 font-semibold' : 'text-emerald-800'}`,
          text:
            p.pendentesCount > 0
              ? `Falta ${formatCurrencyBRL(p.valorPendente)}`
              : `Quitado (${formatCurrencyBRL(p.valorPago)})`
        })
      ]
    });

    const actionEl =
      p.pendentesCount > 0
        ? createEl('button', {
            type: 'button',
            className:
              'btn-transition touch-target px-4 py-2 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white font-semibold type-sm cursor-pointer shrink-0',
            text: `Confirmar ${pluralize(p.pendentesCount, 'jogo')}`,
            onClick: async (e) => {
              const btn = e.currentTarget;
              if (adminCallbacks.onConfirmBatchPay) {
                const ok = await adminCallbacks.onConfirmBatchPay(p);
                if (!ok) return;
              }
              btn.disabled = true;
              btn.textContent = 'Confirmando...';
              try {
                await batchConfirmPaid(p.pendingIds);
                if (onToast) {
                  onToast(`Pagamentos de ${p.userName} confirmados!`, 'success');
                }
              } catch {
                if (onToast) onToast('Erro ao confirmar pagamentos em lote.', 'error');
                btn.disabled = false;
                btn.textContent = `Confirmar ${pluralize(p.pendentesCount, 'jogo')}`;
              }
            }
          })
        : createEl('span', {
            className: 'type-sm font-semibold text-emerald-800 px-3 py-2 rounded-md bg-emerald-50 border border-emerald-200 shrink-0',
            text: 'Em dia'
          });

    const row = createEl('div', {
      className:
        'flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-b border-[var(--border-subtle)] last:border-b-0',
      children: [
        createEl('div', {
          className: 'flex items-center gap-3 min-w-0',
          children: [avatar, userMeta]
        }),
        createEl('div', {
          className: 'flex items-center justify-between sm:justify-end gap-4',
          children: [countsSummary, actionEl]
        })
      ]
    });

    listEl.appendChild(row);
  }
}

function renderParticipationRoster() {
  const summaryEl = document.getElementById('dash-roster-summary');
  const listEl = document.getElementById('dash-roster-list');
  const btnCopy = document.getElementById('btn-copy-missing-roster');
  if (!listEl || !summaryEl) return;

  const roster = computeParticipationRoster(state.jogos, PARTICIPANTES_CONFIRMADOS);
  const faltamLabel = roster.faltamCount === 1 ? '1 falta' : `${roster.faltamCount} faltam`;
  summaryEl.textContent = `${roster.jaApostaramCount} de ${roster.totalConfirmados} já apostaram · ${faltamLabel}`;

  if (btnCopy) {
    btnCopy.classList.toggle('hidden', roster.faltamCount === 0);
  }

  clearChildren(listEl);
  for (const item of roster.items) {
    const label = item.hasBet ? `${item.name} (${item.betCount})` : item.name;
    listEl.appendChild(
      createEl('span', {
        className: item.hasBet
          ? 'inline-flex items-center px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 type-sm font-semibold tabular-nums'
          : 'inline-flex items-center px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-page)] text-[var(--text-muted)] type-sm',
        text: label
      })
    );
  }
}

function renderAdminsManager(onToast) {
  const card = document.getElementById('admin-team-card');
  const listEl = document.getElementById('admin-team-list');
  const formEl = document.getElementById('admin-add-email-form');
  const noteEl = document.getElementById('admin-team-note');
  if (!card || !listEl) return;

  card.classList.remove('hidden');
  if (formEl) formEl.classList.toggle('hidden', !state.isRootAdmin);
  if (noteEl) {
    noteEl.textContent = state.isRootAdmin
      ? 'Você pode autorizar outros e-mails Google para gerenciar pagamentos, resultados e configurações.'
      : 'Somente o administrador principal pode adicionar ou remover administradores.';
  }

  clearChildren(listEl);

  for (const rootEmail of ADMIN_EMAILS) {
    listEl.appendChild(
      createEl('div', {
        className: 'flex items-center justify-between gap-2 py-2 border-b border-[var(--border-subtle)] last:border-b-0',
        children: [
          createEl('span', { className: 'type-sm font-semibold text-[var(--text-primary)] truncate', text: rootEmail }),
          createEl('span', {
            className: 'type-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md shrink-0',
            text: 'Principal'
          })
        ]
      })
    );
  }

  const extras = Array.isArray(state.config.adminEmails) ? state.config.adminEmails : [];
  for (const email of extras) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) continue;
    const rowChildren = [
      createEl('span', { className: 'type-sm text-[var(--text-primary)] truncate', text: cleanEmail })
    ];
    if (state.isRootAdmin) {
      rowChildren.push(
        createEl('button', {
          type: 'button',
          className: 'type-sm font-semibold text-red-700 hover:underline cursor-pointer shrink-0',
          text: 'Remover',
          onClick: async () => {
            if (isSavingConfig) return;
            isSavingConfig = true;
            try {
              const next = extras.filter((e) => String(e).trim().toLowerCase() !== cleanEmail);
              await setDoc(
                doc(db, 'config', 'bolaoAtual'),
                buildCleanConfigPayload({ adminEmails: next }),
                { merge: true }
              );
              if (onToast) onToast(`Administrador ${cleanEmail} removido.`, 'success');
            } catch {
              if (onToast) onToast('Erro ao remover administrador.', 'error');
            } finally {
              isSavingConfig = false;
              renderAdmin(false, onToast);
            }
          }
        })
      );
    }
    listEl.appendChild(
      createEl('div', {
        className: 'flex items-center justify-between gap-2 py-2 border-b border-[var(--border-subtle)] last:border-b-0',
        children: rowChildren
      })
    );
  }
}
