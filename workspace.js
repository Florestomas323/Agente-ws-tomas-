// Identidad de workspace (cuenta de Royal Sales IA) de cada conversación.
//
// Regla central: el workspace de un chat se fija UNA sola vez, al crearse, desde una fuente
// confiable, y nunca cambia después. Ni la zona geográfica, ni lo que escribe el cliente, ni lo
// que decide la IA pueden moverlo. Fuentes confiables, en este orden:
//   1. ajustes.anunciosPorWorkspace[idDelAnuncio]   (mapa explícito del dueño)
//   2. las palabrasAnuncio de una zona, buscadas SOLO en los datos del anuncio que llegan de Meta
//      (título, cuerpo, enlace), nunca en el mensaje del cliente
//   3. ajustes.workspacePorDefecto (o crmClaveVariableSinZona en la configuración antigua)
//
// Configuración nueva (recomendada):
//   "workspaces": [{ "id": "qa-alpha", "nombre": "Royal QA Alpha",
//                    "royalWorkspaceId": "<id del workspace en Firestore>",
//                    "crmClaveVariable": "CRM_CLAVE_QA_ALPHA" }, …]
//   "zonas": [{ …, "workspace": "qa-alpha" }]
//   "workspacePorDefecto": "qa-alpha"
// Configuración antigua (sin "workspaces"): cada crmClaveVariable distinta de las zonas es un
// workspace; crmClaveVariableSinZona es el de por defecto. Sigue funcionando, pero sin
// royalWorkspaceId no se puede pedir a Royal Sales IA que confirme el workspace de la clave.
import { ajustes } from './config.js'
import { listaZonas, zonaDesdeAnuncio } from './zonas.js'

const texto = (v) => String(v ?? '').trim()

/** Lista de workspaces configurados (nueva o derivada de la configuración antigua) */
export function listaWorkspaces () {
  if (Array.isArray(ajustes.workspaces)) {
    return ajustes.workspaces
      .filter(w => w && texto(w.id))
      .map(w => ({
        id: texto(w.id),
        nombre: texto(w.nombre) || texto(w.id),
        royalWorkspaceId: texto(w.royalWorkspaceId),
        crmClaveVariable: texto(w.crmClaveVariable)
      }))
  }
  // configuración antigua: un workspace por cada variable de clave distinta
  const variables = new Set()
  for (const z of listaZonas()) if (texto(z.crmClaveVariable)) variables.add(texto(z.crmClaveVariable))
  if (texto(ajustes.crmClaveVariableSinZona)) variables.add(texto(ajustes.crmClaveVariableSinZona))
  return [...variables].map(v => ({ id: v, nombre: v, royalWorkspaceId: '', crmClaveVariable: v }))
}

export const workspacePorId = (id) => listaWorkspaces().find(w => w.id === id) || null

/**
 * Multi-tenant = hay zonas o más de un workspace. En ese modo NO existe clave general:
 * cada workspace usa solo su propia clave.
 */
export function modoMultiTenant () {
  return listaZonas().length > 0 || listaWorkspaces().length > 1
}

/** Workspace al que pertenece una zona */
export function workspaceDeZona (zona) {
  if (!zona) return ''
  if (Array.isArray(ajustes.workspaces)) return texto(zona.workspace)
  return texto(zona.crmClaveVariable)
}

export function workspacePorDefecto () {
  const id = Array.isArray(ajustes.workspaces) ? texto(ajustes.workspacePorDefecto) : texto(ajustes.crmClaveVariableSinZona)
  return workspacePorId(id) ? id : ''
}

/** ¿La zona pertenece al workspace del chat? (sin multi-tenant, todas valen) */
export function zonaDelWorkspace (zona, workspaceId) {
  if (!zona) return false
  if (!modoMultiTenant()) return true
  return Boolean(workspaceId) && workspaceDeZona(zona) === workspaceId
}

/** Zonas que puede usar un chat de este workspace */
export function zonasDelWorkspace (workspaceId) {
  return listaZonas().filter(z => zonaDelWorkspace(z, workspaceId))
}

/**
 * Workspace inicial de un chat nuevo. SOLO mira datos del anuncio (que vienen de Meta) y la
 * configuración del dueño. El primer mensaje del cliente no se pasa a esta función a propósito.
 * @param {{esAnuncio?: boolean, id?: string, titulo?: string, url?: string, texto?: string}} anuncio
 * @returns {{workspaceId: string, fuente: string}}
 */
export function resolverWorkspaceInicial (anuncio = {}) {
  const mapa = ajustes.anunciosPorWorkspace && typeof ajustes.anunciosPorWorkspace === 'object' ? ajustes.anunciosPorWorkspace : {}
  if (anuncio.esAnuncio && anuncio.id && workspacePorId(texto(mapa[anuncio.id]))) {
    return { workspaceId: texto(mapa[anuncio.id]), fuente: 'anuncio_id' }
  }
  if (anuncio.esAnuncio) {
    const z = zonaDesdeAnuncio(anuncio.texto || '')
    const ws = workspaceDeZona(z)
    if (z && workspacePorId(ws)) return { workspaceId: ws, fuente: 'anuncio_zona:' + z.id }
  }
  const defecto = workspacePorDefecto()
  if (defecto) return { workspaceId: defecto, fuente: 'defecto' }
  if (!modoMultiTenant()) return { workspaceId: '', fuente: 'unico' }
  return { workspaceId: '', fuente: 'sin_resolver' }
}

/**
 * Clave de integración del workspace. En multi-tenant nunca cae a CRM_CLAVE: si falta la clave
 * del workspace, no hay clave (y el envío va a la cola de fallidos, no a otra empresa).
 */
export function claveDeWorkspace (workspaceId) {
  if (!modoMultiTenant()) return texto(process.env.CRM_CLAVE)
  const w = workspacePorId(workspaceId)
  if (!w || !w.crmClaveVariable) return ''
  return texto(process.env[w.crmClaveVariable])
}

/** Revisión de configuración al arrancar: problemas que pondrían en riesgo el aislamiento */
export function revisarConfiguracionWorkspaces () {
  const problemas = []
  if (!modoMultiTenant()) return problemas
  const ws = listaWorkspaces()
  const ids = new Set(ws.map(w => w.id))
  const variables = new Map()
  for (const w of ws) {
    if (!w.crmClaveVariable) problemas.push(`workspace "${w.id}" sin crmClaveVariable`)
    else if (variables.has(w.crmClaveVariable)) problemas.push(`"${w.id}" y "${variables.get(w.crmClaveVariable)}" usan la misma variable de clave`)
    else variables.set(w.crmClaveVariable, w.id)
    if (Array.isArray(ajustes.workspaces) && !w.royalWorkspaceId) problemas.push(`workspace "${w.id}" sin royalWorkspaceId (Royal Sales IA no podrá confirmar la clave)`)
  }
  const claves = new Map()
  for (const w of ws) {
    const k = claveDeWorkspace(w.id)
    if (!k) continue
    if (claves.has(k)) problemas.push(`"${w.id}" y "${claves.get(k)}" tienen la MISMA clave de integración`)
    else claves.set(k, w.id)
  }
  for (const z of listaZonas()) {
    const w = workspaceDeZona(z)
    if (!w || !ids.has(w)) problemas.push(`zona "${z.id}" sin workspace válido`)
  }
  if (Array.isArray(ajustes.workspaces) && ajustes.workspacePorDefecto && !ids.has(texto(ajustes.workspacePorDefecto))) {
    problemas.push(`workspacePorDefecto "${ajustes.workspacePorDefecto}" no existe`)
  }
  if (process.env.CRM_CLAVE) problemas.push('CRM_CLAVE está definida pero se ignora en modo multi-tenant')
  return problemas
}

/**
 * Workspace de un chat guardado ANTES de esta versión (migración única al arrancar). Se respeta
 * dónde ya vive el prospecto en Royal Sales IA; si nunca se mandó, donde lo habría mandado la
 * versión anterior; los chats "conocidos" quedan sin workspace hasta que se activen.
 */
export function resolverWorkspaceMigracion (chat) {
  const zonaDe = (id) => listaZonas().find(z => z.id === id) || null
  if (chat.crm) {
    const ws = chat.crm.zona ? workspaceDeZona(zonaDe(chat.crm.zona)) : workspacePorDefecto()
    if (workspacePorId(ws)) return { workspaceId: ws, fuente: 'migracion:crm' }
  }
  if (!['prospecto', 'pausado', 'humano'].includes(chat.estado)) return null
  const ws = chat.zona ? workspaceDeZona(zonaDe(chat.zona)) : workspacePorDefecto()
  if (workspacePorId(ws)) return { workspaceId: ws, fuente: chat.zona ? 'migracion:zona' : 'migracion:defecto' }
  return null
}

/** Nombre legible (para avisos y panel) */
export const nombreWorkspace = (id) => workspacePorId(id)?.nombre || id || 'sin workspace'

