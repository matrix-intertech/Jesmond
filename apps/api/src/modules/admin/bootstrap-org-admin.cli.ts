import { PrismaService } from '../prisma/prisma.service';
import { AdminService } from './admin.service';
import * as readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

export const DEFAULT_ORG_ID = '14f9a57a-a209-4e8e-b4f6-4ed86d5f86fb';
export const DEFAULT_USER_ID = 'c883d2d9-5fc4-4482-abfe-23c8b57c46d4';
export const DEFAULT_MEMBERSHIP_ID = 'c921ebfb-7a57-496c-ac7b-3a68c176ff98';
export const DEFAULT_REASON =
  'One-time bootstrap of initial organization ADMIN for Jesmond Demo Retail Store';
export const CONFIRM_PHRASE = 'BOOTSTRAP-ADMIN-14F9A57A';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface BootstrapCliDeps {
  adminService: Pick<
    AdminService,
    'inspectOrganizationAdminBootstrap' | 'bootstrapOrganizationAdminFromCli'
  >;
  promptConfirm?: (promptText: string) => Promise<string>;
  log?: (line: string) => void;
  error?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
}

export async function runBootstrapOrgAdminCli(
  argv: string[],
  deps?: BootstrapCliDeps,
): Promise<number> {
  const log = deps?.log ?? ((line: string) => console.log(line));
  const err = deps?.error ?? ((line: string) => console.error(line));
  const env = deps?.env ?? process.env;

  let mode: 'dry-run' | 'execute' = 'dry-run';
  let organizationId = DEFAULT_ORG_ID;
  let userId = DEFAULT_USER_ID;
  let membershipId = DEFAULT_MEMBERSHIP_ID;
  let reason = DEFAULT_REASON;
  let confirmArg: string | undefined;

  for (const arg of argv) {
    if (arg === '--execute') {
      mode = 'execute';
    } else if (arg === '--dry-run') {
      mode = 'dry-run';
    } else if (arg.startsWith('--confirm=')) {
      confirmArg = arg.slice('--confirm='.length);
    } else if (arg.startsWith('--organization-id=')) {
      organizationId = arg.slice('--organization-id='.length);
    } else if (arg.startsWith('--user-id=')) {
      userId = arg.slice('--user-id='.length);
    } else if (arg.startsWith('--membership-id=')) {
      membershipId = arg.slice('--membership-id='.length);
    } else if (arg.startsWith('--reason=')) {
      reason = arg.slice('--reason='.length);
    } else {
      err(`ERROR: Unknown argument: ${arg}`);
      return 2;
    }
  }

  if (
    !UUID_REGEX.test(organizationId) ||
    !UUID_REGEX.test(userId) ||
    !UUID_REGEX.test(membershipId)
  ) {
    err('ERROR: organizationId, userId, and membershipId must be valid UUIDs.');
    return 2;
  }

  if (reason.trim().length < 10 || reason.trim().length > 500) {
    err('ERROR: reason must be between 10 and 500 characters.');
    return 2;
  }

  const inspection =
    await deps!.adminService.inspectOrganizationAdminBootstrap(
      organizationId,
      userId,
      membershipId,
    );

  log(`[CLI] Mode            : ${mode}`);
  log(`[CLI] Organization ID : ${organizationId}`);
  log(`[CLI] User ID         : ${userId}`);
  log(`[CLI] Membership ID   : ${membershipId}`);
  log(
    `[CLI] Current Role    : ${inspection.membership?.role ?? '<NOT FOUND>'}`,
  );
  log(
    `[CLI] Active ADMINs   : ${inspection.activeAdminCount ?? '<UNAVAILABLE>'}`,
  );
  log(`[CLI] Eligible        : ${inspection.eligible}`);

  if (!inspection.eligible) {
    err(
      `ERROR: Target is not eligible for bootstrap: ${inspection.ineligibleReason}`,
    );
    return 1;
  }

  if (mode === 'dry-run') {
    log('[DRY-RUN] No database records modified.');
    return 0;
  }

  let providedConfirm = confirmArg ?? env.BOOTSTRAP_CONFIRM_PHRASE;
  if (!providedConfirm) {
    if (deps?.promptConfirm) {
      providedConfirm = await deps.promptConfirm(
        `Type '${CONFIRM_PHRASE}' to execute one-time promotion: `,
      );
    } else if (input.isTTY) {
      const rl = readline.createInterface({ input, output });
      try {
        providedConfirm = await rl.question(
          `Type '${CONFIRM_PHRASE}' to execute one-time promotion: `,
        );
      } finally {
        rl.close();
      }
    }
  }

  if (providedConfirm !== CONFIRM_PHRASE) {
    err('Aborted: confirmation phrase did not match.');
    return 1;
  }

  const actorLabel =
    env.BOOTSTRAP_CLI_ACTOR?.trim() || 'vps-cli-bootstrap';

  const result = await deps!.adminService.bootstrapOrganizationAdminFromCli(
    organizationId,
    {
      userId,
      membershipId,
      reason: reason.trim(),
    },
    actorLabel,
  );

  log(
    `[CLI] Promoted membership ${result.membership.id} to ${result.membership.role}`,
  );
  log(`[CLI] AuditLog ID: ${result.auditLogId}`);
  return 0;
}

async function main() {
  const prisma = new PrismaService();
  await prisma.$connect();
  try {
    const adminService = new AdminService(
      prisma,
      undefined as any,
      undefined as any,
      undefined as any,
      undefined as any,
    );
    const exitCode = await runBootstrapOrgAdminCli(process.argv.slice(2), {
      adminService,
    });
    process.exitCode = exitCode;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`ERROR: ${message}`);
    process.exit(1);
  });
}
