// Empujón de horario: si Sofía ofreció horarios y el cliente no contesta en 10 minutos,
// le pregunta UNA vez en qué horario le queda mejor a él. No se repite por oferta, no sale
// si el último mensaje no ofrecía horarios, si el cliente ya contestó o si pasó la media hora.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar } from './entorno.js'

preparar()
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const { crearManejador } = await import('../manejador.js')

const JID = '15550505020@s.whatsapp.net'
const OFERTA = '¡Gracias! Ya tengo tu dirección 😊 ¿Te queda mejor hoy a las 6:00 p. m. o mañana miércoles 23 de diciembre a las 5:00 p. m.?'
const EMPUJON = '¿En qué horario le queda mejor a usted para agendar la entrega de su obsequio? 😊'

function ioRegistro () {
  const ev = []
  return {
    ev,
    enviarTexto: async (jid, texto) => { ev.push('envia:' + texto) },
    escribiendo: async (jid, activo) => { ev.push(activo ? 'escribiendo' : 'pausado') },
    dormir: async () => { ev.push('pausa') },
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}

function chatConOferta (haceMs) {
  almacen._reiniciarParaPruebas()
  ajustes.simularEscritura = true
  ajustes.marcarComoLeido = false
  ajustes.seguimiento = { activo: true, horas: [24, 72], desde: '00:00', hasta: '23:59', empujonMinutos: 10 }
  const t = Date.now() - haceMs
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', workspaceId: 'qa-alpha' })
  almacen.agregarAlHistorial(JID, 'cliente', '122 Patterson street Carrollton ga 30117', t - 60_000)
  almacen.agregarAlHistorial(JID, 'bot', OFERTA, t)
}

test('P1: a los 11 minutos sin respuesta sale el empujón, una sola vez', async () => {
  chatConOferta(11 * 60_000)
  const io = ioRegistro()
  const m = crearManejador(io)
  await m.revisarEmpujonHorario()
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), ['envia:' + EMPUJON])
  assert.ok(almacen.obtenerChat(JID).empujonHorario?.enviado)
  const io2 = ioRegistro()
  await crearManejador(io2).revisarEmpujonHorario()
  assert.deepEqual(io2.ev.filter(x => x.startsWith('envia:')), [], 'no se repite por la misma oferta')
})

test('P2: a los 5 minutos todavía no sale', async () => {
  chatConOferta(5 * 60_000)
  const io = ioRegistro()
  await crearManejador(io).revisarEmpujonHorario()
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), [])
})

test('P3: si el último mensaje del bot no ofrecía horarios, no sale', async () => {
  chatConOferta(11 * 60_000)
  const h = almacen.obtenerChat(JID).historial
  h[h.length - 1].texto = '¿Me compartes tu nombre?'
  const io = ioRegistro()
  await crearManejador(io).revisarEmpujonHorario()
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), [])
})

test('P4: si el cliente ya contestó después de la oferta, no sale', async () => {
  chatConOferta(11 * 60_000)
  almacen.agregarAlHistorial(JID, 'cliente', 'Me queda mejor mañana', Date.now() - 60_000)
  const io = ioRegistro()
  await crearManejador(io).revisarEmpujonHorario()
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), [])
})

test('P5: pasada la media hora ya no sale (eso lo cubre el seguimiento de 24/72 h)', async () => {
  chatConOferta(45 * 60_000)
  const io = ioRegistro()
  await crearManejador(io).revisarEmpujonHorario()
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), [])
})

test('P6: si el cliente contesta mientras sale el empujón, el empujón no sale y su mensaje queda programado para respuesta', async (t) => {
  chatConOferta(11 * 60_000)
  const antes = [ajustes.esperaAntesDeResponderSegundos, ajustes.variacionEsperaSegundos]
  ajustes.esperaAntesDeResponderSegundos = 7777 // espera inconfundible: es la de programarRespuesta
  ajustes.variacionEsperaSegundos = 0
  const original = globalThis.setTimeout
  let programadas = 0
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...resto) => {
    if (ms === 7777_000) { programadas++; return 0 } // se cuenta sin dejarla correr
    return original(fn, ms, ...resto)
  })
  try {
    const io = ioRegistro()
    let m = null
    let escribio = false
    io.dormir = async () => {
      if (escribio) return
      escribio = true
      almacen.agregarAlHistorial(JID, 'cliente', 'Mañana a las 5', Date.now())
      await m.contestar(JID) // vence su espera con el chat ocupado por el empujón
      assert.equal(programadas, 0, 'con el chat ocupado todavía no se programa')
    }
    m = crearManejador(io)
    await m.revisarEmpujonHorario()
    assert.ok(escribio, 'el cliente escribió durante el empujón')
    assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), [], 'ya contestó: el empujón no sale')
    assert.equal(programadas, 1, 'su mensaje queda programado para respuesta')
    assert.equal(m.ocupado(JID), false)
    assert.equal(almacen.obtenerChat(JID).historial.at(-1).rol, 'cliente', 'su mensaje sigue siendo el último, por contestar')
    assert.ok(!almacen.obtenerChat(JID).empujonHorario, 'no se marca como enviado')
  } finally {
    [ajustes.esperaAntesDeResponderSegundos, ajustes.variacionEsperaSegundos] = antes
  }
})
