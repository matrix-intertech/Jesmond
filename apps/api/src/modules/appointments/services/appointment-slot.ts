import { createHmac, timingSafeEqual } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type SlotSchedule = {
  id: string;
  organizationId: string;
  branchId: string;
  durationMins: number;
  bufferBeforeMins: number;
  bufferAfterMins: number;
};

const SLOT_TTL_MS = 15 * 60 * 1000;

function signature(
  service: SlotSchedule,
  timezone: string,
  operatingHours: Prisma.JsonValue,
  startsAt: string,
  endsAt: string,
  expiresAt: number,
): Buffer | undefined {
  const secret = process.env.APPOINTMENT_SLOT_SECRET || process.env.JWT_SECRET;
  if (!secret) return undefined;
  return createHmac('sha256', secret)
    .update(
      JSON.stringify([
        'appointment-slot-v1',
        service.organizationId,
        service.branchId,
        service.id,
        service.durationMins,
        service.bufferBeforeMins,
        service.bufferAfterMins,
        timezone,
        operatingHours,
        startsAt,
        endsAt,
        expiresAt,
      ]),
    )
    .digest();
}

export function signSlot(
  service: SlotSchedule,
  timezone: string,
  operatingHours: Prisma.JsonValue,
  startsAt: string,
  endsAt: string,
): string | undefined {
  const expiresAt = Date.now() + SLOT_TTL_MS;
  const mac = signature(
    service,
    timezone,
    operatingHours,
    startsAt,
    endsAt,
    expiresAt,
  );
  return mac && `${expiresAt}.${mac.toString('base64url')}`;
}

export function staleSlot(): ConflictException {
  return new ConflictException({
    code: 'REFRESH_APPOINTMENT_SLOT',
    message: 'Refresh appointment availability and choose the time again.',
  });
}

export function assertSlot(
  token: string,
  service: SlotSchedule,
  timezone: string,
  operatingHours: Prisma.JsonValue,
  start: Date,
  end: Date,
): void {
  const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match || +match[1] <= Date.now()) throw staleSlot();
  const mac = signature(
    service,
    timezone,
    operatingHours,
    start.toISOString(),
    end.toISOString(),
    +match[1],
  );
  const presented = Buffer.from(match[2], 'base64url');
  if (
    !mac ||
    mac.length !== presented.length ||
    !timingSafeEqual(mac, presented)
  ) {
    throw staleSlot();
  }
}
