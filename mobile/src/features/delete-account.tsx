import { useRouter } from 'expo-router';
import { UserX } from 'lucide-react-native';
import { useState } from 'react';
import { z } from 'zod';

import { ticketSchema, useOperationId, useWorkspace, type WorkspaceData } from '@/data';
import { useTheme } from '@/theme';
import { Button, Field, Notice, Sheet, Txt } from '@/ui';

const createdSchema = z.object({ ticket: ticketSchema });

/** The request as a ticket for the support team: what is asked and who asks it, in the person's words. */
export function deletionRequest(viewer: WorkspaceData['viewer'], reason: string) {
  return {
    subject: 'Eliminar mi cuenta',
    body: [
      `Pido eliminar mi cuenta de Daybook Ticket (${viewer.email}) y mis datos personales.`,
      reason.trim() ? `Motivo: ${reason.trim()}` : null,
      'Solicitud enviada desde la app.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/**
 * «Eliminar mi cuenta», as the app stores ask: the person starts it from the app. The request reaches the support
 * team as a ticket (they are the ones who remove the account), and the person follows it there.
 */
export function DeleteAccount({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request } = useWorkspace();
  const operationId = useOperationId();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewer = data.viewer;
  const client = viewer.role === 'client';

  async function send() {
    setBusy(true);
    setError(null);
    const payload = {
      ...deletionRequest(viewer, reason),
      bodyFormat: 'plain' as const,
      department: data.settings.departments[0] ?? 'Soporte técnico',
      requirement: 'user_accounts' as const,
      ...(client ? {} : { requesterName: viewer.name, requesterEmail: viewer.email }),
    };
    try {
      const result = await request('/api/tickets', {
        method: 'POST',
        body: { ...payload, operationId: operationId(JSON.stringify(payload)) },
        schema: createdSchema,
      });
      setOpen(false);
      const id = result.data?.ticket.id;
      if (id) router.push(client ? `/ticket/${id}` : `/atender/${id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos enviar tu solicitud.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        label="Eliminar mi cuenta"
        variant="secondary"
        icon={<UserX size={20} color={colors.danger} />}
        onPress={() => setOpen(true)}
      />
      {open ? (
        <Sheet
          visible
          title="Eliminar mi cuenta"
          onClose={() => setOpen(false)}
          footer={
            <Button
              label={busy ? 'Enviando' : 'Pedir la eliminación'}
              variant="danger"
              busy={busy}
              onPress={() => void send()}
            />
          }
        >
          <Txt>
            Enviaremos tu solicitud al equipo de soporte como un ticket. Ellos eliminan tu cuenta y tus datos
            personales, y te avisan en ese mismo ticket.
          </Txt>
          <Txt variant="meta" color="textMuted">
            Después ya no podrás entrar: se borran tu contraseña y tus sesiones, y tu nombre, correo y celular se
            reemplazan por «Persona eliminada». Tus tickets quedan como registro de tu empresa, sin tu nombre.
          </Txt>
          <Field label="Motivo (opcional)" value={reason} onChangeText={setReason} multiline maxLength={1000} />
          {error ? <Notice text={error} /> : null}
        </Sheet>
      ) : null}
    </>
  );
}
