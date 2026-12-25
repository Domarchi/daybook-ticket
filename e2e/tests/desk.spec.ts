import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { expectNoSeriousViolations } from '../support/axe';
import { readRunState } from '../support/state';
import { todayIn } from '../../lib/fulfillment-model';
import { ticketNumber } from '../../lib/ticket-number';
import { calculateTicketDueAt, readServicePolicySnapshot } from '../../lib/sla-policy';
import { productionTicketSql } from '../../lib/test-data';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { BASE_URL, DATABASE_URL, OWNER_EMAIL } from '../support/env';

const SUBJECT = 'No puedo imprimir la factura de octubre';
const REQUESTER = 'Andrea Molina';

async function createTicket(page: Page) {
  await page.getByRole('button', { name: 'Nuevo ticket' }).click();
  await page.getByLabel('Nombre del solicitante').fill(REQUESTER);
  await page.getByLabel('Correo electrónico').fill('andrea@example.test');
  await page.getByLabel('Asunto').fill(SUBJECT);
  await page
    .getByLabel('Descripción')
    .fill('La impresora muestra un error al enviar el documento desde el escritorio.');
  await page.getByRole('button', { name: 'Crear ticket' }).click();
}

/**
 * F6 m-3: on a phone, nothing of the monthly balance stays under Bita's round button. Every table scrolled to its end
 * keeps its last column left of the button (horizontally, wherever the row passes under it), and at the foot of the
 * page the whole view ends above the button.
 */
async function expectMonthlyClearOfBita(page: Page) {
  await expect(page.locator('.bita-launcher')).toBeVisible();
  const view = page.locator('.monthly-metrics');
  const covered = await view.evaluate(root => {
    const button = document.querySelector('.bita-launcher')!.getBoundingClientRect();
    const textRight = (cell: Element) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return range.getBoundingClientRect().right;
    };
    const under: string[] = [];
    for (const frame of root.querySelectorAll('.agent-metrics-table-wrap')) {
      frame.scrollLeft = frame.scrollWidth;
      for (const cell of frame.querySelectorAll('tr > :last-child'))
        if (textRight(cell) > button.left) under.push(cell.textContent ?? '');
      frame.scrollLeft = 0;
    }
    return under;
  });
  expect(covered).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const foot = await view.evaluate(root => {
    const button = document.querySelector('.bita-launcher')!.getBoundingClientRect();
    return Math.round(button.top - root.getBoundingClientRect().bottom);
  });
  expect(foot).toBeGreaterThanOrEqual(0);
  await page.evaluate(() => window.scrollTo(0, 0));
}

test.describe.configure({ mode: 'serial' });

test.describe('the support desk', () => {
  // Rosa's invitation link, kept for the portal test further down (the tests in this file run in order).
  let rosaInvitation = '';
  let rosaPassword = '';
  // Lucía, imported from a spreadsheet, activates her account in the import test and confirms her equipment later.
  // Her session is reused: one more password sign-in would hit the sign-in rate limit of the last test.
  let luciaSession: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
  // Rosa signed in on a phone, shared by the two portal tests on a phone that follow each other.
  let rosaPhoneSession: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
  // Fernanda (category Alta), activated in the F1 test; the F2 test creates a ticket from her portal with it.
  let fernandaSession: Awaited<ReturnType<BrowserContext['storageState']>> | undefined;
  test('an empty inbox is accessible and invites the first ticket', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Nuevo ticket' })).toBeEnabled();
    await expectNoSeriousViolations(page, 'Bandeja vacía');
  });

  test('the rail opens with the shared Daybook brand block, the same size as Parte Diario and Travel', async ({
    page,
  }) => {
    await page.goto('/');
    const block = page.locator('#daybook-navigation > .db-brand-block.db-on-dark');
    await expect(block).toHaveCSS('min-height', '92px');
    const logo = block.getByRole('img', { name: 'Daybook Ticket', exact: true });
    await expect(logo).toHaveClass(/\bdb-lockup\b/);
    await expect(logo.locator('.db-mark')).toHaveCSS('width', '40px');
    await expect(logo.locator('.db-lockup__product')).toHaveText('Ticket');
    await expect(block.locator('img')).toHaveCount(0);
    await block.getByRole('button', { name: 'Daybook Ticket' }).click();
    await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible();
  });

  test('the rail list is the shared Daybook one, aligned with the brand, and the person stays in view', async ({
    page,
  }) => {
    // A laptop that is not tall: before, the whole rail scrolled and the person and the theme were below the fold.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/');
    const rail = page.locator('#daybook-navigation');
    const main = rail.getByRole('navigation', { name: 'Navegación principal' });
    await expect(main).toHaveClass(/\bdb-rail-nav\b/);
    const inbox = main.getByRole('button', { name: /^Bandeja/ });
    await expect(inbox).toHaveAttribute('aria-current', 'page');
    const measured = await rail.evaluate(element => {
      const left = (el: Element | null) => Math.round(el!.getBoundingClientRect().left);
      const rows = [...element.querySelectorAll('.db-rail-nav .db-rail-link')];
      const section = element.querySelector('.db-rail-section')!;
      const mark = element.querySelector('.db-brand-block .db-mark')!.getBoundingClientRect();
      const style = (el: Element) => {
        const c = getComputedStyle(el);
        return { size: c.fontSize, weight: c.fontWeight };
      };
      const current = element.querySelector('.db-rail-link[aria-current="page"]')!;
      return {
        heights: [...new Set(rows.map(row => Math.round(row.getBoundingClientRect().height)))],
        gap: Math.round(rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().bottom),
        icon: left(rows[0].querySelector('svg')),
        section: Math.round(section.getBoundingClientRect().left + parseFloat(getComputedStyle(section).paddingLeft)),
        mark: Math.round(mark.left + (mark.width * 10) / 96),
        row: style(rows.find(row => row !== current)!),
        current: style(current),
        sectionStyle: { ...style(section), transform: getComputedStyle(section).textTransform },
        footer: Math.round(element.querySelector('.db-rail-footer')!.getBoundingClientRect().bottom),
        height: innerHeight,
      };
    });
    expect(measured.heights).toEqual([44]);
    expect(measured.gap).toBe(2);
    // Icons, group titles and the edge of the brand mark start on the same line, as in Parte Diario.
    expect(measured.icon).toBe(22);
    expect(measured.section).toBe(22);
    expect(Math.abs(measured.mark - 22)).toBeLessThanOrEqual(1);
    expect(measured.row).toEqual({ size: '13px', weight: '500' });
    expect(measured.current).toEqual({ size: '13px', weight: '600' });
    expect(measured.sectionStyle).toEqual({ size: '11px', weight: '600', transform: 'uppercase' });
    expect(measured.footer).toBeLessThanOrEqual(measured.height);
    // The footer is the shared one, as in Parte Diario: the person and the theme in one row, no «Cerrar sesión».
    const account = rail.locator('.db-rail-footer > .db-rail-account');
    await expect(account.locator('.db-rail-avatar')).toHaveText('PD');
    await expect(account.locator('.db-rail-avatar')).toHaveCSS('width', '34px');
    await expect(account.locator('.db-rail-account__name')).toHaveText('Propietaria de Prueba');
    const theme = account.getByRole('button', { name: /^Tema: / });
    await expect(theme).toBeInViewport();
    expect((await theme.boundingBox())!.width).toBeCloseTo(44, 0);
    await expect(rail.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(0);
    if (process.env.DAYBOOK_E2E_CAPTURES)
      await page.screenshot({ path: `${process.env.DAYBOOK_E2E_CAPTURES}/riel-ticket-1366x768.png` });

    // A real click moves the mark; the account rows now say where the person is too.
    await rail.getByRole('button', { name: 'Configuración', exact: true }).click();
    await expect(rail.getByRole('button', { name: 'Configuración', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(inbox).not.toHaveAttribute('aria-current', 'page');
    await main.getByRole('button', { name: /^Bandeja/ }).click();
    await expect(inbox).toHaveAttribute('aria-current', 'page');
    await expectNoSeriousViolations(page, 'Riel común');
    // The list scrolls on its own, down to the account rows, while the person stays put.
    await rail.locator('.db-rail-scroll').evaluate(element => element.scrollTo({ top: element.scrollHeight }));
    await expect(rail.getByRole('button', { name: 'Centro de ayuda' })).toBeInViewport();
    await expect(theme).toBeInViewport();
    if (process.env.DAYBOOK_E2E_CAPTURES)
      await page.screenshot({ path: `${process.env.DAYBOOK_E2E_CAPTURES}/riel-ticket-1366x768-abajo.png` });
  });

  test('a ticket is created and shows in the inbox', async ({ page }) => {
    await page.goto('/');
    await createTicket(page);
    await expect(page.getByText(SUBJECT).first()).toBeVisible();
    await expectNoSeriousViolations(page, 'Bandeja con un ticket');
  });

  test('opening a ticket puts it in the address; Back, reload and shared links all land on it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: SUBJECT }).click();
    await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();
    await expect(page).toHaveURL(/\/\?ticket=\d+$/);
    const ticketUrl = page.url();

    await page.reload();
    await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();

    await page.goto('/');
    await page.goto(ticketUrl);
    await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();
    await expectNoSeriousViolations(page, 'Ticket abierto');
  });

  test('a reply and an internal note are saved and shown in the conversation', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: SUBJECT }).click();
    const composer = page.getByPlaceholder('Escribe la respuesta al cliente…');
    await composer.fill('Hola Andrea, ya revisamos tu impresora y te enviamos los pasos.');
    await page.getByRole('button', { name: 'Enviar respuesta' }).click();
    // The composer empties at once and the reply shows while it is sent («Enviando…»), until the server stores it.
    await expect(composer).toHaveValue('');
    const conversation = page.getByRole('region', { name: 'Conversación del ticket' });
    await expect(conversation.getByText('ya revisamos tu impresora')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Respuesta publicada' })).toBeVisible();
    await expect(conversation.locator('.ticket-chat-message.is-pending')).toHaveCount(0);

    await page.getByRole('button', { name: 'Nota interna' }).click();
    const noteBox = page.getByPlaceholder('Añade contexto para el seguimiento del caso…');
    await noteBox.fill('Revisar el controlador antes de visitar.');
    await page.getByRole('button', { name: 'Guardar nota' }).click();
    await expect(noteBox).toHaveValue('');
    await expect(conversation.getByText('Revisar el controlador antes de visitar.')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Nota guardada' })).toBeVisible();
    await expect(conversation.locator('.ticket-chat-message.is-pending')).toHaveCount(0);

    await page.reload();
    await expect(conversation.getByText('ya revisamos tu impresora')).toBeVisible();
    await expect(conversation.getByText('Revisar el controlador antes de visitar.')).toBeVisible();
  });

  test('a priority change shows at once, can be undone, and the server agrees', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: SUBJECT }).click();
    const priority = page.getByRole('combobox', { name: 'Prioridad', exact: true });
    await expect(priority).toHaveValue('normal');
    await priority.selectOption({ label: 'Alta' });
    await expect(page.getByRole('status').filter({ hasText: 'Prioridad actualizada' })).toBeVisible();
    await expect(priority).toHaveValue('high');
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await expect(priority).toHaveValue('normal');
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Prioridad', exact: true })).toHaveValue('normal');
  });

  test('on a tablet the inbox shows cards and never pushes the page sideways', async ({ page }) => {
    // The ticket table needs about 800 px; next to the rail it only fits from 1024 px up.
    for (const width of [768, 900, 1023]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/');
      await expect(page.getByText(SUBJECT).first()).toBeVisible();
      await expect(page.locator('.ticket-table')).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${width}px: horizontal overflow`).toBe(0);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.locator('.ticket-table')).toBeVisible();
  });

  test('search finds the ticket by its subject', async ({ page }) => {
    await page.goto('/');
    await page.getByPlaceholder('Buscar en tickets y conversaciones…').fill('factura de octubre');
    await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
    await page.getByPlaceholder('Buscar en tickets y conversaciones…').fill('texto-que-no-existe-xyz');
    await expect(page.getByRole('link', { name: SUBJECT })).toHaveCount(0);
  });

  test('the classifier suggests a category, a person corrects it, and the inbox filters by it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: SUBJECT }).click();
    const panel = page.getByRole('group', { name: 'Clasificación' });
    const fault = panel.getByRole('combobox', { name: 'Elemento fallado' });
    const requirement = panel.getByRole('combobox', { name: 'Requerimiento' });
    // "No puedo imprimir…" / "La impresora muestra un error…" → a printer failure, suggested at creation.
    await expect(fault).toHaveValue('equipment:printer');
    await expect(requirement).toHaveValue('');
    await expect(panel).toContainText('Sugerida automáticamente');

    await requirement.selectOption({ label: 'Aplicaciones' });
    await expect(panel).toContainText('Revisada por el equipo');
    await page.reload();
    await expect(page.getByRole('group', { name: 'Clasificación' })).toContainText('Revisada por el equipo');
    await expect(
      page.getByRole('group', { name: 'Clasificación' }).getByRole('combobox', { name: 'Requerimiento' }),
    ).toHaveValue('applications');
    await expect(
      page.getByRole('group', { name: 'Clasificación' }).getByRole('combobox', { name: 'Elemento fallado' }),
    ).toHaveValue('equipment:printer');

    await page.goto('/');
    await page.getByRole('button', { name: 'Filtros' }).click();
    const filter = page.getByLabel('Filtrar por categoría');
    await filter.selectOption({ label: 'Equipos y periféricos' });
    await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
    await filter.selectOption({ label: 'Acceso y contraseñas' });
    await expect(page.getByRole('link', { name: SUBJECT })).toHaveCount(0);
    await filter.selectOption({ value: 'all' });
    await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
  });

  test('old tickets without a category are reviewed and classified in one step', async ({ page }) => {
    // Two tickets as they were before the classifier existed: no category at all.
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const ids: number[] = [];
    try {
      const owner = (await pool.query<{ ownerId: string }>(`SELECT "ownerId" FROM organizations WHERE id='daybook'`))
        .rows[0].ownerId;
      const created = new Date(Date.now() - 40 * 86_400_000).toISOString();
      for (const [subject, body] of [
        ['Antiguo: no hay wifi en la sala', 'Desde ayer la red wifi del segundo piso no conecta.'],
        ['Antiguo: consulta', 'Necesito ayuda con algo.'],
      ]) {
        const ticket = await pool.query<{ id: number }>(
          `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,"createdAt","updatedAt","dueAt")
           VALUES ($1,$4,$2,'Cliente Antiguo','antiguo@example.test','Soporte técnico','open','normal',$3,$3,$3) RETURNING id`,
          [owner, subject, created, randomUUID()],
        );
        ids.push(ticket.rows[0].id);
        await pool.query(
          `INSERT INTO messages ("ownerId","ticketId",author,"authorRole",body,kind,"createdAt") VALUES ($1,$2,'Cliente Antiguo','client',$3,'request',$4)`,
          [owner, ticket.rows[0].id, body, created],
        );
      }
    } finally {
      await pool.end();
    }
    const [wifi, vague] = ids;
    const row = (id: number) =>
      page.locator('.backfill-list li').filter({ hasText: `#${String(id).padStart(4, '0')}` });

    await page.goto('/');
    const notice = page.getByRole('region', { name: /tickets? sin clasificar/ });
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: 'Revisar sugerencias' }).click();
    // A clear suggestion starts ticked; one with little to go on waits for a person.
    await expect(row(wifi)).toContainText('Conectividad · Red WiFi');
    await expect(row(wifi).getByRole('checkbox')).toBeChecked();
    await expect(row(vague)).toContainText('Sugerencia poco segura');
    await expect(row(vague).getByRole('checkbox')).not.toBeChecked();
    await expectNoSeriousViolations(page, 'old tickets classification review');

    await notice.getByRole('button', { name: 'Desmarcar todo' }).click();
    await row(wifi).getByRole('checkbox').check();
    await notice.getByRole('button', { name: 'Clasificar 1 ticket' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Se clasificó 1 ticket' })).toBeVisible();
    await expect(row(wifi)).toHaveCount(0);
    await expect(row(vague)).toHaveCount(1);

    // The ticket now carries the suggestion, marked as such, and a person can still correct it.
    await page.goto(`/?ticket=${wifi}`);
    const panel = page.getByRole('group', { name: 'Clasificación' });
    await expect(panel.getByRole('combobox', { name: 'Elemento fallado' })).toHaveValue('connectivity:wifi');
    await expect(panel).toContainText('Sugerida automáticamente');
    await page.goto(`/?ticket=${vague}`);
    await expect(
      page.getByRole('group', { name: 'Clasificación' }).getByRole('combobox', { name: 'Elemento fallado' }),
    ).toHaveValue('');
  });

  test('the four states: unassigned, in progress, solved, closed and reopened', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: SUBJECT }).click();
    const badge = page.locator('.ticket-meta .status');
    await expect(badge).toHaveText('Sin asignar');

    // Closing before solving is refused by the server itself, not only absent from the screen.
    const id = new URL(page.url()).searchParams.get('ticket');
    const refused = await page.request.patch(`/api/tickets/${id}`, {
      data: { status: 'closed' },
      headers: { Origin: new URL(page.url()).origin },
    });
    expect(refused.status()).toBe(409);

    await page.getByRole('button', { name: 'Tomar ticket' }).click();
    await expect(badge).toHaveText('En proceso');
    await page.getByRole('button', { name: 'Marcar solucionado' }).click();
    await expect(badge).toHaveText('Solucionado');
    await page.getByRole('button', { name: 'Cerrar ticket' }).click();
    await expect(badge).toHaveText('Cerrado');
    await page.reload();
    await expect(page.locator('.ticket-meta .status')).toHaveText('Cerrado');

    // Closing is only allowed after solving, so the Resumen counts a closed ticket as solved.
    await page.goto('/');
    const queueCount = async (name: RegExp) =>
      Number((await page.getByRole('button', { name }).innerText()).match(/\d+/)?.[0]);
    const all = await queueCount(/^Todos/);
    const solvedOnly = await queueCount(/^Solucionados/),
      closedOnly = await queueCount(/^Cerrados/);
    const solved = solvedOnly + closedOnly;
    expect(solved).toBeGreaterThan(0);
    await page.goto('/?view=overview');
    // The ring counts every finished ticket; the caption splits it so it agrees with the «Solucionados» card.
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    await expect(page.locator('.resolution p')).toHaveText(
      `${solved} de ${plural(all, 'ticket', 'tickets')} terminados: ${plural(solvedOnly, 'solucionado', 'solucionados')} y ${plural(closedOnly, 'cerrado', 'cerrados')}.`,
    );
    await expect(page.locator('.resolution .donut strong')).toHaveText(`${Math.round((solved / all) * 100)}%`);

    await page.goto('/');
    await page.getByRole('button', { name: /^Cerrados/ }).click();
    await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
    await page.getByRole('button', { name: /^En proceso/ }).click();
    await expect(page.getByRole('link', { name: SUBJECT })).toHaveCount(0);
    await page.getByRole('button', { name: /^Todos/ }).click();
    await page.getByRole('link', { name: SUBJECT }).click();
    await page.getByRole('button', { name: 'Reabrir ticket' }).click();
    await expect(page.locator('.ticket-meta .status')).toHaveText('En proceso');
  });

  test('whoever receives a ticket gets an alert; taking it yourself tells nobody', async ({ page }) => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const agentId = randomUUID();
    const alertsFor = async (memberId: string) =>
      (
        await pool.query(
          `SELECT o."ticketId" FROM "mailOutbox" o WHERE o.event='ticket_assigned' AND o."recipientMemberId"=$1`,
          [memberId],
        )
      ).rows;
    try {
      const owner = (
        await pool.query(`SELECT id, "ownerId", "organizationId" FROM members WHERE email=$1`, [OWNER_EMAIL])
      ).rows[0];
      // The owner took the ticket herself in the previous test: she is not told about her own claim.
      expect(await alertsFor(owner.id)).toEqual([]);
      const now = new Date().toISOString();
      await pool.query(
        `INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt")
         VALUES ($1,$2,$3,'pablo.asignado@example.test','Pablo Asignado','agent','active',$4,$4)`,
        [agentId, owner.organizationId, owner.ownerId, now],
      );
      await page.goto('/');
      await page.getByRole('link', { name: SUBJECT }).click();
      const id = Number(new URL(page.url()).searchParams.get('ticket'));
      const responsible = page.getByRole('combobox', { name: 'Responsable' });
      await responsible.click();
      await page.getByRole('option', { name: /Pablo Asignado/ }).click();
      await page.getByRole('button', { name: 'Confirmar asignación' }).click();
      await expect(page.getByRole('button', { name: 'Confirmar asignación' })).toHaveCount(0);
      await expect.poll(() => alertsFor(agentId)).toEqual([{ ticketId: id }]);
      // The activity log names the states as the rest of the desk does.
      const activity = page.locator('.ticket-activity');
      await expect(activity).toContainText('En proceso → Solucionado');
      await expect(activity).toContainText('Cerrado → En proceso');
      await expect(activity).not.toContainText('Abierto');
      // Back to the owner, who assigns herself: nobody is told.
      await responsible.click();
      await page.getByRole('option', { name: new RegExp('Propietaria de Prueba') }).click();
      await page.getByRole('button', { name: 'Confirmar asignación' }).click();
      await expect(page.getByText('Tú eres responsable de este ticket.')).toBeVisible();
      expect(await alertsFor(owner.id)).toEqual([]);
    } finally {
      await pool.query(
        `DELETE FROM "pushDeliveries" WHERE "eventId" IN (SELECT id FROM "mailOutbox" WHERE "recipientMemberId"=$1)`,
        [agentId],
      );
      await pool.query(`DELETE FROM "mailOutbox" WHERE "recipientMemberId"=$1`, [agentId]);
      await pool.query(`DELETE FROM members WHERE id=$1`, [agentId]);
      await pool.end();
    }
  });

  test('exporting only reads: the desk stays usable and does not announce saving', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
    // The export pages through the search with 100 per page; hold it to look at the desk meanwhile.
    let release!: () => void;
    const held = new Promise<void>(resolve => (release = resolve));
    await page.route(
      url => url.pathname === '/api/tickets/search' && url.searchParams.get('limit') === '100',
      async route => {
        await held;
        await route.continue();
      },
    );
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Exportar' }).click();
    await expect(page.getByRole('button', { name: 'Exportando…' })).toBeDisabled();
    await expect(page.locator('.saving')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Nuevo ticket' })).toBeEnabled();
    await page.getByRole('link', { name: SUBJECT }).click();
    await expect(page.locator('.ticket-meta .status')).toBeVisible();
    release();
    const file = await download;
    expect(file.suggestedFilename()).toBe('tickets.csv');
    // Opens cleanly in Excel set to Chilean Spanish: BOM, «;» between columns, local 24-hour dates.
    const csv = readFileSync((await file.path())!, 'utf8');
    expect(csv.startsWith('\uFEFF"ID";"Asunto";"Cliente";"Correo";"Estado";"Prioridad";"Departamento";')).toBe(true);
    expect(csv).toMatch(/;"\d{2}-\d{2}-\d{4} \d{2}:\d{2}";"\d{2}-\d{2}-\d{4} \d{2}:\d{2}";/);
    expect(csv).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:/);
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Exportar' })).toBeEnabled();
  });

  test('the inbox starts with the list, and the overdue card in «Resumen», in the danger colour, filters the queue', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Bandeja de entrada', level: 1 })).toBeVisible();
    // No «En foco» panel and no summary cards above the list: the queue tabs already count each queue.
    await expect(page.getByRole('heading', { name: 'En foco' })).toHaveCount(0);
    await expect(page.locator('.stats')).toHaveCount(0);
    // «En vivo» and the alerts are in the top bar, not in a row of their own above the page.
    await expect(page.locator('.topbar').getByRole('status').filter({ hasText: 'En vivo' })).toBeVisible();
    await expect(page.locator('.topbar').getByRole('button', { name: /Avisos/ })).toBeVisible();
    await expectNoSeriousViolations(page, 'Bandeja sin tarjetas de resumen');

    await page.goto('/?view=overview');
    await expect(page.getByRole('heading', { name: 'Resumen', level: 1 })).toBeVisible();
    // Counts read as plain numbers, not «03».
    const values = await page.locator('.stat-card > strong').allTextContents();
    expect(values).toHaveLength(4);
    for (const value of values) expect(value).toMatch(/^(0|[1-9]\d*)$/);

    const overdue = page.locator('.stat-card', { hasText: 'SLA vencido' });
    const danger = await page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--db-danger)';
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });
    await expect(overdue.locator('.stat-icon')).toHaveCSS('color', danger);

    // A real click anywhere on the card (here, on its number) opens the inbox on the overdue queue.
    const number = (await overdue.locator('strong').boundingBox())!;
    await page.mouse.click(number.x + number.width / 2, number.y + number.height / 2);
    await expect(page.locator('.queue-tabs').getByRole('button', { name: /SLA vencido/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // And it is a button for the keyboard too.
    await page.goto('/?view=overview');
    await page.locator('.stat-card', { hasText: 'SLA vencido' }).getByRole('button', { name: 'SLA vencido' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.queue-tabs').getByRole('button', { name: /SLA vencido/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  // Dashboard, parte 1: every card opens its queue with the same number, whatever the inbox had saved; «Prioridad
  // alta» lists the open high/urgent tickets and links to the filtered inbox; the scope switches to «Mis tickets»;
  // availability lives in Configuración. Captures in light, dark and on a phone.
  test('Resumen: cards open their queue with the same count, with «Prioridad alta»', async ({ page }, testInfo) => {
    // Recorre las cuatro colas, el alcance, la prioridad y tres capturas: necesita más que el plazo por defecto.
    test.slow();
    // Captures without a hover: the pointer leaves the cards first.
    const capture = async (name: string, fullPage = true) => {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: testInfo.outputPath(name), fullPage });
    };
    const priority = page.getByRole('combobox', { name: 'Prioridad', exact: true });
    const setPriority = async (label: string, value: string) => {
      await page.goto('/');
      await page.getByRole('link', { name: SUBJECT }).click();
      await priority.selectOption({ label });
      await expect(page.getByRole('status').filter({ hasText: 'Prioridad actualizada' })).toBeVisible();
      await expect(priority).toHaveValue(value);
    };
    // The ticket of this run is open and assigned to the owner (earlier tests): make it urgent for «Prioridad alta».
    await setPriority('Urgente', 'urgent');
    try {
      // A filter saved in the inbox (priority «Baja») must not leak into the lists the cards open.
      await page.goto('/');
      await page.getByRole('button', { name: 'Filtros' }).click();
      await page.getByLabel('Filtrar por prioridad').selectOption('low');
      await expect(page.locator('.filter-button .filter-dot')).toHaveCount(1);

      const tabs = page.locator('.queue-tabs');
      const listTotal = page.locator('.ticket-pagination > span');
      const openFromCard = async (label: string, tab: RegExp) => {
        await page.goto('/?view=overview');
        await expect(page.getByRole('heading', { name: 'Resumen', level: 1 })).toBeVisible();
        // «has» se evalúa dentro de cada tarjeta: el botón no puede colgar de «.stats», que es su ancestro.
        const card = page.locator('.stats .stat-card').filter({
          has: page.getByRole('button', { name: label, exact: true }),
        });
        const button = card.getByRole('button', { name: label, exact: true });
        const value = Number(await card.locator('strong').innerText());
        expect(Number.isInteger(value)).toBe(true);
        await button.click();
        await expect(page.getByRole('heading', { name: 'Bandeja de entrada', level: 1 })).toBeVisible();
        await expect(page).toHaveURL(/\/$/);
        await expect(tabs.getByRole('button', { name: tab })).toHaveAttribute('aria-pressed', 'true');
        await expect(listTotal).toHaveText(new RegExp(`^${value} resultados? · `));
        return value;
      };

      const scope = page.getByRole('group', { name: 'Alcance del Resumen' });
      await page.goto('/?view=overview');
      await scope.getByRole('button', { name: 'Todo el espacio' }).click();
      await expect(scope.getByRole('button', { name: 'Todo el espacio' })).toHaveAttribute('aria-pressed', 'true');
      await expect(scope.getByRole('button', { name: 'Mis tickets' })).toHaveAttribute('aria-pressed', 'false');
      // The owner's role reads whole at the foot of the rail (two lines), not «Admin de empresa (…».
      const role = page.locator('#daybook-navigation .db-rail-account__role');
      await expect(role).toHaveText('Admin de empresa (propietario)');
      expect(await role.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      // «Todo el espacio» has the four cards, «Sin asignar» among them.
      const cardButtons = page.locator('.stats .stat-card-link');
      await expect(page.locator('.stats').getByRole('button', { name: 'Sin asignar', exact: true })).toBeVisible();
      await expect(cardButtons).toHaveCount(4);
      const cards: [string, RegExp][] = [
        ['Sin asignar', /^Sin asignar/],
        ['En proceso', /^En proceso/],
        ['Solucionados', /^Solucionados/],
        ['SLA vencido', /^SLA vencido/],
      ];
      for (const [label, tab] of cards) await openFromCard(label, tab);
      // The saved «Baja» is gone: the card left only its own queue.
      await expect(page.locator('.filter-button .filter-dot')).toHaveCount(0);

      // The Resumen: no availability panel, no «Últimos tickets», «Prioridad alta» with this ticket.
      await page.goto('/?view=overview');
      const main = page.locator('main');
      await expect(main.getByRole('heading', { name: 'Tu disponibilidad' })).toHaveCount(0);
      await expect(main.locator('.ops-my-availability')).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Últimos tickets' })).toHaveCount(0);
      await expect(main.getByRole('heading', { name: 'Distribución por departamento' })).toBeVisible();
      await expect(main.getByRole('heading', { name: 'Por área' })).toHaveCount(0);
      const elevated = main.getByRole('region', { name: 'Prioridad alta' });
      await expect(elevated).toBeVisible();
      await expect(elevated.getByRole('link', { name: new RegExp(SUBJECT) })).toBeVisible();
      await expect(elevated.locator('.priority.urgent')).not.toHaveCount(0);
      await expectNoSeriousViolations(page, 'Resumen');
      await capture('resumen.png');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(page, 'Resumen, oscuro');
      await capture('resumen-oscuro.png');
      await page.emulateMedia({ colorScheme: 'light' });

      // «Ver N tickets en la bandeja»: active high/urgent tickets, the same N.
      const showAll = elevated.getByRole('button', { name: /^Ver \d+ tickets? en la bandeja$/ });
      const elevatedTotal = Number((await showAll.innerText()).match(/\d+/)?.[0]);
      expect(elevatedTotal).toBeGreaterThan(0);
      await showAll.click();
      // The pressed tab is that list, with the same number as the link and the list (not «Activos» with all of them).
      const elevatedTab = tabs.getByRole('button', { name: /^Prioridad alta/ });
      await expect(elevatedTab).toHaveAttribute('aria-pressed', 'true');
      await expect(elevatedTab.locator('.db-cifra')).toHaveText(String(elevatedTotal));
      await expect(tabs.getByRole('button', { name: /^Activos/ })).toHaveCount(0);
      await expect(page.getByLabel('Filtrar por prioridad')).toHaveValue('elevated');
      await expect(listTotal).toHaveText(new RegExp(`^${elevatedTotal} resultados? · `));
      await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();
      // A reload keeps the same list: no «Todos» with «Alta o urgente», which would bring in solved and closed tickets.
      await page.reload();
      await expect(elevatedTab).toHaveAttribute('aria-pressed', 'true');
      await expect(tabs.getByRole('button', { name: /^Todos/ })).toHaveAttribute('aria-pressed', 'false');
      await expect(listTotal).toHaveText(new RegExp(`^${elevatedTotal} resultados? · `));

      // «Mis tickets»: the owner holds this ticket and the lists add agent=<them>. A ticket of one's own always has a
      // responsible, so there is no «Sin asignar» card: three cards, side by side in one row on the desktop.
      await page.goto('/?view=overview');
      await scope.getByRole('button', { name: 'Mis tickets' }).click();
      await expect(scope.getByRole('button', { name: 'Mis tickets' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.stats').getByRole('button', { name: 'Sin asignar', exact: true })).toHaveCount(0);
      await expect(cardButtons).toHaveText(['En proceso', 'Solucionados', 'SLA vencido']);
      const statCards = page.locator('.stats > .stat-card');
      const rowTops = await statCards.evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
      expect(new Set(rowTops).size).toBe(1);
      const statsBox = (await page.locator('.stats').boundingBox())!;
      const lastBox = (await statCards.last().boundingBox())!;
      expect(Math.abs(lastBox.x + lastBox.width - (statsBox.x + statsBox.width))).toBeLessThanOrEqual(1);
      await capture('resumen-mis-tickets.png');
      await expect(elevated.getByRole('link', { name: new RegExp(SUBJECT) })).toBeVisible();
      await page.reload();
      await expect(scope.getByRole('button', { name: 'Mis tickets' })).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('.stats').getByRole('button', { name: 'Sin asignar', exact: true })).toHaveCount(0);
      expect(await openFromCard('En proceso', /^En proceso/)).toBeGreaterThan(0);
      await expect(page.getByRole('link', { name: SUBJECT })).toBeVisible();

      // On a phone («Mis tickets» stays chosen): two cards in the first row and the third across the whole row, the
      // scope full width, nothing sideways.
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto('/?view=overview');
      await expect(elevated).toBeVisible();
      await expect(statCards).toHaveCount(3);
      const phoneStats = (await page.locator('.stats').boundingBox())!;
      const [first, second, third] = await statCards.evaluateAll(els =>
        els.map(el => {
          const box = el.getBoundingClientRect();
          return { top: Math.round(box.top), width: box.width };
        }),
      );
      expect(first.top).toBe(second.top);
      expect(third.top).toBeGreaterThan(first.top);
      expect(Math.abs(third.width - phoneStats.width)).toBeLessThanOrEqual(1);
      const mineBox = (await scope.getByRole('button', { name: 'Mis tickets' }).boundingBox())!;
      expect(mineBox.height).toBeGreaterThanOrEqual(44);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(sideways).toBeLessThanOrEqual(0);
      await expectNoSeriousViolations(page, 'Resumen en el teléfono');
      await capture('resumen-telefono.png');
      // The round Bita button floats at the bottom right while the page scrolls under it. «Prioridad alta» keeps a
      // safe margin on its right edge (adentro.css), so whatever part of the block passes under the button, nothing
      // of it is covered: every piece of text and every control ends left of the button.
      const launcher = page.locator('.bita-launcher');
      await expect(launcher).toBeVisible();
      await elevated.evaluate(el => el.scrollIntoView({ block: 'end' }));
      const covered = await elevated.evaluate(panel => {
        const button = document.querySelector('.bita-launcher')!.getBoundingClientRect();
        const parts = panel.querySelectorAll(
          '.section-head > *, .priority-row-main, .priority-row-meta > *, .overview-more > .text-button',
        );
        return [...parts]
          .map(part => part.getBoundingClientRect())
          .filter(box => box.width > 0 && box.right > button.left)
          .map(box => Math.round(box.right - button.left));
      });
      expect(covered).toEqual([]);
      await capture('resumen-telefono-bita.png', false);
      await elevated.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await capture('resumen-telefono-prioridad.png', false);
      // Bita itself did not move: the same corner as in every other view.
      const corner = await launcher.evaluate(el => Math.round(window.innerWidth - el.getBoundingClientRect().right));
      expect(corner).toBe(16);
      await page.setViewportSize({ width: 1280, height: 720 });

      // Availability: in Configuración, reached from the rail.
      await page.goto('/?view=overview');
      await page.locator('#daybook-navigation').getByRole('button', { name: 'Mi disponibilidad' }).click();
      await expect(page).toHaveURL(/view=account/);
      await expect(page.getByRole('heading', { name: 'Tu disponibilidad' })).toBeFocused();

      // Once per press: after another view, Configuración by the rail opens at the top, with nothing focused for you.
      const rail = page.locator('#daybook-navigation');
      const availability = page.getByRole('heading', { name: 'Tu disponibilidad' });
      const twoFrames = () =>
        page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      await rail.getByRole('button', { name: 'Resumen', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Resumen', level: 1 })).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      await rail.getByRole('button', { name: 'Configuración', exact: true }).click();
      await expect(page).toHaveURL(/view=account/);
      await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();
      // The jump, if it came back, would happen one frame after the view mounts.
      await twoFrames();
      await expect(availability).not.toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      // A second press still works, and only for that press.
      await rail.getByRole('button', { name: /^Bandeja/ }).click();
      await rail.getByRole('button', { name: 'Mi disponibilidad' }).click();
      await expect(availability).toBeFocused();
      await rail.getByRole('button', { name: 'Resumen', exact: true }).click();
      await page.evaluate(() => window.scrollTo(0, 0));
      await rail.getByRole('button', { name: 'Configuración', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();
      await twoFrames();
      await expect(availability).not.toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.emulateMedia({ colorScheme: 'light' });
      // Leave the next tests as they were: the whole workspace in the Resumen, no inbox filters, normal priority.
      await page.goto('/?view=overview');
      const scopes = page.getByRole('group', { name: 'Alcance del Resumen' });
      await scopes.getByRole('button', { name: 'Todo el espacio' }).click();
      await page.locator('.stats').getByRole('button', { name: 'Sin asignar', exact: true }).click();
      const queueTabs = page.locator('.queue-tabs');
      await queueTabs.getByRole('button', { name: /^Todos/ }).click();
      await setPriority('Normal', 'normal');
    }
  });

  test('settings opens by section and the section stays in the address', async ({ page }) => {
    await page.goto('/');
    const settings = page.getByRole('button', { name: 'Ajustes del espacio', exact: true });
    await settings.click();
    await expect(page).toHaveURL(/view=settings/);
    await expect(settings).toHaveAttribute('class', /active/);
    await expect(page.getByRole('heading', { name: 'Ajustes del espacio', level: 1 })).toBeVisible();
    await expectNoSeriousViolations(page, 'Ajustes del espacio');
    await page.goto('/?view=settings&section=mail');
    await expect(page).toHaveURL(/section=mail/);
    await expect(settings).toHaveAttribute('class', /active/);
  });

  // Marca por empresa (entrega 1): an administrator gives the workspace its own colour. Any colour is accepted
  // and the tones derived from it must pass the accessibility gate in both themes.
  test('an administrator picks the brand colour, the page takes it in both themes and it can go back to Daybook', async ({
    page,
  }) => {
    const brand = () =>
      page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--db-brand').trim());
    // Changing the workspace's settings is a sensitive action: the owner confirms the password first.
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    await page.goto('/?view=settings&section=brand');
    await expect(page.getByRole('heading', { name: 'Color de la marca' })).toBeVisible();
    expect(await brand()).toBe('#805a0e');
    const code = page.getByLabel('Código del color');
    const save = page.getByRole('button', { name: 'Guardar marca' });
    await code.fill('#12');
    await expect(page.getByRole('alert').filter({ hasText: 'seis dígitos' })).toBeVisible();
    await expect(save).toBeDisabled();
    // The page previews the colour while it is being chosen, before anything is stored.
    await code.fill('#1D4ED8');
    await expect.poll(brand).toBe('#1d4ed8');
    await expectNoSeriousViolations(page, 'Marca con color propio');
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();

    await page.goto('/');
    await expect.poll(brand).toBe('#1d4ed8');
    await expectNoSeriousViolations(page, 'Bandeja con color propio');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // In dark the tone is lifted until it reads on the dark surfaces.
    await expect.poll(brand).toMatch(/^#(?!1d4ed8)[0-9a-f]{6}$/);
    await expectNoSeriousViolations(page, 'Bandeja con color propio, oscuro');
    await page.emulateMedia({ colorScheme: 'light' });

    await page.goto('/?view=settings&section=brand');
    await page.getByRole('button', { name: 'Usar el color de Daybook' }).click();
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();
    await expect(page.locator('style[data-brand-style]')).toHaveCount(0);
    expect(await brand()).toBe('#805a0e');
  });

  // Marca por empresa, entrega 2: the corporate look. The company's bar replaces Daybook's logo, the menu is
  // light, the main button carries the colour, and it holds in dark and on a phone.
  test('an administrator switches to the corporate look and the desk shows the company, not Daybook', async ({
    page,
  }) => {
    const menuBackground = () =>
      page.evaluate(() => getComputedStyle(document.querySelector('.sidebar')!).backgroundColor);
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    await page.goto('/?view=settings&section=brand');
    const save = page.getByRole('button', { name: 'Guardar marca' });
    const bar = page.locator('.company-bar');
    expect(await menuBackground()).toBe('rgb(17, 18, 15)');
    await expect(bar).toHaveCount(0);
    // Choosing the look previews the light menu at once; the bar comes with saving.
    await page.getByRole('radio', { name: /^Corporativo/ }).check();
    await expect.poll(menuBackground).toBe('rgb(255, 255, 255)');
    await page.getByLabel('Código del color').fill('#0f6b4f');
    await page.getByRole('radio', { name: /^Con el color de la empresa/ }).check();
    await expectNoSeriousViolations(page, 'Marca, estilo corporativo');
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();

    await page.goto('/');
    await expect(bar).toContainText('Mesa de ayuda');
    await expect(bar).toHaveCSS('background-color', 'rgb(15, 107, 79)');
    await expect(bar.getByRole('link', { name: 'Cambiar de espacio' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Daybook Ticket' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Nuevo ticket' })).toHaveCSS('background-color', 'rgb(15, 107, 79)');
    await expectNoSeriousViolations(page, 'Bandeja corporativa');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    // In dark the menu is dark again (the page's own surface) and the bar a deep shade of the colour.
    await expect.poll(menuBackground).toBe('rgb(10, 10, 10)');
    await expect(bar).not.toHaveCSS('background-color', 'rgb(15, 107, 79)');
    await expectNoSeriousViolations(page, 'Bandeja corporativa, oscuro');
    await page.emulateMedia({ colorScheme: 'light' });

    // On a phone the bar stays, the menu is the drawer and nothing overflows sideways.
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');
    await expect(bar).toBeVisible();
    await page.getByRole('button', { name: 'Abrir menú' }).click();
    await expect(page.getByRole('dialog', { name: 'Menú de navegación' })).toBeVisible();
    await expectNoSeriousViolations(page, 'Menú corporativo en el teléfono');
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.setViewportSize({ width: 1280, height: 720 });

    // Back to the family look: Daybook's logo and the dark menu return.
    await page.goto('/?view=settings&section=brand');
    await page.getByRole('radio', { name: /^Daybook/ }).check();
    await page.getByRole('button', { name: 'Usar el color de Daybook' }).click();
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();
    await expect(bar).toHaveCount(0);
    await expect(page.locator('style[data-brand-style]')).toHaveCount(0);
    await expect(page.getByRole('img', { name: 'Daybook Ticket' }).first()).toBeVisible();
    expect(await menuBackground()).toBe('rgb(17, 18, 15)');
  });

  // Marca por empresa, entrega 3: the logo. Uploading it is enough: the form reads its colour and suggests the
  // brand; saved, the company's bar shows the logo instead of the initial, and it can be removed again.
  test('an administrator uploads the logo, applies the suggested brand and the bar shows it', async ({ page }) => {
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    await page.goto('/?view=settings&section=brand');
    const save = page.getByRole('button', { name: 'Guardar marca' });
    const file = page.locator('input[type=file]');
    // Something that is not a picture is refused in the form, before anything is sent.
    await file.setInputFiles({ name: 'logo.txt', mimeType: 'text/plain', buffer: Buffer.from('no es un logo') });
    await expect(page.getByRole('alert').filter({ hasText: 'PNG, JPG, WebP o SVG' })).toBeVisible();
    await expect(save).toBeDisabled();

    // A wide blue wordmark, as an SVG: it is redrawn as a PNG in the browser.
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120"><rect x="20" y="30" width="440" height="60" fill="#1d4ed8"/></svg>';
    await file.setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    const suggestion = page.locator('.brand-suggestion');
    await expect(suggestion).toContainText('Color de la marca: #1d4ed8');
    await expect(suggestion).toContainText('con el color de la empresa');
    await expect(suggestion).toContainText('oculto, porque el logo ya lo dice');
    await expectNoSeriousViolations(page, 'Marca con sugerencia del logo');
    await suggestion.getByRole('button', { name: 'Aplicar sugerencia' }).click();
    await expect(page.getByLabel('Código del color')).toHaveValue('#1d4ed8');
    await expect(page.getByRole('radio', { name: /^Corporativo/ })).toBeChecked();
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();

    await page.goto('/');
    const bar = page.locator('.company-bar');
    const logo = bar.getByRole('img', { name: /./ });
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(480);
    // The name is hidden (the logo says it), so the picture carries it for screen readers.
    await expect(bar.locator('.company-name')).toHaveCount(0);
    await expect(bar.locator('.company-mark')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'Bandeja con logo');
    // Served as the PNG the server checked, never as the file that was uploaded.
    const served = await page.request.get((await logo.getAttribute('src'))!);
    expect(served.headers()['content-type']).toBe('image/png');
    expect(served.headers()['x-content-type-options']).toBe('nosniff');
    expect(served.headers()['cache-control']).toContain('immutable');
    expect((await served.body()).subarray(1, 4).toString('latin1')).toBe('PNG');

    // Removing it brings the initial back; then the workspace returns to the family look.
    await page.goto('/?view=settings&section=brand');
    await page.getByRole('button', { name: 'Quitar logo' }).click();
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();
    await expect(page.locator('.company-bar .company-mark')).toBeVisible();
    expect((await page.request.get('/api/settings/logo')).status()).toBe(404);
    await page.getByRole('radio', { name: /^Daybook/ }).check();
    await page.getByRole('button', { name: 'Usar el color de Daybook' }).click();
    await save.click();
    await expect(page.getByRole('status').filter({ hasText: 'Marca guardada' })).toBeVisible();
    await expect(page.locator('style[data-brand-style]')).toHaveCount(0);
  });

  // Marca por empresa, entrega 4: the sign-in page. An invitation link opens on the inviting company's look; a
  // workspace's own address shows it to a stranger only when its administrator chose to; the shared entrance and
  // everything else stay Daybook's.
  test('the sign-in page wears the company’s brand for its invitations and, when it chose to, at its own address', async ({
    page,
    browser,
  }, testInfo) => {
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    await page.goto('/?view=settings&section=brand');
    const save = page.getByRole('button', { name: 'Guardar marca' });
    const saved = page.getByRole('status').filter({ hasText: 'Marca guardada' });
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="120"><rect x="20" y="30" width="440" height="60" fill="#0f6b4f"/></svg>';
    await page
      .locator('input[type=file]')
      .setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
    await page.locator('.brand-suggestion').getByRole('button', { name: 'Aplicar sugerencia' }).click();
    await expect(page.getByRole('radio', { name: /^Corporativo/ })).toBeChecked();
    // The first workspace shares its address with the common entrance: it has no sign-in page of its own to brand.
    await expect(page.getByRole('checkbox', { name: /Mostrar la marca en la página de ingreso/ })).toHaveCount(0);
    await expect(page.getByText('Los correos de este espacio también llevan tu marca.')).toBeVisible();
    await save.click();
    await expect(saved).toBeVisible();

    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const token = 'ab'.repeat(32),
      tokenHash = createHash('sha256').update(token).digest('hex'),
      memberId = randomUUID(),
      strangerOwner = `e2e-marca-${randomUUID()}`,
      now = new Date().toISOString();
    // A visitor without a session (a new context would otherwise inherit the owner's).
    const anonymous = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      storageState: { cookies: [], origins: [] },
    });
    try {
      const owner = (
        await pool.query(
          `SELECT m."ownerId", m."organizationId", o.name FROM members m JOIN organizations o ON o.id=m."organizationId" WHERE m.email=$1`,
          [OWNER_EMAIL],
        )
      ).rows[0];
      await pool.query(
        `INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt")
         VALUES ($1,$2,$3,'invitada.marca@example.test','Irene Invitada','agent','invited',$4,$4)`,
        [memberId, owner.organizationId, owner.ownerId, now],
      );
      await pool.query(
        `INSERT INTO invitations ("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES ($1,$2,$3,$4,$5)`,
        [memberId, owner.ownerId, tokenHash, new Date(Date.now() + 3_600_000).toISOString(), now],
      );
      // Another company with an address of its own, which chose to show its brand on its sign-in page.
      const brand = { color: '#7c3aed', style: 'corporate', bar: 'neutral', login: true };
      await pool.query(
        `INSERT INTO organizations (id,"ownerId",name,"createdAt") VALUES ('nortec-e2e',$1,'Nortec',$2)`,
        [strangerOwner, now],
      );
      await pool.query(`INSERT INTO settings ("ownerId",data) VALUES ($1,$2)`, [
        strangerOwner,
        JSON.stringify({ brand }),
      ]);

      // 1. The invitation link: the company's bar with its logo, its colour on the button, and no Daybook.
      const visitor = await anonymous.newPage();
      await visitor.goto(`/login?invite=${token}`);
      const shell = visitor.locator('.auth-shell');
      await expect(shell).toHaveAttribute('data-brand-style', 'corporate');
      await expect(visitor).toHaveTitle(`Accede a ${owner.name}`);
      await expect(visitor.getByRole('heading', { name: 'Activa tu cuenta.' })).toBeVisible();
      const topbar = visitor.locator('.auth-topbar');
      await expect(topbar).toHaveCSS('background-color', 'rgb(15, 107, 79)');
      const logo = topbar.getByRole('img', { name: owner.name });
      await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(480);
      expect(await logo.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
      // Daybook's logo, its symbol and its backdrop are gone (the fictitious company's own name may say Daybook).
      await expect(visitor.locator('.db-lockup, .db-mark, .meson')).toHaveCount(0);
      await expect(visitor.getByRole('button', { name: 'Activar mi cuenta' })).toHaveCSS(
        'background-color',
        'rgb(15, 107, 79)',
      );
      await expect(visitor.locator('.auth-footer')).toHaveText(`${owner.name}Mesa de ayuda`);
      await expect(visitor.locator('.auth-invite-note')).toContainText(`pídesela al equipo de ${owner.name}.`);
      await expectNoSeriousViolations(visitor, 'Ingreso con la marca de la empresa');
      await visitor.screenshot({ path: testInfo.outputPath('ingreso-invitacion.png') });
      await visitor.emulateMedia({ colorScheme: 'dark' });
      await expect(visitor.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(visitor, 'Ingreso con la marca de la empresa, oscuro');
      await visitor.screenshot({ path: testInfo.outputPath('ingreso-invitacion-oscuro.png') });
      await visitor.emulateMedia({ colorScheme: 'light' });
      await visitor.setViewportSize({ width: 375, height: 812 });
      await expect(topbar).toBeVisible();
      expect(
        await visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
      await visitor.screenshot({ path: testInfo.outputPath('ingreso-invitacion-telefono.png') });
      await visitor.setViewportSize({ width: 1280, height: 800 });

      // 2. The shared entrance is nobody's, with or without the first workspace named in the return path.
      for (const address of ['/login', '/login?return_to=%2F%3Fticket%3D1']) {
        await visitor.goto(address);
        await expect(shell).not.toHaveAttribute('data-brand-style', /./);
        await expect(visitor).toHaveTitle('Accede a Daybook Ticket');
        await expect(visitor.getByRole('img', { name: 'Daybook Ticket' })).toBeVisible();
        await expect(visitor.locator('style[data-brand-style]')).toHaveCount(0);
      }

      // 3. A workspace's own address: its name and colour for anyone, because it chose to…
      await visitor.goto('/w/nortec-e2e');
      await expect(visitor).toHaveURL(/\/login\?return_to=%2Fw%2Fnortec-e2e$/);
      await expect(shell).toHaveAttribute('data-brand-style', 'corporate');
      await expect(visitor).toHaveTitle('Accede a Nortec');
      await expect(topbar.locator('.company-name')).toHaveText('Nortec');
      await expect(topbar.locator('.company-mark')).toHaveText('N');
      await expect(visitor.getByRole('button', { name: 'Entrar a mi espacio' })).toHaveCSS(
        'background-color',
        'rgb(124, 58, 237)',
      );
      await expectNoSeriousViolations(visitor, 'Ingreso de un espacio con su marca');
      await visitor.screenshot({ path: testInfo.outputPath('ingreso-espacio.png') });
      // …and Daybook's page, indistinguishable from an address that does not exist, when it did not.
      await pool.query(`UPDATE settings SET data=$2 WHERE "ownerId"=$1`, [
        strangerOwner,
        JSON.stringify({ brand: { ...brand, login: false } }),
      ]);
      for (const address of ['/w/nortec-e2e', '/w/no-existe-e2e']) {
        await visitor.goto(address);
        await expect(visitor).toHaveURL(/\/login\?return_to=/);
        await expect(shell).not.toHaveAttribute('data-brand-style', /./);
        await expect(visitor).toHaveTitle('Accede a Daybook Ticket');
        await expect(visitor.getByRole('img', { name: 'Daybook Ticket' })).toBeVisible();
      }
    } finally {
      await anonymous.close();
      await pool.query(`DELETE FROM invitations WHERE "memberId"=$1`, [memberId]);
      await pool.query(`DELETE FROM members WHERE id=$1`, [memberId]);
      await pool.query(`DELETE FROM settings WHERE "ownerId"=$1`, [strangerOwner]);
      await pool.query(`DELETE FROM organizations WHERE id='nortec-e2e'`);
      await pool.end();
    }

    // Back to the family look, without the logo.
    await page.goto('/?view=settings&section=brand');
    await page.getByRole('button', { name: 'Quitar logo' }).click();
    await page.getByRole('radio', { name: /^Daybook/ }).check();
    await page.getByRole('button', { name: 'Usar el color de Daybook' }).click();
    await save.click();
    await expect(saved).toBeVisible();
    await expect(page.locator('style[data-brand-style]')).toHaveCount(0);
  });

  // Fase 5b: lo que no tiene vuelta atrás se confirma en un diálogo con el botón
  // rojo que nombra la acción y el foco en «Cancelar». («Revocar acceso» con
  // «Deshacer» no se cubre acá: gestionar personas pide verificar la contraseña
  // del propietario, y esta suite no toca esa verificación.)
  test('deleting a saved reply asks in a dialog with a red button that names the action', async ({ page }) => {
    await page.goto('/?view=knowledge');
    await page.getByRole('button', { name: 'Nueva respuesta' }).click();
    await page.getByLabel('Título').fill('Reinicio de impresora');
    await page.getByLabel('Categoría').fill('Soporte');
    await page.getByLabel('Respuesta', { exact: true }).fill('Apaga la impresora 30 segundos y vuelve a intentar.');
    await page.getByRole('button', { name: 'Guardar respuesta' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Respuesta guardada' })).toBeVisible();

    await page.getByRole('button', { name: 'Eliminar respuesta Reinicio de impresora' }).click();
    const dialog = page.getByRole('dialog', { name: 'Eliminar respuesta guardada' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    const danger = dialog.getByRole('button', { name: 'Eliminar respuesta' });
    await expect(danger).toHaveCSS('background-color', 'rgb(179, 38, 30)');
    await expect(danger).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expectNoSeriousViolations(page, 'Confirmar eliminación');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Reinicio de impresora')).toBeVisible();

    await page.getByRole('button', { name: 'Eliminar respuesta Reinicio de impresora' }).click();
    await page
      .getByRole('dialog', { name: 'Eliminar respuesta guardada' })
      .getByRole('button', { name: 'Eliminar respuesta' })
      .click();
    await expect(page.getByRole('status').filter({ hasText: 'Respuesta eliminada' })).toBeVisible();
    await expect(page.getByText('Reinicio de impresora')).toHaveCount(0);
  });

  test('choosing a theme by hand marks data-theme like the other Daybook apps and survives a reload', async ({
    page,
  }) => {
    await page.goto('/');
    const html = page.locator('html');
    const rail = page.locator('#daybook-navigation');
    // The button at the foot of the rail cycles Sistema → Claro → Oscuro, like Parte Diario's.
    const theme = rail.getByRole('button', { name: /^Tema: / });
    await expect(theme).toHaveAccessibleName('Tema: Sistema');
    await expect(theme).toHaveAttribute('title', 'Cambiar a Claro');
    // The choice is saved with PUT /api/preferences; reload only after the server answered.
    const savedPreference = () =>
      page.waitForResponse(r => r.url().endsWith('/api/preferences') && r.request().method() === 'PUT' && r.ok());
    await Promise.all([savedPreference(), theme.click()]);
    await expect(theme).toHaveAccessibleName('Tema: Claro');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await Promise.all([savedPreference(), theme.click()]);
    await expect(theme).toHaveAccessibleName('Tema: Oscuro');
    await expect(theme).toHaveAttribute('title', 'Cambiar a Sistema');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(html).toHaveAttribute('data-theme-preference', 'dark');
    await expect(html).not.toHaveAttribute('data-color-scheme', /./);
    // The class that freezes transitions while the theme changes is gone again.
    await expect(html).not.toHaveClass(/db-theme-switching/);
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await page.reload();
    await expect(theme).toHaveAccessibleName('Tema: Oscuro');
    await expect(html).toHaveAttribute('data-theme', 'dark');
    // Configuración › Apariencia shows the same choice and changes it too.
    await rail.getByRole('button', { name: 'Configuración', exact: true }).click();
    await expect(page).toHaveURL(/view=account/);
    const choice = page.getByRole('group', { name: 'Tema' });
    await expect(choice.getByRole('radio', { name: 'Oscuro' })).toBeChecked();
    await Promise.all([savedPreference(), choice.getByText('Según el sistema').click()]);
    await expect(choice.getByRole('radio', { name: 'Según el sistema' })).toBeChecked();
    await expect(theme).toHaveAccessibleName('Tema: Sistema');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(html).toHaveAttribute('data-theme-preference', 'system');
  });

  test('Configuración holds the appearance, the account and its security, the session and help', async ({ page }) => {
    // The old address of «Seguridad» lands in Configuración.
    await page.goto('/?view=security');
    await expect(page).toHaveURL(/view=account/);
    await expect(page.getByRole('heading', { name: 'Configuración', level: 1 })).toBeVisible();
    const rail = page.locator('#daybook-navigation');
    await expect(rail.getByRole('button', { name: 'Configuración', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(rail.getByRole('button', { name: 'Seguridad', exact: true })).toHaveCount(0);
    const main = page.locator('main');
    await expect(main.getByRole('heading', { name: 'Cómo se ve la aplicación' })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Propietaria de Prueba', level: 2 })).toBeVisible();
    await expect(main.locator('.settings-facts').getByText(OWNER_EMAIL)).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Seguridad de tu cuenta' })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Salir de este dispositivo' })).toBeVisible();
    await expect(main.getByText('Tendrás que ingresar de nuevo para seguir.')).toBeVisible();
    const session = main.getByRole('region', { name: 'Salir de este dispositivo' });
    const signOut = session.getByRole('button', { name: 'Cerrar sesión' });
    // One way out: the security block embedded here hides its own return link and its unconfirmed sign-out.
    await expect(main.getByRole('button', { name: 'Cerrar sesión' })).toHaveCount(1);
    await expect(main.getByRole('link', { name: 'Volver a Daybook Ticket' })).toHaveCount(0);
    await expect(signOut).toHaveCSS('background-color', 'rgb(179, 38, 30)');
    expect((await signOut.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(main.getByRole('button', { name: 'Abrir el centro de ayuda' })).toBeVisible();
    await expect(page.locator('.loading')).toHaveCount(0);
    await expectNoSeriousViolations(page, 'Configuración');
    if (process.env.DAYBOOK_E2E_CAPTURES)
      await page.screenshot({ path: `${process.env.DAYBOOK_E2E_CAPTURES}/configuracion-1280.png`, fullPage: true });
    // «Cerrar sesión» asks first; «Seguir trabajando» keeps the session.
    await signOut.click();
    const dialog = page.getByRole('dialog', { name: 'Cerrar sesión' });
    await expect(dialog.getByRole('button', { name: 'Seguir trabajando' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Seguir trabajando' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).not.toHaveURL(/\/login/);
    await main.getByRole('button', { name: 'Abrir el centro de ayuda' }).click();
    await expect(page.getByRole('heading', { name: 'Centro de ayuda', level: 1 })).toBeVisible();
  });

  test('a new client is invited with their company and equipment, and the same equipment is not given twice', async ({
    page,
  }) => {
    // Inviting people is a sensitive action: the owner confirms the password first (it lasts five minutes).
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    await page.goto('/?view=team');
    await expect(page.getByRole('heading', { name: 'Equipo y clientes', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Nueva empresa' }).click();
    await page.getByLabel('Nombre de la empresa').fill('Constructora Andes');
    await page.getByRole('button', { name: 'Guardar empresa' }).click();
    await expect(page.locator('.company-list strong', { hasText: 'Constructora Andes' })).toBeVisible();

    const invite = async (name: string, email: string, serial = '5cg  1234x', phone = '9 1234 5678') => {
      await page.getByRole('button', { name: 'Invitar persona' }).click();
      const form = page.locator('.access-invite form');
      await form.getByLabel('Nombre', { exact: true }).fill(name);
      await form.getByLabel('Correo de acceso').fill(email);
      await expect(form.getByRole('group', { name: 'Empresa, contacto y equipo del cliente' })).toBeVisible();
      await form.getByRole('combobox', { name: /^Empresa/ }).selectOption({ label: 'Constructora Andes' });
      await form.getByLabel('Celular de contacto').fill(phone);
      await form.getByLabel('ID del equipo').fill('  nb-0042 ');
      await form.getByLabel('Tipo de equipo').selectOption({ label: 'Computador' });
      await form.getByLabel('N° de serie').fill(serial);
      await form.getByLabel('Marca y modelo (opcional)').fill('Dell Latitude 5440');
      return form;
    };

    // The contact mobile is required and must be Chilean: a landline is refused and nobody is invited.
    const form = await invite('Rosa Pérez', 'rosa@example.test', undefined, '2 2345 6789');
    await expectNoSeriousViolations(page, 'Invitar cliente con equipo');
    await form.getByRole('button', { name: 'Crear invitación' }).click();
    await expect(page.getByText(/El celular debe ser chileno/)).toBeVisible();
    await form.getByLabel('Celular de contacto').fill(' +56 9 1234 5678 ');
    await form.getByRole('button', { name: 'Crear invitación' }).click();
    await expect(page.getByRole('heading', { name: 'Invitación para rosa@example.test' })).toBeVisible();
    rosaInvitation = await page.getByRole('textbox', { name: 'Enlace de invitación' }).inputValue();
    // The team sees it in the list until she confirms it at sign-in.
    await expect(page.locator('.access-table tr').filter({ hasText: 'rosa@example.test' })).toContainText(
      '+56 9 1234 5678 · sin confirmar',
    );

    // Staff invitations do not ask for equipment.
    await page.getByRole('button', { name: 'Invitar persona' }).click();
    await page.locator('.access-invite form').getByLabel('Rol').selectOption({ label: 'Agente' });
    await expect(page.getByRole('group', { name: 'Empresa, contacto y equipo del cliente' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cerrar formulario' }).click();

    // The same inventory ID, typed differently, is already Rosa's: refused, and nobody is invited.
    const second = await invite('Tomás Soto', 'tomas@example.test', 'CN-0001');
    await second.getByRole('button', { name: 'Crear invitación' }).click();
    await expect(page.getByText('El equipo NB-0042 ya está asignado a Rosa Pérez.')).toBeVisible();
    // A new inventory ID with Rosa's serial number (typed differently) is refused too: the serial is unique.
    await second.getByLabel('ID del equipo').fill('NB-0043');
    await second.getByLabel('N° de serie').fill('5CG 1234X ');
    await second.getByRole('button', { name: 'Crear invitación' }).click();
    await expect(page.getByText(/La serie 5CG 1234X ya está registrada en el equipo NB-0042/)).toBeVisible();
    await expect(page.getByText('tomas@example.test')).toHaveCount(0);
  });

  test('the Equipos view lists equipment, registers more, and assigns and frees it', async ({ page }) => {
    await page.goto('/?view=equipment');
    await expect(page.getByRole('heading', { name: 'Equipos', level: 1 })).toBeVisible();
    const rows = page.locator('.equipment-row');
    // Rosa's equipment from the invitation, already assigned to her.
    const rosa = rows.filter({ hasText: 'NB-0042' });
    await expect(rosa).toBeVisible();
    // The list only reads; the assignment is changed after «Gestionar».
    await expect(rosa.locator('tr').first()).toContainText('Rosa Pérez');
    await expect(rosa.getByRole('combobox')).toHaveCount(0);
    await rosa.getByRole('button', { name: 'Gestionar NB-0042' }).click();
    await expect(rosa.getByRole('combobox', { name: 'Asignado a NB-0042' }).locator('option:checked')).toHaveText(
      'Rosa Pérez',
    );
    await rosa.getByRole('button', { name: 'Cerrar NB-0042' }).click();
    await expect(page.getByText('Todos los clientes con acceso tienen al menos un equipo registrado.')).toBeVisible();
    await expectNoSeriousViolations(page, 'Equipos');

    // Register a monitor without an owner yet.
    await page.getByRole('button', { name: 'Registrar equipo' }).click();
    const form = page.locator('.equipment-form');
    await form.getByRole('combobox', { name: /^Empresa/ }).selectOption({ label: 'Constructora Andes' });
    await form.getByLabel('ID del equipo').fill('mon-7');
    await form.getByLabel('Tipo de equipo').selectOption({ label: 'Monitor' });
    // The serial number is required: the browser stops the form until it is filled.
    await form.getByRole('button', { name: 'Registrar equipo' }).click();
    await expect(page.getByText('Equipo MON-7 registrado')).toHaveCount(0);
    await form.getByLabel('N° de serie').fill('cn-0007');
    await form.getByRole('button', { name: 'Registrar equipo' }).click();
    await expect(page.getByText('Equipo MON-7 registrado')).toBeVisible();
    const monitor = rows.filter({ hasText: 'MON-7' });
    await expect(monitor).toContainText('Monitor');
    await expect(monitor).toContainText('CN-0007');
    await expect(monitor).toContainText('Sin asignar');
    await expect(rosa).toContainText('Dell Latitude 5440');
    await expect(rosa).toContainText('5CG 1234X');

    // Only the free one under "Sin asignar".
    await page.getByRole('button', { name: 'Sin asignar', exact: true }).click();
    await expect(monitor).toBeVisible();
    await expect(rosa).toHaveCount(0);

    // Give it to Rosa: it leaves the free list.
    await monitor.getByRole('button', { name: 'Gestionar MON-7' }).click();
    await monitor.getByRole('combobox', { name: 'Asignado a MON-7' }).selectOption({ label: 'Rosa Pérez' });
    await monitor.getByRole('button', { name: 'Guardar asignación de MON-7' }).click();
    await expect(page.getByText('Equipo asignado')).toBeVisible();
    await expect(page.getByText('Ningún equipo coincide con la búsqueda.')).toBeVisible();

    // Free it again from the full list, then find Rosa's notebook by its ID typed in lower case.
    await page.getByRole('button', { name: 'Todos', exact: true }).click();
    await expect(monitor.locator('tr').first()).toContainText('Rosa Pérez');
    await monitor.getByRole('button', { name: 'Gestionar MON-7' }).click();
    await monitor.getByRole('combobox', { name: 'Asignado a MON-7' }).selectOption({ label: 'Sin asignar' });
    await monitor.getByRole('button', { name: 'Guardar asignación de MON-7' }).click();
    await expect(page.getByText('Equipo liberado')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Buscar equipo' }).fill('nb-0042');
    await expect(rosa).toBeVisible();
    await expect(monitor).toHaveCount(0);
  });

  test('a client sees their equipment in the portal and names it in a ticket that the team then sees', async ({
    page,
    browser,
  }) => {
    expect(rosaInvitation).toMatch(/^http/);
    // Rosa, in her own browser, activates her account from the real invitation link.
    const rosaContext = await browser.newContext();
    const rosa = await rosaContext.newPage();
    try {
      await rosa.goto(rosaInvitation);
      const password = `Rosa-e2e-${crypto.randomUUID()}`;
      rosaPassword = password;
      await rosa.getByLabel('Contraseña', { exact: true }).fill(password);
      await rosa.getByLabel('Repite tu contraseña').fill(password);
      await rosa.getByRole('button', { name: 'Activar mi cuenta' }).click();
      await rosa.waitForURL(url => url.pathname === '/', { timeout: 30_000 });

      const mine = rosa.getByRole('region', { name: 'Mis equipos' });
      await expect(mine).toContainText('NB-0042');
      await expect(mine).not.toContainText('MON-7');
      await expectNoSeriousViolations(rosa, 'Portal con mis equipos');

      await rosa.getByRole('button', { name: 'Nuevo ticket' }).first().click();
      const form = rosa.locator('form.client-new-ticket');
      const equipment = form.getByRole('combobox', { name: /Sobre qué equipo/ });
      // Her only equipment is already chosen.
      await expect(equipment.locator('option:checked')).toHaveText('NB-0042 · Computador');
      await form.getByLabel('Asunto').fill('El notebook no enciende');
      await form
        .getByRole('textbox', { name: 'Descripción' })
        .fill('Desde esta mañana no prende, ni conectado al cargador.');
      await form.getByRole('button', { name: 'Crear ticket' }).click();
      const created = rosa.getByText(/Ticket #\d{4} creado/);
      await expect(created).toBeVisible();
      const ticket = Number(/#(\d{4})/.exec((await created.textContent()) ?? '')?.[1]);
      expect(ticket).toBeGreaterThan(0);

      // The team sees which equipment the ticket is about.
      await page.goto(`/?ticket=${ticket}`);
      await expect(page.getByRole('heading', { name: 'El notebook no enciende', level: 1 })).toBeVisible();
      await expect(page.locator('.ticket-equipment')).toContainText('NB-0042 · Computador');
    } finally {
      await rosaContext.close();
    }
  });

  test('the team creates a ticket for a client naming their equipment and asking for a requirement', async ({
    page,
  }) => {
    const subject = 'Cambio de batería del notebook';
    await page.goto('/');
    await page.getByRole('button', { name: 'Nuevo ticket' }).click();
    const form = page.locator('form.form');
    // Without a linked client there is no equipment to choose.
    await expect(form.getByRole('combobox', { name: /Sobre qué equipo/ })).toHaveCount(0);
    // «Cuenta del cliente» is the same searchable list as in the ticket: typing part of the email finds her.
    const account = form.getByRole('combobox', { name: 'Cuenta del cliente' });
    const dialog = page.getByRole('dialog', { name: 'Nuevo ticket' });
    const accounts = page.getByRole('listbox', { name: 'Cuenta del cliente' });
    // The list opens right under the field, inside the modal (not hidden behind its top layer), and Escape closes
    // only the list: the half-written ticket stays open.
    await account.click();
    await expect(accounts).toBeVisible();
    const field = (await account.boundingBox())!;
    const list = (await accounts.boundingBox())!;
    expect(list.y - (field.y + field.height)).toBeGreaterThanOrEqual(0);
    expect(list.y - (field.y + field.height)).toBeLessThan(12);
    await page.keyboard.press('Escape');
    await expect(accounts).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await account.pressSequentially('rosa@example');
    await expect(accounts.getByRole('option')).toHaveCount(1);
    await expect(accounts.getByRole('option', { name: /Rosa Pérez/ })).toContainText('rosa@example.test');
    await accounts.getByRole('option', { name: /Rosa Pérez/ }).click();
    await expect(accounts).toHaveCount(0);
    await expect(account).toHaveValue('Rosa Pérez');
    await expect(form.locator('.staff-account-preview')).toContainText('rosa@example.test');
    const equipment = form.getByRole('combobox', { name: /Sobre qué equipo/ });
    // Rosa's only active equipment is chosen; the monitor freed earlier is not offered.
    await expect(equipment.locator('option:checked')).toHaveText('NB-0042 · Computador');
    await expect(equipment.locator('option')).not.toContainText(['MON-7 · Monitor']);
    await form.getByRole('combobox', { name: 'Tipo de solicitud' }).selectOption({ label: 'Un pedido: Equipos' });
    await form.getByLabel('Asunto').fill(subject);
    await form.getByLabel('Descripción').fill('La batería dura menos de una hora; necesita una nueva.');
    await expectNoSeriousViolations(page, 'Nuevo ticket con equipo y pedido');
    await form.getByRole('button', { name: 'Crear ticket' }).click();

    await expect(page.getByRole('heading', { name: subject, level: 1 })).toBeVisible();
    await expect(page.locator('.ticket-equipment')).toContainText('NB-0042 · Computador');
    // Asked as a requirement, it is followed from «Solicitado» without a further click.
    const panel = page.getByRole('region', { name: 'Seguimiento del requerimiento' });
    await expect(panel.locator('[aria-current="step"]')).toContainText('Solicitado');
    await expect(panel.getByRole('button', { name: 'Seguir como requerimiento' })).toHaveCount(0);
  });

  test('equipment shows its history and tickets, and is given up and reactivated', async ({ page }) => {
    await page.goto('/?view=equipment');
    await expect(page.getByRole('heading', { name: 'Equipos', level: 1 })).toBeVisible();
    const rows = page.locator('.equipment-row');
    const notebook = rows.filter({ hasText: 'NB-0042' });
    const monitor = rows.filter({ hasText: 'MON-7' });

    // Rosa's notebook: registered with her invitation and named by two tickets.
    await notebook.getByRole('button', { name: 'Gestionar NB-0042' }).click();
    await notebook.getByRole('button', { name: 'Ver historial de NB-0042' }).click();
    const notebookHistory = page.getByRole('region', { name: 'Historial de NB-0042' });
    await expect(notebookHistory).toContainText('Registrado y asignado a Rosa Pérez');
    await expect(notebookHistory.getByRole('link', { name: /El notebook no enciende/ })).toBeVisible();
    await expect(notebookHistory.getByRole('link', { name: /Cambio de batería del notebook/ })).toBeVisible();

    // The monitor went to Rosa and back; the history says so, newest first.
    await monitor.getByRole('button', { name: 'Gestionar MON-7' }).click();
    await monitor.getByRole('button', { name: 'Ver historial de MON-7' }).click();
    const monitorHistory = page.getByRole('region', { name: 'Historial de MON-7' });
    await expect(monitorHistory.locator('ol li')).toHaveText([
      /Liberado \(estaba con Rosa Pérez\)/,
      /Asignado a Rosa Pérez/,
      /Registrado sin asignar/,
    ]);
    await expect(monitorHistory).toContainText('Ningún ticket lo menciona todavía.');

    await monitor.getByRole('button', { name: 'Dar de baja MON-7' }).click();
    await expect(monitor.getByRole('group', { name: 'Confirmar baja de MON-7' })).toBeVisible();
    await expectNoSeriousViolations(page, 'Equipos con historial y baja');
    await monitor.getByRole('button', { name: 'Confirmar baja de MON-7' }).click();
    await expect(page.getByText('Equipo MON-7 dado de baja')).toBeVisible();
    await expect(monitor).toHaveCount(0);

    // Given-up equipment has its own list, from where it comes back unassigned.
    await page.getByRole('button', { name: 'Dados de baja', exact: true }).click();
    await expect(monitor).toContainText('Dado de baja');
    await expect(notebook).toHaveCount(0);
    await monitor.getByRole('button', { name: 'Gestionar MON-7' }).click();
    await monitor.getByRole('button', { name: 'Ver historial de MON-7' }).click();
    await expect(page.getByRole('region', { name: 'Historial de MON-7' }).locator('ol li').first()).toContainText(
      'Dado de baja',
    );
    await monitor.getByRole('button', { name: 'Reactivar MON-7' }).click();
    await expect(page.getByText('Equipo MON-7 reactivado')).toBeVisible();
    await expect(page.getByText('No hay equipos dados de baja.')).toBeVisible();
    await page.getByRole('button', { name: 'Sin asignar', exact: true }).click();
    await expect(monitor).toBeVisible();
  });

  test('a requirement is followed stage by stage, with a committed date and a reported delay', async ({ page }) => {
    const day = (offset: number) => {
      const [year, month, date] = todayIn('America/Santiago', new Date()).split('-').map(Number);
      return new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10);
    };
    const subject = 'Necesito un monitor adicional';
    await page.goto('/');
    await page.getByRole('button', { name: 'Nuevo ticket' }).click();
    await page.getByLabel('Nombre del solicitante').fill('Rosa Pérez');
    await page.getByLabel('Correo electrónico').fill('rosa@example.test');
    await page.getByLabel('Asunto').fill(subject);
    await page.getByLabel('Descripción').fill('Solicito un monitor adicional para mi puesto de trabajo.');
    await page.getByRole('button', { name: 'Crear ticket' }).click();
    // The desk opens the new ticket right away.
    await expect(page.getByRole('heading', { name: subject, level: 1 })).toBeVisible();

    const panel = page.getByRole('region', { name: 'Seguimiento del requerimiento' });
    await panel.getByRole('button', { name: 'Seguir como requerimiento' }).click();
    await expect(panel.getByRole('list', { name: 'Avance del requerimiento' })).toBeVisible();
    await expect(panel.locator('[aria-current="step"]')).toContainText('Solicitado');

    await panel.getByLabel('Fecha comprometida').fill(day(5));
    await panel.getByRole('button', { name: 'Guardar fecha' }).click();
    await expect(page.getByText('Fecha comprometida guardada')).toBeVisible();

    await panel.getByRole('combobox', { name: 'Mover a' }).selectOption({ label: 'En gestión' });
    await panel.getByRole('button', { name: 'Cambiar etapa' }).click();
    await expect(panel.locator('[aria-current="step"]')).toContainText('En gestión');

    await panel.getByRole('button', { name: 'Informar retraso' }).click();
    await panel.getByRole('combobox', { name: 'Motivo del retraso' }).selectOption({ label: 'Proveedor' });
    await panel.getByLabel('Nueva fecha comprometida').fill(day(10));
    await panel.getByLabel(/Nota para el cliente/).fill('El proveedor despacha el lunes');
    await panel.getByRole('button', { name: 'Informar retraso' }).click();
    await expect(panel).toContainText('Proveedor · El proveedor despacha el lunes');

    await panel.getByRole('combobox', { name: 'Mover a' }).selectOption({ label: 'Listo para entregar' });
    await panel.getByRole('button', { name: 'Cambiar etapa' }).click();
    await expect(panel.locator('[aria-current="step"]')).toContainText('Listo para entregar');
    // Going back needs a reason; "Entregado" is not offered here (it records the equipment, F6-B4).
    await expect(panel.getByRole('combobox', { name: 'Mover a' }).locator('option')).not.toContainText(['Entregado']);
    await panel.getByRole('combobox', { name: 'Mover a' }).selectOption({ label: 'En gestión' });
    await panel.getByLabel('Motivo').fill('El monitor llegó con un píxel muerto');
    await panel.getByRole('button', { name: 'Cambiar etapa' }).click();
    await expect(panel.locator('[aria-current="step"]')).toContainText('En gestión');

    await panel.getByText(/Historial del seguimiento/).click();
    await expect(panel.getByRole('listitem').filter({ hasText: 'Retraso: Proveedor' })).toBeVisible();
    await expect(
      panel.getByRole('listitem').filter({ hasText: 'En gestión · El monitor llegó con un píxel muerto' }),
    ).toBeVisible();
    await expectNoSeriousViolations(page, 'Ticket con seguimiento de requerimiento');

    await page.goto('/?view=requirements');
    await expect(page.getByRole('heading', { name: 'Requerimientos', level: 1 })).toBeVisible();
    const row = page.locator('.requirements-rows li').filter({ hasText: subject });
    await expect(row).toContainText('En gestión');
    await expect(row).toContainText('Retraso: Proveedor');
    await expectNoSeriousViolations(page, 'Requerimientos');
  });

  test('a client asks for a requirement in the portal and follows it, delay included', async ({ page, browser }) => {
    expect(rosaPassword).not.toBe('');
    const subject = 'Necesito acceso al sistema de remuneraciones';
    const rosaContext = await browser.newContext();
    const rosa = await rosaContext.newPage();
    try {
      await rosa.goto(new URL('/login', rosaInvitation).toString());
      await rosa.getByLabel('Correo electrónico').fill('rosa@example.test');
      await rosa.getByLabel('Contraseña').fill(rosaPassword);
      await rosa.getByRole('button', { name: 'Entrar a mi espacio' }).click();
      await rosa.waitForURL(url => url.pathname === '/', { timeout: 30_000 });

      await rosa.getByRole('button', { name: 'Nuevo ticket' }).first().click();
      const form = rosa.locator('form.client-new-ticket');
      await form
        .getByRole('combobox', { name: 'Tipo de solicitud' })
        .selectOption({ label: 'Un pedido: Cuentas de usuarios' });
      await form.getByRole('combobox', { name: /Sobre qué equipo/ }).selectOption({ label: 'No es sobre un equipo' });
      await form.getByLabel('Asunto').fill(subject);
      await form.getByRole('textbox', { name: 'Descripción' }).fill('Para revisar mis liquidaciones de sueldo.');
      await form.getByRole('button', { name: 'Crear ticket' }).click();
      const created = rosa.getByText(/Ticket #\d{4} creado/);
      await expect(created).toBeVisible();
      const ticket = Number(/#(\d{4})/.exec((await created.textContent()) ?? '')?.[1]);

      // The follow-up starts on its own: the tracking line is there from the first moment.
      const tracking = rosa.getByRole('region', { name: 'Seguimiento de tu requerimiento' });
      await expect(tracking.locator('[aria-current="step"]')).toContainText('Solicitado');
      await expect(tracking).toContainText('Por confirmar');

      // The team moves it and reports a delay; Rosa sees why.
      await page.goto(`/?ticket=${ticket}`);
      const panel = page.getByRole('region', { name: 'Seguimiento del requerimiento' });
      await panel.getByRole('combobox', { name: 'Mover a' }).selectOption({ label: 'En gestión' });
      await panel.getByRole('button', { name: 'Cambiar etapa' }).click();
      await expect(panel.locator('[aria-current="step"]')).toContainText('En gestión');
      await panel.getByRole('button', { name: 'Informar retraso' }).click();
      await panel.getByRole('combobox', { name: 'Motivo del retraso' }).selectOption({ label: 'Aprobación pendiente' });
      const [year, month, date] = todayIn('America/Santiago', new Date()).split('-').map(Number);
      await panel
        .getByLabel('Nueva fecha comprometida')
        .fill(new Date(Date.UTC(year, month - 1, date + 7)).toISOString().slice(0, 10));
      await panel.getByLabel(/Nota para el cliente/).fill('Falta la firma de tu jefatura');
      await panel.getByRole('button', { name: 'Informar retraso' }).click();
      await expect(panel).toContainText('Aprobación pendiente · Falta la firma de tu jefatura');

      // From the portal home, "Mis requerimientos" lists it and opens it.
      await rosa.goto(new URL('/', rosaInvitation).toString());
      const list = rosa.getByRole('region', { name: 'Mis requerimientos' });
      await expect(list).toContainText('Cuentas de usuarios · En gestión');
      await list.getByRole('button', { name: new RegExp(subject) }).click();
      const followed = rosa.getByRole('region', { name: 'Seguimiento de tu requerimiento' });
      await expect(followed.locator('[aria-current="step"]')).toContainText('En gestión');
      await expect(followed).toContainText('Aprobación pendiente · Falta la firma de tu jefatura');
      await expect(followed.getByRole('list', { name: 'Historial del requerimiento' })).toContainText(
        'Retraso: Aprobación pendiente',
      );
      await expectNoSeriousViolations(rosa, 'Requerimiento en el portal');
    } finally {
      await rosaContext.close();
    }
  });

  test('delivering a requested monitor assigns it to the client, solves the ticket, and the client confirms', async ({
    page,
    browser,
  }) => {
    expect(rosaPassword).not.toBe('');
    const subject = 'Necesito un segundo monitor';
    const rosaContext = await browser.newContext();
    const rosa = await rosaContext.newPage();
    try {
      await rosa.goto(new URL('/login', rosaInvitation).toString());
      await rosa.getByLabel('Correo electrónico').fill('rosa@example.test');
      await rosa.getByLabel('Contraseña').fill(rosaPassword);
      await rosa.getByRole('button', { name: 'Entrar a mi espacio' }).click();
      await rosa.waitForURL(url => url.pathname === '/', { timeout: 30_000 });
      await rosa.getByRole('button', { name: 'Nuevo ticket' }).first().click();
      const form = rosa.locator('form.client-new-ticket');
      await form.getByRole('combobox', { name: 'Tipo de solicitud' }).selectOption({ label: 'Un pedido: Equipos' });
      await form.getByRole('combobox', { name: /Sobre qué equipo/ }).selectOption({ label: 'No es sobre un equipo' });
      await form.getByLabel('Asunto').fill(subject);
      await form.getByRole('textbox', { name: 'Descripción' }).fill('Para trabajar con dos pantallas.');
      await form.getByRole('button', { name: 'Crear ticket' }).click();
      const created = rosa.getByText(/Ticket #\d{4} creado/);
      await expect(created).toBeVisible();
      const ticket = Number(/#(\d{4})/.exec((await created.textContent()) ?? '')?.[1]);

      // The team delivers it with the monitor's inventory ID: assigned to Rosa, and the ticket is solved.
      await page.goto(`/?ticket=${ticket}`);
      const panel = page.getByRole('region', { name: 'Seguimiento del requerimiento' });
      await panel.getByLabel('ID del equipo entregado').fill('mon-9');
      await panel.getByLabel('Tipo de equipo').selectOption({ label: 'Monitor' });
      await panel.getByLabel('N° de serie').fill('cn-0009');
      await panel.getByRole('button', { name: 'Marcar entregado' }).click();
      await expect(page.getByText('Requerimiento entregado y ticket solucionado')).toBeVisible();
      await expect(panel.locator('[aria-current="step"]')).toHaveCount(0);
      await expect(panel).toContainText('equipo MON-9');
      await expect(panel).toContainText('Sin confirmar (es opcional)');
      await expect(page.getByRole('button', { name: 'Marcar solucionado' })).toHaveCount(0);
      await expect(page.locator('.ticket-equipment')).toContainText('MON-9 · Monitor');

      // Rosa sees the delivery, confirms it (once), and the monitor is now hers.
      await rosa.goto(new URL('/', rosaInvitation).toString());
      await expect(rosa.getByRole('region', { name: 'Mis equipos' })).toContainText('MON-9');
      await rosa
        .getByRole('region', { name: 'Mis requerimientos' })
        .getByRole('button', { name: new RegExp(subject) })
        .click();
      const tracking = rosa.getByRole('region', { name: 'Seguimiento de tu requerimiento' });
      await expect(tracking).toContainText('Fue entregado.');
      await expect(tracking).toContainText('MON-9');
      await tracking.getByRole('button', { name: 'Confirmar recepción' }).click();
      await expect(tracking).toContainText('Confirmaste que lo recibiste.');
      await expect(tracking.getByRole('button', { name: 'Confirmar recepción' })).toHaveCount(0);
      await expectNoSeriousViolations(rosa, 'Requerimiento entregado en el portal');
    } finally {
      await rosaContext.close();
    }

    // The section counts it and exports the list.
    await page.goto('/?view=requirements');
    const summary = page.getByRole('region', { name: 'Resumen de requerimientos' });
    await expect(summary).toContainText('entregados');
    await expect(summary).toContainText('Proveedor');
    const download = page.waitForEvent('download');
    await summary.getByRole('button', { name: 'Exportar CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^requerimientos-\d{4}-\d{2}-\d{2}\.csv$/);
    await expectNoSeriousViolations(page, 'Requerimientos con resumen');
  });

  test('solving several tickets at once asks first, and «Cancelar» leaves them as they were', async ({ page }) => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const ids: number[] = [];
    const statuses = async () =>
      (
        await pool.query<{ status: string }>(`SELECT status FROM tickets WHERE id = ANY($1::int[]) ORDER BY id`, [ids])
      ).rows.map(row => row.status);
    try {
      const owner = (await pool.query<{ ownerId: string }>(`SELECT "ownerId" FROM organizations WHERE id='daybook'`))
        .rows[0].ownerId;
      const now = new Date().toISOString();
      const due = new Date(Date.now() + 86_400_000).toISOString();
      for (const subject of ['Lote: mouse sin batería', 'Lote: teclado sin la letra ñ']) {
        const ticket = await pool.query<{ id: number }>(
          `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,"createdAt","updatedAt","dueAt")
           VALUES ($1,$4,$2,'Cliente Lote','lote@example.test','Soporte técnico','open','normal',$3,$3,$5) RETURNING id`,
          [owner, subject, now, randomUUID(), due],
        );
        ids.push(ticket.rows[0].id);
        await pool.query(
          `INSERT INTO messages ("ownerId","ticketId",author,"authorRole",body,kind,"createdAt") VALUES ($1,$2,'Cliente Lote','client','Se cayó al piso.','request',$3)`,
          [owner, ticket.rows[0].id, now],
        );
      }

      await page.goto('/');
      const bar = page.locator('.bulk-bar');
      const dialog = page.getByRole('dialog', { name: 'Marcar como solucionados' });
      // With one ticket the question is in singular.
      await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(ids[0])}` }).check();
      await bar.getByRole('button', { name: 'Marcar como solucionados' }).click();
      await expect(dialog).toContainText(
        'Vas a marcar 1 ticket como solucionado. Al cliente se le pedirá que evalúe la atención',
      );
      await expect(dialog.getByRole('button', { name: 'Solucionar 1 ticket' })).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toBeHidden();
      await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(ids[1])}` }).check();
      await expect(bar).toContainText('2 seleccionados');
      await bar.getByRole('button', { name: 'Marcar como solucionados' }).click();
      await expect(dialog).toContainText('Vas a marcar 2 tickets como solucionados. A cada cliente');
      await expect(dialog).toContainText('no se puede deshacer');
      // Focus starts on the safe choice; the red button names the action.
      await expect(dialog.getByRole('button', { name: 'Cancelar' })).toBeFocused();
      await expect(dialog.getByRole('button', { name: 'Solucionar 2 tickets' })).toBeVisible();
      await expectNoSeriousViolations(page, 'Confirmar solucionar varios');
      await dialog.getByRole('button', { name: 'Cancelar' }).click();
      await expect(dialog).toBeHidden();
      await expect(bar).toContainText('2 seleccionados');
      expect(await statuses()).toEqual(['open', 'open']);

      await bar.getByRole('button', { name: 'Marcar como solucionados' }).click();
      await dialog.getByRole('button', { name: 'Solucionar 2 tickets' }).click();
      await expect(page.getByRole('status').filter({ hasText: '2 tickets solucionados' })).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(bar).toHaveCount(0);
      await expect.poll(statuses).toEqual(['resolved', 'resolved']);

      // Once solved, the same two are closed together: closing is offered only when every one is solved.
      await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(ids[0])}` }).check();
      await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(ids[1])}` }).check();
      await expect(bar.getByRole('button', { name: 'Marcar como solucionados' })).toHaveCount(0);
      await bar.getByRole('button', { name: 'Cerrar seleccionados' }).click();
      const closing = page.getByRole('dialog', { name: 'Cerrar tickets' });
      await expect(closing).toContainText(
        'Vas a cerrar 2 tickets ya solucionados. Un ticket cerrado solo se puede reabrir.',
      );
      await expect(closing.getByRole('button', { name: 'Cancelar' })).toBeFocused();
      await expectNoSeriousViolations(page, 'Confirmar cerrar varios');
      await closing.getByRole('button', { name: 'Cerrar 2 tickets' }).click();
      await expect(page.getByRole('status').filter({ hasText: '2 tickets cerrados' })).toBeVisible();
      await expect(bar).toHaveCount(0);
      await expect.poll(statuses).toEqual(['closed', 'closed']);
    } finally {
      await pool.end();
    }
  });

  test('after solving several tickets, focus lands on the head of the list and the result is announced', async ({
    page,
  }, testInfo) => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    try {
      const owner = (await pool.query<{ ownerId: string }>(`SELECT "ownerId" FROM organizations WHERE id='daybook'`))
        .rows[0].ownerId;
      const seed = async (subjects: string[]) => {
        const now = new Date().toISOString();
        const due = new Date(Date.now() + 86_400_000).toISOString();
        const ids: number[] = [];
        for (const subject of subjects) {
          const ticket = await pool.query<{ id: number }>(
            `INSERT INTO tickets ("ownerId","creationKey",subject,"requesterName","requesterEmail",department,status,priority,"createdAt","updatedAt","dueAt")
             VALUES ($1,$4,$2,'Cliente Foco','foco@example.test','Soporte técnico','open','normal',$3,$3,$5) RETURNING id`,
            [owner, subject, now, randomUUID(), due],
          );
          ids.push(ticket.rows[0].id);
          await pool.query(
            `INSERT INTO messages ("ownerId","ticketId",author,"authorRole",body,kind,"createdAt") VALUES ($1,$2,'Cliente Foco','client','No funciona.','request',$3)`,
            [owner, ticket.rows[0].id, now],
          );
        }
        return ids;
      };
      const bar = page.locator('.bulk-bar');
      const dialog = page.getByRole('dialog', { name: 'Marcar como solucionados' });
      const status = page.locator('.toast-region[role="status"]');
      const activeQueue = page.locator('.queue-tabs').getByRole('button', { pressed: true });
      const solveSelected = async (count: number) => {
        await bar.getByRole('button', { name: 'Marcar como solucionados' }).click();
        await dialog.getByRole('button', { name: `Solucionar ${count} ticket${count === 1 ? '' : 's'}` }).click();
        await expect(dialog).toBeHidden();
      };

      // The desk on a wide screen (table) and on a phone (cards): the same bar, the same landing place.
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ] as const) {
        await page.setViewportSize({ width, height });
        const ids = await seed([`Foco ${width}: cargador que calienta`, `Foco ${width}: monitor con rayas`]);
        await page.goto('/');
        for (const id of ids)
          await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(id)}` }).click();
        await expect(bar).toContainText('2 seleccionados');
        await solveSelected(2);
        await expect(bar).toHaveCount(0);
        // The status region, polite and present before the notice, says what happened.
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect(status).toContainText('2 tickets solucionados');
        // Focus is not lost on <body>: it sits on the active queue tab, the head of the list, in view.
        await expect(activeQueue).toBeFocused();
        await expect(activeQueue).toBeInViewport();
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
        await page.screenshot({ path: testInfo.outputPath(`foco-tras-solucionar-${width}.png`) });
        // And it stays there once the list has refreshed.
        await page.waitForTimeout(1500);
        await expect(activeQueue).toBeFocused();
        // From there the keyboard goes on through the list.
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => document.activeElement?.closest('.ticket-panel') !== null)).toBe(true);
      }

      // If one of them fails, the bar stays with the one left, the error is said, and focus goes back to its button.
      await page.setViewportSize({ width: 1440, height: 900 });
      const [kept, refused] = await seed(['Foco: parlante sin sonido', 'Foco: cámara que no enciende']);
      await page.goto('/');
      await page.route(`**/api/tickets/${refused}`, route =>
        route.request().method() === 'PATCH'
          ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"No se pudo guardar."}' })
          : route.fallback(),
      );
      for (const id of [kept, refused])
        await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(id)}` }).click();
      await solveSelected(2);
      await expect(page.getByRole('alert').filter({ hasText: 'Se solucionaron 1 de 2' })).toContainText(
        `No se pudieron solucionar: #${String(refused).padStart(4, '0')}.`,
      );
      // One left, said in singular.
      await expect(bar.locator('strong')).toHaveText('1 seleccionado');
      await expect(bar.getByRole('button', { name: 'Marcar como solucionados' })).toBeFocused();
      await page.unroute(`**/api/tickets/${refused}`);

      // The bar's own «Cancelar» also takes the bar away: focus goes to the head of the list, not to <body>.
      await bar.getByRole('button', { name: 'Cancelar' }).click();
      await expect(bar).toHaveCount(0);
      await expect(activeQueue).toBeFocused();

      // Solved on a second try, so the ticket does not stay open for the tests that follow.
      await page.getByRole('checkbox', { name: `Seleccionar ticket ${ticketNumber(refused)}` }).click();
      await solveSelected(1);
      await expect(status).toContainText('Ticket solucionado');
      await expect(activeQueue).toBeFocused();
      await expect
        .poll(async () =>
          (
            await pool.query<{ status: string }>(`SELECT status FROM tickets WHERE id = ANY($1::int[]) ORDER BY id`, [
              [kept, refused],
            ])
          ).rows.map(row => row.status),
        )
        .toEqual(['resolved', 'resolved']);
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await pool.end();
    }
  });

  test('the portal says under each field what a new ticket lacks, and its notices sit bottom centre, in view', async ({
    browser,
  }) => {
    expect(rosaPassword).not.toBe('');
    const rosaContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const rosa = await rosaContext.newPage();
    // The notice is fixed at the bottom centre of the screen, whatever was scrolled.
    const expectBottomCentre = async (notice: Locator, name: string) => {
      await expect(notice, name).toBeVisible();
      const box = (await notice.boundingBox())!;
      expect(Math.abs(box.x + box.width / 2 - 195), `${name}: centrado`).toBeLessThanOrEqual(2);
      expect(box.y, `${name}: dentro de la pantalla`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${name}: abajo`).toBeLessThanOrEqual(844);
      expect(box.y + box.height, `${name}: abajo`).toBeGreaterThan(844 - 120);
    };
    try {
      await rosa.goto(new URL('/login', rosaInvitation).toString());
      await rosa.getByLabel('Correo electrónico').fill('rosa@example.test');
      await rosa.getByLabel('Contraseña').fill(rosaPassword);
      await rosa.getByRole('button', { name: 'Entrar a mi espacio' }).click();
      await rosa.waitForURL(url => url.pathname === '/', { timeout: 30_000 });

      // «Crear ticket» is not a dead button: pressed with nothing written, it says what is missing.
      await rosa.getByRole('button', { name: 'Nuevo ticket' }).first().click();
      const form = rosa.locator('form.client-new-ticket');
      const create = form.getByRole('button', { name: 'Crear ticket' });
      const subject = form.getByRole('textbox', { name: 'Asunto' });
      const description = form.getByRole('textbox', { name: 'Descripción' });
      await expect(create).toBeEnabled();
      await create.click();
      const subjectError = form.getByText('Escribe el asunto', { exact: true });
      const descriptionError = form.getByText('Escribe la descripción', { exact: true });
      await expect(subjectError).toBeVisible();
      await expect(descriptionError).toBeVisible();
      await expect(subject).toBeFocused();
      await expect(subject).toHaveAttribute('aria-invalid', 'true');
      await expect(subject).toHaveAccessibleDescription('Escribe el asunto');
      await expect(description).toHaveAttribute('aria-invalid', 'true');
      // The message sits right under its field.
      const field = (await subject.boundingBox())!;
      const message = (await subjectError.boundingBox())!;
      expect(message.y).toBeGreaterThanOrEqual(field.y + field.height);
      expect(message.y - (field.y + field.height)).toBeLessThan(20);
      // Department is still asked; priority is the team's to set.
      await expect(form.getByRole('combobox', { name: 'Departamento' })).toBeVisible();
      await expect(form.getByRole('combobox', { name: 'Prioridad' })).toHaveCount(0);
      await expectNoSeriousViolations(rosa, 'Nuevo ticket del portal con campos por llenar');

      await subject.fill('La pantalla parpadea al abrir el correo');
      await expect(subjectError).toHaveCount(0);
      await expect(subject).toHaveAttribute('aria-invalid', 'false');
      await create.click();
      await expect(description).toBeFocused();
      await description.fill('Parpadea cada vez que abro un correo con imágenes.');
      await expect(descriptionError).toHaveCount(0);
      await create.click();
      const created = rosa.getByRole('status').filter({ hasText: /Ticket #\d{4} creado/ });
      await expectBottomCentre(created.locator('.toast'), 'Aviso de ticket creado');

      // A reply at the end of the chat: the confirmation is in view, not at the top of the page.
      await rosa
        .getByRole('navigation', { name: 'Portal de clientes' })
        .getByRole('button', { name: 'Mis tickets' })
        .click();
      await rosa.getByRole('button', { name: /El notebook no enciende/ }).click();
      const composer = rosa.locator('form.client-composer');
      const reply = composer.getByRole('textbox', { name: 'Añadir una respuesta' });
      await reply.fill('Lo probé con otro cargador y sigue igual.');
      await composer.getByRole('button', { name: 'Enviar respuesta' }).click();
      const sent = rosa.getByRole('status').filter({ hasText: 'Respuesta enviada' });
      await expectBottomCentre(sent.locator('.toast'), 'Aviso de respuesta enviada');

      // A failed send: the error is the red notice with a warning icon, and it stays until it is closed.
      await rosa.route('**/api/tickets/*/messages', route =>
        route.request().method() === 'POST' ? route.abort() : route.fallback(),
      );
      await reply.fill('Este envío no llega.');
      await composer.getByRole('button', { name: 'Enviar respuesta' }).click();
      const failed = rosa.getByRole('alert').filter({ hasText: 'Se interrumpió la conexión' });
      const errorNotice = failed.locator('.toast.error');
      await expectBottomCentre(errorNotice, 'Aviso de error');
      await expect(errorNotice.locator('svg').first()).toHaveClass(/lucide-(triangle-alert|alert-triangle)/);
      await expect(sent).toHaveCount(0);
      await expectNoSeriousViolations(rosa, 'Aviso de error en el portal');
      await failed.getByRole('button', { name: 'Cerrar aviso' }).click();
      await expect(failed).toHaveCount(0);
      await rosa.unroute('**/api/tickets/*/messages');
      await reply.fill('');
      // Sign-in allows 5 tries a minute; the next phone test reuses this session instead of signing in again.
      rosaPhoneSession = await rosaContext.storageState();
    } finally {
      await rosaContext.close();
    }
  });

  test('the portal does not ask the client for a priority, and the server ignores one sent by hand', async ({
    browser,
    page,
  }, testInfo) => {
    expect(rosaPhoneSession).toBeDefined();
    // The session from the test above: signing in again would spend the sign-in limit.
    const rosaContext = await browser.newContext({
      storageState: rosaPhoneSession,
      viewport: { width: 1440, height: 900 },
    });
    const rosa = await rosaContext.newPage();
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const saved = async (id: number) =>
      (
        await pool.query<{ priority: string; dueAt: string; slaStartedAt: string; slaPolicySnapshot: unknown }>(
          `SELECT priority,"dueAt","slaStartedAt","slaPolicySnapshot" FROM tickets WHERE id=$1`,
          [id],
        )
      ).rows[0];
    // The SLA deadline is the one of the priority actually saved.
    const expectNormalDeadline = async (id: number) => {
      const row = await saved(id);
      expect(row.priority).toBe('normal');
      const policy = readServicePolicySnapshot(row.slaPolicySnapshot);
      expect(policy).not.toBeNull();
      expect(new Date(row.dueAt).toISOString()).toBe(
        calculateTicketDueAt(new Date(row.slaStartedAt).toISOString(), 'normal', policy!),
      );
    };
    try {
      await rosa.goto(new URL('/', rosaInvitation).toString());
      await rosa.getByRole('button', { name: 'Nuevo ticket' }).first().click();
      const form = rosa.locator('form.client-new-ticket');
      await expect(form.getByRole('combobox', { name: 'Departamento' })).toBeVisible();
      await expect(form.getByRole('combobox', { name: 'Tipo de solicitud' })).toBeVisible();
      await expect(form.getByRole('combobox', { name: 'Prioridad' })).toHaveCount(0);
      await expect(form).not.toContainText('Urgente');
      await expectNoSeriousViolations(rosa, 'Nuevo ticket del portal sin prioridad');
      // On a wide screen Departamento and Tipo de solicitud share the row (no half row left empty); on a phone they stack.
      const department = form.getByRole('combobox', { name: 'Departamento' });
      const kind = form.getByRole('combobox', { name: 'Tipo de solicitud' });
      let [a, b] = [(await department.boundingBox())!, (await kind.boundingBox())!];
      expect(Math.abs(a.y - b.y)).toBeLessThan(2);
      expect(b.x).toBeGreaterThan(a.x + a.width);
      await form.screenshot({ path: testInfo.outputPath('portal-sin-prioridad-1440.png') });
      await rosa.setViewportSize({ width: 390, height: 844 });
      [a, b] = [(await department.boundingBox())!, (await kind.boundingBox())!];
      expect(b.y).toBeGreaterThan(a.y + a.height);
      expect(
        await rosa.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
      ).toBeLessThanOrEqual(1);
      await expectNoSeriousViolations(rosa, 'Nuevo ticket del portal sin prioridad en un teléfono');
      await rosa.screenshot({ path: testInfo.outputPath('portal-sin-prioridad-390.png'), fullPage: true });

      await form.getByRole('textbox', { name: 'Asunto' }).fill('El escáner no lee los códigos de barra');
      await form
        .getByRole('textbox', { name: 'Descripción' })
        .fill('Lee la etiqueta pero no aparece nada en pantalla.');
      const sending = rosa.waitForRequest(
        request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/api/tickets'),
      );
      await form.getByRole('button', { name: 'Crear ticket' }).click();
      const request = await sending;
      expect(request.postDataJSON()).not.toHaveProperty('priority');
      await expect(rosa.getByRole('status').filter({ hasText: /Ticket #\d{4} creado/ })).toBeVisible();
      // The ticket shows the priority the team starts from.
      await expect(rosa.locator('dt', { hasText: 'Prioridad' }).locator('xpath=following-sibling::dd[1]')).toHaveText(
        'Normal',
      );
      const created = (
        await pool.query<{ id: number }>(`SELECT id FROM tickets WHERE subject=$1`, [
          'El escáner no lee los códigos de barra',
        ])
      ).rows[0].id;
      await expectNormalDeadline(created);

      // A request made by hand with «urgent» is saved as «normal», with the normal deadline.
      const forged = await rosa.evaluate(
        async ({ url, body }) => {
          const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          return {
            status: response.status,
            json: (await response.json()) as { ticket: { id: number; priority: string } },
          };
        },
        {
          url: request.url(),
          body: {
            subject: 'Pedido hecho a mano con prioridad urgente',
            body: 'Esta petición no pasa por el formulario.',
            department: (request.postDataJSON() as { department: string }).department,
            bodyFormat: 'markdown',
            operationId: randomUUID(),
            priority: 'urgent',
          },
        },
      );
      expect(forged.status).toBe(201);
      expect(forged.json.ticket.priority).toBe('normal');
      await expectNormalDeadline(forged.json.ticket.id);
      await rosa.goto(new URL('/', rosaInvitation).toString());
      await rosa.screenshot({ path: testInfo.outputPath('portal-detalle-normal-390.png') });

      // The team still sets it: the same request from the desk keeps «urgent», with the urgent deadline.
      await page.goto('/');
      const staff = await page.evaluate(
        async body => {
          const response = await fetch('/api/tickets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          return {
            status: response.status,
            json: (await response.json()) as { ticket: { id: number; priority: string } },
          };
        },
        {
          subject: 'El equipo marca este ticket como urgente',
          body: 'Creado desde la mesa de ayuda.',
          requesterName: 'Cliente Urgente',
          requesterEmail: 'urgente@example.test',
          department: (request.postDataJSON() as { department: string }).department,
          operationId: randomUUID(),
          priority: 'urgent',
        },
      );
      expect(staff.status).toBe(201);
      expect(staff.json.ticket.priority).toBe('urgent');
      const row = await saved(staff.json.ticket.id);
      expect(row.priority).toBe('urgent');
      expect(new Date(row.dueAt).toISOString()).toBe(
        calculateTicketDueAt(
          new Date(row.slaStartedAt).toISOString(),
          'urgent',
          readServicePolicySnapshot(row.slaPolicySnapshot)!,
        ),
      );
      // The two deadlines differ, so the forged ticket really got the normal one.
      const hours = readServicePolicySnapshot(row.slaPolicySnapshot)!.slaHours;
      expect(hours.urgent).not.toBe(hours.normal);
    } finally {
      await pool.end();
      await rosaContext.close();
    }
  });

  test('on a phone the client reply box fits a finger, and signing out of the portal asks first', async ({
    browser,
  }) => {
    expect(rosaPhoneSession).toBeDefined();
    const rosaContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      storageState: rosaPhoneSession,
    });
    const rosa = await rosaContext.newPage();
    try {
      await rosa.goto(new URL('/', rosaInvitation).toString());
      expect(await rosa.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);

      await rosa.getByRole('button', { name: /El notebook no enciende/ }).click();
      const composer = rosa.locator('form.client-composer');
      await expect(composer.getByPlaceholder('Escribe tu respuesta o añade información…')).toBeVisible();
      await composer.getByRole('toolbar').getByRole('button', { name: 'Formato' }).click();
      const controls = [
        ...(await composer.getByRole('toolbar').getByRole('button').all()),
        composer.locator('label.attachment-picker'),
        composer.getByRole('button', { name: 'Enviar respuesta' }),
      ];
      expect(controls.length).toBeGreaterThan(5);
      for (const control of controls) {
        await expect(control).toBeVisible();
        expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }

      const signOut = rosa.getByRole('button', { name: 'Cerrar sesión' });
      const door = (await signOut.boundingBox())!;
      expect(door.width, 'Cerrar sesión: ancho con el dedo').toBeGreaterThanOrEqual(44);
      expect(door.height, 'Cerrar sesión: alto con el dedo').toBeGreaterThanOrEqual(44);
      await signOut.click();
      const dialog = rosa.getByRole('dialog', { name: 'Cerrar sesión' });
      await expect(dialog).toContainText('Vas a salir de Daybook Ticket en este dispositivo');
      await expect(dialog.getByRole('button', { name: 'Seguir trabajando' })).toBeFocused();
      await expectNoSeriousViolations(rosa, 'Confirmar cierre de sesión en el portal');
      await dialog.getByRole('button', { name: 'Seguir trabajando' }).click();
      await expect(dialog).toBeHidden();
      await expect(rosa).not.toHaveURL(/\/login/);

      await signOut.click();
      await dialog.getByRole('button', { name: 'Cerrar sesión' }).click();
      await expect(rosa).toHaveURL(/\/login/);
    } finally {
      await rosaContext.close();
    }
  });

  test('clients are imported in bulk from a spreadsheet: checked first, created all at once, links downloaded', async ({
    page,
    browser,
  }) => {
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();
    await page.goto('/?view=team');
    await page.getByRole('button', { name: 'Importar clientes' }).click();
    const panel = page.getByRole('region', { name: 'Importar clientes desde una planilla' });
    await expect(panel).toBeVisible();

    // The template opens in Excel in Spanish: «;», a BOM and the column names.
    const templateDownload = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Descargar plantilla' }).click();
    const template = await (await templateDownload).createReadStream();
    let templateText = '';
    for await (const chunk of template) templateText += chunk.toString('utf8');
    expect(templateText).toContain(
      '"Nombre";"Correo";"Empresa";"Celular";"ID del equipo";"Tipo de equipo";"N° de serie"',
    );

    const upload = (lines: string[]) =>
      panel.getByLabel('Archivo CSV').setInputFiles({
        name: 'clientes.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(`﻿${lines.join('\r\n')}\r\n`, 'utf8'),
      });
    const header = 'Nombre;Correo;Empresa;Celular;ID del equipo;Tipo de equipo;N° de serie;Marca y modelo';
    const good = [
      'Lucía Rojas;lucia.rojas@example.test;Constructora Andes;9 1111 2222;nb-0100;Computador;5cg-0100;HP 440 G9',
      // MON-7 is in the inventory without an owner: it is assigned, not duplicated.
      'Pablo Díaz;pablo.diaz@example.test;constructora andes;56933334444;MON-7;Monitor;CN-0007;',
      'Marta Vega;marta.vega@example.test;Minera Sur;9 5555 6666;NB-0101;Computador;5CG-0101;',
    ];

    // First file: Rosa already has an account and «Minera Sur» does not exist. Nothing can be created.
    await upload([
      header,
      'Rosa Pérez;rosa@example.test;Constructora Andes;9 1234 5678;NB-0200;Computador;S-200;',
      ...good,
    ]);
    await panel.getByRole('button', { name: 'Revisar archivo' }).click();
    await expect(panel.getByRole('status')).toContainText('2 de 4 filas listas');
    await expect(panel.getByText('Este correo ya tiene una cuenta o invitación en el espacio.')).toBeVisible();
    await expect(panel.getByText(/La empresa «Minera Sur» no existe/)).toBeVisible();
    await expect(
      panel.getByText('Se asigna el equipo MON-7, que ya estaba en el inventario.', { exact: false }),
    ).toBeVisible();
    await expect(panel.getByRole('button', { name: /^Crear \d+ invitaciones$/ })).toHaveCount(0);
    await expectNoSeriousViolations(page, 'Importar clientes con problemas');

    // Fixed file, and the missing company is created on purpose.
    await upload([header, ...good]);
    await panel.getByLabel('Crear las empresas que falten').check();
    await panel.getByRole('button', { name: 'Revisar archivo' }).click();
    await expect(panel.getByRole('status')).toContainText('3 de 3 filas listas');
    await expect(panel.getByRole('status')).toContainText('empresas nuevas: Minera Sur');
    await panel.getByRole('button', { name: 'Crear 3 invitaciones' }).click();
    await expect(panel.getByText(/Se crearon 3 invitaciones y 1 empresas/)).toBeVisible();
    await expect(panel.getByText(/Cada enlace permite crear la cuenta de esa persona/)).toBeVisible();
    await expectNoSeriousViolations(page, 'Importación terminada');

    const linksDownload = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Descargar enlaces (CSV)' }).click();
    const download = await linksDownload;
    expect(download.suggestedFilename()).toBe('daybook-enlaces-de-invitacion.csv');
    let links = '';
    for await (const chunk of await download.createReadStream()) links += chunk.toString('utf8');
    const lines = links.trim().split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain('"Lucía Rojas";"lucia.rojas@example.test";"Constructora Andes";"NB-0100"');
    const lucia = /"(http[^"]+\/login\?invite=[a-f0-9]{64})"/.exec(lines[1])?.[1];
    expect(lucia).toBeTruthy();

    // The list shows them as pending; the equipment is theirs, with its serial number.
    await expect(page.locator('.access-table')).toContainText('lucia.rojas@example.test');
    await page.goto('/?view=equipment');
    await expect(page.locator('.equipment-row').filter({ hasText: 'NB-0100' })).toContainText('5CG-0100');
    await expect(page.locator('.equipment-row').filter({ hasText: 'MON-7' }).locator('tr').first()).toContainText(
      'Pablo Díaz',
    );

    // A downloaded link works: Lucía activates her account and sees her notebook.
    const luciaContext = await browser.newContext();
    try {
      const luciaPage = await luciaContext.newPage();
      await luciaPage.goto(lucia!);
      const password = `Lucia-e2e-${crypto.randomUUID()}`;
      await luciaPage.getByLabel('Contraseña', { exact: true }).fill(password);
      await luciaPage.getByLabel('Repite tu contraseña').fill(password);
      await luciaPage.getByRole('button', { name: 'Activar mi cuenta' }).click();
      await luciaPage.waitForURL(url => url.pathname === '/', { timeout: 30_000 });
      await expect(luciaPage.getByRole('region', { name: 'Mis equipos' })).toContainText('NB-0100');
      luciaSession = await luciaContext.storageState();
    } finally {
      await luciaContext.close();
    }

    // The same file again: everyone already exists, so nothing is created twice.
    await page.goto('/?view=team');
    await page.getByRole('button', { name: 'Importar clientes' }).click();
    await upload([header, ...good]);
    await panel.getByLabel('Crear las empresas que falten').check();
    await panel.getByRole('button', { name: 'Revisar archivo' }).click();
    await expect(panel.getByRole('status')).toContainText('0 de 3 filas listas');
  });

  test('pending invitation links show when they expire, and the expired ones are renewed together', async ({
    page,
  }) => {
    // Marta's link (from the import) is made to expire; nobody else's changes.
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    try {
      await pool.query(
        `UPDATE invitations SET "expiresAt"='2026-01-01T00:00:00.000Z'
          WHERE "memberId"=(SELECT id FROM members WHERE email='marta.vega@example.test')`,
      );
    } finally {
      await pool.end();
    }
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();
    await page.goto('/?view=team');
    await page
      .getByRole('combobox', { name: 'Filtrar personas por rol' })
      .selectOption({ label: 'Invitaciones pendientes' });
    const marta = page.locator('.access-table tr').filter({ hasText: 'marta.vega@example.test' });
    const pablo = page.locator('.access-table tr').filter({ hasText: 'pablo.diaz@example.test' });
    await expect(marta).toContainText('Enlace vencido');
    await expect(pablo).toContainText('Enlace vigente hasta el');
    await expect(page.locator('.access-table')).not.toContainText('lucia.rojas@example.test');

    const panel = page.getByRole('region', { name: 'Enlaces de invitación' });
    await expect(panel).toContainText('1 enlace vencido');
    await expectNoSeriousViolations(page, 'Enlaces de invitación');

    // Renewing all would break links that still work: it asks first, and «Cancelar» changes nothing.
    await panel.getByRole('button', { name: /^Renovar todos/ }).click();
    await expect(panel.getByRole('group', { name: 'Confirmar renovación de todos los enlaces' })).toContainText(
      '1 enlace vigente dejará de funcionar. ¿Renovar los 2?',
    );
    await panel.getByRole('button', { name: 'Cancelar' }).click();

    await panel.getByRole('button', { name: 'Renovar vencidos (1)' }).click();
    await expect(panel.getByText(/Se renovaron 1 enlaces/)).toBeVisible();
    const linksDownload = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Descargar enlaces (CSV)' }).click();
    let links = '';
    for await (const chunk of await (await linksDownload).createReadStream()) links += chunk.toString('utf8');
    const lines = links.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(
      /^"Marta Vega";"marta.vega@example.test";"Minera Sur";"NB-0101";"http[^"]+\/login\?invite=[a-f0-9]{64}"/,
    );
    await expect(marta).toContainText('Enlace vigente hasta el');
  });

  test('a client completes the serial number of their equipment, and registers one when they have none', async ({
    browser,
  }) => {
    expect(luciaSession).toBeDefined();
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const lucia = `(SELECT id FROM members WHERE email='lucia.rojas@example.test')`;
    const context = await browser.newContext({ baseURL: BASE_URL, storageState: luciaSession });
    try {
      // Her notebook as if it had been registered before the serial number was required.
      await pool.query(`UPDATE "customerAssets" SET serial='', model='' WHERE "assetTag"='NB-0100'`);
      const page = await context.newPage();
      await page.goto('/');

      // At sign-in she confirms the mobile from the import once: prefilled, corrected, then not asked again.
      const phoneCard = page.getByRole('region', { name: 'Confirma tu celular' });
      await expect(phoneCard.getByLabel('Celular')).toHaveValue('+56 9 1111 2222');
      await expectNoSeriousViolations(page, 'Confirma tu celular');
      await phoneCard.getByLabel('Celular').fill('2 2345 6789');
      await phoneCard.getByRole('button', { name: 'Confirmar celular' }).click();
      await expect(phoneCard.getByRole('alert')).toHaveText(/El celular debe ser chileno/);
      await phoneCard.getByLabel('Celular').fill('9 8765 4321');
      await phoneCard.getByRole('button', { name: 'Confirmar celular' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Celular confirmado' })).toBeVisible();
      await expect(phoneCard).toHaveCount(0);
      const phone = await pool.query(`SELECT phone, "phoneConfirmedAt" FROM members WHERE id=${lucia}`);
      expect(phone.rows[0].phone).toBe('+56 9 8765 4321');
      expect(phone.rows[0].phoneConfirmedAt).toBeTruthy();
      await page.reload();
      await expect(page.getByRole('region', { name: 'Mis equipos' })).toBeVisible();
      await expect(phoneCard).toHaveCount(0);

      const card = page.getByRole('region', { name: 'Confirma tu equipo' });
      await expect(card).toContainText('Falta el número de serie de tu equipo');
      await expectNoSeriousViolations(page, 'Confirma tu equipo: completar serie');
      const form = card.getByRole('form', { name: 'Completar NB-0100 · Computador' });
      // Rosa's serial: refused without saying whose equipment has it.
      await form.getByLabel('N° de serie').fill('5cg 1234x');
      await form.getByRole('button', { name: 'Guardar serie' }).click();
      await expect(card.getByRole('alert')).toHaveText(/Esa serie ya está registrada en otro equipo/);
      await expect(card).not.toContainText('NB-0042');
      await form.getByLabel('N° de serie').fill('5cg-0100');
      await form.getByLabel('Marca y modelo (opcional)').fill('HP 440 G9');
      await form.getByRole('button', { name: 'Guardar serie' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Datos del equipo guardados' })).toBeVisible();
      await expect(card).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'Mis equipos' })).toContainText('HP 440 G9 · Serie 5CG-0100');
      const saved = await pool.query(`SELECT serial, model FROM "customerAssets" WHERE "assetTag"='NB-0100'`);
      expect(saved.rows[0]).toEqual({ serial: '5CG-0100', model: 'HP 440 G9' });

      // Without equipment (her notebook given up), she registers the one she uses.
      await pool.query(`UPDATE "customerAssets" SET archived=true WHERE "assignedContactMemberId"=${lucia}`);
      await page.reload();
      await expect(card).toContainText('Registra el equipo que usas');
      await expectNoSeriousViolations(page, 'Confirma tu equipo: registrar');
      await card.getByLabel('ID del equipo').fill('nb-0042');
      await card.getByLabel('Tipo de equipo').selectOption({ label: 'Computador' });
      await card.getByLabel('N° de serie').fill('5CG-0300');
      await card.getByRole('button', { name: 'Registrar mi equipo' }).click();
      await expect(card.getByRole('alert')).toHaveText(/El ID NB-0042 ya está registrado/);
      await expect(card).not.toContainText('Rosa');
      await card.getByLabel('ID del equipo').fill('nb-0300');
      await card.getByRole('button', { name: 'Registrar mi equipo' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Equipo registrado' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Mis equipos' })).toContainText('NB-0300');
      const owner = await pool.query(
        `SELECT m.email, a.serial FROM "customerAssets" a JOIN members m ON m.id=a."assignedContactMemberId" WHERE a."assetTag"='NB-0300'`,
      );
      expect(owner.rows[0]).toEqual({ email: 'lucia.rojas@example.test', serial: '5CG-0300' });

      // A client cannot write somebody else's equipment through the API.
      const rosaAsset = (await pool.query(`SELECT id FROM "customerAssets" WHERE "assetTag"='NB-0042'`)).rows[0].id;
      const forbidden = await page.request.patch(`/api/equipment/mine/${rosaAsset}`, {
        data: { serial: 'X-1' },
        headers: { Origin: new URL(page.url()).origin },
      });
      expect(forbidden.status()).toBe(404);
    } finally {
      await context.close();
      await pool.end();
    }
  });

  test('an admin hands a password reset link to someone who forgot their password', async ({ page, browser }) => {
    expect(luciaSession).toBeDefined();
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const oldContext = await browser.newContext({ baseURL: BASE_URL, storageState: luciaSession });
    const newContext = await browser.newContext({ baseURL: BASE_URL });
    try {
      // Her session works before the reset.
      const before = await oldContext.newPage();
      await before.goto('/');
      await expect(before.getByRole('region', { name: 'Mis equipos' })).toBeVisible();

      await page.goto('/?view=team');
      const row = page.locator('.access-table tbody').filter({ hasText: 'lucia.rojas@example.test' });
      await row.getByRole('button', { name: 'Editar a Lucía Rojas' }).click();
      const create = row.getByRole('button', { name: 'Crear enlace para nueva contraseña de Lucía Rojas' });
      await create.click();
      const box = page.getByRole('region', { name: 'Enlace para nueva contraseña' });
      await expect(box).toContainText('Nueva contraseña para lucia.rojas@example.test');
      const field = box.getByRole('textbox', { name: 'Enlace para nueva contraseña' });
      const first = await field.inputValue();
      expect(first).toMatch(/\/login\?reset=1&token=[a-f0-9]{64}$/);
      await expectNoSeriousViolations(page, 'Enlace para nueva contraseña');
      // The token is stored only as a hash.
      const token = new URL(first).searchParams.get('token')!;
      const clear = await pool.query(`SELECT 1 FROM "authVerification" WHERE strpos(identifier, $1) > 0`, [token]);
      expect(clear.rowCount).toBe(0);
      // A second link replaces the first one.
      await create.click();
      await expect(field).not.toHaveValue(first);
      const second = await field.inputValue();

      const lucia = await newContext.newPage();
      const password = `Lucia-nueva-${randomUUID()}`;
      const save = async (link: string) => {
        await lucia.goto(link);
        await expect(lucia.getByRole('heading', { name: 'Una nueva contraseña.' })).toBeVisible();
        await lucia.getByLabel('Contraseña', { exact: true }).fill(password);
        await lucia.getByLabel('Repite tu contraseña').fill(password);
        await lucia.getByRole('button', { name: 'Guardar contraseña' }).click();
      };
      await save(first);
      await expect(lucia.getByRole('alert').filter({ hasText: /reemplazado por otro/ })).toBeVisible();
      await save(second);
      await lucia.waitForURL(url => url.pathname === '/login' && !url.searchParams.has('token'));
      // Single use.
      await save(second);
      await expect(lucia.getByRole('alert').filter({ hasText: /ya se usó/ })).toBeVisible();

      // Every session she had open was closed.
      await before.goto('/');
      await expect(before).toHaveURL(/\/login/);

      // She signs in with the new password.
      await lucia.goto('/login');
      await lucia.getByLabel('Correo electrónico').fill('lucia.rojas@example.test');
      await lucia.getByLabel('Contraseña').fill(password);
      await lucia.getByRole('button', { name: 'Entrar a mi espacio' }).click();
      await lucia.waitForURL(url => url.pathname === '/', { timeout: 30_000 });
      await expect(lucia.getByRole('region', { name: 'Mis equipos' })).toBeVisible();

      const audit = await pool.query(
        `SELECT action FROM "securityAudit" WHERE "targetId"=(SELECT id FROM members WHERE email='lucia.rojas@example.test') ORDER BY "createdAt", action`,
      );
      expect(audit.rows.map(row => row.action)).toEqual([
        'password_reset_link_created',
        'password_reset_link_created',
        'password_reset_completed',
      ]);
      expect(
        (await pool.query(`SELECT 1 FROM "authVerification" WHERE identifier LIKE 'reset-password%'`)).rowCount,
      ).toBe(0);
    } finally {
      await oldContext.close();
      await newContext.close();
      await pool.end();
    }
  });

  test('form answers wait for the admin, who decides who uses Ticket; approved ones are picked up with their link', async ({
    page,
  }) => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    try {
      const company = (
        await pool.query<{ name: string }>('SELECT name FROM "customerCompanies" ORDER BY "createdAt" LIMIT 1')
      ).rows[0];
      expect(company).toBeDefined();
      await page.goto('/security');
      await page.getByLabel('Contraseña actual').fill(readRunState().password);
      await page.getByRole('button', { name: 'Verificar contraseña' }).click();
      await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();
      await page.goto('/?view=team');
      const panel = page.getByRole('region', { name: 'Registro por formulario' });
      await expect(panel).toBeVisible();
      // Off and without answers it is folded into one line until someone opens it.
      await expect(panel).toContainText('Apagado.');
      await panel.getByRole('button', { name: 'Configurar' }).click();
      await expect(panel.getByRole('radio', { name: 'Apagado' })).toBeChecked();

      await panel.getByRole('button', { name: 'Generar clave' }).click();
      const keyField = panel.getByLabel('Clave del formulario');
      await expect(keyField).toHaveValue(/^dbf_[0-9a-f]{64}$/);
      const key = await keyField.inputValue();
      // Only the hash is stored.
      const stored = (await pool.query<{ keyHash: string }>('SELECT "keyHash" FROM "accessRequestIntake"')).rows;
      expect(stored).toHaveLength(1);
      expect(stored[0].keyHash).not.toContain(key.slice(4));
      await panel.getByRole('button', { name: 'Listo' }).click();
      // The choice is saved first and only then shown as selected.
      await panel.getByRole('radio', { name: 'Recibiendo respuestas' }).click();
      await expect(panel.getByText('Nadie recibe acceso sin tu decisión.')).toBeVisible();
      await expect(panel.getByRole('radio', { name: 'Recibiendo respuestas' })).toBeChecked();

      const intake = (body: unknown, auth = `Bearer ${key}`) =>
        page.request.post('/api/access-requests/intake', { headers: { authorization: auth }, data: body });
      const answer = (name: string, email: string | null) => ({
        source: 'google_form',
        responseId: `e2e-${randomUUID()}`,
        name,
        email,
        phone: '912345678',
        jobTitle: 'Capataz',
        workType: 'Terreno: capataz o personal de obra',
        company: company.name.toUpperCase(),
      });
      const marta = answer('Marta Fuentes Rojas', 'Marta.Fuentes@Example.test');
      expect((await intake({ ping: true })).status()).toBe(200);
      expect((await intake(marta, 'Bearer dbf_' + '0'.repeat(64))).status()).toBe(401);
      expect((await intake({ ...marta, rut: '12.345.678-9' })).status()).toBe(400);
      expect(await (await intake(marta)).json()).toEqual({ status: 'pending', mode: 'on', duplicate: false });
      expect(await (await intake(marta)).json()).toEqual({ status: 'pending', mode: 'on', duplicate: true });
      expect((await (await intake(answer('Pedro Soto', null))).json()).status).toBe('pending');
      expect((await (await intake(answer('Luis Araya', 'luis.araya@example.test'))).json()).status).toBe('pending');
      // Nobody is invited without the admin's decision.
      expect(await (await intake({ pull: true, max: 5 })).json()).toMatchObject({ invitations: [], remaining: 0 });
      expect((await pool.query('SELECT 1 FROM members WHERE email=$1', ['marta.fuentes@example.test'])).rowCount).toBe(
        0,
      );

      await page.reload();
      await expect(panel.getByRole('button', { name: 'Por decidir (3)' })).toBeVisible();
      await panel
        .getByRole('row', { name: /Luis Araya/ })
        .getByRole('button', { name: 'No usa Ticket' })
        .click();
      await expect(panel.getByRole('button', { name: 'Por decidir (2)' })).toBeVisible();
      await panel.getByLabel('Seleccionar a Marta Fuentes Rojas').check();
      await panel
        .getByRole('group', { name: 'Decidir las seleccionadas' })
        .getByRole('button', { name: 'Dar acceso a Ticket (1)' })
        .click();
      await expect(panel.getByRole('button', { name: 'Aprobadas (1)' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'No usan Ticket (1)' })).toBeVisible();

      // The form script picks up the approved answer: the invitation is created now and its link comes back once.
      const pickup = await (await intake({ pull: true, max: 5 })).json();
      expect(pickup.remaining).toBe(0);
      expect(pickup.invitations).toHaveLength(1);
      expect(pickup.invitations[0]).toMatchObject({
        responseId: marta.responseId,
        email: 'marta.fuentes@example.test',
      });
      expect(pickup.invitations[0].inviteUrl).toMatch(/\/login\?invite=[0-9a-f]{64}$/);
      expect((await (await intake({ pull: true, max: 5 })).json()).invitations).toEqual([]);
      const member = (
        await pool.query<{
          id: string;
          role: string;
          status: string;
          customerCompanyId: string;
          phone: string | null;
          phoneConfirmedAt: string | null;
        }>('SELECT id, role, status, "customerCompanyId", phone, "phoneConfirmedAt" FROM members WHERE email=$1', [
          'marta.fuentes@example.test',
        ])
      ).rows;
      expect(member).toHaveLength(1);
      // The form's mobile comes along; she still confirms it once when she signs in.
      expect(member[0]).toMatchObject({
        role: 'client',
        status: 'invited',
        phone: '+56 9 1234 5678',
        phoneConfirmedAt: null,
      });
      expect(member[0].customerCompanyId).toBeTruthy();
      // No equipment: she registers it on first sign-in.
      expect(
        (await pool.query('SELECT 1 FROM "customerAssets" WHERE "assignedContactMemberId"=$1', [member[0].id]))
          .rowCount,
      ).toBe(0);
      expect((await pool.query('SELECT 1 FROM members WHERE email=$1', ['luis.araya@example.test'])).rowCount).toBe(0);

      // Someone who left no Gmail: the admin types an email and gets the link to send by WhatsApp.
      await page.reload();
      await panel.getByLabel('Correo de Pedro Soto').fill('pedro.soto@example.test');
      await panel
        .getByRole('row', { name: /Pedro Soto/ })
        .getByRole('button', { name: 'Invitar y copiar enlace' })
        .click();
      await expect(panel.getByText('Invitación para Pedro Soto (pedro.soto@example.test)')).toBeVisible();
      await expect(panel.getByLabel('Enlace de invitación')).toHaveValue(/\/login\?invite=[0-9a-f]{64}$/);
      await expect(panel.getByRole('button', { name: 'Copiar mensaje para WhatsApp' })).toBeVisible();
      await expect(panel.getByRole('button', { name: 'Invitadas (2)' })).toBeVisible();
      await expectNoSeriousViolations(page, 'Registro por formulario');

      await panel.getByRole('radio', { name: 'Apagado' }).click();
      await expect(panel.getByText('Daybook no recibe respuestas del formulario.')).toBeVisible();
      expect((await intake(answer('Otra Persona', 'otra@example.test'))).status()).toBe(503);
    } finally {
      await pool.end();
    }
  });

  test('an unchanged inbox is answered 304 without a body, and any change is read again', async ({ page }) => {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    try {
      await page.goto('/');
      const first = await page.request.get('/api/tickets/updates');
      expect(first.status()).toBe(200);
      const tag = first.headers()['etag'];
      expect(tag).toMatch(/^W\/"[A-Za-z0-9_-]{27}"$/);
      expect(first.headers()['cache-control']).toContain('no-store');

      const same = await page.request.get('/api/tickets/updates', { headers: { 'If-None-Match': tag } });
      expect(same.status()).toBe(304);
      expect(await same.body()).toHaveLength(0);
      expect(same.headers()['etag']).toBe(tag);

      // Someone else edits a ticket: the next poll reads everything again.
      await pool.query(`UPDATE tickets SET version=version+1, "updatedAt"=$1 WHERE id=(SELECT min(id) FROM tickets)`, [
        new Date().toISOString(),
      ]);
      const changed = await page.request.get('/api/tickets/updates', { headers: { 'If-None-Match': tag } });
      expect(changed.status()).toBe(200);
      expect(changed.headers()['etag']).not.toBe(tag);
      expect((await changed.json()).ticketPage.items.length).toBeGreaterThan(0);

      // The page itself keeps polling with its tag and stays live.
      const conditional = page.waitForRequest(
        request => request.url().includes('/tickets/updates') && Boolean(request.headers()['if-none-match']),
        { timeout: 20_000 },
      );
      await page.mouse.move(10, 10);
      await conditional;
    } finally {
      await pool.end();
    }
  });

  // F6 — Balance mensual. The admin's «Mensual» in Métricas del equipo: the chart (created and solved, with the SLA
  // line), its table and the table per person with the days of activity. Captures in light, dark and on a phone.
  test('Métricas del equipo › Mensual: the chart, its table and the table per person', async ({ page }, testInfo) => {
    test.slow();
    const capture = async (name: string, fullPage = true) => {
      await page.mouse.move(0, 0);
      await page.screenshot({ path: testInfo.outputPath(name), fullPage });
    };
    try {
      await page.goto('/?view=metrics');
      await expect(page.getByRole('heading', { name: 'Métricas del equipo', level: 1 })).toBeVisible();
      const tabs = page.getByRole('group', { name: 'Vista de las métricas' });
      const period = tabs.getByRole('button', { name: 'Período', exact: true });
      const monthly = tabs.getByRole('button', { name: 'Mensual', exact: true });
      await expect(period).toHaveAttribute('aria-pressed', 'true');
      // m-5: Satisfacción, with filters of its own period, belongs to «Período» and is not shown under «Mensual».
      const satisfaction = page.getByRole('heading', { name: 'Satisfacción de la atención', level: 2 });
      await expect(satisfaction).toBeVisible();
      await monthly.click();
      await expect(monthly).toHaveAttribute('aria-pressed', 'true');
      await expect(period).toHaveAttribute('aria-pressed', 'false');
      await expect(satisfaction).toBeHidden();

      // Six months by default, two bars each, with a title and a description in words.
      const chart = page.getByRole('img', { name: 'Tickets creados y resueltos por mes' });
      await expect(chart).toBeVisible();
      await expect(chart.locator('rect.bar-first')).toHaveCount(6);
      await expect(chart.locator('rect.bar-second')).toHaveCount(6);
      await expect(chart.locator('desc')).toContainText('Creados y resueltos por mes, con el cumplimiento del SLA.');
      // m-1: the name is the title alone; the month-by-month text is its description.
      await expect(chart).toHaveAccessibleName('Tickets creados y resueltos por mes');
      await expect(chart).toHaveAccessibleDescription(/^Creados y resueltos por mes, con el cumplimiento del SLA\./);
      const months = page.getByRole('region', { name: 'Balance por mes' });
      await expect(months.locator('tbody tr')).toHaveCount(6);
      // F2: the administration's balance counts the resolutions solved with a lower priority than at creation. This
      // test runs before the F2 one, so it reads 0 here; the capture with 1 is taken in the F2 test (m-2).
      await expect(months.getByRole('columnheader', { name: 'Prioridad bajada', exact: true })).toBeVisible();
      // The table per person, by name: the owner replied and changed states earlier in this run.
      const people = page.getByRole('region', { name: 'Desempeño por persona' });
      await expect(people.getByRole('columnheader', { name: 'Días con actividad' })).toBeVisible();
      const owner = people.getByRole('row', { name: /Propietaria de Prueba/ });
      await expect(owner).toHaveCount(1);
      expect(Number(await owner.getByRole('cell').first().innerText())).toBeGreaterThanOrEqual(1);

      // Twelve months: twelve of each bar.
      await page.getByRole('combobox', { name: 'Meses del balance' }).selectOption('12');
      await expect(chart.locator('rect.bar-first')).toHaveCount(12);
      await expect(months.locator('tbody tr')).toHaveCount(12);
      await expectNoSeriousViolations(page, 'Métricas mensuales');
      await capture('metricas-mensual.png');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(page, 'Métricas mensuales, oscuro');
      await capture('metricas-mensual-oscuro.png');
      await page.emulateMedia({ colorScheme: 'light' });

      // On a phone the chart fits the screen and nothing scrolls sideways (the tables scroll inside their frame).
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(chart).toBeVisible();
      expect(await chart.evaluate(svg => svg.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
      const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(sideways).toBeLessThanOrEqual(0);
      // m-2: the captions are outside the frames that scroll sideways and wrap to the screen, nothing of them cut.
      await expect(months.getByRole('table')).toHaveAccessibleName(/^Balance por mes\. El mes en curso/);
      const captionsCut = await page
        .locator('.monthly-table-caption')
        .evaluateAll(els =>
          els.map(el => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > window.innerWidth),
        );
      expect(captionsCut).toEqual([false, false]);
      await expectNoSeriousViolations(page, 'Métricas mensuales en el teléfono');
      await capture('metricas-mensual-telefono.png');
      // m-3: Bita covers nothing of «Mensual», neither the tables scrolled to their end nor the foot of the page.
      await expectMonthlyClearOfBita(page);
      await capture('metricas-mensual-telefono-bita.png', false);
      // Nor of «Mi desempeño», which an admin reaches by its address (the agents, who have it in their menu, have no
      // Bita: see the next test).
      await page.goto('/?view=performance');
      await expect(page.getByRole('heading', { name: 'Mi desempeño', level: 1 })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Balance por mes' }).locator('tbody tr')).toHaveCount(6);
      await expectMonthlyClearOfBita(page);
      await page.goto('/?view=metrics');

      // «Período» is still there, as it was.
      await page.setViewportSize({ width: 1280, height: 720 });
      await period.click();
      await expect(page.getByRole('region', { name: 'Filtros de métricas' })).toBeVisible();
      await expect(satisfaction).toBeVisible();
    } finally {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.emulateMedia({ colorScheme: 'light' });
    }
  });

  // F6 — «Mi desempeño»: an agent with an account of their own finds it in their menu and sees only their own row,
  // also when the request names someone else. No «Métricas del equipo» for them.
  test('an agent sees «Mi desempeño» with only their own row', async ({ browser }, testInfo) => {
    test.slow();
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    const token = 'cd'.repeat(32),
      tokenHash = createHash('sha256').update(token).digest('hex'),
      agentId = randomUUID(),
      agentName = 'Agustina Desempeño',
      now = new Date().toISOString();
    // The agent's own browser, without the owner's session.
    const agentContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      storageState: { cookies: [], origins: [] },
    });
    try {
      const owner = (
        await pool.query(`SELECT id, "ownerId", "organizationId" FROM members WHERE email=$1`, [OWNER_EMAIL])
      ).rows[0];
      await pool.query(
        `INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt")
         VALUES ($1,$2,$3,'agente.desempeno@example.test',$4,'agent','invited',$5,$5)`,
        [agentId, owner.organizationId, owner.ownerId, agentName, now],
      );
      await pool.query(
        `INSERT INTO invitations ("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES ($1,$2,$3,$4,$5)`,
        [agentId, owner.ownerId, tokenHash, new Date(Date.now() + 3_600_000).toISOString(), now],
      );
      const agent = await agentContext.newPage();
      await agent.goto(`/login?invite=${token}`);
      const password = `Agente-e2e-${randomUUID()}`;
      await agent.getByLabel('Contraseña', { exact: true }).fill(password);
      await agent.getByLabel('Repite tu contraseña').fill(password);
      await agent.getByRole('button', { name: 'Activar mi cuenta' }).click();
      await agent.waitForURL(url => url.pathname === '/', { timeout: 30_000 });

      // m-4: the agent's own activity, so the chart is drawn with data. On a ticket of the workspace that the metrics
      // count (not a test ticket): one public reply, the status change that solved it and its SLA outcome, on time.
      // The same rows the isolation check seeds (scripts/check-tenant-isolation-database.mjs); removed in `finally`.
      const ticket = (
        await pool.query(
          `SELECT t.id,t."customerCompanyId" FROM tickets t WHERE t."ownerId"=$1 AND ${productionTicketSql('t')}
           ORDER BY t.id LIMIT 1`,
          [owner.ownerId],
        )
      ).rows[0];
      expect(ticket, 'un ticket del espacio que las métricas cuentan').toBeTruthy();
      const at = (ms: number) => new Date(Date.now() - ms).toISOString();
      await pool.query(
        `INSERT INTO messages("ownerId","ticketId",author,"authorMemberId","authorRole",body,kind,"createdAt")
         VALUES($1,$2,$3,$4,'agent',$5,'reply',$6)`,
        [owner.ownerId, ticket.id, agentName, agentId, 'Ya quedó resuelto, cualquier cosa nos escribe.', at(60_000)],
      );
      await pool.query(
        `INSERT INTO "ticketEvents"(id,"ownerId","ticketId","actorMemberId","actorName",action,"beforeValue","afterValue","createdAt")
         VALUES($1,$2,$3,$4,$5,'status','open','resolved',$6)`,
        [randomUUID(), owner.ownerId, ticket.id, agentId, agentName, at(30_000)],
      );
      await pool.query(
        `INSERT INTO "ticketSlaOutcomes"(id,"ownerId","ticketId","actorMemberId","startedAt","dueAt","resolvedAt","customerCompanyId","policySnapshot")
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULL)`,
        [
          randomUUID(),
          owner.ownerId,
          ticket.id,
          agentId,
          at(3_600_000),
          new Date(Date.now() + 3_600_000).toISOString(),
          at(30_000),
          ticket.customerCompanyId,
        ],
      );

      const rail = agent.locator('#daybook-navigation');
      await expect(rail.getByRole('button', { name: 'Métricas del equipo', exact: true })).toHaveCount(0);
      await rail.getByRole('button', { name: 'Mi desempeño', exact: true }).click();
      await expect(agent).toHaveURL(/view=performance/);
      const main = agent.locator('main');
      await expect(main.getByRole('heading', { name: 'Mi desempeño', level: 1 })).toBeVisible();
      const chart = main.getByRole('img', { name: 'Tus respuestas públicas y resoluciones por mes' });
      await expect(chart).toBeVisible();
      await expect(chart.locator('rect.bar-first')).toHaveCount(6);
      const months = main.getByRole('region', { name: 'Balance por mes' });
      await expect(months.getByRole('columnheader', { name: 'Días con actividad' })).toBeVisible();
      await expect(months.locator('tbody tr')).toHaveCount(6);
      // m-4: drawn with data. One month has the reply bar, the solved bar and the SLA point; the others are empty.
      const drawn = (selector: string) =>
        chart.locator(selector).evaluateAll(bars => bars.filter(bar => Number(bar.getAttribute('height')) > 0).length);
      await expect.poll(() => drawn('rect.bar-first')).toBe(1);
      await expect.poll(() => drawn('rect.bar-second')).toBe(1);
      await expect(chart.locator('circle.sla-dot')).toHaveCount(1);
      // Its table says the same: one reply, one solved on time (100 %), and at least one day of activity.
      const active = months.locator('tbody tr').filter({ hasText: '100 %' });
      await expect(active).toHaveCount(1);
      await expect(active.getByRole('cell')).toHaveText(['1', '1', '1', '0', '100 %', /^[12]$/]);
      await chart.screenshot({ path: testInfo.outputPath('mi-desempeno-grafico.png') });
      // One row, theirs; nobody else's name on the page.
      const mine = main.getByRole('region', { name: 'Tu desempeño del mes' });
      await expect(mine.locator('tbody tr')).toHaveCount(1);
      await expect(mine.getByRole('rowheader')).toHaveText(agentName);
      await expect(main.getByText('Propietaria de Prueba')).toHaveCount(0);
      await expect(main.getByRole('region', { name: 'Desempeño por persona' })).toHaveCount(0);

      // The server decides, not the screen: asking for the owner's row still returns only the agent's own.
      const asked = await agent.request.get(`/api/metrics/monthly?months=2&memberId=${owner.id}`);
      expect(asked.status()).toBe(200);
      const report = await asked.json();
      expect(report.scope).toBe('self');
      expect(report.memberId).toBe(agentId);
      for (const month of report.balance) {
        expect(month.agents.map((row: { memberId: string }) => row.memberId)).toEqual([agentId]);
        expect(month.created).toBeNull();
        expect(month.unattributedResolutions).toBeNull();
        // F2: «Prioridad bajada» is the administration's figure.
        expect(month.loweredPriority).toBeNull();
      }
      await expect(months.getByRole('columnheader', { name: 'Prioridad bajada', exact: true })).toHaveCount(0);
      expect(JSON.stringify(report)).not.toContain(owner.id);
      // m-4: exactly the seeded activity is theirs; the owner's replies on that same ticket are not in it.
      const total = (field: 'publicReplies' | 'resolutions' | 'slaMet' | 'slaBreached') =>
        report.balance.reduce(
          (sum: number, month: { agents: Record<string, number>[] }) => sum + month.agents[0][field],
          0,
        );
      expect([total('publicReplies'), total('resolutions'), total('slaMet'), total('slaBreached')]).toEqual([
        1, 1, 1, 0,
      ]);
      expect((await agent.request.get('/api/metrics/monthly?months=13')).status()).toBe(400);
      expect((await agent.request.get('/api/metrics/agents')).status()).toBe(403);

      await expectNoSeriousViolations(agent, 'Mi desempeño');
      await agent.mouse.move(0, 0);
      await agent.screenshot({ path: testInfo.outputPath('mi-desempeno.png'), fullPage: true });
      await agent.emulateMedia({ colorScheme: 'dark' });
      await expect(agent.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(agent, 'Mi desempeño, oscuro');
      await agent.screenshot({ path: testInfo.outputPath('mi-desempeno-oscuro.png'), fullPage: true });
      await agent.emulateMedia({ colorScheme: 'light' });
      await agent.setViewportSize({ width: 375, height: 812 });
      await expect(chart).toBeVisible();
      const sideways = await agent.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(sideways).toBeLessThanOrEqual(0);
      // m-2: both captions wrap to the screen, nothing of them cut.
      await expect(mine.getByRole('table')).toHaveAccessibleName('Lo que hiciste en el mes elegido.');
      const captionsCut = await main
        .locator('.monthly-table-caption')
        .evaluateAll(els =>
          els.map(el => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().right > window.innerWidth),
        );
      expect(captionsCut).toEqual([false, false]);
      // m-3: an agent has no Bita (desk.tsx: admins only), so nothing floats over their page; the admin's case is in
      // the previous test.
      await expect(agent.locator('.bita-launcher')).toHaveCount(0);
      await expectNoSeriousViolations(agent, 'Mi desempeño en el teléfono');
      await agent.screenshot({ path: testInfo.outputPath('mi-desempeno-telefono.png'), fullPage: true });
    } finally {
      await agentContext.close();
      // m-4: the seeded activity goes, so the metrics of the tests after this one are as before.
      for (const [table, column] of [
        ['"ticketSlaOutcomes"', '"actorMemberId"'],
        ['"ticketEvents"', '"actorMemberId"'],
        ['messages', '"authorMemberId"'],
      ])
        await pool.query(
          `DELETE FROM ${table} WHERE ${column}=$1 AND "ownerId"=(SELECT "ownerId" FROM members WHERE id=$1)`,
          [agentId],
        );
      // Revoked, not deleted: the activation may have left rows that point at the member. A revoked agent receives
      // no tickets, so the tests after this one see the team as before.
      await pool.query(`DELETE FROM invitations WHERE "memberId"=$1`, [agentId]);
      await pool.query(`UPDATE members SET status='revoked' WHERE id=$1`, [agentId]);
      await pool.end();
    }
  });

  test('F1: the admin creates an area, invites a user with job title, area and category Alta, finds her by area, and she never sees the category', async ({
    page,
    browser,
  }, testInfo) => {
    test.slow();
    const AREA = 'Finanzas F1',
      EMAIL = 'fernanda.area@example.test',
      JOB = 'Jefa de finanzas';
    const capture = (target: Page, name: string, fullPage = false) =>
      target.screenshot({ path: testInfo.outputPath(name), fullPage });
    // m-8: the success and error notices of the desk, gone (a success leaves on its own; an error would fail here).
    const noNotices = () => expect(page.locator('.toast-region .toast')).toHaveCount(0, { timeout: 15_000 });
    // m-8: the portal at rest before a capture: no action in flight (its header buttons are disabled while busy) and
    // no spinner left in the page.
    const portalAtRest = async (target: Page) => {
      await expect(target.locator('.client-header button:disabled')).toHaveCount(0, { timeout: 15_000 });
      await expect(target.locator('main .spin')).toHaveCount(0, { timeout: 15_000 });
    };
    // Inviting people is a sensitive action: the owner confirms the password first (it lasts five minutes).
    await page.goto('/security');
    await page.getByLabel('Contraseña actual').fill(readRunState().password);
    await page.getByRole('button', { name: 'Verificar contraseña' }).click();
    await expect(page.getByText('Contraseña verificada para esta sesión.')).toBeVisible();

    // Ajustes del espacio › General: the areas have a block of their own.
    await page.goto('/?view=settings');
    const areas = page.getByRole('region', { name: 'Áreas de los usuarios' });
    await expect(areas).toBeVisible();
    await areas.getByLabel('Nombre del área').fill(AREA);
    await areas.getByRole('button', { name: 'Agregar área' }).click();
    await expect(page.getByText('Área creada')).toBeVisible();
    const catalog = areas.getByRole('list', { name: 'Áreas del espacio' });
    await expect(catalog.locator('strong', { hasText: AREA })).toBeVisible();
    await expectNoSeriousViolations(page, 'Áreas de los usuarios');
    await areas.scrollIntoViewIfNeeded();
    await areas.screenshot({ path: testInfo.outputPath('areas-claro.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(areas.getByLabel('Nombre del área')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
    await areas.screenshot({ path: testInfo.outputPath('areas-oscuro.png') });
    await page.emulateMedia({ colorScheme: 'light' });

    // The invitation: job title, area and category, in their own group of a user account.
    await page.goto('/?view=team');
    await expect(page.getByRole('heading', { name: 'Equipo y clientes', level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Invitar persona' }).click();
    const form = page.locator('.access-invite form');
    await form.getByLabel('Nombre', { exact: true }).fill('Fernanda Área');
    await form.getByLabel('Correo de acceso').fill(EMAIL);
    await form.getByRole('combobox', { name: /^Empresa/ }).selectOption({ label: 'Constructora Andes' });
    await form.getByLabel('Celular de contacto').fill('9 8765 4321');
    await form.getByLabel('ID del equipo').fill('NB-F1-01');
    await form.getByLabel('Tipo de equipo').selectOption({ label: 'Computador' });
    await form.getByLabel('N° de serie').fill('F1-SERIE-01');
    const attributes = form.getByRole('group', { name: 'Cargo, área y categoría' });
    await attributes.getByLabel('Cargo (opcional)').fill(JOB);
    await attributes.getByRole('combobox', { name: /^Área/ }).selectOption({ label: AREA });
    await attributes.getByRole('combobox', { name: /^Categoría/ }).selectOption({ label: 'Alta' });
    await expectNoSeriousViolations(page, 'Invitar con cargo, área y categoría');
    // m-8: the capture shows the «Categoría» field: the group is scrolled into view and captured on its own too.
    await attributes.scrollIntoViewIfNeeded();
    await expect(attributes.getByRole('combobox', { name: /^Categoría/ })).toBeInViewport();
    await capture(page, 'invitar-atributos-claro.png');
    await attributes.screenshot({ path: testInfo.outputPath('invitar-atributos-grupo-claro.png') });
    await form.getByRole('button', { name: 'Crear invitación' }).click();
    await expect(page.getByRole('heading', { name: `Invitación para ${EMAIL}` })).toBeVisible();
    const link = await page.getByRole('textbox', { name: 'Enlace de invitación' }).inputValue();
    expect(link).toMatch(/^http/);

    // The directory shows the three values, and the area filter leaves only her.
    const fernanda = page.locator('tbody.access-member').filter({ hasText: EMAIL });
    const jobArea = fernanda.locator('td[data-label="Cargo y área"]');
    await expect(jobArea.locator('.access-job')).toHaveText(JOB);
    await expect(jobArea.locator('.access-area')).toHaveText(AREA);
    await expect(fernanda.locator('td[data-label="Rol y categoría"] .access-tier')).toHaveText('Alta');
    // I-3: at 1280 px every column fits the panel, «Editar» included, with no horizontal scroll.
    const people = page.getByRole('region', { name: 'Personas del espacio' });
    const fitsWithoutScroll = async () => {
      expect(await people.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
    };
    const insidePeople = async (target: Locator) => {
      const [outer, inner] = [await people.boundingBox(), await target.boundingBox()];
      expect(outer && inner).toBeTruthy();
      expect(inner!.x).toBeGreaterThanOrEqual(outer!.x);
      expect(inner!.x + inner!.width).toBeLessThanOrEqual(outer!.x + outer!.width + 0.5);
    };
    await fitsWithoutScroll();
    await insidePeople(fernanda.getByRole('button', { name: 'Editar a Fernanda Área' }));
    // m-7: the search names what it searches, and on a desk the category filter is on the search's row.
    const directorySearch = page.locator('.access-list-head').getByRole('searchbox');
    await expect(directorySearch).toHaveAttribute('placeholder', 'Buscar por nombre, correo, empresa, cargo o área');
    const middle = async (target: Locator) => {
      const box = await target.boundingBox();
      expect(box).toBeTruthy();
      return box!.y + box!.height / 2;
    };
    expect(
      Math.abs(
        (await middle(directorySearch)) -
          (await middle(page.getByRole('combobox', { name: 'Filtrar personas por categoría' }))),
      ),
    ).toBeLessThan(4);
    const byArea = page.getByRole('combobox', { name: 'Filtrar personas por área' });
    await byArea.selectOption({ label: AREA });
    await expect(page.locator('tbody.access-member')).toHaveCount(1);
    await expect(fernanda).toBeVisible();
    await page.getByRole('combobox', { name: 'Filtrar personas por categoría' }).selectOption({ label: 'Baja' });
    await expect(page.locator('tbody.access-member')).toHaveCount(0);
    await page.getByRole('combobox', { name: 'Filtrar personas por categoría' }).selectOption({ label: 'Alta' });
    await expect(page.locator('tbody.access-member')).toHaveCount(1);
    await expectNoSeriousViolations(page, 'Directorio filtrado por área');
    await noNotices();
    await capture(page, 'directorio-area-claro.png', true);
    await page.emulateMedia({ colorScheme: 'dark' });
    await capture(page, 'directorio-area-oscuro.png', true);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(fernanda).toBeVisible();
    await capture(page, 'directorio-area-telefono.png', true);
    await page.setViewportSize({ width: 1280, height: 720 });
    // Her edit panel: the category can be changed by the administration only (this is the owner).
    await fernanda.getByRole('button', { name: 'Editar a Fernanda Área' }).click();
    await expect(fernanda.getByRole('combobox', { name: 'Categoría de Fernanda Área' })).toHaveValue('high');
    await expect(fernanda.getByRole('textbox', { name: 'Cargo de Fernanda Área' })).toHaveValue(JOB);
    // I-3: the edit panel is whole inside the panel, its labels uncut, and the row still needs no scroll.
    await fitsWithoutScroll();
    const editPanel = fernanda.getByRole('group', { name: 'Editar a Fernanda Área', exact: true });
    await insidePeople(editPanel);
    await insidePeople(fernanda.getByRole('button', { name: 'Cerrar la edición de Fernanda Área' }));
    for (const field of ['Rol de Fernanda Área', 'Categoría de Fernanda Área'])
      await insidePeople(editPanel.getByRole('combobox', { name: field }));
    await insidePeople(editPanel.getByRole('textbox', { name: 'Cargo de Fernanda Área' }));
    // m-8: no notice covers the edit panel in its capture (a success leaves on its own in about four seconds).
    await noNotices();
    await editPanel.scrollIntoViewIfNeeded();
    await capture(page, 'editar-atributos-claro.png');
    await editPanel.screenshot({ path: testInfo.outputPath('editar-atributos-panel-claro.png') });
    await fernanda.getByRole('button', { name: 'Cerrar la edición de Fernanda Área' }).click();
    await byArea.selectOption({ label: 'Todas las áreas' });
    await page
      .getByRole('combobox', { name: 'Filtrar personas por categoría' })
      .selectOption({ label: 'Todas las categorías' });

    // Fernanda, in her own browser: her portal never shows the category, and no answer to her carries it.
    const userContext = await browser.newContext();
    const user = await userContext.newPage();
    try {
      await user.goto(link);
      const password = `Fernanda-e2e-${randomUUID()}`;
      await user.getByLabel('Contraseña', { exact: true }).fill(password);
      await user.getByLabel('Repite tu contraseña').fill(password);
      await user.getByRole('button', { name: 'Activar mi cuenta' }).click();
      await user.waitForURL(url => url.pathname === '/', { timeout: 30_000 });
      await expect(user.getByRole('region', { name: 'Mis equipos' })).toContainText('NB-F1-01');
      await expect(user.locator('main')).not.toContainText('Categoría');
      const answer = await user.request.get('/api/workspace');
      expect(answer.ok()).toBe(true);
      const text = await answer.text();
      expect(text).not.toContain('userTier');
      const workspace = JSON.parse(text);
      // Her own job title and area may reach her; the list of people does not.
      expect(workspace.viewer.jobTitle).toBe(JOB);
      expect(workspace.areas).toEqual([{ id: workspace.viewer.areaId, name: AREA }]);
      expect(workspace.members).toEqual([]);
      // m-6: her account shows her own job title and area, discreetly, under its heading; never the category.
      await user
        .getByRole('navigation', { name: 'Portal de clientes' })
        .getByRole('button', { name: 'Seguridad', exact: true })
        .click();
      await expect(user.getByRole('heading', { name: 'Seguridad de mi cuenta', level: 1 })).toBeVisible();
      const ownData = user.getByRole('region', { name: 'Mis datos', exact: true });
      await expect(ownData.getByRole('definition')).toHaveText([JOB, AREA]);
      await expect(ownData.getByRole('term')).toHaveText(['Cargo', 'Área']);
      await expect(user.locator('main')).not.toContainText('Categoría');
      await expectNoSeriousViolations(user, 'Mis datos en el portal');
      await portalAtRest(user);
      await capture(user, 'portal-mis-datos-claro.png');
      await user
        .getByRole('navigation', { name: 'Portal de clientes' })
        .getByRole('button', { name: /^(Mis tickets|Tickets de mi empresa)$/ })
        .click();
      await expect(user.getByRole('region', { name: 'Mis equipos' })).toContainText('NB-F1-01');
      await expect(user.locator('main').getByRole('button', { name: 'Nuevo ticket', exact: true })).toBeEnabled();
      await portalAtRest(user);
      await capture(user, 'portal-sin-categoria-claro.png', true);
      await user.emulateMedia({ colorScheme: 'dark' });
      await portalAtRest(user);
      await capture(user, 'portal-sin-categoria-oscuro.png', true);
      await user.emulateMedia({ colorScheme: 'light' });
      await user.setViewportSize({ width: 390, height: 844 });
      await expect(user.locator('main')).not.toContainText('Categoría');
      await expect(user.locator('main').getByRole('button', { name: 'Nuevo ticket', exact: true })).toBeEnabled();
      await portalAtRest(user);
      await capture(user, 'portal-sin-categoria-telefono.png', true);
      fernandaSession = await userContext.storageState();
    } finally {
      await userContext.close();
    }
  });

  test('F2: a user with category Alta creates from the portal, the owner and an agent create for her from the form, the team sees «Por categoría», an agent lowers it to Normal and it reads «Manual»', async ({
    page,
    browser,
  }, testInfo) => {
    test.slow();
    expect(fernandaSession, 'la sesión de Fernanda (prueba F1)').toBeDefined();
    const AREA = 'Finanzas F1',
      JOB = 'Jefa de finanzas',
      SUBJECT_F2 = 'La planilla de cierre mensual no abre',
      token = 'ef'.repeat(32),
      tokenHash = createHash('sha256').update(token).digest('hex'),
      agentId = randomUUID(),
      agentName = 'Ramiro Prioridad',
      now = new Date().toISOString();
    const capture = (target: Page, name: string, fullPage = false) =>
      target.screenshot({ path: testInfo.outputPath(name), fullPage });
    const SUBJECT_OWNER = 'Revisar accesos de cierre (owner)',
      SUBJECT_AGENT = 'Revisar accesos de cierre (agente)';
    const isTicketPost = (response: { request(): { method(): string }; url(): string }) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/tickets');
    /** Every key of a JSON answer, at any depth (I-4: requesterTier must not appear at any level for an agent). */
    const keysDeep = (value: unknown): string[] =>
      Array.isArray(value)
        ? value.flatMap(keysDeep)
        : value !== null && typeof value === 'object'
          ? Object.entries(value).flatMap(([key, item]) => [key, ...keysDeep(item)])
          : [];
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 1 });
    /** The saved ticket and what operations kept of its creation (I-2: never the requester snapshot). */
    const savedWithOperation = async (ticketId: number) =>
      (
        await pool.query<{
          priority: string;
          prioritySource: string;
          requesterTier: string | null;
          resultJson: string;
        }>(
          `SELECT t.priority,t."prioritySource",t."requesterTier",o."resultJson" FROM tickets t
             JOIN operations o ON o."operationId"=t."creationKey" AND o."ownerId"=t."ownerId" WHERE t.id=$1`,
          [ticketId],
        )
      ).rows[0];
    const SNAPSHOT_KEYS = ['requesterTier', 'requesterJobTitle', 'requesterAreaId', 'requesterAreaName'];
    const saved = async () =>
      (
        await pool.query<{
          id: number;
          priority: string;
          prioritySource: string;
          requesterTier: string | null;
          requesterJobTitle: string | null;
          requesterAreaName: string | null;
          dueAt: string;
          slaStartedAt: string;
          slaPolicySnapshot: unknown;
        }>(
          `SELECT id,priority,"prioritySource","requesterTier","requesterJobTitle","requesterAreaName","dueAt","slaStartedAt","slaPolicySnapshot"
             FROM tickets WHERE subject=$1`,
          [SUBJECT_F2],
        )
      ).rows;
    // The SLA deadline is the one of the saved priority, with the policy frozen on the ticket (its company's).
    const expectDeadlineOf = (row: Awaited<ReturnType<typeof saved>>[number], priority: 'high' | 'normal') => {
      const policy = readServicePolicySnapshot(row.slaPolicySnapshot);
      expect(policy).not.toBeNull();
      expect(new Date(row.dueAt).toISOString()).toBe(
        calculateTicketDueAt(new Date(row.slaStartedAt).toISOString(), priority, policy!),
      );
    };
    const fernandaContext = await browser.newContext({
      storageState: fernandaSession,
      viewport: { width: 1280, height: 800 },
    });
    const agentContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      storageState: { cookies: [], origins: [] },
    });
    try {
      // Fernanda creates a ticket from her portal: no priority is asked, and none of the new fields reaches her.
      const fernanda = await fernandaContext.newPage();
      await fernanda.goto('/');
      await fernanda.locator('main').getByRole('button', { name: 'Nuevo ticket', exact: true }).click();
      const form = fernanda.locator('form.client-new-ticket');
      await expect(form.getByRole('combobox', { name: 'Prioridad' })).toHaveCount(0);
      await form.getByRole('textbox', { name: 'Asunto' }).fill(SUBJECT_F2);
      await form.getByRole('textbox', { name: 'Descripción' }).fill('Al abrirla aparece un error de permisos.');
      const answered = fernanda.waitForResponse(
        response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/api/tickets'),
      );
      await form.getByRole('button', { name: 'Crear ticket' }).click();
      const created = await answered;
      expect(created.status()).toBe(201);
      const createdText = await created.text();
      for (const key of ['prioritySource', 'requesterTier', 'requesterJobTitle', 'requesterArea'])
        expect(createdText).not.toContain(key);
      expect(JSON.parse(createdText).ticket.priority).toBe('high');
      await expect(fernanda.getByRole('status').filter({ hasText: /Ticket #\d{4} creado/ })).toBeVisible();

      // Saved Alta by her category, with the Alta deadline, and the snapshot of her job title and area.
      const [row] = await saved();
      expect(row).toMatchObject({
        priority: 'high',
        prioritySource: 'tier',
        requesterTier: 'high',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });
      expectDeadlineOf(row, 'high');
      const id = row.id;

      // Her portal shows the priority, never its origin.
      const portalPriority = fernanda.locator('dt', { hasText: 'Prioridad' }).locator('xpath=following-sibling::dd[1]');
      await expect(portalPriority).toHaveText('Alta');
      await expect(fernanda.locator('.priority-origin')).toHaveCount(0);
      await expect(fernanda.locator('main')).not.toContainText('Por categoría');
      const clientDetail = await fernanda.request.get(`/api/tickets/${id}/conversation`);
      expect(clientDetail.ok()).toBe(true);
      const clientText = await clientDetail.text();
      for (const key of ['prioritySource', 'requesterTier', 'requesterJobTitle', 'requesterArea'])
        expect(clientText).not.toContain(key);
      await expectNoSeriousViolations(fernanda, 'Ticket Alta en el portal, sin insignia');
      await capture(fernanda, 'portal-prioridad-sin-insignia-claro.png');

      // The owner sees «Por categoría» next to the priority, and the category in the answer (administration only).
      await page.goto(`/?ticket=${id}`);
      await expect(page.getByRole('heading', { name: SUBJECT_F2, level: 1 })).toBeVisible();
      const ownerPriority = page.getByRole('combobox', { name: 'Prioridad', exact: true });
      await expect(ownerPriority).toHaveValue('high');
      const ownerBadge = page.locator(`#priority-origin-${id}`);
      await expect(ownerBadge).toHaveText('Por categoría');
      await expect(ownerBadge).toHaveAttribute('data-source', 'tier');
      await expect(ownerPriority).toHaveAccessibleDescription('Por categoría');
      const ownerDetail = await (await page.request.get(`/api/tickets/${id}/conversation`)).json();
      expect(ownerDetail.ticket).toMatchObject({
        prioritySource: 'tier',
        requesterTier: 'high',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });
      await expectNoSeriousViolations(page, 'Prioridad por categoría en el ticket');
      await ownerBadge.scrollIntoViewIfNeeded();
      await capture(page, 'prioridad-por-categoria-claro.png');
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(page, 'Prioridad por categoría en el ticket, oscuro');
      await capture(page, 'prioridad-por-categoria-oscuro.png');
      await page.emulateMedia({ colorScheme: 'light' });
      // The new ticket form: «Según el solicitante» by default; the owner reads the resulting priority and why.
      await page.goto('/');
      await page.getByRole('button', { name: 'Nuevo ticket' }).click();
      const ownerForm = page.locator('form.form');
      const ownerChoice = ownerForm.getByRole('combobox', { name: 'Prioridad', exact: true });
      await expect(ownerChoice).toHaveValue('');
      await expect(ownerChoice.locator('option:checked')).toHaveText('Según el solicitante');
      await expect(ownerChoice).toHaveAccessibleDescription('Sin cuenta vinculada: nacerá con prioridad Normal.');
      const ownerAccounts = page.getByRole('listbox', { name: 'Cuenta del cliente' });
      await ownerForm.getByRole('combobox', { name: 'Cuenta del cliente' }).pressSequentially('fernanda.area@');
      await ownerAccounts.getByRole('option', { name: /Fernanda Área/ }).click();
      await expect(ownerChoice).toHaveAccessibleDescription(
        'Nacerá con prioridad Alta, por la categoría Alta del solicitante.',
      );
      // m-2: the owner's form, with the hint that names the category (compare with the agent's, below).
      await page.mouse.move(0, 0);
      await page
        .getByRole('dialog', { name: 'Nuevo ticket' })
        .screenshot({ path: testInfo.outputPath('nuevo-ticket-pista-propietaria.png') });
      // I-4: the owner really creates it with «Según el solicitante»: high by category, and the 201 MAY carry the
      // category (the administration's).
      await ownerForm.getByLabel('Asunto').fill(SUBJECT_OWNER);
      await ownerForm.getByLabel('Descripción').fill('Pedir al equipo que revise los permisos del cierre.');
      const ownerAnswered = page.waitForResponse(isTicketPost);
      await ownerForm.getByRole('button', { name: 'Crear ticket' }).click();
      const ownerCreated = await ownerAnswered;
      expect(ownerCreated.status()).toBe(201);
      const ownerBody = await ownerCreated.json();
      expect(ownerBody.ticket).toMatchObject({
        priority: 'high',
        prioritySource: 'tier',
        requesterTier: 'high',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });
      await expect(page.getByRole('heading', { name: SUBJECT_OWNER, level: 1 })).toBeVisible();
      await expect(page.getByRole('combobox', { name: 'Prioridad', exact: true })).toHaveValue('high');
      await expect(page.locator(`#priority-origin-${ownerBody.ticket.id}`)).toHaveText('Por categoría');
      const ownerSaved = await savedWithOperation(ownerBody.ticket.id);
      expect(ownerSaved).toMatchObject({ priority: 'high', prioritySource: 'tier', requesterTier: 'high' });
      for (const key of SNAPSHOT_KEYS) expect(ownerSaved.resultJson).not.toContain(key);

      // An agent, in their own browser.
      const owner = (
        await pool.query(`SELECT id, "ownerId", "organizationId" FROM members WHERE email=$1`, [OWNER_EMAIL])
      ).rows[0];
      await pool.query(
        `INSERT INTO members (id,"organizationId","ownerId",email,name,role,status,"createdAt","updatedAt")
         VALUES ($1,$2,$3,'agente.prioridad@example.test',$4,'agent','invited',$5,$5)`,
        [agentId, owner.organizationId, owner.ownerId, agentName, now],
      );
      await pool.query(
        `INSERT INTO invitations ("memberId","ownerId","tokenHash","expiresAt","createdAt") VALUES ($1,$2,$3,$4,$5)`,
        [agentId, owner.ownerId, tokenHash, new Date(Date.now() + 3_600_000).toISOString(), now],
      );
      const agent = await agentContext.newPage();
      await agent.goto(`/login?invite=${token}`);
      const password = `Agente-e2e-${randomUUID()}`;
      await agent.getByLabel('Contraseña', { exact: true }).fill(password);
      await agent.getByLabel('Repite tu contraseña').fill(password);
      await agent.getByRole('button', { name: 'Activar mi cuenta' }).click();
      await agent.waitForURL(url => url.pathname === '/', { timeout: 30_000 });

      // The agent's form never names the category, not even in the hint.
      await agent.getByRole('button', { name: 'Nuevo ticket' }).click();
      const agentForm = agent.locator('form.form');
      const agentChoice = agentForm.getByRole('combobox', { name: 'Prioridad', exact: true });
      await expect(agentChoice).toHaveValue('');
      const agentAccounts = agent.getByRole('listbox', { name: 'Cuenta del cliente' });
      await agentForm.getByRole('combobox', { name: 'Cuenta del cliente' }).pressSequentially('fernanda.area@');
      await agentAccounts.getByRole('option', { name: /Fernanda Área/ }).click();
      await expect(agentChoice).toHaveAccessibleDescription(
        'Se calcula con la categoría del solicitante al crear el ticket.',
      );
      await expect(agentForm).not.toContainText('categoría Alta');
      // m-2: the agent's form, whose hint never names the category.
      await agent.mouse.move(0, 0);
      await agent
        .getByRole('dialog', { name: 'Nuevo ticket' })
        .screenshot({ path: testInfo.outputPath('nuevo-ticket-pista-agente.png') });
      // I-4: the agent really creates it with «Según el solicitante»: high by category, «Por categoría», and no
      // requesterTier at any level of the 201.
      await agentForm.getByLabel('Asunto').fill(SUBJECT_AGENT);
      await agentForm.getByLabel('Descripción').fill('Pedir al equipo que revise los permisos del cierre.');
      const agentAnswered = agent.waitForResponse(isTicketPost);
      await agentForm.getByRole('button', { name: 'Crear ticket' }).click();
      const agentCreated = await agentAnswered;
      expect(agentCreated.status()).toBe(201);
      const agentBody = await agentCreated.json();
      const agentKeys = keysDeep(agentBody);
      expect(agentKeys).not.toContain('requesterTier');
      // Positive control: the walk does see the team's keys.
      expect(agentKeys).toEqual(expect.arrayContaining(['ticket', 'priority', 'prioritySource', 'requesterJobTitle']));
      expect(agentBody.ticket).toMatchObject({
        priority: 'high',
        prioritySource: 'tier',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });
      await expect(agent.getByRole('heading', { name: SUBJECT_AGENT, level: 1 })).toBeVisible();
      await expect(agent.getByRole('combobox', { name: 'Prioridad', exact: true })).toHaveValue('high');
      await expect(agent.locator(`#priority-origin-${agentBody.ticket.id}`)).toHaveText('Por categoría');
      // Saved with the category; operations keeps none of the snapshot.
      const agentSaved = await savedWithOperation(agentBody.ticket.id);
      expect(agentSaved).toMatchObject({ priority: 'high', prioritySource: 'tier', requesterTier: 'high' });
      for (const key of SNAPSHOT_KEYS) expect(agentSaved.resultJson).not.toContain(key);

      // The agent sees «Por categoría» too, the job title and area, never the category.
      await agent.goto(`/?ticket=${id}`);
      await expect(agent.getByRole('heading', { name: SUBJECT_F2, level: 1 })).toBeVisible();
      const priority = agent.getByRole('combobox', { name: 'Prioridad', exact: true });
      const badge = agent.locator(`#priority-origin-${id}`);
      await expect(priority).toHaveValue('high');
      await expect(badge).toHaveText('Por categoría');
      const agentText = await (await agent.request.get(`/api/tickets/${id}/conversation`)).text();
      expect(agentText).not.toContain('requesterTier');
      expect(JSON.parse(agentText).ticket).toMatchObject({
        prioritySource: 'tier',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });

      // The agent lowers it to Normal: «Manual», the Normal deadline, and the change in the ticket's activity.
      await priority.selectOption({ label: 'Normal' });
      await expect(agent.getByRole('status').filter({ hasText: 'Prioridad actualizada' })).toBeVisible();
      await expect(priority).toHaveValue('normal');
      await expect(badge).toHaveText('Manual');
      await expect(badge).toHaveAttribute('data-source', 'manual');
      await expect(priority).toHaveAccessibleDescription('Manual');
      const change = agent
        .locator('section.ticket-activity')
        .getByRole('listitem')
        .filter({ hasText: 'Prioridad actualizada' });
      await expect(change).toHaveCount(1);
      await expect(change.locator('p')).toHaveText(`${agentName} · Alta → Normal`);
      // m-2: the ticket's history with «Prioridad actualizada».
      await change.scrollIntoViewIfNeeded();
      await agent.mouse.move(0, 0);
      await agent
        .locator('section.ticket-activity')
        .screenshot({ path: testInfo.outputPath('historial-prioridad-actualizada.png') });
      const [lowered] = await saved();
      // The snapshot of the requester stays as it was at creation.
      expect(lowered).toMatchObject({
        priority: 'normal',
        prioritySource: 'manual',
        requesterTier: 'high',
        requesterJobTitle: JOB,
        requesterAreaName: AREA,
      });
      expectDeadlineOf(lowered, 'normal');
      expect(
        (
          await pool.query(
            `SELECT "actorMemberId","beforeValue","afterValue" FROM "ticketEvents" WHERE "ticketId"=$1 AND action='priority'`,
            [id],
          )
        ).rows,
      ).toEqual([{ actorMemberId: agentId, beforeValue: 'high', afterValue: 'normal' }]);
      // A reload keeps it (the server agrees with the screen).
      await agent.reload();
      await expect(agent.locator(`#priority-origin-${id}`)).toHaveText('Manual');
      await expectNoSeriousViolations(agent, 'Prioridad manual en el ticket');
      await agent.locator(`#priority-origin-${id}`).scrollIntoViewIfNeeded();
      await agent.mouse.move(0, 0);
      await capture(agent, 'prioridad-manual-claro.png');
      await agent.emulateMedia({ colorScheme: 'dark' });
      await expect(agent.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expectNoSeriousViolations(agent, 'Prioridad manual en el ticket, oscuro');
      await capture(agent, 'prioridad-manual-oscuro.png');
      await agent.emulateMedia({ colorScheme: 'light' });
      await agent.setViewportSize({ width: 390, height: 844 });
      // On a phone «Detalles del ticket» starts collapsed; the badge lives inside it.
      await agent.locator('summary', { hasText: 'Detalles del ticket' }).click();
      const phoneBadge = agent.locator(`#priority-origin-${id}`);
      await phoneBadge.scrollIntoViewIfNeeded();
      await expect(phoneBadge).toBeVisible();
      const box = (await phoneBadge.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await expectNoSeriousViolations(agent, 'Prioridad manual en el ticket, teléfono');
      await capture(agent, 'prioridad-manual-telefono.png');

      // Fernanda's portal: Normal now, still without a badge.
      await fernanda.reload();
      await expect(portalPriority).toHaveText('Normal');
      await expect(fernanda.locator('.priority-origin')).toHaveCount(0);
      await fernanda.setViewportSize({ width: 390, height: 844 });
      await expect(portalPriority).toHaveText('Normal');
      await capture(fernanda, 'portal-prioridad-sin-insignia-telefono.png', true);

      // m-2: «Prioridad bajada» after F2's lowering. The agent solves the lowered ticket: its outcome freezes high at
      // creation and normal at the end, and the administration's monthly balance counts it this month.
      await agent.setViewportSize({ width: 1280, height: 800 });
      await agent.goto(`/?ticket=${id}`);
      await expect(agent.getByRole('heading', { name: SUBJECT_F2, level: 1 })).toBeVisible();
      await agent.getByRole('button', { name: 'Marcar solucionado' }).click();
      await expect(agent.locator('.ticket-meta .status')).toHaveText('Solucionado');
      expect(
        (
          await pool.query(`SELECT "initialPriority","finalPriority" FROM "ticketSlaOutcomes" WHERE "ticketId"=$1`, [
            id,
          ])
        ).rows,
      ).toEqual([{ initialPriority: 'high', finalPriority: 'normal' }]);
      // The only resolution of this run with a lower priority than at creation (the earlier change of priority in
      // this file goes up and is undone, so its outcome keeps the same priority).
      const loweredResolutions = (
        await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM "ticketSlaOutcomes" WHERE "ownerId"=$1
             AND array_position(ARRAY['low','normal','high','urgent'],"initialPriority") > array_position(ARRAY['low','normal','high','urgent'],"finalPriority")`,
          [owner.ownerId],
        )
      ).rows[0].n;
      expect(loweredResolutions).toBe(1);
      await page.goto('/?view=metrics');
      await expect(page.getByRole('heading', { name: 'Métricas del equipo', level: 1 })).toBeVisible();
      await page
        .getByRole('group', { name: 'Vista de las métricas' })
        .getByRole('button', { name: 'Mensual', exact: true })
        .click();
      const months = page.getByRole('region', { name: 'Balance por mes' });
      await expect(months.getByRole('columnheader', { name: 'Prioridad bajada', exact: true })).toBeVisible();
      // The months go up; the last row is the current one, and «Prioridad bajada» is its sixth figure.
      await expect(months.locator('tbody tr').last().locator('td').nth(5)).toHaveText('1');
      await page.mouse.move(0, 0);
      await capture(page, 'metricas-prioridad-bajada.png', true);
    } finally {
      await fernandaContext.close();
      await agentContext.close();
      // The agent's activity goes and the agent is revoked, so the tests after this one see the team as before.
      await pool.query(
        `DELETE FROM "ticketEvents" WHERE "actorMemberId"=$1 AND "ownerId"=(SELECT "ownerId" FROM members WHERE id=$1)`,
        [agentId],
      );
      await pool.query(`DELETE FROM invitations WHERE "memberId"=$1`, [agentId]);
      await pool.query(`UPDATE members SET status='revoked' WHERE id=$1`, [agentId]);
      await pool.end();
    }
  });

  test.describe('dark mode', () => {
    test.use({ colorScheme: 'dark' });
    test('the inbox and an open ticket pass the accessibility gate in dark mode', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('heading', { name: 'Bandeja de entrada' })).toBeVisible();
      await expectNoSeriousViolations(page, 'Bandeja en modo oscuro');
      await page.getByRole('link', { name: SUBJECT }).click();
      await expect(page.getByRole('heading', { name: SUBJECT, level: 1 })).toBeVisible();
      await expectNoSeriousViolations(page, 'Ticket en modo oscuro');
    });

    test('the invite form and the access list are readable in dark mode', async ({ page }) => {
      await page.goto('/?view=team');
      await expect(page.getByRole('heading', { name: 'Equipo y clientes', level: 1 })).toBeVisible();
      await page.getByRole('button', { name: 'Invitar persona' }).click();
      const form = page.locator('.access-invite form');
      await expect(form.getByRole('group', { name: 'Empresa, contacto y equipo del cliente' })).toBeVisible();
      await form.getByLabel('ID del equipo').fill('NB-0099');
      // The fields follow the dark theme instead of staying white with light text.
      await expect(form.getByLabel('ID del equipo')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
      await expect(form.getByLabel('Celular de contacto')).toHaveCSS('background-color', 'rgb(16, 16, 16)');
      await expectNoSeriousViolations(page, 'Invitar cliente en modo oscuro');
      await page.getByRole('button', { name: 'Cerrar formulario' }).click();
    });

    test('the other desk views pass the accessibility gate in dark mode', async ({ page }) => {
      for (const [view, screen] of [
        ['overview', 'Resumen'],
        ['contacts', 'Contactos'],
        ['equipment', 'Equipos'],
        ['requirements', 'Requerimientos'],
        ['knowledge', 'Conocimiento'],
        ['team', 'Equipo'],
        ['settings', 'Ajustes del espacio'],
        ['account', 'Configuración'],
      ]) {
        await page.goto(`/?view=${view}`);
        await expect(page.locator('main h1').first()).toBeVisible();
        await expect(page.locator('.loading')).toHaveCount(0);
        await expectNoSeriousViolations(page, `${screen} en modo oscuro`);
      }
    });
  });
});
