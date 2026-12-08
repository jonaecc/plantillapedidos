// Pedir la ubicación al celular SIN quedarse con la primera lectura.
//
// El problema que resuelve: con el GPS apagado (o recién prendido) el celular contesta enseguida con una ubicación
// "aproximada" calculada por antenas o wifi, a veces a varios kilómetros. El navegador la entrega como si fuera buena
// y la tienda medía la distancia con un punto equivocado. Los mapas (Google Maps, OpenStreetMap) esperan a que el GPS
// "enganche" y muestran un círculo de precisión. Acá hacemos lo mismo:
//   · se escucha al GPS hasta que llegue una lectura precisa (o se acabe el tiempo),
//   · se descartan lecturas viejas guardadas por el celular,
//   · si lo mejor que se consiguió sigue siendo impreciso, NO se usa: se le pide al cliente que prenda el GPS.
// No usa nada del navegador salvo `navigator.geolocation`, así que se prueba con un GPS de mentira (test/ubicacion.test.mjs).

export const PRECISION_BUENA = 50; // metros: apenas llega una lectura así, se usa
export const PRECISION_MAXIMA = 150; // metros: más impreciso que esto no se acepta (con GPS real suele dar 5 a 30)
export const ESPERA_MS = 20000; // cuánto se espera a que el GPS mejore
export const FRESCURA_MS = 30000; // una lectura más vieja que esto la guardó el celular de antes: se ignora

const error = (code, extra = {}) => Object.assign(new Error(code), { code, ...extra });

// Devuelve una promesa con { lat, lng, precision } (precision en metros) o rechaza con un error cuyo `code` es:
// "sin_soporte" | "permiso" | "no_disponible" | "imprecisa" (trae `precision`).
// onProgreso(metros) se llama cada vez que mejora la lectura, para mostrarla mientras se espera.
export function medirUbicacion({
  geo = globalThis.navigator?.geolocation,
  buena = PRECISION_BUENA, maxima = PRECISION_MAXIMA, espera = ESPERA_MS, frescura = FRESCURA_MS,
  ahora = () => Date.now(), onProgreso = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  return new Promise((resolve, reject) => {
    if (!geo) return reject(error("sin_soporte"));
    let mejor = null, ultimoError = null, listo = false, watch = null, timer = null;
    const terminar = (fn, valor) => {
      if (listo) return;
      listo = true;
      clearTimer(timer);
      if (watch != null) geo.clearWatch(watch);
      fn(valor);
    };
    const cerrar = () => {
      if (!mejor) return terminar(reject, error(ultimoError === 1 ? "permiso" : "no_disponible"));
      if (mejor.precision > maxima) return terminar(reject, error("imprecisa", { precision: mejor.precision }));
      terminar(resolve, mejor);
    };
    timer = setTimer(cerrar, espera);
    watch = geo.watchPosition((pos) => {
      const c = pos?.coords || {};
      const precision = typeof c.accuracy === "number" ? c.accuracy : NaN; // null no es 0 metros
      const lat = Number(c.latitude), lng = Number(c.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      if (Number.isFinite(pos.timestamp) && ahora() - pos.timestamp > frescura) return; // lectura vieja
      const p = Number.isFinite(precision) && precision >= 0 ? precision : Infinity; // sin dato de precisión = no se confía
      if (!mejor || p < mejor.precision) {
        mejor = { lat, lng, precision: p };
        if (Number.isFinite(p)) onProgreso(Math.round(p));
      }
      if (mejor.precision <= buena) cerrar();
    }, (ex) => {
      ultimoError = ex?.code;
      if (ex?.code === 1) cerrar(); // sin permiso: no tiene sentido esperar
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: espera });
    if (listo && watch != null) geo.clearWatch(watch); // por si el GPS contestó antes de devolver el id
  });
}

export const metros = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace(".", ",")} km` : `${Math.max(10, Math.round(m / 10) * 10)} m`);

// Texto para el cliente según qué falló
export function mensajeUbicacion(e, { escribir = "Podés escribir la dirección." } = {}) {
  switch (e?.code) {
    case "permiso": return `No nos diste permiso para ver tu ubicación. ${escribir}`;
    case "sin_soporte": return `Tu navegador no permite compartir la ubicación. ${escribir}`;
    case "imprecisa":
      return `Tu celular dio una ubicación muy aproximada (a ${metros(e.precision)} a la redonda), así que no la usamos. Prendé el GPS y la «ubicación precisa», salí a un lugar abierto y probá de nuevo. ${escribir}`;
    default: return `No pudimos obtener tu ubicación. Revisá que el GPS esté prendido y probá de nuevo. ${escribir}`;
  }
}
