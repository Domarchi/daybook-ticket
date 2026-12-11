import { Minus, Plus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { WorkspaceGate, availabilitySchema, useLoad, useWorkspace, type Availability } from '@/data';
import { space, useTheme } from '@/theme';
import { Avatar, Card, Header, IconButton, Notice, Screen, Txt } from '@/ui';

export default function AvailabilityScreen() {
  return <WorkspaceGate>{() => <AvailabilityList />}</WorkspaceGate>;
}

/** «Disponibilidad del equipo» of the web: who gets new tickets from automatic assignment, and up to how many. */
function AvailabilityList() {
  const { request } = useWorkspace();
  const load = useCallback(
    async () => (await request('/api/agent-availability', { schema: availabilitySchema })).data?.agents ?? [],
    [request],
  );
  const agents = useLoad(load);
  const [error, setError] = useState<string | null>(null);

  async function change(agent: Availability, update: { available?: boolean; capacity?: number }) {
    setError(null);
    try {
      await request('/api/agent-availability', {
        method: 'PATCH',
        body: { memberId: agent.memberId, expectedVersion: agent.version, ...update },
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el cambio.');
    } finally {
      await agents.reload();
    }
  }

  return (
    <Screen
      edges={['top', 'left', 'right', 'bottom']}
      top={<Header title="Disponibilidad" />}
      onRefresh={agents.reload}
    >
      <Txt variant="meta" color="textMuted">
        El reparto automático solo entrega tickets a quien está disponible y no llegó a su límite de tickets en proceso.
      </Txt>
      {error ? <Notice text={error} /> : null}
      {agents.error && !agents.data ? <Notice text={agents.error} /> : null}
      {(agents.data ?? []).map(agent => (
        <AgentRow key={agent.memberId} agent={agent} onChange={update => void change(agent, update)} />
      ))}
    </Screen>
  );
}

function AgentRow({
  agent,
  onChange,
}: {
  agent: Availability;
  onChange: (update: { available?: boolean; capacity?: number }) => void;
}) {
  const { colors } = useTheme();
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Avatar name={agent.name} size={40} />
        <View style={styles.fill}>
          <Txt weight="semibold">{agent.name}</Txt>
          <Txt variant="meta" color="textMuted">
            {agent.openTickets === 1 ? '1 ticket en proceso' : `${agent.openTickets} tickets en proceso`}
          </Txt>
        </View>
        <Switch
          accessibilityLabel={`${agent.name} disponible`}
          value={agent.available}
          onValueChange={available => onChange({ available })}
          trackColor={{ true: colors.success, false: colors.border }}
        />
      </View>
      <View style={styles.row}>
        <Txt variant="meta" color="textMuted" style={styles.fill}>
          Límite de tickets en proceso
        </Txt>
        <IconButton
          label={`Bajar el límite de ${agent.name}`}
          disabled={agent.capacity <= 1}
          onPress={() => onChange({ capacity: agent.capacity - 1 })}
        >
          <Minus size={20} color={colors.text} />
        </IconButton>
        <Txt weight="semibold" style={styles.capacity} accessibilityLabel={`Límite: ${agent.capacity}`}>
          {agent.capacity}
        </Txt>
        <IconButton
          label={`Subir el límite de ${agent.name}`}
          disabled={agent.capacity >= 500}
          onPress={() => onChange({ capacity: agent.capacity + 1 })}
        >
          <Plus size={20} color={colors.text} />
        </IconButton>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  card: { gap: space[2], padding: space[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[3] },
  capacity: { minWidth: 32, textAlign: 'center' },
});
