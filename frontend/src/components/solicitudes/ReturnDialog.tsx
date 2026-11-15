import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import * as Dialog from "@radix-ui/react-dialog";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { api, ApiError } from "@/lib/api";
import { toast } from "@/components/ui/Toast";

export function ReturnDialog({ alertId, onClose }: { alertId: string; onClose: () => void }) {
  const [comentario, setComentario] = useState("");
  const inputId = useId();
  const qc = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => api.post(`/alerts/${alertId}/return`, { comentario: comentario.trim() }),
    onSuccess: () => {
      for (const key of ["alerts", "solicitudes", "solicitud", "request-detail", "reports", "my-dashboard"]) void qc.invalidateQueries({ queryKey: [key] });
      toast.success("Solicitud devuelta para corrección"); onClose();
    },
    onError: error => toast.error(error instanceof ApiError ? error.problem.detail : "No se pudo devolver la solicitud."),
  });
  return <Modal open onClose={() => { if (!mutation.isPending) onClose(); }}>
    <ModalHeader><Dialog.Title>Devolver para corrección</Dialog.Title><Dialog.Description>Indica qué debe corregir el solicitante antes de volver a enviarla.</Dialog.Description></ModalHeader>
    <ModalBody>
      <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (comentario.trim()) mutation.mutate(); }}>
        <label htmlFor={inputId} className="block text-sm font-medium text-gray-800">Comentario obligatorio</label>
        <textarea id={inputId} required maxLength={500} rows={5} value={comentario} onChange={e => setComentario(e.target.value)} className="block w-full rounded-btn border p-3" />
        <p className="text-xs text-gray-600">{comentario.length}/500 caracteres</p>
        <div className="flex flex-wrap justify-end gap-3"><Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Cancelar</Button><Button type="submit" loading={mutation.isPending} disabled={!comentario.trim()}>Confirmar devolución</Button></div>
      </form>
    </ModalBody>
  </Modal>;
}
