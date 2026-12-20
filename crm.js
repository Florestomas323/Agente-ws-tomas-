// Mantiene al día el CRM de cada zona (una cuenta/workspace de Royal Sales IA por zona).
// - El prospecto entra por POST /api/website/leads (Royal Sales IA no lo duplica: lo completa).
// - Sus cambios (cita agendada, reprogramada, confirmada, cancelada, no interesado, avances)
//   van por POST /api/website/leads/status.
// Todo pasa por una cola guardada en el volumen: si Royal Sales IA no responde, se reintenta
// solo (1, 2, 5, 15, 30 min… hasta ~1 día) y, si aun así falla, pasa a la cola de FALLIDOS
// (persistente, recuperable desde el panel y auditada) y te aviso. Nada se descarta en silencio.
//
// Aislamiento multi-tenant:
//  - el workspace de cada envío es el del chat (fijado una vez, inmutable) y se copia en el
//    envío al encolarlo; si al mandarlo ya no coincide, NO se manda: va a fallidos;
//  - la clave es la del workspace, sin clave general de respaldo (ver workspace.js);
//  - si el workspace tiene royalWorkspaceId, se manda en X-Expected-Workspace y Royal Sales IA
//    rechaza (409) si la clave pertenece a otro workspace;
//  - cada envío lleva Idempotency-Key = eventId, igual en todos sus reintentos.
import { nombreEstado, zonaPorId, ofertaPorId, numeroBonito } from './zonas.js'
import {
  obtenerChat, crearOActualizarChat, colaCrm, encolarCrm, encolarCrmAlFrente, quitarDeColaCrm, actualizarEnColaCrm, moverAFallidos
} from './almacen.js'
import { claveDeWorkspace, modoMultiTenant, workspacePorId, nombreWorkspace, ruteoEstricto } from './workspace.js'
import { idPrivado } from './privado.js'
import crypto from 'node:crypto'
import { FRASE_DISTRIBUIDOR, sinNombresDistribuidor } from './marca.js'
import { textoEleccion, codigoRuleta, telefonoRuleta } from './ruleta.js'

const urlBase = () => (process.env.ROYAL_SALES_URL || '').trim().replace(/\/+$/, '')
const ESPERAS_MIN = [1, 2, 5, 15, 30, 60, 120, 240, 480, 720]

/** Clave de integración del workspace del chat (sin respaldo general en multi-tenant) */
export const claveCrm = (workspaceId) => claveDeWorkspace(workspaceId)

export const crmConfigurado = (workspaceId) => Boolean(urlBase() && claveCrm(workspaceId))

/**
 * Huella de la clave de un workspace: 12 caracteres de su SHA-256. Sirve para saber si la clave
 * cambió desde que Royal Sales IA la rechazó, sin guardar ni mostrar la clave. '' si no hay clave.
 */
export function huellaClave (workspaceId) {
  const clave = claveCrm(workspaceId)
  return clave ? crypto.createHash('sha256').update(clave).digest('hex').slice(0, 12) : ''
}

/**
 * ¿Ya se puede mandar este chat? Basta con que tenga workspace (en multi-tenant): el prospecto
 * entra a Royal Sales IA desde el primer contacto, aunque todavía no se sepa su nombre ni su
 * ciudad, y después se va completando en ESE mismo registro (externalId = 'wa:' + chat), sin
 * crear otro (registro progresivo).
 */
const destinoConocido = (chat) => Boolean(chat &&
  (!modoMultiTenant() || chat.workspaceId))

/** Origen real del prospecto (antes iba 'facebook' fijo para todos) */
export function origenUtm (chat) {
  if (chat.origen !== 'anuncio') return {}
  let host = ''
  try { host = chat.anuncioUrl ? new URL(chat.anuncioUrl).hostname.toLowerCase() : '' } catch {}
  const fuente = /(^|\.)instagram\.com$/.test(host) ? 'instagram'
    : /(^|\.)(facebook\.com|fb\.com|fb\.me|fb\.watch)$/.test(host) ? 'facebook'
      : 'meta'
  return { utmSource: fuente }
}

const corto = (v, n = 500) => String(v ?? '').slice(0, n)
const modalidadTexto = (c) => c.modalidad === 'meet' ? 'Google Meet' : 'Presencial'

const PAREJA = { si: 'Sí estará', no: 'No estará', sin_respuesta: 'No contestó' }

/** Respuestas que se ven en la ficha del prospecto en Royal Sales IA */
function respuestasDe (chat, zona) {
  const oferta = ofertaPorId(chat.oferta)
  const r = {
    canal: 'WhatsApp (Sofía)',
    ...(zona ? { zona: zona.nombre || zona.id, atiende: zona.atiende || '' } : {}),
    ...(chat.ciudad ? { ciudad: chat.ciudad } : {}),
    ...(chat.estadoUS ? { estado: nombreEstado(chat.estadoUS) } : {}),
    ...(chat.codigoPostal ? { codigo_postal: chat.codigoPostal } : {}),
    ...(chat.origen ? { origen: chat.origen } : {}),
    ...(oferta ? { promocion: oferta.nombre || oferta.id } : {}),
    ...(chat.avance ? { etapa_sofia: chat.avance } : {}),
    ...(chat.eleccionRegalo ? { eleccion_regalo: textoEleccion(chat.eleccionRegalo.opcion) } : {}),
    ...(chat.eleccionRegalo?.opcion === 'ruleta' ? { codigo_ruleta: codigoRuleta(telefonoRuleta(chat)) } : {}),
    ...(chat.regalo ? { regalo_obtenido: chat.regalo.nombre + (chat.regalo.codigo ? ` (${chat.regalo.codigo})` : '') } : {}),
    ...(chat.regalo?.origen === 'ruleta' ? { premio_ruleta: chat.regalo.nombre, codigo_premio_ruleta: chat.regalo.codigo || '' } : {}),
    ...(PAREJA[chat.pareja?.estado] ? { pareja_en_cita: PAREJA[chat.pareja.estado] } : {})
  }
  return Object.fromEntries(Object.entries(r).filter(([, v]) => v).map(([k, v]) => [k, corto(v)]))
}

function cuerpoLead (chat, zona, cita) {
  const telefono = String(chat.telefono || '').replace(/\D/g, '')
  return {
    name: corto(cita?.nombre || chat.nombreReal || chat.nombre || 'Prospecto WhatsApp', 120),
    phone: '+' + telefono,
    type: 'sales',
    form: 'whatsapp-bot',
    externalId: corto('wa:' + chat.id, 200),
    ...origenUtm(chat),
    utmMedium: 'whatsapp',
    ...(chat.anuncio ? { utmCampaign: corto(chat.anuncio, 200), adName: corto(chat.anuncio, 200) } : {}),
    ...(chat.anuncioId ? { adId: corto(chat.anuncioId, 200) } : {}),
    ...(chat.anuncioUrl && /^https?:\/\//.test(chat.anuncioUrl) ? { adUrl: corto(chat.anuncioUrl, 2000) } : {}),
    ...(chat.ciudad ? { city: corto(chat.ciudad, 80) } : {}),
    ...(chat.estadoUS ? { state: chat.estadoUS } : {}),
    ...(chat.codigoPostal ? { zip: corto(chat.codigoPostal, 16) } : {}),
    ...(chat.regalo ? { gift: corto(chat.regalo.nombre, 160) } : {}),
    answers: respuestasDe(chat, zona)
  }
}

/** Dirección para Royal Sales IA: completa (calle, ciudad, estado, ZIP) o nada */
function ubicacionDe (cita) {
  const zip = (String(cita.direccion || '').match(/\b\d{5}(?:-\d{4})?\b/) || [])[0] || cita.codigoPostal || ''
  if (cita.modalidad === 'meet' || !cita.direccion || !cita.ciudad || !cita.estadoUS || !zip) return undefined
  return { addressLine1: corto(cita.direccion, 200), city: corto(cita.ciudad, 80), state: cita.estadoUS, postalCode: zip }
}

/** Cita en el formato de la ruta de estados */
export function citaParaCrm (cita, citaTexto) {
  return {
    ref: cita.id,
    scheduledAt: cita.inicio,
    durationMinutes: Math.max(1, Math.round((Date.parse(cita.fin) - Date.parse(cita.inicio)) / 60000) || 40),
    mode: cita.modalidad === 'meet' ? 'video' : 'in_person',
    ...(ubicacionDe(cita) ? { location: ubicacionDe(cita) } : {}),
    notes: corto([
      `Agendada por Sofía (WhatsApp): ${citaTexto || cita.inicio}`,
      `Modalidad: ${modalidadTexto(cita)}${cita.meetEnlace ? ' — ' + cita.meetEnlace : ''}`,
      cita.direccion ? `Dirección: ${cita.direccion}` : '',
      `Atiende: ${FRASE_DISTRIBUIDOR}`, // regla de marca: sin nombres de distribuidor
      cita.notas ? `Notas: ${sinNombresDistribuidor(cita.notas, { nombresCliente: [cita.nombre] })}` : ''
    ].filter(Boolean).join('\n'), 1500)
  }
}

// ---------- Cola ----------

/** Pone al día los datos del prospecto (se manda el estado actual del chat al procesar) */
export function sincronizarProspecto (chatId) {
  const chat = obtenerChat(chatId)
  if (!destinoConocido(chat)) return
  if (colaCrm().some(i => i.chatId === chatId && i.tipo === 'lead' && !i.intentos)) return // ya va uno en camino
  encolarCrm({ tipo: 'lead', chatId, workspaceId: chat.workspaceId || '' })
}

/**
 * Cambio de estado del prospecto en Royal Sales IA.
 * @param {string} chatId
 * @param {'progress'|'appointment_scheduled'|'appointment_rescheduled'|'appointment_confirmed'|'appointment_cancelled'|'not_interested'} evento
 * @param {object} [datos] { appointment, previousRef, schedulePreference, interested }
 */
export function sincronizarEstado (chatId, evento, datos = {}) {
  const chat = obtenerChat(chatId)
  if (!destinoConocido(chat)) return
  // el prospectId guardado solo vale si es del MISMO workspace
  const enSuCuenta = chat.crm?.id && (!modoMultiTenant() || chat.crm.workspaceId === chat.workspaceId)
  if (!enSuCuenta && !colaCrm().some(i => i.chatId === chatId && i.tipo === 'lead')) encolarCrm({ tipo: 'lead', chatId, workspaceId: chat.workspaceId || '' })
  encolarCrm({ tipo: 'estado', chatId, evento, datos, workspaceId: chat.workspaceId || '' })
}

async function post (ruta, clave, cuerpo, { eventId, royalWorkspaceId } = {}) {
  const r = await fetch(urlBase() + ruta, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Integration-Key': clave,
      ...(eventId ? { 'Idempotency-Key': eventId } : {}),
      ...(royalWorkspaceId ? { 'X-Expected-Workspace': royalWorkspaceId } : {})
    },
    body: JSON.stringify(cuerpo),
    signal: AbortSignal.timeout(20000)
  })
  const j = await r.json().catch(() => ({}))
  return { status: r.status, ok: r.ok && j.success !== false, j }
}

/** Errores que no se arreglan reintentando (datos inválidos, clave mala o de otro workspace) */
const esPermanente = (status) => [400, 401, 403, 409, 422].includes(status)

/**
 * Manda un envío. Devuelve { ok } | { ok:false, status, error } | { fallido: motivo } (va directo
 * a fallidos, sin reintentos: es un problema de aislamiento o de configuración, no de red).
 */
async function enviarItem (item) {
  const chat = obtenerChat(item.chatId)
  if (!chat) return { ok: true, omitido: 'sin_chat' }
  if (!urlBase()) return { ok: true, omitido: 'crm_apagado' } // sin ROYAL_SALES_URL el CRM está apagado a propósito
  if (modoMultiTenant()) {
    if (!chat.workspaceId) return { fallido: 'chat_sin_workspace' }
    if (!item.workspaceId) return { fallido: 'envio_sin_workspace' }
    // el workspace del envío se copió al encolarlo; si el chat dice otro, algo lo alteró: no se manda
    if (item.workspaceId !== chat.workspaceId) return { fallido: 'workspace_no_coincide' }
    if (!workspacePorId(item.workspaceId)) return { fallido: 'workspace_desconocido' }
    // en ruteo estricto nada sale sin que Royal Sales IA pueda confirmar el workspace de la clave
    if (ruteoEstricto() && !workspacePorId(item.workspaceId).royalWorkspaceId) return { fallido: 'sin_royal_workspace_id' }
  }
  const clave = claveCrm(item.workspaceId)
  if (!clave) return { fallido: 'sin_clave_workspace' }
  if (String(chat.telefono || '').replace(/\D/g, '').length < 7) return { ok: true, omitido: 'sin_telefono' }
  const zona = zonaPorId(chat.zona)
  const opciones = { eventId: item.eventId, royalWorkspaceId: workspacePorId(item.workspaceId)?.royalWorkspaceId || '' }

  if (item.tipo === 'lead') {
    const r = await post('/api/website/leads', clave, cuerpoLead(chat, zona), opciones)
    if (r.ok) {
      crearOActualizarChat(chat.id, { crm: { workspaceId: item.workspaceId || '', zona: zona?.id || '', id: r.j.prospectId || r.j.leadId || chat.crm?.id || '', enviado: Date.now() } })
      return { ok: true, detalle: r.j.duplicate ? 'actualizado' : 'nuevo' }
    }
    return { ok: false, status: r.status, error: r.j.error || ('HTTP ' + r.status) }
  }

  const cuerpo = {
    externalId: 'wa:' + chat.id,
    ...(chat.crm?.id && (!modoMultiTenant() || chat.crm.workspaceId === item.workspaceId) ? { prospectId: chat.crm.id } : {}),
    eventId: item.eventId,
    occurredAt: item.ocurrioEn,
    event: item.evento,
    answers: respuestasDe(chat, zona),
    ...(chat.regalo ? { gift: corto(chat.regalo.nombre, 160) } : {}),
    ...(item.datos || {})
  }
  const r = await post('/api/website/leads/status', clave, cuerpo, opciones)
  if (r.ok) {
    const detalle = item.evento + (r.j.replayed ? ' (ya aplicado)' : r.j.ignored ? ` (ignorado: ${r.j.ignored})` : '')
    // la cita se canceló en Royal Sales IA (o ya estaba cancelada): el CRM no la revive; Tomás decide
    const aviso = r.j.ignored === 'appointment_cancelled' && !r.j.replayed
      ? `ℹ️ ${chat.nombreReal || chat.nombre || 'Un prospecto'} (${numeroBonito(chat.telefono || '')}) hizo "${item.evento}" sobre una cita que en Royal Sales IA está CANCELADA. No la reactivé; si hay que reagendar, hazlo a mano.`
      : ''
    return { ok: true, detalle, aviso }
  }
  return { ok: false, status: r.status, error: r.j.error || ('HTTP ' + r.status) }
}

let procesando = false
/**
 * Envía lo pendiente, en orden por chat (si algo de un chat falla, lo siguiente de ese chat espera).
 * @param {(texto:string)=>Promise<void>} [avisar] aviso a Tomás cuando algo se da por perdido
 */
export async function procesarColaCrm (avisar) {
  if (procesando) return
  procesando = true
  try {
    const bloqueados = new Set()
    for (const item of [...colaCrm()]) {
      if (bloqueados.has(item.chatId)) continue
      if (item.proximo > Date.now()) { bloqueados.add(item.chatId); continue }
      let r
      try { r = await enviarItem(item) } catch (e) { r = { ok: false, error: e.message } }
      if (r.ok) {
        quitarDeColaCrm(item.id)
        if (!r.omitido) console.log(`CRM ✓ ${item.tipo} ${item.evento || ''} ${idPrivado(item.chatId)} ${r.detalle || ''}`)
        if (r.aviso) await avisar?.(r.aviso).catch(() => {})
        continue
      }
      const chat = obtenerChat(item.chatId)
      const quien = `${chat?.nombreReal || chat?.nombre || ''} (${numeroBonito(chat?.telefono || '')})`
      if (r.fallido) {
        moverAFallidos(item, { motivo: r.fallido })
        console.error('CRM ✗ a fallidos', item.tipo, item.evento || '', idPrivado(item.chatId), r.fallido)
        await avisar?.(`⚠️ No mandé a ${quien} a Royal Sales IA (${nombreWorkspace(item.workspaceId)}): ${r.fallido}. Quedó en "Envíos fallidos" del panel para reintentarlo.`).catch(() => {})
        bloqueados.add(item.chatId)
        continue
      }
      // el prospecto no existe en Royal Sales IA (falló su alta o lo borraron): se vuelve a mandar
      // primero y este estado se reintenta enseguida después, sin esperar horas
      if (item.tipo === 'estado' && r.status === 404 && !item.reenviado) {
        crearOActualizarChat(item.chatId, { crm: null })
        actualizarEnColaCrm(item.id, { reenviado: true, ultimoError: r.error })
        if (!colaCrm().some(i => i.chatId === item.chatId && i.tipo === 'lead')) encolarCrmAlFrente({ tipo: 'lead', chatId: item.chatId, workspaceId: item.workspaceId || '' })
        bloqueados.add(item.chatId)
        continue
      }
      const intentos = item.intentos + 1
      if (esPermanente(r.status) || intentos > ESPERAS_MIN.length) {
        // con 401/403 se guarda la huella de la clave usada: si la cambian, se reintenta solo al arrancar
        const huella = [401, 403].includes(r.status) ? { huellaClave: huellaClave(item.workspaceId) } : {}
        moverAFallidos({ ...item, intentos, ...huella }, { motivo: esPermanente(r.status) ? 'rechazado' : 'sin_reintentos', status: r.status ?? null, error: r.error })
        console.error('CRM ✗ a fallidos', item.tipo, item.evento || '', idPrivado(item.chatId), r.status ?? '', r.error)
        await avisar?.(`⚠️ No pude actualizar a ${quien} en Royal Sales IA (${item.tipo === 'lead' ? 'datos del prospecto' : item.evento}): ${r.error}. Quedó en "Envíos fallidos" del panel.`).catch(() => {})
      } else {
        actualizarEnColaCrm(item.id, { intentos, proximo: Date.now() + ESPERAS_MIN[intentos - 1] * 60_000, ultimoError: r.error })
        console.error(`CRM reintento ${intentos} en ${ESPERAS_MIN[intentos - 1]} min`, item.tipo, idPrivado(item.chatId), r.error)
      }
      bloqueados.add(item.chatId)
    }
  } finally {
    procesando = false
  }
}
