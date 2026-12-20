// Conexión con WhatsApp usando Baileys (como WhatsApp Web, vinculado a tu teléfono)
import fs from 'node:fs'
import path from 'node:path'
import pino from 'pino'
import QRCode from 'qrcode'
import makeWASocket, {
  DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore, generateMessageIDV2, jidNormalizedUser, Browsers, downloadMediaMessage
} from 'baileys'
import { config, ajustes } from './config.js'
import { crearManejador, filtrarLoteAppend } from './manejador.js'
import { obtenerChat, crearOActualizarChat, agregarAlHistorial } from './almacen.js'
import { transcribirAudio } from './audio.js'
import { idPrivado } from './privado.js'

const logger = pino({ level: process.env.LOG_LEVEL || 'warn' })
const carpetaSesion = path.join(config.carpetaDatos, 'sesion-whatsapp'); function respaldarSesion () { try { if (!fs.existsSync(carpetaSesion)) return ''; const destino = carpetaSesion + '-respaldo-' + new Date().toISOString().replace(/[:.]/g, '-'); fs.renameSync(carpetaSesion, destino); return destino } catch (e) { console.error('No pude respaldar la sesión:', e.message); return '' } } async function avisarDesconexion (codigo) { const url = process.env.ALERT_WEBHOOK_URL; if (!url) return; try { await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'WhatsApp desconectado (' + (codigo || 'sin código') + ') en royal-cita-ia-qa. Revisa el panel para revincular si hace falta.', codigo, numero: estadoWA.numero, fecha: new Date().toISOString() }) }) } catch (e) { console.error('No pude enviar alerta webhook:', e.message) } }

export const estadoWA = {
  conectado: false,
  numero: '',
  codigoVinculacion: '',
  qrImagen: '',
  ultimoError: '',
  desde: null,
  ultimoNotify: null,
  ultimoAppend: null,
  reconexiones: 0,
  recepcionDegradada: false
}

let sock = null
// id -> mensaje, para getMessage (reintentos de descifrado). Respaldo acotado en disco
// para sobrevivir reinicios; nunca guarda credenciales.
const archivoMensajes = path.join(config.carpetaDatos, 'mensajes-recientes.json')
const mensajesRecientes = new Map()
try { for (const [id, m] of JSON.parse(fs.readFileSync(archivoMensajes, 'utf8'))) mensajesRecientes.set(id, m) } catch {}
let guardadoMensajes = null
function recordarMensaje (id, mensaje) {
  if (!id || !mensaje) return
  mensajesRecientes.set(id, mensaje)
  while (mensajesRecientes.size > 500) mensajesRecientes.delete(mensajesRecientes.keys().next().value)
  clearTimeout(guardadoMensajes)
  guardadoMensajes = setTimeout(() => { try { fs.mkdirSync(config.carpetaDatos, { recursive: true }); fs.writeFileSync(archivoMensajes, JSON.stringify([...mensajesRecientes])) } catch {} }, 2000)
}
const idsDelBot = new Set()
let gruposPorNombre = new Map() // nombre normalizado del grupo → jid
const gruposNoEncontrados = new Set()
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Busca los grupos donde está tu número (para avisar a "APC Millenium", etc.) */
async function cargarGrupos () {
  try {
    const todos = await sock.groupFetchAllParticipating()
    gruposPorNombre = new Map(Object.values(todos).map(g => [normalizar(g.subject), g.id]))
    console.log('Grupos disponibles para avisos:', [...gruposPorNombre.keys()].join(', ') || 'ninguno')
  } catch (e) {
    console.error('No pude leer los grupos:', e.message)
  }
}
async function jidDeGrupo (nombre) {
  const n = normalizar(nombre)
  if (!gruposPorNombre.has(n)) await cargarGrupos()
  return gruposPorNombre.get(n) || [...gruposPorNombre.entries()].find(([k]) => k.includes(n))?.[1] || null
}
let reintentos = 0
let watchdog = null
const reconexionesForzadas = []
let temporizadorRecordatorios = null

function recordarId (id) {
  idsDelBot.add(id)
  if (idsDelBot.size > 5000) idsDelBot.delete(idsDelBot.values().next().value)
}

async function enviar (jid, contenido) {
  if (!sock || !estadoWA.conectado) throw new Error('WhatsApp no está conectado')
  const messageId = generateMessageIDV2(sock.user?.id)
  recordarId(messageId)
  await sock.sendMessage(jid, contenido, { messageId })
}

const manejador = crearManejador({
  enviarTexto: (jid, texto) => enviar(jid, { text: texto }),
  // mensaje de imagen (Baileys: image = Buffer) con el texto al pie; WhatsApp vuelve clicable el enlace del pie
  enviarImagen: (jid, { imagen, caption, mimetype }) => enviar(jid, { image: imagen, caption, mimetype: mimetype || 'image/png' }),
  escribiendo: async (jid, activo) => {
    try { await sock?.sendPresenceUpdate(activo ? 'composing' : 'paused', jid) } catch {}
  },
  // Aviso a Tomás (NUMERO_AVISOS o "mensaje a ti mismo") y, si hay, a quien atiende la zona y a su grupo
  // sinDueno (avisos personales apagados): solo a los grupos, nunca a Tomás ni a «Mis notas»
  avisar: async (texto, extras = [], grupos = [], { sinDueno = false } = {}) => {
    const dueno = sinDueno ? '' : config.numeroAvisos
      ? `${config.numeroAvisos}@s.whatsapp.net`
      : jidNormalizedUser(sock?.user?.id)
    const deGrupos = []
    for (const g of grupos) {
      const jid = await jidDeGrupo(g)
      if (jid) deGrupos.push(jid)
      else if (!gruposNoEncontrados.has(g)) {
        gruposNoEncontrados.add(g)
        console.error(`No encontré el grupo de WhatsApp "${g}" para los avisos: revisa que el número esté dentro y que el nombre sea igual.`)
        if (dueno) try { await enviar(dueno, { text: `⚠️ No encontré el grupo de WhatsApp "${g}" para mandar los avisos. Revisa que tu número esté dentro del grupo y que el nombre sea igual.` }) } catch {}
      }
    }
    const destinos = [...new Set([dueno, ...(sinDueno ? [] : extras.map(n => `${n}@s.whatsapp.net`)), ...deGrupos].filter(Boolean))]
    for (const destino of destinos) {
      // el texto del aviso trae nombres, teléfonos y direcciones: no va a los logs
      console.log('AVISO →', idPrivado(destino), `(${texto.length} caracteres)`)
      try { await enviar(destino, { text: texto }) } catch (e) { console.error('No pude enviar el aviso:', e.message) }
    }
  },
  marcarLeido: async (llaves) => { await sock?.readMessages(llaves) },
  conectado: () => estadoWA.conectado,
  // nota de voz → texto (OpenAI). Descarga el audio del mensaje y lo transcribe.
  transcribir: async (msg) => {
    if (!process.env.OPENAI_API_KEY) return ''
    const audio = msg.message?.audioMessage || msg.message?.ephemeralMessage?.message?.audioMessage
    if (Number(audio?.seconds || 0) > 600) return '' // más de 10 minutos: mejor que lo escuche Tomás
    const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger, reuploadRequest: sock.updateMediaMessage })
    return transcribirAudio(buffer, audio?.mimetype || 'audio/ogg')
  },
  esIdDelBot: (id) => idsDelBot.has(id),
  esChatPropio: (jid) => {
    const yo = sock?.user
    if (!yo) return false
    return [yo.id, yo.lid].filter(Boolean).map(jidNormalizedUser).includes(jidNormalizedUser(jid))
  }
})

export async function iniciarWhatsApp () {
  const { state, saveCreds } = await useMultiFileAuthState(carpetaSesion)
  let version
  try { ({ version } = await fetchLatestBaileysVersion()) } catch {}

  // socket único: cerrar el anterior y quitar sus listeners (sin logout, la sesión se conserva)
  if (sock) { try { sock.ev.removeAllListeners() } catch {} try { sock.end(undefined) } catch {} sock = null }
  sock = makeWASocket({
    version,
    logger,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false,
    keepAliveIntervalMs: 30000,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 30000,
    // sin historial completo, pero la sincronización de pendientes (append) sigue
    // activa como red de seguridad hasta verificar recepción notify en vivo
    syncFullHistory: false, shouldSyncHistoryMessage: () => true,
    generateHighQualityLinkPreview: false, getMessage: async (key) => mensajesRecientes.get(key?.id)
  })
  const actual = sock
  let codigoPedido = false

  actual.ev.on('creds.update', saveCreds)

  actual.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (actual !== sock) return
    if (qr) {
      estadoWA.qrImagen = await QRCode.toDataURL(qr, { margin: 1, width: 300 }).catch(() => '')
      if (!codigoPedido && config.numeroWhatsApp && !actual.authState.creds.registered) {
        codigoPedido = true
        try {
          const codigo = await actual.requestPairingCode(config.numeroWhatsApp)
          estadoWA.codigoVinculacion = codigo?.match(/.{1,4}/g)?.join('-') || codigo
          // el código permite vincular TU WhatsApp: solo se ve en el panel (dueño), nunca en los logs
          console.log('Código de vinculación listo: ábrelo en el panel')
        } catch (e) {
          estadoWA.ultimoError = 'No pude pedir el código: ' + e.message
        }
      }
    }
    if (connection === 'open') {
      reintentos = 0
      estadoWA.conectado = true
      estadoWA.codigoVinculacion = ''
      estadoWA.qrImagen = ''
      estadoWA.ultimoError = ''
      estadoWA.desde = Date.now()
      estadoWA.numero = (actual.user?.id || '').split(':')[0].split('@')[0]
      console.log('✅ WhatsApp conectado como', estadoWA.numero)
      cargarGrupos()
      if (!watchdog) {
        // Vigilante de recepción: solo actúa si llegan appends pero ningún notify
        // desde que conectó (recepción degradada), nunca por simple silencio.
        watchdog = setInterval(() => {
          if (!estadoWA.conectado || !estadoWA.desde) return
          const sinNotify = !estadoWA.ultimoNotify || estadoWA.ultimoNotify < estadoWA.desde
          const appendReciente = estadoWA.ultimoAppend && estadoWA.ultimoAppend > estadoWA.desde
          const conectadoHace = Date.now() - estadoWA.desde
          estadoWA.recepcionDegradada = Boolean(sinNotify && appendReciente && conectadoHace > 15 * 60_000)
          if (!estadoWA.recepcionDegradada) return
          const ahora = Date.now()
          while (reconexionesForzadas.length && ahora - reconexionesForzadas[0] > 3600_000) reconexionesForzadas.shift()
          if (reconexionesForzadas.length >= 3) { console.log('[WATCHDOG] recepción degradada, límite de reconexiones alcanzado'); return }
          reconexionesForzadas.push(ahora)
          console.log('[WATCHDOG] append sin notify: reconexión forzada segura (sin logout)')
          estadoWA.conectado = false
          estadoWA.desde = ahora
          iniciarWhatsApp().catch(e => console.error('Watchdog reconectar', e))
        }, 60_000)
      }
      if (!temporizadorRecordatorios) {
        // cada 5 minutos: recordatorios, seguimientos y reintentos del CRM
        temporizadorRecordatorios = setInterval(() => {
          if (estadoWA.conectado) manejador.revisarTodo().catch(e => console.error('Revisión:', e.message))
        }, 5 * 60_000)
        setTimeout(() => manejador.revisarTodo().catch(() => {}), 60_000)
      }
    }
    if (connection === 'close') {
      estadoWA.conectado = false
      const codigo = lastDisconnect?.error?.output?.statusCode
      estadoWA.ultimoError = `Conexión cerrada (${codigo || lastDisconnect?.error?.message || 'sin código'})`
      console.log(estadoWA.ultimoError)
      if (codigo === DisconnectReason.loggedOut) {
        console.log('Sesión cerrada (401). Respaldo la sesión en', respaldarSesion() || '(sin respaldo)', 'para poder restaurarla; no se borra.')
        /* sesión respaldada arriba; no se borra */
      }
      reintentos++
      estadoWA.reconexiones++
      const espera = codigo === DisconnectReason.connectionReplaced ? 300000 : codigo === DisconnectReason.restartRequired ? 1000 : Math.min(3000 * reintentos, 60000); if (reintentos === 1 || codigo === DisconnectReason.loggedOut || codigo === DisconnectReason.connectionReplaced) avisarDesconexion(codigo).catch(() => {})
      setTimeout(() => iniciarWhatsApp().catch(e => console.error('Error al reconectar', e)), espera)
    }
  })

  actual.ev.on('messages.update', (u) => console.log('[EVENTO] messages.update ' + u.length)); actual.ev.on('chats.upsert', (c) => console.log('[EVENTO] chats.upsert ' + c.length)); actual.ev.on('messaging-history.set', ({ chats }) => manejador.historialInicial(chats))

  actual.ev.on('messages.upsert', async ({ messages, type }) => {
    if (actual !== sock) return
    if (type === 'notify') { estadoWA.ultimoNotify = Date.now(); estadoWA.recepcionDegradada = false }
    if (type === 'append') estadoWA.ultimoAppend = Date.now()
    const lote = type === 'append' ? filtrarLoteAppend(messages, (id) => idsDelBot.has(id)) : messages
    if (type === 'append' && lote.length !== messages.length) console.log('[DECISION] lote append filtrado ' + messages.length + ' -> ' + lote.length)
    for (const msg of lote) {
      recordarMensaje(msg.key?.id, msg.message); console.log('[UPSERT] tipo=' + type + ' chat=' + idPrivado(msg.key?.remoteJid || '') + ' sufijo=' + ((msg.key?.remoteJid || '').split('@')[1] || '-') + ' alt=' + ((msg.key?.remoteJidAlt || '').split('@')[1] || '-') + ' fromMe=' + Boolean(msg.key?.fromMe) + ' stub=' + (msg.messageStubType || '-') + ' contenido=' + (msg.message ? Object.keys(msg.message).join(',') : 'SIN_MENSAJE')); try { await manejador.procesar(msg, type) } catch (e) { console.error('Error procesando mensaje', e) }
    }
  })
}

/**
 * Mensaje que Tomás escribe desde la app: se envía por WhatsApp, queda en el historial
 * como "tomas" y el bot se pausa en ese chat (igual que si escribiera desde el teléfono).
 */
export async function enviarComoTomas (jid, texto) {
  const limpio = String(texto || '').trim().slice(0, 4000)
  if (!limpio) throw new Error('Mensaje vacío')
  const chat = obtenerChat(jid)
  if (!chat) throw new Error('Chat no encontrado')
  await enviar(jid, { text: limpio })
  if (chat.estado === 'prospecto') {
    const horas = ajustes.pausaAlIntervenirHoras ?? 24
    crearOActualizarChat(jid, { estado: 'pausado', pausadoHasta: Date.now() + horas * 3600_000 })
  }
  agregarAlHistorial(jid, 'tomas', limpio)
}

/** El bot contesta ya en un chat recién activado desde la app (si el cliente fue el último en escribir) */
export function contestarAhora (jid) { manejador.contestarAhora(jid) }

/** Tomás toma el chat desde la app: Sofía se calla y le llega un resumen */
export function tomarChat (jid) { manejador.tomarChat(jid) }

/** Retomar desde Royal Sales IA: el chat vuelve a Sofía desde donde quedó */
export function retomarChat (jid) { manejador.retomarChat(jid) }

/** ¿Sofía está contestando este chat ahora mismo? */
export function chatOcupado (jid) { return manejador.ocupado(jid) }

/** Eliminar desde Royal Sales IA: cancela respuestas programadas y borra el chat */
export function eliminarChat (jid) { return manejador.eliminarChat(jid) }

/** Desvincula este servidor de WhatsApp (para vincular otro número) */
export async function desvincular () {
  try { await sock?.logout() } catch {}
  fs.rmSync(carpetaSesion, { recursive: true, force: true })
}
