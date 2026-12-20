// Caso real (2026-12-20): Tomas generó claves nuevas en Royal Sales IA y el bot siguió con las
// viejas (401 key_not_found). Al poner las nuevas en Railway (reinicio), lo rechazado por la clave
// sale solo, en orden y con el mismo eventId; con la misma clave no se insiste. Claves ficticias.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const CLAVE_IMPACT = 'rsw_' + 'd'.repeat(39) + '4'
const CLAVE_APC_VIEJA = 'rsw_' + 'c'.repeat(39) + '3'
const CLAVE_APC_NUEVA = 'rsw_' + 'e'.repeat(39) + '5'
preparar({
  ajustes: 'ajustes.qa.json',
  env: { APP_ENV: 'qa', STRICT_TENANT_ROUTING: 'true', NUMERO_WHATSAPP: '16823811576', CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_IMPACT: CLAVE_IMPACT, CRM_CLAVE_QA_BETA: CLAVE_BETA, CRM_CLAVE_QA_APC: CLAVE_APC_VIEJA }
})
const almacen = await import('../almacen.js')
const ws = await import('../workspace.js')
const crm = await import('../crm.js')

const JID = '15550606001@s.whatsapp.net'
const AD_APC = '120250316221140757'

function chatFugado () {
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550606001', nombre: 'Prospecto QA', anuncioId: AD_APC, anuncio: 'GA Santa', ciudad: 'Stone Mountain', estadoUS: 'GA', historial: [] })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'defecto' })
}

test('K01: alta rechazada con la clave vieja → con la clave nueva vuelve a salir sola, hacia APC; con la misma no', async () => {
  almacen._reiniciarParaPruebas()
  chatFugado()
  almacen.corregirWorkspaces(ws.correccionPorCuenta)
  assert.equal(almacen.obtenerChat(JID).workspaceId, 'apc')
  // Royal rechaza la clave vieja
  let llamadas = fetchFalso(() => ({ status: 401, body: { error: 'unauthorized' } }))
  await crm.procesarColaCrm()
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].headers['X-Integration-Key'], CLAVE_APC_VIEJA)
  const [f] = almacen.listarFallidos()
  assert.equal(f.status, 401)
  assert.match(f.huellaClave, /^[0-9a-f]{12}$/)
  assert.ok(!JSON.stringify(almacen.listarFallidos()).includes(CLAVE_APC_VIEJA), 'la clave nunca se guarda')

  // reinicio con la MISMA clave: no se insiste
  assert.equal(almacen.reintentarRechazadosPorClave(crm.huellaClave), 0)

  // Tomas pone la clave nueva y Railway reinicia: sale sola, con el mismo eventId, a APC
  process.env.CRM_CLAVE_QA_APC = CLAVE_APC_NUEVA
  assert.equal(almacen.reintentarRechazadosPorClave(crm.huellaClave), 1)
  assert.equal(almacen.listarFallidos().length, 0)
  llamadas = fetchFalso(() => ({ status: 201, body: { success: true, prospectId: 'APC-OK' } }))
  await crm.procesarColaCrm()
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].headers['X-Integration-Key'], CLAVE_APC_NUEVA)
  assert.equal(llamadas[0].headers['Idempotency-Key'], f.eventId)
  assert.equal(llamadas[0].body.externalId, 'wa:' + JID)
  assert.equal(almacen.obtenerChat(JID).crm.workspaceId, 'apc')
  process.env.CRM_CLAVE_QA_APC = CLAVE_APC_VIEJA
})

test('K02: lo rechazado en Impact ANTES de corregir el chat sale hacia APC (su workspace actual), no a Impact', async () => {
  almacen._reiniciarParaPruebas()
  chatFugado()
  // un estado del chat rechazado en Impact (fallido viejo, sin huella)
  crm.sincronizarEstado(JID, 'progress')
  fetchFalso(() => ({ status: 401, body: { error: 'unauthorized' } }))
  await crm.procesarColaCrm()
  for (const f of almacen.listarFallidos()) delete f.huellaClave // como los de antes de esta versión
  assert.ok(almacen.listarFallidos().every(f => f.workspaceId === 'qa-alpha'))
  almacen.corregirWorkspaces(ws.correccionPorCuenta)
  assert.ok(almacen.listarFallidos().every(f => f.workspaceId === 'apc'), 'los fallidos del chat pasan con él')
  assert.ok(almacen.reintentarRechazadosPorClave(crm.huellaClave) >= 1)
  const llamadas = fetchFalso((l) => ({ status: l.url.endsWith('/status') ? 200 : 201, body: { success: true, prospectId: 'APC-2' } }))
  await crm.procesarColaCrm()
  assert.ok(llamadas.length >= 2)
  assert.ok(llamadas.every(l => l.headers['X-Integration-Key'] === CLAVE_APC_VIEJA), 'todo a APC, nada a Impact')
})

test('K03: los fallidos que no son de clave (400, sin workspace…) no se reintentan solos', () => {
  almacen._reiniciarParaPruebas()
  chatFugado()
  almacen.moverAFallidos({ id: 'x1', chatId: JID, tipo: 'lead', workspaceId: 'qa-alpha', eventId: 'evt_x1' }, { motivo: 'rechazado', status: 400 })
  almacen.moverAFallidos({ id: 'x2', chatId: JID, tipo: 'lead', workspaceId: 'qa-alpha', eventId: 'evt_x2' }, { motivo: 'sin_clave_workspace' })
  assert.equal(almacen.reintentarRechazadosPorClave(crm.huellaClave), 0)
  assert.equal(almacen.listarFallidos().length, 2)
})
