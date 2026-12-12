# 🛍️ Tu tienda de pedidos online — empezá acá

Esta plantilla es una web para que tus clientes **hagan su pedido y elijan cuándo retirarlo** (o que se lo lleves): ven tus productos con fotos, eligen día y horario, pagan con Mercado Pago, transferencia o al retirar, y reciben un link para seguir su pedido.

Vos tenés un **panel privado** con los pedidos del día, la lista de qué preparar, tus productos, clientes, cobros y mensajes de WhatsApp ya armados.

No hace falta saber programar. Para arrancar vas a tocar **un solo archivo**, y después casi todo se cambia desde el panel.

---

## Lo que vas a hacer (4 pasos)

### 1. Contale tu negocio a la IA
Abrí Claude (o ChatGPT) y pegale el prompt de **`PROMPT-PARA-LA-IA.md`** (es el mismo de la **Parte 6 de la guía**), completando tus datos.
Te devuelve el contenido nuevo del archivo `public/shared/negocio.mjs`.

### 2. Subí la plantilla a GitHub
Seguí la **Parte 1 de la guía** (subir el proyecto desde el navegador).
Después abrí `public/shared/negocio.mjs` en GitHub, tocá el lápiz ✏️, **borrá todo, pegá lo que te dio la IA** y tocá *Commit changes*.

### 3. Publicala en Netlify
Seguí la **Parte 2 de la guía** para publicarla y anotá la dirección de tu sitio. Si vas a cobrar con Mercado Pago, seguí las **Partes 3 y 4** (Claude crea la app por vos). Después, en la **Parte 5**, cargás estas variables:

| Variable | Para qué | ¿Obligatoria? |
|---|---|---|
| `ADMIN_TOKEN` | La clave de tu panel (mínimo 16 caracteres, inventá una larga) | **Sí** |
| `MP_CLIENT_ID` y `MP_CLIENT_SECRET` | Cobrar con Mercado Pago (Partes 3 y 4 de la guía; después conectás tu cuenta desde el panel, Parte 5) | Solo si querés cobrar con Mercado Pago |

> ¿No querés Mercado Pago? Con solo `ADMIN_TOKEN` funciona todo: tus clientes pueden pagar por transferencia (alias/CBU) o al retirar.

### 4. Entrá a tu panel y cargá tu tienda
- Tu tienda: `https://TU-SITIO.netlify.app`
- Tu panel: `https://TU-SITIO.netlify.app/admin/` (entrás con tu `ADMIN_TOKEN`)
- En **Productos** cargá tus productos con foto, precio, opciones (tamaño, sabor) y cuántos podés hacer por día.
- En **Ajustes** elegí días y horarios de retiro, cupos, zonas de envío, cómo cobrás (todo, seña o al retirar) y tus condiciones. Todo se aplica **al instante, sin volver a publicar**.

Hacé un pedido de prueba de punta a punta (desde el celular) antes de pasarle el link a tus clientes.

---

## Cómo funciona para tu cliente
1. Elige **retiro en el local** o **envío** (con la zona y su costo).
2. Elige el **día** y el **horario**. Solo ve días y horarios con lugar.
3. Agrega productos (con sus opciones y, si querés, una dedicatoria).
4. Completa sus datos, elige cómo paga y acepta tus condiciones.
5. Recibe un **código de pedido** y un link para ver en qué estado está (confirmado, listo para retirar, etc.).

## Cómo funciona para vos
- **Inicio:** lo que pasa hoy, pagos por confirmar, pedidos para mañana con botón *Recordar* y cuánto vendiste.
- **Pedidos:** por día y por horario. Abrís un pedido para marcar el pago, cambiar el estado (confirmado → listo → entregado), mandar WhatsApp, reprogramar o cancelar. También cargás pedidos que te hacen por teléfono.
- **Producción:** cuánto tenés que preparar de cada producto ese día, con variantes, dedicatorias, envíos y retiros. Se puede imprimir.
- **Productos:** fotos, precios, opciones, cupos, días en que se vende y botón *Agotado hoy*.
- **Clientes:** historial, notas y a quién conviene volver a escribirle.
- **Ajustes:** horarios, cupos, feriados, zonas de envío, cobros, condiciones y aviso diario por correo.

---

## Qué se cambia dónde

| Quiero cambiar… | Dónde |
|---|---|
| Nombre, color, logo, frase al compartir el link | `public/shared/negocio.mjs` (y volver a publicar) |
| Productos, fotos, precios, opciones, cupos | Panel → **Productos** (al instante) |
| Días, horarios, cupos por día, feriados, hora límite para pedir | Panel → **Ajustes → Días y horarios** |
| Retiro en el local, zonas y costos de envío | Panel → **Ajustes → Retiro y envío** |
| Mercado Pago, seña, transferencia, pago al retirar, compra mínima | Panel → **Ajustes → Cobros** |
| Tomar o pausar pedidos (vacaciones) | Panel → **Ajustes → Tu tienda** |
| Aviso diario por correo | Panel → **Ajustes** (necesita `RESEND_API_KEY`, ver `docs/DOCUMENTACION-TECNICA.md`) |

> Ojo: lo que guardes en el panel **pisa** a lo de `negocio.mjs`. `negocio.mjs` solo pone los valores del primer día. Para el nombre que aparece al compartir el link por redes, el que vale es el de `negocio.mjs`.

## Poner tu propio logo
1. En GitHub entrá a la carpeta `public`, tocá *Add file → Upload files* y subí tu logo (por ejemplo `mi-logo.png`, cuadrado, de unos 512 px).
2. En `negocio.mjs` cambiá `logo: "logo.svg"` por `logo: "mi-logo.png"`.









## Quiero cambiar el diseño o agregar una función

Casi todo lo visual y de funcionamiento se puede cambiar, pero conviene hacerlo con orden para no romper lo que ya anda:

1. **Pedile los cambios a Claude conectado a tu repositorio** (o a otra IA), **de a uno por vez**, en palabras simples. Ejemplos: *"hacé los botones más redondeados"*, *"agregá un campo de aclaraciones al formulario"*.
2. **Mandale a leer `docs/MAPA-DEL-PROYECTO.md`**: es el mapa del proyecto. Dice qué archivo toca cada tipo de cambio y cuáles son las zonas delicadas. Claude lo lee solo, pero si usás otra IA, adjuntáselo.
3. **Si el cambio es grande** (una función nueva, algo que toque cobros, estados o lugares, o reorganizar archivos), pedile primero que use la skill **`codebase-design`** (plugin *mattpocock-skills*), la misma que usamos para la revisión de arquitectura de estas plantillas. Frase para pedirlo: *"Antes de programar, usá la skill codebase-design para decirme dónde conviene poner esto sin romper nada y qué riesgos ves."*
4. **Mirá siempre la vista previa de Netlify** antes de aprobar. Los cambios llegan como *pull request*: no se publican hasta que vos los apruebes.
5. Si algo sale mal, no pasa nada: volvés a la versión anterior desde GitHub (*Revert*) y probás de nuevo.

> Las pruebas automáticas (`npm test`) corren solas y avisan si un cambio rompe algo. El mapa también se controla solo: si cambian las funciones, las pruebas avisan que hay que actualizarlo.

## Si algo no funciona
| Pasa esto | Hacé esto |
|---|---|
| El deploy en Netlify falla y dice "El color … no es válido" | En `negocio.mjs` el color tiene que ser `#` + 6 letras/números, por ejemplo `#2f6fed`. |
| El deploy falla y dice "No encuentro el logo" | El nombre del logo en `negocio.mjs` tiene que ser igual al del archivo que subiste a `public`. |
| El panel no me deja entrar | Revisá que `ADMIN_TOKEN` tenga 16 caracteres o más y que hayas hecho un deploy nuevo después de cargarlo. |
| En el panel aparece "Falta cargar tu WhatsApp" | Cargalo en Ajustes (o en `negocio.mjs`). Es el número al que te van a escribir tus clientes. |
| Un cliente dice que no ve un día | Puede estar cerrado, pasada la hora límite, completo o sin ningún producto disponible ese día. Revisá **Ajustes → Días y horarios** y los cupos de cada producto. |
| No aparece Mercado Pago como forma de pago | Conectá tu cuenta en **Ajustes → Cobros** y tildá Mercado Pago. |
| Los productos o horarios no cambian en la web | Guardaste en el panel y en `negocio.mjs` valores distintos: **manda el panel**. |

## Límites a tener en cuenta
- Está pensada para **Argentina** (horario de Argentina, pesos, Mercado Pago, alias/CBU).
- Una sola persona usa el panel (una clave).
- Los mensajes de WhatsApp los mandás vos tocando un botón (se abre WhatsApp con el texto ya armado). La web no les escribe sola a tus clientes.
- Las devoluciones de Mercado Pago se hacen desde tu cuenta de Mercado Pago.
- No pongas claves ni contraseñas dentro de los archivos: van **solo** en Netlify (*Keys and secrets*).
