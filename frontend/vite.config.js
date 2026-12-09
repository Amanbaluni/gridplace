import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// /auth and /api are forwarded to Express, so the session cookie stays on one origin.
export default defineConfig({
    plugins: [react()],
    server: {
        proxy: {
            '/auth': 'http://localhost:5000',
            '/api': 'http://localhost:5000',
        },
    },
});
