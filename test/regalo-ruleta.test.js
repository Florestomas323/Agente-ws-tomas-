// Regalo de bienvenida en todas las campañas: el prospecto elige ruleta o premio sorpresa a
// domicilio (se entrega en la visita, sin compromiso). Enlace personal <base>/?c=CODIGO en su propia
// burbuja, solo con una URL https válida (nunca inventada); regreso desde la ruleta en ES/EN.
// Datos ficticios: workspaces Royal QA Alpha / Beta, claves falsas, dominios de prueba.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_BETA: CLAVE_BETA } })
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes, config } = await import('../config.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const crm = await import('../crm.js')
const ruleta = await import('../ruleta.js')
const { elegirRuta } = await import('../ruta.js')

const URL_QA = 'https://ruleta-qa.ficticio.app'
/** Cómo sale el enlace de la ruleta: foto del regalo con el enlace completo al pie */
const conFoto = (enlace, idioma = 'es') => '[foto] ' + ruleta.textoEnlaceRuleta(enlace, idioma) // solo para pruebas: no es la URL de producción
const JID = '15550707007@s.whatsapp.net'
const TEL = '15550707007'
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const uso = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })

/** IA falsa: devuelve en orden las respuestas y guarda el prompt de sistema de cada llamada */
function iaFalsa (respuestas) {
  const sistemas = []
  let i = 0
  usarClienteIA({ messages: { create: async (p) => { sistemas.push(p.system); return respuestas[Math.min(i++, respuestas.length - 1)] } } })
  return sistemas
}

function io () {
  const avisos = []
  const enviados = []
  return {
    avisos,
    enviados,
    enviarTexto: async (jid, texto) => { enviados.push(texto) },
    // mensaje de imagen: se registra como «[foto] texto al pie»
    enviarImagen: async (jid, m) => { assert.ok(Buffer.isBuffer(m.imagen) && m.imagen.length > 1000, 'la foto va como Buffer'); enviados.push('[foto] ' + m.caption) },
    escribiendo: async () => {},
    avisar: async (texto, extras = [], grupos = []) => { avisos.push({ texto, extras, grupos }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true,
    dormir: async () => {}
  }
}

/** Vacía la cola del CRM (puede haber un envío en curso que lanzó el manejador) */
async function vaciarCrm () {
  for (let i = 0; i < 100 && almacen.colaCrm().length; i++) {
    await crm.procesarColaCrm(async () => {})
    await new Promise(r => setTimeout(r, 5))
  }
}

/** Prospecto de Alpha (Texas) que ya dijo su nombre y acaba de contestar `texto` */
function prospecto (texto, extra = {}) {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = ''
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', telefono: TEL, nombre: 'Ana QA', nombreReal: 'Ana', ...extra })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  almacen.agregarAlHistorial(JID, 'cliente', 'Hola, me interesa', Date.now() - 60_000)
  almacen.agregarAlHistorial(JID, 'bot', '¡Hola Ana! Soy Sofía 😊 ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa?', Date.now() - 30_000)
  almacen.agregarAlHistorial(JID, 'cliente', texto)
}

// ---------- código y URL ----------

test('G01: código de 6 caracteres sin confusiones, siempre el mismo para el mismo número', () => {
  const c = ruleta.codigoRuleta(TEL)
  assert.match(c, /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/)
  assert.doesNotMatch(c, /[01OIL]/)
  assert.equal(ruleta.codigoRuleta('+1 (555) 070-7007'), c, 'el formato del número no cambia el código')
  assert.notEqual(ruleta.codigoRuleta('15550707008'), c, 'otro número, otro código')
  assert.equal(ruleta.codigoRuleta(''), '')
  // muchos números: siempre 6 caracteres válidos
  for (let i = 0; i < 300; i++) assert.match(ruleta.codigoRuleta(String(15550000000 + i * 7919)), /^[2-9A-HJKMNP-Z]{6}$/)
})

test('G02: la URL base sale de UN lugar (RULETA_URL o ajustes.ruletaUrl) y vacía o inválida = sin enlace', () => {
  assert.equal(ruleta.urlRuleta({}, {}), '', 'por defecto, vacía')
  assert.equal(ruleta.urlRuleta({}, { ruletaUrl: '' }), '')
  for (const malo of ['http://ruleta-qa.ficticio.app', 'ruleta-qa.ficticio.app', 'https://localhost', 'https://TU-DOMINIO.vercel.app',
    'https://ruleta.example.com', 'https://ruleta-qa.ficticio.app/?c=X', 'https://user:pw@ruleta-qa.ficticio.app', 'https://ruleta qa.app', 'https://sinpunto', '{RULETA_URL}']) {
    assert.equal(ruleta.urlRuleta({ RULETA_URL: malo }, {}), '', malo)
  }
  assert.equal(ruleta.urlRuleta({}, { ruletaUrl: URL_QA + '/' }), URL_QA, 'desde ajustes, sin "/" final')
  assert.equal(ruleta.urlRuleta({ RULETA_URL: 'https://otra-qa.ficticio.app/juego/' }, { ruletaUrl: URL_QA }), 'https://otra-qa.ficticio.app/juego', 'la variable manda')
  assert.equal(ruleta.enlaceRuleta(TEL, URL_QA), `${URL_QA}/?c=${ruleta.codigoRuleta(TEL)}`)
  assert.equal(ruleta.enlaceRuleta(TEL, ''), '', 'sin URL no hay enlace')
  // Impact (ajustes.qa.json, servicio royal-cita-ia-qa) y APC (ajustes.apc.json) usan la ruleta
  // desplegada; ningún otro dominio en el repo
  for (const f of ['ajustes.qa.json', 'ajustes.apc.json']) {
    const a = JSON.parse(fs.readFileSync(f, 'utf8'))
    assert.equal(a.ruletaUrl, 'https://ruleta-cocina.vercel.app', f)
    assert.equal(ruleta.urlRuleta({}, a), 'https://ruleta-cocina.vercel.app', f + ': la URL pasa la validación')
    assert.equal(ruleta.enlaceRuleta(TEL, ruleta.urlRuleta({}, a)), 'https://ruleta-cocina.vercel.app/?c=' + ruleta.codigoRuleta(TEL))
  }
  assert.ok(!JSON.parse(fs.readFileSync('ajustes.json', 'utf8')).ruletaUrl, 'ajustes.json (servicio de main) no se toca')
})

test('G03: lee el mensaje de regreso de la ruleta en español e inglés (y no confunde otros textos)', () => {
  assert.deepEqual(ruleta.leerRegresoRuleta('Hola, participé en la ruleta y gané: Juego de cuchillos (código 7KQ2MX)'),
    { nombre: 'Juego de cuchillos', codigo: '7KQ2MX', origen: 'ruleta' })
  assert.deepEqual(ruleta.leerRegresoRuleta('Hola, participe en la ruleta y gane: una Licuadora (codigo 7kq2mx)'),
    { nombre: 'Licuadora', codigo: '7KQ2MX', origen: 'ruleta' })
  assert.deepEqual(ruleta.leerRegresoRuleta('Hi, I played the roulette and won: Knife set (code 7KQ2MX)'),
    { nombre: 'Knife set', codigo: '7KQ2MX', origen: 'ruleta' })
  assert.deepEqual(ruleta.leerRegresoRuleta('Hi, I spun the wheel and won: a Blender (code ABC234)'),
    { nombre: 'Blender', codigo: 'ABC234', origen: 'ruleta' })
  for (const otro of ['Gané la lotería jaja', '🎁 Gané: Chocolatera · Código SE-4F7K', 'Quiero la ruleta', 'participé en la ruleta y gané', 'I won the wheel']) {
    assert.equal(ruleta.leerRegresoRuleta(otro), null, otro)
  }
})

// ---------- la pregunta ----------

test('G04: a un prospecto nuevo se le pregunta ruleta o sorpresa; con mecánica propia (Sombrero) no', async () => {
  prospecto('Me llamo Ana')
  let sistemas = iaFalsa([textoIA('¡Gracias, Ana! ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa?')])
  await crearManejador(io()).contestar(JID)
  assert.match(sistemas.at(-1), /Todavía no sabe cómo quiere su regalo[^\n]*girar la ruleta 🎡 o un premio sorpresa que le llevamos a su casa/)
  assert.match(sistemas.at(-1), /vuelve a preguntar UNA sola vez/)
  assert.match(sistemas.at(-1), /se entregan en la visita en su casa, sin compromiso/)

  // anuncio con su propio enlace: no se mezcla
  prospecto('Me llamo Ana', { oferta: 'sombrero', estadoUS: 'GA', zona: 'qa-alpha-tx' })
  ajustes.ofertas = [{ id: 'sombrero', nombre: 'El Sombrero Encantado', enlace: 'https://sombrero-qa.ficticio.app/juego', estados: ['GA', 'LA'] }]
  sistemas = iaFalsa([textoIA('¡Gracias! ¿En qué ciudad vives?')])
  await crearManejador(io()).contestar(JID)
  assert.doesNotMatch(sistemas.at(-1), /Todavía no sabe cómo quiere su regalo/)
  // y la herramienta tampoco se deja usar ahí
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('Perfecto.')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  assert.equal(almacen.obtenerChat(JID).eleccionRegalo, undefined)
  assert.ok(!salida.enviados.some(t => /\?c=/.test(t)))
  ajustes.ofertas = []
})

test('G05: elige la ruleta con URL válida → enlace personal en burbuja aparte, aviso al grupo y Royal Sales IA', async () => {
  prospecto('La ruleta!')
  ajustes.ruletaUrl = URL_QA
  const llamadas = fetchFalso()
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('¡Me encanta! Gira la ruleta y lo que ganes te lo entregamos en la cita en tu casa 😊')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  const enlace = `${URL_QA}/?c=${ruleta.codigoRuleta(TEL)}`
  assert.deepEqual(salida.enviados, ['¡Me encanta! Gira la ruleta y lo que ganes te lo entregamos en la cita en tu casa 😊', conFoto(enlace)], 'texto y foto con el enlace exacto, en burbujas separadas')
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.eleccionRegalo.opcion, 'ruleta')
  assert.ok(chat.ruletaEnviada)
  assert.equal(chat.historial.at(-1).texto, ruleta.textoEnlaceRuleta(enlace))
  const aviso = salida.avisos.find(a => /eligió su regalo/.test(a.texto))
  assert.ok(aviso, 'aviso al grupo de la zona')
  assert.match(aviso.texto, new RegExp(`Girar la ruleta \\(código ${ruleta.codigoRuleta(TEL)}, enlace enviado\\)`))
  await vaciarCrm()
  const lead = llamadas.find(l => l.url.endsWith('/api/website/leads'))
  assert.equal(lead.body.answers.eleccion_regalo, 'Girar la ruleta')
  assert.equal(lead.body.answers.codigo_ruleta, ruleta.codigoRuleta(TEL))
  assert.equal(lead.headers['X-Integration-Key'], CLAVE_ALPHA, 'va a SU workspace')

  // ya enviado: no se repite
  almacen.agregarAlHistorial(JID, 'cliente', '¿me lo mandas otra vez la ruleta?')
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('Arriba lo tienes 😊')])
  const otra = io()
  await crearManejador(otra).contestar(JID)
  assert.deepEqual(otra.enviados, ['Arriba lo tienes 😊'])
})

test('G06: elige la ruleta SIN URL configurada → no inventa enlace, sigue con la cita y avisa a Tomás una sola vez', async () => {
  prospecto('Quiero la ruleta')
  fetchFalso()
  const respuesta = 'Perfecto 😊 Tu enlace de la ruleta te lo envío en cuanto esté listo. ¿En qué ciudad vives y tu código postal?'
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA(respuesta)])
  const salida = io()
  const m = crearManejador(salida)
  await m.contestar(JID)
  assert.deepEqual(salida.enviados, [respuesta])
  assert.ok(!salida.enviados.some(t => /https?:\/\//.test(t)), 'ningún enlace')
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.eleccionRegalo.opcion, 'ruleta')
  assert.ok(!chat.ruletaEnviada)
  const alDueno = salida.avisos.filter(a => /no hay URL de la ruleta configurada/.test(a.texto))
  assert.equal(alDueno.length, 1)
  assert.deepEqual([alDueno[0].extras, alDueno[0].grupos], [[], []], 'solo a Tomás')
  assert.ok(salida.avisos.some(a => /eligió su regalo[\s\S]*enlace pendiente/.test(a.texto)), 'la elección igual queda en el aviso al grupo')

  // otra vez, todavía sin URL: no se repite el aviso
  almacen.agregarAlHistorial(JID, 'cliente', '¿y la ruleta?')
  const sistemas = iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('En cuanto esté listo te lo mando 😊')])
  await m.contestar(JID)
  assert.equal(salida.avisos.filter(a => /no hay URL de la ruleta configurada/.test(a.texto)).length, 1)
  assert.match(sistemas[0], /todavía no está listo/)

  // ya hay URL: en su siguiente respuesta le llega el enlace, aunque la IA no use la herramienta
  ajustes.ruletaUrl = URL_QA
  almacen.agregarAlHistorial(JID, 'cliente', 'ok gracias, vivo en Dallas 75201')
  salida.enviados.length = 0
  const sis2 = iaFalsa([textoIA('¡Ya está lista tu ruleta 🎡!')])
  await m.contestar(JID)
  assert.match(sis2[0], /su enlace personal YA está listo: sale solo/)
  assert.deepEqual(salida.enviados, ['¡Ya está lista tu ruleta 🎡!', conFoto(`${URL_QA}/?c=${ruleta.codigoRuleta(TEL)}`)])
})

test('G13: caso pendiente real (eligió ruleta sin URL, ya avisado) → con la URL de Impact, su siguiente respuesta lleva su enlace', async () => {
  // estado como el de un prospecto de Impact que eligió la ruleta antes de que hubiera URL
  prospecto('ok')
  const impact = JSON.parse(fs.readFileSync('ajustes.qa.json', 'utf8'))
  ajustes.ruletaUrl = impact.ruletaUrl
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'ruleta', t: Date.now() - 3600_000 }, avisoRuletaSinUrl: Date.now() - 3600_000, aceptoDemo: true })
  const llamadas = fetchFalso()
  // "ok" va a Haiku (ruta simple): el enlace sale igual, sin depender de una herramienta
  const sis = iaFalsa([textoIA('¡Ya está lista tu ruleta 🎡! Lo que ganes te lo entregamos en la cita en tu casa.')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  const enlace = 'https://ruleta-cocina.vercel.app/?c=' + ruleta.codigoRuleta(TEL)
  assert.deepEqual(salida.enviados, ['¡Ya está lista tu ruleta 🎡! Lo que ganes te lo entregamos en la cita en tu casa.', conFoto(enlace)])
  assert.match(sis[0], /su enlace personal YA está listo/)
  const chat = almacen.obtenerChat(JID)
  assert.ok(chat.ruletaEnviada)
  assert.equal(chat.historial.at(-1).texto, ruleta.textoEnlaceRuleta(enlace))
  const aviso = salida.avisos.find(a => /ya recibió su enlace de la ruleta/.test(a.texto))
  assert.ok(aviso, 'aviso al grupo de que salió el enlace pendiente')
  assert.match(aviso.texto, /enlace enviado/)
  assert.ok(!salida.avisos.some(a => /no hay URL de la ruleta configurada/.test(a.texto)), 'sin aviso de URL faltante')
  await vaciarCrm()
  assert.ok(llamadas.some(l => l.body?.answers?.codigo_ruleta === ruleta.codigoRuleta(TEL)))
  // la siguiente respuesta ya no lo repite
  almacen.agregarAlHistorial(JID, 'cliente', 'gracias')
  const sis2 = iaFalsa([textoIA('¡Con gusto!')])
  const otra = io()
  await crearManejador(otra).contestar(JID)
  assert.deepEqual(otra.enviados, ['¡Con gusto!'])
  assert.match(sis2[0], /ya le enviaste su enlace personal/)
})

test('G14: si el pendiente no vuelve a escribir, el enlace sale con su seguimiento (y nunca con mecánica propia)', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = URL_QA
  ajustes.seguimiento = { horas: [24, 72], desde: '00:00', hasta: '23:59' }
  const hace25h = Date.now() - 25 * 3600_000
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', telefono: TEL, eleccionRegalo: { opcion: 'ruleta', t: hace25h } })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  almacen.agregarAlHistorial(JID, 'cliente', 'La ruleta', hace25h)
  almacen.agregarAlHistorial(JID, 'bot', 'Te lo envío en cuanto esté listo 😊 ¿En qué ciudad vives?', hace25h + 1000)
  fetchFalso()
  iaFalsa([textoIA('no se usa: el 1.er seguimiento es fijo')])
  const salida = io()
  await crearManejador(salida).revisarSeguimientos()
  assert.deepEqual(salida.enviados, [
    '¿Sigues interesada en recibir tu regalo premium para tu cocina, gratis? Solo te falta girar tu ruleta 🎡 con el enlace que te mando y volver con tu premio para agendar tu cita.',
    conFoto(`${URL_QA}/?c=${ruleta.codigoRuleta(TEL)}`)
  ])
  assert.ok(almacen.obtenerChat(JID).ruletaEnviada)
  // con promoción propia con enlace (Sombrero) no se manda el de la ruleta
  prospecto('ok', { oferta: 'sombrero', estadoUS: 'GA', eleccionRegalo: { opcion: 'ruleta', t: Date.now() } })
  ajustes.ofertas = [{ id: 'sombrero', nombre: 'El Sombrero Encantado', enlace: 'https://sombrero-qa.ficticio.app/juego', estados: ['GA', 'LA'] }]
  ajustes.ruletaUrl = URL_QA
  iaFalsa([textoIA('¡Perfecto!')])
  const s2 = io()
  await crearManejador(s2).contestar(JID)
  assert.deepEqual(s2.enviados, ['¡Perfecto!'])
  ajustes.ofertas = []
})

test('G07: elige el premio sorpresa → queda anotado, aviso al grupo, nada de enlaces; y CRM lo recibe', async () => {
  prospecto('Mejor la sorpresa')
  ajustes.ruletaUrl = URL_QA
  const llamadas = fetchFalso()
  const sistemas = iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'sorpresa' }), textoIA('¡Listo! Tu premio sorpresa te lo llevamos en la cita en tu casa 😊 ¿En qué ciudad vives?')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  assert.equal(salida.enviados.length, 1)
  assert.ok(!salida.enviados.some(t => /\?c=/.test(t)))
  assert.equal(almacen.obtenerChat(JID).eleccionRegalo.opcion, 'sorpresa')
  assert.ok(salida.avisos.some(a => /eligió su regalo[\s\S]*Premio sorpresa a domicilio/.test(a.texto)))
  assert.ok(sistemas.length >= 1)
  await vaciarCrm()
  assert.ok(llamadas.some(l => l.body?.answers?.eleccion_regalo === 'Premio sorpresa a domicilio'))
  // después ya no se vuelve a preguntar
  almacen.agregarAlHistorial(JID, 'cliente', 'Dallas')
  const sis2 = iaFalsa([textoIA('¡Perfecto!')])
  await crearManejador(io()).contestar(JID)
  assert.doesNotMatch(sis2[0], /Todavía no sabe cómo quiere su regalo/)
  assert.match(sis2[0], /Eligió el premio sorpresa a domicilio/)
})

test('G08: si no elige tras repreguntar una vez → "sin_elegir", sigue con la cita y no se vuelve a preguntar', async () => {
  prospecto('no sé, lo que sea')
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'sin_elegir' }), textoIA('¡Sin problema! ¿En qué ciudad vives?')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  assert.deepEqual(salida.enviados, ['¡Sin problema! ¿En qué ciudad vives?'])
  assert.equal(almacen.obtenerChat(JID).eleccionRegalo.opcion, 'sin_elegir')
  almacen.agregarAlHistorial(JID, 'cliente', 'Dallas')
  const sis = iaFalsa([textoIA('¡Gracias!')])
  await crearManejador(io()).contestar(JID)
  assert.match(sis[0], /no le vuelvas a preguntar/)
  assert.doesNotMatch(sis[0], /Todavía no sabe cómo quiere su regalo/)
  // la cita de un prospecto que ya la tenía no se traba con la pregunta
  prospecto('¿a qué hora llegan?')
  almacen.agregarCita({ id: 'cita-g08', chatId: JID, estado: 'agendada', inicio: new Date(Date.now() + 86400_000).toISOString(), fin: new Date(Date.now() + 88800_000).toISOString(), modalidad: 'presencial', direccion: '1 Main St' })
  const sis3 = iaFalsa([textoIA('A la hora acordada 😊')])
  await crearManejador(io()).contestar(JID)
  assert.doesNotMatch(sis3[0], /Todavía no sabe cómo quiere su regalo/)
})

// ---------- regreso desde la ruleta ----------

test('G09: regreso desde la ruleta (sin promoción del anuncio) → premio y código en Royal Sales IA y aviso al grupo; Sofía sigue con la cita', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  const llamadas = fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', telefono: TEL, nombreReal: 'Ana', eleccionRegalo: { opcion: 'ruleta', t: Date.now() }, ruletaEnviada: Date.now() })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  const codigo = ruleta.codigoRuleta(TEL)
  // la respuesta de Sofía puede salir sola (temporizador) mientras se vacía la cola del CRM
  const sis = iaFalsa([textoIA('¡Felicidades! 🎉 Tu juego de cuchillos te lo entregamos en la cita en tu casa. ¿Te queda mejor el jueves o el sábado?')])
  await m.procesar(mensaje({ jid: JID, id: 'g09', texto: `Hola, participé en la ruleta y gané: Juego de cuchillos (código ${codigo})` }), 'notify')
  const chat = almacen.obtenerChat(JID)
  assert.deepEqual([chat.regalo.nombre, chat.regalo.codigo, chat.regalo.origen, chat.regalo.codigoNoCoincide], ['Juego de cuchillos', codigo, 'ruleta', undefined])
  const aviso = salida.avisos.find(a => /giró la ruleta y ganó/.test(a.texto))
  assert.ok(aviso)
  assert.match(aviso.texto, new RegExp(`Juego de cuchillos \\(código ${codigo}\\)`))
  assert.match(aviso.texto, /Todavía sin cita/)
  await vaciarCrm()
  const conPremio = llamadas.filter(l => l.body?.answers?.premio_ruleta === 'Juego de cuchillos')
  assert.ok(conPremio.length >= 1, 'Royal Sales IA recibe el premio')
  assert.equal(conPremio[0].body.answers.codigo_premio_ruleta, codigo)
  assert.equal(conPremio[0].body.gift, 'Juego de cuchillos')
  // Sofía contesta y el contexto le pide celebrar y seguir con la cita
  await m.contestar(JID)
  assert.match(sis[0], /Regalo que obtuvo en la ruleta: Juego de cuchillos/)
  assert.match(sis[0], /en la visita en su casa, sin compromiso/)
  assert.equal(salida.enviados.length, 1)
  // el mismo mensaje otra vez no duplica el aviso
  await m.procesar(mensaje({ jid: JID, id: 'g09b', texto: `Hola, participé en la ruleta y gané: Juego de cuchillos (código ${codigo})` }), 'notify')
  assert.equal(salida.avisos.filter(a => /giró la ruleta y ganó/.test(a.texto)).length, 1)
})

test('G10: regreso en inglés y con un código que no es el de su número → se registra pero se marca para revisar', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', zona: 'qa-alpha-tx', telefono: TEL })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  const ajeno = ruleta.codigoRuleta('15559999999')
  await m.procesar(mensaje({ jid: JID, id: 'g10', texto: `Hi, I played the roulette and won: Knife set (code ${ajeno})` }), 'notify')
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.regalo.nombre, 'Knife set')
  assert.equal(chat.regalo.codigoNoCoincide, true)
  assert.equal(chat.eleccionRegalo.opcion, 'ruleta', 'si volvió de la ruleta, eligió la ruleta')
  assert.ok(salida.avisos.some(a => /no corresponde a este número/.test(a.texto)))
  const sis = iaFalsa([textoIA('Thanks! Our team will review it. Would Thursday or Saturday work for your visit?')])
  await m.contestar(JID)
  assert.match(sis[0], /no corresponde a su número\. No confirmes el regalo/)
  assert.match(sis[0], /INGLÉS/, 'responde en el idioma del cliente')
})

test('G11: la elección del regalo también sale en los avisos posteriores (p. ej. pasar a una persona)', async () => {
  prospecto('Quiero hablar con alguien')
  fetchFalso()
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  iaFalsa([uso('pasar_a_humano', { motivo: 'Pidió una persona', resumen: 'Ana, Dallas' }), textoIA('Con gusto, el distribuidor autorizado de la compañía te escribe pronto.')])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  const aviso = salida.avisos.find(a => /pide hablar con una persona/.test(a.texto))
  assert.ok(aviso)
  assert.match(aviso.texto, /🎁 Regalo: Premio sorpresa a domicilio/)
  assert.equal(ruleta.textoEleccion('ruleta'), 'Girar la ruleta')
})

test('G12: responder "la ruleta" o "surprise" va a Sonnet (usa herramienta), no a Haiku', () => {
  for (const t of ['La ruleta', 'sorpresa', 'The wheel please', 'Surprise!']) {
    const r = elegirRuta({ historial: [{ rol: 'bot', texto: '¿Ruleta o sorpresa?' }, { rol: 'cliente', texto: t }], citas: [] }, config)
    assert.equal(r.nivel, 'complejo', t)
    assert.equal(r.motivo, 'regalo', t)
  }
  const regreso = elegirRuta({ historial: [{ rol: 'cliente', texto: 'Hola, participé en la ruleta y gané: Licuadora (código 7KQ2MX)' }], citas: [] }, config)
  assert.equal(regreso.modelo, config.modelo)
})

// ---------- regreso con segunda frase («Quiero agendar mi cita…») ----------

const JID3 = '15550707037@s.whatsapp.net' // chat propio: ningún temporizador de otra prueba lo contesta
const TEL3 = '15550707037'
const JID4 = '15550707047@s.whatsapp.net'
const TEL4 = '15550707047'
const JID5 = '15550707057@s.whatsapp.net'
const TEL5 = '15550707057'
const REGRESO_ES = (premio, codigo) => `Hola, participé en la ruleta y gané: ${premio} (código ${codigo}). Quiero agendar mi cita para recibir mi regalo.`
const REGRESO_EN = (premio, codigo) => `Hi, I played the roulette and won: ${premio} (code ${codigo}). I want to schedule my appointment to receive my gift.`

test('G15: el regreso completo (con la segunda frase) se reconoce en español e inglés, con o sin punto, saltos de línea o espacios extra', () => {
  const esperado = (nombre) => ({ nombre, codigo: '7KQ2MX', origen: 'ruleta', pideCita: true })
  assert.deepEqual(ruleta.leerRegresoRuleta(REGRESO_ES('Cuchillo', '7KQ2MX')), esperado('Cuchillo'))
  assert.deepEqual(ruleta.leerRegresoRuleta(REGRESO_EN('Knife', '7KQ2MX')), esperado('Knife'))
  for (const variante of [
    'Hola, participé en la ruleta y gané: Tazas de café (código 7KQ2MX). Quiero agendar mi cita para recibir mi regalo',
    'Hola, participé en la ruleta y gané: Tazas de café (código 7KQ2MX)\nQuiero agendar mi cita para recibir mi regalo.',
    '  Hola,   participé en la ruleta y gané:   Tazas de café   (código   7KQ2MX) .\n\n Quiero agendar   mi cita para recibir mi regalo.  ',
    'Hola, participé en la ruleta y gané: Tazas de café (código 7KQ2MX) Quiero agendar mi cita para recibir mi regalo'
  ]) assert.deepEqual(ruleta.leerRegresoRuleta(variante), esperado('Tazas de café'), JSON.stringify(variante))
  for (const variante of [
    'Hi, I played the roulette and won: 3 tazones (code 7KQ2MX). I want to schedule my appointment to receive my gift',
    'Hi, I played the roulette and won: 3 tazones (code 7KQ2MX)\r\nI want to schedule my appointment to receive my gift.',
    'Hi,  I played the roulette and won:  3 tazones  ( code 7KQ2MX ).   I want to schedule my appointment to receive my gift.'
  ]) assert.deepEqual(ruleta.leerRegresoRuleta(variante), esperado('3 tazones'), JSON.stringify(variante))
  // el formato anterior (sin segunda frase) sigue valiendo, sin marcar que pide cita
  assert.deepEqual(ruleta.leerRegresoRuleta('Hola, participé en la ruleta y gané: Tabla (código 7KQ2MX)'), { nombre: 'Tabla', codigo: '7KQ2MX', origen: 'ruleta' })
})

test('G16: al recibir el regreso completo, Sofía registra el premio y va directo a la cita: sin volver a preguntar ruleta/sorpresa ni mandar enlace', async () => {
  for (const [idioma, J, T] of [['es', JID3, TEL3], ['en', JID4, TEL4]]) {
    const texto = idioma === 'es' ? REGRESO_ES('Cuchillo', ruleta.codigoRuleta(T)) : REGRESO_EN('Knife', ruleta.codigoRuleta(T))
    almacen._reiniciarParaPruebas()
    ajustes.ofertas = []
    ajustes.ruletaUrl = URL_QA // con URL lista: aun así no se manda otro enlace
    const llamadas = fetchFalso()
    // prospecto que había elegido ruleta pero el enlace le llegó por otro lado (no consta como enviado)
    almacen.crearOActualizarChat(J, { estado: 'prospecto', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX', telefono: T, nombreReal: 'Ana', eleccionRegalo: { opcion: 'ruleta', t: Date.now() } })
    almacen.fijarWorkspace(J, { workspaceId: 'qa-alpha', fuente: 'prueba' })
    const respuesta = idioma === 'es'
      ? '¡Felicidades por tu cuchillo! 🎉 Te lo llevamos en la visita a tu casa. ¿Te queda mejor el jueves a las 6 de la tarde o el sábado a las 11 de la mañana?'
      : 'Congratulations on your knife! 🎉 We will bring it to your in-home visit. Would Thursday at 6 pm or Saturday at 11 am work better?'
    const sis = iaFalsa([textoIA(respuesta)])
    const salida = io()
    const m = crearManejador(salida)
    await m.procesar(mensaje({ jid: J, id: 'g16-' + idioma, texto }), 'notify')
    await m.contestar(J) // antes que el temporizador: así la respuesta sale en esta prueba
    const chat = almacen.obtenerChat(J)
    assert.equal(chat.regalo.pideCita, true)
    assert.ok(salida.avisos.some(a => /giró la ruleta y ganó/.test(a.texto)), 'aviso al grupo')
    await vaciarCrm()
    assert.ok(llamadas.some(l => l.body?.answers?.premio_ruleta === chat.regalo.nombre), 'Royal Sales IA')
    const s = sis.at(-1)
    assert.match(s, /pasa directo a la cita: pídele la calle y el número de su casa para agendar la entrega de su regalo \(ya tienes Dallas: no se los vuelvas a pedir\)/)
    assert.match(s, /Ya pidió agendar su cita para recibir su regalo/)
    assert.match(s, /NO le vuelvas a preguntar si quiere ruleta o premio sorpresa ni le mandes otro enlace/)
    assert.doesNotMatch(s, /Todavía no sabe cómo quiere su regalo/)
    assert.doesNotMatch(s, /su enlace personal YA está listo/)
    if (idioma === 'en') assert.match(s, /INGLÉS/)
    assert.deepEqual(salida.enviados, [respuesta], 'una respuesta, sin enlace de la ruleta')
  }
})

test('G17: regreso sin ciudad pide de una vez la dirección completa para la entrega; con cita ya agendada recuerda esa cita y no agenda otra', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  fetchFalso()
  almacen.crearOActualizarChat(JID5, { estado: 'prospecto', telefono: TEL5 })
  almacen.fijarWorkspace(JID5, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  let sis = iaFalsa([textoIA('¡Felicidades! 🎉 Para agendar la entrega de tu regalo, ¿me compartes tu dirección completa (calle y número, ciudad y código postal)?')])
  const m = crearManejador(io())
  await m.procesar(mensaje({ jid: JID5, id: 'g17a', texto: REGRESO_ES('Espumador', ruleta.codigoRuleta(TEL5)) }), 'notify')
  await m.contestar(JID5)
  assert.match(sis.at(-1), /pasa directo a la cita: pídele de una vez su dirección completa \(calle y número, ciudad y código postal\) para agendar la entrega de su regalo, no solo la ciudad/)
  assert.doesNotMatch(sis.at(-1), /Todavía no sabe cómo quiere su regalo/)

  almacen.agregarCita({ id: 'cita-g17', chatId: JID5, estado: 'agendada', inicio: new Date(Date.now() + 86400_000).toISOString(), fin: new Date(Date.now() + 88800_000).toISOString(), modalidad: 'presencial', direccion: '1 Main St' })
  almacen.agregarAlHistorial(JID5, 'cliente', '¿Entonces me lo llevan?')
  sis = iaFalsa([textoIA('¡Sí! Te lo llevamos en tu cita 😊')])
  await m.contestar(JID5)
  assert.match(sis.at(-1), /Ya tiene cita: celébralo en una frase y recuérdale que su premio se lo llevan en esa cita/)
})

// ---------- pregunta siempre, foto con el enlace y compuerta de la cita ----------

/** IA falsa que guarda también los mensajes de cada llamada (para leer los resultados de herramientas) */
function iaConMensajes (respuestas) {
  const llamadas = []
  let i = 0
  usarClienteIA({ messages: { create: async (p) => { llamadas.push({ system: p.system, messages: JSON.parse(JSON.stringify(p.messages)) }); return respuestas[Math.min(i++, respuestas.length - 1)] } } })
  return llamadas
}
const resultadoHerramienta = (llamada) => {
  const ult = llamada.messages.at(-1)
  return Array.isArray(ult.content) ? ult.content.filter(b => b.type === 'tool_result').map(b => b.content).join('\n') : ''
}
const JID6 = '15550707067@s.whatsapp.net'
const TEL6 = '15550707067'

test('G18: aunque llegue del anuncio de la ruleta/Santa diciendo «quiero participar en la ruleta», Sofía PREGUNTA primero; el enlace sale solo cuando elige ruleta', async () => {
  almacen._reiniciarParaPruebas()
  ajustes.ofertas = []
  ajustes.ruletaUrl = URL_QA
  fetchFalso()
  almacen.crearOActualizarChat(JID6, { estado: 'prospecto', telefono: TEL6, nombre: 'Ana', origen: 'anuncio', anuncio: 'Santa: gira la ruleta' })
  almacen.fijarWorkspace(JID6, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  almacen.agregarAlHistorial(JID6, 'cliente', 'Hola, soy Ana. Quiero participar en la ruleta por mi obsequio')
  // la IA intenta guardar «ruleta» de una: se rechaza y no sale ningún enlace
  const pregunta = '¡Hola, Ana! 😊 ¿Prefieres girar la ruleta 🎡 o un premio sorpresa que te llevamos a tu casa?'
  const llamadas = iaConMensajes([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA(pregunta)])
  const salida = io()
  const m = crearManejador(salida)
  await m.contestar(JID6)
  assert.match(llamadas[0].system, /Hazle esta pregunta SIEMPRE, aunque ya haya mencionado la ruleta, Santa o el sorteo/)
  assert.match(resultadoHerramienta(llamadas[1]), /Todavía no le hiciste la pregunta/)
  assert.deepEqual(salida.enviados, [pregunta], 'solo la pregunta, sin enlace ni foto')
  assert.equal(almacen.obtenerChat(JID6).eleccionRegalo, undefined)
  // contesta «la ruleta» → ahora sí: su enlace con la foto
  almacen.agregarAlHistorial(JID6, 'cliente', 'La ruleta')
  iaConMensajes([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('¡Listo! Gírala y me cuentas qué te tocó 🎁')])
  await m.contestar(JID6)
  assert.equal(almacen.obtenerChat(JID6).eleccionRegalo.opcion, 'ruleta')
  assert.equal(salida.enviados.at(-1), conFoto(`${URL_QA}/?c=${ruleta.codigoRuleta(TEL6)}`))
  // y si elige sorpresa en otro chat, no sale ningún enlace
  assert.equal(ruleta.textoEleccion('sorpresa'), 'Premio sorpresa a domicilio')
})

test('G19: el enlace va en un mensaje de IMAGEN (og-regalo.png) con el enlace completo y clicable al pie; si la foto falla, sale el texto igual', async () => {
  const archivo = fs.readFileSync('assets/og-regalo.png')
  assert.ok(archivo.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), 'es un PNG')
  assert.ok(ruleta.imagenRuleta().equals(archivo), 'la foto que se manda es la del repo')
  const enlace = 'https://ruleta-cocina.vercel.app/?c=' + ruleta.codigoRuleta(TEL6)
  for (const [idioma, cliente] of [['es', 'La ruleta'], ['en', 'The wheel please']]) {
    prospecto(cliente)
    ajustes.ruletaUrl = 'https://ruleta-cocina.vercel.app'
    almacen.crearOActualizarChat(JID, { telefono: TEL6 })
    if (idioma === 'en') { almacen.agregarAlHistorial(JID, 'bot', 'Would you rather spin the wheel or get a surprise gift?'); almacen.agregarAlHistorial(JID, 'cliente', 'The wheel please, thank you so much') }
    iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA(idioma === 'en' ? 'Great! Spin it and tell me what you got 🎁' : '¡Listo! Gírala y me cuentas 🎁')])
    const fotos = []
    const salida = io()
    salida.enviarImagen = async (jid, m) => { fotos.push(m) }
    await crearManejador(salida).contestar(JID)
    assert.equal(fotos.length, 1, 'un mensaje de imagen')
    assert.ok(fotos[0].imagen.equals(archivo))
    assert.equal(fotos[0].mimetype, 'image/png')
    assert.equal(fotos[0].caption, ruleta.textoEnlaceRuleta(enlace, idioma))
    // el enlace va completo, separado por espacios y sin puntuación pegada: WhatsApp lo vuelve clicable
    assert.match(fotos[0].caption, new RegExp(`(^|\\s)${enlace.replace(/[.?]/g, '\\$&')}$`))
    if (idioma === 'en') assert.match(fotos[0].caption, /Spin your wheel/)
  }
  // la foto falla → el texto con el enlace sale igual (nunca se pierde el enlace)
  prospecto('La ruleta')
  ajustes.ruletaUrl = URL_QA
  iaFalsa([uso('guardar_eleccion_regalo', { eleccion: 'ruleta' }), textoIA('¡Listo!')])
  const salida = io()
  salida.enviarImagen = async () => { throw new Error('media caída') }
  await crearManejador(salida).contestar(JID)
  assert.deepEqual(salida.enviados, ['¡Listo!', ruleta.textoEnlaceRuleta(`${URL_QA}/?c=${ruleta.codigoRuleta(TEL)}`)])
  assert.ok(almacen.obtenerChat(JID).ruletaEnviada)
})

test('G20: compuerta — antes de girar la ruleta o elegir sorpresa no hay cita; después del premio o de la sorpresa, sí', async () => {
  const agente = await import('../agente.js')
  // (a) sin elegir: ni ciudad ni cita
  prospecto('Me llamo Ana')
  almacen.crearOActualizarChat(JID, { ciudad: '', zona: '' })
  ajustes.ruletaUrl = URL_QA
  let llamadas = iaConMensajes([uso('consultar_disponibilidad', { modalidad: 'presencial' }), textoIA('¿Prefieres girar la ruleta 🎡 o un premio sorpresa?')])
  await crearManejador(io()).contestar(JID)
  assert.equal(agente.compuertaCita(almacen.obtenerChat(JID)), 'sin_eleccion')
  assert.match(resultadoHerramienta(llamadas[1]), /Todavía no eligió su regalo/)
  assert.doesNotMatch(llamadas[0].system, /pregúntale su ciudad y código postal/)
  assert.match(llamadas[0].system, /COMPUERTA: hasta que elija, NO pidas ciudad ni código postal y NO ofrezcas cita/)

  // (b) eligió ruleta y ya tiene su enlace: ni aceptar demo, ni horarios, ni agendar (aunque pida agendar)
  prospecto('Quiero agendar ya la visita')
  ajustes.ruletaUrl = URL_QA
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'ruleta', t: Date.now() }, ruletaEnviada: Date.now() })
  assert.equal(agente.compuertaCita(almacen.obtenerChat(JID)), 'esperando_ruleta')
  llamadas = iaConMensajes([
    uso('acepto_demostracion', {}),
    uso('consultar_disponibilidad', { modalidad: 'presencial' }),
    uso('agendar_cita', { modalidad: 'presencial', nombre: 'Ana', inicio: new Date(Date.now() + 86400_000).toISOString(), direccion: '1 Main St, Dallas, TX 75201', ciudad: 'Dallas' }),
    textoIA('¡Claro! Cuando gires tu ruleta, me cuentas qué te tocó 🎁')
  ])
  const salida = io()
  await crearManejador(salida).contestar(JID)
  for (let i = 1; i <= 3; i++) assert.match(resultadoHerramienta(llamadas[i]), /Todavía no gira su ruleta: NO ofrezcas cita/, 'herramienta ' + i)
  assert.equal(almacen.obtenerChat(JID).aceptoDemo, undefined)
  assert.equal(almacen.listarCitas().filter(c => c.chatId === JID).length, 0, 'no se agendó nada')
  assert.match(llamadas[0].system, /NO preguntes «¿te aparto una cita\?»/)
  assert.match(llamadas[0].system, /recuérdale con suavidad que gire su ruleta/)

  // (c) volvió con su premio: la compuerta se abre y va directo a la cita
  almacen.crearOActualizarChat(JID, { regalo: { nombre: 'Cuchillo', codigo: ruleta.codigoRuleta(TEL), origen: 'ruleta', pideCita: true, t: Date.now() } })
  almacen.agregarAlHistorial(JID, 'cliente', 'Gané el cuchillo')
  assert.equal(agente.compuertaCita(almacen.obtenerChat(JID)), '')
  llamadas = iaConMensajes([uso('consultar_disponibilidad', { modalidad: 'presencial' }), textoIA('¡Felicidades! ¿Jueves o sábado?')])
  await crearManejador(io()).contestar(JID)
  assert.doesNotMatch(resultadoHerramienta(llamadas[1]), /Todavía no/)
  assert.match(llamadas[0].system, /pasa directo a la cita/)
  assert.doesNotMatch(llamadas[0].system, /NO ofrezcas cita/)

  // (d) eligió el premio sorpresa: también se puede proponer la cita
  prospecto('La sorpresa')
  llamadas = iaConMensajes([uso('guardar_eleccion_regalo', { eleccion: 'sorpresa' }), uso('consultar_disponibilidad', { modalidad: 'presencial' }), textoIA('¡Listo! ¿Jueves o sábado?')])
  await crearManejador(io()).contestar(JID)
  assert.equal(agente.compuertaCita(almacen.obtenerChat(JID)), '')
  assert.match(resultadoHerramienta(llamadas[1]), /sigue con la cita/)
  assert.doesNotMatch(resultadoHerramienta(llamadas[2]), /Todavía no/)
})
