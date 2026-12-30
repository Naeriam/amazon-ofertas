# Vigilante de Ofertas para Amazon

Extensión de Chrome (Manifest V3) para guardar productos de Amazon y recibir una notificación cuando alguno entra en oferta.

## Qué hace

- Añade un botón flotante **☆ Vigilar precio** en las páginas de producto de Amazon (también se puede guardar desde el icono de la extensión).
- Cada cierto tiempo (1 hora por defecto) descarga de nuevo la página de cada producto y lee el precio.
- Te avisa con una notificación de Chrome cuando:
  - el precio baja respecto al que tenía cuando lo guardaste,
  - llega al **precio objetivo** que hayas puesto en ese producto,
  - Amazon lo marca como oferta (oferta flash, oferta del día…) o muestra un descuento grande (20% por defecto).
- Solo vuelve a avisar del mismo producto si el precio sigue bajando.
- El icono muestra cuántos productos están en oferta ahora mismo. Al pulsar la notificación se abre el producto.
- Cuando abres un producto que ya vigilas, su precio se actualiza en ese momento.

Funciona con amazon.es, .com, .co.uk, .de, .fr, .it, .com.mx y .ca.

**Idiomas:** inglés y español. Usa el idioma de Chrome; con cualquier otro, inglés. En la tienda se llama «Deal Watcher for Amazon» / «Vigilante de Ofertas para Amazon». Para probar el otro idioma sin cambiar el tuyo: `chrome.exe --lang=en-US --user-data-dir=<carpeta temporal>`.

## Instalación (modo desarrollador)

1. Abre `chrome://extensions`.
2. Activa **Modo de desarrollador** (arriba a la derecha).
3. Pulsa **Cargar descomprimida** y selecciona la carpeta `amazon-ofertas`.
4. Fija la extensión en la barra para ver el contador de ofertas.

Tras cambiar el código, pulsa el botón de recargar de la extensión en `chrome://extensions` y recarga la pestaña de Amazon.

## Estructura

| Archivo | Función |
| --- | --- |
| `manifest.json` | Configuración y permisos de la extensión |
| `background.js` | Guarda los productos, comprueba precios con una alarma periódica y lanza las notificaciones |
| `lib/parser.js` | Lee título, precio, imagen y ofertas de una página de producto de Amazon |
| `lib/i18n.js` | Traducciones: textos de `_locales/` y fechas, precios y números en el idioma de Chrome. Copia de `Monetización/shared/i18n/i18n.js` |
| `lib/texts.js` | Textos de lo que se guarda como código (motivos de oferta y errores) |
| `_locales/` | Textos en inglés (`en`, el predeterminado) y español (`es`) |
| `offscreen/` | Documento oculto que analiza el HTML descargado (el service worker no tiene `DOMParser`) |
| `content/` | Botón flotante en las páginas de Amazon |
| `popup/` | Ventana de la extensión: lista de productos, precio objetivo y ajustes |
| `icons/` | Iconos |

Los datos se guardan solo en tu navegador (`chrome.storage.local`).

## Limitaciones

- Si Amazon cambia el diseño de sus páginas, puede que haya que actualizar los selectores de `lib/parser.js`.
- Si se hacen muchas peticiones, Amazon puede pedir un captcha. La extensión espera unos segundos entre productos y, si ocurre, lo indica en el producto y lo reintenta en la siguiente comprobación.
- Las comprobaciones solo se hacen mientras Chrome está abierto.
