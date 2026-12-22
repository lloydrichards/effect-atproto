// Playwright serializes these callbacks into the page, where they must be self-contained.
export const browserTimestamp = () =>
  performance.timeOrigin + performance.now();

export const viewportFits = () =>
  document.documentElement.scrollWidth <= window.innerWidth;

export const pageWidth = () => document.documentElement.scrollWidth;
