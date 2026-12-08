import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  Request,
  Query,
  ForbiddenException,
  Put,
} from '@nestjs/common';
import {
  AppointmentBusinessActor,
  AppointmentsService,
} from '../services/appointments.service';
import { AuthenticatedUser } from '../../auth/types/authenticated-user';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { UserRole, AppointmentStatus } from '@prisma/client';
import {
  ApproveAppointmentDto,
  RejectAppointmentDto,
  RescheduleAppointmentDto,
  UpdateAppointmentStatusDto,
  CreateBusinessServiceDto,
  UpdateBusinessServiceDto,
  CreateServiceCategoryDto,
  UpdateServiceCategoryDto,
  AssignServiceCategoryDto,
  CreateTimeOffDto,
  UpdateTimeOffDto,
  CreateOfflineAppointmentDto,
  AddBusinessStaffDto,
  UpdateBranchOperatingHoursDto,
  UpdateStaffWorkingHoursDto,
} from '../dtos/appointment.dto';
import { BusinessCapabilityGuard } from '../../auth/guards/business-capability.guard';
import { RequireCapability } from '../../auth/decorators/require-capability.decorator';
import { BusinessCapability } from '../../auth/business-capabilities';
import { SubscriptionGuard } from '../../subscriptions/guards/subscription.guard';
import { AppointmentFeatureGateGuard } from '../guards/appointment-feature-gate.guard';
import { RequireSubscriptionFeature } from '../../subscriptions/decorators/subscription.decorators';

@Controller('business-appointments')
@UseGuards(AppointmentFeatureGateGuard)
export class BusinessAppointmentsController {
  constructor(private readonly appointmentsService: AppointmentsService) {}

  private appointmentActor(user: AuthenticatedUser): AppointmentBusinessActor {
    if (!user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    const branchIds = new Set(user.branchIds || []);
    if (user.retailBranchId) branchIds.add(user.retailBranchId);
    const permissions = Array.isArray(user.permissions) ? user.permissions : [];
    const organizationWide =
      user.role === UserRole.ADMIN ||
      user.role === UserRole.SUPER_ADMIN ||
      user.orgRole === UserRole.ADMIN ||
      permissions.includes('*');
    return {
      userId: user.id,
      organizationId: user.organizationId,
      branchIds: organizationWide ? undefined : [...branchIds],
      permissions,
      organizationRole: user.orgRole ?? user.role,
    };
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get()
  async getBusinessAppointments(
    @Request() req: { user: AuthenticatedUser },
    @Query('branchId') branchId?: string,
  ) {
    return this.appointmentsService.getBusinessAppointments(
      this.appointmentActor(req.user),
      branchId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('pending')
  async getPendingRequests(
    @Request() req: { user: AuthenticatedUser },
    @Query('branchId') branchId?: string,
  ) {
    return this.appointmentsService.getPendingRequests(
      this.appointmentActor(req.user),
      branchId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard, SubscriptionGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @RequireSubscriptionFeature('APPOINTMENT_BOOKINGS')
  @Post(':id/approve')
  async approveAppointment(
    @Param('id') id: string,
    @Body() dto: ApproveAppointmentDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.approveAppointment(
      id,
      this.appointmentActor(req.user),
      dto.staffId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard, SubscriptionGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @RequireSubscriptionFeature('APPOINTMENT_BOOKINGS')
  @Post(':id/reject')
  async rejectAppointment(
    @Param('id') id: string,
    @Body() dto: RejectAppointmentDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.rejectAppointment(
      id,
      this.appointmentActor(req.user),
      dto.reason,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put(':id/status')
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateAppointmentStatusDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.updateAppointmentStatus(
      id,
      this.appointmentActor(req.user),
      dto.status,
      dto.reason,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post(':id/reschedule')
  async rescheduleAppointment(
    @Param('id') id: string,
    @Body() dto: RescheduleAppointmentDto,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.rescheduleAppointment({
      appointmentId: id,
      actor: { kind: 'business', ...this.appointmentActor(req.user) },
      newStartTime: new Date(dto.newStartTime),
      newEndTime: new Date(dto.newEndTime),
      reason: dto.reason,
    });
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get(':id/eligible-staff')
  async getEligibleStaff(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.getEligibleStaffForAppointment(
      id,
      this.appointmentActor(req.user),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('timezone')
  async getTimezone(@Request() req: { user: AuthenticatedUser }) {
    const { organizationId } = this.appointmentActor(req.user);
    return {
      timezone:
        await this.appointmentsService.getOrganizationTimezone(organizationId),
    };
  }

  // Services Management
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('services')
  async getServices(
    @Request() req: any,
    @Query('branchId') branchId?: string,
    @Query('categoryId') categoryId?: string,
  ) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.getBusinessServices(
      req.user.organizationId,
      branchId,
      categoryId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard, SubscriptionGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @RequireSubscriptionFeature('APPOINTMENT_SERVICES', { checkUsage: true })
  @Post('services')
  async createService(
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: CreateBusinessServiceDto,
  ) {
    const { organizationId, branchIds } = this.appointmentActor(req.user);
    return this.appointmentsService.createBusinessService(
      organizationId,
      dto,
      branchIds,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('services/:id')
  async updateService(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: UpdateBusinessServiceDto,
  ) {
    const { organizationId, branchIds } = this.appointmentActor(req.user);
    return this.appointmentsService.updateBusinessService(
      organizationId,
      id,
      dto,
      branchIds,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('services/:id/delete')
  async deleteService(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedUser },
  ) {
    const { organizationId, branchIds } = this.appointmentActor(req.user);
    return this.appointmentsService.deleteBusinessService(
      organizationId,
      id,
      branchIds,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('services/:id/category')
  async assignCategory(
    @Param('id') id: string,
    @Request() req: any,
    @Body() dto: AssignServiceCategoryDto,
  ) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.assignServiceCategory(
      req.user.organizationId,
      id,
      dto.categoryId ?? null,
    );
  }

  // Category Management
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('categories')
  async getCategories(
    @Request() req: any,
    @Query('includeInactive') includeInactive?: string,
  ) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.getServiceCategories(
      req.user.organizationId,
      includeInactive === 'true',
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('categories')
  async createCategory(
    @Request() req: any,
    @Body() dto: CreateServiceCategoryDto,
  ) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.createServiceCategory(
      req.user.organizationId,
      dto,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('categories/:id')
  async updateCategory(
    @Param('id') id: string,
    @Request() req: any,
    @Body() dto: UpdateServiceCategoryDto,
  ) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.updateServiceCategory(
      req.user.organizationId,
      id,
      dto,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('categories/:id/delete')
  async deleteCategory(@Param('id') id: string, @Request() req: any) {
    if (!req.user.organizationId) {
      throw new ForbiddenException(
        'User is not associated with an organization',
      );
    }
    return this.appointmentsService.deleteServiceCategory(
      req.user.organizationId,
      id,
    );
  }

  // Staff and Professionals
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('staff')
  async getStaff(@Request() req: { user: AuthenticatedUser }) {
    return this.appointmentsService.getBusinessStaff(
      this.appointmentActor(req.user),
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard, SubscriptionGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @RequireSubscriptionFeature('APPOINTMENT_STAFF', { checkUsage: true })
  @Post('staff')
  async addStaff(
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: AddBusinessStaffDto,
  ) {
    const { organizationId, branchIds } = this.appointmentActor(req.user);
    return this.appointmentsService.addBusinessStaff(
      organizationId,
      dto,
      branchIds,
    );
  }

  // Customers
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('customers')
  async getCustomers(@Request() req: { user: AuthenticatedUser }) {
    return this.appointmentsService.getBusinessCustomers(
      this.appointmentActor(req.user),
    );
  }

  // Customer Appointment History (Business View)
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('customers/:customerId/history')
  async getCustomerAppointmentHistory(
    @Param('customerId') customerId: string,
    @Request() req: { user: AuthenticatedUser },
    @Query('status') status?: AppointmentStatus,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
  ) {
    return this.appointmentsService.getCustomerAppointmentHistory(
      this.appointmentActor(req.user),
      customerId,
      { status, startDate, endDate, search },
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('customers/:customerId/appointments')
  async getCustomerAppointments(
    @Param('customerId') customerId: string,
    @Request() req: { user: AuthenticatedUser },
    @Query('status') status?: AppointmentStatus,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('search') search?: string,
  ) {
    return this.appointmentsService.getCustomerAppointmentHistory(
      this.appointmentActor(req.user),
      customerId,
      { status, startDate, endDate, search },
    );
  }

  // Time Off & Availability Blocks (Phase 5)
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('time-off')
  async getTimeOffBlocks(
    @Request() req: { user: AuthenticatedUser },
    @Query('staffId') staffId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.appointmentsService.getTimeOffBlocks(
      this.appointmentActor(req.user),
      {
        staffId,
        startDate,
        endDate,
      },
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('time-off')
  async createTimeOffBlock(
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: CreateTimeOffDto,
  ) {
    return this.appointmentsService.createTimeOffBlock(
      this.appointmentActor(req.user),
      dto,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('time-off/:id')
  async updateTimeOffBlock(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: UpdateTimeOffDto,
  ) {
    return this.appointmentsService.updateTimeOffBlock(
      this.appointmentActor(req.user),
      id,
      dto,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('time-off/:id/delete')
  async deleteTimeOffBlock(
    @Param('id') id: string,
    @Request() req: { user: AuthenticatedUser },
  ) {
    return this.appointmentsService.deleteTimeOffBlock(
      this.appointmentActor(req.user),
      id,
    );
  }

  // Offline / Walk-in Appointment Creation (Phase 5 Workflow B)
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Post('offline')
  async createOfflineAppointment(
    @Request() req: { user: AuthenticatedUser },
    @Body() dto: CreateOfflineAppointmentDto,
  ) {
    return this.appointmentsService.createOfflineAppointment(
      this.appointmentActor(req.user),
      dto,
    );
  }

  // Branch Operating Hours
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Get('branches/:branchId/operating-hours')
  async getBranchOperatingHours(
    @Request() req: { user: AuthenticatedUser },
    @Param('branchId') branchId: string,
  ) {
    const actor = this.appointmentActor(req.user);
    return this.appointmentsService.getBranchOperatingHours(
      actor,
      branchId,
    );
  }

  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('branches/:branchId/operating-hours')
  async updateBranchOperatingHours(
    @Request() req: { user: AuthenticatedUser },
    @Param('branchId') branchId: string,
    @Body() dto: UpdateBranchOperatingHoursDto,
  ) {
    return this.appointmentsService.updateBranchOperatingHours(
      this.appointmentActor(req.user),
      branchId,
      dto.operatingHours,
    );
  }

  // Staff Working Hours Update
  @UseGuards(JwtAuthGuard, RolesGuard, BusinessCapabilityGuard)
  @Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @RequireCapability(BusinessCapability.APPOINTMENTS)
  @Put('staff/:staffId/working-hours')
  async updateStaffWorkingHours(
    @Request() req: { user: AuthenticatedUser },
    @Param('staffId') staffId: string,
    @Body() dto: UpdateStaffWorkingHoursDto,
  ) {
    return this.appointmentsService.updateStaffWorkingHours(
      this.appointmentActor(req.user),
      staffId,
      dto,
    );
  }
}
