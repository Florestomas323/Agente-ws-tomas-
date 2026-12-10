// Datos personales fuera de los logs: Railway guarda los logs y cualquiera con acceso al
// proyecto los ve. Aquí solo se deja lo necesario para reconocer un caso (últimos 4 dígitos).

/** "15551234567@s.whatsapp.net" → "…4567@s"; "1234@lid" → "…1234@lid" */
export function idPrivado (jid) {
  const s = String(jid || '')
  if (!s) return '—'
  const [usuario, dominio = ''] = s.split('@')
  const digitos = usuario.split(':')[0].replace(/\D/g, '')
  const sufijo = dominio.startsWith('s.whatsapp') ? '@s' : (dominio ? '@' + dominio.split('.')[0] : '')
  return digitos ? `…${digitos.slice(-4)}${sufijo}` : `…${sufijo || 'id'}`
}

/** Teléfono → "…4567" */
export function telefonoPrivado (tel) {
  const d = String(tel || '').replace(/\D/g, '')
  return d ? `…${d.slice(-4)}` : '—'
}
