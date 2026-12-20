// Enrutamiento de modelos: decide, sin llamar a ninguna IA, si la respuesta la escribe
// Haiku (saludos y respuestas simples) o Sonnet (precio, objeciones, agendar, cambios de
// cita, quejas, mensajes ambiguos o largos, o cualquier negociación de cita en curso).
// Reglas deterministas en español (y algo de inglés, porque el bot es bilingüe).
// Es una función pura sobre el chat de UN cliente: no guarda estado ni mezcla tenants.

import { objecionMalaExperiencia } from './objeciones.js'
import { respuestaPareja } from './pareja.js'

/** Prefijo con el que manejador.js guarda una nota de voz ya transcrita (Whisper/OpenAI) */
export const PREFIJO_VOZ = '[Nota de voz del cliente, transcrita]:'

/** minúsculas, sin acentos, sin signos: "¿Cuánto CUESTA?" → "cuanto cuesta" */
export function normalizar (texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Saludos de cortesía que se quitan antes de buscar intenciones ("buenas tardes" no es "tarde")
const CORTESIA = /\b(buen[oa]s? (dias?|tardes|noches)|buen dia|good (morning|afternoon|evening|night))\b/g

// Intenciones que SIEMPRE van a Sonnet (motivo → expresión sobre texto normalizado sin cortesía)
const INTENCIONES = [
  ['precio', /\b(precios?|cuest[ao]n?|costos?|costar[ia]?|cobr[ao]n?|cobrar|cuanto|pag[ao]s?|pagar|dinero|caro|barato|financ\w*|credito|mensualidad\w*|descuentos?|gratis|dolares|price|cost|costs|how much|expensive|pay|free)\b/],
  ['cancelar', /\b(cancel\w*|anul\w*|ya no (voy|puedo|quiero|me interesa)|no (voy a|podre|puedo) (ir|poder|asistir|estar))\b/],
  ['reagendar', /\b(reagend\w*|reprogram\w*|cambi\w*|mover|moverla|pospon\w*|adelant\w*|atras\w*|otro dia|otra hora|otro horario|reschedul\w*|change)\b/],
  ['queja', /\b(quej\w*|reclam\w*|molest\w*|enoj\w*|mal servicio|nadie (vino|llego|me)|no (llego|vinieron|vino)|plant\w*|no me escrib\w*|dej\w* de escrib\w*|bloque\w*|denunci\w*|acoso|pesad\w*|basta|stop|spam|estafa|fraude|scam)\b/],
  ['objecion', /\b(no (me )?interesa\w*|no tengo (tiempo|dinero)|no puedo|ocupad[oa]s?|lo (voy a )?pens\w*|pensarlo|despues|luego te|no se|no estoy segur\w*|desconf\w*|para que|por que|porque|de donde sacaron|compromiso|obligacion|consult\w*|mi (espos[oa]|marido|mujer|pareja)|not interested|busy|maybe)\b/],
  ['agendar', /\b(citas?|agend\w*|apart\w*|reserv\w*|demo|demostracion\w*|visitas?|reunion|meet|zoom|videollamada|llamad\w*|llamar|presencial|virtual|horarios?|disponib\w*|horas?|dias?|fechas?|cuando|hoy|manana|tarde|noche|mediodia|temprano|semana|lunes|martes|miercoles|jueves|viernes|sabado|domingo|confirm\w*|appointment|schedule|available|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|when)\b/],
  ['ubicacion', /\b(vivo|vivimos|ciudad|estado|direccion|calle|avenida|codigo postal|zip|zona|address|live in)\b/],
  ['humano', /\b(humano|persona real|asesor\w*|tomas|gerente|encargad[oa]|supervisor|hablar con alguien|agent|human)\b/],
  ['regalo', /\b(regalos?|premios?|codigo|sombrero\w*|reclamar|promo\w*|sorteo|gane|ganador\w*|ruleta|sorpresa|roulette|wheel|surprise|gift|prize)\b/],
  ['numeros', /\d/]
]

// Palabras que, solas o combinadas, forman un saludo / agradecimiento / confirmación / despedida
const VOCABULARIO_SIMPLE = {
  saludo: 'hola holaa holaaa ola hi hello hey buenas buenos buen dia dias tardes noches saludos que tal como esta estas estan usted ustedes tu bien muy y gusto mucho encantado encantada good morning afternoon evening how are you doing fine nice sofia',
  agradecimiento: 'gracias muchas mil muchisimas thank thanks you ty amable bendiciones dios te le lo la los las bendiga bendice igualmente de nada para servirle mismo',
  confirmacion: 'ok okay oki okey vale va si sip sii yes yeah yep claro perfecto excelente genial listo entendido bueno buenisimo dale sale cool great sure super',
  despedida: 'adios bye chao chau hasta luego pronto nos vemos cuidate feliz'
}
const SIMPLE = new Map()
for (const [motivo, palabras] of Object.entries(VOCABULARIO_SIMPLE)) {
  for (const p of palabras.split(' ')) if (!SIMPLE.has(p)) SIMPLE.set(p, motivo)
}
// palabras que sirven para cualquier categoría y no deciden el motivo
const NEUTRAS = new Set(['y', 'muy', 'de', 'que', 'te', 'le', 'lo', 'la', 'los', 'las', 'tu', 'usted', 'ustedes', 'you', 'mucho', 'para', 'mismo'])

// Preguntas simples y directas que no implican negociación
const PREGUNTAS_SIMPLES = [
  /^(y )?(quien|con quien) (eres|es|habla|hablo|me escribe|me escribes)( usted)?$/,
  /^(y )?(como te llamas|como se llama|cual es tu nombre)$/,
  /^(y )?(eres|es) (un |una )?(bot|robot|persona|ia|maquina|inteligencia artificial)$/,
  /^(y )?de (que|cual) (empresa|compania) (son|eres|es|me escriben|me escribes)$/,
  /^(y )?(que es esto|que es eso)$/,
  /^(who is this|who are you|what is this|are you a bot)$/
]

// Lo que el bot dijo y que deja una negociación de cita abierta
const NEGOCIACION_BOT = /\b(citas?|agend\w*|apart\w*|horarios?|disponib\w*|horas?|fechas?|lunes|martes|miercoles|jueves|viernes|sabado|domingo|manana|hoy|am|pm|\d{1,2}(:\d{2})?|presencial|meet|demo|demostracion\w*|visita|ciudad|codigo postal|zip|direccion|confirm\w*|reprogram\w*|cancel\w*|precios?|costos?|appointment|schedule|available|tomorrow|today)\b/

const LARGO_CARACTERES = 100
const LARGO_PALABRAS = 15

/** Mensajes del cliente que aún no tienen respuesta (los últimos seguidos del historial) */
export function mensajesPendientes (historial = []) {
  const pendientes = []
  for (let i = historial.length - 1; i >= 0 && historial[i].rol === 'cliente'; i--) pendientes.unshift(historial[i])
  return pendientes
}

function negociacionEnCurso (historial, nPendientes) {
  const previos = historial.slice(0, historial.length - nPendientes)
  // últimas 4 entradas del equipo: cada burbuja de Sofía se guarda aparte (hasta 3 + el enlace)
  const delEquipo = previos.filter(h => h.rol === 'bot' || h.rol === 'tomas').slice(-4)
  return delEquipo.some(h => NEGOCIACION_BOT.test(normalizar(h.texto)))
}

const sonnet = (motivo, audio) => ({ nivel: 'complejo', motivo, audio })
const haiku = (motivo, audio) => ({ nivel: 'simple', motivo, audio })

/**
 * Clasifica el turno pendiente de un chat.
 * @param {{historial?: Array<{rol:string,texto:string}>, citas?: Array<object>, aceptoDemo?: boolean}} chat
 * @returns {{nivel: 'simple'|'complejo', motivo: string, audio: boolean}}
 */
export function clasificarRuta ({ historial = [], citas = [], aceptoDemo = false } = {}) {
  const pendientes = mensajesPendientes(historial)
  if (!pendientes.length) return sonnet('sin_mensaje_pendiente', false)

  let audio = false
  const partes = []
  for (const p of pendientes) {
    let t = String(p.texto || '').trim()
    if (t.startsWith(PREFIJO_VOZ)) { audio = true; t = t.slice(PREFIJO_VOZ.length).trim() }
    else if (t === '[sticker]') t = ''
    else if (t.startsWith('[')) return sonnet(/nota de voz/i.test(t) ? 'audio_sin_transcribir' : 'multimedia', audio || /nota de voz/i.test(t))
    partes.push(t)
  }
  const texto = normalizar(partes.join(' '))
  const sinCortesia = texto.replace(CORTESIA, ' ').replace(/\s+/g, ' ').trim()

  // 1) intención que necesita a Sonnet (precio, objeción, agendar, cambios, quejas…)
  if (objecionMalaExperiencia(partes.join(' '))) return sonnet('mala_experiencia', audio)
  // contestó (o no) la pregunta de la pareja con un «no», un «ok» u otra cosa: puede tocar agendar y cerrar
  if (['no', 'sin_respuesta', 'otro'].includes(respuestaPareja(historial))) return sonnet('respuesta_pareja', audio)
  for (const [motivo, re] of INTENCIONES) if (re.test(sinCortesia)) return sonnet(motivo, audio)

  // 2) contexto: negociación de cita abierta → ni un «sí» corto baja a Haiku
  if (citas.some(c => c.recordatorio && c.confirmacion !== 'confirmada')) return sonnet('confirmacion_pendiente', audio)
  if (aceptoDemo && !citas.length) return sonnet('negociacion_en_curso', audio)
  if (negociacionEnCurso(historial, pendientes.length)) return sonnet('negociacion_en_curso', audio)

  // 3) forma del mensaje
  if (pendientes.length >= 3) return sonnet('varios_mensajes', audio)
  const palabras = texto ? texto.split(' ') : []
  if (texto.length > LARGO_CARACTERES || palabras.length > LARGO_PALABRAS) return sonnet('mensaje_largo', audio)

  // 4) lo simple, solo si TODO el mensaje lo es
  if (!palabras.length) return haiku('emoji_o_sticker', audio)
  if (palabras.every(p => SIMPLE.has(p))) {
    const motivo = palabras.filter(p => !NEUTRAS.has(p)).map(p => SIMPLE.get(p))[0] || 'saludo'
    return haiku(motivo === 'confirmacion' ? 'confirmacion_corta' : motivo, audio)
  }
  if (PREGUNTAS_SIMPLES.some(re => re.test(texto))) return haiku('pregunta_simple', audio)

  // 5) ante la duda, Sonnet
  return sonnet('ambiguo', audio)
}

/**
 * Elige el modelo para el turno: el de Sonnet (config.modelo) o el simple (config.modeloSimple).
 * @param {object} chat  el chat de un solo cliente (historial, citas vigentes, aceptoDemo)
 * @param {{modelo:string, modeloSimple:string, enrutarModelos:boolean}} cfg
 */
export function elegirRuta (chat, cfg) {
  if (!cfg.enrutarModelos || !cfg.modeloSimple) return { nivel: 'complejo', motivo: 'enrutamiento_apagado', audio: false, modelo: cfg.modelo }
  const r = clasificarRuta(chat)
  return { ...r, modelo: r.nivel === 'simple' ? cfg.modeloSimple : cfg.modelo }
}
