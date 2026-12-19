# Servicio Railway QA — Royal Cita IA (Fase 2)

> **Estado: configuración lista, servicio NO creado.** Nada de esto se ha desplegado.
> Solo Royal QA Alpha y Royal QA Beta. Nunca Impact Enterprises ni APC Millenium.
> El servicio de producción (rama `main` y su volumen) no se toca.

> **Actualización 2026-12-19 (autorizada por el dueño):** este servicio ya atiende clientes reales con el número del dueño. `qa-alpha` es **Impact Enterprises** (`IS206ZW8IcWZhKAy7vNS`, ya no el antiguo Royal QA Alpha `Dwnqr…`, cerrado) y se añadió **APC Millenium** (`apc`, solo anuncios de Georgia). Variables en Railway, como referencias (nunca pegar el valor):
> - `CRM_CLAVE_QA_IMPACT` = `${{Agente-ws-tomas-.CRM_CLAVE_IMPACT}}`
> - `CRM_CLAVE_QA_APC` = `${{royal-cita-ia-apc.CRM_CLAVE_APC}}`
> - `ROYAL_SALES_URL` = `https://app.royalsalesia.com`
> - **No borrar** `CRM_CLAVE_QA_ALPHA`: es la clave de servicio con la que la pantalla Chatbot de Royal (Impact) lee este servicio.
> **Número:** por decisión del dueño del 2026-12-10, QA usa su número +1 682-381-1576 (hoy no está en producción). El log de arranque lo avisa. Si producción vuelve a ese número, hay que volver a bloquearlo en `numerosProduccion` de `ajustes.qa.json`.

## Qué protege el propio código

Al arrancar, `index.js` revisa el entorno y **se apaga solo** (sin abrir WhatsApp ni el panel ni tocar el volumen) si:

| Situación | Resultado |
| --- | --- |
| `APP_ENV=qa` y los ajustes no dicen `"entorno": "qa"` | No arranca |
| `APP_ENV=qa` sin `STRICT_TENANT_ROUTING=true` | No arranca |
| `APP_ENV=qa` y existe `CRM_CLAVE` (clave general) | No arranca |
| `APP_ENV=qa` y `NUMERO_WHATSAPP` está en `numerosProduccion` de `ajustes.qa.json`, o está vacío | No arranca |
| `APP_ENV=qa` y `NUMERO_WHATSAPP` es el del dueño (`numeroDuenoAutorizadoQA`) | Arranca con aviso en el log |
| `APP_ENV=qa` y un workspace usa una variable de clave sin "QA" en el nombre (p. ej. `CRM_CLAVE_IMPACT`) | No arranca |
| `ROYAL_SALES_URL` sin `https://` en QA | No arranca |
| Servicio sin `APP_ENV=qa` cargando `ajustes.qa.json` | No arranca (evita QA dentro de producción) |
| `ROYAL_SALES_URL` apunta a producción, o hay `CALENDARIO_URL` | Arranca con aviso en el log |

Con `STRICT_TENANT_ROUTING=true`, un envío cuyo workspace no tiene `royalWorkspaceId` real (o sigue con `REEMPLAZAR_…`) no sale: va a **Envíos fallidos**.

## Variables del servicio QA

Pegar en Railway → servicio QA → **Variables → Raw Editor** y reemplazar cada `<…>`. Ninguna se comparte con el servicio de producción.

```
APP_ENV=qa
STRICT_TENANT_ROUTING=true
AJUSTES_ARCHIVO=ajustes.qa.json
DATA_DIR=/data
ROYAL_SALES_URL=https://royal-sales-ia-git-dev-ci-ba2cf3-tomas-flores-projects-b0f2cc46.vercel.app
CRM_CLAVE_QA_ALPHA=<clave rsw_… de Royal QA Alpha (Integraciones → Sitio web)>
CRM_CLAVE_QA_BETA=<clave rsw_… de Royal QA Beta — BLOQUEADA hasta su Paso 4>
NUMERO_WHATSAPP=16823811576
NUMERO_AVISOS=
ANTHROPIC_API_KEY=<clave de Anthropic para QA>
PANEL_CLAVE=<clave del dueño para el panel QA, 12+ caracteres>
PANEL_USUARIOS=[{"usuario":"alpha","claveVariable":"PANEL_CLAVE_ALPHA","workspaces":["qa-alpha"]},{"usuario":"beta","claveVariable":"PANEL_CLAVE_BETA","workspaces":["qa-beta"]}]
PANEL_CLAVE_ALPHA=<12+ caracteres>
PANEL_CLAVE_BETA=<12+ caracteres>
PANEL_SESION_HORAS=24
PANEL_ORIGEN=https://royal-cita-ia-qa-production.up.railway.app
```

No poner en QA: `CRM_CLAVE`, `CRM_CLAVE_IMPACT`, `CRM_CLAVE_APC`, `CALENDARIO_URL`, `CALENDARIO_CLAVE` (sin calendario, las citas de QA no llegan a tu Google Calendar ni invitan a nadie). `OPENAI_API_KEY` es opcional (solo para transcribir audios).

`ROYAL_SALES_URL`: es la URL fija de la rama `dev/cita-ia-aislamiento` en Vercel (vista previa, no producción). Existe y está en estado READY (commit `28e233f`); al subir el ZIP de la Fase 2 a esa rama, Vercel la reconstruye y la misma URL pasa al commit nuevo. Producción (`app.royalsalesia.com`) todavía no tiene las protecciones de servidor de las Fases 1 y 2.

## `ajustes.qa.json` antes del primer arranque

En GitHub, rama `dev/aislamiento-multitenant`, reemplazar en `ajustes.qa.json`:

- `REEMPLAZAR_ID_FIRESTORE_QA_ALPHA` → id del workspace Royal QA Alpha (Configuración → Super admin, o la URL del workspace)
- `REEMPLAZAR_ID_FIRESTORE_QA_BETA` → id de Royal QA Beta

Mientras Beta tenga el marcador, sus envíos van a Envíos fallidos con motivo `sin_royal_workspace_id` (es lo esperado; no es un error).

## Pasos (desde el iPhone, en railway.com)

1. **Comprobar producción primero:** servicio actual → **Settings → Source**: debe decir rama `main`. No cambiar nada ahí.
2. En el mismo proyecto: **Create → GitHub Repo → `Florestomas323/agente-ws-tomas-`**. Nombre del servicio: `royal-cita-ia-qa`.
3. Servicio QA → **Settings → Source → Branch: `dev/aislamiento-multitenant`**. Nunca `main`.
4. **Create → Volume**, conectarlo **solo** al servicio QA, mount path `/data`. No reutilizar el volumen de producción: ahí vive la sesión de WhatsApp de producción.
5. Servicio QA → **Variables → Raw Editor**: pegar el bloque de arriba con los valores reales de QA.
6. Servicio QA → **Settings → Networking → Generate Domain** (para el panel QA). Si el dominio no es `royal-cita-ia-qa-production.up.railway.app`, poner el que salga en `PANEL_ORIGEN` (con `https://`). Es la lista permitida de la protección CSRF del panel; Railway también pone sola `RAILWAY_PUBLIC_DOMAIN`, que el panel acepta.
7. **Deploy.** En **Deployments → View logs** debe aparecer:
   `Entorno: qa · ruteo estricto · Ajustes: ajustes.qa.json · multi-tenant · workspaces: qa-alpha, qa-beta · por defecto: qa-alpha`
   Si aparece `⛔ No arranco`, la línea anterior dice qué variable corregir.
8. Antes de vincular: comprobar que el servicio de **producción** no tenga ese número vinculado (Railway → producción → panel → WhatsApp). Si lo tiene, desvincularlo allí o apagar producción: dos bots en el mismo número contestan dos veces.
9. Abrir el dominio del panel QA, entrar como dueño y vincular el número +1 682-381-1576.

## Verificación en vivo (cuando todo lo anterior esté)

| Paso | Cómo | Esperado |
| --- | --- | --- |
| V1 | Desde otro teléfono, escribir al número de QA ("Hola, quiero información") | Prospecto nuevo en Royal QA Alpha (workspace por defecto), nada en Beta |
| V2 | Seguir la conversación hasta agendar, confirmar, reprogramar y cancelar | En Alpha: cita creada, confirmada, la anterior cancelada, etapa vuelve a Seguimiento |
| V3 | En el chat decir "vivo en Atlanta, Georgia 30303" | Sigue en Alpha; te llega el aviso de territorio de otro workspace |
| V4 | Panel QA como `alpha` | Solo ve chats de Alpha; los de Beta responden "no encontrado" |
| V5 | Con el id real de Beta en `ajustes.qa.json`, `workspacePorDefecto` = `qa-beta` y SIN `CRM_CLAVE_QA_BETA`: escribir desde un tercer teléfono | Nada llega a ningún workspace; Envíos fallidos (`sin_clave_workspace`) |
| V6 | Igual que V5 pero con la clave de Alpha en `CRM_CLAVE_QA_BETA` | Royal Sales IA responde 409; Envíos fallidos (`rechazado`, 409); nada en Alpha |
| V7 | En Royal Sales IA cancelar a mano una cita de Alpha y confirmar por WhatsApp | La cita sigue cancelada; te llega el aviso "está CANCELADA" |
| V8 | Reintentar un fallido ya aplicado desde el panel | Royal Sales IA responde `replayed`; ningún cambio nuevo |

El mensaje del cliente nunca elige el workspace (ni escribiendo `QABETA`): sin anuncio, todo chat nuevo va a `workspacePorDefecto`. Por eso V5 y V6 cambian ese valor en `ajustes.qa.json` (Railway QA se reconstruye solo); al terminar se devuelve a `qa-alpha`.

## Revertir

Borrar el servicio `royal-cita-ia-qa` y su volumen. Producción no depende de nada de QA.
