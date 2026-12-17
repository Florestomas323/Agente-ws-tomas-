// Pruebas de la API de servicio (Fase 1): la clave resuelve el workspace y
// ningún workspace puede consultar los datos de otro.
// Ejecutar: node --test test/servicio.test.js
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolverWorkspacePorClaveServicio, claveDePeticion, puedeVerVinculacion, respuestaVinculacion } from '../servicio.js'

const workspaces = [
  { id: 'qa-alpha', nombre: 'Royal QA Alpha', royalWorkspaceId: 'royal-alpha', crmClaveVariable: 'CRM_CLAVE_QA_ALPHA', servicioClaveVariable: 'SERVICIO_CLAVE_QA_ALPHA' },
  { id: 'qa-beta', nombre: 'Royal QA Beta', royalWorkspaceId: 'royal-beta', crmClaveVariable: 'CRM_CLAVE_QA_BETA' }
]
const env = {
  SERVICIO_CLAVE_QA_ALPHA: 'clave-servicio-alpha-123456',
  CRM_CLAVE_QA_ALPHA: 'clave-crm-alpha-123456789',
  CRM_CLAVE_QA_BETA: 'clave-crm-beta-1234567890'
}

test('la clave de servicio dedicada resuelve su workspace', () => {
  assert.equal(resolverWorkspacePorClaveServicio('clave-servicio-alpha-123456', workspaces, env)?.id, 'qa-alpha')
})

test('sin clave dedicada se usa la clave CRM del workspace (beta)', () => {
  assert.equal(resolverWorkspacePorClaveServicio('clave-crm-beta-1234567890', workspaces, env)?.id, 'qa-beta')
})

test('con clave dedicada, la clave CRM ya no abre la API de servicio (alpha)', () => {
  assert.equal(resolverWorkspacePorClaveServicio('clave-crm-alpha-123456789', workspaces, env), null)
})

test('clave inventada, vacía o de otro workspace no resuelve nada', () => {
  assert.equal(resolverWorkspacePorClaveServicio('clave-inventada-000000000', workspaces, env), null)
  assert.equal(resolverWorkspacePorClaveServicio('', workspaces, env), null)
  assert.equal(resolverWorkspacePorClaveServicio(null, workspaces, env), null)
})

test('la misma clave en dos workspaces no resuelve ninguno', () => {
  const envRepetido = { ...env, CRM_CLAVE_QA_BETA: 'clave-servicio-alpha-123456' }
  const ws = workspaces.map(w => w.id === 'qa-beta' ? { ...w, servicioClaveVariable: 'CRM_CLAVE_QA_BETA' } : w)
  assert.equal(resolverWorkspacePorClaveServicio('clave-servicio-alpha-123456', ws, envRepetido), null)
})

test('workspace sin clave configurada no es consultable', () => {
  assert.equal(resolverWorkspacePorClaveServicio('clave-crm-beta-1234567890', workspaces, {}), null)
})

test('la clave llega por X-Integration-Key o Bearer', () => {
  assert.equal(claveDePeticion({ headers: { 'x-integration-key': ' abc ' } }), 'abc')
  assert.equal(claveDePeticion({ headers: { authorization: 'Bearer xyz' } }), 'xyz')
  assert.equal(claveDePeticion({ headers: {} }), '')
})


test('QR solo para el workspace dueño declarado; sin declaración nadie', () => {
  assert.equal(puedeVerVinculacion({ id: 'apc' }, { QR_WORKSPACE_ID: 'apc' }), true)
  assert.equal(puedeVerVinculacion({ id: 'otro' }, { QR_WORKSPACE_ID: 'apc' }), false)
  assert.equal(puedeVerVinculacion({ id: 'apc' }, {}), false)
  assert.equal(puedeVerVinculacion({ id: 'apc' }, {}, { vinculacionWorkspaceId: 'apc' }), true)
})

test('conectado nunca devuelve QR ni código', () => {
  const r = respuestaVinculacion({ conectado: true, numero: '16783143118', qrImagen: 'data:x', codigoVinculacion: 'ABCD' }, true)
  assert.equal(r.conectado, true)
  assert.equal(r.numeroUltimos4, '3118')
  assert.equal(r.qr, '')
  assert.equal(r.codigo, '')
})

test('sin conectar y con permiso devuelve QR actual; sin permiso no', () => {
  const estado = { conectado: false, qrImagen: 'data:image/png;base64,AAA', codigoVinculacion: 'ABCD-EFGH' }
  assert.equal(respuestaVinculacion(estado, true).qr, 'data:image/png;base64,AAA')
  assert.equal(respuestaVinculacion(estado, false).qr, '')
  assert.equal(respuestaVinculacion(estado, false).codigo, '')
})
