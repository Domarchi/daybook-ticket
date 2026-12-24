/**
 * F1 (m-6, SPEC L128 «Usuario: ve su cargo/área»): the person's own job title and area, discreetly, under the heading
 * of their account in the portal. It receives only those two texts: the category is the administration's and never
 * reaches this component (nor the portal's answers, lib/access.ts publicMember). Nothing to show, nothing rendered.
 */
export function OwnProfileAttributes({ jobTitle, areaName }: { jobTitle: string | null; areaName: string | null }) {
  if (!jobTitle && !areaName) return null;
  return (
    <section className="client-own-profile" aria-label="Mis datos">
      <dl>
        {jobTitle && (
          <div>
            <dt>Cargo</dt>
            <dd>{jobTitle}</dd>
          </div>
        )}
        {areaName && (
          <div>
            <dt>Área</dt>
            <dd>{areaName}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}
