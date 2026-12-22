import { useRouter } from 'expo-router';
import { Building, Search, UserPlus, Users } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';

import { WorkspaceGate, useWorkspace, type Member, type WorkspaceData } from '@/data';
import {
  ACCESS_LABELS,
  accessState,
  canManage,
  matchPeople,
  personDetail,
  type AccessState,
} from '@/features/people/model';
import { fonts, radius, space, useTheme } from '@/theme';
import { Avatar, Badge, Button, Chip, Empty, Field, Notice, PageTitle, Screen, Sheet, Txt } from '@/ui';

type Section = 'clients' | 'team' | 'companies';
const STATES: { id: AccessState | 'all'; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'active', label: 'Activos' },
  { id: 'invited', label: 'Pendientes' },
  { id: 'expired', label: 'Vencidas' },
  { id: 'revoked', label: 'Sin acceso' },
];

export default function People() {
  return <WorkspaceGate>{data => <PeopleScreen data={data} />}</WorkspaceGate>;
}

/** Clients, the support team and the companies, as on the web's «Clientes y accesos», «Equipo» and «Empresas». */
function PeopleScreen({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { refresh } = useWorkspace();
  const [section, setSection] = useState<Section>('clients');
  const [query, setQuery] = useState('');
  const [state, setState] = useState<AccessState | 'all'>('all');
  const manage = canManage(data.viewer.role);

  const clients = data.members.filter(member => member.role === 'client');
  const team = data.members.filter(member => member.role !== 'client');
  const pool = section === 'clients' ? clients : team;
  const shown = matchPeople(pool, data.companies, query).filter(
    member => state === 'all' || accessState(member) === state,
  );

  return (
    <Screen onRefresh={refresh}>
      <PageTitle title="Personas" subtitle="Quién tiene acceso a este espacio y a qué empresa pertenece." />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.row}
      >
        <Chip
          label={`Clientes ${clients.length}`}
          selected={section === 'clients'}
          onPress={() => setSection('clients')}
        />
        <Chip label={`Equipo ${team.length}`} selected={section === 'team'} onPress={() => setSection('team')} />
        <Chip
          label={`Empresas ${data.companies.length}`}
          selected={section === 'companies'}
          onPress={() => setSection('companies')}
        />
      </ScrollView>

      {section === 'companies' ? (
        <Companies data={data} manage={manage} />
      ) : (
        <>
          {manage ? (
            <Button
              label={section === 'clients' ? 'Invitar cliente' : 'Invitar al equipo'}
              icon={<UserPlus size={20} color={colors.actionText} />}
              onPress={() =>
                router.push({ pathname: '/invitar', params: { rol: section === 'clients' ? 'client' : 'agent' } })
              }
            />
          ) : null}
          <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Search size={20} color={colors.textMuted} />
            <TextInput
              accessibilityLabel="Buscar personas"
              testID="campo-personas"
              value={query}
              onChangeText={setQuery}
              placeholder="Nombre, correo o empresa"
              placeholderTextColor={colors.textMuted}
              autoCorrect={false}
              autoCapitalize="none"
              maxFontSizeMultiplier={2}
              style={[styles.searchInput, { color: colors.text }]}
            />
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.bleed}
            contentContainerStyle={styles.row}
          >
            {STATES.map(item => (
              <Chip key={item.id} label={item.label} selected={state === item.id} onPress={() => setState(item.id)} />
            ))}
          </ScrollView>
          <View style={styles.list}>
            {shown.map(member => (
              <PersonRow
                key={member.id}
                member={member}
                detail={personDetail(member, data.companies)}
                onPress={() => router.push(`/persona/${member.id}`)}
              />
            ))}
            {!shown.length ? (
              <Empty
                icon={<Users size={26} color={colors.brand} />}
                title={query || state !== 'all' ? 'Nadie coincide' : 'Aún no hay personas aquí'}
                text={query || state !== 'all' ? 'Prueba con otras palabras o con otro estado.' : undefined}
              />
            ) : null}
          </View>
        </>
      )}
    </Screen>
  );
}

function PersonRow({ member, detail, onPress }: { member: Member; detail: string; onPress: () => void }) {
  const { colors } = useTheme();
  const access = ACCESS_LABELS[accessState(member)];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${member.name}. ${detail}. ${access.label}.`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.person,
        { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
      ]}
    >
      <Avatar name={member.name} size={40} />
      <View style={styles.personText}>
        <Txt weight="semibold" numberOfLines={1}>
          {member.name}
        </Txt>
        {/* Two lines, as the web's rail: «Admin de empresa (propietario)» is never cut to «Admin de empresa (…». */}
        <Txt variant="meta" color="textMuted" numberOfLines={2}>
          {detail}
        </Txt>
        <Badge label={access.label} tone={access.tone} />
      </View>
    </Pressable>
  );
}

/** The client companies: how many clients each has; administrators add or rename them. */
function Companies({ data, manage }: { data: WorkspaceData; manage: boolean }) {
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = (id: string) =>
    data.members.filter(member => member.role === 'client' && member.customerCompanyId === id).length;
  const companies = [...data.companies].sort((a, b) => a.name.localeCompare(b.name, 'es'));

  async function save() {
    if (!editing?.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await request(editing.id ? `/api/companies/${editing.id}` : '/api/companies', {
        method: editing.id ? 'PATCH' : 'POST',
        body: { name: editing.name.trim() },
      });
      await refresh();
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar la empresa.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.list}>
      {manage ? (
        <Button
          label="Nueva empresa"
          icon={<Building size={20} color={colors.actionText} />}
          onPress={() => setEditing({ id: null, name: '' })}
        />
      ) : null}
      {companies.map(company => (
        <Pressable
          key={company.id}
          accessibilityRole={manage ? 'button' : 'text'}
          accessibilityLabel={`${company.name}. ${count(company.id)} clientes.${manage ? ' Toca para cambiar el nombre.' : ''}`}
          disabled={!manage}
          onPress={() => setEditing({ id: company.id, name: company.name })}
          style={({ pressed }) => [
            styles.person,
            { backgroundColor: pressed ? colors.surfaceHover : colors.surfaceRaised, borderColor: colors.borderSubtle },
          ]}
        >
          <View style={[styles.companyIcon, { backgroundColor: colors.brandSoft }]}>
            <Building size={20} color={colors.brand} />
          </View>
          <View style={styles.personText}>
            <Txt weight="semibold">{company.name}</Txt>
            <Txt variant="meta" color="textMuted">
              {count(company.id) === 1 ? '1 cliente' : `${count(company.id)} clientes`}
            </Txt>
          </View>
        </Pressable>
      ))}
      {!companies.length ? (
        <Empty icon={<Building size={26} color={colors.brand} />} title="Aún no hay empresas" />
      ) : null}
      {editing ? (
        <Sheet
          visible
          title={editing.id ? 'Cambiar nombre' : 'Nueva empresa'}
          onClose={() => setEditing(null)}
          footer={
            <Button
              label={busy ? 'Guardando' : 'Guardar'}
              busy={busy}
              disabled={!editing.name.trim()}
              onPress={() => void save()}
            />
          }
        >
          <Field
            label="Nombre de la empresa"
            value={editing.name}
            onChangeText={name => setEditing({ ...editing, name })}
            maxLength={160}
            autoFocus
          />
          {error ? <Notice text={error} /> : null}
        </Sheet>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bleed: { marginHorizontal: -20, flexGrow: 0 },
  row: { gap: 8, paddingHorizontal: 20 },
  list: { gap: 10 },
  search: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[2],
    paddingHorizontal: space[3],
    borderWidth: 1,
    borderRadius: radius.control,
  },
  searchInput: { flex: 1, minHeight: 46, fontFamily: fonts.regular, fontSize: 16 },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[3],
    padding: space[3],
    borderWidth: 1,
    borderRadius: radius.card,
  },
  personText: { flex: 1, gap: 4 },
  companyIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
