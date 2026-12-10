// Compatibilidad: configuración antigua (crmClaveVariable por zona, sin "workspaces").
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso } from './entorno.js'

const CLAVE_A = 'rsw_qa_legacy_a_ficticia_000000000000000004'
preparar({ ajustes: 'test/fixtures/ajustes.legacy.json', env: { CRM_CLAVE_QA_A: CLAVE_A, CRM_CLAVE: 'rsw_general_no_debe_usarse_00000000000005' } })
const almacen = await import('../almacen.js')
const crm = await import('../crm.js')
const ws = await import('../workspace.js')

test('L01: cada variable de clave es un workspace; la de "sin zona" es el de por defecto', () => {
  assert.equal(ws.modoMultiTenant(), true)
  assert.deepEqual(ws.listaWorkspaces().map(w => w.id).sort(), ['CRM_CLAVE_QA_A', 'CRM_CLAVE_QA_B'])
  assert.equal(ws.workspacePorDefecto(), 'CRM_CLAVE_QA_A')
  assert.equal(ws.resolverWorkspaceInicial({ esAnuncio: true, texto: 'QABETA' }).workspaceId, 'CRM_CLAVE_QA_B')
})

test('L02 P0: zona B sin su clave → fallidos, nunca CRM_CLAVE ni la clave de A', async () => {
  const llamadas = fetchFalso()
  const jid = '15550707007@s.whatsapp.net'
  almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: '15550707007', zona: 'qa-beta-ga' })
  almacen.fijarWorkspace(jid, { workspaceId: 'CRM_CLAVE_QA_B', fuente: 'prueba' })
  crm.sincronizarProspecto(jid)
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 0)
  assert.equal(almacen.listarFallidos()[0].motivo, 'sin_clave_workspace')
})
