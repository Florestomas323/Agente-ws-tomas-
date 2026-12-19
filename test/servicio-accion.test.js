// Acciones de servicio desde Royal Sales IA (módulo Chatbot): Retomar y Eliminar.
// Solo datos ficticios de Royal QA Alpha / Beta. Ejecutar: node --test test/servicio-accion.test.js
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_BETA: CLAVE_BETA, PANEL_CLAVE: 'clave-dueno-qa-ficticia-123' } })
const fetchReal = globalThis.fetch // el panel se prueba por HTTP de verdad
fetchFalso()
const almacen = await import('../almacen.js')
const { crearManejador } = await import('../manejador.js')
const { usarClienteIA } = await import('../agente.js')
const { validarAccionServicio, actorRoyal } = await import('../servicio.js')
const { iniciarPanel } = await import('../panel.js')

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
function io () {
  const enviados = []
  return {
    enviados,
    enviarTexto: async (jid, texto) => { enviados.push({ jid, texto }) },
    escribiendo: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
const espera = (ms) => new Promise(r => setTimeout(r, ms))
const JID = '15550606006@s.whatsapp.net'

/* ------------------------------ reglas puras ------------------------------ */

test('S01: retomar solo chats pausados o pasados a humano, del propio workspace', () => {
  const chat = (estado, ws = 'qa-alpha') => ({ id: 'c', estado, workspaceId: ws })
  assert.equal(validarAccionServicio({ accion: 'retomar', chat: chat('pausado'), workspaceId: 'qa-alpha' }).ok, true)
  assert.equal(validarAccionServicio({ accion: 'retomar', chat: chat('humano'), workspaceId: 'qa-alpha' }).ok, true)
  assert.equal(validarAccionServicio({ accion: 'retomar', chat: chat('prospecto'), workspaceId: 'qa-alpha' }).error, 'no_esta_pausado')
  // chat de otro workspace = no existe (no se confirma)
  const ajeno = validarAccionServicio({ accion: 'retomar', chat: chat('pausado', 'qa-beta'), workspaceId: 'qa-alpha' })
  assert.deepEqual([ajeno.status, ajeno.error], [404, 'no_encontrado'])
  assert.equal(validarAccionServicio({ accion: 'borrar_todo', chat: chat('pausado'), workspaceId: 'qa-alpha' }).status, 400)
})

test('S02: eliminar se niega si Sofía está contestando o hay una cita agendada por venir', () => {
  const c = { id: 'c', estado: 'pausado', workspaceId: 'qa-alpha' }
  assert.equal(validarAccionServicio({ accion: 'eliminar', chat: c, workspaceId: 'qa-alpha', ocupado: true }).error, 'sofia_contestando')
  const futura = { chatId: 'c', estado: 'agendada', fin: new Date(Date.now() + 864e5).toISOString() }
  assert.equal(validarAccionServicio({ accion: 'eliminar', chat: c, workspaceId: 'qa-alpha', citas: [futura] }).error, 'tiene_cita_agendada')
  const pasada = { ...futura, fin: new Date(Date.now() - 864e5).toISOString() }
  assert.equal(validarAccionServicio({ accion: 'eliminar', chat: c, workspaceId: 'qa-alpha', citas: [pasada] }).ok, true)
  assert.equal(actorRoyal('uid<script>'), 'royal:uidscript')
})

/* ------------------- pausar → retomar → Sofía vuelve a contestar ---------- */

test('S03: un chat tomado por Tomás no recibe respuesta; al retomarlo, Sofía contesta desde donde quedó', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  usarClienteIA({ messages: { create: async () => textoIA('¡Claro! Te ayudo a agendar tu demostración.') } })
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: JID, id: 'r1', texto: 'Hola, me interesa', anuncio: { titulo: 'Ruleta navideña', cuerpo: '' } }), 'notify')
  assert.equal(almacen.obtenerChat(JID).estado, 'prospecto')
  await m.contestar(JID)
  const antes = salida.enviados.length
  assert.ok(antes > 0, 'Sofía contestó el primer mensaje')

  // Tomás agarra el chat: Sofía queda callada
  m.tomarChat(JID)
  assert.equal(almacen.obtenerChat(JID).estado, 'pausado')
  await m.procesar(mensaje({ jid: JID, id: 'r2', texto: '¿Y cuándo pueden venir?' }), 'notify')
  await espera(50)
  assert.equal(salida.enviados.length, antes, 'pausado: no contesta')

  // Retomar desde Royal
  m.retomarChat(JID)
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.estado, 'prospecto')
  assert.equal(chat.pausadoHasta, null)
  assert.ok(chat.historial.some(h => h.texto === '¿Y cuándo pueden venir?'), 'el historial se conserva')
  await espera(100)
  assert.ok(salida.enviados.length > antes, 'Sofía vuelve a contestar el mensaje pendiente')
})

test('S04: eliminar borra el chat y cancela la respuesta programada', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  usarClienteIA({ messages: { create: async () => textoIA('Hola') } })
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: JID, id: 'e1', texto: 'Hola, me interesa', anuncio: { titulo: 'Promo', cuerpo: '' } }), 'notify')
  assert.ok(almacen.obtenerChat(JID))
  assert.equal(m.eliminarChat(JID), true)
  assert.equal(almacen.obtenerChat(JID), undefined)
  await espera(100)
  assert.equal(salida.enviados.length, 0, 'la respuesta programada se canceló')
  assert.equal(m.eliminarChat(JID), false)
})

/* ---------------------- HTTP: clave de servicio por workspace ------------- */

test('S05 P0: POST /api/servicio/accion actúa solo sobre chats del workspace de la clave', async () => {
  almacen._reiniciarParaPruebas()
  const A = '15550707007@s.whatsapp.net'
  const B = '15550808008@s.whatsapp.net'
  for (const [jid, ws] of [[A, 'qa-alpha'], [B, 'qa-beta']]) {
    almacen.crearOActualizarChat(jid, { estado: 'pausado', nombre: 'QA ' + ws, telefono: jid.split('@')[0], historial: [{ rol: 'tomas', texto: 'hola', t: Date.now() }] })
    almacen.fijarWorkspace(jid, { workspaceId: ws, fuente: 'prueba' })
  }
  const servidor = iniciarPanel()
  await new Promise(r => servidor.once('listening', r))
  const base = `http://127.0.0.1:${servidor.address().port}`
  const accion = (clave, cuerpo, extra = {}) => fetchReal(base + '/api/servicio/accion', {
    method: 'POST', headers: { 'X-Integration-Key': clave, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(cuerpo)
  })
  try {
    // sin clave / clave mala
    assert.equal((await accion('mala', { accion: 'retomar', id: A })).status, 401)
    // Alpha no puede tocar el chat de Beta: 404, y Beta queda igual
    assert.equal((await accion(CLAVE_ALPHA, { accion: 'retomar', id: B })).status, 404)
    assert.equal((await accion(CLAVE_ALPHA, { accion: 'eliminar', id: B })).status, 404)
    assert.equal(almacen.obtenerChat(B).estado, 'pausado')
    // GET a la ruta de acción y POST a las de lectura siguen cerrados
    assert.equal((await fetchReal(base + '/api/servicio/accion', { headers: { 'X-Integration-Key': CLAVE_ALPHA } })).status, 405)
    assert.equal((await fetchReal(base + '/api/servicio/chats', { method: 'POST', headers: { 'X-Integration-Key': CLAVE_ALPHA } })).status, 405)
    // solo JSON
    assert.equal((await accion(CLAVE_ALPHA, { accion: 'retomar', id: A }, { 'Content-Type': 'text/plain' })).status, 415)
    // retomar el propio
    const r = await accion(CLAVE_ALPHA, { accion: 'retomar', id: A, actor: 'uidTomas' })
    assert.equal(r.status, 200)
    assert.equal((await r.json()).chat.estado, 'prospecto')
    assert.equal(almacen.obtenerChat(A).estado, 'prospecto')
    assert.equal((await accion(CLAVE_ALPHA, { accion: 'retomar', id: A })).status, 409, 'ya no está pausado')
    // eliminar el propio
    assert.equal((await accion(CLAVE_BETA, { accion: 'eliminar', id: B, actor: 'uidBeta' })).status, 200)
    assert.equal(almacen.obtenerChat(B), undefined)
    assert.ok(almacen.obtenerChat(A), 'el chat de Alpha sigue')
    const audit = almacen.listarAuditoria().filter(a => a.accion.startsWith('servicio_'))
    assert.deepEqual(audit.map(a => [a.actor, a.accion]), [['royal:uidTomas', 'servicio_retomar'], ['royal:uidBeta', 'servicio_eliminar']])
  } finally {
    servidor.close()
  }
})

test('S06: tras eliminar, un mensaje nuevo de la persona vuelve a crear el chat (como chat nuevo)', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  usarClienteIA({ messages: { create: async () => textoIA('Hola') } })
  const m = crearManejador(io())
  await m.procesar(mensaje({ jid: JID, id: 'n1', texto: 'Hola, me interesa', anuncio: { titulo: 'Promo', cuerpo: '' } }), 'notify')
  m.eliminarChat(JID)
  await espera(100)
  assert.equal(almacen.obtenerChat(JID), undefined, 'ningún trabajo en vuelo lo resucitó')
  await m.procesar(mensaje({ jid: JID, id: 'n2', texto: 'Hola otra vez, me interesa', anuncio: { titulo: 'Promo', cuerpo: '' } }), 'notify')
  const chat = almacen.obtenerChat(JID)
  assert.ok(chat, 'el mensaje nuevo crea el chat')
  assert.equal(chat.historial.length, 1, 'empieza de cero')
})
