const $ = (id) => document.getElementById(id);
const sub = $("sub");
const subInicial = sub.textContent; // el texto de la página (cambia según el tipo de negocio)
const app = document.body.dataset.app; // nombre interno de la plantilla (data-app en login.html)

// Si ya hay una sesión abierta, directo al panel
fetch("/api/admin/me", { credentials: "same-origin", cache: "no-store" })
  .then((r) => { if (r.ok) location.replace("/admin/"); })
  .catch(() => {});

$("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("go"), err = $("err");
  err.textContent = "";
  btn.disabled = true;
  btn.textContent = "Entrando…";
  try {
    const r = await fetch("/api/admin/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-requested-with": app },
      body: JSON.stringify({ password: $("pw").value, code: $("code").value }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return location.replace("/admin/"); // entra de verdad al panel
    if (j.need2fa) {
      // La clave estaba bien: falta el código de la app. Se conserva la clave escrita.
      $("code-box").hidden = false;
      $("pw").readOnly = true;
      sub.textContent = "Abrí tu app autenticadora y escribí el código de 6 números.";
      err.textContent = j.error && j.error !== "Ingresá el código de tu app autenticadora." ? j.error + (j.warn ? " " + j.warn : "") : "";
      $("code").value = "";
      $("code").focus();
      return;
    }
    if (r.status === 429) {
      const min = Math.max(1, Math.ceil((j.retryAfter || 900) / 60));
      err.textContent = `Demasiados intentos. Esperá ${min} minuto${min > 1 ? "s" : ""} y probá de nuevo.`;
    } else {
      err.textContent = (j.error || "No pudimos entrar.") + (j.warn ? " " + j.warn : "");
    }
    // Cualquier otro error (bloqueo, sin conexión del servidor): se vuelve a empezar desde la clave
    $("pw").readOnly = false;
    $("code-box").hidden = true;
    $("code").value = "";
    sub.textContent = subInicial;
    $("pw").value = "";
    $("pw").focus();
  } catch {
    err.textContent = "Sin conexión. Revisá tu internet y probá de nuevo.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar";
  }
});
