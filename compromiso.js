// Regla de Tomas (2026-12-20): a un prospecto NUNCA se le nombra la compra con frases como
// «compres o no», «compre o no compre» o «buy or not». La frase correcta es «sin compromiso»:
// el regalo se entrega en la visita, con una información de salud y el catálogo nuevo, sin compromiso.
// Caso real: Hilda ganó un cuchillo, pidió dos veces agendar y Sofía contestó «Te lo entregamos en la
// visita a tu casa, compres o no.» y se quedó ahí.
//
// Aquí vive el patrón (para la revisión antes de enviar y las pruebas) y el filtro de último
// recurso que se aplica a TODO lo que sale al prospecto (manejador.js → limpiar).

// variantes «X o no» de comprar/buy/purchase, y sus equivalentes («aunque no compres», «whether or not you buy»)
const PATRONES = [
  /,?\s*(?:lo\s+|la\s+)?compr[ea]s?\s+o\s+no(?:\s+(?:lo\s+|la\s+)?compr[ea]s?)?(?:\s+nada)?/giu,
  /,?\s*(?:ya\s+sea\s+que\s+|sea\s+que\s+)?compr[ea]s?\s+(?:algo\s+)?o\s+no/giu,
  /,?\s*aunque\s+no\s+compr[ea]s?(?:\s+nada)?/giu,
  /,?\s*sin\s+importar\s+si\s+compr[ae]s?(?:\s+o\s+no)?/giu,
  /,?\s*(?:whether\s+)?(?:or\s+not\s+)?(?:you\s+)?(?:buy|purchase)\s+(?:it\s+|anything\s+|something\s+)?or\s+not/giu,
  /,?\s*whether\s+or\s+not\s+you\s+(?:buy|purchase)(?:\s+(?:it|anything|something))?/giu,
  /,?\s*(?:even\s+)?if\s+you\s+(?:don'?t|do\s+not)\s+(?:buy|purchase)(?:\s+(?:it|anything))?/giu
]

/** ¿El texto nombra la compra con alguna de las frases prohibidas? */
export function mencionaCompra (texto) {
  const t = String(texto || '')
  return PATRONES.some(re => { re.lastIndex = 0; return re.test(t) })
}

/**
 * Cambia la frase prohibida por «sin compromiso» / «no obligation», sin dejarla repetida:
 *   «Te lo entregamos en la visita a tu casa, compres o no.» → «… a tu casa, sin compromiso.»
 */
export function sinMencionDeCompra (texto, idioma = 'es') {
  let s = String(texto ?? '')
  if (!s || !mencionaCompra(s)) return s
  const frase = idioma === 'en' ? 'no obligation' : 'sin compromiso'
  for (const re of PATRONES) { re.lastIndex = 0; s = s.replace(re, `, ${frase}`) }
  return s
    .replace(new RegExp(`(?:,\\s*${frase})(?:\\s*,?\\s*(?:y\\s+|and\\s+)?(?:sin\\s+(?:ningún\\s+)?compromiso|no\\s+obligation))+`, 'giu'), `, ${frase}`)
    .replace(new RegExp(`(sin\\s+(?:ningún\\s+)?compromiso|no\\s+obligation)\\s*,\\s*${frase}`, 'giu'), '$1')
    .replace(/^\s*,\s*/u, '')
    .replace(/([.!?¿¡])\s*,\s*/gu, '$1 ')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*,/gu, ',')
}
