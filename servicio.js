// API de servicio (servidor a servidor) del módulo Chatbot: lectura (GET) y dos
// acciones sobre UN chat del workspace (POST /api/servicio/accion: retomar, eliminar).
//
// Royal Sales IA (Vercel) consulta estado/chats/citas del bot sin cookie de panel.
// La clave de servicio RESUELVE el workspace en el servidor (mismo patrón que
// X-Integration-Key en Royal Sales IA): la petición nunca dice qué workspace quiere,
// así que nadie puede apuntar a los chats de otra empresa cambiando un parámetro.
//
// Clave por workspace: variable `servicioClaveVariable` de ajustes (recomendada,
// p. ej. SERVICIO_CLAVE_QA_ALPHA); si no está definida se usa la misma clave de
// integración CRM del workspace (`crmClaveVariable`), que ya vive en Railway.
// Sin clave configurada para un workspace, ese workspace no es consultable (401).
import { timingSafeEqual } from 'node:crypto'

const texto = (v) => String(v ?? '').trim()

/** Comparación en tiempo constante; longitudes distintas = no coincide */
export function clavesIguales (a, b) {
  const ba = Buffer.from(texto(a), 'utf8')
  const bb = Buffer.from(texto(b), 'utf8')
  if (!ba.length || ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

/** Nombre de la variable con la clave de servicio de un workspace */
export function variableClaveServicio (workspace) {
  return texto(workspace?.servicioClaveVariable) || texto(workspace?.crmClaveVariable)
}

/**
 * Resuelve el workspace dueño de una clave de servicio, o null.
 * Recorre todos los workspaces sin salir temprano para no filtrar por tiempo
 * cuál clave estuvo "cerca". Claves repetidas entre workspaces: no resuelve
 * ninguno (configuración insegura, ver revisarConfiguracionWorkspaces).
 */
export function resolverWorkspacePorClaveServicio (clave, workspaces = [], env = process.env) {
  const buscada = texto(clave)
  if (!buscada) return null
  let encontrado = null
  let repetida = false
  for (const w of workspaces) {
    const variable = variableClaveServicio(w)
    const valor = variable ? texto(env[variable]) : ''
    if (valor && clavesIguales(buscada, valor)) {
      if (encontrado) repetida = true
      encontrado = w
    }
  }
  return repetida ? null : encontrado
}

/** Clave que trae la petición: X-Integration-Key o Authorization: Bearer */
export function claveDePeticion (req) {
  const cabecera = texto(req?.headers?.['x-integration-key'])
  if (cabecera) return cabecera
  const auth = texto(req?.headers?.authorization)
  return /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : ''
}

/**
 * ¿Este workspace puede ver el QR de vinculación de ESTE servicio?
 * Cada servicio bot tiene UNA sesión de WhatsApp (un número). El QR da acceso
 * total a ese número, así que solo lo ve el workspace dueño del número,
 * declarado en ajustes como `vinculacionWorkspaceId` (id interno del bot) o
 * en la variable QR_WORKSPACE_ID. Sin declaración = nadie (falla cerrado):
 * en un servicio compartido, la clave de otro workspace nunca abre el QR.
 */
export function puedeVerVinculacion (workspace, env = process.env, ajustes = {}) {
  const dueno = texto(env.QR_WORKSPACE_ID) || texto(ajustes?.vinculacionWorkspaceId)
  return Boolean(dueno) && texto(workspace?.id) === dueno
}

/**
 * Respuesta de vinculación para Royal (servidor a servidor).
 * Conectado: nunca QR ni código. Sin conectar: QR actual (data URL que ya
 * genera whatsapp.js en estadoWA.qrImagen, rota solo) y código alternativo.
 * Sin permiso: solo estado, sin QR.
 */
export function respuestaVinculacion (estadoWA = {}, permitido = false) {
  const conectado = Boolean(estadoWA.conectado)
  return {
    conectado,
    numeroUltimos4: conectado && estadoWA.numero ? String(estadoWA.numero).slice(-4) : '',
    desde: conectado ? (estadoWA.desde ?? null) : null,
    qr: !conectado && permitido ? texto(estadoWA.qrImagen) : '',
    codigo: !conectado && permitido ? texto(estadoWA.codigoVinculacion) : '',
    consultadoEn: new Date().toISOString()
  }
}

/** Estados en los que Sofía está callada esperando a una persona: se pueden retomar */
export const ESTADOS_RETOMABLES = ['pausado', 'humano']
export const ACCIONES_SERVICIO = ['retomar', 'eliminar']

/**
 * Decide si una acción de servicio puede ejecutarse sobre un chat. Puro: el
 * panel ejecuta solo si devuelve { ok: true }.
 *  - El chat debe ser del workspace de la clave; si no, "no existe" (404),
 *    igual que en la lectura: no se confirma que exista un chat ajeno.
 *  - retomar: solo chats pausados (una persona lo tomó) o pasados a humano.
 *  - eliminar: nunca mientras Sofía está contestando ese chat, ni si tiene una
 *    cita agendada por venir (borrarlo dejaría la cita sin su conversación ni
 *    sus recordatorios).
 */
export function validarAccionServicio ({ accion, chat, workspaceId, ocupado = false, citas = [], ahora = Date.now() }) {
  if (!ACCIONES_SERVICIO.includes(accion)) return { ok: false, status: 400, error: 'accion_invalida' }
  if (!chat || !workspaceId || chat.workspaceId !== workspaceId) return { ok: false, status: 404, error: 'no_encontrado' }
  if (accion === 'retomar') {
    const estado = chat.estado === 'conocido' && chat.pideInfo ? 'pide_info' : chat.estado
    if (!ESTADOS_RETOMABLES.includes(estado)) return { ok: false, status: 409, error: 'no_esta_pausado' }
    return { ok: true }
  }
  if (ocupado) return { ok: false, status: 409, error: 'sofia_contestando' }
  const citaPendiente = citas.some(c => c.chatId === chat.id && c.estado === 'agendada' && Date.parse(c.fin || c.inicio) > ahora)
  if (citaPendiente) return { ok: false, status: 409, error: 'tiene_cita_agendada' }
  return { ok: true }
}

/** Quién pidió la acción en Royal Sales IA, para la auditoría (texto corto, sin datos sensibles) */
export function actorRoyal (valor) {
  const limpio = texto(valor).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)
  return 'royal:' + (limpio || 'desconocido')
}
