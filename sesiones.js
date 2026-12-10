// Acceso al panel: usuarios, sesiones con caducidad, límite de intentos y permisos por workspace.
//
// Usuarios:
//  - Dueño: entra con PANEL_CLAVE (usuario vacío o "dueno"). Ve todo y es el único que puede
//    vincular/desvincular WhatsApp, encender/apagar el bot y ver la auditoría.
//  - Usuarios de workspace (opcional): variable PANEL_USUARIOS con JSON, por ejemplo
//      [{"usuario":"alpha","claveVariable":"PANEL_CLAVE_ALPHA","workspaces":["qa-alpha"]}]
//    La clave de cada uno vive en SU variable de Railway (nunca en GitHub). Solo ven y operan
//    los chats, citas y envíos fallidos de sus workspaces.
// Sesiones: token aleatorio en cookie; en el servidor solo se guarda su hash. Caducan
// (PANEL_SESION_HORAS, por defecto 168 = 7 días; máximo 720) y por inactividad (72 h).
// Cambiar la clave de un usuario cierra todas sus sesiones.
import crypto from 'node:crypto'
import { guardarSesion, obtenerSesion, tocarSesion, borrarSesion, limpiarSesiones } from './almacen.js'
import { workspacePorId } from './workspace.js'

const HORA = 3600_000
export const horasSesion = () => Math.min(720, Math.max(1, Number(process.env.PANEL_SESION_HORAS) || 168))
const INACTIVIDAD_MS = 72 * HORA
const VENTANA_INTENTOS_MS = 15 * 60_000
const MAX_FALLOS_IP = 5
const MAX_FALLOS_GLOBAL = 30
const CLAVE_MINIMA = 12

const sha = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest()
const shaHex = (s) => sha(s).toString('hex')
const iguales = (a, b) => crypto.timingSafeEqual(sha(a), sha(b))

/** Usuarios válidos ahora mismo (se leen en cada uso: un cambio de variables aplica al reiniciar) */
export function usuariosPanel () {
  const lista = []
  const claveDueno = (process.env.PANEL_CLAVE || '').trim()
  if (claveDueno) lista.push({ usuario: 'dueno', rol: 'dueno', workspaces: ['*'], clave: claveDueno })
  let extra = []
  try { extra = JSON.parse(process.env.PANEL_USUARIOS || '[]') } catch { extra = [] }
  for (const u of Array.isArray(extra) ? extra : []) {
    const usuario = String(u?.usuario || '').trim().toLowerCase()
    if (!/^[a-z0-9._-]{2,40}$/.test(usuario) || usuario === 'dueno') continue
    const clave = String(process.env[String(u?.claveVariable || '')] || '').trim()
    if (clave.length < CLAVE_MINIMA) continue // clave ausente o débil: el usuario queda desactivado
    const workspaces = (Array.isArray(u.workspaces) ? u.workspaces : []).map(String).filter(id => workspacePorId(id))
    if (!workspaces.length) continue
    if (lista.some(x => x.usuario === usuario)) continue
    lista.push({ usuario, rol: 'workspace', workspaces, clave })
  }
  return lista
}

/** Problemas de configuración de usuarios, para avisar al arrancar */
export function revisarUsuariosPanel () {
  const problemas = []
  if (!(process.env.PANEL_CLAVE || '').trim()) problemas.push('falta PANEL_CLAVE: el panel no deja entrar a nadie')
  else if ((process.env.PANEL_CLAVE || '').trim().length < CLAVE_MINIMA) problemas.push(`PANEL_CLAVE tiene menos de ${CLAVE_MINIMA} caracteres`)
  let extra = []
  try { extra = JSON.parse(process.env.PANEL_USUARIOS || '[]') } catch { problemas.push('PANEL_USUARIOS no es JSON válido') }
  const activos = new Set(usuariosPanel().map(u => u.usuario))
  for (const u of Array.isArray(extra) ? extra : []) {
    const nombre = String(u?.usuario || '').trim().toLowerCase()
    if (!activos.has(nombre)) problemas.push(`usuario del panel "${nombre || '?'}" desactivado (nombre, clave de ${CLAVE_MINIMA}+ caracteres o workspaces inválidos)`)
  }
  return problemas
}

const huella = (u) => shaHex('v1:' + u.usuario + ':' + u.clave)

/** Revisa usuario y clave sin filtrar por tiempo de respuesta si el usuario existe o no */
export function verificarCredencial (usuario, clave) {
  const nombre = String(usuario || '').trim().toLowerCase() || 'dueno'
  const u = usuariosPanel().find(x => x.usuario === nombre)
  const ok = iguales(String(clave || ''), u ? u.clave : 'x'.repeat(32) + crypto.randomBytes(8).toString('hex'))
  return u && ok ? u : null
}

// ---------- límite de intentos (en memoria: se reinicia con el proceso) ----------
const fallos = new Map() // ip -> [t…]
let fallosGlobales = []
const recientes = (lista, ahora) => lista.filter(t => ahora - t < VENTANA_INTENTOS_MS)

export function puedeIntentar (ip, ahora = Date.now()) {
  fallosGlobales = recientes(fallosGlobales, ahora)
  const deIp = recientes(fallos.get(ip) || [], ahora)
  fallos.set(ip, deIp)
  return deIp.length < MAX_FALLOS_IP && fallosGlobales.length < MAX_FALLOS_GLOBAL
}
export function registrarFallo (ip, ahora = Date.now()) {
  fallos.set(ip, [...recientes(fallos.get(ip) || [], ahora), ahora])
  fallosGlobales.push(ahora)
  if (fallos.size > 5000) for (const [k, v] of fallos) if (!recientes(v, ahora).length) fallos.delete(k)
}
export function limpiarFallos (ip) { fallos.delete(ip) }
export function _reiniciarIntentos () { fallos.clear(); fallosGlobales = [] }

// ---------- sesiones ----------
export function crearSesion (u, ahora = Date.now()) {
  const token = crypto.randomBytes(32).toString('base64url')
  guardarSesion(shaHex(token), {
    usuario: u.usuario,
    rol: u.rol,
    huella: huella(u),
    creada: ahora,
    ultimoUso: ahora,
    expira: ahora + horasSesion() * HORA
  })
  return token
}

/**
 * Sesión vigente para el token, con los permisos ACTUALES del usuario (si le quitaron un
 * workspace o le cambiaron la clave, se nota en la siguiente petición).
 */
export function leerSesion (token, ahora = Date.now()) {
  if (!token || typeof token !== 'string' || token.length > 200) return null
  const hash = shaHex(token)
  const s = obtenerSesion(hash)
  if (!s) return null
  const u = usuariosPanel().find(x => x.usuario === s.usuario)
  if (!u || s.expira <= ahora || ahora - s.ultimoUso > INACTIVIDAD_MS || s.huella !== huella(u)) {
    borrarSesion(hash)
    return null
  }
  if (ahora - s.ultimoUso > 60_000) tocarSesion(hash, ahora)
  return { usuario: u.usuario, rol: u.rol, workspaces: u.workspaces, expira: s.expira }
}

export function cerrarSesion (token) {
  if (token && typeof token === 'string') borrarSesion(shaHex(token))
}

/** Borra sesiones vencidas o de usuarios que ya no existen */
export function purgarSesiones (ahora = Date.now()) {
  const usuarios = usuariosPanel()
  return limpiarSesiones(s => {
    const u = usuarios.find(x => x.usuario === s.usuario)
    return Boolean(u && s.expira > ahora && ahora - s.ultimoUso <= INACTIVIDAD_MS && s.huella === huella(u))
  })
}

// ---------- permisos ----------
export const esDueno = (sesion) => sesion?.rol === 'dueno'

/** ¿Esta sesión puede ver/operar algo de este workspace? (sin workspace: solo el dueño) */
export function puedeVerWorkspace (sesion, workspaceId) {
  if (!sesion) return false
  if (esDueno(sesion)) return true
  return Boolean(workspaceId) && sesion.workspaces.includes(workspaceId)
}
