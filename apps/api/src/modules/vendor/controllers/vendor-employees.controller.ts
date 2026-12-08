import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import {
  RequireVendorPermission,
  VendorPermissionGuard,
} from '../guards/vendor-permission.guard';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorEmployeesService } from '../services/vendor-employees.service';
import {
  AcceptVendorEmployeeInviteDto,
  CreateVendorRoleDto,
  DeactivateVendorEmployeeDto,
  InviteVendorEmployeeDto,
  UpdateVendorEmployeeDto,
  UpdateVendorRoleDto,
} from '../dto/vendor-employee.dto';

@Controller('vendor/employees')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.STUDENT)
export class VendorEmployeeInviteAcceptController {
  constructor(private readonly employeesService: VendorEmployeesService) {}

  @Post('accept-invite')
  async acceptInvitation(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: AcceptVendorEmployeeInviteDto,
  ) {
    return this.employeesService.acceptInvitation(req.user, dto.token);
  }
}

@Controller('vendor/employees')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorEmployeesController {
  constructor(private readonly employeesService: VendorEmployeesService) {}

  @Get('me')
  async getMyAccess(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.employeesService.getMyAccess(req.user);
  }

  @Get()
  @RequireVendorPermission('vendor.employees.view')
  async listEmployees(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.employeesService.listEmployees(req.user);
  }

  @Post('invite')
  @RequireVendorPermission('vendor.employees.invite')
  async inviteEmployee(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: InviteVendorEmployeeDto,
  ) {
    return this.employeesService.inviteEmployee(req.user, dto);
  }

  @Get(':id')
  @RequireVendorPermission('vendor.employees.view')
  async getEmployee(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.getEmployee(req.user, id);
  }

  @Patch(':id')
  @RequireVendorPermission('vendor.employees.update')
  async updateEmployee(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: UpdateVendorEmployeeDto,
  ) {
    return this.employeesService.updateEmployee(req.user, id, dto);
  }

  @Post(':id/resend')
  @RequireVendorPermission('vendor.employees.invite')
  async resendInvitation(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.resendInvitation(req.user, id);
  }

  @Post(':id/revoke')
  @RequireVendorPermission('vendor.employees.deactivate')
  async revokeInvitation(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.revokeInvitation(req.user, id);
  }

  @Post(':id/deactivate')
  @RequireVendorPermission('vendor.employees.deactivate')
  async deactivateEmployee(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: DeactivateVendorEmployeeDto,
  ) {
    return this.employeesService.deactivateEmployee(req.user, id, dto?.reason);
  }

  @Post(':id/activate')
  @RequireVendorPermission('vendor.employees.deactivate')
  async activateEmployee(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.activateEmployee(req.user, id);
  }
}

@Controller('vendor/roles')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorRolesController {
  constructor(private readonly employeesService: VendorEmployeesService) {}

  @Get()
  @RequireVendorPermission('vendor.roles.view')
  async listRoles(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.employeesService.listRoles(req.user);
  }

  @Post()
  @RequireVendorPermission('vendor.roles.create')
  async createRole(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorRoleDto,
  ) {
    return this.employeesService.createRole(req.user, dto);
  }

  @Get(':id')
  @RequireVendorPermission('vendor.roles.view')
  async getRole(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.getRole(req.user, id);
  }

  @Patch(':id')
  @RequireVendorPermission('vendor.roles.update')
  async updateRole(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: UpdateVendorRoleDto,
  ) {
    return this.employeesService.updateRole(req.user, id, dto);
  }

  @Delete(':id')
  @RequireVendorPermission('vendor.roles.delete')
  async deleteRole(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.employeesService.deleteRole(req.user, id);
  }
}

@Controller('vendor/activity-logs')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard, VendorPermissionGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorActivityLogsController {
  constructor(private readonly employeesService: VendorEmployeesService) {}

  @Get()
  @RequireVendorPermission('vendor.activity_logs.view')
  async listActivityLogs(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.employeesService.listActivityLogs(req.user);
  }
}
