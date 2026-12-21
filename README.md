# Royal Cita IA — agente de citas por WhatsApp (Impact Enterprises)

El bot se presenta **solo como Sofía** (sin decir "asistente virtual"). **Regla de marca (todos los workspaces):** nunca nombra a un distribuidor; para decir quién atiende o entrega usa *"distribuidor autorizado de la compañía"*, y la compañía (*Royal Prestige*) solo la dice si el prospecto pregunta explícitamente cuál es. La regla vive en `marca.js`: va primero en el prompt del sistema y además filtra cada texto que sale al prospecto y al grupo. Su único objetivo es **agendar citas de 30 a 40 minutos**: primero presencial y, si no se puede, por Google Meet. Si preguntan el precio, dice que hay financiamiento desde $50 al mes y también cash, e invita a la cita. Por aceptar la cita, el cliente recibe un regalo premium para su cocina (por Meet, se le envía a su casa después de la demo). Si alguien le pregunta en serio si es una IA, no lo niega. Si preguntan qué compañía es (también «q compañía es», «¿de qué empresa me hablan?», «what company is this?»), Sofía **lo contesta primero, en ese mismo mensaje**: «Es de parte de un distribuidor autorizado de Royal Prestige 😊 y tu regalo es sin compromiso.» (en inglés, «It's on behalf of an authorized Royal Prestige distributor 😊 and your gift comes with no obligation.»). Después retoma el paso donde iban. Si la IA no la contestó, esa frase se agrega al inicio de su mensaje (log `[COMPANIA]`).

**Objeción «mala experiencia anterior»** (`objeciones.js`), por ejemplo «No gracias, la otra vez me hicieron lo mismo, había ganado y vino el vendedor pero nunca me entregó nada» o «last time… the salesperson came but never delivered anything». Aunque empiece con «No gracias», es una objeción y no un no definitivo. Se maneja así:
- El turno va a Sonnet (motivo `mala_experiencia`) y el prompt lleva una instrucción «AHORA».
- Sofía contesta en este orden:
  1. Empatía.
  2. Garantía de que el distribuidor o la distribuidora autorizada que lo visite **sí** le entrega el regalo que ganó.
  3. Que somos una oficina muy seria en eso.
  4. Retoma la cita con una pregunta suave, sin presionar.
- La primera vez que lo cuenta, `marcar_no_interesado` se rechaza (log `[OBJECION]`). Si lo repite después de la garantía, o pide en el mismo mensaje que no le escriban más, el «no» sí se respeta.
- Respuesta tipo en español: «¡Qué mal que hayas pasado por eso! 😔 Te entiendo. Con nosotros es diferente: el distribuidor o la distribuidora autorizada que te visite SÍ te entrega el regalo que ganaste, ahí mismo en la cita. Somos una oficina muy seria en eso. ¿Te parece si te aparto la visita y lo compruebas?»
- En inglés: «I'm so sorry you went through that 😔 I understand. With us it's different: the authorized distributor who visits you WILL hand you the gift you won, right there at the appointment. We're a very serious office about that. Would you like me to save the visit so you can see it for yourself?»

**Cierre ante la pregunta de la pareja** (`pareja.js`, regla de Tomás del 2026-12-20). Sofía pregunta si la pareja podrá estar en la cita. Si el prospecto dice que **no** podrá estar, o no contesta esa pregunta, Sofía no insiste ni pone en riesgo la cita. Envía UN mensaje final con el día y la hora reales de su cita y se despide: «No pasa nada 😊 Nos vemos el lunes 21 de diciembre a las 6:00 p. m. para entregarte tu regalo, y junto con el regalo te damos una información sobre la salud y te mostramos nuestro nuevo catálogo, sin ningún compromiso. ¡Gracias!». En inglés: «No problem 😊 See you on Monday, December 21 at 6:00 PM to deliver your gift, …». Si dice que **sí** estará, el flujo sigue igual. Log `[PAREJA]`.
- **Contesta que no, o solo «ok», «gracias» o un emoji:** el turno va a Sonnet (motivo `respuesta_pareja`) con una instrucción «AHORA». Si la cita aún no estaba agendada, Sofía la agenda con lo ya acordado. El texto que sale es siempre el mensaje final, aunque la IA haya querido insistir. Si en su respuesta además pregunta algo, Sofía contesta esa pregunta y cierra con la misma idea.
- **No contesta:** se usa el mismo momento del 1.er seguimiento (2 h desde su último mensaje, solo de 10:00 a 19:00 hora del cliente; fuera de ese horario, a las 10:00). En ese momento sale el cierre en lugar del mensaje genérico, aunque ya tenga la cita agendada. Si la cita no estaba agendada, Sonnet la agenda en ese momento; el aviso al grupo y el CRM funcionan como con cualquier cita. Si no se pudo agendar, no sale el cierre y siguen los seguimientos normales.
- **Después del cierre:** no se le vuelve a preguntar por la pareja ni se le envían más seguimientos. El recordatorio del día anterior sigue como siempre.
- **Solo citas presenciales:** el mensaje habla de entregar el regalo en persona.

Contesta solo a las personas que te escriben desde tus campañas de Facebook/Instagram, las califica, les ofrece horarios libres de tu Google Calendar y agenda la demostración. Cuando agenda o cuando necesita que tú intervengas, te avisa por WhatsApp.

Todo se instala desde el iPhone: **GitHub** (código) → **Railway** (servidor 24/7, unos $5 al mes) → **Google Apps Script** (conexión con tu calendario, gratis).

---

## Cómo se comporta

| Situación | Qué hace el bot |
|---|---|
| Alguien escribe desde un anuncio “clic a WhatsApp” | Contesta, pide nombre y ciudad, ofrece la demo y agenda |
| El primer mensaje trae una frase clave (ej. “quiero más información”) | Lo trata como prospecto de campaña |
| Amigos, familia, clientes que ya tenías, grupos | **No contesta** |
| Tú escribes a mano en un chat que lleva el bot | El bot se calla en ese chat por 24 h |
| Cliente actual, queja, duda que no sabe, zona que no cubres | Te avisa (“Te toca a ti”) y deja de contestar en ese chat |
| Cliente manda varios mensajes seguidos | Espera unos segundos y contesta todo junto |
| Cada respuesta | Pone el visto, se toma un momento, aparece “escribiendo…” al ritmo de una persona y nunca tarda exactamente lo mismo |
| Agenda una cita | Propone 2 horarios concretos, crea el evento en tu Google Calendar (azul Pavo real; en Georgia invita a Carlos) y te manda el resumen |
| Llega por una promoción (ej. El Sombrero Encantado) | Explica la condición (demo de ~40 min), pide ciudad y código postal, aparta la cita y **después** manda el enlace del juego; al volver con «Reclamar premio» registra el regalo |
| Quiere cambiar la cita | Aparta la nueva hora y solo entonces suelta la anterior |
| Manda una nota de voz | La transcribe (con `OPENAI_API_KEY`) y contesta normal |
| No agenda y deja de contestar | A las 2 h: «¿Sigues interesada en recibir tu regalo premium para tu cocina, gratis?» + el paso donde se quedó; a las 24 h y a los 3 días, los de siempre. Solo de 10:00 a 19:00 de su hora; para si dice que no |
| Tú tomas un chat | Te manda un resumen de la conversación |
| El servidor estuvo apagado | Contesta lo que llegó en las últimas 24 h, pidiendo disculpas por la demora |

Cuando vinculas el número, todos los chats que ya existían quedan marcados como “ignorados”, así el bot nunca les contesta a tus clientes actuales.

---

## Paso 1 — Subir el código a GitHub
1. En github.com (Safari) → **+** → **New repository** → nombre `agente-citas-whatsapp` → **Private** → Create.
2. Descomprime el zip en la app Archivos.
3. En el repo: **Add file → Upload files** → selecciona **todos** los archivos del zip → Commit.

## Paso 2 — Clave de la IA
En console.anthropic.com → **API Keys** → **Create Key**. Cópiala; la usarás en el paso 3.

## Paso 3 — Servidor en Railway
1. Entra a railway.com con tu cuenta de GitHub y activa el plan Hobby.
2. **New Project → Deploy from GitHub repo** → elige `agente-citas-whatsapp`.
3. **Volumen (importante: ahí se guarda la sesión de WhatsApp y las citas):** en el proyecto toca **Create → Volume**, conéctalo al servicio y pon como ruta de montaje (*mount path*) `/data`.
   **Arranque:** el repo trae `railway.json` con `node index.js` (decisión de Tomas, 2026-12-20), en lugar de `npm start`. Con npm 10, `npm start` sale con 143 cuando Railway lo apaga en cada redespliegue, y no le pasa la señal al bot: Railway lo marcaba «Deployment crashed». Con node directo, el bot guarda su estado y sale con 0.
4. En el servicio → **Variables** → agrega:

| Variable | Valor |
|---|---|
| `ANTHROPIC_API_KEY` | la clave del paso 2 |
| `NUMERO_WHATSAPP` | el número que vas a vincular, con 1 adelante y sin signos. Ej: `16823811576` |
| `PANEL_CLAVE` | una clave para entrar al panel |
| `DATA_DIR` | `/data` |
| `NUMERO_AVISOS` | *(opcional)* número donde quieres los avisos. Vacío = te llegan al chat “Tú” (mensaje a ti mismo) |
| `CALENDARIO_URL` | *(paso 5)* URL del Apps Script |
| `CALENDARIO_CLAVE` | *(paso 5)* la clave que pongas en el Apps Script |
| `MODELO_IA` | *(opcional)* modelo para precio, objeciones, citas y todo lo dudoso. Por defecto `claude-sonnet-5-5` |
| `MODELO_IA_SIMPLE` | *(opcional)* modelo para saludos y respuestas simples. Por defecto `claude-haiku-5-5` (Haiku 5.5) |
| `ENRUTAR_MODELOS` | *(opcional)* `off` para que todo lo conteste `MODELO_IA`, como antes. Por defecto encendido |
| `ESCRITURA_HUMANA` | *(opcional)* `off` quita las pausas de «escribiendo…» (el indicador se sigue mandando). Por defecto encendido |
| `RULETA_URL` | *(opcional)* URL base **https** de la ruleta de regalos (también puede ir como `"ruletaUrl"` en los ajustes; la variable manda). El enlace de cada cliente es `<URL>/?c=CODIGO`. Vacía o inválida = Sofía no manda enlace (ver «Regalo: ruleta o premio sorpresa») |
| `ESCRITURA_BASE_MS` / `ESCRITURA_MS_POR_CARACTER` | *(opcional)* pausa = base + caracteres × ms. Por defecto `1000` y `40` |
| `ESCRITURA_MIN_MS` / `ESCRITURA_MAX_MS` | *(opcional)* límites de esa pausa. Por defecto `1500` y `8000` |
| `ESCRITURA_VARIACION` | *(opcional)* variación al azar (0,2 = ±20 %). Por defecto `0.2` |
| `ESCRITURA_MICROPAUSA_MIN_MS` / `ESCRITURA_MICROPAUSA_MAX_MS` | *(opcional)* instante sin «escribiendo» entre un mensaje y el siguiente. Por defecto `600` y `1400` |
| `ESCRITURA_REFRESCO_MS` | *(opcional)* cada cuánto se renueva «escribiendo» en pausas largas. Por defecto `8000` |
| `CALENDARIO_URL` y `CALENDARIO_CLAVE` | el puente con Google Calendar (`Code.gs`): crea cada cita en tu calendario, con Angy invitada y su enlace único de Meet |
| `ROYAL_SALES_URL` | dirección de Royal Sales IA (por ejemplo `https://royal-sales-ia.vercel.app`) |
| `CRM_CLAVE_IMPACT` | clave de integración del workspace **Impact Enterprises** (Texas y clientes de otros estados) |
| `CRM_CLAVE_APC` | clave de integración del workspace **APC Millenium** (Georgia) |
| `OPENAI_API_KEY` | *(opcional)* para que Sofía entienda las notas de voz (ver abajo) |
| `MEET_LINK` | *(opcional)* enlace fijo de Meet de respaldo, solo si no usas el calendario |

5. **Settings → Networking → Generate Domain**. Esa dirección es tu **panel**. Guárdala en tu pantalla de inicio.

## Paso 4 — Vincular WhatsApp
1. Abre el panel, entra con tu `PANEL_CLAVE`.
2. Vas a ver un **código de 8 letras**.
3. En WhatsApp Business: **Ajustes → Dispositivos vinculados → Vincular un dispositivo → “Vincular con el número de teléfono”** y escribe el código.
4. El panel cambia a **● Conectado**. Tu teléfono sigue funcionando normal.

> Recomendación: prueba primero con un número secundario. Escríbele desde otro teléfono la frase de tu anuncio y revisa cómo contesta.

## Paso 5 — Conectar tu Google Calendar (citas + enlaces de Meet)
Con esto cada cita se crea en tu calendario (con Angy invitada) y las de Meet llevan su propio enlace.

1. En el iPad, abre script.google.com en Safari.
2. **Nuevo proyecto** → borra lo que hay → pega el contenido de `Code.gs`.
3. Cambia `CAMBIA-ESTA-CLAVE` por una clave tuya → guardar.
4. A la izquierda, en **Servicios**, toca **+** → elige **Google Calendar API** → **Agregar**. Esto es lo que crea los enlaces de Meet.
5. **Implementar → Nueva implementación → ⚙️ Aplicación web**
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**
6. Autoriza (si sale “Google no verificó esta app”: **Configuración avanzada → Ir a…**). Es tu propio script.
7. Copia la URL que termina en `/exec` → en Railway: `CALENDARIO_URL` = esa URL y `CALENDARIO_CLAVE` = tu clave.
8. Prueba: abre la URL en Safari; debe decir “Puente de Royal Cita IA funcionando”.

## Paso 6 — Ajustar a tu gusto (desde GitHub)
Cada vez que guardas un cambio en GitHub, Railway se actualiza solo en un minuto **sin perder la vinculación**.

- **`negocio.md`**: cómo habla el bot, qué ofrece, zonas, reglas. Revisa las líneas marcadas **[EDITAR]** (regalo/promoción, zonas, si pides que esté la pareja).
- **`ajustes.json`**:
  - `frasesClave`: pon aquí el **mensaje prellenado de tu anuncio**.
  - `horarios`: horas que puede ofrecer cada día.
  - `duracionCitaMinutos`, `margenTrasladoMinutos`, `anticipacionMinimaHoras`.
  - `calendario.invitados`: correos que quieres invitados en cada cita.
  - `modoRespuesta`: `campanas` (recomendado), `nuevos` o `todos`.

---

## Reglas de agenda (ajustes.json)
- **Horario:** de lunes a sábado, cualquier hora de 10:00 a. m. a 8:00 p. m. (la última empieza a las 8); domingo de 2:00 a 5:00 p. m. Siempre en la hora local de cada zona.
- **Máximo 2 citas en el mismo lapso** por persona que atiende (Tomás y Carlos llevan su propio conteo; las de Meet cuentan para Tomás). No se bloquea por otros eventos del calendario.
- **Que las citas no choquen (regla de Tomas, 2026-12-21; todos los workspaces).** Primera opción: los horarios que Sofía propone (sugerencias y huecos libres de `consultar_disponibilidad`) nunca se cruzan con otra cita agendada del mismo territorio (misma zona o misma persona que atiende; en Meet, la misma persona). Si el cliente pide una hora que choca, la herramienta responde `choque` con las alternativas libres más cercanas y Sofía se las ofrece sin decirle que hay otra cita. Última opción: solo si el cliente dice que solo puede a esa hora, la agenda encima con `permitir_choque: true`, y solo para esa misma hora ya consultada. La cita queda marcada `conChoque` y el tope de arriba sigue mandando (con 2, como mucho dos a la vez). Logs: `[CHOQUE] … se ofrecen N alternativas libres` y `[CHOQUE] … cita=… agendada a la misma hora que otra cita de la zona`. **Ojo:** Sofía solo ve las citas guardadas en la memoria de su propio servicio de Railway; no ve las citas creadas a mano en Royal Sales IA o en Google Calendar, ni las de otro servicio.
- **Meet** lo atiende Tomás dentro de su horario de Texas (a un cliente de Georgia se le ofrece de 11:00 a. m. a 9:00 p. m. de su hora).
- **Zonas:** Texas (todo el estado, atiende Tomás, workspace Impact Enterprises) y Georgia (todo el estado, atiende Carlos Aguirre, avisos al grupo de WhatsApp "APC Millenium", workspace APC Millenium). Se detectan por la palabra "Texas" o "Georgia" en el título del anuncio. Fuera de esas zonas, la cita es por Meet.
- **Calendario:** cada cita va a tu Google Calendar con el título por estado (`TEXAS · Presencial · Nombre`, `GEORGIA · Meet · Nombre`), en azul Pavo real y con Angy invitada.
- **Recordatorio:** Sofía le escribe al cliente a las 12:00 del día anterior (hora del cliente) para confirmar. Te avisa si confirma, si no contesta en 5 horas, o si cancela o quiere cambiar. Si la cita se agenda después de ese mediodía (por ejemplo, el domingo en la tarde para el lunes), no hay recordatorio, y Sofía no lo promete. Al agendar, la herramienta le dice el momento exacto («hoy a las 12:00 p. m.», «mañana lunes 21 de diciembre…»).
- **Fecha real en cada mensaje (`fechas.js`):** cada vez que Sofía contesta, la fecha se calcula en ese momento en la zona del prospecto. Georgia usa America/New_York y Texas, America/Chicago. Sin ubicación todavía, usa la zona de su workspace: APC = Georgia. Le llega explícita: «Hoy es domingo, 20 de diciembre de 2026 … Mañana es lunes 21 de diciembre», con un aviso si la conversación empezó otro día. Antes de enviar, sus días y horas se revisan contra el calendario real y contra este horario:
  - «lunes 22» cuando el 22 es martes;
  - «mañana domingo» cuando mañana es lunes;
  - «el domingo» siendo hoy domingo;
  - «el domingo a las 11 a. m.» cuando el domingo es de 2 a 5.

  Si algo no cuadra, se le pide una corrección (una sola vez). En el log queda `[FECHA] … tipos=… corregido=si|no`, sin datos del cliente. Origen: el 2026-12-20 escribió «El domingo te escribo para confirmar» siendo domingo.

## Varios estados (zonas) y CRM por estado
En `ajustes.json` → `"zonas"` defines cada estado o región:
- `ciudades` y `estados` que cubre (la IA entiende también las ciudades de alrededor).
- `palabrasAnuncio`: palabras que el bot busca en el texto visible del anuncio y en el mensaje prellenado (por ejemplo "Florida" o un código como "(FL)"). El nombre interno de la campaña en el Administrador de anuncios NO llega por WhatsApp, así que la palabra debe estar en el título o texto del anuncio, o en el mensaje prellenado.
- `zonaHoraria`: para que los horarios salgan en la hora local del cliente.
- `atiende` y `avisarA`: quién va a la cita y su WhatsApp. Esa persona recibe los avisos de su zona; tú recibes todos (salvo con `"avisosPersonales": false`, como en Impact y APC).
- `crmClaveVariable`: el nombre de la variable de Railway con la clave de integración de la cuenta de Royal Sales IA de esa zona.

Cómo funciona:
1. Alguien escribe desde un anuncio → te llega **📣 Nuevo prospecto** con el nombre del anuncio y la zona (si el anuncio la delata).
2. El bot pregunta la ciudad y la confirma → te llega **🧭 dijo dónde vive** con su ciudad, estado y zona. Si está fuera de tus zonas, no agenda y te avisa.
3. El prospecto entra al **CRM de su zona** (Royal Sales IA → Leads), con el anuncio de donde vino.
4. Al agendar, la cita se guarda en la hora local, te avisa a ti y a quien atiende, y se actualiza en el CRM.

Variables de Railway para el CRM:
| Variable | Valor |
|---|---|
| `ROYAL_SALES_URL` | la dirección de tu Royal Sales IA, por ejemplo `https://royal-sales-ia.vercel.app` |
| `CRM_CLAVE_TX_CENTRAL`, `CRM_CLAVE_DFW`, … | la clave de integración de cada cuenta (en Royal Sales IA: Integraciones → Sitio web). Un nombre por zona, el que pusiste en `crmClaveVariable` |
| `CRM_CLAVE` | *(opcional)* clave única si todo va a una sola cuenta |

## Notas de voz (OpenAI)
1. En Safari entra a **platform.openai.com** e inicia sesión (o crea la cuenta).
2. Menú → **Billing** → agrega una tarjeta y carga $5 (alcanza para muchísimos audios: cuesta menos de 1 centavo por minuto).
3. Menú → **API keys** → **Create new secret key** → nombre `Royal Cita` → copia la clave (empieza con `sk-`).
4. En Railway → tu servicio → **Variables** → **New Variable**: `OPENAI_API_KEY` = la clave. Railway se reinicia solo.
Sin esta clave, Sofía sigue funcionando; si un audio es necesario para seguir, te pasa el chat.

## Promociones por anuncio (`ofertas` en ajustes.json)
Cada promoción tiene sus palabras (las que trae el anuncio o el mensaje prellenado), la zona donde se usa por defecto, los estados donde vale, el enlace y lo que Sofía debe saber. Ya viene **El Sombrero Encantado** para Georgia. El botón «Reclamar premio» del juego debe abrir WhatsApp con un texto así: `🎁 Gané: Chocolatera · Código SE-4F7K` — Sofía guarda el regalo, lo pasa al CRM y vigila que cada código se use una sola vez.

## Seguimiento al que deja de contestar

> **Chats sin respuesta tras un reinicio:** si el servicio se reinicia (un despliegue) entre el mensaje del cliente y la respuesta de Sofía, la revisión periódica (la primera, 1 min después de conectar WhatsApp; luego cada 5 min) detecta que el último mensaje es del cliente y que no hay respuesta en camino, y Sofía contesta. Cada mensaje se recupera una sola vez; no aplica a chats pausados, tomados por una persona, con el bot apagado ni a mensajes de más de `edadMaximaMensajeHoras`.
Si el prospecto deja de contestar a mitad del flujo (Sofía fue la última en escribir), recibe hasta **tres seguimientos**. Se cuentan desde su último mensaje y solo salen entre las **10:00 y las 19:00 de su hora** (`seguimiento` en los ajustes de Impact y APC: `"horas": [2, 24, 72]`). Si una marca cae fuera de ese horario, sale al abrir la ventana siguiente, a las 10:00.

1. **A las 2 h: un solo mensaje fijo, en su idioma.** No lo escribe la IA. Empieza con «¿Sigues interesada en recibir tu regalo premium para tu cocina, gratis?» (en inglés, «Are you still interested in receiving your premium gift for your kitchen, for free?»). Sigue con la invitación al paso exacto donde se quedó:
   - **nombre:** le pide su nombre;
   - **elección:** ruleta o premio sorpresa;
   - **ruleta:** que gire su ruleta y vuelva con su premio, con su enlace completo al final, o con la foto del enlace justo después si aún no se lo había mandado;
   - **ubicación:** su ciudad y código postal;
   - **cita:** «Tu PREMIO te espera 🎁 ¿Qué día y hora te quedan mejor para agendar tu cita?».

   No reinicia el flujo ni vuelve a pedir datos que ya dio, y respeta la compuerta de la cita.
2. **A las 24 h:** el de siempre, que escribe la IA retomando donde quedaron.
3. **A las 72 h:** el último, de la IA («cuando quieras, aquí estoy»).

Cada marca se envía una sola vez (`seguimiento.h` guarda la última enviada). Si varias marcas ya vencieron (por ejemplo, el servicio estuvo apagado), sale una sola. Si contesta, la cuenta vuelve a empezar desde su nuevo mensaje. No hay seguimiento si ya tiene una cita (o la canceló), si dijo que no le interesa o si lo atiende una persona. En los logs queda `[SEGUIMIENTO] <chat abreviado> n=<n> marca=<h>h …`.

## Avisos al grupo de WhatsApp: solo con la cita completa
Decisión de Tomas del 2026-12-20. **La cita** se agenda (Calendar y Royal Sales IA) en cuanto Sofía tiene dirección completa y fecha y hora, sin esperar a la pareja. **El aviso al grupo** del workspace (`avisarGrupo` de la zona) espera la información completa. La única condición vive en `faltaParaAvisoGrupo()` (`manejador.js`). La cita tiene que ser **presencial y agendada**, con:
- nombre;
- teléfono;
- ciudad o código postal;
- dirección completa;
- fecha y hora.

**El regalo no frena el aviso** (decisión de Tomas, 2026-12-21 13:05 CT, todos los workspaces): si agendó sin elegir regalo, el aviso sale igual con «🎁 Su regalo: no eligió»; si eligió la ruleta y todavía no la gira, con «🎁 Su regalo: eligió la ruleta (todavía no la gira)». Tampoco se bloquea la agenda por falta de regalo. Origen: el 2026-12-21 una cita completa de Georgia, sin regalo elegido, no llegó al grupo.

**Formato (Tomas, 2026-12-20), igual en Impact y APC:** corto, una línea por dato, nada repetido:
```
🗓️ *Nueva cita agendada*            (o 🔄 *Cita actualizada*)
👤 nombre del cliente
📅 día y hora del cliente (y la hora del grupo, si es de otra zona)
📱 teléfono
📍 dirección completa (con ciudad y ZIP si la dirección no los trae)
🎁 regalo con su código, una vez (o «🎁 Su regalo: no eligió»)
👫/📝 un detalle, solo si lo hay (si la pareja estará o no; si no, la nota de la cita)
```
Sin zona, sin «atiende el distribuidor», sin el texto del anuncio y sin bloques de campaña. Los avisos que ya salieron con el formato anterior no se reenvían por el cambio (`avisoGrupoFormato`).

La respuesta de la pareja no frena el aviso. Si el premio de la ruleta llega después de agendar, sale el aviso actualizado (abajo).
- **Datos que llegan después** (la respuesta de la pareja, el premio de la ruleta, otro dato): se reenvía al grupo «🔄 *Cita actualizada*» con la misma plantilla corta. El registro de Royal Sales IA se edita con el mismo `externalId`, sin duplicar el prospecto. La cita tampoco se vuelve a crear: el evento `appointment_scheduled` sale una sola vez.
- **Cómo sabe que hay datos nuevos:** se guarda el texto del aviso en `avisoGrupoTexto` y se compara después de cada respuesta. Si no hay nada nuevo, no se reenvía.
- **La respuesta de la pareja** queda en el aviso («👫 Su pareja sí estará / no estará en la cita») y en la ficha (`pareja_en_cita`). «No contestó» solo va a la ficha: no es un dato nuevo y no reenvía el aviso.
- **En el flujo de Sofía**, la pregunta de la pareja va **después** de agendar (paso 7) y nunca frena la cita.
- Si la cita se agenda sin dirección, no va al grupo hasta tenerla. Si se cambia de fecha, la cita nueva vuelve a pasar por la misma condición.
- Prospecto nuevo, nombre, ubicación, elección de regalo, enlace de la ruleta, premio, confirmación, cancelación, recordatorios, «pasar a una persona» y límite de mensajes: **nunca generan un aviso propio al grupo**. Si la cita ya se avisó, el premio o la pareja solo actualizan ese aviso.

### Avisos personales apagados (Impact y APC)
Con `"avisosPersonales": false` (en `ajustes.qa.json` y `ajustes.apc.json`), Sofía **no manda ningún aviso personal por WhatsApp**: ni a Tomás (`NUMERO_AVISOS` o «Mis notas»), ni a los números `avisarA` de las zonas, que además quedaron vacíos. No sale ningún aviso de prospecto nuevo, nombre, ubicación, elección de regalo, premio, cita incompleta, confirmación, cancelación, recordatorio, «no le interesa», límite de mensajes, resumen al tomar un chat ni errores (salvo la excepción de abajo). Tampoco el aviso de «no encontré el grupo»: ese queda en el log.
- El prospecto y su avance quedan en **Royal Sales IA**, y los chats en la app del panel.
- El aviso al grupo con la cita completa sigue saliendo, enviado solo al grupo (`sinDueno`).
- **Única excepción personal: «pide hablar con una persona».** Cuando Sofía usa `pasar_a_humano`, Tomás recibe en su WhatsApp personal (`NUMERO_AVISOS` o «Mis notas»; no los números de zona ni el grupo) un aviso con:
  - el nombre del prospecto;
  - su teléfono;
  - el motivo y un resumen corto;
  - la zona y su regalo;
  - «entra tú a la conversación».

  Sofía se detiene en ese chat (queda «humano»). El límite de mensajes también deja el chat en «humano», pero no avisa: no es que el prospecto haya pedido una persona.
- En el log queda `[AVISO-PERSONAL] apagado (N caracteres)`, sin datos del cliente.

Sin la clave (`ajustes.json` del servicio de `main`), todo sigue como antes.
- Las citas por Google Meet le llegan solo a Tomás.

## Royal Sales IA (CRM)
**Registro progresivo:** todo prospecto nuevo entra a Royal Sales IA (el workspace de su chat) **desde el primer mensaje**, con lo que haya (su teléfono y el anuncio), aunque todavía no se sepa su nombre ni su ciudad. Después se va **editando ese mismo registro** (siempre `externalId = wa:<chat>` y el `prospectId` que devolvió Royal Sales IA, nunca un alta nueva): nombre (herramienta `guardar_nombre`), ciudad, estado y código postal, elección de regalo, premio y código de la ruleta, etapa y datos de la cita. Nunca hay dos altas del mismo chat en camino a la vez.

El prospecto se mantiene al día solo: etapa de Sofía, regalo, cita agendada, reprogramada, confirmada o cancelada (la cita aparece en la agenda de Royal Sales IA) y "no interesado". Si Royal Sales IA no responde, el bot reintenta durante un día y, si aun así falla, te avisa. *Demostración realizada* y *venta* las marcas tú en Royal Sales IA. Para los estados, Royal Sales IA necesita la ruta nueva `/api/website/leads/status` (viene en los zips de Royal Sales IA).

## La app
Tu panel es una app: ábrela en Safari, toca **Compartir → Agregar a pantalla de inicio** y queda con su ícono, a pantalla completa.
- **Hoy**: quién te está esperando ("te toca a ti"), los números de la semana y las próximas citas.
- **Chats**: todas las conversaciones del bot, con filtros (Te toca, Bot, En pausa). Dentro de cada chat puedes **escribirle tú al cliente**; al hacerlo, el bot se pausa en ese chat.
- **Citas**: las citas agendadas, con botones para WhatsApp y Cómo llegar.
- **Ajustes**: encender o apagar el bot, estado de WhatsApp (y el código de vinculación cuando haga falta) y cerrar sesión.
Se actualiza sola cada pocos segundos mientras la tienes abierta.

## Cuidados con WhatsApp
Baileys no es la API oficial; WhatsApp puede bloquear números que usan automatización. Este bot está hecho para bajar ese riesgo: **solo contesta a quien te escribe primero**, simula que está escribiendo, espera entre mensajes, no manda mensajes masivos y tiene un límite diario por chat. Aun así, no lo uses para enviar promociones en masa.

## Qué modelo contesta cada mensaje
Antes de cada respuesta, `ruta.js` mira **solo ese chat** (los mensajes sin contestar, lo último que dijo el bot y si hay cita por confirmar) y elige el modelo con reglas fijas en español e inglés, sin gastar una llamada extra a la IA:

| Mensaje del cliente | Modelo |
|---|---|
| Saludo, agradecimiento, despedida, emoji o sticker, confirmación corta («ok», «sí») sin negociación abierta, pregunta directa («¿quién eres?», «¿de qué empresa son?») | Haiku (`MODELO_IA_SIMPLE`) |
| Precio o costo, objeciones («lo pienso», «no tengo tiempo»), agendar, días u horas, disponibilidad, reagendar, cancelar, quejas, ciudad o código postal, números, regalo o código, pedir un asesor | Sonnet (`MODELO_IA`) |
| Mensaje corto («sí», «a las 5», «gracias») cuando el bot acaba de proponer horarios, pedir ciudad o hablar de la cita; cita con recordatorio por confirmar | Sonnet |
| Mensaje largo, 3+ mensajes seguidos, foto/video/documento, audio que no se pudo transcribir, cualquier cosa que no encaje | Sonnet (ante la duda, Sonnet) |

Haiku recibe las mismas instrucciones y herramientas del workspace del chat, pero no ejecuta ninguna: si quiere usar una (ubicación, horarios, cita…), si falla o no termina con un texto, se descarta su intento sin enviar nada y contesta Sonnet. Los seguimientos y el resumen para Tomás siguen con Sonnet. Las notas de voz se transcriben igual que siempre (OpenAI) y el texto transcrito pasa por las mismas reglas. En los logs queda una línea `[RUTA-IA]` con el chat abreviado, el modelo y el motivo (nunca el texto del cliente).

## Regalo: ruleta o premio sorpresa
En **todas las campañas**, cuando llega un prospecto nuevo, Sofía le pregunta (en cuanto sabe su nombre) cómo quiere su regalo: **girar la ruleta** o un **premio sorpresa que se le lleva a su casa**. Los dos se entregan en la visita en su casa, sin compromiso (nunca «compres o no»: ver `compromiso.js`). Si la respuesta es ambigua, vuelve a preguntar una sola vez; si sigue sin elegir, lo anota como «No eligió» y sigue con la cita. Si el anuncio tiene su propia promoción con enlace (por ejemplo, El Sombrero Encantado), no hace esta pregunta.

- **Siempre se pregunta**, también a quien llega del anuncio de la ruleta o de Santa diciendo «quiero participar en la ruleta»: la elección solo se guarda después de la pregunta, y el enlace sale solo si elige ruleta.
- **Compuerta de la cita:** Sofía no pide ciudad ni código postal ni ofrece la cita hasta que el prospecto haya girado la ruleta (vuelve con su premio) o elegido el premio sorpresa. Las herramientas de cita (`acepto_demostracion`, `consultar_disponibilidad`, `agendar_cita`) se niegan mientras tanto. Si eligió ruleta pero no hay URL válida, no se traba.
- **Ruleta:** cada cliente tiene un código de 6 caracteres que sale de su número (sin 0/O ni 1/I/L, siempre el mismo) y su enlace `<RULETA_URL>/?c=CODIGO` sale en una burbuja aparte, como **mensaje de imagen** con la foto del regalo (`assets/og-regalo.png`, la misma `og-regalo.png` de la ruleta) y el enlace completo al pie, que WhatsApp vuelve clicable. Si la foto no se puede mandar, sale el texto con el enlace. La URL base está en un solo lugar: la variable `RULETA_URL` o `"ruletaUrl"` en los ajustes. En Impact (`ajustes.qa.json`) y APC (`ajustes.apc.json`) es `https://ruleta-cocina.vercel.app` (repo `Florestomas323/ruleta-cocina`). Sin una URL https válida, Sofía no manda ni inventa ningún enlace: anota la elección, le dice al cliente que se lo envía en cuanto esté listo, sigue con la cita y te avisa una vez por cliente, con su código. Quien eligió la ruleta y quedó esperando recibe su enlace solo, en la siguiente respuesta de Sofía (o con su seguimiento, si no vuelve a escribir), aunque la IA no use la herramienta.
- **Regreso de la ruleta:** el mensaje «Hola, participé en la ruleta y gané: PREMIO (código CODIGO). Quiero agendar mi cita para recibir mi regalo.» (o en inglés, «Hi, I played the roulette and won: PRIZE (code CODE). I want to schedule my appointment to receive my gift.») se reconoce en cualquier campaña, con o sin la segunda frase, punto final, saltos de línea o espacios extra. Sofía lo celebra en una frase y en ese mismo mensaje va directo a la cita en su casa (ciudad y código postal si faltan; si no, dos horarios concretos), sin volver a preguntar ruleta o sorpresa ni mandar otro enlace; si ya tiene cita, le recuerda que el premio se lo llevan en esa cita. Se guardan el premio y el código, se avisa a Tomás (no al grupo) y se mandan a Royal Sales IA (`premio_ruleta`, `codigo_premio_ruleta`, `gift`). Si el código no es el de ese número, o ya lo usó otro número, el aviso lo marca para revisarlo y Sofía no confirma el premio.
- **Dónde se ve la elección:** en el aviso a Tomás cuando elige, en el aviso de la cita completa al grupo, en el de «pasar a una persona», en la ficha de Royal Sales IA (`eleccion_regalo`, `codigo_ruleta`), en el evento de Calendar y en la app.
- **Nunca nombra la compra:** el regalo (ruleta o premio sorpresa) se entrega en la visita, junto con información de salud y el catálogo nuevo, **sin compromiso** («no obligation»). Frases como «compres o no», «compre o no compre», «aunque no compres» o «buy or not» están prohibidas en las instrucciones (`negocio.md`, regla «Nunca nombres la compra») y además `compromiso.js` las cambia por «sin compromiso» en cada texto que sale al prospecto (último recurso, dentro de `limpiar` en `manejador.js`). Antes de enviar, `revisarPasoYCompra` (agente.js) las marca para que la IA corrija su mensaje.
- **Después del premio, siempre la cita en el mismo mensaje:** si el prospecto tiene su regalo (o eligió el premio sorpresa) y aún no tiene cita, el mensaje de Sofía **termina con la pregunta del siguiente paso**, en este orden (Tomas): felicitación breve → **dirección completa de una vez** (calle y número, ciudad y código postal; si ya dio ciudad/ZIP, solo calle y número) → con la dirección, dos horarios concretos (lunes a sábado 10:00–20:00, domingo 14:00–17:00, al menos 3 h de anticipación, máximo 7 días) → `agendar_cita` con esa dirección, sin volver a pedirla. La dirección se guarda en el chat con `guardar_ubicacion` (`direccion`) y, mientras falte la calle y el número, `consultar_disponibilidad` presencial no da horarios a quien ya tiene su regalo. Si ya pidió agendar, no le pregunta si quiere agendar; si ya lo felicitó, no lo vuelve a felicitar. Si la IA se queda solo celebrando, se le pide una vuelta más (log `[SIGUIENTE-PASO]`). Siguen los 4 intentos, sin precios, en su idioma y con «escribiendo».
- **Chats que se quedaron trabados (una sola vez):** la revisión periódica (1 min después de conectar WhatsApp; luego cada 5 min) busca chats de prospecto con regalo y sin cita en los que el cliente pidió agendar y, después de su último mensaje, Sofía solo contestó con un mensaje que nombraba la compra y sin ninguna pregunta, en las últimas `edadMaximaMensajeHoras`. A esos les manda una vez: «¡Felicidades por tu cuchillo! 🎉 Te lo llevamos a tu casa junto con información de salud y nuestro catálogo nuevo, sin compromiso. Para agendar la entrega de tu regalo, ¿me compartes tu dirección completa (calle y número, ciudad y código postal)?» (en inglés, igual). Si el chat ya tenía su dirección, en lugar de pedirla propone dos horarios de la disponibilidad real. Si el cliente ya escribió algo, ya se le hizo una pregunta, ya tiene cita o el chat lo tomó una persona, no se manda. Log `[RESCATE-PREMIO]`.
- **Dudas al agendar la visita** (`objeciones.js`, español e inglés): «¿tengo que comprar algo?», «¿cuánto dura la visita?» (unos 30 a 40 minutos), «¿puede estar mi esposo/a?», «no tengo tiempo», «¿por qué tienen que venir a mi casa?» y «¿es una venta?». Con regalo y sin cita, la respuesta tipo entra al contexto de Sofía: una o dos frases, «sin compromiso» cuando aplica, y vuelve a la cita.

## Cómo «escribe» Sofía
Antes de **cada** mensaje al cliente (respuesta, cada burbuja, enlace de la promoción, recordatorio y seguimientos), Sofía muestra «escribiendo…», espera según el largo del texto y lo envía. Entre un mensaje y el siguiente, el indicador se apaga un instante y vuelve a aparecer:

`escribiendo → pausa → mensaje 1 → (se apaga 0,6–1,4 s) → escribiendo → pausa → mensaje 2`

**Cuánto escribe:** como una persona en el teléfono, ≈ 40 palabras por minuto: «escribiendo» de cada mensaje = **palabras × 1,5 s** (10 palabras ≈ 15 s, 20 ≈ 30 s; un enlace cuenta como una palabra; tope 90 s). Un mensaje que sigue a otro del mismo turno (saludo → pregunta → foto con el enlace…) escribe **al menos 10 s**: si la fórmula da más, manda la fórmula. Antes del primer mensaje sigue la espera de 10 s (`esperaAntesDeResponderSegundos`) para que el cliente termine de escribir. Se ajusta en los ajustes: `segundosPorPalabraEscribiendo` (1,5), `pausaEntreMensajesSegundos` (10) y `escribiendoMaximoSegundos` (90). Con `segundosPorPalabraEscribiendo: 0` vuelve la fórmula anterior (`1000 ms + 40 ms por carácter`, ±20 %, entre 1,5 s y 8 s; variables `ESCRITURA_*`). En la primera burbuja se descuenta el tiempo que ya estuvo «escribiendo» mientras la IA pensaba. Si mandar «escribiendo» falla, el mensaje sale igual. Cada chat espera por su cuenta: los demás chats no se frenan. Si el cliente escribe algo nuevo mientras Sofía escribe la siguiente burbuja (o Tomás toma el chat), las burbujas que faltan no se mandan y lo nuevo se contesta en la siguiente respuesta. Los avisos a ti y a los grupos salen sin pausa. Se apaga por workspace con `"simularEscritura": false` en los ajustes, o en todo el servicio con `ESCRITURA_HUMANA=off`.

## Costos aproximados
- Railway Hobby: unos $5 al mes.
- IA: unos centavos por conversación con pocos prospectos al día.
- Apps Script: gratis.

## Archivos
| Archivo | Para qué |
|---|---|
| `negocio.md` | Instrucciones del asistente (lo que más vas a editar) |
| `estilo.md` | Habilidad de trato humano: cómo conversa (empatía, tono, ritmo, honestidad) |
| `ajustes.json` | Horarios y reglas |
| `index.js` | Arranque |
| `whatsapp.js` | Conexión con WhatsApp (Baileys) |
| `manejador.js` | A quién contestar, pausas, avisos |
| `agente.js` | Conversación con la IA y sus herramientas |
| `calendario.js` | Horarios libres y creación de citas |
| `fechas.js` | Fecha real del prospecto en cada mensaje («Hoy es …») y revisión de días y horas antes de enviar |
| `railway.json` | Arranque en Railway: `node index.js` (apagado limpio en cada redespliegue) |
| `almacen.js` | Guarda chats y citas en `/data` |
| `zonas.js` | Zonas por estado: detección por anuncio y ciudad |
| `crm.js` | Mantiene al día el CRM de cada zona (con reintentos) |
| `audio.js` | Transcribe las notas de voz (OpenAI) |
| `escritura.js` | «Escribiendo…» y pausas antes de cada mensaje al cliente |
| `compromiso.js` | Nunca nombrar la compra: detecta «compres o no», «buy or not»… y lo cambia por «sin compromiso» / «no obligation» |
| `objeciones.js` | Dudas y objeciones típicas, con su respuesta tipo en español e inglés |
| `ruleta.js` | Regalo de bienvenida: código personal, URL de la ruleta y lectura del mensaje con el que el cliente vuelve |
| `ruta.js` | Elige el modelo de cada respuesta (Haiku o Sonnet) con reglas fijas, sin llamar a la IA |
| `panel.js` | Servidor de la app y sus datos |
| `app.html` | La app (pantallas Hoy, Chats, Citas, Ajustes) |
| `icono.js` | Ícono de la app |
| `Code.gs` | Se pega en Google Apps Script, **no** hace falta subirlo a GitHub |

## Aislamiento por empresa (workspace) — rama `dev/aislamiento-multitenant`

> Estado: **solo QA** con Royal QA Alpha y Royal QA Beta. Veredicto comercial: NO-GO hasta pasar la matriz de pruebas en Railway QA.

- Cada chat queda atado a **un workspace** al nacer (`workspaceId`), y ese dato **no cambia nunca**: ni la ciudad del cliente, ni lo que escribe, ni la IA lo mueven. Si vive en territorio de otra empresa, Sofía ofrece Meet y te avisa para que decidas a mano.
- De dónde sale el workspace: `anunciosPorWorkspace` (id del anuncio) → `cuentasMeta` (la cuenta publicitaria del anuncio) → `palabrasAnuncio` de una zona, **solo en el texto del anuncio** → `workspacePorDefecto`.
- **Por cuenta publicitaria** (regla de Tomas, 2026-12-20): todo anuncio de la cuenta de APC (1409761664583389) va al workspace APC y todo anuncio de la cuenta de Impact (1020906603220091) va a Impact, atienda el número que atienda. WhatsApp solo manda el id del anuncio (no la cuenta), así que `anunciosPorWorkspace` lista todos los anuncios de las dos cuentas, y para uno nuevo que aún no esté en la lista decide `cuentasMeta` por los últimos dígitos del id (en Meta, todos los de APC terminan en 0757 y todos los de Impact en 0578). Al crear anuncios nuevos, agrégalos a la lista.
- **Corrección al arrancar**: un chat que vino de un anuncio de la otra cuenta y cuyo workspace solo salió por defecto o por palabras pasa una vez a su workspace (`workspaceFuente` = `correccion:*`, con `workspaceAnterior` y auditoría `workspace_corregido`) y se registra ahí con sus mismos datos (anuncio, etapa, código de ruleta). Al registro de la cuenta anterior no se le manda nada más: hay que mandarlo a la papelera a mano en Royal Sales IA.
- **Sin clave general**: con zonas o varios workspaces, `CRM_CLAVE` se ignora. Si falta la clave de un workspace, el envío va a **Envíos fallidos** (Ajustes de la app) y te llega un aviso.
- **Clave nueva en Royal Sales IA:** si Royal rechaza la clave (401/403), el envío queda en Envíos fallidos con una huella de la clave (12 caracteres de su SHA-256, nunca la clave). Al arrancar, si la clave de ese workspace cambió (pusiste la nueva en Railway), esos envíos vuelven solos a la cola, en orden y con el mismo `Idempotency-Key`.
- Cada envío lleva `Idempotency-Key` y, si configuras `royalWorkspaceId`, `X-Expected-Workspace`: Royal Sales IA rechaza la clave si es de otra empresa.
- Panel: sesiones de 7 días (`PANEL_SESION_HORAS`, máx. 720), bloqueo tras 5 intentos fallidos, y usuarios por workspace con `PANEL_USUARIOS`.

**Servicio de QA:** la guía completa (variables, volumen propio, rama `dev/aislamiento-multitenant`, verificación en vivo) está en [`RAILWAY_QA.md`](RAILWAY_QA.md). Con `APP_ENV=qa` y `STRICT_TENANT_ROUTING=true` el bot se niega a arrancar si detecta configuración o números de producción.

Variables mínimas para el servicio de **QA** en Railway (nunca las de Impact ni APC):

| Variable | Valor |
|---|---|
| `APP_ENV` | `qa` |
| `STRICT_TENANT_ROUTING` | `true` |
| `AJUSTES_ARCHIVO` | `ajustes.qa.json` |
| `CRM_CLAVE_QA_ALPHA` / `CRM_CLAVE_QA_BETA` | clave de integración de cada workspace QA |
| `PANEL_USUARIOS` | `[{"usuario":"alpha","claveVariable":"PANEL_CLAVE_ALPHA","workspaces":["qa-alpha"]}]` |
| `PANEL_CLAVE_ALPHA` | clave (12+ caracteres) del usuario `alpha` |

En `ajustes.qa.json` reemplaza `REEMPLAZAR_ID_FIRESTORE_QA_*` por el id de cada workspace QA en Royal Sales IA.

Pruebas: `npm test` (sin red ni claves reales).

## API de servicio para Royal Sales IA (módulo Chatbot)

Servidor a servidor, con `X-Integration-Key` = clave de servicio del workspace (la clave **resuelve** el workspace; la petición nunca lo elige).

- `GET /api/servicio/estado | chats | chat?id= | citas | vinculacion`: lectura.
- `POST /api/servicio/accion` (JSON `{ "accion": "retomar" | "eliminar", "id": "<chat>", "actor": "<uid Royal>" }`):
  - **retomar**: solo chats `pausado` (una persona lo tomó) o `humano`. Vuelve a `prospecto` con su historial; si el último mensaje es del cliente, Sofía contesta ya, si no, espera al cliente.
  - **eliminar**: borra el chat del bot (no el prospecto de Royal Sales IA, ni citas, ni códigos de regalo usados). Se niega (409) si Sofía está contestando ese chat o si tiene una cita agendada por venir. Si la persona vuelve a escribir, entra como chat nuevo con las reglas normales de recepción.
  - Chat de otro workspace = 404. Cada acción queda en la auditoría como `royal:<uid>`.
