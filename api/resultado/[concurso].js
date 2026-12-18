import { fetchResultadoEmCascata } from '../../MEGA/public/js/resultados.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ found: false, error: 'Método não permitido.' });
  }

  const concurso = Number(req.query?.concurso);
  if (!Number.isInteger(concurso) || concurso < 1 || concurso > 999999) {
    return res.status(400).json({ found: false, error: 'Número do concurso inválido.' });
  }

  res.setHeader('Cache-Control', 'no-store');
  try {
    const resultado = await fetchResultadoEmCascata(concurso);
    return res.status(200).json({ found: true, resultado });
  } catch {
    return res.status(200).json({ found: false });
  }
}
