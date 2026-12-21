/**
 * Firebase initialization and application constants for Bolão Mega-Sena.
 */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  connectAuthEmulator
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js';
import {
  getFirestore,
  connectFirestoreEmulator
} from 'https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js';
import { resolveAdminRole } from './utils.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyCtz0Wvq_yy83bZRDQN7xYl8CiABhDUGN4',
  authDomain: 'bolao-megasena-dl.firebaseapp.com',
  projectId: 'bolao-megasena-dl',
  storageBucket: 'bolao-megasena-dl.firebasestorage.app',
  messagingSenderId: '876988576685',
  appId: '1:876988576685:web:a313ebef3b5f3ab3852724'
};

/**
 * Verified Google emails allowed to access Admin controls.
 * Remember to keep this list synchronized with firestore.rules -> isAdmin().
 */
export const ADMIN_EMAILS = [
  'diegolindolfo100@gmail.com'
];

export const PARTICIPANTES_CONFIRMADOS = [
  'Aline',
  'Aparecida',
  'Atila',
  'Carla Vanessa',
  'Cecília',
  'Cristiano',
  'Dalvan',
  'Daniele',
  'Diego',
  'Edvone',
  'Eliane',
  'Erantelma',
  'Gabriel',
  'Iris Stela',
  'Isac',
  'Ismael',
  'Ivana',
  'Lena',
  'Leninha',
  'Lenisvaldo',
  'Leonor',
  'Livania',
  'Luan',
  'Mara',
  'Margarida',
  'Maria Linhares',
  'Marileuda',
  'Rayanne',
  'Renata',
  'Savana',
  'Talles',
  'Vanuzia',
  'Vaval',
  'Wellignton'
];

export const DEFAULT_BOLAO_CONFIG = {
  titulo: 'Mega da Virada 2026',
  concurso: 3100,
  aberto: true,
  dezenasPorJogo: 6,
  maxJogosPorUsuario: 10,
  valorCota: 5,
  chavePix: '88997129343',
  pixTitular: 'Francisco Ismael Rodrigues Vitor',
  pixBanco: 'PicPay',
  adminEmails: [],
  resultado: null
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Optional local emulator connection via ?emulator=1 on localhost
const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
const useEmulators = isLocalhost && new URLSearchParams(window.location.search).get('emulator') === '1';

if (useEmulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

/**
 * Checks whether a Firebase User belongs to the Admin whitelist (root or dynamic config).
 * @param {import('firebase/auth').User|null} user
 * @param {object|null} [config]
 * @returns {boolean}
 */
export function isAdminUser(user, config = null) {
  return resolveAdminRole(user?.email, ADMIN_EMAILS, config?.adminEmails).isAdmin;
}

/**
 * Checks whether a Firebase User is a root admin (can manage adminEmails).
 * @param {import('firebase/auth').User|null} user
 * @returns {boolean}
 */
export function isRootAdminUser(user) {
  return resolveAdminRole(user?.email, ADMIN_EMAILS, []).isRootAdmin;
}
