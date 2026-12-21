/**
 * Real-time games list grouped by person, filtering, hit checking, and Admin/owner actions (RF-04, RF-05).
 */
import {
  doc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db } from './firebase-config.js';
import {
  getEffectiveViewerUid,
  setFilter,
  setJogosSearchQuery,
  setSelectedParticipantUid,
  state
} from './store.js';
import {
  buildChaveUnica,
  clearChildren,
  countHits,
  createEl,
  formatDezena,
  getInitials,
  getPrizeInfo,
  groupJogosByPerson,
  matchesDezenasFilter,
  matchesParticipantSearch,
  parseDezenasInput,
  pluralize,
  sanitizePhotoUrl
} from './utils.js';

const manualToggleMap = new Map();
let expandAllOverride = null; // null | true | false
let lastNameOptionsSig = '';
let editingJogo = null;
let isSavingEdit = false;

/**
 * Initializes filter controls, quick participant finder, and Admin edit modal.
 */
export function initJogos(onToast) {
  const filterGroup = document.getElementById('jogos-filter-group');
  filterGroup?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    setFilter(btn.dataset.filter);
    if (btn.dataset.filter === 'meus' && !getEffectiveViewerUid()) {
      document.getElementById('jogos-my-name-select')?.focus();
    }
  });

  const nameSelect = document.getElementById('jogos-my-name-select');
  nameSelect?.addEventListener('change', () => {
    const nextUid = nameSelect.value;
    if (nextUid) {
      manualToggleMap.set(nextUid, true);
      if (state.jogosSearchQuery) {
        const searchInput = document.getElementById('jogos-search-input');
        if (searchInput) searchInput.value = '';
        state.jogosSearchQuery = '';
      }
    }
    setSelectedParticipantUid(nextUid);
  });

  const searchInput = document.getElementById('jogos-search-input');
  searchInput?.addEventListener('input', () => {
    setJogosSearchQuery(searchInput.value);
  });

  const btnClearSearch = document.getElementById('btn-jogos-search-clear');
  btnClearSearch?.addEventListener('click', () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    setJogosSearchQuery('');
  });

  const dezenasInput = document.getElementById('jogos-dezenas-input');
  dezenasInput?.addEventListener('input', () => {
    setJogosSearchQuery(dezenasInput.value);
  });

  const btnClearDezenas = document.getElementById('btn-jogos-dezenas-clear');
  const clearDezenasFilter = () => {
    if (dezenasInput) {
      dezenasInput.value = '';
      dezenasInput.focus();
    }
    setJogosSearchQuery('');
  };
  btnClearDezenas?.addEventListener('click', clearDezenasFilter);

  const btnEmptyClear = document.getElementById('btn-jogos-empty-clear');
  btnEmptyClear?.addEventListener('click', clearDezenasFilter);

  const btnToggleAll = document.getElementById('btn-jogos-toggle-all');
  btnToggleAll?.addEventListener('click', () => {
    const currentlyAllExpanded = btnToggleAll.dataset.allExpanded === 'true';
    expandAllOverride = !currentlyAllExpanded;
    manualToggleMap.clear();
    renderJogosList({ onToast });
  });

  const modal = document.getElementById('edit-jogo-modal');
  const form = document.getElementById('edit-jogo-form');
  const btnCancel = document.getElementById('btn-cancelar-edit-jogo');

  const closeEditModal = () => {
    editingJogo = null;
    modal?.classList.add('hidden');
  };

  btnCancel?.addEventListener('click', closeEditModal);
  modal?.addEventListener('click', (event) => {
    if (event.target === modal) closeEditModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
      closeEditModal();
    }
  });

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.isAdmin || !editingJogo || isSavingEdit) return;

    const nomeInput = document.getElementById('edit-jogo-nome');
    const celulaInput = document.getElementById('edit-jogo-celula');
    const dezenasInput = document.getElementById('edit-jogo-dezenas');
    const pagoCheckbox = document.getElementById('edit-jogo-pago');
    const btnSave = document.getElementById('btn-salvar-edit-jogo');

    const userName = String(nomeInput?.value || '').trim();
    const celula = String(celulaInput?.value || '').trim();
    const expectedCount = Number(state.config.dezenasPorJogo) || 6;
    const parsed = parseDezenasInput(dezenasInput?.value || '', expectedCount);

    if (!userName) {
      onToast?.('Informe o nome do participante.', 'warning');
      return;
    }
    if (!parsed.valid) {
      onToast?.(parsed.reason, 'warning');
      return;
    }

    isSavingEdit = true;
    if (btnSave) {
      btnSave.disabled = true;
      btnSave.textContent = 'Salvando...';
    }

    try {
      await updateDoc(doc(db, 'jogos', editingJogo.id), {
        userName: userName.slice(0, 120),
        celula: celula.slice(0, 60),
        dezenas: parsed.dezenas,
        chaveUnica: buildChaveUnica(parsed.dezenas),
        pago: Boolean(pagoCheckbox?.checked),
        updatedAt: serverTimestamp()
      });
      modal?.classList.add('hidden');
      editingJogo = null;
      onToast?.('Aposta atualizada!', 'success');
    } catch (err) {
      const msg =
        err?.code === 'permission-denied'
          ? 'Permissão negada ao atualizar aposta.'
          : 'Erro ao salvar alterações.';
      onToast?.(msg, 'error');
    } finally {
      isSavingEdit = false;
      if (btnSave) {
        btnSave.disabled = false;
        btnSave.textContent = 'Salvar alterações';
      }
    }
  });
}

function openEditJogoModal(jogo) {
  if (!state.isAdmin) return;
  editingJogo = jogo;
  const modal = document.getElementById('edit-jogo-modal');
  const nomeInput = document.getElementById('edit-jogo-nome');
  const celulaInput = document.getElementById('edit-jogo-celula');
  const dezenasInput = document.getElementById('edit-jogo-dezenas');
  const pagoCheckbox = document.getElementById('edit-jogo-pago');

  if (nomeInput) nomeInput.value = jogo.userName || '';
  if (celulaInput) celulaInput.value = jogo.celula || '';
  if (dezenasInput) dezenasInput.value = (jogo.dezenas || []).map(formatDezena).join(' ');
  if (pagoCheckbox) pagoCheckbox.checked = Boolean(jogo.pago);

  modal?.classList.remove('hidden');
  nomeInput?.focus();
}

/**
 * Returns active official draw result only if it matches the configured contest (RN-04).
 * @returns {object|null}
 */
export function getActiveResultado() {
  const res = state.config?.resultado;
  if (!res || !Array.isArray(res.dezenas) || res.dezenas.length !== 6) return null;
  if (Number(res.concurso) !== Number(state.config?.concurso)) return null;
  return res;
}

let lastHandlers = {};

/**
 * Renders official draw banner, counters, quick finder, filter tabs, and person-grouped game cards.
 */
export function renderJogos(handlers = {}) {
  lastHandlers = handlers;
  renderResultadoBanner();
  renderQuickFinder();
  renderStatsAndFilters();
  renderJogosList(handlers);
}

function renderResultadoBanner() {
  const banner = document.getElementById('resultado-banner');
  const ballsEl = document.getElementById('resultado-balls');
  const metaEl = document.getElementById('resultado-meta');
  if (!banner || !ballsEl || !metaEl) return;

  const resultado = getActiveResultado();
  // For participants, drawn balls are rendered cleanly inside #participant-hero to avoid duplicate banners
  if (!resultado || !state.isAdmin) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');
  clearChildren(ballsEl);
  for (const num of resultado.dezenas) {
    ballsEl.appendChild(
      createEl('span', {
        className: 'dezena-pill dezena-pill--official',
        text: formatDezena(num)
      })
    );
  }
  metaEl.textContent = `Concurso ${resultado.concurso} · ${resultado.data} · Fonte: ${resultado.fonte}`;
}

function renderQuickFinder() {
  const numbersFinder = document.getElementById('jogos-numbers-finder');
  const adminHeader = document.getElementById('jogos-admin-header');
  const adminQuickFind = document.getElementById('jogos-quick-find');
  const dezenasInput = document.getElementById('jogos-dezenas-input');
  const btnClearDezenas = document.getElementById('btn-jogos-dezenas-clear');
  const nameSelect = document.getElementById('jogos-my-name-select');
  const searchInput = document.getElementById('jogos-search-input');
  const btnClearSearch = document.getElementById('btn-jogos-search-clear');

  numbersFinder?.classList.toggle('hidden', state.isAdmin);
  adminHeader?.classList.toggle('hidden', !state.isAdmin);
  adminQuickFind?.classList.toggle('hidden', !state.isAdmin);

  if (dezenasInput && dezenasInput.value !== state.jogosSearchQuery) {
    dezenasInput.value = state.jogosSearchQuery;
  }
  if (btnClearDezenas) {
    btnClearDezenas.classList.toggle('hidden', !state.jogosSearchQuery.trim());
  }

  // Regular participants never see participant names anywhere in the DOM
  if (!state.isAdmin) {
    if (nameSelect && lastNameOptionsSig !== '') {
      lastNameOptionsSig = '';
      clearChildren(nameSelect);
    }
    return;
  }

  if (searchInput && searchInput.value !== state.jogosSearchQuery) {
    searchInput.value = state.jogosSearchQuery;
  }
  if (btnClearSearch) {
    btnClearSearch.classList.toggle('hidden', !state.jogosSearchQuery.trim());
  }

  if (!nameSelect) return;

  const byUid = new Map();
  for (const jogo of state.jogos) {
    if (!jogo.uid) continue;
    if (!byUid.has(jogo.uid)) {
      byUid.set(jogo.uid, {
        uid: jogo.uid,
        userName: jogo.userName || 'Participante',
        count: 0
      });
    }
    byUid.get(jogo.uid).count += 1;
  }

  const participants = [...byUid.values()].sort((a, b) =>
    a.userName.localeCompare(b.userName, 'pt-BR')
  );
  const sig = participants.map((p) => `${p.uid}:${p.userName}:${p.count}`).join('|');

  if (sig !== lastNameOptionsSig) {
    lastNameOptionsSig = sig;
    clearChildren(nameSelect);
    nameSelect.appendChild(
      createEl('option', {
        text: 'Escolha um nome...',
        attrs: { value: '' }
      })
    );
    for (const p of participants) {
      nameSelect.appendChild(
        createEl('option', {
          text: `${p.userName} (${pluralize(p.count, 'jogo')})`,
          attrs: { value: p.uid }
        })
      );
    }
  }

  const viewerUid = getEffectiveViewerUid();
  if (viewerUid && byUid.has(viewerUid)) {
    nameSelect.value = viewerUid;
  } else {
    nameSelect.value = '';
  }
}

function renderStatsAndFilters() {
  const summaryEl = document.getElementById('jogos-summary-inline');
  const filterGroup = document.getElementById('jogos-filter-group');

  const total = state.jogos.length;
  const pagos = state.jogos.filter((j) => Boolean(j.pago)).length;
  const pendentes = total - pagos;
  const searchQuery = state.jogosSearchQuery.trim();

  if (summaryEl) {
    if (total === 0) {
      summaryEl.textContent = state.loadingData ? 'Carregando jogos...' : 'Nenhum jogo';
    } else if (state.isAdmin) {
      summaryEl.textContent = `${pluralize(total, 'jogo')} · ${pluralize(pagos, 'pago')} · ${pluralize(pendentes, 'pendente')}`;
    } else if (searchQuery) {
      const matchedCount = state.jogos.filter((jogo, idx) =>
        matchesDezenasFilter(jogo.dezenas, searchQuery, Number(jogo.numero) || idx + 1).matched
      ).length;
      summaryEl.textContent = `${pluralize(matchedCount, 'jogo')} de ${total}`;
    } else {
      summaryEl.textContent = `${pluralize(total, 'jogo')} oficiais · somente números`;
    }
  }

  if (filterGroup) {
    filterGroup.classList.toggle('hidden', !state.isAdmin);
    if (!state.isAdmin) return;

    filterGroup.classList.add('grid-cols-4');
    filterGroup.classList.remove('grid-cols-2');

    const buttons = filterGroup.querySelectorAll('button[data-filter]');
    buttons.forEach((btn) => {
      const f = btn.dataset.filter;
      btn.classList.remove('hidden');
      const active = f === state.filter;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
}

function isGroupExpanded(group, totalGroups, hasSearch) {
  if (manualToggleMap.has(group.uid)) {
    return manualToggleMap.get(group.uid);
  }
  if (expandAllOverride !== null) {
    return expandAllOverride;
  }
  if (group.isOwner || hasSearch || state.filter === 'meus' || totalGroups <= 6) {
    return true;
  }
  return false;
}

function renderPublicNumbersOnlyGrid(listEl, emptyEl, btnToggleAll, resultado) {
  if (btnToggleAll) btnToggleAll.classList.add('hidden');
  clearChildren(listEl);

  const searchQuery = state.jogosSearchQuery.trim();
  const numbered = state.jogos.map((jogo, idx) => ({
    ...jogo,
    numero: Number(jogo.numero) || idx + 1
  }));
  let filterNumSet = new Set();
  const filtered = numbered.filter((jogo) => {
    const res = matchesDezenasFilter(jogo.dezenas, searchQuery, jogo.numero);
    if (res.queryNumbers.size > 0 && filterNumSet.size === 0) {
      filterNumSet = res.queryNumbers;
    }
    return res.matched;
  });

  const countEl = document.getElementById('jogos-numbers-count');
  if (countEl) {
    if (state.loadingData && numbered.length === 0) {
      countEl.textContent = '...';
    } else if (searchQuery) {
      countEl.textContent = `${filtered.length} de ${numbered.length}`;
    } else {
      countEl.textContent = pluralize(numbered.length, 'jogo');
    }
  }

  listEl.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3';

  const emptyTextEl = document.getElementById('jogos-empty-text');
  const btnEmptyClear = document.getElementById('btn-jogos-empty-clear');

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    let msg = 'Nenhuma aposta registrada neste bolão ainda.';
    if (state.loadingData) {
      msg = 'Carregando jogos do bolão...';
    } else if (state.jogos.length > 0 && searchQuery) {
      msg = `Nenhum jogo encontrado para "${searchQuery}".`;
    }
    if (emptyTextEl) emptyTextEl.textContent = msg;
    else emptyEl.textContent = msg;
    btnEmptyClear?.classList.toggle('hidden', !searchQuery);
    return;
  }

  emptyEl.classList.add('hidden');
  btnEmptyClear?.classList.add('hidden');

  const hitSet = resultado ? new Set(resultado.dezenas.map(Number)) : null;

  filtered.forEach((jogo) => {
    const hits = resultado ? countHits(jogo.dezenas || [], resultado.dezenas) : null;
    const prize = hits !== null ? getPrizeInfo(hits) : null;

    const headerChildren = [
      createEl('span', {
        className: 'text-xs font-semibold text-[var(--text-muted)] tabular-nums tracking-wide',
        text: `Jogo ${String(jogo.numero).padStart(3, '0')}`
      })
    ];

    if (prize) {
      headerChildren.push(
        createEl('span', {
          className: `text-xs font-bold tabular-nums ${
            hits >= 4 ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
          }`,
          text: prize.label
        })
      );
    }

    const topRow = createEl('div', {
      className: 'flex items-center justify-between gap-2',
      children: headerChildren
    });

    const ballsRow = createEl('div', {
      className: 'grid grid-cols-6 gap-2',
      children: (jogo.dezenas || []).map((n) => {
        const num = Number(n);
        let stateClass = '';
        if (hitSet) {
          stateClass = hitSet.has(num) ? 'dezena-pill--hit' : 'dezena-pill--dim';
        } else if (filterNumSet.has(num)) {
          stateClass = 'dezena-pill--match';
        }
        return createEl('span', {
          className: `dezena-pill dezena-pill--card ${stateClass}`,
          text: formatDezena(num)
        });
      })
    });

    listEl.appendChild(
      createEl('article', {
        className: `border rounded-2xl px-3.5 py-3 sm:p-4 space-y-2.5 ${
          hits !== null && hits >= 4
            ? 'bg-[#F2FAF6] border-emerald-300'
            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
        }`,
        children: [topRow, ballsRow]
      })
    );
  });
}

function renderJogosList(handlers = {}) {
  const { onToast, onConfirmDelete, onConfirmBatchPay } = { ...lastHandlers, ...handlers };
  const listEl = document.getElementById('jogos-list');
  const emptyEl = document.getElementById('jogos-empty');
  const btnToggleAll = document.getElementById('btn-jogos-toggle-all');
  if (!listEl || !emptyEl) return;

  const resultado = getActiveResultado();
  if (!state.isAdmin) {
    renderPublicNumbersOnlyGrid(listEl, emptyEl, btnToggleAll, resultado);
    return;
  }

  const viewerUid = getEffectiveViewerUid();
  const cota = Number(state.config.valorCota) || 0;
  const searchQuery = state.jogosSearchQuery.trim();

  const filtered = state.jogos.filter((jogo) => {
    if (state.filter === 'meus' && (!viewerUid || jogo.uid !== viewerUid)) return false;
    if (state.filter === 'pagos' && !jogo.pago) return false;
    if (state.filter === 'pendentes' && jogo.pago) return false;
    if (searchQuery && !matchesParticipantSearch(jogo.userName, searchQuery)) return false;
    return true;
  });

  clearChildren(listEl);

  listEl.className = 'space-y-3';

  if (filtered.length === 0) {
    if (btnToggleAll) btnToggleAll.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    const emptyTextEl = document.getElementById('jogos-empty-text');
    document.getElementById('btn-jogos-empty-clear')?.classList.add('hidden');
    let msg = 'Nenhum jogo encontrado para este filtro.';
    if (state.loadingData) {
      msg = 'Carregando jogos do bolão...';
    } else if (state.jogos.length === 0) {
      msg = 'Nenhuma aposta registrada neste bolão ainda.';
    } else if (state.filter === 'meus' && !viewerUid) {
      msg = 'Escolha seu nome em "Destacar participante" acima para ver apenas os seus jogos.';
    } else if (searchQuery) {
      msg = `Nenhum participante encontrado para "${searchQuery}".`;
    }
    if (emptyTextEl) emptyTextEl.textContent = msg;
    else emptyEl.textContent = msg;
    return;
  }

  emptyEl.classList.add('hidden');

  const freqMap = new Map();
  for (const j of state.jogos) {
    freqMap.set(j.chaveUnica, (freqMap.get(j.chaveUnica) || 0) + 1);
  }

  const personGroups = groupJogosByPerson(filtered, cota, resultado?.dezenas, viewerUid);
  const hitSet = resultado ? new Set(resultado.dezenas.map(Number)) : null;

  const expandedStates = personGroups.map((g) =>
    isGroupExpanded(g, personGroups.length, Boolean(searchQuery))
  );
  const allExpanded = expandedStates.every(Boolean);

  if (btnToggleAll) {
    btnToggleAll.classList.toggle('hidden', personGroups.length <= 1);
    btnToggleAll.textContent = allExpanded ? 'Recolher todos' : 'Expandir todos';
    btnToggleAll.dataset.allExpanded = allExpanded ? 'true' : 'false';
  }

  personGroups.forEach((group, groupIdx) => {
    const expanded = expandedStates[groupIdx];
    const isCollapsed = !expanded;
    const allPaid = group.pendentesCount === 0;
    const safePhoto = sanitizePhotoUrl(group.userPhoto);

    const avatarEl = safePhoto
      ? createEl('img', {
          className: 'w-10 h-10 rounded-full object-cover border border-[var(--border-subtle)] shrink-0',
          attrs: { src: safePhoto, alt: group.userName, referrerpolicy: 'no-referrer' }
        })
      : createEl('div', {
          className: `w-10 h-10 rounded-full font-bold type-sm flex items-center justify-center border shrink-0 ${
            group.isOwner
              ? 'bg-emerald-700 text-white border-emerald-700'
              : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`,
          text: getInitials(group.userName)
        });

    const subtitleParts = [pluralize(group.totalJogos, 'jogo')];
    if (group.celula) subtitleParts.unshift(group.celula);

    const userInfo = createEl('div', {
      className: 'min-w-0',
      children: [
        createEl('p', {
          className: 'font-bold type-body text-[var(--text-primary)] truncate',
          text: `${group.userName}${group.isOwner ? ' (você)' : ''}`
        }),
        createEl('p', {
          className: 'type-sm text-[var(--text-muted)] tabular-nums truncate',
          text: subtitleParts.join(' · ')
        })
      ]
    });

    const toggleGroup = () => {
      manualToggleMap.set(group.uid, !expanded);
      renderJogosList({ onToast, onConfirmDelete, onConfirmBatchPay });
    };

    const toggleBtn = createEl('button', {
      type: 'button',
      className:
        'btn-transition touch-target px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] bg-white hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] type-sm font-semibold cursor-pointer shrink-0',
      text: isCollapsed ? 'Ver jogos' : 'Recolher',
      attrs: { 'aria-expanded': isCollapsed ? 'false' : 'true' },
      onClick: toggleGroup
    });

    const rightControls = [];
    if (resultado && group.bestHits > 0) {
      const bestPrize = getPrizeInfo(group.bestHits);
      rightControls.push(
        createEl('span', {
          className:
            'inline-flex items-center min-h-[2.75rem] px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-100 text-emerald-900 type-sm font-bold tabular-nums shrink-0',
          text: `Melhor: ${bestPrize.label}`
        })
      );
    }

    // Show payment badge for Admins OR when a participant actually has unpaid games
    if (state.isAdmin || !allPaid) {
      rightControls.push(
        createEl('span', {
          className: `inline-flex items-center gap-2 min-h-[2.75rem] px-3 py-2 rounded-lg border type-sm font-semibold shrink-0 ${
            allPaid
              ? 'text-emerald-900 bg-emerald-50 border-emerald-200'
              : 'text-amber-900 bg-amber-100 border-amber-300'
          }`,
          children: [
            createEl('span', {
              className: `w-2.5 h-2.5 rounded-full shrink-0 ${allPaid ? 'bg-emerald-700' : 'bg-amber-700'}`
            }),
            createEl('span', {
              text: allPaid ? 'Tudo pago' : pluralize(group.pendentesCount, 'pendente')
            })
          ]
        })
      );
    }

    rightControls.push(toggleBtn);

    const cardHeader = state.isAdmin
      ? createEl('div', {
          className: 'space-y-3',
          children: [
            createEl('div', {
              className: 'flex items-center gap-3 min-w-0',
              children: [avatarEl, userInfo]
            }),
            createEl('div', {
              className: 'flex flex-wrap items-center gap-2',
              children: rightControls
            })
          ]
        })
      : createEl('div', {
          className: 'flex items-center justify-between gap-3',
          children: [
            createEl('div', {
              className: 'flex items-center gap-3 min-w-0 cursor-pointer flex-1',
              children: [avatarEl, userInfo],
              onClick: toggleGroup
            }),
            createEl('div', {
              className: 'flex flex-wrap items-center justify-end gap-2 shrink-0',
              children: rightControls
            })
          ]
        });

    // Admin quick batch pay button for this person (with confirmation!)
    const adminBatchRow =
      state.isAdmin && group.pendentesCount > 1
        ? createEl('div', {
            className: 'pt-1',
            children: [
              createEl('button', {
                type: 'button',
                className:
                  'btn-transition touch-target w-full sm:w-auto px-4 py-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white type-sm font-semibold cursor-pointer',
                text: `Confirmar todos os ${pluralize(group.pendentesCount, 'jogo')}`,
                onClick: async (e) => {
                  const btn = e.currentTarget;
                  const ok = await onConfirmBatchPay(group);
                  if (!ok) return;
                  btn.disabled = true;
                  btn.textContent = 'Confirmando...';
                  try {
                    const chunkSize = 400;
                    for (let i = 0; i < group.pendingIds.length; i += chunkSize) {
                      const batch = writeBatch(db);
                      const slice = group.pendingIds.slice(i, i + chunkSize);
                      for (const id of slice) {
                        batch.update(doc(db, 'jogos', id), {
                          pago: true,
                          updatedAt: serverTimestamp()
                        });
                      }
                      await batch.commit();
                    }
                    onToast(`Todos os jogos de ${group.userName} confirmados!`, 'success');
                  } catch {
                    onToast('Erro ao confirmar jogos em lote.', 'error');
                    btn.disabled = false;
                    btn.textContent = `Confirmar todos os ${pluralize(group.pendentesCount, 'jogo')}`;
                  }
                }
              })
            ]
          })
        : null;

    const gamesContainer = createEl('div', {
      className: `pt-3 border-t border-[var(--border-subtle)] ${
        !state.isAdmin && group.isOwner
          ? 'grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5'
          : 'divide-y divide-[var(--border-subtle)]'
      } ${isCollapsed ? 'hidden' : ''}`
    });

    group.jogos.forEach((jogo, idx) => {
      const isPaid = Boolean(jogo.pago);
      const isRepeated = (freqMap.get(jogo.chaveUnica) || 0) > 1;
      const canOwnerDelete = Boolean(state.user && jogo.uid === state.user.uid) && !isPaid && Boolean(state.config.aberto);
      const canDelete = state.isAdmin || canOwnerDelete;
      const hits = resultado ? countHits(jogo.dezenas || [], resultado.dezenas) : null;
      const prize = hits !== null ? getPrizeInfo(hits) : null;

      const pillsRow = createEl('div', {
        className: 'flex flex-wrap items-center gap-1.5',
        children: [
          createEl('span', {
            className: 'type-sm font-bold text-[var(--text-muted)] tabular-nums w-6 shrink-0',
            text: `#${idx + 1}`
          }),
          ...(jogo.dezenas || []).map((n) => {
            const isHit = hitSet ? hitSet.has(Number(n)) : false;
            return createEl('span', {
              className: `dezena-pill ${isHit ? 'dezena-pill--hit' : ''}`,
              text: formatDezena(n)
            });
          })
        ]
      });

      const statusLineItems = [];
      if (state.isAdmin || !isPaid) {
        statusLineItems.push(
          createEl('span', {
            className: `type-sm font-semibold ${isPaid ? 'text-emerald-800' : 'text-amber-900'}`,
            text: isPaid ? 'Pago' : 'Pendente'
          })
        );
      }
      if (isRepeated) {
        statusLineItems.push(
          createEl('span', {
            className: 'type-sm font-semibold text-amber-900',
            text: 'Repetido'
          })
        );
      }
      if (prize) {
        statusLineItems.push(
          createEl('span', {
            className: `type-sm font-bold tabular-nums ${
              hits >= 4 ? 'text-emerald-800' : 'text-[var(--text-muted)]'
            }`,
            text: prize.label
          })
        );
      }

      const actionButtons = [];
      if (state.isAdmin) {
        actionButtons.push(
          createEl('button', {
            type: 'button',
            className: `btn-transition touch-target px-4 py-2 rounded-lg border type-sm font-semibold cursor-pointer ${
              isPaid
                ? 'border-[var(--border-strong)] bg-white text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                : 'border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
            }`,
            text: isPaid ? 'Marcar pendente' : 'Confirmar',
            onClick: async (e) => {
              const btn = e.currentTarget;
              btn.disabled = true;
              try {
                await updateDoc(doc(db, 'jogos', jogo.id), {
                  pago: !isPaid,
                  updatedAt: serverTimestamp()
                });
                onToast(!isPaid ? 'Pagamento confirmado.' : 'Jogo marcado como pendente.', 'success');
              } catch {
                onToast('Erro ao atualizar pagamento.', 'error');
                btn.disabled = false;
              }
            }
          }),
          createEl('button', {
            type: 'button',
            className:
              'btn-transition touch-target px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-white hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] type-sm font-semibold cursor-pointer',
            text: 'Editar',
            attrs: { 'aria-label': `Editar jogo #${idx + 1} de ${group.userName}` },
            onClick: () => openEditJogoModal(jogo)
          })
        );
      }

      if (canDelete) {
        actionButtons.push(
          createEl('button', {
            type: 'button',
            className:
              'btn-transition touch-target ml-auto px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] text-red-800 hover:bg-red-50 hover:border-red-300 type-sm font-semibold cursor-pointer gap-1.5',
            attrs: { 'aria-label': `Excluir jogo #${idx + 1} de ${group.userName}` },
            children: [
              createEl('span', { attrs: { 'aria-hidden': 'true' }, text: '✕' }),
              createEl('span', { text: 'Excluir' })
            ],
            onClick: async () => {
              const confirmed = await onConfirmDelete(jogo);
              if (!confirmed) return;
              try {
                await deleteDoc(doc(db, 'jogos', jogo.id));
                onToast('Jogo excluído.', 'success');
              } catch (err) {
                const msg =
                  err?.code === 'permission-denied'
                    ? 'Não é possível excluir este jogo (bolão fechado ou jogo já pago).'
                    : 'Erro ao excluir jogo.';
                onToast(msg, 'error');
              }
            }
          })
        );
      }

      const rowChildren = [pillsRow];
      if (statusLineItems.length > 0) {
        rowChildren.push(
          createEl('div', {
            className: 'flex flex-wrap items-center gap-3',
            children: statusLineItems
          })
        );
      }
      if (actionButtons.length > 0) {
        rowChildren.push(
          createEl('div', {
            className: 'flex flex-wrap items-center gap-3 pt-1',
            children: actionButtons
          })
        );
      }

      const rowPadding = !state.isAdmin && group.isOwner ? 'py-2 space-y-1.5' : 'py-2.5 space-y-2';
      gamesContainer.appendChild(
        createEl('div', {
          className: rowPadding,
          children: rowChildren
        })
      );
    });

    const cardChildren = [cardHeader];
    if (adminBatchRow && !isCollapsed) cardChildren.push(adminBatchRow);
    cardChildren.push(gamesContainer);

    const cardClasses = group.isOwner
      ? `bg-emerald-50/50 border border-emerald-300 rounded-xl p-4 space-y-3 ${
          state.isAdmin ? '' : 'lg:col-span-2'
        }`
      : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-4 space-y-3';

    listEl.appendChild(
      createEl('article', {
        className: cardClasses,
        children: cardChildren
      })
    );
  });
}
