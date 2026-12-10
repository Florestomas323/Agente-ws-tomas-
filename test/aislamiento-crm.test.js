// Aislamiento multi-tenant de la sincronización con Royal Sales IA (Royal QA Alpha / Beta).
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE: 'rsw_clave_general_que_no_debe_usarse_00000' } })
const almacen = await import('../almacen.js')
const crm = await import('../crm.js')
const ws = await import('../workspace.js')

const ALPHA = '15550101001@s.whatsapp.net'
const BETA = '15550202002@s.whatsapp.net'

function chatQA (jid, workspaceId, extra = {}) {
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: jid.split('@')[0], nombre: 'QA', ciudad: 'Ciudad QA', ...extra })
  almacen.fijarWorkspace(jid, { workspaceId, fuente: 'prueba' })
  return almacen.obtenerChat(jid)
}
const reiniciar = () => { almacen._reiniciarParaPruebas(); delete process.env.CRM_CLAVE_QA_BETA }

test('S01 P0: sin la clave de Beta NUNCA cae a CRM_CLAVE: no se manda nada y queda en fallidos', async () => {
  reiniciar()
  const llamadas = fetchFalso()
  chatQA(BETA, 'qa-beta', { zona: 'qa-beta-ga' })
  crm.sincronizarProspecto(BETA)
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 0, 'no debe haber ninguna petición')
  const f = almacen.listarFallidos()
  assert.equal(f.length, 1)
  assert.equal(f[0].motivo, 'sin_clave_workspace')
  assert.equal(f[0].workspaceId, 'qa-beta')
  assert.equal(crm.claveCrm('qa-beta'), '')
  assert.equal(crm.claveCrm('workspace-inexistente'), '')
})

test('S02: Alpha usa solo la clave de Alpha, confirma el workspace y manda Idempotency-Key', async () => {
  reiniciar()
  const llamadas = fetchFalso()
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx' })
  crm.sincronizarProspecto(ALPHA)
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 1)
  const h = llamadas[0].headers
  assert.equal(h['X-Integration-Key'], CLAVE_ALPHA)
  assert.equal(h['X-Expected-Workspace'], 'wsQaAlpha0001')
  assert.match(h['Idempotency-Key'], /^evt_[0-9a-f]{32}$/)
  assert.equal(almacen.obtenerChat(ALPHA).crm.workspaceId, 'qa-alpha')
})

test('S03 P0: el workspace es inmutable (ni actualizaciones ni un segundo fijarWorkspace lo cambian)', () => {
  reiniciar()
  chatQA(ALPHA, 'qa-alpha')
  almacen.crearOActualizarChat(ALPHA, { workspaceId: 'qa-beta', workspaceFuente: 'ataque', zona: 'qa-beta-ga' })
  assert.equal(almacen.obtenerChat(ALPHA).workspaceId, 'qa-alpha')
  assert.equal(almacen.obtenerChat(ALPHA).workspaceFuente, 'prueba')
  assert.equal(almacen.fijarWorkspace(ALPHA, { workspaceId: 'qa-beta', fuente: 'ataque' }), false)
  assert.equal(almacen.obtenerChat(ALPHA).workspaceId, 'qa-alpha')
  const intentos = almacen.listarAuditoria().filter(a => a.accion === 'intento_cambio_workspace')
  assert.ok(intentos.length >= 2, 'los intentos quedan auditados')
})

test('S04 P0: un envío cuyo workspace no coincide con el del chat no se manda', async () => {
  reiniciar()
  process.env.CRM_CLAVE_QA_BETA = CLAVE_BETA
  const llamadas = fetchFalso()
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx' })
  almacen.encolarCrm({ tipo: 'lead', chatId: ALPHA, workspaceId: 'qa-beta' })
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 0)
  assert.equal(almacen.listarFallidos()[0].motivo, 'workspace_no_coincide')
})

test('S05: un chat sin workspace en multi-tenant no se sincroniza', async () => {
  reiniciar()
  const llamadas = fetchFalso()
  almacen.crearOActualizarChat(ALPHA, { estado: 'prospecto', telefono: '15550101001', zona: 'qa-alpha-tx' })
  crm.sincronizarProspecto(ALPHA)
  crm.sincronizarEstado(ALPHA, 'progress')
  assert.equal(almacen.colaCrm().length, 0)
  almacen.encolarCrm({ tipo: 'lead', chatId: ALPHA, workspaceId: 'qa-alpha' })
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 0)
  assert.equal(almacen.listarFallidos()[0].motivo, 'chat_sin_workspace')
})

test('S06: idempotencia — el mismo eventId en todos los reintentos', async () => {
  reiniciar()
  const llamadas = fetchFalso((l, n) => n === 1 ? { status: 503, body: { error: 'temporal' } } : { status: 200, body: { success: true, prospectId: 'L1' } })
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx', crm: { workspaceId: 'qa-alpha', id: 'L1' } })
  crm.sincronizarEstado(ALPHA, 'appointment_confirmed', { appointment: { ref: 'c1', scheduledAt: '2026-12-20T18:00:00.000Z', durationMinutes: 40, mode: 'video' } })
  assert.equal(almacen.colaCrm().length, 1, 'ya estaba en su cuenta: solo el estado')
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 1)
  almacen.actualizarEnColaCrm(almacen.colaCrm()[0].id, { proximo: 0 }) // adelanta el reintento
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 2)
  assert.equal(llamadas[0].headers['Idempotency-Key'], llamadas[1].headers['Idempotency-Key'])
  assert.equal(llamadas[0].body.eventId, llamadas[1].body.eventId)
  assert.equal(llamadas[0].body.occurredAt, llamadas[1].body.occurredAt)
  assert.equal(llamadas[1].body.prospectId, 'L1')
  assert.equal(almacen.colaCrm().length, 0)
})

test('S07: rechazo permanente (409 workspace_mismatch) → fallidos; reintentar conserva el eventId; todo auditado', async () => {
  reiniciar()
  let respuesta = { status: 409, body: { error: 'workspace_mismatch' } }
  const llamadas = fetchFalso(() => respuesta)
  const avisos = []
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx' })
  crm.sincronizarProspecto(ALPHA)
  await crm.procesarColaCrm(async (t) => { avisos.push(t) })
  const [f] = almacen.listarFallidos()
  assert.equal(f.motivo, 'rechazado')
  assert.equal(f.status, 409)
  assert.equal(avisos.length, 1)
  const eventId = f.eventId
  respuesta = { status: 201, body: { success: true, prospectId: 'L9' } }
  almacen.reintentarFallido(f.id, 'qa-dueno')
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.at(-1).headers['Idempotency-Key'], eventId)
  assert.equal(almacen.listarFallidos().length, 0)
  const acciones = almacen.listarAuditoria().map(a => a.accion)
  assert.ok(acciones.includes('envio_fallido') && acciones.includes('fallido_reintentado'))
})

test('S08: descartar un fallido lo saca de la cola pero queda en la auditoría', async () => {
  reiniciar()
  fetchFalso()
  chatQA(BETA, 'qa-beta', { zona: 'qa-beta-ga' })
  crm.sincronizarProspecto(BETA)
  await crm.procesarColaCrm(async () => {})
  const [f] = almacen.listarFallidos()
  almacen.descartarFallido(f.id, 'qa-dueno', 'prueba')
  assert.equal(almacen.listarFallidos().length, 0)
  assert.ok(almacen.listarAuditoria().some(a => a.accion === 'fallido_descartado' && a.detalle.itemId === f.id))
})

test('S09: utmSource refleja el origen real (no "facebook" fijo)', () => {
  assert.deepEqual(crm.origenUtm({ origen: 'anuncio', anuncioUrl: 'https://www.instagram.com/p/x' }), { utmSource: 'instagram' })
  assert.deepEqual(crm.origenUtm({ origen: 'anuncio', anuncioUrl: 'https://fb.me/abc' }), { utmSource: 'facebook' })
  assert.deepEqual(crm.origenUtm({ origen: 'anuncio', anuncioUrl: '' }), { utmSource: 'meta' })
  assert.deepEqual(crm.origenUtm({ origen: 'frase clave' }), {})
  assert.deepEqual(crm.origenUtm({ origen: 'anuncio', anuncioUrl: 'https://evil-facebook.com.attacker.io' }), { utmSource: 'meta' })
})

test('S10: el workspace inicial solo sale del anuncio o de la configuración', () => {
  assert.deepEqual(ws.resolverWorkspaceInicial({ esAnuncio: false }), { workspaceId: 'qa-alpha', fuente: 'defecto' })
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, texto: 'Promo QABETA cocina' }).workspaceId, 'qa-beta')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, id: '120000000000099', texto: 'QAALPHA' }).workspaceId, 'qa-beta', 'el mapa por id manda')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, texto: 'Sin palabras' }).workspaceId, 'qa-alpha')
})

test('S11: la revisión de arranque detecta dos workspaces con la misma clave', () => {
  process.env.CRM_CLAVE_QA_BETA = CLAVE_ALPHA
  const p = ws.revisarConfiguracionWorkspaces()
  assert.ok(p.some(x => x.includes('MISMA clave')))
  assert.ok(p.some(x => x.includes('CRM_CLAVE está definida')))
  delete process.env.CRM_CLAVE_QA_BETA
})

test('S12: el prospectId guardado de otro workspace no se reutiliza', async () => {
  reiniciar()
  const llamadas = fetchFalso()
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx', crm: { workspaceId: 'qa-beta', id: 'LBETA' } })
  crm.sincronizarEstado(ALPHA, 'progress')
  assert.deepEqual(almacen.colaCrm().map(i => i.tipo), ['lead', 'estado'], 'reenvía primero el prospecto a SU cuenta')
  await crm.procesarColaCrm(async () => {})
  assert.ok(llamadas.every(l => l.headers['X-Integration-Key'] === CLAVE_ALPHA))
  assert.ok(llamadas.every(l => l.body.prospectId !== 'LBETA'))
})

test('S13: migración de chats viejos respeta dónde ya vive el prospecto', () => {
  reiniciar()
  almacen.crearOActualizarChat(ALPHA, { estado: 'prospecto', zona: 'qa-beta-ga', crm: { zona: 'qa-alpha-tx', id: 'LA' } })
  almacen.crearOActualizarChat(BETA, { estado: 'conocido' })
  almacen.encolarCrm({ tipo: 'estado', chatId: ALPHA, evento: 'progress' })
  const r = almacen.migrarWorkspaces(ws.resolverWorkspaceMigracion)
  assert.equal(almacen.obtenerChat(ALPHA).workspaceId, 'qa-alpha')
  assert.equal(almacen.obtenerChat(ALPHA).crm.workspaceId, 'qa-alpha')
  assert.equal(almacen.obtenerChat(BETA).workspaceId, undefined, 'un chat conocido no recibe workspace hasta activarse')
  assert.equal(almacen.colaCrm()[0].workspaceId, 'qa-alpha')
  assert.deepEqual(r, { chats: 1, items: 1 })
})

test('S14: un id "__proto__" no contamina el almacén', () => {
  reiniciar()
  assert.equal(almacen.obtenerChat('__proto__'), undefined)
  assert.throws(() => almacen.crearOActualizarChat('__proto__', { estado: 'x' }))
  assert.equal({}.estado, undefined)
})

test('S15: si Royal Sales IA ignora un evento porque la cita está cancelada, avisa a Tomás y no reintenta', async () => {
  reiniciar()
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'L1', stageMoved: false, ignored: 'appointment_cancelled' } }))
  const avisos = []
  chatQA(ALPHA, 'qa-alpha', { zona: 'qa-alpha-tx', crm: { workspaceId: 'qa-alpha', id: 'L1' } })
  crm.sincronizarEstado(ALPHA, 'appointment_confirmed', { appointment: { ref: 'c1', scheduledAt: '2026-12-20T18:00:00.000Z', durationMinutes: 40, mode: 'video' } })
  await crm.procesarColaCrm(async (t) => { avisos.push(t) })
  assert.equal(llamadas.length, 1)
  assert.equal(almacen.colaCrm().length, 0)
  assert.equal(almacen.listarFallidos().length, 0)
  assert.equal(avisos.length, 1)
  assert.match(avisos[0], /CANCELADA/)
})
