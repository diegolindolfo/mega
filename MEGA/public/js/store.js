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
import { filterJogosForConcurso } from './utils.js';

const listeners = new Set();
let unsubConfig = null;
let unsubJogos = null;
let autoSeededOnce = false;

export const state = {
  user: null,
  isAdmin: false,
  isRootAdmin: false,
  loadingAuth: true,
  loadingData: false,
  configExists: false,
  config: { ...DEFAULT_BOLAO_CONFIG },
  allJogos: [],
  jogos: [],
  otherContestCount: 0,
  legacyHiddenCount: 0,
  includeLegacyJogos: false,
  filter: 'todos', // 'todos' | 'meus' | 'pagos' | 'pendentes'
  activeView: 'apostas', // 'apostas' | 'resultados' | 'admin' | 'print'
  mobileApostasTab: 'cartela', // 'cartela' | 'jogos'
  printOptions: {
    onlyPaid: true,
    showName: true,
    sortBy: 'cadastro', // 'cadastro' | 'nome' | 'numerica'
    density: '2col' // '2col' | '1col'
  }
};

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
    state.mobileApostasTab = mobileTab;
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
 * Starts real-time Firestore listeners for config/bolaoAtual and jogos collection.
 */
export function startRealtimeListeners(onError) {
  stopRealtimeListeners();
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
  if (!state.isAdmin && (state.activeView === 'admin' || state.activeView === 'print')) {
    state.activeView = 'apostas';
  }
  notifyState();
}
