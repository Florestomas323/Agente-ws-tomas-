// Lo mismo en el servicio royal-cita-ia-apc (ajustes.apc.json, una sola cuenta: APC): el
// prospecto entra a Royal Sales IA desde el primer contacto y se va completando en el mismo
// registro; el grupo "apc Millenium group" solo recibe la cita completa, una vez.
// Claves y teléfonos ficticios; fetch y la IA son falsos.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje } from './entorno.js'

const CLAVE_APC = 'rsw_' + 'c'.repeat(39) + '3'
preparar({ ajustes: 'ajustes.apc.json', env: { CRM_CLAVE_APC: CLAVE_APC } })
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes, config } = await import('../config.js')
const zonas = await import('../zonas.js')
const calendario = await import('../calendario.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const crm = await import('../crm.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false
ajustes.ofertas = [] // sin la mecánica propia del Sombrero: aquí se prueba la elección de regalo

const herramienta = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
function iaFalsa (respuestas) {
  let i = 0
  usarClienteIA({ messages: { create: async (p) => p.model === config.modeloSimple ? herramienta('escalar') : respuestas[Math.min(i++, respuestas.length - 1)] } })
}
const esperar = (ms) => new Promise(r => setTimeout(r, ms))
async function vaciarCrm () {
  for (let i = 0; i < 100 && almacen.colaCrm().length; i++) { await crm.procesarColaCrm(async () => {}); await esperar(5) }
}

test('P06 APC (servicio royal-cita-ia-apc): registro desde el primer contacto, mismo registro hasta la cita, y un solo aviso al grupo con la cita completa', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550909001@s.whatsapp.net'
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L-APC' } }))
  const avisos = []
  const m = crearManejador({
    enviarTexto: async () => {},
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async (texto, extras = [], grupos = [], op = {}) => { avisos.push({ texto, extras, grupos, sinDueno: Boolean(op.sinDueno) }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  })
  let n = 0
  const turno = async (texto, respuestas, anuncio) => {
    iaFalsa(respuestas)
    await m.procesar(mensaje({ jid: JID, id: 'a' + (++n), texto, anuncio, nombre: 'Perfil WA' }), 'notify')
    await m.contestar(JID)
    await vaciarCrm()
  }
  const leads = () => llamadas.filter(l => l.url.endsWith('/api/website/leads'))
  const alGrupo = () => avisos.filter(a => a.grupos.includes('apc Millenium group'))

  await turno('Quiero mi regalo', [textoIA('¡Hola! Soy Sofía 😊 ¿Cómo te llamas?')], { titulo: 'Regalo Georgia', cuerpo: 'Agenda tu cita en Georgia' })
  assert.equal(leads().length, 1, 'registrado desde el primer contacto')
  assert.equal(leads()[0].body.phone, '+15550909001')
  assert.equal(leads()[0].headers['X-Integration-Key'], CLAVE_APC, 'con la clave de APC')
  assert.equal(alGrupo().length, 0, 'prospecto nuevo: nada al grupo')

  await turno('Soy Rosa Prueba', [herramienta('guardar_nombre', { nombre: 'Rosa Prueba' }), textoIA('¡Gracias, Rosa! ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa?')])
  assert.equal(leads().at(-1).body.name, 'Rosa Prueba')
  await turno('Sorpresa', [herramienta('guardar_eleccion_regalo', { eleccion: 'sorpresa' }), textoIA('¡Perfecto! ¿En qué ciudad vives y tu código postal?')])
  await turno('Norcross 30071', [herramienta('guardar_ubicacion', { ciudad: 'Norcross', estado: 'GA', codigo_postal: '30071', zona: 'georgia' }), textoIA('¿Qué día te queda mejor?')])
  assert.equal(leads().at(-1).body.zip, '30071')
  assert.equal(alGrupo().length, 0, 'ni por regalo ni por ubicación')

  const inicio = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' }).sugerencias[0].inicio
  await turno('El primero, 7 Calle Tres, Norcross GA 30071', [herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio, direccion: '7 Calle Tres, Norcross GA 30071', ciudad: 'Norcross' }), textoIA('¡Listo!')])
  await turno('Gracias, confirmo', [herramienta('confirmar_cita', {}), textoIA('¡Gracias!')])

  assert.deepEqual([...new Set(llamadas.map(l => l.body.externalId))], ['wa:' + JID], 'un solo registro')
  assert.ok(llamadas.some(l => l.body.event === 'appointment_scheduled' && l.body.prospectId === 'L-APC'), 'la cita en el mismo prospecto')
  assert.equal(alGrupo().length, 1, 'un solo aviso al grupo')
  // plantilla corta (Tomas, 2026-12-20): una línea por dato, nada repetido
  assert.match(alGrupo()[0].texto, /^🗓️ \*Nueva cita agendada\*\n👤 Rosa Prueba\n📅 \S+ \d+ de \S+, \d+:\d\d [ap]\. m\.\n📱 .+\n📍 7 Calle Tres, Norcross GA 30071\n🎁 Premio sorpresa[^\n]*$/)
  assert.ok(!/Carlos Aguirre/.test(alGrupo()[0].texto), 'sin nombre de distribuidor')
  assert.equal(avisos.filter(a => a.grupos.length).length, 1)
  // avisos personales apagados en ajustes.apc.json: el del grupo es el único, sin Tomás ni Carlos
  assert.equal(ajustes.avisosPersonales, false)
  assert.ok(ajustes.zonas.every(z => !z.avisarA?.length), 'sin números personales en las zonas')
  assert.equal(avisos.length, 1, 'un solo aviso en todo el flujo: ' + JSON.stringify(avisos.map(a => a.texto.slice(0, 30))))
  assert.deepEqual([avisos[0].extras, avisos[0].sinDueno], [[], true])
})

test('P09 APC (servicio royal-cita-ia-apc): «Q compania es» en la elección de horario → contesta la compañía y retoma los horarios, sin nombrar al distribuidor', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550909009@s.whatsapp.net'
  fetchFalso()
  const enviados = []
  const m = crearManejador({ enviarTexto: async (j, t) => { enviados.push(t) }, escribiendo: async () => {}, dormir: async () => {}, avisar: async () => {}, esIdDelBot: () => false, esChatPropio: () => false, conectado: () => true })
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550909009', nombreReal: 'Jose Prueba', zona: 'georgia', ciudad: 'Norcross', estadoUS: 'GA', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  const horarios = 'Tengo disponible el sábado a las 11:00 a. m. o el domingo a las 2:00 p. m. ¿Cuál te queda mejor?'
  almacen.agregarAlHistorial(JID, 'bot', horarios, Date.now() - 60_000)
  iaFalsa([textoIA(horarios)]) // la falla real: la IA repite los horarios
  await m.procesar(mensaje({ jid: JID, id: 'qc1', texto: 'Q compania es', nombre: 'Jose' }), 'notify')
  await m.contestar(JID)
  assert.deepEqual(enviados, [`Es de parte de un distribuidor autorizado de Royal Prestige 😊 y tu regalo es sin compromiso. ${horarios}`])
  assert.ok(!/Carlos|Aguirre|APC|Millenium/i.test(enviados[0]))
})

test('P10 APC (servicio royal-cita-ia-apc): mala experiencia anterior → no se cierra como no interesado; empatía, garantía y retoma la cita', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550909010@s.whatsapp.net'
  fetchFalso()
  const enviados = []
  const sistemas = []
  const m = crearManejador({ enviarTexto: async (j, t) => { enviados.push(t) }, escribiendo: async () => {}, dormir: async () => {}, avisar: async () => {}, esIdDelBot: () => false, esChatPropio: () => false, conectado: () => true })
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550909010', nombreReal: 'Jose Prueba', zona: 'georgia', ciudad: 'Norcross', estadoUS: 'GA', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  almacen.agregarAlHistorial(JID, 'bot', 'Tengo disponible el sábado a las 11:00 a. m. o el domingo a las 2:00 p. m. ¿Cuál te queda mejor?', Date.now() - 60_000)
  const respuesta = '¡Qué mal que hayas pasado por eso! 😔 Te entiendo. Con nosotros es diferente: el distribuidor o la distribuidora autorizada que te visite SÍ te entrega el regalo que ganaste, ahí mismo en la cita. Somos una oficina muy seria en eso. ¿Te parece si te aparto la visita y lo compruebas?'
  const guion = [herramienta('marcar_no_interesado', {}), textoIA(respuesta)]
  let i = 0
  usarClienteIA({ messages: { create: async (p) => { sistemas.push(p.system); return guion[Math.min(i++, guion.length - 1)] } } })
  await m.procesar(mensaje({ jid: JID, id: 'me1', texto: 'No gracias, la otra vez me hicieron lo mismo, había ganado también y sí vino el vendedor pero nunca me entregó nada', nombre: 'Jose' }), 'notify')
  await m.contestar(JID)
  assert.match(sistemas[0], /AHORA: el cliente cuenta una MALA EXPERIENCIA ANTERIOR/)
  assert.equal(almacen.obtenerChat(JID).noInteresado, undefined)
  assert.deepEqual(enviados, [respuesta])
  assert.ok(!/Carlos|Aguirre|APC|Millenium/i.test(enviados[0]))
})

test('P11 APC (servicio royal-cita-ia-apc): no contesta si su pareja podrá estar → a las 2 h sale el cierre con el día y la hora de su cita, una sola vez', async () => {
  const { DateTime, Settings } = await import('luxon')
  const pareja = await import('../pareja.js')
  almacen._reiniciarParaPruebas()
  const JID = '15550909011@s.whatsapp.net'
  fetchFalso()
  const enviados = []
  const m = crearManejador({ enviarTexto: async (j, t) => { enviados.push(t) }, escribiendo: async () => {}, dormir: async () => {}, avisar: async () => {}, esIdDelBot: () => false, esChatPropio: () => false, conectado: () => true })
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550909011', nombreReal: 'Rosa Prueba', zona: 'georgia', ciudad: 'Norcross', estadoUS: 'GA', codigoPostal: '30071', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  const tz = 'America/New_York'
  const inicio = DateTime.now().setZone(tz).plus({ days: 7 }).set({ weekday: 1, hour: 18, minute: 0, second: 0, millisecond: 0 })
  const cita = { id: 'cP11', chatId: JID, telefono: '15550909011', nombre: 'Rosa Prueba', ciudad: 'Norcross', direccion: '12 Calle Ficticia, Norcross, GA 30071', modalidad: 'presencial', inicio: inicio.toISO(), fin: inicio.plus({ minutes: 40 }).toISO(), zona: 'georgia', zonaHoraria: tz, tzCliente: tz, estado: 'agendada', creada: Date.now(), recordatorio: null, confirmacion: null }
  almacen.agregarCita(cita)
  const t = Date.now() - 2.5 * 3600_000
  almacen.agregarAlHistorial(JID, 'cliente', '12 Calle Ficticia, Norcross, GA 30071', t - 60_000)
  almacen.agregarAlHistorial(JID, 'bot', '¿Tu esposo podrá estar presente en la cita? 😊', t)
  iaFalsa([textoIA('no debería usarse')])
  const doce = DateTime.now().setZone(tz).set({ hour: 12, minute: 0 }).toMillis()
  Settings.now = () => doce
  try {
    await m.revisarSeguimientos()
    await m.revisarSeguimientos()
  } finally {
    Settings.now = () => Date.now()
  }
  assert.deepEqual(enviados, [pareja.textoCierrePareja(cita, 'es')])
  assert.match(enviados[0], /^No pasa nada 😊 Nos vemos el lunes \d+ de \w+ a las 6:00 p\. m\./)
})

test('P12 APC (servicio royal-cita-ia-apc): con dirección + fecha y hora se avisa al grupo sin esperar a la pareja; su «no» actualiza el aviso y el mismo registro', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550909012@s.whatsapp.net'
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L-APC12' } }))
  const avisos = []
  const enviados = []
  const m = crearManejador({ enviarTexto: async (j, t) => { enviados.push(t) }, escribiendo: async () => {}, dormir: async () => {}, avisar: async (texto, extras = [], grupos = []) => { avisos.push({ texto, grupos }) }, esIdDelBot: () => false, esChatPropio: () => false, conectado: () => true })
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550909012', nombreReal: 'Rosa Prueba', zona: 'georgia', ciudad: 'Norcross', estadoUS: 'GA', codigoPostal: '30071', aceptoDemo: Date.now() })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' })
  let n = 0
  const turno = async (texto, respuestas) => {
    iaFalsa(respuestas)
    await m.procesar(mensaje({ jid: JID, id: 'p12' + (++n), texto, nombre: 'Perfil WA' }), 'notify')
    await m.contestar(JID)
    await vaciarCrm()
  }
  m.asegurarWorkspace(JID) // como al llegar su primer mensaje: el chat queda en el workspace de APC
  // ya eligió su regalo (premio sorpresa): con dirección + fecha y hora la cita está completa
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  await turno('El primero, 5 Calle Dos, Norcross GA 30071', [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio: libre.sugerencias[0].inicio, direccion: '5 Calle Dos, Norcross GA 30071', ciudad: 'Norcross' }),
    textoIA('¡Listo, quedó tu cita! ¿Tu esposo podrá estar presente en la cita? 😊')
  ])
  const grupo = () => avisos.filter(a => a.grupos.includes('apc Millenium group'))
  assert.equal(grupo().length, 1, 'aviso al grupo en cuanto agenda')
  assert.match(grupo()[0].texto, /\n🎁 \S/)
  assert.doesNotMatch(grupo()[0].texto, /por definir/)
  await turno('No, él no va a poder', [textoIA('¿Seguro? Lo ideal es que estén los dos.')])
  assert.match(enviados.at(-1), /^No pasa nada 😊 Nos vemos el /)
  assert.equal(grupo().length, 2)
  assert.match(grupo()[1].texto, /^🔄 \*Cita actualizada\*\n[\s\S]*\n👫 Su pareja no estará en la cita$/)
  assert.equal(almacen.listarCitas().filter(c => c.chatId === JID).length, 1)
  const ls = llamadas.filter(l => l.url.endsWith('/api/website/leads'))
  assert.ok(ls.every(l => l.body.externalId === 'wa:' + JID))
  assert.equal(ls.at(-1).body.answers.pareja_en_cita, 'No estará')
  assert.equal(llamadas.filter(l => l.url.endsWith('/leads/status') && l.body.event === 'appointment_scheduled').length, 1)
})
