"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { formatCurrency } from "@/lib/utils";
import { formatCpfCnpj } from "@/lib/validations/cnpj";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Titulo } from "@/components/ui/tela";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { CheckCircle2, XCircle, Loader2, AlertCircle } from "lucide-react";

interface ReportData {
  rdNumber: string;
  employeeName: string;
  employeeDocument?: string;
  periodStart: string;
  periodEnd: string;
  totalAmount: number;
  transactionCount: number;
  status: string;
  notes?: string;
  items?: {
    date?: string;
    description: string;
    amount: number;
    attachments: { name: string; url: string }[];
  }[];
}

type PageState =
  | "loading"
  | "ready"
  | "confirming_reject"
  | "success_approve"
  | "success_reject"
  | "error"
  | "already_processed";

export default function ApproveReimbursementPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const token = params.token as string;
  const initialAction = searchParams.get("action") as
    | "approve"
    | "reject"
    | null;

  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [pageState, setPageState] = useState<PageState>("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const loadReport = async () => {
      try {
        const res = await fetch(
          `/api/internal/reimbursement-approve?token=${encodeURIComponent(token)}`,
        );
        const data = await res.json();

        if (!res.ok) {
          setErrorMessage(data.error || "Token inválido ou expirado.");
          setPageState("error");
          return;
        }

        if (data.status !== "pending_approval") {
          setReportData(data);
          setPageState("already_processed");
          return;
        }

        setReportData(data);

        if (initialAction === "reject") {
          setPageState("confirming_reject");
        } else {
          setPageState("ready");
        }
      } catch {
        setErrorMessage("Erro ao carregar dados do relatório.");
        setPageState("error");
      }
    };

    loadReport();
  }, [token, initialAction]);

  const handleApprove = async () => {
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/internal/reimbursement-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "approve" }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data.error || "Erro ao aprovar.");
        setPageState("error");
      } else {
        setPageState("success_approve");
      }
    } catch {
      setErrorMessage("Erro de conexão. Tente novamente.");
      setPageState("error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (rejectReason.trim().length < 3) return;
    setIsSubmitting(true);
    try {
      const res = await fetch("/api/internal/reimbursement-approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "reject", reason: rejectReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMessage(data.error || "Erro ao recusar.");
        setPageState("error");
      } else {
        setPageState("success_reject");
      }
    } catch {
      setErrorMessage("Erro de conexão. Tente novamente.");
      setPageState("error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const formatDate = (iso: string) =>
    format(new Date(iso), "dd/MM/yyyy", { locale: ptBR });

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-lg">
        {/* Header */}
        <div className="text-center mb-6">
          <p className="text-xs text-muted-foreground font-semibold">
            Financeiro
          </p>
          <Titulo className="mt-1">Relatório de Despesas</Titulo>
        </div>

        {pageState === "loading" && (
          <Card>
            <CardContent className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </CardContent>
          </Card>
        )}

        {pageState === "error" && (
          <Card>
            <CardContent className="py-10 text-center space-y-3">
              <AlertCircle className="size-10 text-destructive mx-auto" />
              <p className="font-semibold">Link inválido</p>
              <p className="text-sm text-muted-foreground">{errorMessage}</p>
            </CardContent>
          </Card>
        )}

        {pageState === "already_processed" && reportData && (
          <Card>
            <CardContent className="py-10 text-center space-y-3">
              {reportData.status === "approved" ||
              reportData.status === "paid" ? (
                <CheckCircle2 className="size-10 text-emerald-600 dark:text-emerald-400 mx-auto" />
              ) : (
                <XCircle className="h-10 w-10 text-muted-foreground mx-auto" />
              )}
              <p className="font-semibold">
                {reportData.status === "approved" ||
                reportData.status === "paid"
                  ? "Este relatório já foi aprovado."
                  : reportData.status === "rejected"
                    ? "Este relatório já foi recusado."
                    : "Este relatório não está mais aguardando aprovação."}
              </p>
              <p className="text-sm text-muted-foreground">
                {reportData.rdNumber} · {reportData.employeeName}
              </p>
            </CardContent>
          </Card>
        )}

        {(pageState === "ready" || pageState === "confirming_reject") &&
          reportData && (
            <Card>
              <CardHeader className="border-b">
                <CardTitle className="text-xl">{reportData.rdNumber}</CardTitle>
                <CardDescription>Aguardando sua decisão</CardDescription>
              </CardHeader>
              <CardContent className="pt-6 space-y-4">
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-muted-foreground text-xs font-semibold">
                      Funcionário
                    </p>
                    <p className="font-semibold mt-0.5">
                      {reportData.employeeName}
                    </p>
                    {reportData.employeeDocument && (
                      <p className="text-muted-foreground text-xs">
                        CPF: {formatCpfCnpj(reportData.employeeDocument)}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs font-semibold">
                      Período
                    </p>
                    <p className="font-semibold mt-0.5">
                      {formatDate(reportData.periodStart)} a{" "}
                      {formatDate(reportData.periodEnd)}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {reportData.transactionCount} lançamento(s)
                    </p>
                  </div>
                </div>

                <div className="rounded-control bg-muted p-4">
                  <p className="text-xs font-semibold text-muted-foreground">
                    Total do Reembolso
                  </p>
                  <p className="mt-1 font-financial text-2xl font-semibold">
                    {formatCurrency(reportData.totalAmount)}
                  </p>
                </div>

                {!!reportData.items?.length && (
                  <ul className="divide-y rounded-control border text-sm">
                    {reportData.items.map((item, i) => (
                      <li key={i} className="flex items-start gap-3 px-3 py-2">
                        <span className="w-12 shrink-0 text-xs text-muted-foreground tabular-nums pt-0.5">
                          {item.date
                            ? format(new Date(item.date), "dd/MM")
                            : ""}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-slate-800">{item.description}</p>
                          {item.attachments.length ? (
                            <div className="flex flex-wrap gap-x-3 text-xs">
                              {item.attachments.map((a, j) => (
                                <a
                                  key={j}
                                  href={a.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-link underline underline-offset-2"
                                >
                                  {item.attachments.length > 1
                                    ? `Nota ${j + 1}`
                                    : "Ver nota"}
                                </a>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                              Sem nota
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 font-medium tabular-nums">
                          {formatCurrency(item.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}

                {reportData.notes && (
                  <div className="rounded-control border p-3">
                    <p className="text-xs text-muted-foreground font-semibold mb-1">
                      Observações
                    </p>
                    <p className="text-sm">{reportData.notes}</p>
                  </div>
                )}

                {pageState === "ready" && (
                  <div className="flex gap-3 pt-2">
                    <Button
                      className="flex-1"
                      onClick={handleApprove}
                      loading={isSubmitting}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Aprovar Reembolso
                    </Button>
                    <Button
                      variant="outline"
                      className="flex-1 text-destructive hover:text-destructive"
                      onClick={() => setPageState("confirming_reject")}
                      disabled={isSubmitting}
                    >
                      <XCircle className="h-4 w-4" />
                      Recusar
                    </Button>
                  </div>
                )}

                {pageState === "confirming_reject" && (
                  <div className="space-y-3 pt-2">
                    <div>
                      <Label
                        htmlFor="reject-reason"
                        className="text-sm font-medium"
                      >
                        Motivo da recusa <span className="text-red-500">*</span>
                      </Label>
                      <Textarea
                        id="reject-reason"
                        placeholder="Descreva o motivo da recusa..."
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        rows={3}
                        className="mt-1.5"
                      />
                    </div>
                    <div className="flex gap-3">
                      <Button
                        variant="outline"
                        className="flex-1"
                        onClick={() => setPageState("ready")}
                        disabled={isSubmitting}
                      >
                        Voltar
                      </Button>
                      <Button
                        variant="destructive"
                        className="flex-1"
                        onClick={handleReject}
                        loading={isSubmitting}
                        disabled={rejectReason.trim().length < 3}
                      >
                        Confirmar Recusa
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

        {pageState === "success_approve" && (
          <Card>
            <CardContent className="py-12 text-center space-y-4">
              <div className="flex justify-center">
                <CheckCircle2 className="size-10 text-emerald-600 dark:text-emerald-400" />
              </div>
              <div>
                <p className="text-xl font-semibold">Reembolso aprovado</p>
                <p className="text-muted-foreground text-sm mt-2">
                  O relatório foi aprovado. O financeiro segue com o pagamento.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {pageState === "success_reject" && (
          <Card>
            <CardContent className="py-12 text-center space-y-4">
              <div className="flex justify-center">
                <XCircle className="size-10 text-destructive" />
              </div>
              <div>
                <p className="text-xl font-semibold">Reembolso recusado</p>
                <p className="text-muted-foreground text-sm mt-2">
                  O relatório foi recusado e as despesas voltaram para o
                  financeiro.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        <p className="text-center text-xs text-muted-foreground mt-6">
          Hebron ASEEC · Financeiro
        </p>
      </div>
    </div>
  );
}
