// Caso real (2026-12-20, Impact): una prospecta ganó un cuchillo en la ruleta, escribió dos veces
// «Quiero agendar mi cita para recibir mi regalo» y Sofía contestó «¡Felicidades por tu cuchillo! 🎉
// Te lo entregamos en la visita a tu casa, compres o no.» y se quedó ahí. Reglas de Tomas:
//   1) nunca nombrar la compra («compres o no», «buy or not»…): se dice «sin compromiso»;
//   2) tras el premio (ruleta o premio sorpresa), sacar la cita en el mismo flujo;
//   3) dudas típicas de este punto con respuestas cortas y «sin compromiso».
// Datos ficticios (teléfonos 1555…, workspaces de QA, claves falsas).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA } from './entorno.js'

preparar({ ajustes: 'ajustes.qa.json', env: { APP_ENV: 'qa', STRICT_TENANT_ROUTING: 'true', NUMERO_WHATSAPP: '16823811576', CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_IMPACT: CLAVE_ALPHA } })
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes, cargarInstrucciones } = await import('../config.js')
const agente = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const ruleta = await import('../ruleta.js')
const compromiso = await import('../compromiso.js')
const objeciones = await import('../objeciones.js')
const calendario = await import('../calendario.js')
const fechas = await import('../fechas.js')
const zonas = await import('../zonas.js')

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const uso = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const ATASCADO = '¡Felicidades por tu cuchillo! 🎉 Te lo entregamos en la visita a tu casa, compres o no.'
const REGRESO = (codigo) => `Hola, participé en la ruleta y gané: Cuchillo (código ${codigo}). Quiero agendar mi cita para recibir mi regalo.`

function io () {
  const enviados = []
  return {
    enviados,
    avisos: [],
    enviarTexto: async (jid, texto) => { enviados.push(texto) },
    enviarImagen: async (jid, m) => { enviados.push('[foto] ' + m.caption) },
    escribiendo: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true,
    dormir: async () => {}
  }
}

/** IA falsa: `responder(p)` decide qué contesta según lo que le llega; guarda cada llamada */
function iaFalsa (responder) {
  const llamadas = []
  agente.usarClienteIA({ messages: { create: async (p) => { llamadas.push(JSON.parse(JSON.stringify(p))); return responder(p, llamadas.length) } } })
  return llamadas
}
const ultimoTexto = (p) => { const c = p.messages.at(-1).content; return typeof c === 'string' ? c : JSON.stringify(c) }

function prospecto (jid, extra = {}) {
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.split('@')[0], nombre: 'Prospecto QA', nombreReal: 'Prospecto', historial: [], ...extra })
  almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'prueba' })
}

test('H01 (a): ganó Cuchillo y pide agendar → si Sofía se queda solo celebrando, se le pide el siguiente paso y sale con la ciudad/ZIP, sin nombrar la compra', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808001@s.whatsapp.net'
  prospecto(J, { eleccionRegalo: { opcion: 'ruleta', t: Date.now() } })
  const bien = '¡Felicidades por tu cuchillo! 🎉 Te lo llevamos a tu casa, sin compromiso. ¿En qué ciudad vives y cuál es tu código postal?'
  const llamadas = iaFalsa((p) => textoIA(/no avanza/.test(ultimoTexto(p)) ? bien : ATASCADO))
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'h01', texto: REGRESO(ruleta.codigoRuleta('15550808001')) }), 'notify')
  await m.contestar(J)
  assert.deepEqual(salida.enviados, [bien], 'una sola respuesta, con el siguiente paso')
  assert.ok(salida.enviados.every(t => !compromiso.mencionaCompra(t)))
  const sis = llamadas.find(l => l.system)?.system || ''
  assert.match(sis, /pasa directo a la cita: pídele su ciudad y código postal/)
  assert.match(sis, /Ya pidió agendar su cita para recibir su regalo.*NO le preguntes si quiere agendar/)
  assert.match(sis, /Tu mensaje SIEMPRE termina con esa pregunta/)
  assert.ok(llamadas.some(l => /no avanza: termina con la pregunta del siguiente paso \(pídele su ciudad y código postal/.test(ultimoTexto(l))), 'nota interna del siguiente paso')
})

test('H02 (a): con ciudad ya guardada, el siguiente paso es proponer dos horarios reales (la vuelta extra puede usar consultar_disponibilidad)', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808002@s.whatsapp.net'
  prospecto(J, { eleccionRegalo: { opcion: 'ruleta', t: Date.now() }, ciudad: 'Dallas', estadoUS: 'TX', codigoPostal: '75201', zona: 'qa-alpha-tx' })
  let pidioPaso = false
  const llamadas = iaFalsa((p) => {
    const ult = ultimoTexto(p)
    if (/no avanza/.test(ult)) { pidioPaso = true; return uso('consultar_disponibilidad', { modalidad: 'presencial' }) }
    if (pidioPaso && /sugerencias/.test(ult)) {
      const s = JSON.parse(p.messages.at(-1).content[0].content).sugerencias
      return textoIA(`Te lo llevamos a tu casa, sin compromiso. ¿Te queda mejor ${s[0].texto} o ${s[1].texto}?`)
    }
    return textoIA(ATASCADO)
  })
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'h02', texto: REGRESO(ruleta.codigoRuleta('15550808002')) }), 'notify')
  await m.contestar(J)
  assert.equal(salida.enviados.length, 1)
  assert.match(salida.enviados[0], /sin compromiso\. ¿Te queda mejor \S+ \d+ de \S+, .+ o .+\?$/)
  assert.ok(!compromiso.mencionaCompra(salida.enviados[0]))
  assert.match(llamadas[0].system, /pasa directo a la cita: usa consultar_disponibilidad \(presencial\) y propónle las dos sugerencias/)
})

test('H03 (b): la frase prohibida nunca llega al prospecto (filtro de último recurso), en español y en inglés', async () => {
  for (const [frase, esperado] of [
    ['Te lo entregamos en la visita a tu casa, compres o no.', 'Te lo entregamos en la visita a tu casa, sin compromiso.'],
    ['Además te llevas tu regalo al recibirnos, compres o no compres. ¿Te queda mejor por la tarde?', 'Además te llevas tu regalo al recibirnos, sin compromiso. ¿Te queda mejor por la tarde?'],
    ['Te lo llevamos, compre o no, sin compromiso.', 'Te lo llevamos, sin compromiso.'],
    ['Es tuyo aunque no compres nada.', 'Es tuyo, sin compromiso.']
  ]) assert.equal(compromiso.sinMencionDeCompra(frase, 'es'), esperado)
  for (const t of ['It is yours whether you buy or not!', "You get it even if you don't buy anything.", "It's yours, buy or not.", 'It is yours whether or not you purchase.']) {
    assert.ok(compromiso.mencionaCompra(t), t)
    const limpio = compromiso.sinMencionDeCompra(t, 'en')
    assert.ok(!compromiso.mencionaCompra(limpio) && /no obligation/.test(limpio), limpio)
  }
  // lo que sí vale: contestar que no tiene que comprar nada cuando lo pregunta
  for (const t of ['No tienes que comprar nada, es sin compromiso.', '¿Qué compraste?', 'You don’t have to buy anything, no obligation.']) assert.ok(!compromiso.mencionaCompra(t), t)

  // de punta a punta: aunque el modelo insista en la frase, el prospecto no la ve
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808003@s.whatsapp.net'
  prospecto(J, { eleccionRegalo: { opcion: 'ruleta', t: Date.now() } })
  iaFalsa(() => textoIA('¡Felicidades! 🎉 Te lo llevamos a tu casa, compres o no. ¿En qué ciudad vives y cuál es tu código postal?'))
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'h03', texto: REGRESO(ruleta.codigoRuleta('15550808003')) }), 'notify')
  await m.contestar(J)
  assert.deepEqual(salida.enviados, ['¡Felicidades! 🎉 Te lo llevamos a tu casa, sin compromiso. ¿En qué ciudad vives y cuál es tu código postal?'])
})

test('H04 (b): en las instrucciones de Sofía la frase solo aparece en la regla que la prohíbe', () => {
  const md = cargarInstrucciones()
  const lineas = md.split('\n').filter(l => compromiso.mencionaCompra(l))
  assert.equal(lineas.length, 1, lineas.join('\n'))
  assert.match(lineas[0], /^- \*\*Nunca nombres la compra\.\*\* Prohibido/)
  assert.match(md, /La frase correcta es \*\*«sin compromiso»\*\*/)
  // en el código, fuera de comentarios, solo la nota de corrección que la prohíbe
  for (const archivo of ['agente.js', 'manejador.js', 'ruleta.js', 'fechas.js', 'objeciones.js']) {
    const codigo = fs.readFileSync(new URL('../' + archivo, import.meta.url), 'utf8').split('\n')
      .filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).map(l => l.replace(/\s\/\/ .*$/, ''))
    const malas = codigo.filter(l => compromiso.mencionaCompra(l) && !/tipo: 'menciona_compra'/.test(l))
    assert.deepEqual(malas, [], archivo)
  }
})

test('H05 (c): premio sorpresa (Mystery Box): al elegirlo sigue con la cita en el mismo mensaje y sin nombrar la compra', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808005@s.whatsapp.net'
  prospecto(J)
  almacen.agregarAlHistorial(J, 'bot', '¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa?', Date.now() - 60_000)
  const bien = '¡Perfecto! 🎁 Tu premio sorpresa te lo llevamos a tu casa, sin compromiso. ¿En qué ciudad vives y cuál es tu código postal?'
  let eligio = false
  const llamadas = iaFalsa((p) => {
    const ult = ultimoTexto(p)
    if (!eligio) { eligio = true; return uso('guardar_eleccion_regalo', { eleccion: 'sorpresa' }) }
    return textoIA(/no avanza/.test(ult) ? bien : '¡Perfecto! 🎁 Tu premio sorpresa te lo llevamos a tu casa, compres o no.')
  })
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'h05', texto: 'El premio sorpresa, quiero agendar mi cita' }), 'notify')
  await m.contestar(J)
  assert.deepEqual(salida.enviados, [bien])
  const notaHerramienta = llamadas.map(l => JSON.stringify(l.messages)).find(t => /premio sorpresa se lo lleva/.test(t)) || ''
  assert.match(notaHerramienta, /sin compromiso \(nunca nombres la compra\), y en el MISMO mensaje sigue con la cita: pídele su ciudad y código postal/)
  // con la elección ya guardada, el contexto de Sofía empuja a la cita
  const sis = llamadas.at(-1).system
  assert.match(sis, /Eligió el premio sorpresa a domicilio: .* sin compromiso \(nunca nombres la compra\)/)
  assert.match(sis, /pasa directo a la cita: pídele su ciudad y código postal/)
  assert.ok(!compromiso.mencionaCompra(sis.replace(/^- \*\*Nunca nombres la compra.*$/m, '')))
})

test('H06 (d): dudas al agendar la visita → respuesta corta, natural y «sin compromiso», en español y en inglés', () => {
  const casos = {
    tengo_que_comprar: ['¿Tengo que comprar algo?', 'Do I have to buy anything?'],
    cuanto_dura: ['¿Cuánto dura la visita?', 'How long does it take?'],
    puede_ir_pareja: ['¿Puede estar mi esposo?', 'Can my wife be there?'],
    no_tengo_tiempo: ['No tengo tiempo', "I'm really busy"],
    por_que_en_casa: ['¿Por qué tienen que venir a mi casa?', 'Why do you have to come to my house?'],
    es_una_venta: ['¿Es una venta?', 'Is this a sales pitch?']
  }
  for (const [tipo, frases] of Object.entries(casos)) {
    for (const f of frases) assert.deepEqual(objeciones.objecionesVisita(f).map(o => o.tipo), [tipo], f)
    const r = objeciones.RESPUESTAS_VISITA[tipo]
    for (const t of [r.es, r.en]) {
      assert.ok(t.length <= 170, 'corta: ' + t)
      assert.ok(!compromiso.mencionaCompra(t), t)
      assert.ok(!/\$|\d+\s*(dólares|dollars)|precio|price/i.test(t), 'sin precios: ' + t)
    }
  }
  // «sin compromiso» donde la duda es de compra, venta o por qué en casa
  for (const tipo of ['tengo_que_comprar', 'por_que_en_casa', 'es_una_venta']) {
    assert.match(objeciones.RESPUESTAS_VISITA[tipo].es, /sin compromiso/)
    assert.match(objeciones.RESPUESTAS_VISITA[tipo].en, /no obligation/)
  }
  assert.match(objeciones.RESPUESTAS_VISITA.tengo_que_comprar.es, /^Para nada 😊 El regalo ya es tuyo por participar/)
  // la duración es la del repo (negocio.md: «unos 30 a 40 minutos»), no una inventada
  assert.match(cargarInstrucciones(), /dura unos \*\*30 a 40 minutos\*\*/)
  assert.match(objeciones.RESPUESTAS_VISITA.cuanto_dura.es, /unos 30 a 40 minutos/)
  // las respuestas tipo están en las instrucciones de Sofía (ES y EN)
  const md = cargarInstrucciones()
  for (const r of Object.values(objeciones.RESPUESTAS_VISITA)) { assert.ok(md.includes(r.es), r.es); assert.ok(md.includes(r.en), r.en) }
})

test('H07 (d): con su regalo y sin cita, si pregunta «¿tengo que comprar algo?» el contexto de Sofía trae la respuesta y que siga con la cita', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808007@s.whatsapp.net'
  prospecto(J, { regalo: { nombre: 'Cuchillo', codigo: 'QA1234', origen: 'ruleta', t: Date.now() } })
  almacen.agregarAlHistorial(J, 'bot', '¡Felicidades por tu cuchillo! 🎉 ¿En qué ciudad vives y cuál es tu código postal?', Date.now() - 60_000)
  const llamadas = iaFalsa(() => textoIA('Para nada 😊 El regalo ya es tuyo por participar. En la visita te lo entregamos, sin compromiso. ¿En qué ciudad vives y cuál es tu código postal?'))
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'h07', texto: '¿Tengo que comprar algo?' }), 'notify')
  await m.contestar(J)
  const sis = llamadas.at(-1).system
  assert.match(sis, /AHORA: ya ganó su regalo y pregunta algo antes de agendar la visita/)
  assert.match(sis, /«tengo_que_comprar»: ej\. «Para nada 😊 El regalo ya es tuyo por participar/)
  assert.equal(salida.enviados.length, 1)
  // sin regalo o con cita, esa nota no aplica
  assert.equal(objeciones.notaObjecionVisita([{ rol: 'cliente', texto: '¿Tengo que comprar algo?' }], { conRegalo: false }), '')
  assert.equal(objeciones.notaObjecionVisita([{ rol: 'cliente', texto: '¿Tengo que comprar algo?' }], { conRegalo: true, tieneCita: true }), '')
})

test('H08 (caso en vivo): el chat que se quedó trabado recibe UNA vez el siguiente paso: felicitación breve, «sin compromiso», ciudad/ZIP y dos horarios reales', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const J = '15550808008@s.whatsapp.net'
  const codigo = ruleta.codigoRuleta('15550808008')
  prospecto(J, { nombreReal: '', regalo: { nombre: 'Cuchillo', codigo, origen: 'ruleta', pideCita: true, t: Date.now() - 3600_000 }, eleccionRegalo: { opcion: 'ruleta', t: Date.now() - 7200_000 } })
  almacen.agregarAlHistorial(J, 'cliente', REGRESO(codigo), Date.now() - 40 * 60_000)
  almacen.agregarAlHistorial(J, 'bot', ATASCADO, Date.now() - 39 * 60_000)
  almacen.agregarAlHistorial(J, 'cliente', 'Quiero agendar mi cita para recibir mi regalo', Date.now() - 30 * 60_000)
  almacen.agregarAlHistorial(J, 'bot', ATASCADO, Date.now() - 29 * 60_000)
  iaFalsa(() => { throw new Error('el rescate no usa la IA') })
  const salida = io()
  const m = crearManejador(salida)
  assert.deepEqual(await m.rescatarTrasPremio(), [J])
  assert.equal(salida.enviados.length, 1)
  const t = salida.enviados[0]
  assert.match(t, /^¡Felicidades por tu cuchillo! 🎉 Te lo llevamos a tu casa junto con información de salud y nuestro catálogo nuevo, sin compromiso\. ¿En qué ciudad vives y cuál es tu código postal\? Para apartar tu visita tengo el \S+ \d+ de \S+ a las \d+:\d\d [ap]\. m\. o el \S+ \d+ de \S+ a las \d+:\d\d [ap]\. m\. ¿Cuál te queda mejor\?$/)
  assert.ok(!compromiso.mencionaCompra(t))
  // los dos horarios cumplen las reglas (horario del día, 3 h de anticipación, máximo 7 días) y el calendario real
  const tz = agente.tzDelCliente(almacen.obtenerChat(J))
  assert.equal(tz, 'America/Chicago')
  const s = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('qa-alpha-tx'), modalidad: 'presencial', tzCliente: tz }).sugerencias
  for (const x of s) assert.ok(calendario.validarHora(calendario.ahora(tz).set({}).constructor.fromISO(x.inicio), zonas.zonaPorId('qa-alpha-tx'), 'presencial').ok)
  assert.deepEqual(fechas.revisarFechas(t, tz), [], 'días y horas coherentes con el calendario')
  assert.equal(almacen.obtenerChat(J).historial.at(-1).texto, t, 'queda en su historial')
  // una sola vez
  assert.deepEqual(await m.rescatarTrasPremio(), [])
  assert.equal(salida.enviados.length, 1)
})

test('H09 (caso en vivo): no se le escribe si ya contestó algo, si ya tiene cita, si se le hizo una pregunta o si el chat lo tomó una persona', async () => {
  const base = (J, extra = {}) => {
    const codigo = ruleta.codigoRuleta(J.split('@')[0])
    prospecto(J, { regalo: { nombre: 'Cuchillo', codigo, origen: 'ruleta', t: Date.now() }, ...extra })
    almacen.agregarAlHistorial(J, 'cliente', REGRESO(codigo), Date.now() - 20 * 60_000)
    almacen.agregarAlHistorial(J, 'bot', ATASCADO, Date.now() - 19 * 60_000)
  }
  almacen._reiniciarParaPruebas()
  fetchFalso()
  iaFalsa(() => textoIA('no debería usarse'))
  const contesto = '15550808091@s.whatsapp.net'
  base(contesto)
  almacen.agregarAlHistorial(contesto, 'cliente', 'Vivo en Dallas 75201', Date.now() - 5 * 60_000)
  const pregunto = '15550808092@s.whatsapp.net'
  base(pregunto)
  almacen.agregarAlHistorial(pregunto, 'bot', '¿En qué ciudad vives?', Date.now() - 18 * 60_000)
  const pausado = '15550808093@s.whatsapp.net'
  base(pausado, { estado: 'pausado' })
  const sinCompra = '15550808094@s.whatsapp.net'
  prospecto(sinCompra, { regalo: { nombre: 'Cuchillo', origen: 'ruleta', t: Date.now() } })
  almacen.agregarAlHistorial(sinCompra, 'cliente', 'Quiero agendar mi cita', Date.now() - 20 * 60_000)
  almacen.agregarAlHistorial(sinCompra, 'bot', '¡Felicidades! 🎉', Date.now() - 19 * 60_000)
  const viejo = '15550808095@s.whatsapp.net'
  prospecto(viejo, { regalo: { nombre: 'Cuchillo', origen: 'ruleta', t: Date.now() } })
  almacen.agregarAlHistorial(viejo, 'cliente', 'Quiero agendar mi cita', Date.now() - 30 * 3600_000)
  almacen.agregarAlHistorial(viejo, 'bot', ATASCADO, Date.now() - 29 * 3600_000)
  const salida = io()
  const m = crearManejador(salida)
  assert.deepEqual(await m.rescatarTrasPremio(), [], 'ninguno tiene la huella exacta del fallo de hoy')
  assert.deepEqual(salida.enviados, [])
})

test('H10 (caso en vivo, inglés): mismo paso en inglés, «no obligation»', () => {
  almacen._reiniciarParaPruebas()
  const J = '15550808010@s.whatsapp.net'
  prospecto(J, { regalo: { nombre: 'Knife', origen: 'ruleta', t: Date.now() } })
  almacen.agregarAlHistorial(J, 'cliente', 'Hi, I played the roulette and won: Knife. I want to schedule my appointment to receive my gift.', Date.now() - 600_000)
  const t = crearManejador(io()).textoRescatePremio(almacen.obtenerChat(J))
  assert.match(t, /^Congratulations on your knife! 🎉 We'll bring it to your home along with some health tips and our new catalog, no obligation\. What city do you live in and what is your ZIP code\? To save your visit, I have \w+, \w+ \d+ at \d+:\d\d [AP]M or \w+, \w+ \d+ at \d+:\d\d [AP]M\. Which works better for you\?$/)
  assert.ok(!compromiso.mencionaCompra(t))
})
