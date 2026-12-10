// Contrato con Royal Sales IA: cabeceras y cuerpos EXACTOS que manda crm.js para el alta y los
// 6 eventos de estado. El mismo archivo vive en Royal Sales IA (tests/fixtures/cita-ia-contract.json)
// y allá se reproduce contra las rutas reales: si un lado cambia sin el otro, una de las dos
// pruebas falla. Solo datos ficticios de Royal QA Alpha.
//
// Regenerar tras un cambio intencional:  ACTUALIZAR_CONTRATO=1 node --test test/contrato-royal-sales.test.js
// y copiar test/fixtures/contrato-royal-sales.json a royal-sales-ia/tests/fixtures/cita-ia-contract.json
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preparar, fetchFalso, CLAVE_ALPHA } from './entorno.js'

preparar({ env: { CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, STRICT_TENANT_ROUTING: 'true' } })
const almacen = await import('../almacen.js')
const crm = await import('../crm.js')

const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'contrato-royal-sales.json')
const JID = '15550101001@s.whatsapp.net'
const cita = (id, inicio, modalidad = 'meet') => ({
  id, inicio, fin: new Date(Date.parse(inicio) + 40 * 60000).toISOString(), modalidad,
  meetEnlace: modalidad === 'meet' ? 'https://meet.google.com/qaa-qaaa-qaa' : '',
  direccion: modalidad === 'meet' ? '' : '100 QA St, Dallas, TX 75201', ciudad: 'Dallas', estadoUS: 'TX',
  atiende: 'Asesor QA', nombre: 'Prospecto QA Alpha', notas: ''
})
const C1 = cita('c1765400000000aa11bb22', '2026-12-20T18:00:00.000Z')
const C2 = cita('c1765500000000cc33dd44', '2026-12-21T19:00:00.000Z', 'presencial')

/** Lo que manejador.js le pasa a sincronizarEstado para cada evento (manejador.js:296-349) */
const EVENTOS = [
  ['progress', {}],
  ['appointment_scheduled', { appointment: crm.citaParaCrm(C1, 'sáb 20 dic, 12:00 p. m.'), schedulePreference: 'Cita (Google Meet): sáb 20 dic, 12:00 p. m.' }],
  ['appointment_confirmed', { appointment: crm.citaParaCrm(C1, 'sáb 20 dic, 12:00 p. m.') }],
  ['appointment_rescheduled', { appointment: crm.citaParaCrm(C2, 'dom 21 dic, 1:00 p. m.'), previousRef: C1.id, schedulePreference: 'Cita (presencial): dom 21 dic, 1:00 p. m.' }],
  ['appointment_cancelled', { appointment: crm.citaParaCrm(C2, 'dom 21 dic, 1:00 p. m.') }],
  ['not_interested', {}]
]

/** Valores que cambian en cada corrida se reemplazan por su forma, que sí es parte del contrato */
function normalizar (llamada) {
  const h = { ...llamada.headers }
  assert.match(h['Idempotency-Key'], /^evt_[0-9a-f]{32}$/)
  h['Idempotency-Key'] = '<eventId>'
  const body = { ...llamada.body }
  if (body.eventId) { assert.equal(body.eventId, llamada.headers['Idempotency-Key']); body.eventId = '<eventId>' }
  if (body.occurredAt) { assert.ok(!Number.isNaN(Date.parse(body.occurredAt))); body.occurredAt = '<occurredAt>' }
  return { ruta: new URL(llamada.url).pathname, headers: h, body }
}

test('K01: alta + 6 eventos producen exactamente el contrato acordado con Royal Sales IA', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso((l) => l.url.endsWith('/api/website/leads') ? { status: 201, body: { success: true, prospectId: 'LQA1' } } : { status: 200, body: { success: true } })
  almacen.crearOActualizarChat(JID, {
    estado: 'prospecto', telefono: '15550101001', nombre: 'Prospecto QA Alpha', zona: 'qa-alpha-tx', ciudad: 'Dallas', estadoUS: 'TX',
    codigoPostal: '75201', origen: 'anuncio', anuncio: 'QAALPHA Cocina', anuncioId: '120000000000001', anuncioUrl: 'https://fb.me/qaalpha'
  })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  crm.sincronizarProspecto(JID)
  await crm.procesarColaCrm(async () => {})
  for (const [evento, datos] of EVENTOS) {
    crm.sincronizarEstado(JID, evento, datos)
    await crm.procesarColaCrm(async () => {})
  }
  assert.equal(almacen.listarFallidos().length, 0)
  const contrato = llamadas.map(normalizar)
  assert.deepEqual(contrato.map(c => c.body.event || 'lead'), ['lead', ...EVENTOS.map(e => e[0])])
  // todas con la clave de Alpha y la confirmación de workspace
  for (const c of contrato) {
    assert.equal(c.headers['X-Integration-Key'], CLAVE_ALPHA)
    assert.equal(c.headers['X-Expected-Workspace'], 'wsQaAlpha0001')
    assert.equal(c.headers['Content-Type'], 'application/json')
  }
  if (process.env.ACTUALIZAR_CONTRATO === '1') {
    fs.writeFileSync(FIXTURE, JSON.stringify({ _nota: 'Generado por test/contrato-royal-sales.test.js. Datos ficticios de Royal QA Alpha. Copia idéntica en royal-sales-ia/tests/fixtures/cita-ia-contract.json', solicitudes: contrato }, null, 2) + '\n')
  }
  const esperado = JSON.parse(fs.readFileSync(FIXTURE, 'utf8')).solicitudes
  assert.deepEqual(contrato, esperado)
})

test('K02: los eventIds son únicos por evento (cada evento es una operación distinta)', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso(() => ({ status: 200, body: { success: true, prospectId: 'LQA1' } }))
  almacen.crearOActualizarChat(JID, { estado: 'prospecto', telefono: '15550101001', zona: 'qa-alpha-tx', ciudad: 'Dallas', crm: { workspaceId: 'qa-alpha', id: 'LQA1' } })
  almacen.fijarWorkspace(JID, { workspaceId: 'qa-alpha', fuente: 'prueba' })
  for (const [evento, datos] of EVENTOS) crm.sincronizarEstado(JID, evento, datos)
  await crm.procesarColaCrm(async () => {})
  const ids = llamadas.map(l => l.headers['Idempotency-Key'])
  assert.equal(ids.length, 6)
  assert.equal(new Set(ids).size, 6)
  // occurredAt no retrocede: Royal Sales IA usa ese orden para no revivir citas
  const t = llamadas.map(l => Date.parse(l.body.occurredAt))
  assert.deepEqual([...t].sort((a, b) => a - b), t)
})
