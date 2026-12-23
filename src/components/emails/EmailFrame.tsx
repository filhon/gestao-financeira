import * as React from "react";

/**
 * O e-mail com a marca da Hebron ASEEC: o balão. Mesma moldura de
 * packages/suite/src/email.ts, no hebron-suite: mudou lá, muda aqui.
 * As imagens são do Contas; bloqueadas, o e-mail continua legível.
 */
const IMAGES = "https://contas.fincontrol.ia.br/email";
const HEADING = "Parkinsans,'Trebuchet MS',Arial,sans-serif";
const BODY = "'Titillium Web',Arial,sans-serif";
const LINE = "1px solid #d9dcea";

export const INK = "#1d2347";
export const MUTED = "#565c7a";
export const BRAND = "#202c85";

// Os comentários condicionais do Outlook não existem em JSX. Ele ignora max-width.
const HEAD = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>Hebron ASEEC</title><!--[if mso]><style>*{font-family:Arial,sans-serif!important}.moldura{width:600px!important}</style><![endif]--><!--[if !mso]><!--><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Parkinsans:wght@500&amp;family=Titillium+Web:wght@400;700&amp;display=swap"><!--<![endif]-->`;

const Table = ({
  children,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) => (
  <table
    role="presentation"
    width="100%"
    cellPadding={0}
    cellSpacing={0}
    border={0}
    {...props}
  >
    <tbody>{children}</tbody>
  </table>
);

const Picture = ({
  name,
  width,
  height,
  alt = "",
}: {
  name: string;
  width: number;
  height: number;
  alt?: string;
}) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img
    src={`${IMAGES}/${name}.png`}
    width={width}
    height={height}
    alt={alt}
    style={{ display: "block", border: 0 }}
  />
);

export const P = ({
  small,
  style,
  children,
}: {
  small?: boolean;
  style?: React.CSSProperties;
  children: React.ReactNode;
}) => (
  <p
    style={{
      fontFamily: BODY,
      margin: small ? "0 0 8px" : "0 0 16px",
      fontSize: small ? "15px" : "17px",
      lineHeight: small ? "23px" : "26px",
      color: small ? MUTED : INK,
      ...style,
    }}
  >
    {children}
  </p>
);

/** Rótulo e valor, um por linha. Valor vazio não aparece. */
export const Facts = ({ rows }: { rows: [string, React.ReactNode][] }) => (
  <Table style={{ margin: "4px 0 24px", borderTop: LINE }}>
    {rows
      .filter(([, value]) => value || value === 0)
      .map(([label, value]) => (
        <tr key={label}>
          <td
            width="150"
            style={{
              fontFamily: BODY,
              padding: "10px 12px 10px 0",
              borderBottom: LINE,
              fontSize: "15px",
              lineHeight: "22px",
              verticalAlign: "top",
              color: MUTED,
            }}
          >
            {label}
          </td>
          <td
            style={{
              fontFamily: BODY,
              padding: "10px 0",
              borderBottom: LINE,
              fontSize: "16px",
              lineHeight: "22px",
              fontWeight: "bold",
              verticalAlign: "top",
              wordBreak: "break-word",
              color: INK,
            }}
          >
            {value}
          </td>
        </tr>
      ))}
  </Table>
);

/** Texto escrito por alguém, com as quebras de linha. */
export const Quote = ({ children }: { children: React.ReactNode }) => (
  <P
    style={{
      padding: "12px 16px",
      border: LINE,
      borderRadius: "8px",
      whiteSpace: "pre-wrap",
      wordBreak: "break-word",
    }}
  >
    {children}
  </P>
);

export const Button = ({
  href,
  secondary,
  children,
}: {
  href: string;
  secondary?: boolean;
  children: React.ReactNode;
}) => (
  <Table width={undefined} style={{ margin: "8px 0 20px" }}>
    <tr>
      <td
        style={{
          backgroundColor: secondary ? "#ffffff" : BRAND,
          border: `2px solid ${BRAND}`,
          borderRadius: "8px",
        }}
      >
        <a
          href={href}
          style={{
            fontFamily: BODY,
            display: "inline-block",
            padding: "12px 24px",
            fontSize: "17px",
            lineHeight: "22px",
            fontWeight: "bold",
            color: secondary ? BRAND : "#ffffff",
            textDecoration: "none",
          }}
        >
          {children}
        </a>
      </td>
    </tr>
  </Table>
);

export const EmailFrame = ({
  title,
  preview,
  circles = true,
  children,
}: {
  title: string;
  /** A linha que a caixa de entrada mostra ao lado do assunto. */
  preview: string;
  /** Fora de notícia difícil e de aviso de segurança. */
  circles?: boolean;
  children: React.ReactNode;
}) => (
  <html lang="pt-BR">
    {/* eslint-disable-next-line @next/next/no-head-element */}
    <head dangerouslySetInnerHTML={{ __html: HEAD }} />
    <body style={{ margin: 0, backgroundColor: "#ffffff" }}>
      <div style={{ display: "none", maxHeight: 0, overflow: "hidden" }}>
        {preview}
      </div>
      <Table>
        <tr>
          <td align="center" style={{ padding: "20px 12px 32px" }}>
            <Table className="moldura" style={{ maxWidth: "600px" }}>
              <tr>
                <td style={{ backgroundColor: BRAND, borderRadius: "14px" }}>
                  <Table>
                    <tr>
                      <td
                        style={{
                          padding: "26px 0 0 28px",
                          fontFamily: HEADING,
                          fontSize: "16px",
                          whiteSpace: "nowrap",
                          verticalAlign: "top",
                          color: "#ffffff",
                        }}
                      >
                        <Picture
                          name="marca"
                          width={136}
                          height={40}
                          alt="Hebron ASEEC"
                        />
                      </td>
                      <td
                        align="right"
                        style={{
                          padding: "20px 20px 0 0",
                          verticalAlign: "top",
                        }}
                      >
                        {circles && (
                          <Picture name="circulos" width={132} height={84} />
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td
                        colSpan={2}
                        style={{ padding: `${circles ? 10 : 24}px 28px 30px` }}
                      >
                        <h1
                          style={{
                            fontFamily: HEADING,
                            margin: 0,
                            fontSize: "28px",
                            lineHeight: "35px",
                            fontWeight: 500,
                            color: "#ffffff",
                          }}
                        >
                          {title}
                        </h1>
                      </td>
                    </tr>
                  </Table>
                </td>
              </tr>
              <tr>
                <td
                  align="right"
                  style={{ padding: "0 60px 0 0", fontSize: 0, lineHeight: 0 }}
                >
                  <Picture name="ponta" width={69} height={32} />
                </td>
              </tr>
              <tr>
                <td style={{ padding: "6px 28px 28px" }}>{children}</td>
              </tr>
              <tr>
                <td style={{ padding: "22px 28px 0", borderTop: LINE }}>
                  <P small>Enviado pelo Financeiro da Hebron ASEEC.</P>
                  <P small style={{ margin: "16px 0 0", color: BRAND }}>
                    <strong>Hebron ASEEC</strong>
                    <br />
                    Instrumentos de Deus na transformação de vidas.
                  </P>
                </td>
              </tr>
            </Table>
          </td>
        </tr>
      </Table>
    </body>
  </html>
);
