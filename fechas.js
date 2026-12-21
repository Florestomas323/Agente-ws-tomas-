// Fecha real para Sofía y revisión de los días y horas que escribe.
//
// Por qué existe: el 2026-12-20 (domingo) Sofía escribió «El domingo te escribo para confirmar»,
// como si fuera sábado. La hora sí le llegaba bien calculada, pero solo como «domingo 20 de
// diciembre, 10:50 a. m.» (sin «hoy», sin año) y en medio de una conversación que había empezado
// el día anterior, sin ninguna marca de cuándo se dijo cada cosa: el modelo se guio por lo que
// la conversación decía de «hoy» y «mañana» el sábado. Ahora:
//   1) cada llamada al modelo lleva «Hoy es domingo, 20 de diciembre de 2026» y qué día es mañana,
//      calculados en ese momento en la zona horaria del prospecto (Georgia: America/New_York;
//      Texas: America/Chicago), y un aviso si la conversación empezó otro día;
//   2) antes de enviar, se revisan los días y horas del mensaje contra el calendario real y el
//      horario de citas (ajustes.horarioAtencion); si algo no cuadra, se le pide al modelo que lo
//      corrija una vez (agente.js).
import { DateTime } from 'luxon'
import { ajustes } from './config.js'

const CLAVE_DIA = ['', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo']
const NOMBRE_DIA = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']
const MESES = ['', 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const MONTHS = ['', 'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

// palabra (sin acentos, minúsculas) → número de día ISO (1 = lunes … 7 = domingo)
const DIA_DE = {
  lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6, domingo: 7,
  monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6, sunday: 7
}
const MES_DE = Object.fromEntries([...MESES.slice(1).map((m, i) => [m, i + 1]), ...MONTHS.slice(1).map((m, i) => [m, i + 1]), ['setiembre', 9]])

const sinAcentos = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const ahoraEn = (tz, ahora) => (ahora ? DateTime.fromMillis(+ahora) : DateTime.now()).setZone(tz)

/** «domingo, 20 de diciembre de 2026» */
export const fechaLarga = (dt) => `${NOMBRE_DIA[dt.weekday]}, ${dt.day} de ${MESES[dt.month]} de ${dt.year}`
/** «lunes 21 de diciembre» */
export const fechaCorta = (dt) => `${NOMBRE_DIA[dt.weekday]} ${dt.day} de ${MESES[dt.month]}`
const hora12 = (dt) => dt.setLocale('es').toFormat('h:mm a').replace(/[\u00a0\u202f]/g, ' ')

/**
 * Qué día es hoy para el prospecto, calculado ahora mismo en su zona horaria.
 * @param {string} tz zona IANA del prospecto (America/New_York, America/Chicago…)
 * @param {number|Date} [ahora] solo para pruebas
 */
export function fechaDeHoy (tz, ahora) {
  const hoy = ahoraEn(tz, ahora)
  const manana = hoy.plus({ days: 1 })
  return {
    tz,
    iso: hoy.toISODate(),
    diaSemana: NOMBRE_DIA[hoy.weekday],
    numeroDia: hoy.weekday,
    hoy: `Hoy es ${fechaLarga(hoy)}`,
    hora: hora12(hoy),
    manana: fechaCorta(manana),
    dt: hoy
  }
}

/**
 * Líneas de fecha para el contexto de Sofía: hoy (con año), la hora y qué día es mañana, y,
 * si la conversación empezó otro día, que lo dicho entonces con «hoy» o «mañana» ya no vale.
 * @param {string} tz
 * @param {{t?: number}[]} [historial]
 * @param {number|Date} [ahora]
 */
export function contextoFecha (tz, historial = [], ahora) {
  const f = fechaDeHoy(tz, ahora)
  const lineas = [
    `${f.hoy} (son las ${f.hora}, hora local del cliente, zona ${tz}). Mañana es ${f.manana}. ` +
      'Esta es la fecha real: úsala SIEMPRE para decir qué día es hoy, mañana o cualquier fecha, no la deduzcas de la conversación. ' +
      `Si algo es hoy, di «hoy» (no «el ${f.diaSemana}»); para otros días di el día con su fecha (ej.: «el ${f.manana}»).`
  ]
  const primero = (historial || []).find(h => Number.isFinite(h?.t))
  if (primero) {
    const inicio = DateTime.fromMillis(primero.t).setZone(tz)
    const dias = Math.round(f.dt.startOf('day').diff(inicio.startOf('day'), 'days').days)
    if (dias >= 1) {
      lineas.push(`La conversación empezó el ${fechaCorta(inicio)} (${dias === 1 ? 'ayer' : 'hace ' + dias + ' días'}): lo que se dijo entonces con «hoy», «mañana» o un día de la semana se refería a ESE día, no a hoy.`)
    }
  }
  return lineas.join('\n')
}

/** Ventana de inicio de citas de un día ISO (1–7) según ajustes.horarioAtencion, en minutos desde medianoche */
function ventanaDelDia (numeroDia) {
  const h = ajustes.horarioAtencion?.[CLAVE_DIA[numeroDia]]
  if (!Array.isArray(h) || h.length < 2) return null
  const [desde, hasta] = h.map(t => { const [hh, mm] = String(t).split(':').map(Number); return hh * 60 + (mm || 0) })
  return { desde, hasta, texto: `${h[0]} a ${h[1]}` }
}

/** Momento del recordatorio del día anterior (ajustes.recordatorio.hora, hora local del cliente) */
export function momentoRecordatorio (inicioISO, tz) {
  const [hh, mm] = String(ajustes.recordatorio?.hora || '12:00').split(':').map(Number)
  return DateTime.fromISO(inicioISO).setZone(tz).minus({ days: 1 }).set({ hour: hh, minute: mm || 0, second: 0, millisecond: 0 })
}

/**
 * Cuándo le escribirá Sofía para confirmar una cita recién agendada, dicho desde hoy:
 * «hoy a las 12:00 p. m.», «mañana lunes 21 de diciembre a las 12:00 p. m.», «el jueves 24 de
 * diciembre…», o '' si no habrá recordatorio (desactivado, o la cita es tan pronto que ese
 * momento ya pasó: manejador.js solo lo manda si la cita se creó antes de ese momento).
 */
export function cuandoRecordatorio (inicioISO, tz, ahora) {
  if (ajustes.recordatorio?.activo === false) return ''
  const hoy = ahoraEn(tz, ahora)
  const m = momentoRecordatorio(inicioISO, tz)
  if (!m.isValid || +m <= +hoy) return ''
  const dias = Math.round(m.startOf('day').diff(hoy.startOf('day'), 'days').days)
  const cuando = dias === 0 ? 'hoy' : dias === 1 ? `mañana ${fechaCorta(m)}` : `el ${fechaCorta(m)}`
  return `${cuando} a las ${hora12(m)}`
}

/** Nota para la IA sobre el recordatorio de una cita (para el resultado de agendar/reprogramar) */
export function notaRecordatorio (inicioISO, tz, ahora) {
  const cuando = cuandoRecordatorio(inicioISO, tz, ahora)
  return cuando
    ? ` Si le dices que le escribirás para confirmar, di exactamente cuándo: ${cuando} (no lo cambies por otro día).`
    : ' No habrá recordatorio previo porque la cita es muy pronto: NO le digas que le escribirás antes para confirmar.'
}

const RE_DIA = '(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const RE_MES = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|january|february|march|april|may|june|july|august|september|october|november|december)'

/** La fecha con ese número de día (y mes, si se dio) más cercana a hoy, entre ayer y dos meses adelante */
function resolverFecha (hoy, dia, mes) {
  for (let i = -1; i <= 62; i++) {
    const d = hoy.plus({ days: i })
    if (d.day === dia && (!mes || d.month === mes)) return d
  }
  return null
}

/** Hora (24 h, en minutos) de «a las 6 de la tarde», «a las 11:00 a. m.», «at 5 pm»; null si no se entiende */
function aMinutos (hh, mm, marca) {
  let h = Number(hh)
  if (!Number.isFinite(h) || h > 23) return null
  const m = sinAcentos(marca).replace(/[\s.]/g, '')
  if (/^(pm|delatarde|delanoche)$/.test(m)) { if (h < 12) h += 12 } else if (/^(am|delamanana)$/.test(m)) { if (h === 12) h = 0 } else if (/^delmediodia$/.test(m)) { h = 12 } else if (!m && h >= 1 && h <= 8) h += 12 // «a las 6» = 6 de la tarde (no hay citas a las 6 a. m.)
  return h * 60 + (Number(mm) || 0)
}

/**
 * Revisa los días y horas que Sofía va a enviar, contra el calendario real (en la zona del cliente)
 * y el horario de citas. Devuelve la lista de problemas (vacía si todo cuadra), cada uno con
 * { tipo, detalle }; el detalle está pensado para la nota interna de corrección (no lleva datos
 * del cliente).
 *   - dia_fecha: «lunes 22» cuando el 22 es martes
 *   - hoy_manana: «mañana domingo» cuando mañana es lunes (o «hoy …» con otro día)
 *   - hoy_ambiguo: «el domingo» sin fecha cuando HOY es domingo (el error del 2026-12-20)
 *   - fuera_horario: «el domingo a las 11 a. m.» cuando el domingo las citas son de 14:00 a 17:00
 */
export function revisarFechas (texto, tz, ahora) {
  const problemas = []
  if (!texto) return problemas
  const hoy = ahoraEn(tz, ahora).startOf('day')
  const plano = String(texto)
  const visto = new Set()
  const agregar = (tipo, detalle) => { if (!visto.has(detalle)) { visto.add(detalle); problemas.push({ tipo, detalle }) } }

  // 1) día de la semana + número de día (con o sin mes): «lunes 21 de diciembre», «Monday, December 21»
  const reEs = new RegExp(`\\b${RE_DIA},?\\s+(\\d{1,2})(?!\\d)(?!\\s*(?::|a\\.|p\\.|am\\b|pm\\b|de la|hrs?\\b|horas?))(?:\\s+de\\s+${RE_MES})?`, 'gi')
  const reEn = new RegExp(`\\b${RE_DIA},?\\s+${RE_MES}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi')
  const fechasDichas = []
  const revisarFecha = (diaNombre, num, mesNombre, indice) => {
    const nombrado = DIA_DE[sinAcentos(diaNombre)]
    const mes = mesNombre ? MES_DE[sinAcentos(mesNombre)] : 0
    const fecha = resolverFecha(hoy, Number(num), mes)
    if (!fecha) return
    fechasDichas.push(indice)
    if (fecha.weekday !== nombrado) {
      agregar('dia_fecha', `Escribiste «${diaNombre} ${num}»${mes ? ' de ' + MESES[mes] : ''}, pero el ${fecha.day} de ${MESES[fecha.month]} de ${fecha.year} es ${NOMBRE_DIA[fecha.weekday]}.`)
    }
  }
  for (const m of plano.matchAll(reEs)) revisarFecha(m[1], m[2], m[3], m.index)
  for (const m of plano.matchAll(reEn)) revisarFecha(m[1], m[3], m[2], m.index)

  // 2) «hoy <día>» / «mañana <día>» que no corresponden
  const manana = hoy.plus({ days: 1 })
  for (const m of plano.matchAll(new RegExp(`\\b(hoy|today|ma[ñn]ana|tomorrow)\\b,?\\s+(?:es\\s+|is\\s+|el\\s+)?${RE_DIA}`, 'gi'))) {
    const antes = sinAcentos(plano.slice(Math.max(0, m.index - 4), m.index))
    const palabra = sinAcentos(m[1])
    if (/la\s$/.test(antes) && palabra === 'manana') continue // «de la mañana domingo»: es la hora, no el día
    const esHoy = palabra === 'hoy' || palabra === 'today'
    const real = esHoy ? hoy : manana
    if (DIA_DE[sinAcentos(m[2])] !== real.weekday) {
      agregar('hoy_manana', `Escribiste «${m[1]} ${m[2]}», pero ${esHoy ? 'hoy' : 'mañana'} es ${fechaCorta(real)}.`)
    }
  }

  // 3) el día de HOY nombrado como si fuera otro («el domingo te escribo» siendo domingo)
  for (const m of plano.matchAll(new RegExp(`\\b(el|este|this|on)\\s+${RE_DIA}\\b(?!,?\\s+\\d)(?!,?\\s+${RE_MES})`, 'gi'))) {
    if (DIA_DE[sinAcentos(m[2])] !== hoy.weekday) continue
    agregar('hoy_ambiguo', `Escribiste «${m[1]} ${m[2]}», pero hoy es ${NOMBRE_DIA[hoy.weekday]}: si es hoy, di «hoy»; si es el de la semana próxima, di la fecha (${fechaCorta(hoy.plus({ days: 7 }))}).`)
  }

  // 4) día + hora fuera del horario de citas de ese día: «el domingo a las 11 de la mañana»
  const reDiaSolo = new RegExp(`\\b${RE_DIA}\\b`, 'gi')
  const dias = [...plano.matchAll(reDiaSolo)].map(m => ({ i: m.index, fin: m.index + m[0].length, n: DIA_DE[sinAcentos(m[1])], nombre: m[1] }))
  const reHora = /\b(?:a\s+las|a\s+la|at)\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?\s?m\.?|p\.?\s?m\.?|de\s+la\s+ma[ñn]ana|de\s+la\s+tarde|de\s+la\s+noche|del\s+mediod[ií]a)?/i
  dias.forEach((d, k) => {
    // fin de la frase: ? ! salto de línea o un punto que no sea de «a. m.» / «p. m.»
    const finFrase = plano.slice(d.fin).search(/[?!\n]|(?<![apm])\.(?=\s|$)/i)
    const hasta = Math.min(dias[k + 1]?.i ?? plano.length, finFrase < 0 ? plano.length : d.fin + finFrase)
    const trozo = plano.slice(d.fin, hasta)
    const h = trozo.match(reHora)
    if (!h) return
    const minutos = aMinutos(h[1], h[2], h[3] || '')
    const v = ventanaDelDia(d.n)
    if (minutos == null) return
    if (!v) agregar('fuera_horario', `Propusiste el ${d.nombre} a las ${h[1]}${h[2] ? ':' + h[2] : ''}, pero ese día no hay citas.`)
    else if (minutos < v.desde || minutos > v.hasta) agregar('fuera_horario', `Propusiste el ${d.nombre} a las ${h[1]}${h[2] ? ':' + h[2] : ''}${h[3] ? ' ' + h[3] : ''}, pero ese día las citas son de ${v.texto} (hora local).`)
  })
  return problemas
}

/** Nota interna para que el modelo corrija su mensaje (sin datos del cliente) */
export function notaCorreccionFechas (problemas, tz, ahora) {
  const f = fechaDeHoy(tz, ahora)
  return 'NOTA INTERNA (no la escribió el cliente): antes de enviar tu mensaje lo revisé (fechas, siguiente paso y frases prohibidas) y hay algo que corregir. ' +
    `${f.hoy} y mañana es ${f.manana} (hora local del cliente).\n` +
    problemas.map(p => '- ' + p.detalle).join('\n') +
    '\nReescribe tu mensaje completo corrigiendo SOLO eso (mismo idioma y mismo tono; lo demás igual). Usa los días y horas exactos que te dieron las herramientas; si no tienes uno, no lo inventes. Responde solo con el mensaje para el cliente.'
}

/** « (hoy)» / « (mañana)» si la fecha cae hoy o mañana para el cliente; '' si no */
export function relativoAHoy (inicioISO, tz, ahora) {
  const dias = Math.round(DateTime.fromISO(inicioISO).setZone(tz).startOf('day').diff(ahoraEn(tz, ahora).startOf('day'), 'days').days)
  return dias === 0 ? ' (hoy)' : dias === 1 ? ' (mañana)' : ''
}
