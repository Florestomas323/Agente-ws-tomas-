// Enrutamiento de modelos: Haiku 5.5 para saludos y respuestas simples; Sonnet para precio,
// objeciones, negociación de cita y lo dudoso. Las notas de voz siguen yendo a OpenAI (Whisper)
// y el texto transcrito se enruta igual que un mensaje escrito. Solo datos ficticios de QA.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, mensaje } from './entorno.js'

preparar({ env: { OPENAI_API_KEY: 'sk-openai-ficticia', OPENAI_URL: 'https://openai-qa.invalid' } })
const almacen = await import('../almacen.js')
const { config, ajustes } = await import('../config.js')
const { clasificarRuta, elegirRuta, PREFIJO_VOZ } = await import('../ruta.js')
const { responder, usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const { transcribirAudio } = await import('../audio.js')

const HAIKU = 'claude-haiku-5-5'
const SONNET = 'claude-sonnet-5-5'

const cliente = (texto) => ({ rol: 'cliente', texto })
const bot = (texto) => ({ rol: 'bot', texto })
const ruta = (historial, extra = {}) => clasificarRuta({ historial, ...extra })

// ---------- IDs y configuración ----------

test('R00: IDs por defecto — Sonnet sigue en MODELO_IA y Haiku 5.5 en MODELO_IA_SIMPLE', () => {
  assert.equal(config.modelo, SONNET)
  assert.equal(config.modeloSimple, HAIKU)
  assert.equal(config.enrutarModelos, true)
  const cfg = { modelo: SONNET, modeloSimple: HAIKU, enrutarModelos: true }
  assert.equal(elegirRuta({ historial: [cliente('Hola')] }, cfg).modelo, HAIKU)
  assert.equal(elegirRuta({ historial: [cliente('¿Cuánto cuesta?')] }, cfg).modelo, SONNET)
  // ENRUTAR_MODELOS=off → todo a Sonnet
  assert.equal(elegirRuta({ historial: [cliente('Hola')] }, { ...cfg, enrutarModelos: false }).modelo, SONNET)
})

// ---------- Saludos y respuestas simples → Haiku ----------

test('R01: saludos, agradecimientos, confirmaciones cortas y preguntas simples → Haiku', () => {
  const casos = {
    Hola: 'saludo',
    'Buenas tardes': 'saludo',
    'Hola, buenos días, ¿cómo está?': 'saludo',
    'hola que tal': 'saludo',
    '¡Muchas gracias!': 'agradecimiento',
    'Gracias, Dios la bendiga': 'agradecimiento',
    Ok: 'confirmacion_corta',
    'Sí, perfecto': 'confirmacion_corta',
    'Hasta luego': 'despedida',
    '👍': 'emoji_o_sticker',
    '¿Quién eres?': 'pregunta_simple',
    '¿De qué empresa son?': 'pregunta_simple',
    '¿Eres un bot?': 'pregunta_simple',
    'Hi, good morning': 'saludo',
    'Thank you': 'agradecimiento'
  }
  for (const [texto, motivo] of Object.entries(casos)) {
    const r = ruta([cliente(texto)])
    assert.equal(r.nivel, 'simple', `"${texto}" debería ir a Haiku (${JSON.stringify(r)})`)
    assert.equal(r.motivo, motivo, `"${texto}"`)
  }
})

// ---------- Objeciones y negociación → Sonnet ----------

test('R02: precio, objeciones, agendar, reagendar, cancelar y quejas → Sonnet', () => {
  const casos = {
    '¿Cuánto cuesta?': 'precio',
    'Hola, ¿qué precio tiene?': 'precio',
    'Está muy caro': 'precio',
    '¿Es gratis?': 'precio',
    'No tengo tiempo': 'objecion',
    'Lo voy a pensar': 'objecion',
    'No me interesa': 'objecion',
    'Tengo que consultarlo con mi esposo': 'objecion',
    'Quiero agendar una cita': 'agendar',
    '¿Tienen disponibilidad el sábado?': 'agendar',
    'Mañana en la tarde': 'agendar',
    '¿Puedo cambiar la cita?': 'reagendar',
    'Necesito reprogramar': 'reagendar',
    'Quiero cancelar': 'cancelar',
    'Ya no voy a poder': 'cancelar',
    'Nadie vino a la cita, qué mal servicio': 'queja',
    'Vivo en Houston': 'ubicacion',
    '77001': 'numeros',
    'Quiero hablar con un asesor': 'humano',
    'Ya tengo mi premio': 'regalo',
    'How much is it?': 'precio'
  }
  for (const [texto, motivo] of Object.entries(casos)) {
    const r = ruta([cliente(texto)])
    assert.equal(r.nivel, 'complejo', `"${texto}" debería ir a Sonnet (${JSON.stringify(r)})`)
    assert.equal(r.motivo, motivo, `"${texto}"`)
  }
})

test('R03: mensajes ambiguos, largos, varios seguidos o con fotos/audios sin transcribir → Sonnet', () => {
  assert.deepEqual([ruta([cliente('Me interesa')]).nivel, ruta([cliente('Me interesa')]).motivo], ['complejo', 'ambiguo'])
  assert.equal(ruta([cliente('Mmm no sé qué decirte')]).nivel, 'complejo')
  assert.equal(ruta([cliente('Es para mi casa nueva y quisiera saber cómo funciona todo esto porque mi familia es grande y cocinamos mucho')]).nivel, 'complejo')
  assert.equal(ruta([cliente('hola'), cliente('hola'), cliente('hola')]).motivo, 'varios_mensajes')
  assert.equal(ruta([cliente('[El cliente envió una foto]')]).motivo, 'multimedia')
  assert.equal(ruta([cliente('[El cliente envió una nota de voz que no se pudo escuchar]')]).motivo, 'audio_sin_transcribir')
  assert.equal(ruta([]).motivo, 'sin_mensaje_pendiente')
  assert.equal(ruta([cliente('Hola'), bot('Hola, soy Sofía')]).nivel, 'complejo', 'sin mensaje pendiente del cliente')
})

test('R04: mensaje corto dentro de una negociación de cita en curso → Sonnet', () => {
  const negociando = [
    cliente('Hola, quiero la demostración'),
    bot('¡Claro! Tengo libre el jueves a las 5:00 pm o el viernes a las 10:00 am. ¿Cuál te queda mejor?')
  ]
  for (const corto of ['Sí', 'ok', 'Perfecto', 'Gracias', '👍']) {
    const r = ruta([...negociando, cliente(corto)])
    assert.equal(r.nivel, 'complejo', `"${corto}" en plena negociación no baja a Haiku`)
    assert.equal(r.motivo, 'negociacion_en_curso')
  }
  assert.equal(ruta([...negociando, cliente('a las 5')]).nivel, 'complejo')
  // el bot pidió ciudad/código postal: la respuesta corta también va a Sonnet
  assert.equal(ruta([cliente('Hola'), bot('¿En qué ciudad vives y cuál es tu código postal?'), cliente('Katy')]).nivel, 'complejo')
  // cita con recordatorio pendiente de confirmar: «sí» = confirmar la cita (herramienta) → Sonnet
  assert.equal(ruta([cliente('sí')], { citas: [{ recordatorio: Date.now(), confirmacion: '' }] }).motivo, 'confirmacion_pendiente')
  // aceptó la cita pero aún no hay horario
  assert.equal(ruta([cliente('ok')], { aceptoDemo: true }).motivo, 'negociacion_en_curso')
  // en cambio, si el bot solo saludó, un «bien y tú» es simple
  assert.equal(ruta([cliente('Hola'), bot('¡Hola! ¿Cómo estás?'), cliente('Bien y tú')]).nivel, 'simple')
})

// ---------- responder(): modelo usado, caída a Sonnet sin duplicar ----------

/** IA falsa: anota cada llamada y contesta con la función `contestar(params, n)` */
function iaFalsa (contestar) {
  const llamadas = []
  usarClienteIA({
    messages: {
      create: async (params) => {
        llamadas.push(params)
        return contestar(params, llamadas.length)
      }
    }
  })
  return llamadas
}
const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const usoHerramienta = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })

function chatCon (jid, historial) {
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', workspaceId: 'qa-alpha' })
  for (const h of historial) almacen.agregarAlHistorial(jid, h.rol, h.texto)
}

test('R05: saludo → una sola llamada, a Haiku, con las mismas instrucciones y herramientas', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404001@s.whatsapp.net'
  chatCon(JID, [cliente('Hola, buenas noches')])
  const llamadas = iaFalsa(() => textoIA('¡Hola! Soy Sofía 😊 ¿Me compartes tu nombre?'))
  const r = await responder(JID)
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].model, HAIKU)
  assert.ok(llamadas[0].tools?.length, 'Haiku recibe las herramientas (para saber cuándo escalar)')
  assert.match(llamadas[0].system, /Contexto de esta conversación/)
  assert.equal(r.texto, '¡Hola! Soy Sofía 😊 ¿Me compartes tu nombre?')
  assert.deepEqual(r.ruta, { modelo: HAIKU, motivo: 'saludo' })
})

test('R06: objeción de precio → directo a Sonnet', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404002@s.whatsapp.net'
  chatCon(JID, [cliente('¿Cuánto cuesta la demostración?')])
  const llamadas = iaFalsa(() => textoIA('La demostración no tiene costo.'))
  const r = await responder(JID)
  assert.deepEqual(llamadas.map(l => l.model), [SONNET])
  assert.equal(r.ruta.motivo, 'precio')
})

test('R07: Haiku pide una herramienta de cita → se descarta sin ejecutarla y responde Sonnet (una sola respuesta)', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404003@s.whatsapp.net'
  chatCon(JID, [cliente('Hola')])
  const llamadas = iaFalsa((p) => p.model === HAIKU
    ? usoHerramienta('guardar_ubicacion', { ciudad: 'Dallas', estado: 'TX', zona: 'qa-alpha-tx' })
    : textoIA('¡Hola! Soy Sofía. ¿En qué ciudad vives?'))
  const r = await responder(JID)
  assert.deepEqual(llamadas.map(l => l.model), [HAIKU, SONNET])
  assert.equal(almacen.obtenerChat(JID).ciudad, undefined, 'la herramienta que pidió Haiku no se ejecutó')
  assert.equal(r.texto, '¡Hola! Soy Sofía. ¿En qué ciudad vives?')
  assert.equal(r.ubicacion, undefined)
  assert.equal(r.ruta.modelo, SONNET)
  assert.equal(r.ruta.motivo, 'escalado_desde_simple')
  // Sonnet recibe la conversación intacta (sin restos del intento de Haiku)
  assert.deepEqual(llamadas[1].messages, [{ role: 'user', content: 'Hola' }])
})

test('R08: Haiku falla (error de API, texto vacío o corte) → cae a Sonnet sin perder el mensaje', async () => {
  for (const fallo of [
    () => { const e = new Error('overloaded'); e.status = 529; throw e },
    () => textoIA(''),
    () => ({ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Hola, soy So' }] }),
    () => ({ stop_reason: 'refusal', content: [] })
  ]) {
    almacen._reiniciarParaPruebas()
    const JID = '15550404004@s.whatsapp.net'
    chatCon(JID, [cliente('Gracias')])
    const llamadas = iaFalsa((p) => p.model === HAIKU ? fallo() : textoIA('¡Con gusto!'))
    const r = await responder(JID)
    assert.deepEqual(llamadas.map(l => l.model), [HAIKU, SONNET])
    assert.equal(r.texto, '¡Con gusto!')
    assert.deepEqual(llamadas[1].messages, [{ role: 'user', content: 'Gracias' }])
  }
})

test('R09: «sí» corto en plena negociación → Sonnet desde el inicio', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404005@s.whatsapp.net'
  chatCon(JID, [cliente('Me interesa'), bot('Te propongo el martes a las 6:00 pm. ¿Te aparto ese horario?'), cliente('Sí')])
  const llamadas = iaFalsa(() => textoIA('¡Listo!'))
  const r = await responder(JID)
  assert.deepEqual(llamadas.map(l => l.model), [SONNET])
  assert.equal(r.ruta.motivo, 'negociacion_en_curso')
})

test('R10: los mensajes de seguimiento siguen con Sonnet', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404006@s.whatsapp.net'
  chatCon(JID, [cliente('Hola'), bot('¡Hola! ¿Cómo estás?')])
  const llamadas = iaFalsa(() => textoIA('¿Sigues por aquí?'))
  await responder(JID, { seguimiento: 1 })
  assert.deepEqual(llamadas.map(l => l.model), [SONNET])
})

// ---------- Notas de voz: OpenAI (Whisper) sin cambios y luego el mismo enrutamiento ----------

/** fetch falso: OpenAI devuelve el texto; cualquier otra cosa (CRM) responde OK */
function fetchConTranscripcion (texto) {
  const llamadas = []
  globalThis.fetch = async (url, init = {}) => {
    llamadas.push({ url: String(url), headers: { ...(init.headers || {}) }, body: init.body })
    const esOpenAI = String(url).includes('/v1/audio/transcriptions')
    const body = esOpenAI ? { text: texto } : { success: true, prospectId: 'L1' }
    return { status: 200, ok: true, json: async () => body }
  }
  return llamadas
}

function ioPrueba () {
  const enviados = []
  const transcripciones = []
  return {
    enviados,
    transcripciones,
    enviarTexto: async (jid, texto) => { enviados.push({ jid, texto }) },
    escribiendo: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true,
    // igual que whatsapp.js: descarga el audio y lo pasa a audio.js (OpenAI)
    transcribir: async (msg) => {
      transcripciones.push(msg.key.id)
      return transcribirAudio(Buffer.from('audio-ogg-ficticio'), msg.message.audioMessage?.mimetype)
    }
  }
}

const notaDeVoz = (jid, id) => ({
  key: { remoteJid: jid, id, fromMe: false },
  pushName: 'Prospecto QA',
  messageTimestamp: Math.floor(Date.now() / 1000),
  message: { audioMessage: { mimetype: 'audio/ogg; codecs=opus', seconds: 4, ptt: true } }
})

async function vozYRespuesta (jid, transcrito) {
  almacen._reiniciarParaPruebas()
  ajustes.transcribirAudios = true
  ajustes.simularEscritura = false
  ajustes.marcarComoLeido = false
  const red = fetchConTranscripcion(transcrito)
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', workspaceId: 'qa-alpha' })
  const salida = ioPrueba()
  const m = crearManejador(salida)
  const llamadasIA = iaFalsa((p) => textoIA(p.model === HAIKU ? '¡Hola! Soy Sofía 😊' : 'Te cuento con gusto.'))
  await m.procesar(notaDeVoz(jid, 'voz-' + Math.random()), 'notify')
  await m.contestar(jid)
  return { red, salida, llamadasIA }
}

test('R11: nota de voz con saludo → se transcribe con OpenAI (Whisper) y el texto va a Haiku', async () => {
  const JID = '15550404007@s.whatsapp.net'
  const { red, salida, llamadasIA } = await vozYRespuesta(JID, 'Hola, buenas tardes')
  // transcripción: mismo proveedor y flujo (OpenAI /v1/audio/transcriptions, modelo por defecto)
  const openai = red.filter(l => l.url === 'https://openai-qa.invalid/v1/audio/transcriptions')
  assert.equal(openai.length, 1)
  assert.equal(openai[0].headers.Authorization, 'Bearer sk-openai-ficticia')
  assert.ok(openai[0].body instanceof FormData)
  assert.equal(openai[0].body.get('model'), 'gpt-4o-mini-transcribe')
  assert.equal(salida.transcripciones.length, 1)
  // el historial guarda la transcripción y el enrutamiento la trata como texto
  const historial = almacen.obtenerChat(JID).historial
  assert.equal(historial[0].texto, `${PREFIJO_VOZ} Hola, buenas tardes`)
  assert.deepEqual(clasificarRuta({ historial: [historial[0]] }), { nivel: 'simple', motivo: 'saludo', audio: true })
  assert.deepEqual(llamadasIA.map(l => l.model), [HAIKU])
  assert.deepEqual(salida.enviados.map(e => e.texto).join(' '), '¡Hola! Soy Sofía 😊')
})

test('R12: nota de voz con objeción de precio → transcrita con OpenAI y enrutada a Sonnet', async () => {
  const JID = '15550404008@s.whatsapp.net'
  const { red, llamadasIA } = await vozYRespuesta(JID, 'Oiga, ¿y cuánto me va a costar eso?')
  assert.equal(red.filter(l => l.url.endsWith('/v1/audio/transcriptions')).length, 1)
  assert.deepEqual(llamadasIA.map(l => l.model), [SONNET])
})
