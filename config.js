// Carga la configuración: variables secretas (Railway) + ajustes.json + negocio.md
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { configEscritura } from './escritura.js'

const aqui = path.dirname(fileURLToPath(import.meta.url))
const env = process.env

const soloDigitos = (s) => (s || '').replace(/\D/g, '')

export const config = {
  // Secretos (se ponen en Railway → Variables)
  anthropicKey: env.ANTHROPIC_API_KEY || '',
  modelo: env.MODELO_IA || 'claude-sonnet-5-5',              // Sonnet: precio, objeciones, citas y todo lo dudoso
  modeloSimple: (env.MODELO_IA_SIMPLE || 'claude-haiku-5-5').trim(), // Haiku 5.5: saludos y respuestas simples
  enrutarModelos: !/^(0|no|false|off)$/i.test((env.ENRUTAR_MODELOS || '').trim()), // ENRUTAR_MODELOS=off → todo a MODELO_IA
  numeroWhatsApp: soloDigitos(env.NUMERO_WHATSAPP), // el número que vas a vincular, con código de país (1...)
  numeroAvisos: soloDigitos(env.NUMERO_AVISOS),     // a dónde te llegan los avisos; vacío = "mensaje a ti mismo"
  panelClave: env.PANEL_CLAVE || '',
  calendarioUrl: env.CALENDARIO_URL || '',          // URL del Apps Script (opcional)
  calendarioClave: env.CALENDARIO_CLAVE || '',
  meetEnlace: (env.MEET_LINK || '').trim(),          // enlace fijo de Meet de respaldo (opcional; lo normal es uno por cita)
  carpetaDatos: env.DATA_DIR || path.join(aqui, 'datos'),
  puerto: Number(env.PORT || 3000),
  // «escribiendo…» + pausa antes de cada texto al cliente (ESCRITURA_HUMANA=off la desactiva)
  escritura: configEscritura(env)
}

/** Archivo de ajustes: ajustes.json, o el que diga AJUSTES_ARCHIVO (p. ej. ajustes.qa.json para QA) */
export const archivoAjustes = path.resolve(aqui, (env.AJUSTES_ARCHIVO || 'ajustes.json').trim())

export function cargarAjustes () {
  const crudo = JSON.parse(fs.readFileSync(archivoAjustes, 'utf8'))
  // quita las claves de ayuda que empiezan con "_"
  for (const k of Object.keys(crudo)) if (k.startsWith('_')) delete crudo[k]
  return crudo
}

export function cargarInstrucciones () {
  const negocio = fs.readFileSync(path.join(aqui, 'negocio.md'), 'utf8')
  const archivoEstilo = path.join(aqui, 'estilo.md')
  const estilo = fs.existsSync(archivoEstilo) ? fs.readFileSync(archivoEstilo, 'utf8') : ''
  return negocio + (estilo ? '\n\n' + estilo : '')
}

export const ajustes = cargarAjustes()
fs.mkdirSync(config.carpetaDatos, { recursive: true })
