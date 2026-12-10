// Compatibilidad: instalación de UNA sola cuenta (sin zonas): CRM_CLAVE sigue funcionando igual.
import test from 'node:test'
import assert from 'node:assert/strict'
import { preparar, fetchFalso } from './entorno.js'

const CLAVE_UNICA = 'rsw_qa_unica_ficticia_000000000000000000003'
preparar({ ajustes: 'test/fixtures/ajustes.unica.json', env: { CRM_CLAVE: CLAVE_UNICA } })
const almacen = await import('../almacen.js')
const crm = await import('../crm.js')
const ws = await import('../workspace.js')

test('C01: sin zonas ni workspaces no es multi-tenant y usa CRM_CLAVE, sin X-Expected-Workspace', async () => {
  assert.equal(ws.modoMultiTenant(), false)
  const llamadas = fetchFalso()
  almacen.crearOActualizarChat('15550606006@s.whatsapp.net', { estado: 'prospecto', telefono: '15550606006' })
  crm.sincronizarProspecto('15550606006@s.whatsapp.net')
  await crm.procesarColaCrm(async () => {})
  assert.equal(llamadas.length, 1)
  assert.equal(llamadas[0].headers['X-Integration-Key'], CLAVE_UNICA)
  assert.equal(llamadas[0].headers['X-Expected-Workspace'], undefined)
  assert.ok(llamadas[0].headers['Idempotency-Key'])
})
