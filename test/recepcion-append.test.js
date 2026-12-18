import test from 'node:test'
import assert from 'node:assert/strict'
import { appendElegible, filtrarLoteAppend, VENTANA_APPEND_MS } from '../manejador.js'

test('append elegible hasta 60 min con mismas reglas', () => {
  assert.equal(VENTANA_APPEND_MS, 3600000)
  assert.equal(appendElegible({ frase: true, edadMs: 41 * 60000 }), true)
  assert.equal(appendElegible({ estado: 'prospecto', edadMs: 59 * 60000 }), true)
  assert.equal(appendElegible({ anuncio: true, edadMs: 61 * 60000 }), false)
  assert.equal(appendElegible({ estado: 'conocido', frase: false, edadMs: 60000 }), false)
})

const m = (jid, id, ts, fromMe = false) => ({ key: { remoteJid: jid, id, fromMe }, message: { conversation: 'x' }, messageTimestamp: ts })

test('lote append: último por chat, manual posterior bloquea, tope', () => {
  const lote = [m('a@x', '1', 100), m('a@x', '2', 200), m('b@x', '3', 150), m('b@x', '4', 300, true), m('c@x', '5', 120)]
  const r = filtrarLoteAppend(lote, () => false)
  assert.deepEqual(r.map(x => x.key.id).sort(), ['2', '4', '5'])
  const muchos = Array.from({ length: 15 }, (_, i) => m(`j${i}@x`, String(i), 100 + i))
  assert.equal(filtrarLoteAppend(muchos).length, 10)
  // saliente del bot no bloquea
  const conBot = [m('a@x', '1', 100), m('a@x', 'bot1', 200, true)]
  assert.equal(filtrarLoteAppend(conBot, id => id === 'bot1').length, 2)
})
