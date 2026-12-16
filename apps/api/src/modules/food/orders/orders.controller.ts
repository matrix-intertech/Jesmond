import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Headers,
  UseGuards,
  Request,
} from '@nestjs/common';
import { OrdersService } from './orders.service';
import { CreateFoodOrderDto } from './dto/create-food-order.dto';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';

@Controller('food/orders')
@UseGuards(JwtAuthGuard)
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  async createOrder(
    @Request() req: any,
    @Body() dto: CreateFoodOrderDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.ordersService.createOrder(
      req.user.id,
      req.user.organizationId,
      dto,
      idempotencyKey,
    );
  }

  @Get(':id')
  async getOrder(@Request() req: any, @Param('id') orderId: string) {
    return this.ordersService.getOrderForUser(orderId, req.user.id);
  }
}
