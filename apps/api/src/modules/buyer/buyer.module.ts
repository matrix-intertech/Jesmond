import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { BuyerMarketplaceController } from './controllers/buyer-marketplace.controller';
import { BuyerAccessGuard } from './guards/buyer-access.guard';
import { BuyerDiscoveryRateLimitGuard } from './guards/buyer-rate-limit.guard';
import { BuyerAccessService } from './services/buyer-access.service';
import { BuyerMarketplaceService } from './services/buyer-marketplace.service';

@Module({
  imports: [PrismaModule],
  controllers: [BuyerMarketplaceController],
  providers: [
    BuyerAccessService,
    BuyerAccessGuard,
    BuyerDiscoveryRateLimitGuard,
    BuyerMarketplaceService,
  ],
  exports: [BuyerAccessService, BuyerAccessGuard, BuyerMarketplaceService],
})
export class BuyerModule {}
