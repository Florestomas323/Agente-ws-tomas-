// El "cerebro" de Sofía: manda la conversación a Claude con herramientas para ubicar al cliente,
// consultar disponibilidad, agendar, reprogramar, confirmar o cancelar citas y pasar a Tomás.
import Anthropic from '@anthropic-ai/sdk'
import { DateTime } from 'luxon'
import { config, cargarInstrucciones } from './config.js'
import { consultarDisponibilidad, crearCita, cancelarCita, formatoHumano, formatoCita } from './calendario.js'
import { obtenerChat, crearOActualizarChat, listarCitas, actualizarCita } from './almacen.js'
import {
  hayZonas, zonaPorId, zonaDesdeUbicacion, zonasParaIA, codigoEstado, nombreEstado, quienAtiende, zonaHorariaDe,
  zonaHorariaEstado, estadoDesdeZip, ofertaPorId, ofertaValeEn
} from './zonas.js'
import { zonaDelWorkspace, workspaceDeZona, zonasDelWorkspace } from './workspace.js'
import { detectarIdioma, reglaIdioma } from './idioma.js'
import { reglaDistribuidor, FRASE_DISTRIBUIDOR } from './marca.js'
import { elegirRuta } from './ruta.js'
import { notaMalaExperiencia, primeraMalaExperiencia, notaObjecionVisita } from './objeciones.js'
import { notaPareja, NOTA_CIERRE_SILENCIO } from './pareja.js'
import { idPrivado } from './privado.js'
import { mencionaCompra } from './compromiso.js'
import { contextoFecha, revisarFechas, notaCorreccionFechas, notaRecordatorio, cuandoRecordatorio, relativoAHoy } from './fechas.js'
import { urlRuleta, enlaceRuleta, codigoRuleta, textoEleccion, telefonoRuleta } from './ruleta.js'

let clienteIA = null
export function usarClienteIA (c) { clienteIA = c } // para pruebas
function ia () {
  if (!clienteIA) clienteIA = new Anthropic({ apiKey: config.anthropicKey })
  return clienteIA
}

const MODALIDAD = { type: 'string', enum: ['presencial', 'meet'], description: 'presencial (en su casa, primera opción) o meet (Google Meet, segunda opción)' }

const HERRAMIENTAS = [
  {
    name: 'guardar_nombre',
    description: 'Guarda el nombre del cliente apenas te lo diga (o si lo corrige). Queda en su registro de Royal Sales IA. No envía nada al cliente.',
    input_schema: {
      type: 'object',
      properties: { nombre: { type: 'string', description: 'Nombre del cliente, tal como lo dijo' } },
      required: ['nombre']
    }
  },
  {
    name: 'guardar_ubicacion',
    description: 'Guarda dónde vive el cliente (ciudad, estado, código postal y, si te la dio, su dirección completa) y lo asigna a su zona. Úsala apenas sepas su ciudad (o su código postal), antes de consultar horarios. Si te da su dirección completa, pásala en "direccion". Si después dice otra ciudad u otra dirección, úsala de nuevo.',
    input_schema: {
      type: 'object',
      properties: {
        ciudad: { type: 'string', description: 'Ciudad donde vive el cliente' },
        estado: { type: 'string', description: 'Estado de EE. UU. en código de 2 letras (TX, GA, FL…). Dedúcelo de la ciudad si no lo dice.' },
        codigo_postal: { type: 'string', description: 'Código postal (ZIP) de 5 dígitos, si lo dio' },
        direccion: { type: 'string', description: 'Dirección completa tal como la dio (calle y número, ciudad, código postal), si ya la dio' },
        zona: { type: 'string', description: 'id de la zona de la lista que le corresponde, o "ninguna"' }
      },
      required: ['ciudad', 'estado']
    }
  },
  {
    name: 'consultar_disponibilidad',
    description: 'Consulta horarios en la hora local del cliente. Sin hora: devuelve dos "sugerencias" concretas para proponerle (y los rangos libres). Con fecha y hora: dice si esa hora está libre (y si no, las más cercanas).',
    input_schema: {
      type: 'object',
      properties: {
        modalidad: MODALIDAD,
        fecha: { type: 'string', description: 'Día en hora local del cliente, formato YYYY-MM-DD (opcional)' },
        hora: { type: 'string', description: 'Hora que pidió el cliente, en su hora local, formato HH:MM de 24 horas (opcional)' }
      },
      required: ['modalidad']
    }
  },
  {
    name: 'acepto_demostracion',
    description: 'Registra que el cliente aceptó la cita para recibir su regalo (antes de elegir horario). No agenda nada.',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'agendar_cita',
    description: 'Agenda la cita cuando la hora está confirmada como disponible y tienes el nombre (y la dirección completa si es presencial). Si ya tiene cita, usa reprogramar_cita.',
    input_schema: {
      type: 'object',
      properties: {
        modalidad: MODALIDAD,
        nombre: { type: 'string', description: 'Nombre del cliente' },
        inicio: { type: 'string', description: 'Copiado EXACTO del campo "inicio" que devolvió consultar_disponibilidad' },
        direccion: { type: 'string', description: 'Solo presencial: dirección completa (calle, número, ciudad, código postal). Si ya la guardaste con guardar_ubicacion, se usa esa.' },
        ciudad: { type: 'string' },
        notas: { type: 'string', description: 'Datos útiles para quien atiende: si estará la pareja, intereses, dudas, etc.' },
        permitir_choque: { type: 'boolean', description: 'ÚLTIMA opción: true solo si esa hora choca con otra cita (consultar_disponibilidad devolvió choque), ya le ofreciste las alternativas libres y el cliente dijo que solo puede a esa hora' }
      },
      required: ['modalidad', 'nombre', 'inicio']
    }
  },
  {
    name: 'reprogramar_cita',
    description: 'Cambia la cita que ya tiene el cliente a otro día u hora. Primero aparta la nueva y, solo si quedó, suelta la anterior. Consulta antes la nueva hora con consultar_disponibilidad.',
    input_schema: {
      type: 'object',
      properties: {
        inicio: { type: 'string', description: 'Copiado EXACTO del campo "inicio" de la nueva hora' },
        modalidad: { ...MODALIDAD, description: 'Solo si cambia de modalidad; si no, se mantiene la misma' },
        direccion: { type: 'string', description: 'Solo si es presencial y cambia la dirección (o pasa de Meet a presencial)' },
        motivo: { type: 'string', description: 'Lo que dijo el cliente' },
        permitir_choque: { type: 'boolean', description: 'ÚLTIMA opción: true solo si esa hora choca con otra cita (consultar_disponibilidad devolvió choque), ya le ofreciste las alternativas libres y el cliente dijo que solo puede a esa hora' }
      },
      required: ['inicio']
    }
  },
  {
    name: 'confirmar_cita',
    description: 'Úsala cuando el cliente confirma que sí asistirá a su cita (por ejemplo, al responder el recordatorio).',
    input_schema: { type: 'object', properties: { nota: { type: 'string' } } }
  },
  {
    name: 'cancelar_cita',
    description: 'Cancela la cita cuando el cliente dice que no podrá ir y NO quiere otra fecha. Si quiere otra fecha, no canceles: usa reprogramar_cita.',
    input_schema: {
      type: 'object',
      properties: { motivo: { type: 'string', description: 'Lo que dijo el cliente' } },
      required: ['motivo']
    }
  },
  {
    name: 'guardar_eleccion_regalo',
    description: 'Guarda cómo quiere el cliente su regalo: "ruleta" (girar la ruleta: su enlace personal sale en un mensaje aparte, justo después del tuyo) o "sorpresa" (premio sorpresa que se le lleva a su casa). Las dos se entregan en la visita en su casa, sin compromiso. Usa "sin_elegir" si ya le volviste a preguntar una vez y sigue sin elegir, para seguir con la cita sin trabarte. Si cambia de opinión, úsala de nuevo.',
    input_schema: {
      type: 'object',
      properties: { eleccion: { type: 'string', enum: ['ruleta', 'sorpresa', 'sin_elegir'] } },
      required: ['eleccion']
    }
  },
  {
    name: 'enviar_experiencia',
    description: 'Envía el enlace de la promoción del anuncio (por ejemplo, los sombreros). Solo después de agendar la cita. El enlace sale en un mensaje aparte, justo después del tuyo.',
    input_schema: { type: 'object', properties: {} }
  },
  {
    name: 'marcar_no_interesado',
    description: 'Úsala cuando la persona dice claramente que no le interesa o que no quiere la cita. Así no se le vuelve a escribir.',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' } }, required: ['motivo'] }
  },
  {
    name: 'pasar_a_humano',
    description: 'Avisa al dueño para que una persona continúe la conversación. Después de usarla, Sofía deja de contestar en este chat.',
    input_schema: {
      type: 'object',
      properties: {
        motivo: { type: 'string', description: 'Por qué necesita a una persona' },
        resumen: { type: 'string', description: 'Resumen corto de la conversación y datos del cliente' }
      },
      required: ['motivo', 'resumen']
    }
  }
]

/**
 * Hora local del cliente: la de su zona, o la de su estado, o la de su workspace (si todas sus
 * zonas comparten hora: APC = Georgia, America/New_York), o la base del servicio (Texas).
 */
export function tzDelCliente (chat) {
  const zona = zonaPorId(chat.zona)
  return (zona && zonaHorariaDe(zona)) || zonaHorariaEstado(chat.estadoUS) || tzDelWorkspace(chat.workspaceId) || zonaHorariaDe(null)
}

function tzDelWorkspace (workspaceId) {
  if (!workspaceId) return ''
  const tzs = [...new Set(zonasDelWorkspace(workspaceId).map(z => z.zonaHoraria).filter(Boolean))]
  return tzs.length === 1 ? tzs[0] : ''
}

export const citasVigentes = (chatId) => listarCitas().filter(c => c.chatId === chatId && c.estado === 'agendada' && Date.parse(c.fin) > Date.now())

/** La oferta del anuncio, si sigue valiendo para este cliente */
export function ofertaActiva (chat) {
  const o = ofertaPorId(chat?.oferta)
  if (!o || chat.ofertaNoAplica) return null
  return ofertaValeEn(o, chat.estadoUS) ? o : null
}

/**
 * ¿El anuncio trae su propia mecánica con enlace (p. ej. El Sombrero Encantado)? Entonces no se
 * mezcla con la pregunta ruleta/sorpresa. Si la promoción no aplica donde vive, ya no cuenta.
 */
export function mecanicaPropia (chat) {
  const o = ofertaPorId(chat?.oferta)
  return Boolean(o?.enlace && !chat.ofertaNoAplica && ofertaValeEn(o, chat.estadoUS))
}

/**
 * Enlace de la ruleta que el cliente eligió y todavía no recibió (p. ej. eligió cuando aún no
 * había URL). '' si no hay nada pendiente. Sale solo en la siguiente respuesta de Sofía.
 */
export function enlaceRuletaPendiente (chat) {
  if (!chat || chat.eleccionRegalo?.opcion !== 'ruleta' || chat.ruletaEnviada || chat.regalo || mecanicaPropia(chat)) return ''
  return enlaceRuleta(telefonoRuleta(chat))
}

/**
 * Volvió de la ruleta con su premio: celebrar en una frase y, en ese mismo mensaje, ir directo a
 * sacar la cita en su casa (donde se le entrega el premio), con el flujo normal de citas.
 */
function instruccionRegresoRuleta (chat, citas) {
  const pidio = chat.regalo?.pideCita || pidioAgendar(chat.historial) ? 'Ya pidió agendar su cita para recibir su regalo: tómalo como que acepta la visita (usa acepto_demostracion) y NO le preguntes si quiere agendar. ' : ''
  const base = `Su premio se lo entrega el ${FRASE_DISTRIBUIDOR} en la visita en su casa, sin compromiso (nunca nombres la compra). Ya giró la ruleta: NO le vuelvas a preguntar si quiere ruleta o premio sorpresa ni le mandes otro enlace. `
  if (citas.length) return base + 'Ya tiene cita: celébralo en una frase y recuérdale que su premio se lo llevan en esa cita (día y hora). No agendes otra.'
  return base + pidio + instruccionHaciaCita(chat)
}

/** ¿El prospecto ya dijo que quiere agendar? («Quiero agendar mi cita…», «I want to schedule…») */
export function pidioAgendar (historial = []) {
  return (historial || []).some(h => h.rol === 'cliente' && /\b(agendar|agend[oa]|apart(a|ar|en)|sacar (la |mi )?cita|quiero (mi |la )?cita|schedule|book|appointment)\b/i.test(String(h.texto || '')))
}

/** ¿Sofía ya lo felicitó por su premio? Entonces no se repite la felicitación en bucle */
function yaFelicito (historial = []) {
  return (historial || []).some(h => h.rol === 'bot' && /felicidades|felicitaciones|congrat/i.test(String(h.texto || '')))
}

/** ¿Ya ganó su regalo (volvió de la ruleta) o eligió el premio sorpresa? */
export function conRegalo (chat) {
  return Boolean(chat?.regalo || chat?.eleccionRegalo?.opcion === 'sorpresa')
}

/** ¿La dirección trae calle y número? (un ZIP o una ciudad solos no alcanzan) */
export function direccionConCalle (d) {
  return /\b\d{1,6}[a-z]?\s+[a-záéíóúñ]/i.test(String(d || '').replace(/\b\d{5}(-\d{4})?\b/g, ' '))
}

/**
 * Siguiente paso hacia la cita, el mismo para la ruleta y el premio sorpresa (orden de Tomas):
 * felicitación → dirección completa de una vez (calle y número, ciudad, ZIP) → con la dirección,
 * dos horarios concretos (consultar_disponibilidad respeta el horario, 3 h de anticipación y 7 días).
 */
export function pasoHaciaCita (chat) {
  if (!direccionConCalle(chat.direccion)) {
    return chat.ciudad
      ? `pídele la calle y el número de su casa para agendar la entrega de su regalo (ya tienes ${chat.ciudad}${chat.codigoPostal ? ' ' + chat.codigoPostal : ''}: no se los vuelvas a pedir); cuando te la dé, guárdala con guardar_ubicacion (en direccion) y propón dos horarios`
      : 'pídele de una vez su dirección completa (calle y número, ciudad y código postal) para agendar la entrega de su regalo, no solo la ciudad; cuando te la dé, guárdala con guardar_ubicacion (en direccion) y en ese mismo mensaje propón dos horarios con consultar_disponibilidad'
  }
  return 'ya tienes su dirección: usa consultar_disponibilidad (presencial) y propónle las dos sugerencias concretas para la visita en su casa'
}

function instruccionHaciaCita (chat) {
  const celebra = yaFelicito(chat.historial) ? 'Ya lo felicitaste: NO lo vuelvas a felicitar; ' : 'Celébralo en UNA frase corta y, '
  return `${celebra}en ese MISMO mensaje, pasa directo a la cita: ${pasoHaciaCita(chat)}. Tu mensaje SIEMPRE termina con esa pregunta: nunca te quedes solo celebrando ni cierres la conversación. Orden: primero la dirección completa, luego dos horarios; en cuanto elija uno, agenda con agendar_cita con esa dirección (no se la vuelvas a pedir) y después pregunta por la pareja si es posible. Si de verdad no puede presencial o vive fuera de las zonas, ofrece Google Meet y dile que el regalo se lo enviamos a su casa después de la videollamada.`
}

/**
 * ¿Sofía ya le hizo la pregunta «ruleta o premio sorpresa» y el cliente contestó después? Solo así
 * vale guardar su elección: aunque llegue diciendo «quiero participar en la ruleta» (anuncio de la
 * ruleta / Santa), primero se le pregunta.
 */
export function preguntoEleccionRegalo (historial = []) {
  let i = -1
  historial.forEach((h, n) => {
    if ((h.rol === 'bot' || h.rol === 'tomas') && /ruleta|roulette|wheel/i.test(h.texto) && /sorpresa|surprise/i.test(h.texto)) i = n
  })
  return i >= 0 && historial.slice(i + 1).some(h => h.rol === 'cliente')
}

/**
 * Compuerta de la cita: Sofía no pide ciudad/ZIP ni propone cita hasta que el prospecto haya girado
 * la ruleta (volvió con su premio) o elegido el premio sorpresa.
 * @returns {''|'sin_eleccion'|'esperando_ruleta'} '' = puede ir a la cita
 */
export function compuertaCita (chat, citas = citasVigentes(chat?.id)) {
  if (!chat || mecanicaPropia(chat) || chat.regalo || citas.length) return ''
  const e = chat.eleccionRegalo?.opcion
  if (!e) return 'sin_eleccion'
  if (e === 'ruleta') return chat.ruletaEnviada || enlaceRuleta(telefonoRuleta(chat)) ? 'esperando_ruleta' : '' // sin enlace posible no se traba
  return '' // sorpresa o sin_elegir (ya se le preguntó dos veces)
}

/**
 * Paso del flujo en que se quedó el prospecto, para el seguimiento:
 * 'nombre' → 'eleccion' (ruleta o sorpresa) → 'ruleta' (girarla y volver con su premio) →
 * 'ubicacion' (ciudad y código postal) → 'cita' (agendar). 'con_cita' = ya agendó.
 */
export function pasoSeguimiento (chat, citas = citasVigentes(chat?.id)) {
  if (citas.length) return 'con_cita'
  const g = compuertaCita(chat, citas)
  if (g === 'esperando_ruleta') return 'ruleta'
  if (g === 'sin_eleccion') {
    const ultimoBot = [...(chat.historial || [])].reverse().find(h => h.rol === 'bot' || h.rol === 'tomas')
    const yaPregunto = ultimoBot && /ruleta|roulette|wheel/i.test(ultimoBot.texto) && /sorpresa|surprise/i.test(ultimoBot.texto)
    return chat.nombreReal || yaPregunto ? 'eleccion' : 'nombre'
  }
  if (hayZonas() && !chat.ciudad && !chat.codigoPostal) return 'ubicacion'
  return 'cita'
}

/** Pregunta del primer seguimiento (texto de Tomás; el inglés, con el mismo tono) */
export const PREGUNTA_SEGUIMIENTO = {
  es: '¿Sigues interesada en recibir tu regalo premium para tu cocina, gratis?',
  en: 'Are you still interested in receiving your premium gift for your kitchen, for free?'
}

/**
 * Primer seguimiento (24 h): la pregunta de Tomás + la invitación a seguir donde se quedó, en su
 * idioma, sin reiniciar el flujo ni volver a pedir datos que ya dio. Un solo mensaje.
 * @returns {{texto:string, paso:string, idioma:'es'|'en'}}
 */
export function textoSeguimiento (chat, citas = citasVigentes(chat?.id)) {
  const idioma = detectarIdioma(chat?.historial || [])
  const paso = pasoSeguimiento(chat, citas)
  const en = idioma === 'en'
  // el enlace va completo al final (clicable); si aún no salió, sale con su foto justo después
  const enlace = chat.ruletaEnviada ? enlaceRuleta(telefonoRuleta(chat)) : ''
  const premio = chat.regalo && !chat.regalo.duplicado && !chat.regalo.codigoNoCoincide
    ? chat.regalo.nombre
    : (chat.eleccionRegalo?.opcion === 'sorpresa' ? (en ? 'surprise gift' : 'premio sorpresa') : '')
  const invitacion = {
    nombre: en ? 'Tell me your name and I\'ll tell you how to get it 😊' : 'Dime tu nombre y te cuento cómo recibirlo 😊',
    eleccion: en
      ? 'Just tell me if you\'d rather spin the wheel 🎡 or get a surprise gift we bring to your home, and we\'ll keep going 😊'
      : 'Dime si prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa, y seguimos 😊',
    ruleta: enlace
      ? (en ? `You just need to spin your wheel 🎡 and come back with your prize to schedule your appointment. Here is your link: ${enlace}`
        : `Solo te falta girar tu ruleta 🎡 y volver con tu premio para agendar tu cita. Aquí está tu enlace: ${enlace}`)
      : (en ? 'You just need to spin your wheel 🎡 with the link I\'m sending you and come back with your prize to schedule your appointment.'
        : 'Solo te falta girar tu ruleta 🎡 con el enlace que te mando y volver con tu premio para agendar tu cita.'),
    ubicacion: en
      ? 'To book your appointment and deliver your gift, what city do you live in and what\'s your ZIP code?'
      : 'Para apartar tu cita y entregarte tu regalo, ¿en qué ciudad vives y cuál es tu código postal?',
    cita: premio
      ? (en ? `Your ${premio} is waiting for you 🎁 What day and time work best to schedule your appointment?`
        : `Tu ${premio} te espera 🎁 ¿Qué día y hora te quedan mejor para agendar tu cita?`)
      : (en ? 'What day and time work best to schedule your appointment and receive your gift?'
        : '¿Qué día y hora te quedan mejor para agendar tu cita y recibir tu regalo?'),
    con_cita: ''
  }[paso]
  return { texto: [PREGUNTA_SEGUIMIENTO[en ? 'en' : 'es'], invitacion].filter(Boolean).join(' '), paso, idioma: en ? 'en' : 'es' }
}

const NOTA_COMPUERTA = {
  sin_eleccion: 'Todavía no eligió su regalo: primero pregúntale si prefiere girar la ruleta o el premio sorpresa. NO pidas ciudad ni código postal, NO ofrezcas cita ni horarios todavía.',
  esperando_ruleta: 'Todavía no gira su ruleta: NO ofrezcas cita, NO preguntes «¿te aparto una cita?», NO pidas ciudad, código postal ni horarios hasta que vuelva con su premio. Conversa normal y recuérdale con suavidad que gire su ruleta con el enlace que le mandaste. Si prefiere el premio sorpresa, usa guardar_eleccion_regalo con "sorpresa".'
}

/** Contexto para Sofía sobre el regalo de bienvenida (ruleta o premio sorpresa) */
function contextoEleccionRegalo (chat, citas) {
  const e = chat.eleccionRegalo
  if (mecanicaPropia(chat)) return ''
  if (chat.regalo?.origen === 'ruleta') return '' // ya giró: las instrucciones van con su premio
  if (!e) {
    if (chat.regalo || citas.length) return ''
    return 'Todavía no sabe cómo quiere su regalo de bienvenida. En cuanto sepas su nombre, pregúntale en UNA frase corta si prefiere girar la ruleta 🎡 o un premio sorpresa que le llevamos a su casa; las dos opciones se entregan en la visita en su casa, sin compromiso. Hazle esta pregunta SIEMPRE, aunque ya haya mencionado la ruleta, Santa o el sorteo (por ejemplo, si viene del anuncio de la ruleta navideña): no le mandes el enlace ni des por hecha su elección hasta que conteste. Cuando elija, usa guardar_eleccion_regalo. Si su respuesta es ambigua, vuelve a preguntar UNA sola vez con una frase corta; si sigue sin elegir, usa guardar_eleccion_regalo con "sin_elegir" y sigue con la cita. No describas ni prometas premios concretos. COMPUERTA: hasta que elija, NO pidas ciudad ni código postal y NO ofrezcas cita.'
  }
  if (e.opcion === 'sorpresa') {
    return 'Eligió el premio sorpresa a domicilio: se lo lleva el ' + FRASE_DISTRIBUIDOR + ' en la visita en su casa, sin compromiso (nunca nombres la compra). No le vuelvas a preguntar por el regalo. ' +
      (citas.length ? 'Ya tiene cita: no agendes otra.' : (pidioAgendar(chat.historial) ? 'Ya pidió agendar: NO le preguntes si quiere agendar. ' : '') + instruccionHaciaCita(chat))
  }
  if (e.opcion === 'sin_elegir') return 'No eligió entre la ruleta y el premio sorpresa: no le vuelvas a preguntar; sigue con la cita.'
  if (chat.ruletaEnviada) return 'Eligió girar la ruleta y ya le enviaste su enlace personal (con la foto del regalo); no lo repitas salvo que te lo pida. Lo que gane se le entrega en la visita en su casa, sin compromiso. COMPUERTA: ' + NOTA_COMPUERTA.esperando_ruleta
  if (urlRuleta()) return 'Eligió girar la ruleta y su enlace personal YA está listo: sale solo, con la foto del regalo, en un mensaje aparte justo después del tuyo (no lo escribas tú ni inventes ningún enlace). En tu mensaje dile en una frase que ya está lista su ruleta 🎡 y que cuando gire te escriba con su premio. COMPUERTA: ' + NOTA_COMPUERTA.esperando_ruleta
  return 'Eligió girar la ruleta, pero su enlace todavía no está listo: ya le dijiste que se lo envías en cuanto esté. No inventes ningún enlace; sigue con la cita.'
}

/** Anota un paso del prospecto (se ve en la app y en Royal Sales IA) */
export function marcarAvance (chatId, clave, etiqueta) {
  const chat = obtenerChat(chatId)
  if (!chat) return
  crearOActualizarChat(chatId, { avance: etiqueta, hitos: { ...(chat.hitos || {}), [clave]: chat.hitos?.[clave] || Date.now() } })
}

function hace (ms) {
  const min = Math.round(ms / 60000)
  if (min < 120) return `${min} minutos`
  const h = Math.round(min / 60)
  return h < 48 ? `${h} horas` : `${Math.round(h / 24)} días`
}

function sistema (chat, { seguimiento = false } = {}) {
  const zona = zonaPorId(chat.zona)
  const citas = citasVigentes(chat.id)
  const listado = zonasParaIA(zonasDelWorkspace(chat.workspaceId)) // solo las zonas de SU workspace
  const oferta = ofertaActiva(chat)
  const ofertaOriginal = ofertaPorId(chat.oferta)
  const tz = tzDelCliente(chat)
  const describir = (c) => {
    const tzCita = c.tzCliente || c.zonaHoraria || tz
    const cuandoRec = !c.recordatorio && !c.confirmacion ? cuandoRecordatorio(c.inicio, tzCita) : ''
    return `${formatoCita(c)}${relativoAHoy(c.inicio, tzCita)} — ${c.modalidad === 'meet' ? 'por Google Meet' : 'presencial en ' + c.direccion}` +
      (c.confirmacion === 'confirmada' ? ' (ya confirmada)' : c.recordatorio ? ' (le enviaste el recordatorio; espera su confirmación)' : cuandoRec ? ` (el recordatorio para confirmar sale ${cuandoRec})` : '')
  }
  // demora: solo si el último mensaje es del cliente y nadie le contestó (no en seguimientos)
  const ultimoMsg = (chat.historial || []).at(-1)
  const demora = !seguimiento && ultimoMsg?.rol === 'cliente' ? Date.now() - ultimoMsg.t : 0
  const idioma = detectarIdioma(chat.historial || [])
  const contexto = [
    reglaIdioma(idioma),
    zona || chat.ciudad ? 'Te presentas solo como "Sofía".' : 'Todavía no sabes de qué estado es: preséntate solo como "Sofía" y pide primero su nombre.',
    // fecha real calculada AHORA en la zona del cliente (no se guarda ni se reutiliza entre mensajes)
    contextoFecha(tz, chat.historial) + (chat.estadoUS || zona ? '' : ' (Todavía no sabes dónde vive: esa hora es la supuesta de su zona.)'),
    demora > 60 * 60_000 ? `Su último mensaje llegó hace ${hace(demora)} y no se le había contestado: empieza disculpándote en pocas palabras por la demora.` : '',
    chat.nombre ? `Nombre de perfil de WhatsApp del cliente: ${chat.nombre} (confírmalo, puede no ser su nombre real).` : '',
    chat.nombreReal ? `Su nombre: ${chat.nombreReal}.` : '',
    chat.origen === 'anuncio' ? 'Este cliente llegó desde un anuncio de Facebook/Instagram.' : '',
    chat.anuncio ? `Anuncio: ${chat.anuncio}` : '',
    chat.ciudad ? `Ubicación guardada: ${chat.ciudad}${chat.estadoUS ? ', ' + nombreEstado(chat.estadoUS) : ''}${chat.codigoPostal ? ' ' + chat.codigoPostal : ''}.${direccionConCalle(chat.direccion) ? ` Dirección guardada: ${chat.direccion} (no se la vuelvas a pedir).` : ''}` : (compuertaCita(chat, citas) ? 'Todavía no sabes dónde vive (no se lo pidas hasta pasar la compuerta del regalo).' : conRegalo(chat) ? 'Todavía no sabes dónde vive: pídele de una vez su dirección completa (calle y número, ciudad y código postal).' : 'Todavía no sabes dónde vive: pregúntale su ciudad y código postal.'),
    zona && chat.ciudad ? `Zona: ${zona.nombre || zona.id}. La cita (presencial o por Meet) la atiende el ${FRASE_DISTRIBUIDOR}.` : '',
    zona && !chat.ciudad && !compuertaCita(chat, citas) ? `Por el anuncio, parece de ${zona.nombre || zona.id}. ${conRegalo(chat) ? 'Pídele su dirección completa (calle y número, ciudad y código postal) y guárdala con guardar_ubicacion' : 'Confirma su ciudad y código postal con guardar_ubicacion'} antes de consultar horarios.` : '',
    !zona && chat.ciudad && hayZonas() ? `Vive fuera de las zonas presenciales: la cita solo puede ser por Google Meet con el ${FRASE_DISTRIBUIDOR}.` : '',
    chat.aceptoDemo ? 'Ya aceptó la cita para recibir su regalo.' : '',
    citas.length ? `Este cliente YA tiene cita: ${citas.map(describir).join('; ')}.` : 'Este cliente todavía no tiene cita.',
    ofertaOriginal && !oferta ? `Llegó por la promoción "${ofertaOriginal.nombre}", pero no aplica donde vive: no la menciones más ni envíes su enlace.` : '',
    oferta && chat.experienciaEnviada ? `Ya le enviaste el enlace de "${oferta.nombre}"; no lo repitas salvo que te lo pida.` : '',
    chat.regalo ? `Regalo que obtuvo en ${chat.regalo.origen === 'ruleta' ? 'la ruleta' : '"' + (ofertaOriginal?.nombre || 'la promoción') + '"'}: ${chat.regalo.nombre}${chat.regalo.codigo ? ' (código ' + chat.regalo.codigo + ')' : ''}.` +
      (chat.regalo.duplicado || chat.regalo.codigoNoCoincide
        ? ` OJO: ${chat.regalo.codigoNoCoincide ? 'ese código no corresponde a su número' : 'ese código ya lo había usado otra persona'}. No confirmes el regalo; dile con amabilidad que el equipo lo revisa y sigue con la cita.`
        : chat.regalo.origen === 'ruleta' ? ' ' + instruccionRegresoRuleta(chat, citas) : ' Celébralo en una frase y sigue con la coordinación de su cita. Si es por Meet, el regalo se lo enviamos a su casa después de la videollamada.') : '',
    contextoEleccionRegalo(chat, citas),
    notaMalaExperiencia(chat.historial || []),
    notaObjecionVisita(chat.historial || [], { conRegalo: conRegalo(chat), tieneCita: citas.length > 0 }),
    notaPareja(chat.historial || [], { tieneCita: citas.length > 0, cerrado: Boolean(chat.cierrePareja?.enviado) })
  ].filter(Boolean).join('\n')

  const bloqueZonas = listado
    ? `\n\n## Zonas donde hacemos citas presenciales\n${listado}\nCuando el cliente te diga dónde vive, usa guardar_ubicacion con su zona. Si no está en ninguna, usa "ninguna" y ofrécele la cita por Google Meet.`
    : ''
  const bloqueOferta = oferta
    ? `\n\n## Promoción de este anuncio: ${oferta.nombre}\n${oferta.instrucciones || ''}`
    : ''
  // la regla de marca va primero y vale para todos los workspaces (ver marca.js)
  return reglaDistribuidor(chat) + '\n\n' + cargarInstrucciones() + bloqueZonas + bloqueOferta + '\n\n## Contexto de esta conversación\n' + contexto
}

/** Convierte el historial guardado en mensajes para Claude (une mensajes seguidos del mismo rol) */
function aMensajes (historial) {
  const msgs = []
  for (const h of historial) {
    const role = h.rol === 'cliente' ? 'user' : 'assistant'
    const texto = h.rol === 'tomas' ? `[Un asesor del equipo escribió personalmente]: ${h.texto}` : h.texto
    const ultimo = msgs[msgs.length - 1]
    if (ultimo && ultimo.role === role) ultimo.content += '\n' + texto
    else msgs.push({ role, content: texto })
  }
  while (msgs.length && msgs[0].role !== 'user') msgs.shift()
  return msgs
}

/**
 * Genera la respuesta para un chat.
 * @param {string} chatId
 * @param {{seguimiento?: number, cierrePareja?: boolean}} [opciones] seguimiento: 1 o 2 = mensaje de seguimiento sin herramientas;
 *   cierrePareja: no contestó lo de la pareja y su cita aún no estaba agendada (con herramientas)
 * @returns {{texto, cita?, reprogramada?, humano?, ubicacion?, confirmada?, cancelada?, experiencia?, ruleta?, ruletaSinUrl?, eleccionRegalo?, noInteresado?, aceptoDemo?}}
 */
export async function responder (chatId, opciones = {}) {
  const chat = obtenerChat(chatId)
  const mensajes = aMensajes(chat.historial)
  if (!mensajes.length) return { texto: '' }

  if (opciones.seguimiento) {
    const idiomaSeguimiento = detectarIdioma(chat.historial || [])
    const nota = (idiomaSeguimiento === 'en' ? 'INTERNAL NOTE (not written by the client): write the follow-up COMPLETELY in English. ' : '') + (opciones.seguimiento === 1
      ? 'NOTA INTERNA (no la escribió el cliente): pasó un día sin que conteste. Escríbele UN mensaje corto y amable de seguimiento, retomando donde quedaron (si ya le propusiste horarios, vuelve a ofrecer uno o dos). Sin presión, sin repetir lo que ya dijiste.'
      : 'NOTA INTERNA (no la escribió el cliente): pasaron unos días sin respuesta y este es el último seguimiento. Escríbele UN mensaje corto y cálido, déjale la puerta abierta ("cuando quieras, aquí estoy") y ' + (compuertaCita(chat) ? 'recuérdale con suavidad su regalo (sin ofrecer cita todavía)' : 'recuérdale el regalo premium de la cita') + '. Sin presión.')
    if (mensajes[mensajes.length - 1].role === 'user') mensajes[mensajes.length - 1].content += '\n\n' + nota
    else mensajes.push({ role: 'user', content: nota })
    const sistemaSeguimiento = sistema(chat, { seguimiento: true })
    const r = await ia().messages.create({ model: config.modelo, max_tokens: 300, system: sistemaSeguimiento, messages: mensajes })
    const texto = r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
    return { texto: await revisarFechasDelMensaje(chatId, texto, mensajes, { modelo: config.modelo, system: sistemaSeguimiento, maxTokens: 300 }) }
  }

  // Cierre por silencio ante la pregunta de la pareja (pareja.js): si la cita aún no estaba
  // agendada, Sonnet la agenda con las herramientas de siempre; el mensaje final lo pone manejador.js
  if (opciones.cierrePareja) {
    if (mensajes[mensajes.length - 1].role === 'user') mensajes[mensajes.length - 1].content += '\n\n' + NOTA_CIERRE_SILENCIO
    else mensajes.push({ role: 'user', content: NOTA_CIERRE_SILENCIO })
  }

  // Enrutamiento: Haiku para saludos y respuestas simples; Sonnet para todo lo demás.
  // Solo se mira el chat de ESTE cliente (su historial y sus citas): nada de otros tenants.
  const ruta = opciones.cierrePareja
    ? { nivel: 'complejo', motivo: 'cierre_pareja', audio: false, modelo: config.modelo }
    : elegirRuta({ historial: chat.historial, citas: citasVigentes(chatId), aceptoDemo: chat.aceptoDemo }, config)
  console.log(`[RUTA-IA] ${idPrivado(chatId)} ruta=${ruta.nivel} modelo=${ruta.modelo} motivo=${ruta.motivo}${ruta.audio ? ' origen=nota_de_voz' : ''}`)
  if (ruta.nivel === 'simple') {
    const simple = await intentarSimple(chatId, mensajes)
    if (simple) return { ...simple, ruta: { modelo: config.modeloSimple, motivo: ruta.motivo } }
  }

  const resultado = { texto: '', ruta: { modelo: config.modelo, motivo: ruta.nivel === 'simple' ? 'escalado_desde_simple' : ruta.motivo } }
  let pidioSiguientePaso = false
  for (let vuelta = 0; vuelta < 6; vuelta++) {
    const r = await ia().messages.create({
      model: config.modelo,
      max_tokens: 700,
      system: sistema(obtenerChat(chatId)),
      tools: HERRAMIENTAS,
      // en la última vuelta ya no usa herramientas: siempre termina con un mensaje para el cliente
      ...(vuelta === 5 ? { tool_choice: { type: 'none' } } : {}),
      messages: mensajes
    })
    const textos = r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
    const usos = r.content.filter(b => b.type === 'tool_use')
    if (r.stop_reason !== 'tool_use' || !usos.length) {
      // ya tiene su regalo y el mensaje no avanza a la cita: una vuelta más CON herramientas
      // (para que pueda consultar horarios), en vez de quedarse solo celebrando
      const sinPaso = revisarPasoYCompra(obtenerChat(chatId), textos, resultado).find(p => p.tipo === 'sin_siguiente_paso')
      if (sinPaso && !pidioSiguientePaso && vuelta < 4) {
        pidioSiguientePaso = true
        console.log(`[SIGUIENTE-PASO] ${idPrivado(chatId)} el mensaje no avanzaba a la cita: se le pide el siguiente paso`)
        mensajes.push({ role: 'assistant', content: r.content })
        mensajes.push({ role: 'user', content: 'NOTA INTERNA (no la escribió el cliente): ' + sinPaso.detalle + ' Reescribe tu mensaje completo para el cliente (mismo idioma), sin nombrar la compra.' })
        continue
      }
      resultado.texto = await revisarFechasDelMensaje(chatId, textos, mensajes, { modelo: config.modelo, conHerramientas: true, resultado })
      return resultado
    }
    mensajes.push({ role: 'assistant', content: r.content })
    const respuestas = []
    for (const uso of usos) {
      let salida
      try {
        salida = await ejecutar(uso.name, uso.input || {}, obtenerChat(chatId), resultado)
      } catch (e) {
        console.error('Error en herramienta', uso.name, e)
        salida = { error: 'No se pudo completar: ' + e.message }
      }
      respuestas.push({ type: 'tool_result', tool_use_id: uso.id, content: JSON.stringify(salida) })
    }
    mensajes.push({ role: 'user', content: respuestas })
  }
  return resultado
}

/**
 * Un intento con el modelo simple (Haiku). Recibe las mismas instrucciones y herramientas que
 * Sonnet, pero NO ejecuta ninguna: si quiere usar una (ubicación, horarios, cita…), si falla o si
 * no termina con un texto, devuelve null y responder() sigue con Sonnet desde cero. Como aquí no
 * se envía nada ni se toca el chat, el mensaje no se pierde y no hay respuestas duplicadas.
 */
async function intentarSimple (chatId, mensajes) {
  const escalar = (motivo) => { console.log(`[RUTA-IA] ${idPrivado(chatId)} escala a modelo=${config.modelo} motivo=${motivo}`); return null }
  let r
  try {
    r = await ia().messages.create({
      model: config.modeloSimple,
      max_tokens: 700,
      system: sistema(obtenerChat(chatId)),
      tools: HERRAMIENTAS,
      messages: mensajes.map(m => ({ ...m }))
    }, { timeout: 30_000, maxRetries: 1 }) // si Haiku tarda o falla, mejor pasar pronto a Sonnet
  } catch (e) {
    return escalar('error_modelo_simple' + (e?.status ? '_' + e.status : ''))
  }
  const content = Array.isArray(r?.content) ? r.content : []
  if (r?.stop_reason === 'tool_use' || content.some(b => b.type === 'tool_use')) return escalar('requiere_herramientas')
  if (r?.stop_reason !== 'end_turn' && r?.stop_reason !== 'stop_sequence') return escalar('fin_' + (r?.stop_reason || 'desconocido'))
  const texto = content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
  if (!texto) return escalar('sin_texto')
  // si sus días u horas no cuadran con el calendario real, que lo escriba Sonnet (que también se revisa)
  if (revisarFechas(texto, tzDelCliente(obtenerChat(chatId))).length) return escalar('fecha_inconsistente')
  // con su regalo y sin cita, el mensaje tiene que llevar el siguiente paso; y nunca nombrar la compra
  const otros = revisarPasoYCompra(obtenerChat(chatId), texto)
  if (otros.length) return escalar(otros[0].tipo)
  return { texto }
}

/**
 * Revisa los días y horas del mensaje antes de enviarlo (fechas.js: calendario real en la zona del
 * cliente y horario de citas). Si algo no cuadra, le pide al modelo UNA corrección y se queda con
 * ella solo si tiene menos problemas. En el log van solo la zona, los tipos y los conteos: nada
 * del cliente ni del texto.
 */
/**
 * Lo que no sale de las fechas: (1) ya tiene su regalo (ruleta o premio sorpresa) y no tiene cita,
 * pero el mensaje no lleva la pregunta del siguiente paso (el caso de Hilda, 2026-12-20: «Te lo
 * entregamos en la visita a tu casa» y ahí se quedó); (2) nombra la compra («compres o no»).
 */
export function revisarPasoYCompra (chat, texto, resultado = {}) {
  const problemas = []
  if (mencionaCompra(texto)) problemas.push({ tipo: 'menciona_compra', detalle: 'Nombraste la compra («compres o no» o parecido). Está prohibido: di «sin compromiso» (en inglés, «no obligation»).' })
  const cerrado = resultado.humano || resultado.noInteresado || resultado.cancelada || chat?.estado !== 'prospecto'
  if (conRegalo(chat) && !cerrado && !citasVigentes(chat.id).length && !compuertaCita(chat) && !/[?¿]/.test(String(texto || ''))) {
    problemas.push({ tipo: 'sin_siguiente_paso', detalle: `Ya tiene su regalo y todavía no tiene cita, pero tu mensaje no avanza: termina con la pregunta del siguiente paso (${pasoHaciaCita(chat)}). Si ya lo felicitaste, no lo repitas.` })
  }
  return problemas
}

async function revisarFechasDelMensaje (chatId, texto, mensajes, { modelo, conHerramientas = false, system, maxTokens = 700, resultado = {} }) {
  const chat = obtenerChat(chatId)
  const tz = tzDelCliente(chat)
  const revisar = (t) => [...revisarFechas(t, tz), ...revisarPasoYCompra(obtenerChat(chatId), t, resultado)]
  const problemas = revisar(texto)
  if (!problemas.length) return texto
  let corregido = ''
  try {
    const r = await ia().messages.create({
      model: modelo,
      max_tokens: maxTokens,
      system: system ?? sistema(chat),
      ...(conHerramientas ? { tools: HERRAMIENTAS, tool_choice: { type: 'none' } } : {}),
      messages: [...mensajes, { role: 'assistant', content: texto }, { role: 'user', content: notaCorreccionFechas(problemas, tz) }]
    })
    corregido = (Array.isArray(r?.content) ? r.content : []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
  } catch (e) {
    console.error(`[FECHA] ${idPrivado(chatId)} no se pudo corregir: ${e?.status || e?.message || e}`)
  }
  const quedan = corregido ? revisar(corregido).length : problemas.length
  const usar = Boolean(corregido) && quedan < problemas.length
  console.log(`[FECHA] ${idPrivado(chatId)} tz=${tz} problemas=${problemas.length} tipos=${[...new Set(problemas.map(p => p.tipo))].join(',')} corregido=${usar ? 'si' : 'no'}${usar && quedan ? ' quedan=' + quedan : ''}`)
  return usar ? corregido : texto
}

/** Resumen corto del chat para Tomás (cuando toma la conversación) */
export async function resumir (chatId) {
  const chat = obtenerChat(chatId)
  if (!chat?.historial?.length) return ''
  const conversacion = chat.historial.slice(-30).map(h => `${h.rol === 'cliente' ? 'Cliente' : h.rol === 'tomas' ? 'Tomás' : 'Sofía'}: ${h.texto}`).join('\n')
  const citas = citasVigentes(chatId)
  const datos = [
    chat.ciudad ? `Ubicación: ${chat.ciudad}${chat.estadoUS ? ', ' + chat.estadoUS : ''}${chat.codigoPostal ? ' ' + chat.codigoPostal : ''}` : '',
    citas.length ? `Cita: ${citas.map(c => formatoCita(c) + ' — ' + (c.modalidad === 'meet' ? 'Meet' : 'presencial')).join('; ')}` : 'Sin cita',
    chat.regalo ? `Regalo: ${chat.regalo.nombre}` : '',
    chat.eleccionRegalo ? `Eligió: ${textoEleccion(chat.eleccionRegalo.opcion)}` : ''
  ].filter(Boolean).join('\n')
  const r = await ia().messages.create({
    model: config.modelo,
    max_tokens: 250,
    system: 'Resume esta conversación de WhatsApp para Tomás, que va a tomar el chat. En español, máximo 4 líneas cortas, sin saludos: quién es y qué quiere, en qué quedaron, qué falta o qué dudas tiene. No inventes nada.',
    messages: [{ role: 'user', content: `${datos}\n\n${conversacion}` }]
  })
  return r.content.filter(b => b.type === 'text').map(b => b.text).join('\n').trim()
}

const modalidadDe = (m) => (m === 'meet' || m === 'zoom' || m === 'virtual') ? 'meet' : 'presencial'

/** Texto extra para el evento del calendario (promoción y regalo) */
function extraCalendario (chat, modalidad) {
  const o = ofertaActiva(chat)
  return [
    o ? `Promoción: ${o.nombre}` : '',
    chat.regalo ? `Regalo obtenido: ${chat.regalo.nombre}${chat.regalo.codigo ? ' (' + chat.regalo.codigo + ')' : ''}` : '',
    chat.eleccionRegalo && !chat.regalo ? `Regalo elegido: ${textoEleccion(chat.eleccionRegalo.opcion)}` : '',
    modalidad === 'meet' ? 'Regalo: se envía a su casa después de la videollamada.' : ''
  ].filter(Boolean).join('\n')
}

/**
 * Regla de Tomas (2026-12-21): primera opción, que las citas no choquen; última opción, si el cliente
 * solo puede a esa hora, está bien. permitir_choque solo vale para la MISMA hora que antes se le
 * consultó (consultar_disponibilidad devolvió choque y se le ofrecieron las alternativas libres).
 */
function choqueAceptable (chat, entrada) {
  if (entrada?.permitir_choque !== true) return false
  const o = chat?.choqueOfrecido
  const a = Date.parse(o?.inicio || '')
  const b = Date.parse(entrada?.inicio || '')
  return Boolean(o && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 60_000 && Date.now() - (o.t || 0) < 24 * 3600_000)
}

async function ejecutar (nombre, entrada, chat, resultado) {
  if (nombre === 'guardar_nombre') {
    const n = String(entrada.nombre || '').replace(/\s+/g, ' ').trim().slice(0, 80)
    if (!n) return { ok: false, nota: 'No llegó ningún nombre.' }
    if (n !== chat.nombreReal) {
      crearOActualizarChat(chat.id, { nombreReal: n })
      resultado.nombre = n
    }
    return { ok: true, nota: 'Nombre guardado. Sigue con el siguiente paso (si aún no se la hiciste, la pregunta de cómo quiere su regalo: ruleta o premio sorpresa).' }
  }
  if (nombre === 'guardar_ubicacion') {
    const ciudad = String(entrada.ciudad || '').trim().slice(0, 80)
    // el ZIP guardado solo se reutiliza si es la misma ciudad (si se mudó, no arrastra el estado viejo)
    const mismaCiudad = chat.ciudad && ciudad && chat.ciudad.toLowerCase() === ciudad.toLowerCase()
    const zip = (String(entrada.codigo_postal || '').match(/\d{5}/) || [])[0] || (mismaCiudad ? chat.codigoPostal : '') || ''
    // el código postal manda: confirma el estado aunque el cliente o la IA digan otro
    const estado = estadoDesdeZip(zip) || codigoEstado(entrada.estado)
    let zona = null
    let otroWorkspace = null
    if (hayZonas()) {
      const elegida = entrada.zona && entrada.zona !== 'ninguna' ? zonaPorId(entrada.zona) : null
      const porUbicacion = zonaDesdeUbicacion(ciudad, estado)
      // si la IA eligió una zona que no cubre el estado del ZIP, gana la ubicación
      const candidata = elegida && (!estado || (elegida.estados || []).map(codigoEstado).includes(estado)) ? elegida : porUbicacion
      // Aislamiento: ni la ubicación ni la IA pueden llevar el chat a una zona de OTRO workspace.
      // Si vive en territorio de otra empresa, se queda en su workspace, sin zona presencial
      // (solo Meet) y se avisa a Tomás para que decida a mano.
      if (candidata && zonaDelWorkspace(candidata, chat.workspaceId)) zona = candidata
      else if (candidata) otroWorkspace = { zona: candidata.nombre || candidata.id, workspaceId: workspaceDeZona(candidata) }
    }
    const anterior = chat.zona || ''
    const ofertaOriginal = ofertaPorId(chat.oferta)
    const ofertaNoAplica = Boolean(ofertaOriginal && !ofertaValeEn(ofertaOriginal, estado))
    const direccion = String(entrada.direccion || '').trim().slice(0, 200) || (mismaCiudad ? chat.direccion || '' : '')
    crearOActualizarChat(chat.id, { ciudad, estadoUS: estado, codigoPostal: zip, zona: zona?.id || '', ofertaNoAplica, direccion })
    if (zona && (!ofertaOriginal || !ofertaNoAplica)) marcarAvance(chat.id, 'cobertura', 'Cobertura validada')
    resultado.ubicacion = { zonaAnterior: anterior, zonaNueva: zona?.id || '', ciudad, estado, zip, fueraDeOferta: ofertaNoAplica ? ofertaOriginal.nombre : '', ...(otroWorkspace ? { otroWorkspace } : {}) }
    if (!hayZonas()) return { guardado: true, nota: 'Ofrece primero la cita presencial.' }
    if (ofertaNoAplica && !zona) {
      return { guardado: true, presencial: false, nota: `La promoción "${ofertaOriginal.nombre}" no aplica en ${nombreEstado(estado) || 'su zona'}. Dile con amabilidad que vas a confirmar con el equipo la disponibilidad para su zona y usa pasar_a_humano. No le prometas nada.` }
    }
    if (!zona) return { guardado: true, presencial: false, nota: 'No hacemos citas presenciales ahí. Ofrécele la cita por Google Meet (modalidad meet).' }
    return {
      guardado: true,
      presencial: true,
      zona: zona.nombre || zona.id,
      atiendePresencial: quienAtiende(zona),
      nota: ofertaNoAplica
        ? `La promoción "${ofertaOriginal.nombre}" no aplica en su estado: no la menciones más. Sigue normal: ofrece la cita presencial con su regalo premium para la cocina.`
        : compuertaCita(obtenerChat(chat.id)) ? 'Guardado. ' + NOTA_COMPUERTA[compuertaCita(obtenerChat(chat.id))]
          : conRegalo(chat) && !direccionConCalle(direccion) ? 'Guardado. Antes de los horarios te falta la calle y el número de su casa: pídeselos (no le vuelvas a pedir la ciudad ni el código postal).'
            : 'Ofrece la cita presencial (si no la aceptó ya) y propón dos horarios con consultar_disponibilidad.'
    }
  }

  // compuerta: nada de cita antes de girar la ruleta o elegir el premio sorpresa (ningún atajo la salta)
  if (['consultar_disponibilidad', 'acepto_demostracion', 'agendar_cita'].includes(nombre) && compuertaCita(chat)) {
    const motivo = NOTA_COMPUERTA[compuertaCita(chat)]
    return nombre === 'agendar_cita' ? { agendada: false, motivo } : { ok: false, nota: motivo }
  }

  if (nombre === 'consultar_disponibilidad') {
    const zona = zonaPorId(chat.zona)
    const modalidad = modalidadDe(entrada.modalidad)
    if (hayZonas() && !chat.ciudad) return { nota: 'Primero pregunta en qué ciudad vive y usa guardar_ubicacion.' }
    if (modalidad === 'presencial' && hayZonas() && !zona) return { nota: 'No hacemos citas presenciales donde vive. Ofrécele Google Meet.' }
    if (modalidad === 'presencial' && conRegalo(chat) && !direccionConCalle(chat.direccion)) return { nota: 'Antes de proponer horarios pídele su dirección completa (calle y número, ciudad y código postal) para agendar la entrega de su regalo, y guárdala con guardar_ubicacion (en direccion).' }
    const r = consultarDisponibilidad({ fecha: entrada.fecha, hora: entrada.hora, zona, modalidad, tzCliente: tzDelCliente(chat) })
    if (r.choque) {
      // se le ofrecen primero las alternativas libres; esta hora queda como última opción
      crearOActualizarChat(chat.id, { choqueOfrecido: { inicio: r.inicio, t: Date.now() } })
      console.log(`[CHOQUE] ${idPrivado(chat.id)} hora pedida choca con otra cita de la zona: se ofrecen ${r.alternativas?.length || 0} alternativas libres`)
    }
    return { modalidad, ...r }
  }

  if (nombre === 'acepto_demostracion') {
    crearOActualizarChat(chat.id, { aceptoDemo: Date.now() })
    marcarAvance(chat.id, 'acepto', 'Aceptó la cita')
    resultado.aceptoDemo = true
    return { ok: true, nota: 'Ahora propón dos horarios con consultar_disponibilidad.' }
  }

  if (nombre === 'agendar_cita') {
    const permitirChoque = choqueAceptable(chat, entrada)
    const zona = zonaPorId(chat.zona)
    const modalidad = modalidadDe(entrada.modalidad)
    if (hayZonas() && !chat.ciudad) return { agendada: false, motivo: 'Primero confirma la ciudad del cliente con guardar_ubicacion.' }
    if (modalidad === 'presencial' && hayZonas() && !zona) return { agendada: false, motivo: 'Donde vive solo podemos hacer la cita por Google Meet.' }
    if (modalidad === 'presencial' && !String(entrada.direccion || '').trim() && direccionConCalle(chat.direccion)) entrada = { ...entrada, direccion: chat.direccion }
    if (modalidad === 'presencial' && !String(entrada.direccion || '').trim()) return { agendada: false, motivo: 'Para la cita presencial falta la dirección completa.' }
    if (citasVigentes(chat.id).length) return { agendada: false, motivo: 'Ya tiene una cita. Si quiere cambiarla, usa reprogramar_cita.' }
    const r = await crearCita({
      modalidad,
      tzCliente: tzDelCliente(chat),
      chatId: chat.id,
      workspaceId: chat.workspaceId || '',
      telefono: chat.telefono,
      nombre: entrada.nombre,
      inicioISO: entrada.inicio,
      direccion: entrada.direccion,
      ciudad: entrada.ciudad || chat.ciudad,
      estadoUS: chat.estadoUS,
      codigoPostal: chat.codigoPostal,
      notas: entrada.notas,
      zona,
      extraDescripcion: extraCalendario(chat, modalidad),
      permitirChoque
    })
    if (!r.ok) return { agendada: false, motivo: r.motivo }
    if (r.cita.conChoque) console.log(`[CHOQUE] ${idPrivado(chat.id)} cita=${r.cita.id} agendada a la misma hora que otra cita de la zona: el cliente solo podía a esa hora`)
    crearOActualizarChat(chat.id, { nombreReal: entrada.nombre, aceptoDemo: chat.aceptoDemo || Date.now() })
    if (entrada.nombre && entrada.nombre !== chat.nombreReal) resultado.nombre = entrada.nombre
    marcarAvance(chat.id, 'cita', 'Cita agendada')
    resultado.cita = r.cita
    resultado.errorCalendario = r.errorCalendario
    const tzCita = tzDelCliente(chat)
    const cuando = formatoHumano(DateTime.fromISO(r.cita.inicio).setZone(tzCita)) + relativoAHoy(r.cita.inicio, tzCita)
    const recordar = notaRecordatorio(r.cita.inicio, tzCita)
    const o = ofertaActiva(obtenerChat(chat.id))
    const sigue = o && !chat.experienciaEnviada ? ` Después de confirmarle la cita, usa enviar_experiencia para mandarle el enlace de "${o.nombre}".` : ''
    return modalidad === 'meet'
      ? { agendada: true, modalidad: 'meet', cuando, enlaceMeet: r.cita.meetEnlace || null, nota: (r.cita.meetEnlace ? 'Comparte el enlace de Google Meet con el cliente.' : 'Dile que le enviarán el enlace de Google Meet antes de la cita.') + ' En la confirmación di la frase de la entrega del regalo con la breve información de salud y la demostración sin compromiso, y que el regalo se lo enviamos a su casa después de la videollamada.' + recordar + sigue }
      : { agendada: true, modalidad: 'presencial', cuando, direccion: r.cita.direccion, nota: ('Confírmale día, hora y dirección, y di por primera vez: "Con la entrega de tu regalo premium para tu cocina te daremos una breve información de salud y una demostración de nuestros productos, sin compromiso."' + (obtenerChat(chat.id)?.pareja ? '' : ' Al final, pregúntale con suavidad si su pareja podrá estar presente (la cita ya quedó: su respuesta no la frena).') + recordar + sigue) }
  }

  if (nombre === 'reprogramar_cita') {
    const permitirChoque = choqueAceptable(chat, entrada)
    const anterior = citasVigentes(chat.id)[0]
    if (!anterior) return { ok: false, nota: 'No tiene una cita próxima: usa agendar_cita.' }
    const zona = zonaPorId(chat.zona)
    const modalidad = entrada.modalidad ? modalidadDe(entrada.modalidad) : anterior.modalidad
    const direccion = String(entrada.direccion || '').trim() || (modalidad === 'presencial' ? anterior.direccion : '')
    if (modalidad === 'presencial' && hayZonas() && !zona) return { ok: false, nota: 'Donde vive solo podemos hacer la cita por Google Meet.' }
    if (modalidad === 'presencial' && !direccion) return { ok: false, nota: 'Para la cita presencial falta la dirección completa.' }
    const r = await crearCita({
      modalidad,
      tzCliente: tzDelCliente(chat),
      chatId: chat.id,
      workspaceId: chat.workspaceId || '',
      telefono: chat.telefono,
      nombre: anterior.nombre,
      inicioISO: entrada.inicio,
      direccion,
      ciudad: chat.ciudad || anterior.ciudad,
      estadoUS: chat.estadoUS,
      codigoPostal: chat.codigoPostal,
      notas: [anterior.notas, entrada.motivo ? `Reprogramada: ${entrada.motivo}` : 'Reprogramada'].filter(Boolean).join(' · '),
      zona,
      excluirId: anterior.id,
      extraDescripcion: extraCalendario(chat, modalidad),
      permitirChoque
    })
    // la anterior sigue en pie si la nueva no se pudo apartar
    if (!r.ok) return { ok: false, nota: r.motivo + ' La cita anterior sigue en pie.' }
    actualizarCita(r.cita.id, { reprogramadaDe: anterior.id })
    await cancelarCita(anterior.id, 'Reprogramada' + (entrada.motivo ? ': ' + entrada.motivo : ''))
    actualizarCita(anterior.id, { reprogramadaA: r.cita.id })
    resultado.reprogramada = { anterior, nueva: r.cita, motivo: entrada.motivo || '' }
    resultado.errorCalendario = r.errorCalendario
    const tzCita = tzDelCliente(chat)
    const cuando = formatoHumano(DateTime.fromISO(r.cita.inicio).setZone(tzCita)) + relativoAHoy(r.cita.inicio, tzCita)
    return { ok: true, cuando, modalidad, ...(modalidad === 'meet' ? { enlaceMeet: r.cita.meetEnlace || null } : { direccion }), nota: 'Confírmale el nuevo día y hora.' + notaRecordatorio(r.cita.inicio, tzCita) }
  }

  if (nombre === 'confirmar_cita') {
    const c = citasVigentes(chat.id)[0]
    if (!c) return { ok: false, nota: 'No tiene una cita próxima.' }
    actualizarCita(c.id, { confirmacion: 'confirmada', confirmadaEn: Date.now() })
    marcarAvance(chat.id, 'confirmada', 'Cita confirmada')
    resultado.confirmada = c
    return { ok: true, cuando: formatoCita(c), nota: 'Agradécele y recuérdale el regalo premium para su cocina.' }
  }

  if (nombre === 'cancelar_cita') {
    const c = citasVigentes(chat.id)[0]
    if (!c) return { ok: false, nota: 'No tiene una cita próxima.' }
    await cancelarCita(c.id, entrada.motivo || '')
    marcarAvance(chat.id, 'cancelada', 'Cita cancelada')
    resultado.cancelada = { ...c, motivo: entrada.motivo || '' }
    return { ok: true, nota: 'Cita cancelada. Despídete con amabilidad y déjale la puerta abierta.' }
  }

  if (nombre === 'guardar_eleccion_regalo') {
    if (mecanicaPropia(chat)) return { ok: false, nota: 'Este anuncio tiene su propia promoción con enlace: sigue con esa y no preguntes por la ruleta ni por el premio sorpresa.' }
    const opcion = ['ruleta', 'sorpresa', 'sin_elegir'].includes(entrada.eleccion) ? entrada.eleccion : ''
    if (!opcion) return { ok: false, nota: 'eleccion debe ser "ruleta", "sorpresa" o "sin_elegir".' }
    // primero la pregunta: aunque diga «quiero participar en la ruleta», elige cuando se le pregunta
    if (!chat.eleccionRegalo && !preguntoEleccionRegalo(chat.historial)) {
      return { ok: false, nota: 'Todavía no le hiciste la pregunta. Pregúntale ahora en UNA frase si prefiere girar la ruleta 🎡 o un premio sorpresa que le llevamos a su casa (las dos se entregan en la visita en su casa, sin compromiso) y espera su respuesta. No le mandes ningún enlace todavía.' }
    }
    const anterior = chat.eleccionRegalo?.opcion || ''
    const cambio = anterior !== opcion
    if (cambio) {
      crearOActualizarChat(chat.id, { eleccionRegalo: { opcion, t: Date.now() } })
      marcarAvance(chat.id, 'eleccion_regalo', 'Regalo elegido: ' + textoEleccion(opcion))
    }
    if (opcion === 'sin_elegir') {
      if (cambio) resultado.eleccionRegalo = { opcion }
      return { ok: true, nota: 'Listo, no le vuelvas a preguntar por el regalo. Sigue con la cita.' }
    }
    if (opcion === 'sorpresa') {
      if (cambio) resultado.eleccionRegalo = { opcion }
      return { ok: true, nota: `Confírmale en una frase que su premio sorpresa se lo lleva el ${FRASE_DISTRIBUIDOR} en la visita en su casa, sin compromiso (nunca nombres la compra), y en el MISMO mensaje sigue con la cita: ${pasoHaciaCita(chat)}. Tu mensaje termina con esa pregunta. No describas el premio.` }
    }
    // ruleta
    if (chat.ruletaEnviada) return { ok: true, yaEnviada: true, nota: 'Ya le enviaste su enlace de la ruleta; no lo repitas salvo que te lo pida. Sigue con la cita.' }
    const enlace = enlaceRuleta(telefonoRuleta(chat))
    if (cambio || enlace) resultado.eleccionRegalo = { opcion, codigo: codigoRuleta(telefonoRuleta(chat)) }
    if (!enlace) {
      resultado.ruletaSinUrl = true
      return { ok: true, enlaceListo: false, nota: 'Su enlace de la ruleta todavía no está listo. NO inventes ni escribas ningún enlace: dile en una frase que se lo envías en cuanto esté listo y sigue con la cita.' }
    }
    resultado.ruleta = enlace
    return { ok: true, enlaceListo: true, nota: 'Su enlace personal de la ruleta sale con la foto del regalo en un mensaje aparte justo después del tuyo: NO lo copies ni escribas ningún enlace. Tu mensaje: una frase corta (que gire su ruleta y te escriba con su premio). NO ofrezcas cita ni pidas ciudad todavía: espera a que vuelva con su premio.' }
  }

  if (nombre === 'enviar_experiencia') {
    const o = ofertaActiva(chat)
    if (!o || !o.enlace) return { ok: false, nota: 'Este cliente no tiene una promoción con enlace.' }
    if (!citasVigentes(chat.id).length) return { ok: false, nota: 'Primero aparta la cita; el enlace se envía después de agendar.' }
    if (chat.experienciaEnviada) return { ok: true, yaEnviada: true, nota: 'Ya se lo enviaste antes; no lo repitas salvo que te lo pida.' }
    resultado.experiencia = String(o.mensajeEnlace || '{enlace}').replace('{enlace}', o.enlace)
    return { ok: true, nota: 'El enlace sale en un mensaje aparte justo después del tuyo: NO lo copies. Tu mensaje debe ser una frase corta (por ejemplo, "Y ahora, lo divertido…") o nada.' }
  }

  if (nombre === 'marcar_no_interesado') {
    // «No gracias, la otra vez… nunca me entregó nada» es una objeción, no un «no» definitivo:
    // la primera vez que la cuenta se contesta (empatía + garantía) en lugar de cerrar el chat.
    if (primeraMalaExperiencia(chat.historial || [])) {
      console.log('[OBJECION] mala_experiencia: marcar_no_interesado rechazado (primera vez)')
      return { ok: false, nota: 'NO lo marques como no interesado todavía: contó una mala experiencia anterior, es una objeción. Contéstale con empatía («qué mal que hayas pasado por eso»), garantízale que el distribuidor o la distribuidora autorizada que lo visite SÍ le entrega el regalo que ganó, dile que somos una oficina muy seria en eso y retoma la cita con una pregunta suave, sin presionar.' }
    }
    crearOActualizarChat(chat.id, { noInteresado: Date.now() })
    marcarAvance(chat.id, 'no_interesado', 'No interesado')
    resultado.noInteresado = { motivo: entrada.motivo || '' }
    return { ok: true, nota: 'Listo, no se le volverá a escribir. Despídete con amabilidad, sin presión.' }
  }

  if (nombre === 'pasar_a_humano') {
    resultado.humano = { motivo: entrada.motivo, resumen: entrada.resumen }
    return { ok: true, nota: `El equipo fue avisado. Despídete brevemente diciendo que el ${FRASE_DISTRIBUIDOR} le escribirá pronto (no digas nombres).` }
  }
  return { error: 'Herramienta desconocida' }
}
