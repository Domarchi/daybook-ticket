import { useRouter } from 'expo-router';
import { PackagePlus, Search, UserRound, Wrench } from 'lucide-react-native';
import { useCallback, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { z } from 'zod';

import { useAttachments } from '@/attachments/use-attachments';
import {
  PRIORITY_BY_REQUESTER,
  PRIORITY_LABELS,
  REQUIREMENTS,
  creationPriorityHint,
  equipmentSchema,
  ticketSchema,
  useLoad,
  useOperationId,
  useWorkspace,
  type Member,
  type RequirementId,
  type Ticket,
  type WorkspaceData,
} from '@/data';
import { fonts, radius, space, useTheme } from '@/theme';
import { Avatar, Button, Chip, Field, Header, Notice, Screen, Txt } from '@/ui';

import { ChoiceRow, EquipmentOption, KindOption, StepLabel } from './form-parts';
import { PhotoButtons, PhotoStrip } from './photo-tray';

const createdSchema = z.object({ ticket: ticketSchema });
const assignedSchema = z.object({
  equipment: z.array(equipmentSchema.extend({ assignedMemberId: z.string().nullish() })),
});
const PRIORITIES: Ticket['priority'][] = ['low', 'normal', 'high', 'urgent'];
/** «Automático según reglas» leaves the choice to the assignment rules, as on the web. */
const AUTO = '__auto__';

/** Who a client is, in one line: their email, their company and whether they already entered. */
export function clientDetail(member: Member, companies: WorkspaceData['companies']): string {
  const company = companies.find(item => item.id === member.customerCompanyId)?.name;
  return [member.email, company, member.status === 'invited' ? 'invitación pendiente' : null]
    .filter(Boolean)
    .join(' · ');
}

/** Clients whose name, email or company contain every word typed, accents and case aside. */
export function matchClients(members: Member[], companies: WorkspaceData['companies'], query: string): Member[] {
  const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  return members
    .filter(member => member.role === 'client' && (member.status === 'active' || member.status === 'invited'))
    .filter(member => {
      const haystack = fold(`${member.name} ${clientDetail(member, companies)}`);
      return words.every(word => haystack.includes(word));
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

/**
 * A ticket the support team opens on behalf of someone: a client of the workspace, or a person without an account
 * (by name and email). The same fields as the web form: kind, the client's equipment, area, priority and who takes it.
 */
export function StaffNewTicket({ data }: { data: WorkspaceData }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { request, refresh } = useWorkspace();
  const operationId = useOperationId();
  const photos = useAttachments('request');
  const departments = data.settings.departments;
  const staff = data.members.filter(member => member.role !== 'client' && member.status === 'active');

  const [query, setQuery] = useState('');
  const [requesterId, setRequesterId] = useState<string | null>(null);
  const [other, setOther] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [kind, setKind] = useState<'fault' | 'requirement'>('fault');
  const [requirement, setRequirement] = useState<RequirementId>('equipment');
  const [assetChoice, setAssetChoice] = useState<{ requesterId: string; assetId: string | null } | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [department, setDepartment] = useState(departments[0] ?? '');
  // F2: null is «Según el solicitante»: no priority is sent and the server derives it from the requester's category.
  const [priority, setPriority] = useState<Ticket['priority'] | null>(null);
  const [assignee, setAssignee] = useState<string>(AUTO);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requester = data.members.find(member => member.id === requesterId) ?? null;
  const matches = matchClients(data.members, data.companies, query).slice(0, 6);

  const loadEquipment = useCallback(
    async () =>
      (
        await request('/api/equipment?filter=assigned', {
          schema: assignedSchema,
          headers: { 'x-daybook-member-id': data.viewer.id },
        })
      ).data?.equipment ?? [],
    [request, data.viewer.id],
  );
  const equipment = useLoad(loadEquipment);
  const theirs = requester ? (equipment.data ?? []).filter(item => item.assignedMemberId === requester.id) : [];
  // With a single piece of equipment it starts selected, as in the client's own form.
  const assetId =
    requester && assetChoice?.requesterId === requester.id
      ? assetChoice.assetId
      : theirs.length === 1
        ? theirs[0].id
        : null;
  const askEquipment = kind === 'fault' && theirs.length > 0;

  const emailValid = /^\S+@\S+\.\S+$/.test(email.trim());
  const whoError = touched && !requester && !other ? 'Elige un cliente o escribe los datos de la persona.' : null;
  const nameError = touched && other && !name.trim() ? 'Escribe el nombre de quien pide.' : null;
  const emailError = touched && other && !emailValid ? 'Escribe un correo válido.' : null;
  const subjectError = touched && !subject.trim() ? 'Resume la solicitud en una frase.' : null;
  const bodyError = touched && !body.trim() ? 'Cuenta qué pasa, desde cuándo y qué se probó.' : null;

  async function submit() {
    setTouched(true);
    setError(null);
    if (!requester && !(other && name.trim() && emailValid)) return;
    if (!subject.trim() || !body.trim()) return;
    if (photos.blocked) {
      setError(photos.uploading ? 'Espera a que terminen de subir las fotos.' : 'Quita la foto que no se pudo subir.');
      return;
    }
    const payload = {
      subject: subject.trim(),
      body: body.trim(),
      bodyFormat: 'plain' as const,
      department,
      // Only a priority picked by hand is sent; the server then marks it «Manual».
      ...(priority ? { priority } : {}),
      ...(requester
        ? { requesterMemberId: requester.id }
        : { requesterName: name.trim(), requesterEmail: email.trim() }),
      ...(assignee === AUTO ? {} : { assigneeMemberId: assignee || null }),
      ...(kind === 'requirement' ? { requirement } : {}),
      ...(askEquipment && assetId ? { assetId } : {}),
      ...photos.payload(),
    };
    setBusy(true);
    try {
      const result = await request('/api/tickets', {
        method: 'POST',
        body: { ...payload, operationId: operationId(JSON.stringify(payload)) },
        schema: createdSchema,
      });
      await refresh();
      if (result.data) router.replace(`/atender/${result.data.ticket.id}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos crear el ticket.');
    } finally {
      setBusy(false);
    }
  }

  let step = 0;
  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Screen
        edges={['top', 'left', 'right', 'bottom']}
        top={<Header title="Nuevo ticket" />}
        bottom={
          <View style={styles.bottom}>
            <Button
              label={busy ? 'Creando' : photos.uploading ? 'Subiendo fotos' : 'Crear ticket'}
              busy={busy}
              disabled={photos.uploading}
              onPress={() => void submit()}
            />
          </View>
        }
      >
        <View style={styles.group}>
          <StepLabel step={++step} label="¿Para quién es?" />
          {requester ? (
            <>
              <ChoiceRow
                icon={<Avatar name={requester.name} size={32} />}
                title={requester.name}
                detail={clientDetail(requester, data.companies)}
                selected
                onPress={() => undefined}
              />
              <LinkButton
                label="Cambiar cliente"
                onPress={() => {
                  setRequesterId(null);
                  setAssetChoice(null);
                }}
              />
            </>
          ) : other ? (
            <>
              <Field label="Nombre" value={name} onChangeText={setName} error={nameError} editable={!busy} />
              <Field
                label="Correo"
                value={email}
                onChangeText={setEmail}
                error={emailError}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
              />
              <LinkButton label="Elegir un cliente con cuenta" onPress={() => setOther(false)} />
            </>
          ) : (
            <>
              <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                <Search size={20} color={colors.textMuted} />
                <TextInput
                  accessibilityLabel="Buscar cliente"
                  testID="campo-cliente"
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
              {matches.map(member => (
                <ChoiceRow
                  key={member.id}
                  icon={<Avatar name={member.name} size={32} />}
                  title={member.name}
                  detail={clientDetail(member, data.companies)}
                  selected={false}
                  onPress={() => {
                    setRequesterId(member.id);
                    setQuery('');
                  }}
                />
              ))}
              {query && !matches.length ? (
                <Txt variant="meta" color="textMuted">
                  Ningún cliente coincide con «{query}».
                </Txt>
              ) : null}
              <ChoiceRow
                icon={<UserRound size={20} color={colors.textMuted} />}
                title="Otra persona"
                detail="Alguien sin cuenta: escribes su nombre y correo"
                selected={false}
                onPress={() => setOther(true)}
              />
              {whoError ? (
                <Txt variant="meta" color="danger">
                  {whoError}
                </Txt>
              ) : null}
            </>
          )}
        </View>

        <View style={styles.group}>
          <StepLabel step={++step} label="¿Qué necesita?" />
          <View style={styles.kinds}>
            <KindOption
              icon={<Wrench size={22} color={colors.brand} />}
              title="Una falla o consulta"
              hint="Algo no funciona o hay una duda"
              selected={kind === 'fault'}
              onPress={() => setKind('fault')}
            />
            <KindOption
              icon={<PackagePlus size={22} color={colors.brand} />}
              title="Un requerimiento"
              hint="Un equipo, una cuenta o un permiso"
              selected={kind === 'requirement'}
              onPress={() => setKind('requirement')}
            />
          </View>
          {kind === 'requirement' ? (
            <View style={styles.chips}>
              {REQUIREMENTS.map(item => (
                <Chip
                  key={item.id}
                  label={item.label}
                  selected={requirement === item.id}
                  onPress={() => setRequirement(item.id)}
                />
              ))}
            </View>
          ) : null}
        </View>

        {askEquipment && requester ? (
          <View style={styles.group}>
            <StepLabel step={++step} label="¿Sobre qué equipo?" />
            {theirs.map(item => (
              <EquipmentOption
                key={item.id}
                item={item}
                selected={assetId === item.id}
                onPress={() => setAssetChoice({ requesterId: requester.id, assetId: item.id })}
              />
            ))}
            <EquipmentOption
              item={null}
              selected={assetId === null}
              onPress={() => setAssetChoice({ requesterId: requester.id, assetId: null })}
            />
          </View>
        ) : null}

        <View style={styles.group}>
          <StepLabel step={++step} label="Detalle" />
          <Field
            label="Asunto"
            testID="campo-asunto"
            value={subject}
            onChangeText={setSubject}
            error={subjectError}
            placeholder="Resume la solicitud en una frase"
            maxLength={160}
            editable={!busy}
          />
          <Field
            label="Descripción"
            testID="campo-descripcion"
            value={body}
            onChangeText={setBody}
            error={bodyError}
            placeholder="Qué falla, desde cuándo y qué se ha probado."
            multiline
            maxLength={20000}
            editable={!busy}
          />
          <View style={styles.sub}>
            <Txt variant="meta" weight="semibold" color="textSoft">
              Fotos (opcional)
            </Txt>
            <PhotoStrip controls={photos} />
            <PhotoButtons controls={photos} />
          </View>
        </View>

        <View style={styles.group}>
          <StepLabel step={++step} label="Cómo se atiende" />
          {departments.length > 1 ? (
            <ChipGroup label="Área">
              {departments.map(item => (
                <Chip key={item} label={item} selected={department === item} onPress={() => setDepartment(item)} />
              ))}
            </ChipGroup>
          ) : null}
          <ChipGroup label="Prioridad">
            <Chip label={PRIORITY_BY_REQUESTER} selected={priority === null} onPress={() => setPriority(null)} />
            {PRIORITIES.map(item => (
              <Chip
                key={item}
                label={PRIORITY_LABELS[item]}
                selected={priority === item}
                onPress={() => setPriority(item)}
              />
            ))}
          </ChipGroup>
          {requester || other || priority ? (
            // Announced when it changes (the requester or the choice), as the web's role="status".
            <Txt variant="meta" color="textMuted" accessibilityLiveRegion="polite">
              {creationPriorityHint({ requester, chosen: priority })}
            </Txt>
          ) : null}
          <ChipGroup label="Responsable">
            <Chip label="Automático" selected={assignee === AUTO} onPress={() => setAssignee(AUTO)} />
            <Chip label="Sin asignar" selected={assignee === ''} onPress={() => setAssignee('')} />
            {staff.map(member => (
              <Chip
                key={member.id}
                label={member.id === data.viewer.id ? 'Yo' : member.name}
                selected={assignee === member.id}
                onPress={() => setAssignee(member.id)}
              />
            ))}
          </ChipGroup>
        </View>
        {error ? <Notice text={error} /> : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={styles.sub} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Txt variant="meta" weight="semibold" color="textSoft">
        {label}
      </Txt>
      <View style={styles.chips}>{children}</View>
    </View>
  );
}

function LinkButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" hitSlop={8} style={styles.link} onPress={onPress}>
      <Txt weight="semibold" style={[styles.underline, { textDecorationColor: colors.text }]}>
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  group: { gap: space[3] },
  sub: { gap: space[2] },
  kinds: { flexDirection: 'row', gap: space[3] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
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
  link: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  underline: { textDecorationLine: 'underline' },
  bottom: { gap: space[2], paddingHorizontal: 20, paddingTop: space[3], paddingBottom: space[3] },
});
