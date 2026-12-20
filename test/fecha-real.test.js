// Caso real (2026-12-20, domingo): Sofía escribió «El domingo te escribo para confirmar», como si
// fuera sábado. La fecha ahora se calcula en cada mensaje en la zona del prospecto (Georgia:
// America/New_York; Texas: America/Chicago), va explícita («Hoy es domingo, 20 de diciembre de
// 2026») y los días y horas que Sofía escribe se revisan antes de enviarse. Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar } from './entorno.js'

// el reloj de este archivo queda fijo en el domingo 2026-12-20 a las 11:50 a. m. de Georgia (10:50 de Texas)
const DOMINGO = Date.parse('2026-12-20T16:50:00Z')
Date.now = () => DOMINGO

preparar({ ajustes: 'ajustes.qa.json', env: { APP_ENV: 'qa', STRICT_TENANT_ROUTING: 'true', NUMERO_WHATSAPP: '16823811576' } })
const fechas = await import('../fechas.js')
const almacen = await import('../almacen.js')
const agente = await import('../agente.js')

const GA = 'America/New_York'
const TX = 'America/Chicago'
const en = (iso) => Date.parse(iso)

test('F01: domingo 20 de diciembre de 2026 en Georgia y en Texas, con el día de mañana', () => {
  for (const tz of [GA, TX]) {
    const f = fechas.fechaDeHoy(tz, DOMINGO)
    assert.equal(f.hoy, 'Hoy es domingo, 20 de diciembre de 2026', tz)
    assert.equal(f.iso, '2026-12-20')
    assert.equal(f.manana, 'lunes 21 de diciembre')
  }
  assert.equal(fechas.fechaDeHoy(GA, DOMINGO).hora, '11:50 a. m.')
  assert.equal(fechas.fechaDeHoy(TX, DOMINGO).hora, '10:50 a. m.')
})

test('F02: cerca de medianoche cada zona tiene su propio día (sábado→domingo y domingo→lunes)', () => {
  // 05:30Z del domingo: en Georgia ya es domingo 00:30, en Texas sigue el sábado 23:30
  assert.equal(fechas.fechaDeHoy(GA, en('2026-12-20T05:30:00Z')).hoy, 'Hoy es domingo, 20 de diciembre de 2026')
  assert.equal(fechas.fechaDeHoy(TX, en('2026-12-20T05:30:00Z')).hoy, 'Hoy es sábado, 19 de diciembre de 2026')
  // 05:30Z del lunes: Georgia lunes 00:30, Texas domingo 23:30
  assert.equal(fechas.fechaDeHoy(GA, en('2026-12-21T05:30:00Z')).hoy, 'Hoy es lunes, 21 de diciembre de 2026')
  assert.equal(fechas.fechaDeHoy(TX, en('2026-12-21T05:30:00Z')).hoy, 'Hoy es domingo, 20 de diciembre de 2026')
  // fin de año: el año sale bien
  assert.equal(fechas.fechaDeHoy(TX, en('2027-01-01T18:00:00Z')).hoy, 'Hoy es viernes, 1 de enero de 2027')
})

test('F03: el contexto lleva «Hoy es …» y avisa que la conversación empezó otro día', () => {
  const historial = [{ rol: 'cliente', texto: 'Hola', t: en('2026-12-19T20:00:00Z') }, { rol: 'cliente', texto: 'Stone Mountain 30088', t: DOMINGO }]
  const c = fechas.contextoFecha(GA, historial, DOMINGO)
  assert.match(c, /^Hoy es domingo, 20 de diciembre de 2026 \(son las 11:50 a\. m\., hora local del cliente, zona America\/New_York\)\. Mañana es lunes 21 de diciembre\./)
  assert.match(c, /Si algo es hoy, di «hoy» \(no «el domingo»\)/)
  assert.match(c, /La conversación empezó el sábado 19 de diciembre \(ayer\)/)
  assert.doesNotMatch(fechas.contextoFecha(GA, [{ t: DOMINGO }], DOMINGO), /La conversación empezó/, 'si empezó hoy no hay aviso')
})

test('F04: revisión de días y horas contra el calendario real y el horario de citas', () => {
  const tipos = (t, tz = TX) => fechas.revisarFechas(t, tz, DOMINGO).map(p => p.tipo)
  // el error real
  assert.deepEqual(tipos('El domingo te escribo para confirmar 😊'), ['hoy_ambiguo'])
  assert.deepEqual(tipos('El domingo te escribo para confirmar 😊', GA), ['hoy_ambiguo'])
  // día que no corresponde a la fecha, «mañana» que no es mañana
  assert.deepEqual(tipos('Te espero el lunes 22 de diciembre a las 6:00 p. m.'), ['dia_fecha'])
  assert.deepEqual(tipos('Perfecto, mañana domingo a las 3:00 p. m.'), ['hoy_manana'])
  assert.deepEqual(tipos('Today is Saturday!'), ['hoy_manana'])
  // fuera del horario: domingo solo 14:00–17:00; lunes a sábado 10:00–20:00
  assert.deepEqual(tipos('¿Te queda el domingo 27 de diciembre a las 11:00 a. m.?'), ['fuera_horario'])
  assert.deepEqual(tipos('¿Te queda el sábado 26 a las 9 de la mañana?'), ['fuera_horario'])
  assert.deepEqual(tipos('¿Te queda el martes 22 a las 8:30 p. m.?'), ['fuera_horario'])
  // lo correcto pasa
  for (const ok of [
    '¿Te queda mejor el lunes 21 de diciembre a las 6:00 p. m. o el martes 22 de diciembre a las 11:00 a. m.?',
    '¿Te queda el domingo 27 de diciembre a las 2:00 p. m.?',
    'Hoy a las 12:00 p. m. te escribo para confirmar.',
    'Mañana lunes 21 de diciembre a las 12:00 p. m. te escribo para confirmar.',
    'Does Monday, December 21 at 6 pm work for you?',
    'Nos vemos el sábado 26 de diciembre a las 10:00 a. m.'
  ]) assert.deepEqual(tipos(ok), [], ok)
  // los detalles dicen la fecha real (para la nota de corrección)
  assert.match(fechas.revisarFechas('el lunes 22', TX, DOMINGO)[0].detalle, /el 22 de diciembre de 2026 es martes/)
})

test('F05: cuándo sale el recordatorio, dicho desde hoy (o que no habrá)', () => {
  const lunes6pmTX = '2026-12-21T18:00:00.000-06:00'
  assert.equal(fechas.cuandoRecordatorio(lunes6pmTX, TX, DOMINGO), 'hoy a las 12:00 p. m.')
  // agendada el domingo después del mediodía: ese recordatorio ya no sale
  assert.equal(fechas.cuandoRecordatorio(lunes6pmTX, TX, en('2026-12-20T19:00:00Z')), '')
  assert.match(fechas.notaRecordatorio(lunes6pmTX, TX, en('2026-12-20T19:00:00Z')), /NO le digas que le escribirás antes para confirmar/)
  assert.equal(fechas.cuandoRecordatorio('2026-12-22T18:00:00.000-05:00', GA, DOMINGO), 'mañana lunes 21 de diciembre a las 12:00 p. m.')
  assert.equal(fechas.cuandoRecordatorio('2026-12-24T18:00:00.000-06:00', TX, DOMINGO), 'el miércoles 23 de diciembre a las 12:00 p. m.')
})

test('F06: sin ubicación, la hora es la del workspace (APC = Georgia; Impact = Texas)', () => {
  almacen._reiniciarParaPruebas()
  almacen.crearOActualizarChat('15550707001@s.whatsapp.net', { estado: 'prospecto', telefono: '15550707001', historial: [] })
  almacen.fijarWorkspace('15550707001@s.whatsapp.net', { workspaceId: 'apc', fuente: 'anuncio_id' })
  almacen.crearOActualizarChat('15550707002@s.whatsapp.net', { estado: 'prospecto', telefono: '15550707002', historial: [] })
  almacen.fijarWorkspace('15550707002@s.whatsapp.net', { workspaceId: 'qa-alpha', fuente: 'anuncio_id' })
  assert.equal(agente.tzDelCliente(almacen.obtenerChat('15550707001@s.whatsapp.net')), GA)
  assert.equal(agente.tzDelCliente(almacen.obtenerChat('15550707002@s.whatsapp.net')), TX)
})

test('F07: Sofía recibe «Hoy es domingo…» y, si escribe «el domingo» siendo domingo, se corrige antes de enviar', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550707003@s.whatsapp.net'
  almacen.crearOActualizarChat(JID, {
    estado: 'prospecto', telefono: '15550707003', nombreReal: 'Prospecto QA', ciudad: 'Stone Mountain', estadoUS: 'GA', codigoPostal: '30088', zona: 'apc-georgia',
    historial: [
      { rol: 'cliente', texto: 'Hola, quiero mi regalo', t: en('2026-12-19T20:00:00Z') },
      { rol: 'bot', texto: '¡Hola! ¿En qué ciudad vives y cuál es tu código postal?', t: en('2026-12-19T20:01:00Z') },
      { rol: 'cliente', texto: 'Stone mountain 30088. ¿Me escriben antes de la cita?', t: DOMINGO - 60_000 }
    ]
  })
  almacen.fijarWorkspace(JID, { workspaceId: 'apc', fuente: 'anuncio_id' })
  const llamadas = []
  const texto = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
  agente.usarClienteIA({
    messages: {
      create: async (p) => {
        llamadas.push(p)
        const ultimo = p.messages.at(-1)
        const corrige = typeof ultimo.content === 'string' && ultimo.content.includes('revisé las fechas')
        return texto(corrige ? 'Claro 😊 Hoy a las 12:00 p. m. te escribo para confirmar.' : 'Claro 😊 El domingo te escribo para confirmar.')
      }
    }
  })
  const logs = []
  const log = console.log
  console.log = (...a) => { logs.push(a.join(' ')); log(...a) }
  let r
  try { r = await agente.responder(JID) } finally { console.log = log }

  assert.equal(r.texto, 'Claro 😊 Hoy a las 12:00 p. m. te escribo para confirmar.')
  const primera = llamadas[0]
  assert.match(primera.system, /Hoy es domingo, 20 de diciembre de 2026 \(son las 11:50 a\. m\., hora local del cliente, zona America\/New_York\)/)
  assert.match(primera.system, /La conversación empezó el sábado 19 de diciembre \(ayer\)/)
  assert.doesNotMatch(primera.system, /sábado, 19 de diciembre de 2026|Hoy es sábado/, 'nunca la fecha del inicio de la conversación')
  const nota = llamadas.at(-1).messages.at(-1).content
  assert.match(nota, /Hoy es domingo, 20 de diciembre de 2026 y mañana es lunes 21 de diciembre/)
  assert.match(nota, /hoy es domingo: si es hoy, di «hoy»/)
  // el log dice tipos y conteos, nunca el teléfono ni el texto
  const linea = logs.find(l => l.startsWith('[FECHA]'))
  assert.match(linea, /tz=America\/New_York problemas=1 tipos=hoy_ambiguo corregido=si/)
  assert.ok(!logs.some(l => l.includes('15550707003') || l.includes('te escribo')), 'sin datos del cliente en el log')
})

test('F08: si la corrección no mejora, se queda el mensaje original (y una sola corrección)', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550707004@s.whatsapp.net'
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550707004', ciudad: 'Dallas', estadoUS: 'TX', zona: 'qa-alpha-tx', historial: [{ rol: 'cliente', texto: '¿Qué días tienen?', t: DOMINGO - 60_000 }] })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'anuncio_id' })
  let n = 0
  agente.usarClienteIA({ messages: { create: async () => { n++; return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tengo el lunes 22 a las 6:00 p. m.' }] } } } })
  const r = await agente.responder(JID)
  assert.equal(r.texto, 'Tengo el lunes 22 a las 6:00 p. m.')
  assert.ok(n <= 3, 'a lo más: intento simple, respuesta y una corrección')
})
