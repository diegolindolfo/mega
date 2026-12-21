/**
 * Admin PDF / Image / Text bet importer with PDF.js page preview,
 * Tesseract.js OCR fallback for scanned sheets, and editable review grid.
 */
import {
  collection,
  doc,
  getDocs,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db } from './firebase-config.js';
import { state } from './store.js';
import {
  buildChaveUnica,
  buildOrigemWithConcurso,
  clearChildren,
  createEl,
  formatDezena,
  parseBulkBetLines,
  parseDezenasInput,
  slugifyParticipantId
} from './utils.js';

const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.min.mjs';
const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.8.69/build/pdf.worker.min.mjs';
const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';

let draftRows = [];
let renderedCanvases = [];
let isImporting = false;
let isScanning = false;

async function loadPdfJs() {
  const pdfjs = await import(PDFJS_URL);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  return pdfjs;
}

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TESSERACT_URL;
    script.async = true;
    script.onload = () => (window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Tesseract indisponível')));
    script.onerror = () => reject(new Error('Falha ao carregar motor de OCR'));
    document.head.appendChild(script);
  });
}

/**
 * Initializes PDF/Image/Text import UI inside the Admin Dashboard.
 */
export function initPdfImport({ onToast, onConfirmReplace }) {
  const fileInput = document.getElementById('pdf-import-file');
  const btnLoadPreset = document.getElementById('btn-import-preset-pdf');
  const btnReplacePreset = document.getElementById('btn-import-replace-preset');
  const btnParseText = document.getElementById('btn-import-parse-text');
  const btnRunOcr = document.getElementById('btn-import-run-ocr');
  const btnAddEmptyRow = document.getElementById('btn-import-add-row');
  const btnClearRows = document.getElementById('btn-import-clear');
  const btnCommit = document.getElementById('btn-import-commit');

  fileInput?.addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    await handleFileUpload(file, onToast);
    fileInput.value = '';
  });

  btnLoadPreset?.addEventListener('click', async () => {
    await loadPresetBatch(onToast);
  });

  btnReplacePreset?.addEventListener('click', async () => {
    await replaceDatabaseWithPresetBatch({ onToast, onConfirmReplace });
  });

  btnParseText?.addEventListener('click', () => {
    const textArea = document.getElementById('pdf-bulk-text');
    const raw = textArea?.value || '';
    const expected = Number(state.config.dezenasPorJogo) || 6;
    const parsed = parseBulkBetLines(raw, expected);
    if (parsed.length === 0) {
      onToast('Nenhuma linha válida encontrada no texto. Ex.: IVANA; 05 10 28 33 37 53; PG', 'warning');
      return;
    }
    draftRows = [...draftRows, ...parsed];
    renderPdfImportReview(onToast);
    onToast(`${parsed.length} jogo(s) extraído(s) do texto para revisão.`, 'success');
  });

  btnRunOcr?.addEventListener('click', async () => {
    if (renderedCanvases.length === 0 || isScanning) return;
    await runOcrOnRenderedPages(onToast);
  });

  btnAddEmptyRow?.addEventListener('click', () => {
    draftRows.push({
      userName: '',
      celula: '',
      pago: false,
      dezenasText: ''
    });
    renderPdfImportReview(onToast);
  });

  btnClearRows?.addEventListener('click', () => {
    draftRows = [];
    renderedCanvases = [];
    const previewEl = document.getElementById('pdf-preview-pages');
    if (previewEl) clearChildren(previewEl);
    setImportStatus('');
    renderPdfImportReview(onToast);
  });

  btnCommit?.addEventListener('click', async () => {
    await commitValidRows(onToast);
  });
}

function setImportStatus(msg) {
  const el = document.getElementById('pdf-import-status');
  if (!el) return;
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

async function handleFileUpload(file, onToast) {
  const previewEl = document.getElementById('pdf-preview-pages');
  if (previewEl) clearChildren(previewEl);
  renderedCanvases = [];

  if (file.type.startsWith('image/')) {
    setImportStatus(`Carregando imagem "${file.name}"...`);
    try {
      const img = await loadImageFile(file);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.className = 'w-full rounded-lg border border-[var(--border-subtle)] bg-white';
      canvas.getContext('2d').drawImage(img, 0, 0);
      renderedCanvases.push(canvas);
      previewEl?.appendChild(canvas);
      document.getElementById('btn-import-run-ocr')?.classList.remove('hidden');
      setImportStatus(`Imagem "${file.name}" carregada. Você pode rodar o OCR ou preencher/ajustar na tabela.`);
      await runOcrOnRenderedPages(onToast);
    } catch {
      setImportStatus(`Não foi possível abrir a imagem "${file.name}". Verifique se o arquivo não está corrompido.`);
      onToast('Erro ao carregar imagem. Tente outro arquivo.', 'error');
    }
    return;
  }

  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    isScanning = true;
    setImportStatus(`Lendo PDF "${file.name}"...`);
    try {
      const pdfjs = await loadPdfJs();
      const buffer = await file.arrayBuffer();
      const pdf = await pdfjs.getDocument({ data: buffer }).promise;
      let extractedText = '';

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1.8 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.className = 'w-full rounded-lg border border-[var(--border-subtle)] bg-white';

        await page.render({
          canvasContext: canvas.getContext('2d'),
          viewport
        }).promise;

        renderedCanvases.push(canvas);
        previewEl?.appendChild(canvas);

        const textContent = await page.getTextContent();
        const pageLines = groupPdfTextItems(textContent.items);
        extractedText += `${pageLines}\n`;
      }

      const expected = Number(state.config.dezenasPorJogo) || 6;
      const textParsed = parseBulkBetLines(extractedText, expected);

      document.getElementById('btn-import-run-ocr')?.classList.toggle('hidden', renderedCanvases.length === 0);

      if (textParsed.length > 0) {
        draftRows = [...draftRows, ...textParsed];
        setImportStatus(
          `PDF lido (${pdf.numPages} página(s)): ${textParsed.length} jogo(s) detectado(s) do texto. Revise abaixo antes de cadastrar.`
        );
        renderPdfImportReview(onToast);
      } else {
        setImportStatus(
          `PDF escaneado detectado (${pdf.numPages} página(s) sem texto selecionável). Executando OCR automático...`
        );
        await runOcrOnRenderedPages(onToast);
      }
    } catch (err) {
      setImportStatus(`Não foi possível processar o PDF: ${err?.message || 'erro desconhecido'}`);
      onToast('Erro ao ler arquivo PDF.', 'error');
    } finally {
      isScanning = false;
    }
    return;
  }

  onToast('Envie um arquivo .pdf ou imagem (.jpg, .png).', 'warning');
}

function groupPdfTextItems(items) {
  if (!Array.isArray(items) || items.length === 0) return '';
  const rows = [];
  let currentY = null;
  let currentTokens = [];

  for (const item of items) {
    const str = String(item.str || '').trim();
    if (!str) continue;
    const y = Math.round(item.transform?.[5] ?? 0);
    if (currentY === null || Math.abs(y - currentY) <= 6) {
      currentTokens.push(str);
      if (currentY === null) currentY = y;
    } else {
      rows.push(currentTokens.join(' '));
      currentTokens = [str];
      currentY = y;
    }
  }
  if (currentTokens.length > 0) rows.push(currentTokens.join(' '));
  return rows.join('\n');
}

async function runOcrOnRenderedPages(onToast) {
  if (renderedCanvases.length === 0) return;
  isScanning = true;
  try {
    const Tesseract = await loadTesseract();
    let ocrText = '';
    for (let i = 0; i < renderedCanvases.length; i += 1) {
      setImportStatus(`Executando OCR na página ${i + 1} de ${renderedCanvases.length}...`);
      const res = await Tesseract.recognize(renderedCanvases[i], 'por');
      ocrText += `${res?.data?.text || ''}\n`;
    }

    const expected = Number(state.config.dezenasPorJogo) || 6;
    const parsed = parseBulkBetLines(ocrText, expected);
    if (parsed.length > 0) {
      draftRows = [...draftRows, ...parsed];
      setImportStatus(
        `OCR finalizado: ${parsed.length} jogo(s) reconhecido(s). Confira números manuscritos com a imagem ao lado antes de salvar.`
      );
      onToast(`${parsed.length} jogo(s) extraído(s) via OCR.`, 'success');
    } else {
      setImportStatus(
        'OCR concluído, mas escrita manuscrita não formou linhas completas. Use a imagem ao lado para adicionar/corrigir na tabela ou cole as linhas no campo de texto.'
      );
      onToast('Escrita manuscrita parcial: revise ou adicione as linhas abaixo.', 'warning');
    }
    renderPdfImportReview(onToast);
  } catch (err) {
    setImportStatus(`Falha no OCR: ${err?.message || 'verifique a conexão'}`);
    onToast('Erro ao executar OCR no navegador.', 'error');
  } finally {
    isScanning = false;
  }
}

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

async function loadPresetBatch(onToast) {
  try {
    const resp = await fetch('/data/lote-pdf-inicial.json', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const items = await resp.json();
    draftRows = items.map((item) => ({
      userName: item.userName,
      celula: item.celula || '',
      pago: Boolean(item.pago),
      dezenasText: (item.dezenas || []).map(formatDezena).join(' ')
    }));
    const uniqueParticipants = new Set(draftRows.map((r) => r.userName)).size;
    setImportStatus(
      `Lote carregado (${draftRows.length} jogos de ${uniqueParticipants} participantes). Confira e clique em "Cadastrar jogos válidos".`
    );
    renderPdfImportReview(onToast);
  } catch {
    onToast('Não foi possível carregar o lote oficial de jogos.', 'error');
  }
}

async function replaceDatabaseWithPresetBatch({ onToast, onConfirmReplace }) {
  if (!state.isAdmin || isImporting) return;

  const btnReplace = document.getElementById('btn-import-replace-preset');
  const expected = Number(state.config.dezenasPorJogo) || 6;

  let presetItems = [];
  try {
    const resp = await fetch('/data/lote-pdf-inicial.json', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rawItems = await resp.json();
    presetItems = rawItems
      .map((item) => {
        const userName = String(item.userName || '').trim();
        const parsed = parseDezenasInput((item.dezenas || []).join(' '), expected);
        if (!userName || !parsed.valid) return null;
        return {
          uid: slugifyParticipantId(userName),
          userName: userName.slice(0, 120),
          celula: String(item.celula || '').trim().slice(0, 60),
          pago: Boolean(item.pago),
          dezenas: parsed.dezenas,
          chaveUnica: buildChaveUnica(parsed.dezenas)
        };
      })
      .filter(Boolean);

    if (presetItems.length === 0) {
      onToast('Nenhum jogo válido encontrado no lote oficial.', 'error');
      return;
    }
  } catch {
    onToast('Não foi possível carregar o lote oficial de jogos.', 'error');
    return;
  }

  let existingSnap;
  try {
    existingSnap = await getDocs(collection(db, 'jogos'));
  } catch {
    onToast('Não foi possível consultar os jogos atuais no banco.', 'error');
    return;
  }

  const existingDocs = existingSnap.docs;
  if (onConfirmReplace) {
    const confirmed = await onConfirmReplace({
      existingCount: existingDocs.length,
      newCount: presetItems.length
    });
    if (!confirmed) return;
  }

  isImporting = true;
  if (btnReplace) {
    btnReplace.disabled = true;
    btnReplace.textContent = 'Substituindo banco...';
  }
  setImportStatus(
    `Apagando ${existingDocs.length} jogo(s) anteriores e gravando ${presetItems.length} jogos oficiais...`
  );
  renderPdfImportReview(onToast);

  try {
    const chunkSize = 400;

    // 1. Delete all previous bets from Firestore
    for (let i = 0; i < existingDocs.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = existingDocs.slice(i, i + chunkSize);
      for (const snapDoc of slice) {
        batch.delete(snapDoc.ref);
      }
      await batch.commit();
    }

    // 2. Write all official bets from the updated batch
    const origem = buildOrigemWithConcurso('pdf-import', state.config.concurso);
    for (let i = 0; i < presetItems.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = presetItems.slice(i, i + chunkSize);
      for (const item of slice) {
        const ref = doc(collection(db, 'jogos'));
        batch.set(ref, {
          uid: item.uid,
          userName: item.userName,
          userEmail: item.celula ? `Célula ${item.celula}`.slice(0, 160) : '',
          userPhoto: '',
          dezenas: item.dezenas,
          chaveUnica: item.chaveUnica,
          pago: item.pago,
          celula: item.celula,
          origem,
          createdAt: serverTimestamp()
        });
      }
      await batch.commit();
    }

    draftRows = [];
    setImportStatus(
      `Banco atualizado: ${existingDocs.length} jogo(s) anteriores apagados e ${presetItems.length} jogos oficiais gravados.`
    );
    onToast(
      `Banco atualizado com os ${presetItems.length} jogos oficiais!`,
      'success'
    );
  } catch (err) {
    const msg =
      err?.code === 'permission-denied'
        ? 'Permissão negada pelas regras do Firestore. Verifique se está logado como Admin.'
        : 'Erro ao substituir os jogos no banco. Tente novamente.';
    setImportStatus(msg);
    onToast(msg, 'error');
  } finally {
    isImporting = false;
    if (btnReplace) {
      btnReplace.disabled = false;
      btnReplace.textContent = 'Substituir banco pelos 170 jogos';
    }
    renderPdfImportReview(onToast);
  }
}

function getValidatedDrafts() {
  const expected = Number(state.config.dezenasPorJogo) || 6;
  const existingKeysByUser = new Set(
    state.jogos.map((j) => `${j.uid}::${j.chaveUnica}`)
  );
  const seenInBatch = new Set();

  return draftRows.map((row, index) => {
    const userName = String(row.userName || '').trim();
    const uid = slugifyParticipantId(userName);
    const parsed = parseDezenasInput(row.dezenasText, expected);
    const chaveUnica = parsed.valid ? buildChaveUnica(parsed.dezenas) : '';
    const key = parsed.valid && userName ? `${uid}::${chaveUnica}` : '';
    const alreadyRegistered = Boolean(key && existingKeysByUser.has(key));
    const duplicateInBatch = Boolean(key && !alreadyRegistered && seenInBatch.has(key));
    if (key && !alreadyRegistered) {
      seenInBatch.add(key);
    }

    let statusText = parsed.reason;
    let ready = parsed.valid && Boolean(userName) && !alreadyRegistered && !duplicateInBatch;

    if (!userName) {
      statusText = 'Informe o nome';
      ready = false;
    } else if (alreadyRegistered) {
      statusText = 'Já cadastrado';
      ready = false;
    } else if (duplicateInBatch) {
      statusText = 'Duplicado na fila';
      ready = false;
    }

    return {
      index,
      uid,
      userName,
      celula: String(row.celula || '').trim(),
      pago: Boolean(row.pago),
      dezenasText: row.dezenasText || '',
      dezenas: parsed.dezenas,
      chaveUnica,
      statusText,
      alreadyRegistered,
      duplicateInBatch,
      ready
    };
  });
}

function getStatusBadgeClass(item) {
  return `type-sm font-semibold px-2.5 py-1 rounded-md border ${
    item.ready
      ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
      : item.alreadyRegistered
      ? 'bg-gray-100 text-gray-800 border-gray-300'
      : 'bg-amber-100 text-amber-900 border-amber-300'
  }`;
}

/**
 * Renders the editable review table for pending PDF/text imports.
 */
export function renderPdfImportReview(onToast) {
  const wrap = document.getElementById('pdf-review-wrap');
  const listEl = document.getElementById('pdf-review-list');
  const btnCommit = document.getElementById('btn-import-commit');
  const summaryEl = document.getElementById('pdf-review-summary');

  if (!wrap || !listEl || !btnCommit) return;

  wrap.classList.toggle('hidden', draftRows.length === 0 && renderedCanvases.length === 0);

  const validated = getValidatedDrafts();
  const readyCount = validated.filter((v) => v.ready).length;
  const existingCount = validated.filter((v) => v.alreadyRegistered).length;

  if (summaryEl) {
    summaryEl.textContent = `${validated.length} linha(s) na fila · ${readyCount} pronta(s) para cadastrar${
      existingCount > 0 ? ` · ${existingCount} já cadastrada(s)` : ''
    }`;
  }

  btnCommit.disabled = isImporting || readyCount === 0;
  btnCommit.textContent = isImporting
    ? 'Cadastrando...'
    : `Cadastrar ${readyCount} ${readyCount === 1 ? 'jogo válido' : 'jogos válidos'}`;

  clearChildren(listEl);

  for (const item of validated) {
    const rowNum = item.index + 1;
    const nameInput = createEl('input', {
      type: 'text',
      className: 'px-2.5 py-2 rounded-lg border border-[var(--border-strong)] bg-white type-body w-36 min-w-0',
      attrs: { value: item.userName, placeholder: 'Nome', 'aria-label': `Nome da linha ${rowNum}` }
    });
    nameInput.value = item.userName;
    nameInput.addEventListener('input', (e) => {
      draftRows[item.index].userName = e.target.value;
      updateCommitSummaryOnly();
    });

    const celulaInput = createEl('input', {
      type: 'text',
      className: 'px-2.5 py-2 rounded-lg border border-[var(--border-strong)] bg-white type-body w-24 min-w-0',
      attrs: { value: item.celula, placeholder: 'Célula', 'aria-label': `Célula da linha ${rowNum}` }
    });
    celulaInput.value = item.celula;
    celulaInput.addEventListener('input', (e) => {
      draftRows[item.index].celula = e.target.value;
    });

    const dezenasInput = createEl('input', {
      type: 'text',
      className: 'px-2.5 py-2 rounded-lg border border-[var(--border-strong)] bg-white type-body tabular-nums flex-1 min-w-[10rem]',
      attrs: {
        value: item.dezenasText,
        placeholder: '05 10 28 33 37 53',
        'aria-label': `Dezenas da linha ${rowNum}`
      }
    });
    dezenasInput.value = item.dezenasText;
    dezenasInput.addEventListener('input', (e) => {
      draftRows[item.index].dezenasText = e.target.value;
      updateCommitSummaryOnly();
    });

    const pagoCheckbox = createEl('input', {
      type: 'checkbox',
      className: 'w-6 h-6 accent-[var(--accent)] cursor-pointer shrink-0'
    });
    pagoCheckbox.checked = item.pago;
    pagoCheckbox.addEventListener('change', (e) => {
      draftRows[item.index].pago = e.target.checked;
    });

    const statusBadge = createEl('span', {
      className: getStatusBadgeClass(item),
      dataset: { rowStatusIdx: String(item.index) },
      text: item.statusText
    });

    const btnRemove = createEl('button', {
      type: 'button',
      className: 'touch-target type-sm font-semibold text-red-800 hover:underline cursor-pointer px-3 py-2',
      text: 'Remover',
      onClick: () => {
        draftRows.splice(item.index, 1);
        renderPdfImportReview(onToast);
      }
    });

    const rowEl = createEl('div', {
      className:
        'flex flex-wrap items-center gap-2 py-2.5 border-b border-[var(--border-subtle)] last:border-b-0',
      children: [
        nameInput,
        celulaInput,
        dezenasInput,
        createEl('label', {
          className: 'inline-flex items-center gap-2 min-h-[2.75rem] type-sm cursor-pointer px-2',
          children: [pagoCheckbox, createEl('span', { text: 'Pg' })]
        }),
        statusBadge,
        btnRemove
      ]
    });

    listEl.appendChild(rowEl);
  }
}

function updateCommitSummaryOnly() {
  const btnCommit = document.getElementById('btn-import-commit');
  const summaryEl = document.getElementById('pdf-review-summary');
  const listEl = document.getElementById('pdf-review-list');
  const validated = getValidatedDrafts();
  const readyCount = validated.filter((v) => v.ready).length;
  const existingCount = validated.filter((v) => v.alreadyRegistered).length;

  if (summaryEl) {
    summaryEl.textContent = `${validated.length} linha(s) na fila · ${readyCount} pronta(s) para cadastrar${
      existingCount > 0 ? ` · ${existingCount} já cadastrada(s)` : ''
    }`;
  }
  if (btnCommit) {
    btnCommit.disabled = isImporting || readyCount === 0;
    btnCommit.textContent = isImporting
      ? 'Cadastrando...'
      : `Cadastrar ${readyCount} ${readyCount === 1 ? 'jogo válido' : 'jogos válidos'}`;
  }
  if (listEl) {
    for (const item of validated) {
      const badge = listEl.querySelector(`[data-row-status-idx="${item.index}"]`);
      if (badge) {
        badge.textContent = item.statusText;
        badge.className = getStatusBadgeClass(item);
      }
    }
  }
}

async function commitValidRows(onToast) {
  if (!state.isAdmin || isImporting) return;
  const readyRows = getValidatedDrafts().filter((r) => r.ready);
  if (readyRows.length === 0) return;

  isImporting = true;
  renderPdfImportReview(onToast);

  try {
    const chunkSize = 400;
    for (let i = 0; i < readyRows.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = readyRows.slice(i, i + chunkSize);

      for (const item of slice) {
        const ref = doc(collection(db, 'jogos'));
        batch.set(ref, {
          uid: item.uid,
          userName: item.userName.slice(0, 120),
          userEmail: item.celula ? `Célula ${item.celula}`.slice(0, 160) : '',
          userPhoto: '',
          dezenas: item.dezenas,
          chaveUnica: item.chaveUnica,
          pago: item.pago,
          celula: item.celula.slice(0, 60),
          origem: buildOrigemWithConcurso('pdf-import', state.config.concurso),
          createdAt: serverTimestamp()
        });
      }
      await batch.commit();
    }

    onToast(`${readyRows.length} jogo(s) cadastrado(s) com sucesso!`, 'success');
    draftRows = [];
    setImportStatus(`Importação concluída: ${readyRows.length} jogo(s) salvos no Firestore.`);
  } catch (err) {
    const msg =
      err?.code === 'permission-denied'
        ? 'Permissão negada pelas regras do Firestore. Verifique se está logado como Admin.'
        : 'Erro ao cadastrar lote de jogos.';
    onToast(msg, 'error');
  } finally {
    isImporting = false;
    renderPdfImportReview(onToast);
  }
}
