import { Controller, Get } from '@nestjs/common';
import { FeatureFlagService } from './feature-flag.service';

@Controller('features')
export class PublicFeaturesController {
  constructor(private readonly featureFlagService: FeatureFlagService) {}

  @Get('beta-mode')
  async getBetaModeStatus() {
    return this.featureFlagService.getFeatureState('BETA_MODE');
  }

  @Get('location-platform')
  async getLocationPlatformStatus() {
    return this.featureFlagService.getFeatureState(
      'LOCATION_BASED_PLATFORM_ENABLED',
    );
  }

  @Get('universities')
  async getUniversitiesStatus() {
    return this.featureFlagService.getFeatureState('UNIVERSITIES_ENABLED');
  }
}
