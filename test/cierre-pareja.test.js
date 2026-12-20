// Cierre ante la pregunta de la pareja (regla de Tomás, 2026-12-20). Si el prospecto no contesta
// si su pareja podrá estar, o dice que no, Sofía no insiste: UN mensaje final con el día y la hora
// reales de su cita y se cierra. Si dice que sí, el flujo sigue como hoy.
// Configuración real del servicio royal-cita-ia-qa (Impact y APC). Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DateTime, Settings } from 'luxon'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({
  ajustes: 'ajustes.qa.json',
  env: {
    APP_ENV: 'qa',
    STRICT_TENANT_ROUTING: 'true',
    NUMERO_WHATSAPP: '16823811576',
    CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA,
    CRM_CLAVE_QA_IMPACT: 'rsw_' + 'd'.repeat(39) + '4',
    CRM_CLAVE_QA_BETA: CLAVE_BETA,
    CRM_CLAVE_QA_APC: 'rsw_' + 'c'.repeat(39) + '3'
  }
})
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const zonas = await import('../zonas.js')
const calendario = await import('../calendario.js')
const pareja = await import('../pareja.js')
const { clasificarRuta } = await import('../ruta.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false
ajustes.ofertas = []

const H = 3600_000
const PREGUNTA = '¿Tu esposo podrá estar presente en la cita? Así los dos reciben la información 😊'
const PREGUNTA_EN = 'Will your husband be able to be there too? That way you both get the information 😊'
const INSISTE = '¿Y no habrá otro día en que puedan estar los dos? Lo ideal es que estén ambos.'
const CATALOGO = /te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso\. ¡Gracias!$/
const CATALOGO_EN = /we'll share some health information and show you our new catalog, with no obligation at all\. Thank you!$/
const GRUPO_APC = 'apc Millenium group'

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const uso = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
function iaGuion (respuestas) {
  const llamadas = []
  let i = 0
  usarClienteIA({ messages: { create: async (p) => { llamadas.push({ model: p.model, system: p.system, messages: JSON.parse(JSON.stringify(p.messages)) }); return respuestas[Math.min(i++, respuestas.length - 1)] } } })
  return llamadas
}
function io () {
  const enviados = []
  const avisos = []
  return {
    enviados,
    avisos,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    enviarImagen: async (jid, m) => { enviados.push('[foto] ' + m.caption) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async (t, extras, grupos) => { avisos.push({ t, grupos: grupos || [] }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
/** Fija la hora local (luxon) en la zona del cliente; Date.now sigue real */
function horaLocal (tz, hora, minuto = 0) {
  const t = DateTime.now().setZone(tz).set({ hour: hora, minute: minuto, second: 0, millisecond: 0 }).toMillis()
  Settings.now = () => t
}
test.afterEach(() => { Settings.now = () => Date.now() })

const IMPACT = { ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Arlington', estadoUS: 'TX', zip: '76010', tz: 'America/Chicago' }
const APC = { ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', zip: '30071', tz: 'America/New_York' }

let k = 0
/**
 * Prospecto que ya eligió día y hora y dio su dirección; Sofía le preguntó por la pareja hace
 * `horas`. Con `agendada`, la cita ya está apartada (lunes a las 6:00 p. m. en su hora local).
 */
function enPregunta ({ lugar = IMPACT, idioma = 'es', horas = 0.1, agendada = true } = {}) {
  const tel = '1555090' + String(++k).padStart(4, '0')
  const jid = tel + '@s.whatsapp.net'
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: tel, nombre: 'Perfil', nombreReal: 'Rosa Prueba', zona: lugar.zona, ciudad: lugar.ciudad, estadoUS: lugar.estadoUS, codigoPostal: lugar.zip, eleccionRegalo: { opcion: 'sorpresa', t: Date.now() }, aceptoDemo: Date.now() })
  almacen.fijarWorkspace(jid, { workspaceId: lugar.ws, fuente: 'prueba' })
  let cita = null
  if (agendada) {
    const inicio = DateTime.now().setZone(lugar.tz).plus({ days: 7 }).set({ weekday: 1, hour: 18, minute: 0, second: 0, millisecond: 0 })
    cita = { id: 'c' + tel, chatId: jid, telefono: tel, nombre: 'Rosa Prueba', ciudad: lugar.ciudad, workspaceId: lugar.ws, direccion: `12 Calle Ficticia, ${lugar.ciudad}, ${lugar.estadoUS} ${lugar.zip}`, modalidad: 'presencial', inicio: inicio.toISO(), fin: inicio.plus({ minutes: 40 }).toISO(), zona: lugar.zona, zonaHoraria: lugar.tz, tzCliente: lugar.tz, estado: 'agendada', creada: Date.now(), recordatorio: null, confirmacion: null }
    almacen.agregarCita(cita)
  }
  const t = Date.now() - horas * H
  const en = idioma === 'en'
  almacen.agregarAlHistorial(jid, 'bot', en ? 'What is your full address?' : '¿Me compartes tu dirección completa?', t - 120_000)
  almacen.agregarAlHistorial(jid, 'cliente', en ? `Sure, my address is 12 Fake Street, ${lugar.ciudad}, ${lugar.estadoUS} ${lugar.zip}, thank you` : `12 Calle Ficticia, ${lugar.ciudad}, ${lugar.estadoUS} ${lugar.zip}`, t - 60_000)
  almacen.agregarAlHistorial(jid, 'bot', en ? PREGUNTA_EN : PREGUNTA, t)
  return { jid, tel, cita }
}
async function contesta (m, jid, texto) {
  await m.procesar(mensaje({ jid, id: 'r' + (++k), texto, nombre: 'Perfil' }), 'notify')
  await m.contestar(jid)
}

test('K01: reconoce la pregunta de la pareja y clasifica la respuesta; el cierre lleva el día y la hora reales (ES/EN)', () => {
  assert.ok(pareja.esPreguntaPareja(PREGUNTA) && pareja.esPreguntaPareja(PREGUNTA_EN) && pareja.esPreguntaPareja('¿Podrá acompañarte tu pareja?'))
  for (const t of ['¿Te queda mejor el sábado?', 'Tu esposo también es bienvenido.', '¿Cuál es tu dirección?']) assert.equal(pareja.esPreguntaPareja(t), false, t)
  const r = (t) => pareja.respuestaPareja([{ rol: 'bot', texto: PREGUNTA }, { rol: 'cliente', texto: t }])
  for (const t of ['No, él trabaja', 'No creo, sale tarde', 'Solo yo', 'No, he works late', "He can't", 'Only me']) assert.equal(r(t), 'no', t)
  for (const t of ['Sí', 'Sí, él va a estar', 'Los dos estaremos', 'Yes he will', 'Sure']) assert.equal(r(t), 'si', t)
  for (const t of ['ok', 'Ok gracias 👍', 'Perfecto!', 'Thanks!', '👍']) assert.equal(r(t), 'sin_respuesta', t)
  assert.equal(r('¿Cuánto dura la cita?'), 'otro')
  assert.equal(pareja.respuestaPareja([{ rol: 'bot', texto: '¿Te queda mejor el sábado?' }, { rol: 'cliente', texto: 'No' }]), null, 'otra pregunta: no aplica')
  // caso real: lunes 21 a las 6:00 p. m. (hora de Texas)
  const cita = { inicio: '2026-12-21T18:00:00.000-06:00', tzCliente: 'America/Chicago' }
  assert.equal(pareja.textoCierrePareja(cita, 'es'), 'No pasa nada 😊 Nos vemos el lunes 21 de diciembre a las 6:00 p. m. para entregarte tu regalo, y junto con el regalo te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso. ¡Gracias!')
  assert.equal(pareja.textoCierrePareja(cita, 'en'), "No problem 😊 See you on Monday, December 21 at 6:00 PM to deliver your gift, and along with your gift we'll share some health information and show you our new catalog, with no obligation at all. Thank you!")
  // respuesta «no» u «ok» → Sonnet; «sí» → como hoy
  assert.equal(clasificarRuta({ historial: [{ rol: 'bot', texto: PREGUNTA }, { rol: 'cliente', texto: 'ok' }] }).motivo, 'respuesta_pareja')
  assert.notEqual(clasificarRuta({ historial: [{ rol: 'bot', texto: PREGUNTA }, { rol: 'cliente', texto: 'Sí' }] }).motivo, 'respuesta_pareja')
})

test('K02 (1) Impact — no responde y la cita ya estaba agendada: en el 1.er seguimiento sale el cierre con su día y hora, sin IA, y nada más después', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const llamadas = iaGuion([textoIA('no debería llamarse')])
  const salida = io()
  const m = crearManejador(salida)
  const { jid, cita } = enPregunta({ lugar: IMPACT, horas: 2.5 })
  horaLocal(IMPACT.tz, 12, 10)
  await m.revisarSeguimientos()
  assert.deepEqual(salida.enviados, [pareja.textoCierrePareja(cita, 'es')])
  assert.match(salida.enviados[0], /^No pasa nada 😊 Nos vemos el lunes \d+ de \w+ a las 6:00 p\. m\. para entregarte tu regalo/)
  assert.match(salida.enviados[0], CATALOGO)
  assert.equal(llamadas.length, 0, 'el cierre es fijo: no usa la IA')
  assert.ok(almacen.obtenerChat(jid).cierrePareja?.enviado)
  // se cerró: ni a las 24 h ni a las 72 h se le vuelve a escribir, ni se pregunta otra vez por la pareja
  await m.revisarSeguimientos()
  Settings.now = () => Date.now() + 3 * 24 * H
  await m.revisarSeguimientos()
  assert.equal(salida.enviados.length, 1)
  assert.ok(salida.enviados.every(t => !/pareja|espos/i.test(t)))
})

test('K03 (1) mismos tiempos que el 1.er seguimiento: antes de 2 h o fuera de 10:00–19:00 no sale; al abrir la ventana, sí', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  iaGuion([textoIA('x')])
  const salida = io()
  const m = crearManejador(salida)
  const antes = enPregunta({ lugar: IMPACT, horas: 1.5 })
  horaLocal(IMPACT.tz, 12)
  await m.revisarSeguimientos()
  assert.equal(salida.enviados.length, 0, 'todavía no pasan 2 h')
  almacen._reiniciarParaPruebas()
  const noche = enPregunta({ lugar: APC, horas: 3 })
  horaLocal(APC.tz, 21)
  await m.revisarSeguimientos()
  assert.equal(salida.enviados.length, 0, 'fuera de la ventana espera')
  assert.equal(almacen.obtenerChat(noche.jid).cierrePareja, undefined)
  horaLocal(APC.tz, 10, 5)
  await m.revisarSeguimientos()
  assert.equal(salida.enviados.length, 1)
  assert.match(salida.enviados[0], CATALOGO)
  assert.ok(antes)
})

test('K04 (1) APC — no responde y la cita AÚN no estaba agendada: Sonnet la agenda con lo acordado, avisa al grupo y sale el cierre con la hora real', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const { jid } = enPregunta({ lugar: APC, horas: 2.2, agendada: false })
  horaLocal(APC.tz, 12)
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId(APC.zona), modalidad: 'presencial', tzCliente: APC.tz })
  const inicio = libre.sugerencias?.[0]?.inicio
  assert.ok(inicio, JSON.stringify(libre).slice(0, 200))
  const llamadas = iaGuion([
    uso('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio, direccion: '12 Calle Ficticia, Norcross, GA 30071', ciudad: 'Norcross', notas: 'No confirmó si estará la pareja' }),
    textoIA('¡Listo! ¿Tu esposo podrá estar?')
  ])
  await m.revisarSeguimientos()
  assert.match(JSON.stringify(llamadas[0].messages.at(-1)), /no contestó si su pareja podrá estar en la cita/)
  const cita = almacen.listarCitas().find(c => c.chatId === jid)
  assert.ok(cita, 'la cita quedó agendada')
  assert.deepEqual(salida.enviados, [pareja.textoCierrePareja(cita, 'es')], 'sale el cierre, no el texto de la IA')
  assert.ok(salida.avisos.some(a => a.grupos.includes(GRUPO_APC)), 'la cita completa avisa al grupo como siempre')
})

test('K05 (2) Impact — responde que NO podrá estar: aunque la IA quiera insistir, sale el cierre y no se pregunta más', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const { jid, cita } = enPregunta({ lugar: IMPACT })
  const llamadas = iaGuion([textoIA(INSISTE)])
  await contesta(m, jid, 'No, él trabaja hasta tarde ese día')
  assert.match(llamadas[0].system, /AHORA: le preguntaste si su pareja podrá estar en la cita y contestó que su pareja NO podrá estar\. NO insistas/)
  assert.deepEqual(salida.enviados, [pareja.textoCierrePareja(cita, 'es')])
  assert.ok(almacen.obtenerChat(jid).cierrePareja?.enviado)
  assert.equal(almacen.listarCitas().find(c => c.id === cita.id).estado, 'agendada', 'la cita sigue en pie')
  // si vuelve a escribir, el prompt le recuerda que ya cerró
  iaGuion([textoIA('¡Con gusto! Nos vemos 😊')])
  const ll = iaGuion([textoIA('¡Con gusto! Nos vemos 😊')])
  await contesta(m, jid, 'Gracias a ti')
  assert.match(ll.at(-1).system, /Ya le enviaste el mensaje final de confirmación de su cita: no le vuelvas a preguntar por su pareja/)
  assert.equal(salida.enviados.at(-1), '¡Con gusto! Nos vemos 😊')
})

test('K06 (2) APC en inglés — «No, he works late» sin cita agendada: Sonnet agenda y sale el cierre en inglés', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const { jid } = enPregunta({ lugar: APC, idioma: 'en', agendada: false })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId(APC.zona), modalidad: 'presencial', tzCliente: APC.tz })
  const llamadas = iaGuion([
    uso('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio: libre.sugerencias[0].inicio, direccion: '12 Calle Ficticia, Norcross, GA 30071', ciudad: 'Norcross', notas: 'Partner will not be there' }),
    textoIA('Done! Could your husband maybe join another day?')
  ])
  await contesta(m, jid, 'No, he works late that day')
  assert.match(llamadas[0].system, /agéndala YA con agendar_cita/)
  const cita = almacen.listarCitas().find(c => c.chatId === jid)
  assert.ok(cita)
  assert.deepEqual(salida.enviados, [pareja.textoCierrePareja(cita, 'en')])
  assert.match(salida.enviados[0], /^No problem 😊 See you on \w+, \w+ \d+ at \d+:\d\d (AM|PM) to deliver your gift/)
  assert.match(salida.enviados[0], CATALOGO_EN)
})

test('K07 (1) APC — contesta solo «ok gracias» (no contesta lo de la pareja): mismo cierre', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const { jid, cita } = enPregunta({ lugar: APC })
  iaGuion([textoIA(INSISTE)])
  await contesta(m, jid, 'Ok gracias 👍')
  assert.deepEqual(salida.enviados, [pareja.textoCierrePareja(cita, 'es')])
})

test('K08 (3) Impact y APC — responde que SÍ estará: el flujo sigue como hoy, sin cierre ni instrucción', async () => {
  for (const lugar of [IMPACT, APC]) {
    almacen._reiniciarParaPruebas()
    fetchFalso()
    const salida = io()
    const m = crearManejador(salida)
    const { jid } = enPregunta({ lugar })
    const normal = '¡Qué bien que estén los dos! 😊 Con la entrega de tu regalo premium para tu cocina te daremos una breve información de salud y una demostración de nuestros productos, sin compromiso. El día anterior te escribo para confirmar.'
    const llamadas = iaGuion([textoIA(normal)])
    await contesta(m, jid, 'Sí, él va a estar')
    assert.deepEqual(salida.enviados, [normal], lugar.ws)
    assert.doesNotMatch(llamadas.at(-1).system, /AHORA: le preguntaste si su pareja/)
    assert.equal(almacen.obtenerChat(jid).cierrePareja, undefined)
    // y si después se calla, tampoco sale el cierre (la pregunta ya se contestó)
    horaLocal(lugar.tz, 12)
    await m.revisarSeguimientos()
    assert.equal(salida.enviados.length, 1)
  }
})

test('K09: negocio.md (repertorio de Impact y APC) trae la regla en el paso 7 (después de agendar), con el mensaje en español e inglés', () => {
  const md = readFileSync(new URL('../negocio.md', import.meta.url), 'utf8')
  assert.ok(md.includes('"No pasa nada 😊 Nos vemos el [día] a las [hora] para entregarte tu regalo, y junto con el regalo te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso. ¡Gracias!"'))
  assert.match(md, /No problem 😊 See you on \[day\] at \[time\]/)
  assert.match(md, /paso 7: no insistas y cierra/)
})
