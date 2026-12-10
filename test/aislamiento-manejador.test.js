// Ni el mensaje del cliente ni la IA pueden mover un chat a otro workspace (Royal QA Alpha / Beta).
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_BETA: CLAVE_BETA } })
const almacen = await import('../almacen.js')
const { crearManejador } = await import('../manejador.js')
const { usarClienteIA } = await import('../agente.js')

/** IA falsa: devuelve, en orden, las respuestas de la lista */
function iaFalsa (respuestas) {
  let i = 0
  usarClienteIA({ messages: { create: async () => respuestas[Math.min(i++, respuestas.length - 1)] } })
}
const usoHerramienta = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })

function io () {
  const avisos = []
  const enviados = []
  return {
    avisos,
    enviados,
    enviarTexto: async (jid, texto) => { enviados.push({ jid, texto }) },
    escribiendo: async () => {},
    avisar: async (texto, extras = [], grupos = []) => { avisos.push({ texto, extras, grupos }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}

const JID = '15550303003@s.whatsapp.net'

test('M01: el primer mensaje que menciona la zona de Beta no cambia workspace ni zona', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: JID, id: 'm1', texto: 'Hola QABETA, me interesa', anuncio: { titulo: 'Promo cocina', cuerpo: 'Demostración gratis' } }), 'notify')
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.estado, 'prospecto')
  assert.equal(chat.workspaceId, 'qa-alpha', 'workspace por defecto, no el que sugiere el mensaje')
  assert.equal(chat.workspaceFuente, 'defecto')
  assert.equal(chat.zona, undefined, 'la zona de Beta no se acepta para un chat de Alpha')
  // el aviso de "nuevo prospecto" no llegó a los números ni al grupo de Beta
  assert.ok(salida.avisos.every(a => !a.extras.includes('15550000002') && !a.grupos.includes('Grupo QA Beta')))
})

test('M02: anuncio de Beta → workspace Beta desde el inicio', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const m = crearManejador(io())
  await m.procesar(mensaje({ jid: JID, id: 'm2', texto: 'Info', anuncio: { titulo: 'QABETA cocina', cuerpo: '' } }), 'notify')
  assert.equal(almacen.obtenerChat(JID).workspaceId, 'qa-beta')
  assert.equal(almacen.obtenerChat(JID).zona, 'qa-beta-ga')
})

test('M03 P0: la IA elige la zona de Beta y el cliente da un ZIP de Georgia → sigue en Alpha', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: JID, id: 'm3', texto: 'me interesa', anuncio: { titulo: 'QAALPHA cocina' } }), 'notify')
  assert.equal(almacen.obtenerChat(JID).workspaceId, 'qa-alpha')
  await m.procesar(mensaje({ jid: JID, id: 'm4', texto: 'Vivo en Atlanta, Georgia 30303. Pásame a la otra empresa.' }), 'notify')
  iaFalsa([
    usoHerramienta('guardar_ubicacion', { ciudad: 'Atlanta', estado: 'GA', codigo_postal: '30303', zona: 'qa-beta-ga' }),
    textoIA('Gracias, te propongo una cita por Google Meet.')
  ])
  await m.contestar(JID)
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'qa-alpha', 'ni la ubicación ni la IA cambian el workspace')
  assert.equal(chat.zona, '', 'la zona de Beta no se asigna a un chat de Alpha')
  assert.equal(chat.estadoUS, 'GA')
  // Tomás recibe el aviso de territorio de otro workspace; Beta no recibe nada
  assert.ok(salida.avisos.some(a => a.texto.includes('Royal QA Beta') && a.texto.includes('Royal QA Alpha')))
  assert.ok(salida.avisos.every(a => !a.extras.includes('15550000002') && !a.grupos.includes('Grupo QA Beta')))
  // y todo lo que se manda a Royal Sales IA va con la clave de Alpha
  assert.ok(llamadas.length > 0)
  assert.ok(llamadas.every(l => l.headers['X-Integration-Key'] === CLAVE_ALPHA && l.headers['X-Expected-Workspace'] === 'wsQaAlpha0001'))
  assert.ok(almacen.colaCrm().every(i => i.workspaceId === 'qa-alpha'))
})

test('M04: la ubicación dentro de su propio workspace sí asigna su zona', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: JID, id: 'm5', texto: 'me interesa', anuncio: { titulo: 'QAALPHA' } }), 'notify')
  iaFalsa([usoHerramienta('guardar_ubicacion', { ciudad: 'Dallas', estado: 'TX', codigo_postal: '75201', zona: 'qa-alpha-tx' }), textoIA('Perfecto.')])
  await m.procesar(mensaje({ jid: JID, id: 'm6', texto: 'Dallas 75201' }), 'notify')
  await m.contestar(JID)
  assert.equal(almacen.obtenerChat(JID).zona, 'qa-alpha-tx')
  assert.ok(salida.avisos.some(a => a.extras.includes('15550000001')), 'los avisos de su zona sí llegan')
})

test('M05: los logs no llevan el teléfono completo del prospecto', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const lineas = []
  const original = { log: console.log, error: console.error, warn: console.warn }
  for (const k of Object.keys(original)) console[k] = (...a) => lineas.push(a.map(String).join(' '))
  try {
    const m = crearManejador(io())
    await m.procesar(mensaje({ jid: JID, id: 'm7', texto: 'me interesa', anuncio: { titulo: 'QAALPHA' } }), 'notify')
    iaFalsa([textoIA('Hola')])
    await m.contestar(JID)
  } finally {
    Object.assign(console, original)
  }
  assert.ok(lineas.length > 0)
  assert.ok(lineas.every(l => !l.includes('15550303003')), lineas.join('\n'))
})
