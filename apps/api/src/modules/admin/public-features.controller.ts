import { Controller, Get } from '@nestjs/common';
import { FeatureFlagService } from './feature-flag.service';

@Controller('features')
export class PublicFeaturesController {
  constructor(private readonly featureFlagService: FeatureFlagService) {}

  @Get('beta-mode')
  async getBetaModeStatus() {
    return this.featureFlagService.getFeatureState('BETA_MODE');
  }
}
