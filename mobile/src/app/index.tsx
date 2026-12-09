import { Plus } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';

import { useTheme } from '@/theme';
import { Badge, BrandLockup, Button, Card, Field, Screen, TicketStub, Txt } from '@/ui';

/**
 * Component catalogue: the first screen while the app has no sign-in yet (it arrives with the next delivery).
 * It shows every base component with the family tokens, in whichever theme the phone uses.
 */
export default function Catalogue() {
  const { colors } = useTheme();
  const [subject, setSubject] = useState('');
  return (
    <Screen>
      <BrandLockup />
      <View style={{ gap: 4 }}>
        <Txt variant="display" weight="bold" accessibilityRole="header">
          Base de la app
        </Txt>
        <Txt color="textMuted">Componentes con el diseño de la familia Daybook.</Txt>
      </View>

      <View style={{ gap: 12 }}>
        <Button label="Nuevo ticket" icon={<Plus size={20} color={colors.actionText} />} />
        <Button label="Cancelar" variant="secondary" />
        <Button label="Cerrar ticket" variant="danger" />
        <Button label="Enviando" busy />
      </View>

      <View style={{ gap: 16 }}>
        <Field
          label="¿Qué pasa?"
          placeholder="Ej.: El notebook no enciende"
          value={subject}
          onChangeText={setSubject}
        />
        <Field label="Correo" value="rosa@" error="Escribe un correo completo." keyboardType="email-address" />
      </View>

      <Card style={{ padding: 16, gap: 12 }}>
        <Txt variant="caption" weight="semibold" color="textMuted">
          ESTADOS
        </Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Badge label="Recibido" tone="warning" />
          <Badge label="En revisión" tone="info" />
          <Badge label="Solucionado" tone="success" />
          <Badge label="Cerrado" tone="neutral" />
          <Badge label="Urgente" tone="danger" />
        </View>
      </Card>

      <View style={{ gap: 10 }}>
        <TicketStub
          number="#0042"
          title="El notebook no enciende después de la actualización"
          badge={<Badge label="En revisión" tone="info" />}
          trailing="Respondieron hace 20 min"
          accessibilityLabel="Ticket 0042: El notebook no enciende después de la actualización. En revisión."
        />
        <TicketStub
          number="#0044"
          title="Sin internet en la sala de reuniones"
          subtitle="Pedro Muñoz · Constructora Andes"
          badge={<Badge label="Urgente" tone="danger" />}
          trailing="Vence en 40 min"
          urgent
          accessibilityLabel="Ticket 0044: Sin internet en la sala de reuniones. Urgente, vence en 40 minutos."
        />
      </View>
    </Screen>
  );
}
