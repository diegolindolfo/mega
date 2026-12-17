/**
 * A4 Print Mode layout & controls for manual entry at lottery outlets (RF-06).
 */
import { state, updatePrintOptions } from './store.js';
import {
  clearChildren,
  createEl,
  formatDateTimeBR,
  formatDezena,
  pluralize
} from './utils.js';

/**
 * Initializes pre-print controls and print trigger.
 */
export function initPrintMode() {
  const chkPaid = document.getElementById('print-only-paid');
  const chkName = document.getElementById('print-show-name');
  const sortGroup = document.getElementById('print-sort-group');
  const densityGroup = document.getElementById('print-density-group');
  const btnPrint = document.getElementById('btn-trigger-print');

  chkPaid?.addEventListener('change', (e) => {
    updatePrintOptions({ onlyPaid: e.target.checked });
  });

  chkName?.addEventListener('change', (e) => {
    updatePrintOptions({ showName: e.target.checked });
  });

  sortGroup?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sort]');
    if (!btn) return;
    updatePrintOptions({ sortBy: btn.dataset.sort });
  });

  densityGroup?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-density]');
    if (!btn) return;
    updatePrintOptions({ density: btn.dataset.density });
  });

  btnPrint?.addEventListener('click', () => {
    renderPrintSheet();
    window.print();
  });
}

/**
 * Filters, sorts, detects duplicates, and renders the A4 print sheet.
 */
export function renderPrintSheet() {
  if (!state.isAdmin) return;

  const opts = state.printOptions;
  const chkPaid = document.getElementById('print-only-paid');
  const chkName = document.getElementById('print-show-name');
  if (chkPaid) chkPaid.checked = opts.onlyPaid;
  if (chkName) chkName.checked = opts.showName;

  document.querySelectorAll('#print-sort-group button[data-sort]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.sort === opts.sortBy ? 'true' : 'false');
  });

  document.querySelectorAll('#print-density-group button[data-density]').forEach((btn) => {
    btn.setAttribute('aria-pressed', btn.dataset.density === opts.density ? 'true' : 'false');
  });

  let rows = state.jogos.filter((j) => (opts.onlyPaid ? Boolean(j.pago) : true));

  if (opts.sortBy === 'nome') {
    rows = [...rows].sort((a, b) =>
      String(a.userName || '').localeCompare(String(b.userName || ''), 'pt-BR')
    );
  } else if (opts.sortBy === 'numerica') {
    rows = [...rows].sort((a, b) => String(a.chaveUnica || '').localeCompare(String(b.chaveUnica || '')));
  } else {
    rows = [...rows];
  }

  // Detect duplicate combinations in the printed list
  const freqMap = new Map();
  for (const row of rows) {
    freqMap.set(row.chaveUnica, (freqMap.get(row.chaveUnica) || 0) + 1);
  }
  const repeatedGamesCount = rows.filter((r) => (freqMap.get(r.chaveUnica) || 0) > 1).length;

  // Header metadata
  const titleEl = document.getElementById('print-header-title');
  const metaEl = document.getElementById('print-header-meta');
  const alertEl = document.getElementById('print-header-alert');
  const gridEl = document.getElementById('print-grid');

  if (titleEl) {
    titleEl.textContent = `${state.config.titulo || 'Bolão Mega-Sena'} · Concurso ${state.config.concurso}`;
  }
  if (metaEl) {
    const scopeLabel = opts.onlyPaid ? 'Somente jogos PAGOS' : 'Todos os jogos (pagos e pendentes)';
    metaEl.textContent = `Total: ${pluralize(rows.length, 'jogo')} · ${scopeLabel} · Impresso em ${formatDateTimeBR(new Date())}`;
  }
  if (alertEl) {
    if (repeatedGamesCount > 0) {
      alertEl.classList.remove('hidden');
      alertEl.textContent = `Atenção: ${repeatedGamesCount} aposta(s) possuem combinações [REPETIDO] nesta folha.`;
    } else {
      alertEl.classList.add('hidden');
      alertEl.textContent = '';
    }
  }

  if (!gridEl) return;
  gridEl.className = `print-grid ${opts.density === '1col' ? 'print-cols-1' : 'print-cols-2'}`;
  clearChildren(gridEl);

  if (rows.length === 0) {
    gridEl.appendChild(
      createEl('p', {
        className: 'type-body text-gray-600 py-6',
        text: 'Nenhum jogo disponível com o filtro selecionado para impressão.'
      })
    );
    return;
  }

  rows.forEach((jogo, index) => {
    const seq = `#${String(index + 1).padStart(2, '0')}`;
    const dezenasText = (jogo.dezenas || []).map(formatDezena).join('  ');
    const isRepeated = (freqMap.get(jogo.chaveUnica) || 0) > 1;

    const children = [
      createEl('span', { className: 'print-checkbox', attrs: { 'aria-hidden': 'true' } }),
      createEl('span', { className: 'print-seq', text: seq }),
      createEl('span', { className: 'print-dezenas', text: dezenasText })
    ];

    if (isRepeated) {
      children.push(createEl('span', { className: 'print-repetido', text: '[REPETIDO]' }));
    }

    if (opts.showName) {
      children.push(
        createEl('span', {
          className: 'print-player',
          text: jogo.userName || 'Participante'
        })
      );
    }

    gridEl.appendChild(
      createEl('div', {
        className: 'print-row',
        children
      })
    );
  });
}
