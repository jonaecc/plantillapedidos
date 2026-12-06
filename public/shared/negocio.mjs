// ============================================================================
//  ESTE ES EL ÚNICO ARCHIVO QUE HAY QUE EDITAR PARA PERSONALIZAR TU NEGOCIO
// ============================================================================
//  - Cambiá solo lo que está entre comillas "..." o los números.
//  - No pongas claves ni contraseñas acá: este archivo es público.
//  - Casi todo se puede cambiar después desde el panel (Productos y Ajustes),
//    salvo el nombre que se ve al compartir el link, el logo y el color.
//  - Si le vas a pedir ayuda a una IA, pegale el archivo PROMPT-PARA-LA-IA.md.
// ============================================================================

export const NEGOCIO = {
  // Nombre que ven tus clientes (arriba de la página de pedidos y en el panel).
  nombre: "Mi Negocio",

  // Frase que aparece cuando compartís el link por WhatsApp o redes.
  descripcion: "Hacé tu pedido online y elegí cuándo retirarlo.",

  // Color principal (botones y detalles). Cualquier color en formato #RRGGBB.
  // Ideas: "#e8590c" naranja · "#d6336c" rosa · "#2f9e44" verde · "#7048e8" violeta · "#2f6fed" azul · "#212529" negro
  color: "#e8590c",

  // Archivo del logo dentro de la carpeta "public". Si subís el tuyo (por ejemplo logo.png), cambiá el nombre acá.
  logo: "logo.svg",

  // WhatsApp del negocio: con código de país, sin + ni espacios ni guiones.
  // Argentina: 549 + código de área sin 0 + número sin 15. Ej: 5491155551234
  whatsapp: "5491100000000", // <-- CAMBIAR POR EL TUYO

  // Dirección donde se retiran los pedidos (se muestra al cliente al confirmar).
  direccionRetiro: "Calle 123, Ciudad",

  // Hasta cuántos días hacia adelante se puede pedir.
  diasAdelanto: 21,

  // Días que NO entregás: 0 = domingo, 1 = lunes, ... 6 = sábado.
  diasCerrados: [0, 1],

  // Hora de corte: para retirar un día, hay que pedir hasta X días antes, a tal hora.
  // { dias: 1, hora: "20:00" } = "pedidos para mañana hasta hoy a las 20".
  corte: { dias: 1, hora: "20:00" },

  // Franjas horarias de retiro/envío, en formato 24 hs "HH:MM".
  franjas: [
    { desde: "10:00", hasta: "13:00" },
    { desde: "17:00", hasta: "20:00" },
  ],

  // Productos de ejemplo para arrancar. Después se cargan y editan desde el panel (con fotos).
  // n = nombre, cat = categoría, price = precio en pesos, desc = descripción corta.
  productos: [
    { n: "Producto 1", cat: "Categoría A", price: 5000, desc: "Descripción corta del producto." },
    { n: "Producto 2", cat: "Categoría A", price: 8000, desc: "Descripción corta del producto." },
    { n: "Producto 3", cat: "Categoría B", price: 12000, desc: "Descripción corta del producto." },
  ],
};

// Si el WhatsApp sigue siendo el de ejemplo, el panel te avisa.
export const WHATSAPP_DE_EJEMPLO = "5491100000000";
