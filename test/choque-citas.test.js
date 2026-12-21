// Regla de Tomas (2026-12-21): «que siempre trate de primera opción que las citas no choquen, y de
// última opción, si el cliente solo puede en ese horario, está bien». Aplica a todos los workspaces.
// Caso que la motivó: dos citas de Georgia el mismo día a las 6:00 p. m. hora local.
// Datos ficticios (teléfonos 1555…, direcciones inventadas, claves falsas).
import test from 'node:test'
import assert from 'node:assert/strict'
import { DateTime } from 'luxon'
import { preparar, fetchFalso, mensaje, CLAVE_ALPHA } from './entorno.js'

const CLAVE_APC = 'rsw_' + 'c'.repeat(39) + '3'
preparar({ ajustes: 'ajustes.qa.json', env: { APP_ENV: 'qa', STRICT_TENANT_ROUTING: 'true', NUMERO_WHATSAPP: '16823811576', CRM_CLAVE_QA_ALPHA: CLAVE_ALPHA, CRM_CLAVE_QA_IMPACT: CLAVE_ALPHA, CRM_CLAVE_QA_APC: CLAVE_APC } })
delete process.env.RULETA_URL
const almacen = await import('../almacen.js')
const { ajustes } = await import('../config.js')
const agente = await import('../agente.js')
const { crearManejador } = await import('../manejador.js')
const calendario = await import('../calendario.js')
const zonas = await import('../zonas.js')

ajustes.esperaAntesDeResponderSegundos = 0
ajustes.simularEscritura = false

const TZ_GA = 'America/New_York'
const GEORGIA = zonas.zonaPorId('apc-georgia')
const TEXAS = zonas.zonaPorId('qa-alpha-tx')

/** Un día de lunes a sábado entre 2 y 6 días adelante (las 6:00 p. m. siempre caben en el horario) */
function diaHabil () {
  for (let i = 2; i <= 6; i++) {
    const d = DateTime.now().setZone(TZ_GA).plus({ days: i }).startOf('day')
    if (d.weekday !== 7) return d
  }
}
const DIA = diaHabil()
const SEIS = DIA.set({ hour: 18 })

let n = 0
function citaExistente (inicio, zona = GEORGIA, extra = {}) {
  const c = {
    id: 'cx' + (++n), chatId: '1555000000' + n + '@s.whatsapp.net', nombre: 'Cliente ficticio', estado: 'agendada', modalidad: 'presencial',
    inicio: inicio.toISO(), fin: inicio.plus({ minutes: ajustes.duracionCitaMinutos || 40 }).toISO(),
    zona: zona.id, atiende: zonas.quienAtiende(zona), workspaceId: zona.workspace, direccion: '1 Calle Inventada', ...extra
  }
  almacen.agregarCita(c)
  return c
}
const seCruza = (inicioISO, c) => Date.parse(inicioISO) < Date.parse(c.fin) && Date.parse(inicioISO) + 40 * 60_000 > Date.parse(c.inicio)

test('C01: primera opción sin choque — las sugerencias y los huecos libres nunca caen encima de otra cita de la misma zona', () => {
  almacen._reiniciarParaPruebas()
  const otra = citaExistente(SEIS)
  const r = calendario.consultarDisponibilidad({ fecha: DIA.toISODate(), zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA })
  assert.equal(r.sugerencias.length, 2)
  for (const s of r.sugerencias) assert.ok(!seCruza(s.inicio, otra), s.texto)
  const libre = r.libre.replace(/[\u00a0\u202f]/g, ' ')
  for (const h of ['5:30 p. m.', '6:00 p. m.', '6:30 p. m.']) assert.ok(!libre.includes(h), `${h} no sale como libre: ${libre}`)
  assert.ok(libre.includes('5:00 p. m.') && libre.includes('7:00 p. m.'), 'lo de alrededor sí: ' + libre)
  const general = calendario.consultarDisponibilidad({ zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA })
  for (const s of general.sugerencias) assert.ok(!seCruza(s.inicio, otra), s.texto)
})

test('C02: si pide justo esa hora → choque, con alternativas libres cercanas y la nota de última opción', () => {
  almacen._reiniciarParaPruebas()
  const otra = citaExistente(SEIS)
  const r = calendario.consultarDisponibilidad({ fecha: DIA.toISODate(), hora: '18:00', zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA })
  assert.equal(r.disponible, false)
  assert.equal(r.choque, true)
  assert.equal(Date.parse(r.inicio), +SEIS)
  assert.ok(r.alternativas.length >= 1)
  for (const a of r.alternativas) assert.ok(!seCruza(a.inicio, otra), a.texto)
  assert.match(r.nota, /^Primera opción: NO la agendes todavía; propónle con naturalidad las alternativas libres más cercanas \(sin decirle que hay otra cita\)\. Solo si te dice que de verdad solo puede a esa hora, agéndala con agendar_cita con este "inicio" exacto y permitir_choque: true\.$/)
})

test('C03: crearCita — sin permiso no choca; con permiso (el cliente solo puede) sí, marcada conChoque; el tope de maxCitasSimultaneas sigue mandando', async () => {
  almacen._reiniciarParaPruebas()
  citaExistente(SEIS)
  const base = { chatId: '15550909001@s.whatsapp.net', telefono: '15550909001', nombre: 'Prospecto QA', inicioISO: SEIS.toISO(), direccion: '9 Calle Ficticia, Atlanta, GA 30342', zona: GEORGIA, modalidad: 'presencial', workspaceId: 'apc' }
  const no = await calendario.crearCita(base)
  assert.equal(no.ok, false)
  assert.equal(no.choque, true)
  const si = await calendario.crearCita({ ...base, permitirChoque: true })
  assert.equal(si.ok, true)
  assert.equal(si.cita.conChoque, 1)
  // tercera a la misma hora: ya hay 2 (maxCitasSimultaneas = 2 en ajustes.qa.json) → no cabe ni como última opción
  const tercera = await calendario.crearCita({ ...base, chatId: '15550909002@s.whatsapp.net', permitirChoque: true })
  assert.equal(tercera.ok, false)
  assert.match(tercera.motivo, /^Ya hay 2 citas en ese horario\./)
  const r = calendario.consultarDisponibilidad({ fecha: DIA.toISODate(), hora: '18:00', zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA })
  assert.ok(!r.choque, 'lleno: ya no se ofrece como última opción')
})

test('C04: el choque se mide por territorio — una cita de otra zona (otro workspace, otra persona) a la misma hora no choca', () => {
  almacen._reiniciarParaPruebas()
  citaExistente(SEIS, TEXAS) // misma hora exacta, pero en Texas (otro workspace, otra persona que atiende)
  const r = calendario.consultarDisponibilidad({ fecha: DIA.toISODate(), hora: '18:00', zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA })
  assert.equal(r.disponible, true)
  assert.deepEqual(calendario.choquesCon(SEIS, SEIS.plus({ minutes: 40 }), GEORGIA, 'presencial'), [])
  assert.equal(calendario.choquesCon(SEIS, SEIS.plus({ minutes: 40 }), TEXAS, 'presencial').length, 1)
  // una cita cancelada no cuenta
  almacen._reiniciarParaPruebas()
  citaExistente(SEIS, GEORGIA, { estado: 'cancelada' })
  assert.equal(calendario.consultarDisponibilidad({ fecha: DIA.toISODate(), hora: '18:00', zona: GEORGIA, modalidad: 'presencial', tzCliente: TZ_GA }).disponible, true)
})

const textoIA = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: t }] })
const uso = (name, input = {}) => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't' + Math.random(), name, input }] })
const resultadoHerramienta = (p) => { const c = p.messages.at(-1).content; return Array.isArray(c) && c[0]?.type === 'tool_result' ? JSON.parse(c[0].content) : null }
function io () {
  const enviados = []
  return {
    enviados,
    enviarTexto: async (jid, t) => { enviados.push(t) },
    escribiendo: async () => {},
    dormir: async () => {},
    avisar: async () => {},
    esIdDelBot: () => false,
    esChatPropio: () => false,
    conectado: () => true
  }
}

test('C05 (de punta a punta, APC Georgia): primero se ofrecen horarios libres; solo cuando el cliente dice que solo puede a esa hora se agenda encima, y no antes', async () => {
  almacen._reiniciarParaPruebas()
  fetchFalso()
  const otra = citaExistente(SEIS)
  const J = '15550909005@s.whatsapp.net'
  almacen.crearOActualizarChat(J, { estado: 'prospecto', telefono: '15550909005', nombreReal: 'Prospecto', historial: [], regalo: { nombre: 'Cuchillo', origen: 'ruleta', t: Date.now() }, ciudad: 'Atlanta', estadoUS: 'GA', codigoPostal: '30342', zona: 'apc-georgia', direccion: '9 Calle Ficticia, Atlanta, GA 30342' })
  almacen.fijarWorkspace(J, { workspaceId: 'apc', fuente: 'prueba' })
  const resultados = []
  let paso = 0
  agente.usarClienteIA({
    messages: {
      create: async (p) => {
        const r = resultadoHerramienta(p)
        if (r) resultados.push(r)
        const ult = JSON.stringify(p.messages.at(-1).content)
        if (paso === 0 && /a las 6/.test(ult)) { paso = 1; return uso('agendar_cita', { modalidad: 'presencial', nombre: 'Prospecto', inicio: SEIS.toISO(), permitir_choque: true }) }
        if (paso === 1) { paso = 2; return uso('consultar_disponibilidad', { modalidad: 'presencial', fecha: DIA.toISODate(), hora: '18:00' }) }
        if (paso === 2) { paso = 3; return textoIA(`A esa hora ya no tengo espacio 😊 ¿Te queda bien ${r.alternativas[0].texto}?`) }
        if (paso === 3 && /solo puedo/.test(ult)) { paso = 4; return uso('agendar_cita', { modalidad: 'presencial', nombre: 'Prospecto', inicio: SEIS.toISO(), permitir_choque: true }) }
        if (paso === 4) { paso = 5; return textoIA('¡Listo! Quedó tu cita a las 6:00 p. m.') }
        return textoIA('fuera de guion')
      }
    }
  })
  const salida = io()
  const m = crearManejador(salida)
  await m.procesar(mensaje({ jid: J, id: 'c05a', texto: 'Puedo a las 6 de la tarde' }), 'notify')
  await m.contestar(J)
  // 1) aunque la IA pida el choque de entrada, no se agenda: primero las alternativas libres
  assert.equal(resultados[0].agendada, false)
  assert.match(resultados[0].motivo, /choca con otra cita.*Propónle primero las alternativas libres/)
  assert.equal(resultados[1].choque, true)
  assert.equal(agente.citasVigentes(J).length, 0)
  assert.match(salida.enviados.at(-1), /^A esa hora ya no tengo espacio 😊 ¿Te queda bien .+\?$/)
  // 2) el cliente solo puede a esa hora → última opción: se agenda encima, marcada
  await m.procesar(mensaje({ jid: J, id: 'c05b', texto: 'No, solo puedo a las 6' }), 'notify')
  await m.contestar(J)
  assert.equal(resultados[2].agendada, true)
  const [cita] = agente.citasVigentes(J)
  assert.equal(Date.parse(cita.inicio), +SEIS)
  assert.equal(cita.conChoque, 1)
  assert.ok(seCruza(cita.inicio, otra))
})

test('C06: permitir_choque no sirve para otra hora distinta de la que se consultó', async () => {
  almacen._reiniciarParaPruebas()
  citaExistente(SEIS)
  citaExistente(SEIS.plus({ hours: 1 }))
  const J = '15550909006@s.whatsapp.net'
  // se le consultó las 7:00 p. m., pero la IA intenta agendar las 6:00 p. m. con permiso
  almacen.crearOActualizarChat(J, { estado: 'prospecto', telefono: '15550909006', historial: [], ciudad: 'Atlanta', estadoUS: 'GA', zona: 'apc-georgia', direccion: '9 Calle Ficticia, Atlanta, GA 30342', choqueOfrecido: { inicio: SEIS.plus({ hours: 1 }).toISO(), t: Date.now() } })
  almacen.fijarWorkspace(J, { workspaceId: 'apc', fuente: 'prueba' })
  fetchFalso()
  const resultados = []
  let i = 0
  agente.usarClienteIA({
    messages: {
      create: async (p) => {
        const r = resultadoHerramienta(p)
        if (r) resultados.push(r)
        return i++ === 0 ? uso('agendar_cita', { modalidad: 'presencial', nombre: 'Prospecto', inicio: SEIS.toISO(), permitir_choque: true }) : textoIA('¿Qué otra hora te queda bien?')
      }
    }
  })
  const m = crearManejador(io())
  await m.procesar(mensaje({ jid: J, id: 'c06', texto: 'Mejor a las 6' }), 'notify')
  await m.contestar(J)
  assert.equal(resultados[0].agendada, false)
  assert.equal(agente.citasVigentes(J).length, 0)
})

test('C07: la regla está en las instrucciones de Sofía', async () => {
  const { cargarInstrucciones } = await import('../config.js')
  assert.match(cargarInstrucciones(), /\*\*Que las citas no choquen \(primera opción\)\.\*\*.*\*\*Última opción:\*\* solo si te dice que de verdad solo puede a esa hora, agéndala con `agendar_cita` \(o `reprogramar_cita`\) con ese mismo `inicio` y `permitir_choque: true`\./)
})
