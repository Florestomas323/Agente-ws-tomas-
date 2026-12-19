// Objeción «mala experiencia anterior» (caso real del 2026-12-19, misma conversación de
// «Q compania es»): «No gracias, la otra vez me hicieron lo mismo, había ganado también y sí vino
// el vendedor pero nunca me entregó nada». Es una OBJECIÓN, no un «no» definitivo: empatía →
// garantía de que quien lo visite SÍ le entrega el regalo → oficina muy seria → retomar la cita
// sin presionar. Configuración real del servicio royal-cita-ia-qa (Impact y APC). Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const { ajustes, config } = await import('../config.js')
const obj = await import('../objeciones.js')
const { clasificarRuta } = await import('../ruta.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false
ajustes.ofertas = []

const JOSE = 'No gracias, la otra vez me hicieron lo mismo, había ganado también y sí vino el vendedor pero nunca me entregó nada'
const JOSE_EN = 'last time they did the same to me, I won too and the salesperson came but never delivered anything'
const HORARIOS = 'Tengo disponible el sábado a las 11:00 a. m. o el domingo a las 2:00 p. m. ¿Cuál te queda mejor?'
const HORARIOS_EN = 'I have Saturday at 11:00 AM or Sunday at 2:00 PM available. Which one works better for you?'
const ES = '¡Qué mal que hayas pasado por eso! 😔 Te entiendo. Con nosotros es diferente: el distribuidor o la distribuidora autorizada que te visite SÍ te entrega el regalo que ganaste, ahí mismo en la cita. Somos una oficina muy seria en eso. ¿Te parece si te aparto la visita y lo compruebas?'
const EN = "I'm so sorry you went through that 😔 I understand. With us it's different: the authorized distributor who visits you WILL hand you the gift you won, right there at the appointment. We're a very serious office about that. Would you like me to save the visit so you can see it for yourself?"
const PROHIBIDOS = [/carlos/i, /aguirre/i, /tom[aá]s/i, /impact enterprises/i, /\bapc\b/i, /millen+ium/i]

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const uso = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })

/** IA falsa con guion: guarda el system, el modelo y los mensajes de cada llamada */
function iaGuion (respuestas) {
  const llamadas = []
  let i = 0
  usarClienteIA({ messages: { create: async (p) => { llamadas.push({ model: p.model, system: p.system, messages: JSON.parse(JSON.stringify(p.messages)) }); return respuestas[Math.min(i++, respuestas.length - 1)] } } })
  return llamadas
}
const resultadoHerramienta = (llamada) => {
  const ult = llamada.messages.at(-1)
  return Array.isArray(ult.content) ? ult.content.filter(b => b.type === 'tool_result').map(b => b.content).join('\n') : ''
}
function io () {
  const enviados = []
  const avisos = []
  return {
    enviados,
    avisos,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async (t, extras, grupos, op) => { avisos.push({ t, grupos, op }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
let n = 0
/** Prospecto en la elección de horario (Sofía ya propuso dos horarios) que contesta `texto` */
async function enHorarios ({ jid, ws, zona, ciudad, estadoUS, idioma = 'es', texto, guion, previo = [] }) {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.slice(0, 11), nombre: 'Jose', nombreReal: 'Jose Prueba', zona, ciudad, estadoUS, codigoPostal: '75201', eleccionRegalo: { opcion: 'sorpresa', t: Date.now() }, aceptoDemo: Date.now() })
  almacen.fijarWorkspace(jid, { workspaceId: ws, fuente: 'prueba' })
  let t = Date.now() - 300_000
  almacen.agregarAlHistorial(jid, 'cliente', idioma === 'en' ? 'Yes, I want the appointment' : 'Sí, quiero la cita', t += 1000)
  for (const [rol, tx] of previo) almacen.agregarAlHistorial(jid, rol, tx, t += 1000)
  almacen.agregarAlHistorial(jid, 'bot', idioma === 'en' ? HORARIOS_EN : HORARIOS, t += 1000)
  const llamadas = iaGuion(guion)
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid, id: 'm' + (++n), texto, nombre: 'Jose' }), 'notify')
  await m.contestar(jid)
  return { salida, llamadas, chat: almacen.obtenerChat(jid) }
}

test('M01: reconoce la mala experiencia anterior (español e inglés) y no la confunde con otros mensajes', () => {
  for (const p of [JOSE, JOSE_EN, 'Ya me pasó antes, nunca me dieron el regalo', 'La vez pasada vinieron y no me trajeron nada', 'Gané un premio hace unos meses y nunca me lo entregaron',
    'They came before and didn’t give me anything', 'I already won once and never got the gift', 'Last time the salesman never brought my prize']) {
    assert.ok(obj.objecionMalaExperiencia(p), p)
  }
  for (const p of ['No gracias', 'No me interesa', 'Nunca he tenido ollas así', 'No puedo el sábado', 'I never got your message', 'Ya recibí mi regalo, gracias', 'Q compania es', 'El sábado a las 11', 'Mi esposo no está']) {
    assert.equal(obj.objecionMalaExperiencia(p), false, p)
  }
  assert.equal(`${obj.RESPUESTA_MALA_EXPERIENCIA.es} ${obj.CIERRE_MALA_EXPERIENCIA.es}`, ES)
  assert.equal(`${obj.RESPUESTA_MALA_EXPERIENCIA.en} ${obj.CIERRE_MALA_EXPERIENCIA.en}`, EN)
  for (const t of [ES, EN]) assert.ok(PROHIBIDOS.every(r => !r.test(t)), 'la respuesta tipo no nombra distribuidores')
})

test('M02: va a Sonnet aunque sea corta (motivo mala_experiencia), y solo cuenta mientras no se ha contestado', () => {
  const r = clasificarRuta({ historial: [{ rol: 'bot', texto: 'Hola, soy Sofía' }, { rol: 'cliente', texto: 'nunca me dieron el regalo' }] })
  assert.deepEqual([r.nivel, r.motivo], ['complejo', 'mala_experiencia'])
  assert.equal(clasificarRuta({ historial: [{ rol: 'bot', texto: 'x' }, { rol: 'cliente', texto: JOSE_EN }] }).motivo, 'mala_experiencia')
  const h = [{ rol: 'bot', texto: HORARIOS }, { rol: 'cliente', texto: JOSE }, { rol: 'bot', texto: ES }, { rol: 'cliente', texto: 'El sábado' }]
  assert.equal(obj.malaExperienciaPendiente(h), false)
  assert.equal(obj.notaMalaExperiencia(h), '')
})

test('M03 Impact — caso Jose: el prompt trae la instrucción, la IA NO puede cerrarlo como no interesado y contesta con empatía, garantía y la cita', async () => {
  const { salida, llamadas, chat } = await enHorarios({
    jid: '15550808001@s.whatsapp.net', ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', texto: JOSE,
    guion: [uso('marcar_no_interesado', { motivo: 'mala experiencia' }), textoIA(ES)]
  })
  const sistema = llamadas[0].system
  assert.equal(llamadas[0].model, config.modelo, 'objeción: la escribe el modelo complejo')
  assert.match(sistema, /AHORA: el cliente cuenta una MALA EXPERIENCIA ANTERIOR/)
  assert.match(sistema, /no uses marcar_no_interesado por esto/)
  assert.match(sistema, /qué mal que hayas pasado por eso/)
  assert.match(sistema, /SÍ le entrega el regalo que ganó/)
  assert.match(sistema, /oficina muy seria/)
  assert.match(sistema, /retoma la cita SIN presionar de más/)
  assert.match(resultadoHerramienta(llamadas[1]), /NO lo marques como no interesado todavía/)
  assert.equal(chat.noInteresado, undefined, 'el chat sigue abierto')
  assert.deepEqual(salida.enviados, [ES])
  assert.ok(PROHIBIDOS.every(r => !r.test(salida.enviados[0])))
  assert.equal(salida.avisos.length, 0, 'no avisa a nadie por una objeción')
})

test('M04 APC en inglés: «last time they did the same to me…» → instrucción en el prompt con la respuesta tipo en inglés y respuesta en inglés', async () => {
  const { salida, llamadas, chat } = await enHorarios({
    jid: '15550808002@s.whatsapp.net', ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA', idioma: 'en', texto: JOSE_EN,
    guion: [uso('marcar_no_interesado', {}), textoIA(EN)]
  })
  assert.ok(llamadas[0].system.includes(EN), 'el prompt trae la respuesta tipo en inglés')
  assert.match(resultadoHerramienta(llamadas[1]), /NO lo marques/)
  assert.equal(chat.noInteresado, undefined)
  assert.deepEqual(salida.enviados, [EN])
  assert.ok(PROHIBIDOS.every(r => !r.test(salida.enviados[0])))
})

test('M05 APC: si la vuelve a decir después de la garantía, o pide que no le escriban más, sí se respeta el no', async () => {
  let r = await enHorarios({
    jid: '15550808003@s.whatsapp.net', ws: 'apc', zona: 'apc-georgia', ciudad: 'Norcross', estadoUS: 'GA',
    previo: [['cliente', JOSE], ['bot', ES]], texto: 'No, la vez pasada tampoco me dieron nada, gracias',
    guion: [uso('marcar_no_interesado', {}), textoIA('Entiendo, gracias por tu tiempo 😊')]
  })
  assert.ok(r.chat.noInteresado, 'segunda vez: se marca')
  r = await enHorarios({
    jid: '15550808004@s.whatsapp.net', ws: 'qa-alpha', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX',
    texto: 'La otra vez nunca me entregaron nada, no me escriban más',
    guion: [uso('marcar_no_interesado', {}), textoIA('Entiendo, disculpa la molestia 🙏')]
  })
  assert.ok(r.chat.noInteresado, 'rechazo tajante en el mismo mensaje: se marca')
})

test('M06: negocio.md (Impact y APC usan el mismo repertorio) tiene la objeción con su ejemplo en español e inglés', () => {
  const md = readFileSync(new URL('../negocio.md', import.meta.url), 'utf8')
  assert.match(md, /\*\*Mala experiencia anterior/)
  assert.ok(md.includes(ES) && md.includes(EN))
  assert.match(md, /no uses `marcar_no_interesado` por esto/)
})
