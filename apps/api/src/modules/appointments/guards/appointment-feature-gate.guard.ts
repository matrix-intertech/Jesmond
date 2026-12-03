import { CanActivate, Injectable, ServiceUnavailableException } from '@nestjs/common';

@Injectable()
export class AppointmentFeatureGateGuard implements CanActivate {
  canActivate(): boolean {
    if (
      process.env.APPOINTMENTS_ENABLED === 'false' ||
      process.env.APPOINTMENT_QUEUE_COMPATIBLE === 'false'
    ) {
      throw new ServiceUnavailableException(
        'Appointment operations are temporarily unavailable',
      );
    }
    return true;
  }
}
