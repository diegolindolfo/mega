/**
 * Firebase Google OAuth session management (RF-01).
 */
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import { auth, firebaseConfig, googleProvider } from './firebase-config.js';
import {
  loadPublicSnapshot,
  setAuthUser,
  startRealtimeListeners,
  stopRealtimeListeners
} from './store.js';
import { formatAuthError } from './utils.js';

/**
 * Checks whether the app is running inside an embedded iframe (e.g., preview frame).
 * @returns {boolean}
 */
export function isInIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function buildAuthError(err) {
  const info = formatAuthError(err, window.location.hostname, firebaseConfig.projectId);
  const error = new Error(info.message);
  error.code = info.code;
  error.authInfo = info;
  return error;
}

/**
 * Initiates Google sign-in via popup (primary) with structured pt-BR error diagnostics.
 * Automatically falls back to redirect ONLY on top-level browsers when popups are unsupported.
 * @returns {Promise<import('firebase/auth').User|null>}
 */
export async function loginWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result?.user || null;
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/operation-not-supported-in-this-environment' && !isInIframe()) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw buildAuthError(err);
  }
}

/**
 * Explicit redirect sign-in fallback for top-level mobile browsers / standalone PWAs when popups are blocked.
 * @returns {Promise<void>}
 */
export async function loginWithGoogleRedirect() {
  try {
    await signInWithRedirect(auth, googleProvider);
  } catch (err) {
    throw buildAuthError(err);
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
  getRedirectResult(auth).catch((err) => {
    if (err && onError) {
      const info = formatAuthError(err, window.location.hostname, firebaseConfig.projectId);
      onError(info.message, err);
    }
  });

  onAuthStateChanged(auth, (user) => {
    setAuthUser(user);
    if (user) {
      startRealtimeListeners(onError);
    } else {
      loadPublicSnapshot(onError);
    }
  });
}
