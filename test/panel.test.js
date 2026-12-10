// Panel: autenticación, sesiones y permisos por workspace (Royal QA Alpha / Beta).
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { preparar, fetchFalso } from './entorno.js'

preparar({
  env: {
    PANEL_CLAVE: 'clave-dueno-qa-ficticia-123',
    PANEL_CLAVE_ALPHA: 'clave-alpha-qa-ficticia-1',
    PANEL_CLAVE_BETA: 'clave-beta-qa-ficticia-22',
    PANEL_USUARIOS: JSON.stringify([
      { usuario: 'alpha', claveVariable: 'PANEL_CLAVE_ALPHA', workspaces: ['qa-alpha'] },
      { usuario: 'beta', claveVariable: 'PANEL_CLAVE_BETA', workspaces: ['qa-beta'] },
      { usuario: 'debil', claveVariable: 'NO_EXISTE', workspaces: ['qa-alpha'] }
    ])
  }
})
const fetchReal = globalThis.fetch // el panel se prueba por HTTP de verdad
fetchFalso() // Royal Sales IA: falso
const almacen = await import('../almacen.js')
const sesiones = await import('../sesiones.js')
const { iniciarPanel } = await import('../panel.js')

const A = '15550404004@s.whatsapp.net'
const B = '15550505005@s.whatsapp.net'
for (const [jid, ws] of [[A, 'qa-alpha'], [B, 'qa-beta']]) {
  almacen.crearOActualizarChat(jid, { estado: 'humano', nombre: 'QA ' + ws, telefono: jid.split('@')[0], historial: [{ rol: 'cliente', texto: 'hola', t: Date.now() }] })
  almacen.fijarWorkspace(jid, { workspaceId: ws, fuente: 'prueba' })
}
almacen.agregarCita({ id: 'cA', chatId: A, workspaceId: 'qa-alpha', estado: 'agendada', inicio: new Date(Date.now() + 864e5).toISOString(), fin: new Date(Date.now() + 864e5 + 24e5).toISOString() })
almacen.agregarCita({ id: 'cB', chatId: B, workspaceId: 'qa-beta', estado: 'agendada', inicio: new Date(Date.now() + 864e5).toISOString(), fin: new Date(Date.now() + 864e5 + 24e5).toISOString() })
almacen.moverAFallidos({ id: 'qB', eventId: 'evt_b', chatId: B, tipo: 'lead', workspaceId: 'qa-beta' }, { motivo: 'rechazado', status: 409 })

const servidor = iniciarPanel()
await new Promise(r => servidor.once('listening', r))
const base = `http://127.0.0.1:${servidor.address().port}`
test.after(() => servidor.close())

async function entrar (usuario, clave, ip = '10.0.0.' + crypto.randomInt(1, 250)) {
  const r = await fetchReal(base + '/entrar', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': ip },
    body: new URLSearchParams({ usuario, clave })
  })
  const cookie = (r.headers.getSetCookie?.() || []).find(c => c.startsWith('rc_sesion='))
  return { status: r.status, cookie: cookie ? cookie.split(';')[0] : '', rawCookie: cookie || '' }
}
const get = (ruta, cookie) => fetchReal(base + ruta, { headers: { cookie } })
const post = (ruta, cookie, cuerpo, extra = {}) => fetchReal(base + ruta, {
  method: 'POST', headers: { cookie, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(cuerpo)
})

test('P01: clave incorrecta → 401; al sexto intento desde la misma IP → 429', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await entrar('', 'mala', '10.9.9.9')).status, 401)
  assert.equal((await entrar('', 'clave-dueno-qa-ficticia-123', '10.9.9.9')).status, 429, 'bloqueado aunque ahora sea la buena')
  sesiones._reiniciarIntentos()
})

test('P02: la cookie de sesión es aleatoria, HttpOnly, Secure y caduca (no 365 días)', async () => {
  const a = await entrar('', 'clave-dueno-qa-ficticia-123')
  const b = await entrar('', 'clave-dueno-qa-ficticia-123')
  assert.equal(a.status, 303)
  assert.notEqual(a.cookie, b.cookie, 'cada sesión tiene su propio token')
  assert.match(a.rawCookie, /HttpOnly/)
  assert.match(a.rawCookie, /Secure/)
  const maxAge = Number(a.rawCookie.match(/Max-Age=(\d+)/)[1])
  assert.ok(maxAge <= 7 * 24 * 3600, 'máximo 7 días por defecto')
  // la cookie vieja (hash fijo de la clave) ya no sirve
  const vieja = crypto.createHash('sha256').update('panel:clave-dueno-qa-ficticia-123').digest('hex').slice(0, 32)
  assert.equal((await get('/api/estado', 'panel=' + vieja)).status, 401)
})

test('P03 P0: un usuario de Alpha no ve ni opera nada de Beta', async () => {
  const { cookie } = await entrar('alpha', 'clave-alpha-qa-ficticia-1')
  const chats = (await (await get('/api/chats', cookie)).json()).chats
  assert.deepEqual(chats.map(c => c.id), [A])
  assert.equal((await get('/api/chat?id=' + encodeURIComponent(B), cookie)).status, 404)
  const citas = (await (await get('/api/citas', cookie)).json()).citas
  assert.deepEqual(citas.map(c => c.id), ['cA'])
  for (const accion of ['activar', 'pausar', 'ignorar']) {
    assert.equal((await post('/api/accion', cookie, { accion, id: B })).status, 404, accion)
  }
  assert.equal((await post('/api/enviar', cookie, { id: B, texto: 'hola' })).status, 404)
  assert.equal((await post('/api/crm/reintentar', cookie, { id: 'qB' })).status, 404)
  assert.deepEqual((await (await get('/api/crm/fallidos', cookie)).json()).fallidos, [])
  assert.equal(almacen.obtenerChat(B).estado, 'humano', 'Beta no cambió')
})

test('P04 P0: solo el dueño vincula/desvincula WhatsApp, enciende el bot y ve la auditoría', async () => {
  const { cookie } = await entrar('alpha', 'clave-alpha-qa-ficticia-1')
  for (const accion of ['desvincular', 'bot_off', 'bot_on']) {
    assert.equal((await post('/api/accion', cookie, { accion })).status, 403, accion)
  }
  assert.equal((await get('/api/auditoria', cookie)).status, 403)
  const estado = await (await get('/api/estado', cookie)).json()
  assert.equal(estado.wa.codigo, '')
  assert.equal(estado.wa.qr, '')
  assert.equal(estado.permisos.dueno, false)
  assert.equal(almacen.botActivo(), true)
})

test('P05: el usuario de Beta sí puede reintentar su fallido', async () => {
  const { cookie } = await entrar('beta', 'clave-beta-qa-ficticia-22')
  const lista = (await (await get('/api/crm/fallidos', cookie)).json()).fallidos
  assert.deepEqual(lista.map(f => f.id), ['qB'])
  assert.equal((await post('/api/crm/reintentar', cookie, { id: 'qB' })).status, 200)
  assert.ok(almacen.listarAuditoria().some(a => a.actor === 'beta' && a.accion === 'fallido_reintentado'))
})

test('P06: CSRF — POST sin JSON (415) o desde otro origen (403)', async () => {
  const { cookie } = await entrar('', 'clave-dueno-qa-ficticia-123')
  const form = await fetchReal(base + '/api/accion', { method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'accion=bot_off' })
  assert.equal(form.status, 415)
  assert.equal((await post('/api/accion', cookie, { accion: 'bot_off' }, { Origin: 'https://sitio-malo.example' })).status, 403)
  assert.equal(almacen.botActivo(), true)
})

test('P07: cambiar la clave de un usuario cierra sus sesiones', async () => {
  const { cookie } = await entrar('alpha', 'clave-alpha-qa-ficticia-1')
  assert.equal((await get('/api/chats', cookie)).status, 200)
  process.env.PANEL_CLAVE_ALPHA = 'clave-alpha-qa-NUEVA-0001'
  assert.equal((await get('/api/chats', cookie)).status, 401)
  process.env.PANEL_CLAVE_ALPHA = 'clave-alpha-qa-ficticia-1'
})

test('P08: salir revoca la sesión en el servidor (la cookie robada deja de servir)', async () => {
  const { cookie } = await entrar('', 'clave-dueno-qa-ficticia-123')
  await fetchReal(base + '/salir', { headers: { cookie }, redirect: 'manual' })
  assert.equal((await get('/api/estado', cookie)).status, 401)
})

test('P09: sesiones vencidas por tiempo o inactividad no valen', () => {
  const u = sesiones.verificarCredencial('', 'clave-dueno-qa-ficticia-123')
  assert.ok(u)
  const t0 = Date.now()
  const token = sesiones.crearSesion(u, t0)
  assert.ok(sesiones.leerSesion(token, t0 + 1000))
  assert.equal(sesiones.leerSesion(token, t0 + 8 * 24 * 3600_000), null, 'pasados 7 días')
  const t2 = sesiones.crearSesion(u, t0)
  assert.equal(sesiones.leerSesion(t2, t0 + 73 * 3600_000), null, '72 h sin uso')
})

test('P10: usuario con clave inexistente queda desactivado; la auditoría no guarda claves', async () => {
  assert.equal(sesiones.verificarCredencial('debil', ''), null)
  assert.ok(sesiones.revisarUsuariosPanel().some(p => p.includes('"debil"')))
  await entrar('alpha', 'clave-que-no-es')
  const todo = JSON.stringify(almacen.listarAuditoria())
  assert.ok(!todo.includes('clave-que-no-es'))
  assert.ok(!todo.includes('clave-alpha-qa-ficticia-1'))
})

test('P11: cabeceras de seguridad y "__proto__" como id', async () => {
  const { cookie } = await entrar('', 'clave-dueno-qa-ficticia-123')
  const r = await get('/api/chat?id=__proto__', cookie)
  assert.equal(r.status, 404)
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await post('/api/accion', cookie, { accion: 'ignorar', id: '__proto__' })).status, 404)
  assert.equal({}.estado, undefined)
})

// ---- Origen del panel detrás del proxy de Railway (fallo "Origen no permitido" del 2026-12-10) ----
// Causa real: el panel mandaba Referrer-Policy: no-referrer y, con esa política, los navegadores
// (Safari incluido) envían Origin: null en los POST; mismoOrigen lo rechazaba siempre.
const PUBLICO = 'royal-cita-ia-qa-production.up.railway.app'
const httpMod = await import('node:http')
/** POST /entrar con cabeceras exactas (Host incluido), como llega desde el proxy de Railway */
function entrarDetrasDeProxy (headers, clave = 'clave-dueno-qa-ficticia-123') {
  const body = new URLSearchParams({ usuario: '', clave }).toString()
  return new Promise((resolve, reject) => {
    const r = httpMod.request({
      host: '127.0.0.1', port: servidor.address().port, path: '/entrar', method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body), 'X-Forwarded-For': '10.7.7.' + crypto.randomInt(1, 250), ...headers }
    }, (res) => { let d = ''; res.on('data', c => { d += c }); res.on('end', () => resolve({ status: res.statusCode, html: d, cookie: (res.headers['set-cookie'] || []).find(c => c.startsWith('rc_sesion=')) || '' })) })
    r.on('error', reject)
    r.end(body)
  })
}

test('P12: el login desde el dominio público de Railway (TLS en el proxy) pasa la comprobación de origen', async () => {
  // a) Railway conserva el Host público
  let r = await entrarDetrasDeProxy({ Host: PUBLICO, Origin: 'https://' + PUBLICO, 'X-Forwarded-Proto': 'https' })
  assert.equal(r.status, 303, r.html)
  assert.ok(r.cookie, 'entra y recibe sesión')
  // b) Host interno, dominio público en X-Forwarded-Host
  r = await entrarDetrasDeProxy({ Host: '10.0.0.5:8080', 'X-Forwarded-Host': PUBLICO, Origin: 'https://' + PUBLICO, 'X-Forwarded-Proto': 'https' })
  assert.equal(r.status, 303, r.html)
  // c) Host interno y sin X-Forwarded-Host: vale RAILWAY_PUBLIC_DOMAIN (la pone Railway) o PANEL_ORIGEN
  for (const [k, v] of [['RAILWAY_PUBLIC_DOMAIN', PUBLICO], ['PANEL_ORIGEN', 'https://' + PUBLICO]]) {
    process.env[k] = v
    try {
      r = await entrarDetrasDeProxy({ Host: '10.0.0.5:8080', Origin: 'https://' + PUBLICO, 'X-Forwarded-Proto': 'https' })
      assert.equal(r.status, 303, `${k}: ${r.html}`)
    } finally { delete process.env[k] }
  }
})

test('P13: causa real — Origin: null en el POST del mismo sitio ya no bloquea el login', async () => {
  // la página de entrada ya no pide no-referrer, así que Safari manda el Origin real
  const pagina = await fetchReal(base + '/')
  assert.equal(pagina.headers.get('referrer-policy'), 'same-origin')
  // y si algún navegador igual manda Origin: null, se acepta solo con Sec-Fetch-Site: same-origin
  const r = await entrarDetrasDeProxy({ Host: PUBLICO, Origin: 'null', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-Proto': 'https' })
  assert.equal(r.status, 303, r.html)
})

test('P14: CSRF intacto — otros orígenes siguen rechazados (403 "Origen no permitido")', async () => {
  process.env.RAILWAY_PUBLIC_DOMAIN = PUBLICO
  try {
    const casos = [
      { Host: PUBLICO, Origin: 'https://sitio-malo.example', 'X-Forwarded-Proto': 'https' },
      { Host: PUBLICO, Origin: 'https://' + PUBLICO + '.sitio-malo.example', 'X-Forwarded-Proto': 'https' },
      { Host: PUBLICO, Origin: 'http://' + PUBLICO, 'X-Forwarded-Proto': 'https' }, // esquema distinto al del proxy
      { Host: PUBLICO, Origin: 'null', 'X-Forwarded-Proto': 'https' }, // null sin Sec-Fetch-Site
      { Host: PUBLICO, Origin: 'null', 'Sec-Fetch-Site': 'cross-site', 'X-Forwarded-Proto': 'https' }, // iframe ajeno
      { Host: PUBLICO, Origin: 'no-es-una-url', 'X-Forwarded-Proto': 'https' }
    ]
    for (const h of casos) {
      const r = await entrarDetrasDeProxy(h)
      assert.equal(r.status, 403, JSON.stringify(h))
      assert.match(r.html, /Origen no permitido/)
      assert.equal(r.cookie, '')
    }
  } finally { delete process.env.RAILWAY_PUBLIC_DOMAIN }
})

test('P15: la API del panel acepta el dominio público y sigue rechazando otros orígenes', async () => {
  const { cookie } = await entrar('', 'clave-dueno-qa-ficticia-123')
  const api = (origin) => new Promise((resolve) => {
    const body = JSON.stringify({ accion: 'bot_on' })
    const r = httpMod.request({ host: '127.0.0.1', port: servidor.address().port, path: '/api/accion', method: 'POST', headers: { cookie, Host: '10.0.0.5:8080', 'X-Forwarded-Host': PUBLICO, 'X-Forwarded-Proto': 'https', Origin: origin, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    r.end(body)
  })
  assert.equal(await api('https://' + PUBLICO), 200)
  assert.equal(await api('https://sitio-malo.example'), 403)
})
