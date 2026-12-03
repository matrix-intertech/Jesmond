import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Request,
  Query,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { AppointmentsService } from '../services/appointments.service';
import { AvailabilityService } from '../services/availability.service';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { staleSlot } from '../services/appointment-slot';
import { AuthenticatedUser } from '../../auth/types/authenticated-user';
import { AppointmentFeatureGateGuard } from '../guards/appointment-feature-gate.guard';
import {
  CreateAppointmentDto,
  RescheduleAppointmentDto,
} from '../dtos/appointment.dto';

@Controller('appointments')
@UseGuards(AppointmentFeatureGateGuard)
export class AppointmentsController {
  constructor(
    private readonly appointmentsService: AppointmentsService,
    private readonly availabilityService: AvailabilityService,
  ) {}

  // 1. List active services for an eligible business/branch
  @Get('services')
  async getServices(@Query('branchId') branchId: string) {
    if (!branchId) throw new BadRequestException('branchId is required');
    return this.appointmentsService.getServicesForBranch(branchId);
  }

  // 2. Retrieve available appointment slots for a service and date
  @Get('availability')
  async getAvailability(
    @Query('serviceId') serviceId: string,
    @Query('date') date: string,
  ) {
    if (!serviceId || !date) {
      throw new BadRequestException('serviceId and date are required');
    }
    return this.availabilityService.getAvailability(serviceId, date);
  }

  // 3. Submit an appointment request (Customer)
  @UseGuards(JwtAuthGuard)
  @Post('request')
  async createRequest(@Body() dto: CreateAppointmentDto, @Request() req: any) {
    if (!dto.slotToken) throw staleSlot();
    const customerId = req.user.id;
    return this.appointmentsService.createPendingAppointment({
      customerId,
      branchId: dto.branchId,
      serviceId: dto.serviceId,
      startTime: new Date(dto.startTime),
      endTime: new Date(dto.endTime),
      slotToken: dto.slotToken,
      timezone: dto.timezone,
      customerNotes: dto.customerNotes,
      locationType: dto.locationType,
      customerAddressId: dto.customerAddressId,
      newAddress: dto.newAddress,
    });
  }

  // 4. List the authenticated customer's own appointments
  @UseGuards(JwtAuthGuard)
  @Get('my')
  async getMyAppointments(@Request() req: any) {
    return this.appointmentsService.getCustomerAppointments(req.user.id);
  }

  // 5. Retrieve an appointment belonging to that customer
  @UseGuards(JwtAuthGuard)
  @Get('my/:id')
  async getMyAppointment(@Param('id') id: string, @Request() req: any) {
    const appointment = await this.appointmentsService.getAppointment(id);
    if (!appointment || appointment.customerId !== req.user.id) {
      throw new ForbiddenException(
        'You do not have access to this appointment',
      );
    }
    return appointment;
  }

  // 6. Request cancellation
  @UseGuards(JwtAuthGuard)
  @Post('my/:id/cancel')
  async cancelAppointment(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @Request() req: any,
  ) {
    return this.appointmentsService.cancelCustomerAppointment(
      id,
      req.user.id,
      reason,
    );
  }

  // 7. Request reschedule
  @UseGuards(JwtAuthGuard)
  @Post('my/:id/reschedule')
  async rescheduleAppointment(
    @Param('id') id: string,
    @Body() dto: RescheduleAppointmentDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.rescheduleAppointment({
      appointmentId: id,
      actor: { kind: 'customer', userId: req.user.id },
      newStartTime: new Date(dto.newStartTime),
      newEndTime: new Date(dto.newEndTime),
      reason: dto.reason,
    });
  }
}
