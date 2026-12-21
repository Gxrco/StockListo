import { useDialogPresence } from "@/lib/useDialogPresence";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/Button";
import { ActionMenu } from "@/components/ui/ActionMenu";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Modal, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Textarea } from "@/components/ui/Textarea";
import { toast } from "@/components/ui/Toast";
import { api, ApiError } from "@/lib/api";
import { useAuthStore } from "@/stores/authStore";
import { CorrectionDialog } from "./CorrectionDialog";
import { ReturnDialog } from "./ReturnDialog";
import { RequestPreview, type ApprovalDetail } from "./RequestPreview";
import type { SolicitudHeader } from "./types";

export function RequestActions({ request, panel = false }: { request: SolicitudHeader; panel?: boolean }) {
  const user = useAuthStore(s => s.user);
  const qc = useQueryClient();
  const [action, setAction] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const correct = useDialogPresence(action === "correct" ? request.id : null);
  const returned = useDialogPresence(action === "return" ? request.alertaId : null);
  const approval = useDialogPresence(action === "approve" ? request.alertaId : null);
  const own = request.solicitanteId === user?.id;
  const canReview = panel && user?.rol === "ADMIN" && request.estado === "PENDIENTE" && !!request.alertaId;
  const preview = useQuery({ queryKey: ["request-detail", request.alertaId], queryFn: () => api.get<{ data: ApprovalDetail }>(`/alerts/${request.alertaId}/detail`), enabled: action === "approve" });
  const mutation = useMutation({
    mutationFn: (operation: string) => operation === "reject"
      ? api.post(`/alerts/${request.alertaId}/reject`, { motivo: reason.trim() })
      : api.post(`/alerts/${request.alertaId}/${operation}`),
    onSuccess: (_, operation) => {
      for (const key of ["solicitudes", "alerts", "solicitud", "request-detail", "products", "reports", "despachos", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      setAction(null); setReason("");
      toast.success(operation === "approve" ? "Solicitud aprobada y ejecutada" : operation === "reject" ? "Solicitud rechazada" : "Solicitud cancelada");
    },
    onError: error => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo actualizar la solicitud."),
  });
  const close = () => { if (!mutation.isPending) { setAction(null); setReason(""); } };
  // Let the row menu release focus before a dialog takes it.
  const selectAction = (value: string) => { if (panel) setAction(value); else setTimeout(() => setAction(value), 0); };
  const items = [
    ...(own && request.estado === "PENDIENTE" && request.alertaId ? [{ label: "Cancelar solicitud", onSelect: () => selectAction("cancel"), destructive: true }] : []),
    ...(own && request.estado === "DEVUELTA" ? [{ label: "Corregir", onSelect: () => selectAction("correct"), destructive: false }] : []),
  ];
  return <>
    {panel ? <>
      {items.map(item => <Button key={item.label} variant={item.destructive ? "destructive" : "outline"} onClick={item.onSelect}>{item.label}</Button>)}
      {canReview && <><Button onClick={() => setAction("approve")}>Aprobar</Button><Button variant="destructive" onClick={() => setAction("reject")}>Rechazar</Button><Button variant="outline" onClick={() => setAction("return")}>Devolver para corrección</Button></>}
    </> : items.length > 0 && <ActionMenu label={`Acciones ${request.referencia}`} items={items} />}
    <ConfirmDialog open={action === "cancel"} onClose={close} onConfirm={() => mutation.mutate("cancel")} title="Cancelar solicitud" description="Esta solicitud ya no podrá aprobarse." confirmLabel="Confirmar cancelación" destructive loading={mutation.isPending} />
    {correct.item && <CorrectionDialog key={correct.key} open={correct.open} id={correct.item} onClose={close} />}
    {returned.item && <ReturnDialog key={returned.key} open={returned.open} alertId={returned.item} onClose={close} />}
    <Modal open={action === "reject"} onClose={close} onSubmit={event => { event.preventDefault(); if (reason.trim()) mutation.mutate("reject"); }}>
      <ModalHeader><ModalTitle>Rechazar solicitud</ModalTitle><ModalDescription>Indica el motivo para el solicitante.</ModalDescription></ModalHeader>
      <ModalBody><Textarea label="Motivo" required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></ModalBody>
      <ModalFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={close}>Volver</Button><Button type="submit" variant="destructive" loading={mutation.isPending} disabled={!reason.trim()}>Confirmar rechazo</Button></ModalFooter>
    </Modal>
    <Modal open={action === "approve"} onClose={close}>
      <ModalHeader><ModalTitle>Aprobar solicitud</ModalTitle><ModalDescription>Revisa los cambios antes de ejecutar la operación. La disponibilidad se valida nuevamente al aprobar.{own && <span className="mt-2 block font-medium text-amber-900">Estás aprobando tu propia solicitud; quedará marcada como autoaprobada.</span>}</ModalDescription></ModalHeader>
      <ModalBody>{approval.item && <RequestPreview key={approval.key} id={approval.item} open={approval.open} />}</ModalBody>
      <ModalFooter><Button variant="outline" disabled={mutation.isPending} onClick={close}>Volver</Button><Button loading={mutation.isPending} disabled={preview.isPending || preview.isFetching || !!preview.error || !preview.data?.data.previewDisponible || preview.data?.data.preview?.ejecutable === false} onClick={() => mutation.mutate("approve")}>Confirmar aprobación</Button></ModalFooter>
    </Modal>
  </>;
}
