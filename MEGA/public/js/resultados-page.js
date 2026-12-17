/**
 * Dedicated, easy-to-read Results view for all participants (RF-05).
 */
import { setActiveView, state } from './store.js';
import { getActiveResultado } from './jogos.js';
import {
  clearChildren,
  createEl,
  formatDezena,
  getInitials,
  getPrizeInfo,
  pluralize,
  sanitizePhotoUrl,
  summarizeResultados
} from './utils.js';

let resultsFilter = 'todos'; // 'todos' | 'meus' | 'pagos'

/**
 * Initializes filter controls and navigation buttons on the Resultados page.
 */
export function initResultadosPage() {
  const filterGroup = document.getElementById('resultados-filter-group');
  filterGroup?.addEventListener('click', (event) => {
    const btn = event.target.closest('button[data-rfilter]');
    if (!btn) return;
    resultsFilter = btn.dataset.rfilter;
    renderResultadosPage();
  });

  document.getElementById('btn-resultados-ir-apostas')?.addEventListener('click', () => {
    setActiveView('apostas');
  });

  document.getElementById('btn-resultados-ir-admin')?.addEventListener('click', () => {
    setActiveView('admin');
  });
}

/**
 * Renders the full Resultados view according to whether the official draw is published.
 */
export function renderResultadosPage() {
  const waitingCard = document.getElementById('resultados-waiting');
  const publishedWrap = document.getElementById('resultados-published');
  const btnGoAdmin = document.getElementById('btn-resultados-ir-admin');

  if (!waitingCard || !publishedWrap) return;

  if (btnGoAdmin) {
    btnGoAdmin.classList.toggle('hidden', !state.isAdmin);
  }

  const resultado = getActiveResultado();
  if (!resultado) {
    waitingCard.classList.remove('hidden');
    publishedWrap.classList.add('hidden');
    renderWaitingSummary();
    return;
  }

  waitingCard.classList.add('hidden');
  publishedWrap.classList.remove('hidden');

  renderPublishedDraw(resultado);
  renderScoreSummary(resultado);
  renderRankedGames(resultado);
}

function renderWaitingSummary() {
  const titleEl = document.getElementById('resultados-waiting-title');
  const descEl = document.getElementById('resultados-waiting-desc');
  const statsEl = document.getElementById('resultados-waiting-stats');

  const total = state.jogos.length;
  const pagos = state.jogos.filter((j) => Boolean(j.pago)).length;
  const pendentes = total - pagos;

  if (titleEl) {
    titleEl.textContent = `Concurso ${state.config.concurso} aguardando sorteio`;
  }
  if (descEl) {
    descEl.textContent =
      'As dezenas sorteadas e o ranking de acertos aparecerão aqui assim que o resultado for publicado.';
  }
  if (statsEl) {
    statsEl.textContent = `${pluralize(total, 'jogo')} · ${pluralize(pagos, 'pago')} · ${pluralize(
      pendentes,
      'pendente'
    )}`;
  }
}

function renderPublishedDraw(resultado) {
  const titleEl = document.getElementById('resultados-draw-title');
  const metaEl = document.getElementById('resultados-draw-meta');
  const ballsEl = document.getElementById('resultados-draw-balls');

  if (titleEl) {
    titleEl.textContent = `${state.config.titulo || 'Bolão Mega-Sena'} · Concurso ${resultado.concurso}`;
  }
  if (metaEl) {
    metaEl.textContent = `Sorteio: ${resultado.data} · Fonte: ${resultado.fonte}`;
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
  const summary = summarizeResultados(state.jogos, resultado.dezenas, state.user?.uid);

  const senaEl = document.getElementById('res-count-sena');
  const quinaEl = document.getElementById('res-count-quina');
  const quadraEl = document.getElementById('res-count-quadra');
  const bestEl = document.getElementById('res-best-mark');
  const personalEl = document.getElementById('res-personal-summary');

  if (senaEl) senaEl.textContent = String(summary.senaCount);
  if (quinaEl) quinaEl.textContent = String(summary.quinaCount);
  if (quadraEl) quadraEl.textContent = String(summary.quadraCount);
  if (bestEl) {
    bestEl.textContent =
      summary.totalJogos === 0 ? '0 jogos' : pluralize(summary.bestHits, 'acerto');
  }

  if (personalEl) {
    if (summary.myGamesCount === 0) {
      personalEl.textContent = 'Você não registrou apostas neste concurso.';
    } else {
      personalEl.textContent = `Seu resumo: ${pluralize(
        summary.myGamesCount,
        'jogo'
      )} · melhor marca: ${pluralize(summary.myBestHits, 'acerto')}.`;
    }
  }
}

function renderRankedGames(resultado) {
  const filterGroup = document.getElementById('resultados-filter-group');
  const listEl = document.getElementById('resultados-ranking-list');
  const emptyEl = document.getElementById('resultados-ranking-empty');

  if (filterGroup) {
    filterGroup.querySelectorAll('button[data-rfilter]').forEach((btn) => {
      btn.setAttribute('aria-selected', btn.dataset.rfilter === resultsFilter ? 'true' : 'false');
    });
  }

  if (!listEl || !emptyEl) return;

  const summary = summarizeResultados(state.jogos, resultado.dezenas, state.user?.uid);
  const hitSet = new Set(resultado.dezenas.map(Number));

  const filtered = summary.ranked.filter((jogo) => {
    if (resultsFilter === 'meus') return jogo.isMine;
    if (resultsFilter === 'pagos') return Boolean(jogo.pago);
    return true;
  });

  clearChildren(listEl);

  if (filtered.length === 0) {
    emptyEl.classList.remove('hidden');
    emptyEl.textContent =
      state.jogos.length === 0
        ? 'Nenhum jogo foi cadastrado neste bolão.'
        : 'Nenhum jogo encontrado com o filtro selecionado.';
    return;
  }

  emptyEl.classList.add('hidden');

  filtered.forEach((jogo, idx) => {
    const prize = getPrizeInfo(jogo.hits);
    const isPaid = Boolean(jogo.pago);

    const scoreStyles = {
      sena: 'bg-emerald-700 text-white border-emerald-700',
      quina: 'bg-emerald-100 text-emerald-900 border-emerald-300',
      quadra: 'bg-amber-100 text-amber-900 border-amber-300',
      hit: 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border-subtle)]',
      none: 'bg-white text-[var(--text-muted)] border-[var(--border-subtle)]'
    };

    const safePhoto = sanitizePhotoUrl(jogo.userPhoto);
    const avatar = safePhoto
      ? createEl('img', {
          className: 'w-8 h-8 rounded-full object-cover border border-[var(--border-subtle)] shrink-0',
          attrs: { src: safePhoto, alt: jogo.userName || 'Participante', referrerpolicy: 'no-referrer' }
        })
      : createEl('div', {
          className:
            'w-8 h-8 rounded-full bg-[var(--bg-subtle)] text-[var(--text-primary)] font-bold type-sm flex items-center justify-center border border-[var(--border-subtle)] shrink-0',
          text: getInitials(jogo.userName)
        });

    const rankBadge = createEl('div', {
      className: `px-3 py-1.5 rounded-lg border font-bold type-sm tabular-nums shrink-0 ${scoreStyles[prize.tier]}`,
      text: prize.label
    });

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
          children: [
            createEl('p', {
              className: 'font-semibold text-[var(--text-primary)] truncate',
              text: `${jogo.userName || 'Participante'}${jogo.isMine ? ' (você)' : ''}`
            }),
            createEl('p', {
              className: `type-sm font-semibold ${isPaid ? 'text-emerald-800' : 'text-amber-900'}`,
              text: isPaid ? 'Jogo pago' : 'Pagamento pendente'
            })
          ]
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
      className: `bg-[var(--bg-surface)] border rounded-xl p-4 ${
        jogo.hits >= 4 ? 'border-emerald-300' : 'border-[var(--border-subtle)]'
      }`,
      children: [topRow, ballsRow]
    });

    listEl.appendChild(card);
  });
}
