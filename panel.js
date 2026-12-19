// App web del agente: se instala en la pantalla de inicio del iPhone/iPad.
// Sirve la app (app.html), su ícono/manifiesto y una pequeña API JSON.
// Acceso: sesiones con caducidad y permisos por workspace (ver sesiones.js). El dueño ve todo;
// un usuario de workspace solo ve y opera lo de sus workspaces.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DateTime } from 'luxon'
import { config, ajustes } from './config.js'
import { estadoWA, desvincular, enviarComoTomas, contestarAhora, tomarChat, retomarChat, eliminarChat, chatOcupado } from './whatsapp.js'
import {
  listarChats, listarCitas, obtenerChat, crearOActualizarChat, botActivo, cambiarBotActivo,
  listarFallidos, fallidoPorId, reintentarFallido, descartarFallido, registrarAuditoria, listarAuditoria
} from './almacen.js'
import {
  verificarCredencial, crearSesion, leerSesion, cerrarSesion, puedeIntentar, registrarFallo, limpiarFallos,
  esDueno, puedeVerWorkspace, horasSesion
} from './sesiones.js'
import { nombreWorkspace, listaWorkspaces } from './workspace.js'
import { resolverWorkspacePorClaveServicio, claveDePeticion, puedeVerVinculacion, respuestaVinculacion, validarAccionServicio, actorRoyal } from './servicio.js'
import { procesarColaCrm } from './crm.js'
import { textoEleccion } from './ruleta.js'
import { ICONO_180, ICONO_192, ICONO_512 } from './icono.js'
import { listaZonas, zonaPorId, nombreEstado, ofertaPorId } from './zonas.js'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const APP_HTML = fs.readFileSync(path.join(aqui, 'app.html'), 'utf8')
const zona = () => ajustes.zonaHoraria || 'America/Chicago'
const COOKIE = 'rc_sesion'
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

const MANIFIESTO = JSON.stringify({
  name: 'Royal Cita IA',
  short_name: 'Royal Cita',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#F9FAFC',
  theme_color: '#060A13',
  lang: 'es',
  icons: [
    { src: '/icono-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icono-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
  ]
})

function leerCookies (req) {
  const out = {}
  for (const parte of (req.headers.cookie || '').split(';')) {
    const i = parte.indexOf('=')
    if (i > 0) out[parte.slice(0, i).trim()] = parte.slice(i + 1).trim()
  }
  return out
}
const tokenDe = (req) => leerCookies(req)[COOKIE] || ''

/** Sesión vigente de la petición, o null */
function sesionDe (req) { return leerSesion(tokenDe(req)) }

/** IP del cliente (Railway pone la real al principio de X-Forwarded-For) */
const ipDe = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '?'

/**
 * Hosts propios del panel. Detrás del proxy de Railway, el Host que ve Node puede no ser el
 * dominio público, así que también cuentan X-Forwarded-Host, RAILWAY_PUBLIC_DOMAIN (Railway la
 * pone sola) y PANEL_ORIGEN (opcional, p. ej. https://royal-cita-ia-qa-production.up.railway.app).
 */
function hostsPropios (req) {
  const hosts = [req.headers.host, req.headers['x-forwarded-host'], process.env.RAILWAY_PUBLIC_DOMAIN]
  try { if (process.env.PANEL_ORIGEN) hosts.push(new URL(process.env.PANEL_ORIGEN).host) } catch {}
  return hosts.filter(Boolean).map(h => String(h).split(',')[0].trim().toLowerCase())
}

/**
 * Protección CSRF para POST: el cuerpo de la API debe ser JSON (un formulario de otro sitio no
 * puede mandarlo sin preflight) y, si el navegador manda Origin, debe ser este mismo sitio.
 *  - Se compara el HOST (Railway termina TLS: Node ve http aunque el navegador use https). Si el
 *    proxy dice el esquema (X-Forwarded-Proto), el del Origin tiene que coincidir.
 *  - Origin "null": algunos navegadores lo mandan en POST del mismo sitio. Solo se acepta si el
 *    navegador además confirma Sec-Fetch-Site: same-origin (una página ajena no puede fingirlo);
 *    un iframe aislado o un sitio ajeno con Origin null sigue rechazado.
 *  - Sin Origin (clientes que no son navegador): como antes, se acepta.
 */
function mismoOrigen (req) {
  const origen = String(req.headers.origin || '').trim()
  if (!origen) return true
  if (origen === 'null') return String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'same-origin'
  let url
  try { url = new URL(origen) } catch { return false }
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase()
  if (proto && url.protocol !== proto + ':') return false
  return hostsPropios(req).includes(url.host.toLowerCase())
}

const SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // same-origin (no no-referrer): con no-referrer los navegadores mandan Origin: null en los POST
  // y el inicio de sesión se rechazaba. same-origin sigue sin mandar nada a otros sitios.
  'Referrer-Policy': 'same-origin',
  'Strict-Transport-Security': 'max-age=31536000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
}

/** ¿La sesión puede ver este chat? Por su workspace (fijado e inmutable). Sin workspace: solo el dueño. */
const veChat = (sesion, c) => Boolean(c) && puedeVerWorkspace(sesion, c.workspaceId)
/** Citas: por el workspace guardado en la cita o, si es vieja, el de su chat */
const veCita = (sesion, cita) => puedeVerWorkspace(sesion, cita.workspaceId || obtenerChat(cita.chatId)?.workspaceId)

function leerCuerpo (req) {
  return new Promise((resolve) => {
    let b = ''
    req.on('data', d => { b += d; if (b.length > 1e5) req.destroy() })
    req.on('end', () => {
      const tipo = req.headers['content-type'] || ''
      if (tipo.includes('application/json')) { try { return resolve(JSON.parse(b || '{}')) } catch { return resolve({}) } }
      resolve(Object.fromEntries(new URLSearchParams(b)))
    })
  })
}

// ---------- datos para la app ----------

function resumenChat (c) {
  const ult = c.historial[c.historial.length - 1]
  return {
    id: c.id,
    nombre: c.nombre || '',
    telefono: c.telefono || '',
    estado: c.estado === 'conocido' && c.pideInfo ? 'pide_info' : c.estado,
    origen: c.origen || '',
    anuncio: c.anuncio || '',
    zona: c.zona || '',
    zonaNombre: zonaPorId(c.zona)?.nombre || '',
    workspace: c.workspaceId || '',
    workspaceNombre: c.workspaceId ? nombreWorkspace(c.workspaceId) : '',
    lugar: [c.ciudad, c.estadoUS ? nombreEstado(c.estadoUS) : '', c.codigoPostal].filter(Boolean).join(', '),
    crm: c.crm ? true : false,
    avance: c.avance || '',
    oferta: ofertaPorId(c.oferta)?.nombre || '',
    regalo: c.regalo
      ? (c.regalo.origen === 'ruleta' ? 'Ruleta: ' : '') + c.regalo.nombre + (c.regalo.codigo ? ' (' + c.regalo.codigo + ')' : '') + (c.regalo.duplicado ? ' ⚠️ código repetido' : '') + (c.regalo.codigoNoCoincide ? ' ⚠️ código de otro número' : '')
      : (c.eleccionRegalo ? textoEleccion(c.eleccionRegalo.opcion) : ''),
    noInteresado: Boolean(c.noInteresado),
    seguimientos: c.seguimiento?.n || 0,
    resumen: c.resumen?.texto || '',
    pausadoHasta: c.pausadoHasta || null,
    actualizado: c.actualizado || 0,
    ultimo: ult ? { rol: ult.rol, texto: ult.texto.slice(0, 160), t: ult.t } : null
  }
}

/** Chats que se muestran en la app: los del bot y los que ya tenías pero pidieron información */
const visible = (c) => c.estado !== 'conocido' || Boolean(c.pideInfo)

function datosEstado (sesion) {
  const dueno = esDueno(sesion)
  const chats = listarChats().filter(visible).filter(c => veChat(sesion, c))
  const espera = (c) => c.estado === 'humano' || (c.estado === 'conocido' && c.pideInfo)
  const inicioHoy = DateTime.now().setZone(zona()).startOf('day').toMillis()
  const inicioSemana = DateTime.now().setZone(zona()).startOf('week').toMillis()
  const ahoraMs = Date.now()
  const citas = listarCitas().filter(c => c.estado === 'agendada').filter(c => veCita(sesion, c))
  return {
    // el código y el QR de vinculación dan acceso a TU WhatsApp: solo los ve el dueño
    wa: dueno
      ? {
          conectado: estadoWA.conectado,
          numero: estadoWA.numero,
          desde: estadoWA.desde,
          codigo: estadoWA.conectado ? '' : estadoWA.codigoVinculacion,
          qr: estadoWA.conectado ? '' : estadoWA.qrImagen,
          error: estadoWA.conectado ? '' : estadoWA.ultimoError
        }
      : { conectado: estadoWA.conectado, numero: '', desde: null, codigo: '', qr: '', error: '' },
    permisos: { dueno, usuario: sesion.usuario, workspaces: dueno ? ['*'] : sesion.workspaces },
    fallidos: listarFallidos().filter(f => puedeVerWorkspace(sesion, f.workspaceId)).length,
    botActivo: botActivo(),
    zona: zona(),
    zonas: listaZonas().map(z => ({ id: z.id, nombre: z.nombre || z.id })),
    resumen: {
      prospectosHoy: chats.filter(c => (c.creado || 0) >= inicioHoy).length,
      prospectosSemana: chats.filter(c => (c.creado || 0) >= inicioSemana).length,
      citasSemana: citas.filter(c => (c.creada || 0) >= inicioSemana).length,
      citasProximas: citas.filter(c => Date.parse(c.fin) > ahoraMs).length,
      teToca: chats.filter(espera).length
    },
    pendientes: chats.filter(espera).slice(0, 10).map(resumenChat),
    proximas: citas.filter(c => Date.parse(c.fin) > ahoraMs).slice(0, 3)
  }
}

// ---------- página de entrada ----------

function paginaEntrar (error = '') {
  const sinClave = !config.panelClave
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#060A13"><meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Royal Cita"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest"><title>Royal Cita IA</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600;700&display=swap">
<style>
:root{--menu:#060A13;--tarjeta:#0E121A;--tinta:#F3F5F9;--suave:#9298A5;--linea:rgba(255,255,255,.12);--primario:#2759D6}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--menu);color:var(--tinta);font:16px/1.45 "Geist",-apple-system,system-ui,sans-serif;display:grid;place-items:center;padding:24px;-webkit-font-smoothing:antialiased}
form{width:100%;max-width:360px}
.marca{display:flex;align-items:center;gap:12px;margin-bottom:28px}.marca img{width:48px;height:48px;border-radius:22%}
.marca b{display:block;font-size:18px;font-weight:600;letter-spacing:-.01em}.marca small{display:block;color:var(--suave);font-size:13px}
h1{font-size:26px;font-weight:700;letter-spacing:-.02em;margin:0 0 6px}p{color:var(--suave);margin:0 0 20px;font-size:15px}
label{display:block;font-size:13px;color:var(--suave);margin-bottom:6px}
input{width:100%;font:inherit;padding:12px 14px;border-radius:10px;border:1px solid var(--linea);background:var(--tarjeta);color:var(--tinta);outline:none}
input:focus{border-color:var(--primario);box-shadow:0 0 0 3px rgba(39,89,214,.35)}
button{width:100%;margin-top:14px;font:inherit;font-weight:600;padding:12px;border:0;border-radius:10px;background:var(--primario);color:#fff;cursor:pointer}
.error{color:#FF8A8A;margin-top:12px;font-size:14px}
</style></head><body>
<form method="post" action="/entrar">
<div class="marca"><img src="/apple-touch-icon.png" alt=""><div><b>Royal Cita IA</b><small>Agente de citas de Royal Sales IA</small></div></div>
${sinClave
    ? '<h1>Falta configurar</h1><p>Agrega la variable PANEL_CLAVE en Railway para proteger la app.</p>'
    : `<h1>Entrar</h1><p>Escribe la clave de Royal Cita IA.</p>
<label for="usuario">Usuario <span style="opacity:.7">(vacío si eres el dueño)</span></label><input id="usuario" name="usuario" autocomplete="username" autocapitalize="none" spellcheck="false" style="margin-bottom:12px">
<label for="clave">Clave</label><input id="clave" type="password" name="clave" autocomplete="current-password" autofocus>
<button>Entrar</button>${error ? `<div class="error">${esc(error)}</div>` : ''}`}
</form></body></html>`
}

// ---------- servidor ----------

export function iniciarPanel () {
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    for (const [k, v] of Object.entries(SEGURIDAD)) res.setHeader(k, v)
    const html = (h, codigo = 200, extra = {}) => { res.writeHead(codigo, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...extra }); res.end(h) }
    const json = (obj, codigo = 200) => { res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)) }
    const png = (b64) => { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }); res.end(Buffer.from(b64, 'base64')) }
    const ir = (a, extra = {}) => { res.writeHead(303, { Location: a, ...extra }); res.end() }
    const borrarCookies = [`${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`, 'panel=; Path=/; Max-Age=0']

    try {
      // públicos
      if (url.pathname === '/salud') { res.writeHead(200); return res.end('ok') }
      if (url.pathname === '/manifest.webmanifest') { res.writeHead(200, { 'Content-Type': 'application/manifest+json' }); return res.end(MANIFIESTO) }
      if (url.pathname === '/apple-touch-icon.png') return png(ICONO_180)
      if (url.pathname === '/icono-192.png') return png(ICONO_192)
      if (url.pathname === '/icono-512.png') return png(ICONO_512)

      if (url.pathname === '/entrar' && req.method === 'POST') {
        const ip = ipDe(req)
        if (!mismoOrigen(req)) return html(paginaEntrar('Origen no permitido'), 403)
        if (!puedeIntentar(ip)) {
          registrarAuditoria('panel', 'entrada_bloqueada', { ip })
          return html(paginaEntrar('Demasiados intentos. Espera 15 minutos.'), 429)
        }
        const { usuario, clave } = await leerCuerpo(req)
        const u = verificarCredencial(usuario, clave)
        if (!u) {
          registrarFallo(ip)
          registrarAuditoria('panel', 'entrada_fallida', { ip, usuario: String(usuario || 'dueno').slice(0, 40) })
          return html(paginaEntrar('Usuario o clave incorrectos'), 401)
        }
        limpiarFallos(ip)
        const token = crearSesion(u)
        registrarAuditoria(u.usuario, 'entrada', { ip })
        return ir('/', { 'Set-Cookie': [`${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${horasSesion() * 3600}`, 'panel=; Path=/; Max-Age=0'] })
      }
      if (url.pathname === '/salir') {
        const s = sesionDe(req)
        cerrarSesion(tokenDe(req))
        if (s) registrarAuditoria(s.usuario, 'salida', {})
        return ir('/', { 'Set-Cookie': borrarCookies })
      }

      // ---- API de servicio (Royal Sales IA, servidor a servidor) ----
      // La clave resuelve el workspace; la petición nunca lo elige. Todo es GET salvo
      // POST /api/servicio/accion (retomar / eliminar UN chat de ese workspace).
      if (url.pathname.startsWith('/api/servicio/')) {
        const esAccion = url.pathname === '/api/servicio/accion'
        if (req.method !== (esAccion ? 'POST' : 'GET')) return json({ error: esAccion ? 'solo_post' : 'solo_lectura' }, 405)
        const ws = resolverWorkspacePorClaveServicio(claveDePeticion(req), listaWorkspaces())
        if (!ws) return json({ error: 'clave_invalida' }, 401)
        const esMio = (workspaceId) => workspaceId === ws.id
        if (esAccion) {
          if (!String(req.headers['content-type'] || '').includes('application/json')) return json({ error: 'se_espera_json' }, 415)
          const { accion, id, actor } = await leerCuerpo(req)
          const chat = typeof id === 'string' ? obtenerChat(id) : null
          const v = validarAccionServicio({ accion, chat, workspaceId: ws.id, ocupado: chat ? chatOcupado(id) : false, citas: listarCitas() })
          if (!v.ok) return json({ error: v.error }, v.status)
          if (accion === 'retomar') retomarChat(id)
          else eliminarChat(id)
          registrarAuditoria(actorRoyal(actor), 'servicio_' + accion, { chatId: id, workspaceId: ws.id })
          return json({ ok: true, accion, id, chat: accion === 'retomar' ? resumenChat(obtenerChat(id)) : null })
        }
        if (url.pathname === '/api/servicio/vinculacion') { res.setHeader('Cache-Control', 'no-store, private'); return json(respuestaVinculacion(estadoWA, puedeVerVinculacion(ws))) }
        if (url.pathname === '/api/servicio/estado') {
          const chats = listarChats().filter(visible).filter(c => esMio(c.workspaceId))
          const citas = listarCitas().filter(c => esMio(c.workspaceId || obtenerChat(c.chatId)?.workspaceId))
          return json({
            workspace: { id: ws.id, nombre: ws.nombre },
            wa: {
              conectado: estadoWA.conectado,
              numeroUltimos4: estadoWA.numero ? String(estadoWA.numero).slice(-4) : '',
              desde: estadoWA.desde
            },
            botActivo: botActivo(),
            consultadoEn: new Date().toISOString(),
            resumen: {
              chats: chats.length,
              teToca: chats.filter(c => c.estado === 'humano' || (c.estado === 'conocido' && c.pideInfo)).length,
              citasAgendadas: citas.filter(c => c.estado === 'agendada').length
            }
          })
        }
        if (url.pathname === '/api/servicio/chats') {
          return json({ chats: listarChats().filter(visible).filter(c => esMio(c.workspaceId)).slice(0, 200).map(resumenChat) })
        }
        if (url.pathname === '/api/servicio/chat') {
          const c = obtenerChat(url.searchParams.get('id'))
          // chat de otro workspace = "no existe", igual que en el panel
          if (!c || !esMio(c.workspaceId)) return json({ error: 'no_encontrado' }, 404)
          return json({
            chat: { ...resumenChat(c), historial: c.historial },
            citas: listarCitas().filter(x => x.chatId === c.id)
          })
        }
        if (url.pathname === '/api/servicio/citas') {
          return json({ citas: listarCitas().filter(c => esMio(c.workspaceId || obtenerChat(c.chatId)?.workspaceId)) })
        }
        return json({ error: 'no_existe' }, 404)
      }

      const sesion = sesionDe(req)
      if (url.pathname.startsWith('/api/') && !sesion) return json({ error: 'sin_sesion' }, 401)
      if (!sesion) return html(paginaEntrar(), 200, tokenDe(req) ? { 'Set-Cookie': borrarCookies } : {})
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        if (!mismoOrigen(req)) return json({ error: 'origen_no_permitido' }, 403)
        if (!String(req.headers['content-type'] || '').includes('application/json')) return json({ error: 'se_espera_json' }, 415)
      }
      const dueno = esDueno(sesion)

      // ---- API ----
      if (url.pathname === '/api/estado') return json(datosEstado(sesion))

      if (url.pathname === '/api/yo') return json({ usuario: sesion.usuario, dueno, workspaces: dueno ? ['*'] : sesion.workspaces, expira: sesion.expira })

      if (url.pathname === '/api/chats') {
        return json({ chats: listarChats().filter(visible).filter(c => veChat(sesion, c)).slice(0, 200).map(resumenChat) })
      }

      if (url.pathname === '/api/chat') {
        const c = obtenerChat(url.searchParams.get('id'))
        // otro workspace = "no existe" (no se confirma ni que el chat exista)
        if (!c || !veChat(sesion, c)) return json({ error: 'no_encontrado' }, 404)
        return json({
          chat: { ...resumenChat(c), historial: c.historial },
          citas: listarCitas().filter(x => x.chatId === c.id)
        })
      }

      if (url.pathname === '/api/citas') return json({ citas: listarCitas().filter(c => veCita(sesion, c)) })

      if (url.pathname === '/api/accion' && req.method === 'POST') {
        const { accion, id } = await leerCuerpo(req)
        const soloDueno = ['bot_on', 'bot_off', 'desvincular']
        if (soloDueno.includes(accion)) {
          if (!dueno) return json({ error: 'sin_permiso' }, 403)
          if (accion === 'bot_on') cambiarBotActivo(true)
          else if (accion === 'bot_off') cambiarBotActivo(false)
          else await desvincular()
          registrarAuditoria(sesion.usuario, 'accion', { accion })
          return json({ ok: true })
        }
        const chat = typeof id === 'string' ? obtenerChat(id) : null
        if (!['activar', 'pausar', 'ignorar'].includes(accion)) return json({ error: 'accion_invalida' }, 400)
        if (!chat || !veChat(sesion, chat)) return json({ error: 'no_encontrado' }, 404)
        if (accion === 'activar') { crearOActualizarChat(id, { estado: 'prospecto', pausadoHasta: null, pideInfo: null }); contestarAhora(id) }
        else if (accion === 'pausar') tomarChat(id)
        else crearOActualizarChat(id, { estado: 'conocido', pideInfo: null })
        registrarAuditoria(sesion.usuario, 'accion', { accion, chatId: id, workspaceId: chat.workspaceId || null })
        return json({ ok: true })
      }

      if (url.pathname === '/api/enviar' && req.method === 'POST') {
        const { id, texto } = await leerCuerpo(req)
        const chat = typeof id === 'string' ? obtenerChat(id) : null
        if (!chat || !veChat(sesion, chat)) return json({ error: 'no_encontrado' }, 404)
        try {
          await enviarComoTomas(id, texto)
          registrarAuditoria(sesion.usuario, 'mensaje_enviado', { chatId: id, workspaceId: chat.workspaceId || null, largo: String(texto || '').length })
          return json({ ok: true })
        } catch (e) {
          return json({ error: e.message }, 400)
        }
      }

      // ---- envíos fallidos al CRM (recuperables) ----
      if (url.pathname === '/api/crm/fallidos') {
        const lista = listarFallidos().filter(f => puedeVerWorkspace(sesion, f.workspaceId)).reverse().slice(0, 200)
        return json({
          fallidos: lista.map(f => {
            const c = obtenerChat(f.chatId)
            return {
              id: f.id, eventId: f.eventId, tipo: f.tipo, evento: f.evento || '', motivo: f.motivo, status: f.status,
              error: f.ultimoError || '', fallidoEn: f.fallidoEn, workspace: f.workspaceId || '',
              workspaceNombre: f.workspaceId ? nombreWorkspace(f.workspaceId) : 'sin workspace',
              nombre: c?.nombreReal || c?.nombre || '', chatId: f.chatId
            }
          })
        })
      }
      if ((url.pathname === '/api/crm/reintentar' || url.pathname === '/api/crm/descartar') && req.method === 'POST') {
        const { id, nota } = await leerCuerpo(req)
        const f = typeof id === 'string' ? fallidoPorId(id) : null
        if (!f || !puedeVerWorkspace(sesion, f.workspaceId)) return json({ error: 'no_encontrado' }, 404)
        if (url.pathname.endsWith('reintentar')) {
          reintentarFallido(id, sesion.usuario)
          procesarColaCrm().catch(e => console.error('Cola CRM:', e.message))
        } else {
          descartarFallido(id, sesion.usuario, nota)
        }
        return json({ ok: true })
      }

      if (url.pathname === '/api/auditoria') {
        if (!dueno) return json({ error: 'sin_permiso' }, 403)
        return json({ auditoria: listarAuditoria().reverse().slice(0, 300) })
      }

      if (url.pathname.startsWith('/api/')) return json({ error: 'no_existe' }, 404)

      // ---- la app ----
      return html(APP_HTML)
    } catch (e) {
      console.error('Error en el panel', e)
      if (url.pathname.startsWith('/api/')) return json({ error: e.message }, 500)
      html('Error: ' + esc(e.message), 500)
    }
  })
  servidor.listen(config.puerto, () => console.log(`Panel en el puerto ${config.puerto}`))
  return servidor
}
