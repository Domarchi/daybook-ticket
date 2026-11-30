'use client';
import { daybookFetch } from '@/lib/browser-request';
import { useState, type FormEvent } from 'react';
import { CheckCircle2, Phone } from 'lucide-react';
import { contactPhoneProblem } from '../lib/contact-phone';
import './equipment-panel.css';

/**
 * «Confirma tu celular» in the client portal (launch, Phase 7): shown once, until the person confirms the contact mobile
 * the team registered (prefilled) or writes the right one. The support team uses it to call back about a ticket.
 */
export function ConfirmContactPhoneCard({
  memberId,
  phone,
  needed,
  onSaved,
}: {
  memberId: string;
  phone: string | null;
  needed: boolean;
  onSaved: () => Promise<unknown> | void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [done, setDone] = useState('');
  if (!needed)
    return done ? (
      <p className="confirm-equipment-done" role="status">
        <CheckCircle2 size={17} aria-hidden="true" />
        {done}
      </p>
    ) : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('phone') ?? '');
    const problem = contactPhoneProblem(value);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      const response = await daybookFetch('/api/contact-phone', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'X-Daybook-Member-Id': memberId },
        body: JSON.stringify({ phone: value }),
      });
      if (!response.ok) {
        const result: { error?: unknown } = await response.json().catch(() => ({}));
        throw new Error(typeof result.error === 'string' ? result.error : 'No se pudo guardar. Inténtalo de nuevo.');
      }
      setDone('Celular confirmado. ¡Gracias!');
      await onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar. Inténtalo de nuevo.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="confirm-equipment" aria-labelledby="confirm-phone-title">
      <h2 id="confirm-phone-title">
        <Phone size={17} aria-hidden="true" />
        Confirma tu celular
      </h2>
      <p>
        {phone
          ? 'Revisa que este sea tu celular actual. Si cambió, corrígelo: el equipo de soporte lo usa para contactarte por tus tickets.'
          : 'Escribe tu celular actual: el equipo de soporte lo usa para contactarte por tus tickets.'}
      </p>
      <form className="form confirm-equipment-form" onSubmit={event => void submit(event)} noValidate>
        <label>
          Celular
          <input
            name="phone"
            type="tel"
            required
            maxLength={40}
            inputMode="tel"
            autoComplete="tel"
            placeholder="+56 9 1234 5678"
            defaultValue={phone ?? ''}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'confirm-phone-error' : undefined}
            disabled={busy}
          />
        </label>
        <button className="primary" disabled={busy}>
          {phone ? 'Confirmar celular' : 'Guardar celular'}
        </button>
      </form>
      {error && (
        <p id="confirm-phone-error" role="alert" className="confirm-equipment-error">
          {error}
        </p>
      )}
    </section>
  );
}
