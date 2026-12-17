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
import { state, setFilter } from './store.js';
import {
  buildChaveUnica,
  clearChildren,
  countHits,
  createEl,
  formatDezena,
  getInitials,
  getPrizeInfo,
  groupJogosByPerson,
  parseDezenasInput,
  pluralize,
  sanitizePhotoUrl
} from './utils.js';

const expandedGroups = new Set();
let editingJogo = null;
let isSavingEdit = false;

/**
 * Initializes filter controls and Admin edit modal for the games list.
 */
export function initJogos(onToast) {
  const filterGroup = document.getElementById('jogos-filter-group');
  filterGroup?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    setFilter(btn.dataset.filter);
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

/**
 * Renders official draw banner, counters, filter tabs, and person-grouped game cards.
 */
export function renderJogos({ onToast, onConfirmDelete, onConfirmBatchPay }) {
  renderResultadoBanner();
  renderStatsAndFilters();
  renderJogosList({ onToast, onConfirmDelete, onConfirmBatchPay });
}

function renderResultadoBanner() {
  const banner = document.getElementById('resultado-banner');
  const ballsEl = document.getElementById('resultado-balls');
  const metaEl = document.getElementById('resultado-meta');
  if (!banner || !ballsEl || !metaEl) return;

  const resultado = getActiveResultado();
  if (!resultado) {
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

function renderStatsAndFilters() {
  const summaryEl = document.getElementById('jogos-summary-inline');
  const filterGroup = document.getElementById('jogos-filter-group');

  const total = state.jogos.length;
  const pagos = state.jogos.filter((j) => Boolean(j.pago)).length;
  const pendentes = total - pagos;

  if (summaryEl) {
    summaryEl.textContent =
      total === 0
        ? 'Nenhum jogo'
        : `${pluralize(total, 'jogo')} · ${pluralize(pagos, 'pago')} · ${pluralize(pendentes, 'pendente')}`;
  }

  if (filterGroup) {
    const buttons = filterGroup.querySelectorAll('button[data-filter]');
    buttons.forEach((btn) => {
      const active = btn.dataset.filter === state.filter;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
}

function renderJogosList({ onToast, onConfirmDelete, onConfirmBatchPay }) {
  const listEl = document.getElementById('jogos-list');
  const emptyEl = document.getElementById('jogos-empty');
  if (!listEl || !emptyEl) return;

  const resultado = getActiveResultado();
  const uid = state.user?.uid;
  const cota = Number(state.config.valorCota) || 0;

  const filtered = state.jogos.filter((jogo) => {
    if (state.filter === 'meus') return jogo.uid === uid;
    if (state.filter === 'pagos') return Boolean(jogo.pago);
    if (state.filter === 'pendentes') return !jogo.pago;
    return true;
  });

  clearChildren(listEl);

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    emptyEl.textContent =
      state.jogos.length === 0
        ? 'Nenhuma aposta registrada neste bolão ainda.'
        : 'Nenhum jogo encontrado para este filtro.';
    return;
  }

  emptyEl.classList.add('hidden');

  const freqMap = new Map();
  for (const j of state.jogos) {
    freqMap.set(j.chaveUnica, (freqMap.get(j.chaveUnica) || 0) + 1);
  }

  const personGroups = groupJogosByPerson(filtered, cota, resultado?.dezenas, uid);
  const hitSet = resultado ? new Set(resultado.dezenas.map(Number)) : null;

  for (const group of personGroups) {
    const safePhoto = sanitizePhotoUrl(group.userPhoto);
    const avatarEl = safePhoto
      ? createEl('img', {
          className: 'w-10 h-10 rounded-full object-cover border border-[var(--border-subtle)] shrink-0',
          attrs: { src: safePhoto, alt: group.userName, referrerpolicy: 'no-referrer' }
        })
      : createEl('div', {
          className:
            'w-10 h-10 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-bold type-sm flex items-center justify-center border border-[var(--border-subtle)] shrink-0',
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

    const allPaid = group.pendentesCount === 0;
    const statusPill = createEl('span', {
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
    });

    const isCollapsed = expandedGroups.has(`collapsed:${group.uid}`);
    const toggleBtn = createEl('button', {
      type: 'button',
      className:
        'btn-transition touch-target px-3.5 py-2 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] type-sm font-semibold cursor-pointer shrink-0',
      text: isCollapsed ? 'Ver jogos' : 'Recolher',
      attrs: { 'aria-expanded': isCollapsed ? 'false' : 'true' },
      onClick: () => {
        const key = `collapsed:${group.uid}`;
        if (expandedGroups.has(key)) expandedGroups.delete(key);
        else expandedGroups.add(key);
        renderJogosList({ onToast, onConfirmDelete, onConfirmBatchPay });
      }
    });

    const rightControls = [statusPill, toggleBtn];
    if (resultado && group.bestHits > 0) {
      const bestPrize = getPrizeInfo(group.bestHits);
      rightControls.unshift(
        createEl('span', {
          className:
            'inline-flex items-center min-h-[2.75rem] px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-100 text-emerald-900 type-sm font-bold tabular-nums shrink-0',
          text: `Melhor: ${bestPrize.label}`
        })
      );
    }

    const cardHeader = createEl('div', {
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
      className: `pt-3 border-t border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] ${
        isCollapsed ? 'hidden' : ''
      }`
    });

    group.jogos.forEach((jogo, idx) => {
      const isPaid = Boolean(jogo.pago);
      const isRepeated = (freqMap.get(jogo.chaveUnica) || 0) > 1;
      const canOwnerDelete = group.isOwner && !isPaid && Boolean(state.config.aberto);
      const canDelete = state.isAdmin || canOwnerDelete;
      const hits = resultado ? countHits(jogo.dezenas || [], resultado.dezenas) : null;
      const prize = hits !== null ? getPrizeInfo(hits) : null;

      const pillsRow = createEl('div', {
        className: 'flex flex-wrap items-center gap-1.5',
        children: [
          createEl('span', {
            className: 'type-sm font-bold text-[var(--text-muted)] tabular-nums mr-1',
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

      const statusLineItems = [
        createEl('span', {
          className: `type-sm font-semibold ${isPaid ? 'text-emerald-800' : 'text-amber-900'}`,
          text: isPaid ? 'Pago' : 'Pendente'
        })
      ];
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

      const rowChildren = [
        pillsRow,
        createEl('div', {
          className: 'flex flex-wrap items-center gap-3',
          children: statusLineItems
        })
      ];

      if (actionButtons.length > 0) {
        rowChildren.push(
          createEl('div', {
            className: 'flex flex-wrap items-center gap-3 pt-1',
            children: actionButtons
          })
        );
      }

      gamesContainer.appendChild(
        createEl('div', {
          className: 'py-3 space-y-2',
          children: rowChildren
        })
      );
    });

    const cardChildren = [cardHeader];
    if (adminBatchRow && !isCollapsed) cardChildren.push(adminBatchRow);
    cardChildren.push(gamesContainer);

    listEl.appendChild(
      createEl('article', {
        className: 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-xl p-4 space-y-3',
        children: cardChildren
      })
    );
  }
}
