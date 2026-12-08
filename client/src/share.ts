/**
 * Native share sheet (WhatsApp, Messages…) on phones; clipboard elsewhere.
 * Returns what happened so the caller can say "Link copied".
 *
 * A story-sized image (share-story.png) goes along as a file: Instagram never
 * builds a link preview and drops the text and link, so the image itself says
 * what the game is and where to play it. Call
 * preloadShareImage() when the share button appears: fetching it on tap would
 * use up the tap, and iOS then refuses to open the share sheet.
 */

const IMAGE_URL = '/share-story.png';
let image: File | null = null;
let loading = false;

export function preloadShareImage(): void {
  if (image || loading) return;
  loading = true;
  fetch(IMAGE_URL)
    .then(r => (r.ok ? r.blob() : Promise.reject()))
    .then(blob => { image = new File([blob], '67numbers.png', { type: 'image/png' }); })
    .catch(() => {})
    .finally(() => { loading = false; });
}

export async function shareLink(text: string, url: string): Promise<'shared' | 'copied' | 'cancelled'> {
  if (navigator.share) {
    const files = image && navigator.canShare?.({ files: [image] }) ? [image] : undefined;
    try {
      await navigator.share({ title: '6/7 Numbers', text, url, ...(files && { files }) });
      return 'shared';
    } catch {
      return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(`${text}\n${url}`);
  return 'copied';
}
