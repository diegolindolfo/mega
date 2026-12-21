/**
 * Reactive state store and real-time Firestore listeners (RNF-03).
 */
import {
  doc,
  setDoc,
  collection,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { db, DEFAULT_BOLAO_CONFIG, isAdminUser, isRootAdminUser } from './firebase-config.js';
import { filterJogosForConcurso, mapPublicPresetToJogos } from './utils.js';
import { fetchResultadoEmCascata } from './resultados.js';

const SELECTED_PARTICIPANT_KEY = 'bolao_meu_nome_uid';
const listeners = new Set();
let unsubConfig = null;
let unsubJogos = null;
let autoSeededOnce = false;
let publicResultAttemptedConcurso = null;

function readSavedParticipantUid() {
  try {
    return window.localStorage.getItem(SELECTED_PARTICIPANT_KEY) || '';
  } catch {
    return '';
  }
}

export const state = {
  user: null,
  isAdmin: false,
  isRootAdmin: false,
  publicMode: false,
  loadingAuth: true,
  loadingData: false,
  configExists: false,
  config: { ...DEFAULT_BOLAO_CONFIG },
  allJogos: [],
  jogos: [],
  otherContestCount: 0,
  legacyHiddenCount: 0,
  includeLegacyJogos: false,
  selectedParticipantUid: readSavedParticipantUid(),
  jogosSearchQuery: '',
  resultadosSearchQuery: '',
  filter: 'todos', // 'todos' | 'meus' | 'pagos' | 'pendentes'
  activeView: 'apostas', // 'apostas' | 'resultados' | 'admin' | 'print'
  mobileApostasTab: 'jogos', // 'cartela' | 'jogos'
  printOptions: {
    onlyPaid: true,
    showName: true,
    sortBy: 'cadastro', // 'cadastro' | 'nome' | 'numerica'
    density: '2col' // '2col' | '1col'
  }
};

/**
 * Returns the UID representing "you" for pinning, "Meus jogos", and Results summary.
 * Works both for unauthenticated visitors (via saved name) and signed-in users.
 */
export function getEffectiveViewerUid() {
  if (state.user?.uid) {
    const hasOwnGames = state.jogos.some((j) => j.uid === state.user.uid);
    if (hasOwnGames || !state.selectedParticipantUid) {
      return state.user.uid;
    }
  }
  return state.selectedParticipantUid || '';
}

export function setSelectedParticipantUid(uid) {
  const clean = String(uid || '').trim();
  state.selectedParticipantUid = clean;
  try {
    if (clean) {
      window.localStorage.setItem(SELECTED_PARTICIPANT_KEY, clean);
    } else {
      window.localStorage.removeItem(SELECTED_PARTICIPANT_KEY);
    }
  } catch {
    // Ignore storage quota or private mode errors
  }
  if (!clean && state.filter === 'meus' && !state.user?.uid) {
    state.filter = 'todos';
  }
  notifyState();
}

export function setJogosSearchQuery(queryText) {
  state.jogosSearchQuery = String(queryText || '');
  notifyState();
}

export function setResultadosSearchQuery(queryText) {
  state.resultadosSearchQuery = String(queryText || '');
  notifyState();
}

export function syncActiveJogos() {
  const result = filterJogosForConcurso(state.allJogos, state.config.concurso, {
    legacyConcurso: DEFAULT_BOLAO_CONFIG.concurso,
    includeLegacy: state.includeLegacyJogos
  });
  state.jogos = result.jogos;
  state.otherContestCount = result.otherContestCount;
  state.legacyHiddenCount = result.legacyHiddenCount;
}

export function setIncludeLegacyJogos(include) {
  state.includeLegacyJogos = Boolean(include);
  syncActiveJogos();
  notifyState();
}

export function subscribeState(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notifyState() {
  for (const fn of listeners) {
    fn(state);
  }
}

export function setFilter(filter) {
  state.filter = filter;
  notifyState();
}

export function setActiveView(view, mobileTab) {
  if ((view === 'admin' || view === 'print') && !state.isAdmin) {
    state.activeView = 'apostas';
  } else {
    state.activeView = view;
  }
  if (mobileTab === 'cartela' || mobileTab === 'jogos') {
    state.mobileApostasTab = !state.isAdmin && mobileTab === 'cartela' ? 'jogos' : mobileTab;
  }
  notifyState();
}

export function updatePrintOptions(partial) {
  state.printOptions = { ...state.printOptions, ...partial };
  notifyState();
}

export function stopRealtimeListeners() {
  if (unsubConfig) {
    unsubConfig();
    unsubConfig = null;
  }
  if (unsubJogos) {
    unsubJogos();
    unsubJogos = null;
  }
  state.publicMode = false;
  state.allJogos = [];
  state.jogos = [];
  state.otherContestCount = 0;
  state.legacyHiddenCount = 0;
  state.includeLegacyJogos = false;
  state.config = { ...DEFAULT_BOLAO_CONFIG };
  state.configExists = false;
  state.loadingData = false;
}

/**
 * Loads the public read-only official games list so participants can check
 * their numbers, everyone else's numbers, and draw results with zero login friction.
 */
export async function loadPublicSnapshot(onError) {
  stopRealtimeListeners();
  state.publicMode = true;
  state.loadingData = true;
  state.mobileApostasTab = 'jogos';
  notifyState();

  try {
    const response = await fetch('/data/jogos-publicos.json', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const items = await response.json();
    // Guard against race if user signed in while snapshot was loading
    if (state.user) return;

    state.config = {
      ...DEFAULT_BOLAO_CONFIG,
      chavePix: '',
      pixTitular: '',
      pixBanco: ''
    };
    state.configExists = true;
    state.allJogos = mapPublicPresetToJogos(items, state.config.concurso);
    syncActiveJogos();
    state.loadingData = false;
    notifyState();

    // Non-blocking best-effort lookup for official Caixa draw result
    tryLoadPublicResultado();
  } catch (err) {
    if (state.user) return;
    state.loadingData = false;
    notifyState();
    if (onError) onError('Não foi possível carregar os jogos do bolão.', err);
  }
}

/**
 * Attempts to fetch the official Mega-Sena draw result via same-origin server proxy
 * (avoiding third-party browser CORS errors). Silently stays in waiting state if unpublished.
 * @param {boolean} [force=false]
 * @returns {Promise<{ found: boolean, resultado?: object }>}
 */
export async function tryLoadPublicResultado(force = false) {
  const concurso = Number(state.config?.concurso);
  if (!Number.isInteger(concurso) || concurso < 1) return { found: false };
  if (!force && publicResultAttemptedConcurso === concurso) {
    return { found: Boolean(state.config?.resultado) };
  }
  if (!force && state.config?.resultado && Number(state.config.resultado.concurso) === concurso) {
    return { found: true, resultado: state.config.resultado };
  }

  publicResultAttemptedConcurso = concurso;
  try {
    const response = await fetch(`/api/resultado/${concurso}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store'
    });
    if (response.ok) {
      const data = await response.json();
      if (data?.found && data.resultado && Number(data.resultado.concurso) === Number(state.config?.concurso)) {
        state.config = { ...state.config, resultado: data.resultado };
        notifyState();
        return { found: true, resultado: data.resultado };
      }
      return { found: false };
    }
  } catch {
    // Fallback only on explicit manual click if server proxy is unavailable (e.g. Firebase Hosting)
  }

  if (force) {
    try {
      const resultado = await fetchResultadoEmCascata(concurso);
      if (resultado && Number(resultado.concurso) === Number(state.config?.concurso)) {
        state.config = { ...state.config, resultado };
        notifyState();
        return { found: true, resultado };
      }
    } catch {
      // Draw not yet published
    }
  }
  return { found: false };
}

/**
 * Starts real-time Firestore listeners for config/bolaoAtual and jogos collection.
 */
export function startRealtimeListeners(onError) {
  stopRealtimeListeners();
  state.publicMode = false;
  state.loadingData = true;
  notifyState();

  const configRef = doc(db, 'config', 'bolaoAtual');
  unsubConfig = onSnapshot(
    configRef,
    async (snap) => {
      if (snap.exists()) {
        state.configExists = true;
        state.config = { ...DEFAULT_BOLAO_CONFIG, ...snap.data() };
        state.isAdmin = isAdminUser(state.user, state.config);
        state.isRootAdmin = isRootAdminUser(state.user);
      } else {
        state.configExists = false;
        state.config = { ...DEFAULT_BOLAO_CONFIG };

        // Auto-initialize singleton config on first Admin login
        if (state.isAdmin && !autoSeededOnce) {
          autoSeededOnce = true;
          try {
            await setDoc(configRef, {
              ...DEFAULT_BOLAO_CONFIG,
              updatedAt: serverTimestamp(),
              updatedBy: state.user?.email || 'admin'
            });
          } catch (err) {
            if (onError) onError('Não foi possível inicializar a configuração padrão.', err);
          }
        }
      }
      if (!state.isAdmin && state.mobileApostasTab === 'cartela') {
        state.mobileApostasTab = 'jogos';
      }
      syncActiveJogos();
      state.loadingData = false;
      notifyState();
    },
    (err) => {
      state.loadingData = false;
      if (onError) onError('Erro ao sincronizar configurações do bolão.', err);
      notifyState();
    }
  );

  const jogosQuery = query(collection(db, 'jogos'), orderBy('createdAt', 'asc'));
  unsubJogos = onSnapshot(
    jogosQuery,
    (snapshot) => {
      state.allJogos = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      syncActiveJogos();
      notifyState();
    },
    (err) => {
      if (onError) onError('Erro ao carregar apostas em tempo real.', err);
    }
  );
}

export function setAuthUser(user) {
  state.user = user;
  state.isAdmin = isAdminUser(user, state.config);
  state.isRootAdmin = isRootAdminUser(user);
  state.loadingAuth = false;
  if (!state.isAdmin) {
    if (state.activeView === 'admin' || state.activeView === 'print') {
      state.activeView = 'apostas';
    }
    state.mobileApostasTab = 'jogos';
    if (state.filter === 'pagos' || state.filter === 'pendentes') {
      state.filter = 'todos';
    }
  } else {
    state.mobileApostasTab = 'cartela';
  }
  notifyState();
}
