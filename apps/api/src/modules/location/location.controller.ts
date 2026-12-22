import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { LocationService } from './location.service';

@Controller('locations')
export class LocationController {
  constructor(private readonly locationService: LocationService) {}

  @Get('platform-config')
  async getPlatformConfig() {
    return this.locationService.getPlatformConfig();
  }

  @Get('suburbs/search')
  async searchAustralianSuburbs(
    @Query('q') query: string,
    @Query('limit') limit?: string,
  ) {
    const q = (query || '').trim();
    if (q.length < 2) {
      return { enabled: await this.locationService.isLocationPlatformEnabled(), items: [] };
    }
    const parsedLimit = limit ? parseInt(limit, 10) : 12;
    const maxLimit = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), 30)
      : 12;
    return this.locationService.searchAustralianSuburbs(q, maxLimit);
  }

  @Get('suburbs/:id/nearby')
  async getNearbySuburbs(
    @Param('id') suburbId: string,
    @Query('radiusKm') radiusKm?: string,
    @Query('limit') limit?: string,
  ) {
    if (!suburbId || suburbId.trim().length < 2) {
      throw new BadRequestException('Valid suburb id is required.');
    }
    const parsedRadius = radiusKm ? Number(radiusKm) : 10;
    const parsedLimit = limit ? parseInt(limit, 10) : 25;
    return this.locationService.getNearbySuburbs(
      suburbId.trim(),
      Number.isFinite(parsedRadius) ? parsedRadius : 10,
      Number.isFinite(parsedLimit) ? parsedLimit : 25,
    );
  }

  @Post('resolve-coordinates')
  async resolveCoordinates(
    @Body() body: { lat?: number; lng?: number },
  ) {
    const lat = Number(body?.lat);
    const lng = Number(body?.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      throw new BadRequestException(
        'Valid latitude (-90..90) and longitude (-180..180) are required.',
      );
    }
    return this.locationService.resolveBrowserCoordinates(lat, lng);
  }

  @UseGuards(JwtAuthGuard)
  @Get('preference')
  async getPreference(@Request() req: { user: { id: string } }) {
    return this.locationService.getUserLocationPreference(req.user.id);
  }

  @UseGuards(JwtAuthGuard)
  @Put('preference')
  async updatePreference(
    @Request() req: { user: { id: string } },
    @Body() body: { suburbId?: string; source?: string },
  ) {
    const suburbId = (body?.suburbId || '').trim();
    if (!suburbId) {
      throw new BadRequestException('suburbId is required.');
    }
    const source = body?.source === 'BROWSER' ? 'BROWSER' : 'MANUAL';
    return this.locationService.updateUserLocationPreference(
      req.user.id,
      suburbId,
      source,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Delete('preference')
  async clearPreference(@Request() req: { user: { id: string } }) {
    return this.locationService.clearUserLocationPreference(req.user.id);
  }

  @Get('search')
  async search(@Query('q') query: string, @Query('limit') limit?: number) {
    if (!query || query.length < 3) {
      throw new BadRequestException(
        'Search query must be at least 3 characters long',
      );
    }
    const maxLimit = limit ? Math.min(Math.max(limit, 1), 20) : 5;
    return this.locationService.search(query, maxLimit);
  }

  @Get('reverse')
  async reverseGeocode(
    @Query('lat') latStr: string,
    @Query('lng') lngStr: string,
  ) {
    const lat = parseFloat(latStr);
    const lng = parseFloat(lngStr);

    if (isNaN(lat) || isNaN(lng)) {
      throw new BadRequestException('Valid lat and lng are required');
    }

    const result = await this.locationService.reverseGeocode(lat, lng);
    if (!result) {
      return null;
    }
    return result;
  }

  @Get('match')
  async matchLocation(
    @Query('suburb') suburb: string,
    @Query('city') city?: string,
  ) {
    if (!suburb) {
      throw new BadRequestException('suburb is required for matching');
    }
    const match = await this.locationService.matchLocation(suburb, city);
    if (!match) {
      throw new BadRequestException(
        'No matching location found in the database',
      );
    }
    return match;
  }
}
