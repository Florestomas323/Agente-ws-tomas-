// Regla de Tomás (2026-12-20): con dirección completa + fecha y hora (y nombre, teléfono y
// ciudad/ZIP) ya se agenda y se avisa al grupo, SIN esperar la respuesta de la pareja ni ningún
// otro dato. Lo que llegue después edita el MISMO registro en Royal Sales IA (sin duplicar
// prospecto ni cita) y reenvía al grupo el aviso actualizado. Configuración real del servicio
// royal-cita-ia-qa (Impact y APC). Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DateTime, Settings } from 'luxon'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const CLAVE_IMPACT = 'rsw_' + 'd'.repeat(39) + '4'
const CLAVE_APC = 'rsw_' + 'c'.repeat(39) + '3'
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
const { ajustes, config, cargarInstrucciones } = await import('../config.js')
const zonas = await import('../zonas.js')
const calendario = await import('../calendario.js')
const crm = await import('../crm.js')
const pareja = await import('../pareja.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false
ajustes.ofertas = []

const GRUPO = { 'qa-alpha': 'impact enterprises meta ads', apc: 'apc Millenium group' }
const IMPACT = { ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Arlington', estadoUS: 'TX', zip: '76010', tz: 'America/Chicago' }
const APC = { ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', zip: '30071', tz: 'America/New_York' }
const H = 3600_000

const herramienta = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
/** IA falsa: Haiku pasa a Sonnet; Sonnet devuelve en orden; guarda cada llamada */
function iaFalsa (respuestas) {
  const llamadas = []
  let i = 0
  usarClienteIA({
    messages: {
      create: async (p) => {
        if (p.model === config.modeloSimple) return herramienta('escalar')
        llamadas.push({ system: p.system, messages: JSON.parse(JSON.stringify(p.messages)) })
        return respuestas[Math.min(i++, respuestas.length - 1)]
      }
    }
  })
  return llamadas
}
const resultadoHerramienta = (llamada) => {
  const ult = llamada.messages.at(-1)
  return Array.isArray(ult.content) ? ult.content.filter(b => b.type === 'tool_result').map(b => b.content).join('\n') : ''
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
const leads = (llamadas, jid) => llamadas.filter(l => l.url.endsWith('/api/website/leads') && l.body.externalId === 'wa:' + jid)
const estados = (llamadas, evento) => llamadas.filter(l => l.url.endsWith('/api/website/leads/status') && l.body.event === evento)
test.afterEach(() => { Settings.now = () => Date.now() })

let n = 0
async function turno (m, jid, texto, respuestas) {
  const llamadasIA = respuestas ? iaFalsa(respuestas) : null
  await m.procesar(mensaje({ jid, id: 'a' + (++n), texto, nombre: 'Perfil WA' }), 'notify')
  await m.contestar(jid)
  await vaciarCrm()
  return llamadasIA
}

/**
 * Prospecto con nombre, ciudad/ZIP y regalo que ya eligió horario; da su dirección y Sofía agenda
 * en ese momento y, al final de la confirmación, pregunta por la pareja.
 */
async function agendaConDireccion (lugar, tel, { regalo = { opcion: 'sorpresa', t: Date.now() } } = {}) {
  almacen._reiniciarParaPruebas()
  const jid = tel + '@s.whatsapp.net'
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L-' + tel, appointmentId: 'A-' + tel } }))
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: tel, nombre: 'Perfil', nombreReal: 'Rosa Prueba', zona: lugar.zona, ciudad: lugar.ciudad, estadoUS: lugar.estadoUS, codigoPostal: lugar.zip, eleccionRegalo: regalo, aceptoDemo: Date.now() })
  almacen.fijarWorkspace(jid, { workspaceId: lugar.ws, fuente: 'prueba' })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId(lugar.zona), modalidad: 'presencial', tzCliente: lugar.tz })
  const inicio = libre.sugerencias[0].inicio
  const direccion = `12 Calle Ficticia, ${lugar.ciudad}, ${lugar.estadoUS} ${lugar.zip}`
  const cuando = calendario.formatoHumano(DateTime.fromISO(inicio).setZone(lugar.tz))
  const confirmacion = `¡Listo! Tu cita quedó para el ${cuando} en ${direccion}. Con la entrega de tu regalo premium para tu cocina te daremos una breve información de salud y una demostración de nuestros productos, sin compromiso. ¿Tu esposo podrá estar presente en la cita? 😊`
  const llamadasIA = await turno(m, jid, `El primer horario. Mi dirección es ${direccion}`, [
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'Rosa Prueba', inicio, direccion, ciudad: lugar.ciudad }),
    textoIA(confirmacion)
  ])
  return { jid, tel, m, salida, llamadas, llamadasIA, confirmacion, grupo: GRUPO[lugar.ws] }
}

for (const [nombre, lugar, tel] of [['Impact', IMPACT, '15550919001'], ['APC', APC, '15550919002']]) {
  test(`A01 (1) ${nombre}: con dirección + fecha y hora se agenda y se avisa al grupo en ese momento, aunque falte la respuesta de la pareja`, async () => {
    const { jid, salida, llamadas, llamadasIA, confirmacion, grupo } = await agendaConDireccion(lugar, tel)
    const citas = almacen.listarCitas().filter(c => c.chatId === jid)
    assert.equal(citas.length, 1, 'cita agendada')
    const avisos = alGrupo(salida, grupo)
    assert.equal(avisos.length, 1, 'aviso al grupo sin esperar a la pareja')
    assert.match(avisos[0].texto, /Nueva cita agendada/)
    assert.match(avisos[0].texto, /Rosa Prueba/)
    assert.match(avisos[0].texto, /12 Calle Ficticia/)
    assert.doesNotMatch(avisos[0].texto, /pareja/i, 'todavía no contestó lo de la pareja')
    assert.deepEqual(salida.avisos.filter(a => !a.grupos.length), [], 'nada personal')
    assert.equal(almacen.obtenerChat(jid).pareja, undefined)
    // (3) la pregunta de la pareja se sigue haciendo, después de agendar
    assert.match(resultadoHerramienta(llamadasIA[1]), /pregúntale con suavidad si su pareja podrá estar presente \(la cita ya quedó/)
    assert.deepEqual(salida.enviados, [confirmacion])
    assert.equal(estados(llamadas, 'appointment_scheduled').length, 1)
    assert.ok(leads(llamadas, jid).length >= 1)
  })

  test(`A02 (2) ${nombre}: la respuesta de la pareja (dato posterior) edita el mismo registro y reenvía el aviso actualizado; sin datos nuevos no se repite`, async () => {
    const { jid, m, salida, llamadas, grupo } = await agendaConDireccion(lugar, tel)
    const cita = almacen.listarCitas().find(c => c.chatId === jid)
    const leadsAntes = leads(llamadas, jid).length
    await turno(m, jid, 'No, él trabaja hasta tarde ese día', [textoIA('¿Y no habrá otro día en que puedan estar los dos?')])
    // cierre de la regla anterior (no se insiste)
    assert.equal(salida.enviados.at(-1), pareja.textoCierrePareja(cita, 'es'))
    const avisos = alGrupo(salida, grupo)
    assert.equal(avisos.length, 2, 'aviso original + actualización')
    assert.match(avisos[1].texto, /^🔄 \*Cita actualizada\*\n/)
    assert.match(avisos[1].texto, /\n👫 Su pareja no estará en la cita$/)
    assert.match(avisos[1].texto, /Rosa Prueba/)
    // mismo registro en Royal Sales IA: mismo externalId, sin otra cita
    assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1, 'la misma cita, sin duplicar')
    assert.ok(leads(llamadas, jid).length > leadsAntes, 'el registro se volvió a enviar para completarlo')
    assert.ok(leads(llamadas, jid).every(l => l.body.externalId === 'wa:' + jid), 'siempre el mismo registro')
    assert.equal(leads(llamadas, jid).at(-1).body.answers.pareja_en_cita, 'No estará')
    assert.equal(estados(llamadas, 'appointment_scheduled').length, 1, 'la cita no se vuelve a crear')
    // otro mensaje sin datos nuevos: no reenvía nada
    await turno(m, jid, 'Gracias', [textoIA('¡A ti! 😊')])
    assert.equal(alGrupo(salida, grupo).length, 2)
  })
}

test('A03 (2) APC: si dice que SÍ estará, sigue el flujo normal y el aviso se actualiza con «sí estará»', async () => {
  const { jid, m, salida, llamadas, grupo } = await agendaConDireccion(APC, '15550919003')
  const normal = '¡Qué bien que estén los dos! 😊 El día anterior te escribo para confirmar.'
  await turno(m, jid, 'Sí, él va a estar', [textoIA(normal)])
  assert.equal(salida.enviados.at(-1), normal, 'sin cierre: el flujo sigue como hoy')
  const avisos = alGrupo(salida, grupo)
  assert.equal(avisos.length, 2)
  assert.match(avisos[1].texto, /\n👫 Su pareja sí estará en la cita$/)
  assert.equal(leads(llamadas, jid).at(-1).body.answers.pareja_en_cita, 'Sí estará')
})

test('A04 (2) Impact: sin regalo la cita se agenda en el CRM y el aviso al grupo sale YA (decisión de Tomas 2026-12-21); al llegar el premio sale el aviso actualizado', async () => {
  ajustes.ruletaUrl = ''
  const tel = '15550919004'
  const { jid, m, salida, llamadas, grupo } = await agendaConDireccion(IMPACT, tel, { regalo: { opcion: 'ruleta', t: Date.now() } })
  assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1, 'la cita quedó agendada')
  assert.equal(estados(llamadas, 'appointment_scheduled').length, 1, 'y está en Royal Sales IA')
  assert.equal(alGrupo(salida, grupo).length, 1, 'el regalo pendiente no frena el aviso')
  assert.match(alGrupo(salida, grupo)[0].texto, /\n🎁 Su regalo: eligió la ruleta \(todavía no la gira\)/)
  const ruleta = await import('../ruleta.js')
  await turno(m, jid, `Hola, participé en la ruleta y gané: Licuadora (código ${ruleta.codigoRuleta(tel)}).`, [textoIA('¡Felicidades! Te lo llevamos en tu cita.')])
  const avisos = alGrupo(salida, grupo)
  assert.equal(avisos.length, 2, 'con el premio: el aviso actualizado')
  assert.match(avisos[1].texto, /^🔄 \*Cita actualizada\*/)
  assert.match(avisos[1].texto, /\n🎁 Licuadora \(código /)
  assert.doesNotMatch(avisos[1].texto, /por definir/)
  await turno(m, jid, 'Gracias', [textoIA('¡A ti!')])
  assert.equal(alGrupo(salida, grupo).length, 2, 'sin datos nuevos no se repite')
  assert.equal(estados(llamadas, 'appointment_scheduled').length, 1, 'la cita no se duplica')
})

test('A05 (3) Impact: la pareja no contesta → la cita ya estaba avisada; a las 2 h sale el cierre; el registro dice «no contestó» y el aviso corto no se reenvía', async () => {
  const { jid, m, salida, llamadas, grupo } = await agendaConDireccion(IMPACT, '15550919005')
  assert.equal(alGrupo(salida, grupo).length, 1, 'avisada desde que agendó')
  // pasan 2 h y media sin respuesta (el reloj del historial se corre hacia atrás)
  const chat = almacen.obtenerChat(jid)
  for (const h of chat.historial) h.t -= 2.5 * H
  const doce = DateTime.now().setZone(IMPACT.tz).set({ hour: 12, minute: 0 }).toMillis()
  Settings.now = () => doce
  iaFalsa([textoIA('no debería usarse')])
  await m.revisarSeguimientos()
  await vaciarCrm()
  const cita = almacen.listarCitas().find(c => c.chatId === jid)
  assert.equal(salida.enviados.at(-1), pareja.textoCierrePareja(cita, 'es'))
  // «no contestó» no es un detalle de la conversación: el aviso corto no cambia, no se reenvía
  assert.equal(alGrupo(salida, grupo).length, 1)
  assert.equal(leads(llamadas, jid).at(-1).body.answers.pareja_en_cita, 'No contestó')
  assert.equal(almacen.listarCitas().filter(c => c.chatId === jid).length, 1)
})

test('A06 (3): las instrucciones de Sofía agendan con dirección + fecha y hora y preguntan por la pareja DESPUÉS, sin que frene la cita', () => {
  const md = cargarInstrucciones()
  assert.match(md, /6\. \*\*En cuanto tengas la dirección completa y la fecha y hora\*\*.*agenda ya con `agendar_cita`.*no esperes la respuesta de la pareja ni ningún otro dato/)
  assert.match(md, /7\. Después de agendar .*pregunta si su pareja podrá estar presente.*Esta pregunta nunca frena la cita\./)
  assert.ok(md.indexOf('6. **En cuanto tengas la dirección') < md.indexOf('7. Después de agendar'))
})
