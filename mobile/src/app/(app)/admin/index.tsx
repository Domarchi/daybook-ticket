import { useRouter } from 'expo-router';
import { ClipboardList, Link2, MessageSquareQuote, Settings2, UserCheck } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { WorkspaceGate, type WorkspaceData } from '@/data';
import { LinkRow } from '@/features/link-row';
import { canManage } from '@/features/people/model';
import { space, useTheme } from '@/theme';
import { Header, Notice, Screen, SectionLabel, Txt } from '@/ui';

export default function Administration() {
  return <WorkspaceGate>{data => <Hub data={data} />}</WorkspaceGate>;
}

/** The workspace's administration from the phone: what makes sense on a small screen, as on the web. */
function Hub({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const admin = canManage(data.viewer.role);
  if (data.viewer.role === 'client')
    return (
      <Screen top={<Header title="Administración" />}>
        <Notice text="La administración es para el equipo." />
      </Screen>
    );
  const pending = data.members.filter(member => member.status === 'invited').length;
  return (
    <Screen edges={['top', 'left', 'right', 'bottom']} top={<Header title="Administración" />}>
      <View style={styles.group}>
        <SectionLabel label="El equipo" />
        <LinkRow
          icon={<UserCheck size={20} color={colors.brand} />}
          title="Disponibilidad"
          detail="Quién recibe tickets nuevos y cuántos puede atender"
          onPress={() => router.push('/admin/disponibilidad')}
        />
        <LinkRow
          icon={<MessageSquareQuote size={20} color={colors.brand} />}
          title="Respuestas guardadas"
          detail={admin ? 'Crear y editar las respuestas del equipo' : 'Las respuestas que usa el equipo'}
          onPress={() => router.push('/admin/respuestas')}
        />
      </View>
      {admin ? (
        <View style={styles.group}>
          <SectionLabel label="Accesos" />
          <LinkRow
            icon={<Link2 size={20} color={colors.brand} />}
            title="Enlaces de invitación"
            detail={pending ? `${pending} sin activar: renueva y comparte sus enlaces` : 'Renueva y comparte enlaces'}
            onPress={() => router.push('/admin/enlaces')}
          />
          <LinkRow
            icon={<ClipboardList size={20} color={colors.brand} />}
            title="Registro por formulario"
            detail="Revisa quién pidió acceso y decide"
            onPress={() => router.push('/admin/registro')}
          />
        </View>
      ) : null}
      {admin ? (
        <View style={styles.group}>
          <SectionLabel label="Espacio" />
          <LinkRow
            icon={<Settings2 size={20} color={colors.brand} />}
            title="Ajustes del espacio"
            detail="Nombre, departamentos y responsables de los avisos"
            onPress={() => router.push('/admin/ajustes')}
          />
        </View>
      ) : null}
      <Txt variant="meta" color="textMuted">
        Horarios y plazos, reparto automático, automatizaciones, funciones del espacio, respaldos e importación por
        planilla siguen en la web.
      </Txt>
    </Screen>
  );
}

const styles = StyleSheet.create({ group: { gap: space[2] } });
