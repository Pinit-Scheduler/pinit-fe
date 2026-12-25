import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { createLegalItems, unresolvedLegalItems } from './src/features/legal/legalInfo'
import { readOperatorName } from './src/shared/api/legalOperator'

/** 이용약관과 개인정보 처리방침에 빈칸이 남아 있으면 Vercel의 운영 빌드를 멈춘다(docs/terms-agreement.md). */
const requireLegalText = (): Plugin => ({
  name: 'require-legal-text',
  apply: 'build',
  configResolved({ mode, envDir }) {
    if (process.env.VERCEL_ENV !== 'production') return
    const env = loadEnv(mode, envDir || process.cwd(), 'VITE_LEGAL_')
    const unresolved = unresolvedLegalItems(createLegalItems(readOperatorName(env.VITE_LEGAL_OPERATOR_NAME)))
    if (unresolved.length > 0)
      throw new Error(`이용약관·개인정보 처리방침에 빈칸이 남아 있어요(src/features/legal/legalInfo.ts): ${unresolved.join(', ')}`)
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), requireLegalText()],
  resolve: {
    alias: {
      '@app': path.resolve(__dirname, 'src/app'),
      '@features': path.resolve(__dirname, 'src/features'),
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@contexts': path.resolve(__dirname, 'src/shared/contexts'),
      '@utils': path.resolve(__dirname, 'src/shared/utils'),
      '@api': path.resolve(__dirname, 'src/shared/api'),
      '@constants': path.resolve(__dirname, 'src/constants'),
      '@assets': path.resolve(__dirname, 'src/assets'),
    },
  },
})
