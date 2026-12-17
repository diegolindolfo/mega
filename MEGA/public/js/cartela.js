/**
 * Interactive Mega-Sena betting card (01..60) with Surpresinha, duplicate check (RF-03, RN-03),
 * and limit summary view when participant hits maxJogosPorUsuario.
 */
import {
  collection,
  addDoc,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db, PARTICIPANTES_CONFIRMADOS } from './firebase-config.js';
import { setActiveView, state } from './store.js';
import {
  buildChaveUnica,
  buildOrigemWithConcurso,
  clearChildren,
  createEl,
  formatDezena,
  generateSurpresinha,
  normalizeFuzzyToken,
  normalizeNameToken,
  pluralize,
  slugifyParticipantId,
  sortDezenas
} from './utils.js';

const selectedNumbers = new Set();
let isSubmitting = false;
let lastRenderedUid = null;

/**
 * Initializes event listeners for the interactive cartela controls.
 */
export function initCartela({ onToast, onConfirmDuplicate }) {
  const btnSurpresinha = document.getElementById('btn-surpresinha');
  const btnLimpar = document.getElementById('btn-limpar');
  const btnRegistrar = document.getElementById('btn-registrar-jogo');
  const btnGoJogos = document.getElementById('btn-limit-ver-jogos');

  btnSurpresinha?.addEventListener('click', () => {
    const required = Number(state.config.dezenasPorJogo) || 6;
    const picks = generateSurpresinha(required);
    selectedNumbers.clear();
    picks.forEach((n) => selectedNumbers.add(n));
    renderCartela();
  });

  btnLimpar?.addEventListener('click', () => {
    selectedNumbers.clear();
    renderCartela();
  });

  btnRegistrar?.addEventListener('click', async () => {
    await handleRegisterBet({ onToast, onConfirmDuplicate });
  });

  document.getElementById('cartela-behalf-select')?.addEventListener('change', () => {
    renderCartela();
  });

  btnGoJogos?.addEventListener('click', () => {
    setActiveView('apostas', 'jogos');
    document.getElementById('panel-jogos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function getBetTarget() {
  const select = document.getElementById('cartela-behalf-select');
  const behalfName = state.isAdmin && select?.value ? select.value.trim() : '';
  if (!behalfName) {
    return {
      isBehalf: false,
      uid: state.user.uid,
      userName: (state.user.displayName || state.user.email || 'Participante').slice(0, 120),
      userEmail: (state.user.email || '').slice(0, 160),
      userPhoto: (state.user.photoURL || '').slice(0, 500)
    };
  }

  const exact = normalizeNameToken(behalfName);
  const fuzzy = normalizeFuzzyToken(behalfName);
  const existing = state.jogos.find(
    (j) => normalizeNameToken(j.userName) === exact || normalizeFuzzyToken(j.userName) === fuzzy
  );

  return {
    isBehalf: true,
    uid: existing?.uid || slugifyParticipantId(behalfName),
    userName: behalfName.slice(0, 120),
    userEmail: existing?.userEmail || '',
    userPhoto: existing?.userPhoto || ''
  };
}

async function handleRegisterBet({ onToast, onConfirmDuplicate }) {
  if (isSubmitting) return;
  if (!state.user) return;

  if (!state.configExists) {
    onToast('Aguarde o administrador inicializar o bolão.', 'warning');
    return;
  }

  const required = Number(state.config.dezenasPorJogo) || 6;
  const maxJogos = Number(state.config.maxJogosPorUsuario) || 10;
  const target = getBetTarget();
  const canBetClosed = Boolean(state.isAdmin && target.isBehalf);

  if (!state.config.aberto && !canBetClosed) {
    onToast('O bolão está fechado para novas apostas.', 'error');
    return;
  }

  const targetGamesCount = state.jogos.filter((j) => j.uid === target.uid).length;

  if (!target.isBehalf && targetGamesCount >= maxJogos) {
    onToast(`Você atingiu o limite de ${pluralize(maxJogos, 'jogo')}.`, 'error');
    return;
  }

  if (selectedNumbers.size !== required) {
    onToast(`Selecione exatamente ${pluralize(required, 'dezena')}.`, 'warning');
    return;
  }

  const sorted = sortDezenas([...selectedNumbers]);
  const chaveUnica = buildChaveUnica(sorted);

  // RN-03: Check duplicate combination across all games
  const duplicateMatch = state.jogos.find((j) => j.chaveUnica === chaveUnica);
  if (duplicateMatch) {
    const confirmed = await onConfirmDuplicate(duplicateMatch, sorted);
    if (!confirmed) return;
  }

  isSubmitting = true;
  renderCartela();

  try {
    const payload = {
      uid: target.uid,
      userName: target.userName,
      userEmail: target.userEmail,
      userPhoto: target.userPhoto,
      dezenas: sorted,
      chaveUnica,
      pago: false,
      origem: buildOrigemWithConcurso(target.isBehalf ? 'admin-cartela' : 'app', state.config.concurso),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, 'jogos'), payload);
    selectedNumbers.clear();
    onToast(
      target.isBehalf ? `Jogo salvo para ${target.userName}!` : 'Jogo registrado com sucesso!',
      'success'
    );
  } catch (err) {
    const message =
      err?.code === 'permission-denied'
        ? 'Permissão negada: verifique se o bolão está aberto e dentro das regras.'
        : 'Erro ao salvar o jogo. Tente novamente.';
    onToast(message, 'error');
  } finally {
    isSubmitting = false;
    renderCartela();
  }
}

/**
 * Renders the 01..60 number grid or limit summary when maxJogosPorUsuario is reached.
 */
export function renderCartela() {
  const grid = document.getElementById('cartela-grid');
  const actionsEl = document.getElementById('cartela-actions');
  const counterEl = document.getElementById('cartela-counter');
  const previewEl = document.getElementById('cartela-preview');
  const closedBanner = document.getElementById('bolao-closed-banner');
  const limitSummaryEl = document.getElementById('cartela-limit-summary');
  const limitTitleEl = document.getElementById('cartela-limit-title');
  const limitGamesListEl = document.getElementById('cartela-limit-games');
  const btnSurpresinha = document.getElementById('btn-surpresinha');
  const btnLimpar = document.getElementById('btn-limpar');
  const btnRegistrar = document.getElementById('btn-registrar-jogo');

  if (!grid) return;

  const currentUid = state.user?.uid || null;
  if (currentUid !== lastRenderedUid) {
    selectedNumbers.clear();
    lastRenderedUid = currentUid;
  }

  const required = Number(state.config.dezenasPorJogo) || 6;
  const maxJogos = Number(state.config.maxJogosPorUsuario) || 10;
  const isOpen = Boolean(state.config.aberto) && state.configExists;

  const behalfWrap = document.getElementById('cartela-behalf-wrap');
  const behalfSelect = document.getElementById('cartela-behalf-select');
  if (behalfWrap && behalfSelect) {
    behalfWrap.classList.toggle('hidden', !state.isAdmin);
    if (!state.isAdmin) {
      behalfSelect.value = '';
    } else if (behalfSelect.options.length === 0) {
      behalfSelect.appendChild(
        createEl('option', {
          attrs: { value: '' },
          text: 'Apostar no meu nome'
        })
      );
      for (const nome of PARTICIPANTES_CONFIRMADOS) {
        behalfSelect.appendChild(
          createEl('option', {
            attrs: { value: nome },
            text: `Apostar para: ${nome}`
          })
        );
      }
    }
  }

  const target = state.user ? getBetTarget() : { isBehalf: false, uid: '' };
  const canBetNow = isOpen || Boolean(state.isAdmin && target.isBehalf && state.configExists);
  const myGames = state.user ? state.jogos.filter((j) => j.uid === state.user.uid) : [];
  const reachedLimit = !target.isBehalf && myGames.length >= maxJogos;

  // Trim excess numbers if admin lowered dezenasPorJogo live
  if (selectedNumbers.size > required) {
    const trimmed = [...selectedNumbers].slice(0, required);
    selectedNumbers.clear();
    trimmed.forEach((n) => selectedNumbers.add(n));
  }

  if (closedBanner) {
    closedBanner.classList.toggle('hidden', isOpen || !state.configExists);
    if (!isOpen && state.configExists) {
      closedBanner.textContent = state.isAdmin
        ? target.isBehalf
          ? `Apostas encerradas para participantes. Registrando como Admin para ${target.userName}.`
          : 'Apostas encerradas. Como Admin, selecione um participante acima para registrar em nome dele.'
        : 'Apostas encerradas.';
    }
  }

  if (counterEl) {
    counterEl.textContent = `${selectedNumbers.size}/${required}`;
    counterEl.classList.toggle('hidden', reachedLimit);
  }

  // When limit is reached, collapse the 60-ball grid and display user's game summary
  if (limitSummaryEl && limitTitleEl && limitGamesListEl) {
    limitSummaryEl.classList.toggle('hidden', !reachedLimit);
    if (reachedLimit) {
      limitTitleEl.textContent = `Você atingiu ${myGames.length}/${maxJogos} jogos`;
      clearChildren(limitGamesListEl);
      myGames.forEach((jogo, idx) => {
        const isPaid = Boolean(jogo.pago);
        limitGamesListEl.appendChild(
          createEl('div', {
            className: 'py-2.5 border-b border-[var(--border-subtle)] last:border-b-0 space-y-1.5',
            children: [
              createEl('div', {
                className: 'flex items-center justify-between gap-2',
                children: [
                  createEl('span', {
                    className: 'type-sm font-bold text-[var(--text-muted)] tabular-nums',
                    text: `Jogo #${idx + 1}`
                  }),
                  createEl('span', {
                    className: `type-sm font-semibold ${isPaid ? 'text-emerald-800' : 'text-amber-900'}`,
                    text: isPaid ? 'Pago' : 'Pendente'
                  })
                ]
              }),
              createEl('div', {
                className: 'flex flex-wrap gap-1.5',
                children: (jogo.dezenas || []).map((n) =>
                  createEl('span', {
                    className: 'dezena-pill',
                    text: formatDezena(n)
                  })
                )
              })
            ]
          })
        );
      });
    }
  }

  grid.classList.toggle('hidden', reachedLimit);
  if (actionsEl) actionsEl.classList.toggle('hidden', reachedLimit);

  if (previewEl) {
    clearChildren(previewEl);
    const sorted = sortDezenas([...selectedNumbers]);
    previewEl.classList.toggle('hidden', reachedLimit || sorted.length === 0);
    for (const n of sorted) {
      previewEl.appendChild(
        createEl('span', {
          className: 'dezena-pill',
          text: formatDezena(n)
        })
      );
    }
  }

  if (reachedLimit) return;

  const disabledGrid = !canBetNow || isSubmitting;

  clearChildren(grid);
  for (let num = 1; num <= 60; num += 1) {
    const isSelected = selectedNumbers.has(num);
    const canSelectMore = selectedNumbers.size < required;
    const btn = createEl('button', {
      type: 'button',
      className: 'cartela-ball',
      text: formatDezena(num),
      attrs: {
        'aria-pressed': isSelected ? 'true' : 'false',
        'aria-label': `Dezena ${formatDezena(num)}`,
        disabled: disabledGrid || (!isSelected && !canSelectMore) ? 'disabled' : null
      },
      onClick: () => {
        if (selectedNumbers.has(num)) {
          selectedNumbers.delete(num);
        } else if (selectedNumbers.size < required) {
          selectedNumbers.add(num);
        }
        renderCartela();
      }
    });
    grid.appendChild(btn);
  }

  if (btnSurpresinha) btnSurpresinha.disabled = disabledGrid;
  if (btnLimpar) btnLimpar.disabled = selectedNumbers.size === 0 || isSubmitting;
  if (btnRegistrar) {
    btnRegistrar.disabled = disabledGrid || selectedNumbers.size !== required;
    btnRegistrar.textContent = isSubmitting ? 'Salvando...' : 'Salvar jogo';
  }
}
