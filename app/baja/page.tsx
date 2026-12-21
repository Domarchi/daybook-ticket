import { readOptOutToken } from '@/lib/control-campaigns-model';

export const dynamic = 'force-dynamic';

/** Landing for the opt-out link of informative emails. Confirming takes one click (a POST), never a mere visit. */
export default async function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ t?: string; listo?: string }>;
}) {
  const params = await searchParams;
  const valid = Boolean(params.t && readOptOutToken(process.env.BETTER_AUTH_SECRET || '', params.t));
  return (
    <main
      style={{ maxWidth: 520, margin: '64px auto', padding: '0 20px', fontFamily: 'var(--db-font-sans, sans-serif)' }}
    >
      <h1 style={{ fontSize: 24 }}>Comunicados informativos</h1>
      {params.listo ? (
        <p>
          Listo: no recibirás más comunicados informativos. Los avisos de servicio (mantenciones, seguridad) seguirán
          llegando.
        </p>
      ) : valid ? (
        <form method="post" action="/api/communications/unsubscribe">
          <input type="hidden" name="t" value={params.t} />
          <p>¿Dejar de recibir comunicados informativos? Los avisos de servicio seguirán llegando.</p>
          <button
            type="submit"
            style={{
              minHeight: 44,
              padding: '0 18px',
              borderRadius: 8,
              border: 0,
              background: '#11120f',
              color: '#f3efe4',
              fontWeight: 600,
            }}
          >
            No recibir más
          </button>
        </form>
      ) : (
        <p>El enlace no es válido o está incompleto.</p>
      )}
    </main>
  );
}
