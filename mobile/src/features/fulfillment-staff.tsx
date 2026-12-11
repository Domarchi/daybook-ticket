import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  DELAY_REASONS,
  EQUIPMENT_KINDS,
  REQUIREMENTS,
  STAGE_DESCRIPTIONS,
  STAGE_LABELS,
  TRACK_STAGES,
  stageNeedsReason,
  stageOptions,
  type DelayReason,
  type EquipmentKind,
  type FulfillmentView,
  type Stage,
} from '@/data';
import { longDate } from '@/format/time';
import { space } from '@/theme';
import { Badge, Button, Card, Chip, Field, Notice, Sheet, Steps, Txt } from '@/ui';

const SHORT_STAGES = ['Solicitado', 'En gestión', 'Listo', 'Entregado'] as const;

/** «2026-12-10» plus `days`, as a calendar date (no time zone involved). */
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + days));
  return next.toISOString().slice(0, 10);
}

export type FulfillmentChange =
  | { action: 'stage'; stage: Stage; reason: string | null }
  | { action: 'delay'; reason: DelayReason; note: string | null; newExpectedOn: string }
  | { action: 'date'; expectedOn: string }
  | { action: 'deliver'; assetTag: string | null; kind: string | null; serial: string | null; model: string | null };

type Mode = 'stage' | 'delay' | 'date' | 'deliver';

/**
 * A requirement as the team works it: where it stands, its committed date, and the moves the web allows (change
 * stage, report a delay, set the date, deliver). The client sees the same line, without these buttons.
 */
export function StaffRequirement({
  view,
  onStart,
  onChange,
}: {
  view: FulfillmentView;
  onStart: () => Promise<void>;
  onChange: (change: FulfillmentChange) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tracked = view.fulfillment;
  const requirement = REQUIREMENTS.find(item => item.id === view.requirement)?.label;

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
      setMode(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No pudimos guardar el cambio.');
    } finally {
      setBusy(false);
    }
  }

  if (!tracked) {
    if (!view.canStart) return null;
    return (
      <Card style={styles.card}>
        <Txt weight="semibold">Este ticket pide {requirement ? `«${requirement}»` : 'algo'}</Txt>
        <Txt variant="meta" color="textMuted">
          Síguelo como requerimiento para que el cliente vea en qué etapa va y cuándo llega.
        </Txt>
        {error ? <Notice text={error} /> : null}
        <Button
          label={busy ? 'Iniciando' : 'Seguir como requerimiento'}
          variant="secondary"
          busy={busy}
          onPress={() => void run(onStart)}
        />
      </Card>
    );
  }

  const options = stageOptions(tracked.stage);
  const open = options.length > 0;
  const today = view.today ?? new Date().toISOString().slice(0, 10);
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Txt variant="caption" weight="semibold" color="textMuted" style={styles.fill}>
          REQUERIMIENTO{requirement ? ` · ${requirement.toUpperCase()}` : ''}
        </Txt>
        {tracked.overdue ? <Badge label="Atrasado" tone="danger" /> : null}
      </View>
      <Txt weight="semibold">{STAGE_LABELS[tracked.stage]}</Txt>
      <Txt variant="meta" color="textMuted">
        {STAGE_DESCRIPTIONS[tracked.stage]}
        {tracked.expectedOn ? ` Fecha comprometida: ${longDate(tracked.expectedOn)}.` : ' Sin fecha comprometida.'}
        {tracked.stage === 'delivered' && view.deliveredAssetTag ? ` Equipo ${view.deliveredAssetTag}.` : ''}
      </Txt>
      {tracked.stage === 'cancelled' ? null : (
        <Steps labels={SHORT_STAGES} current={TRACK_STAGES.indexOf(tracked.stage as (typeof TRACK_STAGES)[number])} />
      )}
      {error && !mode ? <Notice text={error} /> : null}
      {open ? (
        <View style={styles.actions}>
          {options.includes('delivered') ? <Button label="Entregar" onPress={() => setMode('deliver')} /> : null}
          <View style={styles.row}>
            <View style={styles.fill}>
              <Button label="Cambiar etapa" variant="secondary" onPress={() => setMode('stage')} />
            </View>
            <View style={styles.fill}>
              <Button
                label={tracked.expectedOn ? 'Informar retraso' : 'Poner fecha'}
                variant="secondary"
                onPress={() => setMode(tracked.expectedOn ? 'delay' : 'date')}
              />
            </View>
          </View>
        </View>
      ) : null}
      {mode === 'stage' ? (
        <StageSheet
          from={tracked.stage}
          options={options.filter(stage => stage !== 'delivered')}
          busy={busy}
          error={error}
          onClose={() => setMode(null)}
          onSave={(stage, reason) => void run(() => onChange({ action: 'stage', stage, reason }))}
        />
      ) : mode === 'delay' ? (
        <DelaySheet
          today={today}
          busy={busy}
          error={error}
          onClose={() => setMode(null)}
          onSave={(reason, note, day) =>
            void run(() => onChange({ action: 'delay', reason, note, newExpectedOn: day }))
          }
        />
      ) : mode === 'date' ? (
        <DateSheet
          today={today}
          busy={busy}
          error={error}
          onClose={() => setMode(null)}
          onSave={day => void run(() => onChange({ action: 'date', expectedOn: day }))}
        />
      ) : mode === 'deliver' ? (
        <DeliverSheet
          equipment={view.requirement === 'equipment'}
          busy={busy}
          error={error}
          onClose={() => setMode(null)}
          onSave={delivery => void run(() => onChange({ action: 'deliver', ...delivery }))}
        />
      ) : null}
    </Card>
  );
}

function StageSheet({
  from,
  options,
  busy,
  error,
  onClose,
  onSave,
}: {
  from: Stage;
  options: Stage[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (stage: Stage, reason: string | null) => void;
}) {
  const [stage, setStage] = useState<Stage | null>(options[0] ?? null);
  const [reason, setReason] = useState('');
  const needsReason = stage ? stageNeedsReason(from, stage) : false;
  const missing = needsReason && !reason.trim();
  return (
    <Sheet
      visible
      title="Cambiar etapa"
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Guardando' : 'Guardar'}
          busy={busy}
          disabled={!stage || missing}
          onPress={() => stage && onSave(stage, reason.trim() || null)}
        />
      }
    >
      <Txt variant="meta" color="textMuted">
        Ahora está en «{STAGE_LABELS[from]}». Para entregar usa «Entregar».
      </Txt>
      <View style={styles.chips}>
        {options.map(item => (
          <Chip key={item} label={STAGE_LABELS[item]} selected={stage === item} onPress={() => setStage(item)} />
        ))}
      </View>
      {needsReason ? (
        <Field
          label={stage === 'cancelled' ? '¿Por qué se cancela?' : '¿Por qué vuelve a «En gestión»?'}
          value={reason}
          onChangeText={setReason}
          maxLength={500}
          multiline
          hint="El cliente lo verá en el seguimiento."
        />
      ) : null}
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

/** Quick dates from the workspace's today, so nobody has to type one on a phone. */
function DayChips({ today, value, onChange }: { today: string; value: string; onChange: (day: string) => void }) {
  const days = [
    { label: 'Mañana', day: addDays(today, 1) },
    { label: 'En 3 días', day: addDays(today, 3) },
    { label: 'En 1 semana', day: addDays(today, 7) },
    { label: 'En 2 semanas', day: addDays(today, 14) },
  ];
  return (
    <View style={styles.chips}>
      {days.map(item => (
        <Chip key={item.day} label={item.label} selected={value === item.day} onPress={() => onChange(item.day)} />
      ))}
    </View>
  );
}

function DateField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field
      label="Fecha (AAAA-MM-DD)"
      value={value}
      onChangeText={onChange}
      keyboardType="numbers-and-punctuation"
      autoCorrect={false}
      maxLength={10}
      hint={/^\d{4}-\d{2}-\d{2}$/.test(value) ? longDate(value) : 'Elige una opción o escribe la fecha.'}
    />
  );
}

function DelaySheet({
  today,
  busy,
  error,
  onClose,
  onSave,
}: {
  today: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (reason: DelayReason, note: string | null, day: string) => void;
}) {
  const [reason, setReason] = useState<DelayReason | null>(null);
  const [note, setNote] = useState('');
  const [day, setDay] = useState('');
  const ready = reason && /^\d{4}-\d{2}-\d{2}$/.test(day) && (reason !== 'other' || note.trim());
  return (
    <Sheet
      visible
      title="Informar retraso"
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Guardando' : 'Informar retraso'}
          busy={busy}
          disabled={!ready}
          onPress={() => reason && onSave(reason, note.trim() || null, day)}
        />
      }
    >
      <Txt variant="meta" weight="semibold" color="textSoft">
        Motivo
      </Txt>
      <View style={styles.chips}>
        {DELAY_REASONS.map(item => (
          <Chip key={item.id} label={item.label} selected={reason === item.id} onPress={() => setReason(item.id)} />
        ))}
      </View>
      <Field
        label={reason === 'other' ? 'Explica el motivo' : 'Nota (opcional)'}
        value={note}
        onChangeText={setNote}
        maxLength={500}
        multiline
      />
      <Txt variant="meta" weight="semibold" color="textSoft">
        Nueva fecha comprometida
      </Txt>
      <DayChips today={today} value={day} onChange={setDay} />
      <DateField value={day} onChange={setDay} />
      <Txt variant="caption" color="textMuted">
        El cliente verá el retraso, su motivo y la nueva fecha.
      </Txt>
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

function DateSheet({
  today,
  busy,
  error,
  onClose,
  onSave,
}: {
  today: string;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (day: string) => void;
}) {
  const [day, setDay] = useState('');
  return (
    <Sheet
      visible
      title="Fecha comprometida"
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Guardando' : 'Guardar fecha'}
          busy={busy}
          disabled={!/^\d{4}-\d{2}-\d{2}$/.test(day)}
          onPress={() => onSave(day)}
        />
      }
    >
      <DayChips today={today} value={day} onChange={setDay} />
      <DateField value={day} onChange={setDay} />
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

function DeliverSheet({
  equipment,
  busy,
  error,
  onClose,
  onSave,
}: {
  equipment: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (delivery: {
    assetTag: string | null;
    kind: string | null;
    serial: string | null;
    model: string | null;
  }) => void;
}) {
  const [assetTag, setAssetTag] = useState('');
  const [kind, setKind] = useState<EquipmentKind>('computer');
  const [serial, setSerial] = useState('');
  const [model, setModel] = useState('');
  const ready = !equipment || (assetTag.trim() && serial.trim());
  return (
    <Sheet
      visible
      title="Entregar"
      onClose={onClose}
      footer={
        <Button
          label={busy ? 'Entregando' : 'Marcar entregado'}
          busy={busy}
          disabled={!ready}
          onPress={() =>
            onSave(
              equipment
                ? { assetTag: assetTag.trim(), kind, serial: serial.trim(), model: model.trim() || null }
                : { assetTag: null, kind: null, serial: null, model: null },
            )
          }
        />
      }
    >
      <Txt variant="meta" color="textMuted">
        {equipment
          ? 'El equipo queda registrado y asignado a quien lo pidió. El ticket queda solucionado y el cliente recibe la encuesta.'
          : 'El ticket queda solucionado y el cliente recibe la encuesta de satisfacción.'}
      </Txt>
      {equipment ? (
        <>
          <Field
            label="ID del equipo"
            hint="La etiqueta de inventario, por ejemplo NB-0231."
            value={assetTag}
            onChangeText={setAssetTag}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <View style={styles.chips}>
            {EQUIPMENT_KINDS.map(item => (
              <Chip key={item.id} label={item.label} selected={kind === item.id} onPress={() => setKind(item.id)} />
            ))}
          </View>
          <Field
            label="Número de serie"
            value={serial}
            onChangeText={setSerial}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          <Field label="Marca y modelo (opcional)" value={model} onChangeText={setModel} />
        </>
      ) : null}
      {error ? <Notice text={error} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[2], padding: space[4] },
  head: { flexDirection: 'row', alignItems: 'center', gap: space[2] },
  fill: { flex: 1 },
  actions: { gap: space[2], marginTop: space[2] },
  row: { flexDirection: 'row', gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
});
