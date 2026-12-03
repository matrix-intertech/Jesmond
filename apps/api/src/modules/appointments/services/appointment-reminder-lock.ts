import { Prisma } from '@prisma/client';

/** Serialize a send claim with appointment rescheduling, cancellation and rejection. */
export async function lockAppointmentSchedule(
  tx: Prisma.TransactionClient,
  appointmentId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'appointment:' + appointmentId}))`;
}
