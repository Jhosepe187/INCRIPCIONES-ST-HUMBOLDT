// Enlace firmado a la ficha PDF de una matrícula.
// El enlace solo lleva el identificador de la solicitud y una firma HMAC: ningún dato personal
// viaja en la URL. Al abrirlo, el servidor lee la solicitud guardada en Google Sheets y genera
// la ficha en ese momento. Sin la clave del servidor no se puede fabricar un enlace válido.
import {createHmac, timingSafeEqual} from 'node:crypto';

const ID = /^[0-9a-f-]{36}$/i;

function key() {
  const secret = process.env.FICHA_SECRET || process.env.GOOGLE_SCRIPT_SECRET;
  if (!secret) {
    const error = new Error('Falta activar la conexión con Google Sheets en el servidor.');
    error.status = 503;
    throw error;
  }
  // Clave derivada: la firma nunca expone ni reutiliza directamente la clave de Google.
  return createHmac('sha256', secret).update('ficha-matricula-2027').digest();
}

export function signFicha(id) {
  return createHmac('sha256', key()).update(id.toLowerCase()).digest('base64url').slice(0, 22);
}

export function verifyFicha(id, signature) {
  if (!ID.test(id || '') || typeof signature !== 'string' || signature.length !== 22) return false;
  const expected = Buffer.from(signFicha(id));
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export function fichaUrl(base, id) {
  return `${base.replace(/\/+$/, '')}/api/ficha/${id.toLowerCase()}/${signFicha(id)}`;
}

export function fichaFileName(data) {
  const name = (data.estudiantes[0]?.nombre || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `matricula-2027${name ? '-' + name : ''}.pdf`;
}
