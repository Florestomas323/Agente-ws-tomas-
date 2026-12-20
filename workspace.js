// Identidad de workspace (cuenta de Royal Sales IA) de cada conversación.
//
// Regla central: el workspace de un chat se fija UNA sola vez, al crearse, desde una fuente
// confiable, y nunca cambia después. Ni la zona geográfica, ni lo que escribe el cliente, ni lo
// que decide la IA pueden moverlo. Fuentes confiables, en este orden:
//   1. ajustes.anunciosPorWorkspace[idDelAnuncio]   (mapa explícito del dueño)
//   1b. la cuenta publicitaria del anuncio (ajustes.cuentasMeta, por el sufijo del id)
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
import { listaZonas, zonaDesdeAnuncio, zonaDesdeUbicacion } from './zonas.js'

const texto = (v) => String(v ?? '').trim()

/**
 * STRICT_TENANT_ROUTING=true (obligatorio en QA): siempre multi-tenant, nunca CRM_CLAVE, y cada
 * envío exige un royalWorkspaceId real para que Royal Sales IA confirme el workspace de la clave.
 */
export const ruteoEstricto = () => String(process.env.STRICT_TENANT_ROUTING || '').trim().toLowerCase() === 'true'

/** Un royalWorkspaceId sin llenar (marcador de ajustes.qa.json) cuenta como vacío */
const idReal = (v) => (/^REEMPLAZAR/i.test(texto(v)) ? '' : texto(v))

/** Lista de workspaces configurados (nueva o derivada de la configuración antigua) */
export function listaWorkspaces () {
  if (Array.isArray(ajustes.workspaces)) {
    return ajustes.workspaces
      .filter(w => w && texto(w.id))
      .map(w => ({
        id: texto(w.id),
        nombre: texto(w.nombre) || texto(w.id),
        royalWorkspaceId: idReal(w.royalWorkspaceId),
        crmClaveVariable: texto(w.crmClaveVariable),
        servicioClaveVariable: texto(w.servicioClaveVariable)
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
  return ruteoEstricto() || listaZonas().length > 0 || listaWorkspaces().length > 1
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
 * Cuentas publicitarias de Meta → workspace (ajustes.cuentasMeta). Cada entrada:
 *   { "cuenta": "<id de la cuenta>", "workspace": "<id del workspace>", "sufijoId": "<últimos dígitos>" }
 * El referral de WhatsApp (clic a WhatsApp) trae solo el id del anuncio, nunca la cuenta ni la
 * campaña. Los ids que Meta da a los objetos de una misma cuenta terminan en los mismos dígitos
 * (visto en todos los anuncios y campañas de las cuentas Impact y APC, 2026-12-20): ese sufijo es
 * el respaldo para un anuncio NUEVO que todavía no está en anunciosPorWorkspace. Un sufijo que
 * coincide con dos cuentas no decide nada.
 */
export function listaCuentasMeta () {
  if (!Array.isArray(ajustes.cuentasMeta)) return []
  return ajustes.cuentasMeta
    .filter(c => c && texto(c.workspace))
    .map(c => ({ cuenta: texto(c.cuenta), workspace: texto(c.workspace), sufijoId: texto(c.sufijoId).replace(/\D/g, '') }))
}

/**
 * Workspace del anuncio por su id: 1) anunciosPorWorkspace (lista explícita, la más fuerte);
 * 2) la cuenta publicitaria a la que pertenece (cuentasMeta). null si no se sabe.
 * @returns {{workspaceId: string, fuente: string} | null}
 */
export function workspaceDeAnuncioId (anuncioId) {
  const id = texto(anuncioId)
  if (!/^\d{6,}$/.test(id)) return null
  const mapa = ajustes.anunciosPorWorkspace && typeof ajustes.anunciosPorWorkspace === 'object' ? ajustes.anunciosPorWorkspace : {}
  if (Object.hasOwn(mapa, id) && workspacePorId(texto(mapa[id]))) return { workspaceId: texto(mapa[id]), fuente: 'anuncio_id' }
  const candidatas = listaCuentasMeta().filter(c => c.sufijoId.length >= 3 && id.endsWith(c.sufijoId) && workspacePorId(c.workspace))
  const workspaces = new Set(candidatas.map(c => c.workspace))
  if (workspaces.size === 1) return { workspaceId: candidatas[0].workspace, fuente: 'anuncio_cuenta:' + candidatas[0].cuenta }
  return null
}

/** Fuentes que solo fueron una suposición (no el anuncio ni el dueño): se pueden corregir por la cuenta del anuncio */
const FUENTE_DEBIL = /^(defecto|sin_resolver|unico|anuncio_zona:.*|migracion:defecto|migracion:zona)?$/

/**
 * Corrección por la cuenta del anuncio (encargo de Tomas 2026-12-20): un chat que vino de un
 * anuncio cuya cuenta es de OTRO workspace, y cuyo workspace solo salió por defecto o por las
 * palabras del anuncio, pertenece al workspace de esa cuenta. Nunca corrige lo que fijó el mapa
 * explícito, el dueño o una corrección anterior, ni chats sin anuncio.
 * @returns {{workspaceId: string, fuente: string, zona: string|null} | null}
 */
export function correccionPorCuenta (chat) {
  if (!chat?.workspaceId || !chat.anuncioId) return null
  if (!FUENTE_DEBIL.test(texto(chat.workspaceFuente))) return null
  const r = workspaceDeAnuncioId(chat.anuncioId)
  if (!r || r.workspaceId === chat.workspaceId) return null
  // la zona del chat solo se conserva si es del workspace nuevo; si no, se busca por su ubicación
  const zonaActual = listaZonas().find(z => z.id === chat.zona) || null
  let zona = zonaActual && workspaceDeZona(zonaActual) === r.workspaceId ? zonaActual.id : null
  if (!zona) {
    const porUbicacion = zonaDesdeUbicacion(chat.ciudad || '', chat.estadoUS || '')
    if (porUbicacion && workspaceDeZona(porUbicacion) === r.workspaceId) zona = porUbicacion.id
  }
  return { workspaceId: r.workspaceId, fuente: 'correccion:' + r.fuente, zona }
}

/**
 * Workspace inicial de un chat nuevo. SOLO mira datos del anuncio (que vienen de Meta) y la
 * configuración del dueño. El primer mensaje del cliente no se pasa a esta función a propósito.
 * @param {{esAnuncio?: boolean, id?: string, titulo?: string, url?: string, texto?: string}} anuncio
 * @returns {{workspaceId: string, fuente: string}}
 */
export function resolverWorkspaceInicial (anuncio = {}) {
  const porCuenta = anuncio.esAnuncio ? workspaceDeAnuncioId(anuncio.id) : null
  if (porCuenta) return porCuenta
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
    if ((Array.isArray(ajustes.workspaces) || ruteoEstricto()) && !w.royalWorkspaceId) problemas.push(`workspace "${w.id}" sin royalWorkspaceId (Royal Sales IA no podrá confirmar la clave${ruteoEstricto() ? '; con STRICT_TENANT_ROUTING sus envíos van a fallidos' : ''})`)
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
  for (const c of listaCuentasMeta()) {
    if (!ids.has(c.workspace)) problemas.push(`cuenta Meta "${c.cuenta}" apunta a un workspace que no existe ("${c.workspace}")`)
    if (c.sufijoId.length < 3) problemas.push(`cuenta Meta "${c.cuenta}" sin sufijoId válido (mínimo 3 dígitos)`)
  }
  const mapa = ajustes.anunciosPorWorkspace && typeof ajustes.anunciosPorWorkspace === 'object' ? ajustes.anunciosPorWorkspace : {}
  for (const [anuncio, w] of Object.entries(mapa)) {
    if (anuncio.startsWith('_')) continue
    if (!ids.has(texto(w))) problemas.push(`anuncio ${anuncio} apunta a un workspace que no existe ("${w}")`)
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

/**
 * Barrera entre QA y producción. Devuelve errores FATALES (el proceso no arranca) y avisos.
 *  - APP_ENV=qa exige ajustes con "entorno": "qa", STRICT_TENANT_ROUTING=true y claves cuyo
 *    nombre de variable diga QA (nunca CRM_CLAVE_IMPACT, CRM_CLAVE_APC…).
 *  - Fuera de QA, unos ajustes marcados "entorno": "qa" no se cargan (evita QA en producción).
 */
export function revisarEntorno () {
  const fatales = []
  const avisos = []
  const appEnv = texto(process.env.APP_ENV).toLowerCase()
  const entornoAjustes = texto(ajustes.entorno).toLowerCase()
  if (appEnv === 'qa') {
    if (entornoAjustes !== 'qa') fatales.push('APP_ENV=qa pero los ajustes no dicen "entorno": "qa" (¿AJUSTES_ARCHIVO=ajustes.qa.json?)')
    if (!ruteoEstricto()) fatales.push('APP_ENV=qa exige STRICT_TENANT_ROUTING=true')
    if (!Array.isArray(ajustes.workspaces) || !ajustes.workspaces.length) fatales.push('APP_ENV=qa exige "workspaces" en los ajustes')
    for (const w of listaWorkspaces()) {
      if (!/QA/i.test(w.crmClaveVariable)) fatales.push(`workspace "${w.id}" usa la variable ${w.crmClaveVariable || '(vacía)'}: en QA solo se permiten variables con "QA" en el nombre`)
    }
    if (texto(process.env.CRM_CLAVE)) fatales.push('APP_ENV=qa: borra CRM_CLAVE (clave general) de este servicio')
    // vincular el número de producción a QA pondría a dos bots a contestar a los mismos clientes
    const numero = texto(process.env.NUMERO_WHATSAPP).replace(/\D/g, '')
    const prohibidos = (Array.isArray(ajustes.numerosProduccion) ? ajustes.numerosProduccion : []).map(n => String(n).replace(/\D/g, ''))
    if (!numero) fatales.push('APP_ENV=qa exige NUMERO_WHATSAPP (un número de prueba)')
    else if (prohibidos.includes(numero)) fatales.push('NUMERO_WHATSAPP es el número de PRODUCCIÓN: QA necesita un número de prueba')
    else if (numero === texto(ajustes.numeroDuenoAutorizadoQA).replace(/\D/g, '')) {
      // decisión del dueño (2026-12-10): su número no está en producción y se usa en QA
      avisos.push(`QA vinculado al número de producción del dueño (+${numero}) por decisión del dueño del 2026-12-10. ` +
        'Cada cliente entra al workspace que diga ajustes.qa.json (por defecto ' + (texto(ajustes.workspacePorDefecto) || '?') + '). Si producción vuelve a este número, ' +
        'ponlo otra vez en numerosProduccion de ajustes.qa.json.')
    }
    if (texto(process.env.CALENDARIO_URL)) avisos.push('CALENDARIO_URL está definida: asegúrate de que sea un calendario de prueba, no el de producción')
    const url = texto(process.env.ROYAL_SALES_URL)
    let host = ''
    try { host = new URL(url).hostname } catch {}
    if (!host) avisos.push('ROYAL_SALES_URL vacía o inválida: el CRM queda apagado')
    else if (/^(www\.|app\.)?royalsalesia\.com$|^royal-sales-ia\.vercel\.app$/.test(host)) avisos.push(`ROYAL_SALES_URL apunta a producción (${host}): ahí todavía no están las protecciones de servidor de la Fase 1; usa la URL de vista previa de la rama dev`)
    if (url && !url.startsWith('https://')) fatales.push('ROYAL_SALES_URL debe ser https://')
  } else if (entornoAjustes === 'qa') {
    fatales.push(`los ajustes son de QA ("entorno": "qa") pero APP_ENV es "${appEnv || 'sin definir'}": este servicio no arranca con ajustes de QA`)
  }
  return { entorno: appEnv || 'produccion', fatales, avisos }
}

/** Nombre legible (para avisos y panel) */
export const nombreWorkspace = (id) => workspacePorId(id)?.nombre || id || 'sin workspace'

