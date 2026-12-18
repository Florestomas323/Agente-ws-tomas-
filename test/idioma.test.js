import test from 'node:test'
import assert from 'node:assert/strict'
import { detectarIdioma, reglaIdioma } from '../idioma.js'

const cliente = (texto) => ({ rol: 'cliente', texto })
const bot = (texto) => ({ rol: 'bot', texto })

test('inglés claro responde en inglés', () => {
  assert.equal(detectarIdioma([cliente('Hi, I want more information about the water filter')]), 'en')
  assert.equal(detectarIdioma([cliente('I saw your ad and I am interested in a home visit')]), 'en')
  assert.equal(detectarIdioma([cliente('How much does it cost?')]), 'en')
})

test('español claro responde en español', () => {
  assert.equal(detectarIdioma([cliente('Hola, quiero más información')]), 'es')
  assert.equal(detectarIdioma([cliente('Vi su anuncio y me interesa la cita en mi casa')]), 'es')
})

test('si el cliente cambia de idioma, Sofía cambia', () => {
  assert.equal(detectarIdioma([
    cliente('Hola, quiero más información'),
    bot('Claro, con gusto'),
    cliente('Sorry, can we continue in English? I live in Irving')
  ]), 'en')
  assert.equal(detectarIdioma([
    cliente('Hi, I want more information'),
    bot('Of course'),
    cliente('Mejor en español, vivo en Irving y quiero la cita')
  ]), 'es')
})

test('mensaje ambiguo conserva el idioma anterior; sin historial claro, español', () => {
  assert.equal(detectarIdioma([cliente('I want more information'), bot('Sure'), cliente('ok'), cliente('75039')]), 'en')
  assert.equal(detectarIdioma([cliente('ok')]), 'es')
  assert.equal(detectarIdioma([]), 'es')
})

test('la regla inyectada manda responder completo en el idioma vigente', () => {
  assert.match(reglaIdioma('en'), /COMPLETAMENTE en inglés/)
  assert.match(reglaIdioma('en'), /premium kitchen gift/)
  assert.match(reglaIdioma('es'), /COMPLETAMENTE en español/)
})
