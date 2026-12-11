import type { SyntheticEvent } from 'react';

// Vite emits content-hashed URLs, so updates get a fresh URL and immutable caching.
const assets = import.meta.glob<string>('./assets/illustrations/*/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

export function illustration(group: 'chapters' | 'assistant', name: string, sizes: string) {
  const widths = group === 'chapters' ? [320, 640, 960, 1254] : [128, 256, 384];
  const original = group === 'chapters' ? `/illustrations/chapters/${name}.png` : `/assistant/${name}.png`;
  const variants = widths.map(width => ({ width, url: assets[`./assets/illustrations/${group}/${name}-${width}.webp`] }));
  if (variants.some(variant => !variant.url)) return { src: original };
  return {
    src: variants[1].url,
    srcSet: variants.map(variant => `${variant.url} ${variant.width}w`).join(', '),
    sizes,
    onError: (event: SyntheticEvent<HTMLImageElement>) => {
      const image = event.currentTarget;
      if (image.src === new URL(original, window.location.href).href) return;
      image.removeAttribute('srcset');
      image.removeAttribute('sizes');
      image.src = original;
    },
  };
}
