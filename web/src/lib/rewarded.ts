/**
 * Vidéo récompensée sur le web : Google Ad Manager (GPT), format « rewarded » hors page.
 * Le serveur délivre un ticket avant la vidéo et accorde 1 crédit (tâche serveur ou IA, 24 h) à la réclamation,
 * avec un plafond par jour et par compte. Sans bloc configuré, rien ne s'affiche.
 */
import { CONFIG } from "./config";
import { ApiError, fetchMe, rewardClaim, rewardStart } from "./api";

declare global {
  interface Window { googletag?: any }
}

export const webRewardAvailable = () => !!CONFIG.gamRewardedUnit;

let gptLoading: Promise<void> | null = null;
function loadGpt(): Promise<void> {
  if (gptLoading) return gptLoading;
  window.googletag = window.googletag || { cmd: [] };
  gptLoading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://securepubads.g.doubleclick.net/tag/js/gpt.js";
    s.onload = () => resolve();
    s.onerror = () => { gptLoading = null; reject(new ApiError("reward_unavailable", 0)); };
    document.head.appendChild(s);
  });
  return gptLoading;
}

/** Affiche une vidéo, puis réclame le crédit. Résout le nombre de vidéos restantes aujourd'hui. Lève reward_unavailable, reward_closed, reward_limit… */
export async function watchRewarded(): Promise<number> {
  const { ticket, minSeconds } = await rewardStart();
  const startedAt = Date.now();
  await loadGpt();
  const gt = window.googletag;
  await new Promise<void>((resolve, reject) => {
    gt.cmd.push(() => {
      const slot = gt.defineOutOfPageSlot(CONFIG.gamRewardedUnit, gt.enums.OutOfPageFormat.REWARDED);
      if (!slot) { reject(new ApiError("reward_unavailable", 0)); return; }
      slot.addService(gt.pubads());
      let granted = false;
      const pubads = gt.pubads();
      const done = (err?: ApiError) => {
        pubads.removeEventListener("rewardedSlotReady", onReady);
        pubads.removeEventListener("rewardedSlotGranted", onGranted);
        pubads.removeEventListener("rewardedSlotClosed", onClosed);
        pubads.removeEventListener("slotRenderEnded", onRender);
        gt.destroySlots([slot]);
        err ? reject(err) : resolve();
      };
      const onReady = (e: any) => { if (e.slot === slot) e.makeRewardedVisible(); };
      const onGranted = (e: any) => { if (e.slot === slot) granted = true; };
      const onClosed = (e: any) => { if (e.slot === slot) done(granted ? undefined : new ApiError("reward_closed", 0)); };
      const onRender = (e: any) => { if (e.slot === slot && e.isEmpty) done(new ApiError("reward_unavailable", 0)); };
      pubads.addEventListener("rewardedSlotReady", onReady);
      pubads.addEventListener("rewardedSlotGranted", onGranted);
      pubads.addEventListener("rewardedSlotClosed", onClosed);
      pubads.addEventListener("slotRenderEnded", onRender);
      gt.enableServices();
      gt.display(slot);
    });
  });
  // Le serveur refuse une réclamation plus rapide qu'une vidéo : on attend le reliquat si besoin.
  const wait = minSeconds * 1000 + 500 - (Date.now() - startedAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const { left } = await rewardClaim(ticket);
  await fetchMe().catch(() => {});
  return left;
}
