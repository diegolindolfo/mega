/**
 * Firebase Google OAuth session management (RF-01).
 */
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import { auth, googleProvider } from './firebase-config.js';
import {
  loadPublicSnapshot,
  setAuthUser,
  startRealtimeListeners,
  stopRealtimeListeners
} from './store.js';

/**
 * Initiates Google sign-in via popup with friendly pt-BR error messages.
 * @returns {Promise<void>}
 */
export async function loginWithGoogle() {
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/popup-closed-by-user') {
      throw new Error('Login cancelado antes de concluir.');
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('O navegador bloqueou a janela do Google. Permita popups para entrar.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('Domínio não autorizado no Firebase Authentication.');
    }
    throw new Error('Não foi possível entrar com o Google. Tente novamente.');
  }
}

/**
 * Signs out the current user and cleans up listeners.
 * @returns {Promise<void>}
 */
export async function logoutUser() {
  stopRealtimeListeners();
  await signOut(auth);
}

/**
 * Observes authentication state and manages Firestore real-time subscriptions.
 * When unauthenticated, automatically loads the public official games snapshot.
 * @param {(message: string, err?: unknown) => void} onError
 */
export function initAuthObserver(onError) {
  onAuthStateChanged(auth, (user) => {
    setAuthUser(user);
    if (user) {
      startRealtimeListeners(onError);
    } else {
      loadPublicSnapshot(onError);
    }
  });
}
