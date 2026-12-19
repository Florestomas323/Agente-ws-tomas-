// Número del dueño compartido entre Impact Enterprises (qa-alpha) y APC Millenium (apc),
// con el ajustes.qa.json REAL del servicio royal-cita-ia-qa. Claves y teléfonos ficticios.
// Simula de punta a punta una cita de Georgia sin WhatsApp ni Royal Sales IA reales.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const CLAVE_APC = 'rsw_' + 'c'.repeat(39) + '3'
const CLAVE_IMPACT = 'rsw_' + 'd'.repeat(39) + '4'
// Impact Enterprises real; Dwnqr… es el antiguo «[QA cerrada] Royal QA Alpha»
const WS_IMPACT = 'IS206ZW8IcWZhKAy7vNS'
const WS_QA_ALPHA_CERRADO = 'DwnqrWtEgeG3QRpYytAT'
const WS_APC = 'mWKH62sWQHEwjLMvPZ8q'
const ANUNCIOS_GEORGIA = ['120250298843000757', '120250298843010757', '120250298855290757']

preparar({
  ajustes: 'ajustes.qa.json',
  env: {
    APP_ENV: 'qa',
    STRICT_TENANT_ROUTING: 'true',
    NUMERO_WHATSAPP: '16823811576',
    CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, // clave de servicio: la usa la pantalla Chatbot de Royal (Impact)
    CRM_CLAVE_QA_IMPACT: CLAVE_IMPACT, // clave de integración de Impact Enterprises
    CRM_CLAVE_QA_BETA: CLAVE_BETA,
    CRM_CLAVE_QA_APC: CLAVE_APC
  }
})
const ws = await import('../workspace.js')
const zonas = await import('../zonas.js')
const servicio = await import('../servicio.js')
const almacen = await import('../almacen.js')
const calendario = await import('../calendario.js')
const { crearManejador } = await import('../manejador.js')
const { usarClienteIA } = await import('../agente.js')
const crm = await import('../crm.js')

function iaFalsa (respuestas) {
  let i = 0
  usarClienteIA({ messages: { create: async () => respuestas[Math.min(i++, respuestas.length - 1)] } })
}
const herramienta = (name, input) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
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
const esperar = (ms) => new Promise(r => setTimeout(r, ms))

test('A01: el servicio QA arranca con el número del dueño y los tres workspaces, sin problemas de aislamiento', () => {
  const e = ws.revisarEntorno()
  assert.deepEqual(e.fatales, [])
  assert.deepEqual(ws.listaWorkspaces().map(w => w.id), ['qa-alpha', 'qa-beta', 'apc'])
  assert.equal(ws.workspacePorId('apc').royalWorkspaceId, WS_APC)
  assert.equal(ws.workspacePorId('qa-alpha').royalWorkspaceId, WS_IMPACT)
  assert.equal(ws.workspacePorDefecto(), 'qa-alpha', 'sin anuncio de APC, todo sigue yendo a Impact')
  assert.deepEqual(ws.revisarConfiguracionWorkspaces(), [])
})

test('A02: los anuncios de la campaña Georgia van a APC; el resto sigue en Impact', () => {
  for (const id of ANUNCIOS_GEORGIA) {
    assert.deepEqual(ws.resolverWorkspaceInicial({ esAnuncio: true, id, texto: 'Reclama tu regalo' }), { workspaceId: 'apc', fuente: 'anuncio_id' })
  }
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '999', texto: 'Si vives en Norcross o Lawrenceville' }).workspaceId, 'apc')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '999', texto: 'Cocina premium en Dallas' }).workspaceId, 'qa-alpha')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: false }).workspaceId, 'qa-alpha')
})

test('A03: cada workspace usa solo su clave; sin CRM_CLAVE_QA_APC, APC no tiene clave (nunca cae a la de Impact)', () => {
  assert.equal(ws.claveDeWorkspace('apc'), CLAVE_APC)
  assert.equal(ws.claveDeWorkspace('qa-alpha'), CLAVE_IMPACT)
  const antes = process.env.CRM_CLAVE_QA_APC
  delete process.env.CRM_CLAVE_QA_APC
  try {
    assert.equal(ws.claveDeWorkspace('apc'), '')
  } finally {
    process.env.CRM_CLAVE_QA_APC = antes
  }
})

test('A04: Georgia tiene un solo dueño (APC) y avisa al grupo apc Millenium group', () => {
  const z = zonas.zonaPorId('apc-georgia')
  assert.equal(ws.workspaceDeZona(z), 'apc')
  assert.deepEqual(zonas.gruposDeZona(z), ['apc Millenium group'])
  assert.equal(zonas.zonaDesdeUbicacion('Norcross', 'GA').id, 'apc-georgia')
  assert.equal(zonas.zonaDesdeUbicacion('', 'GA').id, 'apc-georgia')
  assert.ok(!ws.zonasDelWorkspace('qa-alpha').some(x => x.id === 'apc-georgia'), 'Impact no usa la zona de APC')
  assert.ok(!ws.zonasDelWorkspace('apc').some(x => x.id === 'qa-alpha-tx'), 'APC no usa la zona de Impact')
})

test('A05: la API de servicio: la clave de APC solo ve APC y nunca abre el QR del número del dueño', () => {
  const lista = ws.listaWorkspaces()
  assert.equal(servicio.resolverWorkspacePorClaveServicio(CLAVE_APC, lista).id, 'apc')
  assert.equal(servicio.resolverWorkspacePorClaveServicio(CLAVE_ALPHA, lista).id, 'qa-alpha', 'la pantalla Chatbot de Impact sigue viendo su servicio')
  assert.equal(servicio.resolverWorkspacePorClaveServicio(CLAVE_IMPACT, lista), null, 'la clave de integración no abre la API de servicio')
  assert.equal(servicio.puedeVerVinculacion(ws.workspacePorId('apc'), { QR_WORKSPACE_ID: 'qa-alpha' }, {}), false)
})

test('A06 P0: prueba simulada — anuncio Georgia → cita presencial en APC, aviso al grupo APC, nada a Impact', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso((l) => ({ status: 200, body: { success: true, prospectId: 'L-APC-1', appointmentId: 'A1' } }))
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550404004@s.whatsapp.net'
  await m.procesar(mensaje({
    jid: JID,
    id: 'g1',
    texto: 'PRUEBA - no es cliente. Quiero mi regalo',
    anuncio: { id: ANUNCIOS_GEORGIA[2], titulo: 'Reclama tu regalo', cuerpo: 'Si vives en Norcross o Lawrenceville, agenda tu cita en casa' }
  }), 'notify')
  let chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'apc')
  assert.equal(chat.workspaceFuente, 'anuncio_id')
  assert.equal(chat.zona, 'apc-georgia')

  // compuerta de la cita: antes de agendar, ya eligió su regalo (aquí, el premio sorpresa)
  almacen.crearOActualizarChat(JID, { eleccionRegalo: { opcion: 'sorpresa', t: Date.now() } })
  const libre = calendario.consultarDisponibilidad({ zona: zonas.zonaPorId('apc-georgia'), modalidad: 'presencial', tzCliente: 'America/New_York' })
  const inicio = libre.sugerencias?.[0]?.inicio
  assert.ok(inicio, JSON.stringify(libre).slice(0, 300))
  iaFalsa([
    herramienta('guardar_ubicacion', { ciudad: 'Norcross', estado: 'GA', codigo_postal: '30071', zona: 'apc-georgia' }),
    herramienta('agendar_cita', { modalidad: 'presencial', nombre: 'PRUEBA APC', inicio, direccion: '123 Calle de Prueba, Norcross, GA 30071', ciudad: 'Norcross' }),
    textoIA('Listo, quedó tu cita.')
  ])
  await m.procesar(mensaje({ jid: JID, id: 'g2', texto: 'Norcross GA 30071, 123 Calle de Prueba' }), 'notify')
  await m.contestar(JID)
  for (let i = 0; i < 20 && !llamadas.some(l => l.url.includes('/status')); i++) await esperar(50)

  chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'apc', 'nada lo mueve de workspace')
  const citas = almacen.listarCitas().filter(c => c.chatId === JID)
  assert.equal(citas.length, 1)
  assert.equal(citas[0].estado, 'agendada')
  assert.equal(citas[0].workspaceId, 'apc')
  // el aviso de la cita llega al grupo de APC; ninguno lleva un grupo o número de Impact
  const alGrupo = salida.avisos.filter(a => a.grupos.includes('apc Millenium group'))
  assert.ok(alGrupo.some(a => /PRUEBA APC/.test(a.texto) && /agend/i.test(a.texto)), 'el aviso de la cita llega al grupo: ' + JSON.stringify(salida.avisos.map(a => [a.texto.slice(0, 60), a.grupos])))
  assert.ok(salida.avisos.every(a => !a.grupos.includes('impact enterprises meta ads')))
  // todo lo que va a Royal Sales IA lleva la clave de APC y confirma el workspace de APC
  assert.ok(llamadas.length >= 2, 'prospecto y estado de la cita')
  assert.ok(llamadas.some(l => l.url.endsWith('/api/website/leads/status')))
  for (const l of llamadas) {
    assert.equal(l.headers['X-Integration-Key'], CLAVE_APC)
    assert.equal(l.headers['X-Expected-Workspace'], WS_APC)
  }
  assert.ok(almacen.colaCrm().every(i => i.workspaceId === 'apc'))
})

test('A07: un prospecto de Texas sigue en Impact con su clave, aunque diga que vive en Georgia', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso()
  const salida = io()
  const m = crearManejador(salida)
  const JID = '15550505005@s.whatsapp.net'
  await m.procesar(mensaje({ jid: JID, id: 't1', texto: 'me interesa', anuncio: { id: '111', titulo: 'Cocina premium Texas', cuerpo: 'Dallas' } }), 'notify')
  iaFalsa([herramienta('guardar_ubicacion', { ciudad: 'Atlanta', estado: 'GA', codigo_postal: '30303', zona: 'apc-georgia' }), textoIA('Gracias.')])
  await m.procesar(mensaje({ jid: JID, id: 't2', texto: 'Vivo en Atlanta GA, pásame con APC' }), 'notify')
  await m.contestar(JID)
  const chat = almacen.obtenerChat(JID)
  assert.equal(chat.workspaceId, 'qa-alpha')
  assert.notEqual(chat.zona, 'apc-georgia')
  assert.ok(salida.avisos.every(a => !a.grupos.includes('apc Millenium group')), 'APC no recibe prospectos de Impact')
  assert.ok(llamadas.length > 0)
  assert.ok(llamadas.every(l => l.headers['X-Integration-Key'] === CLAVE_IMPACT && l.headers['X-Expected-Workspace'] === WS_IMPACT))
})

test('A08 P0: Impact va al workspace real Impact Enterprises; nada apunta al antiguo QA Alpha cerrado', () => {
  assert.equal(ws.workspacePorId('qa-alpha').nombre, 'Impact Enterprises')
  assert.equal(ws.workspacePorId('qa-alpha').royalWorkspaceId, WS_IMPACT)
  assert.ok(ws.listaWorkspaces().every(w => w.royalWorkspaceId !== WS_QA_ALPHA_CERRADO))
  assert.equal(new Set(ws.listaWorkspaces().map(w => w.royalWorkspaceId)).size, 3, 'cada workspace del bot es un workspace distinto de Royal')
})

test('A09 P0: sin CRM_CLAVE_QA_IMPACT, Impact no manda nada (fallidos), nunca con la clave de QA Alpha ni la de APC', async () => {
  const antes = process.env.CRM_CLAVE_QA_IMPACT
  delete process.env.CRM_CLAVE_QA_IMPACT
  try {
    almacen._reiniciarParaPruebas()
    const llamadas = fetchFalso()
    const JID = '15550606006@s.whatsapp.net'
    almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550606006', nombre: 'PRUEBA', ciudad: 'Dallas', zona: 'qa-alpha-tx' })
    almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
    crm.sincronizarProspecto(JID)
    await crm.procesarColaCrm(async () => {})
    assert.equal(llamadas.length, 0)
    const f = almacen.listarFallidos()
    assert.equal(f.length, 1)
    assert.equal(f[0].motivo, 'sin_clave_workspace')
    assert.equal(f[0].workspaceId, 'qa-alpha')
  } finally {
    process.env.CRM_CLAVE_QA_IMPACT = antes
  }
})
