// Escritura humana: antes de CADA texto que Sofía manda al cliente se muestra «escribiendo…»,
// se espera una pausa proporcional al largo del mensaje y, entre un texto y el siguiente, el
// indicador se apaga un instante (micro-pausa) y vuelve a aparecer. Todo es por chat y con
// promesas: mientras un chat «escribe», los demás chats (y tenants) siguen atendiéndose.

const entero = (v, def) => {
  const n = Number(String(v ?? '').trim())
  return String(v ?? '').trim() !== '' && Number.isFinite(n) && n >= 0 ? n : def
}

/** Tiempos desde variables de entorno, con defaults sensatos */
export function configEscritura (env = process.env) {
  const minMs = entero(env.ESCRITURA_MIN_MS, 1500)
  const maxMs = Math.max(minMs, entero(env.ESCRITURA_MAX_MS, 8000))
  const microMinMs = entero(env.ESCRITURA_MICROPAUSA_MIN_MS, 600)
  return {
    activa: !/^(0|no|false|off)$/i.test(String(env.ESCRITURA_HUMANA ?? '').trim()),
    baseMs: entero(env.ESCRITURA_BASE_MS, 1000),
    msPorCaracter: entero(env.ESCRITURA_MS_POR_CARACTER, 40),
    minMs,
    maxMs,
    variacion: Math.min(entero(env.ESCRITURA_VARIACION, 0.2), 0.9),
    microMinMs,
    microMaxMs: Math.max(microMinMs, entero(env.ESCRITURA_MICROPAUSA_MAX_MS, 1400)),
    refrescoMs: Math.max(1000, entero(env.ESCRITURA_REFRESCO_MS, 8000)),
    presenciaTimeoutMs: 3000
  }
}

/** Palabras de un mensaje como las teclearía una persona (un enlace cuenta como una; un emoji solo, no) */
export function contarPalabras (texto) {
  return String(texto || '').split(/\s+/).filter(p => /[\p{L}\p{N}]/u.test(p)).length
}

/**
 * Cuánto «tarda en escribir» un texto.
 * - Con cfg.segundosPorPalabra > 0 (lo normal en Impact y APC): palabras × segundos por palabra
 *   (≈ 40 palabras por minuto = 1,5 s por palabra), exacto, dentro de [minMs, maxPalabrasMs].
 * - Si no: la fórmula anterior, base + ms por carácter, ±variacion, dentro de [minMs, maxMs].
 */
export function calcularPausa (texto, cfg, azar = Math.random) {
  if (cfg.segundosPorPalabra > 0) {
    const ms = contarPalabras(texto) * cfg.segundosPorPalabra * 1000
    return Math.round(Math.min(cfg.maxPalabrasMs || 90_000, Math.max(cfg.minMs, ms)))
  }
  const largo = String(texto || '').length
  const bruto = cfg.baseMs + largo * cfg.msPorCaracter
  const factor = 1 - cfg.variacion + azar() * 2 * cfg.variacion
  return Math.round(Math.min(cfg.maxMs, Math.max(cfg.minMs, bruto * factor)))
}

/** Micro-pausa entre un texto y el siguiente (el «escribiendo» se apaga y vuelve) */
export function calcularMicroPausa (cfg, azar = Math.random) {
  return Math.round(cfg.microMinMs + azar() * (cfg.microMaxMs - cfg.microMinMs))
}

/**
 * @param {object} deps
 * @param {(jid:string, activo:boolean)=>Promise<void>} deps.presencia  composing / paused
 * @param {(jid:string, texto:string)=>Promise<void>} deps.enviar
 * @param {(jid:string, m:{imagen:any, caption:string})=>Promise<void>} [deps.enviarImagen]  mensaje con foto (y el texto al pie)
 * @param {(ms:number)=>Promise<void>} deps.dormir
 * @param {()=>object} deps.cfg  configuración vigente (se lee en cada envío)
 * @param {()=>number} [deps.azar]
 * @param {()=>number} [deps.ahora]
 */
export function crearEscritor ({ presencia, enviar, enviarImagen, dormir, cfg, azar = Math.random, ahora = Date.now }) {
  /** La presencia nunca bloquea ni pierde un mensaje: errores y cuelgues se ignoran */
  async function presenciaSegura (jid, activo, timeoutMs) {
    let t
    try {
      await Promise.race([
        Promise.resolve().then(() => presencia(jid, activo)),
        new Promise(resolve => { t = setTimeout(resolve, timeoutMs) })
      ])
    } catch {} finally { clearTimeout(t) }
  }

  /** Espera `ms` con «escribiendo» visible, renovándolo si la pausa es más larga que su vigencia */
  async function escribirDurante (jid, ms, c) {
    let resta = ms
    while (resta > 0) {
      const tramo = Math.min(resta, c.refrescoMs)
      await dormir(tramo)
      resta -= tramo
      if (resta > 0) await presenciaSegura(jid, true, c.presenciaTimeoutMs)
    }
  }

  /**
   * Envía los textos en orden, cada uno con «escribiendo» + pausa; entre uno y otro, micro-pausa.
   * Un mensaje que sigue a otro del mismo turno (i > 0, o despuesDeOtro) escribe al menos
   * cfg.minEntreMensajesMs (10 s en Impact y APC): nunca salen dos burbujas pegadas.
   * @param {string} jid
   * @param {Array<string|{imagen:any, caption:string}>} textos  texto, o foto con su texto al pie
   * @param {object} [op]
   * @param {(i:number)=>boolean} [op.seguir]  se revisa antes de empezar y justo antes de enviar cada texto
   *   después del primero: false = no mandar el resto
   * @param {boolean} [op.seguirPrimero]  true = `seguir` se revisa también antes de enviar el primer texto
   * @param {(texto:string, i:number)=>void} [op.alEnviar]  justo después de enviar cada texto
   * @param {number} [op.yaEscribiendoDesde]  ms en que ya se mostró «escribiendo» (se descuenta del primero)
   * @param {boolean} [op.humana]  false = sin pausas (ajuste del workspace)
   * @param {boolean} [op.despuesDeOtro]  el primer texto sigue a otro recién enviado: micro-pausa antes
   * @returns {Promise<number>} cuántos textos se enviaron
   */
  async function escribirYEnviar (jid, textos, op = {}) {
    const c = cfg()
    const humana = c.activa && op.humana !== false
    let enviados = 0
    for (let i = 0; i < textos.length; i++) {
      const item = textos[i]
      const conFoto = Boolean(item && typeof item === 'object' && item.imagen)
      const texto = conFoto ? String(item.caption || '') : item
      if (i > 0 && op.seguir && !op.seguir(i)) break
      if (humana && (i > 0 || op.despuesDeOtro)) {
        await presenciaSegura(jid, false, c.presenciaTimeoutMs)
        await dormir(calcularMicroPausa(c, azar))
      }
      await presenciaSegura(jid, true, c.presenciaTimeoutMs)
      if (humana) {
        let ms = calcularPausa(texto, c, azar)
        const seguido = i > 0 || op.despuesDeOtro
        if (seguido) ms = Math.max(ms, c.minEntreMensajesMs || 0)
        else if (op.yaEscribiendoDesde) ms = Math.max(c.minMs, ms - Math.max(0, ahora() - op.yaEscribiendoDesde))
        await escribirDurante(jid, ms, c)
      }
      // el cliente pudo escribir (o Tomás tomar el chat) mientras «escribía»: se vuelve a revisar
      if ((i > 0 || op.seguirPrimero) && op.seguir && !op.seguir(i)) break
      if (conFoto && enviarImagen) await enviarImagen(jid, item)
      else await enviar(jid, texto)
      enviados++
      op.alEnviar?.(texto, i)
    }
    return enviados
  }

  return { escribirYEnviar }
}
