// Caso real (2026-12-20): la clienta escribió su ciudad y ZIP justo cuando el servicio se
// reiniciaba (despliegue) y Sofía nunca le contestó: la respuesta en camino vivía solo en memoria.
// Ahora la revisión periódica (y la primera, 1 min después de conectar) le contesta. Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_BETA: CLAVE_BETA } })
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const { crearManejador } = await import('../manejador.js')
const { usarClienteIA } = await import('../agente.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.variacionEsperaSegundos = 0
ajustes.simularEscritura = false

let llamadasIA = 0
usarClienteIA({ messages: { create: async () => { llamadasIA++; return { stop_reason: 'end_turn', content: [{ type: 'text', text: '¡Perfecto! Stone Mountain 😊 ¿Qué día te queda mejor?' }] } } } })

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

function chatCon (jid, historial) {
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.split('@')[0], nombre: 'Prospecto QA', historial })
  almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'defecto' })
}

test('R01: el último mensaje es de la clienta y nadie le contestó (reinicio) → Sofía contesta en la revisión', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const JID = '15550505001@s.whatsapp.net'
  const hace = Date.now() - 6 * 60_000
  chatCon(JID, [
    { rol: 'bot', texto: 'Aquí está tu enlace de la ruleta', t: hace - 60_000 },
    { rol: 'cliente', texto: 'Stone mountain 30088', t: hace }
  ])
  const salida = io()
  const m = crearManejador(salida) // proceso recién arrancado: sin temporizadores
  assert.deepEqual(m.recuperarSinRespuesta(), [JID])
  await espera(80)
  assert.equal(salida.enviados.length >= 1, true, 'Sofía le contestó')
  assert.equal(almacen.obtenerChat(JID).historial.at(-1).rol, 'bot')
})

test('R02: cada mensaje se recupera una sola vez (si Sofía no contesta, no se insiste ni se gasta IA)', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550505002@s.whatsapp.net'
  chatCon(JID, [{ rol: 'cliente', texto: 'ok', t: Date.now() - 10 * 60_000 }])
  const m = crearManejador(io())
  almacen.crearOActualizarChat(JID, { estado: 'prospecto' })
  assert.deepEqual(m.recuperarSinRespuesta(), [JID])
  // la respuesta no se manda todavía (otro reinicio): la siguiente revisión no la repite
  assert.deepEqual(crearManejador(io()).recuperarSinRespuesta(), [])
})

test('R03: no toca chats que ya tienen respuesta, recientes, viejos, pausados o con el bot apagado', () => {
  almacen._reiniciarParaPruebas()
  const ahora = Date.now()
  chatCon('15550505003@s.whatsapp.net', [{ rol: 'cliente', texto: 'hola', t: ahora - 600_000 }, { rol: 'bot', texto: 'Hola', t: ahora - 590_000 }])
  chatCon('15550505004@s.whatsapp.net', [{ rol: 'cliente', texto: 'hola', t: ahora - 20_000 }]) // su respuesta normal va en camino
  chatCon('15550505005@s.whatsapp.net', [{ rol: 'cliente', texto: 'hola', t: ahora - 30 * 3600_000 }]) // más viejo que edadMaximaMensajeHoras
  chatCon('15550505006@s.whatsapp.net', [{ rol: 'cliente', texto: 'hola', t: ahora - 600_000 }])
  almacen.crearOActualizarChat('15550505006@s.whatsapp.net', { estado: 'pausado' })
  const m = crearManejador(io())
  assert.deepEqual(m.recuperarSinRespuesta(), [])
  chatCon('15550505007@s.whatsapp.net', [{ rol: 'cliente', texto: 'hola', t: ahora - 600_000 }])
  almacen.cambiarBotActivo(false)
  assert.deepEqual(m.recuperarSinRespuesta(), [])
  almacen.cambiarBotActivo(true)
})
