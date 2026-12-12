import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Frontend only: the board lives in the browser and the art is fetched straight from wplace.
export default defineConfig({
    plugins: [react()],
});
