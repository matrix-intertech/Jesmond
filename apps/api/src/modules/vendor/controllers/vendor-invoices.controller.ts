import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { Roles } from '../../auth/decorators/roles.decorator';
import { VendorAccountGuard } from '../guards/vendor-account.guard';
import { AuthenticatedOrgUser } from '../services/vendor-onboarding.service';
import { VendorInvoicesService } from '../services/vendor-invoices.service';
import {
  CancelVendorInvoiceDto,
  CreateVendorInvoiceDto,
  ListVendorCreditSalesQueryDto,
  ListVendorInvoicesQueryDto,
  UpdateVendorInvoiceDto,
} from '../dto/vendor-invoice.dto';

@Controller('vendor/invoices')
@UseGuards(JwtAuthGuard, RolesGuard, VendorAccountGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class VendorInvoicesController {
  constructor(private readonly invoicesService: VendorInvoicesService) {}

  @Get()
  async listInvoices(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorInvoicesQueryDto,
  ) {
    return this.invoicesService.listVendorInvoices(req.user, query);
  }

  @Get('credit-sales')
  async listCreditSales(
    @Request() req: { user: AuthenticatedOrgUser },
    @Query() query: ListVendorCreditSalesQueryDto,
  ) {
    return this.invoicesService.listVendorCreditSales(req.user, query);
  }

  @Post()
  async createInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Body() dto: CreateVendorInvoiceDto,
  ) {
    return this.invoicesService.createInvoice(req.user, dto);
  }

  @Get(':id')
  async getInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getVendorInvoice(req.user, id);
  }

  @Patch(':id')
  async updateDraftInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: UpdateVendorInvoiceDto,
  ) {
    return this.invoicesService.updateDraftInvoice(req.user, id, dto);
  }

  @Post(':id/submit')
  async submitInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.submitInvoice(req.user, id);
  }

  @Post(':id/cancel')
  async cancelInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Body() dto: CancelVendorInvoiceDto,
  ) {
    return this.invoicesService.cancelInvoice(req.user, id, dto?.reason);
  }

  @Get(':id/pdf')
  async downloadPdf(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.invoicesService.getVendorInvoicePdf(
      req.user,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    res.send(buffer);
  }
}

@Controller('procurement/invoices')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ORG_STAFF, UserRole.ADMIN, UserRole.SUPER_ADMIN)
export class BuyerInvoicesController {
  constructor(private readonly invoicesService: VendorInvoicesService) {}

  @Get()
  async listBuyerInvoices(@Request() req: { user: AuthenticatedOrgUser }) {
    return this.invoicesService.listBuyerInvoices(req.user);
  }

  @Get(':id')
  async getBuyerInvoice(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
  ) {
    return this.invoicesService.getBuyerInvoice(req.user, id);
  }

  @Get(':id/pdf')
  async downloadBuyerPdf(
    @Request() req: { user: AuthenticatedOrgUser },
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const { filename, buffer } = await this.invoicesService.getBuyerInvoicePdf(
      req.user,
      id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${filename}"`,
    );
    res.send(buffer);
  }
}
