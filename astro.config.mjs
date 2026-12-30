import { defineConfig } from 'astro/config';

// Plain static files, one flat folder: works on any shared host, no Node or PHP needed there.
export default defineConfig({
  output: 'static',
  site: 'https://floravillas.co.za',
  build: { format: 'file' },
  devToolbar: { enabled: false },
});
