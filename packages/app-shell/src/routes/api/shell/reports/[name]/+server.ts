import { runCommand } from '#lib/server/builder.js';
import { hostFor } from '#lib/server/host.js';
import {
  callerOf,
  guarded,
  HttpError,
  ident,
  json,
  ownerOf,
  principalOfCaller,
  readJson,
} from '#lib/server/http.js';
import { runAs } from '#lib/server/owner.js';
import { reportFailure } from '#lib/server/report-display.js';
import { assertStaffReport } from '#lib/server/staff-access.js';
import { REPORT_FAILURE_HEADER } from '#lib/ui/report-failure.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = guarded(async (event) => {
  const who = await callerOf(event);
  const host = await hostFor('live');
  const name = ident(event.params.name, 'report');
  if (who.kind === 'staff') await assertStaffReport(who.principal, name);
  if (!Object.hasOwn(host.describe().reports ?? {}, name))
    throw new HttpError(404, 'This report is no longer available.');
  try {
    return json(
      await host.runReport(await principalOfCaller(who, host.def), name),
    );
  } catch (error) {
    const failure = reportFailure(error, host.def, host.def.reports?.[name]);
    return json(
      { error: failure.message },
      failure.status,
      failure.reason ? { [REPORT_FAILURE_HEADER]: failure.reason } : {},
    );
  }
});

export const POST: RequestHandler = guarded(async (event) => {
  const owner = await ownerOf(event);
  const target = 'live';
  const name = ident(event.params.name, 'report');
  const body = await readJson(event.request);
  if (body.action !== 'rename' && body.action !== 'remove')
    throw new HttpError(400, 'Choose rename or remove.');
  if (body.action === 'rename' && typeof body.label === 'string') {
    const label = body.label.trim();
    if (!label || label.length > 120)
      throw new HttpError(400, 'Use a report label of 1 to 120 characters.');
    const host = await hostFor(target);
    const reports = host.describe().reports ?? {};
    const report = Object.hasOwn(reports, name) ? reports[name] : undefined;
    if (!report)
      throw new HttpError(404, 'This report is no longer available.');
    return json(
      await runAs(owner, () =>
        runCommand(
          { type: 'defineReport', name, definition: { ...report, label } },
          owner,
          target,
        ),
      ),
    );
  }
  const command =
    body.action === 'remove'
      ? { type: 'removeReport' as const, name }
      : {
          type: 'renameReport' as const,
          from: name,
          to: ident(
            typeof body.to === 'string' ? body.to : undefined,
            'report name',
          ),
        };
  return json(await runAs(owner, () => runCommand(command, owner, target)));
});
