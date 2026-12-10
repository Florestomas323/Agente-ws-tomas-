// Entorno de pruebas: SOLO datos ficticios de Royal QA Alpha / Royal QA Beta.
// Ninguna clave real; ROYAL_SALES_URL apunta a un host inexistente y fetch se reemplaza.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Mismo formato que Royal Sales IA exige (rsw_ + 40 hex), pero ficticias: no existen en ningún workspace
export const CLAVE_ALPHA = 'rsw_' + 'a'.repeat(39) + '1'
export const CLAVE_BETA = 'rsw_' + 'b'.repeat(39) + '2'

/** Prepara variables antes de importar los módulos (config.js lee el entorno al cargarse) */
export function preparar ({ ajustes = 'test/fixtures/ajustes.multi.json', env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'royal-cita-qa-'))
  for (const k of ['CRM_CLAVE', 'CRM_CLAVE_QA_ALPHA', 'CRM_CLAVE_QA_BETA', 'CRM_CLAVE_QA_A', 'CRM_CLAVE_QA_B', 'PANEL_USUARIOS', 'PANEL_CLAVE']) delete process.env[k]
  Object.assign(process.env, {
    AJUSTES_ARCHIVO: ajustes,
    DATA_DIR: dir,
    ROYAL_SALES_URL: 'https://royal-sales-qa.invalid',
    ANTHROPIC_API_KEY: 'sk-ficticia',
    PORT: '0',
    ...env
  })
  return dir
}

/** fetch falso: guarda cada llamada y responde según `responder(llamada, n)` */
export function fetchFalso (responder = () => ({ status: 200, body: { success: true, prospectId: 'L1' } })) {
  const llamadas = []
  globalThis.fetch = async (url, init = {}) => {
    const llamada = { url: String(url), headers: { ...(init.headers || {}) }, body: init.body ? JSON.parse(init.body) : null }
    llamadas.push(llamada)
    const r = responder(llamada, llamadas.length)
    return { status: r.status, ok: r.status >= 200 && r.status < 300, json: async () => r.body ?? {} }
  }
  return llamadas
}

/** Mensaje de WhatsApp de prueba (opcionalmente desde un anuncio clic-a-WhatsApp) */
export function mensaje ({ jid, id, texto, anuncio = null, nombre = 'Prospecto QA' }) {
  const contextInfo = anuncio
    ? { externalAdReply: { title: anuncio.titulo || '', body: anuncio.cuerpo || '', sourceUrl: anuncio.url || '', sourceId: anuncio.id || '', sourceType: anuncio.id ? 'ad' : '' } }
    : undefined
  return {
    key: { remoteJid: jid, id, fromMe: false },
    pushName: nombre,
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: contextInfo ? { extendedTextMessage: { text: texto, contextInfo } } : { conversation: texto }
  }
}
