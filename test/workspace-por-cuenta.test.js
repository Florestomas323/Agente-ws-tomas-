// Regla de Tomas (2026-12-20): todo prospecto cuyo anuncio de origen es de la cuenta publicitaria
// de APC (1409761664583389) se registra en el workspace APC, y los de la cuenta de Impact
// (1020906603220091) en Impact, sin importar qué número atienda el chat. Y los chats que ya
// cayeron en Impact por defecto pasan a APC con sus mismos datos, sin volver a tocar Impact.
// Configuración real del servicio royal-cita-ia-qa. Teléfonos y nombres ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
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
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const ws = await import('../workspace.js')
const crm = await import('../crm.js')
const ruleta = await import('../ruleta.js')
const { usarClienteIA } = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false

const APC_ROYAL = 'mWKH62sWQHEwjLMvPZ8q'
const IMPACT_ROYAL = 'IS206ZW8IcWZhKAy7vNS'
const AD_GA_CREATIVO_1 = '120250316221140757' // «GA | Regalo | Creativo 1 | WhatsApp», cuenta APC
const AD_DFW_SANTA = '120250191035070578' // «DFW | Regalo Santa | Ruleta», cuenta Impact

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
function io () {
  const avisos = []
  return {
    avisos,
    enviarTexto: async () => {},
    escribiendo: async () => {},
    avisar: async (texto, extras = [], grupos = []) => { avisos.push({ texto, extras, grupos }) },
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}

test('C01: anuncio GA de la cuenta APC → workspace APC aunque su título no diga Georgia', () => {
  const r = ws.resolverWorkspaceInicial({ esAnuncio: true, id: AD_GA_CREATIVO_1, titulo: 'GA Santa', texto: 'GA Santa Reclama tu regalo' })
  assert.deepEqual(r, { workspaceId: 'apc', fuente: 'anuncio_id' })
})

test('C02: anuncio NUEVO de la cuenta APC (aún no listado) → APC por la cuenta', () => {
  const nuevo = '120250399999990757'
  assert.equal(Object.hasOwn(ajustes.anunciosPorWorkspace, nuevo), false)
  assert.deepEqual(ws.resolverWorkspaceInicial({ esAnuncio: true, id: nuevo, titulo: 'Promo', texto: 'Promo' }),
    { workspaceId: 'apc', fuente: 'anuncio_cuenta:1409761664583389' })
})

test('C03: anuncios de la cuenta Impact (listado y nuevo) → Impact; sin anuncio → por defecto', () => {
  assert.deepEqual(ws.resolverWorkspaceInicial({ esAnuncio: true, id: AD_DFW_SANTA, texto: '' }), { workspaceId: 'qa-alpha', fuente: 'anuncio_id' })
  assert.deepEqual(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '120250399999990578', texto: '' }),
    { workspaceId: 'qa-alpha', fuente: 'anuncio_cuenta:1020906603220091' })
  // un id que no es de ninguna de las dos cuentas sigue la regla de antes (palabras / defecto)
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '120250399999991234', texto: 'Lawrenceville' }).workspaceId, 'apc')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '120250399999991234', texto: 'x' }).fuente, 'defecto')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: false }).fuente, 'defecto')
  assert.deepEqual(ws.revisarConfiguracionWorkspaces().filter(p => /cuenta Meta|anuncio \d/.test(p)), [])
})

test('C04: chat nuevo del anuncio APC en el número de Impact → se registra en APC con la clave de APC', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso(() => ({ status: 201, body: { success: true, prospectId: 'APC-NUEVO' } }))
  usarClienteIA({ messages: { create: async () => textoIA('¡Hola! Soy Sofía 😊 ¿En qué ciudad vives?') } })
  const JID = '15550404001@s.whatsapp.net'
  const m = crearManejador(io())
  await m.procesar(mensaje({ jid: JID, id: 'c4', texto: 'Hola, quiero mi regalo', anuncio: { id: AD_GA_CREATIVO_1, titulo: 'GA Santa', cuerpo: '' } }), 'notify')
  await m.revisarTodo()
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'apc')
  assert.equal(chat.workspaceFuente, 'anuncio_id')
  const leads = llamadas.filter(l => l.url.endsWith('/api/website/leads'))
  assert.ok(leads.length >= 1)
  for (const l of llamadas) {
    assert.equal(l.headers['X-Integration-Key'], CLAVE_APC, 'nada sale con la clave de Impact')
    assert.equal(l.headers['X-Expected-Workspace'], APC_ROYAL)
  }
  assert.equal(leads[0].body.adId, AD_GA_CREATIVO_1)
})

/** Chat como quedaron Tufita y Gueri: anuncio APC, workspace Impact por defecto, ya en el CRM de Impact */
function chatFugado (jid, telefono) {
  almacen.crearOActualizarChat(jid, {
    estado: 'prospecto', origen: 'anuncio', nombre: 'Prospecto Ficticio', telefono,
    anuncio: 'GA Santa', anuncioId: AD_GA_CREATIVO_1, anuncioUrl: '',
    ciudad: 'Atlanta', estadoUS: 'GA', avance: 'Enlace de la ruleta enviado',
    eleccionRegalo: { opcion: 'ruleta', t: Date.now() },
    historial: [{ rol: 'cliente', texto: 'Hola', t: Date.now() }]
  })
  almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'defecto' })
  almacen.crearOActualizarChat(jid, { crm: { workspaceId: 'qa-alpha', zona: '', id: 'IMPACT-' + telefono.slice(-4), enviado: Date.now() } })
  return almacen.obtenerChat(jid)
}

test('C05: corrección al arrancar: el chat pasa a APC y se registra ahí con los mismos datos, sin tocar Impact', async () => {
  almacen._reiniciarParaPruebas()
  const JID = '15550404002@s.whatsapp.net'
  const antes = chatFugado(JID, '15550404002')
  const codigoAntes = ruleta.codigoRuleta(ruleta.telefonoRuleta(antes))
  // un estado que ya estaba en la cola para Impact
  crm.sincronizarEstado(JID, 'progress')

  const corregidos = almacen.corregirWorkspaces(ws.correccionPorCuenta)
  assert.deepEqual(corregidos, [JID])
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'apc')
  assert.equal(chat.workspaceFuente, 'correccion:anuncio_id')
  assert.equal(chat.zona, 'apc-georgia', 'zona de APC por su ubicación (Atlanta, GA)')
  assert.equal(chat.crm, null, 'el prospectId de Impact no vale en APC')
  assert.equal(chat.workspaceAnterior.workspaceId, 'qa-alpha')
  assert.equal(chat.workspaceAnterior.crm.id, 'IMPACT-4002', 'queda el rastro del registro de Impact')
  assert.ok(almacen.colaCrm().filter(i => i.chatId === JID).every(i => i.workspaceId === 'apc'))

  // idempotente: una segunda vuelta (otro reinicio) no hace nada
  assert.deepEqual(almacen.corregirWorkspaces(ws.correccionPorCuenta), [])

  const llamadas = fetchFalso((l) => ({ status: l.url.endsWith('/status') ? 200 : 201, body: { success: true, prospectId: 'APC-1' } }))
  crm.sincronizarProspecto(JID)
  await crm.procesarColaCrm()
  assert.ok(llamadas.length >= 2)
  for (const l of llamadas) {
    assert.equal(l.headers['X-Integration-Key'], CLAVE_APC, 'ni un envío más a Impact (no se restaura de la papelera)')
    assert.equal(l.headers['X-Expected-Workspace'], APC_ROYAL)
    assert.notEqual(l.headers['X-Expected-Workspace'], IMPACT_ROYAL)
  }
  const lead = llamadas.find(l => l.url.endsWith('/api/website/leads'))
  assert.equal(lead.body.externalId, 'wa:' + JID)
  assert.equal(lead.body.adId, AD_GA_CREATIVO_1, 'atribución: mismo anuncio')
  assert.equal(lead.body.answers.etapa_sofia, 'Enlace de la ruleta enviado', 'misma etapa')
  assert.equal(lead.body.answers.codigo_ruleta, codigoAntes, 'mismo código de ruleta')
  assert.ok(lead.body.answers.zona, 'con su zona de APC')
  // el estado pendiente salió después del alta, hacia APC, sin el prospectId de Impact
  const estado = llamadas.find(l => l.url.endsWith('/status'))
  assert.ok(llamadas.indexOf(lead) < llamadas.indexOf(estado))
  assert.notEqual(estado.body.prospectId, 'IMPACT-4002')
  assert.equal(almacen.obtenerChat(JID).crm.workspaceId, 'apc')
})

test('C06: la corrección no toca lo que no es una fuga', () => {
  almacen._reiniciarParaPruebas()
  // 1) anuncio de Impact en Impact
  const a = '15550404003@s.whatsapp.net'
  almacen.crearOActualizarChat(a, { estado: 'prospecto', telefono: '15550404003', anuncioId: AD_DFW_SANTA })
  almacen.fijarWorkspace(a, { workspaceId: 'qa-alpha', fuente: 'defecto' })
  // 2) sin anuncio (frase clave) en Impact por defecto
  const b = '15550404004@s.whatsapp.net'
  almacen.crearOActualizarChat(b, { estado: 'prospecto', telefono: '15550404004' })
  almacen.fijarWorkspace(b, { workspaceId: 'qa-alpha', fuente: 'defecto' })
  // 3) anuncio APC pero el dueño lo fijó explícitamente en Impact (mapa / migración por CRM)
  const c = '15550404005@s.whatsapp.net'
  almacen.crearOActualizarChat(c, { estado: 'prospecto', telefono: '15550404005', anuncioId: AD_GA_CREATIVO_1 })
  almacen.fijarWorkspace(c, { workspaceId: 'qa-alpha', fuente: 'migracion:crm' })
  // 4) anuncio APC ya en APC
  const d = '15550404006@s.whatsapp.net'
  almacen.crearOActualizarChat(d, { estado: 'prospecto', telefono: '15550404006', anuncioId: AD_GA_CREATIVO_1 })
  almacen.fijarWorkspace(d, { workspaceId: 'apc', fuente: 'anuncio_id' })
  assert.deepEqual(almacen.corregirWorkspaces(ws.correccionPorCuenta), [])
  assert.equal(almacen.obtenerChat(c).workspaceId, 'qa-alpha')
  // y el workspace sigue sin poder cambiarse por la vía normal
  almacen.crearOActualizarChat(a, { workspaceId: 'apc' })
  assert.equal(almacen.obtenerChat(a).workspaceId, 'qa-alpha')
})
