// Objeciones con manejo propio (aprendidas de conversaciones reales). Funciones puras sobre el
// texto del cliente: no guardan estado ni mezclan tenants.
//
// «Mala experiencia anterior»: «No gracias, la otra vez me hicieron lo mismo, había ganado también
// y sí vino el vendedor pero nunca me entregó nada» (Impact, 2026-12-19). Es una OBJECIÓN, no un
// «no» definitivo. Manejo: empatía → garantía de que quien lo visite SÍ le entrega el regalo que
// ganó → somos una oficina muy seria en eso → retomar la cita sin presionar de más.

const sinAcentos = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2018\u2019`´]/g, "'").toLowerCase()

// algo que ya le pasó antes
const ANTES = /\b(la otra vez|otra vez|la vez pasada|una vez|antes|hace (un|unos|tiempo|anos?|meses)|el ano pasado|ya me (paso|hicieron|han hecho)|me (hicieron|han hecho|paso) lo mismo|ya me ha pasado|last time|before|once|same (thing )?(to|with) me|happened to me|already (happened|did))\b/
// no le entregaron / no cumplieron
const NO_CUMPLIERON = /\b(nunca|jamas|no) (me )?(lo |la |los |nada )?(entreg\w*|dio|dieron|trajo|trajeron|llego|llegaron|cumpli\w*|mandaron|enviaron|recibi\w*)|nunca (vi|tuve) (el|mi|ningun) (regalo|premio)|me (quedaron|dejaron) (mal|esperando)|never (delivered|gave|brought|sent|got|received|showed)|did ?n'?t (deliver|give|bring|send|get|receive)|no(thing)? (was )?(delivered|given)|they (lied|scammed)\b/
// de qué se trataba: un regalo o premio que ganó, o el vendedor que vino
const REGALO_O_VENDEDOR = /\b(regalo|premio|gane|ganado|habia ganado|me gane|sorteo|vendedor\w*|vino|vinieron|gift|prize|won|win|salesperson|salesman|sales rep|came|visited)\b/

/** ¿El texto cuenta una mala experiencia anterior (ganó, vino el vendedor y no le entregaron)? */
export function objecionMalaExperiencia (texto) {
  const t = sinAcentos(texto)
  if (!NO_CUMPLIERON.test(t)) return false
  return ANTES.test(t) || REGALO_O_VENDEDOR.test(t)
}

/** Mensajes del cliente que todavía no tienen respuesta (después del último de Sofía o del equipo) */
function sinContestar (historial = []) {
  const h = Array.isArray(historial) ? historial : []
  let i = h.length - 1
  while (i >= 0 && h[i]?.rol === 'cliente') i--
  return h.slice(i + 1)
}

/** ¿La acaba de plantear (aún sin respuesta)? */
export const malaExperienciaPendiente = (historial) => sinContestar(historial).some(h => objecionMalaExperiencia(h.texto))

// Rechazo tajante en el mismo mensaje («no me escriban más»): ahí sí se respeta y se cierra
const RECHAZO_TAJANTE = /\b(no me (vuelv\w+ a )?(escrib\w*|llam\w*|contact\w*|moleste\w*)|dej\w* de (escribir|llamar|molestar)|ya no me escrib\w*|borr(a|e|en)me|bloque\w*|stop|unsubscribe|do ?n'?t (text|call|contact|message) me|leave me alone|stop (texting|messaging|calling))\b/

/** ¿Es la primera vez que la plantea en esta conversación? (entonces no se acepta como «no» final,
 * salvo que en el mismo mensaje pida que no le escriban más) */
export function primeraMalaExperiencia (historial = []) {
  const h = Array.isArray(historial) ? historial : []
  const pendientes = new Set(sinContestar(h))
  if ([...pendientes].some(x => RECHAZO_TAJANTE.test(sinAcentos(x?.texto)))) return false
  return malaExperienciaPendiente(h) && !h.some(x => x?.rol === 'cliente' && !pendientes.has(x) && objecionMalaExperiencia(x.texto))
}

/** Respuesta tipo (Sofía la adapta y cierra con el paso de la cita donde iban, sin presionar) */
export const RESPUESTA_MALA_EXPERIENCIA = {
  es: '¡Qué mal que hayas pasado por eso! 😔 Te entiendo. Con nosotros es diferente: el distribuidor o la distribuidora autorizada que te visite SÍ te entrega el regalo que ganaste, ahí mismo en la cita. Somos una oficina muy seria en eso.',
  en: "I'm so sorry you went through that 😔 I understand. With us it's different: the authorized distributor who visits you WILL hand you the gift you won, right there at the appointment. We're a very serious office about that."
}
export const CIERRE_MALA_EXPERIENCIA = {
  es: '¿Te parece si te aparto la visita y lo compruebas?',
  en: 'Would you like me to save the visit so you can see it for yourself?'
}

/** Nota para el prompt cuando la acaba de plantear */
export function notaMalaExperiencia (historial) {
  if (!malaExperienciaPendiente(historial)) return ''
  return 'AHORA: el cliente cuenta una MALA EXPERIENCIA ANTERIOR (ganó un regalo, vino el vendedor y nunca se lo entregaron). Es una objeción, NO un «no» definitivo: no uses marcar_no_interesado por esto. ' +
    'Contéstale en este orden, en 2 o 3 frases cortas y con tus palabras: (1) empatía («qué mal que hayas pasado por eso»); ' +
    '(2) garantía: el distribuidor o la distribuidora autorizada que lo visite SÍ le entrega el regalo que ganó, en la misma cita; (3) que somos una oficina muy seria en eso; ' +
    '(4) retoma la cita SIN presionar de más, con UNA pregunta suave (si ya le habías propuesto horarios, pregúntale con calma si alguno le sirve). ' +
    `Ej.: «${RESPUESTA_MALA_EXPERIENCIA.es} ${CIERRE_MALA_EXPERIENCIA.es}» / en inglés: «${RESPUESTA_MALA_EXPERIENCIA.en} ${CIERRE_MALA_EXPERIENCIA.en}». ` +
    'No nombres a ningún distribuidor ni inventes otros detalles del regalo. Cuenta como uno de los 4 intentos.'
}
