import { POSTIZ_TO_ZERNIO } from '@gitroom/helpers/zernio/platform.map';

/** Minimal provider catalog for GET /integrations (Add Channel grid). */
const CATALOG: Record<
  string,
  { name: string; toolTip?: string; editor: 'normal' | 'markdown' | 'html' | 'none' }
> = {
  x: {
    name: 'X',
    toolTip: 'You will be logged in into your current account',
    editor: 'html',
  },
  instagram: {
    name: 'Instagram\n(Facebook Business)',
    toolTip: 'Instagram must be business and connected to a Facebook page',
    editor: 'normal',
  },
  facebook: { name: 'Facebook Page', editor: 'normal' },
  linkedin: { name: 'LinkedIn', editor: 'normal' },
  tiktok: { name: 'Tiktok', editor: 'normal' },
  youtube: { name: 'YouTube', editor: 'normal' },
  pinterest: { name: 'Pinterest', editor: 'normal' },
  reddit: { name: 'Reddit', editor: 'normal' },
  bluesky: {
    name: 'Bluesky',
    toolTip: 'We don’t currently support two-factor authentication',
    editor: 'normal',
  },
  threads: { name: 'Threads', editor: 'normal' },
  telegram: { name: 'Telegram', editor: 'html' },
  discord: { name: 'Discord', editor: 'markdown' },
  slack: { name: 'Slack', editor: 'normal' },
  gmb: { name: 'Google My Business', editor: 'normal' },
};

export function getProviderCatalog() {
  const social = Object.keys(POSTIZ_TO_ZERNIO).map((identifier) => {
    const meta = CATALOG[identifier] || {
      name: identifier,
      editor: 'normal' as const,
    };
    return {
      name: meta.name,
      identifier,
      toolTip: meta.toolTip || '',
      editor: meta.editor,
      isExternal: false,
      isWeb3: false,
      isChromeExtension: false,
    };
  });
  return { social, article: [] as any[] };
}
