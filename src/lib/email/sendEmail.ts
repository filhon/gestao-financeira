import type { ReactElement } from "react";
import { Resend } from "resend";
import { logger } from "../logger";
import type { EmailSender } from "@/lib/email/resolveEmail";

export type SendEmailResult =
  | { simulated: true; message: string }
  | { simulated: false; data?: unknown; error?: unknown };

/** Quem recebe tudo fora de produção (ADMIN_EMAIL de hebron-suite/packages/suite/src/roles.ts). */
const ADMIN_EMAIL = "filipe@hebronaseec.com.br";

/**
 * Fora de produção (dev, prévia de PR e local) ninguém recebe de verdade: o banco do dev tem os
 * e-mails reais da equipe e dos diretores.
 */
export function destino(
  to: string | string[],
  subject: string,
  prod = process.env.NEXT_PUBLIC_VERCEL_ENV === "production",
) {
  if (prod) return { to, subject };
  return {
    to: process.env.NEXT_PUBLIC_DEV_FALLBACK_EMAIL || ADMIN_EMAIL,
    subject: `[dev, para ${[to].flat().join(", ")}] ${subject}`,
  };
}

export const emailDomain = () =>
  process.env.EMAIL_FROM_DOMAIN || "fincontrol.ia.br";

/**
 * Envio pelo Resend, só no servidor. Fora de produção, vai para `destino`.
 */
export async function sendEmail({
  to,
  subject,
  react,
  sender,
  replyTo,
}: {
  to: string | string[];
  subject: string;
  react: ReactElement;
  /** Parte antes do @: separa por finalidade, para filtros e para quem confere. */
  sender: EmailSender;
  /** Quem recebe a resposta: nunca fixo, para não misturar empresas. */
  replyTo?: string;
}): Promise<SendEmailResult> {
  if (process.env.EMAIL_ENABLED === "false" || !process.env.RESEND_API_KEY) {
    const message =
      process.env.EMAIL_ENABLED === "false"
        ? "Email disabled (EMAIL_ENABLED=false)"
        : "Email simulated (API Key missing)";
    logger.warn(`${message}. Email simulation:`);
    logger.log("To:", to);
    logger.log("Subject:", subject);
    return { simulated: true, message };
  }

  const resend = new Resend(process.env.RESEND_API_KEY);

  const { data, error } = await resend.emails.send({
    from: `"Financeiro · Hebron ASEEC" <${sender}@${emailDomain()}>`,
    replyTo,
    ...destino(to, subject),
    react,
  });

  return { simulated: false, data, error };
}
