// Ritmo humano de Sofía (Impact y APC): «escribiendo» de CADA burbuja = palabras × 1,5 s
// (≈ 40 palabras por minuto), y un mensaje que sigue a otro del mismo turno nunca escribe menos de
// 10 s (nada de dos burbujas pegadas). Sin esperas reales: las pausas se registran con un dormir falso.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { preparar } from './entorno.js'

preparar()
const { configEscritura, calcularPausa, contarPalabras, crearEscritor } = await import('../escritura.js')
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador, ritmoDeAjustes } = await import('../manejador.js')

const JID = '15550808008@s.whatsapp.net'
const IMPACT = JSON.parse(fs.readFileSync('ajustes.qa.json', 'utf8'))
const APC = JSON.parse(fs.readFileSync('ajustes.apc.json', 'utf8'))
const RITMO = { ...configEscritura({}), ...ritmoDeAjustes(IMPACT) }
const palabras = (n) => Array.from({ length: n }, (_, i) => 'palabra' + i).join(' ')

/**
 * Registra la secuencia y devuelve, por cada mensaje enviado, cuánto estuvo «escribiendo» justo
 * antes (suma de los tramos entre el último «escribiendo» después de la micro-pausa y el envío).
 */
function registro () {
  const ev = []
  const porMensaje = []
  let acumulado = 0
  let escribiendo = false
  return {
    ev,
    porMensaje,
    presencia: async (jid, activo) => { ev.push(activo ? 'escribiendo' : 'pausado'); if (activo && !escribiendo) acumulado = 0; escribiendo = activo },
    dormir: async (ms) => { ev.push('pausa:' + ms); if (escribiendo) acumulado += ms },
    enviar: async (jid, texto) => { ev.push('envia:' + texto); porMensaje.push(acumulado); acumulado = 0 }
  }
}

test('T01: la constante está en los ajustes de Impact y APC (1,5 s por palabra, 10 s entre mensajes) y es configurable', () => {
  for (const aj of [IMPACT, APC]) {
    assert.equal(aj.segundosPorPalabraEscribiendo, 1.5)
    assert.equal(aj.pausaEntreMensajesSegundos, 10)
    assert.deepEqual(ritmoDeAjustes(aj), { segundosPorPalabra: 1.5, minEntreMensajesMs: 10_000, maxPalabrasMs: 90_000 })
  }
  assert.deepEqual(ritmoDeAjustes({}), { segundosPorPalabra: 1.5, minEntreMensajesMs: 10_000, maxPalabrasMs: 90_000 }, 'sin la clave: la regla acordada')
  assert.equal(ritmoDeAjustes({ segundosPorPalabraEscribiendo: 2 }).segundosPorPalabra, 2, 'Tomás la puede ajustar')
  assert.equal(ritmoDeAjustes({ segundosPorPalabraEscribiendo: 'x' }).segundosPorPalabra, 1.5, 'valor inválido → 1,5')
})

test('T02: «escribiendo» = palabras × 1,5 s (10 palabras = 15 s, 20 = 30 s), sin azar', () => {
  assert.equal(contarPalabras('¡Hola, Ana! 😊 ¿Cómo estás?'), 4, 'el emoji solo no cuenta como palabra')
  assert.equal(contarPalabras('Gira aquí: https://ruleta-cocina.vercel.app/?c=ABC234'), 3, 'el enlace cuenta como una')
  assert.equal(calcularPausa(palabras(10), RITMO, () => 0.99), 15_000)
  assert.equal(calcularPausa(palabras(20), RITMO, () => 0), 30_000)
  assert.equal(calcularPausa(palabras(7), RITMO), 10_500)
  assert.equal(calcularPausa('Ok', RITMO), 1_500, 'una palabra: 1,5 s')
  assert.equal(calcularPausa(palabras(200), RITMO), 90_000, 'tope por mensaje')
})

test('T03: entre mensajes consecutivos del mismo turno también hay «escribiendo» por largo, y nunca menos de 10 s', async () => {
  const r = registro()
  const e = crearEscritor({ ...r, cfg: () => RITMO, azar: () => 0.5 })
  const saludo = '¡Hola, Ana! Soy Sofía 😊' // 4 palabras → 6 s (primer mensaje: no hay mínimo de 10 s)
  const pregunta = palabras(10) // 15 s
  const corto = 'Te espero 😊' // 2 palabras → 3 s, pero es seguido: 10 s
  const largo = palabras(20) // 30 s
  assert.equal(await e.escribirYEnviar(JID, [saludo, pregunta, corto, largo]), 4)
  assert.deepEqual(r.porMensaje, [6_000, 15_000, 10_000, 30_000])
  // antes de cada mensaje hay «escribiendo»; entre uno y otro se apaga y vuelve (nada de burbujas pegadas)
  const indices = r.ev.map((x, i) => x.startsWith('envia:') ? i : -1).filter(i => i >= 0)
  for (let k = 1; k < indices.length; k++) {
    const entre = r.ev.slice(indices[k - 1] + 1, indices[k])
    assert.equal(entre[0], 'pausado')
    assert.ok(entre.includes('escribiendo'))
    const ms = entre.filter(x => x.startsWith('pausa:')).reduce((a, x) => a + Number(x.slice(6)), 0)
    assert.ok(ms >= 10_000, `entre el mensaje ${k} y el ${k + 1} pasan ${ms} ms`)
  }
  // las pausas largas renuevan «escribiendo» (WhatsApp lo apaga solo a los ~10 s)
  assert.ok(r.ev.filter(x => x === 'escribiendo').length > 4)
})

test('T04: el mensaje que va después de otro (p. ej. la foto con el enlace) también espera ≥ 10 s con «escribiendo»', async () => {
  const r = registro()
  const fotos = []
  const e = crearEscritor({ ...r, enviarImagen: async (jid, m) => { r.ev.push('foto:' + m.caption); fotos.push(m); r.porMensaje.push(-1) }, cfg: () => RITMO, azar: () => 0.5 })
  await e.escribirYEnviar(JID, ['¡Listo! Gírala y me cuentas 🎁'])
  const antes = r.ev.length
  await e.escribirYEnviar(JID, [{ imagen: Buffer.from('png'), caption: '🎁 Gira tu ruleta y descubre tu regalo: https://ruleta-cocina.vercel.app/?c=ABC234' }], { despuesDeOtro: true })
  const tramo = r.ev.slice(antes)
  assert.equal(tramo[0], 'pausado')
  assert.ok(tramo.includes('escribiendo'))
  const escribiendoMs = tramo.slice(tramo.indexOf('escribiendo')).filter(x => x.startsWith('pausa:')).reduce((a, x) => a + Number(x.slice(6)), 0)
  // «Gira tu ruleta y descubre tu regalo: <enlace>» = 8 palabras × 1,5 s = 12 s (≥ 10 s)
  assert.equal(escribiendoMs, 12_000)
  assert.equal(fotos.length, 1, 'la foto sale como mensaje de imagen')
})

test('T05: con Sofía de verdad (manejador + ajustes de Impact): dos burbujas del mismo turno, cada una palabras × 1,5 s, la segunda ≥ 10 s', async () => {
  almacen._reiniciarParaPruebas()
  const previos = { s: ajustes.segundosPorPalabraEscribiendo, p: ajustes.pausaEntreMensajesSegundos, sim: ajustes.simularEscritura, ofertas: ajustes.ofertas }
  Object.assign(ajustes, { segundosPorPalabraEscribiendo: IMPACT.segundosPorPalabraEscribiendo, pausaEntreMensajesSegundos: IMPACT.pausaEntreMensajesSegundos, simularEscritura: true, ofertas: [] })
  try {
    almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550808008', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
    almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
    almacen.agregarAlHistorial(JID, 'cliente', 'Hola, quiero información de la promoción')
    const b1 = '¡Hola! Soy Sofía, gracias por escribirnos 😊' // 6 palabras → 9 s
    const b2 = '¿Me compartes tu nombre?' // 4 palabras → 6 s, pero va seguida: 10 s
    usarClienteIA({ messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: b1 + '\n\n' + b2 }] }) } })
    const r = registro()
    const io = {
      enviarTexto: r.enviar,
      escribiendo: r.presencia,
      dormir: r.dormir,
      avisar: async () => {},
      esIdDelBot: () => false,
      esChatPropio: () => false,
      conectado: () => true
    }
    await crearManejador(io).contestar(JID)
    assert.deepEqual(r.ev.filter(x => x.startsWith('envia:')), ['envia:' + b1, 'envia:' + b2])
    // la primera ya «escribía» mientras la IA pensaba (casi nada en la prueba): ≈ 9 s; la segunda 10 s
    assert.ok(r.porMensaje[0] >= 8_900 && r.porMensaje[0] <= 9_000, String(r.porMensaje[0]))
    assert.equal(r.porMensaje[1], 10_000)
  } finally {
    Object.assign(ajustes, { segundosPorPalabraEscribiendo: previos.s, pausaEntreMensajesSegundos: previos.p, simularEscritura: previos.sim, ofertas: previos.ofertas })
  }
})
