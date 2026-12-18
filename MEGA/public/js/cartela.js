/**
 * Interactive Mega-Sena betting card (01..60) with Surpresinha, screenshot auto-fill,
 * duplicate check (RF-03, RN-03), and limit summary view when participant hits maxJogosPorUsuario.
 */
import {
  collection,
  addDoc,
  doc,
  writeBatch,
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
let isScanningPrint = false;
let lastRenderedUid = null;
let printPreviewUrl = '';
let printStatusText = '';
let printStatusTone = 'info'; // 'info' | 'success' | 'error'
let extractedPrintGames = []; // Array<{ dezenas: number[], chaveUnica: string, selected: boolean }>
let cartelaCallbacks = { onToast: () => {}, onConfirmDuplicate: async () => true };

/**
 * Initializes event listeners for the interactive cartela controls.
 */
export function initCartela({ onToast, onConfirmDuplicate }) {
  cartelaCallbacks = { onToast, onConfirmDuplicate };

  const btnSurpresinha = document.getElementById('btn-surpresinha');
  const btnLimpar = document.getElementById('btn-limpar');
  const btnRegistrar = document.getElementById('btn-registrar-jogo');
  const btnGoJogos = document.getElementById('btn-limit-ver-jogos');
  const btnPrint = document.getElementById('btn-cartela-print');
  const printInput = document.getElementById('cartela-print-file');
  const btnPrintClose = document.getElementById('btn-cartela-print-close');
  const btnPrintSaveOne = document.getElementById('btn-cartela-print-save-one');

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

  btnPrintSaveOne?.addEventListener('click', async () => {
    await handleRegisterBet({ onToast, onConfirmDuplicate });
  });

  btnPrint?.addEventListener('click', () => {
    if (isScanningPrint || isSubmitting) return;
    printInput?.click();
  });

  printInput?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await handlePrintFile(file);
  });

  btnPrintClose?.addEventListener('click', () => {
    clearPrintState();
    renderCartela();
  });

  // Support Ctrl+V image paste when user is on the Cartela tab
  document.addEventListener('paste', async (event) => {
    if (!state.user || state.activeView !== 'apostas' || isScanningPrint || isSubmitting) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const items = event.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          await handlePrintFile(file);
        }
        break;
      }
    }
  });

  document.getElementById('cartela-behalf-select')?.addEventListener('change', () => {
    renderCartela();
  });

  btnGoJogos?.addEventListener('click', () => {
    setActiveView('apostas', 'jogos');
    document.getElementById('panel-jogos')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function clearPrintState() {
  if (printPreviewUrl) {
    URL.revokeObjectURL(printPreviewUrl);
    printPreviewUrl = '';
  }
  printStatusText = '';
  printStatusTone = 'info';
  extractedPrintGames = [];
}

/**
 * Resizes and encodes an uploaded image File into a compact JPEG/PNG base64 payload.
 */
async function prepareImageForUpload(file) {
  const MAX_SIDE = 1600;
  const objectUrl = URL.createObjectURL(file);

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Não foi possível abrir a imagem selecionada.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('Imagem inválida ou vazia.');
    }

    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const mimeType = file.type === 'image/png' && file.size < 450 * 1024 ? 'image/png' : 'image/jpeg';
    const dataUrl =
      mimeType === 'image/png' ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', 0.88);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      throw new Error('Falha ao preparar imagem.');
    }

    return {
      imageBase64: dataUrl.slice(commaIdx + 1),
      mimeType
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function handlePrintFile(file) {
  const { onToast } = cartelaCallbacks;
  if (!state.user || isScanningPrint) return;

  if (!file.type || !file.type.startsWith('image/')) {
    onToast('Envie uma imagem (PNG, JPG ou print da tela).', 'warning');
    return;
  }

  const required = Number(state.config.dezenasPorJogo) || 6;
  const target = getBetTarget();
  const isOpen = Boolean(state.config.aberto) && state.configExists;
  const canBetNow = isOpen || Boolean(state.isAdmin && target.isBehalf && state.configExists);
  if (!canBetNow) {
    onToast('O bolão está fechado para novas apostas.', 'warning');
    return;
  }

  clearPrintState();
  printPreviewUrl = URL.createObjectURL(file);
  isScanningPrint = true;
  printStatusTone = 'info';
  printStatusText = 'Lendo os números do print...';
  renderCartela();

  try {
    const { imageBase64, mimeType } = await prepareImageForUpload(file);
    const idToken =
      typeof state.user.getIdToken === 'function' ? await state.user.getIdToken() : '';

    const response = await fetch('/api/extrair-jogo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {})
      },
      body: JSON.stringify({
        imageBase64,
        mimeType,
        dezenasPorJogo: required
      })
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data?.error || 'Não foi possível ler o print.');
    }

    const jogos = Array.isArray(data?.jogos) ? data.jogos : [];
    if (jogos.length === 0) {
      printStatusTone = 'error';
      printStatusText =
        data?.observacao ||
        `Não encontramos um jogo válido de ${pluralize(required, 'dezena')} nesse print. Tente um recorte mais nítido dos números.`;
      extractedPrintGames = [];
      onToast('Nenhuma combinação completa foi identificada no print.', 'warning');
      return;
    }

    if (jogos.length === 1) {
      const dezenas = sortDezenas(jogos[0].dezenas);
      selectedNumbers.clear();
      dezenas.forEach((n) => selectedNumbers.add(n));
      extractedPrintGames = [{ dezenas, chaveUnica: buildChaveUnica(dezenas), selected: true }];
      printStatusTone = 'success';
      printStatusText = `Jogo identificado (${dezenas.map(formatDezena).join(' ')}) e marcado na cartela. Confira e clique em Salvar jogo.`;
      onToast('Dezenas lidas do print e marcadas na cartela!', 'success');
    } else {
      const existingKeys = new Set(state.jogos.map((j) => j.chaveUnica));
      extractedPrintGames = jogos.map((g) => {
        const dezenas = sortDezenas(g.dezenas);
        const chaveUnica = buildChaveUnica(dezenas);
        return {
          dezenas,
          chaveUnica,
          selected: !existingKeys.has(chaveUnica)
        };
      });
      // Also pre-load first game into cartela preview for quick visual check
      selectedNumbers.clear();
      extractedPrintGames[0].dezenas.forEach((n) => selectedNumbers.add(n));
      printStatusTone = 'success';
      printStatusText = `${pluralize(jogos.length, 'jogo')} identificados no print. Selecione quais deseja cadastrar de uma vez:`;
      onToast(`${pluralize(jogos.length, 'jogo')} identificados no print!`, 'success');
    }
  } catch (err) {
    printStatusTone = 'error';
    printStatusText = err?.message || 'Erro ao analisar o print. Tente novamente.';
    extractedPrintGames = [];
    onToast(printStatusText, 'error');
  } finally {
    isScanningPrint = false;
    renderCartela();
  }
}

async function handleRegisterBatchFromPrint() {
  const { onToast } = cartelaCallbacks;
  if (isSubmitting || isScanningPrint || !state.user) return;

  if (!state.configExists) {
    onToast('Aguarde o administrador inicializar o bolão.', 'warning');
    return;
  }

  const target = getBetTarget();
  const maxJogos = Number(state.config.maxJogosPorUsuario) || 10;
  const canBetClosed = Boolean(state.isAdmin && target.isBehalf);

  if (!state.config.aberto && !canBetClosed) {
    onToast('O bolão está fechado para novas apostas.', 'error');
    return;
  }

  const chosen = extractedPrintGames.filter((g) => g.selected);
  if (chosen.length === 0) {
    onToast('Marque pelo menos um jogo para cadastrar.', 'warning');
    return;
  }

  const currentCount = state.jogos.filter((j) => j.uid === target.uid).length;
  if (!target.isBehalf && currentCount + chosen.length > maxJogos) {
    const remaining = Math.max(0, maxJogos - currentCount);
    onToast(
      remaining === 0
        ? `Você já atingiu o limite de ${pluralize(maxJogos, 'jogo')}.`
        : `Você pode cadastrar no máximo mais ${pluralize(remaining, 'jogo')} (limite de ${maxJogos}).`,
      'warning'
    );
    return;
  }

  isSubmitting = true;
  renderCartela();

  try {
    const origem = buildOrigemWithConcurso(
      target.isBehalf ? 'admin-print' : 'app-print',
      state.config.concurso
    );
    const chunkSize = 400;
    for (let i = 0; i < chosen.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = chosen.slice(i, i + chunkSize);
      for (const game of slice) {
        const ref = doc(collection(db, 'jogos'));
        batch.set(ref, {
          uid: target.uid,
          userName: target.userName,
          userEmail: target.userEmail,
          userPhoto: target.userPhoto,
          dezenas: game.dezenas,
          chaveUnica: game.chaveUnica,
          pago: false,
          origem,
          createdAt: serverTimestamp()
        });
      }
      await batch.commit();
    }

    selectedNumbers.clear();
    clearPrintState();
    onToast(
      target.isBehalf
        ? `${pluralize(chosen.length, 'jogo')} cadastrados para ${target.userName}!`
        : `${pluralize(chosen.length, 'jogo')} cadastrados pelo print!`,
      'success'
    );
  } catch (err) {
    const message =
      err?.code === 'permission-denied'
        ? 'Permissão negada: verifique se o bolão está aberto e dentro das regras.'
        : 'Erro ao cadastrar os jogos do print. Tente novamente.';
    onToast(message, 'error');
  } finally {
    isSubmitting = false;
    renderCartela();
  }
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
    const wasFromPrint =
      extractedPrintGames.length === 1 && extractedPrintGames[0].chaveUnica === chaveUnica;
    const baseOrigem = target.isBehalf
      ? wasFromPrint
        ? 'admin-print'
        : 'admin-cartela'
      : wasFromPrint
        ? 'app-print'
        : 'app';

    const payload = {
      uid: target.uid,
      userName: target.userName,
      userEmail: target.userEmail,
      userPhoto: target.userPhoto,
      dezenas: sorted,
      chaveUnica,
      pago: false,
      origem: buildOrigemWithConcurso(baseOrigem, state.config.concurso),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, 'jogos'), payload);
    selectedNumbers.clear();
    if (wasFromPrint) clearPrintState();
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

function renderPrintSection(canBetNow, reachedLimit) {
  const wrap = document.getElementById('cartela-print-wrap');
  const btnPrint = document.getElementById('btn-cartela-print');
  const resultWrap = document.getElementById('cartela-print-result');
  const thumbEl = document.getElementById('cartela-print-thumb');
  const statusEl = document.getElementById('cartela-print-status');
  const quickActions = document.getElementById('cartela-print-quick-actions');
  const btnSaveOne = document.getElementById('btn-cartela-print-save-one');
  const gamesWrap = document.getElementById('cartela-print-games');

  if (!wrap) return;

  wrap.classList.toggle('hidden', reachedLimit);
  if (reachedLimit) return;

  if (btnPrint) {
    btnPrint.disabled = !canBetNow || isScanningPrint || isSubmitting;
    const labelSpan = btnPrint.querySelector('span');
    if (labelSpan) {
      labelSpan.textContent = isScanningPrint ? 'Lendo print...' : 'Enviar print';
    }
  }

  const hasResult = isScanningPrint || Boolean(printStatusText) || extractedPrintGames.length > 0;
  if (resultWrap) {
    resultWrap.classList.toggle('hidden', !hasResult);
  }
  if (!hasResult) return;

  if (thumbEl) {
    if (printPreviewUrl) {
      thumbEl.src = printPreviewUrl;
      thumbEl.classList.remove('hidden');
    } else {
      thumbEl.removeAttribute('src');
      thumbEl.classList.add('hidden');
    }
  }

  if (statusEl) {
    statusEl.textContent = printStatusText;
    statusEl.className = `type-sm font-medium break-words ${
      printStatusTone === 'error'
        ? 'text-red-800'
        : printStatusTone === 'success'
          ? 'text-emerald-900'
          : 'text-[var(--text-muted)]'
    }`;
  }

  const singleGameReady = !isScanningPrint && extractedPrintGames.length === 1;
  if (quickActions) {
    quickActions.classList.toggle('hidden', !singleGameReady);
  }
  if (btnSaveOne) {
    btnSaveOne.disabled = !canBetNow || isSubmitting;
    btnSaveOne.textContent = isSubmitting ? 'Salvando...' : 'Cadastrar agora';
  }

  if (gamesWrap) {
    const hasMulti = !isScanningPrint && extractedPrintGames.length > 1;
    gamesWrap.classList.toggle('hidden', !hasMulti);
    clearChildren(gamesWrap);

    if (hasMulti) {
      const existingKeys = new Set(state.jogos.map((j) => j.chaveUnica));

      extractedPrintGames.forEach((game, idx) => {
        const isDup = existingKeys.has(game.chaveUnica);
        const checkbox = createEl('input', {
          type: 'checkbox',
          className: 'w-5 h-5 accent-[var(--accent)] cursor-pointer shrink-0',
          attrs: { 'aria-label': `Selecionar jogo ${idx + 1} do print` }
        });
        checkbox.checked = game.selected;
        checkbox.addEventListener('change', (e) => {
          extractedPrintGames[idx].selected = e.target.checked;
          renderPrintSection(canBetNow, reachedLimit);
        });

        const balls = createEl('div', {
          className: 'flex flex-wrap items-center gap-1.5',
          children: game.dezenas.map((n) =>
            createEl('span', {
              className: 'dezena-pill',
              text: formatDezena(n)
            })
          )
        });

        const loadBtn = createEl('button', {
          type: 'button',
          className:
            'touch-target px-2.5 py-1 rounded-lg border border-[var(--border-subtle)] bg-white hover:bg-[var(--bg-subtle)] text-[var(--text-primary)] type-sm font-semibold cursor-pointer shrink-0',
          text: 'Na cartela',
          onClick: () => {
            selectedNumbers.clear();
            game.dezenas.forEach((n) => selectedNumbers.add(n));
            renderCartela();
          }
        });

        const headerRow = createEl('div', {
          className: 'flex items-center justify-between gap-2',
          children: [
            createEl('div', {
              className: 'flex items-center gap-2 min-w-0',
              children: [
                checkbox,
                createEl('span', {
                  className: 'type-sm font-bold text-[var(--text-primary)] tabular-nums',
                  text: `Jogo #${idx + 1}`
                }),
                ...(isDup
                  ? [
                      createEl('span', {
                        className: 'type-sm font-semibold text-amber-900',
                        text: '· Já no bolão'
                      })
                    ]
                  : [])
              ]
            }),
            loadBtn
          ]
        });

        gamesWrap.appendChild(
          createEl('div', {
            className: 'rounded-lg border border-[var(--border-subtle)] bg-white p-2.5 space-y-2',
            children: [headerRow, balls]
          })
        );
      });

      const selectedCount = extractedPrintGames.filter((g) => g.selected).length;
      const saveAllLabel = isSubmitting
        ? 'Cadastrando...'
        : selectedCount === 0
          ? 'Selecione ao menos 1 jogo'
          : selectedCount === 1
            ? 'Cadastrar 1 jogo selecionado'
            : `Cadastrar ${selectedCount} jogos selecionados`;

      const saveAllBtn = createEl('button', {
        type: 'button',
        className:
          'btn-transition touch-target w-full px-4 py-2.5 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold type-body cursor-pointer',
        text: saveAllLabel,
        attrs: {
          id: 'btn-cartela-print-save-all',
          disabled: !canBetNow || isSubmitting || selectedCount === 0 ? 'disabled' : null
        },
        onClick: async () => {
          await handleRegisterBatchFromPrint();
        }
      });

      gamesWrap.appendChild(saveAllBtn);
    }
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
    clearPrintState();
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

  renderPrintSection(canBetNow, reachedLimit);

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
