'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Images, X } from 'lucide-react';
import { SafeImage } from '../ui/SafeImage';
import {
  normalizePropertyMedia,
  type PropertyMediaItem,
} from './property-gallery-utils';

interface PropertyImageGalleryProps {
  media: PropertyMediaItem[] | null | undefined;
  propertyName: string;
}

const PLACEHOLDER_IMAGE = '/assets/property-placeholder.png';

export function PropertyImageGallery({
  media,
  propertyName,
}: PropertyImageGalleryProps) {
  const images = useMemo(() => normalizePropertyMedia(media), [media]);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const totalImages = images.length;
  const visibleDesktopSecondary = images.slice(1, 5);
  const remainingCount = Math.max(0, totalImages - 5);

  const closeLightbox = useCallback(() => setLightboxIndex(null), []);

  const showPrev = useCallback(() => {
    if (totalImages === 0) return;
    setLightboxIndex((prev) =>
      prev === null ? 0 : (prev - 1 + totalImages) % totalImages,
    );
  }, [totalImages]);

  const showNext = useCallback(() => {
    if (totalImages === 0) return;
    setLightboxIndex((prev) => (prev === null ? 0 : (prev + 1) % totalImages));
  }, [totalImages]);

  useEffect(() => {
    if (lightboxIndex === null) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeLightbox();
      if (event.key === 'ArrowLeft') showPrev();
      if (event.key === 'ArrowRight') showNext();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxIndex, closeLightbox, showPrev, showNext]);

  if (totalImages === 0) {
    return (
      <div className="relative w-full h-[320px] sm:h-[420px] lg:h-[500px] rounded-[24px] lg:rounded-[32px] overflow-hidden mb-16 bg-surface-muted">
        <SafeImage
          src={PLACEHOLDER_IMAGE}
          alt={propertyName}
          fill
          priority
          sizes="100vw"
          className="object-cover"
        />
      </div>
    );
  }

  if (totalImages === 1) {
    return (
      <>
        <button
          type="button"
          onClick={() => setLightboxIndex(0)}
          className="group relative block w-full h-[320px] sm:h-[420px] lg:h-[500px] rounded-[24px] lg:rounded-[32px] overflow-hidden mb-16 bg-surface-muted text-left focus:outline-none focus:ring-2 focus:ring-primary"
          aria-label={`View photo 1 of ${propertyName}`}
        >
          <SafeImage
            src={images[0].url}
            alt={propertyName}
            fill
            priority
            sizes="100vw"
            className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        </button>

        {lightboxIndex !== null && (
          <LightboxModal
            images={images}
            propertyName={propertyName}
            activeIndex={lightboxIndex}
            onClose={closeLightbox}
            onPrev={showPrev}
            onNext={showNext}
            onSelect={setLightboxIndex}
          />
        )}
      </>
    );
  }

  return (
    <>
      <section aria-label={`${propertyName} photo gallery`} className="mb-16">
        {/* Mobile & Small Tablet Layout: Featured hero + scrollable thumbnail strip */}
        <div className="md:hidden space-y-3">
          <div className="relative w-full h-[280px] sm:h-[360px] rounded-[24px] overflow-hidden bg-surface-muted">
            <button
              type="button"
              onClick={() => setLightboxIndex(0)}
              className="relative w-full h-full block text-left"
              aria-label={`View photo 1 of ${totalImages}`}
            >
              <SafeImage
                src={images[0].url}
                alt={`${propertyName} - Photo 1`}
                fill
                priority
                sizes="100vw"
                className="object-cover"
              />
            </button>
            <button
              type="button"
              onClick={() => setLightboxIndex(0)}
              className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-xl bg-surface/95 px-3 py-2 text-xs font-semibold text-primary shadow-md backdrop-blur-sm border border-border-strong"
            >
              <Images className="w-4 h-4" />
              View all photos ({totalImages})
            </button>
          </div>

          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {images.slice(1).map((img, idx) => {
              const photoIndex = idx + 1;
              return (
                <button
                  key={img.id || `${img.url}-${photoIndex}`}
                  type="button"
                  onClick={() => setLightboxIndex(photoIndex)}
                  className="relative shrink-0 w-28 h-20 rounded-xl overflow-hidden bg-surface-muted border border-border-strong"
                  aria-label={`View photo ${photoIndex + 1} of ${totalImages}`}
                >
                  <SafeImage
                    src={img.url}
                    alt={`${propertyName} - Photo ${photoIndex + 1}`}
                    fill
                    sizes="112px"
                    className="object-cover"
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Desktop & Tablet Grid Layout */}
        <div className="hidden md:block relative">
          {totalImages === 2 && (
            <div className="grid grid-cols-2 gap-3 h-[440px] lg:h-[500px] rounded-[32px] overflow-hidden">
              {images.map((img, idx) => (
                <button
                  key={img.id || `${img.url}-${idx}`}
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="group relative w-full h-full bg-surface-muted overflow-hidden"
                  aria-label={`View photo ${idx + 1} of ${totalImages}`}
                >
                  <SafeImage
                    src={img.url}
                    alt={`${propertyName} - Photo ${idx + 1}`}
                    fill
                    priority={idx === 0}
                    sizes="50vw"
                    className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                </button>
              ))}
            </div>
          )}

          {totalImages === 3 && (
            <div className="grid grid-cols-2 gap-3 h-[440px] lg:h-[500px] rounded-[32px] overflow-hidden">
              <button
                type="button"
                onClick={() => setLightboxIndex(0)}
                className="group relative w-full h-full bg-surface-muted overflow-hidden"
                aria-label={`View photo 1 of ${totalImages}`}
              >
                <SafeImage
                  src={images[0].url}
                  alt={`${propertyName} - Photo 1`}
                  fill
                  priority
                  sizes="50vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              </button>
              <div className="grid grid-rows-2 gap-3 h-full">
                {images.slice(1, 3).map((img, idx) => (
                  <button
                    key={img.id || `${img.url}-${idx + 1}`}
                    type="button"
                    onClick={() => setLightboxIndex(idx + 1)}
                    className="group relative w-full h-full bg-surface-muted overflow-hidden"
                    aria-label={`View photo ${idx + 2} of ${totalImages}`}
                  >
                    <SafeImage
                      src={img.url}
                      alt={`${propertyName} - Photo ${idx + 2}`}
                      fill
                      sizes="50vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {totalImages === 4 && (
            <div className="grid grid-cols-2 gap-3 h-[460px] lg:h-[500px] rounded-[32px] overflow-hidden">
              <button
                type="button"
                onClick={() => setLightboxIndex(0)}
                className="group relative w-full h-full bg-surface-muted overflow-hidden"
                aria-label={`View photo 1 of ${totalImages}`}
              >
                <SafeImage
                  src={images[0].url}
                  alt={`${propertyName} - Photo 1`}
                  fill
                  priority
                  sizes="50vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              </button>
              <div className="grid grid-cols-2 grid-rows-2 gap-3 h-full">
                <button
                  type="button"
                  onClick={() => setLightboxIndex(1)}
                  className="group relative col-span-2 w-full h-full bg-surface-muted overflow-hidden"
                  aria-label={`View photo 2 of ${totalImages}`}
                >
                  <SafeImage
                    src={images[1].url}
                    alt={`${propertyName} - Photo 2`}
                    fill
                    sizes="50vw"
                    className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                  />
                </button>
                {images.slice(2, 4).map((img, idx) => (
                  <button
                    key={img.id || `${img.url}-${idx + 2}`}
                    type="button"
                    onClick={() => setLightboxIndex(idx + 2)}
                    className="group relative w-full h-full bg-surface-muted overflow-hidden"
                    aria-label={`View photo ${idx + 3} of ${totalImages}`}
                  >
                    <SafeImage
                      src={img.url}
                      alt={`${propertyName} - Photo ${idx + 3}`}
                      fill
                      sizes="25vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {totalImages >= 5 && (
            <div className="grid grid-cols-4 grid-rows-2 gap-3 h-[460px] lg:h-[500px] rounded-[32px] overflow-hidden">
              <button
                type="button"
                onClick={() => setLightboxIndex(0)}
                className="group relative col-span-2 row-span-2 w-full h-full bg-surface-muted overflow-hidden"
                aria-label={`View photo 1 of ${totalImages}`}
              >
                <SafeImage
                  src={images[0].url}
                  alt={`${propertyName} - Photo 1`}
                  fill
                  priority
                  sizes="50vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              </button>

              {visibleDesktopSecondary.map((img, idx) => {
                const photoIndex = idx + 1;
                const isLastVisible = idx === 3 && remainingCount > 0;
                return (
                  <button
                    key={img.id || `${img.url}-${photoIndex}`}
                    type="button"
                    onClick={() => setLightboxIndex(photoIndex)}
                    className="group relative col-span-1 row-span-1 w-full h-full bg-surface-muted overflow-hidden"
                    aria-label={`View photo ${photoIndex + 1} of ${totalImages}`}
                  >
                    <SafeImage
                      src={img.url}
                      alt={`${propertyName} - Photo ${photoIndex + 1}`}
                      fill
                      sizes="25vw"
                      className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                    {isLastVisible && (
                      <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                        <span className="text-white text-base font-bold">
                          +{remainingCount} more
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setLightboxIndex(0)}
            className="absolute bottom-4 right-4 inline-flex items-center gap-2 rounded-xl bg-surface/95 hover:bg-surface px-4 py-2.5 text-sm font-semibold text-primary shadow-md backdrop-blur-sm border border-border-strong transition-colors"
          >
            <Images className="w-4 h-4" />
            View all photos ({totalImages})
          </button>
        </div>
      </section>

      {lightboxIndex !== null && (
        <LightboxModal
          images={images}
          propertyName={propertyName}
          activeIndex={lightboxIndex}
          onClose={closeLightbox}
          onPrev={showPrev}
          onNext={showNext}
          onSelect={setLightboxIndex}
        />
      )}
    </>
  );
}

interface LightboxModalProps {
  images: PropertyMediaItem[];
  propertyName: string;
  activeIndex: number;
  onClose: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSelect: (index: number) => void;
}

function LightboxModal({
  images,
  propertyName,
  activeIndex,
  onClose,
  onPrev,
  onNext,
  onSelect,
}: LightboxModalProps) {
  const activeImage = images[activeIndex] || images[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${propertyName} photos`}
      className="fixed inset-0 z-50 bg-black/90 flex flex-col justify-between p-4 sm:p-6"
    >
      <div className="flex items-center justify-between text-white">
        <span className="text-sm font-semibold">
          {activeIndex + 1} / {images.length} — {propertyName}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-3 py-1.5 text-sm font-medium text-white transition-colors"
          aria-label="Close photo gallery"
        >
          <X className="w-4 h-4" />
          Close
        </button>
      </div>

      <div className="relative flex-1 my-4 flex items-center justify-center min-h-0">
        {images.length > 1 && (
          <button
            type="button"
            onClick={onPrev}
            className="absolute left-2 sm:left-4 z-10 rounded-full bg-white/15 hover:bg-white/30 p-3 text-white transition-colors"
            aria-label="Previous photo"
          >
            <ChevronLeft className="w-6 h-6" />
          </button>
        )}

        <div className="relative w-full h-full max-w-5xl max-h-[72vh]">
          <SafeImage
            src={activeImage.url}
            alt={`${propertyName} - Photo ${activeIndex + 1}`}
            fill
            sizes="100vw"
            className="object-contain"
          />
        </div>

        {images.length > 1 && (
          <button
            type="button"
            onClick={onNext}
            className="absolute right-2 sm:right-4 z-10 rounded-full bg-white/15 hover:bg-white/30 p-3 text-white transition-colors"
            aria-label="Next photo"
          >
            <ChevronRight className="w-6 h-6" />
          </button>
        )}
      </div>

      {images.length > 1 && (
        <div className="flex gap-2 overflow-x-auto justify-start sm:justify-center pb-1">
          {images.map((img, idx) => (
            <button
              key={img.id || `${img.url}-${idx}`}
              type="button"
              onClick={() => onSelect(idx)}
              className={`relative shrink-0 w-16 h-12 rounded-lg overflow-hidden border-2 transition-all ${
                idx === activeIndex
                  ? 'border-white opacity-100'
                  : 'border-transparent opacity-60 hover:opacity-90'
              }`}
              aria-label={`Select photo ${idx + 1}`}
            >
              <SafeImage
                src={img.url}
                alt={`${propertyName} thumbnail ${idx + 1}`}
                fill
                sizes="64px"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
