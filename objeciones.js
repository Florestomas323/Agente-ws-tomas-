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

// ---------------------------------------------------------------------------------------------
// Objeciones al agendar la visita, cuando YA ganó su regalo (ruleta o premio sorpresa) — orden de
// Tomas del 2026-12-20. Respuestas cortas, naturales y siempre «sin compromiso»; nunca «compres o
// no». La duración sale de negocio.md («unos 30 a 40 minutos»): no se inventa otra cifra.
// Cada una termina con la pregunta del siguiente paso (Sofía la adapta a donde iban).

const VISITA = [
  {
    tipo: 'tengo_que_comprar',
    re: /\b(tengo que|hay que|debo|necesito|me obligan a|obligad[oa] a) compr\w*|\bcompr\w* (algo|obligatori\w*)|(es|hay) (alguna )?obligaci\w*|have to (buy|purchase|pay)|need to (buy|purchase)|must (buy|purchase)|(any|an) obligation|is there a catch/,
    es: 'Para nada 😊 El regalo ya es tuyo por participar. En la visita te lo entregamos, te damos una breve información de salud y te mostramos el catálogo nuevo, sin compromiso.',
    en: 'Not at all 😊 The gift is already yours for taking part. At the visit we hand it to you, share some quick health info and show you our new catalog, no obligation.'
  },
  {
    tipo: 'cuanto_dura',
    re: /\b(cuanto (tiempo )?(dura|tarda|se tarda|demora|es)|cuanto tiempo (toma|lleva|necesitan)|es (muy )?larg[oa]|how long|how much time|takes? long)\b/,
    es: 'Es rapidito, unos 30 a 40 minutos 😊',
    en: "It's quick, about 30 to 40 minutes 😊"
  },
  {
    tipo: 'puede_ir_pareja',
    re: /\b(puede|podria|pueden|se puede|tiene que) (estar|ir|venir|participar|acompa\w*)?\s*(mi )?(espos[oa]|marido|pareja|novi[oa]|senora|senor)|(mi )?(espos[oa]|marido|pareja) (puede|podria|tiene que) (estar|ir|venir)|\bcan my (husband|wife|partner|spouse)|(husband|wife|partner|spouse) (be there|come|join)/,
    es: '¡Claro que sí! Nos encanta que estén los dos 😊',
    en: "Of course! We'd love for you both to be there 😊"
  },
  {
    tipo: 'no_tengo_tiempo',
    re: /\b(no tengo (mucho )?tiempo|no me da tiempo|ando (muy )?ocupad\w*|estoy (muy )?ocupad\w*|trabajo (todo el dia|mucho|tarde)|no (tengo|hay) chance|(i'?m|i am) (so |very |really )?busy|no time|don'?t have (the |much )?time)\b/,
    es: 'Te entiendo 😊 Nos adaptamos a tu horario y es rapidito, unos 30 a 40 minutos.',
    en: 'I understand 😊 We work around your schedule and it only takes about 30 to 40 minutes.'
  },
  {
    tipo: 'por_que_en_casa',
    re: /\b(por ?que|para que) (tienen que |hay que |tiene que )?(venir|ir|pasar)( a)? (a )?(mi|la) casa|por ?que (en|a) (mi|la) casa|no (pueden|puede) (mandarl\w*|enviarl\w*)|why (do )?(you )?(have|need) to come|why (at|to) my (home|house)|can'?t you (just )?(mail|send|ship) it/,
    es: 'Porque tu regalo se entrega en persona 😊 y así te mostramos el catálogo nuevo con calma, en tu propia cocina, sin compromiso.',
    en: 'Because your gift is delivered in person 😊 and that way we can show you our new catalog calmly, right in your own kitchen, no obligation.'
  },
  {
    tipo: 'es_una_venta',
    re: /\b(es (una )?venta|me (van|quieren) a vender|vienen a vender|van a querer venderme|es para vender\w*|is (this|it) (a )?(sales?|selling)|sales pitch|are you (going to|gonna) sell|trying to sell)\b/,
    es: 'Te soy sincera 😊 vamos a entregarte tu regalo, darte una breve información de salud y mostrarte el catálogo nuevo. Es sin compromiso.',
    en: "I'll be honest 😊 we'll hand you your gift, share some quick health info and show you our new catalog. It's no obligation."
  }
]

/** Objeciones de esta etapa en el texto del cliente (puede traer varias) */
export function objecionesVisita (texto) {
  const t = sinAcentos(texto).replace(/[¿?¡!.,]/g, ' ').replace(/\s+/g, ' ')
  return VISITA.filter(o => o.re.test(t))
}

/** Respuestas tipo de una objeción, para pruebas y para la nota */
export const RESPUESTAS_VISITA = Object.fromEntries(VISITA.map(o => [o.tipo, { es: o.es, en: o.en }]))

/**
 * Nota para el prompt cuando, ya con su regalo y sin cita, pone una de estas objeciones (sin contestar).
 * @param {object[]} historial
 * @param {{conRegalo: boolean, tieneCita: boolean}} estado
 */
export function notaObjecionVisita (historial, { conRegalo = false, tieneCita = false } = {}) {
  if (!conRegalo || tieneCita) return ''
  const pendientes = sinContestar(historial).filter(h => h?.rol === 'cliente')
  const encontradas = [...new Map(pendientes.flatMap(h => objecionesVisita(h.texto)).map(o => [o.tipo, o])).values()]
  if (!encontradas.length) return ''
  return 'AHORA: ya ganó su regalo y pregunta algo antes de agendar la visita. Contéstale primero eso, corto, natural y con tus palabras ' +
    '(1 o 2 frases, sin precios, sin nombrar la compra y siempre «sin compromiso»), y en el MISMO mensaje sigue con la cita (pregunta del siguiente paso). ' +
    encontradas.map(o => `«${o.tipo}»: ej. «${o.es}» / en inglés: «${o.en}»`).join(' · ') +
    '. Responde en el idioma del cliente. Cuenta como uno de los 4 intentos.'
}
