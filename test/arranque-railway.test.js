// Arranque en Railway (decisión de Tomas, 2026-12-20): `node index.js` en lugar de `npm start`.
// Con npm 10, `npm start` sale con 143 al recibir SIGTERM y no se lo pasa a node, así que cada
// redespliegue quedaba como «Deployment crashed». Con node directo, el bot recibe la señal, guarda su estado y sale con 0.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'

test('S01: railway.json arranca con node index.js (sin npm de por medio)', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../railway.json', import.meta.url), 'utf8'))
  assert.equal(cfg.deploy.startCommand, 'node index.js')
  assert.deepEqual(Object.keys(cfg).sort(), ['$schema', 'deploy'], 'solo el arranque: la construcción queda como estaba')
  assert.deepEqual(Object.keys(cfg.deploy), ['startCommand'])
})

test('S02: al recibir SIGTERM (redespliegue) el bot guarda su estado y sale con 0', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-arranque-'))
  const hijo = spawn(process.execPath, ['index.js'], {
    cwd: new URL('..', import.meta.url),
    env: { ...process.env, AJUSTES_ARCHIVO: 'ajustes.qa.json', DATA_DIR: dir, APP_ENV: 'qa', STRICT_TENANT_ROUTING: 'true', NUMERO_WHATSAPP: '16823811576', ANTHROPIC_API_KEY: 'sk-ficticia', ROYAL_SALES_URL: 'https://royal-sales-qa.invalid', PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let salida = ''
  hijo.stdout.on('data', d => { salida += d })
  // espera a que el panel arranque antes de mandar la señal
  for (let i = 0; i < 100 && !salida.includes('Panel en el puerto'); i++) await new Promise(r => setTimeout(r, 100))
  assert.match(salida, /Panel en el puerto/)
  const fin = new Promise(r => hijo.on('exit', (code, signal) => r({ code, signal })))
  hijo.kill('SIGTERM')
  assert.deepEqual(await fin, { code: 0, signal: null }, 'sale limpio: Railway no lo marca como caído')
  assert.ok(fs.existsSync(path.join(dir, 'estado.json')), 'guardó su estado antes de salir')
})
