// Barrera QA / producción (APP_ENV, STRICT_TENANT_ROUTING). Solo datos ficticios.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { preparar, fetchFalso, CLAVE_ALPHA, CLAVE_BETA } from './entorno.js'

const raiz = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BASE_QA = {
  APP_ENV: 'qa',
  STRICT_TENANT_ROUTING: 'true',
  NUMERO_WHATSAPP: '15550000099',
  ROYAL_SALES_URL: 'https://royal-sales-ia-git-dev-qa.example.vercel.app',
  CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA,
  CRM_CLAVE_QA_BETA: CLAVE_BETA
}
preparar({ env: BASE_QA })
const config = await import('../config.js')
const ws = await import('../workspace.js')
const almacen = await import('../almacen.js')
const crm = await import('../crm.js')

function con (env, fn) {
  const antes = {}
  for (const k of Object.keys(env)) { antes[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k] }
  try { return fn() } finally { for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}

test('E01: QA bien configurado arranca sin errores fatales', () => {
  const r = ws.revisarEntorno()
  assert.equal(r.entorno, 'qa')
  assert.deepEqual(r.fatales, [])
})

test('E02: ajustes de QA sin APP_ENV=qa (servicio de producción) → no arranca', () => {
  const r = con({ APP_ENV: undefined }, () => ws.revisarEntorno())
  assert.ok(r.fatales.some(f => f.includes('ajustes son de QA')))
})

test('E03: APP_ENV=qa exige STRICT_TENANT_ROUTING=true, sin CRM_CLAVE y un número que no sea el de producción', () => {
  assert.ok(con({ STRICT_TENANT_ROUTING: 'false' }, () => ws.revisarEntorno()).fatales.some(f => f.includes('STRICT_TENANT_ROUTING')))
  assert.ok(con({ CRM_CLAVE: 'rsw_general' }, () => ws.revisarEntorno()).fatales.some(f => f.includes('CRM_CLAVE')))
  assert.ok(con({ NUMERO_WHATSAPP: '1 (555) 999-0000' }, () => ws.revisarEntorno()).fatales.some(f => f.includes('PRODUCCIÓN')))
  assert.ok(con({ NUMERO_WHATSAPP: undefined }, () => ws.revisarEntorno()).fatales.some(f => f.includes('NUMERO_WHATSAPP')))
})

test('E04: en QA ningún workspace puede usar una variable de clave de producción', () => {
  const w = config.ajustes.workspaces[1]
  const original = w.crmClaveVariable
  w.crmClaveVariable = 'CRM_CLAVE_APC'
  try {
    assert.ok(ws.revisarEntorno().fatales.some(f => f.includes('CRM_CLAVE_APC')))
  } finally { w.crmClaveVariable = original }
})

test('E05: ROYAL_SALES_URL de producción da aviso; sin https no arranca', () => {
  assert.ok(con({ ROYAL_SALES_URL: 'https://app.royalsalesia.com' }, () => ws.revisarEntorno()).avisos.some(a => a.includes('producción')))
  assert.ok(con({ ROYAL_SALES_URL: 'http://royal-qa.example' }, () => ws.revisarEntorno()).fatales.some(f => f.includes('https')))
})

test('E06: ruteo estricto sin royalWorkspaceId real → el envío va a fallidos y no sale nada', async () => {
  almacen._reiniciarParaPruebas()
  const llamadas = fetchFalso()
  const w = config.ajustes.workspaces[0]
  const original = w.royalWorkspaceId
  w.royalWorkspaceId = 'REEMPLAZAR_ID_FIRESTORE_QA_ALPHA'
  try {
    const jid = '15550101011@s.whatsapp.net'
    almacen.crearOActualizarChat(jid, { estado: 'prospecto', telefono: '15550101011', zona: 'qa-alpha-tx', ciudad: 'Dallas' })
    almacen.fijarWorkspace(jid, { workspaceId: 'qa-alpha', fuente: 'prueba' })
    crm.sincronizarProspecto(jid)
    await crm.procesarColaCrm(async () => {})
    assert.equal(llamadas.length, 0)
    assert.equal(almacen.listarFallidos()[0].motivo, 'sin_royal_workspace_id')
    assert.ok(ws.revisarConfiguracionWorkspaces().some(p => p.includes('sin royalWorkspaceId')))
  } finally { w.royalWorkspaceId = original }
})

test('E07: en ruteo estricto CRM_CLAVE nunca se usa, ni con una sola cuenta', () => {
  assert.equal(ws.modoMultiTenant(), true)
  assert.equal(con({ CRM_CLAVE: 'rsw_general' }, () => ws.claveDeWorkspace('')), '')
})

test('E08: index.js se niega a arrancar con ajustes de QA en un servicio sin APP_ENV=qa', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-arranque-'))
  const env = { ...process.env, ...BASE_QA, APP_ENV: '', DATA_DIR: dir, AJUSTES_ARCHIVO: 'ajustes.qa.json', PORT: '0' }
  const r = spawnSync(process.execPath, ['index.js'], { cwd: raiz, env, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /No arranco/)
  assert.ok(!fs.existsSync(path.join(dir, 'estado.json')), 'no tocó el volumen')
})

test('E09: index.js con ajustes.qa.json y APP_ENV=qa pero sin STRICT_TENANT_ROUTING tampoco arranca', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-arranque-'))
  const env = { ...process.env, ...BASE_QA, STRICT_TENANT_ROUTING: '', DATA_DIR: dir, AJUSTES_ARCHIVO: 'ajustes.qa.json', PORT: '0' }
  const r = spawnSync(process.execPath, ['index.js'], { cwd: raiz, env, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /STRICT_TENANT_ROUTING/)
})

// ---- Número de WhatsApp en QA (decisión del dueño del 2026-12-10) ----
// El bloqueo de números de producción sigue probándose con un número FICTICIO prohibido
// (15550000000 en ajustes.qa.json); el número del dueño queda permitido con aviso.

/** revisarEntorno() con el ajustes.qa.json REAL, en un proceso aparte y sin abrir WhatsApp */
function entornoConAjustesQA (numero) {
  const env = { ...process.env, ...BASE_QA, NUMERO_WHATSAPP: numero, AJUSTES_ARCHIVO: 'ajustes.qa.json', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-qa-')) }
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "const w = await import('./workspace.js'); console.log(JSON.stringify(w.revisarEntorno()))"], { cwd: raiz, env, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

test('E10: index.js sigue sin arrancar en QA con un número prohibido (ficticio, del ajustes.qa.json real)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-arranque-'))
  const env = { ...process.env, ...BASE_QA, NUMERO_WHATSAPP: '15550000000', DATA_DIR: dir, AJUSTES_ARCHIVO: 'ajustes.qa.json', PORT: '0' }
  const r = spawnSync(process.execPath, ['index.js'], { cwd: raiz, env, encoding: 'utf8', timeout: 20000 })
  assert.equal(r.status, 1, r.stdout + r.stderr)
  assert.match(r.stderr, /No arranco/)
  assert.match(r.stderr, /PRODUCCIÓN/)
  assert.ok(!fs.existsSync(path.join(dir, 'estado.json')), 'no tocó el volumen')
})

test('E11: el número del dueño (16823811576) está permitido en QA y deja un aviso claro en el arranque', () => {
  const real = JSON.parse(fs.readFileSync(path.join(raiz, 'ajustes.qa.json'), 'utf8'))
  assert.ok(!real.numerosProduccion.map(n => String(n).replace(/\D/g, '')).includes('16823811576'))
  assert.equal(real.numeroDuenoAutorizadoQA, '16823811576')
  assert.match(real._numerosProduccion, /2026-12-10/)
  const r = entornoConAjustesQA('16823811576')
  assert.deepEqual(r.fatales, [])
  assert.ok(r.avisos.some(a => a.includes('QA vinculado al número de producción del dueño') && a.includes('2026-12-10')), JSON.stringify(r.avisos))
  // cualquier otro número no deja ese aviso
  assert.ok(!entornoConAjustesQA('15550000099').avisos.some(a => a.includes('número de producción del dueño')))
})

test('E12: si el número del dueño vuelve a estar en numerosProduccion, gana el bloqueo', () => {
  const original = { lista: config.ajustes.numerosProduccion, dueno: config.ajustes.numeroDuenoAutorizadoQA }
  config.ajustes.numerosProduccion = ['16823811576']
  config.ajustes.numeroDuenoAutorizadoQA = '16823811576'
  try {
    const r = con({ NUMERO_WHATSAPP: '16823811576' }, () => ws.revisarEntorno())
    assert.ok(r.fatales.some(f => f.includes('PRODUCCIÓN')))
    assert.ok(!r.avisos.some(a => a.includes('número de producción del dueño')))
  } finally {
    config.ajustes.numerosProduccion = original.lista
    config.ajustes.numeroDuenoAutorizadoQA = original.dueno
  }
})

test('E13: las demás protecciones de QA siguen igual con el número del dueño', () => {
  const r = (extra) => con({ NUMERO_WHATSAPP: '16823811576', ...extra }, () => ws.revisarEntorno())
  assert.ok(r({ STRICT_TENANT_ROUTING: 'false' }).fatales.some(f => f.includes('STRICT_TENANT_ROUTING')))
  assert.ok(r({ CRM_CLAVE: 'rsw_general' }).fatales.some(f => f.includes('CRM_CLAVE')))
  assert.ok(r({ CALENDARIO_URL: 'https://script.google.com/x' }).avisos.some(a => a.includes('CALENDARIO_URL')))
  assert.ok(r({ ROYAL_SALES_URL: 'http://royal-qa.example' }).fatales.some(f => f.includes('https')))
})
