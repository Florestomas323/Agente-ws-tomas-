// Seguimiento al que deja de responder a mitad del flujo (Impact y APC, ajustes.qa.json).
// 1.er seguimiento (24 h): «¿Sigues interesada en recibir tu regalo premium para tu cocina,
// gratis?» (o en inglés) + invitación al paso exacto donde se quedó. 2.º (72 h): el de la IA.
// Solo entre 10:00 y 19:00 hora del cliente, sin duplicar. Datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DateTime, Settings } from 'luxon'
import { preparar, fetchFalso, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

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
const agente = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const ruleta = await import('../ruleta.js')

ajustes.simularEscritura = false
const PREGUNTA_ES = '¿Sigues interesada en recibir tu regalo premium para tu cocina, gratis?'
const PREGUNTA_EN = 'Are you still interested in receiving your premium gift for your kitchen, for free?'
const URL = 'https://ruleta-cocina.vercel.app'
const H = 3600_000
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })

/** IA falsa que cuenta las llamadas (el 1.er seguimiento no debe usarla) */
function iaFalsa (texto = 'Cuando quieras, aquí estoy 😊 Tu regalo te espera.') {
  const llamadas = []
  agente.usarClienteIA({ messages: { create: async (p) => { llamadas.push(p); return textoIA(texto) } } })
  return llamadas
}
function io () {
  const enviados = []
  return {
    enviados,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    enviarImagen: async (jid, m) => { enviados.push('[foto] ' + m.caption) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}
/** Fija la hora "local" del reloj de luxon (la ventana se mira en la zona del cliente) */
function horaLocal (zona, hora, minuto = 0) {
  const t = DateTime.now().setZone(zona).set({ hour: hora, minute: minuto, second: 0, millisecond: 0 }).toMillis()
  Settings.now = () => t
}
test.afterEach(() => { Settings.now = () => Date.now() })

let k = 0
/**
 * Prospecto que dejó de contestar hace `horas` (Sofía fue la última en escribir).
 * Impact: Dallas (Texas, hora de Chicago). APC: Norcross (Georgia, hora de Nueva York).
 */
function callado ({ horas = 25, ws = 'qa-alpha', idioma = 'es', ...extra } = {}) {
  const tel = '1555070' + String(++k).padStart(4, '0')
  const jid = tel + '@s.whatsapp.net'
  const lugar = ws === 'apc'
    ? { zona: 'apc-georgia', estadoUS: 'GA' }
    : { zona: 'qa-alpha-tx', estadoUS: 'TX' }
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: tel, nombre: 'Perfil', ...lugar, ...extra })
  almacen.fijarWorkspace(jid, { workspaceId: ws, fuente: 'prueba' })
  const t = Date.now() - horas * H
  almacen.agregarAlHistorial(jid, 'cliente', idioma === 'en' ? 'Hi, I want my gift please' : 'Hola, quiero mi regalo por favor', t)
  almacen.agregarAlHistorial(jid, 'bot', extra._bot || (idioma === 'en' ? 'Hi! I am Sofía 😊 What is your name?' : '¡Hola! Soy Sofía 😊 ¿Cómo te llamas?'), t + 1000)
  return { jid, tel }
}

test('S01: el 1.er seguimiento en español e inglés y su invitación según el paso donde se quedó', () => {
  almacen._reiniciarParaPruebas()
  ajustes.ruletaUrl = URL
  const caso = (extra, idioma = 'es') => agente.textoSeguimiento(almacen.obtenerChat(callado({ idioma, ...extra }).jid))

  // nombre: todavía no lo dio
  let r = caso({})
  assert.equal(r.paso, 'nombre')
  assert.equal(r.texto, `${PREGUNTA_ES} Dime tu nombre y te cuento cómo recibirlo 😊`)
  assert.equal(caso({}, 'en').texto, `${PREGUNTA_EN} Tell me your name and I'll tell you how to get it 😊`)

  // ruleta o sorpresa: ya dio su nombre (o ya se le hizo la pregunta)
  r = caso({ nombreReal: 'Ana' })
  assert.equal(r.paso, 'eleccion')
  assert.equal(r.texto, `${PREGUNTA_ES} Dime si prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa, y seguimos 😊`)
  assert.equal(caso({ _bot: 'Would you rather spin the wheel 🎡 or get a surprise gift we bring to your home?' }, 'en').texto,
    `${PREGUNTA_EN} Just tell me if you'd rather spin the wheel 🎡 or get a surprise gift we bring to your home, and we'll keep going 😊`)

  // ruleta: eligió girarla y no ha vuelto con su premio → su enlace completo, al final
  const { jid, tel } = callado({ nombreReal: 'Ana', eleccionRegalo: { opcion: 'ruleta' }, ruletaEnviada: Date.now() - 25 * H })
  r = agente.textoSeguimiento(almacen.obtenerChat(jid))
  assert.equal(r.paso, 'ruleta')
  assert.equal(r.texto, `${PREGUNTA_ES} Solo te falta girar tu ruleta 🎡 y volver con tu premio para agendar tu cita. Aquí está tu enlace: ${URL}/?c=${ruleta.codigoRuleta(tel)}`)
  assert.match(r.texto, /\/\?c=[2-9A-HJKMNP-Z]{6}$/, 'el enlace va completo al final, clicable')
  assert.doesNotMatch(r.texto, /ciudad|código postal|qué día/i, 'no ofrece cita ni pide ubicación (compuerta)')
  r = caso({ nombreReal: 'Ann', eleccionRegalo: { opcion: 'ruleta' } }, 'en')
  assert.equal(r.paso, 'ruleta')
  assert.equal(r.texto, `${PREGUNTA_EN} You just need to spin your wheel 🎡 with the link I'm sending you and come back with your prize to schedule your appointment.`)

  // ubicación: ya tiene su regalo (sorpresa) y falta su ciudad
  r = caso({ nombreReal: 'Ana', eleccionRegalo: { opcion: 'sorpresa' } })
  assert.equal(r.paso, 'ubicacion')
  assert.equal(r.texto, `${PREGUNTA_ES} Para apartar tu cita y entregarte tu regalo, ¿en qué ciudad vives y cuál es tu código postal?`)

  // cita: ya tiene su premio de la ruleta y su ciudad → agendar, sin volver a pedir datos
  r = caso({ nombreReal: 'Ana', ciudad: 'Dallas', codigoPostal: '75201', eleccionRegalo: { opcion: 'ruleta' }, regalo: { nombre: 'Licuadora', codigo: 'ABC234', origen: 'ruleta' } })
  assert.equal(r.paso, 'cita')
  assert.equal(r.texto, `${PREGUNTA_ES} Tu Licuadora te espera 🎁 ¿Qué día y hora te quedan mejor para agendar tu cita?`)
  assert.doesNotMatch(r.texto, /ciudad|código postal|nombre|ruleta|sorpresa/i, 'no reinicia el flujo ni pide lo que ya dio')
  r = caso({ nombreReal: 'Ann', ciudad: 'Dallas', codigoPostal: '75201', eleccionRegalo: { opcion: 'sorpresa' } }, 'en')
  assert.equal(r.texto, `${PREGUNTA_EN} Your surprise gift is waiting for you 🎁 What day and time work best to schedule your appointment?`)
  // premio en revisión (código que no es suyo): no se confirma el premio
  r = caso({ nombreReal: 'Ana', ciudad: 'Dallas', eleccionRegalo: { opcion: 'ruleta' }, regalo: { nombre: 'Licuadora', codigo: 'XXXXXX', origen: 'ruleta', codigoNoCoincide: true } })
  assert.equal(r.texto, `${PREGUNTA_ES} ¿Qué día y hora te quedan mejor para agendar tu cita y recibir tu regalo?`)
  ajustes.ruletaUrl = ''
})

test('S02 Impact: a las 24 h, dentro de 10:00–19:00, sale UN mensaje (el de Tomás), es el 1.er seguimiento y no se duplica', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ruletaUrl = URL
  const { jid, tel } = callado({ nombreReal: 'Ana', eleccionRegalo: { opcion: 'ruleta' }, ruletaEnviada: Date.now() - 25 * H })
  const ia = iaFalsa()
  fetchFalso()
  horaLocal('America/Chicago', 11)
  const salida = io()
  const m = crearManejador(salida)
  await m.revisarSeguimientos()
  assert.deepEqual(salida.enviados, [`${PREGUNTA_ES} Solo te falta girar tu ruleta 🎡 y volver con tu premio para agendar tu cita. Aquí está tu enlace: ${URL}/?c=${ruleta.codigoRuleta(tel)}`])
  assert.equal(ia.length, 0, 'el 1.er seguimiento no lo inventa la IA')
  assert.equal(almacen.obtenerChat(jid).seguimiento.n, 1, 'cuenta como el 1.er seguimiento programado')
  assert.equal(almacen.obtenerChat(jid).historial.at(-1).texto, salida.enviados[0])
  // otra revisión (cada pocos minutos) no lo repite ni manda el de 72 h antes de tiempo
  await m.revisarSeguimientos()
  await crearManejador(salida).revisarSeguimientos()
  assert.equal(salida.enviados.length, 1, 'sin duplicados')
  ajustes.ruletaUrl = ''
})

test('S03: tiempos de 24 h y 72 h (desde su último mensaje) y nada más después', async () => {
  almacen._reiniciarParaPruebas()
  horaLocal('America/Chicago', 12)
  fetchFalso()
  // 23 h: todavía no
  const a = callado({ horas: 23, nombreReal: 'Ana', eleccionRegalo: { opcion: 'sorpresa' }, ciudad: 'Dallas' })
  let ia = iaFalsa()
  let s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, [], '23 h: no')
  assert.equal(almacen.obtenerChat(a.jid).seguimiento, undefined)

  // 25 h: el 1.er seguimiento (paso cita)
  almacen._reiniciarParaPruebas()
  const b = callado({ horas: 25, nombreReal: 'Ana', eleccionRegalo: { opcion: 'sorpresa' }, ciudad: 'Dallas', codigoPostal: '75201' })
  s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, [`${PREGUNTA_ES} Tu premio sorpresa te espera 🎁 ¿Qué día y hora te quedan mejor para agendar tu cita?`])
  assert.equal(ia.length, 0)

  // 50 h con el 1.º ya enviado: el de 72 h todavía no
  almacen.obtenerChat(b.jid).historial.forEach(h => { h.t -= 25 * H })
  s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, [], 'entre 24 h y 72 h: nada')

  // 73 h: el 2.º (último), el de siempre de la IA
  almacen.obtenerChat(b.jid).historial.forEach(h => { h.t -= 23 * H })
  ia = iaFalsa('Cuando quieras, aquí estoy 😊 Tu regalo premium te espera.')
  s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, ['Cuando quieras, aquí estoy 😊 Tu regalo premium te espera.'])
  assert.equal(ia.length, 1)
  assert.equal(almacen.obtenerChat(b.jid).seguimiento.n, 2)
  assert.doesNotMatch(s.enviados[0], /Sigues interesada/, 'la pregunta de Tomás no se repite en el 2.º')

  // después de los dos, nunca más
  almacen.obtenerChat(b.jid).historial.forEach(h => { h.t -= 200 * H })
  s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, [])

  // si contesta, los seguimientos vuelven a empezar desde su nuevo mensaje (lo hace contestar())
  assert.ok(fs.readFileSync('manejador.js', 'utf8').includes("if (chat.seguimiento) crearOActualizarChat(jid, { seguimiento: null })"))
})

test('S04: solo entre 10:00 y 19:00 hora del cliente (Impact en Texas, APC en Georgia)', async () => {
  for (const [hora, minuto, sale] of [[9, 59, false], [10, 0, true], [18, 59, true], [19, 0, true], [19, 1, false], [22, 0, false], [7, 0, false]]) {
    almacen._reiniciarParaPruebas()
    fetchFalso()
    iaFalsa()
    const { jid } = callado({ nombreReal: 'Ana' })
    horaLocal('America/Chicago', hora, minuto)
    const s = io()
    await crearManejador(s).revisarSeguimientos()
    assert.equal(s.enviados.length, sale ? 1 : 0, `Texas ${hora}:${String(minuto).padStart(2, '0')}`)
    assert.equal(Boolean(almacen.obtenerChat(jid).seguimiento), sale)
  }
  // el mismo instante es 9:30 en Texas y 10:30 en Georgia: solo le escribe a la de APC
  almacen._reiniciarParaPruebas()
  fetchFalso()
  iaFalsa()
  const tx = callado({ nombreReal: 'Ana' })
  const ga = callado({ nombreReal: 'Eva', ws: 'apc' })
  horaLocal('America/Chicago', 9, 30)
  assert.equal(DateTime.now().setZone('America/New_York').hour, 10)
  const s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.equal(s.enviados.length, 1)
  assert.ok(!almacen.obtenerChat(tx.jid).seguimiento, 'Texas a las 9:30: espera')
  assert.equal(almacen.obtenerChat(ga.jid).seguimiento.n, 1, 'Georgia a las 10:30: sale')
  // Impact y APC tienen la misma configuración
  for (const f of ['ajustes.qa.json', 'ajustes.apc.json']) {
    const seg = JSON.parse(fs.readFileSync(f, 'utf8')).seguimiento
    assert.deepEqual([seg.activo, seg.horas, seg.desde, seg.hasta], [true, [24, 72], '10:00', '19:00'], f)
  }
})

test('S05: no hay seguimiento si ya agendó, canceló, dijo que no, o lo atiende una persona', async () => {
  almacen._reiniciarParaPruebas()
  horaLocal('America/Chicago', 12)
  fetchFalso()
  iaFalsa()
  const conCita = callado({ nombreReal: 'Ana', eleccionRegalo: { opcion: 'sorpresa' }, ciudad: 'Dallas' })
  almacen.agregarCita({ id: 'c-s05a', chatId: conCita.jid, estado: 'agendada', modalidad: 'presencial', inicio: DateTime.now().plus({ days: 2 }).toISO(), fin: DateTime.now().plus({ days: 2, minutes: 40 }).toISO(), nombre: 'Ana' })
  const cancelo = callado({ nombreReal: 'Luz', eleccionRegalo: { opcion: 'sorpresa' }, ciudad: 'Dallas' })
  almacen.agregarCita({ id: 'c-s05b', chatId: cancelo.jid, estado: 'cancelada', modalidad: 'presencial', inicio: DateTime.now().plus({ days: 2 }).toISO(), fin: DateTime.now().plus({ days: 2, minutes: 40 }).toISO(), nombre: 'Luz' })
  callado({ nombreReal: 'Eva', noInteresado: { motivo: 'no', t: Date.now() } })
  callado({ nombreReal: 'Sol', estado: 'humano' })
  callado({ nombreReal: 'Mar', estado: 'pausado' })
  const s = io()
  await crearManejador(s).revisarSeguimientos()
  assert.deepEqual(s.enviados, [])
  assert.equal(agente.pasoSeguimiento(almacen.obtenerChat(conCita.jid)), 'con_cita')
})
