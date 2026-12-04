import type { ComponentType } from 'react';
import {
  ArrowUpDown,
  Bike,
  BookOpen,
  Camera,
  Car,
  CheckCircle2,
  ChefHat,
  DoorOpen,
  Dumbbell,
  Flame,
  PawPrint,
  ShieldCheck,
  Snowflake,
  Thermometer,
  Trees,
  Tv,
  Utensils,
  WashingMachine,
  Waves,
  Wifi,
} from 'lucide-react';
import {
  normalizePropertyAmenities,
  resolveAmenityIconKey,
  type AmenityIconKey,
  type PropertyAmenityItem,
} from './amenity-icons';

const AMENITY_ICON_COMPONENTS: Record<
  AmenityIconKey,
  ComponentType<{ className?: string }>
> = {
  wifi: Wifi,
  car: Car,
  waves: Waves,
  snowflake: Snowflake,
  utensils: Utensils,
  dumbbell: Dumbbell,
  trees: Trees,
  'washing-machine': WashingMachine,
  'shield-check': ShieldCheck,
  camera: Camera,
  'paw-print': PawPrint,
  flame: Flame,
  thermometer: Thermometer,
  'door-open': DoorOpen,
  'arrow-up-down': ArrowUpDown,
  'book-open': BookOpen,
  'chef-hat': ChefHat,
  bike: Bike,
  tv: Tv,
  fallback: CheckCircle2,
};

interface PropertyAmenitiesProps {
  amenities: Array<PropertyAmenityItem | string> | null | undefined;
}

export function PropertyAmenities({ amenities }: PropertyAmenitiesProps) {
  const items = normalizePropertyAmenities(amenities);

  if (items.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="property-amenities-heading"
      className="mt-8 p-6 bg-surface-lavender rounded-2xl border border-border-strong"
    >
      <h3
        id="property-amenities-heading"
        className="text-xl font-bold text-primary mb-4"
      >
        Amenities &amp; Facilities
      </h3>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {items.map((amenity, idx) => {
          const iconKey = resolveAmenityIconKey(amenity.name, amenity.icon);
          const IconComponent = AMENITY_ICON_COMPONENTS[iconKey];

          return (
            <div
              key={amenity.id || `${amenity.name}-${idx}`}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-surface border border-border-strong/70"
            >
              <div
                className="w-10 h-10 rounded-lg bg-surface-muted flex items-center justify-center text-accent shrink-0"
                aria-hidden="true"
              >
                <IconComponent className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-text-primary truncate">
                  {amenity.name}
                </p>
                {amenity.category && (
                  <p className="text-xs text-text-secondary truncate">
                    {amenity.category}
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
