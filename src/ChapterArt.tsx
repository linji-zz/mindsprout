import { NutritionArt } from './NutritionArt';
import { useTheme } from './Theme';
import { illustration } from './illustration-assets';

const illustrations = import.meta.glob<string>('./assets/chapters/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** The same chapter artwork is used at full size and in its catalog card. */
export function ChapterArt({ moduleId, className = '' }: { moduleId: string; className?: string }) {
  const { theme } = useTheme();
  const original = illustrations[`./assets/chapters/${moduleId}.svg`];
  if (!original) return <NutritionArt className={className}/>;
  const card = className.includes('card');
  // Match editorial.css: sidebar, workspace gutters, directory and chapter padding.
  const sizes = card ? 'auto, (max-width: 760px) 98px, 132px'
    : className.includes('chapter-illustration')
      ? '(max-width: 760px) min(230px, calc(51vw - 42px)), (max-width: 1080px) calc(42vw - 161px), (max-width: 1250px) calc(43vw - 273px), (max-width: 1549px) min(400px, calc(45vw - 324px)), min(440px, calc(45vw - 355px))'
      : '(max-width: 760px) 140px, (max-width: 1080px) 285px, (max-width: 1250px) 330px, 370px';
  const image = theme !== 'default' ? illustration('chapters', moduleId, sizes) : { src: original };
  return <img className={`nutrition-art chapter-art ${className}`} {...image} alt="" aria-hidden="true"
    width={440} height={430} draggable={false} data-chapter-art={moduleId} decoding="async" loading={className.includes('card') ? 'lazy' : 'eager'}/>;
}
