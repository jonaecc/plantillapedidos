// La página de ingreso usa el login común (public/core/login.js) y se identifica con el nombre de la plantilla (app.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { APP_ID } from "../../app.mjs";

const leer = (rel) => readFileSync(new URL("../../" + rel, import.meta.url), "utf8");

test("login.html carga el login común y declara el nombre de la plantilla", () => {
  const h = leer("public/admin/login.html");
  assert.ok(h.includes(`<body class="login" data-app="${APP_ID}">`), "data-app tiene que ser el APP_ID");
  assert.ok(h.includes('<script type="module" src="../core/login.js"></script>'));
  assert.match(h, /<p class="sub" id="sub">[^<]+<\/p>/, "el texto de bienvenida va en la página, no en el script");
  assert.ok(h.includes('id="code-box" hidden'), "el campo del código arranca oculto");
});

test("el panel manda el mismo encabezado anti-falsificación que el servidor espera (el nombre de la plantilla)", () => {
  assert.ok(leer("public/admin/js/api.js").includes(`"${APP_ID}"`), "api.js tiene que usar el APP_ID");
  assert.ok(leer("public/core/login.js").includes('"x-requested-with": app'));
  assert.ok(leer("netlify/lib/admin-handler.mjs").includes("x-requested-with"));
});
