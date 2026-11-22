import { moduleListeners } from './scene';

export const pickBtn = document.getElementById('pick') as HTMLButtonElement;
export const banner = document.getElementById('banner') as HTMLDivElement;
export const namesInput = document.getElementById('names') as HTMLTextAreaElement;
export const removeInput = document.getElementById('remove') as HTMLInputElement;

/** Remembered so the banner can be re-rendered when the language changes. */
export let bannerText: (() => string) | null = null;

export function hideBanner(): void {
  banner.hidden = true;
  bannerText = null;
  fitHudUnderBanner();
}

export function showBanner(text: () => string, win = false): void {
  bannerText = text;
  banner.hidden = false;
  banner.textContent = text();
  banner.classList.toggle('win', false);
  if (win) {
    void banner.offsetWidth; // restart the pop animation
    banner.classList.add('win');
  }
  fitHudUnderBanner();
}

/**
 * Keep the panel clear of the banner: where they'd overlap, a top-anchored panel moves
 * below it and a bottom-anchored one gets shorter.
 */
export function fitHudUnderBanner(): void {
  const hud = document.querySelector<HTMLElement>('.hud');
  if (!hud) return;
  hud.style.removeProperty('top');
  hud.style.removeProperty('max-height');
  if (banner.hidden) return;
  // The banner's layout box, not its rendered one: it pops in from a smaller scale
  const b = { left: (innerWidth - banner.offsetWidth) / 2, right: (innerWidth + banner.offsetWidth) / 2, bottom: banner.offsetTop + banner.offsetHeight };
  const h = hud.getBoundingClientRect();
  if (h.right <= b.left - 8 || h.left >= b.right + 8) return; // side by side: no clash
  const limit = b.bottom + 8;
  // The stylesheet anchors it at the bottom on narrow or short screens
  if (matchMedia('(max-width: 700px), (max-height: 500px)').matches) hud.style.maxHeight = `${h.bottom - limit}px`;
  else if (h.top < limit) {
    hud.style.top = `${limit}px`;
    hud.style.maxHeight = `${innerHeight - limit - 16}px`;
  }
}
addEventListener('resize', fitHudUnderBanner, { signal: moduleListeners.signal });
