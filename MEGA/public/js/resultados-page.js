/**
 * Dedicated, serene Results view for all participants and Admins (RF-05).
 */
import {
  getEffectiveViewerUid,
  setActiveView,
  setResultadosSearchQuery,
  state,
  tryLoadPublicResultado
} from './store.js';
import { getActiveResultado } from './jogos.js';
import {
  buildSimulationPreview,
  clearChildren,
  computeDrawCountdown,
  createEl,
  filterRankedResultados,
  formatDezena,
  generateSurpresinha,
  getDrawTargetDate,
  getInitials,
  getPrizeInfo,
  parseDezenasInput,
  pluralize,
  sanitizePhotoUrl,
  summarizeResultados
} from './utils.js';

let resultsFilter = 'todos'; // 'todos' | 'meus' | 'pagos'
let simDezenas = null; // number[] | null
let simShowAll = false;
let simOpenWhenPublished = false;

/**
 * Initializes filter controls, ranking search, and navigation buttons on the Resultados page.
 */
export function initResultadosPage(onToast) {
  const filterGroup = document.getElementById('resultados-filter-group');
  filterGroup?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-rfilter]');
    if (!btn) return;
    resultsFilter = btn.dataset.rfilter;
    renderResultadosPage();
  });

  const searchInput = document.getElementById('resultados-dezenas-input');
  searchInput?.addEventListener('input', () => {
    setResultadosSearchQuery(searchInput.value);
  });

  const clearResultadosSearch = () => {
    if (searchInput) {
      searchInput.value = '';
      searchInput.focus();
    }
    setResultadosSearchQuery('');
  };

  document.getElementById('btn-resultados-dezenas-clear')?.addEventListener('click', clearResultadosSearch);
  document.getElementById('btn-resultados-empty-clear')?.addEventListener('click', clearResultadosSearch);

  document.getElementById('btn-resultados-ir-apostas')?.addEventListener('click', () => {
    setActiveView('apostas', state.isAdmin ? undefined : 'jogos');
  });

  document.getElementById('btn-resultados-ir-admin')?.addEventListener('click', () => {
    setActiveView('admin');
  });

  const btnCheckNow = document.getElementById('btn-resultados-check-now');
  btnCheckNow?.addEventListener('click', async () => {
    btnCheckNow.disabled = true;
    btnCheckNow.textContent = 'Consultando...';
    try {
      const { found } = await tryLoadPublicResultado(true);
      if (found) {
        simOpenWhenPublished = false;
        onToast?.('Resultado oficial carregado!', 'success');
      } else {
        onToast?.(`Concurso ${state.config.concurso} ainda não foi divulgado pela Caixa.`, 'info');
      }
    } finally {
      btnCheckNow.disabled = false;
      btnCheckNow.textContent = 'Conferir agora';
    }
  });

  // Simulator controls
  const simForm = document.getElementById('simulador-form');
  const simInput = document.getElementById('simulador-input');
  const btnSimClear = document.getElementById('btn-simulador-clear');
  const btnSimRandom = document.getElementById('btn-simulador-random');
  const btnSimReset = document.getElementById('btn-simulador-reset');
  const btnSimShowAll = document.getElementById('btn-simulador-show-all');
  const btnToggleSimPublished = document.getElementById('btn-toggle-simulador-published');

  const applySimInput = (rawText, showIncompleteError = false) => {
    const clean = String(rawText || '').trim();
    btnSimClear?.classList.toggle('hidden', !clean);
    const feedbackEl = document.getElementById('simulador-feedback');

    if (!clean) {
      simDezenas = null;
      simShowAll = false;
      if (feedbackEl) {
        feedbackEl.classList.add('hidden');
        feedbackEl.textContent = '';
      }
      renderSimulador();
      return;
    }

    const expected = Number(state.config.dezenasPorJogo) || 6;
    const parsed = parseDezenasInput(clean, expected);
    if (parsed.valid) {
      simDezenas = parsed.dezenas;
      simShowAll = false;
      if (feedbackEl) {
        feedbackEl.classList.add('hidden');
        feedbackEl.textContent = '';
      }
      renderSimulador();
      return;
    }

    simDezenas = null;
    simShowAll = false;
    const tokensCount = (clean.match(/\d+/g) || []).length;
    const shouldWarn =
      showIncompleteError ||
      tokensCount >= expected ||
      parsed.reason.includes('fora de') ||
      parsed.reason.includes('repetidas');

    if (feedbackEl) {
      if (shouldWarn) {
        feedbackEl.textContent = parsed.reason;
        feedbackEl.classList.remove('hidden');
      } else {
        feedbackEl.textContent = '';
        feedbackEl.classList.add('hidden');
      }
    }
    renderSimulador();
  };

  const resetSimulador = (focusInput = false) => {
    simDezenas = null;
    simShowAll = false;
    if (simInput) {
      simInput.value = '';
      if (focusInput) simInput.focus();
    }
    btnSimClear?.classList.add('hidden');
    const feedbackEl = document.getElementById('simulador-feedback');
    if (feedbackEl) {
      feedbackEl.classList.add('hidden');
      feedbackEl.textContent = '';
    }
    renderSimulador();
  };

  simForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    applySimInput(simInput?.value || '', true);
  });

  simInput?.addEventListener('input', () => {
    applySimInput(simInput.value, false);
  });

  btnSimClear?.addEventListener('click', () => resetSimulador(true));
  btnSimReset?.addEventListener('click', () => resetSimulador(false));

  btnSimRandom?.addEventListener('click', () => {
    const expected = Number(state.config.dezenasPorJogo) || 6;
    const generated = generateSurpresinha(expected);
    const formatted = generated.map(formatDezena).join(' ');
    if (simInput) simInput.value = formatted;
    btnSimClear?.classList.remove('hidden');
    const feedbackEl = document.getElementById('simulador-feedback');
    if (feedbackEl) {
      feedbackEl.classList.add('hidden');
      feedbackEl.textContent = '';
    }
    simDezenas = generated;
    simShowAll = false;
    renderSimulador();
  });

  btnSimShowAll?.addEventListener('click', () => {
    simShowAll = !simShowAll;
    renderSimulador();
  });

  btnToggleSimPublished?.addEventListener('click', () => {
    simOpenWhenPublished = !simOpenWhenPublished;
    renderResultadosPage();
    if (simOpenWhenPublished) {
      document.getElementById('simulador-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

/**
 * Updates only the countdown text on the waiting card without re-rendering game lists.
 */
export function updateResultadosCountdown() {
  const countdownEl = document.getElementById('resultados-waiting-countdown');
  if (!countdownEl) return;

  if (getActiveResultado()) {
    countdownEl.classList.add('hidden');
    countdownEl.textContent = '';
    return;
  }

  const targetMs = getDrawTargetDate(state.config?.concurso, state.config);
  const info = computeDrawCountdown(targetMs);
  if (info.status === 'none') {
    countdownEl.classList.add('hidden');
    countdownEl.textContent = '';
    return;
  }

  countdownEl.textContent = info.label;
  countdownEl.classList.remove('hidden');
}

/**
 * Renders the full Resultados view according to whether the official draw is published.
 */
export function renderResultadosPage() {
  const waitingCard = document.getElementById('resultados-waiting');
  const publishedWrap = document.getElementById('resultados-published');
  const btnGoAdmin = document.getElementById('btn-resultados-ir-admin');
  const btnGoApostas = document.getElementById('btn-resultados-ir-apostas');
  const btnToggleSim = document.getElementById('btn-toggle-simulador-published');

  if (!waitingCard || !publishedWrap) return;

  if (btnGoAdmin) {
    btnGoAdmin.classList.toggle('hidden', !state.isAdmin);
  }
  if (btnGoApostas) {
    btnGoApostas.textContent = state.isAdmin ? 'Voltar para apostas' : 'Ver jogos';
  }

  const resultado = getActiveResultado();
  if (!resultado) {
    waitingCard.classList.remove('hidden');
    publishedWrap.classList.add('hidden');
    renderWaitingSummary();
    updateResultadosCountdown();
    renderSimulador(false);
    return;
  }

  waitingCard.classList.add('hidden');
  publishedWrap.classList.remove('hidden');
  updateResultadosCountdown();

  if (btnToggleSim) {
    btnToggleSim.setAttribute('aria-expanded', simOpenWhenPublished ? 'true' : 'false');
    btnToggleSim.textContent = simOpenWhenPublished ? 'Fechar simulação' : 'Simular outro resultado';
  }

  renderPublishedDraw(resultado);
  renderScoreSummary(resultado);
  renderRankedGames(resultado);
  renderSimulador(true);
}

function renderSimulador(hasOfficialResult = Boolean(getActiveResultado())) {
  const section = document.getElementById('simulador-section');
  const resultsWrap = document.getElementById('simulador-results-wrap');
  if (!section || !resultsWrap) return;

  const shouldShowSection = !hasOfficialResult || simOpenWhenPublished;
  section.classList.toggle('hidden', !shouldShowSection);
  if (!shouldShowSection) return;

  if (!Array.isArray(simDezenas) || simDezenas.length === 0) {
    resultsWrap.classList.add('hidden');
    return;
  }

  resultsWrap.classList.remove('hidden');

  const ballsEl = document.getElementById('simulador-balls');
  if (ballsEl) {
    clearChildren(ballsEl);
    for (const num of simDezenas) {
      ballsEl.appendChild(
        createEl('span', {
          className: 'dezena-pill dezena-pill--sim-lg',
          text: formatDezena(num)
        })
      );
    }
  }

  const summary = summarizeResultados(getNumberedJogos(), simDezenas, '');
  const senaEl = document.getElementById('sim-count-sena');
  const quinaEl = document.getElementById('sim-count-quina');
  const quadraEl = document.getElementById('sim-count-quadra');
  const bestEl = document.getElementById('sim-best-mark');
  if (senaEl) senaEl.textContent = String(summary.senaCount);
  if (quinaEl) quinaEl.textContent = String(summary.quinaCount);
  if (quadraEl) quadraEl.textContent = String(summary.quadraCount);
  if (bestEl) bestEl.textContent = summary.totalJogos === 0 ? '0/6' : `${summary.bestHits}/6`;

  const listEl = document.getElementById('simulador-ranking-list');
  const btnShowAll = document.getElementById('btn-simulador-show-all');
  if (!listEl) return;

  const preview = buildSimulationPreview(summary.ranked, simShowAll, 12);
  const hitSet = new Set(simDezenas.map(Number));

  clearChildren(listEl);
  preview.items.forEach((jogo, idx) => {
    const prize = getPrizeInfo(jogo.hits);
    const topRow = createEl('div', {
      className: 'flex items-center justify-between gap-2',
      children: [
        createEl('div', {
          className: 'flex items-center gap-1.5 min-w-0',
          children: [
            createEl('span', {
              className: 'text-xs font-bold text-[var(--text-muted)] tabular-nums',
              text: `#${idx + 1}`
            }),
            createEl('span', {
              className: 'text-xs text-[var(--border-strong)]',
              text: '·'
            }),
            createEl('span', {
              className: 'text-xs font-semibold text-[var(--text-primary)] tabular-nums',
              text: `Jogo ${String(jogo.numero).padStart(3, '0')}`
            })
          ]
        }),
        createEl('span', {
          className: `text-xs font-bold tabular-nums shrink-0 ${
            jogo.hits >= 5
              ? 'text-[var(--accent)]'
              : jogo.hits === 4
                ? 'text-amber-800'
                : 'text-[var(--text-muted)]'
          }`,
          text: prize.label
        })
      ]
    });

    const ballsRow = createEl('div', {
      className: 'grid grid-cols-6 gap-2',
      children: (jogo.dezenas || []).map((num) => {
        const isHit = hitSet.has(Number(num));
        return createEl('span', {
          className: `dezena-pill dezena-pill--card ${isHit ? 'dezena-pill--hit' : 'dezena-pill--dim'}`,
          text: formatDezena(num)
        });
      })
    });

    listEl.appendChild(
      createEl('article', {
        className: `border rounded-2xl px-3.5 py-3 sm:p-4 space-y-2.5 ${
          jogo.hits >= 4
            ? 'bg-[#F2FAF6] border-emerald-300'
            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
        }`,
        children: [topRow, ballsRow]
      })
    );
  });

  if (btnShowAll) {
    if (summary.ranked.length <= 12 && preview.hiddenCount === 0) {
      btnShowAll.classList.add('hidden');
    } else if (preview.hiddenCount > 0) {
      btnShowAll.classList.remove('hidden');
      btnShowAll.textContent = `Ver todos os ${summary.ranked.length} jogos (+${preview.hiddenCount})`;
    } else if (simShowAll && summary.ranked.length > 12) {
      btnShowAll.classList.remove('hidden');
      btnShowAll.textContent = 'Mostrar apenas os melhores';
    } else {
      btnShowAll.classList.add('hidden');
    }
  }
}

function getNumberedJogos() {
  return state.jogos.map((jogo, idx) => ({
    ...jogo,
    numero: Number(jogo.numero) || idx + 1
  }));
}

function renderWaitingSummary() {
  const titleEl = document.getElementById('resultados-waiting-title');
  const statsEl = document.getElementById('resultados-waiting-stats');

  const total = state.jogos.length;
  const pagos = state.jogos.filter((j) => Boolean(j.pago)).length;
  const pendentes = total - pagos;
  const drawSuffix = Number(state.config.concurso) === 3100 ? ' · 01/01 às 11h' : '';

  if (titleEl) {
    titleEl.textContent = 'Aguardando sorteio oficial';
  }
  if (statsEl) {
    if (state.isAdmin) {
      statsEl.textContent = `Concurso ${state.config.concurso}${drawSuffix} · ${pluralize(total, 'jogo')} (${pluralize(pagos, 'pago')}, ${pluralize(pendentes, 'pendente')})`;
    } else {
      statsEl.textContent = `Concurso ${state.config.concurso}${drawSuffix} · ${pluralize(total, 'jogo')} concorrendo`;
    }
  }
}

function renderPublishedDraw(resultado) {
  const titleEl = document.getElementById('resultados-draw-title');
  const metaEl = document.getElementById('resultados-draw-meta');
  const ballsEl = document.getElementById('resultados-draw-balls');

  if (titleEl) {
    titleEl.textContent = `Resultado oficial · Concurso ${resultado.concurso}`;
  }
  if (metaEl) {
    metaEl.textContent = `${resultado.data} · ${resultado.fonte}`;
  }
  if (ballsEl) {
    clearChildren(ballsEl);
    for (const n of resultado.dezenas) {
      ballsEl.appendChild(
        createEl('span', {
          className: 'dezena-pill dezena-pill--official-lg',
          text: formatDezena(n)
        })
      );
    }
  }
}

function renderScoreSummary(resultado) {
  const viewerUid = state.isAdmin ? getEffectiveViewerUid() : '';
  const summary = summarizeResultados(getNumberedJogos(), resultado.dezenas, viewerUid);

  const senaEl = document.getElementById('res-count-sena');
  const quinaEl = document.getElementById('res-count-quina');
  const quadraEl = document.getElementById('res-count-quadra');
  const bestEl = document.getElementById('res-best-mark');
  const personalEl = document.getElementById('res-personal-summary');

  if (senaEl) senaEl.textContent = String(summary.senaCount);
  if (quinaEl) quinaEl.textContent = String(summary.quinaCount);
  if (quadraEl) quadraEl.textContent = String(summary.quadraCount);
  if (bestEl) {
    bestEl.textContent = summary.totalJogos === 0 ? '0/6' : `${summary.bestHits}/6`;
  }

  if (personalEl) {
    if (!state.isAdmin) {
      personalEl.classList.add('hidden');
      personalEl.textContent = '';
      return;
    }

    personalEl.classList.remove('hidden');
    if (!viewerUid) {
      personalEl.textContent = 'Selecione um participante na aba Jogos para destacar seus acertos aqui.';
    } else if (summary.myGamesCount === 0) {
      personalEl.textContent = 'Nenhum jogo encontrado para o participante selecionado.';
    } else {
      const viewerGame = state.jogos.find((j) => j.uid === viewerUid);
      const label = viewerGame?.userName ? `Resumo (${viewerGame.userName})` : 'Seu resumo';
      personalEl.textContent = `${label}: ${pluralize(
        summary.myGamesCount,
        'jogo'
      )} · melhor marca: ${pluralize(summary.myBestHits, 'acerto')}.`;
    }
  }
}

function renderRankedGames(resultado) {
  const participantFinder = document.getElementById('resultados-dezenas-finder');
  const adminHeader = document.getElementById('resultados-admin-header');
  const filterGroup = document.getElementById('resultados-filter-group');
  const searchInput = document.getElementById('resultados-dezenas-input');
  const countEl = document.getElementById('resultados-numbers-count');
  const btnClear = document.getElementById('btn-resultados-dezenas-clear');
  const listEl = document.getElementById('resultados-ranking-list');
  const emptyEl = document.getElementById('resultados-ranking-empty');
  const emptyTextEl = document.getElementById('resultados-ranking-empty-text');
  const btnEmptyClear = document.getElementById('btn-resultados-empty-clear');

  const numberedJogos = getNumberedJogos();
  const viewerUid = state.isAdmin ? getEffectiveViewerUid() : '';
  const summary = summarizeResultados(numberedJogos, resultado.dezenas, viewerUid);
  const hitSet = new Set(resultado.dezenas.map(Number));

  if (!listEl || !emptyEl) return;

  participantFinder?.classList.toggle('hidden', state.isAdmin);
  adminHeader?.classList.toggle('hidden', !state.isAdmin);

  // Numbers-only ranking grid for participants (zero names, zero avatars, zero payment labels)
  if (!state.isAdmin) {
    const queryText = state.resultadosSearchQuery.trim();
    if (searchInput && searchInput.value !== state.resultadosSearchQuery) {
      searchInput.value = state.resultadosSearchQuery;
    }
    btnClear?.classList.toggle('hidden', !queryText);

    const filteredRanked = filterRankedResultados(summary.ranked, queryText);
    if (countEl) {
      countEl.textContent = queryText
        ? `${filteredRanked.length} de ${summary.ranked.length}`
        : pluralize(summary.ranked.length, 'jogo');
    }

    clearChildren(listEl);
    listEl.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3';

    if (filteredRanked.length === 0) {
      emptyEl.classList.remove('hidden');
      const msg =
        summary.ranked.length === 0
          ? 'Nenhum jogo foi cadastrado neste bolão.'
          : `Nenhum jogo encontrado para "${queryText}".`;
      if (emptyTextEl) emptyTextEl.textContent = msg;
      else emptyEl.textContent = msg;
      btnEmptyClear?.classList.toggle('hidden', !queryText);
      return;
    }

    emptyEl.classList.add('hidden');
    btnEmptyClear?.classList.add('hidden');

    filteredRanked.forEach(({ jogo, rank }) => {
      const prize = getPrizeInfo(jogo.hits);

      const topRow = createEl('div', {
        className: 'flex items-center justify-between gap-2',
        children: [
          createEl('div', {
            className: 'flex items-center gap-1.5 min-w-0',
            children: [
              createEl('span', {
                className: 'text-xs font-bold text-[var(--text-muted)] tabular-nums',
                text: `#${rank}`
              }),
              createEl('span', {
                className: 'text-xs text-[var(--border-strong)]',
                text: '·'
              }),
              createEl('span', {
                className: 'text-xs font-semibold text-[var(--text-primary)] tabular-nums',
                text: `Jogo ${String(jogo.numero).padStart(3, '0')}`
              })
            ]
          }),
          createEl('span', {
            className: `text-xs font-bold tabular-nums shrink-0 ${
              jogo.hits >= 5
                ? 'text-[var(--accent)]'
                : jogo.hits === 4
                  ? 'text-amber-800'
                  : 'text-[var(--text-muted)]'
            }`,
            text: prize.label
          })
        ]
      });

      const ballsRow = createEl('div', {
        className: 'grid grid-cols-6 gap-2',
        children: (jogo.dezenas || []).map((num) => {
          const isHit = hitSet.has(Number(num));
          return createEl('span', {
            className: `dezena-pill dezena-pill--card ${isHit ? 'dezena-pill--hit' : 'dezena-pill--dim'}`,
            text: formatDezena(num)
          });
        })
      });

      listEl.appendChild(
        createEl('article', {
          className: `border rounded-2xl px-3.5 py-3 sm:p-4 space-y-2.5 ${
            jogo.hits >= 4
              ? 'bg-[#F2FAF6] border-emerald-300'
              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
          }`,
          children: [topRow, ballsRow]
        })
      );
    });
    return;
  }

  // Admin full ranking view (with participant names, avatars, and filters)
  const scoreStyles = {
    sena: 'bg-emerald-700 text-white border-emerald-700',
    quina: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    quadra: 'bg-amber-100 text-amber-900 border-amber-300',
    hit: 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)]',
    none: 'bg-white text-[var(--text-muted)] border-[var(--border-subtle)]'
  };

  if (filterGroup) {
    filterGroup.classList.remove('hidden');
    filterGroup.classList.add('grid-cols-3');
    filterGroup.classList.remove('grid-cols-2');
    filterGroup.querySelectorAll('button[data-rfilter]').forEach((btn) => {
      const rf = btn.dataset.rfilter;
      btn.classList.remove('hidden');
      btn.setAttribute('aria-selected', rf === resultsFilter ? 'true' : 'false');
    });
  }

  const filtered = summary.ranked.filter((jogo) => {
    if (resultsFilter === 'meus') return jogo.isMine;
    if (resultsFilter === 'pagos') return Boolean(jogo.pago);
    return true;
  });

  clearChildren(listEl);
  listEl.className = 'space-y-3';
  btnEmptyClear?.classList.add('hidden');

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    const msg =
      state.jogos.length === 0
        ? 'Nenhum jogo foi cadastrado neste bolão.'
        : resultsFilter === 'meus' && !viewerUid
          ? 'Selecione um participante na aba Jogos para filtrar apenas os seus jogos.'
          : 'Nenhum jogo encontrado com o filtro selecionado.';
    if (emptyTextEl) emptyTextEl.textContent = msg;
    else emptyEl.textContent = msg;
    return;
  }

  emptyEl.classList.add('hidden');

  filtered.forEach((jogo, idx) => {
    const prize = getPrizeInfo(jogo.hits);
    const isPaid = Boolean(jogo.pago);

    const safePhoto = sanitizePhotoUrl(jogo.userPhoto);
    const avatar = safePhoto
      ? createEl('img', {
          className: 'w-8 h-8 rounded-full object-cover border border-[var(--border-subtle)] shrink-0',
          attrs: { src: safePhoto, alt: jogo.userName || 'Participante', referrerpolicy: 'no-referrer' }
        })
      : createEl('div', {
          className: `w-8 h-8 rounded-full font-bold type-sm flex items-center justify-center border shrink-0 ${
            jogo.isMine
              ? 'bg-emerald-700 text-white border-emerald-700'
              : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)]'
          }`,
          text: getInitials(jogo.userName)
        });

    const rankBadge = createEl('div', {
      className: `px-3 py-1.5 rounded-lg border font-bold type-sm tabular-nums shrink-0 ${scoreStyles[prize.tier]}`,
      text: prize.label
    });

    const userTextChildren = [
      createEl('p', {
        className: 'font-semibold text-[var(--text-primary)] truncate',
        text: `${jogo.userName || 'Participante'}${jogo.isMine ? ' (você)' : ''}`
      }),
      createEl('p', {
        className: `type-sm font-semibold ${isPaid ? 'text-emerald-800' : 'text-amber-900'}`,
        text: isPaid ? 'Jogo pago' : 'Pagamento pendente'
      })
    ];

    const headerLeft = createEl('div', {
      className: 'flex items-center gap-2.5 min-w-0',
      children: [
        createEl('span', {
          className: 'type-sm font-bold text-[var(--text-muted)] tabular-nums w-7 shrink-0',
          text: `#${idx + 1}`
        }),
        avatar,
        createEl('div', {
          className: 'min-w-0',
          children: userTextChildren
        })
      ]
    });

    const topRow = createEl('div', {
      className: 'flex flex-wrap items-center justify-between gap-3',
      children: [headerLeft, rankBadge]
    });

    const ballsRow = createEl('div', {
      className: 'flex flex-wrap gap-2 mt-3',
      children: (jogo.dezenas || []).map((num) => {
        const isHit = hitSet.has(Number(num));
        return createEl('span', {
          className: `dezena-pill ${isHit ? 'dezena-pill--hit' : 'dezena-pill--dim'}`,
          text: formatDezena(num)
        });
      })
    });

    const card = createEl('article', {
      className: `border rounded-xl p-4 ${
        jogo.isMine
          ? 'bg-emerald-50/50 border-emerald-300'
          : jogo.hits >= 4
            ? 'bg-[var(--bg-surface)] border-emerald-300'
            : 'bg-[var(--bg-surface)] border-[var(--border-subtle)]'
      }`,
      children: [topRow, ballsRow]
    });

    listEl.appendChild(card);
  });
}
