// Punto de entrada: arranca el panel web y la conexión con WhatsApp.
import { config, archivoAjustes } from './config.js'
import { guardarYa, migrarWorkspaces, corregirWorkspaces, reintentarRechazadosPorClave } from './almacen.js'
import { huellaClave } from './crm.js'
import { iniciarPanel } from './panel.js'
import { iniciarWhatsApp } from './whatsapp.js'
import { modoMultiTenant, listaWorkspaces, revisarConfiguracionWorkspaces, resolverWorkspaceMigracion, correccionPorCuenta, workspacePorDefecto, revisarEntorno, ruteoEstricto } from './workspace.js'
import { revisarUsuariosPanel, purgarSesiones } from './sesiones.js'

const faltan = []
if (!config.anthropicKey) faltan.push('ANTHROPIC_API_KEY')
if (!config.numeroWhatsApp) faltan.push('NUMERO_WHATSAPP')
if (faltan.length) console.warn('⚠️ Faltan variables:', faltan.join(', '))
if (!config.calendarioUrl) console.warn('ℹ️ Sin CALENDARIO_URL: las citas no se crean en Google Calendar ni llevan enlace de Meet.')

// ---- barrera QA / producción: si algo no cuadra, el proceso NO arranca (ni WhatsApp ni panel) ----
const entorno = revisarEntorno()
for (const a of entorno.avisos) console.warn('⚠️ Entorno:', a)
if (entorno.fatales.length) {
  for (const f of entorno.fatales) console.error('⛔ Entorno:', f)
  console.error('⛔ No arranco: corrige las variables de este servicio en Railway.')
  process.exit(1)
}

// ---- aislamiento multi-tenant: revisión de configuración y migración única ----
console.log(`Entorno: ${entorno.entorno}${ruteoEstricto() ? ' · ruteo estricto' : ''} · Ajustes: ${archivoAjustes.split('/').pop()} · ${modoMultiTenant() ? 'multi-tenant' : 'una sola cuenta'} · workspaces: ${listaWorkspaces().map(w => w.id).join(', ') || '—'} · por defecto: ${workspacePorDefecto() || '—'}`)
for (const p of [...revisarConfiguracionWorkspaces(), ...revisarUsuariosPanel()]) console.warn('⚠️ Configuración:', p)
const migrados = migrarWorkspaces(resolverWorkspaceMigracion)
if (migrados.chats || migrados.items) console.log(`Migración de workspaces: ${migrados.chats} chats, ${migrados.items} envíos`)
// chats que cayeron en otra empresa aunque su anuncio es de la cuenta publicitaria de este workspace:
// pasan a su workspace y se registran ahí con los mismos datos (etapa, código, anuncio)
const corregidos = corregirWorkspaces(correccionPorCuenta)
if (corregidos.length) console.log(`Corrección por cuenta del anuncio: ${corregidos.length} chats pasaron a su workspace`)
// envíos que Royal Sales IA rechazó por la clave: si la clave del workspace cambió, salen de nuevo
const reintentados = reintentarRechazadosPorClave(huellaClave)
if (reintentados) console.log(`Envíos rechazados por clave que vuelven a la cola (la clave cambió): ${reintentados}`)
purgarSesiones()
setInterval(() => purgarSesiones(), 3600_000).unref()

iniciarPanel()
iniciarWhatsApp().catch(e => {
  console.error('No pude iniciar WhatsApp', e)
  process.exit(1)
})

for (const senal of ['SIGINT', 'SIGTERM']) {
  process.on(senal, () => { try { guardarYa() } catch {} process.exit(0) })
}
process.on('unhandledRejection', e => console.error('Promesa sin manejar:', e))
