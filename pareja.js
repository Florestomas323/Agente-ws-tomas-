// Cierre ante la pregunta de la pareja (regla de Tomás, 2026-12-20). Funciones puras sobre el chat
// de UN cliente: no guardan estado ni mezclan tenants (vale igual para Impact y APC).
//
// Sofía pregunta si el esposo/la pareja podrá estar en la cita. Si el prospecto NO contesta esa
// pregunta (silencio, o solo «ok»/«gracias») o dice que NO podrá estar, no se insiste ni se pone en
// riesgo la cita: sale UN mensaje final de confirmación con el día y la hora reales de su cita y se
// cierra. Si dice que SÍ estará, el flujo sigue como siempre.
import { DateTime } from 'luxon'

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[\u2018\u2019`´]/g, "'").toLowerCase().replace(/\s+/g, ' ').trim()

// la pregunta de Sofía: alguien de la pareja + estar presente / acompañar
const QUIEN = /\b(pareja|espos[oa]|marido|mujer|husband|wife|partner|spouse|significant other)\b/
const ESTAR = /\b(estar\w*|este|esten|presentes?|acompan\w*|junt[oa]s|ambos|los dos|participa\w*|venir|vendra\w*|vengan?|unirse|be there|be present|be home|join\w*|attend\w*|come|with you)\b/
/** ¿Este mensaje del equipo es la pregunta de si la pareja podrá estar? */
export function esPreguntaPareja (texto) {
  const t = norm(texto)
  return t.includes('?') && QUIEN.test(t) && ESTAR.test(t)
}

const esEquipo = (h) => h?.rol === 'bot' || h?.rol === 'tomas'

/** Mensajes del cliente aún sin respuesta y el bloque del equipo justo antes de ellos */
function partes (historial = []) {
  const h = Array.isArray(historial) ? historial : []
  let i = h.length - 1
  while (i >= 0 && h[i]?.rol === 'cliente') i--
  const cliente = h.slice(i + 1)
  let j = i
  while (j >= 0 && esEquipo(h[j])) j--
  return { cliente, equipo: h.slice(j + 1, i + 1) }
}

/** Silencio: Sofía (o el equipo) fue la última en escribir y en ese bloque está la pregunta de la pareja */
export function preguntaParejaSinRespuesta (historial = []) {
  const { cliente, equipo } = partes(historial)
  return !cliente.length && equipo.some(m => esPreguntaPareja(m.texto))
}

// respuestas del cliente (texto normalizado): primero las frases claras, después la palabra suelta del inicio
const NO_CLARO = /\b(no (va|van|puede|pueden|podra|podran|podria|creo|estara|estaran|alcanza|llega|sale|esta)|tampoco|trabaja\w*|esta trabajando|sale tarde|no vive|no tengo (pareja|espos[oa]|marido)|solter[oa]|divorciad[oa]|viud[oa]|vivo sol[oa]|solo yo|nada mas yo|sol[oa] yo|yo sol[oa]|estare sol[oa]|just me|only me|i'?ll be alone|by myself|i'?m single|he works|she works|he'?s working|she'?s working|can'?t|cannot|won'?t|will not|not (available|home|there|able)|unfortunately)\b/
const SI_CLARO = /\b(si (va|van|puede|pueden|podra|podran|estara|estaran|estaremos|estamos)|ahi (estara|estaremos|estamos)|los dos|ambos|juntos|estaremos|vamos a estar|we'?ll (both )?be|we will|both of us|he will|she will|he can|she can|he'?ll be|she'?ll be)\b/
const NO_INICIO = /^[¿¡\s]*(no|nop|nel|nah|nope)\b/
const SI_INICIO = /^[¿¡\s]*(si|sip|sii|claro|yes|yeah|yep|sure|of course|por supuesto)\b/
// acuse sin contestar la pregunta («ok», «gracias», «perfecto», un emoji…)
const PALABRA_ACUSE = '(?:ok(?:ay|ey|i)?|va|vale|listo|perfecto|excelente|genial|super|bueno|de acuerdo|entendido|gracias|muchas gracias|mil gracias|no hay problema|thanks|thank you|thx|great|perfect|got it|cool|sounds good|good|nice|no problem)'
const ACUSE = new RegExp(`^(?:${PALABRA_ACUSE}(?: ${PALABRA_ACUSE})*)?$`)

/**
 * La pregunta de la pareja fue lo último del equipo y el cliente ya contestó: ¿qué contestó?
 * @returns {null|'si'|'no'|'sin_respuesta'|'otro'} null si la pregunta pendiente no es esa
 */
export function respuestaPareja (historial = []) {
  const { cliente, equipo } = partes(historial)
  if (!cliente.length || !equipo.some(m => esPreguntaPareja(m.texto))) return null
  const t = norm(cliente.map(c => c.texto).join(' '))
  if (!t || /^\[sticker\]$/.test(t)) return 'sin_respuesta'
  if (NO_CLARO.test(t)) return 'no'
  if (SI_CLARO.test(t)) return 'si'
  if (NO_INICIO.test(t) && !/^no (problem|hay problema|te preocupes)/.test(t)) return 'no'
  if (SI_INICIO.test(t)) return 'si'
  if (ACUSE.test(t.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim())) return 'sin_respuesta'
  return 'otro'
}

/** ¿Este caso lleva el cierre? (no contestó lo de la pareja o dijo que no) */
export const llevaCierre = (resp) => resp === 'no' || resp === 'sin_respuesta'

/** El mensaje final, con el día y la hora reales de su cita, en su idioma */
export function textoCierrePareja (cita, idioma = 'es') {
  const tz = cita?.tzCliente || cita?.zonaHoraria || 'America/Chicago'
  const dt = DateTime.fromISO(cita.inicio, { setZone: true }).setZone(tz)
  // luxon/ICU separa «p. m.»/«PM» con espacios finos: en WhatsApp van espacios normales
  const f = (d, formato) => d.toFormat(formato).replace(/[\u00a0\u202f]/g, ' ')
  if (idioma === 'en') {
    const e = dt.setLocale('en-US')
    return `No problem 😊 See you on ${f(e, 'cccc, LLLL d')} at ${f(e, 'h:mm a')} to deliver your gift, and along with your gift we'll share some health information and show you our new catalog, with no obligation at all. Thank you!`
  }
  const s = dt.setLocale('es')
  return `No pasa nada 😊 Nos vemos el ${f(s, "cccc d 'de' LLLL")} a las ${f(s, 'h:mm a')} para entregarte tu regalo, y junto con el regalo te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso. ¡Gracias!`
}

const EJEMPLO = 'No pasa nada 😊 Nos vemos el [día] a las [hora] para entregarte tu regalo, y junto con el regalo te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso. ¡Gracias!'

/** Instrucción del prompt según lo que contestó (o «» si no aplica) */
export function notaPareja (historial = [], { tieneCita = false, cerrado = false } = {}) {
  if (cerrado) return 'Ya le enviaste el mensaje final de confirmación de su cita: no le vuelvas a preguntar por su pareja ni insistas con nada; si escribe, contesta lo que pregunte y despídete con amabilidad.'
  const r = respuestaPareja(historial)
  if (!r) return ''
  // la pareja nunca frena la cita: si dijo que sí y aún no estaba agendada, se agenda ya
  if (r === 'si') return tieneCita ? '' : 'AHORA: dijo que su pareja sí estará. Si su cita todavía no está agendada y ya tienes la dirección y la fecha y hora, agéndala ya con agendar_cita (en notas: estará la pareja) y confírmasela.'
  const agenda = tieneCita ? '' : 'Si su cita todavía no está agendada, agéndala YA con agendar_cita con el día, la hora y la dirección que ya acordaron (consulta antes ese horario con consultar_disponibilidad con fecha y hora) y pon en notas que la pareja no estará. '
  const que = r === 'no' ? 'contestó que su pareja NO podrá estar' : r === 'otro' ? 'no contestó si su pareja podrá estar (habló de otra cosa)' : 'no contestó si su pareja podrá estar'
  return `AHORA: le preguntaste si su pareja podrá estar en la cita y ${que}. NO insistas ni vuelvas a preguntar por la pareja, y no pongas en riesgo la cita. ${agenda}` +
    `${r === 'otro' ? 'Contesta primero lo que te dijo y luego ' : ''}despídete con UN mensaje final de confirmación con esta idea, con el día y la hora reales de su cita y en su idioma: «${EJEMPLO}». Sin más preguntas.`
}

/** Nota interna para el cierre por silencio cuando la cita aún no estaba agendada */
export const NOTA_CIERRE_SILENCIO = 'NOTA INTERNA (no la escribió el cliente): no contestó si su pareja podrá estar en la cita. No se lo vuelvas a preguntar. ' +
  'Si su cita todavía no está agendada, agéndala ahora con agendar_cita con el día, la hora y la dirección que ya acordaron (consulta antes ese horario con consultar_disponibilidad con fecha y hora) y pon en notas que no confirmó si estará la pareja. ' +
  'Después escribe UN mensaje final de confirmación, sin preguntas.'
