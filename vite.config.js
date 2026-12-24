import { loadEnv, defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
// https://vitejs.dev/config/
export default defineConfig(({ mode, command }) => {
    const env = loadEnv(mode, process.cwd());
    return {
        base: env.VITE_APP_CONTEXT_PATH,
        server: {
            open: true,
            port: 8800,
            host: '0.0.0.0',

        },
        resolve: {
            alias: {
                '@': path.resolve(__dirname, "src"),
            },

        },
        plugins: [vue(),
            AutoImport({
                imports: ['vue', 'vue-router'],
                dirs: ['src/views/**', 'src/components/**'],
                dts: './typings/auto-imports.d.ts'
            }),
            Components({
                dirs: ['src/components'],
                extensions: ['vue'],
                deep: true,
                resolvers: [],
                dts: './typings/components.d.ts'
            })
        ],
    }
})