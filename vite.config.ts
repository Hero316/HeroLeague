import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

// /partner bekommt eigene Vorschau-Daten (Titel, Beschreibung, Link) für Google,
// WhatsApp & Co. Die lesen nur das HTML, kein JavaScript. Darum entsteht beim
// Build aus der fertigen index.html eine partner.html mit angepassten Meta-Tags
// (gleiche App, gleiche Skripte); vercel.json leitet /partner dorthin.
const PARTNER_META = {
  title: 'Partner werden · HERO League – Eure Marke. Mitten im Spiel.',
  ogTitle: 'Partner werden · HERO League',
  description:
    'Werdet Partner der HERO League: euer Logo im Livestream, auf der Website und auf Instagram – mitten in der Liga. Jetzt unverbindlich anfragen.',
  url: 'https://www.hero-league.de/partner',
};

function partnerSeoPage(): Plugin {
  let outDir = 'dist';
  return {
    name: 'partner-seo-page',
    apply: 'build',
    configResolved(cfg) {
      outDir = path.resolve(cfg.root, cfg.build.outDir);
    },
    closeBundle() {
      const src = path.join(outDir, 'index.html');
      if (!fs.existsSync(src)) return;
      let html = fs.readFileSync(src, 'utf-8');
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
      const swaps: [RegExp, string][] = [
        [/<title>[\s\S]*?<\/title>/, `<title>${esc(PARTNER_META.title)}</title>`],
        [/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(PARTNER_META.description)}" />`],
        [/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${PARTNER_META.url}" />`],
        [/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(PARTNER_META.ogTitle)}" />`],
        [/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(PARTNER_META.description)}" />`],
        [/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${PARTNER_META.url}" />`],
      ];
      for (const [re, val] of swaps) {
        if (!re.test(html)) this.warn(`partner.html: Meta-Tag nicht gefunden (${re.source})`);
        html = html.replace(re, val);
      }
      fs.writeFileSync(path.join(outDir, 'partner.html'), html);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), partnerSeoPage()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    rollupOptions: {
      // Einstiegsseiten:
      //  • index.html  → öffentliche Website + Backoffice
      //  • chat.html   → Team-App (/chat), eigene feste App-Identität fürs iPhone
      //  • season2.html → Buchungsseite /season2, eigener schlanker Einstieg (lädt am Handy schnell)
      // (partner.html entsteht zusätzlich aus index.html, siehe partnerSeoPage)
      input: {
        main: path.resolve(__dirname, 'index.html'),
        chat: path.resolve(__dirname, 'chat.html'),
        season2: path.resolve(__dirname, 'season2.html'),
      },
    },
  },
});
