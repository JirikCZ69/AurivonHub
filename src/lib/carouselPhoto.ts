/**
 * Fotka použitelná v postu. Na Instagram jdou vždy hotové slidy v JPEG (pipeline/carousel_builder.py),
 * takže zdroj může být i PNG nebo WebP. HEIC knihovna slidů číst neumí.
 */
export const isCarouselPhoto = (p: { url_cesta: string }) => /\.(jpe?g|png|webp)$/i.test(p.url_cesta);
