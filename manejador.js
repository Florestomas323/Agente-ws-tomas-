// Decide a qué mensajes contestar, cuándo callarse y cuándo avisarte.
// No depende de Baileys directamente: recibe funciones para enviar (así se puede probar sin WhatsApp).
import { ajustes, config } from './config.js'
import { crearEscritor } from './escritura.js'
import { responder, resumir, tzDelCliente, citasVigentes, marcarAvance, enlaceRuletaPendiente, mecanicaPropia, textoSeguimiento, pidioAgendar, direccionConCalle } from './agente.js'
import { leerRegresoRuleta, codigoRuleta, textoEleccion, telefonoRuleta, imagenRuleta, textoEnlaceRuleta } from './ruleta.js'
import { DateTime } from 'luxon'
import { ahora, formatoCita, formatoHumano, consultarDisponibilidad } from './calendario.js'
import {
  obtenerChat, crearOActualizarChat, agregarAlHistorial, contarRespuesta, botActivo, marcarConocidos,
  listarCitas, actualizarCita, listarChats, yaProcesado, registrarCodigoRegalo, fijarWorkspace,
  eliminarChat as borrarChat, olvidarEliminado
} from './almacen.js'
import {
  zonaDesdeAnuncio, zonaPorId, numerosDeZona, gruposDeZona, nombreEstado, hayZonas, ofertaDesde, ofertaPorId, numeroBonito, zonaHorariaDe
} from './zonas.js'
import { sincronizarProspecto, sincronizarEstado, procesarColaCrm, citaParaCrm } from './crm.js'
import { resolverWorkspaceInicial, zonaDelWorkspace, zonasDelWorkspace, nombreWorkspace } from './workspace.js'
import { idPrivado } from './privado.js'
import { sinMencionDeCompra, mencionaCompra } from './compromiso.js'
import { fechaCorta } from './fechas.js'
import { detectarIdioma } from './idioma.js'
import { respuestaPareja, llevaCierre, textoCierrePareja, preguntaParejaSinRespuesta } from './pareja.js'
import { mensajesPendientes } from './ruta.js'
import { sinNombresDistribuidor, clientePreguntoCompania, contestarCompaniaSiFalta, FRASE_DISTRIBUIDOR } from './marca.js'

const esGrupoOEspecial = (jid) =>
  !jid || jid.endsWith('@g.us') || jid.endsWith('@broadcast') || jid.endsWith('@newsletter') || jid === 'status@broadcast'

const digitos = (jid) => (jid || '').split('@')[0].split(':')[0]

function desenvolver (m) {
  let c = m
  for (let i = 0; i < 5 && c; i++) {
    const dentro = c.ephemeralMessage?.message || c.viewOnceMessage?.message || c.viewOnceMessageV2?.message ||
      c.viewOnceMessageV2Extension?.message || c.documentWithCaptionMessage?.message || c.editedMessage?.message || c.deviceSentMessage?.message
    if (!dentro) break
    c = dentro
  }
  return c || {}
}

/** ¿Es una nota de voz / audio? */
export const esAudio = (mensaje) => Boolean(desenvolver(mensaje).audioMessage)

/** Saca el texto legible de un mensaje de WhatsApp (o una descripción si no es texto) */
export function leerContenido (mensaje) {
  const m = desenvolver(mensaje)
  if (m.protocolMessage || m.reactionMessage || m.senderKeyDistributionMessage && Object.keys(m).length === 1) return null
  if (m.conversation) return m.conversation
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text
  if (m.imageMessage) return '[El cliente envió una foto]' + (m.imageMessage.caption ? ' ' + m.imageMessage.caption : '')
  if (m.videoMessage) return '[El cliente envió un video]' + (m.videoMessage.caption ? ' ' + m.videoMessage.caption : '')
  if (m.audioMessage) return '[El cliente envió una nota de voz que no se pudo escuchar]'
  if (m.documentMessage) return '[El cliente envió un documento]' + (m.documentMessage.caption ? ' ' + m.documentMessage.caption : '')
  if (m.locationMessage) {
    const l = m.locationMessage
    return `[El cliente compartió su ubicación: ${[l.name, l.address].filter(Boolean).join(', ')} — https://maps.google.com/?q=${l.degreesLatitude},${l.degreesLongitude}]`
  }
  if (m.contactMessage) return '[El cliente compartió un contacto: ' + (m.contactMessage.displayName || '') + ']'
  if (m.stickerMessage) return '[sticker]'
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText
  if (m.listResponseMessage?.title) return m.listResponseMessage.title
  return null
}

/** Detecta si el mensaje viene de un anuncio "clic a WhatsApp" de Meta */
export function datosDeAnuncio (mensaje) {
  const m = desenvolver(mensaje)
  for (const v of Object.values(m)) {
    const ci = v && typeof v === 'object' ? v.contextInfo : null
    if (!ci) continue
    const fuente = `${ci.conversionSource || ''} ${ci.entryPointConversionSource || ''} ${ci.entryPointConversionApp || ''}`
    if (ci.externalAdReply || ci.ctwaPayload || /ad|ctwa/i.test(fuente)) {
      const ad = ci.externalAdReply || {}
      return {
        esAnuncio: true,
        titulo: [ad.title, ad.body].filter(Boolean).join(' — ').slice(0, 200),
        id: ad.sourceType === 'ad' && ad.sourceId ? String(ad.sourceId) : '',
        url: ad.sourceUrl || '',
        // todo el texto del anuncio, para reconocer la zona y la promoción por sus palabras
        texto: [ad.title, ad.body, ad.sourceUrl, ad.greetingMessageBody, ad.ref].filter(Boolean).join(' ')
      }
    }
  }
  return { esAnuncio: false }
}

/**
 * Lee el mensaje que manda el botón «Reclamar premio», por ejemplo:
 * "🎁 Gané: Chocolatera · Código SE-4F7K"
 */
export function leerRegalo (texto) {
  const t = String(texto || '')
  // solo el mensaje del botón: trae 🎁 o un código, no una frase cualquiera con "gané"
  if (!/🎁/.test(t) && !/c[oó]digo\s*[:#]?\s*[A-Z0-9]/i.test(t)) return null
  const premio = t.match(/gan[eé]\s*[:\-]?\s*([^·|\n]+?)(?=\s*(?:[·|\n]|c[oó]digo|$))/i)
  if (!premio) return null
  const codigo = t.match(/c[oó]digo\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,24})/i)
  const nombre = premio[1].replace(/^(un|una|el|la)\s+/i, '').replace(/[.,;:!¡\s]+$/, '').trim()
  if (!nombre || nombre.length > 80 || !/[a-záéíóúñ]{3}/i.test(nombre)) return null
  return { nombre, codigo: codigo ? codigo[1].toUpperCase() : '' }
}

function tieneFraseClave (texto) {
  const t = (texto || '').toLowerCase()
  return (ajustes.frasesClave || []).some(f => t.includes(f.toLowerCase()))
}

/**
 * Campos del chat que salen del anuncio: zona y promoción si sus palabras las delatan.
 * Busca en el texto del anuncio y también en el primer mensaje (el mensaje prellenado del anuncio),
 * porque el nombre interno de la campaña en el Administrador de anuncios no llega por WhatsApp.
 */
function datosAnuncio (anuncio, primerMensaje = '', workspaceId = '') {
  const texto = (anuncio.texto || '') + ' ' + primerMensaje
  const encontrada = anuncio.esAnuncio ? zonaDesdeAnuncio(texto) : null
  // la zona (horarios, quién atiende, avisos) solo se acepta si es del workspace del chat:
  // el mensaje del cliente puede sugerir una zona, pero nunca una de otra empresa
  const z = encontrada && zonaDelWorkspace(encontrada, workspaceId) ? encontrada : null
  const o = ofertaDesde({ texto, zonaId: z?.id || '', esAnuncio: anuncio.esAnuncio })
  return {
    ...(anuncio.esAnuncio ? { anuncio: anuncio.titulo || '', anuncioId: anuncio.id || '', anuncioUrl: anuncio.url || '' } : {}),
    ...(z ? { zona: z.id, zonaFuente: 'anuncio' } : {}),
    ...(o ? { oferta: o.id } : {})
  }
}

const pausa = (ms) => new Promise(r => setTimeout(r, ms))

const numeroAjuste = (v, def) => (v === '' || v == null || !Number.isFinite(Number(v)) || Number(v) < 0 ? def : Number(v))
/**
 * Ritmo de «escribiendo» de los ajustes (por servicio: Impact y APC):
 *  - segundosPorPalabraEscribiendo (1,5 ≈ 40 palabras por minuto): «escribiendo» de cada burbuja =
 *    palabras × este valor. 0 = fórmula anterior por caracteres (variables ESCRITURA_*).
 *  - pausaEntreMensajesSegundos (10): mínimo de «escribiendo» de cada mensaje que sigue a otro del
 *    mismo turno (saludo → pregunta → enlace…): la fórmula manda si da más.
 *  - escribiendoMaximoSegundos (90): tope por burbuja.
 */
export function ritmoDeAjustes (aj = ajustes) {
  return {
    segundosPorPalabra: numeroAjuste(aj.segundosPorPalabraEscribiendo, 1.5),
    minEntreMensajesMs: numeroAjuste(aj.pausaEntreMensajesSegundos, 10) * 1000,
    maxPalabrasMs: numeroAjuste(aj.escribiendoMaximoSegundos, 90) * 1000
  }
}

/** Ventana para recuperar mensajes que llegaron tarde como historial (append) */
export const VENTANA_APPEND_MS = 60 * 60_000
export function appendElegible ({ anuncio = false, estado = '', frase = false, edadMs = 0 } = {}) {
  return edadMs <= VENTANA_APPEND_MS && (anuncio || ['prospecto', 'pausado'].includes(estado) || frase)
}
/**
 * Filtra un lote append: solo el último entrante por chat, sin responder si Tomás
 * ya escribió después en ese chat, con tope de chats por lote. Los salientes
 * siempre pasan (para pausar el bot si intervino a mano).
 */
export function filtrarLoteAppend (messages, esIdDelBot = () => false, tope = 10) {
  const ts = (m) => Number(m.messageTimestamp || 0)
  const ultimoEntrante = new Map()
  for (const m of messages) {
    if (m.key?.fromMe || !m.message) continue
    const jid = m.key?.remoteJid
    if (!ultimoEntrante.has(jid) || ts(m) >= ts(ultimoEntrante.get(jid))) ultimoEntrante.set(jid, m)
  }
  const conManualPosterior = new Set()
  for (const m of messages) {
    if (!m.key?.fromMe || esIdDelBot(m.key?.id)) continue
    const entrante = ultimoEntrante.get(m.key?.remoteJid)
    if (entrante && ts(m) > ts(entrante)) conManualPosterior.add(m.key.remoteJid)
  }
  const elegidos = [...ultimoEntrante.entries()]
    .filter(([jid]) => !conManualPosterior.has(jid))
    .sort((a, b) => ts(b[1]) - ts(a[1])).slice(0, tope).map(([, m]) => m)
  const set = new Set(elegidos)
  return messages.filter(m => m.key?.fromMe || set.has(m))
}

/**
 * Regalo de la cita, en texto, o '' si todavía no se sabe: el premio que ganó (ruleta o juego
 * de la promoción), el premio sorpresa que eligió o, en las campañas con su propia mecánica
 * (p. ej. Sombrero Encantado), la promoción cuyo regalo se revela en su juego.
 */
export function regaloDeCita (chat) {
  if (chat?.regalo?.nombre) return chat.regalo.nombre + (chat.regalo.codigo ? ` (código ${chat.regalo.codigo})` : '')
  if (chat?.eleccionRegalo?.opcion === 'sorpresa') return textoEleccion('sorpresa')
  if (mecanicaPropia(chat)) return `Promoción ${ofertaPorId(chat.oferta)?.nombre || ''}`.trim()
  return ''
}

/**
 * ÚNICA condición para avisar al grupo de WhatsApp: una cita presencial agendada con TODA la
 * información: nombre, teléfono, ciudad o código postal, dirección completa, fecha y hora y el
 * regalo elegido (decisión de Tomas, 2026-12-20). La cita en el CRM se agenda antes, con dirección
 * y fecha y hora; lo que espera la información completa es solo este aviso. La respuesta de la
 * pareja no lo frena; lo que llegue después actualiza el aviso (actualizarAvisoGrupo).
 * Devuelve lo que falta ([] = se avisa).
 */
export function faltaParaAvisoGrupo (cita, chat) {
  const falta = []
  if (!cita || cita.estado !== 'agendada') return ['cita agendada']
  if (cita.modalidad === 'meet') return ['cita presencial (las de Google Meet no van al grupo)']
  if (!String(cita.nombre || chat?.nombreReal || '').trim()) falta.push('nombre')
  if (String(cita.telefono || chat?.telefono || '').replace(/\D/g, '').length < 7) falta.push('teléfono')
  if (!(cita.ciudad || cita.codigoPostal || chat?.ciudad || chat?.codigoPostal)) falta.push('ciudad o código postal')
  if (!String(cita.direccion || '').trim()) falta.push('dirección')
  if (!cita.inicio || !DateTime.fromISO(cita.inicio).isValid) falta.push('fecha y hora')
  // decisión de Tomas (2026-12-21 13:05 CT): el regalo NO frena el aviso; si agendó sin elegirlo,
  // sale igual con «🎁 Su regalo: no eligió» (lineaRegalo). La respuesta de la pareja tampoco lo frena.
  return falta
}

/**
 * Línea del regalo en el aviso al grupo: el regalo con su código, o «🎁 Su regalo: no eligió» si
 * agendó sin elegirlo (decisión de Tomas, 2026-12-21). Si eligió la ruleta pero todavía no la giró
 * (solo pasa sin enlace de ruleta), se dice así, para no afirmar que no eligió.
 */
export function lineaRegalo (chat) {
  const r = regaloDeCita(chat)
  if (r) return `🎁 ${r}`
  if (chat?.eleccionRegalo?.opcion === 'ruleta') return '🎁 Su regalo: eligió la ruleta (todavía no la gira)'
  return '🎁 Su regalo: no eligió'
}

/** Lo que contestó sobre la pareja, para el aviso al grupo y Royal Sales IA */
export const textoPareja = (chat) => ({ si: 'sí estará', no: 'no estará', sin_respuesta: 'no contestó' })[chat?.pareja?.estado] || ''

/** Versión de la plantilla del aviso: los avisos guardados con otra se toman como base, sin reenviarse */
export const FORMATO_AVISO = 2
const limpiarEspacios = (t) => String(t || '').replace(/[\u00a0\u202f]/g, ' ')

/**
 * Día y hora de la cita en la hora local del cliente; si el grupo que recibe el aviso es de otra
 * zona horaria, su hora va en la misma línea: «lunes 21 de diciembre, 6:00 p. m. (5:00 p. m. hora de Texas)».
 */
export function diaYHoraCita (c, ch) {
  const tzCliente = c.tzCliente || c.zonaHoraria || zonaHorariaDe(null)
  const zonaGrupo = zonaPorId(ch?.zona) || zonasDelWorkspace(ch?.workspaceId)[0] || null
  const tzGrupo = zonaHorariaDe(zonaGrupo)
  const dt = DateTime.fromISO(c.inicio).setZone(tzCliente)
  const local = limpiarEspacios(formatoHumano(dt))
  if (tzGrupo === tzCliente) return local
  const enGrupo = limpiarEspacios(dt.setZone(tzGrupo).setLocale('es').toFormat('h:mm a'))
  return `${local} (${enGrupo} hora de ${zonaGrupo?.nombre || 'Texas'})`
}

/** Dirección completa: la que dio el cliente y, si no la traen, su ciudad, estado y código postal */
export function direccionCompleta (c, ch) {
  const dir = String(c.direccion || '').trim()
  const bajo = dir.toLowerCase()
  const estado = c.estadoUS || ch?.estadoUS || ''
  const faltan = [c.ciudad || ch?.ciudad, estado, c.codigoPostal || ch?.codigoPostal]
    .filter(Boolean).filter(x => !bajo.includes(String(x).toLowerCase()) && !(x === estado && bajo.includes(String(nombreEstado(estado)).toLowerCase())))
  return [dir, ...faltan].filter(Boolean).join(', ')
}

/** El único detalle extra del aviso: si la pareja estará (o no); si no hay, la nota de la cita; si no, nada */
export function detalleCita (c, ch) {
  const pareja = ch?.pareja?.estado
  if (pareja === 'si') return '👫 Su pareja sí estará en la cita'
  if (pareja === 'no') return '👫 Su pareja no estará en la cita'
  const nota = String(c.notas || '').replace(/\s+/g, ' ').trim()
  return nota ? `📝 ${nota.length > 140 ? nota.slice(0, 139) + '…' : nota}` : ''
}

/**
 * @param {object} io
 * @param {(jid:string, texto:string)=>Promise<void>} io.enviarTexto
 * @param {(jid:string, activo:boolean)=>Promise<void>} io.escribiendo
 * @param {(ms:number)=>Promise<void>} [io.dormir]  espera entre «escribiendo» y el envío (para pruebas; por defecto, setTimeout)
 * @param {(texto:string, extras?:string[], grupos?:string[], op?:{sinDueno?:boolean})=>Promise<void>} io.avisar  aviso a Tomás y, si se pasan, a otros números y grupos (sinDueno: solo a los grupos)
 * @param {(id:string)=>boolean} io.esIdDelBot
 * @param {(jid:string)=>boolean} io.esChatPropio
 * @param {(msg:object)=>Promise<string>} [io.transcribir]  nota de voz → texto ('' si no se pudo)
 * @param {()=>boolean} [io.conectado]
 */
export function crearManejador (io) {
  // Avisos personales (a Tomás, a «Mis notas» y a los números avisarA de la zona): se apagan por
  // tenant con "avisosPersonales": false (Impact y APC). Entonces NO sale ninguno, sin respaldo: el
  // prospecto y su avance quedan en Royal Sales IA, y lo único que sale es el aviso al grupo con
  // la cita completa (avisarCitaLista). Solo queda una línea en el log, sin datos del cliente.
  const avisosPersonales = () => ajustes.avisosPersonales !== false
  const personalApagado = (texto) => {
    console.log(`[AVISO-PERSONAL] apagado (${String(texto || '').length} caracteres)`)
    return Promise.resolve()
  }
  const avisarDueno = (texto) => avisosPersonales() ? io.avisar(texto, [], []) : personalApagado(texto)
  /**
   * Aviso a Tomás y a la zona del chat (números y grupo, p. ej. "APC Millenium").
   * Las citas por Meet las atiende Tomás: esas solo le llegan a él.
   */
  // Regla de marca (marca.js): lo que ve el prospecto o el grupo de la zona no nombra distribuidores,
  // y la compañía solo sale si el prospecto la preguntó. El nombre del propio prospecto no se toca.
  // y nunca nombra la compra («compres o no» → «sin compromiso»: compromiso.js)
  const limpiar = (chat, texto, nombres = []) => sinNombresDistribuidor(sinMencionDeCompra(texto, detectarIdioma(chat?.historial || [])), {
    historial: chat?.historial || [],
    idioma: detectarIdioma(chat?.historial || []),
    permitirCompania: clientePreguntoCompania(chat?.historial || []),
    nombresCliente: [chat?.nombre, chat?.nombreReal, ...nombres]
  })
  // Los GRUPOS de WhatsApp solo reciben la cita completa (avisarCitaLista, que pasa alGrupo):
  // todo lo demás (prospecto nuevo, regalo, ubicación, cancelaciones, recordatorios…) va a Tomás
  // y a los números de la zona, nunca al grupo.
  const avisarZona = (chat, textoOriginal, { modalidad, nombres = [], alGrupo = false, pideUnaPersona = false } = {}) => {
    const texto = sinNombresDistribuidor(textoOriginal, {
      historial: chat?.historial || [],
      permitirCompania: clientePreguntoCompania(chat?.historial || []),
      nombresCliente: [chat?.nombre, chat?.nombreReal, ...nombres]
    })
    const z = zonaPorId(chat?.zona)
    // los números y grupos de una zona solo reciben chats de SU workspace (si no, solo Tomás)
    const zonaAsignada = z && zonaDelWorkspace(z, chat?.workspaceId) ? z : null
   // Prospecto nuevo sin zona asignada: se avisa a la primera zona de su workspace.
   const zona  = zonaAsignada || (!z ? zonasDelWorkspace(chat?.workspaceId)[0] || null : null)
    const grupos = alGrupo && modalidad !== 'meet' ? gruposDeZona(zona) : []
    // ÚNICA excepción a los avisos personales apagados: el prospecto pidió hablar con una persona
    // (pasar_a_humano) → solo a Tomás (NUMERO_AVISOS o «Mis notas»), sin números de zona ni grupo
    if (!avisosPersonales() && pideUnaPersona) return io.avisar(texto, [], [])
    if (!avisosPersonales()) return grupos.length ? io.avisar(texto, [], grupos, { sinDueno: true }) : personalApagado(texto)
    if (modalidad === 'meet') return io.avisar(texto, [], [])
    return io.avisar(texto, numerosDeZona(zona), grupos)
  }
  const modalidadTexto = (c) => c.modalidad === 'meet'
    ? `📹 Google Meet${c.meetEnlace ? ' — ' + c.meetEnlace : ' — falta el enlace, envíaselo antes de la cita'} (regalo: se envía a su casa después)`
    : `🏠 Presencial — 📍 ${c.direccion}`
  const tel = (chat, jid) => chat?.telefono || digitos(jid)
  const etiquetaZona = (chat) => {
    const z = zonaPorId(chat?.zona)
    const lugar = [chat?.ciudad, chat?.estadoUS ? nombreEstado(chat.estadoUS) : '', chat?.codigoPostal].filter(Boolean).join(', ')
    if (z) {
      const detalle = lugar ? ` (${lugar})` : (chat.zonaFuente === 'anuncio' ? ' (según el anuncio; falta confirmar su ciudad)' : '')
      return `📍 ${z.nombre || z.id}${detalle} — atiende el ${FRASE_DISTRIBUIDOR}`
    }
    if (lugar) return hayZonas() ? `📍 ${lugar} — fuera de tus zonas` : `📍 ${lugar}`
    return '📍 Zona por confirmar'
  }
  const etiquetaOferta = (chat) => {
    const o = ofertaPorId(chat?.oferta)
    return o ? `\n🎁 Promoción: ${o.nombre}${chat.ofertaNoAplica ? ' (no aplica donde vive)' : ''}` : ''
  }
  /** Cómo quiere su regalo (ruleta o premio sorpresa) y, si ya lo ganó, cuál */
  const etiquetaRegalo = (chat) => {
    const partes = []
    const e = chat?.eleccionRegalo
    if (e) partes.push(e.opcion === 'ruleta' ? `🎡 Regalo: ${textoEleccion('ruleta')} (código ${codigoRuleta(telefonoRuleta(chat))}${chat.ruletaEnviada ? ', enlace enviado' : ', enlace pendiente'})` : `🎁 Regalo: ${textoEleccion(e.opcion)}`)
    if (chat?.regalo?.origen === 'ruleta') partes.push(`🏆 Ganó en la ruleta: ${chat.regalo.nombre}${chat.regalo.codigo ? ` (código ${chat.regalo.codigo})` : ''}`)
    return partes.length ? '\n' + partes.join('\n') : ''
  }
  const crmAhora = () => procesarColaCrm(avisarDueno).catch(e => console.error('Cola CRM:', e.message))

  /**
   * Cuerpo del aviso de cita (sin encabezado), con la plantilla corta de Tomas (2026-12-20), igual
   * para Impact y APC: una línea por dato y nada repetido. Es también lo que se compara para saber
   * si llegó información nueva (actualizarAvisoGrupo).
   *   👤 nombre · 📅 día y hora del cliente (+ la hora del grupo si es otra zona) · 📱 teléfono ·
   *   📍 dirección completa (o el Meet) · 🎁 regalo con su código · y un detalle, solo si lo hay
   * Sin zona, sin «atiende el distribuidor», sin el texto del anuncio ni bloques de campaña.
   */
  const cuerpoCita = (c, ch, jid) => [
    `👤 ${c.nombre || ch?.nombreReal || ch?.nombre || 'Sin nombre'}`,
    `📅 ${diaYHoraCita(c, ch)}`,
    `📱 ${numeroBonito(c.telefono || tel(ch, jid))}`,
    c.modalidad === 'meet' ? `📹 Google Meet${c.meetEnlace ? ': ' + c.meetEnlace : ' (falta el enlace)'}` : `📍 ${direccionCompleta(c, ch)}`,
    c.modalidad === 'meet' ? (regaloDeCita(ch) ? `🎁 ${regaloDeCita(ch)}` : '') : lineaRegalo(ch),
    detalleCita(c, ch)
  ].filter(Boolean).join('\n')
  const textoCitaLista = (c, ch, jid, encabezado = '🗓️ *Nueva cita agendada*') => `${encabezado}\n${cuerpoCita(c, ch, jid)}`

  /**
   * Aviso al grupo de la zona: SOLO si faltaParaAvisoGrupo() no encuentra nada que falte, y una
   * sola vez por cita (cita.avisoGrupo). Es el único lugar que pasa alGrupo: true.
   * @returns {Promise<boolean>} si se avisó al grupo
   */
  async function avisarCitaLista (jid, cita, encabezado) {
    const c = listarCitas().find(x => x.id === cita?.id) || cita
    const ch = obtenerChat(jid)
    if (!c || !ch || c.avisoGrupo) return false
    const falta = faltaParaAvisoGrupo(c, ch)
    if (falta.length) {
      console.log(`[AVISO-GRUPO] ${idPrivado(jid)} cita=${c.id} sin_aviso falta=${falta.join('|')}`)
      return false
    }
    // antes de enviar: nunca dos avisos de la misma cita; el cuerpo queda para comparar después
    actualizarCita(c.id, { avisoGrupo: Date.now(), avisoGrupoTexto: cuerpoCita(c, ch, jid), avisoGrupoFormato: FORMATO_AVISO })
    console.log(`[AVISO-GRUPO] ${idPrivado(jid)} cita=${c.id} enviado`)
    await avisarZona(ch, textoCitaLista(c, ch, jid, encabezado), { modalidad: c.modalidad, nombres: [c.nombre], alGrupo: true })
      .catch(e => console.error('Aviso de cita al grupo falló', e.message))
    return true
  }

  /**
   * Si una cita ya agendada se completó después (llegó su ciudad…), ahora sí va al grupo; y si ya se
   * avisó y después llegó información nueva (la respuesta de la pareja, el regalo, otro dato), se
   * reenvía al grupo el aviso actualizado y se edita el MISMO registro en Royal Sales IA.
   */
  async function revisarCitasListas (jid) {
    for (const c of citasVigentes(jid)) {
      if (c.modalidad !== 'meet' && !c.avisoGrupo && c.avisoCita) await avisarCitaLista(jid, c)
    }
    await actualizarAvisoGrupo(jid)
  }

  async function actualizarAvisoGrupo (jid) {
    const ch = obtenerChat(jid)
    if (!ch) return
    for (const c of citasVigentes(jid)) {
      if (c.modalidad === 'meet' || !c.avisoGrupo) continue
      const cuerpo = cuerpoCita(c, ch, jid)
      // citas avisadas antes de esta regla o con la plantilla anterior: su estado actual pasa a ser
      // el punto de partida, SIN reenviar nada (el cambio de formato no es información nueva)
      if (!c.avisoGrupoTexto || (c.avisoGrupoFormato || 1) !== FORMATO_AVISO) {
        actualizarCita(c.id, { avisoGrupoTexto: cuerpo, avisoGrupoFormato: FORMATO_AVISO })
        continue
      }
      if (cuerpo === c.avisoGrupoTexto) continue
      actualizarCita(c.id, { avisoGrupoTexto: cuerpo, avisoGrupoActualizado: Date.now() })
      console.log(`[AVISO-GRUPO] ${idPrivado(jid)} cita=${c.id} actualizado`)
      await avisarZona(ch, `🔄 *Cita actualizada*\n${cuerpo}`, { modalidad: c.modalidad, nombres: [c.nombre], alGrupo: true })
        .catch(e => console.error('Aviso de cita actualizada al grupo falló', e.message))
      sincronizarProspecto(jid) // el mismo registro (mismo externalId): se completa, no se duplica
      crmAhora()
    }
  }

  const temporizadores = new Map()
  const ocupados = new Set()
  const pendientes = new Set()
  const ultimoAvisoError = new Map()
  const porLeer = new Map() // jid -> keys de mensajes aún sin "visto"

  function programarRespuesta (jid, segundos) {
    clearTimeout(temporizadores.get(jid))
    // espera base + un poco de variación al azar, como una persona que no contesta siempre al mismo segundo
    const variacion = Math.random() * (ajustes.variacionEsperaSegundos ?? 6)
    const espera = (segundos ?? ((ajustes.esperaAntesDeResponderSegundos ?? 7) + variacion)) * 1000
    temporizadores.set(jid, setTimeout(() => contestar(jid), espera))
  }

  // Cada texto de Sofía al cliente: «escribiendo» → pausa según el largo → texto; entre textos,
  // el indicador se apaga un instante y vuelve. Es por chat: los demás chats no esperan.
  const escritor = crearEscritor({
    presencia: (jid, activo) => io.escribiendo(jid, activo),
    enviar: (jid, texto) => io.enviarTexto(jid, texto),
    // foto con texto al pie; si la foto no sale, el texto (con el enlace) sale igual, solo
    enviarImagen: async (jid, m) => {
      if (!io.enviarImagen) return io.enviarTexto(jid, m.caption)
      try { await io.enviarImagen(jid, m) } catch (e) {
        console.error('No pude mandar la foto; va solo el texto', idPrivado(jid), e?.message || e)
        await io.enviarTexto(jid, m.caption)
      }
    },
    dormir: io.dormir || pausa,
    cfg: () => ({ ...config.escritura, ...ritmoDeAjustes() })
  })
  const escrituraHumana = () => ajustes.simularEscritura !== false
  const apagarEscribiendo = async (jid) => { try { await io.escribiendo(jid, false) } catch {} }

  /** ¿El cliente escribió algo nuevo después de `ref` (el mensaje que se está contestando)? */
  function clienteEscribioDespues (jid, ref) {
    const h = obtenerChat(jid)?.historial || []
    const i = h.indexOf(ref)
    const despues = i >= 0 ? h.slice(i + 1) : h.filter(x => ref && x.t > ref.t)
    return despues.some(x => x.rol === 'cliente')
  }

  /**
   * Manda texto en burbujas, cada una con «escribiendo» y pausa como una persona. Cada burbuja
   * se anota en el historial al salir (así el orden es el real). Si `seguir` dice que no (Tomás
   * tomó el chat o el cliente escribió algo nuevo), no manda las burbujas que faltan: lo nuevo
   * se contesta en la siguiente respuesta, sin textos viejos fuera de orden.
   * @returns {Promise<string[]>} las burbujas que sí salieron
   */
  async function enviarBurbujas (jid, texto, max = 3, op = {}) {
    const chat = obtenerChat(jid)
    const burbujas = limpiar(chat, texto).split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).slice(0, max)
    const enviadas = []
    await escritor.escribirYEnviar(jid, burbujas, {
      ...op,
      humana: escrituraHumana(),
      alEnviar: (b) => { enviadas.push(b); agregarAlHistorial(jid, 'bot', b) }
    })
    return enviadas
  }

  /** El enlace personal de la ruleta, tal cual y en su propia burbuja (con «escribiendo» y pausa) */
  async function enviarEnlaceRuleta (jid, enlace, despuesDeOtro) {
    // foto del regalo + enlace completo al pie (el enlace solo puede llegar sin vista previa)
    const texto = textoEnlaceRuleta(enlace, detectarIdioma(obtenerChat(jid)?.historial || []))
    const imagen = imagenRuleta()
    await escritor.escribirYEnviar(jid, [imagen ? { imagen, caption: texto, mimetype: 'image/png' } : texto], { humana: escrituraHumana(), despuesDeOtro })
    agregarAlHistorial(jid, 'bot', texto)
    crearOActualizarChat(jid, { ruletaEnviada: Date.now() })
    marcarAvance(jid, 'ruleta', 'Enlace de la ruleta enviado')
  }

  /** Aviso al grupo y CRM cuando sale un enlace de la ruleta que estaba pendiente */
  async function avisarRuletaPendienteEnviada (jid) {
    const ch = obtenerChat(jid)
    if (!ch?.ruletaEnviada) return
    console.log(`[REGALO] ${idPrivado(jid)} enlace pendiente de ruleta enviado`)
    // aviso interno (Tomás y números de la zona); al grupo solo va la cita completa
    await avisarZona(ch, `🎡 *${ch.nombreReal || ch.nombre || 'Prospecto'}* ya recibió su enlace de la ruleta (lo tenía pendiente)${etiquetaRegalo(ch)}\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
    sincronizarProspecto(jid)
    crmAhora()
  }

  /** Resumen para Tomás cuando toma un chat (desde el teléfono o desde la app) */
  async function avisarResumen (jid, como) {
    const chat = obtenerChat(jid)
    if (!chat || chat.historial.filter(h => h.rol === 'cliente').length < 2) return
    try {
      const texto = await resumir(jid)
      if (!texto) return
      crearOActualizarChat(jid, { resumen: { texto, t: Date.now() } })
      await avisarDueno(`📋 *Resumen de ${chat.nombreReal || chat.nombre || 'este chat'}* (${como}; Sofía queda en pausa)\n${texto}\n📱 ${numeroBonito(tel(chat, jid))}`)
    } catch (e) {
      console.error('No pude hacer el resumen', idPrivado(jid), e.message)
    }
  }

  async function contestar (jid) {
    temporizadores.delete(jid)
    if (ocupados.has(jid)) { pendientes.add(jid); return }
    ocupados.add(jid)
    try {
      const chat = obtenerChat(jid)
      if (!chat || chat.estado !== 'prospecto' || !botActivo()) return
      const ultimo = chat.historial[chat.historial.length - 1]
      if (!ultimo || ultimo.rol !== 'cliente') return
      // sin conexión con WhatsApp: no se pierde, se reintenta en 30 s
      if (io.conectado && !io.conectado()) { programarRespuesta(jid, 30); return }

      const n = contarRespuesta(jid, ahora().toISODate())
      if (n > (ajustes.maxRespuestasPorChatAlDia || 40)) {
        crearOActualizarChat(jid, { estado: 'humano' })
        await avisarZona(chat, `⚠️ El bot dejó de contestar a ${chat.nombre || ''} (${numeroBonito(tel(chat, jid))}) porque llegó al límite de mensajes del día. Revisa ese chat.`)
        return
      }

      // primero "lee" (palomitas azules), se toma un momento y luego empieza a escribir
      const llaves = porLeer.get(jid) || []
      porLeer.delete(jid)
      if (llaves.length && ajustes.marcarComoLeido !== false) {
        try { await io.marcarLeido?.(llaves) } catch {}
        if (ajustes.simularEscritura !== false) await pausa(1000 + Math.random() * 2500)
      }

      // «escribiendo» mientras la IA piensa; si la presencia falla, la respuesta sigue igual
      try { await io.escribiendo(jid, true) } catch {}
      const escribiendoDesde = Date.now()
      const r = await responder(jid)
      // preguntó qué compañía es: nunca se ignora. Si la IA no lo contestó (p. ej. repitió los
      // horarios), la respuesta tipo va primero en ese mismo mensaje y después el paso donde iban
      {
        const h = obtenerChat(jid)?.historial || []
        const conCompania = contestarCompaniaSiFalta(r.texto, h, detectarIdioma(h))
        if (conCompania !== (r.texto || '')) {
          console.log(`[COMPANIA] ${idPrivado(jid)} respuesta tipo agregada (la IA no contestó la pregunta)`)
          r.texto = conCompania
        }
      }
      // pregunta de la pareja (regla de Tomás): si dijo que NO podrá estar o no la contestó («ok»,
      // «gracias»…), no se insiste: sale UN mensaje final con el día y la hora reales de su cita
      {
        const ch = obtenerChat(jid)
        const h = ch?.historial || []
        const resp = respuestaPareja(h)
        // lo que contestó queda en su registro y en el aviso al grupo (sin bloquear nada)
        if (['si', 'no', 'sin_respuesta'].includes(resp)) crearOActualizarChat(jid, { pareja: { estado: resp, t: Date.now() } })
        const pregunta = mensajesPendientes(h).some(m => String(m.texto || '').includes('?'))
        const cita = citasVigentes(jid).find(c => c.modalidad === 'presencial')
        if (llevaCierre(resp) && !ch?.cierrePareja?.enviado && !r.cancelada && !pregunta && cita) {
          console.log(`[PAREJA] ${idPrivado(jid)} respuesta=${resp} cierre con la cita${r.cita ? ' recién agendada' : ''}`)
          r.texto = textoCierrePareja(cita, detectarIdioma(h))
          r.cierrePareja = resp
        }
      }
      // eligió la ruleta y su enlace quedó pendiente (no había URL): ahora sale con esta respuesta
      if (!r.ruleta) {
        const pendiente = enlaceRuletaPendiente(obtenerChat(jid))
        if (pendiente) { r.ruleta = pendiente; r.ruletaPendiente = true }
      }

      // si Tomás intervino mientras la IA pensaba, no se envía nada… pero lo que ya hicieron las
      // herramientas (cita, cancelación, etc.) igual se avisa y se pasa al CRM
      const despues = obtenerChat(jid)
      const enviar = despues.estado === 'prospecto' || r.humano
      // antes de cada burbuja siguiente: que Tomás no haya tomado el chat ni el cliente escrito algo
      // nuevo mientras Sofía «escribía» (lo que llegó mientras la IA pensaba sigue como siempre)
      const inicioEnvio = obtenerChat(jid)?.historial?.at(-1)
      const seguir = () => (obtenerChat(jid)?.estado === 'prospecto' || r.humano) && !clienteEscribioDespues(jid, inicioEnvio)
      try {
        let salieron = 0
        if (enviar && r.texto) {
          salieron = (await enviarBurbujas(jid, r.texto, 3, { seguir, yaEscribiendoDesde: escribiendoDesde })).length
          if (r.cierrePareja && salieron) crearOActualizarChat(jid, { cierrePareja: { t: Date.now(), motivo: r.cierrePareja, enviado: true } })
        }
        if (enviar && r.experiencia && (!salieron || seguir())) {
          // el enlace de la promoción va tal cual, en su propio mensaje, para que salga exacto
          await escritor.escribirYEnviar(jid, [r.experiencia], { humana: escrituraHumana(), despuesDeOtro: salieron > 0 })
          agregarAlHistorial(jid, 'bot', r.experiencia)
          crearOActualizarChat(jid, { experienciaEnviada: Date.now() })
          marcarAvance(jid, 'experiencia', 'Experiencia enviada')
          salieron++
        } else if (r.experiencia) {
          r.experiencia = null // no salió: Sofía podrá mandarlo después
        }
        if (enviar && r.ruleta && (!salieron || seguir())) {
          await enviarEnlaceRuleta(jid, r.ruleta, salieron > 0)
        } else if (r.ruleta) {
          r.ruleta = null // no salió: en la próxima respuesta Sofía puede mandarlo
        }
      } finally {
        await io.escribiendo(jid, false).catch(() => {})
        crearOActualizarChat(jid, { seguimiento: null })
        await despuesDeResponder(jid, r)
      }
    } catch (e) {
      console.error('Error al contestar', idPrivado(jid), e?.message || e)
      try { await io.escribiendo(jid, false) } catch {}
      const ult = ultimoAvisoError.get(jid) || 0
      if (Date.now() - ult > 3600_000) {
        ultimoAvisoError.set(jid, Date.now())
        const chat = obtenerChat(jid)
        await avisarDueno(`❌ El bot no pudo contestar a ${chat?.nombre || ''} (${numeroBonito(chat?.telefono || digitos(jid))}). Error: ${String(e.message).slice(0, 150)}. Contéstale tú.`).catch(() => {})
      }
    } finally {
      ocupados.delete(jid)
      if (pendientes.delete(jid)) programarRespuesta(jid)
    }
  }

  /** Avisos y CRM según lo que pasó en la respuesta */
  async function despuesDeResponder (jid, r) {
    let crm = false
    // registro progresivo: el nombre se escribe en el MISMO registro de Royal Sales IA
    if (r.nombre) { sincronizarProspecto(jid); crm = true }
    if (r.ubicacion?.otroWorkspace) {
      const ch = obtenerChat(jid)
      await avisarDueno(`🧭 *${ch.nombre || 'Un prospecto'}* vive en la zona "${r.ubicacion.otroWorkspace.zona}", que es de ${nombreWorkspace(r.ubicacion.otroWorkspace.workspaceId)}.\nSigue en ${nombreWorkspace(ch.workspaceId)} (su workspace no cambia solo). Si hay que pasarlo, hazlo a mano.\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
    }
    if (r.ubicacion) {
      const ch = obtenerChat(jid)
      if (r.ubicacion.zonaNueva !== r.ubicacion.zonaAnterior || !ch.avisoUbicacion) {
        crearOActualizarChat(jid, { avisoUbicacion: Date.now(), zonaFuente: 'cliente' })
        await avisarZona(ch, `🧭 *${ch.nombre || 'Prospecto'}* dijo dónde vive\n${etiquetaZona(ch)}${etiquetaOferta(ch)}\n📱 ${numeroBonito(tel(ch, jid))}`)
      }
      if (r.ubicacion.fueraDeOferta && !ch.avisoFueraDeOferta) {
        crearOActualizarChat(jid, { avisoFueraDeOferta: Date.now() })
        await avisarDueno(`⚠️ *${ch.nombre || 'Un prospecto'}* llegó por "${r.ubicacion.fueraDeOferta}" pero vive en ${[ch.ciudad, nombreEstado(ch.estadoUS)].filter(Boolean).join(', ') || 'otro estado'}.\n${zonaPorId(ch.zona) ? 'Sofía sigue con la cita normal (sin la promoción).' : 'Sofía le dijo que confirmas disponibilidad con el equipo.'}\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
      }
      sincronizarProspecto(jid)
      crm = true
    }
    if (r.aceptoDemo || r.experiencia) { sincronizarEstado(jid, 'progress'); crm = true }
    if (r.ruletaPendiente && !r.eleccionRegalo) await avisarRuletaPendienteEnviada(jid)
    if (r.eleccionRegalo) {
      const ch = obtenerChat(jid)
      console.log(`[REGALO] ${idPrivado(jid)} eleccion=${r.eleccionRegalo.opcion}${r.eleccionRegalo.opcion === 'ruleta' ? ' enlace=' + (ch.ruletaEnviada ? 'enviado' : 'pendiente') : ''}`)
      await avisarZona(ch, `🎁 *${ch.nombreReal || ch.nombre || 'Prospecto'}* eligió su regalo${etiquetaRegalo(ch)}\n${etiquetaZona(ch)}\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
      sincronizarProspecto(jid)
      sincronizarEstado(jid, 'progress')
      crm = true
    }
    if (r.ruletaSinUrl && !obtenerChat(jid).avisoRuletaSinUrl) {
      console.log(`[REGALO] ${idPrivado(jid)} ruleta sin URL configurada: no se mandó enlace`)
      const ch = crearOActualizarChat(jid, { avisoRuletaSinUrl: Date.now() })
      await avisarDueno(`🎡 *${ch.nombreReal || ch.nombre || 'Un prospecto'}* eligió girar la ruleta, pero no hay URL de la ruleta configurada (variable RULETA_URL o "ruletaUrl" en ajustes), así que no se le mandó enlace. Sofía le dijo que se lo envía en cuanto esté listo y sigue con la cita.\nSu código: ${codigoRuleta(telefonoRuleta(ch))}\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
    }
    if (r.cancelada) {
      const c = r.cancelada
      const ch = obtenerChat(jid)
      await avisarZona(ch,
        `❌ *${c.nombre} canceló su cita*\nEra: ${formatoCita(c)}\n${modalidadTexto(c)}\nDijo: "${String(c.motivo).slice(0, 160)}"\n📱 ${numeroBonito(c.telefono || digitos(jid))}`,
        { modalidad: c.modalidad, nombres: [c.nombre] })
      sincronizarEstado(jid, 'appointment_cancelled', { appointment: citaParaCrm(c, formatoCita(c)) })
      crm = true
    }
    if (r.reprogramada) {
      const { anterior, nueva, motivo } = r.reprogramada
      const ch = obtenerChat(jid)
      // si cambió de presencial a Meet (o al revés), avisa a ambos lados
      const modalidad = anterior.modalidad === 'meet' && nueva.modalidad === 'meet' ? 'meet' : 'presencial'
      await avisarZona(ch,
        `🔁 *${nueva.nombre} cambió su cita*\nAntes: ${formatoCita(anterior)}\nAhora: ${formatoCita(nueva)}\n${modalidadTexto(nueva)}` +
        `\n👤 Atiende: ${FRASE_DISTRIBUIDOR}` + (motivo ? `\nDijo: "${String(motivo).slice(0, 160)}"` : '') +
        `\n📱 ${numeroBonito(nueva.telefono || digitos(jid))}`,
        { modalidad, nombres: [nueva.nombre] })
      // la cita nueva es otra cita: si está completa, el grupo recibe su aviso (una vez)
      actualizarCita(nueva.id, { avisoCita: Date.now() })
      await avisarCitaLista(jid, nueva, `🔁 *Cita cambiada* (antes: ${formatoCita(anterior)})`)
      if (r.errorCalendario) await avisarDueno(`⚠️ La nueva cita de ${nueva.nombre} quedó guardada, pero no pude crearla en Google Calendar: ${r.errorCalendario}`).catch(() => {})
      sincronizarEstado(jid, 'appointment_rescheduled', {
        appointment: citaParaCrm(nueva, formatoCita(nueva)),
        previousRef: anterior.id,
        schedulePreference: `Cita (${nueva.modalidad === 'meet' ? 'Google Meet' : 'presencial'}): ${formatoCita(nueva)}`.slice(0, 240)
      })
      crm = true
    }
    if (r.cita) {
      const c = r.cita
      const ch = obtenerChat(jid)
      actualizarCita(c.id, { avisoCita: Date.now() })
      // completa → un solo aviso (Tomás, números y grupo); incompleta → solo Tomás y números, con lo que falta
      const alGrupo = await avisarCitaLista(jid, c)
      if (!alGrupo) {
        const falta = c.modalidad === 'meet' ? [] : faltaParaAvisoGrupo(c, ch)
        await avisarZona(ch, textoCitaLista(c, ch, jid) +
          (falta.length ? `\n⏳ Al grupo todavía no se avisa: falta ${falta.join(', ')}. Se avisa solo en cuanto esté completa.` : ''),
        { modalidad: c.modalidad, nombres: [c.nombre] })
      }
      if (r.errorCalendario) await avisarDueno(`⚠️ La cita de ${c.nombre} quedó guardada, pero no pude crearla en Google Calendar: ${r.errorCalendario}`).catch(() => {})
      sincronizarProspecto(jid) // nombre, ciudad, ZIP y regalo al día en su registro
      sincronizarEstado(jid, 'appointment_scheduled', {
        appointment: citaParaCrm(c, formatoCita(c)),
        schedulePreference: `Cita (${c.modalidad === 'meet' ? 'Google Meet' : 'presencial'}): ${formatoCita(c)}`.slice(0, 240)
      })
      crm = true
    }
    if (r.confirmada) {
      const c = r.confirmada
      await avisarZona(obtenerChat(jid), `✅ *${c.nombre} confirmó su cita*\n${formatoCita(c)}\n${modalidadTexto(c)}`, { modalidad: c.modalidad, nombres: [c.nombre] })
      sincronizarEstado(jid, 'appointment_confirmed', { appointment: citaParaCrm(c, formatoCita(c)) })
      crm = true
    }
    if (r.noInteresado) {
      const ch = obtenerChat(jid)
      await avisarDueno(`🚫 ${ch.nombreReal || ch.nombre || 'Un prospecto'} dijo que no le interesa. No se le harán seguimientos.\nDijo: "${String(r.noInteresado.motivo).slice(0, 140)}"\n📱 ${numeroBonito(tel(ch, jid))}`).catch(() => {})
      sincronizarEstado(jid, 'not_interested')
      crm = true
    }
    if (r.humano) {
      crearOActualizarChat(jid, { estado: 'humano', resumen: { texto: r.humano.resumen, t: Date.now() } })
      const ch = obtenerChat(jid)
      console.log(`[AVISO-PERSONAL] ${idPrivado(jid)} pide_una_persona: aviso a Tomás; Sofía se detiene`)
      await avisarZona(ch,
        `🙋 *Un prospecto pide hablar con una persona*\n👤 ${ch.nombreReal || ch.nombre || 'Sin nombre'}\n📱 ${numeroBonito(tel(ch, jid))}` +
        `\nMotivo: ${r.humano.motivo}\nResumen: ${r.humano.resumen}\n${etiquetaZona(ch)}${etiquetaOferta(ch)}${etiquetaRegalo(ch)}` +
        `\nSofía ya no le contesta: entra tú a la conversación.`,
        { pideUnaPersona: true, nombres: [ch.nombreReal, ch.nombre].filter(Boolean) }
      ).catch(e => console.error('Aviso de «pide una persona» falló', e.message))
    }
    // se completó una cita pendiente, o llegó un dato nuevo para una cita ya avisada
    await revisarCitasListas(jid)
    if (crm) crmAhora()
  }

  /** Procesa un mensaje de messages.upsert ('notify' = nuevo; 'append' = llegó mientras estabas desconectado u otro dispositivo) */
  async function procesar (msg, tipoUpsert) {
    const jid = msg.key?.remoteJid
    if (esGrupoOEspecial(jid) || !msg.message) { console.log('[DECISION] ignorado grupo/especial/sin-mensaje ' + idPrivado(jid || '')); return }
    let texto = leerContenido(msg.message)
    if (texto == null) { console.log('[DECISION] ignorado sin-texto-legible ' + idPrivado(jid) + ' contenido=' + Object.keys(msg.message).join(',')); return }
    if (tipoUpsert !== 'notify' && tipoUpsert !== 'append') return
    // WhatsApp puede reenviar el mismo mensaje al reconectar: cada uno se procesa una sola vez
    if (yaProcesado(msg.key.id)) { console.log('[DECISION] ignorado ya-procesado ' + idPrivado(jid)); return }
    const segundos = Number(msg.messageTimestamp || 0)
    const cuando = segundos ? Math.min(segundos * 1000, Date.now()) : Date.now()
    // un mensaje nuevo en un chat eliminado desde Royal: vuelve a entrar como chat nuevo
    if (!obtenerChat(jid)) olvidarEliminado(jid)

    // ---- Mensajes enviados desde tu número ----
    if (msg.key.fromMe) {
      if (io.esIdDelBot(msg.key.id) || io.esChatPropio(jid)) return
      if (esAudio(msg.message)) texto = '[Tomás envió una nota de voz]'
      const chat = obtenerChat(jid)
      if (!chat) { crearOActualizarChat(jid, { estado: 'conocido' }); return }
      const tomaba = chat.estado === 'prospecto'
      if (tomaba) {
        const horas = ajustes.pausaAlIntervenirHoras ?? 24
        crearOActualizarChat(jid, { estado: 'pausado', pausadoHasta: Date.now() + horas * 3600_000, seguimiento: null })
        clearTimeout(temporizadores.get(jid))
        console.log(`Tomás intervino en ${idPrivado(jid)}: bot en pausa ${horas} h`)
      }
      if (['prospecto', 'pausado', 'humano'].includes(obtenerChat(jid).estado)) agregarAlHistorial(jid, 'tomas', texto, cuando)
      if (tomaba && tipoUpsert === 'notify') avisarResumen(jid, 'escribiste en el chat')
      return
    }

    // ---- Mensajes que te llegan ----
    if (Date.now() - cuando > (ajustes.edadMaximaMensajeHoras ?? 24) * 3600_000) return

    const alt = msg.key.remoteJidAlt
    const telefono = digitos(alt && alt.endsWith('@s.whatsapp.net') ? alt : (jid.endsWith('@s.whatsapp.net') ? jid : ''))
    const anuncio = datosDeAnuncio(msg.message)
    let chat = obtenerChat(jid)
    // 'append' solo continúa chats que ya atendemos o trae un anuncio: nunca convierte chats viejos en prospectos
    if (tipoUpsert === 'append' && !appendElegible({ anuncio: anuncio.esAnuncio, estado: chat?.estado || '', frase: tieneFraseClave(texto), edadMs: Date.now() - cuando })) { console.log('[DECISION] ignorado append estado=' + (chat?.estado || 'sin-chat') + ' frase=' + tieneFraseClave(texto) + ' edadMin=' + Math.round((Date.now() - cuando) / 60000) + ' ' + idPrivado(jid)); return } console.log('[DECISION] procesando tipo=' + tipoUpsert + ' estado=' + (chat?.estado || 'nuevo') + ' frase=' + tieneFraseClave(texto) + ' anuncio=' + anuncio.esAnuncio + ' ' + idPrivado(jid))
    let nuevoProspecto = false
    const base = { nombre: msg.pushName || chat?.nombre || '', telefono: telefono || chat?.telefono || '' }

    if (!chat) {
      const modo = ajustes.modoRespuesta || 'campanas'
      const esProspecto = modo === 'todos' || modo === 'nuevos' || anuncio.esAnuncio || tieneFraseClave(texto)
      // el workspace sale SOLO del anuncio o de la configuración, nunca del texto del cliente
      const ws = esProspecto ? resolverWorkspaceInicial(anuncio) : null
      chat = crearOActualizarChat(jid, {
        ...base,
        estado: esProspecto ? 'prospecto' : 'conocido',
        origen: anuncio.esAnuncio ? 'anuncio' : (esProspecto ? (modo === 'campanas' ? 'frase clave' : modo) : ''),
        ...(esProspecto ? datosAnuncio(anuncio, texto, ws.workspaceId) : {})
      })
      if (ws) { fijarWorkspace(jid, ws); chat = obtenerChat(jid) }
      if (esProspecto) { console.log(`Nuevo prospecto ${idPrivado(jid)} (${chat.origen})`); nuevoProspecto = true }
    } else {
      const cambios = { ...base }
      if (chat.estado === 'conocido' && (anuncio.esAnuncio || ajustes.modoRespuesta === 'todos')) {
        asegurarWorkspace(jid, anuncio)
        cambios.estado = 'prospecto'
        cambios.origen = anuncio.esAnuncio ? 'anuncio' : 'todos'
        Object.assign(cambios, datosAnuncio(anuncio, texto, obtenerChat(jid).workspaceId))
        nuevoProspecto = true
      }
      if (chat.estado === 'pausado' && chat.pausadoHasta && Date.now() > chat.pausadoHasta) {
        cambios.estado = 'prospecto'
        cambios.pausadoHasta = null
      }
      chat = crearOActualizarChat(jid, cambios)
    }

    if (chat.estado === 'conocido') {
      // Un chat que ya tenías escribe una frase de interés: no se le contesta solo (puede ser un cliente),
      // pero te aviso y queda en la app como "Pide información" para activarlo con un toque.
      if (!tieneFraseClave(texto)) return
      if (ajustes.frasesActivanChatsConocidos === true) {
        asegurarWorkspace(jid, anuncio)
        chat = crearOActualizarChat(jid, { estado: 'prospecto', origen: 'frase clave', pideInfo: null, ...datosAnuncio(anuncio, texto, obtenerChat(jid).workspaceId) })
        nuevoProspecto = true
      } else {
        const yaAvisado = chat.pideInfo && Date.now() - chat.pideInfo < 6 * 3600_000
        crearOActualizarChat(jid, { pideInfo: Date.now() })
        agregarAlHistorial(jid, 'cliente', texto, cuando)
        if (!yaAvisado) {
          await avisarDueno(
            `💬 *${chat.nombre || 'Un contacto'}* (chat que ya tenías) escribió: "${texto.slice(0, 120)}"\n📱 ${numeroBonito(tel(chat, jid))}` +
            `\nEl bot no le contestó porque ya era un chat tuyo. Si quieres que lo atienda, ábrelo en la app (aparece como "Pide información") y toca "Que conteste el bot".`
          ).catch(e => console.error('Aviso pide info falló', e.message))
        }
        return
      }
    }

    // nota de voz: se transcribe solo en los chats que Sofía atiende (o que tú tomaste)
    if (esAudio(msg.message) && ['prospecto', 'pausado', 'humano'].includes(chat.estado)) {
      let t = ''
      if (ajustes.transcribirAudios !== false && io.transcribir) {
        try { t = (await io.transcribir(msg)) || '' } catch (e) { console.error('No pude transcribir', jid, e.message) }
      }
      if (t) texto = `[Nota de voz del cliente, transcrita]: ${t}`
    }

    agregarAlHistorial(jid, 'cliente', texto, cuando)
    // si escribe, se reinician los seguimientos
    if (chat.seguimiento) crearOActualizarChat(jid, { seguimiento: null })

    // regreso desde la ruleta (en cualquier campaña) o desde «Reclamar premio» de la promoción
    const regalo = leerRegresoRuleta(texto) || (chat.oferta ? leerRegalo(texto) : null)
    if (regalo && ['prospecto', 'pausado', 'humano'].includes(obtenerChat(jid).estado)) await registrarRegalo(jid, regalo)

    if (nuevoProspecto) {
      marcarAvance(jid, 'inicio', 'Conversación iniciada')
      const ch = obtenerChat(jid)
      if (ajustes.avisarNuevoProspecto !== false) {
        await avisarZona(ch,
          `📣 *Nuevo prospecto de campaña*\n${ch.nombre || 'Sin nombre'} — ${numeroBonito(tel(ch, jid))}` +
          `\n📢 ${ch.origen === 'anuncio' ? 'Anuncio: ' + (ch.anuncio || 'sin título') : 'Escribió: "' + texto.slice(0, 80) + '"'}` +
          `\n${etiquetaZona(ch)}${etiquetaOferta(ch)}`
        ).catch(e => console.error('Aviso de nuevo prospecto falló', e.message))
      }
      // registro progresivo: entra a Royal Sales IA desde el primer contacto (con su teléfono),
      // aunque todavía no se sepa su nombre ni su ciudad
      sincronizarProspecto(jid)
      crmAhora()
    }
    if (chat.estado === 'prospecto' && botActivo()) {
      porLeer.set(jid, [...(porLeer.get(jid) || []), msg.key].slice(-20))
      programarRespuesta(jid)
    }
  }

  /** Guarda el regalo del juego (una participación por persona) y avisa */
  async function registrarRegalo (jid, regalo) {
    const chat = obtenerChat(jid)
    const o = ofertaPorId(chat.oferta)
    const esRuleta = regalo.origen === 'ruleta'
    const donde = esRuleta ? 'la ruleta' : `"${o?.nombre || 'la promoción'}"`
    if (chat.regalo && chat.regalo.codigo && regalo.codigo && chat.regalo.codigo !== regalo.codigo) {
      await avisarDueno(`⚠️ ${chat.nombre || 'Un prospecto'} mandó un segundo premio de ${donde} (${regalo.nombre}, ${regalo.codigo}); ya tenía ${chat.regalo.nombre} (${chat.regalo.codigo}). Se queda el primero.\n📱 ${numeroBonito(tel(chat, jid))}`).catch(() => {})
      return
    }
    if (chat.regalo && (!regalo.codigo || chat.regalo.codigo === regalo.codigo)) return
    // la ruleta da a cada número su propio código: si no coincide, el equipo lo revisa
    const esperado = esRuleta ? codigoRuleta(telefonoRuleta(chat)) : ''
    const codigoNoCoincide = Boolean(esRuleta && esperado && regalo.codigo !== esperado)
    const usadoPor = regalo.codigo ? registrarCodigoRegalo(regalo.codigo, jid) : null
    crearOActualizarChat(jid, {
      regalo: { ...regalo, t: Date.now(), ...(usadoPor ? { duplicado: usadoPor } : {}), ...(codigoNoCoincide ? { codigoNoCoincide: true } : {}) },
      ...(esRuleta && !chat.eleccionRegalo ? { eleccionRegalo: { opcion: 'ruleta', t: Date.now() } } : {})
    })
    marcarAvance(jid, 'regalo', esRuleta ? 'Ganó en la ruleta' : 'Regalo revelado')
    if (esRuleta) console.log(`[REGALO] ${idPrivado(jid)} regreso_ruleta codigo=${codigoNoCoincide ? 'no_coincide' : 'ok'}${usadoPor ? ' duplicado' : ''}`)
    const ch = obtenerChat(jid)
    const cita = citasVigentes(jid)[0]
    await avisarZona(ch,
      (esRuleta
        ? `🎡 *${ch.nombreReal || ch.nombre || 'Prospecto'} giró la ruleta y ganó*: ${regalo.nombre} (código ${regalo.codigo})\nSe le entrega en la visita en su casa, sin compromiso.`
        : `🎁 *${ch.nombreReal || ch.nombre || 'Prospecto'} descubrió su regalo*: ${regalo.nombre}${regalo.codigo ? ` (código ${regalo.codigo})` : ''}`) +
      (codigoNoCoincide ? `\n⚠️ Ese código no corresponde a este número (el suyo es ${esperado}). Revísalo antes de confirmarle el premio.` : '') +
      (usadoPor ? `\n⚠️ Ese código ya lo había usado otro número (${numeroBonito(obtenerChat(usadoPor)?.telefono || digitos(usadoPor))}). Revísalo.` : '') +
      `\n${cita ? '🗓️ Cita: ' + formatoCita(cita) : 'Todavía sin cita'}\n📱 ${numeroBonito(tel(ch, jid))}`,
      { modalidad: cita?.modalidad }).catch(() => {})
    sincronizarProspecto(jid) // premio y código en su mismo registro
    sincronizarEstado(jid, 'progress')
    await revisarCitasListas(jid)
    crmAhora()
  }

  /** Al vincular, WhatsApp manda tus chats existentes: se marcan como "conocidos" para no contestarles */
  function historialInicial (chats) {
    const ids = (chats || []).map(c => c.id).filter(id => !esGrupoOEspecial(id))
    const n = marcarConocidos(ids)
    if (n) console.log(`${n} chats existentes marcados como conocidos (el bot no les contestará)`)
  }

  /** Fija el workspace de un chat que pasa a ser prospecto, si aún no tiene (una sola vez) */
  function asegurarWorkspace (jid, anuncio = { esAnuncio: false }) {
    const chat = obtenerChat(jid)
    if (!chat || chat.workspaceId) return chat?.workspaceId || ''
    fijarWorkspace(jid, resolverWorkspaceInicial(anuncio))
    return obtenerChat(jid).workspaceId || ''
  }

  /** Cuando activas un chat desde la app: si el último mensaje es del cliente, el bot contesta ya */
  function contestarAhora (jid) {
    asegurarWorkspace(jid)
    const chat = obtenerChat(jid)
    const ultimo = chat?.historial?.[chat.historial.length - 1]
    // registro progresivo: un chat activado a mano también entra (o se pone al día) en Royal Sales IA
    if (chat?.estado === 'prospecto') { sincronizarProspecto(jid); crmAhora() }
    if (chat?.estado === 'prospecto' && ultimo?.rol === 'cliente' && botActivo()) programarRespuesta(jid)
  }

  /**
   * Retomar (desde Royal Sales IA o el panel): devuelve el chat a Sofía con su
   * historial intacto, así que sigue desde donde quedó. Si el último mensaje es
   * del cliente, contesta ya; si no, espera a que el cliente escriba.
   */
  function retomarChat (jid) {
    crearOActualizarChat(jid, { estado: 'prospecto', pausadoHasta: null, pideInfo: null })
    contestarAhora(jid)
  }

  /** ¿Sofía está escribiendo/contestando este chat justo ahora? (no se borra a medias) */
  const ocupado = (jid) => ocupados.has(jid)

  /** Eliminar: cancela cualquier respuesta programada y borra el chat */
  function eliminarChat (jid) {
    clearTimeout(temporizadores.get(jid))
    temporizadores.delete(jid)
    pendientes.delete(jid)
    return borrarChat(jid)
  }

  /** Cuando tomas un chat desde la app (Pausar): Sofía se calla y te llega el resumen */
  function tomarChat (jid) {
    const chat = obtenerChat(jid)
    if (!chat) return
    const estabaActivo = chat.estado === 'prospecto'
    clearTimeout(temporizadores.get(jid))
    crearOActualizarChat(jid, { estado: 'pausado', pausadoHasta: null, seguimiento: null })
    if (estabaActivo) avisarResumen(jid, 'lo tomaste desde la app')
  }

  /**
   * Recordatorio del día anterior (a la hora de ajustes.recordatorio.hora, en la hora local del cliente)
   * y aviso a Tomás si el cliente no contesta. Se llama cada pocos minutos desde whatsapp.js.
   */
  async function revisarRecordatorios () {
    const conf = ajustes.recordatorio || {}
    if (conf.activo === false) return
    const [hh, mm] = String(conf.hora || '12:00').split(':').map(Number)
    const horasSinRespuesta = conf.avisarSinRespuestaHoras ?? 5
    const ahoraMs = Date.now()
    for (const c of listarCitas()) {
      if (c.estado !== 'agendada' || Date.parse(c.inicio) <= ahoraMs) continue
      const tz = c.tzCliente || c.zonaHoraria
      const inicio = DateTime.fromISO(c.inicio).setZone(tz)
      const momento = inicio.minus({ days: 1 }).set({ hour: hh, minute: mm || 0, second: 0, millisecond: 0 })
      const chat = obtenerChat(c.chatId)

      // 1) enviar el recordatorio
      if (!c.recordatorio && ahoraMs >= +momento && (c.creada || 0) < +momento && ahoraMs < Date.parse(c.inicio) - 2 * 3600_000) {
        const nombre = String(c.nombre || '').split(' ')[0]
        const idioma = detectarIdioma(chat?.historial || [])
        const cuando = idioma === 'en'
          ? inicio.setLocale('en').toFormat("cccc, LLLL d 'at' h:mm a")
          : formatoHumano(inicio) // "jueves 23 de octubre, 3:00 p. m."
        const donde = idioma === 'en'
          ? (c.modalidad === 'meet'
              ? `by Google Meet${c.meetEnlace ? `. Here is the link: ${c.meetEnlace}` : ' (we will send you the link)'}`
              : `at your home (${c.direccion})`)
          : (c.modalidad === 'meet'
              ? `por Google Meet${c.meetEnlace ? `. Este es el enlace: ${c.meetEnlace}` : ' (te enviaremos el enlace)'}`
              : `en tu casa (${c.direccion})`)
        const regalo = idioma === 'en'
          ? (chat?.regalo && !chat.regalo.duplicado
              ? `Remember, your ${chat.regalo.nombre} is waiting for you 🎁`
              : 'Remember, you have a premium kitchen gift waiting for you 🎁')
          : (chat?.regalo && !chat.regalo.duplicado
              ? `Recuerda que tienes tu ${chat.regalo.nombre} 🎁`
              : 'Recuerda que tienes un regalo premium para tu cocina 🎁')
        const texto = idioma === 'en'
          ? `Hi${nombre ? ' ' + nombre : ''}! This is Sofía 😊 I'm writing to confirm your appointment tomorrow, ${cuando}, ${donde}.\n\nCan you confirm we're still on? ${regalo}`
          : `¡Hola${nombre ? ' ' + nombre : ''}! Soy Sofía 😊 Te escribo para confirmar tu cita de mañana, ${cuando}, ${donde}.\n\n¿Nos confirmas que todo sigue en pie? ${regalo}`
        try {
          const limpio = limpiar(chat, texto, [c.nombre])
          await escritor.escribirYEnviar(c.chatId, [limpio], { humana: escrituraHumana() })
          await apagarEscribiendo(c.chatId)
          if (chat) agregarAlHistorial(c.chatId, 'bot', limpio)
          actualizarCita(c.id, { recordatorio: { enviado: Date.now() } })
          await avisarZona(chat || { zona: c.zona }, `⏰ Recordatorio enviado a ${c.nombre} para su cita de ${formatoCita(c)} (${c.modalidad === 'meet' ? 'Meet' : 'presencial'}).`, { modalidad: c.modalidad, nombres: [c.nombre] })
        } catch (e) {
          console.error('No pude enviar el recordatorio', c.id, e.message) // c.id es el id de la cita, no un teléfono
        }
        continue
      }

      // 2) avisar si no contestó
      if (c.recordatorio && !c.confirmacion && !c.recordatorio.avisoSinRespuesta &&
          ahoraMs >= c.recordatorio.enviado + horasSinRespuesta * 3600_000) {
        actualizarCita(c.id, { recordatorio: { ...c.recordatorio, avisoSinRespuesta: Date.now() } })
        await avisarZona(chat || { zona: c.zona },
          `⚠️ *${c.nombre} no ha confirmado* su cita de ${formatoCita(c)} (${c.modalidad === 'meet' ? 'Meet' : 'presencial'}).\n📱 ${numeroBonito(c.telefono || digitos(c.chatId))}`,
          { modalidad: c.modalidad, nombres: [c.nombre] }).catch(() => {})
      }
    }
  }

  /**
   * Seguimiento a quien no agendó y dejó de contestar: a las 24 h y a los 3 días de su último mensaje
   * (ajustes.seguimiento.horas), solo en horario razonable de su zona. Se detiene si dijo que no,
   * si agendó, si Tomás intervino o si el chat no está a cargo de Sofía.
   */
  async function revisarSeguimientos () {
    const conf = ajustes.seguimiento || {}
    if (conf.activo === false || !botActivo()) return
    if (io.conectado && !io.conectado()) return
    // marcas en horas desde su último mensaje (Impact y APC: 2, 24 y 72)
    const horas = (Array.isArray(conf.horas) && conf.horas.length ? conf.horas : [24, 72]).map(Number).filter(h => h > 0).sort((a, b) => a - b)
    const [dh, dm] = String(conf.desde || '10:00').split(':').map(Number)
    const [hh, hm] = String(conf.hasta || '19:00').split(':').map(Number)
    for (const chat of listarChats()) {
      if (chat.estado !== 'prospecto' || chat.noInteresado || ocupados.has(chat.id) || temporizadores.has(chat.id)) continue
      // no contestó si su pareja podrá estar: en el momento del 1.er seguimiento (misma marca y misma
      // ventana), en lugar del mensaje genérico, sale el cierre con su cita (aunque ya esté agendada)
      if (!chat.cierrePareja && preguntaParejaSinRespuesta(chat.historial)) {
        const ultC = [...chat.historial].reverse().find(h => h.rol === 'cliente')
        if (!ultC || Date.now() - ultC.t < horas[0] * 3600_000) continue
        const loc = DateTime.now().setZone(tzDelCliente(chat))
        const min = loc.hour * 60 + loc.minute
        if (min < dh * 60 + (dm || 0) || min > hh * 60 + (hm || 0)) continue
        await cerrarParejaSinRespuesta(chat)
        continue
      }
      // ya agendó (el flujo terminó) o canceló su cita y no pidió otra: no se le insiste
      if (listarCitas().some(c => c.chatId === chat.id)) continue
      const ult = chat.historial[chat.historial.length - 1]
      const ultCliente = [...chat.historial].reverse().find(h => h.rol === 'cliente')
      if (!ult || !ultCliente || ult.rol !== 'bot') continue // solo si Sofía fue la última en escribir
      // qué marca se mandó ya: seguimiento.h (o, en registros de antes, n=1 → 24 h y n=2 → 72 h)
      const previo = chat.seguimiento
      const hechos = previo?.n || 0
      const hEnviada = !previo ? 0 : Number.isFinite(previo.h) ? previo.h : ([24, 72][hechos - 1] ?? Infinity)
      const transcurrido = Date.now() - ultCliente.t
      // marcas vencidas y sin mandar; si hay varias (el servicio estuvo apagado o la ventana cerrada
      // mucho tiempo), sale UNA sola (la más reciente): nunca dos seguimientos seguidos
      const vencidas = horas.map((h, i) => ({ h, i })).filter(x => x.h > hEnviada && transcurrido >= x.h * 3600_000)
      if (!vencidas.length) continue
      const marca = vencidas.at(-1)
      const local = DateTime.now().setZone(tzDelCliente(chat))
      const minutos = local.hour * 60 + local.minute
      if (minutos < dh * 60 + (dm || 0) || minutos > hh * 60 + (hm || 0)) continue
      ocupados.add(chat.id)
      try {
        // 1.er seguimiento (2 h): la pregunta de Tomás + invitación al paso donde se quedó (fijo, en
        // su idioma). Es ESE seguimiento, no uno aparte. Los siguientes (24 h y 72 h) los escribe la
        // IA como siempre: el de 24 h retoma donde quedaron y el último deja la puerta abierta.
        const primero = !previo ? textoSeguimiento(chat) : null
        const ultimo = marca.i === horas.length - 1
        console.log(`[SEGUIMIENTO] ${idPrivado(chat.id)} n=${hechos + 1} marca=${marca.h}h ${primero ? `paso=${primero.paso} idioma=${primero.idioma}` : (ultimo ? 'ultimo' : 'ia')}`)
        const r = primero || await responder(chat.id, { seguimiento: ultimo ? 2 : 1 })
        const ahoraChat = obtenerChat(chat.id)
        if (!r.texto || ahoraChat.estado !== 'prospecto' || ahoraChat.historial.at(-1)?.t !== ult.t) continue
        const sigue = () => obtenerChat(chat.id)?.estado === 'prospecto' && obtenerChat(chat.id).historial.at(-1)?.rol === 'bot'
        const salieron = await enviarBurbujas(chat.id, r.texto, 2, { seguir: sigue })
        await apagarEscribiendo(chat.id)
        if (!salieron.length) continue
        crearOActualizarChat(chat.id, { seguimiento: { n: hechos + 1, t: Date.now(), h: marca.h } })
        // si su enlace de la ruleta seguía pendiente, sale con el seguimiento
        const pendiente = enlaceRuletaPendiente(obtenerChat(chat.id))
        if (pendiente && sigue()) {
          await enviarEnlaceRuleta(chat.id, pendiente, true)
          await apagarEscribiendo(chat.id)
          await avisarRuletaPendienteEnviada(chat.id)
        }
        console.log(`Seguimiento ${hechos + 1} (${marca.h} h) enviado a ${idPrivado(chat.id)}`)
      } catch (e) {
        console.error('No pude enviar el seguimiento', idPrivado(chat.id), e.message)
      } finally {
        ocupados.delete(chat.id)
      }
    }
  }

  /**
   * Sofía preguntó si la pareja podrá estar y el prospecto no contestó: UN mensaje final con el día y
   * la hora reales de su cita y se cierra (no se le pregunta más). Si la cita aún no estaba agendada
   * (la pregunta va antes de agendar_cita), Sonnet la agenda con lo ya acordado y luego sale el cierre.
   */
  async function cerrarParejaSinRespuesta (chat) {
    const id = chat.id
    ocupados.add(id)
    try {
      const ult = chat.historial.at(-1)
      const vigentes = citasVigentes(id)
      let r = null
      if (!vigentes.length) r = await responder(id, { cierrePareja: true })
      const cita = (r?.cita || vigentes[0])
      const presencial = cita?.modalidad === 'presencial' ? cita : null
      console.log(`[PAREJA] ${idPrivado(id)} sin_respuesta cita=${presencial ? (r?.cita ? 'agendada_ahora' : 'ya_agendada') : (cita ? 'meet' : 'no_agendada')}`)
      // una sola vez: si no se pudo agendar, después siguen los seguimientos normales
      crearOActualizarChat(id, { cierrePareja: { t: Date.now(), motivo: 'sin_respuesta', enviado: false }, pareja: { estado: 'sin_respuesta', t: Date.now() } })
      const ahoraChat = obtenerChat(id)
      if (presencial && ahoraChat.estado === 'prospecto' && ahoraChat.historial.at(-1)?.t === ult.t) {
        const sigue = () => obtenerChat(id)?.estado === 'prospecto' && obtenerChat(id).historial.at(-1)?.rol === 'bot'
        const salieron = await enviarBurbujas(id, textoCierrePareja(presencial, detectarIdioma(chat.historial)), 1, { seguir: sigue })
        await apagarEscribiendo(id)
        if (salieron.length) {
          crearOActualizarChat(id, { cierrePareja: { t: Date.now(), motivo: 'sin_respuesta', enviado: true } })
          console.log(`[PAREJA] cierre enviado a ${idPrivado(id)}`)
        }
      }
      // la cita recién agendada avisa al grupo y va al CRM como cualquier otra; si ya estaba avisada,
      // su registro dice «no contestó» lo de la pareja (el aviso corto al grupo no lo lleva: no se reenvía)
      if (r) await despuesDeResponder(id, r)
      else {
        await revisarCitasListas(id)
        sincronizarProspecto(id) // el mismo registro (mismo externalId), con pareja_en_cita
        crmAhora()
      }
    } catch (e) {
      console.error('No pude enviar el cierre de la pareja', idPrivado(id), e.message)
    } finally {
      ocupados.delete(id)
      if (pendientes.delete(id)) programarRespuesta(id) // escribió mientras tanto: se le contesta normal
    }
  }

  /**
   * Chats que se quedaron sin respuesta: el último mensaje es del cliente y no hay ninguna
   * respuesta en camino. Pasa si el servicio se reinicia (un despliegue) entre su mensaje y la
   * respuesta de Sofía: el temporizador vivía solo en memoria y nada volvía a dispararlo.
   * Cada mensaje del cliente se recupera UNA sola vez (si Sofía decide no contestar, no se insiste).
   * @returns {string[]} chats a los que se les programó la respuesta
   */
  function recuperarSinRespuesta () {
    if (!botActivo()) return []
    const limite = (ajustes.edadMaximaMensajeHoras ?? 24) * 3600_000
    const recuperados = []
    for (const chat of listarChats()) {
      if (chat.estado !== 'prospecto') continue
      if (temporizadores.has(chat.id) || ocupados.has(chat.id) || pendientes.has(chat.id)) continue
      const ultimo = chat.historial?.[chat.historial.length - 1]
      if (!ultimo || ultimo.rol !== 'cliente' || !ultimo.t) continue
      const edad = Date.now() - ultimo.t
      if (edad < 90_000 || edad > limite) continue
      if (chat.recuperadoHasta && chat.recuperadoHasta >= ultimo.t) continue
      crearOActualizarChat(chat.id, { recuperadoHasta: ultimo.t })
      console.log(`[RECUPERAR] ${idPrivado(chat.id)} sin respuesta desde hace ${Math.round(edad / 60000)} min (reinicio o respuesta perdida): Sofía contesta ahora`)
      programarRespuesta(chat.id)
      recuperados.push(chat.id)
    }
    return recuperados
  }

  /**
   * Chats que se quedaron trabados por el fallo del 2026-12-20 (caso Hilda): ya tenía su regalo, pidió
   * agendar, y Sofía contestó nombrando la compra («Te lo entregamos en la visita a tu casa, compres o
   * no.») sin ninguna pregunta, así que la conversación se quedó ahí. Huella exacta del fallo, para no
   * escribirle a nadie más:
   *   - prospecto activo, sin cita, con regalo (ruleta) o premio sorpresa;
   *   - pidió agendar;
   *   - después de su último mensaje solo hay mensajes de Sofía, alguno nombra la compra y ninguno
   *     trae una pregunta (si ya se le hizo una, no se le escribe);
   *   - de las últimas 24 h, y una sola vez por chat (rescatePremio).
   * Si el cliente ya contestó algo después, no entra (su mensaje se contesta normal).
   * El mensaje: felicitación breve + «sin compromiso» + ciudad y ZIP si faltan + dos horarios reales.
   */
  function textoRescatePremio (chat) {
    const en = detectarIdioma(chat.historial || []) === 'en'
    const premio = String(chat.regalo?.nombre || '').trim()
    const p = premio ? premio.charAt(0).toLowerCase() + premio.slice(1) : ''
    const tz = tzDelCliente(chat)
    const z = zonaPorId(chat.zona)
    const zona = (z && zonaDelWorkspace(z, chat.workspaceId) ? z : null) || zonasDelWorkspace(chat.workspaceId)[0] || null
    const sugerencias = (consultarDisponibilidad({ zona, modalidad: 'presencial', tzCliente: tz }).sugerencias || []).slice(0, 2)
    const cuando = (s) => {
      const dt = DateTime.fromISO(s.inicio).setZone(tz)
      const hora = dt.setLocale(en ? 'en' : 'es').toFormat(en ? 'h:mm a' : 'h:mm a').replace(/[\u00a0\u202f]/g, ' ')
      return en ? `${dt.setLocale('en').toFormat('cccc, LLLL d')} at ${hora}` : `el ${fechaCorta(dt)} a las ${hora}`
    }
    // orden de Tomas: felicitación → dirección completa de una vez → con la dirección, dos horarios
    const conDireccion = direccionConCalle(chat.direccion)
    if (en) {
      return [
        `Congratulations on your ${p || 'gift'}! 🎉 We'll bring it to your home along with some health tips and our new catalog, no obligation.`,
        !conDireccion
          ? 'To schedule the delivery of your gift, could you share your full address (street and number, city and ZIP code)?'
          : sugerencias.length === 2 ? `To save your visit, I have ${cuando(sugerencias[0])} or ${cuando(sugerencias[1])}. Which works better for you?` : 'What day works best for your visit?'
      ].join(' ')
    }
    return [
      `¡Felicidades por tu ${p || 'regalo'}! 🎉 Te lo llevamos a tu casa junto con información de salud y nuestro catálogo nuevo, sin compromiso.`,
      !conDireccion
        ? 'Para agendar la entrega de tu regalo, ¿me compartes tu dirección completa (calle y número, ciudad y código postal)?'
        : sugerencias.length === 2 ? `Para apartar tu visita tengo ${cuando(sugerencias[0])} o ${cuando(sugerencias[1])}.`.replace(/\.\.$/, '.') + ' ¿Cuál te queda mejor?' : '¿Qué día te queda mejor para tu visita?'
    ].join(' ')
  }

  async function rescatarTrasPremio () {
    if (!botActivo()) return []
    const limite = (ajustes.edadMaximaMensajeHoras ?? 24) * 3600_000
    const rescatados = []
    for (const chat of listarChats()) {
      if (chat.estado !== 'prospecto' || chat.rescatePremio) continue
      if (temporizadores.has(chat.id) || ocupados.has(chat.id) || pendientes.has(chat.id)) continue
      if (!(chat.regalo || chat.eleccionRegalo?.opcion === 'sorpresa') || citasVigentes(chat.id).length) continue
      const h = chat.historial || []
      const iCliente = h.findLastIndex(x => x.rol === 'cliente')
      const despues = h.slice(iCliente + 1)
      if (iCliente < 0 || !despues.length || despues.some(x => x.rol !== 'bot')) continue
      if (!pidioAgendar(h) || !despues.some(x => mencionaCompra(x.texto)) || despues.some(x => /[?¿]/.test(String(x.texto || '')))) continue
      if (!despues.at(-1).t || Date.now() - despues.at(-1).t > limite) continue
      ocupados.add(chat.id)
      try {
        crearOActualizarChat(chat.id, { rescatePremio: { t: Date.now() } }) // una sola vez, aunque falle el envío
        const texto = textoRescatePremio(chat)
        // justo antes de enviar: si escribió mientras tanto, no se le manda esto (su mensaje se contesta normal)
        const sigue = () => obtenerChat(chat.id)?.historial?.at(-1)?.rol === 'bot' && obtenerChat(chat.id)?.estado === 'prospecto'
        if (!sigue()) continue
        const salieron = await enviarBurbujas(chat.id, texto, 1, { seguir: sigue })
        await apagarEscribiendo(chat.id)
        console.log(`[RESCATE-PREMIO] ${idPrivado(chat.id)} ${salieron.length ? 'enviado' : 'no salió'}: tenía su regalo, pidió agendar y el mensaje anterior no avanzaba`)
        if (salieron.length) rescatados.push(chat.id)
      } catch (e) {
        console.error('Rescate tras el premio', idPrivado(chat.id), e.message)
      } finally {
        ocupados.delete(chat.id)
        if (pendientes.delete(chat.id)) programarRespuesta(chat.id)
      }
    }
    return rescatados
  }

  /**
   * Empujón corto tras ofrecer horarios: si Sofía propuso horarios y el cliente no contesta en
   * `seguimiento.empujonMinutos` (10 por defecto), le pregunta UNA vez en qué horario le queda
   * mejor a él para la entrega de su obsequio. Solo dentro de la media hora de la oferta (después
   * de eso manda el seguimiento normal de 24/72 h), una sola vez por oferta, y se detiene si el
   * cliente agenda, si dijo que no le interesa o si Tomás tomó el chat.
   */
  async function revisarEmpujonHorario () {
    const conf = ajustes.seguimiento || {}
    const minutos = Number(conf.empujonMinutos ?? 10)
    if (conf.activo === false || !(minutos > 0) || !botActivo()) return
    if (io.conectado && !io.conectado()) return
    const ofreceHorario = (texto) => /\d{1,2}:\d{2}\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i.test(texto || '') && /(hoy|mañana|tomorrow|today)/i.test(texto || '')
    for (const chat of listarChats()) {
      if (chat.estado !== 'prospecto' || chat.noInteresado || ocupados.has(chat.id) || temporizadores.has(chat.id)) continue
      const citasChat = listarCitas().filter(c => c.chatId === chat.id)
      if (citasChat.some(c => c.estado === 'agendada')) continue
      const ult = chat.historial[chat.historial.length - 1]
      if (!ult || ult.rol !== 'bot' || !ofreceHorario(ult.texto)) continue
      const espera = Date.now() - ult.t
      if (espera < minutos * 60_000 || espera > 30 * 60_000) continue
      if (chat.empujonHorario?.t === ult.t) continue
      ocupados.add(chat.id)
      try {
        const texto = detectarIdioma(chat.historial) === 'en'
          ? 'What time works best for you to schedule the delivery of your gift? 😊'
          : '¿En qué horario le queda mejor a usted para agendar la entrega de su obsequio? 😊'
        const sigue = () => obtenerChat(chat.id)?.estado === 'prospecto' && obtenerChat(chat.id).historial.at(-1)?.t === ult.t
        const salieron = await enviarBurbujas(chat.id, texto, 1, { seguir: sigue, seguirPrimero: true })
        await apagarEscribiendo(chat.id)
        if (!salieron.length) continue
        crearOActualizarChat(chat.id, { empujonHorario: { t: ult.t, enviado: Date.now() } })
        console.log(`Empujón de horario enviado a ${idPrivado(chat.id)}`)
      } catch (e) {
        console.error('No pude enviar el empujón de horario', idPrivado(chat.id), e.message)
      } finally {
        ocupados.delete(chat.id)
        if (pendientes.delete(chat.id)) programarRespuesta(chat.id) // escribió mientras tanto: se le contesta normal
      }
    }
  }

  /** Revisión periódica: chats sin respuesta, recordatorios, seguimientos y cola del CRM */
  async function revisarTodo () {
    try { recuperarSinRespuesta() } catch (e) { console.error('Recuperar sin respuesta:', e.message) }
    await rescatarTrasPremio().catch(e => console.error('Rescate tras el premio:', e.message))
    await revisarRecordatorios().catch(e => console.error('Recordatorios:', e.message))
    await revisarSeguimientos().catch(e => console.error('Seguimientos:', e.message))
    await revisarEmpujonHorario().catch(e => console.error('Empujón de horario:', e.message))
    await procesarColaCrm(avisarDueno).catch(e => console.error('Cola CRM:', e.message))
  }

  return { procesar, historialInicial, contestar, contestarAhora, tomarChat, retomarChat, eliminarChat, ocupado, revisarRecordatorios, revisarSeguimientos, revisarEmpujonHorario, revisarTodo, recuperarSinRespuesta, rescatarTrasPremio, textoRescatePremio, asegurarWorkspace }
}
