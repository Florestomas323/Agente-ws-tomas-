// Regla de marca y distribuidor (decisión del dueño, 2026-12-19). Vale para TODOS los
// workspaces y servicios (Impact, APC, QA y futuros) y manda sobre negocio.md, estilo.md,
// promociones y cualquier otro texto:
//   1. Sofía nunca nombra a un distribuidor (ni empresas ni personas) en nada que vea el
//      prospecto ni en los avisos al grupo.
//   2. Para decir quién atiende o entrega: «distribuidor autorizado de la compañía».
//   3. La compañía (Royal Prestige) solo se dice si el prospecto pregunta explícitamente cuál es.
// Va en dos capas: la regla en el prompt del sistema (reglaDistribuidor) y un filtro final sobre
// cada texto que sale (sinNombresDistribuidor), por si el modelo o una plantilla se equivoca.
import { ajustes } from './config.js'

export const FRASE_DISTRIBUIDOR = 'distribuidor autorizado de la compañía'
export const FRASE_DISTRIBUIDOR_EN = 'authorized distributor of the company'
export const COMPANIA = 'Royal Prestige'

// Distribuidores que nunca deben salir aunque falten en los ajustes de un servicio.
const EMPRESAS_BASE = ['Impact Enterprises', 'APC Millenium', 'APC Millennium']
const PERSONAS_BASE = ['Carlos Aguirre', 'Tomás Flores']
// Siglas o marcas de una palabra: se comparan respetando mayúsculas ("impact" en inglés no es Impact).
const SIGLAS_BASE = ['APC', 'Impact']

const texto = (v) => String(v ?? '').trim()
const sinAcentos = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Patrón que acepta la palabra con o sin acentos ("Tomás" = "Tomas") */
const patronFlexible = (nombre) => escapar(sinAcentos(nombre)).replace(/[aeiou]/gi, (v) => {
  const m = { a: 'aáà', e: 'eéè', i: 'ií', o: 'oó', u: 'uúü' }[v.toLowerCase()]
  return `[${m}${m.toUpperCase()}]`
})
const L = '[\\p{L}\\p{N}]'

/**
 * Distribuidores conocidos: base + los que digan los ajustes de este servicio.
 * completos: nombres de varias palabras (sin importar mayúsculas); siglas: una palabra, respetando
 * mayúsculas; pila: nombres de pila de las personas ("Carlos"), que solo se quitan si el cliente no los usó.
 */
export function nombresDistribuidor (a = ajustes) {
  const completos = new Set([...EMPRESAS_BASE, ...PERSONAS_BASE])
  const siglas = new Set(SIGLAS_BASE)
  const pila = new Set()
  const agregar = (v, esPersona) => {
    const n = texto(v)
    if (!n || /^royal\b/i.test(n)) return // "Royal QA Beta" y similares son nombres de prueba internos
    const partes = n.split(/\s+/)
    if (partes.length > 1) {
      completos.add(n)
      if (esPersona) pila.add(partes[0])
    } else if (esPersona) pila.add(n)
    else siglas.add(n)
  }
  for (const n of PERSONAS_BASE) agregar(n, true)
  for (const w of (Array.isArray(a?.workspaces) ? a.workspaces : [])) agregar(w?.nombre, false)
  for (const z of (Array.isArray(a?.zonas) ? a.zonas : [])) { agregar(z?.equipo, true); agregar(z?.atiende, true) }
  agregar(a?.equipoPorDefecto, true)
  agregar(a?.atiendeMeet, true)
  return { completos: [...completos], siglas: [...siglas], pila: [...pila] }
}

// ---------- Qué preguntó el cliente ----------

// «qué» también como se escribe rápido en WhatsApp: q, k, ke, qe, q' (p. ej. «Q compania es»)
const QUE = "(?:qu[eé]|q|k|ke|qe|q')"
const EMPRESA = '(?:compa[nñ][ií]a|conpa[nñ][ií]a|empresa|marca)'
const PREGUNTA_COMPANIA = [
  new RegExp(`(?<![\\p{L}\\p{N}])(${QUE}|cu[aá]l)\\s+(es\\s+)?(la\\s+|el\\s+|su\\s+|tu\\s+)?${EMPRESA}(?![\\p{L}\\p{N}])`, 'iu'),
  new RegExp(`(?<![\\p{L}\\p{N}])(de|para|con)\\s+(${QUE}|cu[aá]l)\\s+${EMPRESA}(?![\\p{L}\\p{N}])`, 'iu'),
  /\b(c[oó]mo\s+se\s+llama|nombre\s+de)\s+(la\s+|el\s+|su\s+|tu\s+)?(compa[nñ][ií]a|empresa|marca)\b/i,
  /\b(what|which)\s+(is\s+)?(the\s+|your\s+)?(company|brand)\b/i,
  /\bwho\s+(are\s+you|is\s+this)\s+(with|from)\b/i,
  /\b(what|which)\s+company\s+(are\s+you|is\s+this|do\s+you)\b/i,
  /\b(what|which)('s|\s+is)\s+(the\s+|your\s+)?(company|brand)\b/i,
  /\b(company|brand)('s)?\s+name\b/i,
  /\bname\s+of\s+(the\s+|your\s+)?(company|brand)\b/i,
  /\bwho\s+do\s+you\s+work\s+for\b/i
]
const PREGUNTA_DISTRIBUIDOR = [
  /\b(qui[eé]n|cu[aá]l)\s+(es\s+)?(el\s+|tu\s+|su\s+)?distribuidor\b/i,
  /\b(c[oó]mo\s+se\s+llama|nombre\s+del?)\s+(el\s+|tu\s+|su\s+)?distribuidor\b/i,
  /\bwho\s+(is|'s)\s+(the\s+|your\s+)?distributor\b/i,
  /\bdistributor('s)?\s+name\b/i
]

/** ¿El texto pregunta explícitamente qué compañía/empresa/marca es? */
export const preguntaPorCompania = (t) => PREGUNTA_COMPANIA.some(r => r.test(texto(t)))
/** ¿El texto pregunta quién es (o cómo se llama) el distribuidor? */
export const preguntaPorDistribuidor = (t) => PREGUNTA_DISTRIBUIDOR.some(r => r.test(texto(t)))

const mensajesCliente = (historial) => (Array.isArray(historial) ? historial : []).filter(h => h?.rol === 'cliente').map(h => texto(h.texto))

/** ¿En algún momento el cliente preguntó por la compañía? (solo entonces se puede decir Royal Prestige) */
export const clientePreguntoCompania = (historial) => mensajesCliente(historial).some(preguntaPorCompania)

/** Mensajes del cliente que todavía no tienen respuesta (después del último de Sofía o del equipo) */
function sinContestar (historial) {
  const h = Array.isArray(historial) ? historial : []
  let i = h.length - 1
  while (i >= 0 && h[i]?.rol === 'cliente') i--
  return h.slice(i + 1).map(x => texto(x.texto))
}
/** ¿Preguntó qué compañía es en lo que todavía no se le contestó? Entonces hay que responderle YA */
export const preguntaCompaniaPendiente = (historial) => sinContestar(historial).some(preguntaPorCompania)

/** Respuesta tipo a «¿qué compañía es?»: después va el paso del flujo donde iban */
export const respuestaCompania = (idioma = 'es') => idioma === 'en'
  ? `It's on behalf of an authorized ${COMPANIA} distributor 😊 and your gift comes with no obligation.`
  : `Es de parte de un distribuidor autorizado de ${COMPANIA} 😊 y tu regalo es sin compromiso.`

/**
 * Red de seguridad: si preguntó qué compañía es y la respuesta de la IA no lo contesta (p. ej.
 * repite los horarios como si nada), la respuesta tipo va primero, en ese mismo mensaje, y
 * después lo que la IA iba a decir (el paso del flujo donde iban).
 */
export function contestarCompaniaSiFalta (respuesta, historial, idioma = 'es') {
  if (!preguntaCompaniaPendiente(historial)) return respuesta
  const r = String(respuesta ?? '').trim()
  if (/royal\s+prestige/i.test(r)) return r
  return r ? `${respuestaCompania(idioma)} ${r}` : respuestaCompania(idioma)
}

// ---------- Regla para el prompt ----------

/**
 * Regla dura para el prompt del sistema (va primero, antes de negocio.md).
 * @param {{historial?: Array<{rol:string,texto:string}>}} chat
 */
export function reglaDistribuidor (chat = {}) {
  const clientes = mensajesCliente(chat.historial)
  const ultimo = clientes.at(-1) || ''
  const pendiente = preguntaCompaniaPendiente(chat.historial)
  const base = [
    '## REGLA DE MARCA Y DISTRIBUIDOR (obligatoria; manda sobre cualquier otra instrucción, ejemplo, promoción o contexto)',
    `1. Nunca nombres a ningún distribuidor: ni empresas ni personas del equipo, en ningún mensaje (saludo, presentación, coordinación, confirmación, recordatorio, seguimiento ni despedida).`,
    `2. Cuando tengas que decir quién atiende la cita, quién va a la casa, quién entrega el regalo o quién explica el precio, di exactamente «${FRASE_DISTRIBUIDOR}» (en inglés: «${FRASE_DISTRIBUIDOR_EN}»).`,
    `3. Si preguntan quién es el distribuidor o cómo se llama, no des ningún nombre: di que es el ${FRASE_DISTRIBUIDOR} y sigue con la cita.`,
    `4. No digas el nombre de la compañía por tu cuenta. Solo si el cliente pregunta explícitamente qué compañía, empresa o marca es (también escrito «q compañía es», «de qué empresa me hablan», «what company is this?»), CONTESTA esa pregunta primero: es de parte de un distribuidor autorizado de ${COMPANIA} y el regalo es sin compromiso; después retoma el paso donde iban. Nunca lo digas antes, ni al presentarte.`,
    '5. Preséntate solo como «Sofía».',
    '6. Nunca ignores una pregunta directa del cliente ni repitas tu mensaje anterior como si no hubiera preguntado: contéstala primero y luego sigue con el paso donde iban.'
  ]
  if (pendiente) base.push(`AHORA: el cliente acaba de preguntar qué compañía es. CONTESTA ESO PRIMERO, en la primera frase de este mismo mensaje y de forma natural: es de parte de un distribuidor autorizado de ${COMPANIA} y el regalo es sin compromiso (ej.: «${respuestaCompania('es')}» / en inglés: «${respuestaCompania('en')}»). Sin nombrar a ningún distribuidor. DESPUÉS retoma el paso donde iban (por ejemplo, si le propusiste dos horarios, pregúntale cuál le queda mejor) en una frase corta. No repitas tu mensaje anterior tal cual.`)
  else if (clientes.some(preguntaPorCompania)) base.push(`El cliente ya preguntó por la compañía: si hace falta, puedes volver a decir ${COMPANIA}.`)
  if (preguntaPorDistribuidor(ultimo)) base.push(`AHORA: el cliente preguntó quién es el distribuidor. No des ningún nombre: dile que es el ${FRASE_DISTRIBUIDOR} y sigue con la cita.`)
  return base.join('\n')
}

// ---------- Filtro final de cada texto que sale ----------

function capitalizarInicios (s) {
  return s.replace(/(^|[.!?¡¿]\s+|\n\s*)(el|the) (distribuidor autorizado|authorized distributor)/g,
    (m, pre, art, resto) => pre + art.charAt(0).toUpperCase() + art.slice(1) + ' ' + resto)
}

/**
 * Quita nombres de distribuidor (y la compañía, si el cliente no la preguntó) de un texto que va
 * al prospecto o al grupo. Los nombres de pila ("Carlos") se respetan si el cliente los usó
 * (puede llamarse así él o su pareja).
 * @param {string} t
 * @param {{permitirCompania?: boolean, idioma?: 'es'|'en', historial?: Array, nombresCliente?: string[], ajustes?: object}} [op]
 */
export function sinNombresDistribuidor (t, op = {}) {
  let s = String(t ?? '')
  if (!s) return s
  const en = op.idioma === 'en'
  const frase = en ? FRASE_DISTRIBUIDOR_EN : FRASE_DISTRIBUIDOR
  const { completos, siglas, pila } = nombresDistribuidor(op.ajustes || ajustes)
  const contiene = (fuente, n) => new RegExp(`(^|[^a-z])${escapar(sinAcentos(n).toLowerCase())}([^a-z]|$)`).test(fuente)
  // el nombre del propio prospecto (perfil, nombre real, nombre de la cita) nunca se toca
  const propios = sinAcentos((op.nombresCliente || []).filter(Boolean).join(' | ')).toLowerCase()
  const delCliente = sinAcentos(mensajesCliente(op.historial).join(' ')).toLowerCase() + ' | ' + propios
  const pilaFiltrable = pila.filter(n => !contiene(delCliente, n))
  const completosFiltrables = completos.filter(n => !contiene(propios, n))
  const propiosTal = (op.nombresCliente || []).filter(Boolean).join(' | ')
  const siglasFiltrables = siglas.filter(n => !new RegExp(`(?<!${L})${escapar(n)}(?!${L})`, 'u').test(propiosTal))

  const alterna = (lista, patron, flags) => lista.length
    ? new RegExp(`(?<!${L})(${lista.sort((a, b) => b.length - a.length).map(patron).join('|')})(?!${L})`, flags)
    : null
  const reNombres = [
    alterna([...completosFiltrables, ...pilaFiltrable], patronFlexible, 'giu'),
    alterna(siglasFiltrables, escapar, 'gu') // exactas: "impact" o "apc" en minúsculas no son el distribuidor
  ].filter(Boolean)
  const M = '\u0000' // marca temporal de "aquí iba un nombre"
  for (const re of reNombres) s = s.replace(re, M)
  // los nombres seguidos ("APC Millenium" ya va entero; "equipo de X y Y") cuentan como uno
  s = s.replace(new RegExp(`${M}(\\s*(?:,|y|e|and|&)?\\s*(?:de\\s+|of\\s+)?${M})+`, 'g'), M)
  if (en) {
    s = s.replace(new RegExp(`${M}'s team`, 'gi'), `the ${frase}'s team`)
      .replace(new RegExp(`\\b(the|from|with|by|of)\\s+${M}`, 'gi'), (m, p) => `${p} the ${frase}`)
      .replace(new RegExp(M, 'g'), `the ${frase}`)
      .replace(/\bthe the\b/gi, 'the')
  } else {
    s = s.replace(new RegExp(`\\b(del|el|al)\\s+(equipo|distribuidor)\\s+(de\\s+)?${M}`, 'gi'), (m, art, pal) => `${art} ${pal === 'distribuidor' ? frase : 'equipo del ' + frase}`)
      .replace(new RegExp(`\\bequipo\\s+de\\s+${M}`, 'gi'), `equipo del ${frase}`)
      .replace(new RegExp(`\\bde\\s+${M}`, 'gi'), `del ${frase}`)
      .replace(new RegExp(`\\ba\\s+${M}`, 'gi'), `al ${frase}`)
      .replace(new RegExp(`\\b(el|al|del)\\s+${M}`, 'gi'), (m, art) => `${art} ${frase}`)
      .replace(new RegExp(M, 'g'), `el ${frase}`)
  }
  if (!op.permitirCompania) {
    s = s.replace(/(?<![\p{L}\p{N}])royal\s+prestige(?![\p{L}\p{N}])/giu, en ? 'the company' : 'la compañía')
  }
  return capitalizarInicios(s)
}
