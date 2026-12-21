import { Textarea } from "@/components/ui/Textarea";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Modal, ModalHeader, ModalBody, ModalFooter, ModalTitle, ModalDescription } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";

export function ReturnDialog({ alertId, open = true, onClose }: { alertId: string; open?: boolean; onClose: () => void }) {
  const [comentario, setComentario] = useState("");
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api.post(`/alerts/${alertId}/return`, { comentario: comentario.trim() }),
    onSuccess: () => {
      for (const key of ["alerts", "solicitudes", "solicitud", "request-detail", "reports", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success("Solicitud devuelta para corrección"); onClose();
    },
    onError: error => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo devolver la solicitud."),
  });
  return <Modal open={open} onClose={() => { if (!mutation.isPending) onClose(); }} onSubmit={event => { event.preventDefault(); if (comentario.trim()) mutation.mutate(); }}>
    <ModalHeader><ModalTitle>Devolver para corrección</ModalTitle><ModalDescription>Indica qué debe corregir el solicitante antes de volver a enviarla.</ModalDescription></ModalHeader>
    <ModalBody className="space-y-4">
        <Textarea label="Comentario" required maxLength={500} rows={5} value={comentario} onChange={e => setComentario(e.target.value)} />
    </ModalBody>
    <ModalFooter><Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button><Button type="submit" loading={mutation.isPending} disabled={!comentario.trim()}>Confirmar devolución</Button></ModalFooter>
  </Modal>;
}
