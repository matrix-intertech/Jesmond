import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

@Injectable()
export class AppointmentFeatureGateGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (
      process.env.APPOINTMENTS_ENABLED === 'false' ||
      process.env.APPOINTMENT_QUEUE_COMPATIBLE === 'false'
    ) {
      const req = context.switchToHttp().getRequest<{ method?: string }>();
      const method = req?.method?.toUpperCase();
      // Cutover/rollback gates intentionally close appointment writes and queue producers;
      // read-only GET/HEAD queries do not mutate state or enqueue jobs.
      if (method === 'GET' || method === 'HEAD') {
        return true;
      }
      throw new ServiceUnavailableException(
        'Appointment operations are temporarily unavailable',
      );
    }
    return true;
  }
}
