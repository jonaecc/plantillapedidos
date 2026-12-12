# Prompts para la IA (Parte 6 de la guía)

Copiá el contenido de cada recuadro, pegalo en Claude (o la IA que uses) y completá lo que está entre `[corchetes]`. En casi todos hay que **adjuntar un archivo**; abajo está la tabla de cuál.

> **Nunca** le pegues a la IA tu `ADMIN_TOKEN`, el `Client Secret`, el `Access Token` ni contraseñas. Para personalizar la web no hacen falta, y `negocio.mjs` es un archivo público.

## PROMPT 1 · Completar los datos de tu negocio (adjuntá negocio.mjs)

```text
Necesito personalizar la plantilla de una tienda de pedidos online con fecha de retiro. Los datos iniciales se configuran en UN solo archivo: negocio.mjs (te lo adjunto).

DATOS DE MI NEGOCIO
- Nombre: [por ejemplo, Dulce Horno]
- Rubro: [pastelería / panadería / viandas / rotisería / catering / otro]
- WhatsApp, con código de país y sin + ni espacios: [por ejemplo, 5491155551234]
- Frase corta para cuando comparto mi link (opcional): [ ]
- Dirección donde se retiran los pedidos: [por ejemplo, Av. Mitre 1234, Quilmes]
- Cuántos días hacia adelante se puede pedir: [21]
- Días que NO entrego: [por ejemplo, domingo y lunes]
- Hasta cuándo se puede pedir: [por ejemplo, para mañana, hasta hoy a las 20 hs]
- Horarios de retiro: [por ejemplo, de 10 a 13 y de 17 a 20 hs]
- Algunos productos para arrancar, con categoría y precio: [por ejemplo, Torta de chocolate (Tortas) $24000 / Medialunas x12 (Panadería) $7200]
- Color que me gusta (o: elegí vos uno que combine): [ ]
- Nombre del archivo de mi logo (opcional): [por ejemplo, mi-logo.png]

QUÉ QUIERO QUE HAGAS
1. Modificá SOLO los valores de negocio.mjs. No cambies los nombres de los campos, la estructura ni los comentarios.
2. Horarios en formato 24 hs "HH:MM" (por ejemplo "09:00"). Días cerrados como números: 0 = domingo, 1 = lunes ... 6 = sábado.
3. La hora límite va en "corte": { dias: cuántos días antes, hora: "HH:MM" }.
4. El color debe ser "#" + 6 caracteres (por ejemplo "#e8590c"). Si no elegí uno, proponé uno acorde al rubro.
5. En productos usá solo los campos n (nombre), cat (categoría), price (precio en pesos, sin puntos) y desc (descripción corta).
6. No inventes datos. Si falta algo importante (WhatsApp, precios, dirección), preguntámelo antes de seguir.
7. Devolveme el archivo COMPLETO en un único bloque de código, listo para copiar y pegar.
8. Al final, explicame en 3 líneas simples cómo reemplazarlo en GitHub, y recordame que las fotos, opciones (tamaño, sabor) y cupos de cada producto se cargan después desde el panel.
```

## PROMPT 2 · Revisar el archivo antes de pegarlo (opcional, recomendado)

```text
Revisá este archivo negocio.mjs como si fueras un corrector. Fijate si el código está bien escrito (comillas, comas, corchetes y llaves), si los horarios están en formato "HH:MM", si el color empieza con # y tiene 6 caracteres, si los precios son números sin puntos y si el WhatsApp tiene solo números. Avisame también si ves algo que parezca una clave o una contraseña. Respondeme con una lista corta de problemas o con "Todo en orden". No cambies nada.
```

## PROMPT 3 · Cambios rápidos (adjuntá el negocio.mjs que ya completaste)

**Cambiar el color**

```text
Te adjunto negocio.mjs. Cambiá SOLO el color por uno más [oscuro / claro / vibrante / sobrio]. Devolveme el archivo completo en un único bloque de código.
```

> Productos, precios, horarios, cupos, envíos y cobros **no hace falta pedírselos a la IA**: se cambian desde el panel (**Productos** y **Ajustes**) y se aplican al instante.

## PROMPT 4 · Cambiar textos que ven tus clientes (adjuntá el archivo que corresponda)

```text
Te adjunto el archivo [nombre del archivo]. Cambiá SOLO estos textos: [de: "texto actual" a: "texto nuevo"]. No cambies nada más: ni nombres de variables, ni código, ni la estructura. Si un texto aparece en varios lugares, avisame antes. Devolveme el archivo completo en un único bloque de código.
```

## ¿Qué archivo adjuntar según lo que querés cambiar?

| Quiero cambiar... | Adjuntá este archivo |
|---|---|
| Nombre, color, logo, frase al compartir, WhatsApp y datos iniciales | `public/shared/negocio.mjs` |
| Textos de la tienda (títulos, botones, pasos, pantalla del pedido hecho) | `public/js/tienda.js` |
| Encabezado de la tienda | `public/index.html` |
| Mensajes de WhatsApp que el panel te arma (confirmado, listo, recordatorio, pago) | `public/admin/js/messages.js` |
| Textos del panel: Inicio, Pedidos, Producción, Productos, Clientes, Ajustes | `public/admin/js/views/` (inicio.js, pedidos.js, produccion.js, productos.js, clientes.js, ajustes.js) |
| Tipografías, tamaños y bordes de la tienda / del panel | `public/css/tienda.css` / `public/css/admin.css` |
| Cuántos pedidos puede hacer una misma persona por día (hoy: 5) | `netlify/lib/handler.mjs` (`MAX_PER_IP_PER_DAY`) |

Pedile a la IA **un cambio por vez** y probá el resultado antes de seguir. El color solo se cambia en `negocio.mjs` (`css/tokens.css` se genera solo).

## PROMPT 5 · Si el deploy falla en Netlify

```text
Mi web en Netlify no se publicó. Te pego abajo el mensaje de error del deploy (sin claves ni contraseñas) y te adjunto el archivo que creo que lo causa. Explicame en palabras simples qué pasó y devolveme el archivo corregido, completo, en un único bloque de código.
[pegá acá el error]
```









## PROMPT 6 · Cambiar el diseño o agregar una función sin romper nada (para Claude conectado a tu repositorio)

```text
Quiero [describí el cambio: por ejemplo "que los botones sean más redondeados" o "agregar un campo de aclaraciones al formulario"].
Antes de tocar nada: leé docs/MAPA-DEL-PROYECTO.md y decime en 3 líneas qué archivos vas a tocar y por qué.
Si el cambio es grande o toca cobros, estados o lugares ocupados, usá primero la skill codebase-design y contame qué riesgos ves.
Después hacelo en una rama nueva, corré npm test, y dejame un pull request para mirar la vista previa de Netlify. Un solo cambio por vez.
```

## Si trabajás con Claude conectado a tu repositorio

Claude lee por su cuenta el archivo `CLAUDE.md`, que tiene las reglas de este proyecto. Pedile el cambio en palabras simples (por ejemplo: *"agregá un botón para que el cliente pueda pedir factura"*). Claude sube el cambio a una **rama nueva** y abre un pull request; vos mirás la vista previa de Netlify y, si está bien, hacés el merge.
