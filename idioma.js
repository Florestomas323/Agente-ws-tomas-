// Idioma de la conversación: Sofía responde en el idioma del cliente (español o inglés).
// Regla de base para todos los workspaces (Impact, APC y futuros): no depende de negocio.md.

const PALABRAS_EN = new Set([
  'hello', 'hi', 'hey', 'please', 'thanks', 'thank', 'yes', 'no', 'want', 'need', 'more', 'information', 'info',
  'interested', 'appointment', 'schedule', 'book', 'visit', 'home', 'house', 'water', 'kitchen', 'gift', 'free',
  'price', 'cost', 'how', 'much', 'what', 'when', 'where', 'which', 'can', 'could', 'would', 'i', 'im', "i'm",
  'my', 'me', 'you', 'your', 'the', 'a', 'an', 'and', 'or', 'for', 'to', 'in', 'on', 'at', 'is', 'are', 'do',
  'does', 'live', 'address', 'phone', 'name', 'zip', 'code', 'city', 'state', 'tomorrow', 'today', 'morning',
  'afternoon', 'evening', 'weekend', 'confirm', 'cancel', 'change', 'reschedule', 'not', 'dont', "don't", 'only',
  'send', 'details', 'demo', 'demonstration', 'promotion', 'offer', 'saw', 'ad', 'advertisement'
])

const PALABRAS_ES = new Set([
  'hola', 'gracias', 'quiero', 'necesito', 'mas', 'más', 'informacion', 'información', 'interesa', 'interesado',
  'interesada', 'cita', 'agendar', 'visita', 'casa', 'agua', 'cocina', 'regalo', 'gratis', 'precio', 'cuesta',
  'cuanto', 'cuánto', 'que', 'qué', 'cuando', 'cuándo', 'donde', 'dónde', 'cual', 'cuál', 'puedo', 'puede',
  'yo', 'mi', 'me', 'tu', 'tú', 'usted', 'su', 'el', 'la', 'los', 'las', 'un', 'una', 'y', 'o', 'para', 'en',
  'es', 'son', 'vivo', 'direccion', 'dirección', 'telefono', 'teléfono', 'nombre', 'codigo', 'código', 'postal',
  'ciudad', 'estado', 'manana', 'mañana', 'hoy', 'tarde', 'noche', 'confirmo', 'confirmar', 'cancelar', 'cambiar',
  'reprogramar', 'no', 'solo', 'envia', 'envía', 'detalles', 'demostracion', 'demostración', 'promocion',
  'promoción', 'vi', 'anuncio', 'publicidad', 'por', 'favor', 'buenos', 'buenas', 'dias', 'días'
])

function puntuar (texto) {
  const limpio = String(texto || '')
    .replace(/\[Nota de voz del cliente, transcrita\]:/gi, '')
    .replace(/\[Un asesor del equipo escribió personalmente\]:/gi, '')
    .toLowerCase()
  const palabras = limpio.match(/[a-záéíóúñü']+/g) || []
  let en = 0
  let es = 0
  for (const p of palabras) {
    if (PALABRAS_EN.has(p)) en++
    if (PALABRAS_ES.has(p)) es++
  }
  // Señales fuertes de frase completa.
  if (/\b(i want|i need|more information|how much|book (a|an)|schedule (a|an)|saw (the|your) ad|zip code|phone number|full name)\b/.test(limpio)) en += 3
  if (/\b(quiero|más información|mas informacion|cuánto cuesta|cuanto cuesta|agendar una cita|vi (el|tu|su) anuncio|código postal|codigo postal)\b/.test(limpio)) es += 3
  if (/[¿¡ñáéíóú]/.test(limpio)) es += 2
  return { en, es }
}

/**
 * Detecta el idioma vigente desde los mensajes del cliente, del más reciente al más viejo.
 * El último mensaje claro manda (si el cliente cambia de idioma, Sofía cambia).
 * Si el último es ambiguo ("ok", "👍", un ZIP), conserva el idioma claro anterior;
 * si nunca hubo uno claro, español.
 * @param {Array<{rol:string,texto:string}>|string[]} historial
 * @returns {'es'|'en'}
 */
export function detectarIdioma (historial = []) {
  const textos = (Array.isArray(historial) ? historial : [])
    .filter(h => typeof h === 'string' || h?.rol === 'cliente')
    .map(h => typeof h === 'string' ? h : h.texto)
    .filter(Boolean)
  for (let i = textos.length - 1; i >= 0; i--) {
    const { en, es } = puntuar(textos[i])
    if (en >= 2 && en > es) return 'en'
    if (es >= 2 && es > en) return 'es'
    if (en === 1 && es === 0 && /^(hi|hello|hey|yes|please|thanks)\b/i.test(textos[i].trim())) return 'en'
    if (es === 1 && en === 0 && /^(hola|gracias|sí|si)\b/i.test(textos[i].trim())) return 'es'
  }
  return 'es'
}

/** Regla dura que se inyecta en el prompt del sistema para cada respuesta. */
export function reglaIdioma (idioma) {
  return idioma === 'en'
    ? 'IDIOMA OBLIGATORIO: el cliente está escribiendo en INGLÉS. Responde COMPLETAMENTE en inglés natural y cálido, en todas las burbujas: saludo, preguntas, horarios, confirmación, objeciones, seguimiento y despedida. Traduce también las ideas de tus instrucciones (regalo premium para tu cocina = "premium kitchen gift"; cita presencial = "in-home appointment"; sin compromiso = "no obligation"). No mezcles español salvo nombres propios. Si el cliente cambia a español, cambia con él en la siguiente respuesta. Esta regla manda sobre cualquier ejemplo en español de tus instrucciones.'
    : 'IDIOMA OBLIGATORIO: responde COMPLETAMENTE en español cálido y cercano, en todas las burbujas. Si el cliente cambia a inglés, cambia con él en la siguiente respuesta y sigue en inglés mientras él siga en inglés. Si un mensaje es ambiguo (ok, un emoji, un código postal), conserva el idioma que venía usando.'
}
