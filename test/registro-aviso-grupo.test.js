// Registro progresivo en Royal Sales IA y aviso al grupo SOLO con la cita completa.
// Configuración real del servicio royal-cita-ia-qa (ajustes.qa.json): Impact (qa-alpha, grupo
// "impact enterprises meta ads") y APC (apc, grupo "apc Millenium group"). Claves y teléfonos
// ficticios; fetch y la IA son falsos.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const CLAVE_APC = 'rsw_' + 'c'.repeat(39) + '3'
const CLAVE_IMPACT = 'rsw_' + 'd'.repeat(39) + '4'
const ANUNCIO_GEORGIA = '120250298855290757'
const GRUPO_IMPACT = 'impact enterprises meta ads'
const GRUPO_APC = 'apc Millenium group'

preparar({
  ajustes: 'ajustes.qa.json',
  env: {
    APP_ENV: 'qa',
    STRICT_TENANT_ROUTING: 'true',
    NUMERO_WHATSAPP: '16823811576',
    CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA,
    CRM_CLAVE_QA_IMPACT: CLAVE_IMPACT,
    CRM_CLAVE_QA_BETA: CLAVE_BETA,
    CRM_CLAVE_QA_APC: CLAVE_APC
  }
})
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes, config } = await import('../config.js')
const zonas = await import('../zonas.js')
const calendario = await import('../calendario.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador, faltaParaAvisoGrupo, regaloDeCita, lineaRegalo } = await import('../manejador.js')
const crm = await import('../crm.js')
const ruleta = await import('../ruleta.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false

const herramienta = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
/** IA falsa: Haiku siempre pasa a Sonnet (no gasta respuestas); Sonnet devuelve en orden */
function iaFalsa (respuestas) {
  let i = 0
  usarClienteIA({
    messages: {
      create: async (p) => p.model === config.modeloSimple
        ? herramienta('escalar')
        : respuestas[Math.min(i++, respuestas.length - 1)]
    }
  })
}
function io () {
  const avisos = []
  const enviados = []
  return {
    avisos,
    enviados,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async (texto, extras = [], grupos = [], op = {}) => { avisos.push({ texto, extras, grupos, sinDueno: Boolean(op.sinDueno) }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
const esperar = (ms) => new Promise(r => setTimeout(r, ms))
async function vaciarCrm () {
  for (let i = 0; i < 100 && almacen.colaCrm().length; i++) {
    await crm.procesarColaCrm(async () => {})
    await esperar(5)
  }
}
const alGrupo = (salida, grupo) => salida.avisos.filter(a => a.grupos.includes(grupo))
const conGrupo = (salida) => salida.avisos.filter(a => a.grupos.length)
/** Avisos personales: los que irían a Tomás («Mis notas») o a números de la zona */
const personales = (salida) => salida.avisos.filter(a => !a.sinDueno || a.extras.length || !a.grupos.length)
const leads = (llamadas, jid) => llamadas.filter(l => l.url.endsWith('/api/website/leads') && l.body.externalId === 'wa:' + jid)
const estados = (llamadas) => llamadas.filter(l => l.url.endsWith('/api/website/leads/status'))

let n = 0
/** Un mensaje del cliente y la respuesta de Sofía (la IA falsa ya preparada) */
async function turno (m, jid, texto, respuestas) {
  if (respuestas) iaFalsa(respuestas)
  await m.procesar(mensaje({ jid, id: 'm' + (++n), texto, nombre: 'Perfil WA' }), 'notify')
  await m.contestar(jid)
  await vaciarCrm()
}

/** Flujo completo con el orden acordado; devuelve lo que pasó en cada paso */
async function flujoCompleto ({ jid, tel, primerMensaje, anuncio, ciudad, estado, zip, zona, grupo }) {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L-' + tel, appointmentId: 'A1' } }))
  const salida = io()
  const m = crearManejador(salida)
  const pasos = {}

  // 1) primer contacto: todavía sin nombre, ciudad ni regalo
  iaFalsa([textoIA('¡Hola! Soy Sofía 😊 Gracias por escribir. ¿Cómo te llamas?')])
  await m.procesar(mensaje({ jid, id: 'm' + (++n), texto: primerMensaje, anuncio, nombre: 'Perfil WA' }), 'notify')
  await m.contestar(jid)
  await vaciarCrm()
  pasos.primerContacto = { leads: leads(llamadas, jid).length, lead: leads(llamadas, jid).at(-1)?.body, conGrupo: conGrupo(salida).length, avisos: salida.avisos.length }
  pasos.primerContacto.personales = personales(salida).length

  // 2) nombre
  await turno(m, jid, 'Me llamo Ana Prueba', [
    herramienta('guardar_nombre', { nombre: 'Ana Prueba' }),
    textoIA('¡Mucho gusto, Ana! ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa? Cualquiera de los dos te lo entregamos en la visita, sin compromiso.')
  ])
  pasos.nombre = { lead: leads(llamadas, jid).at(-1)?.body, conGrupo: conGrupo(salida).length }

  // 3) elige el premio sorpresa
  await turno(m, jid, 'El premio sorpresa', [herramienta('guardar_eleccion_regalo', { eleccion: 'sorpresa' }), textoIA('¡Perfecto! ¿En qué ciudad vives y cuál es tu código postal?')])
  pasos.regalo = { lead: leads(llamadas, jid).at(-1)?.body, conGrupo: conGrupo(salida).length, avisos: salida.avisos.length }

  // 4) ciudad y código postal
  await turno(m, jid, `Vivo en ${ciudad} ${zip}`, [herramienta('guardar_ubicacion', { ciudad, estado, codigo_postal: zip, zona }), textoIA('¡Gracias! ¿Qué día te queda mejor?')])
  pasos.ubicacion = { lead: leads(llamadas, jid).at(-1)?.body, conGrupo: conGrupo(salida).length }

  // 5) cita completa
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId(zona), modalidad: 'presencial', tzCliente: estado === 'GA' ? 'America/New_York' : 'America/Chicago' })
  const inicio = libre.sugerencias?.[0]?.inicio
  assert.ok(inicio, JSON.stringify(libre).slice(0, 200))
  await turno(m, jid, `El primer horario, en 123 Calle de Prueba, ${ciudad}, ${estado} ${zip}`, [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Ana Prueba', inicio, direccion: `123 Calle de Prueba, ${ciudad}, ${estado} ${zip}`, ciudad }),
    textoIA('¡Listo! Quedó tu cita.')
  ])
  pasos.cita = { grupo: alGrupo(salida, grupo), conGrupo: conGrupo(salida) }

  // 6) después: más mensajes y la confirmación no vuelven a avisar al grupo
  await turno(m, jid, 'Gracias, sí confirmo mi cita', [herramienta('confirmar_cita', {}), textoIA('¡Gracias por confirmar!')])
  pasos.final = { grupo: alGrupo(salida, grupo), conGrupo: conGrupo(salida) }
  return { llamadas, salida, pasos, chat: almacen.obtenerChat(jid) }
}

for (const caso of [
  { nombre: 'Impact', jid: '15550808001@s.whatsapp.net', tel: '15550808001', primerMensaje: 'Hola, vi el anuncio QAALPHA y quiero mi regalo', anuncio: { titulo: 'QAALPHA regalo', cuerpo: 'Agenda tu cita' }, ciudad: 'Dallas', estado: 'TX', zip: '75201', zona: 'qa-alpha-tx', grupo: GRUPO_IMPACT, workspace: 'qa-alpha', clave: CLAVE_IMPACT },
  { nombre: 'APC', jid: '15550808002@s.whatsapp.net', tel: '15550808002', primerMensaje: 'Quiero mi regalo', anuncio: { id: ANUNCIO_GEORGIA, titulo: 'Reclama tu regalo', cuerpo: 'Si vives en Norcross o Lawrenceville, agenda tu cita en casa' }, ciudad: 'Norcross', estado: 'GA', zip: '30071', zona: 'apc-georgia', grupo: GRUPO_APC, workspace: 'apc', clave: CLAVE_APC }
]) {
  test(`P01 ${caso.nombre}: registro progresivo en Royal Sales IA (un solo registro) y un único aviso al grupo con la cita completa`, async () => {
    const { llamadas, salida, pasos, chat } = await flujoCompleto(caso)
    assert.equal(chat.workspaceId, caso.workspace)

    // (a) entra a Royal Sales IA desde el primer contacto, con su teléfono y sin ciudad ni nombre real
    assert.ok(pasos.primerContacto.leads >= 1, 'el prospecto queda registrado desde el primer mensaje')
    const p = pasos.primerContacto.lead
    assert.equal(p.phone, '+' + caso.tel)
    assert.equal(p.externalId, 'wa:' + caso.jid)
    assert.equal(p.city, undefined, 'todavía no se sabe su ciudad')
    assert.equal(p.zip, undefined)
    // … y se va EDITANDO en ese mismo registro
    assert.equal(pasos.nombre.lead.name, 'Ana Prueba', 'el nombre llega a su registro')
    assert.equal(pasos.regalo.lead.answers.eleccion_regalo, ruleta.textoEleccion('sorpresa'), 'su elección de regalo')
    assert.equal(pasos.ubicacion.lead.city, caso.ciudad, 'su ciudad')
    assert.equal(pasos.ubicacion.lead.zip, caso.zip, 'su código postal')
    const cita = estados(llamadas).find(l => l.body.event === 'appointment_scheduled')
    assert.ok(cita, 'los datos de la cita van a su registro')
    assert.equal(cita.body.prospectId, 'L-' + caso.tel, 'sobre el mismo prospecto')
    assert.equal(cita.body.externalId, 'wa:' + caso.jid)
    assert.equal(cita.body.appointment.mode, 'in_person')
    // sin duplicados: todo con el mismo externalId y la misma clave del workspace
    const externos = new Set(llamadas.map(l => l.body.externalId))
    assert.deepEqual([...externos], ['wa:' + caso.jid], 'un solo registro por prospecto')
    assert.ok(llamadas.every(l => l.headers['X-Integration-Key'] === caso.clave), 'clave de su propio workspace')
    assert.equal(chat.crm.id, 'L-' + caso.tel)
    assert.ok(new Set(leads(llamadas, caso.jid).map(l => l.headers['Idempotency-Key'])).size === leads(llamadas, caso.jid).length, 'cada actualización es un envío distinto, nunca un alta repetida')

    // (b) nada al grupo por prospecto nuevo, elección de regalo ni ubicación
    assert.equal(pasos.primerContacto.conGrupo, 0, 'prospecto nuevo: sin aviso al grupo')
    assert.equal(pasos.primerContacto.avisos, 0, 'prospecto nuevo: ningún aviso, tampoco a Tomás')
    assert.equal(pasos.nombre.conGrupo, 0)
    assert.equal(pasos.regalo.avisos, 0, 'nombre y elección de regalo: ningún aviso, tampoco a Tomás')
    assert.equal(pasos.regalo.conGrupo, 0)
    assert.equal(pasos.ubicacion.conGrupo, 0, 'ubicación: sin grupo')

    // (c) un solo aviso al grupo, con todos los datos
    assert.equal(pasos.cita.grupo.length, 1, 'un aviso al grupo: ' + JSON.stringify(salida.avisos.map(a => [a.texto.slice(0, 40), a.grupos])))
    assert.equal(pasos.cita.conGrupo.length, 1, 'y a ningún otro grupo')
    const t = pasos.cita.grupo[0].texto
    assert.match(t, /Ana Prueba/, 'nombre')
    assert.ok(t.replace(/\D/g, '').includes(caso.tel.slice(1)), 'teléfono')
    assert.match(t, new RegExp(caso.ciudad), 'ciudad')
    assert.match(t, new RegExp(caso.zip), 'código postal')
    assert.match(t, /123 Calle de Prueba/, 'dirección')
    assert.match(t, /\d{1,2}:\d{2}/, 'fecha y hora')
    assert.match(t, /\n🎁 Premio sorpresa a domicilio/, 'su regalo')
    // plantilla corta (Tomas, 2026-12-20), igual en Impact y APC: encabezado + una línea por dato
    const lineas = t.split('\n')
    assert.deepEqual(lineas.map(l => [...l][0] === '🗓' ? '🗓️' : [...l][0]), ['🗓️', '👤', '📅', '📱', '📍', '🎁'], t)
    assert.equal(lineas[0], '🗓️ *Nueva cita agendada*')
    assert.equal(new Set(lineas).size, lineas.length, 'nada repetido')
    assert.equal((t.match(/Premio sorpresa/g) || []).length, 1, 'el regalo una sola vez')
    assert.ok(!/atiende|distribuidor|📢|Promoción|Zona|zona/i.test(t), 'sin zona, sin distribuidor, sin anuncio: ' + t)
    assert.ok(!t.includes('Impact Enterprises') && !t.includes('APC'), 'sin nombres de distribuidor')
    // la confirmación y los demás mensajes no repiten el aviso al grupo
    assert.equal(pasos.final.grupo.length, 1, 'una sola vez')
    assert.equal(pasos.final.conGrupo.length, 1)
    // avisos personales apagados (Impact y APC): el ÚNICO aviso de todo el flujo es el del grupo
    assert.deepEqual(personales(salida), [], 'nada a Tomás ni a números de la zona')
    assert.equal(salida.avisos.length, 1, 'un solo aviso en todo el flujo')
    assert.deepEqual([salida.avisos[0].grupos, salida.avisos[0].extras, salida.avisos[0].sinDueno], [[caso.grupo], [], true], 'solo al grupo, sin Tomás')
    assert.ok(almacen.listarCitas().find(c => c.chatId === caso.jid).avisoGrupo, 'la cita queda marcada como avisada')
  })
}

test('P02: condición única del aviso al grupo — qué cuenta como cita completa', () => {
  const base = { estado: 'agendada', modalidad: 'presencial', nombre: 'Ana', telefono: '15550808003', ciudad: 'Dallas', inicio: '2026-12-21T11:00:00.000-06:00', direccion: '1 Main St' }
  const chat = { telefono: '15550808003', ciudad: 'Dallas', codigoPostal: '75201', eleccionRegalo: { opcion: 'sorpresa' } }
  assert.deepEqual(faltaParaAvisoGrupo(base, chat), [])
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, nombre: '' }, chat), ['nombre'])
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, telefono: '' }, { ...chat, telefono: '' }), ['teléfono'])
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, ciudad: '' }, { ...chat, ciudad: '', codigoPostal: '' }), ['ciudad o código postal'])
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, ciudad: '' }, { ...chat, ciudad: '' }), [], 'con el código postal basta')
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, inicio: 'mañana' }, chat), ['fecha y hora'])
  assert.deepEqual(faltaParaAvisoGrupo({ ...base, direccion: '' }, chat), ['dirección'])
  // decisión de Tomas (2026-12-21 13:05 CT): el regalo NO frena el aviso; sin regalo sale «no eligió»
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'ruleta' } }), [], 'eligió ruleta pero aún no gira: sale igual')
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'sin_elegir' } }), [])
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: null }), [])
  assert.equal(lineaRegalo({ ...chat, eleccionRegalo: { opcion: 'sin_elegir' } }), '🎁 Su regalo: no eligió')
  assert.equal(lineaRegalo({ ...chat, eleccionRegalo: null }), '🎁 Su regalo: no eligió')
  assert.equal(lineaRegalo({ ...chat, eleccionRegalo: { opcion: 'ruleta' } }), '🎁 Su regalo: eligió la ruleta (todavía no la gira)')
  assert.equal(lineaRegalo(chat), '🎁 Premio sorpresa a domicilio')
  assert.equal(lineaRegalo({ regalo: { nombre: 'Licuadora', codigo: 'ABC234' } }), '🎁 Licuadora (código ABC234)')
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'ruleta' }, regalo: { nombre: 'Licuadora', codigo: 'ABC234', origen: 'ruleta' } }), [])
  assert.equal(regaloDeCita({ regalo: { nombre: 'Licuadora', codigo: 'ABC234' } }), 'Licuadora (código ABC234)')
  assert.notDeepEqual(faltaParaAvisoGrupo({ ...base, estado: 'cancelada' }, chat), [], 'cancelada: no')
  assert.notDeepEqual(faltaParaAvisoGrupo({ ...base, modalidad: 'meet' }, chat), [], 'Meet: no va al grupo')
  assert.notDeepEqual(faltaParaAvisoGrupo(null, chat), [])
})

test('P03 APC (caso en vivo 2026-12-21): agenda SIN elegir regalo → el aviso SÍ sale al grupo, con «🎁 Su regalo: no eligió», y nada a Tomás', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  const jid = '15550808024@s.whatsapp.net'
  const tel = '15550808024'
  fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L24' } }))
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: tel, nombre: 'Perfil', nombreReal: 'Rosa Prueba', zona: 'apc-georgia', ciudad: 'Atlanta', estadoUS: 'GA', codigoPostal: '30342', eleccionRegalo: { opcion: 'sin_elegir', t: Date.now() } })
  almacen.fijarWorkspace(jid, { workspaceId: 'apc', fuente: 'prueba' })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('apc-georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' })
  const inicio = libre.sugerencias[0].inicio
  await turno(m, jid, 'El primer horario, 9 Calle Uno, Edificio 5, Apto A, Atlanta GA 30342', [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio, direccion: '9 Calle Uno, Edificio 5, Apto A, Atlanta GA 30342', ciudad: 'Atlanta' }),
    textoIA('¡Listo, quedó tu cita!')
  ])
  assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1)
  const grupo = alGrupo(salida, GRUPO_APC)
  assert.equal(grupo.length, 1, 'un aviso al grupo de Georgia')
  const lineas = grupo[0].texto.split('\n')
  assert.equal(lineas[0], '🗓️ *Nueva cita agendada*')
  assert.equal(lineas[1], '👤 Rosa Prueba')
  assert.match(lineas[2], /^📅 /)
  assert.match(lineas[3], /^📱 /)
  assert.match(lineas[4], /^📍 9 Calle Uno, Edificio 5, Apto A, Atlanta GA 30342/)
  assert.equal(lineas[5], '🎁 Su regalo: no eligió')
  assert.equal(lineas.length, 6, 'el mismo formato corto, sin nada más')
  assert.deepEqual(personales(salida), [], 'nada a Tomás ni a números de la zona')
  await turno(m, jid, 'Gracias', [textoIA('¡A ti!')])
  assert.equal(alGrupo(salida, GRUPO_APC).length, 1, 'una sola vez')
})

test('P03b Impact: eligió ruleta pero todavía no la gira (sin enlace) → el aviso sale ya; al volver con su premio, sale el aviso actualizado con el premio', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = '' // ruleta sin URL: la compuerta no traba la cita, pero el premio queda pendiente
  const jid = '15550808004@s.whatsapp.net'
  const tel = '15550808004'
  fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L4' } }))
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: tel, nombre: 'Perfil', nombreReal: 'Luis Prueba', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', codigoPostal: '75201', eleccionRegalo: { opcion: 'ruleta', t: Date.now() } })
  almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('qa-alpha-tx'), modalidad: 'presencial', tzCliente: 'America/Chicago' })
  const inicio = libre.sugerencias[0].inicio
  await turno(m, jid, 'El primer horario, 9 Calle Uno, Dallas TX 75201', [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Luis Prueba', inicio, direccion: '9 Calle Uno, Dallas TX 75201', ciudad: 'Dallas' }),
    textoIA('¡Listo, quedó tu cita!')
  ])
  let grupo = alGrupo(salida, GRUPO_IMPACT)
  assert.equal(grupo.length, 1, 'el regalo pendiente no frena el aviso')
  assert.match(grupo[0].texto, /\n🎁 Su regalo: eligió la ruleta \(todavía no la gira\)$/)
  assert.deepEqual(personales(salida), [])

  iaFalsa([textoIA('¡Felicidades! Tu regalo te lo entregamos en tu cita.')])
  await turno(m, jid, `Hola, participé en la ruleta y gané: Licuadora (código ${ruleta.codigoRuleta(tel)}). Quiero agendar mi cita para recibir mi regalo.`)
  grupo = alGrupo(salida, GRUPO_IMPACT)
  assert.equal(grupo.length, 2)
  assert.match(grupo[1].texto, /^🔄 \*Cita actualizada\*\n/)
  assert.match(grupo[1].texto, /\n🎁 Licuadora \(código \w+\)$/)
  assert.equal((grupo[1].texto.match(/Licuadora/g) || []).length, 1, 'el regalo y su código una sola vez')
  assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1, 'la misma cita')
  assert.deepEqual(personales(salida), [])
  await turno(m, jid, 'Gracias', [textoIA('¡A ti!')])
  assert.equal(alGrupo(salida, GRUPO_IMPACT).length, 2, 'sin datos nuevos no se repite')
})

test('P04 APC: la cancelación de una cita ya avisada no avisa a nadie (ni al grupo ni a Tomás)', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  const jid = '15550808005@s.whatsapp.net'
  fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L5' } }))
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: '15550808005', nombreReal: 'Eva Prueba', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', codigoPostal: '30071', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  almacen.fijarWorkspace(jid, { workspaceId: 'apc', fuente: 'prueba' })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('apc-georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' })
  await turno(m, jid, 'El primer horario, 5 Calle Dos, Norcross GA 30071', [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Eva Prueba', inicio: libre.sugerencias[0].inicio, direccion: '5 Calle Dos, Norcross GA 30071', ciudad: 'Norcross' }),
    textoIA('¡Listo!')
  ])
  assert.equal(alGrupo(salida, GRUPO_APC).length, 1)
  await turno(m, jid, 'Ya no voy a poder, cancela por favor', [herramienta('cancelar_cita', { motivo: 'no puede' }), textoIA('Entendido.')])
  assert.ok(!salida.avisos.some(a => /canceló su cita/.test(a.texto)), 'la cancelación no se avisa por WhatsApp')
  assert.deepEqual(personales(salida), [])
  assert.equal(conGrupo(salida).length, 1)
})

test('P05: sincronizarProspecto registra al prospecto aunque todavía no tenga zona ni ciudad', () => {
  almacen._reiniciarParaPruebas()
  const jid = '15550808006@s.whatsapp.net'
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: '15550808006' })
  almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  crm.sincronizarProspecto(jid)
  crm.sincronizarProspecto(jid)
  const cola = almacen.colaCrm().filter(i => i.chatId === jid)
  assert.equal(cola.length, 1, 'un solo envío en camino, nunca dos altas')
  assert.equal(cola[0].tipo, 'lead')
  assert.equal(cola[0].workspaceId, 'qa-alpha')
})

test('P07 Impact y APC: si pide hablar con una persona, Tomás recibe UN aviso personal con su nombre y teléfono, y Sofía se detiene', async () => {
  for (const c of [
    { jid: '15550808011@s.whatsapp.net', tel: '15550808011', nombre: 'Iris Prueba', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', ws: 'qa-alpha', bonito: '+1 555-080-8011' },
    { jid: '15550808021@s.whatsapp.net', tel: '15550808021', nombre: 'Olga Prueba', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', ws: 'apc', bonito: '+1 555-080-8021' }
  ]) {
    almacen._reiniciarParaPruebas()
    ajustes.ofertas = []
    assert.equal(ajustes.avisosPersonales, false, 'los demás avisos personales siguen apagados')
    fetchFalso()
    const salida = io()
    const m = crearManejador(salida)
    almacen.crearOActualizarChat(c.jid, { estado: 'prospecto', telefono: c.tel, nombre: 'Perfil WA', nombreReal: c.nombre, zona: c.zona, ciudad: c.ciudad, estadoUS: c.estadoUS })
    almacen.fijarWorkspace(c.jid, { workspaceId: c.ws, fuente: 'prueba' })
    await turno(m, c.jid, 'Quiero hablar con una persona, por favor', [
      herramienta('pasar_a_humano', { motivo: 'Pidió hablar con una persona', resumen: 'Quiere hablar con alguien del equipo sobre su regalo' }),
      textoIA('¡Claro! En un momento te escribe alguien del equipo 😊')
    ])
    assert.equal(salida.avisos.length, 1, 'un solo aviso')
    const a = salida.avisos[0]
    assert.deepEqual([a.extras, a.grupos, a.sinDueno], [[], [], false], 'solo a Tomás (su WhatsApp personal), sin números de zona ni grupo')
    assert.match(a.texto, /pide hablar con una persona/)
    assert.match(a.texto, new RegExp(c.nombre), 'nombre del prospecto')
    assert.ok(a.texto.replace(/\D/g, '').includes(c.tel.slice(1)), 'teléfono del prospecto: ' + a.texto)
    assert.match(a.texto, /Motivo: Pidió hablar con una persona/)
    assert.match(a.texto, /entra tú a la conversación/)
    assert.ok(!/Carlos Aguirre|Impact Enterprises/.test(a.texto), 'sin nombres de distribuidor')
    // Sofía se detiene: el chat queda para una persona y ya no contesta
    assert.equal(almacen.obtenerChat(c.jid).estado, 'humano')
    const antes = salida.enviados.length
    let llamadasIA = 0
    usarClienteIA({ messages: { create: async () => { llamadasIA++; return textoIA('no debe salir') } } })
    await m.procesar(mensaje({ jid: c.jid, id: 'h' + (++n), texto: '¿Hola? ¿Sigue ahí alguien?' }), 'notify')
    await m.contestar(c.jid)
    assert.equal(llamadasIA, 0, 'Sofía ya no contesta')
    assert.equal(salida.enviados.length, antes)
    assert.equal(salida.avisos.length, 1, 'y no se vuelve a avisar')
  }
})

test('P08: ningún otro evento genera aviso personal a Tomás — no le interesa, límite de mensajes, errores, CRM caído, chat tomado por Tomás, ruleta sin URL', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = ''
  fetchFalso(() => ({ status: 500, body: { success: false, error: 'caído' } })) // CRM caído
  const salida = io()
  const m = crearManejador(salida)
  const nuevo = (jid, extra = {}) => {
    almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.slice(0, 11), nombreReal: 'Prueba', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', ...extra })
    almacen.fijarWorkspace(jid, { workspaceId: 'apc', fuente: 'prueba' })
  }
  // no le interesa
  nuevo('15550808031@s.whatsapp.net')
  await turno(m, '15550808031@s.whatsapp.net', 'No me interesa, gracias', [herramienta('marcar_no_interesado', { motivo: 'no le interesa' }), textoIA('Entendido, gracias.')])
  // eligió la ruleta pero no hay URL (antes: aviso a Tomás)
  nuevo('15550808032@s.whatsapp.net')
  almacen.agregarAlHistorial('15550808032@s.whatsapp.net', 'bot', '¿Prefieres girar la ruleta 🎡 o un premio sorpresa?')
  await turno(m, '15550808032@s.whatsapp.net', 'La ruleta', [herramienta('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('¡Perfecto!')])
  // límite de mensajes del día (el chat también pasa a «humano», pero NO es «pide una persona»)
  const lim = ajustes.maxRespuestasPorChatAlDia
  ajustes.maxRespuestasPorChatAlDia = 1
  nuevo('15550808033@s.whatsapp.net')
  await turno(m, '15550808033@s.whatsapp.net', 'Hola', [textoIA('¡Hola!')])
  await turno(m, '15550808033@s.whatsapp.net', 'Otra pregunta', [textoIA('Claro')])
  ajustes.maxRespuestasPorChatAlDia = lim
  assert.equal(almacen.obtenerChat('15550808033@s.whatsapp.net').estado, 'humano', 'llegó al límite')
  // error de la IA (antes: «❌ El bot no pudo contestar…»)
  nuevo('15550808034@s.whatsapp.net')
  usarClienteIA({ messages: { create: async () => { throw new Error('IA caída') } } })
  await m.procesar(mensaje({ jid: '15550808034@s.whatsapp.net', id: 'x' + (++n), texto: 'Hola, quiero mi regalo' }), 'notify')
  await m.contestar('15550808034@s.whatsapp.net')
  // Tomás toma un chat desde la app (antes: resumen a Tomás)
  nuevo('15550808035@s.whatsapp.net')
  almacen.agregarAlHistorial('15550808035@s.whatsapp.net', 'cliente', 'uno')
  almacen.agregarAlHistorial('15550808035@s.whatsapp.net', 'cliente', 'dos')
  usarClienteIA({ messages: { create: async () => textoIA('Resumen: quiere su regalo.') } })
  m.tomarChat('15550808035@s.whatsapp.net')
  await esperar(20)
  await vaciarCrm()
  assert.deepEqual(salida.avisos, [], 'ningún aviso personal: ' + JSON.stringify(salida.avisos.map(a => a.texto.slice(0, 40))))
  // y el flujo completo (P01) tampoco: prospecto nuevo, nombre, regalo, ubicación, cita y confirmación
  // solo dejan el aviso del grupo con la cita completa
})
