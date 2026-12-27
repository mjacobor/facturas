# Facturas

App para iPhone que registra las facturas con comprobante fiscal de una empresa dominicana. Cada persona le toma una foto a la factura; el sistema la valida con la DGII, la escribe en un Google Sheet y archiva la imagen. Si algo está mal, dice qué es y avisa al teléfono.

<p>
<img src="capturas/nueva.png" width="240" alt="Pantalla para tomar o elegir la foto de una factura">
<img src="capturas/equipo.png" width="240" alt="Facturas del equipo con su estado">
<img src="capturas/oscuro.png" width="240" alt="Lista de facturas en modo oscuro">
</p>

## Qué hace

- **Fotos:** una o varias a la vez, y varias partes para un recibo largo. Funciona sin conexión y sube al volver la señal.
- **Validación:** lee el código QR y consulta la DGII. Si el QR no se puede leer, usa el código de seguridad impreso.
- **Registro:** agrega la fila en su lugar por fecha, sin repetir RNC + NCF.
- **Archivo:** guarda las imágenes en Google Drive por mes y día.
- **Avisos:** notificación si falta otra foto, si está duplicada, si fue rechazada o si hay que revisarla.
- **Revisión:** los administradores corrigen, aprueban, descartan o eliminan lo que no se pudo confirmar.

| Resultado | Cuándo |
|---|---|
| Registrada | La DGII la confirma y los datos cuadran |
| Necesita otra foto | Falta una parte o hay un dato ilegible |
| En revisión | No se pudo confirmar, los montos no cuadran, la categoría es dudosa o es de consumo |
| Rechazada | No está a nombre de la empresa |
| Duplicada | Ese comprobante ya está en la hoja |

## Cómo funciona

```
iPhone (esta app) → Google Apps Script → Google Drive y Sheets
                          ↑ cada 2 minutos
              Mac: lee el QR, extrae los datos con Codex y consulta la DGII
```

| Parte | Dónde corre | Carpeta |
|---|---|---|
| App | GitHub Pages | `web/` (el contenido de este repositorio) |
| Servidor | Google Apps Script, en tu cuenta | `apps-script/` |
| Validador | Una Mac | `worker/` |

Este repositorio contiene **solo la app**. El servidor, el validador y el instalador vienen en el paquete `Kit - App de facturas.zip`, que entrega el autor.

> [!IMPORTANT]
> Para otro negocio, usa el paquete y no una copia de este repositorio. `config.js` lleva la dirección del servidor del autor, que rechaza a quien no tenga un código personal: la copia abriría, pero no podrías entrar. El instalador del paquete pone la dirección del tuyo.

## Instalarlo en tu negocio

### Lo que necesitas

- Una Mac que pase encendida buena parte del día. Las facturas esperan en cola mientras duerme.
- [Google Chrome](https://www.google.com/chrome/) y [Node.js 20 o posterior](https://nodejs.org).
- Codex con la sesión iniciada: viene con la app de ChatGPT para Mac. Cada factura consume parte del cupo de tu plan.
- Las herramientas de Apple: `xcode-select --install`.
- Una cuenta de Google y una de GitHub.
- iPhone con iOS 16.4 o posterior.

Descomprime el paquete en tu carpeta de inicio (la que lleva tu nombre de usuario) y déjalo ahí: el validador corre desde esa carpeta. No uses Documentos, Escritorio, Descargas ni iCloud, porque macOS bloquea ahí los procesos automáticos.

### 1. La hoja

1. Crea un Google Sheet y elige **File > Import > Upload**. Sube `plantilla-hoja.csv` y elige **Replace current sheet**.
2. Copia el enlace del navegador. Debe terminar en `gid=` y un número.

Si ya tienes una hoja, sirve si sus primeras 11 columnas son estas, en este orden: Fecha, RNC, NCF o e-NCF, Empresa, Monto Total, Monto Bruto, ITBIS, % de Ley, Descripcion, Categoria, Validación. La columna L se usa para notas. Empieza con una copia.

### 2. El servidor

1. En [script.google.com](https://script.google.com) crea un **New project**, borra lo que trae y pega todo `apps-script/PEGAR-EN-APPS-SCRIPT.txt`. Guarda.
2. En **Project Settings > Script Properties** agrega dos propiedades:
   - `HOJA_2027`, con el año en curso, y el enlace de tu hoja como valor.
   - `ADMINISTRADOR`, con tu nombre.
3. Vuelve al **Editor**, elige la función **configurar** y toca **Run**. Autoriza los permisos. Si Google avisa que no verificó la app, entra por **Advanced**: el proyecto es tuyo.
4. El **Execution log** muestra **tu código** para entrar a la app y la **clave del worker**. Guárdalos y no los compartas.
5. **Deploy > New deployment > Web app**. *Execute as*: **Me**. *Who has access*: **Anyone**. Copia la URL que termina en `/exec`.

"Anyone" deja que los teléfonos lleguen al servidor sin cuenta de Google. Sin un código válido no se puede ver ni enviar nada.

### 3. La Mac

Decide el nombre de tu repositorio de GitHub: la dirección de la app será `https://USUARIO.github.io/REPOSITORIO/`. Abre Terminal en la carpeta del paquete y ejecuta:

```bash
bash instalar.sh
```

Pide el nombre y el RNC de tu empresa, las dos direcciones y la clave del worker. Al final prueba la conexión y pregunta si activa el proceso automático.

### 4. La app

1. Crea el repositorio en GitHub, público, y sube **el contenido** de la carpeta `web`. El plan gratuito de GitHub solo publica repositorios públicos; la app no contiene claves ni facturas.
2. En **Settings > Pages**, elige **Deploy from a branch**, rama `main`, carpeta `/ (root)`.
3. En unos minutos abre la dirección en Safari desde el iPhone, toca **Compartir > Agregar a inicio**, abre **Facturas** y entra con tu código.
4. Activa los avisos y envía una factura de prueba.

### 5. El equipo

En la app, **Revisión > Personas y códigos** crea un código por persona. Para que alguien más pueda revisar y aprobar, escribe `1` en su columna `admin` de la hoja **Control - App de facturas**.

## Adaptarlo

- **Categorías y criterios contables:** `~/.codex/skills/procesar-facturas-dgii/references/`. Se leen en cada factura, así que un cambio aplica de inmediato. Revísalos con tu contable antes de empezar.
- **Año nuevo:** agrega la propiedad `HOJA_` con el año y el enlace de la hoja nueva. Deja la anterior para las facturas que lleguen tarde.

## Privacidad y seguridad

- Las fotos y los datos quedan en tu Google Drive. Para leer cada factura, su imagen se envía a OpenAI por medio de Codex, con tu cuenta.
- Cada persona ve solo sus facturas; los administradores ven todas. Los códigos no se guardan en texto legible y se pueden desactivar.
- Las claves van en el Llavero de la Mac. Nunca las subas a GitHub.
- Solo se consultan páginas oficiales de la DGII, y no se intenta evadir sus controles. Si la DGII bloquea la consulta, la factura pasa a revisión.

## Si algo falla

| Qué ves | Qué hacer |
|---|---|
| "La Mac que valida no está conectada" | Despierta la Mac e inicia tu sesión. Las facturas en espera se procesan solas |
| Una factura falla varias veces | En la app: **Revisión > Registro de fallas** |
| "No hay una hoja configurada para el año…" | Falta la propiedad `HOJA_` de ese año |
| "Los encabezados de la hoja no coinciden" | Alguien cambió el nombre o el orden de las 11 columnas |

Ver qué ha hecho el validador:

```bash
tail -20 ~/Library/Logs/facturas-worker.log
```

Apagarlo:

```bash
launchctl bootout gui/$(id -u)/local.facturas.worker
```

## Limitaciones

- Solo para comprobantes fiscales de la República Dominicana y para una empresa por instalación.
- La consulta de la serie B confirma el NCF, pero la DGII no devuelve el monto.
- Es una herramienta de apoyo: no sustituye la revisión de tu contable.
