// API de servicio (servidor a servidor) — Fase 1 solo lectura del módulo Chatbot.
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
