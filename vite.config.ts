import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const runtimeEnv = process.env as Record<string, string | undefined>;

    const getEnv = (key: string, fallback = ''): string => {
      return runtimeEnv[key] || env[key] || fallback;
    };

  const supabaseUrl = getEnv('VITE_SUPABASE_URL') || getEnv('SUPABASE_URL');
  const supabaseAnonKey = getEnv('VITE_SUPABASE_ANON_KEY') || getEnv('SUPABASE_ANON_KEY');

    const isProdBuild = mode === 'production';
    if (isProdBuild) {
      const missing: string[] = [];
      if (!supabaseUrl) missing.push('VITE_SUPABASE_URL or SUPABASE_URL');
      if (!supabaseAnonKey) missing.push('VITE_SUPABASE_ANON_KEY or SUPABASE_ANON_KEY');

      if (missing.length > 0) {
        throw new Error(
          `[build-config] Missing required Supabase env vars for production build: ${missing.join(', ')}. ` +
          `Please configure them in Vercel Project Settings -> Environment Variables (Production), then redeploy.`
        );
      }
    }

    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      envPrefix: ['VITE_', 'SUPABASE_'],
      plugins: [
        react(),
        {
          name: 'word-family-ed-index',
          enforce: 'pre',
          async load(id) {
            if (id === path.resolve(__dirname, 'scripts/verbForms.ts')) {
              this.addWatchFile(path.resolve(__dirname, 'public/dictionaries/en.dic'));
              this.addWatchFile(path.resolve(__dirname, 'public/dictionaries/en.aff'));
              this.addWatchFile(path.resolve(__dirname, 'public/dictionaries/wordlists/primary.txt'));
              const { default: patterns } = await import('./scripts/verbForms.ts');
              return `export default ${JSON.stringify(patterns)};`;
            }
            if (id === path.resolve(__dirname, 'scripts/adjectiveForms.ts')) {
              this.addWatchFile(path.resolve(__dirname, 'public/dictionaries/en.dic'));
              const { default: adjectives } = await import('./scripts/adjectiveForms.ts');
              return `export default ${JSON.stringify(adjectives)};`;
            }
            if (id !== path.resolve(__dirname, 'scripts/edVerbs.ts')) return;
            // Use the same index as the Node tests, never ship the Node loader
            // or unrelated WordNet senses to the browser.
            const { default: lemmas } = await import('./scripts/edVerbs.ts');
            return `export default JSON.parse(${JSON.stringify(JSON.stringify(lemmas))});`;
          },
        },
      ],
      build: {
        manifest: true,
        rollupOptions: {
          input: {
            main: path.resolve(__dirname, 'index.html'),
            monsterRun: path.resolve(__dirname, 'monster-run.html'),
          },
        },
      },
      define: {
        // Server-side environment variables (for Node.js scripts)
        'process.env.API_KEY': JSON.stringify(getEnv('API_KEY') || getEnv('GEMINI_API_KEY')),
        'process.env.GEMINI_API_KEY': JSON.stringify(getEnv('GEMINI_API_KEY')),
        'process.env.OPENAI_API_KEY': JSON.stringify(getEnv('OPENAI_API_KEY')),
        'process.env.TTS_PROVIDER': JSON.stringify(getEnv('TTS_PROVIDER', 'gemini')),
        'process.env.OCR_PROVIDER': JSON.stringify(getEnv('OCR_PROVIDER', 'gemini')),
        'process.env.SPELLING_CHECK_PROVIDER': JSON.stringify(getEnv('SPELLING_CHECK_PROVIDER', 'gemini')),
        'process.env.STT_PROVIDER': JSON.stringify(getEnv('STT_PROVIDER', 'gemini')),
        'process.env.TTS_API_KEY': JSON.stringify(getEnv('TTS_API_KEY')),
        'process.env.TTS_ENDPOINT': JSON.stringify(getEnv('TTS_ENDPOINT')),
        'process.env.OCR_API_KEY': JSON.stringify(getEnv('OCR_API_KEY')),
        'process.env.OCR_ENDPOINT': JSON.stringify(getEnv('OCR_ENDPOINT')),
        'process.env.SPELLING_CHECK_API_KEY': JSON.stringify(getEnv('SPELLING_CHECK_API_KEY')),
        'process.env.SPELLING_CHECK_ENDPOINT': JSON.stringify(getEnv('SPELLING_CHECK_ENDPOINT')),
        'process.env.STT_API_KEY': JSON.stringify(getEnv('STT_API_KEY')),
        'process.env.STT_ENDPOINT': JSON.stringify(getEnv('STT_ENDPOINT')),
        'process.env.GEMINI_ENDPOINT': JSON.stringify(getEnv('GEMINI_ENDPOINT', 'https://generativelanguage.googleapis.com')),
        'process.env.OPENAI_ENDPOINT': JSON.stringify(getEnv('OPENAI_ENDPOINT', 'https://api.openai.com/v1')),
        // These are replaced via AST literal substitution at build time.
        // Keep ONLY process.env.* here; import.meta.env.VITE_* is handled by
        // Vite's native envPrefix injection to avoid double-override issues.
        'process.env.SUPABASE_URL': JSON.stringify(supabaseUrl),
        'process.env.SUPABASE_ANON_KEY': JSON.stringify(supabaseAnonKey),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
