// Guarda conversaciones, estado de cada chat y citas en un archivo JSON (en el volumen de Railway)
import fs from 'node:fs'
import crypto from 'node:crypto'
import path from 'node:path'
import { config } from './config.js'

const archivo = path.join(config.carpetaDatos, 'estado.json')
const MAX_HISTORIAL = 40

const MAX_FALLIDOS = 1000
const MAX_AUDITORIA = 3000
/** Campos de identidad de workspace: se fijan una vez y no se vuelven a escribir */
const CAMPOS_WORKSPACE = ['workspaceId', 'workspaceFuente', 'workspaceFijadoEn']

let datos = { botActivo: true, chats: {}, citas: [], idsProcesados: [], crmCola: [], codigosRegalo: {}, crmFallidos: [], auditoria: [], sesiones: {} }
try {
  if (fs.existsSync(archivo)) datos = { ...datos, ...JSON.parse(fs.readFileSync(archivo, 'utf8')) }
} catch (e) {
  console.error('No pude leer estado.json, empiezo vacío:', e.message)
}

let temporizador = null
function guardar () {
  clearTimeout(temporizador)
  temporizador = setTimeout(guardarYa, 500)
}
export function guardarYa () {
  clearTimeout(temporizador)
  const tmp = archivo + '.tmp'
  // solo el proceso puede leerlo: trae teléfonos, conversaciones y sesiones del panel
  fs.writeFileSync(tmp, JSON.stringify(datos, null, 1), { mode: 0o600 })
  fs.renameSync(tmp, archivo)
}

/**
 * Estados de un chat:
 *  - "prospecto": el bot contesta
 *  - "conocido":  chat que ya existía o que no vino de campaña; el bot no contesta
 *  - "pausado":   Tomás intervino o lo pausó desde el panel (hasta pausadoHasta, o indefinido si es null)
 *  - "humano":    el bot lo pasó a Tomás; no contesta hasta que lo reactives
 */
export function obtenerChat (id) {
  // Object.hasOwn: un id como "__proto__" no devuelve el prototipo del objeto
  return typeof id === 'string' && Object.hasOwn(datos.chats, id) ? datos.chats[id] : undefined
}

export function crearOActualizarChat (id, cambios = {}) {
  if (typeof id !== 'string' || !id || ['__proto__', 'constructor', 'prototype'].includes(id)) throw new Error('id de chat inválido')
  // Un chat recién eliminado no lo resucita un trabajo que ya estaba en vuelo
  // (respuesta del CRM, resumen…): solo un mensaje nuevo de la persona lo vuelve a crear.
  if (!obtenerChat(id) && eliminados.has(id)) return undefined
  const actual = obtenerChat(id) || { id, estado: 'conocido', historial: [], creado: Date.now(), respuestasHoy: { dia: '', n: 0 } }
  const limpios = { ...cambios }
  // El workspace NO se cambia por aquí: solo fijarWorkspace() lo escribe, y una sola vez.
  for (const campo of CAMPOS_WORKSPACE) {
    if (!(campo in limpios)) continue
    if (limpios[campo] !== actual[campo]) {
      registrarAuditoria('sistema', 'intento_cambio_workspace', { chatId: id, campo, actual: actual[campo] ?? null, pedido: limpios[campo] ?? null })
      console.warn('Bloqueado: intento de cambiar', campo, 'de un chat')
    }
    delete limpios[campo]
  }
  delete limpios.id
  datos.chats[id] = { ...actual, ...limpios, id, actualizado: Date.now() }
  guardar()
  return datos.chats[id]
}

/**
 * Fija el workspace de un chat. Solo funciona si todavía no tiene uno: después es inmutable.
 * @returns {boolean} true si lo fijó ahora
 */
export function fijarWorkspace (id, { workspaceId, fuente }) {
  const chat = datos.chats[id]
  if (!chat || !workspaceId) return false
  if (chat.workspaceId) {
    if (chat.workspaceId !== workspaceId) registrarAuditoria('sistema', 'intento_cambio_workspace', { chatId: id, actual: chat.workspaceId, pedido: workspaceId, fuente })
    return false
  }
  chat.workspaceId = workspaceId
  chat.workspaceFuente = String(fuente || '')
  chat.workspaceFijadoEn = Date.now()
  registrarAuditoria('sistema', 'workspace_fijado', { chatId: id, workspaceId, fuente: chat.workspaceFuente })
  guardar()
  return true
}

export function agregarAlHistorial (id, rol, texto, t = Date.now()) {
  const chat = datos.chats[id]
  if (!chat) return
  chat.historial.push({ rol, texto, t })
  if (chat.historial.length > MAX_HISTORIAL) chat.historial = chat.historial.slice(-MAX_HISTORIAL)
  chat.actualizado = Date.now()
  guardar()
}

export function contarRespuesta (id, hoy) {
  const chat = datos.chats[id]
  if (!chat) return 0
  if (!chat.respuestasHoy || chat.respuestasHoy.dia !== hoy) chat.respuestasHoy = { dia: hoy, n: 0 }
  chat.respuestasHoy.n++
  guardar()
  return chat.respuestasHoy.n
}

export function listarChats () {
  return Object.values(datos.chats).sort((a, b) => (b.actualizado || 0) - (a.actualizado || 0))
}

/**
 * Borra un chat (Eliminar desde Royal Sales IA). Solo el chat: las citas, los
 * códigos de regalo usados y la auditoría se conservan; el prospecto en Royal
 * Sales IA tampoco se toca. Si la persona vuelve a escribir, entra como chat
 * nuevo según las reglas normales de recepción.
 * @returns {boolean} true si existía y se borró
 */
/** Chats eliminados en este proceso (solo memoria): ver crearOActualizarChat */
const eliminados = new Set()

/** Un mensaje nuevo de esa persona: el chat ya se puede volver a crear */
export function olvidarEliminado (id) { eliminados.delete(id) }

export function eliminarChat (id) {
  if (!obtenerChat(id)) return false
  delete datos.chats[id]
  eliminados.add(id)
  guardar()
  return true
}

export function marcarConocidos (ids) {
  let n = 0
  for (const id of ids) {
    if (!datos.chats[id]) {
      datos.chats[id] = { id, estado: 'conocido', historial: [], creado: Date.now(), actualizado: 0, respuestasHoy: { dia: '', n: 0 } }
      n++
    }
  }
  if (n) guardar()
  return n
}

export function agregarCita (cita) {
  datos.citas.push(cita)
  guardar()
}

export function actualizarCita (id, cambios) {
  const c = datos.citas.find(x => x.id === id)
  if (!c) return null
  Object.assign(c, cambios)
  guardar()
  return c
}

export function listarCitas () {
  return [...datos.citas].sort((a, b) => Date.parse(a.inicio) - Date.parse(b.inicio))
}

export function botActivo () { return datos.botActivo }
export function cambiarBotActivo (v) { datos.botActivo = !!v; guardar() }

/** Evita procesar dos veces el mismo mensaje (WhatsApp a veces lo reenvía al reconectar) */
export function yaProcesado (idMensaje) {
  if (!idMensaje) return false
  if (datos.idsProcesados.includes(idMensaje)) return true
  datos.idsProcesados.push(idMensaje)
  if (datos.idsProcesados.length > 3000) datos.idsProcesados = datos.idsProcesados.slice(-3000)
  guardar()
  return false
}

// ---------- Cola del CRM (reintentos) ----------
// Cada envío lleva un eventId propio (clave de idempotencia): se genera UNA vez al encolarlo
// y se repite igual en cada reintento, así Royal Sales IA nunca lo aplica dos veces.
const nuevoItem = (item) => ({
  id: 'q' + crypto.randomUUID(),
  eventId: 'evt_' + crypto.randomUUID().replace(/-/g, ''),
  ocurrioEn: new Date().toISOString(),
  intentos: 0,
  proximo: 0,
  creado: Date.now(),
  ...item
})
export function colaCrm () { return datos.crmCola }
export function encolarCrm (item) {
  const nuevo = nuevoItem(item)
  datos.crmCola.push(nuevo)
  guardar()
  return nuevo
}
/** Pone un envío al frente de la cola (p. ej. volver a mandar el prospecto antes que sus estados) */
export function encolarCrmAlFrente (item) {
  const nuevo = nuevoItem(item)
  datos.crmCola.unshift(nuevo)
  guardar()
  return nuevo
}
export function quitarDeColaCrm (id) {
  datos.crmCola = datos.crmCola.filter(x => x.id !== id)
  guardar()
}
export function actualizarEnColaCrm (id, cambios) {
  const x = datos.crmCola.find(i => i.id === id)
  if (x) { Object.assign(x, cambios); guardar() }
}

// ---------- Envíos fallidos (cola de fallidos persistente, recuperable y auditable) ----------
/** Saca un envío de la cola y lo guarda como fallido, con el motivo. Nada se pierde en silencio. */
export function moverAFallidos (item, { motivo, status = null, error = '' }) {
  datos.crmCola = datos.crmCola.filter(x => x.id !== item.id)
  const fallido = { ...item, motivo: String(motivo || 'error'), status, ultimoError: String(error || '').slice(0, 300), fallidoEn: Date.now() }
  datos.crmFallidos.push(fallido)
  if (datos.crmFallidos.length > MAX_FALLIDOS) {
    const sobran = datos.crmFallidos.splice(0, datos.crmFallidos.length - MAX_FALLIDOS)
    registrarAuditoria('sistema', 'fallidos_recortados', { cantidad: sobran.length, ids: sobran.map(x => x.id).slice(0, 50) })
  }
  registrarAuditoria('sistema', 'envio_fallido', { itemId: item.id, eventId: item.eventId, chatId: item.chatId, workspaceId: item.workspaceId || null, motivo: fallido.motivo, status })
  guardar()
  return fallido
}
export function listarFallidos () { return [...datos.crmFallidos] }
export const fallidoPorId = (id) => datos.crmFallidos.find(x => x.id === id) || null

/** Vuelve a poner un fallido en la cola, con el MISMO eventId (idempotente) */
export function reintentarFallido (id, actor) {
  const f = fallidoPorId(id)
  if (!f) return null
  datos.crmFallidos = datos.crmFallidos.filter(x => x.id !== id)
  const { motivo, status, ultimoError, fallidoEn, ...item } = f
  const devuelto = { ...item, intentos: 0, proximo: 0, reintentadoPor: actor, reintentadoEn: Date.now() }
  datos.crmCola.push(devuelto)
  registrarAuditoria(actor, 'fallido_reintentado', { itemId: id, eventId: f.eventId, chatId: f.chatId, workspaceId: f.workspaceId || null, motivoAnterior: motivo })
  guardar()
  return devuelto
}

/**
 * Al arrancar: los envíos que Royal Sales IA rechazó por la CLAVE (401/403) vuelven a la cola si la
 * clave de su workspace cambió desde entonces (huella distinta, o fallaron antes de guardar huella).
 * Caso real 2026-12-20: Tomas generó claves nuevas en Royal y el bot siguió con las viejas; al
 * poner las nuevas en Railway, lo que quedó pendiente sale solo, en su orden y con el mismo eventId.
 * Un envío de un chat cuyo workspace se corrigió por la cuenta del anuncio va a su workspace actual.
 * @param {(workspaceId:string)=>string} huellaActual
 * @returns {number} cuántos volvieron a la cola
 */
export function reintentarRechazadosPorClave (huellaActual) {
  const volver = datos.crmFallidos
    .filter(f => [401, 403].includes(f.status) && f.motivo === 'rechazado')
    .filter(f => {
      const chat = datos.chats[f.chatId]
      const ws = chat?.workspaceId || f.workspaceId
      const actual = huellaActual(ws)
      return Boolean(actual) && f.huellaClave !== actual
    })
    .sort((a, b) => (a.fallidoEn || 0) - (b.fallidoEn || 0))
  for (const f of volver) {
    datos.crmFallidos = datos.crmFallidos.filter(x => x.id !== f.id)
    const { motivo, status, ultimoError, fallidoEn, huellaClave, ...item } = f
    const chat = datos.chats[f.chatId]
    const corregido = chat && String(chat.workspaceFuente || '').startsWith('correccion:') && chat.workspaceAnterior?.workspaceId === item.workspaceId
    datos.crmCola.push({ ...item, ...(corregido ? { workspaceId: chat.workspaceId } : {}), intentos: 0, proximo: 0, reintentadoPor: 'sistema', reintentadoEn: Date.now() })
    registrarAuditoria('sistema', 'fallido_reintentado', { itemId: f.id, eventId: f.eventId, chatId: f.chatId, workspaceId: corregido ? chat.workspaceId : (f.workspaceId || null), motivoAnterior: 'clave_rechazada' })
  }
  if (volver.length) guardar()
  return volver.length
}

export function descartarFallido (id, actor, nota = '') {
  const f = fallidoPorId(id)
  if (!f) return null
  datos.crmFallidos = datos.crmFallidos.filter(x => x.id !== id)
  registrarAuditoria(actor, 'fallido_descartado', { itemId: id, eventId: f.eventId, chatId: f.chatId, workspaceId: f.workspaceId || null, motivo: f.motivo, nota: String(nota).slice(0, 200) })
  guardar()
  return f
}

// ---------- Auditoría (solo se agrega; se recorta por lo más viejo) ----------
export function registrarAuditoria (actor, accion, detalle = {}) {
  datos.auditoria.push({ t: Date.now(), actor: String(actor || 'sistema'), accion, detalle })
  if (datos.auditoria.length > MAX_AUDITORIA) datos.auditoria = datos.auditoria.slice(-MAX_AUDITORIA)
  guardar()
}
export function listarAuditoria () { return [...datos.auditoria] }

// ---------- Sesiones del panel (se guarda solo el hash del token) ----------
export function guardarSesion (hash, sesion) { datos.sesiones[hash] = sesion; guardar() }
export const obtenerSesion = (hash) => datos.sesiones[hash] || null
export function tocarSesion (hash, t) { const s = datos.sesiones[hash]; if (s) { s.ultimoUso = t; guardar() } }
export function borrarSesion (hash) { if (datos.sesiones[hash]) { delete datos.sesiones[hash]; guardar() } }
export function limpiarSesiones (esValida) {
  let n = 0
  for (const [h, s] of Object.entries(datos.sesiones)) if (!esValida(s)) { delete datos.sesiones[h]; n++ }
  if (n) guardar()
  return n
}

/**
 * Migración de chats y envíos de antes de esta versión (sin workspaceId).
 * `resolver(chat)` decide el workspace de cada chat viejo; queda marcado con fuente "migracion:*".
 */
export function migrarWorkspaces (resolver) {
  let chats = 0
  let items = 0
  for (const chat of Object.values(datos.chats)) {
    if (chat.workspaceId) continue
    const r = resolver(chat)
    if (r?.workspaceId && fijarWorkspace(chat.id, r)) {
      chats++
      // el prospecto ya existía en esa cuenta: su prospectId sigue valiendo
      if (chat.crm && String(r.fuente).startsWith('migracion:crm')) chat.crm = { ...chat.crm, workspaceId: r.workspaceId }
    }
  }
  for (const lista of [datos.crmCola, datos.crmFallidos]) {
    for (const item of lista) {
      if (!item.eventId) item.eventId = 'evt_' + crypto.randomUUID().replace(/-/g, '')
      if (!item.ocurrioEn) item.ocurrioEn = new Date(item.creado || Date.now()).toISOString()
      if (!item.workspaceId && datos.chats[item.chatId]?.workspaceId) { item.workspaceId = datos.chats[item.chatId].workspaceId; items++ }
    }
  }
  if (chats || items) {
    registrarAuditoria('sistema', 'migracion_workspaces', { chats, items })
    guardar()
  }
  return { chats, items }
}

/**
 * Corrección única del workspace de chats que quedaron en la cuenta equivocada (encargo de Tomas
 * 2026-12-20: el anuncio era de la cuenta de APC y el chat cayó en Impact por defecto).
 * `resolver(chat)` → { workspaceId, fuente, zona } | null (workspace.js: correccionPorCuenta).
 * Es la ÚNICA otra vía que escribe el workspace, y solo con una fuente "correccion:*", que ya no
 * se vuelve a corregir. Se conserva el rastro (workspaceAnterior, crmAnterior) y la auditoría.
 * El prospecto de la cuenta anterior NO se toca ni se le vuelve a mandar nada (no se restaura si
 * lo mandan a la papelera); el chat se vuelve a registrar en su workspace con los mismos datos.
 * @returns {string[]} ids de los chats corregidos
 */
export function corregirWorkspaces (resolver) {
  const corregidos = []
  for (const chat of Object.values(datos.chats)) {
    const r = resolver(chat)
    if (!r?.workspaceId || r.workspaceId === chat.workspaceId || !String(r.fuente || '').startsWith('correccion:')) continue
    const anterior = chat.workspaceId
    chat.workspaceAnterior = { workspaceId: anterior, fuente: chat.workspaceFuente || '', crm: chat.crm || null, hasta: Date.now() }
    chat.workspaceId = r.workspaceId
    chat.workspaceFuente = String(r.fuente)
    chat.workspaceFijadoEn = Date.now()
    chat.crm = null // el prospectId era de la otra cuenta: no vale en esta
    if (r.zona !== undefined) chat.zona = r.zona || null
    // lo pendiente de este chat sale ya hacia su workspace (su prospecto se crea primero)
    for (const item of datos.crmCola) if (item.chatId === chat.id) item.workspaceId = r.workspaceId
    for (const item of datos.crmFallidos) if (item.chatId === chat.id && item.workspaceId === anterior) item.workspaceId = r.workspaceId
    // y primero se da de alta en su workspace, con los mismos datos del chat (externalId wa:<chat>)
    datos.crmCola = datos.crmCola.filter(i => !(i.chatId === chat.id && i.tipo === 'lead' && !i.intentos))
    datos.crmCola.unshift(nuevoItem({ tipo: 'lead', chatId: chat.id, workspaceId: r.workspaceId }))
    for (const cita of datos.citas) if (cita.chatId === chat.id && cita.workspaceId === anterior) cita.workspaceId = r.workspaceId
    registrarAuditoria('sistema', 'workspace_corregido', { chatId: chat.id, anterior, workspaceId: r.workspaceId, fuente: chat.workspaceFuente })
    corregidos.push(chat.id)
  }
  if (corregidos.length) guardar()
  return corregidos
}

/** Solo para pruebas */
export function _reiniciarParaPruebas () {
  eliminados.clear()
  datos = { botActivo: true, chats: {}, citas: [], idsProcesados: [], crmCola: [], codigosRegalo: {}, crmFallidos: [], auditoria: [], sesiones: {} }
}

// ---------- Códigos de regalo (una participación por persona) ----------
/** Registra el código; devuelve el chat que ya lo había usado (si es otro) */
export function registrarCodigoRegalo (codigo, chatId) {
  const c = String(codigo || '').toUpperCase()
  if (!c) return null
  const previo = datos.codigosRegalo[c]
  if (previo && previo !== chatId) return previo
  datos.codigosRegalo[c] = chatId
  guardar()
  return null
}
