// Regla de marca y distribuidor (decisión del dueño, 2026-12-19), con el ajustes.qa.json REAL
// (Impact Enterprises, Royal QA Beta y APC Millenium en el mismo servicio):
//   (a) una conversación normal no nombra distribuidor ni compañía y usa «distribuidor autorizado
//       de la compañía» cuando corresponde;
//   (b) ante «¿qué compañía es?» responde Royal Prestige;
//   (c) ante «¿quién es el distribuidor?» no da ningún nombre.
// Claves, teléfonos y respuestas de la IA ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const ANUNCIO_GEORGIA = '120250298843000757'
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
const { ajustes, cargarInstrucciones } = await import('../config.js')
const almacen = await import('../almacen.js')
const calendario = await import('../calendario.js')
const zonas = await import('../zonas.js')
const crm = await import('../crm.js')
const marca = await import('../marca.js')
const { crearManejador } = await import('../manejador.js')
const { usarClienteIA } = await import('../agente.js')
const { DateTime } = await import('luxon')

const FRASE = 'distribuidor autorizado de la compañía'
// Lo que nunca debe ver el prospecto ni el grupo (sin importar mayúsculas)
const PROHIBIDOS = [/carlos/i, /aguirre/i, /tom[aá]s/i, /flores/i, /impact enterprises/i, /apc/i, /millen+ium/i, /\bImpact\b/]
const sinNombres = (t) => PROHIBIDOS.every(r => !r.test(t))
// El prompt lista las zonas por su id interno (p. ej. id "apc-georgia"), que el modelo necesita para
// guardar_ubicacion y no es texto para el cliente; fuera de eso, el prompt tampoco nombra distribuidores.
const sinNombresPrompt = (t) => sinNombres(t.replace(/id "[^"]+"/g, 'id ""'))

let sistemas = []
function iaFalsa (respuestas) {
  let i = 0
  sistemas = []
  usarClienteIA({
    messages: {
      create: async (args) => {
        sistemas.push(typeof args.system === 'string' ? args.system : JSON.stringify(args.system))
        return respuestas[Math.min(i++, respuestas.length - 1)]
      }
    }
  })
}
const herramienta = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
function io () {
  const avisos = []
  const enviados = []
  return {
    avisos,
    enviados,
    enviarTexto: async (jid, texto) => { enviados.push({ jid, texto }) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async (texto, extras = [], grupos = []) => { avisos.push({ texto, extras, grupos }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
const esperar = (ms) => new Promise(r => setTimeout(r, ms))
const alCliente = (salida, jid) => salida.enviados.filter(e => e.jid === jid).map(e => e.texto).join('\n')

/** Prospecto de Georgia (APC) que llegó por el anuncio GA-A */
async function prospectoGeorgia (m, jid, texto = 'Hola, quiero mi regalo', nombre = 'Ana Prueba') {
  await m.procesar(mensaje({ jid, id: 'a' + Math.random(), texto, nombre, anuncio: { id: ANUNCIO_GEORGIA, titulo: 'Reclama tu regalo', cuerpo: 'Si vives en Norcross, agenda tu cita en casa' } }), 'notify')
  assert.equal(almacen.obtenerChat(jid).workspaceId, 'apc')
}

test('R01 (a): las instrucciones compartidas y la regla no nombran a ningún distribuidor', () => {
  const base = cargarInstrucciones()
  assert.ok(sinNombres(base), 'negocio.md + estilo.md sin nombres de distribuidor')
  assert.ok(base.includes(FRASE))
  assert.doesNotMatch(base, /no digas el nombre de la marca/i, 'la regla vieja de esconder la marca ya no está')
  const regla = marca.reglaDistribuidor({ historial: [] })
  assert.ok(sinNombres(regla))
  assert.ok(regla.includes(`«${FRASE}»`))
  assert.match(regla, /Solo si el cliente pregunta explícitamente qué compañía/)
  assert.doesNotMatch(regla, /AHORA/, 'sin pregunta, no hay instrucción de decir la compañía')
})

test('R02 (a): en los tres workspaces del servicio el prompt empieza con la regla y no lleva nombres', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const casos = [
    { jid: '15550501001@s.whatsapp.net', ws: 'apc', anuncio: { id: ANUNCIO_GEORGIA, titulo: 'Reclama tu regalo', cuerpo: 'Norcross' } },
    { jid: '15550501002@s.whatsapp.net', ws: 'qa-alpha', anuncio: { id: 'x1', titulo: 'QAALPHA Cocina', cuerpo: 'Dallas' } },
    { jid: '15550501003@s.whatsapp.net', ws: 'qa-beta', anuncio: { id: 'x2', titulo: 'QABETA Cocina', cuerpo: 'Atlanta' } }
  ]
  const probados = []
  for (const c of casos) {
    await m.procesar(mensaje({ jid: c.jid, id: 'p' + c.ws, texto: 'Hola, vivo en mi ciudad 75201', anuncio: c.anuncio }), 'notify')
    const chat = almacen.obtenerChat(c.jid)
    if (chat.workspaceId !== c.ws) continue // el ruteo por anuncio de prueba lo cubren otras pruebas
    probados.push(c.ws)
    iaFalsa([textoIA('¡Hola! Soy Sofía 😊 ¿Cuál es tu nombre?')])
    await m.contestar(c.jid)
    assert.equal(sistemas.length, 1, c.ws)
    assert.ok(sistemas[0].startsWith('## REGLA DE MARCA Y DISTRIBUIDOR'), c.ws + ': la regla va primero')
    assert.ok(sinNombresPrompt(sistemas[0]), c.ws + ': el prompt no nombra distribuidores')
    assert.doesNotMatch(sistemas[0], /del equipo de/i)
  }
  console.log('R02 probó:', probados.join(', '))
  assert.ok(probados.includes('apc'))
})

test('R03 (a): si la IA se equivoca y nombra al distribuidor o a la compañía, el cliente no lo ve', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550502001@s.whatsapp.net'
  await prospectoGeorgia(m, JID)
  iaFalsa([textoIA('¡Hola! Soy Sofía, del equipo de Carlos Aguirre 😊 Somos de APC Millenium, distribuidores de Royal Prestige.\n\nLa cita la atiende Carlos o Tomás. ¿Cuál es tu nombre?')])
  await m.contestar(JID)
  const texto = alCliente(salida, JID)
  assert.ok(texto.length > 0)
  assert.ok(sinNombres(texto), texto)
  assert.doesNotMatch(texto, /royal prestige/i, 'no preguntó por la compañía: no se dice')
  assert.ok(texto.includes(FRASE), texto)
  // y el historial guarda lo que de verdad salió
  const bot = almacen.obtenerChat(JID).historial.filter(h => h.rol === 'bot').map(h => h.texto).join('\n')
  assert.ok(sinNombres(bot))
})

test('R04 (a): la cita de Georgia se avisa al grupo sin nombres de distribuidor y el recordatorio dice solo «Sofía»', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso((l) => ({ status: 200, body: { success: true, prospectId: 'L-1', appointmentId: 'A1' } }))
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550503001@s.whatsapp.net'
  await prospectoGeorgia(m, JID)
  // compuerta de la cita: antes de agendar, ya eligió su regalo (aquí, el premio sorpresa)
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('apc-georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' })
  const inicio = libre.sugerencias?.[0]?.inicio
  assert.ok(inicio)
  iaFalsa([
    herramienta('guardar_ubicacion', { ciudad: 'Norcross', estado: 'GA', codigo_postal: '30071', zona: 'apc-georgia' }),
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Ana Prueba', inicio, direccion: '1 Calle Falsa, Norcross, GA 30071', ciudad: 'Norcross', notas: 'Que la atienda Carlos Aguirre' }),
    textoIA('Listo, quedó tu cita.')
  ])
  await m.procesar(mensaje({ jid: JID, id: 'b2', texto: 'Norcross GA 30071, 1 Calle Falsa', nombre: 'Ana Prueba' }), 'notify')
  await m.contestar(JID)
  const cita = almacen.listarCitas().find(c => c.chatId === JID)
  assert.ok(cita, 'se agendó')
  assert.equal(cita.atiende, 'Carlos Aguirre', 'el dato interno de capacidad se conserva')
  const alGrupo = salida.avisos.filter(a => a.grupos.includes('apc Millenium group'))
  const avisoCita = alGrupo.find(a => /Nueva cita agendada/.test(a.texto))
  assert.ok(avisoCita, 'el aviso de la cita llega al grupo')
  assert.ok(alGrupo.every(a => sinNombres(a.texto)), alGrupo.map(a => a.texto).join('\n---\n'))
  assert.doesNotMatch(avisoCita.texto, /Atiende:|— atiende el/, 'el aviso corto no lleva la línea «atiende el distribuidor» (Tomas, 2026-12-20)')
  assert.match(avisoCita.texto, /Ana Prueba/, 'el nombre del prospecto sí va')
  // notas para Royal Sales IA (CRM) y para el calendario: tampoco nombran al distribuidor
  const notas = crm.citaParaCrm(cita, 'mañana').notes
  assert.ok(sinNombres(notas), notas)
  assert.match(notas, /Atiende: distribuidor autorizado de la compañía/)

  // recordatorio del día anterior
  const tz = 'America/New_York'
  const manana = DateTime.now().setZone(tz).plus({ days: 1 }).set({ hour: 22, minute: 0, second: 0, millisecond: 0 })
  almacen.agregarCita({
    id: 'cR04', chatId: JID, telefono: '15550503001', nombre: 'Ana Prueba', ciudad: 'Norcross', notas: '', workspaceId: 'apc',
    direccion: '1 Calle Falsa, Norcross, GA 30071', modalidad: 'presencial', meetEnlace: '',
    inicio: manana.toISO(), fin: manana.plus({ minutes: 40 }).toISO(), zona: 'apc-georgia', zonaNombre: 'Georgia',
    zonaHoraria: tz, tzCliente: tz, estadoUS: 'GA', codigoPostal: '30071', atiende: 'Carlos Aguirre',
    eventoId: null, estado: 'agendada', creada: 0, recordatorio: null, confirmacion: null
  })
  const antes = ajustes.recordatorio
  ajustes.recordatorio = { ...(antes || {}), activo: true, hora: '00:00' }
  salida.enviados.length = 0
  try { await m.revisarRecordatorios() } finally { ajustes.recordatorio = antes }
  const recordatorio = alCliente(salida, JID)
  assert.match(recordatorio, /Soy Sofía 😊/, recordatorio)
  assert.ok(sinNombres(recordatorio), recordatorio)
  assert.doesNotMatch(recordatorio, /equipo de/i)
})

test('R05 (b): ante «¿qué compañía es?» el prompt pide decir Royal Prestige y la respuesta sale tal cual', async () => {
  for (const pregunta of ['¿Qué compañía es?', 'cual es la empresa?', 'What company is this?']) assert.ok(marca.preguntaPorCompania(pregunta), pregunta)
  for (const normal of ['Hola, quiero mi regalo', 'vivo en Norcross 30071', '¿cuánto dura la cita?']) assert.equal(marca.preguntaPorCompania(normal), false, normal)

  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550504001@s.whatsapp.net'
  await prospectoGeorgia(m, JID, 'Hola, ¿qué compañía es?')
  iaFalsa([textoIA('Es Royal Prestige 😊 En la cita el distribuidor autorizado de la compañía te muestra todo con calma. ¿Cuál es tu nombre?')])
  await m.contestar(JID)
  assert.match(sistemas[0], /AHORA: el cliente acaba de preguntar qué compañía es\. CONTESTA ESO PRIMERO[^\n]*distribuidor autorizado de Royal Prestige y el regalo es sin compromiso/)
  assert.ok(sinNombresPrompt(sistemas[0]))
  const texto = alCliente(salida, JID)
  assert.match(texto, /Es Royal Prestige/)
  assert.ok(sinNombres(texto), texto)
  // aun habiendo preguntado la compañía, si la IA nombra al distribuidor, se quita
  iaFalsa([textoIA('Royal Prestige, y te atiende Carlos Aguirre de APC Millenium.')])
  salida.enviados.length = 0
  await m.procesar(mensaje({ jid: JID, id: 'c2', texto: 'ok gracias' }), 'notify')
  await m.contestar(JID)
  const otra = alCliente(salida, JID)
  assert.match(otra, /Royal Prestige/)
  assert.ok(sinNombres(otra), otra)
  assert.doesNotMatch(sistemas[0], /AHORA: el cliente acaba de preguntar/, 'la instrucción de este turno no se repite')
  assert.match(sistemas[0], /ya preguntó por la compañía/)
})

test('R06 (c): ante «¿quién es el distribuidor?» no se da ningún nombre', async () => {
  for (const pregunta of ['¿Quién es el distribuidor?', 'como se llama el distribuidor', 'Who is the distributor?']) assert.ok(marca.preguntaPorDistribuidor(pregunta), pregunta)

  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550505001@s.whatsapp.net'
  await prospectoGeorgia(m, JID, '¿Quién es el distribuidor?')
  iaFalsa([textoIA('El distribuidor es Carlos Aguirre, de APC Millenium 😊 ¿Te queda mejor entre semana o el fin de semana?')])
  await m.contestar(JID)
  assert.match(sistemas[0], /AHORA: el cliente preguntó quién es el distribuidor\. No des ningún nombre/)
  assert.doesNotMatch(sistemas[0], /AHORA: el cliente acaba de preguntar qué compañía/)
  const texto = alCliente(salida, JID)
  assert.ok(sinNombres(texto), texto)
  assert.ok(texto.includes(FRASE), texto)
  assert.doesNotMatch(texto, /royal prestige/i)
})

test('R07: el filtro respeta el nombre del propio prospecto y las palabras comunes', () => {
  const f = marca.sinNombresDistribuidor
  assert.equal(f('¡Hola Carlos! Soy Sofía 😊', { nombresCliente: ['Carlos Pérez'] }), '¡Hola Carlos! Soy Sofía 😊')
  assert.equal(f('Hola, soy Sofía, del equipo de Tomás Flores'), 'Hola, soy Sofía, del equipo del distribuidor autorizado de la compañía')
  assert.equal(f('The visit is with Carlos Aguirre.', { idioma: 'en' }), 'The visit is with the authorized distributor of the company.')
  assert.equal(f('What impact does cooking have?', { idioma: 'en' }), 'What impact does cooking have?')
  assert.equal(f('Es Royal Prestige', { permitirCompania: true }), 'Es Royal Prestige')
  assert.equal(f('Es Royal Prestige'), 'Es la compañía')
  assert.equal(f('*PRUEBA APC* confirmó su cita', { nombresCliente: ['PRUEBA APC'] }), '*PRUEBA APC* confirmó su cita')
})
