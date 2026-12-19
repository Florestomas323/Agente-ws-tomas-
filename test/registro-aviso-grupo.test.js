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
const { crearManejador, faltaParaAvisoGrupo, regaloDeCita } = await import('../manejador.js')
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
    textoIA('¡Mucho gusto, Ana! ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa? Cualquiera de los dos te lo entregamos en la cita, compres o no.')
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
    assert.match(t, /Su regalo: Premio sorpresa a domicilio/, 'su regalo')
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
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'ruleta' } }), ['regalo'], 'eligió ruleta pero aún no gira: falta el premio')
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'sin_elegir' } }), ['regalo'])
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: null }), ['regalo'])
  assert.deepEqual(faltaParaAvisoGrupo(base, { ...chat, eleccionRegalo: { opcion: 'ruleta' }, regalo: { nombre: 'Licuadora', codigo: 'ABC234', origen: 'ruleta' } }), [])
  assert.equal(regaloDeCita({ regalo: { nombre: 'Licuadora', codigo: 'ABC234' } }), 'Licuadora (código ABC234)')
  assert.notDeepEqual(faltaParaAvisoGrupo({ ...base, estado: 'cancelada' }, chat), [], 'cancelada: no')
  assert.notDeepEqual(faltaParaAvisoGrupo({ ...base, modalidad: 'meet' }, chat), [], 'Meet: no va al grupo')
  assert.notDeepEqual(faltaParaAvisoGrupo(null, chat), [])
})

test('P03 Impact: cita sin regalo → ningún aviso (ni grupo ni Tomás); al volver con su premio, un solo aviso al grupo', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = '' // ruleta sin URL: la compuerta no traba la cita, pero el regalo queda pendiente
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
  assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1)
  assert.equal(conGrupo(salida).length, 0, 'cita incompleta: nada al grupo')
  assert.deepEqual(salida.avisos, [], 'cita incompleta: nada a nadie (queda en Royal Sales IA)')

  // vuelve de la ruleta con su premio: ahora la cita está completa → un aviso al grupo
  iaFalsa([textoIA('¡Felicidades! Tu regalo te lo entregamos en tu cita.')])
  await turno(m, jid, `Hola, participé en la ruleta y gané: Licuadora (código ${ruleta.codigoRuleta(tel)}). Quiero agendar mi cita para recibir mi regalo.`)
  const grupo = alGrupo(salida, GRUPO_IMPACT)
  assert.equal(grupo.length, 1)
  assert.match(grupo[0].texto, /Cita lista/)
  assert.match(grupo[0].texto, /Su regalo: Licuadora \(código /)
  assert.match(grupo[0].texto, /Luis Prueba/)
  assert.equal(salida.avisos.length, 1, 'el premio en sí no se avisa: solo la cita lista al grupo')
  assert.deepEqual(personales(salida), [])
  // otro mensaje no lo repite
  await turno(m, jid, 'Gracias', [textoIA('¡A ti!')])
  assert.equal(alGrupo(salida, GRUPO_IMPACT).length, 1, 'una sola vez')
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

test('P07: con los avisos personales apagados, nada le llega a Tomás ni a «Mis notas»: ni pasar a una persona, ni «no le interesa», ni errores', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  assert.equal(ajustes.avisosPersonales, false, 'ajustes.qa.json (Impact y APC) los apaga')
  fetchFalso(() => ({ status: 500, body: { success: false, error: 'caído' } }))
  const salida = io()
  const m = crearManejador(salida)
  const j1 = '15550808011@s.whatsapp.net'
  almacen.crearOActualizarChat(j1, { estado: 'prospecto', telefono: '15550808011', nombreReal: 'Iris', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX' })
  almacen.fijarWorkspace(j1, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  await turno(m, j1, 'Quiero hablar con una persona', [herramienta('pasar_a_humano', { motivo: 'lo pidió', resumen: 'quiere una persona' }), textoIA('Claro, te escribe alguien del equipo.')])
  const j2 = '15550808012@s.whatsapp.net'
  almacen.crearOActualizarChat(j2, { estado: 'prospecto', telefono: '15550808012', nombreReal: 'Olga', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA' })
  almacen.fijarWorkspace(j2, { workspaceId: 'apc', fuente: 'prueba' })
  await turno(m, j2, 'No me interesa, gracias', [herramienta('marcar_no_interesado', { motivo: 'no le interesa' }), textoIA('Entendido, gracias.')])
  // la IA falla: antes salía «❌ El bot no pudo contestar…» a Tomás
  const j3 = '15550808013@s.whatsapp.net'
  almacen.crearOActualizarChat(j3, { estado: 'prospecto', telefono: '15550808013', zona: 'qa-alpha-tx' })
  almacen.fijarWorkspace(j3, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  usarClienteIA({ messages: { create: async () => { throw new Error('IA caída') } } })
  await m.procesar(mensaje({ jid: j3, id: 'x' + (++n), texto: 'Hola, quiero mi regalo' }), 'notify')
  await m.contestar(j3)
  await vaciarCrm()
  assert.equal(almacen.obtenerChat(j1).estado, 'humano', 'el chat queda para una persona (se ve en la app)')
  assert.deepEqual(salida.avisos, [], 'ningún aviso personal')
})
