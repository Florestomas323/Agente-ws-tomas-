// Regalo de bienvenida: el prospecto elige entre girar la ruleta o un premio sorpresa que se le
// lleva a su casa (se entrega en la visita, sin compromiso). Aquí vive todo lo de la ruleta:
//  - el código personal de 6 caracteres (sale del número del cliente, siempre el mismo);
//  - la URL base, en UN solo lugar: variable RULETA_URL (Railway) o "ruletaUrl" en ajustes.
//    Vacía por defecto: sin una URL https válida no se manda ningún enlace (nunca se inventa);
//  - la lectura del mensaje con el que el cliente vuelve de la ruleta (español e inglés).
import crypto from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ajustes } from './config.js'

/** Sin caracteres que se confunden al leerlos o dictarlos: ni 0/O, ni 1/I/L */
export const ALFABETO_CODIGO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
const LARGO_CODIGO = 6

export const OPCIONES_REGALO = {
  ruleta: { es: 'Girar la ruleta', en: 'Spin the wheel' },
  sorpresa: { es: 'Premio sorpresa a domicilio', en: 'Surprise gift delivered at home' },
  sin_elegir: { es: 'No eligió', en: 'No choice' }
}
export const textoEleccion = (opcion) => OPCIONES_REGALO[opcion]?.es || ''

/**
 * Código personal de la ruleta: 6 caracteres de ALFABETO_CODIGO sacados del número del cliente
 * (solo sus dígitos, así "+1 (470) 310-4825" y "14703104825" dan lo mismo).
 */
export function codigoRuleta (telefono) {
  const d = String(telefono || '').replace(/\D/g, '')
  if (!d) return ''
  const h = crypto.createHash('sha256').update('royal-cita-ruleta:' + d).digest()
  let codigo = ''
  for (let i = 0; i < LARGO_CODIGO; i++) codigo += ALFABETO_CODIGO[h[i] % ALFABETO_CODIGO.length]
  return codigo
}

/**
 * URL base de la ruleta, o '' si no hay una válida. Primero RULETA_URL, después ajustes.ruletaUrl.
 * Válida = https, con un dominio de verdad (con punto, sin espacios ni marcadores tipo
 * "TU-DOMINIO"), sin usuario/contraseña, sin "?" ni "#" (el código se agrega aquí).
 */
export function urlRuleta (env = process.env, aj = ajustes) {
  const crudo = String(env?.RULETA_URL || '').trim() || String(aj?.ruletaUrl || '').trim()
  return validarUrlBase(crudo)
}

export function validarUrlBase (crudo) {
  if (!crudo || /\s|[<>{}]/.test(crudo) || /[?#]/.test(crudo)) return ''
  let u
  try { u = new URL(crudo) } catch { return '' }
  if (u.protocol !== 'https:' || u.username || u.password) return ''
  const host = u.hostname.toLowerCase()
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return ''
  if (/(^|\.)(example\.(com|org|net)|localhost|invalid|test)$/.test(host) || /tu-?dominio|your-?domain|pendiente|xxx/.test(host)) return ''
  return (u.origin + u.pathname).replace(/\/+$/, '')
}

/** Número del cliente para su código (si no se sabe, los dígitos de su chat: siempre el mismo) */
export const telefonoRuleta = (chat) => chat?.telefono || String(chat?.id || '').split('@')[0].split(':')[0]

/**
 * Foto que acompaña el enlace: el enlace solo, en WhatsApp, puede llegar sin vista previa; por eso
 * sale como mensaje de imagen con el enlace en el texto al pie. Es la imagen oficial para
 * compartir de la ruleta (og-regalo.png de ruleta-cocina), guardada en el repo: no depende de la red.
 */
export const ARCHIVO_IMAGEN_RULETA = fileURLToPath(new URL('./assets/og-regalo.png', import.meta.url))
let imagenEnMemoria = null
export function imagenRuleta () {
  if (imagenEnMemoria) return imagenEnMemoria
  try { imagenEnMemoria = fs.readFileSync(ARCHIVO_IMAGEN_RULETA) } catch { return null }
  return imagenEnMemoria
}

/** Texto al pie de la foto: el enlace completo (WhatsApp lo vuelve clicable), en el idioma del cliente */
export function textoEnlaceRuleta (enlace, idioma = 'es') {
  return idioma === 'en'
    ? `🎁 Spin your wheel and discover your gift: ${enlace}`
    : `🎁 Gira tu ruleta y descubre tu regalo: ${enlace}`
}

/** Enlace personal: <base>/?c=CODIGO, o '' si falta la URL o el número */
export function enlaceRuleta (telefono, base = urlRuleta()) {
  const codigo = codigoRuleta(telefono)
  return base && codigo ? `${base}/?c=${codigo}` : ''
}

/**
 * Mensaje con el que el cliente vuelve de la ruleta (lo que siga después del código, como
 * «Quiero agendar mi cita para recibir mi regalo.», no estorba; saltos de línea y espacios extra tampoco):
 *   «Hola, participé en la ruleta y gané: <PREMIO> (código <CODIGO>). Quiero agendar mi cita para recibir mi regalo.»
 *   «Hi, I played the roulette and won: <PRIZE> (code <CODE>). I want to schedule my appointment to receive my gift.»
 *   (y variantes: wheel, spun, took part)
 * @returns {{nombre:string, codigo:string, origen:'ruleta', pideCita?:true}|null}
 */
export function leerRegresoRuleta (texto) {
  const t = String(texto || '').replace(/\s+/g, ' ').trim()
  if (!t || t.length > 400) return null
  const es = t.match(/particip[eé]\s+en\s+la\s+ruleta\s+y\s+gan[eé]\s*[:\-]?\s*(.+?)\s*\(\s*c[oó]digo\s*[:#]?\s*([A-Za-z0-9-]{4,16})\s*\)/i)
  const en = t.match(/(?:played|participated\s+in|took\s+part\s+in|spun)\s+(?:the\s+)?(?:roulette|prize\s+wheel|wheel)(?:\s+wheel)?\s+and\s+(?:I\s+)?won\s*[:\-]?\s*(.+?)\s*\(\s*code\s*[:#]?\s*([A-Za-z0-9-]{4,16})\s*\)/i)
  const m = es || en
  if (!m) return null
  const nombre = m[1].replace(/^(un|una|el|la|a|an|the)\s+/i, '').replace(/[.,;:!¡\s]+$/, '').trim()
  if (!nombre || nombre.length > 80 || !/\p{L}{2}/u.test(nombre)) return null
  const pideCita = /\b(quiero|quisiera|deseo)\s+agendar|agendar\s+mi\s+cita|\b(want|would\s+like)\s+to\s+(schedule|book)|(schedule|book)\s+my\s+appointment/i.test(t.slice(m.index + m[0].length))
  return { nombre, codigo: m[2].toUpperCase(), origen: 'ruleta', ...(pideCita ? { pideCita: true } : {}) }
}
