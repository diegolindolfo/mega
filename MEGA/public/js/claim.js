/**
 * Lets a Google-authenticated user claim pre-registered external bets (`ext-*`)
 * that were imported under their name from the PDF/paper sheet.
 */
import {
  doc,
  writeBatch,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db } from './firebase-config.js';
import { state } from './store.js';
import { clearChildren, createEl, findUnclaimedProfiles, pluralize } from './utils.js';

let isClaiming = false;
let dismissedForUid = null;

/**
 * Initializes event listeners for the name-claiming banner.
 */
export function initClaimProfile({ onToast, onConfirmClaim }) {
  const btnAcceptSuggested = document.getElementById('btn-claim-suggested');
  const btnAcceptSelected = document.getElementById('btn-claim-selected');
  const btnDismiss = document.getElementById('btn-claim-dismiss');

  btnAcceptSuggested?.addEventListener('click', async () => {
    const uid = btnAcceptSuggested.dataset.claimUid;
    if (!uid) return;
    await executeClaim(uid, { onToast, onConfirmClaim });
  });

  btnAcceptSelected?.addEventListener('click', async () => {
    const select = document.getElementById('claim-profile-select');
    const uid = select?.value;
    if (!uid) {
      onToast('Selecione seu nome na lista primeiro.', 'warning');
      return;
    }
    await executeClaim(uid, { onToast, onConfirmClaim });
  });

  btnDismiss?.addEventListener('click', () => {
    dismissedForUid = state.user?.uid || '__dismissed__';
    renderClaimBanner();
  });
}

async function executeClaim(targetExtUid, { onToast, onConfirmClaim }) {
  if (!state.user || isClaiming) return;

  const { profiles } = findUnclaimedProfiles(
    state.jogos,
    state.user.displayName,
    state.user.email
  );
  const profile = profiles.find((p) => p.uid === targetExtUid);
  if (!profile || profile.jogoIds.length === 0) {
    onToast('Esses jogos já foram vinculados ou não estão mais disponíveis.', 'info');
    return;
  }

  const confirmed = await onConfirmClaim(profile);
  if (!confirmed) return;

  isClaiming = true;
  renderClaimBanner();

  try {
    const chunkSize = 400;
    for (let i = 0; i < profile.jogoIds.length; i += chunkSize) {
      const batch = writeBatch(db);
      const slice = profile.jogoIds.slice(i, i + chunkSize);
      for (const jogoId of slice) {
        batch.update(doc(db, 'jogos', jogoId), {
          uid: state.user.uid,
          userEmail: (state.user.email || '').slice(0, 160),
          userPhoto: (state.user.photoURL || '').slice(0, 500),
          updatedAt: serverTimestamp()
        });
      }
      await batch.commit();
    }
    dismissedForUid = state.user.uid;
    onToast(
      `${pluralize(profile.count, 'jogo')} de ${profile.userName} vinculados à sua conta Google!`,
      'success'
    );
  } catch (err) {
    const msg =
      err?.code === 'permission-denied'
        ? 'Não foi possível vincular esses jogos (verifique se já foram vinculados).'
        : 'Erro ao vincular jogos à sua conta.';
    onToast(msg, 'error');
  } finally {
    isClaiming = false;
    renderClaimBanner();
  }
}

/**
 * Renders the unclaimed-name banner when imported `ext-*` bets exist.
 */
export function renderClaimBanner() {
  const banner = document.getElementById('claim-profile-banner');
  const titleEl = document.getElementById('claim-banner-title');
  const btnSuggested = document.getElementById('btn-claim-suggested');
  const otherDetails = document.getElementById('claim-other-details');
  const otherSummary = document.getElementById('claim-other-summary');
  const selectRow = document.getElementById('claim-select-row');
  const selectEl = document.getElementById('claim-profile-select');
  const btnSelected = document.getElementById('btn-claim-selected');

  if (!banner || !state.user) return;

  const { profiles, suggested } = findUnclaimedProfiles(
    state.jogos,
    state.user.displayName,
    state.user.email
  );

  // Hide if user already has bets linked to their Google account, no unclaimed names exist, or dismissed
  const userAlreadyLinked = state.jogos.some((j) => j.uid === state.user.uid);
  const dismissedByCurrentUser = dismissedForUid === state.user.uid;
  if (userAlreadyLinked || profiles.length === 0 || dismissedByCurrentUser) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');

  if (suggested && titleEl && btnSuggested) {
    const celulaText = suggested.celula ? ` (${suggested.celula})` : '';
    titleEl.textContent = `Você é ${suggested.userName}${celulaText}? (${pluralize(
      suggested.count,
      'jogo'
    )})`;
    btnSuggested.classList.remove('hidden');
    btnSuggested.dataset.claimUid = suggested.uid;
    btnSuggested.disabled = isClaiming;
    btnSuggested.textContent = isClaiming
      ? 'Vinculando...'
      : `Sim, sou ${suggested.userName}`;
    if (otherSummary) otherSummary.textContent = 'Escolher outro nome da lista';
    if (otherDetails) {
      otherDetails.classList.remove('hidden');
    }
  } else if (titleEl && btnSuggested) {
    titleEl.textContent = 'Já tem apostas na lista? Vincule apenas se o nome abaixo for realmente seu.';
    btnSuggested.classList.add('hidden');
    delete btnSuggested.dataset.claimUid;
    if (otherSummary) otherSummary.textContent = 'Selecionar meu nome na lista';
    if (otherDetails) {
      otherDetails.classList.remove('hidden');
      otherDetails.open = true;
    }
  }

  if (selectRow && selectEl && btnSelected) {
    const previousVal = selectEl.value;
    clearChildren(selectEl);
    selectEl.appendChild(
      createEl('option', {
        attrs: { value: '' },
        text: 'Escolher meu nome na lista...'
      })
    );

    for (const p of profiles) {
      const label = `${p.userName}${p.celula ? ` · ${p.celula}` : ''} (${p.count})`;
      selectEl.appendChild(
        createEl('option', {
          attrs: { value: p.uid },
          text: label
        })
      );
    }

    if (previousVal && profiles.some((p) => p.uid === previousVal)) {
      selectEl.value = previousVal;
    } else if (suggested) {
      selectEl.value = '';
    }

    btnSelected.disabled = isClaiming;
    btnSelected.textContent = isClaiming ? 'Vinculando...' : 'Vincular';
  }
}
