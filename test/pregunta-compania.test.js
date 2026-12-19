// «¿Qué compañía es?»: Sofía la contesta en ese mismo mensaje (distribuidor autorizado de Royal
// Prestige, regalo sin compromiso) y DESPUÉS retoma el paso donde iban. Caso real del
// 2026-12-19: «Q compania es» en la elección de horario, y Sofía repitió los horarios.
// Configuración real del servicio royal-cita-ia-qa (Impact y APC). Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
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
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const marca = await import('../marca.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false
ajustes.ofertas = []

const ES = 'Es de parte de un distribuidor autorizado de Royal Prestige 😊 y tu regalo es sin compromiso.'
const EN = "It's on behalf of an authorized Royal Prestige distributor 😊 and your gift comes with no obligation."
const HORARIOS = 'Tengo disponible el sábado a las 11:00 a. m. o el domingo a las 2:00 p. m. ¿Cuál te queda mejor?'
const HORARIOS_EN = 'I have Saturday at 11:00 AM or Sunday at 2:00 PM available. Which one works better for you?'
const PROHIBIDOS = [/carlos/i, /aguirre/i, /tom[aá]s/i, /impact enterprises/i, /\bapc\b/i, /millen+ium/i]
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })

function iaFalsa (texto) {
  const sistemas = []
  usarClienteIA({ messages: { create: async (p) => { sistemas.push(p.system); return textoIA(texto) } } })
  return sistemas
}
function io () {
  const enviados = []
  return {
    enviados,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
let n = 0
/** Prospecto en la elección de horario: Sofía ya le propuso dos horarios y él pregunta `pregunta` */
async function enHorarios ({ jid, ws, zona, ciudad, estadoUS, idioma = 'es', pregunta, respuestaIA }) {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.slice(0, 11), nombre: 'Jose', nombreReal: 'Jose Prueba', zona, ciudad, estadoUS, codigoPostal: '75201', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() }, aceptoDemo: Date.now() })
  almacen.fijarWorkspace(jid, { workspaceId: ws, fuente: 'prueba' })
  almacen.agregarAlHistorial(jid, 'cliente', idioma === 'en' ? 'Yes, I want the appointment' : 'Sí, quiero la cita', Date.now() - 120_000)
  almacen.agregarAlHistorial(jid, 'bot', idioma === 'en' ? HORARIOS_EN : HORARIOS, Date.now() - 60_000)
  const sistemas = iaFalsa(respuestaIA)
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid, id: 'q' + (++n), texto: pregunta, nombre: 'Jose' }), 'notify')
  await m.contestar(jid)
  return { salida, sistemas }
}

test('C01: reconoce la pregunta por la compañía en sus variantes (español abreviado e inglés) y no confunde otras', () => {
  for (const p of ['Q compania es', 'Q compañía es?', '¿Qué compañía es?', '¿De qué compañía son?', '¿De qué empresa me hablan?', 'De q empresa son', 'k compania es', 'Qué marca es',
    'what company is this?', 'which company are you from?', 'What company are you with?', 'Who are you with?']) {
    assert.ok(marca.preguntaPorCompania(p), p)
  }
  for (const p of ['Quiero mi regalo', 'Mi esposa trabaja en una empresa', 'Vivo en Dallas, q es la ciudad', 'ok', 'the company picnic', 'El sábado a las 11']) {
    assert.equal(marca.preguntaPorCompania(p), false, p)
  }
  assert.equal(marca.respuestaCompania('es'), ES)
  assert.equal(marca.respuestaCompania('en'), EN)
})

test('C02 Impact — caso Jose: «Q compania es» en la elección de horario; si la IA repite los horarios, la respuesta va primero y luego los horarios, en el mismo mensaje', async () => {
  const { salida, sistemas } = await enHorarios({ jid: '15550606001@s.whatsapp.net', ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', pregunta: 'Q compania es', respuestaIA: HORARIOS })
  assert.deepEqual(salida.enviados, [`${ES} ${HORARIOS}`], 'un solo mensaje: primero contesta, después retoma los horarios')
  assert.match(sistemas.at(-1), /AHORA: el cliente acaba de preguntar qué compañía es\. CONTESTA ESO PRIMERO/)
  assert.match(sistemas.at(-1), /retoma el paso donde iban/)
  assert.match(sistemas.at(-1), /No repitas tu mensaje anterior/)
  assert.ok(PROHIBIDOS.every(r => !r.test(salida.enviados[0])), 'sin nombres de distribuidor')
})

test('C03 Impact: si la IA ya contesta bien, sale tal cual (sin duplicar la respuesta)', async () => {
  const buena = 'Es de parte de un distribuidor autorizado de Royal Prestige 😊 y tu regalo es sin compromiso. ¿Te queda mejor el sábado a las 11:00 a. m. o el domingo a las 2:00 p. m.?'
  const { salida } = await enHorarios({ jid: '15550606002@s.whatsapp.net', ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', pregunta: '¿De qué compañía son?', respuestaIA: buena })
  assert.deepEqual(salida.enviados, [buena])
  assert.equal((salida.enviados[0].match(/Royal Prestige/g) || []).length, 1)
})

test('C04 APC: en inglés («what company is this?») contesta en inglés y retoma los horarios', async () => {
  const { salida, sistemas } = await enHorarios({ jid: '15550606003@s.whatsapp.net', ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', idioma: 'en', pregunta: 'what company is this?', respuestaIA: HORARIOS_EN })
  assert.deepEqual(salida.enviados, [`${EN} ${HORARIOS_EN}`])
  assert.ok(sistemas.at(-1).includes(EN), 'el prompt trae la respuesta tipo en inglés')
  assert.ok(PROHIBIDOS.every(r => !r.test(salida.enviados[0])))
})

test('C05 APC: «¿De qué empresa me hablan?» en español; y si no pregunta, la compañía no se dice ni se agrega nada', async () => {
  let r = await enHorarios({ jid: '15550606004@s.whatsapp.net', ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', pregunta: '¿De qué empresa me hablan?', respuestaIA: HORARIOS })
  assert.deepEqual(r.salida.enviados, [`${ES} ${HORARIOS}`])
  r = await enHorarios({ jid: '15550606005@s.whatsapp.net', ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', pregunta: 'El sábado mejor', respuestaIA: 'Perfecto, te aparto el sábado a las 11:00 a. m. con Royal Prestige.' })
  assert.deepEqual(r.salida.enviados, ['Perfecto, te aparto el sábado a las 11:00 a. m. con la compañía.'], 'no preguntó: la marca se filtra y no se agrega la respuesta tipo')
  assert.doesNotMatch(r.sistemas.at(-1), /AHORA: el cliente acaba de preguntar qué compañía/)
})

test('C06: la pregunta ya contestada no vuelve a forzar la respuesta tipo en el siguiente mensaje', () => {
  const h = [
    { rol: 'bot', texto: HORARIOS }, { rol: 'cliente', texto: 'Q compania es' },
    { rol: 'bot', texto: `${ES} ${HORARIOS}` }, { rol: 'cliente', texto: 'El sábado' }
  ]
  assert.equal(marca.preguntaCompaniaPendiente(h), false)
  assert.equal(marca.contestarCompaniaSiFalta('Listo, sábado a las 11.', h), 'Listo, sábado a las 11.')
  // dos mensajes seguidos sin contestar («Q compania es» + «?»): cuenta igual
  assert.equal(marca.preguntaCompaniaPendiente([{ rol: 'bot', texto: HORARIOS }, { rol: 'cliente', texto: 'Q compania es' }, { rol: 'cliente', texto: '?' }]), true)
})
