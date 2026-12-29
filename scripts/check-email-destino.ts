/**
 * Fora de produção, nenhum e-mail pode ir ao destinatário real.
 *   npm run check:email-destino
 */
import assert from "node:assert/strict";
import { destino } from "../src/lib/email/sendEmail";

delete process.env.NEXT_PUBLIC_DEV_FALLBACK_EMAIL;
assert.deepEqual(destino(["ana@exemplo.org", "bia@exemplo.org"], "Oi", false), {
  to: "filipe@hebronaseec.com.br",
  subject: "[dev, para ana@exemplo.org, bia@exemplo.org] Oi",
});
// Sem dizer o ambiente (local), também não sai.
delete process.env.NEXT_PUBLIC_VERCEL_ENV;
assert.equal(destino("ana@exemplo.org", "Oi").to, "filipe@hebronaseec.com.br");
assert.deepEqual(destino("ana@exemplo.org", "Oi", true), { to: "ana@exemplo.org", subject: "Oi" });
console.log("ok: destino dos e-mails");
