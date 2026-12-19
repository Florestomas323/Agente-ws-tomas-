// Escritura humana: «escribiendo» + pausa proporcional antes de CADA texto de Sofía al cliente,
// micro-pausa entre textos, la presencia nunca bloquea un envío y un chat no frena a los demás.
// Sin esperas reales: las pausas se registran con un `dormir` falso.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, mensaje } from './entorno.js'

preparar()
const { configEscritura, calcularPausa, calcularMicroPausa, crearEscritor } = await import('../escritura.js')
const almacen = await import('../almacen.js')
const { ajustes, config } = await import('../config.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

const CFG = configEscritura({}) // defaults
const fijo = (v) => () => v

// ---------- cálculo de pausas ----------

test('E01: defaults y variables de entorno', () => {
  assert.deepEqual(
    { activa: CFG.activa, baseMs: CFG.baseMs, msPorCaracter: CFG.msPorCaracter, minMs: CFG.minMs, maxMs: CFG.maxMs, variacion: CFG.variacion, microMinMs: CFG.microMinMs, microMaxMs: CFG.microMaxMs, refrescoMs: CFG.refrescoMs },
    { activa: true, baseMs: 1000, msPorCaracter: 40, minMs: 1500, maxMs: 8000, variacion: 0.2, microMinMs: 600, microMaxMs: 1400, refrescoMs: 8000 }
  )
  const c = configEscritura({ ESCRITURA_MIN_MS: '500', ESCRITURA_MAX_MS: '3000', ESCRITURA_MS_POR_CARACTER: '10', ESCRITURA_BASE_MS: '200', ESCRITURA_VARIACION: '0', ESCRITURA_MICROPAUSA_MIN_MS: '100', ESCRITURA_MICROPAUSA_MAX_MS: '200', ESCRITURA_REFRESCO_MS: '5000' })
  assert.deepEqual([c.minMs, c.maxMs, c.msPorCaracter, c.baseMs, c.variacion, c.microMinMs, c.microMaxMs, c.refrescoMs], [500, 3000, 10, 200, 0, 100, 200, 5000])
  for (const v of ['off', 'false', '0', 'no']) assert.equal(configEscritura({ ESCRITURA_HUMANA: v }).activa, false)
  // valores inválidos → defaults; máximo nunca menor que el mínimo
  assert.equal(configEscritura({ ESCRITURA_MIN_MS: 'abc' }).minMs, 1500)
  assert.equal(configEscritura({ ESCRITURA_MIN_MS: '9000', ESCRITURA_MAX_MS: '100' }).maxMs, 9000)
  // la app usa la configuración de entorno
  assert.equal(config.escritura.activa, true)
})

test('E02: la pausa escala con el largo y respeta mínimo y máximo', () => {
  const sinAzar = { ...CFG, variacion: 0 }
  assert.equal(calcularPausa('Hola', sinAzar), 1500, 'saludo corto: mínimo (1000 + 4×40 = 1160 → 1500)')
  assert.equal(calcularPausa('x'.repeat(50), sinAzar), 3000) // 1000 + 50×40
  assert.equal(calcularPausa('x'.repeat(100), sinAzar), 5000)
  assert.equal(calcularPausa('x'.repeat(600), sinAzar), 8000, 'mensaje muy largo: tope máximo')
  const corto = calcularPausa('¡Hola! 😊', CFG, fijo(0.5))
  const medio = calcularPausa('Perfecto, te propongo el jueves a las 5:00 pm en tu casa.', CFG, fijo(0.5))
  const largo = calcularPausa('Claro que sí. La demostración dura unos 40 minutos, la hacemos en tu cocina y al final te llevas tu regalo premium. ¿Qué día te queda mejor esta semana?', CFG, fijo(0.5))
  assert.ok(corto < medio && medio < largo, `${corto} < ${medio} < ${largo}`)
})

test('E03: variación aleatoria leve, siempre dentro de los límites', () => {
  const texto = 'x'.repeat(75) // 4000 ms sin variación
  assert.equal(calcularPausa(texto, CFG, fijo(0)), 3200) // −20 %
  assert.equal(calcularPausa(texto, CFG, fijo(0.5)), 4000)
  assert.equal(calcularPausa(texto, CFG, fijo(1)), 4800) // +20 %
  for (let i = 0; i < 200; i++) {
    const largo = Math.floor(Math.random() * 400)
    const ms = calcularPausa('x'.repeat(largo), CFG)
    assert.ok(ms >= CFG.minMs && ms <= CFG.maxMs, `${largo} caracteres → ${ms} ms`)
  }
  assert.equal(calcularMicroPausa(CFG, fijo(0)), 600)
  assert.equal(calcularMicroPausa(CFG, fijo(1)), 1400)
})

// ---------- secuencia con el escritor ----------

function escritorDePrueba ({ cfg = { ...CFG }, presencia, enviar, dormir } = {}) {
  const ev = []
  const e = crearEscritor({
    presencia: presencia || (async (jid, activo) => { ev.push(activo ? 'escribiendo' : 'pausado') }),
    enviar: enviar || (async (jid, texto) => { ev.push('envia:' + texto) }),
    dormir: dormir || (async (ms) => { ev.push('pausa:' + ms) }),
    cfg: () => cfg,
    azar: fijo(0.5)
  })
  return { ev, e }
}

test('E04: dos mensajes → escribiendo, pausa, msg 1, micro-pausa, escribiendo otra vez, pausa, msg 2', async () => {
  const { ev, e } = escritorDePrueba()
  const m1 = '¡Hola! Soy Sofía 😊'
  const m2 = '¿En qué ciudad vives y cuál es tu código postal?'
  const n = await e.escribirYEnviar('15550505001@s.whatsapp.net', [m1, m2])
  assert.equal(n, 2)
  assert.deepEqual(ev, [
    'escribiendo', 'pausa:' + calcularPausa(m1, CFG, fijo(0.5)), 'envia:' + m1,
    'pausado', 'pausa:' + calcularMicroPausa(CFG, fijo(0.5)),
    'escribiendo', 'pausa:' + calcularPausa(m2, CFG, fijo(0.5)), 'envia:' + m2
  ])
  // 1000 + 19×40 = 1760 (el emoji cuenta 2) · micro 1000 · 1000 + 48×40 = 2920
  assert.deepEqual(ev.filter(x => x.startsWith('pausa:')), ['pausa:1760', 'pausa:1000', 'pausa:2920'])
})

test('E05: un solo mensaje también lleva escribiendo + pausa', async () => {
  const { ev, e } = escritorDePrueba()
  await e.escribirYEnviar('15550505002@s.whatsapp.net', ['Ok 😊'])
  assert.deepEqual(ev, ['escribiendo', 'pausa:1500', 'envia:Ok 😊'], 'mensaje corto: pausa mínima')
})

test('E06: si la presencia falla o se cuelga, el mensaje igual sale', async () => {
  const falla = escritorDePrueba({ presencia: async () => { throw new Error('presencia caída') } })
  assert.equal(await falla.e.escribirYEnviar('j', ['uno', 'dos']), 2)
  assert.deepEqual(falla.ev.filter(x => x.startsWith('envia:')), ['envia:uno', 'envia:dos'])
  const lanzaSincrono = escritorDePrueba({ presencia: () => { throw new Error('sin socket') } })
  assert.equal(await lanzaSincrono.e.escribirYEnviar('j', ['hola']), 1)
  const colgada = escritorDePrueba({ cfg: { ...CFG, presenciaTimeoutMs: 5 }, presencia: () => new Promise(() => {}) })
  assert.equal(await colgada.e.escribirYEnviar('j', ['hola']), 1)
  assert.deepEqual(colgada.ev, ['pausa:1500', 'envia:hola'])
})

test('E07: pausa más larga que la vigencia del «escribiendo» → se renueva', async () => {
  const { ev, e } = escritorDePrueba({ cfg: { ...CFG, variacion: 0, maxMs: 20000, refrescoMs: 8000 } })
  await e.escribirYEnviar('j', ['x'.repeat(475)]) // 1000 + 475×40 = 20000 ms
  assert.deepEqual(ev, ['escribiendo', 'pausa:8000', 'escribiendo', 'pausa:8000', 'escribiendo', 'pausa:4000', 'envia:' + 'x'.repeat(475)])
})

test('E08: ESCRITURA_HUMANA=off o simularEscritura=false → escribiendo sin pausas (como antes)', async () => {
  const off = escritorDePrueba({ cfg: { ...CFG, activa: false } })
  await off.e.escribirYEnviar('j', ['a', 'b'])
  assert.deepEqual(off.ev, ['escribiendo', 'envia:a', 'escribiendo', 'envia:b'])
  const ws = escritorDePrueba()
  await ws.e.escribirYEnviar('j', ['a'], { humana: false })
  assert.deepEqual(ws.ev, ['escribiendo', 'envia:a'])
})

test('E09: el tiempo que ya estuvo «escribiendo» (la IA pensando) se descuenta del primero, nunca bajo el mínimo', async () => {
  let t = 10_000
  const ev = []
  const e = crearEscritor({
    presencia: async (j, a) => { ev.push(a ? 'escribiendo' : 'pausado') },
    enviar: async (j, x) => { ev.push('envia') },
    dormir: async (ms) => { ev.push('pausa:' + ms) },
    cfg: () => ({ ...CFG, variacion: 0 }),
    ahora: () => t
  })
  await e.escribirYEnviar('j', ['x'.repeat(100)], { yaEscribiendoDesde: t - 2000 }) // 5000 − 2000
  assert.deepEqual(ev, ['escribiendo', 'pausa:3000', 'envia'])
  ev.length = 0
  await e.escribirYEnviar('j', ['x'.repeat(100)], { yaEscribiendoDesde: t - 60_000 })
  assert.deepEqual(ev, ['escribiendo', 'pausa:1500', 'envia'])
})

test('E10: un chat en pausa de «escribiendo» no frena a otro chat', async () => {
  const enviados = []
  let soltarA
  const e = crearEscritor({
    presencia: async () => {},
    enviar: async (jid) => { enviados.push(jid) },
    dormir: (ms) => ms === -1 ? Promise.resolve() : Promise.resolve(),
    cfg: () => CFG
  })
  const lento = crearEscritor({
    presencia: async () => {},
    enviar: async (jid) => { enviados.push(jid) },
    dormir: () => new Promise(r => { soltarA = r }),
    cfg: () => CFG
  })
  const a = lento.escribirYEnviar('chatA', ['texto largo de A'])
  await e.escribirYEnviar('chatB', ['hola B'])
  assert.deepEqual(enviados, ['chatB'], 'B sale mientras A sigue «escribiendo»')
  soltarA()
  await a
  assert.deepEqual(enviados, ['chatB', 'chatA'])
})

test('E11: seguir=false corta las burbujas que faltan (sin mandar textos viejos)', async () => {
  const { ev, e } = escritorDePrueba()
  const n = await e.escribirYEnviar('j', ['uno', 'dos', 'tres'], { seguir: (i) => i < 2 })
  assert.equal(n, 2)
  assert.deepEqual(ev.filter(x => x.startsWith('envia:')), ['envia:uno', 'envia:dos'])
})

// ---------- en el manejador: respuesta principal, burbujas y seguimientos ----------

const JID = '15550505010@s.whatsapp.net'
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })

function ioRegistro ({ alDormir, escribiendo } = {}) {
  const ev = []
  return {
    ev,
    enviarTexto: async (jid, texto) => { ev.push('envia:' + texto) },
    escribiendo: escribiendo || (async (jid, activo) => { ev.push(activo ? 'escribiendo' : 'pausado') }),
    dormir: async (ms) => { ev.push('pausa'); await alDormir?.(ev) },
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}

async function prospectoQueEscribio (texto) {
  almacen._reiniciarParaPruebas()
  ajustes.simularEscritura = true
  ajustes.marcarComoLeido = false
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', workspaceId: 'qa-alpha' })
  almacen.agregarAlHistorial(JID, 'cliente', texto)
}

test('E12: respuesta en dos burbujas → cada una con escribiendo + pausa, y el indicador se apaga entre ellas', async () => {
  await prospectoQueEscribio('Hola')
  usarClienteIA({ messages: { create: async () => textoIA('¡Hola! Soy Sofía 😊\n\n¿Me compartes tu nombre?') } })
  const io = ioRegistro()
  await crearManejador(io).contestar(JID)
  assert.deepEqual(io.ev, [
    'escribiendo', // mientras la IA piensa (como antes)
    'escribiendo', 'pausa', 'envia:¡Hola! Soy Sofía 😊',
    'pausado', 'pausa', 'escribiendo', 'pausa', 'envia:¿Me compartes tu nombre?',
    'pausado' // al terminar
  ])
  const bot = almacen.obtenerChat(JID).historial.filter(h => h.rol === 'bot').map(h => h.texto)
  assert.deepEqual(bot, ['¡Hola! Soy Sofía 😊', '¿Me compartes tu nombre?'])
})

test('E13: si falla la presencia, las dos burbujas igual salen', async () => {
  await prospectoQueEscribio('Hola')
  usarClienteIA({ messages: { create: async () => textoIA('Uno\n\nDos') } })
  const io = ioRegistro({ escribiendo: async () => { throw new Error('presencia caída') } })
  await crearManejador(io).contestar(JID)
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), ['envia:Uno', 'envia:Dos'])
})

test('E14: el cliente escribe mientras Sofía escribe la 2.ª burbuja → no la manda y su mensaje queda por contestar', async () => {
  await prospectoQueEscribio('Hola')
  usarClienteIA({ messages: { create: async () => textoIA('¡Hola! Soy Sofía\n\n¿Me compartes tu nombre?') } })
  let n = 0 // pausas: 1 = escribe la 1.ª burbuja · 2 = micro-pausa · 3 = escribe la 2.ª (aquí llega el cliente)
  const io = ioRegistro({ alDormir: () => { if (++n === 3) almacen.agregarAlHistorial(JID, 'cliente', 'Soy Ana, ¿cuánto cuesta?') } })
  const m = crearManejador(io)
  await m.contestar(JID)
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), ['envia:¡Hola! Soy Sofía'])
  const h = almacen.obtenerChat(JID).historial
  assert.deepEqual(h.map(x => x.rol), ['cliente', 'bot', 'cliente'], 'orden real, sin la burbuja vieja')
  assert.equal(h.at(-1).texto, 'Soy Ana, ¿cuánto cuesta?')
})

test('E14b: si el cliente escribió mientras la IA pensaba, la respuesta sale completa como antes', async () => {
  await prospectoQueEscribio('Hola')
  usarClienteIA({ messages: { create: async () => { almacen.agregarAlHistorial(JID, 'cliente', 'Soy Ana'); return textoIA('¡Hola!\n\n¿De qué ciudad eres?') } } })
  const io = ioRegistro()
  await crearManejador(io).contestar(JID)
  assert.deepEqual(io.ev.filter(x => x.startsWith('envia:')), ['envia:¡Hola!', 'envia:¿De qué ciudad eres?'])
})

test('E15: el enlace de la promoción también va con micro-pausa + escribiendo + pausa', async () => {
  await prospectoQueEscribio('Sí, el jueves a las 5')
  ajustes.ofertas = [{ id: 'promo-qa', nombre: 'Promo QA', enlace: 'https://promo-qa.invalid/juego', mensajeEnlace: '🎁 Tu juego: {enlace}' }]
  almacen.crearOActualizarChat(JID, { oferta: 'promo-qa' })
  almacen.agregarCita({ id: 'cita-e15', chatId: JID, estado: 'agendada', inicio: new Date(Date.now() + 86400_000).toISOString(), fin: new Date(Date.now() + 90000_000).toISOString(), modalidad: 'meet' })
  let n = 0
  usarClienteIA({
    messages: {
      create: async () => ++n === 1
        ? { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'te15', name: 'enviar_experiencia', input: {} }] }
        : textoIA('¡Y ahora, lo divertido!')
    }
  })
  const io = ioRegistro()
  await crearManejador(io).contestar(JID)
  assert.deepEqual(io.ev, [
    'escribiendo',
    'escribiendo', 'pausa', 'envia:¡Y ahora, lo divertido!',
    'pausado', 'pausa', 'escribiendo', 'pausa', 'envia:🎁 Tu juego: https://promo-qa.invalid/juego',
    'pausado'
  ])
  assert.ok(almacen.obtenerChat(JID).experienciaEnviada)
  ajustes.ofertas = []
})

test('E16: los mensajes de seguimiento también llevan escribiendo + pausa en cada burbuja', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.simularEscritura = true
  ajustes.seguimiento = { horas: [24, 72], desde: '00:00', hasta: '23:59' }
  // el 2.º seguimiento (72 h) lo escribe la IA y puede ir en dos burbujas; el 1.º es fijo (ver S-pruebas)
  const hace25h = Date.now() - 73 * 3600_000
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', workspaceId: 'qa-alpha', seguimiento: { n: 1, t: Date.now() - 48 * 3600_000 } })
  almacen.agregarAlHistorial(JID, 'cliente', 'Me interesa', hace25h)
  almacen.agregarAlHistorial(JID, 'bot', '¿En qué ciudad vives?', hace25h + 1000)
  usarClienteIA({ messages: { create: async () => textoIA('¡Hola de nuevo! 😊\n\n¿Seguimos con tu cita?') } })
  const io = ioRegistro()
  await crearManejador(io).revisarSeguimientos()
  assert.deepEqual(io.ev, [
    'escribiendo', 'pausa', 'envia:¡Hola de nuevo! 😊',
    'pausado', 'pausa', 'escribiendo', 'pausa', 'envia:¿Seguimos con tu cita?',
    'pausado'
  ])
  assert.equal(almacen.obtenerChat(JID).seguimiento.n, 2)
})

test('E17: los avisos internos (dueño/grupos) no llevan pausa de escritura', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.simularEscritura = true
  const io = ioRegistro()
  const avisos = []
  io.avisar = async (texto) => { avisos.push(texto) }
  const m = crearManejador(io)
  await m.procesar(mensaje({ jid: JID, id: 'e17', texto: 'Info', anuncio: { titulo: 'QAALPHA cocina' } }), 'notify')
  assert.ok(avisos.length >= 1, 'llegó el aviso de nuevo prospecto')
  assert.deepEqual(io.ev, [], 'sin «escribiendo» ni pausas para el aviso')
})
